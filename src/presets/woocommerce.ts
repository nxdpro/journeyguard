import type { ElementHandle, Locator, Page, Request } from 'playwright';
import type { PaymentMethod, Step, StepContext } from '../types.js';
import { assertNotCovered, gotoUrl, locate, locateAll, NotTestedError, openPage, safeClick, StepError } from '../steps.js';
import { formatDuration, resolveUrl, truncate } from '../util.js';
import { assertNoErrorPage, CUT_OFF, detectGateways, finishedByServer, GATEWAY_SIGNATURES, hrefOf, LOGIN_REQUIRED, noFatalErrors, pageText, plain, recordLoadTime } from './common.js';
import { label, optBool, optStr, optStrings, type PresetBuilder } from './options.js';

interface StoreProduct {
  name: string;
  permalink: string;
  type: string;
  is_purchasable?: boolean;
  is_in_stock?: boolean;
  prices?: { price?: string };
  /** What the shop shows where the price belongs. */
  price_html?: string;
}

/** The parts of the Store API's cart that say whether a customer can go on. */
interface StoreCart {
  items_count?: number;
  needs_payment?: boolean;
  needs_shipping?: boolean;
  /** False while the shop waits for the customer's address before it talks about delivery. */
  has_calculated_shipping?: boolean;
  shipping_address?: { country?: string };
  shipping_rates?: { shipping_rates?: unknown[] }[];
  /** Why the shop does not accept this cart, in its own words. */
  errors?: { message?: string }[];
}

/** What one run remembers between its steps (a run has its own page). */
interface ShopRun {
  /** Products to try, best first. Only the first one, unless it cannot be bought without the customer's own input. */
  products: { url: string; name?: string }[];
  /** The product page has fields of its own (a text for the label, an extra to choose) that were left alone. */
  asksInput: boolean;
  /** What the last click on "add to cart" set in motion. */
  click?: ClickTrace;
  /** What this product's page has asked the shop for, before and after the click. */
  requests?: ShopRequest[];
  /** The address of the checkout, when the shop leads there without showing the cart page. */
  checkoutUrl?: string;
  /** How the shop answered the classic checkout's request for the totals and the payment methods. */
  orderReview?: { status: number; stale: boolean };
  /** An error the cart page shows, e.g. "the minimum order is 50 EUR". */
  cartNotice?: string;
  /** Set when no delivery was offered, but only the owner can tell whether that is a fault. */
  deliveryUnsure?: string;
}

/** A request of the product page to the shop that can carry a product: the page itself, or one in the background. */
interface ShopRequest {
  at: number;
  /** What was asked for, without the changing parts: the same question asked again has the same key. */
  key: string;
  page: boolean;
  /** It names the cart. */
  cart: boolean;
  open: boolean;
  /** The status of an answer that means a fault of the shop: it crashed, or the address is gone. */
  fault?: number;
}

/** What a click on "add to cart" did, apart from the cart itself and the requests. */
interface ClickTrace {
  /** Error notices that were on the page before the click ("we are on holiday"): they are no answer to it. */
  noticesBefore: string[];
  /** The product's own form, and how it looked before the click. */
  form?: ElementHandle<HTMLElement>;
  formBefore: string;
  startedAt: number;
  /** When the click was done; it can take a while until pop-ups are closed. */
  doneAt: number;
  /** The page opened a message box ("please choose an option"). */
  dialog: boolean;
}
const runs = new WeakMap<Page, ShopRun>();
const runOf = (ctx: StepContext): ShopRun => {
  let run = runs.get(ctx.page);
  if (!run) runs.set(ctx.page, (run = { products: [], asksInput: false }));
  return run;
};
/** Another product is only tried for a reason that belongs to the product; two more are enough. */
const MAX_PRODUCTS = 3;

