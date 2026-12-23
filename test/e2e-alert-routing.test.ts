import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeConfig } from '../src/config.js';
import { resolveSites } from '../src/resolve.js';
import { Engine } from '../src/engine.js';
import { createServer, listen } from '../src/server.js';
import { buildViews } from '../src/report.js';
import { renderSites } from '../src/render.js';
import { shop, useDemoShop } from './helpers/demo.js';

useDemoShop();

/** One local server that stands for every channel: /name is the channel, `down` holds the names that refuse. */
async function withChannels(body: (c: { url: (name: string) => string; take: () => string[]; down: Set<string>; dir: string }) => Promise<void>): Promise<void> {
  const received: string[] = [];
  const down = new Set<string>();
  const hook = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const name = req.url!.slice(1);
      if (down.has(name)) res.statusCode = 503;
      else {
        const msg = JSON.parse(data) as { event: string; site: { name: string } };
        received.push(`${name}: ${msg.event} ${msg.site.name}`);
      }
      res.end('ok');
    });
  });
  const port = await listen(hook, '127.0.0.1', 0);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-routing-e2e-'));
  try {
    await body({ url: (name) => `http://127.0.0.1:${port}/${name}`, take: () => received.splice(0).sort(), down, dir });
  } finally {
    shop.setMode('none');
    hook.close();
    await rm(dir, { recursive: true, force: true });
  }
}

const home = { name: 'Home', steps: [{ goto: '/' }] };
const checkout = { name: 'Checkout page', steps: [{ goto: '/checkout/' }] };

