import type { Response } from 'playwright';
import type { PaymentMethod, StepContext } from '../types.js';
import { gotoUrl, locate, NotTestedError, openPage, safeClick, StepError } from '../steps.js';
import { resolveUrl, truncate } from '../util.js';
import { assertNoErrorPage, detectGateways, GATEWAY_SIGNATURES, hrefOf, noFatalErrors, pageText, plain, pollJson, recordLoadTime } from './common.js';
import { label, optBool, optStr, optStrings, type PresetBuilder } from './options.js';

interface StoreProduct {
  name: string;
  permalink: string;
  type: string;
  is_purchasable?: boolean;
  is_in_stock?: boolean;
  prices?: { price?: string };
}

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
const CART_ITEMS = ['.woocommerce-cart-form .cart_item', 'tr.cart_item', '.wc-block-cart-items__row', '.wc-block-cart-item'];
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
const EMPTY_CART = ['.cart-empty', '.wc-empty-cart-message', '.wc-block-cart__empty-cart__title', '.wc-block-checkout-empty', '.wc-block-checkout-empty__title'];
/** Said (and translated in i18n.ts) when the shop sells to logged-in customers only. */
const LOGIN_REQUIRED =
  'The shop requires customers to log in before checkout, so the guest check stops here. The checkout form and the payment methods were not checked: JourneyGuard never logs in.';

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

/** Said when the classic checkout stops where its form belongs and the server never finished the page. */
const CUT_OFF = 'The checkout page is cut off where the checkout form belongs: the server stopped before it finished the page (often a plugin that ends the page early, or a PHP error)';

/**
 * True when the raw answer of the server carries the closing html tag after the checkout wrapper.
 * The browser closes every open tag by itself, so the page it shows always looks complete; only the
 * bytes that were sent tell a finished page from one that was cut off while it was being built, and
 * a page that was cut off has no closing tag at all. What follows the tag says nothing: page caches
 * sign there, and statistics snippets or a notice printed at shutdown land there too. An answer that
 * cannot be read is not a finished page.
 */
