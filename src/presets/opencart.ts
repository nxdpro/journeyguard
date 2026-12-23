import type { Response } from 'playwright';
import type { StepContext } from '../types.js';
import { assertNotKeptOut, gotoUrl, locate, NotTestedError, openPage, safeClick, StepError } from '../steps.js';
import { orderRequestReason } from '../safety.js';
import { attributes, findTag, hasClass, tags } from '../markup.js';
import { isPrivateHost, resolveUrl } from '../util.js';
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
  CUT_OFF,
  DROPPED,
  failAsSeen,
  fieldsInPage,
  HANDFUL,
  hrefOf,
  LOGIN_REQUIRED,
  NO_BUTTON,
  NO_FORM,
  NO_PRODUCTS,
  noContent,
  noFatalErrors,
  NONE_FOUND,
  noneOf,
  NOT_A_PRODUCT,
  nothingInPage,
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
  type Requested,
  searchDeadline,
  sentBack,
  SOLD_OUT,
  spread,
  spreadFirst,
  staysEmpty,
  timeLeft,
  TOO_SLOW,
  UNKNOWN_CHECKOUT,
  tick,
  UNKNOWN_CONTINUE,
} from './common.js';
import { isDelivered, panelsAtRest, payAsGuest } from './opencart-payment.js';
import { label, optBool, optRecord, optStr, optStrings, type PresetBuilder } from './options.js';

/**
 * OpenCart 3 and 4 in one preset. The two print different pages, but both keep the names their own
 * scripts need (#button-cart, #product, #checkout-checkout...), and themes keep those too. Texts are
 * never looked at: they are translated.
 */
const ADD_TO_CART = ['#button-cart'];
/** A line of the cart page: the quantity a customer can change (OpenCart 3, then 4). */
const CART_LINES = 'input[name^="quantity["], form:has(input[name="key"]) input[name="quantity"]';
/** The shop's own way to the checkout. Not the address of a payment button ("PayPal checkout"). */
const CHECKOUT_LINKS = ['#content a[href*="route=checkout/checkout"]', '#content a[href*="checkout" i]:not([href*="checkout/cart"]):not([href*="payment"]):not([href*="#"])'];

const UNKNOWN_BUTTON =
  'The product page has no add-to-cart button JourneyGuard knows (the theme may use its own, or a catalogue extension hides it), so buying was not checked. Please report it, so that it can be recognised.';
const CHOICE_NEEDED = 'The shop asks for a choice JourneyGuard could not make on this product. Set productUrl to a product without required options.';
const NOT_SHIPPED_NEEDS_ACCOUNT =
  'The product tested is not shipped (a download or a service), and the shop asks for an account to buy it, so the guest check stops here. Set productUrl to a product that is delivered.';
const SUBSCRIPTION_NEEDS_ACCOUNT =
  'The product tested is a subscription, and the shop asks for an account to buy it, so the guest check stops here. Set productUrl to a product without a subscription.';
const otherAddress = (own: string, used: string) =>
  `The shop's own address is ${own}, but JourneyGuard was given ${used}. OpenCart keeps the cart at its own address only, so buying was not checked. Use ${own} as the address of the site.`;
const deadAddress = (own: string, why: string, used: string) => `The shop's own address ${own} does not open (${why}), and all its links and buttons lead there. JourneyGuard was given ${used}`;
const ADD_CRASHED = 'The add-to-cart request failed: the shop answered with its error page';
const noButtons = (looked: number) => `None of the ${looked} product pages JourneyGuard looked at has an add-to-cart button, so nobody can buy`;
const notWithThis = (said: string) =>
  `The shop does not open the checkout for the product JourneyGuard chose: "${said}". Set productUrl to a product that can be ordered by itself.`;

/**
 * The address of one of OpenCart's pages. index.php?route=... works in every version, with "SEO URLs" on
 * or off. The page names the shop's folder itself (<base href>): a site can be set up as /shop/el/.
 */
async function route(ctx: StepContext, name: string): Promise<string> {
  const address = `/index.php?route=${name}`;
  const base = await ctx.page.evaluate(() => document.querySelector('base')?.href ?? '').catch(() => '');
  try {
    const root = new URL(base);
    const page = new URL(ctx.page.url());
    // Behind a proxy the shop may believe that it is on http.
    if (root.host === page.host) return resolveUrl(`${page.protocol}//${root.host}${root.pathname}`, address);
  } catch {
    // no base in this page
  }
  return resolveUrl(ctx.baseUrl, address);
}

/**
 * OpenCart prints one address into every page (<base href>), and its links, its scripts and the cart
 * work there only. When the site is opened under another name (shop.gr instead of www.shop.gr), the
 * cart stays empty although nothing is broken. After a move the old address can still be in config.php:
 * when that one does not exist any more, the homepage opens and nothing behind it does.
 */
async function assertOwnAddress(ctx: StepContext): Promise<void> {
  const base = await ctx.page.evaluate(() => document.querySelector('base')?.href ?? '').catch(() => '');
  const own = URL.canParse(base) ? new URL(base) : undefined;
  const used = new URL(ctx.page.url());
  if (!own || !/^https?:$/.test(own.protocol) || own.host === used.host) return;
  // A name of a local network can be one that only this machine does not know.
  if (!isPrivateHost(own.hostname)) {
    // That this is another address than the one in the configuration is known here, and not what is asked.
    const opened = await openPage({ ...ctx, baseUrl: own.origin }, own.origin, ctx.timeoutMs).then(() => '', (e: Error) => e.message);
    const why = /net::(?:ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED)/.exec(opened)?.[0];
    if (why) throw new StepError(deadAddress(own.origin, why, used.origin));
  }
  throw new NotTestedError(otherAddress(own.origin, used.origin));
}

type Answer = Pick<Requested, 'status' | 'url' | 'text'>;

