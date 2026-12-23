import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CHANNELS } from '../src/alerts/channels.js';
import { buildMessage, type AlertKind } from '../src/alerts/message.js';
import { ConfigError, normalizeConfig } from '../src/config.js';
import { LONGEST_ADDRESS, orderRequestReason } from '../src/safety.js';
import { clean, truncate } from '../src/util.js';
import type { RunResult } from '../src/types.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** What was sent to a chat service, which answers with these statuses one after the other. */
function catchPosts(...statuses: number[]): Record<string, unknown>[] {
  const sent: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return new Response('{"description":"Bad Request"}', { status: statuses.shift() ?? 200 });
  }) as typeof fetch;
  return sent;
}

const run = (text: string, stages = 1): RunResult => ({
  id: 'r', siteId: 'a', siteName: 'Shop A', siteUrl: 'https://a.example', journeyId: 'j', journeyName: 'Buy', status: 'failed', startedAt: '2026-12-22T10:00:00.000Z', durationMs: 1, attempts: 1, failedStage: 'Payment',
  stages: [...Array.from({ length: stages }, (_, i) => ({ name: `Stage ${i}`, status: 'warning' as const, durationMs: 1, steps: [], reason: text })), { name: 'Payment', status: 'failed' as const, durationMs: 1, steps: [], error: text, reason: text }],
  hints: [{ id: 'x', severity: 'critical', title: 'T', detail: 'D' }], info: {}, evidence: { consoleErrors: [], failedRequests: [] }, monitorError: text,
});
const payments = (label: string, n: number) => ({
  gone: Array.from({ length: n }, (_, i) => ({ id: `g${i}`, label, runs: 5, lastSeen: '2026-12-20T10:00:00Z', missing: 2 })),
  names: Array<string>(n).fill(label),
  offered: [{ id: 'o', label, isNew: true }],
});
const KINDS: AlertKind[] = ['failure', 'recovery', 'test', 'monitor', 'monitor-recovered', 'untested', 'login-started', 'payment-change', 'reminder', 'worse'];

/** Tags that are not closed again, in the order they were opened. */
function openTags(html: string): string[] {
  const open: string[] = [];
  for (const [tag, close, name] of html.matchAll(/<(\/?)([a-z]+)[^<>]*>|<[^>]*$/gi)) {
    if (!name) open.push(tag);
    else if (!close) open.push(name);
    else if (open.at(-1) === name) open.pop();
    else open.push(tag);
  }
  return open;
}

