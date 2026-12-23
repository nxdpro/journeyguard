import type { Response } from 'playwright';
import type { StepContext } from '../types.js';
import { gotoUrl, locate, locateAll, NotTestedError, openPage, safeClick, StepError } from '../steps.js';
import { resolveUrl } from '../util.js';
import {
  addFailed,
  assertNoErrorPage,
  CART_EMPTY,
  CART_LOST,
  CHECKOUT_LOST_CART,
  CUT_OFF,
  fieldsInPage,
  finishedByServer,
  hrefOf,
  LOGIN_REQUIRED,
  NO_BUTTON,
  NO_FORM,
  noFatalErrors,
  NONE_FOUND,
  noneOf,
  NOT_A_PRODUCT,
  oneLine,
  outOfTime,
  PERSONALISED,
  PINNED_SOLD_OUT,
  recordLoadTime,
  refusedToAdd,
  searchDeadline,
  sentBack,
  SOLD_OUT,
  spread,
  spreadPages,
  timeLeft,
  TOO_SLOW,
  UNKNOWN_CHECKOUT,
} from './common.js';
import { label, optBool, optRecord, optStr, optStrings, type PresetBuilder } from './options.js';
import { paymentAsGuest } from './prestashop-payment.js';

/** Works with the themes that come with PrestaShop and with those made from them: its own scripts need these names. */
const ADD_TO_CART = ['#add-to-cart-or-refresh [data-button-action="add-to-cart"]', '.js-product-add-to-cart [data-button-action="add-to-cart"]'];
const PRODUCT_LINKS = '.js-product-miniature a[href], article[data-id-product] a[href]';
const CART_LINES = ['.js-cart-line-product-quantity', 'body#cart .cart-item', 'body#cart .product-line'];
const CHECKOUT_LINKS = ['.js-cart-detailed-actions a.btn-primary', '.cart-detailed-actions a[href]'];

const CATALOG_MODE = 'The shop is in catalog mode: its products are shown, but nobody can buy them';
const PRICES_HIDDEN =
  'The shop shows its prices only to customers who are logged in, so a guest cannot buy anything and the check stops here. The cart, the checkout and the payment methods were not checked: JourneyGuard never logs in.';
const TOO_OLD = 'This shop runs PrestaShop 1.6 or older. The prestashop preset needs version 1.7 or newer, so the purchase was not checked.';
const BELOW_MINIMUM =
  'The cart is below the minimum order amount of this shop, so the checkout cannot be opened with this product. Set productUrl to a dearer product.';

/** What PrestaShop prints about itself in every normal page (var prestashop = {...}), as far as it is needed here. */
interface ShopData {
  cart?: string;
  order?: string;
  category?: string;
  newProducts?: string;
  sitemap?: string;
  catalog?: boolean;
  showPrices?: boolean;
  minimal?: number;
  itemsInCart?: number;
  belowMinimum?: boolean;
  tooOld?: boolean;
}

/** Reads window.prestashop. The addresses in it are the shop's real ones: a Greek shop has /καλάθι and /παραγγελία. */
async function shopData(ctx: StepContext): Promise<ShopData> {
  return ctx.page
    .evaluate((): ShopData => {
      type Pages = Record<string, string | undefined>;
      const w = window as unknown as {
        prestashop?: {
          urls?: { pages?: Pages };
          configuration?: { is_catalog?: boolean; show_prices?: boolean };
          cart?: { products_count?: number; minimalPurchase?: number; minimalPurchaseRequired?: string };
        };
        baseUri?: string;
      };
      const p = w.prestashop;
      if (!p?.urls) {
        // 1.6 and older print other globals and name themselves in the generator tag; 1.7 and newer do not.
        const generator = document.querySelector('meta[name="generator"]')?.getAttribute('content') ?? '';
        return { tooOld: typeof w.baseUri === 'string' && /prestashop/i.test(generator) };
      }
      const pages = p.urls.pages ?? {};
      return {
        cart: pages.cart,
        order: pages.order,
        category: pages.category,
        newProducts: pages.new_products,
        sitemap: pages.sitemap,
        catalog: p.configuration?.is_catalog === true,
        showPrices: p.configuration?.show_prices,
        minimal: Number(p.cart?.minimalPurchase ?? 0),
        itemsInCart: p.cart?.products_count,
        belowMinimum: !!p.cart?.minimalPurchaseRequired,
      };
    })
    .catch(() => ({}));
}

