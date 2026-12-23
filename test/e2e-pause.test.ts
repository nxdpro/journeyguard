import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.js';
import { normalizeConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { readPauses, withoutPause, withPause, writePauses } from '../src/pause.js';
import { resolveSites } from '../src/resolve.js';
import { createServer, listen } from '../src/server.js';
import { shop, useDemoShop } from './helpers/demo.js';
import type { RunResult } from '../src/types.js';

useDemoShop();

const HOUR = 3_600_000;
/** A check that takes about two seconds before it reaches the checkout. */
const slow = { name: 'Slow checkout', steps: [{ goto: '/' }, { waitFor: 2000 }, { goto: '/checkout/' }] };

/** The demo shop, broken, with a channel that keeps what it receives. */
async function withBrokenShop(body: (e: { dir: string; hook: string; events: string[] }) => Promise<void>): Promise<void> {
  const events: string[] = [];
  const hook = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      events.push((JSON.parse(data) as { event: string }).event);
      res.end('ok');
    });
  });
  const port = await listen(hook, '127.0.0.1', 0);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-pause-e2e-'));
  shop.setMode('checkout');
  try {
    await body({ dir, hook: `http://127.0.0.1:${port}/`, events });
  } finally {
    shop.setMode('none');
    hook.close();
    await rm(dir, { recursive: true, force: true });
  }
}

/** Runs a command in this process and keeps what it prints. */
async function command(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const [log, error] = [console.log, console.error];
  const [out, err]: [string[], string[]] = [[], []];
  console.log = (line: unknown) => out.push(String(line));
  console.error = (line: unknown) => err.push(String(line));
  try {
    return { code: await main(args), out: out.join('\n'), err: err.join('\n') };
  } finally {
    [console.log, console.error] = [log, error];
  }
}