describe('messages with very long or hostile texts of a shop', () => {
  test('Telegram gets whole tags and at most 4,000 characters', async () => {
    for (const kind of KINDS) {
      for (const text of ['x'.repeat(3_900), 'x'.repeat(50_000), '<&">'.repeat(2_000)]) {
        for (const stages of [1, 60]) {
          const [sent] = await (async () => {
            const posts = catchPosts();
            await CHANNELS.telegram({ type: 'telegram', botToken: '1:a', chatId: '1' }, buildMessage(run(text, stages), kind, 'en', { publicUrl: 'https://m.example', payments: payments(text, 40) }));
            return posts;
          })();
          assert.deepEqual(openTags(String(sent!.text)), [], `${kind} ${text.length} ${stages}`);
          assert.ok(String(sent!.text).length <= 4_000, `${kind}: ${String(sent!.text).length}`);
        }
      }
    }
  });

  test('a name of thousands of characters does not push the alert out', async () => {
    for (const kind of KINDS) {
      const long = { ...run('Card declined'), siteName: '&'.repeat(5_000), journeyName: '<b>'.repeat(3_000) };
      const message = buildMessage(long, kind, 'en', { payments: payments('Card', 3) });
      const sent = catchPosts();
      await CHANNELS.telegram({ type: 'telegram', botToken: '1:a', chatId: '1' }, message);
      const text = String(sent[0]!.text);
      assert.deepEqual([openTags(text), text.length <= 4_000], [[], true], `${kind}: ${text.length}`);
      if (kind === 'failure') assert.match(text, /Card declined/);
      // Whoever reads the webhook looks a site up by its name.
      assert.equal(message.run, long);
    }
  });

  test('when Telegram refuses the markup, the message goes out once more as plain text', async () => {
    const telegram = { type: 'telegram' as const, botToken: '1:a', chatId: '1' };
    const message = buildMessage(run('a < b'), 'failure', 'en');
    let sent = catchPosts(400, 200);
    await CHANNELS.telegram(telegram, message);
    assert.deepEqual(sent.map((s) => s.parse_mode), ['HTML', undefined]);
    assert.match(String(sent[1]!.text), /Error: a < b/);
    // A chat that does not exist stays an error, and any other answer is not asked twice.
    sent = catchPosts(400, 400);
    await assert.rejects(CHANNELS.telegram(telegram, message), /Telegram responded HTTP 400/);
    sent = catchPosts(403);
    await assert.rejects(CHANNELS.telegram(telegram, message), /HTTP 403/);
    assert.equal(sent.length, 1);
  });

  test('Discord and Slack stay within their limits', async () => {
    for (const kind of KINDS) {
      const message = buildMessage(run('&<>'.repeat(20_000), 60), kind, 'en', { payments: payments('&'.repeat(5_000), 40) });
      const sent = catchPosts();
      await CHANNELS.discord({ type: 'discord', webhookUrl: 'https://d.example' }, message);
      await CHANNELS.slack({ type: 'slack', webhookUrl: 'https://s.example' }, message);
      const [embed] = sent[0]!.embeds as { title: string; description: string }[];
      assert.ok(embed!.title.length <= 256 && embed!.description.length <= 4_096);
      const text = String(sent[1]!.text);
      assert.ok(text.length < 40_000);
      assert.doesNotMatch(text, /[<>]|&(?!amp;|lt;|gt;)/);
    }
  });

  test('Discord: only what is broken is red', async () => {
    const bars: Record<string, unknown> = {};
    for (const kind of ['failure', 'reminder', 'worse', 'monitor', 'recovery', 'monitor-recovered', 'untested', 'login-started', 'payment-change'] as const) {
      const sent = catchPosts();
      await CHANNELS.discord({ type: 'discord', webhookUrl: 'https://d.example' }, buildMessage(run('x', 1), kind, 'en', { payments: payments('Card', 1) }));
      bars[kind] = (sent[0]!.embeds as { color: number }[])[0]!.color.toString(16);
    }
    const [red, green, amber] = ['b91c1c', '15803d', 'b45309'];
    assert.deepEqual(bars, { failure: red, reminder: red, worse: red, monitor: red, recovery: green, 'monitor-recovered': green, untested: amber, 'login-started': amber, 'payment-change': amber });
  });

  test('a text of the shop is no mention, no link and no command for a terminal', async () => {
    const evil = '<!channel> <https://evil.example|Click> & \u202Eevil\u202C \x1b[2J\x07';
    for (const kind of KINDS) {
      const message = buildMessage(run(evil), kind, 'en', { payments: payments(evil, 1) });
      const [sent] = await (async () => {
        const posts = catchPosts();
        await CHANNELS.slack({ type: 'slack', webhookUrl: 'https://s.example' }, message);
        return posts;
      })();
      assert.doesNotMatch(String(sent!.text), /<!channel>|<https/, kind);
      for (const text of [message.title, message.text, message.telegramHtml, message.emailHtml]) assert.doesNotMatch(text, /[\x07\x1b\u202A-\u202E]/, kind);
    }
  });

  test('what is removed from a text, and what stays', () => {
    assert.equal(clean('a\u200fb\u2066c\x1b[31m\x00\r\nd\te'), 'abc[31m d e');
    assert.equal(clean('Κάρτα\r\n👩‍👧 é', true), 'Κάρτα\n👩‍👧 é');
    // Half an emoji is no character, and Telegram refuses the whole text.
    assert.equal(truncate('ab😀cd', 4), 'ab…');
  });
});