/** index.php?controller=... works with friendly addresses on or off, whatever the language. */
const controller = (ctx: StepContext, name: string) => resolveUrl(ctx.baseUrl, `/index.php?controller=${name}`);

export function withParams(url: string, params: Record<string, string>): string {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

export interface ListedProduct {
  name?: string;
  url: string;
  add_to_cart_url?: string | null;
  price_amount?: number;
}

const price = (p: ListedProduct) => Number(p.price_amount ?? 0);
const hasOptions = (p: ListedProduct) => p.url.includes('#/');
/** The minimum order amount is meant without tax and the listed price has it: leave room for that. */
const dearEnough = (p: ListedProduct, minimal: number) => price(p) > 0 && price(p) >= minimal * 1.3;

/**
 * The products that can be bought as they are, the best one to test first: with a price (a free one
 * skips the payment), dear enough for the shop's minimum order amount when there is one, and without
 * options to choose from.
 */
export function rankProducts(products: ListedProduct[], minimal = 0): ListedProduct[] {
  const buyable = products.filter((p) => p.url && p.add_to_cart_url);
  const good = buyable.filter((p) => dearEnough(p, minimal));
  const rest = buyable.filter((p) => !dearEnough(p, minimal)).sort((a, b) => price(b) - price(a));
  // An address with "#/" is a product with options (size, colour): one without is simpler to buy.
  return [...good.filter((p) => !hasOptions(p)), ...good.filter(hasOptions), ...rest];
}

/**
 * The shop's own list of products, page by page, as its category filters ask for it. `read` says
 * whether the shop has such a list, `complete` is false when pages were left out or could not be read.
 */
async function* listPages(ctx: StepContext, address: string, deadline: number, list: { read: boolean; complete: boolean }): AsyncGenerator<ListedProduct[]> {
  const get = (url: string) =>
    ctx.page.request
      .get(url, { failOnStatusCode: false, timeout: timeLeft(ctx, deadline), headers: { ...ctx.siteHeaders, accept: 'application/json' } })
      .catch(() => undefined);
  // The first answer tells the final address: a redirect to the friendly one drops the parameters.
  const first = await get(withParams(address, { 'from-xhr': '1' }));
  if (!first?.ok()) return;
  let pages = [1];
  let count = 1;
  for (let i = 0; i < pages.length; i++) {
    const res = await get(withParams(first.url(), { 'from-xhr': '1', resultsPerPage: '50', page: String(pages[i]) }));
    const body = (res?.ok() ? await res.json().catch(() => undefined) : undefined) as { products?: ListedProduct[]; pagination?: { pages_count?: number } } | undefined;
    if (!Array.isArray(body?.products)) return;
    list.read = true;
    if (i === 0) {
      count = Number(body.pagination?.pages_count ?? 1);
      pages = spreadPages(count, 4);
    }
    yield body.products.filter((p) => typeof p?.url === 'string');
  }
  list.complete = pages.length >= count;
}

/** Links to the shop's categories. Runs in the page. The sitemap has all of them, the menu those the owner put there. */
function categoriesInPage(html: string | undefined): string[] {
  const doc = html === undefined ? document : new DOMParser().parseFromString(html, 'text/html');
  const selector = html === undefined ? '[id^="category-"] > a[href], [data-id^="category-"] a[href]' : 'a[id^="category-page-"][href]';
  const urls = Array.from(doc.querySelectorAll(selector)).map((a) => new URL(a.getAttribute('href')!, location.href));
  return [...new Set(urls.filter((u) => u.host === location.host).map(String))];
}

/** A download or a voucher: PrestaShop asks for no delivery, and some payment methods are not offered for it. */
export const isVirtual = (html: string): boolean => /(?:&quot;|")is_virtual(?:&quot;|"):(?:&quot;|")?(\d)/.exec(html)?.[1] === '1';

export interface ProductPage {
  /** The page's own add-to-cart button, not one of the related products. */
  button: 'enabled' | 'disabled' | 'none';
  /** The product needs a text or a picture from the customer first. */
  personalised: boolean;
  /** Options to choose from: { "group[1]": ["1", "2"] }. */
  groups: Record<string, string[]>;
}

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}=["']([^"']*)["']`, 'i').exec(tag)?.[1];

/** Reads a product page, or the parts of one that PrestaShop sends when an option is changed. */
export function readProductPage(html: string): ProductPage {
  const start = html.search(/id=["']add-to-cart-or-refresh["']|class=["'][^"']*js-product-add-to-cart\b/i);
  // A whole page without the form is no product page, whatever buttons its listings have.
  const own = start >= 0 ? html.slice(start) : /<body\b/i.test(html) ? '' : html;
  const button = /<button\b[^>]*data-button-action=["']add-to-cart["'][^>]*>/i.exec(own)?.[0];
  // A disabled button can say so with or without a value.
  const disabled = !!button && /\sdisabled(?=[\s=>/])/i.test(button.replace(/=("[^"]*"|'[^']*')/g, '=""'));
  const groups: Record<string, string[]> = {};
  const add = (name: string, value: string | undefined) => {
    if (value) (groups[name] ??= []).push(value);
  };
  for (const [, name, options] of own.matchAll(/<select\b[^>]*\sname=["'](group\[\d+\])["'][^>]*>([\s\S]*?)<\/select>/gi)) {
    for (const [tag] of options!.matchAll(/<option\b[^>]*>/gi)) add(name!, attribute(tag, 'value'));
  }
  for (const [tag] of own.matchAll(/<input\b[^>]*\sname=["']group\[\d+\]["'][^>]*>/gi)) add(attribute(tag, 'name')!, attribute(tag, 'value'));
  return {
    button: !button ? 'none' : disabled ? 'disabled' : 'enabled',
    personalised: /&quot;customizable&quot;:(?:&quot;)?2\b/.test(html) && /&quot;availability&quot;:&quot;(?:in_stock|available|last_remaining_items)&quot;/.test(html),
    groups,
  };
}

/** The combinations of the options, at most `max` of them. */
export function combinations(groups: Record<string, string[]>, max: number): { list: Record<string, string>[]; complete: boolean } {
  let list: Record<string, string>[] = [{}];
  for (const [name, values] of Object.entries(groups)) list = list.flatMap((c) => values.map((v) => ({ ...c, [name]: v }))).slice(0, max + 1);
  return { list: list.slice(0, max), complete: list.length <= max };
}

type Answer = { state: 'buyable'; url: string; chosen: boolean } | { state: 'sold-out' | 'personalised' | 'no-button' | 'unsure' };

/**
 * Can this product be bought, and at which address? PrestaShop preselects one combination, and when
 * that one is sold out the button is disabled although others are in stock. So the shop is asked for
 * the other combinations, the way its page does when a customer changes an option.
 */
async function howToBuy(ctx: StepContext, url: string, html: string, deadline: number): Promise<Answer> {
  const page = readProductPage(html);
  if (page.button === 'enabled') return { state: 'buyable', url, chosen: Object.keys(page.groups).length > 0 };
  if (page.personalised) return { state: 'personalised' };
  if (page.button === 'none') return { state: 'no-button' };
  if (!Object.keys(page.groups).length) return { state: 'sold-out' };
  const form = html.slice(Math.max(0, html.search(/id=["']add-to-cart-or-refresh["']/i)));
  const hidden = (name: string) => {
    const tag = new RegExp(`<input\\b[^>]*\\sname=["']${name}["'][^>]*>`, 'i').exec(form)?.[0];
    return (tag && attribute(tag, 'value')) ?? '';
  };
  const { list, complete } = combinations(page.groups, 24);
  for (const choice of list) {
    if (outOfTime(deadline)) return { state: 'unsure' };
    const res = await ctx.page.request
      .post(withParams(controller(ctx, 'product'), { id_product: hidden('id_product'), ...choice }), {
        failOnStatusCode: false,
        timeout: timeLeft(ctx, deadline),
        headers: { ...ctx.siteHeaders, accept: 'application/json' },
        form: { ajax: '1', action: 'refresh', quickview: '0', token: hidden('token'), id_product: hidden('id_product'), qty: '1', quantity_wanted: '1', ...choice },
      })
      .catch(() => undefined);
    const part = (res?.ok() ? await res.json().catch(() => undefined) : undefined) as { product_add_to_cart?: string; product_url?: string } | undefined;
    if (!part?.product_add_to_cart) return { state: 'unsure' };
    if (readProductPage(part.product_add_to_cart).button === 'enabled' && part.product_url) return { state: 'buyable', url: part.product_url, chosen: true };
  }
  return { state: complete ? 'sold-out' : 'unsure' };
}