async function finishedByServer(response: Response | null): Promise<boolean> {
  const body = (response ? await response.text().catch(() => '') : '').toLowerCase();
  const wrapper = body.search(/<div[^>]*\sclass=["']?[^"'>]*\bwoocommerce\b/);
  return body.lastIndexOf('</html>') > wrapper;
}

async function findProductUrl(ctx: StepContext, shopPath: string): Promise<string> {
  // 1) The WooCommerce Store API lists products without depending on the theme's markup.
  const api = resolveUrl(ctx.baseUrl, '/wp-json/wc/store/v1/products?per_page=20');
  const res = await ctx.page.request.get(api, { failOnStatusCode: false, timeout: ctx.timeoutMs, headers: ctx.siteHeaders }).catch(() => undefined);
  if (res?.ok()) {
    const list = (await res.json().catch(() => [])) as StoreProduct[];
    if (Array.isArray(list)) {
      const buyable = list.filter((p) => p.is_purchasable !== false && p.is_in_stock !== false);
      // A free product skips payment at checkout, so prefer one with a price.
      const paid = (p: StoreProduct) => Number(p.prices?.price ?? 1) > 0;
      const pick =
        buyable.find((p) => p.type === 'simple' && paid(p)) ??
        buyable.find((p) => p.type === 'variable' && paid(p)) ??
        buyable.find((p) => p.type === 'simple') ??
        buyable.find((p) => p.type === 'variable') ??
        // Subscriptions, bundles, bookings…: their pages use the same add-to-cart button.
        buyable.find((p) => p.type !== 'external' && p.type !== 'grouped');
      if (pick) {
        ctx.info.product = pick.name;
        return pick.permalink;
      }
      if (list.length > 0 && !buyable.length) throw new StepError('No product is in stock and purchasable');
      if (list.length > 0) {
        throw new NotTestedError('No product can be added to the cart directly (only external or grouped products). Set productUrl to a product customers buy here.');
      }
    }
  }
  // 2) Fall back to the shop page and the first product link.
  await gotoUrl(ctx, shopPath, ctx.timeoutMs);
  const link = locate(ctx.page, PRODUCT_LINKS);
  try {
    await link.waitFor({ state: 'attached', timeout: ctx.timeoutMs });
  } catch {
    throw new StepError(`No products found on ${shopPath}`);
  }
  const href = await link.getAttribute('href');
  if (!href) throw new StepError('Product link has no address');
  return new URL(href, ctx.page.url()).toString();
}

/**
 * Variable products: pick a variation that can actually be bought, using the data WooCommerce prints
 * on the form, and set the attribute selects directly (swatch plugins hide them, so a normal
 * selectOption would wait forever).
 */
async function chooseVariations(ctx: StepContext): Promise<void> {
  const form = ctx.page.locator('form.variations_form').first();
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
  if (await locate(ctx.page, CART_ITEMS).isVisible().catch(() => false)) return ctx.page.url();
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

export const woocommercePreset: PresetBuilder = (options, { lang }) => {
  const shopPath = optStr(options, 'shopPath') ?? '/shop/';
  const productUrl = optStr(options, 'productUrl');
  const cartPath = optStr(options, 'cartPath');
  const checkoutPath = optStr(options, 'checkoutPath');
  // Methods that must stay on offer, e.g. [Viva, Κάρτα]: most local shops also offer cash on
  // delivery, so "at least one method" would never notice a dead card gateway.
  const expectPayments = optStrings(options, 'expectPayments');
  const paymentMemory = optBool(options, 'paymentMemory', true);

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
              ctx.info.productUrl = productUrl ? resolveUrl(ctx.baseUrl, productUrl) : await findProductUrl(ctx, shopPath);
            },
          },
          { name: 'Product page opens', custom: (ctx) => gotoUrl(ctx, String(ctx.info.productUrl), ctx.timeoutMs) },
          noFatalErrors(),
          { name: 'Add-to-cart button visible', expectVisible: ADD_TO_CART },
        ],
      },
      {
        name: label(lang, 'addToCart'),
        steps: [
          { name: 'Choose product options', custom: chooseVariations },
          {
            name: 'Click add to cart',
            custom: async (ctx) => {
              await safeClick(ctx, locate(ctx.page, ADD_TO_CART), 'add to cart button', ctx.timeoutMs);
              await ctx.page.waitForLoadState('load', { timeout: ctx.timeoutMs }).catch(() => undefined);
            },
          },
          {
            name: 'Cart contains the product',
            custom: async (ctx) => {
              const api = resolveUrl(ctx.baseUrl, '/wp-json/wc/store/v1/cart');
              const result = await pollJson(ctx, api, (b) => Number((b as { items_count?: number })?.items_count) > 0, ctx.timeoutMs);
              if (result && result.status !== 404 && result.status < 400) {
                const cart = result.body as { items_count?: number; needs_payment?: boolean };
                const count = Number(cart?.items_count ?? 0);
                if (count < 1) throw new StepError('Clicked "add to cart" but the cart is still empty');
                ctx.info.cartItems = count;
                if (cart.needs_payment === false) ctx.info.freeOrder = true;
                return;
              }
              // Store API disabled: rely on the theme's success notice instead.
              const notice = locate(ctx.page, ['.woocommerce-message', 'a.added_to_cart', '.wc-block-components-notice-banner.is-success']);
              try {
                await notice.waitFor({ state: 'visible', timeout: ctx.timeoutMs });
              } catch {
                throw new StepError('No confirmation that the product was added to the cart');
              }
            },
          },
          {
            name: 'Cart page lists the product',
            custom: async (ctx) => {
              const cartUrl = cartPath ? resolveUrl(ctx.baseUrl, cartPath) : await findCartUrl(ctx);
              ctx.info.cartUrl = cartUrl;
              if (cartUrl !== ctx.page.url()) await gotoUrl(ctx, cartUrl, ctx.timeoutMs);
            },
          },
          noFatalErrors(),
          { name: 'Cart items visible', expectVisible: CART_ITEMS },
        ],
      },
      {
        name: label(lang, 'checkout'),
        steps: [
          {
            name: 'Checkout page opens',
            custom: async (ctx) => {
              const url = checkoutPath
                ? resolveUrl(ctx.baseUrl, checkoutPath)
                : ((await hrefOf(ctx, CHECKOUT_LINKS)) ?? resolveUrl(ctx.baseUrl, '/checkout/'));
              const response = await openPage(ctx, url, ctx.timeoutMs);
              // The block checkout renders asynchronously: wait for the form, the empty-cart state
              // or the "log in first" state, whichever shows up.
              const outcome = await Promise.race([
                locate(ctx.page, EMAIL_FIELD).waitFor({ state: 'visible', timeout: ctx.timeoutMs }).then(() => 'form', () => 'unknown'),
                locate(ctx.page, EMPTY_CART).waitFor({ state: 'visible', timeout: ctx.timeoutMs }).then(() => 'empty', () => 'unknown'),
                ctx.page.waitForFunction(loginRequiredInPage, undefined, { timeout: ctx.timeoutMs }).then((found) => found.jsonValue(), () => 'unknown'),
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
                if (!blockPrompt && !(await finishedByServer(response))) throw new StepError(CUT_OFF);
                ctx.info.loginRequired = true;
                throw new NotTestedError(LOGIN_REQUIRED);
              }
            },
          },
          noFatalErrors(),
          { name: 'Checkout form visible', expectVisible: CHECKOUT_FORM },
          { name: 'Billing email field visible', expectVisible: EMAIL_FIELD },
        ],
      },
      optBool(options, 'payment', true)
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
                  const box = locate(ctx.page, PAYMENT_METHODS);
                  try {
                    await box.waitFor({ state: 'visible', timeout: ctx.timeoutMs });
                  } catch {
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
                  while (Date.now() < deadline) {
                    if (await ctx.page.locator('.wc-block-checkout__no-payment-methods-notice').isVisible().catch(() => false)) {
                      throw new StepError('Checkout says there are no available payment methods');
                    }
                    methods = await ctx.page.locator(PAYMENT_METHOD_ITEMS).count();
                    // A checkout offering only express payments (Apple Pay, Google Pay, PayPal buttons) is fine too.
                    if (methods === 0 && (await ctx.page.locator('.wc-block-components-express-payment').isVisible().catch(() => false))) methods = 1;
                    if (methods > 0) break;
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
                  if (paymentMemory) {
                    const offered = await readPaymentMethods(ctx);
                    const product = new URL(String(ctx.info.productUrl));
                    const expected = soleMatches(offered ?? [], expectPayments);
                    // With plain permalinks every product has the path "/": the query string tells them apart.
                    if (offered) ctx.recordPayments({ cart: product.pathname + product.search, methods: offered.map(({ id, label: name }) => ({ id, label: name })), ...(expected.length ? { expected } : {}) });
                  }
                },
              },
              { name: 'Place-order button present (not clicked)', expectVisible: PLACE_ORDER },
            ],
          }
        : { name: label(lang, 'payment'), steps: [], notTestedReason: label(lang, 'paymentDisabled') },
      { name: label(lang, 'placeOrder'), steps: [], notTestedReason: label(lang, 'safeMode') },
    ],
  };
};
