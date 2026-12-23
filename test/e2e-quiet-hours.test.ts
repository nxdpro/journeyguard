import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { main } from '../src/cli.js';
import { loadConfig, normalizeConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { resolveSites } from '../src/resolve.js';
import { buildViews } from '../src/report.js';
import { listen } from '../src/server.js';
import { Store } from '../src/store.js';
import { until } from './helpers/until.js';
import { dataDir, shop, useDemoShop } from './helpers/demo.js';

useDemoShop();

describe('quiet hours and reminders with real checks', () => {
  const HOUR = 3_600_000;
  type Sent = { event: string; title: string; text: string; quietOutage?: boolean; status: string; failedStage?: string };

  /** An engine for the demo shop whose owner sleeps now, for another hour; `clock.ahead` moves its clock. */
  async function asleep(body: (e: { engine: Engine; sent: Sent[]; clock: { ahead: number } }) => Promise<void>): Promise<void> {
    const sent: Sent[] = [];
    const hook = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        sent.push(JSON.parse(data));
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const clockTime = (ms: number) => new Date(ms).toISOString().slice(11, 16);
    const clock = { ahead: 0 };
    try {
      const config = normalizeConfig({
        settings: { dataDir, timeout: '4s', retries: 0, timezone: 'UTC', quietHours: `${clockTime(Date.now() - HOUR)}-${clockTime(Date.now() + HOUR)}` },
        alerts: [{ type: 'webhook', url: `http://127.0.0.1:${port}/` }],
        sites: [{ name: 'Demo', url: shop.url, journeys: [{ preset: 'woocommerce', interval: '24h' }] }],
      });
      await body({ engine: new Engine(config, resolveSites(config), {}, { save: true, alert: true, now: () => Date.now() + clock.ahead }), sent, clock });
    } finally {
      hook.close();
    }
  }

  test('a shop that breaks and is repaired while its owner sleeps; then one that is still broken in the morning', async () => {
    await asleep(async ({ engine, sent, clock }) => {
      shop.setMode('checkout');
      await engine.runAll();
      assert.equal((await engine.dueTargets(Date.now())).length, 0);
      assert.equal((await engine.dueTargets(Date.now() + HOUR)).length, 1, 'checked again when quiet hours end, although it runs once a day');
      shop.setMode('none');
      await engine.runAll();
      assert.equal(sent.length, 0, 'nothing is sent in quiet hours');
      clock.ahead = 2 * HOUR;
      await engine.runAll();
      assert.deepEqual(sent.map((m) => [m.event, m.quietOutage, m.status]), [['recovery', true, 'passed']]);
      assert.match(sent[0]!.title, /did not work from \d\d:\d\d to \d\d:\d\d, during your quiet hours\. It works now\.$/);

      clock.ahead = 0;
      shop.setMode('checkout');
      await engine.runAll();
      assert.equal(sent.length, 1);
      clock.ahead = 2 * HOUR;
      await engine.runAll();
      await engine.runAll();
      assert.deepEqual(sent.slice(1).map((m) => [m.event, m.failedStage]), [['failure', 'Checkout']]);
      assert.match(sent[1]!.text, /Not working since /);

      // The site goes down on top of it, and a day later it still is.
      shop.setMode('down');
      await engine.runAll();
      assert.match(sent[2]!.text, /Now also failing: Website\. Reported earlier: Checkout\./);
      const state = await engine.store.readState();
      for (const s of Object.values(state)) for (const key of ['failingSince', 'alertedAt', 'remindedAt'] as const) s[key] = new Date(Date.parse(s[key]!) - 24 * HOUR).toISOString();
      await engine.store.writeState(state);
      await engine.runAll();
      shop.setMode('none');
      await engine.runAll();
      assert.deepEqual(sent.slice(2).map((m) => m.event), ['worse', 'reminder', 'recovery']);
      assert.match(sent[3]!.title, /is still not working \(1 day\)$/);
      assert.equal((await engine.dueTargets()).length, 0);
    });
  });

  test('while a message waits, `run`, the log of `start` and the dashboard say so', async () => {
    const hour = (ms: number) => new Date(ms).toISOString().slice(11, 16);
    const file = path.join(dataDir, 'waits.yml');
    await writeFile(file, `settings: { dataDir: ./waits, timeout: 4s, retries: 0, timezone: UTC, quietHours: "${hour(Date.now() - HOUR)}-${hour(Date.now() + HOUR)}", dashboard: { port: 0 } }
alerts: [{ type: webhook, url: "http://127.0.0.1:9/" }]
sites: [{ name: Demo, url: "${shop.url}", journeys: [{ preset: woocommerce }] }]
`);
    shop.setMode('checkout');
    const { log } = console;
    const out: string[] = [];
    console.log = (line: unknown) => out.push(String(line));
    try {
      assert.equal(await main(['run', '-c', file]), 1);
      assert.match(out.join('\n'), /^Quiet hours, not sent before \d+ \w+ \d{4}, \d\d:\d\d UTC: .*Demo: .* journey failed$/m);
    } finally {
      console.log = log;
    }
    const config = await loadConfig(file);
    const [view] = await buildViews(resolveSites(config), new Store(config.settings.dataDir));
    assert.ok(Date.parse(view!.waiting!) > Date.now());
    // A journey that has never been checked is checked as soon as `start` runs.
    await rm(config.settings.dataDir, { recursive: true, force: true });
    const started = spawn(process.execPath, ['dist/src/bin.js', 'start', '-c', file], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      let said = '';
      started.stdout.on('data', (data) => (said += data));
      await until(() => /WAITING/.test(said) || started.exitCode !== null);
      assert.match(said, /^\S+Z WAITING .*Demo: .* journey failed \(quiet hours, until \d+ \w+ \d{4}, \d\d:\d\d UTC\)$/m);
    } finally {
      started.kill();
      shop.setMode('none');
    }
  });
});