const ROOT_CATEGORY = '2';
const MAX_CATEGORIES = 40;
/** Categories that are still looked at once there is a product to fall back on. */
const MORE_CATEGORIES = 8;
/** Product pages that are opened to find one that is delivered. */
const MAX_VIRTUAL = 12;

/** Finds a product a guest can buy now. */
async function findProduct(ctx: StepContext, shop: ShopData, categoryPath: string | undefined): Promise<void> {
  const minimal = shop.minimal ?? 0;
  const deadline = searchDeadline(ctx);
  // Leaves time to look at the products themselves.
  const listsEnd = deadline - ctx.timeoutMs;
  const take = (p: ListedProduct, url = p.url) => {
    if (p.name) ctx.info.product = p.name;
    ctx.info.productUrl = url;
  };
  const productPage = async (p: ListedProduct) => {
    const res = await ctx.page.request.get(p.url.replace(/#.*$/, ''), { failOnStatusCode: false, timeout: timeLeft(ctx, deadline), headers: ctx.siteHeaders }).catch(() => undefined);
    return res?.ok() ? await res.text().catch(() => '') : undefined;
  };

  const found = new Map<string, ListedProduct>();
  const virtual: ListedProduct[] = [];
  let complete = true;
  let lists = 0;
  /** True when it has found the product to test. */
  const search = async (source: string): Promise<boolean> => {
    const list = { read: false, complete: false };
    for await (const page of listPages(ctx, new URL(source, ctx.page.url()).toString(), listsEnd, list)) {
      const fresh = page.filter((p) => !found.has(p.url));
      for (const p of fresh) found.set(p.url, p);
      const good = rankProducts(fresh, minimal).filter((p) => dearEnough(p, minimal));
      // A product with options is never a download, so those are looked at however many downloads there are.
      for (const p of [...spread(good.filter((p) => !hasOptions(p)), MAX_VIRTUAL - virtual.length), ...good.filter(hasOptions)]) {
        // The list does not say which products are downloads. A product that is delivered says more about the shop.
        if (!isVirtual((await productPage(p)) ?? '')) {
          take(p);
          return true;
        }
        virtual.push(p);
      }
    }
    if (list.read) lists++;
    if (!list.complete) complete = false;
    return false;
  };

  if (categoryPath) {
    if (await search(resolveUrl(ctx.baseUrl, categoryPath))) return;
  } else {
    // The root category lists the whole shop, or, depending on the filter module and its settings, only
    // what is assigned to it: the products featured on the homepage. So alone it proves nothing.
    if (await search(withParams(shop.category ?? controller(ctx, 'category'), { id_category: ROOT_CATEGORY }))) return;
    const soFar = complete;
    if (await search(shop.newProducts ?? controller(ctx, 'new-products'))) return;
    // New products are in the categories too, so this list may stay unread.
    complete = soFar;
    if (lists) {
      const map = await ctx.page.request.get(shop.sitemap ?? controller(ctx, 'sitemap'), { failOnStatusCode: false, timeout: timeLeft(ctx, listsEnd), headers: ctx.siteHeaders }).catch(() => undefined);
      let categories = map?.ok() ? await ctx.page.evaluate(categoriesInPage, await map.text().catch(() => '')) : [];
      if (!categories.length) {
        complete = false;
        categories = await ctx.page.evaluate(categoriesInPage, undefined);
      }
      if (categories.length > MAX_CATEGORIES) complete = false;
      for (const [i, category] of spread(categories, MAX_CATEGORIES).entries()) {
        if (outOfTime(listsEnd) || (i >= MORE_CATEGORIES && rankProducts([...found.values()]).length)) {
          complete = false;
          break;
        }
        if (await search(category)) return;
      }
    }
  }
  let products = [...found.values()];
  // A download, or a product without a price. Before that, the products whose button the list does not show.
  let fallback = virtual[0] ?? rankProducts(products, minimal)[0];
  if (!products.length) {
    // No list (another address for the root category, a filter module of another maker): what the homepage shows.
    const links = await ctx.page.locator(PRODUCT_LINKS).evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).href)).catch(() => [] as string[]);
    products = [...new Set(links)].map((url) => ({ url }));
    if (!products.length) throw new NotTestedError(NONE_FOUND);
  }
  // The list only speaks of each product's preselected combination, and shops can switch the button
  // off for products with options altogether. So look at the products themselves before judging.
  const listed = products.some((p) => p.add_to_cart_url !== undefined);
  const withOptions = products.filter((p) => !listed || (hasOptions(p) && (!fallback || (!p.add_to_cart_url && dearEnough(p, minimal)))));
  const sample = spread(withOptions, 20);
  // Without options the list is right, but it does not tell a sold-out product from a personalised one.
  const simple = listed && !fallback ? spread(products.filter((p) => !hasOptions(p)), 10) : [];
  let personalised = false;
  // What the homepage shows, or a part of a long list, is not the whole shop.
  let unsure = !complete || sample.length < withOptions.length;
  for (const p of [...sample, ...simple]) {
    if (outOfTime(deadline)) {
      unsure = true;
      break;
    }
    const html = await productPage(p);
    const answer = html === undefined ? { state: 'unsure' as const } : await howToBuy(ctx, p.url, html, deadline);
    if (answer.state === 'buyable') {
      if (!isVirtual(html ?? '')) return take(p, answer.url);
      fallback ??= { ...p, url: answer.url };
    }
    if (answer.state === 'personalised') personalised = true;
    if (answer.state === 'unsure') unsure = true;
  }
  if (fallback) return take(fallback);
  if (personalised) throw new NotTestedError(PERSONALISED);
  if (unsure) throw new NotTestedError(outOfTime(deadline) ? TOO_SLOW : noneOf(sample.length + simple.length));
  throw new StepError(SOLD_OUT);
}

