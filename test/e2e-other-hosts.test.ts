import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import { normalizeConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { closeWhatCovers, dismissOverlays } from '../src/overlays.js';
import { resolveSites } from '../src/resolve.js';
import { launchBrowser } from '../src/runner.js';
import { requested } from '../src/presets/common.js';
import { siteAnswer, siteRequest } from '../src/site-request.js';
import { sameHost } from '../src/util.js';
import type { RunResult, StepContext } from '../src/types.js';

/** A shop on 127.0.0.1 and somebody else's server on localhost: two hosts for the browser and for JourneyGuard. */
interface Seen {
  host: 'shop' | 'other';
  what: string;
  secret?: string;
  nonce?: string;
  body: string;
}
let seen: Seen[] = [];
/** 'drop' closes the connection without an answer, 'wait' never answers. */
let pages: Record<string, string | { status: number; location: string | string[] }> = {};
let shop: string;
let other: string;
let dir: string;
const servers: http.Server[] = [];

async function serve(host: 'shop' | 'other'): Promise<number> {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ host, what: `${req.method} ${req.url}`, secret: req.headers['x-secret'] as string, nonce: req.headers.nonce as string, body });
      const page = pages[`${host}${req.url!.split('?')[0]}`];
      if (page === undefined) return res.writeHead(404).end();
      if (page === 'drop') return req.socket.destroy();
      if (page === 'wait') return;
      if (typeof page === 'object') return res.setHeader('location', page.location).writeHead(page.status).end();
      res.setHeader('content-type', page.startsWith('[') || page.startsWith('{') ? 'application/json' : 'text/html; charset=utf-8');
      res.end(page);
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return (server.address() as AddressInfo).port;
}

before(async () => {
  shop = `http://127.0.0.1:${await serve('shop')}`;
  other = `http://localhost:${await serve('other')}`;
  dir = await mkdtemp(path.join(os.tmpdir(), 'jg-hosts-'));
});
beforeEach(() => {
  seen = [];
  pages = {};
});
after(async () => {
  for (const s of servers) s.closeAllConnections(), s.close();
  await rm(dir, { recursive: true, force: true });
});

const html = (body: string) => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
const settings = (extra = {}) => ({ dataDir: dir, timeout: '3s', retries: 0, ...extra });
async function check(preset: string): Promise<RunResult> {
  const config = normalizeConfig({ settings: settings(), sites: [{ name: 'Shop', url: shop, headers: { 'X-Secret': 'S' }, journeys: [{ preset }] }] });
  return (await new Engine(config, resolveSites(config), {}, { save: false, alert: false }).runAll())[0]!;
}
const elsewhere = () => seen.filter((s) => s.host === 'other');
const stage = (run: RunResult, status: string) => run.stages.find((s) => s.status === status);

const product = () => JSON.stringify([{ name: 'P', permalink: `${shop}/product/p/`, type: 'simple', is_purchasable: true, is_in_stock: true, prices: { price: '100' } }]);

