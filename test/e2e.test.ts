import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../src/config.js';
import { resolveSites } from '../src/resolve.js';
import { Engine } from '../src/engine.js';
import { createServer, listen } from '../src/server.js';
import { buildViews, renderReport } from '../src/report.js';
import { startDemoShop, type BreakMode, type DemoShop } from '../src/demo/shop.js';
import { main } from '../src/cli.js';
import type { Config, JourneyConfig, RunResult } from '../src/types.js';
import { stateKey, type JourneyState } from '../src/store.js';

let shop: DemoShop;
let dataDir: string;

before(async () => {
  shop = await startDemoShop();
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'jg-test-'));
});

after(async () => {
  await shop.close();
  await rm(dataDir, { recursive: true, force: true });
});

function makeConfig(journeys: JourneyConfig[], extra: Record<string, unknown> = {}): Config {
  return normalizeConfig({
    settings: { dataDir, timeout: '4s', retries: 0, ...extra },
    sites: [{ name: 'Demo', url: shop.url, journeys }],
  });
}

async function runWith(mode: BreakMode, journeys: JourneyConfig[], extra: Record<string, unknown> = {}): Promise<RunResult[]> {
  shop.setMode(mode);
  const config = makeConfig(journeys, extra);
  const engine = new Engine(config, resolveSites(config), {}, { save: true, alert: false });
  return engine.runAll();
}

test('run --due skips journeys that ran within their interval', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-due-'));
  const config = normalizeConfig({
    settings: { dataDir: dir, timeout: '4s', retries: 0 },
    sites: [{ name: 'Demo', url: shop.url, journeys: [{ preset: 'website', interval: '15m', options: { ssl: false } }, { preset: 'website', name: 'Daily', interval: '24h', options: { ssl: false } }] }],
  });
  shop.setMode('none');
  const engine = new Engine(config, resolveSites(config), {}, { save: true, alert: false });
  assert.equal((await engine.dueTargets()).length, 2, 'never run: everything is due');
  await engine.runAll();
  assert.equal((await engine.dueTargets()).length, 0, 'just ran: nothing is due');
  // A cron job firing 14 minutes later still runs the 15-minute journey, never the daily one.
  const due = await engine.dueTargets(Date.now() + 14 * 60_000);
  assert.deepEqual(due.map((t) => t.journey.name), ['Website health']);
  await rm(dir, { recursive: true, force: true });
});

const stageStatus = (run: RunResult) => Object.fromEntries(run.stages.map((s) => [s.name, s.status]));
const stageReason = (run: RunResult, name: string) => run.stages.find((s) => s.name === name)?.reason ?? '';

describe('WooCommerce preset against the demo shop', () => {
  test('healthy shop passes and never places the order', async () => {
    const [run] = await runWith('none', [{ preset: 'woocommerce' }]);
    assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
    assert.deepEqual(stageStatus(run!), {
      Website: 'passed',
      Products: 'passed',
      'Add to cart': 'passed',
      Checkout: 'passed',
      Payment: 'passed',
      'Place order': 'not_tested',
    });
    assert.equal(run!.info.cartItems, 1);
    assert.match(String(run!.info.paymentMethods), /Cash on delivery/);
  });

  test('checkout crash is caught with a screenshot and a WordPress hint', async () => {
    const [run] = await runWith('checkout', [{ preset: 'woocommerce' }]);
    assert.equal(run!.status, 'failed');
    assert.equal(run!.failedStage, 'Checkout');
    assert.equal(stageStatus(run!).Payment, 'not_tested');
    assert.equal(run!.hints[0]!.id, 'wp-critical');
    assert.equal(run!.evidence?.screenshot, 'failure.png');
    const png = await readFile(path.join(dataDir, 'runs', run!.siteId, run!.journeyId, run!.id, 'failure.png'));
    assert.ok(png.length > 1000);
  });

  test('broken add-to-cart button is detected', async () => {
    const [run] = await runWith('add-to-cart', [{ preset: 'woocommerce' }]);
    assert.equal(run!.failedStage, 'Add to cart');
    const ids = run!.hints.map((h) => h.id);
    assert.ok(ids.includes('add-to-cart'), ids.join());
    assert.ok(ids.includes('js-error'), ids.join());
  });

  test('a card gateway that disappears is caught even while cash on delivery remains', async () => {
    const [ok] = await runWith('none', [{ preset: 'woocommerce', options: { expectPayments: ['Stripe', 'cash on delivery'] } }]);
    assert.equal(ok!.status, 'passed', JSON.stringify(ok!.stages, null, 2));
    assert.match(String(ok!.info.gateways), /Stripe/);
    const [missing] = await runWith('none', [{ preset: 'woocommerce', options: { expectPayments: ['Viva'] } }]);
    assert.equal(missing!.failedStage, 'Payment');
    assert.equal(missing!.hints[0]!.id, 'payment-missing');
  });

  test('missing payment methods are detected', async () => {
    const [run] = await runWith('payment', [{ preset: 'woocommerce' }]);
    assert.equal(run!.failedStage, 'Payment');
    assert.equal(run!.hints[0]!.id, 'no-payment-methods');
  });

  test('a cookie banner covering the shop is closed with "necessary only"', async () => {
    const [shopRun, formRun] = await runWith('cookie-banner', [
      { preset: 'woocommerce' },
      { preset: 'contact-form', options: { path: '/contact/' } },
    ]);
    assert.equal(shopRun!.status, 'passed', JSON.stringify(shopRun!.stages, null, 2));
    assert.equal(formRun!.status, 'passed', JSON.stringify(formRun!.stages, null, 2));
  });

  test('a free order skips the payment check instead of raising a false alarm', async () => {
    const [run] = await runWith('free-order', [{ preset: 'woocommerce' }]);
    assert.equal(run!.status, 'warning', JSON.stringify(run!.stages, null, 2));
    assert.equal(run!.info.freeOrder, true);
    assert.match(stageReason(run!, 'Payment'), /cart total is zero/);
  });

  test('a cart lost on the way to checkout is detected', async () => {
    const [run] = await runWith('cart-session', [{ preset: 'woocommerce' }]);
    assert.equal(run!.failedStage, 'Checkout');
    assert.equal(run!.hints[0]!.id, 'cart-session');
  });
});

describe('no false alarms on healthy but unusual shops', () => {
  test('shops that redirect to the cart after adding a product pass', async () => {
    const [run] = await runWith('redirect-to-cart', [{ preset: 'woocommerce' }]);
    assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
  });

  test('variable products with hidden swatch selects and a sold-out first size pass', async () => {
    const [run] = await runWith('none', [{ preset: 'woocommerce', options: { productUrl: '/product/aegean-tee/' } }]);
    assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
    assert.equal(run!.info.variationSelected, true);
  });

  test('a firewall block page is "not tested", not an outage', async () => {
    const [run] = await runWith('firewall', [{ preset: 'website', options: { ssl: false } }]);
    assert.equal(run!.status, 'warning');
    assert.equal(run!.inconclusive, true);
    assert.ok(run!.hints.some((h) => h.id === 'bot-protection'));
  });

  test('anti-spam and validation rejections are "not tested", not a mail outage', async () => {
    const [spam] = await runWith('contact-spam', [{ preset: 'contact-form', options: { path: '/contact/' } }]);
    assert.equal(spam!.status, 'warning', JSON.stringify(spam!.stages));
    assert.ok(spam!.hints.some((h) => h.id === 'spam'));
    assert.ok(!spam!.hints.some((h) => h.id === 'mail'));
    const [invalid] = await runWith('contact-invalid', [{ preset: 'contact-form', options: { path: '/contact/' } }]);
    assert.equal(invalid!.status, 'warning');
    assert.match(invalid!.stages[1]!.reason!, /rejected the test input/);
    // A custom form answering in Greek that the visitor looks like a robot: blocked, not broken.
    const [robot] = await runWith('contact-robot', [{ preset: 'contact-form', options: { path: '/contact/' } }]);
    assert.equal(robot!.status, 'warning', JSON.stringify(robot!.stages));
    assert.match(robot!.stages[1]!.reason!, /ρομπότ/);
    assert.ok(robot!.hints.some((h) => h.id === 'spam'));
    assert.ok(!robot!.hints.some((h) => h.id === 'mail'));
  });
});

