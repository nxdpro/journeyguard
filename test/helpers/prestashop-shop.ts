import http from 'node:http';
import { after, before } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../../src/config.js';
import { resolveSites } from '../../src/resolve.js';
import { Engine } from '../../src/engine.js';
import type { RunResult } from '../../src/types.js';
import * as m from './prestashop-markup.js';
import { withPopup } from './popups.js';

/** What can be wrong or different in a PrestaShop shop. Every one was seen in the lab (lab/prestashop/break.sh). */
export type ShopMode =
  | 'none'
  // Faults
  | 'maintenance'
  | 'maintenance-classic'
  | 'catalog'
  | 'sold-out'
  | 'add-refused'
  | 'add-crash'
  | 'script-gone'
  | 'cart-lost'
  | 'checkout-lost'
  | 'checkout-crash'
  | 'checkout-no-form'
  | 'checkout-cut'
  | 'login-cut'
  | 'login-crash'
  | 'login-no-redirect'
  | 'no-carrier'
  | 'no-payment'
  | 'one-page-no-payment'
  | 'refused-back-to-cart'
  | 'contact-failed'
  // Healthy, or not for the monitor to judge
  | 'greek'
  | 'popup'
  | 'side-cart'
  | 'plain'
  | 'long-list'
  | 'featured-only'
  | 'featured-only-sold-out'
  | 'no-sitemap'
  | 'download-first'
  | 'download-first-no-carrier'
  | 'only-downloads'
  | 'download-and-clothes'
  | 'many-downloads'
  | 'invoice'
  | 'one-page-invoice'
  | 'slow-country'
  | 'only-options'
  | 'no-list'
  | 'many-sold-out-options'
  | 'personalised'
  | 'one-page'
  | 'login'
  | 'password-needed'
  | 'prices-hidden'
  | 'minimum'
  | 'unknown-checkout'
  | 'old-version'
  | 'guest-refused';

export interface PrestaShop {
  url: string;
  setMode(mode: ShopMode): void;
  /** Requests that would have stored a customer, an address or an order. */
  stored(): { guests: number; addresses: number; orders: number };
  /** The last details of a guest that were sent. */
  guest(): Record<string, string>;
  close(): Promise<void>;
}

const GREEK = { cart: '/καλάθι', order: '/παραγγελία' };
const MINIMUM = 'A minimum shopping cart total of €100.00 (tax excl.) is required to validate your order. Current cart total is €11.90 (tax excl.).';