/** Opens the product and, when its preselected combination is sold out, one that is in stock. */
async function openProduct(ctx: StepContext, pinned: boolean): Promise<void> {
  const url = String(ctx.info.productUrl);
  // Leaves time to open the page of another combination.
  const deadline = Date.now() + ctx.timeoutMs * 2;
  await gotoUrl(ctx, url, ctx.timeoutMs);
  await assertNoErrorPage(ctx);
  const answer = await howToBuy(ctx, ctx.page.url(), await ctx.page.content(), deadline);
  if (answer.state === 'buyable') {
    if (answer.chosen) ctx.info.variationSelected = true;
    if (answer.url !== ctx.page.url()) await gotoUrl(ctx, answer.url, ctx.timeoutMs);
    return;
  }
  if (answer.state === 'personalised') throw new NotTestedError(PERSONALISED);
  if (answer.state === 'unsure') {
    throw new NotTestedError('JourneyGuard could not tell which combination of the options of this product is in stock. Set productUrl to a product with fewer options.');
  }
  if (answer.state === 'sold-out') throw new StepError(pinned ? PINNED_SOLD_OUT : SOLD_OUT);
  const isProduct = await ctx.page.evaluate(() => document.body.id === 'product' || !!document.querySelector('.js-product-details')).catch(() => true);
  throw new StepError(pinned && !isProduct ? NOT_A_PRODUCT : NO_BUTTON);
}