describe('contact form and website presets', () => {
  test('contact form passes when mail is sent (skipping newsletter boxes and invisible reCAPTCHA)', async () => {
    const [run] = await runWith('none', [{ preset: 'contact-form', options: { path: '/contact/' } }]);
    assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
    assert.equal(run!.info.form, '/contact/submit', 'the real contact form was chosen');
    assert.equal(stageStatus(run!)['Email delivered'], 'not_tested');
  });

  test('contact form with submit: false checks the form without sending it', async () => {
    const [run] = await runWith('contact', [{ preset: 'contact-form', options: { path: '/contact/', submit: false } }]);
    assert.equal(run!.status, 'passed', 'nothing is sent, so the broken mail server is not touched');
    assert.match(run!.stages.at(-1)!.reason!, /submit: false/);
    assert.ok(!run!.stages[1]!.steps.some((st) => st.name === 'Send and see confirmation'));
  });

  test('contact form mail failure is detected', async () => {
    const [run] = await runWith('contact', [{ preset: 'contact-form', options: { path: '/contact/' } }]);
    assert.equal(run!.failedStage, 'Submit form');
    assert.match(run!.stages[1]!.error!, /could not send the message: There was an error trying to send your message/);
    assert.equal(run!.hints[0]!.id, 'mail');
  });

  test('a site that is down fails the website preset', async () => {
    const [run] = await runWith('down', [{ preset: 'website', options: { ssl: false } }]);
    assert.equal(run!.failedStage, 'Homepage');
    assert.ok(run!.hints.some((h) => h.id === 'server-error'));
  });
});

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

