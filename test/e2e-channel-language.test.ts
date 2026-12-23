import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildMessage, translateRun } from '../src/alerts/index.js';
import { normalizeConfig } from '../src/config.js';
import { diagnose } from '../src/diagnose.js';
import { localizeError } from '../src/i18n.js';
import type { BreakMode } from '../src/demo/shop.js';
import { Engine } from '../src/engine.js';
import { renderSites } from '../src/render.js';
import { buildViews } from '../src/report.js';
import { resolveSites } from '../src/resolve.js';
import { listen } from '../src/server.js';
import type { Language, RunResult } from '../src/types.js';
import { runWith, shop, useDemoShop } from './helpers/demo.js';
import { check as checkOpenCart, shops, useOpenCart } from './helpers/opencart-shop.js';
import { check as checkPrestaShop, shop as prestashop, usePrestaShop } from './helpers/prestashop-shop.js';
import { LANGS, withReaders } from './helpers/readers.js';

useDemoShop();
usePrestaShop();
useOpenCart();

const GREEK = /[\u0370-\u03ff\u1f00-\u1fff]/;
interface Payload {
  event: string;
  title: string;
  text: string;
  journey: { name: string };
  failedStage?: string;
}

/** A local server that stands for the channels "agency" and "client", and an empty data folder. */
async function withChannels(body: (c: { received: Record<'agency' | 'client', Payload[]>; channel: (name: string, language?: string) => object; dir: string }) => Promise<void>): Promise<void> {
  const received: Record<'agency' | 'client', Payload[]> = { agency: [], client: [] };
  const hook = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      received[req.url!.slice(1) as 'agency' | 'client'].push(JSON.parse(data) as Payload);
      res.end('ok');
    });
  });
  const port = await listen(hook, '127.0.0.1', 0);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-language-e2e-'));
  try {
    await body({ received, channel: (name, language) => ({ type: 'webhook', name, url: `http://127.0.0.1:${port}/${name}`, language }), dir });
  } finally {
    shop.setMode('none');
    hook.close();
    await rm(dir, { recursive: true, force: true });
  }
}

