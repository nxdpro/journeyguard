import tls from 'node:tls';
import type { Locator, Request, Response } from 'playwright';
import type { FailedRequest, Step, StepContext } from '../types.js';
import { keptOut, NotTestedError, openPage, safeClick, StepError } from '../steps.js';
import { elements, without, withoutTags } from '../markup.js';
import { siteAnswer, siteRequest, type SiteRequest } from '../site-request.js';
import { sameHost, truncate } from '../util.js';

const HOST_DEFAULT = 'Default page of the web server';

/**
 * Text that means the page is broken even when the server answers 200 OK. These phrases also appear
 * in blog posts and help articles, so they only count when the page looks like an error page:
 * short, or the phrase is in the title or main heading.
 */
export const FATAL_PAGE_TEXT: { pattern: RegExp; label: string; /** Only on a page that says little else: on others it can be an entry of a menu. */ alone?: boolean }[] = [
  { pattern: /there has been a critical error on (this|your) website/i, label: 'WordPress critical error' },
  { pattern: /υπήρξε ένα κρίσιμο σφάλμα/i, label: 'WordPress critical error' },
  { pattern: /error establishing a database connection/i, label: 'Database connection error' },
  { pattern: /σφάλμα (κατά τη )?σύνδεσης? (με|στη) (τη )?βάση δεδομένων/i, label: 'Database connection error' },
  { pattern: /briefly unavailable for scheduled maintenance/i, label: 'Stuck in WordPress maintenance mode' },
  { pattern: /\b(502 bad gateway|503 service (temporarily )?unavailable|504 gateway time-?out)\b/i, label: 'Server gateway error' },
  { pattern: /this store is unavailable/i, label: 'Store unavailable' },
  // OpenCart 4 sends visitors to this page when something crashes, and the page itself answers 200 OK.
  { pattern: /\b500 - internal error\b|\binternal server error!/i, label: 'Internal server error' },
  // Pages of the web host in place of the site, all with 200 OK: their own titles and headings, word for word.
  { pattern: /^(?:(?:this )?(?:account|website|site) (?:has been )?suspended\.?|cuenta suspendida\.?)$/im, label: 'Hosting account suspended', alone: true },
  // "Your domain has expired: what now?" is an article.
  { pattern: /^(?:(?:this|the) domain(?: name)? has expired\b(?!\s*[:?])|your domain(?: name)? has expired(?:[.!]|$))/im, label: 'Domain expired' },
  {
    pattern:
      /^(?:welcome to (?:nginx|openresty)!|welcome to nginx on (?:debian|ubuntu|fedora|epel|centos|red hat enterprise linux|rocky linux|almalinux|amazon linux)!|welcome to centos|apache2? (?:\S+ )?default page\b.*|(?:apache |nginx )?http server test page\b.*|test page for the (?:\S+ )?http server\b.*|apache is functioning normally|success! your new web server is ready to use\.?|parked domain name on hostinger dns system|default web site page|domain default page|web server's default page|iis windows(?: server)?|iis7|microsoft internet information services 8)$/im,
    label: HOST_DEFAULT,
    alone: true,
  },
];
/** The listing of a folder: Apache, nginx. Some sites have such folders on purpose, so only the main one counts. */
const FOLDER_LIST = /^index of (\/.*)$/im;
const bare = (folder: string) => folder.trim().replace(/\/$/, '');
/** The folder a site is in, written the way its listing writes it. */
function folderOf(address: string): string {
  const folder = new URL(address).pathname.replace(/[^/]*\.(?:php|html?|aspx?)$/i, '');
  try {
    return decodeURIComponent(folder);
  } catch {
    return folder;
  }
}
/** The page Apache serves before a site is there has nothing but this sentence. */
const APACHE_WORKS = /^it works!$/i;

/** PHP prints errors before the page when display_errors is on: "Fatal error: … in /x.php on line 12". */
const PHP_ERROR = /(^|\n)\s*(?:php )?(fatal|parse) error:.{0,400}?(?:\bon line \d+|\.php:\d+)/i;
/** OpenCart 4 prints this in place of the page when it shows errors, and always when its database is away (HTTP 200). */
const OPENCART_ERROR = /(?:^|\s)Error: [\s\S]{1,800}?\sFile: \S+\.php\s+Line: \d+\s+Backtrace: 0\b/;
/**
 * Markup only the error machinery itself prints, wherever it lands on the page (a checkout template
 * can die halfway down, after the header and menu). An article quoting an error escapes the tags.
 */
const ERROR_MARKUP: { pattern: RegExp; label: string }[] = [
  { pattern: /<b>\s*(?:fatal|parse) error\s*<\/b>\s*:/i, label: 'PHP fatal error' },
  { pattern: /<body\b[^<>]*\bid=["']error-page["']|<div class=["']wp-die-message["']/i, label: 'WordPress error page' },
];

/** What PHP prints for one fault that does not end the page: "Warning: … in /x.php on line 12". */
const PHP_MESSAGE = /(?:php )?(?:warning|notice|deprecated|strict standards|(?:fatal|parse) error):\s[\s\S]{1,2000}?\bon line \d+/gi;

/**
 * PHP warnings and nothing else, as OpenCart 3 answers every address when its database refuses a query.
 * A page that still has its header or its scripts is one that customers can use, whatever is printed above it.
 */
function onlyPhpMessages(text: string, html: string): string | undefined {
  // It looks far ahead from every "Notice:" on the page, and no list of warnings is this long.
  if (!text || text.length > 20_000 || /<(?:script|img|form|iframe|header|nav|main|footer)\b/i.test(html)) return undefined;
  const rest = text.replace(PHP_MESSAGE, '');
  if (rest === text || /[\p{L}\p{N}]/u.test(rest)) return undefined;
  return /mysqli|\bPDO|SQLSTATE|\bpg_/.test(text) ? 'Database query error' : 'PHP warnings instead of the page';
}

/** Error pages from WordPress, PHP, nginx or Cloudflare are a few hundred characters long. */
const ERROR_PAGE_MAX_CHARS = 1_500;
/** A page of the web host has a name, the message, whom to write to. One with a menu has more lines. */
const HOST_PAGE_MAX_LINES = 6;

export async function pageText(ctx: StepContext): Promise<string> {
  return ctx.page.locator('body').innerText({ timeout: 5_000 }).catch(() => '');
}

/** Lower case without accents, so Greek matches with or without τόνους ("ρομπότ" = "ρομποτ"). */
export function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ');
}

/**
 * Anti-spam and anti-bot answers ("confirm you are not a robot", "reCAPTCHA verification failed",
 * "Επιβεβαιώστε ότι δεν είστε ρομπότ"). Matched against plain() text.
 */
export const ANTI_BOT_TEXT =
  /not a robot|are you a (?:robot|human)|verify (?:that )?you are (?:a )?human|human verification|captcha|bot (?:detected|protection)|(?:marked|flagged|detected) as spam|spam (?:protection|filter|detected)|ρομποτ|επαληθευση (?:ασφαλειασ|οτι ειστε ανθρωποσ)/g;

/** Returns the error label when the current page is an error page, otherwise undefined. `home` is the folder the site is in. */
export function errorPageLabel(text: string, title = '', heading = '', html = '', home = '/'): string | undefined {
  const trimmed = text.trim();
  if (PHP_ERROR.test(trimmed.slice(0, 800))) return 'PHP fatal error';
  if (OPENCART_ERROR.test(trimmed.slice(0, 2_000))) return /could not make a database link/i.test(trimmed) ? 'Database connection error' : 'PHP fatal error';
  const marked = ERROR_MARKUP.find((m) => m.pattern.test(html));
  if (marked) return marked.label;
  const messages = onlyPhpMessages(trimmed, html);
  if (messages) return messages;
  const short = trimmed.length < ERROR_PAGE_MAX_CHARS;
  if (APACHE_WORKS.test(trimmed)) return HOST_DEFAULT;
  const named = `${title.trim()}\n${heading.trim()}`;
  const alone = short && trimmed.split('\n').filter((line) => line.trim()).length <= HOST_PAGE_MAX_LINES;
  const hit = FATAL_PAGE_TEXT.find((f) => f.pattern.test(named) || ((f.alone ? alone : short) && f.pattern.test(trimmed)));
  if (hit) return hit.label;
  const folder = FOLDER_LIST.exec(named)?.[1];
  return folder !== undefined && bare(folder) === bare(home) ? HOST_DEFAULT : undefined;
}

/**
 * Why a page that was asked for without a browser does not open for customers, or undefined when it does.
 * Not 401, 403 and 429: those say that the visitor is kept out, not that the page is broken.
 */
export function pageError(status: number, url: string, html: string): string | undefined {
  if (status === 404 || status === 410 || status >= 500) return `HTTP ${status} on ${url}`;
  if (status !== 200) return undefined;
  const between = (tag: string) => withoutTags(elements(html, tag)[0] ?? '');
  const text = withoutTags(without(html, 'head', 'script', 'style')).trim();
  const label = errorPageLabel(text, between('title'), between('h1'), html);
  if (label) return `Page shows an error: ${label}`;
  // PHP that dies early sends nothing, or one bare sentence ("the ionCube PHP Loader needs to be installed").
  // A page of scripts is another matter: a firewall can ask for one more step that way.
  if (/<(?:meta|script|noscript|img|iframe|frameset|form)\b/i.test(html)) return undefined;
  const said = oneLine(text);
  if (!said) return `The page is empty (HTTP 200 on ${url})`;
  if (/<(?:!doctype|html|head|body)\b/i.test(html) || said.length >= ERROR_PAGE_MAX_CHARS || KEPT_OUT_TEXT.test(plain(said))) return undefined;
  return `The page shows nothing but "${truncate(said, 120)}" (HTTP 200 on ${url})`;
}

/** Why a page does not open when there is no page at all behind its address. What the customer gets is looked at in the browser. */
export const DROPPED = 'No page behind this address';

export interface Requested {
  status: number;
  url: string;
  ok: boolean;
  text: string;
}

/**
 * Asks for a page of the shop without the browser. "dropped": there is none, because the server closed the
 * connection (a PHP process that died), or because redirects do not end or lead to a server that is gone.
 * "not-sent": the address is not one of the shop's own (see site-request.ts), so nothing is known about its
 * page and it is never a broken one. undefined: no answer in time.
 */
export async function requested(ctx: StepContext, address: string, options: SiteRequest): Promise<Requested | 'dropped' | 'not-sent' | undefined> {
  const res = await siteAnswer(ctx, address, options);
  if (typeof res === 'string') return res === 'none' ? undefined : res;
  if (res.status() >= 300 && res.status() < 400) return 'dropped';
  const text = await res.text().catch(() => undefined);
  return text === undefined ? undefined : { status: res.status(), url: res.url(), ok: res.ok(), text };
}

/**
 * A page with the shop's own header or menu, and nothing else but its side columns: no text, no picture, no
 * form. Whatever a theme calls its parts, it shows something there. Runs in the page.
 */
export function nothingInPage(html: string | undefined): boolean {
  const doc = html === undefined ? document : new DOMParser().parseFromString(html, 'text/html');
  const frame = 'header, nav, footer, #top, #menu, #header, #footer';
  if (!doc.querySelector(frame)?.querySelector('a[href]')) return false;
  const body = doc.body.cloneNode(true) as HTMLElement;
  for (const e of Array.from(body.querySelectorAll(`${frame}, aside, #column-left, #column-right, .breadcrumb, script, style, template, noscript`))) e.remove();
  return !body.querySelector('img, picture, svg, video, canvas, iframe, object, form, input, select, textarea, button') && !body.textContent?.trim();
}

/** Some themes fill a page with a script afterwards: is there still nothing in it after a while? */
export async function staysEmpty(ctx: StepContext, deadline: number): Promise<boolean> {
  for (const end = Math.min(deadline, Date.now() + 5_000); ; ) {
    if (!(await ctx.page.evaluate(nothingInPage, undefined).catch(() => false))) return false;
    if (outOfTime(end)) return true;
    await ctx.page.waitForTimeout(250);
  }
}

/** A bare answer to somebody who is not let in. */
const KEPT_OUT_TEXT = /denied|forbidden|blocked|not allowed|too many|robot|captcha|human/;

/** So many pages are looked at before "all of them are broken" is said. A shop with fewer has all of them looked at. */
export const HANDFUL = 5;

/** What became of the pages of one kind (products, categories) that a search opened. */
export class Opened {
  /** Pages that opened, whatever was on them. One is enough to go on. */
  fine = 0;
  /** Pages that kept the monitor out (a firewall, a password): nobody knows what customers see there. */
  refused = 0;
  /** The first address that answered "too many requests", and the first that was refused in another way. */
  limited?: string;
  forbidden?: string;
  /** Addresses that answered with an error, in the order they were opened. */
  readonly broken: string[] = [];

  note(address: string, status: number, error: string | undefined): void {
    if (error) this.broken.push(address);
    else if (status < 400) this.fine++;
    else {
      this.refused++;
      if (status === 429) this.limited ??= address;
      else this.forbidden ??= address;
    }
  }

  /** Not one of the pages opened, and they are enough to speak of all `known` ones. */
  allBroken(known: number): boolean {
    return !this.fine && !this.refused && this.broken.length > 0 && this.broken.length >= Math.min(HANDFUL, known);
  }

  /** A search with nothing but broken pages so far ends earlier: the browser needs time to look at one, too. */
  end(ctx: StepContext, deadline: number): number {
    return !this.fine && this.broken.length ? deadline - ctx.timeoutMs : deadline;
  }
}

/**
 * Opens a page that answered the search with an error the way a customer does, and fails with what the
 * customer gets. When it opens now, it returns: the fault has passed, or it was only for the monitor.
 * `wrong` says what is wrong with a page that is no error page and still not the one that was asked for.
 */
export async function failAsSeen(ctx: StepContext, address: string, deadline: number, wrong?: () => Promise<string | undefined>): Promise<void> {
  let response: Response | null;
  try {
    response = await openPage(ctx, address, timeLeft(ctx, deadline));
  } catch (e) {
    if (outOfTime(deadline) && /did not load within/.test((e as Error).message)) throw new NotTestedError(TOO_SLOW);
    throw e;
  }
  await assertNoErrorPage(ctx);
  // The browser makes a page of everything, also of an empty answer.
  const raw = await response?.text().catch(() => undefined);
  const error = (raw === undefined ? undefined : pageError(response!.status(), address, raw)) ?? (await wrong?.());
  if (error) throw new StepError(error);
}

/**
 * Clicks, and hands back what the shop answers to the request that the click sends; undefined when nothing
 * comes. The time for the answer begins with the click itself: before it, closing a pop-up can take a while.
 */
export async function answerToClick(ctx: StepContext, button: Locator, label: string, wanted: (r: Response) => boolean): Promise<Response | undefined> {
  let answer: Response | undefined;
  const hear = (r: Response) => {
    if (!answer && wanted(r)) answer = r;
  };
  ctx.page.on('response', hear);
  try {
    await safeClick(ctx, button, label, ctx.timeoutMs);
    for (const end = Date.now() + ctx.timeoutMs; !answer && Date.now() < end; ) await ctx.page.waitForTimeout(50);
    return answer;
  } finally {
    ctx.page.off('response', hear);
  }
}

/** Said when the shop itself was not reached because the monitor asked too often. */
export const rateLimited = (address: string): string => keptOut('Rate limiting', 429, address);

/** Before the shop is blamed for a part of a page that is not there: did the monitor ask for it too often? */
export function assertNotLimited(ctx: StepContext): void {
  const refused = ctx.failedRequests().find((r) => r.status === 429 && /^(?:xhr|fetch|script)$/.test(r.resourceType) && sameHost(r.url, ctx.baseUrl));
  if (refused) throw new NotTestedError(rateLimited(refused.url));
}

/** WooCommerce's own "coming soon" page, in any language: its mark for page caches, and what the page is made of (some themes print no mark). */
const COMING_SOON = '.wp-block-woocommerce-coming-soon, [data-block-name="woocommerce/coming-soon"], .woocommerce-coming-soon-classic';

export async function assertNoErrorPage(ctx: StepContext): Promise<void> {
  const marked = await ctx.page.locator('meta[name="woo-coming-soon-page"]').count().catch(() => 0);
  if (marked > 0 || (await ctx.page.locator(COMING_SOON).first().isVisible().catch(() => false))) {
    throw new StepError('The shop is in "coming soon" mode: visitors see an announcement instead of the page');
  }
  const text = await pageText(ctx);
  const title = await ctx.page.title().catch(() => '');
  const heading = await ctx.page.locator('h1').first().innerText({ timeout: 1_000 }).catch(() => '');
  const html = await Promise.race([ctx.page.content().catch(() => ''), new Promise<string>((r) => setTimeout(() => r(''), 3_000))]);
  const label = errorPageLabel(text, title, heading, html, folderOf(ctx.baseUrl));
  if (label) throw new StepError(`Page shows an error: ${label}`);
}

export function noFatalErrors(): Step {
  return { name: 'No error page', custom: assertNoErrorPage };
}

export function recordLoadTime(key: string): Step {
  return {
    name: 'Measure load time',
    optional: true,
    custom: async (ctx) => {
      const ms = await ctx.page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        return nav ? Math.round(nav.loadEventEnd > 0 ? nav.loadEventEnd : nav.domContentLoadedEventEnd) : -1;
      });
      if (ms >= 0) ctx.info[key] = ms;
      if (ms > 8_000) ctx.warn(`Slow page: ${(ms / 1000).toFixed(1)}s to load`);
    },
  };
}