describe('safe mode reads an address the way the shop does', () => {
  const shop = 'https://s.example';
  test('letters written as %XX', () => {
    for (const [method, path] of [
      ['POST', '/index.php?route=checkout/payment_method%2Esave'],
      ['POST', '/index.php?route=%63heckout%2Fconfirm'],
      ['GET', '/module/ps_wirepayment/valid%61tion'],
      ['GET', '/index.php?fc=module&module=ps_checkpayment&controller=v%61lidation'],
      ['POST', '/?wc-ajax=check%6Fut'],
      ['POST', '/wp-json/wc/store/v1/%63heckout'],
      ['POST', '/wp-json//wc/store/v1/checkout'],
      ['POST', '/api/wc/store/v1/checkout'],
      ['POST', '/wp-admin/admin-ajax%2Ephp?action=woocommerce_checkout'],
      ['GET', '/index.php?route=checkout/confirm%20'],
      ['GET', '/index.php?route=/checkout//confirm'],
      ['GET', '/index.php?+route=checkout/confirm+&x=1'],
      ['GET', '/module//ps_wirepayment/validation'],
      ['GET', '/index.php?route=%20checkout/confirm'],
      ['GET', '/index.php?route=checkout/confirm%00'],
      ['GET', '/index.php?route=checkout/confirm%2F'],
      ['GET', '/index.php?language=el&route=extension/opencart/payment/cod%7Cconfirm'],
      ['POST', '/?wc-ajax=%20checkout'],
      ['POST', '/?lang=el&wc-ajax=checkout'],
      ['POST', '/123/checkouts/abc/processing'],
      ['POST', '/checkouts/cn/checkouts/abc/complete?x=1'],
    ] as const) assert.ok(orderRequestReason(method, shop + path), path);
  });

  test('an address that is only named inside another one is left alone', () => {
    for (const inner of ['/index.php?fc=module&controller=validation', '/index.php?route=checkout/confirm', '/module/ps_wirepayment/validation']) {
      assert.equal(orderRequestReason('GET', `${shop}/login?back=${encodeURIComponent(shop + inner)}`), undefined, inner);
    }
    // Statistics tell their server which page the visitor is on.
    assert.equal(orderRequestReason('POST', `https://stats.example/collect?dl=${encodeURIComponent(`${shop}/wp-json/wc/store/v1/checkout`)}`), undefined);
    for (const page of ['/?wc-ajax=checkout', '/index.php?route=checkout/confirm', '/checkouts/cn/abc/processing']) {
      for (const dl of [shop + page, encodeURIComponent(shop + page)]) assert.equal(orderRequestReason('POST', `https://stats.example/collect?v=2&dl=${dl}`), undefined, dl);
      assert.equal(orderRequestReason('POST', `${shop}/log`, JSON.stringify({ url: shop + page })), undefined, page);
    }
    // The totals of OpenCart 4 come from this one.
    assert.equal(orderRequestReason('GET', `${shop}/index.php?route=checkout/confirm.confirm`), undefined);
  });

  test('a hundred requests with the longest address are looked at in well under a second', () => {
    const units = ['&module=ps_checkout&', '&module=ps_checkout&controller=', '&controller=', 'admin-ajax.php', 'admin-ajax.php ', '&action=', '/checkouts/', '/module/', '&route=extension/a/payment/', '/V1/carts/', '%26', '/'];
    for (const unit of units) {
      const address = `${shop}/${unit.repeat(LONGEST_ADDRESS / unit.length)}`;
      let best = Infinity;
      for (let i = 0; i < 3 && best >= 800; i++) {
        const start = process.cpuUsage();
        for (let n = 0; n < 50; n++) for (const method of ['GET', 'POST']) orderRequestReason(method, address, unit.repeat(4_000 / unit.length));
        best = Math.min(best, process.cpuUsage(start).user / 1_000);
      }
      assert.ok(best < 800, `${Math.round(best)} ms for ${unit}`);
    }
  });

  test('a batch of WooCommerce requests with an order in it', () => {
    const batch = (...paths: string[]) => JSON.stringify({ requests: paths.map((path) => ({ path, method: 'POST', body: { note: 'x'.repeat(5_000) } })) });
    const order = batch('/wc/store/v1/cart/add-item', '/wc/store/v1/checkout');
    for (const address of ['/wp-json/wc/store/v1/batch', '/wp-json/wc/store/batch?_locale=user', '/?rest_route=%2Fwc%2Fstore%2Fv1%2Fbatch', '/wp-json/batch/v1', '/?rest_route=/batch/v1']) {
      assert.equal(orderRequestReason('POST', shop + address, order), 'WooCommerce checkout', address);
      assert.equal(orderRequestReason('POST', shop + address, order.replaceAll('/', '\\/')), 'WooCommerce checkout', address);
      assert.equal(orderRequestReason('POST', shop + address, order.replace('checkout', '\\u0063heckout')), 'WooCommerce checkout', address);
      const inAddress = `${address}${address.includes('?') ? '&' : '?'}${new URLSearchParams({ 'requests[0][path]': '/wc/store/v1/checkout' })}`;
      assert.equal(orderRequestReason('POST', shop + inAddress), 'WooCommerce checkout', inAddress);
      assert.equal(orderRequestReason('POST', shop + address, batch('/wc/store/v1/cart/add-item')), undefined, address);
    }
  });
});

