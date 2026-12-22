import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { normalizeConfig } from '../src/config.js';
import { resolveSites } from '../src/resolve.js';
import { Engine } from '../src/engine.js';
import { listen } from '../src/server.js';
import { shop, dataDir, makeConfig, runWith, useDemoShop } from './helpers/demo.js';

useDemoShop();

describe('custom journeys and safety', () => {
  test('custom YAML-style steps work', async () => {
    const [run] = await runWith('none', [
      {
        name: 'Browse and add',
        stages: [
          { name: 'Shop', steps: [{ goto: '/shop/' }, { expectVisible: 'ul.products li.product' }] },
          { name: 'Product', steps: [{ click: { text: 'Greek Coffee 200g' } }, { expectUrl: '/product/greek-coffee/' }, { expectText: '€5.40' }] },
          { name: 'Cart', steps: [{ click: 'button.single_add_to_cart_button' }, { expectText: { selector: '.woocommerce-message', text: 'has been added' } }] },
        ],
      },
    ]);
    assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
  });

  test('safe mode refuses to place an order', async () => {
    const [run] = await runWith('none', [
      {
        name: 'Reckless checkout',
        steps: [
          { goto: '/product/espresso-blend/' },
          { click: 'button.single_add_to_cart_button' },
          { goto: '/checkout/' },
          { click: '#place_order' },
        ],
      },
    ]);
    assert.equal(run!.status, 'failed');
    assert.match(run!.stages.at(-1)!.error!, /Safe mode blocked/);
    assert.ok(run!.hints.some((h) => h.id === 'safe-mode'));
  });

  test('safe mode blocks pressing Enter in a checkout field', async () => {
    const before = shop.orders();
    const [run] = await runWith('none', [
      {
        name: 'Enter in checkout',
        steps: [
          { goto: '/product/espresso-blend/' },
          { click: 'button.single_add_to_cart_button' },
          { goto: '/checkout/' },
          { fill: { selector: '#billing_email', value: 'monitor@example.com' } },
          { press: { selector: '#billing_email', key: 'Enter' } },
        ],
      },
    ]);
    assert.equal(run!.status, 'failed');
    assert.match(run!.stages.at(-1)!.error!, /Safe mode blocked pressing Enter/);
    assert.equal(shop.orders(), before, 'no order may reach the shop');
  });

  test('safe mode blocks an uppercased Greek button even when a child span is clicked', async () => {
    const before = shop.orders();
    const [run] = await runWith('none', [
      { name: 'Greek confirm', steps: [{ goto: '/greek-checkout/' }, { fill: { selector: '#email', value: 'a@b.c' } }, { click: '.lbl' }] },
    ]);
    assert.equal(run!.status, 'failed');
    assert.match(run!.stages.at(-1)!.error!, /Safe mode blocked/);
    assert.equal(shop.orders(), before);
  });

  test('the in-page guard stops a page script that submits the order form', async () => {
    const before = shop.orders();
    shop.setMode('none');
    // Simulate a theme script calling form.submit() on the order form.
    const config = makeConfig([{ name: 'probe', steps: [{ goto: '/greek-checkout/' }] }]);
    const [site] = resolveSites(config);
    site!.journeys[0]!.stages.push({
      name: 'Script',
      steps: [{ custom: async (ctx) => { await ctx.page.evaluate(() => (document.querySelector('form') as HTMLFormElement).submit()); } }],
    });
    const engine = new Engine(config, [site!], {}, { save: false, alert: false });
    const [scripted] = await engine.runAll();
    assert.equal(scripted!.status, 'failed');
    assert.match(scripted!.stages.at(-1)!.error!, /Safe mode blocked/);
    assert.equal(shop.orders(), before);
  });

  test('safe mode covers div buttons and web components, but not choosing a payment method', async () => {
    const before = shop.orders();
    const [div] = await runWith('none', [{ name: 'Div', steps: [{ goto: '/spa-checkout/' }, { click: '.pay-div' }, { waitFor: 500 }] }]);
    assert.equal(div!.status, 'failed');
    assert.match(div!.stages.find((st) => st.status === 'failed')!.error!, /Safe mode blocked/);
    const [shadow] = await runWith('none', [{ name: 'Shadow', steps: [{ goto: '/spa-checkout/' }, { click: 'pay-button' }, { waitFor: 500 }] }]);
    assert.equal(shadow!.status, 'failed');
    assert.match(shadow!.stages.find((st) => st.status === 'failed')!.error!, /Safe mode blocked/);
    const [choice] = await runWith('none', [{ name: 'Choice', steps: [{ goto: '/spa-checkout/' }, { click: 'label.method' }, { expectVisible: 'input[value=klarna]:checked' }] }]);
    assert.equal(choice!.status, 'passed', JSON.stringify(choice!.stages));
    assert.equal(shop.orders(), before);
  });

  test('safe mode blocks order requests at the network level, whatever the button says', async () => {
    const before = shop.orders();
    const [run] = await runWith('none', [
      { name: 'AJAX checkout', steps: [{ goto: '/ajax-checkout/' }, { click: '#go' }, { waitFor: 1000 }, { expectText: 'Order placed' }] },
    ]);
    assert.equal(run!.status, 'failed');
    assert.match(run!.stages.find((s) => s.status === 'failed')!.error!, /Safe mode blocked an order request \(WooCommerce checkout\)/);
    assert.equal(shop.orders(), before);
  });

  test('extra headers are sent to the monitored site only, never to third parties', async () => {
    const seen: Record<string, string | undefined> = {};
    const third = http.createServer((req, res) => {
      seen.third = req.headers['x-journeyguard'] as string | undefined;
      seen.thirdSecret = req.headers['x-monitor-token'] as string | undefined;
      res.writeHead(200, { 'content-type': 'image/gif', 'access-control-allow-origin': '*' });
      res.end();
    });
    const thirdPort = await listen(third, '127.0.0.1', 0);
    const own = http.createServer((req, res) => {
      if (req.url === '/') {
        seen.own = req.headers['x-journeyguard'] as string | undefined;
        seen.ownSecret = req.headers['x-monitor-token'] as string | undefined;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<html><body><h1>Hi</h1><img src="http://localhost:${thirdPort}/pixel.gif"></body></html>`);
    });
    const ownPort = await listen(own, '127.0.0.1', 0);
    try {
      const config = normalizeConfig({
        settings: { dataDir, timeout: '4s', retries: 0 },
        sites: [{ name: 'Headers', url: `http://127.0.0.1:${ownPort}`, headers: { 'X-Monitor-Token': 12345 }, journeys: [{ name: 'Home', steps: [{ goto: '/' }, { waitFor: 500 }] }] }],
      });
      const [run] = await new Engine(config, resolveSites(config), {}, { save: false, alert: false }).runAll();
      assert.equal(run!.status, 'passed', JSON.stringify(run!.stages));
      assert.equal(seen.own, '1');
      assert.equal(seen.ownSecret, '12345', 'numeric YAML header values are sent as text');
      assert.equal(seen.third, undefined);
      assert.equal(seen.thirdSecret, undefined);
    } finally {
      own.close();
      third.close();
    }
  });

  test('a failure that passes on retry is marked as flaky', async () => {
    const [run] = await runWith('flaky-checkout', [{ preset: 'woocommerce' }], { retries: 1 });
    assert.equal(run!.attempts, 2);
    assert.equal(run!.status, 'warning');
    assert.equal(run!.info.flaky, true);
    assert.ok(run!.hints.some((h) => h.id === 'flaky'));
  });
});