/** Flags broken CSS/JS of the site that silently breaks buttons and layouts. */
export function noBrokenAssets(): Step {
  return {
    name: 'Scripts and styles load',
    optional: true,
    custom: async (ctx) => {
      const origin = new URL(ctx.baseUrl).origin;
      const files = ctx.failedRequests().filter((r) => r.resourceType === 'script' || r.resourceType === 'stylesheet');
      // A lost file of somebody else is a tracker or a widget, also when that company runs WordPress too.
      // The site's own files can come from another address as well (a CDN, or the address of an old
      // copy): then many are lost at once, and styles are among them.
      const lostFrom = new Map<string, FailedRequest[]>();
      for (const r of files) {
        const address = new URL(r.url).origin;
        const lost = lostFrom.get(address);
        if (lost) lost.push(r);
        else lostFrom.set(address, [r]);
      }
      const own = new Set<FailedRequest>();
      for (const [address, lost] of lostFrom) {
        if (address === origin || (lost.length >= 3 && lost.some((r) => r.resourceType === 'stylesheet'))) for (const r of lost) own.add(r);
      }
      const broken = files.filter((r) => own.has(r));
      if (broken.length) {
        throw new StepError(`${broken.length} script/style file(s) failed to load, e.g. ${broken[0]!.url} (${broken[0]!.status ?? broken[0]!.failure})`);
      }
    },
  };
}