/** What the shop answered to "add to cart": it says HTTP 200 also when it refuses, and some themes then show nothing. */
export function readAddAnswer(body: string): { added: boolean; refused?: string } {
  let json: { success?: boolean; hasError?: boolean; errors?: unknown } | undefined;
  try {
    json = JSON.parse(body) as typeof json;
  } catch {
    return { added: false };
  }
  const errors = json?.errors;
  const first = Array.isArray(errors) ? errors[0] : errors && typeof errors === 'object' ? Object.values(errors)[0] : errors;
  if (json?.hasError) return { added: false, refused: oneLine(String(first ?? '')) };
  return { added: json?.success === true };
}

async function addToCart(ctx: StepContext): Promise<void> {
  const answered = ctx.page
    .waitForResponse((r) => r.request().method() === 'POST' && /(?:^|&)add=1(?:&|$)/.test(r.request().postData() ?? ''), { timeout: ctx.timeoutMs })
    .catch(() => undefined);
  await safeClick(ctx, locate(ctx.page, ADD_TO_CART), 'add to cart button', ctx.timeoutMs);
  const response = await answered;
  await ctx.page.waitForLoadState('load', { timeout: ctx.timeoutMs }).catch(() => undefined);
  if (response && response.status() >= 400) throw new StepError(addFailed(response.status()));
  const answer = readAddAnswer(response ? await response.text().catch(() => '') : '');
  if (answer.refused !== undefined) throw new StepError(refusedToAdd(answer.refused));
  if (answer.added) ctx.info.added = true;
}