export function startPrestaShop(): Promise<PrestaShop> {
  let mode: ShopMode = 'none';
  const stored = { guests: 0, addresses: 0, orders: 0 };
  let guest: Record<string, string> = {};
  const has = (...modes: ShopMode[]) => modes.includes(mode);

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => answer(req, res, new URLSearchParams(body)));
  });

  function answer(req: http.IncomingMessage, res: http.ServerResponse, form: URLSearchParams): void {
    const base = `http://${req.headers.host}`;
    const url = new URL(req.url ?? '/', base);
    const where = decodeURI(url.pathname);
    const controller = url.searchParams.get('controller') ?? '';
    const cookies = req.headers.cookie ?? '';
    const inCart = /shop_cart=\d/.test(cookies);
    const virtualCart = /shop_cart=(?:12|2\d\d)\b/.test(cookies);
    const step = (/shop_step=([a-z-]+)/.exec(cookies)?.[1] ?? 'personal-information') as m.Step;
    const pages = has('greek') ? GREEK : { cart: '/cart', order: '/order' };

    const data = (extra: { items?: number } = {}) => ({
      cart: { products_count: extra.items ?? (inCart ? 1 : 0), minimalPurchase: has('minimum') ? 100 : 0, minimalPurchaseRequired: has('minimum') && inCart ? MINIMUM : '' },
      country: { iso_code: 'GR', zip_code_format: 'NNNNN' },
      customer: { is_logged: false },
      configuration: { is_catalog: has('catalog', 'prices-hidden'), show_prices: !has('prices-hidden') },
      urls: { base_url: `${base}/`, pages: { cart: encodeURI(base + pages.cart), order: encodeURI(base + pages.order), category: `${base}/?controller=category`, new_products: `${base}/new-products`, sitemap: `${base}/sitemap` } },
    });
    const send = (status: number, text: string, headers: Record<string, string | string[]> = {}) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
      res.end(withPopup(text, mode));
    };
    const html = (id: string, content: string, extra: { items?: number; status?: number; headers?: Record<string, string | string[]>; classes?: string } = {}) =>
      send(extra.status ?? 200, m.page({ id, title: 'PrestaShop', contact: has('plain') ? `${base}/index.php?controller=contact` : undefined, classes: extra.classes, noScript: has('script-gone'), data: has('old-version') ? undefined : { ...data(extra), page: { page_name: id } } }, content), extra.headers);
    const json = (value: unknown, headers: Record<string, string | string[]> = {}) => {
      res.writeHead(200, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(value));
    };
    const redirect = (to: string, headers: Record<string, string | string[]> = {}) => {
      res.writeHead(302, { location: to, ...headers });
      res.end();
    };

    if (has('maintenance', 'maintenance-classic')) return send(503, m.MAINTENANCE[has('maintenance') ? 'hummingbird' : 'classic'], { 'retry-after': '3600' });

    // Products. The first combination of the T-shirt is sold out, the next size is not.
    const optionsOnly = has('only-options', 'many-sold-out-options');
    const featuredOnly = has('featured-only', 'featured-only-sold-out', 'no-sitemap');
    const shirt = { id: 1, name: 'Hummingbird printed t-shirt', path: '/1-3-hummingbird-printed-t-shirt.html#/2-size-m/8-color-white', buyable: true };
    const download = { id: 12, name: 'Mountain fox - Vector graphics', path: '/12-mountain-fox-vector-graphics.html', buyable: true };
    // Without the filter module the root category has only the products featured on the homepage.
    const catalogue = featuredOnly
      ? where === '/3-clothes'
        ? [{ ...shirt, path: has('featured-only') ? shirt.path : '/1-1-hummingbird-printed-t-shirt.html#/1-size-s/8-color-white', buyable: has('featured-only') }]
        : [{ id: 6, name: 'Mug The best is yet to come', path: '/6-mug-the-best-is-yet-to-come.html', buyable: false }]
      : has('download-first', 'download-first-no-carrier')
      ? [download, shirt]
      : has('download-and-clothes')
      ? [download, { ...shirt, path: '/1-1-hummingbird-printed-t-shirt.html#/1-size-s/8-color-white', buyable: false }]
      : has('many-downloads')
      ? [...Array.from({ length: 14 }, (_, i) => ({ id: 200 + i, name: `E-book ${i}`, path: `/${200 + i}-e-book.html`, buyable: true })), shirt]
      : has('only-downloads')
      ? [download]
      : has('many-sold-out-options')
      ? Array.from({ length: 45 }, (_, i) => ({ id: 100 + i, name: `T-shirt ${i}`, path: `/${100 + i}-1-sold-out-t-shirt.html#/1-size-s/8-color-white`, buyable: false }))
      : [
          { id: 1, name: 'Hummingbird printed t-shirt', path: '/1-1-hummingbird-printed-t-shirt.html#/1-size-s/8-color-white', buyable: false },
          ...(optionsOnly ? [] : [{ id: 6, name: 'Mug The best is yet to come', path: '/6-mug-the-best-is-yet-to-come.html', buyable: !has('sold-out', 'personalised', 'catalog') }]),
          ...(has('personalised') ? [{ id: 19, name: 'Customizable mug', path: '/19-customizable-mug.html', buyable: false }] : []),
        ];

    if ((where === '/' || where === '/index.php') && !controller) {
      const old = has('old-version') ? '<script>var baseUri = "/"; var static_token = "x";</script>' : '';
      const generator = has('old-version') ? '<meta name="generator" content="PrestaShop">' : '';
      return html('index', `${generator}${old}<h1>Popular Products</h1>${catalogue.map((p) => m.miniature({ ...p, url: p.path })).join('')}`);
    }
    if (controller === 'category') return redirect('/2-home');
    if (where === '/index.php' && (controller === 'cart' || controller === 'order')) return redirect(encodeURI(pages[controller]) + (controller === 'cart' ? '?action=show' : ''));
    if (where === '/sitemap' && !has('no-sitemap')) return html('sitemap', m.sitemap([[2, 'Home'], [3, 'Clothes']]));
    if (where === '/2-home' || where === '/new-products' || where === '/3-clothes') {
      const wantsJson = /application\/json/.test(req.headers.accept ?? '') && url.searchParams.has('from-xhr');
      if (!wantsJson || has('no-list')) return html('category', catalogue.map((p) => m.miniature({ ...p, url: p.path })).join(''));
      if (has('long-list')) {
        // Five pages of products without options. What is in stock is on the third.
        const page = Number(url.searchParams.get('page') ?? 1);
        const buyable = page === 3;
        const products = [0, 1, 2].map((i) => ({ name: `Mug ${page}-${i}`, url: `${base}/${page * 100 + i}-mug.html`, price_amount: 11.9, add_to_cart_url: buyable ? `${base}/cart?add=1&id_product=${page * 100 + i}` : null }));
        return json({ products, pagination: { total_items: 15, current_page: page, pages_count: 5 } });
      }
      return json({
        products: catalogue.map((p) => ({ id_product: p.id, name: p.name, url: base + p.path, price_amount: 11.9, add_to_cart_url: p.buyable ? `${base}/cart?add=1&id_product=${p.id}` : null, main_variants: [] })),
        pagination: { total_items: catalogue.length, current_page: 1, pages_count: 1 },
      });
    }
    if (controller === 'product' && req.method === 'POST') {
      const inStock = form.get('group[1]') === '2' && !has('sold-out', 'personalised', 'many-sold-out-options', 'featured-only-sold-out', 'no-sitemap');
      return json({ product_add_to_cart: m.addToCartPart(inStock), product_url: `${base}/1-3-hummingbird-printed-t-shirt.html#/2-size-m/8-color-white`, id_product_attribute: 3 });
    }
    const id = Number(/^\/(\d+)-.*\.html$/.exec(where)?.[1] ?? 0);
    if (id === 6 || (id >= 100 && has('long-list'))) {
      if (has('catalog')) return html('product', '<h1>Mug</h1>');
      const buyable = !has('sold-out', 'personalised', 'long-list') && !featuredOnly;
      return html('product', m.product({ id, name: 'Mug The best is yet to come', addToCart: m.addToCartPart(buyable), details: { availability: buyable ? 'in_stock' : 'unavailable' } }));
    }
    if (id === 12 || (id >= 200 && has('many-downloads'))) return html('product', m.product({ id, name: download.name, addToCart: m.addToCartPart(true), details: { availability: 'in_stock', is_virtual: '1' } }));
    if (id === 19) return html('product', m.product({ id, name: 'Customizable mug', addToCart: m.addToCartPart(false), details: { availability: 'in_stock', customizable: 2 } }));
    if (id > 0) {
      const medium = where.startsWith('/1-3-');
      return html('product', m.product({ id, name: 'Hummingbird printed t-shirt', variants: m.variants(medium ? '2' : '1'), addToCart: m.addToCartPart(medium, medium ? '' : 'Product available with different options'), details: { availability: medium ? 'in_stock' : 'unavailable' } }));
    }

    if (where === pages.cart || where === '/cart') {
      if (req.method === 'POST' && form.get('add') === '1') {
        if (has('add-crash')) return send(500, '');
        if (has('add-refused')) return json({ hasError: true, errors: ['This product (Mug The best is yet to come) is no longer available.'], quantity: 0 });
        return json({ success: true, id_product: 6, quantity: 1, cart: { products_count: 1 }, errors: '' }, { 'set-cookie': `shop_cart=${form.get('id_product')}; path=/` });
      }
      // Without its script the browser sends the bare form, and the shop shows a cart without the product.
      const empty = !inCart || has('cart-lost');
      return html('cart', m.cart({ empty, minimum: has('minimum') ? MINIMUM : undefined }), { items: empty ? 0 : 1, classes: empty ? 'cart-empty' : '' });
    }

    const opc = /^\/module\/ps_onepagecheckout\/(\w+)$/.exec(where)?.[1];
    if (opc === 'guestinit') {
      stored.guests++;
      guest = Object.fromEntries(form);
      return json({ success: true, customer_created: true });
    }
    if (opc === 'savedraft') {
      stored.addresses++;
      return json({ success: true, address_persisted: true, methods: has('one-page-no-payment') ? '' : m.METHODS });
    }
    if (opc === 'opcsubmit' || /^\/module\/[^/]+\/validation$/.test(where)) {
      stored.orders++;
      return json({ success: true });
    }

    if (where === '/login') {
      if (has('login-crash')) return send(500, '');
      const back = url.searchParams.get('back') ?? '';
      const full = m.page({ id: 'authentication', title: 'Login', data: { ...data(), page: { page_name: 'authentication' } } }, m.login(back));
      return send(200, has('login-cut') ? full.slice(0, full.indexOf('id="submit-login"') - 8) : full);
    }

    if (where === pages.order || where === '/order') {
      if (has('checkout-crash')) return send(500, '');
      if (has('checkout-lost')) return redirect('/cart?action=show', { 'set-cookie': 'shop_cart=; path=/; max-age=0' });
      if (!inCart || has('refused-back-to-cart')) {
        // "refused": the product in the cart can no longer be ordered, and the cart page says so.
        if (!inCart) return redirect('/cart?action=show');
        return html('cart', `<div class="alert alert-danger" role="alert">The item Mug in your cart is no longer available in this quantity.</div>${m.cart({})}`);
      }
      if (has('login', 'login-cut', 'login-crash')) return redirect(`/login?back=${encodeURIComponent(`${base}/order`)}`);
      // A checkout address that shows a login page without having been asked for one: not a clear signal.
      if (has('login-no-redirect')) return html('authentication', m.login(`${base}/order`));
      if (has('checkout-no-form')) return html('checkout', m.CLASSIC_ONE_PAGE);
      if (has('unknown-checkout')) return html('checkout', '<div id="supercheckout"><label>Your details <input type="text" name="supercheckout_mail"></label></div>');
      if (has('one-page', 'one-page-no-payment', 'one-page-invoice')) return html('checkout', m.onePageCheckout(has('one-page-invoice') ? m.INVOICE : ''));
      const show = (s: m.Step, extra: { refused?: string } = {}) => m.checkoutInSteps({ step: s, password: has('password-needed'), extra: has('invoice') ? m.INVOICE : '', delivered: !virtualCart, carriers: !has('no-carrier', 'download-first-no-carrier'), methods: has('no-payment') ? '' : virtualCart ? m.METHODS_VIRTUAL : m.METHODS, ...extra });
      if (url.searchParams.get('action') === 'addressForm') {
        const answer_ = JSON.stringify({ address_form: m.addressForm(form.get('id_country') ?? undefined) });
        return void setTimeout(() => send(200, answer_, { 'content-type': 'application/json' }), has('slow-country') ? 1_500 : 0);
      }
      if (req.method === 'POST') {
        const next = (s: m.Step) => redirect('/order', { 'set-cookie': `shop_step=${s}; path=/` });
        if (form.has('submitCreate')) {
          if (has('guest-refused')) return html('checkout', show('personal-information', { refused: 'The email is already used, please choose another one or sign in' }));
          stored.guests++;
          guest = Object.fromEntries(form);
          return next('addresses');
        }
        if (form.has('confirm-addresses')) {
          stored.addresses++;
          return next(virtualCart ? 'payment' : 'delivery');
        }
        if (form.has('confirmDeliveryOption')) return next('payment');
      }
      const full = m.page({ id: 'checkout', title: 'Checkout', data: { ...data(), page: { page_name: 'checkout' } } }, show(step));
      return send(200, has('checkout-cut') ? full.slice(0, full.indexOf('id="customer-form"') + 40) : full);
    }
    if (where === '/contact-us' || controller === 'contact') return html('contact', m.contact(req.method !== 'POST' ? 'form' : has('contact-failed') ? 'failed' : 'sent', url.pathname + url.search));
    html('pagenotfound', '<h1>The page you are looking for was not found.</h1>', { status: 404 });
  }

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        setMode: (next) => {
          mode = next;
          stored.guests = stored.addresses = stored.orders = 0;
        },
        stored: () => ({ ...stored }),
        guest: () => guest,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

export let shop: PrestaShop;
let dataDir: string;

/** Call once at the top of a test file: its own shop and its own data folder. */
export function usePrestaShop(): void {
  before(async () => {
    shop = await startPrestaShop();
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'jg-presta-'));
  });
  after(async () => {
    await shop.close();
    await rm(dataDir, { recursive: true, force: true });
  });
}

/** One check of the shop in this mode with the prestashop preset (or another one). */
export async function check(mode: ShopMode, options: Record<string, unknown> = {}, settings: Record<string, unknown> = {}, preset = 'prestashop'): Promise<RunResult> {
  shop.setMode(mode);
  const config = normalizeConfig({
    settings: { dataDir, timeout: '3s', retries: 0, ...settings },
    sites: [{ name: 'PrestaShop', url: shop.url, journeys: [{ preset, options }] }],
  });
  const [run] = await new Engine(config, resolveSites(config), {}, { save: true, alert: false }).runAll();
  return run!;
}