export function getCertificate(host: string, port = 443, timeoutMs = 10_000): Promise<tls.PeerCertificate> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: timeoutMs }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      if (!cert || !cert.valid_to) reject(new Error('no certificate presented'));
      else resolve(cert);
    });
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('timeout'));
    });
    socket.on('error', reject);
  });
}

export function sslCertificateStep(minDays: number): Step {
  return {
    name: 'Certificate is valid',
    custom: async (ctx) => {
      const url = new URL(ctx.baseUrl);
      if (url.protocol !== 'https:') {
        ctx.warn('Site is not served over HTTPS');
        return;
      }
      let cert: tls.PeerCertificate;
      try {
        cert = await getCertificate(url.hostname, Number(url.port) || 443);
      } catch (e) {
        ctx.warn(`Could not read the certificate directly (${(e as Error).message}); the browser check still passed`);
        return;
      }
      const days = Math.floor((new Date(cert.valid_to).getTime() - Date.now()) / 86_400_000);
      ctx.info.sslDaysLeft = days;
      ctx.info.sslIssuer = String(cert.issuer?.O ?? cert.issuer?.CN ?? 'unknown');
      if (days < 0) throw new StepError(`SSL certificate expired ${-days} day(s) ago`);
      if (days < minDays) throw new StepError(`SSL certificate expires in ${days} day(s)`);
      if (days < 30) ctx.warn(`SSL certificate expires in ${days} days`);
    },
  };
}

