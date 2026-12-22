import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../src/config.js';
import { resolveSites } from '../src/resolve.js';
import { Engine } from '../src/engine.js';
import { shop, runWith, stageStatus, useDemoShop } from './helpers/demo.js';

useDemoShop();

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
