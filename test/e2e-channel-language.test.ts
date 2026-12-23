import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { translateRun } from '../src/alerts/index.js';
import { normalizeConfig } from '../src/config.js';
import type { BreakMode } from '../src/demo/shop.js';
import { Engine } from '../src/engine.js';
import { renderSites } from '../src/render.js';
import { buildViews } from '../src/report.js';
import { resolveSites } from '../src/resolve.js';
import { listen } from '../src/server.js';
import { runWith, shop, useDemoShop } from './helpers/demo.js';

useDemoShop();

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