/** Said (and translated in i18n.ts) when the shop sells to logged-in customers only. */
export const LOGIN_REQUIRED =
  'The shop requires customers to log in before checkout, so the guest check stops here. The checkout form and the payment methods were not checked: JourneyGuard never logs in.';

/** Said when the checkout stops where its form belongs and the server never finished the page. */
export const CUT_OFF =
  'The checkout page is cut off where the checkout form belongs: the server stopped before it finished the page (often an add-on that ends the page early, or a PHP error)';

/*
 * What shop presets say in the same words, so that i18n.ts translates it and diagnose.ts explains it once.
 */
export const SOLD_OUT = 'No product is in stock and purchasable';
export const PINNED_SOLD_OUT = 'The product set in productUrl is sold out';
export const PERSONALISED =
  'This product has to be personalised before it can be bought, and JourneyGuard does not fill in such fields. Set productUrl to a product without personalisation.';
export const NONE_FOUND = 'JourneyGuard could not find a product in this shop by itself. Set productUrl to a product customers buy here.';
/**
 * Said when the shop itself says so on every list. It is no failure: a shop can sell from a page the owner
 * wrote, or products that only its search finds, and from outside that looks the same.
 */
export const NO_PRODUCTS =
  'No list of this shop shows a product, so buying was not checked. If your products have disappeared, look at the shop now. If it sells in another way, set productUrl to a product customers buy here.';
