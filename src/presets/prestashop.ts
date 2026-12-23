import type { Response } from 'playwright';
import type { StepContext } from '../types.js';
import { assertNotKeptOut, gotoUrl, locate, locateAll, NotTestedError, openPage, safeClick, StepError } from '../steps.js';
import { attributes, findTag, tagPlace, tags } from '../markup.js';
import { LONGEST_ADDRESS } from '../safety.js';
import { isSiteAddress, siteRequest } from '../site-request.js';
import { resolveUrl } from '../util.js';
import {
  addFailed,
  answerToClick,
  assertFinished,
  assertNoErrorPage,
  assertNotLimited,
  buttonThatLeadsOn,
  CART_EMPTY,
  CART_LOST,
  CHECKOUT_LOST_CART,
  DROPPED,
  failAsSeen,
  fieldsInPage,
  HANDFUL,
  homeInstead,
  hrefOf,
  LOGIN_REQUIRED,
  NO_BUTTON,
  NO_FORM,
  NO_PRODUCTS,
  noFatalErrors,
  NONE_FOUND,
  noneOf,
  NOT_A_PRODUCT,
  oneLine,
  Opened,
  outOfTime,
  pageError,
  PERSONALISED,
  PINNED_SOLD_OUT,
  rateLimited,
  recordLoadTime,
  refusedToAdd,
  requested,
  searchDeadline,
  sentBack,
  SOLD_OUT,
  spread,
  spreadFirst,
  spreadPages,
  timeLeft,
  TOO_SLOW,
  UNKNOWN_CHECKOUT,
  UNKNOWN_CONTINUE,
} from './common.js';
import { label, optBool, optRecord, optStr, optStrings, type PresetBuilder } from './options.js';
import { paymentAsGuest } from './prestashop-payment.js';

/** Works with the themes that come with PrestaShop and with those made from them: its own scripts need these names. */
const ADD_TO_CART = ['#add-to-cart-or-refresh [data-button-action="add-to-cart"]', '.js-product-add-to-cart [data-button-action="add-to-cart"]'];
const PRODUCT_LINKS = '.js-product-miniature a[href], article[data-id-product] a[href]';
const CART_LINES = ['.js-cart-line-product-quantity', 'body#cart .cart-item', 'body#cart .product-line'];
const CHECKOUT_LINKS = ['.js-cart-detailed-actions a.btn-primary', '.cart-detailed-actions a[href]'];

const ROOT_CATEGORY = '2';
/** Products read from one list. No page of a list has more, unless it is made to do harm. */
const MAX_LISTED = 2_000;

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

/** What a list of products turned out to be. `total` is how many products the shop says that it has. */
interface ProductList {
  read: boolean;
  complete: boolean;
  total: number;
  /** The address that answered "too many requests". */
  limited?: string;
}

/**
 * A product of a partner has its page on another host, and says nothing about this shop. When all of them
 * do, it is the shop's own address that is wrong, and the browser finds out what customers see there.
 */
function ownProducts(ctx: StepContext, products: ListedProduct[]): ListedProduct[] {
  const own = products.filter((p) => isSiteAddress(ctx, p.url));
  return own.length ? own : products;
}

/**
 * The shop's own list of products, page by page, as its category filters ask for it. `read` says
 * whether the shop has such a list, `complete` is false when pages were left out or could not be read.
 */