describe('a language per channel, with real checks', () => {
  test('nothing of what the presets write into a run stays in the report language', async () => {
    const journeys = [{ preset: 'website' }, { preset: 'woocommerce' }, { preset: 'contact-form', options: { path: '/contact/' } }, { preset: 'contact-form', name: 'Form only', options: { path: '/contact/', submit: false } }];
    for (const mode of ['none', 'checkout', 'contact', 'firewall', 'login-required'] satisfies BreakMode[]) {
      const runs = await runWith(mode, journeys, { language: 'el' });
      for (const run of runs) {
        assert.match(run.stages.map((s) => s.name).join(), GREEK);
        const { journeyName, failedStage, stages, hints } = translateRun(run, 'el', 'en');
        assert.doesNotMatch(JSON.stringify([journeyName, failedStage, stages.map((s) => [s.name, s.reason, s.error]), hints]), GREEK, `${mode}: ${run.journeyId}`);
        assert.deepEqual(hints.map((h) => h.id), run.hints.map((h) => h.id));
      }
    }
  });

  test('the faults and oddities of real WooCommerce shops: every reason and hint is found again for another reader', async () => {
    const woo = (options = {}) => ({ preset: 'woocommerce', options });
    const contact = { preset: 'contact-form', options: { path: '/contact/', submit: false } };
    const cases: [BreakMode, object, string][] = [
      ['rest-closed', woo(), 'rest-closed'],
      ['coming-soon', woo(), 'coming-soon'],
      ['checkout-script', woo(), 'checkout-script'],
      ['checkout-page', woo(), 'checkout-page'],
      ['cart-cached', woo(), 'cart-session'],
      ['cart-lost', woo(), 'cart-storage'],
      ['order-review-crash', woo(), 'order-locked'],
      ['no-delivery', woo({ deliverTo: 'CY 3035' }), 'no-delivery'],
      ['no-delivery', woo(), 'delivery-unsure'],
      ['none', woo({ deliverTo: 'Limassol' }), 'delivery-option'],
      ['no-price', woo(), 'out-of-stock'],
      ['min-order', woo(), 'cart-refused'],
      ['catalogue', woo(), 'catalogue'],
      ['points-button-gone', woo(), 'button-missing'],
      ['payment-hidden', woo(), 'payment-hidden'],
      ['required-field-everywhere', woo(), 'product-input'],
      ['side-basket', woo(), 'overlay'],
      ['order-review-stale', woo(), 'order-locked'],
      ['steps-script-gone', woo(), 'order-steps'],
      ['payment-not-abroad', woo(), 'payment-address'],
      ['payment-elsewhere-only', woo(), 'payment-address'],
      ['no-checkout-button', woo(), 'checkout-button'],
      ['no-way-to-checkout', woo(), 'checkout-button'],
      ['login-redirect', woo(), 'login-required'],
      ['login-in-place', woo(), 'login-required'],
      ['login-in-place-cart', woo(), 'login-required'],
      ['password-checkout', woo(), 'password'],
      ['order-button-hidden-badge', woo(), 'order-button-hidden'],
      ['steps-order-transparent', woo(), 'order-button-step'],
      ['redirect-loop', contact, 'redirect-loop'],
      ['permalinks', contact, 'permalinks'],
      ['page-gone', contact, 'not-found'],
      ['wrong-address', contact, 'wrong-address'],
    ];
    for (const [mode, journey, hint] of cases) {
      const [run] = await runWith(mode, [journey], { language: 'el' });
      assert.equal(run!.hints[0]?.id, hint, `${mode}: ${JSON.stringify(run!.stages)}`);
      for (const to of ['en', 'es'] as const) {
        const read = translateRun(run!, 'el', to);
        assert.deepEqual(read.hints, diagnose(run!, to), `${mode}: the hints as an installation in ${to} writes them`);
        const kind = run!.status === 'failed' ? 'failure' : 'untested';
        const { title, text, telegramHtml, emailHtml } = buildMessage(read, kind, to);
        assert.doesNotMatch(JSON.stringify([title, text, telegramHtml, emailHtml, read.stages.map((s) => [s.name, s.reason, s.error])]), GREEK, `${mode}: ${to}`);
        // The reason itself is translated when it is shown.
        const said = run!.stages.map((s) => s.error ?? (s.status === 'not_tested' || s.status === 'warning' ? s.reason : undefined)).find(Boolean)!;
        if (to === 'es') assert.notEqual(localizeError(said, to), said, `${mode}: ${said}`);
      }
    }
  });

  test('the messages about a fault of a real shop, from an installation in each language to a reader of each other one', async () => {
    for (const language of LANGS) {
      await withReaders(shop.url, { preset: 'woocommerce' }, language, async (r) => {
        for (const [mode, event] of [['rest-closed', 'failure'], ['none', 'recovery']] as const) {
          shop.setMode(mode);
          const { run, events } = await r.run();
          assert.deepEqual(events, [event], `${language}: ${mode} ${JSON.stringify(run.stages)}`);
        }
      });
    }
  });

  test('a Greek agency with an English client: both hear about one stored run; giving a channel a language during an outage starts nothing anew', async () => {
    await withChannels(async ({ received, channel, dir }) => {
      const logged: string[] = [];
      const start = (clientLanguage: string) => {
        const config = normalizeConfig({
          settings: { dataDir: dir, timeout: '4s', retries: 0, language: 'el' },
          alerts: [channel('agency')],
          sites: [{ name: 'Shop', url: shop.url, alerts: [channel('client', clientLanguage)], journeys: [{ preset: 'woocommerce' }] }],
        });
        return new Engine(config, resolveSites(config), { onAlert: (title) => logged.push(title) });
      };
      const events = () => Object.values(received).map((list) => list.map((m) => m.event));
      shop.setMode('checkout');
      const english = start('en');
      const [run] = await english.runAll();
      assert.deepEqual(events(), [['failure'], ['failure']]);
      const [el, en] = [received.agency[0]!, received.client[0]!];
      assert.deepEqual([el.failedStage, en.failedStage], ['Ταμείο', 'Checkout']);
      assert.match(el.text, /Αποτυχία στο βήμα: Ταμείο[\s\S]*Πιθανή αιτία: /);
      assert.match(en.text, /Failed at: Checkout[\s\S]*Likely cause: /);
      assert.doesNotMatch(JSON.stringify(en), GREEK);
      assert.deepEqual(logged, [el.title], 'the log has it once, in the report language');
      assert.equal(run!.failedStage, 'Ταμείο');
      const [state] = Object.values(await english.store.readState());
      assert.deepEqual([state!.lang, state!.failedStage, state!.toldStages], ['el', 'Ταμείο', ['Ταμείο']]);
      const dashboard = renderSites(await buildViews(english.sites, english.store), { lang: 'el', artifactSrc: () => undefined });
      assert.match(dashboard, /Αποτυχία στο βήμα: Ταμείο/);
      assert.doesNotMatch(dashboard, /Likely cause|Failed at/);

      const spanish = start('es');
      await spanish.runAll();
      assert.deepEqual(events(), [['failure'], ['failure']], 'the same outage');
      shop.setMode('none');
      await spanish.runAll();
      assert.deepEqual(events(), [['failure', 'recovery'], ['failure', 'recovery']]);
      assert.match(received.client[1]!.title, /Compra en la tienda \(WooCommerce\) vuelve a funcionar$/);
      assert.match(received.agency[1]!.title, /λειτουργεί ξανά$/);
    });
  });

  test('messages about JourneyGuard itself are in the language of each global channel', async () => {
    await withChannels(async ({ received, channel, dir }) => {
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0, language: 'el', browser: { executablePath: '/bin/false' } },
        alerts: [channel('agency'), channel('client', 'en')],
        sites: [{ name: 'Shop', url: shop.url, journeys: ['A', 'B', 'C'].map((name) => ({ name, steps: [{ goto: '/' }] })) }],
      });
      const engine = new Engine(config, resolveSites(config));
      await engine.runAll();
      config.settings.browser.executablePath = undefined;
      await engine.runAll();
      for (const list of Object.values(received)) assert.deepEqual(list.map((m) => m.event), ['monitor', 'monitor-recovered']);
      assert.match(received.agency.map((m) => m.title).join(), GREEK);
      assert.match(received.client[0]!.title, /JourneyGuard cannot run checks/);
      assert.doesNotMatch(JSON.stringify(received.client), GREEK);
    });
  });
});