export const noContent = (address: string) => `The page opens without its content: ${address}`;
export const homeInstead = (address: string) => `The homepage opens in place of ${address}`;
export const NO_BUTTON = 'The product page has no add-to-cart button';
export const NOT_A_PRODUCT = 'The address in productUrl does not open a product page (the product may have been removed or switched off)';
export const CART_EMPTY = 'Clicked "add to cart" but the cart is still empty';
export const CART_LOST = 'The product was added, but the cart page is empty: the cart session was lost (often page caching on the cart page or a cookie problem)';
export const CHECKOUT_LOST_CART = 'Checkout sent us back to an empty cart: the cart session was lost (often page caching on cart/checkout or a cookie problem)';
export const NO_FORM = 'The checkout page opens without the checkout form, so nobody can order';
export const UNKNOWN_CHECKOUT =
  'The checkout page has a form JourneyGuard does not know (probably a checkout module), so it was not checked. Please report it, so that it can be recognised.';
export const UNKNOWN_CONTINUE =
  'The checkout form has no button to go on that JourneyGuard knows (the theme may use its own), so the checkout was not checked. Please report it, so that it can be recognised.';
export const NO_DELIVERY = 'Checkout offers no way of delivery for the test address';

export const TOO_SLOW =
  'The shop answers so slowly that JourneyGuard found no product to buy in the time it has. Set productUrl to a product that is always in stock, so that it does not have to search.';

/** When a search for a product has to be over: before the runner ends the step (see withDeadline there), which would look like an outage. */
export const searchDeadline = (ctx: StepContext): number => Date.now() + ctx.timeoutMs * 2 + 10_000;
/** A request that was cut short by the deadline can end a moment before it, hence the margin. */
export const outOfTime = (deadline: number): boolean => Date.now() > deadline - 250;
/** How long the next answer may take. Never 0, which would mean "for ever". */
export const timeLeft = (ctx: StepContext, deadline: number): number => Math.max(1, Math.min(ctx.timeoutMs, deadline - Date.now()));

export const noneOf = (looked: number) =>
  `None of the ${looked} products JourneyGuard looked at can be bought right now, but there may be others. Set productUrl to a product that is always in stock.`;
export const guestRefused = (said: string) => `The checkout did not accept the test guest: "${truncate(said, 200)}". Change its details with the "guest" option.`;
export const refusedToAdd = (said: string) => `The shop refused to add the product to the cart: "${truncate(said, 200)}"`;
export const addFailed = (status: number) => `The add-to-cart request failed (HTTP ${status})`;
export const sentBack = (said: string) => `The checkout sends customers back to the cart${said ? `: "${truncate(said, 200)}"` : ''}`;

/** The text of an answer or an element, without tags and line breaks. What a shop has to say stands at the beginning. */
export const oneLine = (text: string) => withoutTags(text.slice(0, 20_000)).replace(/\s+/g, ' ').trim();

