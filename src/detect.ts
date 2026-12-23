import type { JourneyConfig } from './types.js';
import { attributes, elements, findTag, tags, withoutTags } from './markup.js';
import { resolveUrl, siteBase } from './util.js';
import { VERSION } from './version.js';

export type Platform = 'woocommerce' | 'shopify' | 'wordpress' | 'prestashop' | 'magento' | 'opencart' | 'wix' | 'squarespace' | 'unknown';

/** How each platform is written for people. */
export const PLATFORM_LABELS: Record<Platform, string> = {
  woocommerce: 'WooCommerce',
  shopify: 'Shopify',
  wordpress: 'WordPress',
  prestashop: 'PrestaShop',
  magento: 'Magento',
  opencart: 'OpenCart',
  wix: 'Wix',
  squarespace: 'Squarespace',
  unknown: 'unknown platform',
};

export interface Detection {
  url: string;
  status: number;
  platform: Platform;
  signals: string[];
  contactPath?: string;
  captcha?: string;
  cdn?: string;
  journeys: JourneyConfig[];
}

const USER_AGENT = `Mozilla/5.0 (compatible; JourneyGuard/${VERSION}; +https://github.com/nxdpro/journeyguard)`;

let lastError = '';

/** Why a request failed, in words a site owner understands. */
function reason(e: unknown): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = err.cause?.code ?? '';
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'no answer within 20 seconds';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'the address was not found (DNS)';
  if (code === 'ECONNREFUSED') return 'the server refused the connection';
  if (code === 'ECONNRESET') return 'the connection was reset';
  if (/CERT|SSL|TLS/i.test(code)) return `SSL certificate problem (${code})`;
  return err.cause?.message ?? err.message ?? 'unknown error';
}

