import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { buildMessage, dispatchTo, translateRun } from '../src/alerts/index.js';
import { ConfigError, normalizeConfig } from '../src/config.js';
import { diagnose } from '../src/diagnose.js';
import { Engine } from '../src/engine.js';
import { NOT_REACHED } from '../src/i18n.js';
import { label, LABELS, relabel } from '../src/presets/options.js';
import { resolveSites } from '../src/resolve.js';
import { listen } from '../src/server.js';
import type { Language, RunResult, StageResult } from '../src/types.js';
import { withTable, type Sent } from './helpers/table.js';

const LANGS: Language[] = ['en', 'el', 'es'];
const GREEK = /[\u0370-\u03ff\u1f00-\u1fff]/;
const stage = (name: string, status: StageResult['status'], extra: Partial<StageResult> = {}): StageResult => ({ name, status, durationMs: 1, steps: [], ...extra });

/** As it is written to a file or sent to a webhook: without the keys that hold nothing. */
const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** A failed checkout as an installation in this language stores it. */
function storedRun(lang: Language): RunResult {
  const run: RunResult = {
    id: 'r1', siteId: 's', siteName: 'Κατάστημα Α', siteUrl: 'https://a.example', journeyId: 'woocommerce', journeyName: label(lang, 'wooJourney'),
    status: 'failed', startedAt: '2026-12-16T10:00:00.000Z', durationMs: 1, attempts: 2, failedStage: label(lang, 'checkout'), info: {}, hints: [],
    stages: [
      stage(label(lang, 'website'), 'passed'),
      stage(label(lang, 'addToCart'), 'warning', { reason: 'Slow page: 9.2s to load' }),
      stage(label(lang, 'checkout'), 'failed', { error: 'HTTP 500 on https://a.example/checkout/' }),
      stage(label(lang, 'payment'), 'not_tested', { reason: NOT_REACHED.failed[lang](label(lang, 'checkout')) }),
      stage(label(lang, 'placeOrder'), 'not_tested', { reason: label(lang, 'safeMode') }),
    ],
    evidence: { url: 'https://a.example/checkout/', httpStatus: 500, consoleErrors: [], failedRequests: [], title: 'WordPress › Error', textSample: 'There has been a critical error on this website.' },
  };
  return { ...run, hints: diagnose(run, lang) };
}

describe('a stored run in the words of another reader', () => {
  test('no name or reason of the presets appears twice in one language, so each can be found again', () => {
    for (const lang of LANGS) {
      const texts = Object.keys(LABELS).map((key) => label(lang, key as keyof typeof LABELS));
      assert.deepEqual(texts.filter((x, i) => texts.indexOf(x) !== i), [], lang);
    }
    assert.equal(relabel('Ταμείο', 'el', 'es'), 'Proceso de compra');
    assert.equal(relabel('Ταμείο', 'en', 'es'), 'Ταμείο', 'only a name in the report language is one of the presets');
  });

  test('from every language to every other one: exactly the run an installation in that language would have stored', () => {
    assert.ok(storedRun('en').hints.length);
    for (const from of LANGS) for (const to of LANGS) assert.deepEqual(asJson(translateRun(storedRun(from), from, to)), storedRun(to), `${from} -> ${to}`);
    const run = storedRun('el');
    assert.equal(translateRun(run, 'el', 'el'), run);
    translateRun(run, 'el', 'en');
    assert.deepEqual(run, storedRun('el'), 'the stored run itself does not change');
  });

  test('"not reached" because a stage could not be tested', () => {
    for (const from of LANGS) for (const to of LANGS) {
      const reason = NOT_REACHED.untested[from](label(from, 'checkout'));
      const run = { ...storedRun(from), stages: [stage(label(from, 'payment'), 'not_tested', { reason })] };
      assert.equal(translateRun(run, from, to).stages[0]!.reason, NOT_REACHED.untested[to](label(to, 'checkout')));
    }
  });

  test('names the owner wrote stay as they are; the sentence around them is translated', () => {
    const run: RunResult = {
      ...storedRun('el'), journeyName: 'Εγγραφή στο newsletter', failedStage: 'Άνοιγμα φόρμας', hints: [{ id: 'unknown-rule', severity: 'info', title: 'T', detail: 'D' }],
      stages: [stage('Άνοιγμα φόρμας', 'failed', { error: 'x' }), stage('Αποστολή', 'not_tested', { reason: 'Δεν εκτελέστηκε, γιατί απέτυχε το βήμα «Άνοιγμα φόρμας»' })],
    };
    const es = translateRun(run, 'el', 'es');
    assert.deepEqual([es.journeyName, es.failedStage, es.stages.map((s) => s.name)], ['Εγγραφή στο newsletter', 'Άνοιγμα φόρμας', ['Άνοιγμα φόρμας', 'Αποστολή']]);
    assert.equal(es.stages[1]!.reason, 'No se ejecutó porque falló el paso «Άνοιγμα φόρμας»');
    assert.deepEqual(es.hints, run.hints);
  });

  test('a message to an English reader of a Greek installation is the one an English installation sends, in every form', () => {
    const opts = { publicUrl: 'https://monitor.example', downForMs: 7_200_000, toldStages: ['Payment'] };
    for (const kind of ['failure', 'reminder', 'worse', 'recovery', 'untested', 'login-started', 'monitor', 'monitor-recovered'] as const) {
      assert.deepEqual(asJson(buildMessage(translateRun(storedRun('el'), 'el', 'en'), kind, 'en', opts)), asJson(buildMessage(storedRun('en'), kind, 'en', opts)), kind);
    }
    const { text, telegramHtml, emailHtml } = buildMessage(translateRun(storedRun('el'), 'el', 'en'), 'failure', 'en', opts);
    for (const form of [text, telegramHtml, emailHtml]) assert.doesNotMatch(form.replaceAll('Κατάστημα Α', ''), GREEK);
  });
});