async function* listPages(ctx: StepContext, address: string, deadline: number, list: ProductList): AsyncGenerator<ListedProduct[]> {
  const get = async (url: string) => {
    const res = await siteRequest(ctx, url, { timeout: timeLeft(ctx, deadline), headers: { accept: 'application/json' } });
    if (res?.status() === 429) list.limited = address;
    return res;
  };
  // The first answer tells the final address: a redirect to the friendly one drops the parameters.
  const first = await get(withParams(address, { 'from-xhr': '1' }));
  if (!first?.ok()) return;
  let pages = [1];
  let count = 1;
  let elsewhere = false;
  for (let i = 0; i < pages.length; i++) {
    const res = await get(withParams(first.url(), { 'from-xhr': '1', resultsPerPage: '50', page: String(pages[i]) }));
    const body = (res?.ok() ? await res.json().catch(() => undefined) : undefined) as { products?: ListedProduct[]; pagination?: { pages_count?: number; total_items?: number } } | undefined;
    if (!Array.isArray(body?.products)) return;
    list.read = true;
    if (i === 0) {
      count = Number(body.pagination?.pages_count ?? 1);
      list.total = Number(body.pagination?.total_items ?? NaN);
      pages = spreadPages(count, 4);
    }
    const listed = body.products.slice(0, MAX_LISTED).filter((p) => typeof p?.url === 'string' && p.url.length <= LONGEST_ADDRESS);
    const own = ownProducts(ctx, listed);
    if (own.length < listed.length || body.products.length > MAX_LISTED) elsewhere = true;
    yield own;
  }
  list.complete = pages.length >= count && !elsewhere;
}