/** Up to `max` page numbers of a listing, spread from the first to the last one. */
export function spreadPages(count: number, max: number): number[] {
  if (count <= max) return Array.from({ length: Math.max(1, count) }, (_, i) => i + 1);
  return Array.from({ length: max }, (_, i) => 1 + Math.round((i * (count - 1)) / Math.max(1, max - 1)));
}

export const spread = <T>(items: T[], max: number): T[] => (items.length ? spreadPages(items.length, max).map((n) => items[n - 1]!) : []);

/**
 * What is left of a list whose first page did not open: a few from all over it come first. The next ones
 * may be broken for the same reason (one import, one brand), and those say little about the others.
 */
export function spreadFirst<T>(rest: T[]): T[] {
  const first = spread(rest, HANDFUL - 1);
  return [...first, ...rest.filter((item) => !first.includes(item))];
}

/** Anything to fill in within the page's content (a newsletter box in the footer is not). Runs in the page. */
export function fieldsInPage(area: string): boolean {
  const content = document.querySelector(area) ?? document.querySelector('main') ?? document.body;
  return Array.from(content.querySelectorAll('input:not([type=hidden]):not([type=search]):not([name=s]):not([name=search]), select, textarea, iframe')).some(
    (e) => e.getClientRects().length > 0 && !e.closest('footer, .block_newsletter, .email_subscription, [id*="newsletter"]'),
  );
}

/** Ticks what is called `wanted`, by its value or its text. Runs in the page. */
function tickInPage(els: Element[], wanted: string): 'none' | 'done' | 'refused' {
  const plain = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const seen = (e: Element) => e.getClientRects().length > 0;
  // Many themes hide the box itself and draw another one in its label.
  const boxes = (els as HTMLInputElement[]).filter((e) => !e.disabled && (seen(e) || Array.from(e.labels ?? []).some(seen)));
  if (!boxes.length) return 'none';
  const find = (text: string) => boxes.find((e) => e.value === text) ?? boxes.find((e) => Array.from(e.labels ?? []).some((l) => plain(l.textContent) === plain(text)));
  const whole = find(wanted.trim());
  let chosen = whole ? [whole] : [];
  if (!whole && boxes[0]!.type === 'checkbox') {
    // A box that stands alone is a yes or a no.
    if (boxes.length === 1 && /^(?:false|no|off|0)$/i.test(wanted)) {
      if (boxes[0]!.checked) boxes[0]!.click();
      return 'done';
    }
    if (boxes.length === 1 && /^(?:true|yes|on|1)$/i.test(wanted)) chosen = [boxes[0]!];
    else {
      const several = wanted.split(',').map((t) => find(t.trim()));
      if (several.every((e) => e !== undefined)) chosen = several;
    }
  }
  for (const box of chosen) if (!box.checked) box.click();
  return chosen.length && chosen.every((e) => e.checked) ? 'done' : 'refused';
}

/**
 * Chooses a radio button or ticks a box from inside the page: many themes hide the real one and draw their
 * own, and a click on its place would hit whatever lies on top (a pop-up, a panel that still slides open).
 * What covers the page is dealt with by the click on the button that follows.
 */
export async function tick(ctx: StepContext, box: Locator): Promise<void> {
  await box.evaluate(
    (e) => {
      if (!(e as HTMLInputElement).checked) (e as HTMLInputElement).click();
    },
    undefined,
    { timeout: ctx.timeoutMs },
  );
}

/** Some shops lock a list while they fetch what belongs into it. */
export async function unlocked(ctx: StepContext, field: Locator): Promise<void> {
  const element = await field.elementHandle({ timeout: 2_000 }).catch(() => null);
  await ctx.page.waitForFunction((e) => !(e as HTMLSelectElement | null)?.disabled, element, { timeout: ctx.timeoutMs }).catch(() => undefined);
}

/**
 * Fills one field of a checkout with a detail of the test guest: text, a list, or something to tick. A
 * detail that does not fit is for the owner to change, and no fault of the shop. "none": the shop has
 * no such field. `option` is how the owner calls it, when the shop puts something before the name.
 */
export async function fillField(ctx: StepContext, area: string, name: string, value: string, option = name): Promise<'none' | 'chosen' | 'typed'> {
  const refused = () => {
    throw new NotTestedError(guestRefused(`${option}: ${value}`));
  };
  // Boxes of which several can be ticked are called "name[]".
  const ticked = await ctx.page.locator(`${area} :is([name="${name}"], [name="${name}[]"]):is([type="radio"], [type="checkbox"])`).evaluateAll(tickInPage, value);
  if (ticked === 'refused') refused();
  if (ticked === 'done') return 'chosen';
  const field = ctx.page.locator(`${area} [name="${name}"]:visible`).first();
  if ((await field.count()) === 0) return 'none';
  if (await field.evaluate((e) => e.tagName === 'SELECT')) {
    await unlocked(ctx, field);
    await field.selectOption(value, { timeout: 2_000 }).catch(refused);
    return 'chosen';
  }
  await field.fill(value, { timeout: ctx.timeoutMs }).catch(refused);
  // A date in another form than 2030-12-31 leaves its field empty.
  if (value && !(await field.inputValue())) refused();
  return 'typed';
}