async function openCart(ctx: StepContext, cartPath: string | undefined): Promise<void> {
  // The cart address without action=show is for changes, and answers visitors with a redirect or an error.
  const address = cartPath ? resolveUrl(ctx.baseUrl, cartPath) : withParams((await shopData(ctx)).cart ?? controller(ctx, 'cart'), { action: 'show' });
  await gotoUrl(ctx, address, ctx.timeoutMs);
  await assertNoErrorPage(ctx);
  const added = ctx.info.added === true;
  delete ctx.info.added;
  const { itemsInCart } = await shopData(ctx);
  const lines = itemsInCart === undefined ? await locateAll(ctx.page, CART_LINES).first().waitFor({ state: 'attached', timeout: ctx.timeoutMs }).then(() => 1, () => 0) : itemsInCart;
  if (lines < 1) throw new StepError(added ? CART_LOST : CART_EMPTY);
  ctx.info.cartItems = lines;
}

type CheckoutState = 'form' | 'login' | 'cart' | 'elsewhere' | false;

/**
 * Runs in the page: where did "go to checkout" lead? By PrestaShop's page names and form ids, never by
 * the wording. The checkout page alone proves nothing: with a theme that cannot show the one-page
 * checkout it opens with header, footer and no form. It is polled, so false means "not yet".
 */
function checkoutInPage(): CheckoutState {
  const page = (window as unknown as { prestashop?: { page?: { page_name?: string } } }).prestashop?.page?.page_name || document.body?.id || '';
  const seen = (selector: string) => Array.from(document.querySelectorAll(selector)).some((e) => e.getClientRects().length > 0);
  if (seen('#customer-form input[name="email"], #opc-form input[name="email"]')) return 'form';
  if (page === 'authentication') return seen('#login-form') ? 'login' : false;
  if (page === 'cart') return 'cart';
  return page === '' || page === 'checkout' || page.startsWith('module-') ? false : 'elsewhere';
}

async function openCheckout(ctx: StepContext, checkoutPath: string | undefined): Promise<void> {
  const cart = await shopData(ctx);
  if (cart.belowMinimum) throw new NotTestedError(BELOW_MINIMUM);
  const url = checkoutPath ? resolveUrl(ctx.baseUrl, checkoutPath) : ((await hrefOf(ctx, CHECKOUT_LINKS)) ?? cart.order ?? controller(ctx, 'order'));
  const response = await openPage(ctx, url, ctx.timeoutMs);
  const state = await ctx.page.waitForFunction(checkoutInPage, undefined, { timeout: ctx.timeoutMs }).then((s) => s.jsonValue(), () => false as const);
  // A crashed page can still print a form or a login: an error page is a fault, whatever else it shows.
  await assertNoErrorPage(ctx);
  if (state === 'form') return;
  if (state === 'login') return loginInstead(ctx, response);
  if (state === 'cart') {
    const now = await shopData(ctx);
    if (now.belowMinimum) throw new NotTestedError(BELOW_MINIMUM);
    if (now.itemsInCart === 0) throw new StepError(CHECKOUT_LOST_CART);
    const said = await ctx.page.locator('#wrapper .alert:visible').first().innerText({ timeout: 1_000 }).catch(() => '');
    throw new StepError(sentBack(oneLine(said)));
  }
  if (state === 'elsewhere') throw new StepError(`Expected the checkout, but landed on ${ctx.page.url()}`);
  if (!(await finishedByServer(response, /<body\b/))) throw new StepError(CUT_OFF);
  if (await ctx.page.evaluate(fieldsInPage, '#wrapper').catch(() => false)) throw new NotTestedError(UNKNOWN_CHECKOUT);
  throw new StepError(NO_FORM);
}