/** A request with the visitor's cookies, outside the page. None is sent after the deadline. */
async function send(ctx: StepContext, deadline: number, url: string, form?: [string, string][]): Promise<Answer | 'dropped' | undefined> {
  if (outOfTime(deadline)) return undefined;
  const answer = await requested(ctx, url, { timeout: timeLeft(ctx, deadline), form });
  return answer === 'not-sent' ? undefined : answer;
}

/** The same where it makes no difference why there is no answer. */
async function ask(ctx: StepContext, deadline: number, url: string, form?: [string, string][]): Promise<Answer | undefined> {
  const answer = await send(ctx, deadline, url, form);
  return answer === 'dropped' ? undefined : answer;
}

/** What stands between a controller and its method: "/" in OpenCart 3, "." in 4, "|" in 4.0.0 and 4.0.1. */
export function methodSeparator(html: string): string {
  const own = /route=checkout\/cart(\/|\.|\||%7C)add\b/i.exec(html)?.[1];
  if (own) return own.toUpperCase() === '%7C' ? '|' : own;
  return /catalog\/view\/theme\//i.test(html) ? '/' : '.';
}

export interface ProductFacts {
  name: string;
  /** This is OpenCart's product page (an unknown address can show the homepage with HTTP 200). */
  product: boolean;
  button: boolean;
  /** The page has the fields of a purchase, whatever its button looks like. */
  purchase: boolean;
  /** How many choices had to be made. */
  choices: number;
  /** A required option of which no value is left: OpenCart leaves out the ones that are sold out. */
  exhausted: boolean;
  /** Sold with a subscription plan of OpenCart 4, which always asks for an account. */
  subscription: boolean;
  /** Wants a file from the customer. */
  needsFile: boolean;
  /** What the page would send, with the choices made. */
  form: [string, string][];
}

/**
 * Reads a product page and makes its required choices, the first one offered each time. Runs in the
 * page: on the page itself (html undefined), or on the HTML of another product.
 */
