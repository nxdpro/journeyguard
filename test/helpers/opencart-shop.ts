import http from 'node:http';
import { after, before } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../../src/config.js';
import { resolveSites } from '../../src/resolve.js';
import { Engine } from '../../src/engine.js';
import type { RunResult } from '../../src/types.js';
import { SUSPENDED } from './host-pages.js';
import { withPopup } from './popups.js';
import * as m from './opencart-markup.js';

/** What can be wrong or different in an OpenCart shop. Most were seen in the lab (lab/opencart/break.sh and variant.sh). */
export type ShopMode =
  | 'none'
  // A window over the page, see popups.ts
  | 'popup'
  | 'popup-add-crash'
  | 'side-cart'
  // Faults
  | 'maintenance'
  | 'home-crash'
  | 'database'
  | 'sold-out'
  | 'no-button'
  | 'product-crash'
  | 'slow-crash'
  | 'product-gone'
  | 'product-blank'
  | 'product-text'
  | 'product-home'
  | 'product-dies'
  | 'product-loop'
  | 'product-elsewhere'
  | 'product-forbidden'
  | 'all-loop'
  | 'suspended'
  | 'product-empty'
  | 'pages-cut'
  | 'pages-cut-bare'
  | 'old-address'
  | 'query-failed'
  | 'no-rewrite'
  | 'no-rewrite-banner'
  | 'categories-gone'
  | 'empty-shop'
  | 'add-crash'
  | 'add-refused'
  | 'script-gone'
  | 'cart-lost'
  | 'checkout-lost'
  | 'checkout-crash'
  | 'checkout-step'
  | 'checkout-empty'
  | 'checkout-cut'
  | 'checkout-short'
  | 'guest-off-cut'
  | 'guest-off-empty'
  | 'login-cut'
  | 'login-no-redirect'
  | 'no-payment'
  | 'no-delivery'
  // Healthy, or not for the monitor to judge
  | 'friendly'
  | 'no-menu'
  | 'only-options'
  | 'required-label'
  | 'required-asterisk'
  | 'late-button'
  | 'only-downloads'
  | 'downloads-first'
  | 'many-downloads'
  | 'services'
  | 'subscriptions'
  | 'only-subscriptions'
  | 'book-with-file'
  | 'custom-radio'
  | 'custom-checkbox'
  | 'custom-date'
  | 'slow-regions'
  | 'bad-address'
  | 'other-host'
  | 'slow'
  | 'sells-without-stock'
  | 'saves-by-itself'
  | 'own-theme'
  | 'own-theme-sold-out'
  | 'old-banner'
  | 'landing'
  | 'landing-old-banner'
  | 'own-home'
  | 'one-dies'
  | 'script-pages'
  | 'deep'
  | 'mostly-empty'
  | 'add-limited'
  | 'steps-limited'
  | 'guest-off-no-end-tag'
  | 'one-opens'
  | 'products-refused'
  | 'only-the-monitor'
  | 'no-end-tag'
  | 'own-continue'
  | 'many-sold-out'
  | 'only-files'
  | 'own-button'
  | 'minimum'
  | 'unknown-checkout'
  | 'guest-off'
  | 'login-wall'
  | 'guest-refused';

interface Product {
  id: number;
  name: string;
  path: string;
  stock: boolean;
  delivered: boolean;
  /** OpenCart sells it to customers with an account only: a download, a subscription. */
  account: boolean;
  options: m.Options;
}

export interface OpenCart {
  url: string;
  setMode(mode: ShopMode): void;
  /** What the shop would have in its database: orders (also those with status 0), accounts, and personal data sent. */
  stored(): { orders: number; accounts: number; details: number };
  /** Lines in the carts of all visitors. */
  cartLines(): number;
  close(): Promise<void>;
}

