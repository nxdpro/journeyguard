import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { loadConfig, normalizeConfig } from '../src/config.js';
import { PRESET_NAMES, PRESET_OPTIONS } from '../src/presets/index.js';

type Block = Record<string, unknown>;
const channel = { type: 'discord', webhookUrl: 'https://discord.example/x' };
const warnings = ({ file = {}, settings = {}, site = {}, journey = {}, alert = {} }: Record<string, Block>) =>
  normalizeConfig({ settings, alerts: [channel], sites: [{ name: 'A', url: 'https://a.example', alerts: [{ ...channel, ...alert }], journeys: [{ preset: 'website', ...journey }], ...site }], ...file }, {}).warnings;

describe('settings that JourneyGuard does not know', () => {
  test('a slip is a warning that names the setting that was meant; the file still loads', () => {
    for (const [blocks, where, meant] of [
      [{ settings: { quitHours: '23:00-08:00' } }, 'settings.quitHours', 'quietHours'],
      [{ settings: { remindEvry: 'off' } }, 'settings.remindEvry', 'remindEvery'],
      [{ site: { globalAlert: false } }, 'sites[0].globalAlert', 'globalAlerts'],
      [{ site: { alert: [] } }, 'sites[0].alert', 'alerts'],
      [{ site: { maintenence: [] } }, 'sites[0].maintenence', 'maintenance'],
      [{ site: { quiet_hours: 'off' } }, 'sites[0].quiet_hours', 'quietHours'],
      [{ journey: { remindevery: 'off' } }, 'sites[0].journeys[0].remindevery', 'remindEvery'],
      [{ alert: { langauge: 'el' } }, 'sites[0].alerts[0].langauge', 'language'],
      [{ file: { maintainance: [] } }, 'maintainance', 'maintenance'],
    ] as [Record<string, Block>, string, string][]) {
      assert.deepEqual(warnings(blocks), [`${where}: ignored, there is no such setting here (did you mean "${meant}"?)`]);
    }
  });

  test('the blocks below them are checked too: options of a preset, steps, a channel of a journey, dashboard, report, browser, viewport', () => {
    const at = 'sites[0].journeys[0].';
    for (const [blocks, where, meant] of [
      [{ journey: { preset: 'woocommerce', options: { paymentMemry: false } } }, `${at}options.paymentMemry`, 'paymentMemory'],
      [{ journey: { preset: 'woocommerce', options: { expectPayment: ['Stripe'] } } }, `${at}options.expectPayment`, 'expectPayments'],
      [{ journey: { preset: 'woocommerce', options: { productURL: 'x' } } }, `${at}options.productURL`, 'productUrl'],
      [{ journey: { options: { page: ['/a/'] } } }, `${at}options.page`, 'pages'],
      [{ journey: { alerts: [{ ...channel, nmae: 'A' }] } }, `${at}alerts[0].nmae`, 'name'],
      [{ journey: { preset: undefined, name: 'J', steps: [{ goto: '/', timout: '5s' }] } }, `${at}steps[0].timout`, 'timeout'],
      [{ journey: { preset: undefined, name: 'J', stages: [{ name: 'S', steps: [{ goto: '/', optionl: true }] }] } }, `${at}stages[0].steps[0].optionl`, 'optional'],
      [{ journey: { preset: undefined, name: 'J', stages: [{ nam: 'S', name: 'S', steps: [{ goto: '/' }] }] } }, `${at}stages[0].nam`, 'name'],
      [{ settings: { dashboard: { pasword: 'x' } } }, 'settings.dashboard.pasword', 'password'],
      [{ settings: { dashboard: { publcUrl: 'x' } } }, 'settings.dashboard.publcUrl', 'publicUrl'],
      [{ settings: { report: { brandname: 'x' } } }, 'settings.report.brandname', 'brandName'],
      [{ settings: { browser: { headles: true } } }, 'settings.browser.headles', 'headless'],
      [{ settings: { viewport: { widht: 1 } } }, 'settings.viewport.widht', 'width'],
    ] as [Record<string, Block>, string, string][]) {
      assert.deepEqual(warnings(blocks), [`${where}: ignored, there is no such setting here (did you mean "${meant}"?)`]);
    }
    assert.match(warnings({ journey: { options: { paymentMemory: false } } })!.join('|'), /options\.paymentMemory: ignored, .*\(known: pages, ssl, sslMinDays\)$/, 'an option of another preset');
  });

  test('the list of options of every preset holds each option that its code reads, and no other', async () => {
    assert.deepEqual(Object.keys(PRESET_OPTIONS), PRESET_NAMES);
    for (const [preset, options] of Object.entries(PRESET_OPTIONS)) {
      const code = await readFile(path.join('src/presets', `${preset}.ts`), 'utf8');
      const read = new Set([...code.matchAll(/\bopt[A-Z]\w+\(options, '(\w+)'/g)].map((m) => m[1]!));
      assert.deepEqual([...options].sort(), [...read].sort(), preset);
    }
  });

  test('a preset that is written as a variable: its options are not judged', () => {
    const raw = { alerts: [channel], sites: [{ name: 'A', url: 'https://a.example', journeys: [{ preset: '${KIND}', options: { payment: false } }] }] };
    assert.deepEqual(normalizeConfig(raw, { KIND: 'shopify' }).warnings, []);
  });

  test('a short word is not taken for another one, and a key that is an address is not repeated', () => {
    assert.match(warnings({ journey: { tags: {} } })!.join('|'), /tags: ignored, .*\(known: name, preset, /);
    const said = warnings({ journey: { 'https://hooks.slack.com/services/T0/B0/verysecrettoken': 1 } })!.join('|');
    assert.match(said, /^sites\[0\]\.journeys\[0\]\.a key that looks like an address, a token or a password: ignored/);
    assert.doesNotMatch(said, /slack|secret/);
  });

  test('a setting in the wrong place says where it belongs, and is told once', () => {
    assert.deepEqual(warnings({ alert: { quietHours: 'off' } }), ['sites[0].alerts[0].quietHours: ignored, there is no such setting here (it is set per site or for all sites, not per channel)']);
    assert.deepEqual(warnings({ file: { language: 'el' } }), ['language: ignored, there is no such setting here (write it under "settings:")']);
    assert.deepEqual(warnings({ journey: { preset: 'woocommerce', paymentMemory: false } }), ['sites[0].journeys[0].paymentMemory: ignored, there is no such setting here (write it under "options:")']);
    assert.match(warnings({ site: { enabled: false } })!.join('|'), /^sites\[0\]\.enabled: ignored, .* \(known: name, url, journeys, [^|]*$/);
    for (const blocks of [{ settings: { alerts: [] } }, { settings: { tz: 'UTC' } }, { site: { language: 'el' } }, { journey: { language: 'el' } }, { journey: { timezone: 'UTC' } }]) assert.equal(warnings(blocks as unknown as Record<string, Block>)!.length, 1);
  });

  test('no warning for a block that is only repeated with an anchor, for the examples, and for the YAML in the docs', async () => {
    assert.deepEqual(warnings({ file: { 'x-common': {} } }), []);
    const warningsOf = (raw: unknown) => normalizeConfig(raw, new Proxy({}, { get: () => 'https://x.example/a' }) as NodeJS.ProcessEnv).warnings!;
    const unknown = (raw: unknown) => warningsOf(raw).filter((w) => w.includes('no such setting'));
    for (const file of await readdir('examples')) assert.deepEqual(unknown(parse(await readFile(path.join('examples', file), 'utf8'))), [], file);
    const site = { name: 'A', url: 'https://a.example', journeys: [{ preset: 'website' }] };
    let blocks = 0;
    let journeys = 0;
    for (const file of (await readdir('docs')).filter((name) => name.endsWith('.md'))) {
      for (const [, block] of (await readFile(path.join('docs', file), 'utf8')).matchAll(/^```yaml\n([\s\S]*?)^```/gm)) {
        const raw = parse(block!) as Block;
        if (raw && !Array.isArray(raw) && !raw.sites && Array.isArray(raw.journeys)) {
          // The journeys of a site: every option in them exists, and does something as it is written.
          const said = warningsOf({ alerts: [{ ...channel, name: 'Shop manager' }], sites: [{ ...site, journeys: raw.journeys }] });
          assert.deepEqual(said, [], block);
          journeys++;
        }
        if (!raw || Array.isArray(raw) || !(raw.sites || raw.settings || raw.alerts)) continue;
        for (const s of (raw.sites ?? []) as Block[]) if (!Array.isArray(s.journeys) || !(s.journeys as Block[])[0]?.preset) s.journeys = site.journeys;
        try {
          assert.deepEqual(unknown({ sites: [site], ...raw }), [], block);
          blocks++;
        } catch (e) {
          // A fragment can name a channel that is defined in another one; that is not what is asked here.
          if ((e as Error).name !== 'ConfigError') throw e;
        }
      }
    }
    assert.ok(blocks > 3);
    assert.ok(journeys > 2);
  });

  test('quiet hours that cover the day in place of the night: a warning; a siesta or a morning is none', () => {
    const swapped = (hours: string) => warnings({ settings: { timezone: 'UTC' }, site: { quietHours: hours } });
    for (const hours of ['08:00-23:00', '07:00-22:00']) assert.deepEqual(swapped(hours), [`sites[0].quietHours: ${hours} holds the messages of the whole day, not those of the night (did you swap "from" and "to"?)`]);
    for (const hours of ['23:00-08:00', '00:00-09:00', '14:00-17:00', '20:00-10:00', 'off']) assert.deepEqual(swapped(hours), [], hours);
  });

  test('a wrong indentation: after the words of the parser, what it usually is', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-yaml-'));
    try {
      await writeFile(path.join(dir, 'a.yml'), 'alerts:\n  - type: slack\n     name: A\n');
      await assert.rejects(loadConfig(path.join(dir, 'a.yml')), /YAML syntax error in [\s\S]* at line 2, [\s\S]*\n    Usually a line there, or just before or after it, starts too far to the left or to the right\.$/);
      // The parser quotes the line, and an alias or a tag by its name. Any of them can be a password.
      for (const [text, says] of [
        ['alerts:\n  - type: email\n    smtp: smtp://u:HIDDEN@h.example\n     from: a\n', /YAML syntax error in \S+ [^\n]+ at line \d, column \d+\n/],
        ['settings:\n  dashboard:\n    password: *HIDDEN\n', /YAML syntax error in \S+ Unresolved alias [^\n]+ at line 3\n/],
        ['settings:\n  dashboard:\n    password: "HIDDEN" HIDDEN\n', /YAML syntax error in \S+ [^\n]+ at line 3, column \d+\n/],
      ] as [string, RegExp][]) {
        await writeFile(path.join(dir, 'a.yml'), text);
        const said = await loadConfig(path.join(dir, 'a.yml')).then(() => 'loaded', (e: Error) => e.message);
        assert.match(said, says);
        assert.doesNotMatch(said, /HIDDEN/);
      }
      await writeFile(path.join(dir, 'a.yml'), 'settings:\n  dashboard:\n    password: !HIDDEN\nsites: [{ name: A, url: "https://a.example", journeys: [{ preset: website }] }]\n');
      assert.deepEqual((await loadConfig(path.join(dir, 'a.yml'))).warnings, ['YAML: Unresolved tag at line 3, column 15']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