/** Links to products on a page. Runs in the page. A page made to do harm can have a million of them, or endless ones. */
function linksOf(els: Element[], [most, longest]: readonly [number, number]): string[] {
  const own = els.slice(0, most).filter((e) => !/^(?:#|javascript:)/i.test(e.getAttribute('href')!));
  return [...new Set(own.map((e) => (e as HTMLAnchorElement).href))].filter((url) => url.length <= longest);
}

/** Links to the shop's categories. Runs in the page. The sitemap has all of them, the menu those the owner put there. */
function categoriesInPage(html: string | undefined): string[] {
  const doc = html === undefined ? document : new DOMParser().parseFromString(html, 'text/html');
  const selector = html === undefined ? '[id^="category-"] > a[href], [data-id^="category-"] a[href]' : 'a[id^="category-page-"][href]';
  const urls = Array.from(doc.querySelectorAll(selector)).slice(0, 5_000).flatMap((a) => {
    const href = a.getAttribute('href')!;
    return href.length <= 16_000 && URL.canParse(href, location.href) ? [new URL(href, location.href)] : [];
  });
  return [...new Set(urls.filter((u) => u.host === location.host).map(String))];
}

/** The number of a category in its address: /3-clothes, or ?id_category=3. */
const categoryId = (address: string): string => {
  const u = new URL(address);
  return u.searchParams.get('id_category') ?? /\/(\d+)-[^/]*$/.exec(u.pathname)?.[1] ?? address;
};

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

/** PrestaShop's homepage, which some shops show or send visitors to for every address that does not work. */
const isHome = (html: string): boolean => findTag(html, 'body', (a) => a.id === 'index') !== undefined;

/** Reads a product page, or the parts of one that PrestaShop sends when an option is changed. */
export function readProductPage(html: string): ProductPage {
  const start = html.search(/id=["']add-to-cart-or-refresh["']|class=["'][^"'<>]*js-product-add-to-cart\b/i);
  // A whole page without the form is no product page, whatever buttons its listings have.
  const own = start >= 0 ? html.slice(start) : /<body\b/i.test(html) ? '' : html;
  let button: ProductPage['button'] = 'none';
  const groups: Record<string, string[]> = {};
  const add = (name: string | undefined, value: string | undefined) => {
    if (value && /^group\[\d+\]$/.test(name ?? '')) (groups[name!] ??= []).push(value);
  };
  /** The list the options that follow belong to. */
  let list: string | undefined;
  for (const tag of tags(own, 'button', 'select', '/select', 'option', 'input')) {
    const attrs = attributes(tag.text);
    if (tag.name === 'select') list = attrs.name;
    else if (tag.name === '/select') list = undefined;
    else if (tag.name === 'option') add(list, attrs.value);
    else if (tag.name === 'input') add(attrs.name, attrs.value);
    // A disabled button can say so with or without a value.
    else if (button === 'none' && attrs['data-button-action'] === 'add-to-cart') button = attrs.disabled === undefined ? 'enabled' : 'disabled';
  }
  return {
    button,
    // One that the shop does not sell at the moment is not waiting for the customer's text.
    personalised:
      /&quot;customizable&quot;:(?:&quot;)?2\b/.test(html) &&
      /&quot;availability&quot;:&quot;(?:in_stock|available|last_remaining_items)&quot;/.test(html) &&
      !/&quot;available_for_order&quot;:(?:&quot;)?0\b/.test(html),
    groups,
  };
}

/** No product has more options than this. A page made to do harm can have thousands, and every one makes the work longer. */
const MAX_OPTIONS = 20;

/** The combinations of the options, at most `max` of them, and none when there are too many options to try. */
export function combinations(groups: Record<string, string[]>, max: number): { list: Record<string, string>[]; complete: boolean } {
  const options = Object.entries(groups);
  if (options.length > MAX_OPTIONS) return { list: [], complete: false };
  let list: Record<string, string>[] = [{}];
  for (const [name, all] of options) {
    const values = all.slice(0, max + 1);
    list = list.flatMap((c) => values.map((v) => ({ ...c, [name]: v }))).slice(0, max + 1);
  }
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
    const tag = findTag(form, 'input', (a) => a.name === name);
    return (tag && attributes(tag.text).value) ?? '';
  };
  const [product, token] = ['id_product', 'token'].map(hidden) as [string, string];
  const { list, complete } = combinations(page.groups, 24);
  for (const choice of list) {
    if (outOfTime(deadline)) return { state: 'unsure' };
    const res = await siteRequest(ctx, withParams(controller(ctx, 'product'), { id_product: product, ...choice }), {
      timeout: timeLeft(ctx, deadline),
      headers: { accept: 'application/json' },
      form: { ajax: '1', action: 'refresh', quickview: '0', token, id_product: product, qty: '1', quantity_wanted: '1', ...choice },
    });
    const part = (res?.ok() ? await res.json().catch(() => undefined) : undefined) as { product_add_to_cart?: string; product_url?: string } | undefined;
    if (!part?.product_add_to_cart) return { state: 'unsure' };
    if (readProductPage(part.product_add_to_cart).button === 'enabled' && part.product_url) return { state: 'buyable', url: part.product_url, chosen: true };
  }
  return { state: complete ? 'sold-out' : 'unsure' };
}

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
  const get = (url: string, end: number) => siteRequest(ctx, url, { timeout: timeLeft(ctx, end) });
  const pages = new Opened();
  /** What a list links to and is no product of this shop: another page of it, or one on another host, which is not asked for. */
  const otherPages = new Set<string>();
  const isBroken = (p: ListedProduct) => pages.broken.includes(p.url.split('#')[0]!);
  /** Pages that kept the monitor waiting or out. The browser may get in, so they are the last ones to try. */
  const unanswered = new Set<string>();
  /** Nobody can buy from a page that answers with an error, so such products are passed over while others open. */
  const hopeless = () => pages.allBroken(HANDFUL) || !!pages.limited || (!pages.fine && pages.broken.length + unanswered.size >= HANDFUL);
  const productPage = async (p: ListedProduct) => {
    if (isBroken(p) || unanswered.has(p.url)) return undefined;
    const url = p.url.split('#')[0]!;
    const res = await requested(ctx, url, { timeout: timeLeft(ctx, deadline) });
    if (res === 'not-sent') {
      otherPages.add(p.url);
      return undefined;
    }
    if (!res || res === 'dropped') {
      if (res) pages.note(url, 0, DROPPED);
      else if (!outOfTime(deadline)) unanswered.add(p.url);
      return undefined;
    }
    const html = res.text;
    const isProduct = res.ok && (readProductPage(html).button !== 'none' || findTag(html, 'body', (a) => a.id === 'product') !== undefined);
    const error = isProduct ? undefined : (pageError(res.status, res.url, html) ?? (res.ok && isHome(html) ? NO_BUTTON : undefined));
    // The homepage's list also has links to other pages (a wish list, a brand). That those open says nothing about the products.
    if (isProduct || error || !res.ok) pages.note(url, res.status, error);
    else otherPages.add(p.url);
    if (!res.ok && !error) unanswered.add(p.url);
    return res.ok && !error ? html : undefined;
  };

  const found = new Map<string, ListedProduct>();
  const virtual: ListedProduct[] = [];
  let complete = true;
  /** More categories than are read. Those that are read are spread over the shop. */
  let sampled = false;
  let lists = 0;
  let empty = 0;
  let limited: string | undefined;
  /** True when it has found the product to test. */
  const search = async (source: string): Promise<boolean> => {
    const list: ProductList = { read: false, complete: false, total: NaN };
    if (hopeless()) return false;
    for await (const page of listPages(ctx, new URL(source, ctx.page.url()).toString(), listsEnd, list)) {
      const fresh = page.filter((p) => !found.has(p.url));
      for (const p of fresh) found.set(p.url, p);
      const good = rankProducts(fresh, minimal).filter((p) => dearEnough(p, minimal));
      // A product with options is never a download, so those are looked at however many downloads there are.
      let waiting = [...spread(good.filter((p) => !hasOptions(p)), MAX_VIRTUAL - virtual.length), ...good.filter(hasOptions)];
      for (let next = 0; next < waiting.length; ) {
        const p = waiting[next++]!;
        if (hopeless() || outOfTime(pages.end(ctx, deadline))) {
          complete = false;
          return false;
        }
        const html = await productPage(p);
        if (html === undefined) {
          if (pages.broken.length + unanswered.size === 1 && !pages.fine) {
            waiting = spreadFirst(waiting.slice(next));
            next = 0;
          }
          continue;
        }
        // The list does not say which products are downloads. A product that is delivered says more about the shop.
        if (!isVirtual(html)) {
          take(p);
          return true;
        }
        virtual.push(p);
      }
    }
    if (list.read) lists++;
    if (list.read && list.total === 0) empty++;
    if (!list.complete) complete = false;
    limited ??= list.limited;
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
      const map = await get(shop.sitemap ?? controller(ctx, 'sitemap'), listsEnd);
      let categories = map?.ok() ? await ctx.page.evaluate(categoriesInPage, await map.text().catch(() => '')) : [];
      if (!categories.length) complete = false;
      // The menu can link to what the sitemap leaves out: categories for customers who are logged in.
      const inMap = new Set(categories.map(categoryId));
      categories = [...categories, ...(await ctx.page.evaluate(categoriesInPage, undefined)).filter((url) => !inMap.has(categoryId(url)))];
      sampled = categories.length > MAX_CATEGORIES;
      for (const [i, category] of spread(categories, MAX_CATEGORIES).entries()) {
        if (outOfTime(listsEnd) || hopeless() || (i >= MORE_CATEGORIES && rankProducts([...found.values()]).length)) {
          complete = false;
          break;
        }
        if (await search(category)) return;
      }
    }
  }
  if (sampled) complete = false;
  const all = [...found.values()];
  // One list can have nothing but products of a partner. Beside products of the shop they are left out as well.
  let products = ownProducts(ctx, all);
  if (products.length < all.length) complete = false;
  // A download, or a product without a price. Before that, the products whose button the list does not show.
  const ranked = rankProducts(products, minimal);
  let fallback = virtual[0] ?? ranked.find((p) => !isBroken(p) && !unanswered.has(p.url)) ?? ranked.find((p) => !isBroken(p));
  /** Without friendly addresses (a lost .htaccess) the homepage opens, and nothing behind it does. */
  const brokenMenu = async (links: number): Promise<string | undefined> => {
    const menu = spread(await ctx.page.evaluate(categoriesInPage, undefined), HANDFUL);
    const categories = new Opened();
    for (const url of menu) {
      if (outOfTime(listsEnd)) break;
      const res = await requested(ctx, url, { timeout: timeLeft(ctx, listsEnd) });
      if (res === 'dropped') categories.note(url, 0, DROPPED);
      // A single link can be meant to lead to the homepage, unless the products do so too. A whole menu is not.
      else if (res && res !== 'not-sent') categories.note(url, res.status, pageError(res.status, res.url, res.text) ?? (res.ok && menu.length >= links && isHome(res.text) ? homeInstead(url) : undefined));
    }
    limited ??= categories.limited;
    return categories.allBroken(menu.length) ? categories.broken[0] : undefined;
  };
  const seesHome = () => ctx.page.evaluate(() => document.body.id === 'index');
  const noList = !products.length;
  if (noList) {
    // No list (another address for the root category, a filter module of another maker): what the homepage shows.
    const links = await ctx.page.locator(PRODUCT_LINKS).evaluateAll(linksOf, [MAX_LISTED, LONGEST_ADDRESS] as const).catch(() => [] as string[]);
    products = ownProducts(ctx, links.map((url) => ({ url })));
    if (!products.length) {
      // PrestaShop's own count of its products, in every list there is: that does not depend on the theme.
      if (!categoryPath && complete && lists > 0 && empty === lists) throw new NotTestedError(NO_PRODUCTS);
      const broken = lists ? undefined : await brokenMenu(2);
      if (broken) await failAsSeen(ctx, broken, deadline, async () => ((await seesHome()) ? homeInstead(broken) : undefined));
      throw new NotTestedError(limited ? rateLimited(limited) : NONE_FOUND);
    }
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
  for (const p of hopeless() ? [] : [...sample, ...simple]) {
    if (outOfTime(pages.end(ctx, deadline))) {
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
  if (pages.allBroken(products.length - otherPages.size)) {
    // Fewer links than a handful, and only on the homepage: they can be old ones, unless the menu leads nowhere either.
    if (!noList || pages.broken.length >= HANDFUL || (await brokenMenu(1))) await failAsSeen(ctx, pages.broken[0]!, deadline, async () => ((await seesHome()) ? NO_BUTTON : undefined));
    unsure = true;
  }
  if (fallback) return take(fallback);
  // The one product that could be bought does not open: the next step says why.
  if (ranked.length && pages.fine) return take(ranked[0]!);
  limited ??= pages.limited;
  if (limited) throw new NotTestedError(rateLimited(limited));
  if (personalised) throw new NotTestedError(PERSONALISED);
  if (noList && !pages.fine && !outOfTime(deadline)) throw new NotTestedError(NONE_FOUND);
  if (unsure) throw new NotTestedError(outOfTime(deadline) ? TOO_SLOW : noneOf(Math.max(pages.broken.length, sample.length + simple.length)));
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
  const response = await answerToClick(ctx, locate(ctx.page, ADD_TO_CART), 'add to cart button', (r) => r.request().method() === 'POST' && /(?:^|&)add=1(?:&|$)/.test(r.request().postData() ?? ''));
  await ctx.page.waitForLoadState('load', { timeout: ctx.timeoutMs }).catch(() => undefined);
  if (response && response.status() >= 400) {
    await assertNotKeptOut(response);
    throw new StepError(addFailed(response.status()));
  }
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
  if (lines < 1) {
    assertNotLimited(ctx);
    throw new StepError(added ? CART_LOST : CART_EMPTY);
  }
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
  if (state === 'form') {
    await assertFinished(ctx, response, tagPlace('form', (a) => a.id === 'customer-form' || a.id === 'opc-form'));
    const button = await buttonThatLeadsOn(ctx, '#customer-form :is([type="submit"], button[name="continue"], .continue), #opc-pay-button, #opc-form [type="submit"]', '#wrapper');
    if (button !== 'own') throw new NotTestedError(UNKNOWN_CONTINUE);
    return;
  }
  if (state === 'login') return loginInstead(ctx, response);
  if (state === 'cart') {
    const now = await shopData(ctx);
    if (now.belowMinimum) throw new NotTestedError(BELOW_MINIMUM);
    if (now.itemsInCart === 0) throw new StepError(CHECKOUT_LOST_CART);
    const said = await ctx.page.locator('#wrapper .alert:visible').first().innerText({ timeout: 1_000 }).catch(() => '');
    throw new StepError(sentBack(oneLine(said)));
  }
  if (state === 'elsewhere') throw new StepError(`Expected the checkout, but landed on ${ctx.page.url()}`);
  await assertFinished(ctx, response, /<body\b/, true);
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
  await assertFinished(ctx, response, tagPlace('form', (a) => a.id === 'login-form'), true);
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