const PRODUCT_LINKS = [
  'ul.products li.product a.woocommerce-LoopProduct-link',
  '.wc-block-grid__product a',
  '.wc-block-product a',
  'ul.products li.product a[href]',
];
const ADD_TO_CART = [
  'form.cart button.single_add_to_cart_button',
  'button.single_add_to_cart_button',
  'button[name="add-to-cart"]',
  '.wc-block-components-product-add-to-cart-button',
];
const CART_LINKS = ['.woocommerce-message a.wc-forward', 'a.added_to_cart', 'a.wc-forward', 'a.cart-contents'];
/** Not the rows of the small cart that slides open over any page of a block theme. */
const CART_ITEMS = ['.woocommerce-cart-form .cart_item', 'tr.cart_item', '.wc-block-cart-items__row', '.wc-block-cart-item'].map((s) => `${s}:not(.wc-block-mini-cart__drawer *, .wc-block-mini-cart-items *)`);
const CHECKOUT_LINKS = ['a.checkout-button', '.wc-proceed-to-checkout a', 'a.wc-block-cart__submit-button', '.wc-block-cart__submit-container a'];
const CHECKOUT_FORM = ['form.woocommerce-checkout', 'form.checkout', '.wc-block-checkout'];
const EMAIL_FIELD = ['#billing_email', '.wc-block-checkout #email', 'form.checkout input[type="email"]'];
const PAYMENT_METHODS = ['#payment .wc_payment_methods', '.wc-block-checkout__payment-method', '#payment'];
/** One entry per gateway: classic list items, block radio options, or a single block method's own fields. */
const PAYMENT_METHOD_ITEMS = [
  '#payment li.wc_payment_method',
  '.wc-block-checkout__payment-method input[type=radio]',
  '.wc-block-checkout__payment-method .wc-block-components-radio-control-accordion-option',
  '.wc-block-checkout__payment-method .wc-block-components-payment-method-label',
  '.wc-block-checkout__payment-method iframe',
].join(', ');
const PLACE_ORDER = ['#place_order', '.wc-block-components-checkout-place-order-button'];
const ADDED_NOTICE = ['.woocommerce-message', 'a.added_to_cart', '.wc-block-components-notice-banner.is-success'];
const ERROR_NOTICE = '.woocommerce-error li, div.woocommerce-error, .wc-block-components-notice-banner.is-error';
const EMPTY_CART = ['.cart-empty', '.wc-empty-cart-message', '.wc-block-cart__empty-cart__title', '.wc-block-checkout-empty', '.wc-block-checkout-empty__title'];
/** The wrapper of WooCommerce's checkout: a finished page closes its html tag after it. */
const CHECKOUT_WRAPPER = /<div[^>]*\sclass=["']?[^"'>]*\bwoocommerce\b/;

/** Said when products are in stock and have a price, but no visitor may buy them. */
const CATALOGUE =
  'The shop shows its products but does not sell them to visitors (for example "log in to see prices" or a catalogue mode), so the guest check stops here. JourneyGuard never logs in.';
const BUTTON_MISSING =
  'The product shows its price but no add-to-cart button, and next to it there is a link to log in. Either this shop sells to customers with an account only, or the button is missing.';
const PAYMENT_HIDDEN = 'The payment methods are on the checkout page, but a visitor does not see them, so JourneyGuard cannot tell whether customers can pay.';
const NEEDS_INPUT =
  'The product asks the customer to fill in a field before it can be added to the cart, and JourneyGuard cannot know what to write. Set productUrl to a product without such a field.';
const MANY_SOLD_OUT = 'The first products on the shop page are sold out, and JourneyGuard found none it could put in the cart. Set productUrl to a product that is in stock.';
const CART_NOT_KEPT = 'The shop said that the product was added, but the cart is empty: the shop does not keep the cart';
const CART_API = '/wp-json/wc/store/v1/cart';

/**
 * Runs in the page. 'login' when WooCommerce shows "log in first" where the checkout form belongs
 * (guest checkout off and no account creation at checkout). Markup only, never the wording: shops
 * run in any language. A checkout that merely offers a login still has its form, and a page that
 * lost its form for any other reason is left to fail as a real fault.
 * For the classic checkout this is only half of the answer: a page the server stopped building at
 * that very spot looks the same in the browser, so the caller also asks finishedByServer().
 * 'php-fatal' when an uncaught PHP error is printed in that place instead.
 */
function loginRequiredInPage(): 'login' | 'php-fatal' | false {
  // Block checkout: the block replaces the whole form with this prompt.
  const prompt = document.querySelector('.wc-block-must-login-prompt');
  if (prompt) return prompt.getClientRects().length > 0 ? 'login' : false;
  if (document.querySelector('form.woocommerce-checkout, form.checkout, .wc-block-checkout')) return false;
  // "Guest checkout off" alone proves nothing (shops that create the account at checkout say it
  // too, and show their form to guests), but "on" rules a login requirement out.
  const guest = (window as unknown as { wc_checkout_params?: { option_guest_checkout?: string } }).wc_checkout_params?.option_guest_checkout;
  if (guest === 'yes') return false;
  // Classic checkout: its template prints the notices, then the "log in first" sentence as bare
  // text, and stops. So the sentence is the last thing in the shortcode's wrapper and comes right
  // after the notices area. An emptied page has no such wrapper (themes put the same class on
  // their widgets, which have no notices area), and "problems with your cart" comes as paragraphs
  // with a way back to the cart.
  for (const shell of Array.from(document.querySelectorAll('div.woocommerce'))) {
    if (shell.querySelector('.woocommerce-error, .wc-backward')) continue;
    // White space between tags and comments say nothing.
    const nodes = Array.from(shell.childNodes).filter((n) => n.nodeType === 1 || (n.nodeType === 3 && (n.textContent ?? '').trim() !== ''));
    const last = nodes[nodes.length - 1];
    const before = nodes[nodes.length - 2];
    if (!last || last.nodeType !== 3) continue;
    if (!before || before.nodeType !== 1 || !(before as Element).matches('.woocommerce-notices-wrapper')) continue;
    // A checkout that lost its form on a host that shows PHP errors leaves text here too, and that
    // is a fault. PHP names its messages in English in any shop language, and an uncaught error
    // comes with a stack trace: such text is never the "log in first" sentence.
    const text = last.textContent ?? '';
    if (/Fatal error:|Stack trace:|thrown in/.test(text)) return 'php-fatal';
    if (/Warning:/.test(text)) continue;
    // Its other one-line messages (notices, deprecations) always end "in <file> on line <n>".
    const said = text.split('\n').filter((line) => line.trim() !== '' && !/ in .+ on line \d+\s*$/.test(line));
    if (said.length > 0) return 'login';
  }
  return false;
}

async function findProducts(ctx: StepContext, shopPath: string): Promise<ShopRun['products']> {
  // 1) The WooCommerce Store API lists products without depending on the theme's markup.
  const api = resolveUrl(ctx.baseUrl, '/wp-json/wc/store/v1/products?per_page=20');
  const res = await ctx.page.request.get(api, { failOnStatusCode: false, timeout: ctx.timeoutMs, headers: ctx.siteHeaders }).catch(() => undefined);
  if (res?.ok()) {
    const list = (await res.json().catch(() => [])) as StoreProduct[];
    if (Array.isArray(list)) {
      const byHand = (p: StoreProduct) => p.type === 'external' || p.type === 'grouped';
      const buyable = list.filter((p) => p.is_purchasable !== false && p.is_in_stock !== false);
      // A free product skips payment at checkout, so prefer one with a price.
      const paid = (p: StoreProduct) => Number(p.prices?.price ?? 1) > 0;
      const rank = (p: StoreProduct) => {
        // Subscriptions, bundles, bookings…: their pages use the same add-to-cart button.
        if (p.type !== 'simple' && p.type !== 'variable') return 4;
        return (paid(p) ? 0 : 2) + (p.type === 'simple' ? 0 : 1);
      };
      const picks = buyable.filter((p) => !byHand(p)).sort((a, b) => rank(a) - rank(b));
      if (picks.length) return picks.slice(0, MAX_PRODUCTS).map((p) => ({ url: p.permalink, name: p.name }));
      const inStock = list.filter((p) => p.is_in_stock !== false);
      if (list.length > 0 && !inStock.length) throw new StepError('No product is in stock and purchasable');
      const closed = inStock.filter((p) => !byHand(p));
      if (closed.length) {
        // A product without a price cannot be bought by anyone. One that has a price and is in stock was
        // closed to visitors by the shop itself: a wholesale catalogue, prices after login.
        // So was one where the shop put words of its own in the place of the price ("log in to see prices").
        const wordsForPrice = (p: StoreProduct) => said([p.price_html]) !== undefined;
        if (!closed.some((p) => Number(p.prices?.price ?? 0) > 0 || wordsForPrice(p))) throw new StepError('No product is in stock and purchasable: the products have no price');
        throw new NotTestedError(CATALOGUE);
      }
      if (list.length > 0) {
        throw new NotTestedError('No product can be added to the cart directly (only external or grouped products). Set productUrl to a product customers buy here.');
      }
    }
  }
  // 2) Fall back to the shop page and its product links. Many shops also list what is sold out.
  await gotoUrl(ctx, shopPath, ctx.timeoutMs);
  const link = locateAll(ctx.page, PRODUCT_LINKS).first();
  try {
    await link.waitFor({ state: 'attached', timeout: ctx.timeoutMs });
  } catch {
    throw new StepError(`No products found on ${shopPath}`);
  }
  const found = await ctx.page.locator(PRODUCT_LINKS.join(', ')).evaluateAll((els) =>
    els.map((el) => ({ url: (el as HTMLAnchorElement).href, soldOut: el.closest('.outofstock') !== null })).filter((l) => /^https?:/.test(l.url) && !/[?&]add-to-cart=/.test(l.url)),
  );
  if (!found.length) throw new StepError('Product link has no address');
  const links = [...found.filter((l) => !l.soldOut), ...found.filter((l) => l.soldOut)].map((l) => l.url);
  return [...new Set(links)].map((url) => ({ url }));
}

/** Runs in the page. 'sold-out' when the product itself says so and offers no button. */
function soldOutInPage(): boolean {
  return Array.from(document.querySelectorAll('.stock.out-of-stock')).some((el) => el.getClientRects().length > 0);
}

/**
 * Shops that show prices and the button to members only put a link to the login page in their place.
 * The link is looked for in the product's own area, and it counts when the page behind it really asks
 * for a password: its address and its words are different in every shop and language.
 */
async function loginInsteadOfButton(ctx: StepContext): Promise<boolean> {
  const { links, priced } = await ctx.page
    .evaluate(() => {
      const areas = Array.from(document.querySelectorAll('div.product .summary, .wp-block-woocommerce-single-product'));
      const area = areas.length ? areas : Array.from(document.querySelectorAll('div.product, main'));
      const priced = area.some((a) => Array.from(a.querySelectorAll('.price, .wc-block-components-product-price')).some((p) => p.getClientRects().length > 0 && /\d/.test(p.textContent ?? '') && !p.closest('.related, .upsells')));
      const links = Array.from(new Set(area))
        .flatMap((a) => Array.from(a.querySelectorAll('a[href]')) as HTMLAnchorElement[])
        .filter(
          (a) =>
            a.getClientRects().length > 0 &&
            a.origin === location.origin &&
            a.pathname !== location.pathname &&
            // Links that belong to other things: categories, a wish list, reviews, other products.
            !a.closest('.product_meta, [class*="wishlist" i], .woocommerce-tabs, #reviews, .related, .upsells, nav, header, footer, .woocommerce-breadcrumb'),
        )
        .map((a) => a.href);
      return { links, priced };
    })
    .catch(() => ({ links: [] as string[], priced: false }));
  for (const url of [...new Set(links)].slice(0, 4)) {
    const res = await ctx.page.request.get(url, { failOnStatusCode: false, timeout: ctx.timeoutMs, headers: ctx.siteHeaders }).catch(() => undefined);
    if (res?.ok() && /<input[^>]*\btype=["']?password/i.test(await res.text().catch(() => ''))) {
      // With its price on show the product looks like one that anybody can buy, and the link may be about
      // something else ("log in to earn points"): then a lost button is just as likely.
      if (priced) throw new NotTestedError(BUTTON_MISSING);
      return true;
    }
  }
  return false;
}

/**
 * Waits for the add-to-cart button. A product that is sold out says nothing about the shop, so the next
 * one is opened; a product without a button and without a reason is a fault.
 */
async function findButton(ctx: StepContext, run: ShopRun): Promise<void> {
  const button = locate(ctx.page, ADD_TO_CART);
  const giveUp = Date.now() + ctx.timeoutMs * 2;
  const alone = run.products.length === 1;
  for (;;) {
    const outcome = await Promise.race([
      button.waitFor({ state: 'visible', timeout: ctx.timeoutMs }).then(() => 'button', () => 'nothing'),
      ctx.page.waitForFunction(soldOutInPage, undefined, { timeout: ctx.timeoutMs }).then(() => 'sold-out', () => 'nothing'),
    ]);
    // Both can be there: a product with options may show the stock of one of them.
    if (outcome === 'button' || (await button.isVisible().catch(() => false))) {
      run.products = run.products.slice(0, MAX_PRODUCTS);
      return;
    }
    if (outcome === 'nothing') {
      if (await loginInsteadOfButton(ctx)) throw new NotTestedError(CATALOGUE);
      throw new StepError(`Element not visible after ${formatDuration(ctx.timeoutMs)}: ${ADD_TO_CART.join(' | ')}`);
    }
    if (run.products.length === 1) throw new StepError(alone ? 'No product is in stock and purchasable (the product is sold out)' : 'No product is in stock and purchasable');
    if (Date.now() > giveUp) throw new NotTestedError(MANY_SOLD_OUT);
    run.products.shift();
    await openProduct(ctx, run);
    await assertNoErrorPage(ctx);
  }
}

/** Opens the next product to try; false when there is none left. */
async function openNextProduct(ctx: StepContext, run: ShopRun): Promise<boolean> {
  while (run.products.length > 1) {
    run.products.shift();
    await openProduct(ctx, run);
    await assertNoErrorPage(ctx);
    if (!(await locate(ctx.page, ADD_TO_CART).isVisible().catch(() => false))) continue;
    // The first product was already judged; options that cannot be chosen here only mean "not this one".
    if (await chooseVariations(ctx).then(() => true, () => false)) return true;
  }
  return false;
}

async function openProduct(ctx: StepContext, run: ShopRun): Promise<void> {
  const product = run.products[0]!;
  ctx.info.productUrl = product.url;
  if (product.name) ctx.info.product = product.name;
  delete ctx.info.variationSelected;
  watchRequests(ctx, run);
  await gotoUrl(ctx, product.url, ctx.timeoutMs);
}

/**
 * The product's own button before any other: a theme may print a second one in a bar that slides in when
 * the page is scrolled, which the click itself does. So the button is chosen once and stays the same.
 */
async function buyButton(ctx: StepContext): Promise<Locator> {
  for (const sel of ADD_TO_CART) {
    const all = ctx.page.locator(sel);
    const count = Math.min(await all.count().catch(() => 0), 20);
    for (let i = 0; i < count; i++) if (await all.nth(i).isVisible().catch(() => false)) return all.nth(i);
  }
  return locate(ctx.page, ADD_TO_CART);
}

/**
 * Fields next to the add-to-cart button that only a customer can fill in (add-on plugins: a text for
 * the label, a gift message). 'required': the browser itself will not send the form without them.
 * 'some': there are empty ones, and whether the shop insists on them shows after the click.
 */
async function customerFields(ctx: StepContext): Promise<'required' | 'some' | 'none'> {
  return (await buyButton(ctx))
    .evaluate((el) => {
      const button = el as HTMLButtonElement;
      const form = button.form ?? el.closest('form');
      if (!form) return 'none' as const;
      const fields = Array.from(form.elements) as HTMLInputElement[];
      if (!form.noValidate && !button.formNoValidate && fields.some((f) => f.willValidate && !f.validity.valid)) return 'required' as const;
      const own = fields.some(
        (f) =>
          f.getClientRects().length > 0 &&
          !/^(?:hidden|submit|button|reset|image)$/.test(f.type) &&
          f.tagName !== 'BUTTON' &&
          f.tagName !== 'FIELDSET' &&
          f.name !== 'quantity' &&
          !f.closest('.quantity, .variations') &&
          // A box to tick is an extra the customer may leave alone; it must not excuse a dead button.
          f.type !== 'checkbox' &&
          (f.type === 'radio' ? !fields.some((o) => o.name === f.name && o.checked) : !f.value),
      );
      return own ? ('some' as const) : ('none' as const);
    }, undefined, { timeout: 5_000 })
    .catch(() => 'none' as const);
}

/** Goes on to a product that can be bought without the customer's own input, or stops as "not tested". */
async function avoidRequiredFields(ctx: StepContext, run: ShopRun): Promise<void> {
  for (;;) {
    const fields = await customerFields(ctx);
    run.asksInput = fields !== 'none';
    if (fields !== 'required') return;
    if (!(await openNextProduct(ctx, run))) throw new NotTestedError(NEEDS_INPUT);
  }
}

const noticeTexts = (ctx: StepContext) => ctx.page.locator(ERROR_NOTICE).filter({ visible: true }).allInnerTexts().catch(() => [] as string[]);

/** What the shop says in an error notice, apart from notices that were already there, whatever a countdown in them says now. */
async function errorNotice(ctx: StepContext, before: string[] = []): Promise<string | undefined> {
  const words = (t: string) => said([t])?.replace(/\d+/g, '#');
  const known = new Set(before.map(words));
  return said((await noticeTexts(ctx)).filter((t) => !known.has(words(t))));
}

/**
 * Runs in the page: everything about the product form that changes when a script answers the customer
 * there ("please fill in this field"): its words, its marks on the fields, the field it jumps to. Not
 * the button, which says "adding..." also when nothing follows, and not numbers, which may count by themselves.
 */
function formInPage(form: HTMLElement): string {
  const button = form.querySelector('.single_add_to_cart_button, button[name="add-to-cart"]') as HTMLElement | null;
  const fields = Array.from(form.querySelectorAll('input, select, textarea'));
  const marks = fields.map((f) => `${f.className}|${f.getAttribute('aria-invalid') ?? ''}|${f === document.activeElement}`);
  return [String(form.isConnected), form.innerText.replace(button?.innerText ?? '', '').replace(/\d+/g, '#').replace(/\s+/g, ' '), ...marks].join('\n');
}
const formState = async (form: ClickTrace['form']) => (await form?.evaluate(formInPage).catch(() => undefined)) ?? '';

/** True when the page itself told the customer something after the click, without asking the shop. */
async function pageAnswered(click: ClickTrace): Promise<boolean> {
  return click.dialog || (await formState(click.form)) !== click.formBefore;
}

/** A script that answers a click does it at once. */
const CLICK_ANSWER_MS = 1_500;

/** Writes down what the product page asks the shop for, from the moment it opens. */
function watchRequests(ctx: StepContext, run: ShopRun): void {
  const first = run.requests === undefined;
  run.requests = [];
  if (!first) return;
  const hostOf = (url: string) => new URL(url).host.replace(/^www\./, '');
  const seen = new WeakMap<Request, ShopRequest>();
  ctx.page.on('request', (r) => {
    const url = new URL(r.url());
    if (![ctx.baseUrl, ctx.page.url()].map(hostOf).includes(hostOf(r.url()))) return;
    const page = r.isNavigationRequest();
    if (page ? r.frame() !== ctx.page.mainFrame() : !/^(?:xhr|fetch)$/.test(r.resourceType())) return;
    const text = `${r.url()} ${r.postData() ?? ''}`;
    if (!page && r.method() === 'GET' && !/add[-_]to[-_]cart/i.test(r.url())) return;
    // WordPress tells the requests to one address apart by their "action".
    const action = /\b(?:wc-ajax|action)"?[=:\s"]+([\w-]+)/.exec(text)?.[1] ?? '';
    const asked: ShopRequest = { at: Date.now(), key: `${r.method()} ${url.pathname} ${action}`, page, cart: /cart/i.test(text), open: true };
    seen.set(r, asked);
    run.requests?.push(asked);
  });
  ctx.page.on('response', (r) => {
    const asked = seen.get(r.request());
    if (asked && (r.status() >= 500 || r.status() === 404)) asked.fault = r.status();
  });
  const closed = (r: Request) => {
    const asked = seen.get(r);
    if (asked) asked.open = false;
  };
  ctx.page.on('requestfinished', closed);
  ctx.page.on('requestfailed', closed);
}

/**
 * The requests the click set in motion. Many product pages also ask the shop for something by themselves
 * ("12 people are looking at this", a refresh of the small cart): those come again and again, or long
 * after the click without a word about the cart.
 */
function sentByClick(run: ShopRun): ShopRequest[] {
  const { click, requests = [] } = run;
  if (!click) return [];
  return requests.filter((r) => {
    if (r.at < click.startedAt) return false;
    if (r.page) return true;
    if (!r.cart && r.at > click.doneAt + CLICK_ANSWER_MS) return false;
    return !requests.some((o) => o.key === r.key && (o.at < click.startedAt || Math.abs(o.at - r.at) > 1_000));
  });
}

/** The shop's own words on one line, without markup and quotation marks that would end the quotation. */
function said(texts: (string | undefined)[]): string | undefined {
  const text = texts.map((t) => (t ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/"/g, "'").replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
  return text ? truncate(text, 200) : undefined;
}

async function readCart(ctx: StepContext): Promise<{ status: number; cart?: StoreCart; nonce?: string } | undefined> {
  const res = await ctx.page.request
    .get(resolveUrl(ctx.baseUrl, CART_API), { failOnStatusCode: false, timeout: ctx.timeoutMs, headers: ctx.siteHeaders })
    .catch(() => undefined);
  if (!res) return undefined;
  const body = (await res.json().catch(() => undefined)) as StoreCart | undefined;
  return { status: res.status(), cart: res.ok() && body && typeof body === 'object' ? body : undefined, nonce: res.headers()['nonce'] };
}

/** An error notice counts as the shop's refusal when the cart is still empty after this time. */
const REFUSAL_MS = 3_000;

/** Waits for the click to show in the cart: the Store API's count, or a notice where the API is closed. */
async function waitForCart(ctx: StepContext, run: ShopRun): Promise<{ count?: number; cart?: StoreCart; refused?: string }> {
  const deadline = Date.now() + ctx.timeoutMs;
  const added = () => locate(ctx.page, ADDED_NOTICE).isVisible().catch(() => false);
  let count: number | undefined;
  let refused: string | undefined;
  let refusedAt = 0;
  while (Date.now() < deadline) {
    const answer = await readCart(ctx);
    if (answer?.cart) {
      count = Number(answer.cart.items_count ?? 0);
      if (count > 0) return { count, cart: answer.cart };
    } else if ((await added()) || (await onCheckoutPage(ctx))) {
      // Store API disabled or closed: rely on what the shop shows instead. WooCommerce opens its
      // checkout only with something in the cart.
      return {};
    }
    refused = await errorNotice(ctx, run.click?.noticesBefore);
    refusedAt = refused ? refusedAt || Date.now() : 0;
    const sent = sentByClick(run);
    // On a new page the notice is the answer. On the same page it may be about something else, while
    // the product is still on its way to the cart.
    if (refused && (sent.some((r) => r.page) || (Date.now() - refusedAt > REFUSAL_MS && !sent.some((r) => r.open)))) return { count: 0, refused };
    // The shop has crashed on it: nothing will come any more.
    if (sent.some((r) => r.page && r.fault)) return { count: 0 };
    await ctx.page.waitForTimeout(400);
  }
  if (refused) return { count: 0, refused };
  if (count === undefined) throw new StepError('No confirmation that the product was added to the cart');
  if (await added()) throw new StepError(CART_NOT_KEPT);
  return { count };
}

/**
 * The block checkout is drawn from data inside the page, so its form shows even when every request it
 * makes afterwards is refused and no order can be placed. Asks the way its own scripts ask (they add
 * what the shop expects), and only believes an answer that WordPress itself gave: a firewall in front
 * of the site may be refusing the monitor alone.
 */
async function assertCheckoutReachesShop(ctx: StepContext): Promise<void> {
  if ((await ctx.page.locator('.wc-block-checkout').count()) === 0) return;
  const ask = () =>
    ctx.page
      .evaluate(async (url) => {
        type Refusal = { code?: unknown; data?: { status?: unknown } };
        const { wp } = window as unknown as { wp?: { apiFetch?: (o: { path: string }) => Promise<unknown> } };
        if (wp?.apiFetch) {
          const refusal = await wp.apiFetch({ path: '/wc/store/v1/cart' }).then(() => undefined, (e: Refusal) => e);
          if (!refusal) return undefined;
          if (typeof refusal.data?.status === 'number') return { status: refusal.data.status, wordpress: true };
        }
        const res = await fetch(url, { credentials: 'same-origin' }).catch(() => undefined);
        if (!res) return undefined;
        const body = (await res.json().catch(() => undefined)) as Refusal | undefined;
        return { status: res.status, wordpress: typeof body?.code === 'string' };
      }, new URL(CART_API, ctx.page.url()).toString())
      .catch(() => undefined);
  let answer = await ask();
  if (!answer || answer.status < 400) return;
  await ctx.page.waitForTimeout(1_000);
  answer = await ask();
  if (!answer || answer.status < 400) return;
  if (!answer.wordpress && [403, 415, 429, 503].includes(answer.status)) {
    throw new NotTestedError(
      `A firewall blocked the monitor (HTTP ${answer.status}) on ${new URL(CART_API, ctx.page.url())}. Allow-list the monitor's IP address, or a secret header set for this site under "headers".`,
    );
  }
  throw new StepError(`The checkout cannot reach the shop: its requests to the REST API (/wp-json/) are refused (HTTP ${answer.status})`);
}

interface Address {
  country: string;
  state?: string;
  city?: string;
  postcode: string;
}
/** An ordinary address in the shop's country. Many shops only quote delivery once they know the postcode. */
const CAPITALS: Record<string, Address> = {
  CY: { country: 'CY', city: 'Nicosia', postcode: '1065' },
  GR: { country: 'GR', state: 'I', city: 'Athens', postcode: '10563' },
  ES: { country: 'ES', state: 'M', city: 'Madrid', postcode: '28013' },
};

/** "CY 1065", or with a region as WooCommerce writes it: "ES:M 28013". */
export function parseAddress(text: string): Address | undefined {
  const m = /^([a-z]{2})(?::([a-z0-9-]+))?\s+(\S.*)$/i.exec(text);
  return m ? { country: m[1]!.toUpperCase(), state: m[2]?.toUpperCase(), postcode: m[3]! } : undefined;
}

/** True when the shop has an address, has looked for delivery options and found none. */
const noDelivery = (cart: StoreCart) =>
  cart.needs_shipping === true &&
  cart.has_calculated_shipping === true &&
  Array.isArray(cart.shipping_rates) &&
  cart.shipping_rates.some((p) => Array.isArray(p.shipping_rates) && p.shipping_rates.length === 0);

/**
 * Can the order be delivered at all? The address is typed in as a customer would (it lives in this
 * visit's cart only). No option for an address the owner named is an outage. For any other address it
 * may be one, or a shop that delivers around the corner only: nothing a visitor can see tells the two
 * apart, so that is remembered and reported as "not tested" after everything else was checked.
 * Many shops guess the first country from where the visitor is, and this monitor may run anywhere: an
 * empty list for a country that may be a guess is only noted with the results, not reported.
 */
async function checkDelivery(ctx: StepContext, deliverTo: string | undefined): Promise<void> {
  const wanted = deliverTo ? parseAddress(deliverTo) : undefined;
  if (deliverTo && !wanted) throw new NotTestedError(`The option deliverTo ("${deliverTo}") is not an address JourneyGuard understands. Write the country code and a postcode, e.g. "CY 1065".`);
  const answer = await readCart(ctx);
  const cart = answer?.cart;
  if (!cart || !cart.needs_shipping || (!wanted && !noDelivery(cart))) return;
  const country = cart.shipping_address?.country ?? '';
  // No customer has said where the parcel goes, so an empty list of delivery options means nothing.
  if (!wanted && !country) return;
  const address = wanted ?? CAPITALS[country];
  if (!address) {
    ctx.info.deliveryNotChecked = country;
    return;
  }
  const askFor = async (to: Partial<Address>): Promise<StoreCart | undefined> => {
    const res = await ctx.page.request
      .post(resolveUrl(ctx.baseUrl, `${CART_API}/update-customer`), {
        failOnStatusCode: false,
        timeout: ctx.timeoutMs,
        headers: { ...ctx.siteHeaders, ...(answer?.nonce ? { Nonce: answer.nonce } : {}) },
        data: { shipping_address: { address_1: '1 Test Street', state: '', ...to } },
      })
      .catch(() => undefined);
    return res?.ok() ? ((await res.json().catch(() => undefined)) as StoreCart | undefined) : undefined;
  };
  const updated = await askFor(address);
  if (wanted && !updated) throw new NotTestedError(`The shop did not accept the address of the option deliverTo ("${deliverTo}"), so delivery could not be checked.`);
  if (!noDelivery(updated ?? cart)) return;
  const place = [address.city, address.postcode, `(${address.country})`].filter(Boolean).join(' ');
  if (wanted) throw new StepError(`The shop offers no delivery option to ${place}, so customers there cannot complete an order`);
  let elsewhere = false;
  for (const other of Object.values(CAPITALS).filter((a) => a !== address)) {
    const there = await askFor(other);
    elsewhere = (there?.shipping_rates ?? []).some((p) => (p.shipping_rates ?? []).length > 0);
    if (elsewhere) break;
  }
  // The rest of the checkout is looked at with the address it opened with.
  await askFor({ city: '', postcode: '', ...cart.shipping_address });
  if (elsewhere) ctx.info.deliveryNotChecked = country;
  else runOf(ctx).deliveryUnsure = `The shop offers no delivery option to ${place}, so this order could not be completed there. If you deliver to certain areas only, set deliverTo to an address you deliver to.`;
}

const deliveryKnown: Step = {
  name: 'The order can be delivered',
  custom: async (ctx) => {
    const unsure = runOf(ctx).deliveryUnsure;
    if (unsure) throw new NotTestedError(unsure);
  },
};

const pathOf = (ctx: StepContext, url: string) => new URL(url, ctx.baseUrl).pathname;
/** Whatever a product page shows (a cart that slides open, a checkout below the product), it is not that page of the shop. */
const onProductPage = (ctx: StepContext) => pathOf(ctx, ctx.page.url()) === pathOf(ctx, String(ctx.info.productUrl ?? ''));

/** True on the checkout: WooCommerce marks that page on its body, also when the form is missing; some themes leave the mark out. */
async function onCheckoutPage(ctx: StepContext): Promise<boolean> {
  if (onProductPage(ctx)) return false;
  return (await ctx.page.locator(['body.woocommerce-checkout:not(.woocommerce-cart)', ...CHECKOUT_FORM].join(', ')).count().catch(() => 0)) > 0;
}

/** The address of the page, without the parts that would put the product in the cart once more. */
function addressOf(page: Page): string {
  const url = new URL(page.url());
  for (const name of ['add-to-cart', 'quantity', 'variation_id']) url.searchParams.delete(name);
  url.hash = '';
  return url.toString();
}

/**
 * Runs in the page. A checkout in several steps has all its parts in the page and shows one of them. True
 * when a part is hidden because it belongs to another step: next to the hidden step there is a visible one
 * of the same kind, with fields to fill in.
 */
function inLaterStepInPage(selector: string): boolean {
  const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0;
  const parts = Array.from(document.querySelectorAll(selector));
  if (parts.some(shown)) return false;
  return parts.some((part) => {
    let step: Element = part;
    while (step.parentElement && step.parentElement !== document.body && !shown(step.parentElement)) step = step.parentElement;
    const kinds = Array.from(step.classList).filter((c) => !/^(?:form-row|col)/.test(c));
    // A login step stands before the form that holds the others.
    const form = step.parentElement?.matches('form') ? Array.from(step.parentElement.parentElement?.children ?? []) : [];
    return [...Array.from(step.parentElement?.children ?? []), ...form].some(
      (other) =>
        other !== step &&
        other.tagName === step.tagName &&
        kinds.some((c) => other.classList.contains(c)) &&
        shown(other) &&
        Array.from(other.querySelectorAll('input:not([type=hidden]), select, textarea')).some(shown),
    );
  });
}
const inLaterStep = (ctx: StepContext, selectors: string[]) => ctx.page.evaluate(inLaterStepInPage, selectors.join(', ')).catch(() => false);

/** Waits for a part of the checkout: on the screen, or in the page and waiting for its step. */
async function waitForPart(ctx: StepContext, selectors: string[]): Promise<'shown' | 'later' | 'missing'> {
  const part = locate(ctx.page, selectors);
  const deadline = Date.now() + ctx.timeoutMs;
  do {
    if (await part.isVisible().catch(() => false)) return 'shown';
    if (await inLaterStep(ctx, selectors)) {
      ctx.info.checkoutInSteps = true;
      return 'later';
    }
    await ctx.page.waitForTimeout(250);
  } while (Date.now() < deadline);
  return 'missing';
}

/** "See this part of the checkout", which also knows checkouts in several steps. */
async function see(ctx: StepContext, selectors: string[]): Promise<void> {
  if ((await waitForPart(ctx, selectors)) === 'missing') throw new StepError(`Element not visible after ${formatDuration(ctx.timeoutMs)}: ${truncate(selectors.join(' | '), 160)}`);
}

/** Runs in the page: WooCommerce shows "there are problems with your cart" and a way back instead of the form. */
function cartRefusedInPage(): boolean {
  if (document.querySelector('form.woocommerce-checkout, form.checkout, .wc-block-checkout, .cart-empty, .wc-empty-cart-message, .return-to-shop')) return false;
  return Array.from(document.querySelectorAll('.woocommerce a.wc-backward')).some((a) => a.getClientRects().length > 0);
}

/** The checkout never showed its form: says why, as far as the page tells. */
async function missingForm(ctx: StepContext, failedBefore: number): Promise<StepError> {
  // Block themes have a place for the shop's notices on every page; that one is not the checkout.
  const markup = await ctx.page.locator([...CHECKOUT_FORM, 'div.woocommerce:not(.widget, .wc-block-store-notices) .woocommerce-notices-wrapper'].join(', ')).count();
  if (markup === 0) return new StepError(`The checkout button opens ${new URL(ctx.page.url()).pathname}, and there is no checkout on that page`);
  if ((await ctx.page.locator('.wc-block-checkout').count()) > 0) {
    const scripts = ctx.failedRequests().slice(failedBefore).filter((r) => r.resourceType === 'script' && /\/plugins\/|\/wp-includes\//.test(r.url));
    const lost = scripts.find((r) => /checkout/i.test(r.url)) ?? scripts[0];
    if (lost) return new StepError(`The checkout form did not appear, because a script it needs did not load: ${lost.url} (${lost.status ? `HTTP ${lost.status}` : lost.failure})`);
  }
  const form = await locate(ctx.page, CHECKOUT_FORM).isVisible().catch(() => false);
  return new StepError(`Element not visible after ${formatDuration(ctx.timeoutMs)}: ${form ? 'email field of the checkout' : 'checkout form'}`);
}

/**
 * Variable products: pick a variation that can actually be bought, using the data WooCommerce prints
 * on the form, and set the attribute selects directly (swatch plugins hide them, so a normal
 * selectOption would wait forever).
 */
async function chooseVariations(ctx: StepContext): Promise<void> {
  const visible = locate(ctx.page, 'form.variations_form');
  const form = (await visible.count()) > 0 ? visible : ctx.page.locator('form.variations_form').first();
  if ((await form.count()) === 0) return;
  const result = await form.evaluate((el) => {
    type Variation = { attributes: Record<string, string>; is_in_stock?: boolean; is_purchasable?: boolean; variation_is_active?: boolean; variation_is_visible?: boolean };
    let variations: Variation[] | false = false;
    try {
      variations = JSON.parse(el.getAttribute('data-product_variations') || 'false') as Variation[] | false;
    } catch {
      variations = false;
    }
    const selects = Array.from(el.querySelectorAll('.variations select')) as HTMLSelectElement[];
    const choose = (attrs: Record<string, string>) => {
      for (const select of selects) {
        const wanted = attrs[select.name];
        const option = Array.from(select.options).find((o) => o.value && !o.disabled && (!wanted || o.value === wanted));
        if (!option) return false;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return true;
    };
    if (Array.isArray(variations)) {
      const buyable = variations.filter((v) => v.is_in_stock !== false && v.is_purchasable !== false && v.variation_is_active !== false && v.variation_is_visible !== false);
      if (!buyable.length) return 'none';
      return choose(buyable[0]!.attributes) ? 'chosen' : 'unmatched';
    }
    // Large products load variations over AJAX: fall back to the first available option of each attribute.
    return choose({}) ? 'guessed' : 'unmatched';
  });
  if (result === 'none') throw new StepError('No product is in stock and purchasable (every variation of the product is sold out)');
  ctx.info.variationSelected = true;
  // WooCommerce enables the button once it has matched the variation.
  await ctx.page
    .locator('.single_add_to_cart_button:not(.disabled):not(.wc-variation-selection-needed)')
    .filter({ visible: true })
    .first()
    .waitFor({ state: 'visible', timeout: ctx.timeoutMs })
    .catch(() => {
      // Without the variation list, the first options may simply be a sold-out combination.
      if (result !== 'chosen') {
        throw new NotTestedError(
          'This product loads its options on demand, so JourneyGuard could not tell which combination is in stock. Set productUrl to a simple product or one with fewer options.',
        );
      }
      throw new StepError('The product options could not be selected: the add-to-cart button stayed disabled');
    });
}

/**
 * Where is the cart? Already on it (shops set to "redirect to the cart after adding"), the URL
 * WooCommerce publishes in wc_add_to_cart_params, a cart link that is not "continue shopping",
 * or the default /cart/.
 */
async function findCartUrl(ctx: StepContext): Promise<string> {
  if (!onProductPage(ctx) && (await locate(ctx.page, CART_ITEMS).isVisible().catch(() => false))) return ctx.page.url();
  // Classic themes publish wc_add_to_cart_params.cart_url; block themes publish wcSettings.storePages.
  const fromParams = await ctx.page
    .evaluate(() => {
      const w = window as unknown as {
        wc_add_to_cart_params?: { cart_url?: string };
        wcSettings?: { storePages?: { cart?: { permalink?: string } } };
      };
      return w.wc_add_to_cart_params?.cart_url || w.wcSettings?.storePages?.cart?.permalink || undefined;
    })
    .catch(() => undefined);
  if (fromParams) return new URL(fromParams, ctx.page.url()).toString();
  const avoid = new Set([String(ctx.info.productUrl ?? ''), resolveUrl(ctx.baseUrl, '/shop/'), ctx.page.url()].map((u) => u.replace(/[?#].*$/, '')));
  for (const sel of CART_LINKS) {
    const href = await hrefOf(ctx, [sel]);
    if (href && !avoid.has(href.replace(/[?#].*$/, ''))) return href;
  }
  return resolveUrl(ctx.baseUrl, '/cart/');
}

/** The checkout's address: its button on the cart page, else what WooCommerce publishes, else the default. */
async function findCheckoutUrl(ctx: StepContext): Promise<string> {
  // The block cart draws its button a moment after its rows.
  await ctx.page.locator(CHECKOUT_LINKS.join(', ')).first().waitFor({ state: 'attached', timeout: Math.min(ctx.timeoutMs, 5_000) }).catch(() => undefined);
  const published = () =>
    ctx.page
      .evaluate(() => (window as unknown as { wcSettings?: { storePages?: { checkout?: { permalink?: string } } } }).wcSettings?.storePages?.checkout?.permalink || undefined)
      .catch(() => undefined);
  return (await hrefOf(ctx, CHECKOUT_LINKS)) ?? resolveUrl(ctx.baseUrl, (await published()) ?? '/checkout/');
}

async function clickAddToCart(ctx: StepContext): Promise<void> {
  const button = await buyButton(ctx);
  const form = await button.evaluateHandle((el) => el.closest('form'), undefined, { timeout: 5_000 }).then((h) => h.asElement() ?? undefined, () => undefined);
  const click: ClickTrace = { noticesBefore: await noticeTexts(ctx), form, formBefore: await formState(form), startedAt: Date.now(), doneAt: Infinity, dialog: false };
  runOf(ctx).click = click;
  ctx.page.on('dialog', (d) => {
    // With a listener of our own the browser waits for an answer. "Leave this page?" is not about the product.
    if (d.type() === 'beforeunload') return void d.accept().catch(() => undefined);
    click.dialog = true;
    void d.dismiss().catch(() => undefined);
  });
  await safeClick(ctx, button, 'add to cart button', ctx.timeoutMs);
  click.doneAt = Date.now();
  await ctx.page.waitForLoadState('load', { timeout: ctx.timeoutMs }).catch(() => undefined);
}

/** WooCommerce's grey sheet over the order button while it asks the shop for the totals. */
const ORDER_LOADER = '#payment > .blockUI.blockOverlay, .woocommerce-checkout-payment > .blockUI.blockOverlay, form.checkout > .blockUI.blockOverlay';

/** Remembers how the shop answers the classic checkout's own request, which starts while the page still loads. */
function watchOrderReview(ctx: StepContext): void {
  const run = runOf(ctx);
  ctx.page.on('response', (r) => {
    if (!/[?&]wc-ajax=update_order_review\b/.test(r.url())) return;
    void r
      .text()
      .catch(() => '')
      .then((body) => (run.orderReview = { status: r.status(), stale: body.trim() === '-1' }));
  });
}

/**
 * The classic checkout asks the shop for the totals as soon as it opens, and locks the order button
 * until the answer is there. When the answer is an error the button stays locked for ever, although it
 * is there to see. A slow shop only needs time.
 */
const orderButtonFree: Step = {
  name: 'The order button is not locked',
  custom: async (ctx) => {
    const loader = ctx.page.locator(ORDER_LOADER).first();
    // In a step that is not open yet the sheet cannot be seen; there only an error proves that it stays.
    const later = await inLaterStep(ctx, PLACE_ORDER);
    const locked = async () => (later ? (runOf(ctx).orderReview?.status ?? 0) >= 400 && (await loader.count()) > 0 : loader.isVisible().catch(() => false));
    const deadline = Date.now() + ctx.timeoutMs;
    let failed = 0;
    while (await locked()) {
      const answer = runOf(ctx).orderReview;
      // The answer and the sheet do not change in the same moment.
      failed = answer && answer.status >= 400 ? failed + 1 : 0;
      if (failed > 5 && answer) {
        // WordPress refuses an outdated page with "-1"; any other refusal may concern the monitor alone.
        if (!answer.stale && [403, 415, 429, 503].includes(answer.status)) {
          throw new NotTestedError(
            `A firewall blocked the monitor (HTTP ${answer.status}) on ${resolveUrl(ctx.baseUrl, '/?wc-ajax=update_order_review')}. Allow-list the monitor's IP address, or a secret header set for this site under "headers".`,
          );
        }
        throw new StepError(`The order button stays locked: the checkout asks the shop for the total and gets an error (HTTP ${answer.status} on /?wc-ajax=update_order_review)`);
      }
      if (Date.now() > deadline) throw new StepError(`The order button stays locked: the checkout was still loading after ${formatDuration(ctx.timeoutMs)}`);
      await ctx.page.waitForTimeout(400);
    }
  },
};

/** A method as the page shows it, with the labels of its own fields ("Card number", instalments). */
interface ShownMethod extends PaymentMethod {
  fields?: string;
}

/**
 * Runs in the page. Every method a customer can choose, as the shop itself pairs id and label: the
 * classic checkout gives each input a label of its own, the block checkout wraps the input in one.
 * Radio buttons inside a method (instalments, saved cards) are not methods. Empty while the list is
 * being loaded or refreshed, and for a checkout that offers express buttons only.
 */
function paymentMethodsInPage(): ShownMethod[] {
  const blockInput = 'input[type="radio"][name="radio-control-wc-payment-method-options"]';
  // The cover both checkouts lay over the list while they refresh it (not one inside a gateway's own fields).
  if (document.querySelector(`#payment > .blockOverlay, .wc-block-components-loading-mask ${blockInput}`)) return [];
  const inputs = document.querySelectorAll<HTMLInputElement>(
    `#payment li.wc_payment_method input[name="payment_method"], .wc-block-checkout__payment-method ${blockInput}`,
  );
  const inert = document.implementation.createHTMLDocument('');
  const methods: ShownMethod[] = [];
  for (const input of Array.from(inputs)) {
    const id = input.value.trim();
    if (!id || methods.some((m) => m.id === id)) continue;
    const option = input.closest('li.wc_payment_method, label');
    const label = Array.from(input.labels ?? [])[0] ?? option?.querySelector('label') ?? option;
    const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    // The secondary text of a block option (a description, a fee) is not its name.
    const shown = label?.querySelector('.wc-block-components-radio-control__label') ?? label;
    // The copy lives in a document of its own: a copied logo must not load, or run its handlers, in the shop's page.
    const name = shown ? inert.importNode(shown, true) : undefined;
    const picture = name?.querySelector('img[alt]:not([alt=""])')?.getAttribute('alt')?.trim();
    const full = text(name);
    // PayPal puts a "What is PayPal?" link inside its label.
    name?.querySelectorAll('a, script, style').forEach((el) => el.remove());
    const fields = Array.from(input.closest('li.wc_payment_method')?.querySelectorAll('.payment_box label') ?? []).map(text).join(' ');
    methods.push({ id, label: text(name) || full || picture || id, ...(fields ? { fields } : {}) });
  }
  return methods;
}

/** How long the list must stay the same before it is believed. */
const SETTLED_MS = 1_500;

/**
 * The methods on offer, once the list has not changed for a while: both checkouts refresh it after the
 * page has loaded, and a gateway may add itself late. Undefined when it does not settle. A method that
 * comes later still is read as absent, which is one reason why a single miss is never enough.
 */
async function readPaymentMethods(ctx: StepContext): Promise<ShownMethod[] | undefined> {
  const read = () => ctx.page.evaluate(paymentMethodsInPage).catch(() => [] as ShownMethod[]);
  const list = (methods: ShownMethod[]) => JSON.stringify(methods.map((m) => [m.id, m.label]));
  const deadline = Date.now() + Math.min(ctx.timeoutMs, 6_000);
  let before = list(await read());
  let since = Date.now();
  while (Date.now() < deadline) {
    await ctx.page.waitForTimeout(300);
    const now = await read();
    if (list(now) !== before) {
      before = list(now);
      since = Date.now();
    } else if (now.length && Date.now() - since >= SETTLED_MS) return now.map((m) => ({ ...m, label: truncate(m.label, 80) }));
  }
  return undefined;
}

/**
 * Ids of the methods that are the only answer to an entry of `expectPayments`: without them the check
 * fails. An entry that several methods answer ("card") would not notice one of them going. The labels
 * of a method's fields count, because they count in the check itself.
 */
export function soleMatches(methods: ShownMethod[], expectPayments: string[]): string[] {
  const text = (m: ShownMethod) => {
    const providers = GATEWAY_SIGNATURES.filter((g) => g.pattern.test(`payment_method_${m.id}`)).map((g) => g.name);
    return plain([m.label, m.id, m.fields ?? '', ...providers].join(' '));
  };
  const answers = expectPayments.map((entry) => methods.filter((m) => text(m).includes(plain(entry))));
  return methods.filter((m) => answers.some((a) => a.length === 1 && a[0] === m)).map((m) => m.id);
}

/**
 * Writes down what is on offer, so that a method that disappears is noticed. The last step of its stage:
 * by then the classic checkout has its answer about the totals, which draws the list again, however long
 * the shop took, and a stage that failed or could not be tested is not learned from.
 */
const rememberPayments = (expectPayments: string[], deliverTo: string | undefined): Step => ({
  name: 'Payment methods noted',
  custom: async (ctx) => {
    const offered = await readPaymentMethods(ctx);
    if (!offered) return;
    const product = new URL(String(ctx.info.productUrl));
    const expected = soleMatches(offered, expectPayments);
    // With plain permalinks every product has the path "/": the query string tells them apart. Another
    // address may bring other methods (cash on delivery in one country only), as another product does.
    const cart = product.pathname + product.search + (deliverTo ? ` > ${deliverTo.replace(/\s+/g, ' ').toUpperCase()}` : '');
    ctx.recordPayments({ cart, methods: offered.map(({ id, label: name }) => ({ id, label: name })), ...(expected.length ? { expected } : {}) });
  },
});

export const woocommercePreset: PresetBuilder = (options, { lang }) => {
  const shopPath = optStr(options, 'shopPath') ?? '/shop/';
  const productUrl = optStr(options, 'productUrl');
  const cartPath = optStr(options, 'cartPath');
  const checkoutPath = optStr(options, 'checkoutPath');
  // Methods that must stay on offer, e.g. [Viva, Κάρτα]: most local shops also offer cash on
  // delivery, so "at least one method" would never notice a dead card gateway.
  const expectPayments = optStrings(options, 'expectPayments');
  const paymentMemory = optBool(options, 'paymentMemory', true);
  // An address the shop delivers to, e.g. "CY 1065": then no delivery option there is an outage.
  const deliverTo = optStr(options, 'deliverTo');
  const payment = optBool(options, 'payment', true);

  return {
    name: label(lang, 'wooJourney'),
    stages: [
      {
        name: label(lang, 'website'),
        steps: [{ name: 'Homepage opens', goto: '/' }, noFatalErrors(), recordLoadTime('homepageLoadMs')],
      },
      {
        name: label(lang, 'products'),
        steps: [
          {
            name: 'Find a product in stock',
            custom: async (ctx) => {
              const run = runOf(ctx);
              run.products = productUrl ? [{ url: resolveUrl(ctx.baseUrl, productUrl) }] : await findProducts(ctx, shopPath);
              ctx.info.productUrl = run.products[0]!.url;
            },
          },
          { name: 'Product page opens', custom: (ctx) => openProduct(ctx, runOf(ctx)) },
          noFatalErrors(),
          { name: 'Add-to-cart button visible', custom: (ctx) => findButton(ctx, runOf(ctx)) },
        ],
      },
      {
        name: label(lang, 'addToCart'),
        steps: [
          {
            name: 'Choose product options',
            custom: async (ctx) => {
              await chooseVariations(ctx);
              await avoidRequiredFields(ctx, runOf(ctx));
            },
          },
          {
            name: 'Click add to cart',
            custom: clickAddToCart,
          },
          {
            name: 'Cart contains the product',
            custom: async (ctx) => {
              const run = runOf(ctx);
              const giveUp = Date.now() + ctx.timeoutMs * 2;
              for (;;) {
                // The click led to an error page: that is the answer, whatever the product asks for.
                await assertNoErrorPage(ctx);
                const { count, cart, refused } = await waitForCart(ctx, run);
                if (count === undefined) return;
                if (count > 0) {
                  ctx.info.cartItems = count;
                  if (cart?.needs_payment === false) ctx.info.freeOrder = true;
                  return;
                }
                await assertNoErrorPage(ctx);
                const empty = 'Clicked "add to cart" but the cart is still empty';
                // A crash, or a button that does nothing at all, is a fault of the shop. Fields that were
                // left empty do not explain it: whoever insists on them says so.
                const sent = sentByClick(run);
                const fault = sent.find((r) => r.fault && (r.page || r.cart))?.fault;
                if (fault) throw new StepError(`${empty}: the shop answered with an error (HTTP ${fault})`);
                if (!refused && run.click && !sent.length && !(await pageAnswered(run.click))) throw new StepError(empty);
                // The shop refused this product, or it has fields of its own that were left empty: that
                // may be its rule and not a fault, so what counts is whether another product can be bought.
                const own = run.asksInput;
                if ((refused || own) && Date.now() < giveUp && (await openNextProduct(ctx, run))) {
                  await avoidRequiredFields(ctx, run);
                  await clickAddToCart(ctx);
                  continue;
                }
                if (own) throw new NotTestedError(NEEDS_INPUT);
                throw new StepError(`${empty}${refused ? `: the shop says "${refused}"` : ''}`);
              }
            },
          },
          {
            name: 'Cart page lists the product',
            custom: async (ctx) => {
              // Some shops lead straight to the checkout, from the button or from the cart page. It lists the
              // products itself, so the cart page is passed over, as it is for customers.
              const leadsToCheckout = async () => {
                if (await onCheckoutPage(ctx)) runOf(ctx).checkoutUrl = addressOf(ctx.page);
                return runOf(ctx).checkoutUrl !== undefined;
              };
              if (!cartPath && (await leadsToCheckout())) return;
              const cartUrl = cartPath ? resolveUrl(ctx.baseUrl, cartPath) : await findCartUrl(ctx);
              if (cartUrl !== ctx.page.url()) await gotoUrl(ctx, cartUrl, ctx.timeoutMs);
              if (!(await leadsToCheckout())) ctx.info.cartUrl = cartUrl;
            },
          },
          noFatalErrors(),
          {
            name: 'Cart items visible',
            custom: async (ctx) => {
              if (runOf(ctx).checkoutUrl) return;
              const items = locate(ctx.page, CART_ITEMS);
              const deadline = Date.now() + ctx.timeoutMs;
              let empty = 0;
              while (Date.now() < deadline) {
                if (await items.isVisible().catch(() => false)) {
                  runOf(ctx).cartNotice = await errorNotice(ctx);
                  return;
                }
                // The shop has just confirmed the product. A moment of "empty" while the page is still being drawn is normal.
                empty = (await locate(ctx.page, EMPTY_CART).isVisible().catch(() => false)) ? empty + 1 : 0;
                if (empty > 5) throw new StepError('The cart page is empty although the product was added: the cart session was lost (often page caching on cart/checkout or a cookie problem)');
                await ctx.page.waitForTimeout(400);
              }
              throw new StepError(`Element not visible after ${formatDuration(ctx.timeoutMs)}: product in the cart`);
            },
          },
        ],
      },
      {
        name: label(lang, 'checkout'),
        steps: [
          {
            name: 'Checkout page opens',
            custom: async (ctx) => {
              const url = checkoutPath ? resolveUrl(ctx.baseUrl, checkoutPath) : (runOf(ctx).checkoutUrl ?? (await findCheckoutUrl(ctx)));
              watchOrderReview(ctx);
              const failedBefore = ctx.failedRequests().length;
              const response = await openPage(ctx, url, ctx.timeoutMs);
              // The block checkout renders asynchronously: wait for the form, the empty-cart state,
              // the "log in first" state or a refused cart, whichever shows up.
              const outcome = await Promise.race([
                waitForPart(ctx, EMAIL_FIELD).then((part) => (part === 'missing' ? 'unknown' : 'form')),
                locate(ctx.page, EMPTY_CART).waitFor({ state: 'visible', timeout: ctx.timeoutMs }).then(() => 'empty', () => 'unknown'),
                ctx.page.waitForFunction(loginRequiredInPage, undefined, { timeout: ctx.timeoutMs }).then((found) => found.jsonValue(), () => 'unknown'),
                ctx.page.waitForFunction(cartRefusedInPage, undefined, { timeout: ctx.timeoutMs }).then(() => 'refused', () => 'unknown'),
              ]);
              if (outcome === 'empty') {
                throw new StepError('Checkout sent us back to an empty cart: the cart session was lost (often page caching on cart/checkout or a cookie problem)');
              }
              // Far down a long page the error-page check would not look for it: name it here.
              if (outcome === 'php-fatal') throw new StepError('Page shows an error: PHP fatal error');
              // A members-only or wholesale shop is healthy: say what a guest cannot see instead of failing.
              if (outcome === 'login') {
                // A crashed page can still print a login form: an error page is a fault, whatever else it shows.
                await assertNoErrorPage(ctx);
                // WooCommerce ends the classic checkout with its "log in first" sentence, and so does
                // a page that died at that spot with a message. Only the first one was sent to the
                // end. The block checkout says it with a prompt of its own, which nothing else prints.
                const blockPrompt = (await ctx.page.locator('.wc-block-must-login-prompt').count()) > 0;
                if (!blockPrompt && !(await finishedByServer(response, CHECKOUT_WRAPPER))) throw new StepError(CUT_OFF);
                ctx.info.loginRequired = true;
                throw new NotTestedError(LOGIN_REQUIRED);
              }
              if (outcome === 'refused') {
                await assertNoErrorPage(ctx);
                const why = said(((await readCart(ctx))?.cart?.errors ?? []).map((e) => e.message)) ?? runOf(ctx).cartNotice;
                // Without a reason nobody can tell a rule of the shop from a fault.
                if (!why) throw new StepError('Checkout refuses the cart: it says there are problems with the items in it');
                throw new NotTestedError(`The shop does not accept this cart at checkout: "${why.replace(/[.\s]+$/, '')}". Set productUrl to a product that can be bought on its own, for example a more expensive one.`);
              }
              if (outcome === 'unknown') {
                await assertNoErrorPage(ctx);
                throw await missingForm(ctx, failedBefore);
              }
            },
          },
          noFatalErrors(),
          {
            name: 'Checkout form visible',
            custom: async (ctx) => {
              // While a login step comes first, the form holds nothing to see yet.
              if ((await inLaterStep(ctx, EMAIL_FIELD)) && (await locateAll(ctx.page, CHECKOUT_FORM).count()) > 0) return;
              await see(ctx, CHECKOUT_FORM);
            },
          },
          { name: 'Billing email field visible', custom: (ctx) => see(ctx, EMAIL_FIELD) },
          { name: 'Checkout reaches the shop', custom: assertCheckoutReachesShop },
          // Before the next step, which waits for late pop-ups: the two then share that time.
          { name: 'Delivery options', custom: (ctx) => checkDelivery(ctx, deliverTo) },
          {
            name: 'Checkout form can be used',
            custom: async (ctx) => {
              if (!(await inLaterStep(ctx, EMAIL_FIELD))) await assertNotCovered(ctx, locate(ctx.page, EMAIL_FIELD), 'email field of the checkout', ctx.timeoutMs);
            },
          },
          ...(payment ? [] : [orderButtonFree, deliveryKnown]),
        ],
      },
      payment
        ? {
            name: label(lang, 'payment'),
            steps: [
              {
                name: 'Payment methods offered',
                custom: async (ctx) => {
                  // WooCommerce hides payment for a zero total, so an empty list there is expected.
                  if (ctx.info.freeOrder) {
                    throw new NotTestedError('The cart total is zero, so checkout asks for no payment. Set productUrl to a paid product to check the payment methods.');
                  }
                  if ((await waitForPart(ctx, PAYMENT_METHODS)) === 'missing') {
                    if ((await ctx.page.locator(PAYMENT_METHOD_ITEMS).count()) > 0) throw new NotTestedError(PAYMENT_HIDDEN);
                    throw new StepError('Payment methods section did not appear on checkout');
                  }
                  // Classic and block checkouts both render a notice when no gateway is usable.
                  const text = await pageText(ctx);
                  if (
                    (await ctx.page.locator('.wc-block-checkout__no-payment-methods-notice').isVisible().catch(() => false)) ||
                    /no (available )?payment methods( available)?|δεν υπάρχουν διαθέσιμοι τρόποι πληρωμής/i.test(text)
                  ) {
                    throw new StepError('Checkout says there are no available payment methods');
                  }
                  // Block checkouts load payment methods asynchronously: give them the step timeout.
                  const deadline = Date.now() + ctx.timeoutMs;
                  // Count real methods only: the block's heading and loading placeholders are not one.
                  let methods = 0;
                  let refusals = 0;
                  while (Date.now() < deadline) {
                    if (await ctx.page.locator('.wc-block-checkout__no-payment-methods-notice').isVisible().catch(() => false)) {
                      throw new StepError('Checkout says there are no available payment methods');
                    }
                    methods = await ctx.page.locator(PAYMENT_METHOD_ITEMS).count();
                    // A checkout offering only express payments (Apple Pay, Google Pay, PayPal buttons) is fine too.
                    if (methods === 0 && (await ctx.page.locator('.wc-block-components-express-payment').isVisible().catch(() => false))) methods = 1;
                    if (methods > 0) break;
                    // The classic checkout says it in the list itself, in the language of the shop. The list is
                    // drawn again once the totals are there, so it has to stay like that for a moment.
                    refusals = (await ctx.page.locator('#payment .wc_payment_methods > li').count()) > 0 ? refusals + 1 : 0;
                    if (refusals > 5) throw new StepError('Checkout says there are no available payment methods');
                    await ctx.page.waitForTimeout(400);
                  }
                  if (methods === 0) throw new StepError('Checkout shows no payment method to choose');
                  const texts = (selector: string) => ctx.page.locator(selector).allInnerTexts().catch(() => [] as string[]);
                  const blockLabels = '.wc-block-checkout__payment-method .wc-block-components-radio-control__label';
                  // The fields a method shows ("Card number", instalments) have labels too: they name no method.
                  const names = await texts(`#payment .wc_payment_methods li label:not(.payment_box label), ${blockLabels}`);
                  if (names.length) ctx.info.paymentMethods = names.map((l) => l.trim()).filter(Boolean).join(', ');
                  const gateways = await detectGateways(ctx);
                  if (gateways.length) ctx.info.gateways = gateways.join(', ');
                  if (expectPayments.length) {
                    // Here the labels of the fields count as well: an entry such as "card" may be answered
                    // only by the "Card number" field of a gateway titled "Online payment".
                    const labels = await texts(`#payment .wc_payment_methods li label, ${blockLabels}`);
                    // Only methods a customer can pick count: a leftover Stripe script or a "We accept
                    // PayPal" logo in the footer must not hide a gateway that has gone.
                    const ids = await ctx.page
                      .locator('#payment li.wc_payment_method input[name="payment_method"], .wc-block-checkout__payment-method input[type=radio]')
                      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
                      .catch(() => [] as string[]);
                    const single = await ctx.page.locator('.wc-block-checkout__payment-method .wc-block-components-payment-method-label').allInnerTexts().catch(() => [] as string[]);
                    const idText = ids.map((id) => `payment_method_${id}`).join('\n');
                    const fromIds = GATEWAY_SIGNATURES.filter((g) => g.pattern.test(idText)).map((g) => g.name);
                    const offered = plain(`${labels.join(' ')} ${single.join(' ')} ${ids.join(' ')} ${fromIds.join(' ')}`);
                    const missing = expectPayments.filter((m) => !offered.includes(plain(m)));
                    if (missing.length) {
                      throw new StepError(
                        `Expected payment method is missing: ${missing.join(', ')} (offered: ${String(ctx.info.paymentMethods ?? 'none')})`,
                      );
                    }
                  }
                },
              },
              { name: 'Place-order button present (not clicked)', custom: (ctx) => see(ctx, PLACE_ORDER) },
              orderButtonFree,
              deliveryKnown,
              ...(paymentMemory ? [rememberPayments(expectPayments, deliverTo)] : []),
            ],
          }
        : { name: label(lang, 'payment'), steps: [], notTestedReason: label(lang, 'paymentDisabled') },
      { name: label(lang, 'placeOrder'), steps: [], notTestedReason: label(lang, 'safeMode') },
    ],
  };
};