describe('alerts per site and per journey', () => {
  test('failure and "working again" reach the channels of the journey and nobody else', async () => {
    await withChannels(async ({ url, take, dir }) => {
      const channel = (name: string) => ({ type: 'webhook', name, url: url(name) });
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0 },
        alerts: [channel('agency')],
        sites: [
          { name: 'A', url: shop.url, alerts: [channel('client-a')], journeys: [{ ...checkout, alerts: [channel('manager'), 'agency'] }, home] },
          { name: 'B', url: shop.url, alerts: [channel('client-b')], globalAlerts: false, journeys: [checkout] },
          { name: 'C', url: shop.url, alerts: [], globalAlerts: false, journeys: [checkout] },
        ],
      });
      const sites = resolveSites(config);
      const engine = new Engine(config, sites);
      shop.setMode('checkout');
      await engine.runAll();
      const dashboard = renderSites(await buildViews(sites, engine.store), { lang: 'en', artifactSrc: () => undefined, alertNotes: true });
      const silent = dashboard.split('<section').filter((s) => s.includes('Alerts are switched off for this site'));
      assert.equal(silent.length, 1, 'the dashboard says it for the site that is silent on purpose, and only there');
      assert.match(silent[0]!, /<h2>C<\/h2>/);
      assert.deepEqual(take(), ['agency: failure A', 'client-a: failure A', 'client-b: failure B', 'manager: failure A']);
      await engine.runAll();
      assert.deepEqual(take(), []);
      shop.setMode('none');
      await engine.runAll();
      assert.deepEqual(take(), ['agency: recovery A', 'client-a: recovery A', 'client-b: recovery B', 'manager: recovery A']);
    });
  });

  test('"not tested for a day" goes to the channels of the journey too', async () => {
    await withChannels(async ({ url, take, dir }) => {
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0 },
        sites: [{ name: 'A', url: shop.url, alerts: [{ type: 'webhook', url: url('client-a') }], journeys: [{ preset: 'website', options: { ssl: false } }] }],
      });
      const engine = new Engine(config, resolveSites(config));
      shop.setMode('firewall');
      await engine.runAll();
      const state = await engine.store.readState();
      for (const s of Object.values(state)) s.untestedSince = new Date(Date.now() - 2 * 86_400_000).toISOString();
      await engine.store.writeState(state);
      await engine.runAll();
      assert.deepEqual(take(), ['client-a: untested A']);
    });
  });

  test('the login notice, and the message that a login page is back, go to the channels of the journey', async () => {
    await withChannels(async ({ url, take, dir }) => {
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0 },
        alerts: [{ type: 'webhook', url: url('agency') }],
        sites: [{ name: 'A', url: shop.url, globalAlerts: false, alerts: [], journeys: [{ preset: 'woocommerce', alerts: [{ type: 'webhook', url: url('manager') }] }] }],
      });
      const engine = new Engine(config, resolveSites(config));
      const seen: string[][] = [];
      for (const mode of ['none', 'login-required', 'checkout', 'login-required'] as const) {
        shop.setMode(mode);
        await engine.runAll();
        seen.push(take());
      }
      assert.deepEqual(seen, [[], ['manager: login-started A'], ['manager: failure A'], ['manager: recovery A']]);
    });
  });

  test('client down, failure -> told once through the others, the log and the dashboard name the client; client up, recovery -> the note goes', async () => {
    await withChannels(async ({ url, take, down, dir }) => {
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0 },
        alerts: [{ type: 'webhook', name: 'Agency', url: url('agency') }],
        sites: [{ name: 'A', url: shop.url, alerts: [{ type: 'webhook', name: 'Client A', url: url('client-a') }], journeys: [checkout] }],
      });
      const sites = resolveSites(config);
      const refused: string[] = [];
      const engine = new Engine(config, sites, { onAlert: (_title, results) => refused.push(...results.filter((r) => !r.ok).map((r) => r.channel)) });
      const server = createServer({ config, sites, engine });
      const base = `http://127.0.0.1:${await listen(server, '127.0.0.1', 0)}`;
      const dashboard = async () => (await fetch(`${base}/`)).text();
      try {
        down.add('client-a');
        shop.setMode('checkout');
        await engine.runAll();
        assert.deepEqual(take(), ['agency: failure A']);
        assert.deepEqual(refused.splice(0), ['Client A']);
        assert.match(await dashboard(), /The last alert did not reach: Client A</);
        assert.doesNotMatch(await (await fetch(`${base}/report`)).text(), /did not reach/, 'a report goes to the client: it does not carry the note');
        down.clear();
        await engine.runAll();
        assert.deepEqual(take(), [], 'one channel accepted it: the message is not repeated');
        assert.match(await dashboard(), /did not reach: Client A</, 'no message since: the note stays');
        const without = resolveSites({ ...config, sites: config.sites.map((s) => ({ ...s, alerts: [] })) });
        assert.deepEqual((await buildViews(without, engine.store)).map((v) => v.undelivered), [undefined], 'a channel taken out of the file is not named any more');
        shop.setMode('none');
        await engine.runAll();
        assert.deepEqual(take(), ['agency: recovery A', 'client-a: recovery A']);
        assert.doesNotMatch(await dashboard(), /did not reach/);
      } finally {
        server.close();
      }
    });
  });

  test('no channel accepts the failure -> due again on the next run', async () => {
    await withChannels(async ({ url, take, down, dir }) => {
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0 },
        sites: [{ name: 'A', url: shop.url, alerts: [{ type: 'webhook', url: url('client-a') }], journeys: [checkout] }],
      });
      const engine = new Engine(config, resolveSites(config));
      shop.setMode('checkout');
      down.add('client-a');
      await engine.runAll();
      down.clear();
      await engine.runAll();
      await engine.runAll();
      assert.deepEqual(take(), ['client-a: failure A']);
    });
  });

  test('messages about the monitor itself go to the global channels only', async () => {
    await withChannels(async ({ url, take, dir }) => {
      const journeys = ['A', 'B', 'C'].map((name) => ({ name, steps: [{ goto: '/' }] }));
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0, browser: { executablePath: '/bin/false' } },
        alerts: [{ type: 'webhook', url: url('agency') }, { type: 'webhook', name: 'The same again', url: url('agency') }],
        sites: [{ name: 'A', url: shop.url, alerts: [{ type: 'webhook', url: url('client-a') }], journeys }],
      });
      const engine = new Engine(config, resolveSites(config));
      await engine.runAll();
      config.settings.browser.executablePath = undefined;
      await engine.runAll();
      assert.deepEqual(take(), ['agency: monitor A', 'agency: monitor-recovered A']);
    });
  });

  test('start warns when there is no global channel, not when there is one, and a stop during its first round of checks ends it', { timeout: 110_000 }, async () => {
    await withChannels(async ({ url, dir }) => {
      /** What `start` prints until its first check is done. Each start has its own data, or the second one has nothing due. */
      const start = async (globalList: string): Promise<string> => {
        const file = path.join(await mkdtemp(path.join(dir, 'start-')), 'journeyguard.yml');
        await writeFile(file, `${globalList}
settings: { dataDir: ./data, dashboard: { port: 0 } }
sites:
  - name: A
    url: ${shop.url}
    alerts: [{ type: webhook, name: Client A, url: "${url('client-a')}" }]
    journeys: [{ name: Home, steps: [{ goto: / }] }]
`);
        const child = spawn(process.execPath, [fileURLToPath(new URL('../src/bin.js', import.meta.url)), 'start', '-c', file], { timeout: 50_000, killSignal: 'SIGKILL' });
        let out = '';
        try {
          await new Promise<void>((resolve, reject) => {
            const more = (chunk: Buffer) => {
              out += String(chunk);
              if (/PASSED|FAILED|ERROR/.test(out)) resolve();
            };
            child.stdout.on('data', more);
            child.stderr.on('data', more);
            child.on('exit', () => reject(new Error(`start ended: ${out}`)));
          });
        } finally {
          child.removeAllListeners('exit');
          const gone = new Promise((r) => child.once('exit', (code, signal) => r(code ?? signal)));
          child.kill('SIGTERM');
          // The first result is printed before the round is over. A lost signal ends in the SIGKILL of the time limit.
          assert.equal(await gone, 0);
        }
        return out;
      };
      shop.setMode('none');
      assert.match(await start(''), /No global alert channel: nobody will be told if JourneyGuard itself cannot run checks/);
      assert.doesNotMatch(await start(`alerts: [{ type: webhook, name: Agency, url: "${url('agency')}" }]`), /No global alert channel/);
    });
  });
});