export function productInPage(html: string | undefined): ProductFacts {
  type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const doc = html === undefined ? document : new DOMParser().parseFromString(html, 'text/html');
  const area = doc.querySelector('#product') ?? doc.querySelector('#form-product');
  const button = doc.querySelector('#button-cart');
  const fields = Array.from(area?.querySelectorAll<Field>('input[name], select[name], textarea[name]') ?? []);
  const isChoice = (f: Field) => /^option\[/.test(f.name) || f.name === 'recurring_id' || f.name === 'subscription_plan_id';
  const ticks = (f: Field) => f.type === 'radio' || f.type === 'checkbox';
  const changed = (f: Field) => {
    for (const type of ['input', 'change']) f.dispatchEvent(new Event(type, { bubbles: true }));
  };
  // Most themes mark the row of a required option, some its label or an asterisk in it. The row is as
  // far up as there are no fields of another option.
  const rowOf = (start: Element, names: Set<string>) => {
    let row = start;
    for (let up = start.parentElement; up && up !== area && !fields.some((f) => up!.contains(f) && !names.has(f.name)); up = up.parentElement) row = up;
    return row;
  };
  const isRequired = (e: Element, names: Set<string>) => {
    const row = rowOf(e, names);
    return !!e.closest('.required') || row.matches('.required') || !!row.querySelector('.required');
  };
  // The box OpenCart puts the values of an option into. Empty when all of them are sold out.
  const boxes = Array.from(area?.querySelectorAll('[id^="input-option"]') ?? []).filter((e) => !e.matches('input, select, textarea, button'));
  const facts: ProductFacts = {
    name: (doc.querySelector('#content h1') ?? doc.querySelector('h1'))?.textContent?.trim() ?? '',
    product: !!button || !!doc.querySelector('#product-info, #product-product, #form-product'),
    button: !!button,
    purchase: fields.some((f) => f.name === 'quantity' || f.name === 'product_id'),
    choices: 0,
    exhausted: boxes.some((e) => !e.querySelector('input, select, textarea, button') && isRequired(e, new Set())),
    subscription: fields.some((f) => f.name === 'subscription_plan_id'),
    needsFile: false,
    form: [],
  };
  const required = fields.filter((f) => isChoice(f) && !f.disabled && (f.required || isRequired(f, new Set([f.name]))));
  for (const name of new Set(required.map((f) => f.name))) {
    const group = required.filter((f) => f.name === name);
    const first = group[0]!;
    if (ticks(first)) {
      if (group.some((f) => (f as HTMLInputElement).checked)) continue;
      facts.choices++;
      if (html === undefined) first.click();
      (first as HTMLInputElement).checked = true;
      changed(first);
    } else if (!first.value.trim()) {
      facts.choices++;
      if (first instanceof HTMLSelectElement || first.tagName === 'SELECT') {
        const value = Array.from((first as HTMLSelectElement).options).find((o) => o.value && !o.disabled)?.value;
        if (value) first.value = value;
        else facts.exhausted = true;
      } else if (first.type === 'hidden') {
        // Holds the number of an uploaded file. The shop's answer about stock does not depend on it.
        facts.needsFile = true;
        if (html !== undefined) first.value = '1';
      } else {
        const date = '2030-01-01';
        const format = first.getAttribute('data-date-format') ?? '';
        const kind = first.type === 'text' && format ? (/Y/.test(format) ? (/H/.test(format) ? 'datetime' : 'date') : 'time') : first.type;
        first.value = kind === 'date' ? date : kind === 'time' ? '12:00' : kind === 'datetime' ? `${date} 12:00` : kind === 'datetime-local' ? `${date}T12:00` : 'Test';
      }
      changed(first);
    }
  }
  facts.form = fields.filter((f) => !f.disabled && f.type !== 'file' && (!ticks(f) || (f as HTMLInputElement).checked)).map((f) => [f.name, f.value]);
  return facts;
}

interface Links {
  products: string[];
  categories: string[];
  /** The list goes on on another page. */
  more: boolean;
  /**
   * What OpenCart's own page of a category (or of the special offers) says when it lists no product. "empty":
   * its sentence for that, "folder": only links to the categories below it (`folder`), "other": not such a
   * page at all, "unknown": something else, which can be the products of a theme JourneyGuard does not know.
   */
  kind: 'empty' | 'folder' | 'other' | 'unknown';
  folder: string[];
  /** It is a page of a category, and not the special offers. */
  category: boolean;
  /** Links in the content of the page that do not say where they lead: with "SEO URLs" that can be a product. */
  others: string[];
  /** Something in the content is sold without a link (a button of the theme with a script). */
  sells: boolean;
  /** The page lists products the way JourneyGuard knows. A single link can also be a banner. */
  listed: boolean;
}

/** Links to products and to lists of products. Runs in the page, like productInPage. */
function linksInPage(html: string | undefined): Links {
  const doc = html === undefined ? document : new DOMParser().parseFromString(html, 'text/html');
  // No page of a shop has more links or longer addresses than this, unless it is made to do harm.
  const most = 5_000;
  const longest = 16_000;
  const given = doc.querySelector('base')?.getAttribute('href') ?? '';
  // It is put before every one of them.
  const base = given && given.length <= 2_000 ? given : location.href;
  let cut = false;
  const read = (selector: string, wanted: (a: Element) => boolean = () => true) => {
    const found = Array.from(doc.querySelectorAll(selector));
    if (found.length > most) cut = true;
    return found.slice(0, most).filter(wanted).flatMap((a) => {
      const href = a.getAttribute('href') ?? '';
      if (!href || href.length > longest || /^(?:#|javascript:|mailto:|tel:)/i.test(href)) return [];
      try {
        const u = new URL(href, base);
        return u.host === location.host ? [u] : [];
      } catch {
        return [];
      }
    });
  };
  const root = new URL(base, location.href).pathname;
  // With "SEO URLs" an address does not say what it is; one with a route does.
  const list = (u: URL) => {
    const name = u.searchParams.get('route');
    return name ? /^product\/(?:category|special|manufacturer)/.test(name) : u.pathname !== root && !u.hash;
  };
  // The page has the title, one bare sentence and the button to go on, and nothing else that could be a product.
  const kindOf = (): Links['kind'] => {
    if (!doc.querySelector('#product-category, #product-special, #product-search')) return doc.querySelector('[id^="information-"], [id^="account-"], [id^="cms-"], #common-home, #product-manufacturer') ? 'other' : 'unknown';
    const content = doc.querySelector('#content');
    if (!content || content.querySelector('a img, form, select, input, iframe, button, script')) return 'unknown';
    const links = content.querySelectorAll('a[href]').length;
    const last = content.lastElementChild;
    const sentence = last?.previousElementSibling;
    if (links === 1 && last?.querySelector('a[href]') && sentence?.tagName === 'P' && !sentence.children.length && sentence.textContent?.trim()) return 'empty';
    return links > 0 && links === content.querySelectorAll('li a[href]').length ? 'folder' : 'unknown';
  };
  const products = read('.product-thumb .image a[href], .product-thumb h4 a[href], .product-layout .image a[href], a[href*="route=product/product"][href*="product_id="]');
  return {
    kind: kindOf(),
    folder: read('#content li a[href]').map(String),
    category: !!doc.querySelector('#product-category'),
    others: read('a[href]', (a) => !a.closest('header, footer, #top, #menu')).filter((u) => (u.searchParams.has('route') ? /^product\/(?!product$)/.test(u.searchParams.get('route')!) : u.pathname !== root)).map(String),
    sells: Array.from(doc.querySelectorAll('[onclick], input[name="product_id"]')).some((e) => !e.closest('header, footer, #top, #menu, .product-thumb, .product-layout') && !/^(?:wishlist|compare)\./.test(e.getAttribute('onclick') ?? '')),
    listed: !!doc.querySelector('.product-thumb, .product-layout') || new Set(products.map((u) => u.searchParams.get('product_id'))).size > 1,
    products: products.map(String),
    categories: read('#menu a[href], #information-sitemap #content a[href], a[href*="route=product/category"]').filter(list).map(String),
    more: !!doc.querySelector('.pagination a[href]') || cut,
  };
}

/** The same product has many addresses: one for every category it is in. */
export function productKey(address: string): string {
  const u = new URL(address);
  let path = u.pathname;
  try {
    path = decodeURI(path);
  } catch {
    // a bare "%" (/macbook-50%-off) or an old encoding
  }
  return u.searchParams.get('product_id') ?? path.split('/').filter(Boolean).pop() ?? '';
}

/** A list asked for with 100 products to a page puts that into its links, too. */
const withLimit = (list: string, limit?: string): string => {
  const u = new URL(list);
  u.searchParams.delete('limit');
  if (limit) u.searchParams.set('limit', limit);
  return u.toString();
};

const parse = (text: string): Record<string, unknown> | undefined => {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

/** What the shop answered to "add to cart". It says HTTP 200 also when it refuses, and only the names of the keys are the same in every language. */
export function readAddAnswer(body: string): { added: boolean; refused?: string; choice?: boolean } {
  const json = parse(body);
  if (json?.success) return { added: true };
  const error = json?.error;
  if (!error) return { added: false };
  // OpenCart 3: {"option":{"218":"Radio required!"}}; OpenCart 4: {"option_218":"Radio required!"}
  const texts = (value: unknown): string[] => (value && typeof value === 'object' ? Object.values(value).flatMap(texts) : [String(value)]);
  const choice = typeof error === 'object' && Object.keys(error).some((k) => /^(?:option|recurring|subscription)/.test(k));
  return { added: false, refused: oneLine(texts(error).join(' ')), choice };
}

/** The lines of a cart page, and whether OpenCart marks one of them as not in stock (*** in every language). */
export function readCartPage(html: string): { keys: string[]; missing: boolean } {
  const three = [...html.matchAll(/\sname=["']quantity\[(\d+)\]["']/gi)].map((m) => m[1]!);
  const four = [...html.matchAll(/\sname=["']key["']\s+value=["'](\d+)["']/gi)].map((m) => m[1]!);
  // The stars are all there is in their element: the tag that opens it stands right before them.
  const stars = [...html.matchAll(/>\s*\*\*\*\s*</g)].map((m) => html.slice(html.lastIndexOf('<', m.index), m.index));
  return { keys: [...new Set([...three, ...four])], missing: stars.some((tag) => hasClass(attributes(tag).class, 'text-danger')) };
}

/** The checkout (its first step in OpenCart 3) has its form, without the choice to buy as a guest. */
export function asksForAccount(html: string): boolean {
  const four = findTag(html, 'form', (a) => a.id === 'form-register');
  if (four) return !findTag(html.slice(four.at), 'input', (a) => a.name === 'account');
  const choices = [...tags(html, 'input')].map((t) => attributes(t.text)).filter((a) => a.name === 'account');
  return choices.length > 0 && !choices.some((a) => a.value === 'guest');
}

/** Whether the shop closes its checkout for what is not in stock. The same for all products, so it is asked once. */
interface StockRule {
  refusesMissing?: boolean;
}

type Orderable = 'yes' | 'account' | 'undelivered' | 'undelivered-account' | 'no' | 'choice' | 'unsure' | 'unknown';

/**
 * Can a guest order this product? OpenCart takes a sold-out product into the cart and says "Success",
 * and only the cart page shows that it cannot be ordered. So the product is put into the visitor's
 * cart, the cart and the checkout are read, and the product is taken out again: left in, it would
 * close the checkout for every other product. "account": the checkout does not offer to buy it as a guest.
 * "unsure" is for the stages that follow, which look at
 * the same with the eyes of a customer. "unknown": no answer in time, so it may be sold out.
 */
async function inStock(ctx: StepContext, html: string, facts: ProductFacts, deadline: number, shop: StockRule = {}): Promise<Orderable> {
  const separator = methodSeparator(html);
  const added = await ask(ctx, deadline, await route(ctx, `checkout/cart${separator}add`), facts.form);
  const answer = readAddAnswer(added?.text ?? '');
  if (answer.choice) return 'choice';
  if (!answer.added) return outOfTime(deadline) ? 'unknown' : 'unsure';
  const cartPage = await route(ctx, 'checkout/cart');
  const readCart = async () => {
    const page = await ask(ctx, deadline, cartPage);
    return page && readCartPage(page.text);
  };
  const cart = (await readCart()) ?? { keys: [], missing: false };
  let result: Orderable = 'unsure';
  if (cart.missing && shop.refusesMissing) result = 'no';
  else if (cart.keys.length) {
    // A shop can take orders for what it does not have, and still warn. Its checkout knows.
    const checkout = await ask(ctx, deadline, await route(ctx, 'checkout/checkout'));
    const page = checkout?.status === 200 ? checkout.text : '';
    if (cart.missing && !checkout) result = 'unknown';
    if (cart.missing && page) shop.refusesMissing = /\sid=["']checkout-cart["']/i.test(page);
    if (shop.refusesMissing && cart.missing) result = 'no';
    else if (/\sid=["']checkout-checkout["']/i.test(page)) {
      // OpenCart 3 fetches its first step, with the choice "guest", afterwards.
      const first = separator === '/' ? ((await ask(ctx, deadline, await route(ctx, 'checkout/login')))?.text ?? '') : page;
      const account = asksForAccount(first);
      if (/\sid=["'](?:collapse|checkout)-shipping-method["']/i.test(page)) result = account ? 'account' : 'yes';
      else result = account ? 'undelivered-account' : 'undelivered';
    }
  }
  if (result === 'unsure' && outOfTime(deadline)) result = 'unknown';
  // OpenCart 4.1 reads the key from the address, the others from the form.
  for (const key of cart.keys) await ask(ctx, deadline, await route(ctx, `checkout/cart${separator}remove&key=${key}`), [['key', key]]);
  // Still in the cart, or nobody knows: go on as another visitor.
  if ((cart.keys.length > 1 || result !== 'no') && (await readCart())?.keys.length !== 0) await ctx.page.context().clearCookies({ name: 'OCSESSID' });
  return result;
}

const IS_HOME = /\sid=["']common-home["']/;
const MAX_PRODUCTS = 30;
const MAX_LISTS = 40;
/** So many products that ask for an account are the whole shop. */
const MAX_ACCOUNT = 4;
/** What is tested when there is no delivered product a guest can buy, the one that says most about the shop first. */
type Fallback = 'undelivered' | 'account' | 'undelivered-account' | 'subscription';
const FALLBACKS: Fallback[] = ['undelivered', 'account', 'undelivered-account', 'subscription'];

/** Finds a product a guest can order now, first among those that need no choice. */
async function findProduct(ctx: StepContext): Promise<void> {
  const deadline = searchDeadline(ctx);
  const shop: StockRule = {};
  const seen = new Set<string>();
  const known = new Set<string>();
  const pages = new Opened();
  /** Products in the shop's own lists. The homepage can also link to old ones, in a banner. */
  const listed = new Set<string>();
  const brokenInLists = () => pages.broken.filter((url) => listed.has(productKey(url)));
  const lists = { known: new Set<string>(), read: new Set<string>(), opened: new Opened(), emptyCategories: 0, unclear: false, understood: false, sitemap: false };
  /** Every list there is was read, and said in OpenCart's own words what is in it. */
  const allListsRead = () => lists.sitemap && !lists.unclear && [...lists.known].every((list) => lists.read.has(list));
  const count = { looked: 0, soldOut: 0, noButton: 0, unknown: 0, personalised: 0 };
  let withChoices: { url: string; html: string; facts: ProductFacts }[] = [];
  let incomplete = false;
  const fallbacks: { kind: Fallback; url: string; name: string }[] = [];
  /** From a link on the homepage, with a cart or a checkout that gives no clear answer. The lists are looked at first. */
  let doubtful: { url: string; name: string } | undefined;
  const subscriptions: { url: string; html: string; facts: ProductFacts }[] = [];
  const take = (url: string, name: string): true => {
    if (name) ctx.info.product = name;
    ctx.info.productUrl = url;
    return true;
  };

  const fallBack = (): boolean => {
    const best = FALLBACKS.map((kind) => fallbacks.find((f) => f.kind === kind)).find((f) => f !== undefined);
    return !!best && take(best.url, best.name);
  };

  const buyable = async (url: string, html: string, facts: ProductFacts): Promise<boolean> => {
    const answer = await inStock(ctx, html, facts, deadline, shop);
    if (answer === 'no') count.soldOut++;
    else if (answer === 'unknown') incomplete = true;
    else if (answer === 'choice' || facts.needsFile) count.personalised++;
    else if (answer === 'unsure' && !listed.has(productKey(url)) && !lists.known.size) doubtful ??= { url, name: facts.name };
    else if (answer === 'yes' || answer === 'unsure') return take(url, facts.name);
    else {
      // Downloads and services: the checkout leaves out the delivery. And OpenCart asks for an account
      // for whatever has a download or a subscription. A product that is delivered and that a guest can
      // buy says more about the shop, so look at some more first.
      fallbacks.push({ kind: facts.subscription ? 'subscription' : answer, url, name: facts.name });
      if (fallbacks.filter((f) => f.kind === 'account').length >= MAX_ACCOUNT) return fallBack();
    }
    return false;
  };
  const tryWithChoices = async (): Promise<boolean> => {
    const waiting = withChoices;
    withChoices = [];
    for (const p of waiting) {
      if (outOfTime(deadline)) incomplete = true;
      else if (await buyable(p.url, p.html, p.facts)) return true;
    }
    return false;
  };
  const late = () => outOfTime(Math.min(pages.end(ctx, deadline), pages.fine ? deadline : lists.opened.end(ctx, deadline)));
  /** Looks at products of one page of the shop. */
  const look = async (links: string[]): Promise<boolean> => {
    let broken = 0;
    for (const url of links) known.add(productKey(url));
    let waiting = links;
    for (let next = 0; next < waiting.length; ) {
      const url = waiting[next++]!;
      if (seen.has(productKey(url))) continue;
      if (seen.size >= MAX_PRODUCTS || late()) {
        incomplete = true;
        return false;
      }
      seen.add(productKey(url));
      const sent = await send(ctx, deadline, url);
      const res = sent === 'dropped' ? undefined : sent;
      let facts = res?.status === 200 ? await ctx.page.evaluate(productInPage, res.text) : undefined;
      if (res && facts && !facts.button && (await ctx.page.evaluate(nothingInPage, res.text))) facts = undefined;
      if (sent) {
        // A product address that leads to the homepage, or shows it, is as good as gone. So is one without anything on it.
        const error = facts?.product ? undefined : !res ? DROPPED : (pageError(res.status, res.url, res.text) ?? (res.status === 200 && (!facts || IS_HOME.test(res.text)) ? NO_BUTTON : undefined));
        pages.note(url, res?.status ?? 0, error);
        if (error && ++broken === 1 && !pages.fine) {
          waiting = spreadFirst(waiting.slice(next).filter((link) => !seen.has(productKey(link))));
          next = 0;
        }
      }
      if (!res || !facts) incomplete = true;
      // Enough of this list. Another one may have products that open.
      if (!pages.fine && broken >= HANDFUL) return false;
      if (!res || !facts?.product) continue;
      count.looked++;
      if (!facts.button) facts.purchase ? count.unknown++ : count.noButton++;
      else if (facts.exhausted) count.soldOut++;
      else if (facts.subscription) subscriptions.push({ url, html: res.text, facts });
      else if (facts.choices) withChoices.push({ url, html: res.text, facts });
      else if (await buyable(url, res.text, facts)) return true;
      // A shop with clothes has nothing but products with sizes.
      if (withChoices.length >= 4 && (await tryWithChoices())) return true;
    }
    return false;
  };

  const home = await ctx.page.evaluate(linksInPage, undefined);
  /** The homepage has something JourneyGuard cannot read: a page the owner wrote, or a theme with its own product boxes. */
  const homeMaySell = () => home.sells || home.others.some((link) => !lists.read.has(withLimit(link)) && !seen.has(productKey(link)));
  if (await look(home.products)) return;
  const fromSitemap = async (): Promise<string[]> => {
    const map = await ask(ctx, deadline, await route(ctx, 'information/sitemap'));
    lists.sitemap = map?.status === 200 && /\sid=["']information-sitemap["']/.test(map.text);
    return map?.status === 200 ? (await ctx.page.evaluate(linksInPage, map.text)).categories : [];
  };
  const readLists = async (found: string[]): Promise<boolean> => {
    const fresh = [...new Set(found.map((list) => withLimit(list)))].filter((list) => !lists.read.has(list));
    for (const list of fresh) lists.known.add(list);
    let waiting = spread(fresh, MAX_LISTS);
    for (let asked = 0; waiting.length && asked < MAX_LISTS; asked++) {
      const list = waiting[0]!;
      waiting = waiting.slice(1);
      // Broken products in the lists of the shop itself: that is enough to look at.
      if (!pages.fine && brokenInLists().length >= HANDFUL) return false;
      if (late()) {
        incomplete = lists.unclear = true;
        return false;
      }
      lists.read.add(list);
      const sent = await send(ctx, deadline, withLimit(list, '100'));
      const res = sent === 'dropped' ? undefined : sent;
      if (!res || res.status >= 500) incomplete = true;
      const page = res?.status === 200 ? await ctx.page.evaluate(linksInPage, res.text) : undefined;
      if (!res) {
        if (sent) lists.opened.note(list, 0, DROPPED);
      } else if (page?.products.length) lists.opened.note(list, res.status, undefined);
      else lists.opened.note(list, res.status, pageError(res.status, res.url, res.text) ?? ((await ctx.page.evaluate(nothingInPage, res.text)) ? noContent(list) : undefined));
      if (!page) {
        lists.unclear = true;
        continue;
      }
      if (page.more) incomplete = true;
      if (!page.products.length) {
        if (page.kind === 'empty' && page.category) lists.emptyCategories++;
        if (page.kind === 'folder') {
          // Down before across: a shop with many levels can have its products on the lowest one only.
          const below = page.folder.map((link) => withLimit(link)).filter((link) => !lists.read.has(link));
          for (const link of below) lists.known.add(link);
          const next = spread(below, 2);
          waiting = [...new Set([...next, ...waiting, ...below])];
        }
        if (page.kind === 'unknown') lists.unclear = true;
      }
      if (page.listed) lists.understood = true;
      for (const url of page.products) listed.add(productKey(url));
      if (await look(page.products)) return true;
    }
    if (waiting.length || fresh.length > MAX_LISTS) incomplete = true;
    return false;
  };
  if (await readLists(home.categories)) return;
  // The menu does not have to show every category.
  if ((!home.categories.length || !count.looked) && brokenInLists().length < HANDFUL && (await readLists(await fromSitemap()))) return;
  if (await tryWithChoices()) return;
  if (fallBack()) return;
  withChoices = subscriptions;
  if ((await tryWithChoices()) || fallBack()) return;

  if (!pages.fine) {
    // One of them is broken for sure when the shop lists it, or when the lists do not open either. A handful
    // of links is more than a forgotten banner, unless there are lists JourneyGuard cannot read.
    const sure = brokenInLists()[0] ?? (!lists.opened.fine && (lists.opened.broken.length || pages.broken.length >= HANDFUL) ? pages.broken[0] : undefined);
    if (sure && pages.allBroken(known.size)) {
      await failAsSeen(ctx, sure, deadline, async () => ((await ctx.page.locator('#common-home').count()) || (await staysEmpty(ctx, deadline)) ? NO_BUTTON : undefined));
    }
  }
  // A product that opens from an old link and cannot be bought changes nothing: behind the menu there is no shop.
  if (lists.opened.allBroken(pages.fine ? HANDFUL : lists.known.size)) {
    const list = lists.opened.broken[0]!;
    await failAsSeen(ctx, list, deadline, async () => ((await staysEmpty(ctx, deadline)) ? noContent(list) : undefined));
  }
  if (doubtful) {
    take(doubtful.url, doubtful.name);
    return;
  }
  const limited = pages.limited ?? lists.opened.limited;
  if (limited) throw new NotTestedError(rateLimited(limited));
  // Refused, and nobody knows whether customers are. The browser may get in, or it says by whom it was refused.
  const forbidden = pages.fine ? undefined : (pages.forbidden ?? (lists.opened.fine ? undefined : lists.opened.forbidden));
  if (forbidden) await failAsSeen(ctx, forbidden, deadline);
  if (outOfTime(deadline)) throw new NotTestedError(TOO_SLOW);
  // OpenCart has to say so in a category: a shop without any can sell from its homepage alone.
  if (!count.looked) throw new NotTestedError(lists.emptyCategories && !listed.size && allListsRead() ? NO_PRODUCTS : NONE_FOUND);
  if (count.personalised) throw new NotTestedError(PERSONALISED);
  if (count.unknown) throw new NotTestedError(UNKNOWN_BUTTON);
  // Without a list it can read, JourneyGuard has seen what the homepage shows, and not the shop.
  if (incomplete || !(lists.understood || (allListsRead() && !homeMaySell()))) throw new NotTestedError(noneOf(count.looked));
  // Some extensions take the button away from what is sold out.
  if (!count.soldOut) throw new StepError(noButtons(count.noButton));
  throw new StepError(SOLD_OUT);
}

async function openProduct(ctx: StepContext, pinned: boolean): Promise<void> {
  const deadline = searchDeadline(ctx);
  await gotoUrl(ctx, String(ctx.info.productUrl), ctx.timeoutMs);
  await assertNoErrorPage(ctx);
  await assertOwnAddress(ctx);
  const html = await ctx.page.content();
  const facts = await ctx.page.evaluate(productInPage, html);
  if (!facts.product) throw new StepError(pinned ? NOT_A_PRODUCT : NO_BUTTON);
  if (!facts.button) {
    if (facts.purchase) throw new NotTestedError(UNKNOWN_BUTTON);
    throw new StepError(NO_BUTTON);
  }
  // findProduct has asked this already about a product it found itself.
  if (!pinned) return;
  if (facts.name) ctx.info.product = facts.name;
  const answer = facts.exhausted ? 'no' : await inStock(ctx, html, facts, deadline);
  if (answer === 'no') throw new StepError(PINNED_SOLD_OUT);
  if (facts.needsFile) throw new NotTestedError(PERSONALISED);
  if (answer === 'choice') throw new NotTestedError(CHOICE_NEEDED);
}

const ADD_REQUEST = /[?&]route=checkout\/cart(?:[./|]|%7C)add\b/i;

async function addToCart(ctx: StepContext): Promise<void> {
  const response = await answerToClick(ctx, locate(ctx.page, ADD_TO_CART), 'add to cart button', (r) => r.request().method() === 'POST' && ADD_REQUEST.test(r.url()));
  await ctx.page.waitForLoadState('load', { timeout: ctx.timeoutMs }).catch(() => undefined);
  if (!response) return;
  if (response.status() >= 400) {
    await assertNotKeptOut(response);
    throw new StepError(addFailed(response.status()));
  }
  // OpenCart 4 answers a crash with a redirect to error.html, which itself is HTTP 200.
  if (response.status() >= 300 && /(?:^|\/)error\.html\b/i.test((await response.headerValue('location').catch(() => null)) ?? '')) throw new StepError(ADD_CRASHED);
  const answer = readAddAnswer(await response.text().catch(() => ''));
  if (answer.choice) throw new NotTestedError(CHOICE_NEEDED);
  if (answer.refused !== undefined) throw new StepError(refusedToAdd(answer.refused));
  if (answer.added) ctx.info.added = true;
}

async function openCart(ctx: StepContext, cartPath: string | undefined): Promise<void> {
  const added = ctx.info.added === true;
  delete ctx.info.added;
  await gotoUrl(ctx, cartPath ? resolveUrl(ctx.baseUrl, cartPath) : await route(ctx, 'checkout/cart'), ctx.timeoutMs);
  await assertNoErrorPage(ctx);
  const lines = await ctx.page.locator(CART_LINES).count();
  if (lines < 1) {
    assertNotLimited(ctx);
    throw new StepError(added ? CART_LOST : CART_EMPTY);
  }
  ctx.info.cartItems = lines;
}

type CheckoutState = 'guest' | 'account' | 'login' | 'cart' | false;

/**
 * Runs in the page: what does the checkout offer a visitor? By OpenCart's own ids, never by the
 * wording. It is polled, because OpenCart 3 loads each step into the page afterwards, so false means
 * "not yet".
 */
function checkoutInPage(): CheckoutState {
  const seen = (selector: string) => Array.from(document.querySelectorAll(selector)).some((e) => e.getClientRects().length > 0);
  // An empty cart has a page of its own in OpenCart 3.
  if (document.querySelector('#checkout-cart, #error-not-found')) return 'cart';
  if (seen('#account-login input[name="password"]')) return 'login';
  // OpenCart 4: one page with everything.
  if (seen('#form-register input[name="email"]')) {
    if (document.querySelector('#form-register input[name="account"]')) return 'guest';
    // Nothing to choose: whoever buys gets an account. The rest of the page must be there as well.
    return seen('#form-register input[name="password"]') && seen('#button-register') && document.querySelector('#checkout-payment-method') && document.querySelector('#checkout-confirm')
      ? 'account'
      : false;
  }
  // OpenCart 3: its first step, up to the last button in it.
  if (seen('#collapse-checkout-option #button-account')) {
    if (document.querySelector('input[name="account"][value="guest"]')) return 'guest';
    return document.querySelector('input[name="account"][value="register"]') && seen('#collapse-checkout-option #button-login') ? 'account' : false;
  }
  return false;
}

async function openCheckout(ctx: StepContext, checkoutPath: string | undefined, pinned: boolean): Promise<void> {
  const subscription = ctx.info.subscription === true;
  delete ctx.info.subscription;
  const url = checkoutPath ? resolveUrl(ctx.baseUrl, checkoutPath) : ((await hrefOf(ctx, CHECKOUT_LINKS)) ?? (await route(ctx, 'checkout/checkout')));
  const response = await openPage(ctx, url, ctx.timeoutMs);
  // Before waiting: OpenCart 4 sends a visitor to its error page when something crashes.
  await assertNoErrorPage(ctx);
  const state = await ctx.page.waitForFunction(checkoutInPage, undefined, { timeout: ctx.timeoutMs }).then((s) => s.jsonValue(), () => false as const);
  // A page that died halfway can still print a form: an error page is a fault, whatever else it shows.
  await assertNoErrorPage(ctx);
  if (state === 'guest') {
    await assertFinished(ctx, response, (page) => findTag(page, 'form', (a) => a.id === 'form-register')?.at ?? page.search(/\sid=["']collapse-checkout-option["']/));
    return guestForm(ctx);
  }
  if (state === 'account' || state === 'login') return accountNeeded(ctx, response, state, subscription);
  if (state === 'cart') {
    if ((await ctx.page.locator(CART_LINES).count()) === 0) throw new StepError(CHECKOUT_LOST_CART);
    const said = oneLine(await ctx.page.locator('#checkout-cart :is(.alert-danger, .alert-warning):visible').first().innerText({ timeout: 1_000 }).catch(() => '')).replace(/\s*×$/, '');
    // OpenCart itself only refuses what is out of stock, and that was looked at. A rule of the shop
    // (a minimum amount) that this one product does not meet is no fault.
    if (said && !pinned && !readCartPage(await ctx.page.content()).missing) throw new NotTestedError(notWithThis(said));
    throw new StepError(sentBack(said));
  }
  assertNotLimited(ctx);
  await assertFinished(ctx, response, /<body\b/, true);
  // OpenCart's own checkout without its form is broken. Anything else to fill in is a checkout extension.
  const own =
    (await ctx.page.locator('#form-register, #collapse-checkout-option, #checkout-payment-method').count()) > 0 &&
    (await ctx.page.locator('#content input[name="email"]:visible').count()) === 0;
  if (!own && (await ctx.page.evaluate(fieldsInPage, '#content').catch(() => false))) throw new NotTestedError(UNKNOWN_CHECKOUT);
  throw new StepError(NO_FORM);
}

/** OpenCart 3 fetches the form by itself, without a closing tag that would show its end. The button stands below its last field. */
async function formHasButton(ctx: StepContext): Promise<void> {
  const button = await buttonThatLeadsOn(ctx, '#button-guest', '#collapse-payment-address');
  if (button === 'none') throw new StepError(CUT_OFF);
  if (button === 'other') throw new NotTestedError(UNKNOWN_CONTINUE);
}

/** OpenCart 3 asks "account or guest?" first and then fetches the form. Choosing "guest" stores nothing. */
async function guestForm(ctx: StepContext): Promise<void> {
  const guest = ctx.page.locator('#collapse-checkout-option input[name="account"][value="guest"]');
  if ((await guest.count()) === 0) {
    if ((await buttonThatLeadsOn(ctx, '#button-register', '#form-register')) !== 'own') throw new NotTestedError(UNKNOWN_CONTINUE);
    return;
  }
  await tick(ctx, guest);
  // While its panel is still opening, a click on the button can miss it.
  await panelsAtRest(ctx);
  await safeClick(ctx, ctx.page.locator('#button-account'), 'continue button', ctx.timeoutMs);
  const email = ctx.page.locator('#collapse-payment-address input[name="email"]');
  const there = (state: 'attached' | 'visible', timeout: number) => email.waitFor({ state, timeout }).then(() => true, () => false);
  if (await there('attached', ctx.timeoutMs)) {
    if (await there('visible', 3_000)) return formHasButton(ctx);
    // The form came and its panel stayed shut: a customer opens it with a click on its title.
    await ctx.page.locator('a[href="#collapse-payment-address"]').click({ timeout: 3_000 }).catch(() => undefined);
    if (await there('visible', 3_000)) return formHasButton(ctx);
  }
  assertNotLimited(ctx);
  throw new StepError(NO_FORM);
}

/**
 * The shop lets nobody buy without an account. That is how it is set up, not a fault, and it takes a
 * page that says so in full: OpenCart's checkout with everything but the choice "guest", or its login
 * page after a redirect, and in both cases sent to its end by the server. A broken, emptied or cut-off
 * checkout is none of these.
 */
async function accountNeeded(ctx: StepContext, response: Response | null, state: 'account' | 'login', subscription: boolean): Promise<never> {
  if (state === 'login' && !response?.request().redirectedFrom()) throw new StepError(`Expected the checkout, but landed on ${ctx.page.url()}`);
  const mark = state === 'login' ? /id=["']account-login["']/ : /id=["'](?:form-register|collapse-checkout-option)["']/;
  await assertFinished(ctx, response, mark, true);
  // OpenCart always asks for an account for a subscription and for a download, so that says nothing about
  // the shop's other products. Without a part for the delivery there is nothing to ship in the cart.
  if (state === 'account' && subscription) throw new NotTestedError(SUBSCRIPTION_NEEDS_ACCOUNT);
  if (state === 'account' && !(await isDelivered(ctx))) throw new NotTestedError(NOT_SHIPPED_NEEDS_ACCOUNT);
  ctx.info.loginRequired = true;
  throw new NotTestedError(LOGIN_REQUIRED);
}

/**
 * OpenCart writes an order into the database (status 0, "Missing Orders") as soon as a payment method
 * is saved, and some one-page checkouts save one by themselves when they open. Such a request never
 * leaves the browser, and it is not the shop's fault, so it does not fail the check either.
 */
async function keepOrdersOut(ctx: StepContext): Promise<void> {
  await ctx.page.route(/[?&]route=(?:checkout|extension)/i, (r) => {
    const request = r.request();
    return orderRequestReason(request.method(), request.url(), request.postData() ?? '') ? r.abort('blockedbyclient') : r.fallback();
  });
}

export const opencartPreset: PresetBuilder = (options, { lang }) => {
  const productUrl = optStr(options, 'productUrl');
  const cartPath = optStr(options, 'cartPath');
  const checkoutPath = optStr(options, 'checkoutPath');
  const expectPayments = optStrings(options, 'expectPayments');
  // The payment methods show only after a name and an address were sent to the shop. OpenCart keeps
  // them in the visitor's session and creates nothing, but they are sent only when the owner says so.
  const payment = optBool(options, 'payment', true);
  const fillCheckout = payment && optBool(options, 'fillCheckout', false);

  return {
    name: label(lang, 'opencartJourney'),
    stages: [
      {
        name: label(lang, 'website'),
        steps: [
          {
            name: 'Homepage opens',
            custom: async (ctx) => {
              ctx.info.platform = 'OpenCart';
              await keepOrdersOut(ctx);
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
              if (productUrl) ctx.info.productUrl = resolveUrl(ctx.baseUrl, productUrl);
              else {
                await assertOwnAddress(ctx);
                await findProduct(ctx);
              }
            },
          },
          { name: 'Product page opens', custom: (ctx) => openProduct(ctx, !!productUrl) },
          { name: 'Add-to-cart button visible', expectVisible: ADD_TO_CART },
        ],
      },
      {
        name: label(lang, 'addToCart'),
        steps: [
          {
            name: 'Choose product options',
            custom: async (ctx) => {
              const facts = await ctx.page.evaluate(productInPage, undefined);
              if (facts.choices) ctx.info.variationSelected = true;
              if (facts.subscription) ctx.info.subscription = true;
            },
          },
          { name: 'Click add to cart', custom: addToCart },
          { name: 'Cart page lists the product', custom: (ctx) => openCart(ctx, cartPath) },
          { name: 'Cart items visible', expectVisible: CART_LINES },
        ],
      },
      {
        name: label(lang, 'checkout'),
        steps: [{ name: 'Checkout page opens with its form', custom: (ctx) => openCheckout(ctx, checkoutPath, !!productUrl) }],
      },
      fillCheckout
        ? { name: label(lang, 'payment'), steps: payAsGuest(optRecord(options, 'guest'), expectPayments, !!productUrl) }
        : { name: label(lang, 'payment'), steps: [], notTestedReason: label(lang, payment ? 'paymentNeedsDetails' : 'paymentDisabled') },
      { name: label(lang, 'placeOrder'), steps: [], notTestedReason: label(lang, 'safeMode') },
    ],
  };
};