/**
 * Another country brings other fields or regions: the shop is asked for them, and its answer takes the
 * place of `old`. What is chosen there before that is lost, so wait until the old one is gone.
 */
export async function chooseCountry(ctx: StepContext, area: string, name: string, value: string, old: Locator, asks: (request: Request) => boolean, option = name): Promise<void> {
  const field = ctx.page.locator(`${area} [name="${name}"]:visible`).first();
  if ((await field.count()) === 0) return;
  await unlocked(ctx, field);
  const chosen = await field.evaluate((e, v) => {
    const option = (e as HTMLSelectElement).selectedOptions?.[0];
    return !!option && (option.value === v || option.label === v);
  }, value);
  if (chosen) return;
  const before = (await old.count()) ? await old.elementHandle({ timeout: 2_000 }).catch(() => null) : null;
  // A checkout that asks for nothing keeps its fields. One that asks does so at once.
  const asked = ctx.page.waitForRequest(asks, { timeout: 2_000 }).then(() => true, () => false);
  await fillField(ctx, area, name, value, option);
  if (await asked) await ctx.page.waitForFunction((e) => !e?.isConnected, before, { timeout: ctx.timeoutMs }).catch(() => undefined);
}

/** Said instead of "missing" when the product in the cart may be the reason. */
const notForThis = (missing: string, offered: string) =>
  `Not offered for the product tested, which is not shipped (a download or a service): ${missing} (offered: ${offered}). Shops offer some payment methods, such as cash on delivery, only for products that are delivered. Set productUrl to one of those.`;

/**
 * Notes the payment methods a customer can choose, and fails when there are none or an expected one is
 * gone. `unsure`: JourneyGuard found nothing but a product that is not delivered, so an expected method
 * that is not there says nothing about the shop.
 */
export function judgePaymentMethods(ctx: StepContext, methods: { id: string; label: string }[], expected: string[], unsure = false): void {
  if (!methods.length) throw new StepError('Checkout shows no payment method to choose');
  const names = methods.map((m) => m.label || m.id).filter(Boolean).join(', ');
  if (names) ctx.info.paymentMethods = names;
  // The label is the shop's own text; the name of the module says who takes the payment.
  const ids = methods.map((m) => m.id).join('\n');
  const gateways = GATEWAY_SIGNATURES.filter((g) => g.pattern.test(ids)).map((g) => g.name);
  if (gateways.length) ctx.info.gateways = gateways.join(', ');
  const offered = plain(`${names} ${ids} ${gateways.join(' ')}`);
  const missing = expected.filter((m) => !offered.includes(plain(m)));
  if (missing.length && unsure) throw new NotTestedError(notForThis(missing.join(', '), names));
  if (missing.length) throw new StepError(`Expected payment method is missing: ${missing.join(', ')} (offered: ${names || 'none'})`);
}

/**
 * True when the raw answer of the server carries the closing html tag after `mark` (the lower-case
 * start of the checkout area). The browser closes every open tag by itself, so the page it shows
 * always looks complete; only the bytes that were sent tell a finished page from one that was cut off
 * while it was being built, and a page that was cut off has no closing tag at all. What follows the
 * tag says nothing: page caches sign there, and statistics snippets or a notice printed at shutdown
 * land there too. An answer that cannot be read is not a finished page. `mark` is a function when it
 * is a tag with certain attributes (see markup.ts); it returns its place, or -1.
 */
export async function finishedByServer(response: Pick<Response, 'text'> | null | undefined, mark: RegExp | ((html: string) => number)): Promise<boolean> {
  const body = (response ? await response.text().catch(() => '') : '').toLowerCase();
  return body.lastIndexOf('</html>') > (typeof mark === 'function' ? mark(body) : body.search(mark));
}

/**
 * Fails when the server did not finish the checkout page, wherever it stopped: the form alone proves
 * little, because its email field stands near the top. An answer that cannot be read any more (the page
 * has moved on by itself) says nothing, unless it is needed as a `proof`. Nor does the missing tag in a
 * shop that leaves it out everywhere: a theme, or a proxy that makes pages smaller.
 */
export async function assertFinished(ctx: StepContext, response: Response | null, mark: RegExp | ((html: string) => number), proof = false): Promise<void> {
  const body = (await response?.text().catch(() => '')) ?? '';
  if (await finishedByServer(response, mark)) return;
  if (!body) {
    if (proof) throw new StepError(CUT_OFF);
    return;
  }
  const home = await siteRequest(ctx, ctx.baseUrl);
  const other = home?.ok() ? await home.text().catch(() => '') : '';
  if (other && !/<\/html>/i.test(other)) return;
  throw new StepError(CUT_OFF);
}

/**
 * Runs in the page: is the button that leads on from a form on screen? "own" is the one the platform's
 * scripts need, "other" another one below the last field of `area` (a button that belongs to a field does
 * not count), and false "none, or not yet".
 */