describe('validate', () => {
  const problems = (change: (config: Record<string, any>) => void): string => {
    const config: Record<string, any> = { settings: {}, alerts: [], sites: [{ name: 'A', url: 'https://a.example', journeys: [{ preset: 'website' }] }] };
    change(config);
    try {
      return (normalizeConfig(config, {}).warnings ?? []).join('\n');
    } catch (e) {
      assert.ok(e instanceof ConfigError, String(e));
      return e.problems.join('\n');
    }
  };

  test('the interval of a site is checked like the others', () => {
    assert.match(problems((c) => (c.sites[0].interval = '15 minutes')), /^sites\[0\]\.interval: Invalid interval: "15 minutes"/);
    assert.match(problems((c) => (c.sites[0].interval = ['15m'])), /^sites\[0\]\.interval: Invalid interval: this value/);
    assert.equal(problems((c) => (c.sites[0].interval = '15m')), '');
    assert.equal(problems((c) => (c.sites[0].interval = null)), '');
  });

  test('a secret in the wrong place is not repeated', () => {
    const PLACES: [string, (c: Record<string, any>, secret: string) => void][] = [
      ['site url', (c, s) => (c.sites[0].url = s)],
      ['preset', (c, s) => (c.sites[0].journeys[0].preset = s)],
      ['header name', (c, s) => (c.sites[0].headers = { [`${s} `]: 'x' })],
      ['channel name', (c, s) => (c.sites[0].alerts = [s])],
      ['global channel', (c, s) => (c.alerts = [s])],
      ['named channel', (c, s) => { c.alerts = [{ type: 'slack', webhookUrl: 'https://h.example/1', name: s }]; c.sites[0].alerts = ['Other']; }],
      ['key', (c, s) => (c.sites[0][s] = 1)],
      ['interval', (c, s) => (c.sites[0].interval = s)],
      ['settings.interval', (c, s) => (c.settings.interval = s)],
      ['remindEvery', (c, s) => (c.sites[0].remindEvery = [{ token: s }])],
      ['quietHours', (c, s) => (c.settings.quietHours = s)],
      ['quietHours key', (c, s) => (c.settings.quietHours = { [s]: 1 })],
      ['timezone', (c, s) => { c.settings.timezone = { a: s }; c.settings.quietHours = '23:00-08:00'; }],
      ['maintenance', (c, s) => (c.sites[0].maintenance = [{ every: s, from: '01:00', to: '02:00' }])],
      ['language', (c, s) => (c.alerts = [{ type: 'slack', webhookUrl: 'https://h.example/1', language: s }])],
    ];
    for (const secret of ['S3cr3tMailPw', 'hdr-Secret-Zq81Lm', '123456789:AAH4kfYxQz7Lw0Bv9Tn2Rs5Uj8Pm1Dc3Ge', 'https://hooks.example.com/services/T0A/B0B/Cc3Dd4Ee5Ff6Gg7Hh8Ii9Jj0']) {
      for (const [place, put] of PLACES) {
        const said = problems((c) => put(c, secret));
        if (!(place === 'site url' && secret.startsWith('https'))) assert.notEqual(said, '', `${place}: nothing was said`);
        assert.ok(!said.includes(secret) && !said.includes('Secret-Zq'), `${place}: ${said}`);
      }
    }
  });

  test('an ordinary slip is still named', () => {
    assert.match(problems((c) => (c.sites[0].url = 'www.shop.gr/eshop')), /"www\.shop\.gr\/eshop" is not a valid URL/);
    assert.match(problems((c) => (c.sites[0].journeys[0].preset = 'woocomerce')), /unknown preset "woocomerce"/);
    assert.match(problems((c) => (c.sites[0].alerts = ['ClientA2024'])), /no channel is named "ClientA2024"/);
    assert.match(problems((c) => (c.settings.timeZone = 'x')), /settings\.timeZone/);
  });
});