/**
 * The one-page checkout sends guests to the login page when the shop does not allow guest orders.
 * That is how the shop is set up, not a fault. It takes all of: PrestaShop's login page with its form
 * on screen, reached by a redirect that wants to come back to the checkout, and sent to its end by the
 * server. A broken, emptied or cut-off checkout is none of these.
 */
async function loginInstead(ctx: StepContext, response: Response | null): Promise<never> {
  const landed = new URL(ctx.page.url());
  const redirected = !!response?.request().redirectedFrom() && landed.searchParams.has('back');
  if (!redirected) throw new StepError(`Expected the checkout, but landed on ${ctx.page.url()}`);
  if (!(await finishedByServer(response, /<form\b[^>]*\sid=["']login-form["']/))) throw new StepError(CUT_OFF);
  ctx.info.loginRequired = true;
  throw new NotTestedError(LOGIN_REQUIRED);
}

export const prestashopPreset: PresetBuilder = (options, { lang }) => {
  const productUrl = optStr(options, 'productUrl');
  const categoryPath = optStr(options, 'categoryPath');
  const cartPath = optStr(options, 'cartPath');
  const checkoutPath = optStr(options, 'checkoutPath');
  const expectPayments = optStrings(options, 'expectPayments');
  // PrestaShop shows the payment methods only after it has stored a customer and an address, so
  // looking at them is something the owner has to ask for.
  const payment = optBool(options, 'payment', true);
  const createGuest = payment && optBool(options, 'createGuest', false);

  return {
    name: label(lang, 'prestashopJourney'),
    // Every such run leaves a customer behind: once a day is enough, and a retry would leave two.
    ...(createGuest ? { defaultInterval: '24h', defaultRetries: 0 } : {}),
    stages: [
      {
        name: label(lang, 'website'),
        steps: [
          {
            name: 'Homepage opens',
            custom: async (ctx) => {
              ctx.info.platform = 'PrestaShop';
              await gotoUrl(ctx, '/', ctx.timeoutMs);
            },
          },
          noFatalErrors(),
          recordLoadTime('homepageLoadMs'),
        ],
      },
      {
        name: label(lang, 'products'),
        steps: [
          {
            name: 'Find a product in stock',
            custom: async (ctx) => {
              const shop = await shopData(ctx);
              if (shop.tooOld) throw new NotTestedError(TOO_OLD);
              // Hiding prices from visitors switches catalog mode on for them, so look at that first.
              if (shop.showPrices === false) throw new NotTestedError(PRICES_HIDDEN);
              if (shop.catalog) throw new StepError(CATALOG_MODE);
              if (productUrl) ctx.info.productUrl = resolveUrl(ctx.baseUrl, productUrl);
              else await findProduct(ctx, shop, categoryPath);
            },
          },
          { name: 'Product page opens', custom: (ctx) => openProduct(ctx, !!productUrl) },
          { name: 'Add-to-cart button visible', expectVisible: ADD_TO_CART },
        ],
      },
      {
        name: label(lang, 'addToCart'),
        steps: [
          { name: 'Click add to cart', custom: addToCart },
          { name: 'Cart page lists the product', custom: (ctx) => openCart(ctx, cartPath) },
          { name: 'Cart items visible', expectVisible: CART_LINES },
        ],
      },
      {
        name: label(lang, 'checkout'),
        steps: [{ name: 'Checkout page opens with its form', custom: (ctx) => openCheckout(ctx, checkoutPath) }],
      },
      createGuest
        ? { name: label(lang, 'payment'), steps: paymentAsGuest(optRecord(options, 'guest'), expectPayments, !!productUrl) }
        : { name: label(lang, 'payment'), steps: [], notTestedReason: label(lang, payment ? 'paymentNeedsGuest' : 'paymentDisabled') },
      { name: label(lang, 'placeOrder'), steps: [], notTestedReason: label(lang, 'safeMode') },
    ],
  };
};