describe('language: on a channel', () => {
  const webhook = (name: string, extra: object = {}) => ({ type: 'webhook', name, url: `https://hooks.example/${name}`, ...extra });
  const file = (global: object[], site: object = {}, settings: object = {}) => ({ settings, alerts: global, sites: [{ name: 'A', url: 'https://a.example', journeys: [{ preset: 'website' }], ...site }] });
  const problems = (raw: object): string[] => {
    try {
      normalizeConfig(raw, {});
    } catch (e) {
      assert.ok(e instanceof ConfigError, String(e));
      return e.problems;
    }
    return [];
  };

  test('is kept at every level; empty or an unset variable means the report language', () => {
    const config = normalizeConfig(file([webhook('g', { language: 'en' })], { alerts: [webhook('s', { language: 'el' })], journeys: [{ preset: 'website', alerts: [webhook('j', { language: '${NOT_SET:-es}' })] }] }), {});
    assert.deepEqual(resolveSites(config)[0]!.journeys[0]!.alerts.map((a) => a.language), ['es', 'el', 'en']);
    for (const language of ['', null, '${NOT_SET}']) assert.equal(normalizeConfig(file([webhook('g', { language })]), {}).alerts[0]!.language, undefined);
  });

  test('another value never keeps the monitor from starting: a warning at its place, and the language of the settings', () => {
    const raw = file([webhook('g', { language: 'gr' })], { alerts: [webhook('s', { language: '${READS}' })], journeys: [{ preset: 'website', alerts: [webhook('j', { language: { el: true } })] }] });
    const config = normalizeConfig(raw, { READS: 'greek' });
    const rest = 'is not known here, use en, el or es; this channel gets the language of the settings';
    assert.deepEqual(config.warnings, [`alerts[0].language: "gr" ${rest}`, `sites[0].alerts[0].language: "\${READS}" ${rest}`, `sites[0].journeys[0].alerts[0].language: this value ${rest}`]);
    assert.deepEqual(resolveSites(config)[0]!.journeys[0]!.alerts.map((a) => a.language), [undefined, undefined, undefined]);
  });

  test('messages about JourneyGuard itself: the names in them are in the language of the channel, the log is in the report language', async () => {
    const received: Record<string, { event: string; journey: { name: string }; stages: { name: string }[] }[]> = {};
    const hook = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        (received[req.url!.slice(1)] ??= []).push(JSON.parse(data));
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    try {
      const channel = (name: string, more: object = {}) => ({ type: 'webhook', name, url: `http://127.0.0.1:${port}/${name}`, ...more });
      const config = normalizeConfig(file([channel('owner'), channel('agency', { language: 'en' })], {}, { language: 'el' }), {});
      const titles: string[] = [];
      const engine = new Engine(config, resolveSites(config), { onAlert: (title) => titles.push(title) });
      const track = (run: RunResult) => (engine as unknown as { trackMonitorHealth: (r: RunResult) => Promise<void> }).trackMonitorHealth(run);
      for (let i = 0; i < 3; i++) await track({ ...storedRun('el'), monitorError: 'no browser' });
      await track(storedRun('el'));
      const names = (lang: Language) => [label(lang, 'wooJourney'), ...storedRun(lang).stages.map((s) => s.name)];
      for (const [name, lang] of [['owner', 'el'], ['agency', 'en']] as const) {
        assert.deepEqual(received[name]!.map((m) => m.event), ['monitor', 'monitor-recovered']);
        for (const m of received[name]!) assert.deepEqual([m.journey.name, ...m.stages.map((s) => s.name)], names(lang), name);
      }
      assert.equal(titles.length, 2);
      for (const title of titles) assert.match(title, GREEK);
    } finally {
      hook.close();
    }
  });

  test('on a site or a journey it does nothing, as in 0.2.0: the file loads, and a warning says where it belongs', () => {
    const raw = file([webhook('g')], { language: 'el', journeys: [{ preset: 'website', language: 'el' }] });
    const { warnings } = normalizeConfig(raw, {});
    assert.equal(warnings!.length, 2);
    assert.match(warnings![0]!, /^sites\[0\]\.language: ignored, a site has no language of its own\. Put "language:" on the alert channels/);
    assert.match(warnings![1]!, /^sites\[0\]\.journeys\[0\]\.language: ignored, a journey has no language/);
    assert.deepEqual(normalizeConfig(raw, {}, { skipAlerts: true }).warnings, [], '--no-alerts: nobody reads a message');
  });

  test('one destination listed twice gets one message, in the language of the most specific entry', () => {
    const { journeys, alerts } = resolveSites(normalizeConfig(file([webhook('g', { language: 'en' })], { alerts: [webhook('g', { language: 'el' })] }), {}))[0]!;
    assert.deepEqual([alerts.map((a) => a.language), journeys[0]!.alerts.map((a) => a.language)], [['el'], ['el']]);
  });

  test('a message is worded once per language, and the results keep the order of the channels', async () => {
    const titles: string[] = [];
    const hook = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        titles.push(`${req.url} ${(JSON.parse(data) as { title: string }).title}`);
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    try {
      const worded: Language[] = [];
      const build = (lang: Language) => {
        worded.push(lang);
        return { ...buildMessage(storedRun(lang), 'test', lang), title: lang };
      };
      const channels = ([['a', 'en'], ['b', undefined], ['c', 'en'], ['d', 'el']] as const).map(([name, language]) => ({ type: 'webhook' as const, name, url: `http://127.0.0.1:${port}/${name}`, language }));
      assert.deepEqual((await dispatchTo(channels, build, 'el')).map((r) => [r.channel, r.ok]), [['a', true], ['b', true], ['c', true], ['d', true]]);
      assert.deepEqual(titles.sort(), ['/a en', '/b el', '/c en', '/d el']);
      assert.deepEqual(worded.sort(), ['el', 'en']);
    } finally {
      hook.close();
    }
  });
});