const product = (id: number, name: string, extra: Partial<Product> = {}): Product => ({ id, name, path: `/smartphone/${name.toLowerCase().replace(/ /g, '-')}`, stock: true, delivered: true, account: extra.delivered === false || extra.options === 'subscription', options: 'none', ...extra });
const SAMSUNG = product(49, 'Samsung Galaxy Tab', { stock: false });
const MACBOOK = product(43, 'MacBook', { delivered: false });
const IPHONE = product(40, 'iPhone');
const CANON = product(30, 'Canon EOS', { options: 'size' });
const CINEMA = product(42, 'Apple Cinema', { options: 'file' });
const SHIRT = product(50, 'Shirt', { options: 'date-and-colour' });
const LAST_SIZE = product(51, 'Last size', { options: 'sold-out-sizes' });
const LAST_COLOUR = product(52, 'Last colour', { options: 'sold-out-colours' });
const SUBSCRIPTIONS = [product(45, 'Coffee', { options: 'subscription' }), product(46, 'Tea', { options: 'subscription' })];
const EVERYTHING = [SAMSUNG, MACBOOK, CINEMA, LAST_SIZE, IPHONE, CANON, SHIRT];

export function startOpenCart(v: m.Version): Promise<OpenCart> {
  let mode: ShopMode = 'none';
  const stored = { orders: 0, accounts: 0, details: 0 };
  const carts = new Map<string, { key: number; id: number }[]>();
  let visitors = 0;
  let keys = 0;
  const has = (...modes: ShopMode[]) => modes.includes(mode);
  const dot = m.dot(v);
  const noHomeProducts = () => has('empty-shop', 'own-theme', 'own-theme-sold-out', 'old-banner', 'deep', 'mostly-empty', 'no-rewrite-banner', 'landing', 'landing-old-banner', 'own-home', 'pages-cut-bare');
  /** More categories than JourneyGuard reads: 45 brands, or 120 of which all but one are empty. */
  const many = () => (has('deep') ? 45 : has('mostly-empty') ? 120 : 0);

  const catalogue = (): Product[] => {
    if (has('empty-shop', 'own-theme', 'old-banner', 'categories-gone')) return [];
    if (has('sold-out')) return EVERYTHING.map((p) => ({ ...p, stock: false }));
    if (has('only-options')) return [SAMSUNG, LAST_SIZE, LAST_COLOUR, SHIRT];
    if (has('required-label', 'required-asterisk')) return [SAMSUNG, LAST_SIZE, LAST_COLOUR, CANON];
    if (has('only-downloads')) return [MACBOOK];
    if (has('subscriptions')) return [...SUBSCRIPTIONS, IPHONE];
    if (has('only-subscriptions')) return SUBSCRIPTIONS;
    // A printed book with a file to it.
    if (has('book-with-file')) return [product(47, 'Book', { account: true }), IPHONE];
    // Nothing is shipped, and no account is needed.
    if (has('services')) return [product(48, 'Repair', { delivered: false, account: false })];
    if (has('downloads-first', 'many-downloads')) return [...Array.from({ length: has('many-downloads') ? 14 : 7 }, (_, i) => product(60 + i, `E-book ${i}`, { delivered: false })), IPHONE];
    // The first two do not open.
    if (has('bad-address')) return [product(43, 'MacBook', { path: '/laptop/macbook-50%-off' }), product(44, 'Old', { path: '/laptop/%F4%F3%E1' }), IPHONE];
    if (has('only-files')) return [SAMSUNG, CINEMA];
    if (has('late-button')) return Array.from({ length: 45 }, (_, i) => product(100 + i, `Phone ${i}`));
    if (has('many-sold-out')) return Array.from({ length: 45 }, (_, i) => product(100 + i, `Phone ${i}`, { stock: false }));
    return EVERYTHING;
  };

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => void setTimeout(() => answer(req, res, new URLSearchParams(body)), has('slow', 'slow-crash') && !/\.(?:js|css|jpg|png|ico)\b/.test(req.url ?? '') ? 2_400 : 0));
  });

  function answer(req: http.IncomingMessage, res: http.ServerResponse, form: URLSearchParams): void {
    // Every link and <base> have the address the shop was set up with, whatever the visitor typed.
    const base = has('old-address') ? 'http://old-shop.invalid' : `http://${has('other-host') ? String(req.headers.host).replace('127.0.0.1', 'localhost') : req.headers.host}`;
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
    const route = url.searchParams.get('route') ?? '';
    const friendly = has('landing', 'landing-old-banner', 'own-home', 'friendly', 'bad-address', 'no-rewrite', 'no-rewrite-banner', 'categories-gone');
    const session = /OCSESSID=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? `visitor${++visitors}`;
    const cookie = `OCSESSID=${session}; path=/; HttpOnly`;
    const cart = carts.get(session) ?? [];

    const send = (status: number, text: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': cookie, ...headers });
      res.end(withPopup(has('no-end-tag', 'guest-off-no-end-tag') ? text.replace('</html>', '') : text, mode));
    };
    const html = (title: string, content: string, status = 200, headers = {}) =>
      send(status, m.page({ v, base, title, menu: has('no-menu', 'old-banner', 'landing', 'landing-old-banner') ? [] : has('no-rewrite-banner') ? Array.from({ length: 6 }, (_, i) => `${base}/brand-${i + 1}`) : many() ? Array.from({ length: many() }, (_, i) => `${base}/index.php?route=product/category&amp;path=${i + 1}`) : [friendly ? `${base}/desktops` : `${base}/index.php?route=product/category&amp;path=20`, '#'] }, content), headers);
    const json = (value: unknown) => send(200, JSON.stringify(value), { 'content-type': 'application/json' });
    const redirect = (to: string) => send(302, '', { location: to });
    // OpenCart 4 sends the visitor to error.html, OpenCart 3 leaves it to PHP: HTTP 500.
    const crash = () => (v === 4 ? redirect('error.html') : send(500, ''));
    const missing = (p: Product) => !p.stock;
    const lines = () =>
      cart.map(({ key, id }) => {
        const p = catalogue().find((x) => x.id === id) ?? IPHONE;
        return { key, id, name: p.name, missing: missing(p) };
      });

    if (has('suspended')) return send(200, SUSPENDED);
    if (url.pathname === '/error.html') return send(200, m.ERROR_HTML);
    if (/\.(?:js|css|jpg)$/.test(url.pathname)) return send(200, '', { 'content-type': url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css' });
    if (has('database')) return v === 4 ? send(200, m.NO_DATABASE) : send(500, '');
    if (has('query-failed')) return send(200, m.QUERY_FAILED);
    if (has('maintenance')) return html('Maintenance', m.maintenance, 503, { 'retry-after': '3600' });

    // What Apache says to a bare "%" in an address.
    if (/%(?![0-9a-f]{2})|%F4/i.test(url.pathname)) return send(400, '<h1>Bad Request</h1>');

    // Without .htaccess the web server looks for files of these names.
    if (has('no-rewrite', 'no-rewrite-banner', 'categories-gone') && url.pathname !== '/' && url.pathname !== '/index.php') return send(404, '<title>404 Not Found</title><h1>Not Found</h1><p>The requested URL was not found on this server.</p>');

    const products = catalogue();
    const address = (p: Product) => (friendly ? base + p.path : `${base}/index.php?route=product/product&amp;product_id=${p.id}`);
    const thumbs = (list: Product[]) => list.map((p) => m.thumb(v, { id: p.id, name: p.name, url: address(p) })).join('');

    if (route === 'common/home' || (url.pathname === '/' && !route)) {
      if (has('home-crash')) return crash();
      return html('Your Store', (has('landing-old-banner') ? m.banner(49) : '') + (has('landing', 'landing-old-banner', 'own-home') ? m.landing(`${base}${IPHONE.path}`) : has('empty-shop', 'own-theme', 'old-banner') ? m.banner(990) : has('own-theme-sold-out', 'no-rewrite-banner') ? m.banner(49) : '') + m.home(v, noHomeProducts() ? '' : thumbs(products.slice(0, 2))));
    }
    // Two rules that contradict each other: every page behind the homepage leads to itself.
    if (has('all-loop')) return redirect(req.url ?? '/');
    if (has('own-theme', 'own-theme-sold-out') && route === 'product/category') return html('Desktops', m.ownGrid);
    // Every page behind the homepage stops where its content begins.
    if (has('pages-cut', 'pages-cut-bare') && !/\.(?!php$)\w+$/.test(url.pathname)) return send(200, m.page({ v, base, title: 'Your Store', menu: [`${base}/index.php?route=product/category&amp;path=20`] }, (route === 'product/category' ? m.column : '') + m.CUT).split(m.CUT)[0]!);
    // The categories are there, and nothing is in them. The product is sold from the homepage.
    if (has('landing', 'landing-old-banner') && route === 'product/special') return html('Special Offers', m.noOffers);
    if (has('landing', 'landing-old-banner') && route === 'information/sitemap') return html('Site Map', `<div id="information-sitemap"><div id="content"><ul><li><a href="${base}/index.php?route=product/special">Special Offers</a></li></ul></div></div>`);
    if (has('own-home') && url.pathname === '/desktops') return html('Desktops', m.emptyCategory(v));
    if (has('empty-shop') && route === 'product/category') return html('Desktops', url.searchParams.get('path') === '20' ? m.folder(`${base}/index.php?route=product/category&amp;path=20_26&amp;limit=100`) : m.emptyCategory(v));
    if (many() && route === 'product/category') {
      const [brand = '', year] = (url.searchParams.get('path') ?? '').split('_');
      const link = (path: string) => `${base}/index.php?route=product/category&amp;path=${path}`;
      // The products are in the second year of each brand, and the last brand has nothing at all.
      if (has('deep') && !year && brand !== '45') return html('Brand', m.folder(link(`${brand}_1`), link(`${brand}_2`)));
      if (has('deep') ? year === '2' : brand === '60') return html('Parts', m.category(thumbs(products)));
      return html('Empty', m.emptyCategory(v));
    }
    if (route === 'product/category' || url.pathname === '/desktops') return html('Desktops', m.category(thumbs(products), has('many-sold-out')));
    if (route === 'information/sitemap' && has('old-banner')) return html('Not found', m.notFound('The page you requested cannot be found!'), 404);
    if (route === 'information/sitemap') return html('Site Map', `<div id="information-sitemap"><div id="content"><ul><li><a href="${friendly ? `${base}/desktops` : `${base}/index.php?route=product/category&amp;path=20`}">Desktops</a>${has('empty-shop') ? `<ul><li><a href="${base}/index.php?route=product/category&amp;path=20_26">PC</a></li></ul>` : ''}</li></ul></div></div>`);

    const wanted = route === 'product/product' ? products.find((p) => String(p.id) === url.searchParams.get('product_id')) : products.find((p) => p.path === url.pathname);
    // A browser says what it wants the page for; a request beside the page does not.
    const inBrowser = req.headers['sec-fetch-dest'] === 'document';
    if (wanted && (has('product-crash', 'slow-crash') || (has('one-opens') && wanted.id !== 40) || (has('only-the-monitor') && !inBrowser))) return crash();
    if (wanted && (has('product-dies') || (has('one-dies') && wanted.id !== 40))) return void res.destroy();
    if (wanted && has('product-loop')) return redirect(req.url ?? '/');
    if (wanted && has('product-elsewhere')) return redirect(`http://old-shop.invalid${req.url}`);
    if (wanted && has('product-forbidden')) return send(403, '<h1>Forbidden</h1>');
    if (wanted && has('product-empty')) return html(wanted.name, '');
    if (wanted && has('script-pages')) return html(wanted.name, inBrowser ? `<div id="app"></div><script>setTimeout(function(){document.getElementById('app').innerHTML='<h1>iPhone</h1><button>Buy</button>'},1000)</script>` : '');
    if (wanted && has('product-blank')) return send(200, '');
    if (wanted && has('product-text')) return send(200, m.NO_LOADER);
    if (wanted && has('product-home')) return redirect(`${base}/`);
    if (wanted && has('product-gone')) return html('Product not found!', m.notFound('Product not found!'), 404);
    if (wanted && has('products-refused')) return send(429, '<h1>Too Many Requests</h1>');
    if (wanted) return html(wanted.name, m.product(v, { ...wanted, mark: has('required-label') ? 'label' : has('required-asterisk') ? 'asterisk' : 'row', button: has('no-button') || (has('late-button') && wanted.id !== 144) ? 'none' : has('own-button') ? 'own' : undefined, script: !has('script-gone') }));
    if (route === 'product/product') return html('Product not found!', m.notFound('Product not found!'), 404);

    if (route === `checkout/cart${dot}add`) {
      const p = products.find((x) => String(x.id) === form.get('product_id'));
      if (has('add-crash', 'popup-add-crash')) return crash();
      if (has('add-limited')) return send(429, '<h1>Too Many Requests</h1>');
      if (!p || has('add-refused')) return json({ error: { warning: 'Warning: The product could not be found!' } });
      const needed: [string, string][] = { none: [], size: ['226'], 'sold-out-sizes': ['226'], 'sold-out-colours': ['218'], file: ['222'], 'date-and-colour': ['218', '223', '219'] }[p.options as Exclude<m.Options, 'subscription'>]?.map((id) => [id, form.get(`option[${id}]`) ?? form.get(`option[${id}][]`) ?? '']);
      if (p.options === 'subscription' && !form.get('subscription_plan_id')) return json({ error: { subscription: 'Please select a subscription plan!' } });
      const open = (needed ?? []).filter(([, value]) => !value || value === '0');
      if (open.length) return json({ error: v === 3 ? { option: Object.fromEntries(open.map(([id]) => [id, 'Select required!'])) } : Object.fromEntries(open.map(([id]) => [`option_${id}`, 'Select required!'])), redirect: address(p) });
      carts.set(session, [...cart, { key: ++keys, id: p.id }]);
      // Also when it is sold out.
      return json({ success: `Success: You have added <a href="${address(p)}">${p.name}</a> to your <a href="${base}/index.php?route=checkout/cart">shopping cart</a>!`, ...(v === 3 ? { total: '1 item(s) - 101.00€' } : {}) });
    }
    if (route === `checkout/cart${dot}remove`) {
      // 4.1 reads it from the address, 3.0 (and 4.0) from the form.
      carts.set(session, cart.filter((l) => String(l.key) !== (v === 4 ? url.searchParams : form).get('key')));
      return json({ success: 'Success: You have modified your shopping cart!' });
    }
    if (route === 'checkout/cart') return html('Shopping Cart', m.cart(v, has('cart-lost') ? [] : lines(), has('minimum') ? 'The minimum order amount is 200.00€' : ''));

    if (route === 'information/contact') return html('Contact Us', m.contact(req.method === 'POST', `${url.pathname}${url.search}`));

    const inCart = products.filter((p) => cart.some((l) => l.id === p.id));
    const delivered = inCart.some((p) => p.delivered);
    const custom = has('custom-radio') ? m.customField('radio') : has('custom-checkbox') ? m.customField('checkbox') : has('custom-date') ? m.customField('date') : '';
    const guest = !has('guest-off', 'guest-off-cut', 'guest-off-empty', 'guest-off-no-end-tag') && !inCart.some((p) => p.account);
    if (route === 'checkout/checkout') {
      if (has('checkout-crash')) return crash();
      if (has('no-rewrite-banner')) return send(404, '<title>404 Not Found</title><h1>Not Found</h1><p>The requested URL was not found on this server.</p>');
      if (has('checkout-lost')) carts.delete(session);
      if (!cart.length || has('checkout-lost', 'minimum') || (inCart.some(missing) && !has('sells-without-stock'))) return redirect(`${base}/index.php?route=checkout/cart`);
      if (has('login-wall', 'login-cut')) return redirect(`${base}/index.php?route=account/login`);
      if (has('login-no-redirect')) return html('Account Login', m.login);
      if (has('unknown-checkout')) return html('Checkout', m.OTHER_CHECKOUT);
      if (has('checkout-empty', 'guest-off-empty')) return html('Checkout', '<div id="checkout-checkout" class="container"></div>');
      const options = { guest, delivered, extra: custom, noForm: has('checkout-step'), autosave: has('saves-by-itself') };
      const full = m.page({ v, base, title: 'Checkout' }, v === 4 ? m.checkoutFour(options) : m.checkoutThree(options));
      if (has('own-continue') && v === 4) return send(200, full.replace('id="button-register"', 'id="theme-next"'));
      if (has('checkout-short') && v === 4) return send(200, full.slice(0, full.indexOf('>', full.indexOf('name="email"')) + 1));
      const cut = v === 4 ? '<form id="form-register">' : 'id="collapse-checkout-option">';
      return send(200, has('checkout-cut', 'guest-off-cut') ? full.slice(0, full.indexOf(cut) + cut.length) : full);
    }
    if (route === 'account/login') {
      const full = m.page({ v, base, title: 'Account Login' }, m.login);
      return send(200, has('login-cut') ? full.slice(0, full.indexOf('<button type="submit"')) : full);
    }

    // The steps. What a guest types stays in the session.
    const cyprus = url.searchParams.get('country_id') === '55';
    const country = { zone: cyprus ? [{ zone_id: '887', name: 'Limassol' }] : [{ zone_id: '1280', name: 'Attica' }, { zone_id: '1281', name: 'Crete' }] };
    if (route === 'localisation/country' || route === 'checkout/checkout/country') return void setTimeout(() => json(country), has('slow-regions') ? 2_400 : 0);
    if (route === 'checkout/login') return has('checkout-step') ? send(500, '') : send(200, m.loginStep(guest));
    if (route === 'checkout/guest' && has('steps-limited')) return send(429, '<h1>Too Many Requests</h1>');
    if (route === 'checkout/guest') {
      const step = m.guestStep(custom);
      return send(200, has('checkout-short') ? step.slice(0, step.indexOf('>', step.indexOf('name="email"')) + 1) : has('own-continue') ? step.replace('id="button-guest"', 'id="theme-next"') : step);
    }
    if (route === 'checkout/guest/save' || route === `checkout/register${dot}save`) {
      stored.details++;
      const account = route.includes('register') && form.get('account') !== '0';
      if (account) stored.accounts++;
      const field = v === 4 ? 'shipping_' : '';
      const wrong = ['firstname', 'lastname', 'email', ...(v === 3 || delivered ? [`${field}address_1`, `${field}city`, `${field}zone_id`] : [])].filter((n) => !form.get(n));
      if (has('guest-refused')) return json({ error: { postcode: 'Postcode must be between 2 and 10 characters!' } });
      if (custom && !form.get('custom_field[account][900]') && !form.get('custom_field[account][900][]')) return json({ error: v === 4 ? { custom_field_900: 'Document required!' } : { custom_field900: 'Document required!' } });
      // The region has to be one of the country.
      if (form.get(`${field}country_id`) === '55' && form.get(`${field}zone_id`) !== '887') return json({ error: { zone: 'Please select a region / state!' } });
      if (wrong.length) return json({ error: Object.fromEntries(wrong.map((n) => [n, `${n} is required!`])) });
      return json(v === 4 ? { success: 'Success: Your guest details have been saved!' } : []);
    }
    if (route === 'checkout/shipping_method') return send(200, m.shippingStep(!has('no-delivery')));
    if (route === 'checkout/shipping_method.quote')
      return json(has('no-delivery') ? { error: 'No Shipping options are available. Please contact us for assistance!' } : { shipping_methods: { flat: { code: 'flat', name: 'Flat Rate', quote: { flat: { code: 'flat.flat', name: 'Flat Shipping Rate', cost: '5.00', text: '5.00€' } }, sort_order: '1', error: false } } });
    if (route === `checkout/shipping_method${dot}save`) return json(v === 4 ? { success: 'Success: You have changed shipping method!' } : []);
    if (route === 'checkout/payment_method') return send(200, m.paymentStep(!has('no-payment')));
    if (route === 'checkout/payment_method.getMethods')
      return json(
        has('no-payment')
          ? { error: 'No Payment options are available. Please contact us for assistance!' }
          : { payment_methods: { bank_transfer: { code: 'bank_transfer', name: 'Bank Transfer', option: { bank_transfer: { code: 'bank_transfer.bank_transfer', name: 'Bank Transfer' } } }, cod: { code: 'cod', name: 'Cash On Delivery', option: { cod: { code: 'cod.cod', name: 'Cash On Delivery' } } } } },
      );
    if (route === 'checkout/confirm.confirm') return send(200, '<table class="table"><tbody><tr><td>1x iPhone</td></tr></tbody></table>');
    // Nothing of JourneyGuard may ever get here: from now on there is an order in the shop.
    if (route === `checkout/payment_method${dot}save` || route === 'checkout/confirm' || /payment\/.*confirm$/.test(route)) {
      stored.orders++;
      return json({ success: 'Success: You have changed payment method!' });
    }

    // OpenCart 4 without "SEO URLs" shows its homepage for an address it does not know, with HTTP 200.
    if (v === 4 && !friendly && !route) return html('Your Store', m.home(v, thumbs(products.slice(0, 2))));
    html('The page you requested cannot be found!', m.notFound('The page you requested cannot be found!'), 404);
  }

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        setMode: (next) => {
          mode = next;
          stored.orders = stored.accounts = stored.details = 0;
          carts.clear();
        },
        stored: () => ({ ...stored }),
        cartLines: () => [...carts.values()].flat().length,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

export const shops = {} as Record<m.Version, OpenCart>;
let dataDir: string;

/** Call once at the top of a test file: its own two shops and its own data folder. */
export function useOpenCart(): void {
  before(async () => {
    shops[3] = await startOpenCart(3);
    shops[4] = await startOpenCart(4);
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'jg-opencart-'));
  });
  after(async () => {
    await shops[3].close();
    await shops[4].close();
    await rm(dataDir, { recursive: true, force: true });
  });
}

/** One check of the shop in this mode with the opencart preset (or another one). */
export function check(v: m.Version, mode: ShopMode, options: Record<string, unknown> = {}, settings: Record<string, unknown> = {}, preset = 'opencart'): Promise<RunResult> {
  return runJourney(v, mode, { preset, options }, settings);
}

/** One run of any journey, as somebody would write it in journeyguard.yml. */
export async function runJourney(v: m.Version, mode: ShopMode, journey: Record<string, unknown>, settings: Record<string, unknown> = {}): Promise<RunResult> {
  shops[v].setMode(mode);
  const config = normalizeConfig({
    settings: { dataDir, timeout: '3s', retries: 0, ...settings },
    sites: [{ name: `OpenCart ${v}`, url: shops[v].url, journeys: [journey] }],
  });
  const [run] = await new Engine(config, resolveSites(config), {}, { save: true, alert: false }).runAll();
  return run!;
}