describe('the headers of a site', () => {
  test('WooCommerce: a login on another host is found without them', async () => {
    pages = {
      'shop/': html('<h1>Home</h1>'),
      'shop/wp-json/wc/store/v1/products': product(),
      'shop/product/p/': html('<div class="product"><div class="summary"><h1>P</h1><a href="/login/">Log in to see prices</a></div></div>'),
      'shop/login/': { status: 302, location: `${other}/sso` },
      'other/sso': html('<input type=password name=p>'),
    };
    const run = await check('woocommerce');
    assert.match(stage(run, 'not_tested')?.reason ?? '', /does not sell them to visitors/, JSON.stringify(run.stages));
    assert.deepEqual(elsewhere().map((s) => [s.what, s.secret]), [['GET /sso', undefined]]);
    assert.ok(seen.filter((s) => s.host === 'shop').every((s) => s.secret === 'S'));
  });

  const prestashop = (tiles: string) =>
    html(
      `<script>var prestashop={urls:{pages:{cart:'${shop}/cart',order:'${shop}/order',category:'${other}/category',new_products:'${shop}/new',sitemap:'${other}/map'}},configuration:{is_catalog:false,show_prices:true},cart:{products_count:0}};</script>${tiles}`,
    );
  const tile = (address: string) => `<article class="js-product-miniature" data-id-product="1"><a href="${address}">P</a></article>`;

  test('PrestaShop: a list or a product on another host is not asked for', async () => {
    pages = { 'shop/': prestashop(tile(`${other}/partner`) + tile('/own')), 'shop/own': html('<form id="add-to-cart-or-refresh"></form>'), 'other/partner': html('') };
    const run = await check('prestashop');
    assert.equal(run.status, 'warning', JSON.stringify(run.stages));
    assert.deepEqual(elsewhere(), []);
    assert.ok(seen.some((s) => s.what === 'GET /own'));
  });

  test('PrestaShop: the products of a partner in the list are left out', async () => {
    const listed = (address: string) => ({ name: '\u202eBlue\x1b[31m shirt', url: address, add_to_cart_url: `${shop}/cart`, price_amount: 10 });
    pages = {
      'shop/': prestashop(''),
      'shop/new': JSON.stringify({ products: [listed(`${other}/partner`), listed(`${shop}/own`)], pagination: { pages_count: 1 } }),
      'shop/own': html('<form id="add-to-cart-or-refresh"><button data-button-action="add-to-cart">Add</button></form>'),
    };
    const run = await check('prestashop');
    assert.equal(run.info.productUrl, `${shop}/own`, JSON.stringify(run.stages));
    // What is stored goes to a terminal, the dashboard and the messages.
    assert.equal(run.info.product, 'Blue[31m shirt');
    assert.deepEqual(elsewhere(), []);
  });

  const BUTTON = html('<form id="add-to-cart-or-refresh"><button data-button-action="add-to-cart">Add</button></form>');
  const listed = (address: string) => ({ name: 'P', url: address, add_to_cart_url: `${shop}/cart`, price_amount: 10 });
  const list = (...addresses: string[]) => JSON.stringify({ products: addresses.map(listed), pagination: { pages_count: 1, total_items: addresses.length } });

  test('PrestaShop: a product of a partner is never one of the broken pages', async () => {
    // Two of the shop's own do not open, and there are three more in a list that has nothing but a partner's.
    pages = {
      'shop/': prestashop('<ul><li id="category-3"><a href="/3-partner">Partner</a></li></ul>'),
      'shop/new': list(`${shop}/1-a.html`, `${shop}/2-b.html`),
      'shop/3-partner': list(...[1, 2, 3].map((n) => `${other}/${n}`)),
    };
    const run = await check('prestashop');
    assert.deepEqual(elsewhere(), []);
    assert.match(stage(run, 'failed')?.error ?? '', /^HTTP 404 on http:\/\/127\.0\.0\.1:\d+\/1-a\.html$/, JSON.stringify(run.stages));
    // One of its own opens: that one is tested, and the partner's are not looked at.
    pages['shop/2-b.html'] = BUTTON;
    assert.equal((await check('prestashop')).info.productUrl, `${shop}/2-b.html`);
    assert.deepEqual(elsewhere(), []);
  });

  test('PrestaShop: a shop whose products are all on another host is no shop with broken pages', async () => {
    pages = { 'shop/': prestashop([1, 2, 3, 4, 5, 6].map((n) => tile(`${other}/${n}`)).join('')) };
    const run = await check('prestashop');
    assert.equal(run.status, 'warning', JSON.stringify(run.stages));
    assert.match(stage(run, 'not_tested')?.reason ?? '', /could not find a product/);
    assert.deepEqual(elsewhere(), []);
  });

  test('OpenCart: products and categories on another host are left out', async () => {
    const page = (id: string, body: string) => `<!doctype html><html><head><base href="${shop}/"></head><body><nav id="menu"><a href="${other}/brand">Brand</a></nav><div id="${id}"><div id="content">${body}</div></div></body></html>`;
    const tiles = [1, 2, 3, 4, 5, 6].map((n) => `<div class="product-thumb"><div class="image"><a href="${other}/${n}"><img alt=""></a></div></div>`).join('');
    pages = { 'shop/': page('common-home', tiles) };
    const run = await check('opencart');
    assert.equal(run.status, 'warning', JSON.stringify(run.stages));
    assert.match(stage(run, 'not_tested')?.reason ?? '', /could not find a product/);
    assert.deepEqual(elsewhere(), []);
  });

  test('www and the bare name are one host', () => {
    assert.equal(sameHost('https://www.a.example/x', 'http://a.example'), true);
    assert.equal(sameHost('https://shop.a.example', 'https://a.example'), false);
    assert.equal(sameHost('not an address', 'not an address'), false);
  });
});