type Payload = Sent & { journey: { name: string }; failedStage?: string; stages: { name: string; reason?: string }[]; hints: { id: string; title: string }[] };

describe('every message of the table reaches each channel in its own language', () => {
  /** A Greek installation: "hook" (global) has no language, "english" and "spanish" have their own. */
  const inThree = (body: Parameters<typeof withTable>[0], settings: object = {}) =>
    withTable(async (t) => {
      t.language('el');
      await body(t);
    }, { language: 'el', ...settings }, { site: (channel) => ({ alerts: [{ ...channel('english'), language: 'en' }, { ...channel('spanish'), language: 'es' }] }) });
  /** What was sent since the last call, by channel: every channel got the same events. */
  const taker = (sent: Sent[]) => () => {
    const of = (to: string) => sent.filter((m) => m.to === to) as Payload[];
    const [el, en, es] = [of('hook'), of('english'), of('spanish')];
    sent.length = 0;
    assert.deepEqual([en.map((m) => m.event), es.map((m) => m.event)], [el.map((m) => m.event), el.map((m) => m.event)]);
    assert.match(el.map((m) => m.text).join('\n'), GREEK);
    assert.doesNotMatch(JSON.stringify([en, es]), GREEK);
    return { el, en, es };
  };

  test('R1, R9, R10, R3: fail:Payment, +1d, fail:Payment, fail:Products, pass', async () => {
    await inThree(async (t) => {
      const take = taker(t.sent);
      await t.play('fail:Payment, +1d, fail:Payment, fail:Products, pass');
      const { el, en, es } = take();
      assert.deepEqual(en.map((m) => m.event), ['failure', 'reminder', 'worse', 'recovery']);
      assert.deepEqual([el, en, es].map((l) => l[0]!.failedStage), ['Πληρωμή', 'Payment', 'Pago']);
      assert.deepEqual([el, en, es].map((l) => l[0]!.journey.name), (['el', 'en', 'es'] as const).map((lang) => label(lang, 'wooJourney')));
      assert.match(en[1]!.title, /is still not working \(1 day/);
      assert.match(el[2]!.text, /Τώρα αποτυγχάνει και: Προϊόντα\. Είχε ήδη αναφερθεί: Πληρωμή\./);
      assert.match(en[2]!.text, /Now also failing: Products\. Reported earlier: Payment\./);
      assert.match(es[2]!.text, /Ahora también falla: Productos\. Ya se había avisado de: Pago\./);
      assert.match(es[3]!.title, /vuelve a funcionar$/);
    });
  });

  test('R4: fail:Cart, login -> "working again" for every reader, decided on the stored names; R5: the login page is back', async () => {
    await inThree(async (t) => {
      const take = taker(t.sent);
      assert.deepEqual(await t.play('login, fail:Cart, login'), ['-', 'failure+failure+failure', 'recovery+recovery+recovery']);
      assert.match(take().en[1]!.title, /is working again$/);
      assert.deepEqual(await t.play('fail:Checkout, login'), ['failure+failure+failure', 'login-back+login-back+login-back']);
      take();
    });
  });

  test('R6 and R8: the login notice, and the reminder of a journey that could not be tested, with its reason', async () => {
    await inThree(async (t) => {
      const take = taker(t.sent);
      await t.play('pass, login, +2d, login');
      const { en, es } = take();
      assert.deepEqual(en.map((m) => m.event), ['login-started', 'untested']);
      assert.equal(en[0]!.hints[0]!.title, 'The checkout asks visitors to log in');
      assert.equal(es[0]!.hints[0]!.title, 'El proceso de compra pide a los visitantes que inicien sesión');
      await t.reset();
      await t.play('blocked:Checkout, +2d, blocked:Checkout');
      assert.match(take().en[0]!.text, /Checkout: A firewall stopped the check\./);
    });
  });

  test('R12: the payment notice is worded per reader, the names of the methods are those of the shop', async () => {
    await inThree(async (t) => {
      const take = taker(t.sent);
      await t.play('pass, pass, pass, no-card, no-card');
      const { el, en, es } = take();
      assert.deepEqual([el, en, es].map((l) => l.map((m) => m.event)), [['payment-change'], ['payment-change'], ['payment-change']]);
      for (const [m] of [el, en, es]) assert.match(m!.text, /[«“]Card[»”][\s\S]*Cash on delivery/);
      assert.match(en[0]!.title, /“Card” is no longer offered at checkout/);
      assert.match(es[0]!.text, /Se ofrecen ahora: Cash on delivery/);
      assert.deepEqual([en[0]!.stages[3]!.name, es[0]!.stages[3]!.name], ['Checkout', 'Proceso de compra']);
    });
  });

  test('R11: an outage during quiet hours', async () => {
    await inThree(async (t) => {
      const take = taker(t.sent);
      assert.deepEqual(await t.play('@02:00, fail:Checkout, @03:00, pass, @08:00, pass'), ['-', '-', 'quiet-outage+quiet-outage+quiet-outage']);
      const { el, en, es } = take();
      assert.match(el[0]!.title, /δεν λειτουργούσε από 02:00 έως 03:00/);
      assert.match(en[0]!.title, /“Shop checkout \(WooCommerce\)” did not work from 02:00 to 03:00, during your quiet hours\. It works now\./);
      assert.match(es[0]!.title, /«Compra en la tienda \(WooCommerce\)» no funcionó de 02:00 a 03:00/);
    }, { timezone: 'Europe/Athens', quietHours: '23:00-08:00' });
  });

  test('the state stays in the report language, whoever was told; one channel that accepts is enough', async () => {
    await inThree(async (t) => {
      t.refusing.add('hook');
      await t.play('fail:Payment, fail:Products');
      const s = (await t.state())!;
      assert.deepEqual([s.lang, s.alerted, s.failedStage, s.toldStages, s.undelivered], ['el', 'failure', 'Πληρωμή', ['Πληρωμή', 'Προϊόντα'], ['hook']]);
      assert.equal(t.sent.length, 4);
    });
  });
});
