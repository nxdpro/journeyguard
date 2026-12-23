import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { normalizeConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { resolveSites } from '../src/resolve.js';
import type { RunResult } from '../src/types.js';

// A shop whose every page has more links than any real one. While JourneyGuard goes over them, no other site is
// checked and no time limit works, so it has to let go again and again.
let shop: string;
let dir: string;
const upTo = (many: number) => Array.from({ length: many }, (_, i) => i);
const [numbers, tiles] = [upTo(20_000), upTo(8_000)];

function answer(url: string): { type: string; body: string } {
  const page = (body: string) => ({ type: 'text/html; charset=utf-8', body: `<!doctype html><html><head><title>t</title><base href="${shop}/"></head>${body}</html>` });
  if (url.startsWith('/presta')) {
    if (/from-xhr/.test(url)) return { type: 'application/json', body: JSON.stringify({ products: numbers.map((i) => ({ name: 'P', url: `${shop}/presta/${i}-p.html#/size-s`, add_to_cart_url: null, price_amount: 5 })), pagination: { pages_count: 1e9, total_items: 1e9 } }) };
    const pages = { cart: '/presta/cart', order: '/presta/order', category: `${shop}/presta/2-home`, new_products: `${shop}/presta/new`, sitemap: `${shop}/presta/map` };
    return page(`<body id="other"><script>var prestashop=${JSON.stringify({ urls: { pages }, configuration: { is_catalog: false, show_prices: true }, cart: { products_count: 0 } })}</script>${numbers.map((i) => `<li id="category-${i}"><a id="category-page-${i}" href="/presta/${i}${i % 2 ? '0000000000' : ''}-c">c</a></li>`).join('')}</body>`);
  }
  return page(`<body><nav id="menu">${tiles.map((i) => `<a href="/c${i}">c</a>`).join('')}</nav><div id="content">${tiles.map((i) => `<div class="product-thumb"><div class="image"><a href="/p${i % 3 ? i : 0}">p</a></div></div>`).join('')}</div></body>`);
}
const server = http.createServer((req, res) => {
  const { type, body } = answer(req.url!);
  res.writeHead(200, { 'content-type': type }).end(body);
});

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  shop = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  dir = await mkdtemp(path.join(os.tmpdir(), 'jg-endless-'));
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await rm(dir, { recursive: true, force: true });
});

for (const [preset, address] of [['prestashop', '/presta/'], ['opencart', '/']] as const) {
  test(`${preset}: tens of thousands of products and categories do not hold up the other sites`, async () => {
    const config = normalizeConfig({ settings: { dataDir: dir, timeout: '8s', retries: 0 }, sites: [{ name: 'Shop', url: shop + address, journeys: [{ preset }] }] });
    const delay = monitorEventLoopDelay({ resolution: 20 });
    delay.enable();
    const [run] = (await new Engine(config, resolveSites(config), {}, { save: false, alert: false }).runAll()) as [RunResult];
    delay.disable();
    assert.deepEqual(run.stages.slice(0, 2).map((s) => s.status), ['passed', 'not_tested'], JSON.stringify(run.stages));
    assert.equal(run.status, 'warning');
    assert.ok(delay.max / 1e6 < 5_000, `nothing else ran for ${Math.round(delay.max / 1e6)} ms`);
  });
}