function buttonInPage({ own, area }: { own: string; area: string }): 'own' | 'other' | false {
  const seen = (e: Element) => e.getClientRects().length > 0;
  if (Array.from(document.querySelectorAll(own)).some(seen)) return 'own';
  const within = (selector: string) => Array.from(document.querySelector(area)?.querySelectorAll(selector) ?? []).filter(seen);
  const last = within('input:not([type=button]):not([type=submit]):not([type=image]), select, textarea').pop();
  const buttons = within('button, input[type=button], input[type=submit], input[type=image], a.btn, a.button, [role=button]');
  return buttons.some((b) => !b.closest('.input-group, .custom-field, .date, .time, .datetime') && (!last || (last.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)) ? 'other' : false;
}

export async function buttonThatLeadsOn(ctx: StepContext, own: string, area: string): Promise<'own' | 'other' | 'none'> {
  const found = await ctx.page.waitForFunction(buttonInPage, { own, area }, { timeout: Math.min(ctx.timeoutMs, 3_000) }).then((b) => b.jsonValue(), () => false as const);
  return found || 'none';
}

/** Polls a JSON endpoint with the browser's cookies until `ok` returns true. */
export async function pollJson(
  ctx: StepContext,
  url: string,
  ok: (body: unknown) => boolean,
  timeoutMs: number,
): Promise<{ status: number; body: unknown } | undefined> {
  const deadline = Date.now() + timeoutMs;
  let last: { status: number; body: unknown } | undefined;
  while (Date.now() < deadline) {
    const res = await siteRequest(ctx, url, { timeout: Math.max(1_000, deadline - Date.now()) });
    if (res) {
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = undefined;
      }
      last = { status: res.status(), body };
      if (res.status() === 404) return last;
      if (res.ok() && ok(body)) return last;
    }
    await ctx.page.waitForTimeout(400);
  }
  return last;
}

export async function hrefOf(ctx: StepContext, selectors: string[]): Promise<string | undefined> {
  for (const sel of selectors) {
    const loc = ctx.page.locator(sel).first();
    if ((await loc.count()) > 0) {
      const href = await loc.getAttribute('href').catch(() => null);
      if (href && !href.startsWith('#') && !href.startsWith('javascript:')) return new URL(href, ctx.page.url()).toString();
    }
  }
  return undefined;
}

/** Common payment providers, detected from iframes and scripts on the checkout page. */
export const GATEWAY_SIGNATURES: { name: string; pattern: RegExp }[] = [
  { name: 'Stripe', pattern: /js\.stripe\.com|__privateStripeFrame|payment_method_stripe/i },
  { name: 'PayPal', pattern: /paypal\.com\/sdk|paypalobjects\.com|paypal-button|payment_method_(?:ppcp|paypal)/i },
  { name: 'Viva', pattern: /vivapayments\.com|viva\.com\/web|viva_?wallet/i },
  { name: 'JCC', pattern: /jccsecure\.com|jcc\.com\.cy|payment_method_jcc/i },
  { name: 'Everypay', pattern: /everypay/i },
  { name: 'Cardlink', pattern: /cardlink/i },
  { name: 'Nexi / Alpha Bank', pattern: /\bnexi|alpha_?bank/i },
  { name: 'Piraeus Bank', pattern: /piraeus|winbank/i },
  { name: 'Eurobank / Worldline', pattern: /eurobank|worldline/i },
  { name: 'IRIS', pattern: /payment_method_iris|iris_?pay/i },
  { name: 'Revolut', pattern: /revolut/i },
  { name: 'Klarna', pattern: /klarna/i },
  { name: 'Square', pattern: /squarecdn\.com|squareup\.com/i },
  { name: 'Adyen', pattern: /adyen/i },
  { name: 'Braintree', pattern: /braintreegateway\.com|payment_method_braintree/i },
  { name: 'Shopify Payments', pattern: /checkout\.pci\.shopifyinc\.com|card-fields/i },
];

export async function detectGateways(ctx: StepContext): Promise<string[]> {
  const sources = await ctx.page
    .evaluate(() =>
      [
        ...Array.from(document.querySelectorAll('iframe')).map((f) => `${f.src} ${f.name} ${f.className}`),
        ...Array.from(document.querySelectorAll('script[src]')).map((s) => (s as HTMLScriptElement).src),
        ...Array.from(document.querySelectorAll('[class*="paypal"],[id*="paypal"]')).map(() => 'paypal-button'),
        // Redirect gateways (most Greek and Cypriot banks) load no script: their method id names them.
        ...Array.from(document.querySelectorAll('#payment li.wc_payment_method')).map((li) => li.className),
        ...Array.from(document.querySelectorAll('.wc-block-checkout__payment-method input[type=radio]')).map((r) => `payment_method_${(r as HTMLInputElement).value}`),
      ].join('\n'),
    )
    .catch(() => '');
  return GATEWAY_SIGNATURES.filter((g) => g.pattern.test(sources)).map((g) => g.name);
}