describe('with a browser', () => {
  let browser: Browser;
  let page: Page;
  before(async () => {
    browser = await launchBrowser(normalizeConfig({ settings: settings(), sites: [{ name: 'A', url: shop, journeys: [{ preset: 'website' }] }] }).settings);
  });
  after(() => browser.close());
  beforeEach(async () => {
    page = await browser.newPage();
  });
  afterEach(() => page.close());

  const ctx = () => ({ page, baseUrl: shop, timeoutMs: 3_000, safeMode: true, siteHeaders: { 'X-Secret': 'S' } }) as unknown as StepContext;

  test('a request outside the page: redirects, and what is sent along', async () => {
    pages = {
      'shop/away': { status: 302, location: `${other}/back` },
      'other/back': { status: 302, location: `${shop}/end` },
      'shop/end': 'end',
      'shop/post': { status: 303, location: '/end' },
      'shop/again': { status: 307, location: '/end' },
      'shop/handed': { status: 307, location: `${other}/end` },
      'shop/loop': { status: 302, location: '/loop' },
      'shop/order': { status: 302, location: '/module/ps_wirepayment/validation' },
      'other/end': 'end',
    };
    const asked = async (address: string, options = {}) => {
      seen = [];
      const res = await siteRequest(ctx(), address, options);
      return { res, seen: seen.map((s) => [s.what, s.secret, s.nonce, s.body]) };
    };
    const headers = { Nonce: 'N' };
    const away = await asked(`${shop}/away`, { headers });
    assert.deepEqual(away.seen, [['GET /away', 'S', 'N', ''], ['GET /back', undefined, undefined, ''], ['GET /end', 'S', undefined, '']]);
    assert.equal(away.res?.url(), `${shop}/end`);
    const form = { a: '1' };
    assert.deepEqual((await asked(`${shop}/post`, { form })).seen, [['POST /post', 'S', undefined, 'a=1'], ['GET /end', 'S', undefined, '']]);
    assert.deepEqual((await asked(`${shop}/again`, { form })).seen.map((s) => [s[0], s[3]]), [['POST /again', 'a=1'], ['POST /end', 'a=1']]);
    // The details of the test guest are for the shop alone.
    const handed = await asked(`${shop}/handed`, { form });
    assert.deepEqual([handed.res?.status(), handed.seen.length], [307, 1]);
    assert.equal((await asked(`${shop}/loop`)).res?.status(), 302);
    assert.deepEqual((await asked(`${other}/end`)).seen, []);
    // PrestaShop places an order for a plain GET, and the rule for the browser does not see this one.
    const order = await asked(`${shop}/order`);
    assert.deepEqual([order.res, order.seen.length], [undefined, 1]);
    // A shop that sends its visitors to another host is looked at there, without the headers.
    await page.goto(`${other}/end`);
    assert.deepEqual((await asked(`${other}/end`)).seen, [['GET /end', undefined, undefined, '']]);
  });

  test('why there is no answer: the server closed the connection, it was not asked, or nothing came in time', async () => {
    pages = {
      'shop/dies': 'drop',
      'shop/silent': 'wait',
      'shop/loop': { status: 302, location: '/loop' },
      'shop/away': { status: 302, location: `${other}/dies` },
      'shop/order': { status: 302, location: '/module/ps_wirepayment/validation' },
      'other/dies': 'drop',
      'shop/page': 'page',
    };
    const ask = async (address: string) => [await siteAnswer(ctx(), address, { timeout: 700 }), await requested(ctx(), address, { timeout: 700 }), await siteRequest(ctx(), address, { timeout: 700 })];
    assert.deepEqual(await ask(`${shop}/dies`), ['dropped', 'dropped', undefined]);
    assert.deepEqual(await ask(`${shop}/silent`), ['none', undefined, undefined]);
    assert.deepEqual(await ask(`${other}/dies`), ['not-sent', 'not-sent', undefined]);
    assert.deepEqual(await ask('not an address'), ['not-sent', 'not-sent', undefined]);
    assert.deepEqual(await ask(`${shop}/order`), ['not-sent', 'not-sent', undefined]);
    // A page of the shop that leads to a server that is gone, or to itself, opens for nobody.
    assert.deepEqual(await ask(`${shop}/away`), ['dropped', 'dropped', undefined]);
    assert.equal(await requested(ctx(), `${shop}/loop`, {}), 'dropped');
    assert.deepEqual(await requested(ctx(), `${shop}/page`, {}), { status: 200, url: `${shop}/page`, ok: true, text: 'page' });
  });

  test('a redirect that a shop and its proxy both write into the answer', async () => {
    pages = { 'shop/twice': { status: 301, location: ['/2-home', '/2-home'] }, 'shop/2-home': html('here') };
    const res = await siteRequest(ctx(), `${shop}/twice`);
    assert.deepEqual([res?.status(), res?.url()], [200, `${shop}/2-home`]);
  });

  test('a redirect with letters that are not encoded, as PrestaShop sends it', async () => {
    const greek = '/2-αρχική';
    const raw = (location: string) => ({ status: 301, location: Buffer.from(location).toString('latin1') });
    pages = { 'shop/list': raw(`${greek}?q=ά`), 'shop/whole': raw(`${shop}${greek}`), 'shop/old': { status: 301, location: '/\xe1' }, [`shop${encodeURI(greek)}`]: 'list', 'shop/%E1': 'old' };
    for (const [address, end] of [['/list', `${encodeURI(greek)}?q=%CE%AC`], ['/whole', encodeURI(greek)], ['/old', '/%E1']] as const) {
      const res = await siteRequest(ctx(), shop + address);
      assert.deepEqual([res?.status(), res?.url()], [200, shop + end], address);
    }
  });

  /** The page with a pop-up over its button; what was sent to the shop after JourneyGuard tried to close it. */
  async function close(popup: string): Promise<{ sent: string[]; open: boolean }> {
    pages = { 'shop/': html(`<button id="buy">Buy</button><div id="layer" style="position:fixed;inset:0;background:#fff">${popup}</div>`), 'shop/subscribe': 'ok' };
    await page.goto(`${shop}/`);
    seen = [];
    await dismissOverlays(page);
    await closeWhatCovers(page, page.locator('#buy'));
    return { sent: seen.map((s) => s.what), open: await page.locator('#layer').isVisible().catch(() => false) };
  }
  const hide = `onclick="document.getElementById('layer').remove()"`;
  const newsletter = (inside: string, attributes = 'action="/subscribe" method="post"') => `<form ${attributes}><input name="email" value="a@b.example">${inside}</form>`;

  test('a control that would send a form is never clicked to close a pop-up', async () => {
    for (const button of [
      '<button>×</button>',
      '<button type="submit" aria-label="Close">×</button>',
      '<button><span>×</span></button>',
      '<input type="image" title="Close" width="20" height="20">',
      '<input type="submit" value="x" title="close">',
      '<input type="submit" id="s" value="Go"><label for="s">Close</label>',
      '<button class="mfp-close">×</button>',
      '<button>No thanks</button>',
      // The button is somewhere else, and a label in the X stands for it.
      '<input type="submit" id="s" value="Go"><span class="close"><label for="s">×</label></span>',
      '<input type="submit" id="s" value="Go"><a href="#"><label for="s">×</label></a>',
      '<input type="submit" id="s" value="Go"><a href="#" title="Close"><label for="s"><i style="display:inline-block;width:20px;height:20px"></i></label></a>',
      '<input type="submit" id="s" value="Go"><label for="s" class="mfp-close">×</label>',
      '<input type="submit" id="s" value="Go"><span class="mfp-close"><label for="s">×</label></span>',
    ]) {
      const { sent, open } = await close(`<div class="mfp-ready">${newsletter(button)}</div>`);
      assert.deepEqual([sent, open], [[], true], button);
    }
    for (const field of ['name="email"', 'type="search"', 'type="number"', 'type="EMAIL"']) {
      const club = `<div class="cookie-club"><form action="/subscribe" method="post"><input ${field} value="1"><button>Decline</button></form></div>`;
      assert.deepEqual((await close(club)).sent, [], field);
    }
  });

  test('other ways to close it still work', async () => {
    for (const popup of [
      newsletter(`<button type="button" ${hide}>×</button>`),
      newsletter(`<button>×</button><a href="#" ${hide}>No thanks</a>`),
      `<button ${hide}>×</button>`,
      // The name is on the box, and the control in it has none.
      `<div title="Close" ${hide}><button type="button"><svg width="10" height="10"></svg></button></div>`,
      `<div title="Close" ${hide}><a href="javascript:void(0)"><img width="10" height="10" alt="close"></a></div>`,
      `<label><input type="checkbox" hidden onchange="document.getElementById('layer').remove()">×</label>`,
      `<script>addEventListener('keydown', (e) => { if (e.key === 'Escape') document.getElementById('layer').remove(); })</script>${newsletter('<button>×</button>')}`,
      `<form method="dialog"><button ${hide}>×</button></form>`,
      `<form method="post" class="cookie-banner"><input type="checkbox" name="c"><button ${hide}>Decline</button></form>`,
    ]) {
      const { open } = await close(popup);
      assert.equal(open, false, popup);
    }
  });

  test('a box is not clicked for the control in it when that does something else', async () => {
    for (const box of [
      `<div title="Close" ${hide}><a href="/subscribe"><svg width="10" height="10"></svg></a></div>`,
      `<div title="Close" ${hide}><button type="button">Yes, sign me up</button></div>`,
      `<div title="Close" ${hide}><button type="button" aria-label="Remove"><svg width="10" height="10"></svg></button></div>`,
      `<label ${hide}><input type="checkbox" hidden name="remove[1]">×</label>`,
      `<div ${hide}><button type="button" class="remove">×</button></div>`,
    ]) {
      const { sent, open } = await close(box);
      assert.deepEqual([sent, open], [[], true], box);
    }
  });

  test('"Add to cart" under such a pop-up is not tested, as before', async () => {
    pages = {
      'shop/': html('<h1>Home</h1>'),
      'shop/wp-json/wc/store/v1/products': product(),
      'shop/product/p/': html(
        `<div class="product"><form class="cart" method="post"><button class="single_add_to_cart_button" name="add-to-cart" value="1">Add to cart</button></form></div><div style="position:fixed;inset:0;background:#fff;z-index:9">${newsletter('<button>×</button>')}</div>`,
      ),
    };
    const run = await check('woocommerce');
    assert.match(stage(run, 'not_tested')?.reason ?? '', /covers the add to cart button/, JSON.stringify(run.stages));
    assert.equal(run.stages.some((s) => s.status === 'failed'), false);
    assert.deepEqual(seen.filter((s) => s.what.startsWith('POST')), []);
  });
});