describe('a pause with real checks', () => {
  test('a check that starts before a pause and ends inside it does not count, also when the pause was short; the next one after it does', async () => {
    await withBrokenShop(async ({ dir, hook, events }) => {
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0 },
        alerts: [{ type: 'webhook', url: hook }],
        sites: [{ name: 'Demo', url: shop.url, journeys: [slow, { name: 'Home', steps: [{ goto: '/' }] }] }],
      });
      const dropped: string[] = [];
      const engine = new Engine(config, resolveSites(config), { onDropped: (run) => dropped.push(run.journeyName) });
      const skipped: string[] = [];
      const site = engine.sites[0]!;
      const targets = site.journeys.map((journey) => ({ site, journey }));
      const run = (list = targets) => engine.run(list, { skipped: ({ journey }) => skipped.push(journey.name) });
      const pause = async (on: boolean) => {
        const { entries } = await readPauses(dir);
        await writePauses(dir, on ? withPause(entries, [site.id], HOUR, Date.now()) : withoutPause(entries, [site.id], Date.now()));
      };

      const first = run();
      await new Promise((r) => setTimeout(r, 1000));
      await pause(true);
      assert.deepEqual([await first, dropped, skipped.splice(0)], [[], ['Slow checkout'], ['Slow checkout', 'Home']]);
      assert.deepEqual(await engine.store.readState(), {});
      assert.deepEqual(await readdir(engine.store.runsDir(site.id, site.journeys[0]!.id)).catch(() => []), [], 'no screenshot stays behind');
      assert.ok(!engine.isPending(site.id, site.journeys[0]!.id));
      await pause(false);

      const second = run([targets[0]!]);
      await new Promise((r) => setTimeout(r, 800));
      await pause(true);
      await pause(false);
      assert.deepEqual([await second, skipped.splice(0)], [[], ['Slow checkout']]);
      assert.deepEqual(events, []);

      assert.equal((await engine.dueTargets()).length, 2);
      assert.deepEqual((await run()).map((r) => r.status), ['failed', 'passed']);
      assert.deepEqual([events, skipped], [['failure'], []]);
    });
  });

  test('run --due after `resume`: a journey that runs once a day and was checked just before the pause is checked once more, and tells what the deployment broke', async () => {
    await withBrokenShop(async ({ dir, hook, events }) => {
      const file = path.join(dir, 'journeyguard.yml');
      await writeFile(file, JSON.stringify({ settings: { dataDir: dir, timeout: '4s', retries: 0 }, alerts: [{ type: 'webhook', url: hook }], sites: [{ name: 'Demo', url: shop.url, journeys: [{ name: 'Checkout page', interval: '24h', steps: [{ goto: '/checkout/' }] }] }] }));
      const run = (...args: string[]) => command(...args, '-c', file);
      shop.setMode('none');
      assert.equal((await run('run', '--due')).code, 0);
      assert.match((await run('run', '--due')).out, /Nothing is due yet/);
      await run('pause');
      shop.setMode('checkout');
      await run('resume');
      assert.equal((await run('run', '--due')).code, 1);
      assert.deepEqual(events, ['failure']);
      assert.match((await run('run', '--due')).out, /Nothing is due yet/);
    });
  });

  test('run --due: a pause that begins during the only check -> no result, no alert, exit code 0; the next call checks it', async () => {
    await withBrokenShop(async ({ dir, hook, events }) => {
      const file = path.join(dir, 'journeyguard.yml');
      await writeFile(file, JSON.stringify({ settings: { dataDir: dir, timeout: '4s', retries: 0 }, alerts: [{ type: 'webhook', url: hook }], sites: [{ name: 'Demo', url: shop.url, journeys: [slow] }] }));
      const check = command('run', '--due', '-c', file);
      await new Promise((r) => setTimeout(r, 1000));
      await writePauses(dir, withPause([], ['demo'], HOUR, Date.now()));
      const { code, out } = await check;
      assert.equal(code, 0);
      assert.match(out, /Demo › Slow checkout: the site was paused during this check, so the result does not count\.$/);
      assert.deepEqual(events, []);
      await command('resume', '-c', file);
      assert.equal((await command('run', '--due', '-c', file)).code, 1);
      assert.deepEqual(events, ['failure']);
    });
  });

  test('run, run --due and "Run now" during a pause: by hand it is checked and nothing is sent; by cron it is not checked', async () => {
    await withBrokenShop(async ({ dir, hook, events }) => {
      const file = path.join(dir, 'journeyguard.yml');
      await writeFile(file, JSON.stringify({
        settings: { dataDir: dir, timeout: '4s', retries: 0 },
        alerts: [{ type: 'webhook', url: hook }],
        sites: [{ name: 'Demo', url: shop.url, journeys: [{ name: 'Checkout page', interval: '24h', steps: [{ goto: '/checkout/' }] }] }],
      }));
      const run = (...args: string[]) => command(...args, '-c', file);
      await run('pause');
      const due = await run('run', '--due');
      assert.equal(due.code, 0);
      assert.match(due.out, /^Demo is paused until [^\n]+\.$/);
      const dueJson = await run('run', '--due', '--json');
      assert.deepEqual([dueJson.code, dueJson.out], [0, '[]']);
      assert.match(dueJson.err, /Demo is paused until/);

      const manual = await run('run');
      assert.equal(manual.code, 1, 'a broken shop is not reported as fine');
      assert.match(manual.out, /Demo is paused until .*\nYou asked for a check, so it runs all the same\. No alerts are sent\..*FAILED/s);
      assert.equal((JSON.parse((await run('run', '--json')).out) as RunResult[])[0]!.status, 'failed');

      const config = normalizeConfig({ settings: { dataDir: dir, timeout: '4s', retries: 0 }, alerts: [{ type: 'webhook', url: hook }], sites: [{ name: 'Demo', url: shop.url, journeys: [{ name: 'Checkout page', interval: '24h', steps: [{ goto: '/checkout/' }] }] }] });
      const sites = resolveSites(config);
      const engine = new Engine(config, sites);
      const server = createServer({ config, sites, engine });
      const port = await listen(server, '127.0.0.1', 0);
      try {
        const answer = await fetch(`http://127.0.0.1:${port}/api/run/${sites[0]!.id}/${sites[0]!.journeys[0]!.id}`, { method: 'POST', headers: { 'x-journeyguard-action': 'run' } });
        assert.equal(((await answer.json()) as { status: string }).status, 'failed');
        assert.match(await (await fetch(`http://127.0.0.1:${port}/`)).text(), /Checks are paused until .*Run now&quot; still checks/s);
      } finally {
        server.close();
      }
      assert.deepEqual(events, []);

      await run('resume');
      const after = await run('run', '--due');
      assert.equal(after.code, 1, 'checked again at once, although the journey runs once a day and was checked by hand');
      assert.deepEqual(events, ['failure']);
      assert.match((await run('run', '--due')).out, /Nothing is due yet/);
    });
  });
});