async function get(url: string): Promise<{ status: number; url: string; text: string; headers: Headers } | undefined> {
  try {
    const res = await fetch(url, { headers: { 'user-agent': USER_AGENT, 'x-journeyguard': '1' }, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    return { status: res.status, url: res.url, text: await res.text(), headers: res.headers };
  } catch (e) {
    lastError = reason(e);
    return undefined;
  }
}

/** What is inside the page's scripts, the last one also when the page is cut off in it. */
const scripts = (html: string): string[] =>
  html.split(/<\/script/i).flatMap((part) => {
    const [tag] = tags(part, 'script');
    return tag ? [part.slice(tag.end + 1)] : [];
  });

/** Whether something on the page is loaded from, or leads to, such an address. A text that names one does not count. */
function hasAddress(html: string, address: RegExp): boolean {
  if (!address.test(html)) return false;
  for (const tag of tags(html, '[a-z][a-z0-9-]*')) {
    if (!address.test(tag.text)) continue;
    const { src = '', href = '' } = attributes(tag.text);
    if (address.test(src) || address.test(href)) return true;
  }
  return false;
}

export function detectFromHtml(html: string, headers: Headers = new Headers()): { platform: Platform; signals: string[]; captcha?: string; cdn?: string } {
  const signals: string[] = [];
  const test = (what: RegExp | (() => boolean), label: string) => {
    const hit = typeof what === 'function' ? what() : what.test(html);
    if (hit) signals.push(label);
    return hit;
  };
  const header = (name: string) => headers.get(name) ?? '';
  const cookie = (re: RegExp, label: string) => {
    const hit = headers.getSetCookie().some((c) => re.test(c));
    if (hit) signals.push(label);
    return hit;
  };

  const generator = (name: RegExp) => !!findTag(html, 'meta', (a) => a.name?.toLowerCase() === 'generator' && name.test(a.content ?? ''));

  let platform: Platform = 'unknown';
  // Only technical traces count: a page that merely mentions "WooCommerce" or "Shopify" in its
  // text (an agency's service list, a blog post) must not be mistaken for a shop.
  const shopify =
    test(/cdn\.shopify\.com\/(?:s|shopifycloud)\/|Shopify\.shop\s*=|Shopify\.theme\s*=|shopify-features/i, 'Shopify assets') ||
    /shopify/i.test(header('powered-by')) ||
    !!header('x-shopid');
  const woo = test(
    () =>
      /\/wp-content\/plugins\/woocommerce\/|wc_add_to_cart_params|["'\s]wc-block-components-/i.test(html) ||
      !!findTag(html, 'body', (a) => /\bwoocommerce(?:-js|-no-js|-page)\b/i.test(a.class ?? '')),
    'WooCommerce assets',
  );
  const wp = test(() => /\/wp-content\/|\/wp-includes\//i.test(html) || generator(/WordPress/i), 'WordPress paths');
  // A shop with a WordPress blog shows pictures from it, and a blog links to its shop. What the page runs
  // on is told by what the shop's own software prints: its data in a script, or its scripts and styles.
  const presta = scripts(html).some((script) => /\bvar prestashop\s*=/i.test(script));
  const files = [...tags(html, 'script', 'link')].map((t) => t.text);
  const wpAssets = files.some((f) => /\/wp-(?:content|includes)\//i.test(f)) || generator(/WordPress/i);
  const own = headers.getSetCookie().some((c) => /^OCSESSID=/.test(c));
  const opencart = (own || (!wpAssets && !woo)) && files.some((f) => /^<script/i.test(f) && /catalog\/view\/javascript\//i.test(attributes(f).src ?? ''));
  if (presta || opencart) {
    signals.splice(0, signals.length, presta ? 'PrestaShop' : 'OpenCart');
    platform = presta ? 'prestashop' : 'opencart';
  } else if (shopify) platform = 'shopify';
  else if (woo) platform = 'woocommerce';
  else if (wp) platform = 'wordpress';
  else if (
    test(() => /var prestashop\s*=|\/modules\/ps_[a-z]/i.test(html) || generator(/PrestaShop/i), 'PrestaShop') ||
    // A shop in maintenance mode shows a page without any script, and still names its cookie.
    test(() => {
      const error = html.search(/id=["']layout-error["']/i);
      return error >= 0 && /page-(?:content--)?maintenance\b/i.test(html.slice(error));
    }, 'PrestaShop maintenance page') ||
    cookie(/^PrestaShop-[0-9a-f]+=/, 'PrestaShop cookie')
  )
    platform = 'prestashop';
  else if (test(/Magento_|mage\/cookies|data-mage-init/i, 'Magento')) platform = 'magento';
  else if (
    test(() => hasAddress(html, /catalog\/view\/(?:theme|javascript|stylesheet)\/|[?;&]route=common\/home\b/i), 'OpenCart') ||
    // Set on every page, also by a theme that packs its files under other names, and in maintenance mode.
    cookie(/^OCSESSID=/, 'OpenCart cookie')
  )
    platform = 'opencart';
  else if (test(/static\.wixstatic\.com|wix-bolt/i, 'Wix')) platform = 'wix';
  else if (test(/static1\.squarespace\.com|<!-- This is Squarespace\. -->/i, 'Squarespace')) platform = 'squarespace';

  let captcha: string | undefined;
  if (/google\.com\/recaptcha|grecaptcha/i.test(html)) captcha = 'reCAPTCHA';
  else if (/hcaptcha\.com/i.test(html)) captcha = 'hCaptcha';
  else if (/challenges\.cloudflare\.com\/turnstile/i.test(html)) captcha = 'Cloudflare Turnstile';

  let cdn: string | undefined;
  if (header('cf-ray') || /cloudflare/i.test(header('server'))) cdn = 'Cloudflare';
  else if (/sucuri/i.test(header('x-sucuri-id') + header('server'))) cdn = 'Sucuri';

  return { platform, signals, captcha, cdn };
}

/** How many fields a visitor types or chooses something in. */
const fieldCount = (form: string) =>
  [...tags(form, 'input', 'textarea', 'select')].filter((t) => !/^(?:hidden|submit|button|image|reset|checkbox|radio)$/i.test(attributes(t.text).type ?? '')).length;

/** A server-rendered form with an email field or a message box (not a search or comment form). */
export function hasContactForm(html: string): boolean {
  return elements(html, 'form').some(
    (f) =>
      // An email field alone is a newsletter box, whatever its form is called, and a password is a login.
      (/<textarea/i.test(f) || (fieldCount(f) > 1 && !/type=["']?password/i.test(f))) &&
      !/id=["']commentform["']|wp-comments-post\.php|role=["']search["']|class=["'][^"']*search-form/i.test(f.slice(0, 400)) &&
      // A newsletter box (email only, no message) is not a contact form.
      !(/mc4wp|newsletter|subscribe|mailpoet|klaviyo|sib_signup/i.test(f.slice(0, 400)) && !/<textarea/i.test(f)) &&
      /type=["']?email|<textarea|name=["'][^"']*e-?mail/i.test(f),
  );
}

export function findContactPath(html: string, base: string): string | undefined {
  const origin = new URL(base).origin;
  const links = [...tags(html, 'a', '/a')];
  for (let i = 0; i < links.length; i++) {
    const tag = links[i]!;
    // Closing tags, and anchors without an address.
    if (tag.name !== 'a' || !/\shref/i.test(tag.text)) continue;
    // In HTML the "&" between two parameters is written "&amp;".
    const href = (attributes(tag.text).href ?? '').replace(/&(?:amp|#0*38|#x0*26);/gi, '&');
    // A link in the settings of a script (<a href=\"https:\/\/...) is a text, not a link of the page.
    if (!href || href.includes('#') || href.startsWith('\\')) continue;
    const text = withoutTags(html.slice(tag.end + 1, links[i + 1]?.at), ' ');
    let decoded = href;
    try {
      decoded = decodeURIComponent(href);
    } catch {
      // a stray "%" in a link (e.g. /sale-50%/) is not an error on the page
    }
    if (/contact|epikoinon|επικοιν|kontakt/i.test(`${decoded} ${text}`)) {
      try {
        const u = new URL(href, base);
        // Shops without friendly addresses have the page in the parameters: /index.php?controller=contact.
        if (u.origin === origin) return u.pathname + u.search;
      } catch {
        // ignore malformed links
      }
    }
  }
  return undefined;
}

export function suggestJourneys(platform: Platform, contactPath?: string): JourneyConfig[] {
  const journeys: JourneyConfig[] = [{ preset: 'website' }];
  if (platform === 'woocommerce') journeys.push({ preset: 'woocommerce' });
  if (platform === 'shopify') journeys.push({ preset: 'shopify' });
  if (platform === 'prestashop') journeys.push({ preset: 'prestashop' });
  if (platform === 'opencart') journeys.push({ preset: 'opencart' });
  if (contactPath) journeys.push({ preset: 'contact-form', options: { path: contactPath } });
  return journeys;
}

export async function detect(url: string): Promise<Detection> {
  let home;
  try {
    new URL(url);
    home = await get(url);
  } catch {
    throw new Error('this is not a valid web address');
  }
  if (!home) throw new Error(lastError || 'no answer');
  const found = detectFromHtml(home.text, home.headers);

  // Confirm WooCommerce through its public Store API when the markup is ambiguous.
  if (found.platform === 'wordpress') {
    const api = await get(resolveUrl(siteBase(url, home.url), '/wp-json/wc/store/v1/products?per_page=1'));
    if (api && api.status === 200 && api.text.trim().startsWith('[')) {
      found.platform = 'woocommerce';
      found.signals.push('WooCommerce Store API');
    }
  }

  // Suggest a contact-form check only when the contact page really has a form to fill in.
  let contactPath = findContactPath(home.text, home.url);
  if (contactPath) {
    const page = await get(new URL(contactPath, home.url).toString());
    if (!page || page.status >= 400 || !hasContactForm(page.text)) contactPath = undefined;
  }
  return {
    url: home.url,
    status: home.status,
    ...found,
    contactPath,
    journeys: suggestJourneys(found.platform, contactPath),
  };
}