describe('dashboard server, report and webhook alerts', () => {
  test('server renders status, protects artifacts and supports a password', async () => {
    shop.setMode('checkout');
    const config = makeConfig([{ preset: 'woocommerce' }]);
    config.settings.dashboard.password = 's3cret';
    const sites = resolveSites(config);
    const engine = new Engine(config, sites, {}, { save: true, alert: false });
    await engine.runAll();
    const server = createServer({ config, sites, engine });
    const port = await listen(server, '127.0.0.1', 0);
    const base = `http://127.0.0.1:${port}`;
    const auth = { authorization: `Basic ${Buffer.from('admin:s3cret').toString('base64')}` };
    try {
      assert.equal((await fetch(`${base}/healthz`)).status, 200);
      assert.equal((await fetch(`${base}/`)).status, 401);
      const html = await (await fetch(`${base}/`, { headers: auth })).text();
      assert.match(html, /Failed at: Checkout/);
      const status = (await (await fetch(`${base}/api/status`, { headers: auth })).json()) as { journeys: { latest?: RunResult }[] };
      const latest = status.journeys[0]!.latest!;
      assert.equal(latest.status, 'failed');
      const png = await fetch(`${base}/artifacts/${latest.siteId}/${latest.journeyId}/${latest.id}/failure.png`, { headers: auth });
      assert.equal(png.headers.get('content-type'), 'image/png');
      const sneaky = await fetch(`${base}/artifacts/..%2F..%2F/x/y/state.png`, { headers: auth });
      assert.notEqual(sneaky.status, 200);
      assert.equal((await fetch(`${base}/api/runs/..%2F..%2Fother/x`, { headers: auth })).status, 404);
      // Cross-site pages cannot trigger checks: the custom header is required.
      const csrf = await fetch(`${base}/api/run/${latest.siteId}/${latest.journeyId}`, { method: 'POST', headers: auth });
      assert.equal(csrf.status, 403);
      const health = (await (await fetch(`${base}/healthz`)).json()) as Record<string, unknown>;
      assert.deepEqual(health, { ok: true });
      const report = await renderReport(await buildViews(sites, engine.store), config.settings, (run, f) => engine.store.artifactPath(run.siteId, run.journeyId, run.id, f)!);
      assert.match(report, /data:image\/png;base64,/);
    } finally {
      server.close();
    }
  });

  test('a page with a lazy iframe (video, map) does not stall the run', async () => {
    const page = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body><h1>Shop</h1><div style="height:5000px"></div><iframe loading="lazy" src="/frame" width="400" height="300"></iframe></body></html>');
    });
    const port = await listen(page, '127.0.0.1', 0);
    try {
      const config = normalizeConfig({
        settings: { dataDir, timeout: '4s', retries: 0 },
        sites: [{ name: 'Lazy', url: `http://127.0.0.1:${port}`, journeys: [{ name: 'Home', steps: [{ goto: '/' }, { expectText: 'Shop' }] }] }],
      });
      const t0 = Date.now();
      const [run] = await new Engine(config, resolveSites(config), {}, { save: false, alert: false }).runAll();
      assert.equal(run!.status, 'passed', JSON.stringify(run!.stages));
      assert.ok(Date.now() - t0 < 20_000, 'finished promptly');
    } finally {
      page.close();
    }
  });

  test('when the browser cannot start: no outage alert, a monitor alert after 3 tries, then "checking again"', async () => {
    const received: { event: string; title: string }[] = [];
    const hook = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(JSON.parse(body));
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-monitor-'));
    try {
      shop.setMode('none');
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0, browser: { executablePath: '/bin/false' } },
        alerts: [{ type: 'webhook', url: `http://127.0.0.1:${port}/hook` }],
        sites: [
          {
            name: 'Demo',
            url: shop.url,
            journeys: [{ name: 'A', steps: [{ goto: '/' }] }, { name: 'B', steps: [{ goto: '/shop/' }] }, { name: 'C', steps: [{ goto: '/cart/' }] }],
          },
        ],
      });
      const engine = new Engine(config, resolveSites(config));
      const runs = await engine.runAll();
      assert.ok(runs.every((r) => r.monitorError), 'every run is marked as a monitor error');
      assert.equal(engine.healthy(), false);
      assert.deepEqual(received.map((r) => r.event), ['monitor'], 'one monitor alert, no outage alerts');
      config.settings.browser.executablePath = undefined;
      await engine.runAll();
      assert.equal(engine.healthy(), true);
      assert.deepEqual(received.map((r) => r.event), ['monitor', 'monitor-recovered']);
    } finally {
      hook.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('`journeyguard run` exits 2 (not 0) when nothing could be checked', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-cli-'));
    try {
      const file = path.join(dir, 'journeyguard.yml');
      await writeFile(
        file,
        `settings:\n  browser:\n    executablePath: /bin/false\nsites:\n  - name: Demo\n    url: ${shop.url}\n    journeys:\n      - name: Home\n        steps:\n          - goto: /\n`,
      );
      const log = console.log;
      console.log = () => undefined;
      try {
        assert.equal(await main(['run', '--config', file, '--no-save']), 2);
      } finally {
        console.log = log;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('`journeyguard check --json` says that the site did not answer, apart from "could not check"', async () => {
    const log = console.log;
    const err = console.error;
    const printed: string[] = [];
    console.log = (line?: unknown) => void printed.push(String(line));
    console.error = () => undefined;
    try {
      // Port 9 on this machine: nothing listens there.
      assert.equal(await main(['check', 'http://127.0.0.1:9', '--json', '--lang', 'en']), 2);
    } finally {
      console.log = log;
      console.error = err;
    }
    const out = JSON.parse(printed.join('\n')) as { runs: unknown[]; unreachable?: { url: string; reason: string } };
    assert.deepEqual(out.runs, []);
    assert.equal(out.unreachable?.url, 'http://127.0.0.1:9');
    assert.ok(out.unreachable?.reason);
  });

  test('`journeyguard check --json` calls an address that is not one "invalid", not an outage', async () => {
    const log = console.log;
    const err = console.error;
    const printed: string[] = [];
    console.log = (line?: unknown) => void printed.push(String(line));
    console.error = () => undefined;
    try {
      assert.equal(await main(['check', 'https://:80', '--json', '--lang', 'en']), 2);
    } finally {
      console.log = log;
      console.error = err;
    }
    const out = JSON.parse(printed.join('\n')) as { runs: unknown[]; unreachable?: unknown; invalid?: { url: string; reason: string } };
    assert.deepEqual(out.runs, []);
    assert.equal(out.unreachable, undefined);
    assert.equal(out.invalid?.url, 'https://:80');
    assert.equal(out.invalid?.reason, 'this is not a valid web address');
  });

  test('with --json, stdout is one JSON document: the "report written" line goes to stderr', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-cli-'));
    const log = console.log;
    const err = console.error;
    const stdout: string[] = [];
    const stderr: string[] = [];
    console.log = (line?: unknown) => void stdout.push(String(line));
    console.error = (line?: unknown) => void stderr.push(String(line));
    try {
      const report = path.join(dir, 'report.html');
      const file = path.join(dir, 'journeyguard.yml');
      await writeFile(file, `settings:\n  dataDir: ${path.join(dir, 'data')}\nsites:\n  - name: Demo\n    url: ${shop.url}\n    journeys:\n      - name: Home\n        steps:\n          - goto: /\n`);
      assert.equal(await main(['run', '--config', file, '--no-alerts', '--json', '--report', report]), 0);
      const runs = JSON.parse(stdout.join('\n')) as { status: string }[];
      assert.equal(runs.length, 1);
      assert.equal(runs[0]!.status, 'passed');
      assert.ok(stderr.some((line) => line.includes('Report written to') && line.includes(report)), 'the note is on stderr');
      assert.match(await readFile(report, 'utf8'), /<html/i);

      // Without --json the note stays where a person reads it.
      stdout.length = 0;
      stderr.length = 0;
      assert.equal(await main(['run', '--config', file, '--no-alerts', '--report', report]), 0);
      assert.ok(stdout.some((line) => line.includes('Report written to')));
      assert.ok(!stderr.some((line) => line.includes('Report written to')));
    } finally {
      console.log = log;
      console.error = err;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('webhook alert is sent on failure and on recovery', async () => {
    const received: { event: string; failedStage?: string }[] = [];
    const hook = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(JSON.parse(body));
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const alertDir = await mkdtemp(path.join(os.tmpdir(), 'jg-alert-'));
    try {
      const config = normalizeConfig({
        settings: { dataDir: alertDir, timeout: '4s', retries: 0 },
        alerts: [{ type: 'webhook', url: `http://127.0.0.1:${port}/hook` }],
        sites: [{ name: 'Demo', url: shop.url, journeys: [{ preset: 'woocommerce' }] }],
      });
      const engine = new Engine(config, resolveSites(config));
      shop.setMode('payment');
      await engine.runAll();
      await engine.runAll(); // still failing: no second alert
      shop.setMode('none');
      await engine.runAll();
      assert.deepEqual(received.map((r) => r.event), ['failure', 'recovery']);
      assert.equal(received[0]!.failedStage, 'Payment');
    } finally {
      hook.close();
      await rm(alertDir, { recursive: true, force: true });
    }
  });

  test('a journey that stays "not tested" for over a day is reported once', async () => {
    const received: { event: string; title: string }[] = [];
    const hook = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(JSON.parse(body));
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const alertDir = await mkdtemp(path.join(os.tmpdir(), 'jg-untested-'));
    try {
      const config = normalizeConfig({
        settings: { dataDir: alertDir, timeout: '4s', retries: 0 },
        alerts: [{ type: 'webhook', url: `http://127.0.0.1:${port}/hook` }],
        sites: [{ name: 'Demo', url: shop.url, journeys: [{ preset: 'website', options: { ssl: false } }] }],
      });
      const engine = new Engine(config, resolveSites(config));
      shop.setMode('firewall');
      await engine.runAll(); // blocked, but only for a moment: nothing to report
      assert.equal(received.length, 0);
      // Pretend the block started two days ago.
      const state = await engine.store.readState();
      for (const k of Object.keys(state)) state[k]!.untestedSince = new Date(Date.now() - 2 * 86_400_000).toISOString();
      await engine.store.writeState(state);
      await engine.runAll();
      await engine.runAll(); // already told: no repeat
      assert.deepEqual(received.map((r) => r.event), ['untested']);
      assert.match(received[0]!.title, /could not be tested/);
    } finally {
      shop.setMode('none');
      hook.close();
      await rm(alertDir, { recursive: true, force: true });
    }
  });
});

describe('WooCommerce shops that require login before checkout', () => {
  // The shapes a guest can meet: the classic login form in place of the checkout form, one bare
  // sentence (in Greek), and the block checkout's prompt that appears after the page has loaded.
  const required: [string, BreakMode, Record<string, unknown>][] = [
    ['classic, login form shown', 'login-required', {}],
    ['classic, bare sentence in Greek', 'none', { checkoutPath: '/login-checkout/required-bare/' }],
    ['classic, settings hidden by a script optimiser', 'none', { checkoutPath: '/login-checkout/required-no-params/' }],
    ['block checkout, prompt in Greek', 'none', { checkoutPath: '/login-checkout/required-blocks/' }],
    ['classic, host shows a PHP warning as HTML', 'none', { checkoutPath: '/login-checkout/required-warning/' }],
    ['classic, host shows a PHP warning as plain text', 'none', { checkoutPath: '/login-checkout/required-warning-plain/' }],
    ['classic, a script printed after the closing html tag', 'none', { checkoutPath: '/login-checkout/required-script-after-html/' }],
  ];
  for (const [shape, mode, options] of required) {
    test(`login required (${shape}) is "not tested" with a hint, at once, and never failed`, async () => {
      const [run] = await runWith(mode, [{ preset: 'woocommerce', options }], { retries: 1 });
      assert.equal(run!.status, 'warning', JSON.stringify(run!.stages, null, 2));
      assert.equal(run!.failedStage, undefined);
      assert.equal(run!.inconclusive, true);
      assert.deepEqual(stageStatus(run!), {
        Website: 'passed',
        Products: 'passed',
        'Add to cart': 'passed',
        Checkout: 'not_tested',
        Payment: 'not_tested',
        'Place order': 'not_tested',
      });
      assert.match(stageReason(run!, 'Checkout'), /requires customers to log in before checkout/);
      assert.ok(run!.hints.some((h) => h.id === 'login-required'), JSON.stringify(run!.hints));
      assert.ok(!run!.hints.some((h) => h.id === 'layout-changed'));
      assert.equal(run!.info.loginRequired, true);
      // No waiting out the 4 s step timeout, and no second attempt.
      assert.equal(run!.attempts, 1);
      const checkout = run!.stages.find((s) => s.name === 'Checkout')!;
      assert.ok(checkout.durationMs < 2_500, `checkout stage took ${checkout.durationMs} ms`);
      assert.equal(shop.orders(), 0);
    });
  }

  for (const shape of ['offered', 'offered-blocks']) {
    test(`a checkout that only offers a login (${shape}) is still tested in full`, async () => {
      const [run] = await runWith('none', [{ preset: 'woocommerce', options: { checkoutPath: `/login-checkout/${shape}/` } }]);
      assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
      assert.equal(stageStatus(run!).Checkout, 'passed');
      assert.equal(stageStatus(run!).Payment, 'passed');
      assert.equal(run!.info.paymentMethods, 'Credit / debit card, Cash on delivery');
      assert.equal(run!.info.loginRequired, undefined);
    });
  }

  // "Guest checkout: no" is also what a shop says that creates the account at checkout, where guests
  // do get the form: on such a shop a missing form is an outage, never "log in first".
  // The same holds when the host shows PHP warnings: a warning is text in the checkout area, but it
  // is not WooCommerce's "log in first" sentence.
  const broken = [
    'no-form',
    'wiped',
    'wiped-no-params',
    'acct-no-form',
    'acct-cart-error',
    'acct-no-form-warning',
    'acct-no-form-warning-plain',
    'no-form-warning-no-params',
    'no-form-warning-plain-no-params',
    'acct-no-form-stray-text',
  ];
  // An uncaught PHP error as plain text below a long header, on a page that was cut off and on one
  // that an output handler closed all the same: a stack trace is never the "log in first" sentence.
  const fatal = ['acct-fatal-plain-cut-off', 'acct-fatal-plain'];
  // The server stopped while it was building the page and its last output is plain text where the
  // form belongs: in the browser that is the shape of the bare "log in first" sentence.
  const cutOff = ['acct-cut-off-text', 'cut-off-text-no-params'];
  for (const shape of [...broken, ...fatal, ...cutOff]) {
    test(`a checkout page with neither a form nor a login requirement (${shape}) still fails`, async () => {
      const [run] = await runWith('none', [{ preset: 'woocommerce', options: { checkoutPath: `/login-checkout/${shape}/` } }], { timeout: '2s' });
      assert.equal(run!.status, 'failed', JSON.stringify(run!.stages, null, 2));
      assert.equal(run!.failedStage, 'Checkout');
      assert.notEqual(run!.inconclusive, true);
      assert.match(run!.stages.find((s) => s.name === 'Checkout')!.error!, cutOff.includes(shape) ? /cut off where the checkout form belongs/ : fatal.includes(shape) ? /Page shows an error: PHP fatal error/ : /Element not visible/);
      assert.equal(run!.info.loginRequired, undefined);
      assert.ok(!run!.hints.some((h) => h.id === 'login-required'));
    });
  }

  test('the cut-off pages have no closing html tag, and the login pages have one', async () => {
    const body = async (shape: string) => (await fetch(`${shop.url}/login-checkout/${shape}/`, { headers: { cookie: 'demo_cart=1' } })).text();
    for (const shape of [...cutOff, 'acct-fatal-plain-cut-off']) assert.doesNotMatch(await body(shape), /<\/html>/i, shape);
    for (const shape of ['required-bare', 'required-no-params', 'required-warning-plain', 'acct-fatal-plain']) assert.match(await body(shape), /<\/html>\s*$/, shape);
    assert.match(await body('required-script-after-html'), /<\/html>\s*<script>[^<]+<\/script>\s*$/, 'the tag is there, but not at the end');
  });

  test('a login form on a page that crashed is a failure, not "log in first"', async () => {
    const [run] = await runWith('none', [{ preset: 'woocommerce', options: { checkoutPath: '/login-checkout/required-crash/' } }], { timeout: '2s' });
    assert.equal(run!.status, 'failed', JSON.stringify(run!.stages, null, 2));
    assert.equal(run!.failedStage, 'Checkout');
    assert.match(run!.stages.find((s) => s.name === 'Checkout')!.error!, /Page shows an error/);
    assert.equal(run!.info.loginRequired, undefined);
  });

  /** A webhook that records what the owner is sent, and an engine that alerts through it. */
  async function withAlerts(body: (engine: Engine, received: { event: string; title: string; text?: string }[]) => Promise<void>): Promise<void> {
    const received: { event: string; title: string; text?: string }[] = [];
    const hook = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        received.push(JSON.parse(data));
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const alertDir = await mkdtemp(path.join(os.tmpdir(), 'jg-login-'));
    try {
      const config = normalizeConfig({
        settings: { dataDir: alertDir, timeout: '2s', retries: 0 },
        alerts: [{ type: 'webhook', url: `http://127.0.0.1:${port}/hook` }],
        sites: [{ name: 'Demo', url: shop.url, journeys: [{ preset: 'woocommerce' }] }],
      });
      await body(new Engine(config, resolveSites(config)), received);
    } finally {
      shop.setMode('none');
      hook.close();
      await rm(alertDir, { recursive: true, force: true });
    }
  }
  const aDayLater = async (engine: Engine) => {
    const state = await engine.store.readState();
    for (const k of Object.keys(state)) state[k]!.untestedSince = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await engine.store.writeState(state);
  };

  test('every outage of a login-required shop is alerted, and so is every recovery', async () => {
    await withAlerts(async (engine, received) => {
      shop.setMode('login-required');
      await engine.runAll();
      for (const round of [1, 2]) {
        shop.setMode('add-to-cart');
        await engine.runAll();
        await engine.runAll(); // still broken: no repeat
        shop.setMode('login-required');
        const [back] = await engine.runAll();
        assert.equal(back!.inconclusive, true, `round ${round}`);
        await engine.runAll();
      }
      assert.deepEqual(received.map((r) => r.event), ['failure', 'recovery', 'failure', 'recovery']);
      assert.match(received[1]!.title, /working again/);
      assert.match(received[1]!.text!, /Checkout: Not tested/, 'the recovery says how far the check got');
      const state = Object.values(await engine.store.readState())[0]!;
      assert.equal(state.alerted, 'recovery');
      assert.equal(state.failedStage, undefined);
    });
  });

  test('a login shop whose checkout page fails twice: alert, the login is back, alert, the login is back', async () => {
    await withAlerts(async (engine, received) => {
      const events = () => received.map((r) => r.event);
      shop.setMode('login-required');
      await engine.runAll();
      await engine.runAll();
      for (const round of [1, 2]) {
        shop.setMode('checkout');
        const [broken] = await engine.runAll();
        assert.equal(broken!.failedStage, 'Checkout', `round ${round}`);
        await engine.runAll(); // still broken: no repeat
        shop.setMode('login-required');
        const [back] = await engine.runAll();
        assert.equal(back!.info.loginRequired, true, `round ${round}`);
        await engine.runAll();
      }
      assert.deepEqual(events(), ['failure', 'recovery', 'failure', 'recovery']);
      for (const closing of [received[1]!, received[3]!]) {
        assert.match(closing.title, /the checkout page loads again and asks customers to log in/);
        assert.doesNotMatch(`${closing.title}\n${closing.text}`, /working again/, 'nobody looked behind the login');
        assert.match(closing.text!, /Checkout: Not tested/, 'the message says how far the check got');
        assert.match(closing.text!, /JourneyGuard cannot test beyond the login\./);
      }
      // Never the login notice: this shop has asked for a login since its first check. One reminder.
      await aDayLater(engine);
      await engine.runAll();
      await engine.runAll();
      assert.deepEqual(events().slice(4), ['untested']);
    });
  });

  test('a testable shop that fails at checkout and is then switched to login only: alert, a login notice that closes it, the next outage is alerted and closed by the login coming back, one reminder a day later', async () => {
    await withAlerts(async (engine, received) => {
      const events = () => received.map((r) => r.event);
      const state = async () => Object.values(await engine.store.readState())[0]!;
      shop.setMode('none');
      const [fine] = await engine.runAll();
      assert.equal(fine!.status, 'passed');
      shop.setMode('checkout');
      await engine.runAll();
      shop.setMode('login-required');
      await engine.runAll();
      await engine.runAll(); // told once
      assert.deepEqual(events(), ['failure', 'login-started']);
      assert.match(received[1]!.title, /the checkout can no longer be tested/);
      assert.match(received[1]!.text!, /can no longer be confirmed as fixed/);
      assert.match(received[1]!.text!, /Either you switched guest checkout off yourself: then nothing is wrong, .* Or you did not: then the checkout page may be broken/);
      assert.doesNotMatch(received[1]!.text!, /Until the last check|could reach|Nothing is broken/, 'the last checkout test failed: no claim that a guest got through');
      const closed = await state();
      assert.deepEqual([closed.alerted, closed.failedStage, closed.failingSince, closed.loginStage], [undefined, undefined, undefined, 'Checkout']);
      // The alert is closed, so the next outage is news, and its end is too.
      shop.setMode('checkout');
      await engine.runAll();
      shop.setMode('login-required');
      await engine.runAll();
      assert.deepEqual(events(), ['failure', 'login-started', 'failure', 'recovery']);
      assert.match(received[3]!.title, /the checkout page loads again and asks customers to log in/);
      assert.doesNotMatch(received[3]!.title, /working again/);
      // The login reminder still follows, once, a day later.
      await aDayLater(engine);
      await engine.runAll();
      await engine.runAll();
      assert.deepEqual(events().slice(4), ['untested']);
      assert.match(received[4]!.title, /only checked up to the checkout login/);
    });
  });

  test('a failure, days of firewall with the reminder, then a full pass: alert, reminder, one working again', async () => {
    await withAlerts(async (engine, received) => {
      const events = () => received.map((r) => r.event);
      const state = async () => Object.values(await engine.store.readState())[0]!;
      shop.setMode('checkout');
      await engine.runAll();
      const opened = await state();
      shop.setMode('firewall');
      const [blocked] = await engine.runAll();
      assert.equal(blocked!.inconclusive, true);
      await aDayLater(engine);
      await engine.runAll();
      await engine.runAll();
      assert.deepEqual(events(), ['failure', 'untested']);
      const waiting = await state();
      assert.deepEqual([waiting.alerted, waiting.failedStage, waiting.failingSince], ['failure', 'Checkout', opened.failingSince], 'the reminder leaves the alert as it was');
      shop.setMode('none');
      await engine.runAll();
      await engine.runAll();
      assert.deepEqual(events(), ['failure', 'untested', 'recovery']);
      assert.equal((await state()).failedStage, undefined);
    });
  });

  test('an outage that moves to an earlier stage and back: one alert, and no "working again" until the first fault is seen fixed', async () => {
    await withAlerts(async (engine, received) => {
      const stage = async () => Object.values(await engine.store.readState())[0]!.failedStage;
      shop.setMode('payment');
      await engine.runAll();
      assert.equal(await stage(), 'Payment');
      shop.setMode('down');
      const [down] = await engine.runAll();
      assert.equal(down!.failedStage, 'Website');
      assert.equal(await stage(), 'Payment', 'the fault that was alerted is still the one to see fixed');
      // The site is back, but this run cannot check the payment: that proves nothing about it.
      shop.setMode('free-order');
      const [stopped] = await engine.runAll();
      assert.deepEqual([stopped!.inconclusive, stageStatus(stopped!).Website, stageStatus(stopped!).Payment], [true, 'passed', 'not_tested']);
      shop.setMode('payment');
      await engine.runAll();
      shop.setMode('add-to-cart');
      await engine.runAll();
      assert.equal(await stage(), 'Payment');
      assert.deepEqual(received.map((r) => r.event), ['failure'], 'one outage, one alert, no "working again" yet');
      shop.setMode('none');
      await engine.runAll();
      assert.deepEqual(received.map((r) => r.event), ['failure', 'recovery']);
      assert.equal(await stage(), undefined);
    });
  });

  test('its owner never gets a "broken" alert: one plain reminder after a day, nothing else', async () => {
    await withAlerts(async (engine, received) => {
      shop.setMode('login-required');
      await engine.runAll();
      await engine.runAll();
      assert.equal(received.length, 0, 'the first day is silent');
      await aDayLater(engine);
      await engine.runAll();
      await engine.runAll(); // already told: no repeat
      assert.deepEqual(received.map((r) => r.event), ['untested']);
      assert.match(received[0]!.title, /only checked up to the checkout login/);
      assert.match(received[0]!.text!, /Checked on every run: the website, the products and the cart/);
      assert.doesNotMatch(received[0]!.text!, /Nothing is broken/);
      assert.doesNotMatch(received[0]!.text!, /could not be tested for a while|Let the monitor through|failed/i);
      // The owner opens the checkout to guests again: checked in full, and still no alert of any kind.
      shop.setMode('none');
      const [open] = await engine.runAll();
      assert.equal(open!.status, 'passed');
      assert.equal(received.length, 1);
    });
  });
});

// The rule table of src/alerts/index.ts, one rule per test. The runs are made by hand and handed to
// the engine, so a sequence of days takes milliseconds. A step is "pass", "login" (stopped at the
// login requirement of the checkout), "fail:<stage>", "blocked:<stage>" (a firewall or CAPTCHA
// there), "+2d" (two days go by), or "hook:down" / "hook:up" (the alert channel refuses / accepts).
describe('journey alerts follow one rule table', () => {
  const STAGES = ['Website', 'Products', 'Cart', 'Checkout', 'Payment'];
  const STAGES_EL = ['Ιστοσελίδα', 'Προϊόντα', 'Καλάθι', 'Ταμείο', 'Πληρωμή'];
  type Sent = { event: string; title: string; text: string };
  interface Table {
    /**
     * Plays the steps; for each run, the events that were sent ("-" for none, "a+b" for two). A step is
     * pass, login, fail:Stage or blocked:Stage, +Nd for time going by, hook:down / hook:up for the
     * channel. "~Stage" after a run makes that stage slow: it passes with a warning. The closing
     * message of a login shop is a "recovery" event with its own wording: it is shown as "login-back".
     */
    play: (steps: string) => Promise<string[]>;
    sent: Sent[];
    state: () => Promise<JourneyState | undefined>;
    /** Starts a new journey history, optionally from a stored state. */
    reset: (state?: object) => Promise<void>;
    /** Changes the report language, as an owner who edits `language` does. Greek runs carry Greek stage names. */
    language: (lang: 'en' | 'el' | 'es') => void;
  }
  const LOGIN_BACK = /loads again and asks customers to log in|φορτώνει ξανά και ζητά από τους πελάτες να συνδεθούν|vuelve a cargarse y pide a los clientes que inicien sesión/;
  const LOGIN_REMINDER = /only checked up to the checkout login/;
  const DAY = 86_400_000;

  async function withTable(body: (t: Table) => Promise<void>): Promise<void> {
    const sent: Sent[] = [];
    let down = false;
    const hook = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        if (down) res.statusCode = 503;
        else sent.push(JSON.parse(data));
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-table-'));
    try {
      const config = normalizeConfig({
        settings: { dataDir: dir },
        alerts: [{ type: 'webhook', url: `http://127.0.0.1:${port}/hook` }],
        sites: [{ name: 'Demo', url: 'http://127.0.0.1:9/', journeys: [{ preset: 'woocommerce', interval: '15m' }] }],
      });
      const sites = resolveSites(config);
      const site = sites[0]!;
      const journey = site.journeys[0]!;
      const engine = new Engine(config, sites);
      const key = stateKey(site.id, journey.id);
      const record = (run: RunResult) => (engine as unknown as { record: (s: typeof site, j: typeof journey, r: RunResult) => Promise<void> }).record(site, journey, run);
      let clock = Date.parse('2026-03-01T08:00:00Z');
      let n = 0;
      let names = STAGES;
      const makeRun = (step: string): RunResult => {
        const [shape, slow] = step.split('~') as [string, string | undefined];
        assert.ok(slow === undefined || STAGES.includes(slow), `unknown stage in "${step}"`);
        const [what, at] = shape === 'login' ? ['login', 'Checkout'] : shape.split(':');
        const stop = at ? STAGES.indexOf(at) : STAGES.length;
        assert.ok(['pass', 'login', 'fail', 'blocked'].includes(what!) && stop >= 0, `unknown step "${shape}"`);
        const reason = what === 'login' ? 'The shop requires customers to log in before checkout, so the guest check stops here.' : 'A firewall stopped the check.';
        return {
          id: `run-${String(++n).padStart(5, '0')}`,
          siteId: site.id,
          siteName: site.name,
          siteUrl: site.url,
          journeyId: journey.id,
          journeyName: journey.name,
          status: what === 'fail' ? 'failed' : what === 'pass' && !slow ? 'passed' : 'warning',
          inconclusive: what === 'login' || what === 'blocked' ? true : undefined,
          failedStage: what === 'fail' ? names[stop] : undefined,
          startedAt: new Date(clock).toISOString(),
          durationMs: 1000,
          attempts: 1,
          stages: names.map((name, i) =>
            i < stop
              ? { name, status: STAGES[i] === slow ? ('warning' as const) : ('passed' as const), durationMs: 1, steps: [] }
              : i === stop && what === 'fail'
                ? { name, status: 'failed' as const, durationMs: 1, steps: [], error: `HTTP 500 on ${site.url}` }
                : { name, status: 'not_tested' as const, durationMs: 1, steps: [], reason: i === stop ? reason : undefined },
          ),
          hints: what === 'login' ? [{ id: 'login-required', severity: 'info', title: 'The shop requires login before checkout', detail: 'This is how the shop is set up.' }] : [],
          info: what === 'login' ? { loginRequired: true } : {},
        };
      };
      await body({
        sent,
        state: async () => (await engine.store.readState())[key],
        reset: async (state) => engine.store.writeState(state ? { [key]: state as JourneyState } : {}),
        language: (lang) => {
          config.settings.language = lang;
          names = lang === 'el' ? STAGES_EL : STAGES;
        },
        play: async (steps) => {
          const out: string[] = [];
          for (const step of steps.split(/,\s*/)) {
            const days = /^\+(\d+)d$/.exec(step);
            if (days) clock += Number(days[1]) * 86_400_000;
            else if (step.startsWith('hook:')) down = step === 'hook:down';
            else {
              clock += 15 * 60_000;
              const before = sent.length;
              await record(makeRun(step));
              out.push(sent.slice(before).map((m) => (m.event === 'recovery' && LOGIN_BACK.test(m.title) ? 'login-back' : m.event)).join('+') || '-');
            }
          }
          return out;
        },
      });
    } finally {
      hook.close();
      await rm(dir, { recursive: true, force: true });
    }
  }
  const CLOSES = /can no longer be confirmed as fixed/;

  test('R1: fail:Checkout -> failure alert, now open; closed by pass; fail:Checkout -> failure alert again', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Checkout'), ['failure']);
      const s = (await t.state())!;
      assert.deepEqual([s.alerted, s.failedStage], ['failure', 'Checkout']);
      assert.deepEqual(await t.play('pass, fail:Checkout'), ['recovery', 'failure']);
    });
  });

  test('R2: fail:Payment, fail:Payment, fail:Website, fail:Products -> one alert, and Payment stays the stage to see fixed', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Payment, fail:Payment, fail:Website, fail:Products'), ['failure', '-', '-', '-']);
      assert.equal((await t.state())!.failedStage, 'Payment');
      // Also after a reminder: there is no second alert for another stage while one is open.
      assert.deepEqual(await t.play('blocked:Website, +2d, blocked:Website, fail:Products, fail:Payment, fail:Checkout'), ['-', 'untested', '-', '-', '-']);
      assert.equal((await t.state())!.failedStage, 'Payment');
      // A later stage that fails becomes the one to see fixed.
      await t.reset();
      assert.deepEqual(await t.play('fail:Cart, fail:Payment, blocked:Payment'), ['failure', '-', '-']);
      assert.equal((await t.state())!.failedStage, 'Payment');
    });
  });

  test('R3: fail:Checkout, pass, pass -> one "working again", closed', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Checkout, +1d, pass, pass'), ['failure', 'recovery', '-']);
      assert.match(t.sent[1]!.title, /working again/);
      assert.match(t.sent[1]!.text, /Downtime: 24/, 'the downtime is in the message');
      const s = (await t.state())!;
      assert.deepEqual([s.alerted, s.failedStage, s.failingSince], ['recovery', undefined, undefined]);
    });
  });

  test('R4: fail:Products, blocked:Products, blocked:Checkout -> "working again" only when Products was seen passing', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Products, blocked:Products, blocked:Website, blocked:Checkout, blocked:Checkout'), ['failure', '-', '-', 'recovery', '-']);
      assert.equal((await t.state())!.failedStage, undefined);
    });
  });

  test('R5: login, fail:Checkout, login -> the login is back; fail:Checkout, login -> alert and the login is back again', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login, login, fail:Checkout, fail:Checkout, login, login'), ['-', '-', 'failure', '-', 'login-back', '-']);
      assert.deepEqual(await t.play('fail:Checkout, login, fail:Website, fail:Checkout, login'), ['failure', 'login-back', 'failure', '-', 'login-back']);
      assert.ok(!t.sent.some((m) => m.event === 'login-started'), 'this shop has always asked for a login: never the notice');
      assert.equal((await t.state())!.loginStage, 'Checkout');
      // Only the login itself is this shop's healthy result: a firewall at the checkout proves nothing.
      assert.deepEqual(await t.play('fail:Checkout, blocked:Checkout, blocked:Website, login'), ['failure', '-', '-', 'login-back']);
      // A fault before the checkout that is seen fixed is "working again", on a login shop as on any other (R4).
      assert.deepEqual(await t.play('fail:Products, login'), ['failure', 'recovery']);
    });
  });

  test('R6: pass, login, login -> the login notice once; pass, fail:Checkout, login -> the notice closes the alert, no "working again"', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('pass, login, login'), ['-', 'login-started', '-']);
      assert.doesNotMatch(t.sent[0]!.text, CLOSES);
      assert.equal((await t.state())!.loginStage, 'Checkout');
      // Open to guests again, broken, then login only: the notice closes the alert and says so.
      assert.deepEqual(await t.play('pass, fail:Checkout, login, login, pass'), ['-', 'failure', 'login-started', '-', '-']);
      assert.match(t.sent[2]!.text, CLOSES);
      assert.doesNotMatch(t.sent[2]!.text, /Until the last check|could reach/);
      // Closed means closed: the next failure is alerted.
      assert.deepEqual(await t.play('fail:Payment, login, fail:Checkout, login'), ['failure', 'login-started', 'failure', 'login-back']);
      // An alert about a stage before the login was seen fixed: it gets its "working again", and the notice closes nothing.
      await t.reset();
      assert.deepEqual(await t.play('pass, fail:Products, login, login'), ['-', 'failure', 'recovery+login-started', '-']);
      assert.doesNotMatch(t.sent.at(-1)!.text, CLOSES);
    });
  });

  test('R7: fail:Payment, blocked:Checkout, +2d, blocked:Checkout -> the reminder, and the alert stays open, untouched', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Payment, blocked:Checkout'), ['failure', '-']);
      const before = (await t.state())!;
      assert.deepEqual(await t.play('+2d, blocked:Checkout, blocked:Checkout, blocked:Website'), ['untested', '-', '-']);
      const after = (await t.state())!;
      assert.deepEqual([after.alerted, after.failedStage, after.failingSince], ['failure', 'Payment', before.failingSince]);
      assert.deepEqual(await t.play('fail:Payment, blocked:Payment, pass, fail:Payment'), ['-', '-', 'recovery', 'failure']);
    });
  });

  test('R8: login, +2d, login -> one reminder; fail:Products, login, +2d, login -> not again in the same period of login requirement', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login, login, +2d, login, login'), ['-', '-', 'untested', '-']);
      assert.match(t.sent[0]!.title, /only checked up to the checkout login/);
      assert.doesNotMatch(t.sent[0]!.text, /Nothing is broken/);
      assert.match(t.sent[0]!.text, /Checked on every run: the website, the products and the cart\. Not checked: the checkout form and the payment methods/);
      assert.match(t.sent[0]!.text, /If your shop does not require a login before checkout, open the checkout page/);
      assert.deepEqual(await t.play('fail:Products, login, +2d, login, login, +9d, login'), ['failure', 'recovery', '-', '-', '-']);
      // The period ends when a guest gets through; the next one starts with the notice, and has its own reminder.
      assert.deepEqual(await t.play('pass, login, +2d, login, login'), ['-', 'login-started', 'untested', '-']);
      // A firewall is another matter and has its own reminder.
      assert.deepEqual(await t.play('pass, blocked:Website, +2d, blocked:Website, blocked:Website'), ['-', '-', 'untested', '-']);
      assert.match(t.sent.at(-1)!.title, /could not be tested for a while/);
    });
  });

  test('R8: login, +1d, login -> the login reminder; blocked:Website, +2d, blocked:Website -> the ordinary reminder, once; login -> the stretch is over; blocked:Website, +2d, blocked:Website -> the ordinary reminder once more', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login, +1d, login'), ['-', 'untested']);
      assert.match(t.sent[0]!.title, LOGIN_REMINDER);
      // The firewall starts a stretch of its own: it is counted from the last run that reached the login, not from the first login.
      assert.deepEqual(await t.play('login, blocked:Website, blocked:Website, +2d, blocked:Website, blocked:Website, +5d, blocked:Website'), ['-', '-', '-', 'untested', '-', '-']);
      assert.match(t.sent[1]!.title, /could not be tested for a while/);
      assert.match(t.sent[1]!.text, /A firewall stopped the check/);
      // The checks reach the login again: the stretch is over, and the login reminder is not sent a second time.
      assert.deepEqual(await t.play('login, +2d, login'), ['-', '-']);
      assert.deepEqual(await t.play('blocked:Website, blocked:Checkout, +2d, blocked:Website, blocked:Website'), ['-', '-', 'untested', '-']);
      assert.match(t.sent[2]!.title, /could not be tested for a while/);
      const s = (await t.state())!;
      assert.deepEqual([s.loginStage, s.loginReminded, s.alerted], ['Checkout', true, undefined], 'still a login shop, and no alert was opened');
      // The other order: the firewall first, then the login. Each has its reminder.
      await t.reset();
      assert.deepEqual(await t.play('blocked:Website, +2d, blocked:Website, login, login, blocked:Website, +2d, blocked:Website'), ['-', 'untested', 'untested', '-', '-', 'untested']);
      assert.deepEqual(t.sent.slice(3).map((m) => LOGIN_REMINDER.test(m.title)), [false, true, false]);
    });
  });

  test('in 300 random sequences, with slow stages, every failure alert is closed by exactly one message, none is sent twice, and each message, reminders included, is the one the table gives', async () => {
    let seed = 20261220;
    const pick = <T>(list: T[]): T => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return list[(seed >> 8) % list.length]!;
    };
    const steps = ['pass', 'login', 'login', 'fail:Website', 'fail:Products', 'fail:Checkout', 'fail:Payment', 'blocked:Website', 'blocked:Checkout', 'blocked:Payment', '+2d'];
    const slow = ['', '', '', '~Website', '~Products', '~Cart', '~Checkout'];
    const CHECKOUT = STAGES.indexOf('Checkout');
    const seen = new Set<string>();
    await withTable(async (t) => {
      for (let i = 0; i < 300; i++) {
        await t.reset();
        // The model: the rule table, written down a second time.
        let open = false;
        let toFix = -1; // the furthest stage that failed while the alert has been open
        let loginShop = false; // the mark
        let guestBought = false; // a guest got through the checkout since the journey was last marked
        let time = 0; // only differences count
        let untestedSince: number | undefined; // since when every run has been "not tested"
        let loginAt: number | undefined; // the last of those runs that reached the login
        let loginReminded = false; // R8, once for as long as the shop asks for a login
        let reminded = false; // R8, once per stretch of runs stopped anywhere else
        const trail: string[] = [];
        for (let j = 0; j < 14; j++) {
          let step = pick(steps);
          if (!step.startsWith('+')) step += pick(slow);
          const from = t.sent.length;
          const [events] = await t.play(step);
          trail.push(`${step} -> ${events ?? ''}`);
          if (events === undefined) {
            time += 2 * DAY; // "+2d"
            continue;
          }
          time += 15 * 60_000;
          const where = trail.join(' | ');
          const shape = step.split('~')[0]!;
          const [what, at] = shape.split(':');
          // The first stage that did not work in this run. A slow stage works, so the model never looks at "~".
          const reached = what === 'pass' ? STAGES.length : what === 'login' ? CHECKOUT : STAGES.indexOf(at!);
          const expected: string[] = [];
          if (reached > CHECKOUT) {
            guestBought = true;
            loginShop = false; // only a guest who gets through the checkout clears the mark
            loginReminded = false;
          }
          if (what === 'fail') {
            if (!open) expected.push('failure'); // R1; R2 otherwise
            toFix = open ? Math.max(toFix, reached) : reached;
            open = true;
          } else {
            if (open && (what === 'pass' || toFix < reached)) {
              expected.push('recovery'); // R3, R4
              open = false;
            }
            if (what === 'login') {
              if (!loginShop && guestBought) {
                expected.push(open ? 'login-started closes' : 'login-started'); // R6, with proof only
                guestBought = false;
                untestedSince = time; // the day until the login reminder counts from the notice
              } else if (open) {
                expected.push('login-back'); // R5, also where no guest was ever seen to buy
              }
              open = false;
              loginShop = true;
            }
          }
          // R8: a run that tested everything or failed ends every "not tested" stretch.
          if (what === 'pass' || what === 'fail') {
            untestedSince = loginAt = undefined;
            reminded = false;
          } else {
            untestedSince ??= time;
            if (what === 'login') {
              loginAt = time; // reaching the login ends a stretch of runs stopped before it
              reminded = false;
              if (!loginReminded && time - untestedSince >= DAY) {
                expected.push('login-reminder');
                loginReminded = true;
              }
            } else if (!reminded && time - (loginAt ?? untestedSince) >= DAY) {
              expected.push('untested');
              reminded = true;
            }
          }
          const names = t.sent.slice(from).map((m) =>
            m.event === 'login-started' && CLOSES.test(m.text)
              ? 'login-started closes'
              : m.event === 'recovery' && LOGIN_BACK.test(m.title)
                ? 'login-back'
                : m.event === 'untested' && LOGIN_REMINDER.test(m.title)
                  ? 'login-reminder'
                  : m.event,
          );
          assert.deepEqual(names, expected, where);
          for (const name of names) seen.add(name);
          const now = (await t.state())!;
          assert.equal(now.alerted === 'failure', open, `stored state and sent messages disagree: ${where}`);
          if (open) assert.equal(now.failedStage, STAGES[toFix], where);
          assert.equal(now.loginStage, loginShop ? 'Checkout' : undefined, where);
          assert.equal(now.guestPassed!.includes('Checkout'), guestBought, where);
          assert.equal(now.loginReminded === true, loginReminded, where);
        }
      }
    });
    assert.deepEqual([...seen].sort(), ['failure', 'login-back', 'login-reminder', 'login-started', 'login-started closes', 'recovery', 'untested'], 'the sequences reached every kind of message');
  });

  test('login~Website, fail:Checkout~Website, login~Website -> alert, the login is back; fail:Products, blocked:Checkout~Products -> "working again"; fail:Checkout, pass~Cart -> "working again"', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login~Website, fail:Checkout~Website, login~Website'), ['-', 'failure', 'login-back']);
      assert.deepEqual(await t.play('fail:Products, blocked:Checkout~Products'), ['failure', 'recovery']);
      // A full run with a warning tested every stage: it closes the alert, clears the mark and counts as a guest who could buy.
      assert.deepEqual(await t.play('fail:Checkout, pass~Cart'), ['failure', 'recovery']);
      assert.match(t.sent.at(-1)!.title, /working again/);
      const s = (await t.state())!;
      assert.deepEqual([s.status, s.alerted, s.loginStage, s.guestPassed], ['warning', 'recovery', undefined, STAGES]);
      assert.deepEqual(await t.play('login~Website'), ['login-started']);
      // A slow checkout a guest got through clears the mark as well.
      assert.deepEqual(await t.play('fail:Payment~Checkout'), ['failure']);
      assert.equal((await t.state())!.loginStage, undefined);
    });
  });

  test('login~Website, fail:Checkout~Website, login~Website, login~Website, fail:Checkout~Website, fail:Website, login~Website -> alert, the login is back, alert, nothing for the site going down, the login is back', async () => {
    await withTable(async (t) => {
      // A login shop whose homepage is slow on every check: its checkout fails, comes back, fails again, then the whole site goes down and comes back.
      assert.deepEqual(await t.play('login~Website, fail:Checkout~Website, login~Website, login~Website, fail:Checkout~Website, fail:Website, login~Website'), ['-', 'failure', 'login-back', '-', 'failure', '-', 'login-back']);
      const s = (await t.state())!;
      assert.deepEqual([s.alerted, s.failedStage, s.loginStage], ['recovery', undefined, 'Checkout']);
      assert.ok(!t.sent.some((m) => m.event === 'login-started'));
    });
  });

  test('login, fail:Checkout, login -> the failed checkout keeps the login mark; fail:Payment -> a guest got through the checkout, the mark is cleared', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login, fail:Checkout'), ['-', 'failure']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
      assert.deepEqual(await t.play('fail:Checkout, blocked:Checkout, fail:Website, login'), ['-', '-', '-', 'login-back']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
      assert.deepEqual(await t.play('fail:Payment'), ['failure']);
      assert.equal((await t.state())!.loginStage, undefined);
      // From here it is a shop a guest could buy from: the next login stop is the notice, not the login coming back.
      assert.deepEqual(await t.play('login'), ['login-started']);
    });
  });

  test('login, fail:Checkout, login -> "the checkout page loads again and asks customers to log in", never "working again", "is back" or "as before" (en, el, es)', async () => {
    const says = {
      en: [/«.+»: the checkout page loads again and asks customers to log in$/, /JourneyGuard cannot test beyond the login\./, /working again|is back|as before/],
      el: [/η σελίδα του ταμείου φορτώνει ξανά και ζητά από τους πελάτες να συνδεθούν$/, /Το JourneyGuard δεν μπορεί να ελέγξει πέρα από τη σύνδεση\./, /λειτουργεί ξανά|επανήλθε|όπως πριν/],
      es: [/la página del proceso de compra vuelve a cargarse y pide a los clientes que inicien sesión$/, /JourneyGuard no puede comprobar más allá del inicio de sesión\./, /vuelve a funcionar|ha vuelto|como antes/],
    };
    await withTable(async (t) => {
      for (const lang of ['en', 'el', 'es'] as const) {
        await t.reset();
        t.language(lang);
        assert.deepEqual(await t.play('login, fail:Checkout, +1d, login'), ['-', 'failure', 'login-back'], lang);
        const msg = t.sent.at(-1)!;
        assert.equal(msg.event, 'recovery', 'for a webhook it is the event that closes the failure');
        assert.match(msg.title, says[lang][0]!, lang);
        assert.match(msg.text, says[lang][1]!, lang);
        assert.doesNotMatch(`${msg.title}\n${msg.text}`, says[lang][2]!, lang);
        assert.match(msg.text, /24/, 'how long it lasted is in the message');
      }
    });
  });

  test('fail:Checkout, login -> alert, then the login closes it and the journey is a login shop; pass, fail:Checkout, login -> the notice closes the alert; login on a first run -> marked without a word', async () => {
    await withTable(async (t) => {
      // No guest was ever seen to buy: the login prompt is all this shop was ever known to show.
      assert.deepEqual(await t.play('fail:Checkout, login, login'), ['failure', 'login-back', '-']);
      let s = (await t.state())!;
      assert.deepEqual([s.alerted, s.loginStage, s.guestPassed], ['recovery', 'Checkout', ['Website', 'Products', 'Cart']]);
      // A guest was seen to buy, then the checkout failed: the login that follows proves nothing.
      assert.deepEqual(await t.play('pass, fail:Checkout, login, login'), ['-', 'failure', 'login-started', '-']);
      assert.match(t.sent.at(-1)!.text, CLOSES);
      s = (await t.state())!;
      assert.deepEqual([s.alerted, s.loginStage, s.guestPassed!.includes('Checkout')], [undefined, 'Checkout', false], 'marked a login shop: the proof is gone');
      // The mark took the proof with it: the next outage of this shop ends with the login coming back.
      assert.deepEqual(await t.play('fail:Checkout, login'), ['failure', 'login-back']);
      // No proof and no alert: marked without a word, as on a first run.
      await t.reset();
      assert.deepEqual(await t.play('login'), ['-']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
      await t.reset();
      assert.deepEqual(await t.play('fail:Products, blocked:Checkout, login'), ['failure', 'recovery', '-']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
    });
  });

  test('pass, login, login, +1d, login, login -> the login notice, then the login reminder once, a day later; also after days behind a firewall', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('pass, login, login, +1d, login, login, +9d, login'), ['-', 'login-started', '-', 'untested', '-', '-']);
      const [notice, reminder] = t.sent;
      const body = notice!.text.split('\n\n')[1]!;
      assert.match(body, /^The checkout page now shows a guest a login requirement in place of the checkout form\./, 'what was seen comes first');
      assert.match(body, /Either you switched guest checkout off yourself: then nothing is wrong, .* Or you did not: then the checkout page may be broken, so open it in a private window and look at it now\.$/);
      assert.match(reminder!.title, /only checked up to the checkout login/);
      // The day counts from the notice, also when the journey was "not tested" for other reasons before it.
      assert.deepEqual(await t.play('pass, blocked:Website, +2d, blocked:Website, login, login, +1d, login, login'), ['-', '-', 'untested', 'login-started', '-', 'untested', '-']);
      assert.match(t.sent.at(-3)!.title, /could not be tested for a while/);
      assert.match(t.sent.at(-1)!.title, /only checked up to the checkout login/);
      // A notice that closes an alert is followed by the reminder too.
      assert.deepEqual(await t.play('pass, fail:Checkout, login, +1d, login, login'), ['-', 'failure', 'login-started', 'untested', '-']);
    });
  });

  test('0.1.1 state failed+alerted: fail:Products, blocked:Checkout, fail:Payment, pass -> nothing until the full run, then "working again"; 0.1.1 state warning: login -> the notice', async () => {
    await withTable(async (t) => {
      const at = '2026-02-27T08:00:00.000Z';
      const old = { status: 'failed', since: at, lastRunAt: at, lastRunId: 'r-old', alerted: 'failure', failingSince: at };
      // 0.1.1 did not store which stage failed. A stage that fails later is not taken for it.
      await t.reset(old);
      assert.deepEqual(await t.play('fail:Products, blocked:Checkout, fail:Payment'), ['-', '-', '-']);
      assert.equal((await t.state())!.failedStage, undefined);
      assert.deepEqual(await t.play('blocked:Payment, pass, fail:Payment'), ['-', 'recovery', 'failure']);
      assert.equal((await t.state())!.failedStage, 'Payment', 'a new alert remembers its stage');
      // R5 closes such an alert too: no check ever saw a guest get through this checkout, so the login is all there is to see.
      await t.reset(old);
      assert.deepEqual(await t.play('fail:Checkout, login'), ['-', 'login-back']);
      // A last 0.1.1 run with a warning (a slow page) and no "not tested since" was a full run.
      await t.reset({ status: 'warning', since: at, lastRunAt: at, lastRunId: 'r-old' });
      assert.deepEqual(await t.play('login, login'), ['login-started', '-']);
      // With "not tested since" it was not: nothing is known about the checkout.
      const justNow = '2026-03-01T07:45:00.000Z';
      await t.reset({ status: 'warning', since: justNow, lastRunAt: justNow, lastRunId: 'r-old', untestedSince: justNow });
      assert.deepEqual(await t.play('login, login'), ['-', '-']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
    });
  });

  test('login (en), language el, pass, pass, login -> the mark is dropped with the old names and the notice is sent; fail:Checkout (en), language el, blocked:Payment, pass -> "working again" only after the full run', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login'), ['-']);
      let s = (await t.state())!;
      assert.deepEqual([s.lang, s.loginStage], ['en', 'Checkout']);
      t.language('el');
      assert.deepEqual(await t.play('pass, pass'), ['-', '-']);
      s = (await t.state())!;
      assert.deepEqual([s.lang, s.loginStage, s.guestPassed], ['el', undefined, STAGES_EL]);
      assert.deepEqual(await t.play('login, login'), ['login-started', '-']);
      assert.equal((await t.state())!.loginStage, 'Ταμείο');
      // An open alert keeps its place, without the stage name: only a full run (or the login of a login shop) closes it.
      await t.reset();
      t.language('en');
      assert.deepEqual(await t.play('fail:Checkout'), ['failure']);
      t.language('el');
      assert.deepEqual(await t.play('blocked:Payment, fail:Products, blocked:Checkout'), ['-', '-', '-']);
      s = (await t.state())!;
      assert.deepEqual([s.alerted, s.failedStage, s.lang], ['failure', undefined, 'el']);
      assert.deepEqual(await t.play('pass, fail:Checkout'), ['recovery', 'failure']);
      assert.equal((await t.state())!.failedStage, 'Ταμείο');
      // A login shop that changes language is marked again without a word, and is not reminded twice.
      await t.reset();
      t.language('en');
      assert.deepEqual(await t.play('login, +2d, login'), ['-', 'untested']);
      t.language('es');
      assert.deepEqual(await t.play('login, +2d, login, fail:Checkout, login'), ['-', '-', 'failure', 'login-back']);
    });
  });

  test('a state file written by 0.1.1 keeps working (failed+alerted: login -> the login closes the alert, in the first run)', async () => {
    await withTable(async (t) => {
      const at = '2026-02-27T08:00:00.000Z';
      // 0.1.1 reported a login shop as failed and alerted it. No failed stage, no tested stages, no mark.
      await t.reset({ status: 'failed', since: at, lastRunAt: at, lastRunId: 'r-old', alerted: 'failure', failingSince: at });
      assert.deepEqual(await t.play('login, login, login, fail:Checkout, login'), ['login-back', '-', '-', 'failure', 'login-back']);
      assert.match(t.sent[0]!.text, /Downtime: 48/, 'the downtime is counted from the 0.1.1 alert');
      // The same state on a shop that works in full again.
      await t.reset({ status: 'failed', since: at, lastRunAt: at, lastRunId: 'r-old', alerted: 'failure', failingSince: at });
      assert.deepEqual(await t.play('fail:Checkout, blocked:Checkout, pass'), ['-', '-', 'recovery']);
      // A shop that passed under 0.1.1 had its checkout tested: switching to login only is told at once.
      await t.reset({ status: 'passed', since: at, lastRunAt: at, lastRunId: 'r-old', alerted: 'recovery' });
      assert.deepEqual(await t.play('login, login, fail:Checkout'), ['login-started', '-', 'failure']);
      // A journey 0.1.1 already sent the reminder for is not reminded again.
      await t.reset({ status: 'warning', since: at, lastRunAt: at, lastRunId: 'r-old', untestedSince: at, untestedAlerted: true });
      assert.deepEqual(await t.play('blocked:Website, blocked:Website'), ['-', '-']);
    });
  });

  test('hook:down, fail:Checkout, hook:up, fail:Checkout -> the alert is sent by the next run; the same for the login notice', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('pass, hook:down, fail:Checkout, hook:up, fail:Checkout, fail:Checkout'), ['-', '-', 'failure', '-']);
      assert.deepEqual(await t.play('pass, hook:down, login, hook:up, login, login'), ['recovery', '-', 'login-started', '-']);
    });
  });
});
