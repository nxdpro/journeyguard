import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../src/config.js';
import { resolveSites } from '../src/resolve.js';
import { Engine } from '../src/engine.js';
import { listen } from '../src/server.js';
import { shop, stageStatus, useDemoShop } from './helpers/demo.js';

useDemoShop();

describe('alerts of a shop that requires login before checkout', () => {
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
        assert.match(closing.title, /the cart or the checkout page loads again and asks customers to log in/);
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

  test('only the cart page asks for a login: the notice and the reminder say nothing about the checkout page, which was never opened', async () => {
    await withAlerts(async (engine, received) => {
      shop.setMode('none');
      await engine.runAll();
      shop.setMode('login-in-place-cart');
      const [run] = await engine.runAll();
      assert.equal(run!.hints[0]!.id, 'login-required');
      assert.match(run!.hints[0]!.detail, /^The cart or the checkout page asks a guest to log in\./);
      await aDayLater(engine);
      await engine.runAll();
      assert.deepEqual(received.map((r) => r.event), ['login-started', 'untested']);
      assert.match(received[0]!.text!, /The cart or the checkout page now asks a guest to log in\./);
      assert.match(received[1]!.text!, /open the cart and the checkout, and look at them/);
      for (const r of received) assert.doesNotMatch(r.text!, /in place of the checkout form|not shown the checkout form|the checkout page may be broken|behind the login/);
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
      assert.match(received[1]!.text!, /Either you closed that page to guests yourself, in the settings of the shop or with a plugin: then nothing is wrong, .* Or you did not: then that page may be broken/);
      assert.doesNotMatch(received[1]!.text!, /Until the last check|could reach|Nothing is broken/, 'the last checkout test failed: no claim that a guest got through');
      const closed = await state();
      assert.deepEqual([closed.alerted, closed.failedStage, closed.failingSince, closed.loginStage], [undefined, undefined, undefined, 'Checkout']);
      // The alert is closed, so the next outage is news, and its end is too.
      shop.setMode('checkout');
      await engine.runAll();
      shop.setMode('login-required');
      await engine.runAll();
      assert.deepEqual(events(), ['failure', 'login-started', 'failure', 'recovery']);
      assert.match(received[3]!.title, /the cart or the checkout page loads again and asks customers to log in/);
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

  test('an outage that moves to an earlier stage and back: one alert, one "it got worse", and no "working again" until the first fault is seen fixed', async () => {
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
      assert.deepEqual(received.map((r) => r.event), ['failure', 'worse'], 'one outage, one alert, told once more when the whole site went down, no "working again" yet');
      shop.setMode('none');
      await engine.runAll();
      assert.deepEqual(received.map((r) => r.event), ['failure', 'worse', 'recovery']);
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
      assert.match(received[0]!.text!, /Checked on every run: the website, the products and adding to the cart/);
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
