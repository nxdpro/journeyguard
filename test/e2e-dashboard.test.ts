import { describe, test } from 'node:test';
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
import { main } from '../src/cli.js';
import type { RunResult } from '../src/types.js';
import { shop, dataDir, makeConfig, useDemoShop } from './helpers/demo.js';

useDemoShop();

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