/** What a run says to its readers. How long it took and which addresses it met differ from one check to the next. */
const words = (run: RunResult) => ({
  journey: run.journeyName,
  failedStage: run.failedStage,
  stages: run.stages.map((s) => [s.name, s.status, s.reason]),
  hints: run.hints,
});

const SHOPS = [
  {
    preset: 'prestashop',
    url: () => prestashop.url,
    set: (mode: string) => prestashop.setMode(mode as 'none'),
    check: (mode: string, options: Record<string, unknown>, language: Language) => checkPrestaShop(mode as 'none', options, { language }),
    broken: ['cart-lost', 'checkout-no-form'],
    login: 'login',
    noGoods: 'only-downloads',
    optIn: 'createGuest',
    others: /WooCommerce|WordPress|Shopify|OpenCart|fillCheckout/,
  },
  {
    preset: 'opencart',
    url: () => shops[3].url,
    set: (mode: string) => shops[3].setMode(mode as 'none'),
    check: (mode: string, options: Record<string, unknown>, language: Language) => checkOpenCart(3, mode as 'none', options, { language }),
    broken: ['cart-lost', 'checkout-empty'],
    login: 'guest-off',
    noGoods: 'services',
    optIn: 'fillCheckout',
    others: /WooCommerce|WordPress|Shopify|PrestaShop|createGuest/,
  },
];

for (const s of SHOPS) {
  describe(`${s.preset}: a language per channel`, () => {
    test('healthy, broken and with a login: a stored run reads as if it was made in the language of the reader', async () => {
      const cases: [string, Record<string, unknown>][] = [['none', {}], ['none', { [s.optIn]: true, expectPayments: ['Viva'] }], [s.login, {}], [s.noGoods, { [s.optIn]: true, expectPayments: ['Viva'] }], ...s.broken.map((mode): [string, Record<string, unknown>] => [mode, {}])];
      for (const [mode, options] of cases) {
        const made = {} as Record<Language, RunResult>;
        for (const lang of LANGS) made[lang] = await s.check(mode, options, lang);
        if (mode === s.noGoods) {
          // No hint: the reason says what to do. It is stored in English and translated when it is shown.
          const reason = made.en.stages.map((x) => x.reason ?? '').find((x) => /which is not shipped/.test(x));
          assert.ok(reason, `${mode}: ${JSON.stringify(made.en.stages)}`);
          for (const lang of ['el', 'es'] as const) assert.notEqual(localizeError(reason, lang), reason);
        } else if (mode !== 'none') assert.ok(made.en.hints.length, `${mode}: a hint to reword`);
        for (const from of LANGS) {
          for (const to of LANGS) assert.deepEqual(words(translateRun(made[from], from, to)), words(made[to]), `${mode} ${JSON.stringify(options)}: ${from} -> ${to}`);
          assert.doesNotMatch(JSON.stringify(words(made[from])), s.others, `${mode}: ${from}`);
        }
      }
    });

    test('the messages, from an installation in each language to a reader of each other one', async () => {
      for (const language of LANGS) {
        await withReaders(s.url(), { preset: s.preset }, language, async (r) => {
          for (const [mode, event] of [['cart-lost', 'failure'], ['none', 'recovery'], [s.login, 'login-started']] as const) {
            s.set(mode);
            assert.deepEqual((await r.run()).events, [event], `${language}: ${mode}`);
          }
        });
      }
    });
  });
}
