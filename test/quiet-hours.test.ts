import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildMessage, checkAgainAt, inLanguage } from '../src/alerts/index.js';
import { normalizeConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { dateTime, humanDuration } from '../src/i18n.js';
import { renderJourney } from '../src/render.js';
import { buildViews, renderReport } from '../src/report.js';
import { resolveSites } from '../src/resolve.js';
import { Scheduler } from '../src/scheduler.js';
import { listen } from '../src/server.js';
import { stateKey, type JourneyState } from '../src/store.js';
import { isQuiet, isTimeZone, nextLocalTime, parseClock, parseQuietHours, parseRemindEvery } from '../src/timewindow.js';
import type { Config, RunResult } from '../src/types.js';
import { ATHENS, withTable } from './helpers/table.js';
import { ticksOf, until } from './helpers/until.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const at = (time: string) => Date.parse(time);
/** When the journey is checked again because of a held message. */
const again = (s: JourneyState | undefined) => {
  const time = checkAgainAt(s);
  return time === undefined ? undefined : iso(time);
};
const NIGHT = { timezone: ATHENS, quietHours: '23:00-08:00' };
const NIGHT_BUT_FAILURES = { timezone: ATHENS, quietHours: { from: '23:00', to: '08:00', failures: 'send' } };

describe('times of the day in a time zone', () => {
  const night = parseQuietHours('23:00-08:00')!;
  const end = (time: string, tz = ATHENS) => iso(nextLocalTime(at(time), night.to, tz));

  test('the range crosses midnight, begins with its first minute and is over at its last', () => {
    // Athens is two hours ahead of UTC in winter.
    const quiet = (time: string) => isQuiet(night, ATHENS, at(`2026-12-16T${time}Z`));
    assert.deepEqual([quiet('20:59:59'), quiet('21:00:00'), quiet('00:00:00'), quiet('05:59:59'), quiet('06:00:00')], [false, true, true, true, false]);
    const siesta = parseQuietHours('14:00-17:00')!;
    assert.deepEqual([11, 12, 14, 15].map((h) => isQuiet(siesta, ATHENS, at(`2026-12-16T${h}:30:00Z`))), [false, true, true, false]);
  });

  test('the end is at the same local time on the nights the clocks change', () => {
    assert.equal(end('2026-12-16T00:00:00Z'), '2026-12-16T06:00:00.000Z');
    assert.equal(end('2027-03-27T22:00:00Z'), '2027-03-28T05:00:00.000Z', 'forward: one hour less to wait');
    assert.equal(end('2026-10-24T22:00:00Z'), '2026-10-25T06:00:00.000Z', 'back: one hour more');
    assert.equal(end('2026-12-16T06:00:00Z'), '2026-12-17T06:00:00.000Z', 'strictly after the given time');
    assert.equal(end('2026-12-16T00:00:00Z', 'America/New_York'), '2026-12-16T13:00:00.000Z');
  });

  test('an end that the clocks skip is over once they have moved', () => {
    const q = parseQuietHours('23:00-03:30')!;
    for (const from of ['2027-03-27T21:00:00Z', '2027-03-28T00:30:00Z']) assert.equal(iso(nextLocalTime(at(from), q.to, ATHENS)), '2027-03-28T01:00:00.000Z');
    assert.ok(!isQuiet(q, ATHENS, at('2027-03-28T01:00:00Z')));
    assert.equal(iso(nextLocalTime(at('2027-03-28T01:00:00Z'), q.to, ATHENS)), '2027-03-29T00:30:00.000Z');
  });

  test('an end in the hour that comes twice: the next one after the given time', () => {
    const { to } = parseQuietHours('23:00-03:30')!;
    assert.deepEqual(['2026-10-25T00:00:00Z', '2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z'].map((time) => iso(nextLocalTime(at(time), to, ATHENS))), ['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z', '2026-10-26T01:30:00.000Z']);
  });

  test('what may be written in the file, and what is said about the rest', () => {
    assert.deepEqual([parseClock('23:00'), parseClock('7:30'), parseClock('00:00')], [1380, 450, 0]);
    assert.deepEqual(parseQuietHours(' 22:30 - 7:00 '), { from: 1350, to: 420, failures: 'hold' });
    assert.deepEqual(parseQuietHours({ from: '23:00', to: '08:00', failures: 'send' }), { from: 1380, to: 480, failures: 'send' });
    assert.deepEqual(['off', 'no', false, undefined, null, ''].map(parseQuietHours), [null, null, null, undefined, undefined, undefined]);
    assert.ok(parseQuietHours('08:00-00:00'), '16 hours are allowed');
    const wrong: [unknown, RegExp][] = [
      ['night', /"night" is not a time range; write it as 23:00-08:00/],
      ['23-8', /"23" is not a time of day; write it as HH:MM/],
      ['23:00-24:00', /"24:00" is not a time of day/],
      ['08:00-08:00', /same time/],
      ['01:00-23:00', /22 hours of silence a day; .*at most 16 hours \(did you swap/],
      [{ from: '23:00' }, /both "from" and "to"/],
      [{ from: '23:00', to: '08:00', failures: 'page' }, /use "hold" .* or "send"/],
      [{ from: '23:00', to: '08:00', failure: 'send' }, /unknown setting "failure"/],
      [['23:00', '08:00'], /write it as 23:00-08:00, or off/],
    ];
    for (const [value, message] of wrong) assert.throws(() => parseQuietHours(value), message);
    assert.deepEqual(['24h', '2d', '90m', 'off', false, 0, ''].map(parseRemindEvery), [DAY, 2 * DAY, 1.5 * HOUR, 0, 0, 0, undefined]);
    assert.throws(() => parseRemindEvery('30m'), /once an hour would be noise/);
    for (const value of [24, 'daily']) assert.throws(() => parseRemindEvery(value), /is not understood; .*24h or 2d, or off/);
    assert.deepEqual([ATHENS, 'UTC', 'Europe/Athen', '', 3].map(isTimeZone), [true, true, false, false, false]);
  });

  test('how long an outage lasts, in words', () => {
    const say = (ms: number) => (['en', 'el', 'es'] as const).map((lang) => humanDuration(ms, lang));
    assert.deepEqual(say(30_000), ['less than a minute', 'λιγότερο από ένα λεπτό', 'menos de un minuto']);
    assert.deepEqual(say(61 * 60_000), ['1 hour 1 minute', '1 ώρα και 1 λεπτό', '1 hora y 1 minuto']);
    assert.deepEqual(say(7.4 * HOUR), ['7 hours', '7 ώρες', '7 horas']);
    assert.deepEqual(say(51 * HOUR), ['2 days 3 hours', '2 ημέρες και 3 ώρες', '2 días y 3 horas']);
    assert.deepEqual(say(24.5 * HOUR), ['1 day', '1 ημέρα', '1 día']);
    assert.deepEqual(say(23.2 * DAY), ['23 days', '23 ημέρες', '23 días']);
  });
});

describe('the settings timezone, quietHours and remindEvery', () => {
  const file = (settings: object, site: object = {}, journey: object = {}, top: object = {}) => ({
    settings,
    sites: [{ name: 'A', url: 'https://a.example', journeys: [{ preset: 'website', ...journey }], ...site }, { name: 'B', url: 'https://b.example', journeys: [{ preset: 'website' }] }],
    ...top,
  });
  const resolve = (...args: Parameters<typeof file>) => resolveSites(normalizeConfig(file(...args)));
  const problems = (...args: Parameters<typeof file>): string[] => {
    try {
      normalizeConfig(file(...args));
    } catch (e) {
      return (e as { problems: string[] }).problems;
    }
    return [];
  };

  test('without the new keys: a reminder a day, no quiet hours, no time zone needed', () => {
    const [a] = resolve({});
    assert.deepEqual([a!.journeys[0]!.remindEveryMs, a!.quietHours, a!.timezone], [DAY, undefined, undefined]);
  });

  test('settings hold for every site; a site and a journey can say something else, or off', () => {
    const [a, b] = resolve({ ...NIGHT, remindEvery: '2d' }, { quietHours: 'off', timezone: 'Europe/Madrid', remindEvery: '12h' }, { remindEvery: 'off' });
    assert.deepEqual([a!.quietHours, a!.timezone, a!.journeys[0]!.remindEveryMs], [undefined, 'Europe/Madrid', 0]);
    assert.deepEqual([b!.quietHours, b!.timezone, b!.journeys[0]!.remindEveryMs], [{ from: 1380, to: 480, failures: 'hold' }, ATHENS, 2 * DAY]);
    assert.equal(resolve({ remindEvery: 'off' }, { remindEvery: '12h' })[0]!.journeys[0]!.remindEveryMs, 12 * HOUR);
    assert.equal(resolve({ quietHours: 'off' })[0]!.quietHours, undefined);
  });

  test('quiet hours need a time zone: said once, never guessed; a site may bring its own', () => {
    const needed = /^settings\.timezone: required when quietHours or maintenance is used, e\.g\. timezone: Europe\/Athens/;
    for (const list of [problems({ quietHours: '23:00-08:00' }, { quietHours: '22:00-07:00' }), problems({}, { quietHours: '22:00-07:00' })]) {
      assert.equal(list.length, 1);
      assert.match(list[0]!, needed);
    }
    assert.deepEqual(problems({}, { quietHours: '22:00-07:00', timezone: ATHENS }), []);
    assert.equal(problems({}, { quietHours: '22:00-07:00', timezone: 'Athens' }).length, 1, 'a wrong name is one mistake, not two');
    assert.deepEqual(problems({ quietHours: '23:00-08:00', timezone: 'Athens' }), ['settings.timezone: "Athens" is not a time zone name; use an IANA name such as Europe/Athens, Europe/Nicosia, Europe/Madrid or UTC']);
  });

  test('another spelling of timezone is explained; it stops the file only when the time zone is needed', () => {
    assert.deepEqual(problems({ quietHours: '23:00-08:00', timeZone: ATHENS }), ['settings.timeZone: write this key as "timezone" (all lower-case)']);
    assert.deepEqual(normalizeConfig(file({ tz: ATHENS })).warnings, ['settings.tz: ignored. Write this key as "timezone" (all lower-case)']);
  });

  test('a file from before, where a time zone was ignored, keeps loading: a mistake in it is a warning until quiet hours need it', () => {
    const warnings = (...args: Parameters<typeof file>) => normalizeConfig(file(...args)).warnings ?? [];
    assert.match(warnings({ timezone: 'Athens' }).join(), /^settings\.timezone: "Athens" is not a time zone name; .* \(ignored: no quiet hours or maintenance windows are set\)$/);
    assert.match(warnings({}, { timezone: 'Athens' }).join(), /^sites\[0\]\.timezone: /);
    assert.match(warnings({}, {}, { timezone: ATHENS }).join(), /^sites\[0\]\.journeys\[0\]\.timezone: this is set per site/);
    assert.match(warnings({}, {}, {}, { timezone: ATHENS }).join(), /^timezone: write it under "settings:"/);
    assert.equal(problems(NIGHT, {}, {}, { timezone: ATHENS }).length, 1);
    assert.equal(problems({}, {}, {}, { timezone: ATHENS, quietHours: '23:00-08:00' }).length, 2, 'both keys are in the wrong place');
  });

  test('a mistake names its place; a key in a place where it does nothing is not ignored', () => {
    assert.match(problems({}, { remindEvery: '30m' })[0]!, /^sites\[0\]\.remindEvery: /);
    assert.match(problems({}, {}, { remindEvery: 'daily' })[0]!, /^sites\[0\]\.journeys\[0\]\.remindEvery: /);
    assert.deepEqual(problems({}, {}, { quietHours: 'off' }), ['sites[0].journeys[0].quietHours: this is set per site or under settings, not per journey']);
    assert.deepEqual(problems({}, {}, {}, { quietHours: '23:00-08:00' }), ['quietHours: write it under "settings:" (for every site) or under a site']);
  });
});

describe('reminders, "it got worse" and quiet hours', () => {
  test('R9: fail:Checkout, +1d x7 -> a reminder a day for a week, then one a week; pass -> closed, and the next outage starts again', async () => {
    await withTable(async (t) => {
      const week = Array(7).fill('+1d, fail:Checkout').join(', ');
      assert.deepEqual(await t.play(`fail:Checkout, fail:Checkout, ${week}`), ['failure', '-', ...Array(7).fill('reminder')]);
      assert.deepEqual(await t.play(week), ['-', '-', '-', '-', '-', '-', 'reminder']);
      assert.equal((await t.state())!.alerted, 'failure', 'the alert stays open');
      assert.deepEqual(await t.play(`pass, ${week}`), ['recovery', 'failure', ...Array(6).fill('reminder')]);
    });
  });

  test('R9: a run that is seconds short of a day still reminds; hook:down -> the reminder is due again; blocked:Checkout -> none', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Checkout, +23h, fail:Checkout'), ['failure', '-']);
      assert.deepEqual(await t.play('+1d, blocked:Checkout, hook:down, fail:Checkout, hook:up, fail:Checkout, fail:Checkout'), ['-', '-', 'reminder', '-']);
      const s = (await t.state())!;
      // As if the last message had gone out a day ago, less the minute that a scheduler can be early.
      await t.reset({ ...s, remindedAt: iso(t.now() + 15 * 60_000 - DAY + 60_000) });
      assert.deepEqual(await t.play('fail:Checkout'), ['reminder']);
      // The slack is a tenth of the 15 minutes between two checks, not more.
      await t.reset({ ...s, remindedAt: iso(t.now() + 15 * 60_000 - DAY + 100_000) });
      assert.deepEqual(await t.play('fail:Checkout'), ['-']);
    });
  });

  test('R9: remindEvery off -> one alert per outage; 6h -> as asked; 3d -> days 3, 6, 9, then weekly', async () => {
    await withTable(async (t) => assert.deepEqual(await t.play('fail:Checkout, +9d, fail:Checkout'), ['failure', '-']), { remindEvery: 'off' });
    await withTable(async (t) => assert.deepEqual(await t.play('fail:Checkout, +6h, fail:Checkout, +6h, fail:Checkout'), ['failure', 'reminder', 'reminder']), { remindEvery: '6h' });
    await withTable(async (t) => {
      const days = Array(16).fill('+1d, fail:Checkout').join(', ');
      const played = await t.play(`fail:Checkout, ${days}`);
      assert.deepEqual(played.flatMap((e, day) => (e === 'reminder' ? [day] : [])), [3, 6, 9, 16]);
    }, { remindEvery: '3d' });
    // Longer than a week stays as asked after the first week.
    await withTable(async (t) => assert.deepEqual(await t.play(`fail:Checkout${', +10d, fail:Checkout'.repeat(2)}, +7d, fail:Checkout, +3d, fail:Checkout`), ['failure', 'reminder', 'reminder', '-', 'reminder']), { remindEvery: '10d' });
  });

  test('R9: the text says that it is a reminder, how long it has been broken and how reminders end (en, el, es)', async () => {
    const says = {
      en: [/^⏰ Demo: Shop checkout \(WooCommerce\) is still not working \(2 days 3 hours\)$/, /Reminder: this problem has not been fixed yet\. Not working for 2 days 3 hours\./, /Reminders stop by themselves/],
      el: [/εξακολουθεί να μη λειτουργεί \(2 ημέρες και 3 ώρες\)$/, /Δεν λειτουργεί εδώ και 2 ημέρες και 3 ώρες\./, /Οι υπενθυμίσεις σταματούν/],
      es: [/sigue sin funcionar \(2 días y 3 horas\)$/, /Lleva 2 días y 3 horas sin funcionar\./, /Los recordatorios se detienen/],
    };
    await withTable(async (t) => {
      for (const lang of ['en', 'el', 'es'] as const) {
        t.language(lang);
        await t.reset();
        assert.deepEqual(await t.play('fail:Checkout, +2d, +3h, fail:Checkout'), ['failure', 'reminder']);
        const m = t.sent.at(-1)!;
        assert.match(m.title, says[lang][0]!);
        assert.match(m.text, says[lang][1]!);
        assert.match(m.text, says[lang][2]!);
        assert.match(m.text, /HTTP 500|500/, 'with the fault this run saw');
      }
    });
  });

  test('R10: fail:Payment, fail:Products, fail:Products, fail:Checkout, fail:Website -> worse for Products and for Website, once each; closed only when Payment was seen working', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Payment, fail:Products, fail:Products, fail:Checkout, fail:Payment, fail:Website, fail:Products'), ['failure', 'worse', '-', '-', '-', 'worse', '-']);
      assert.match(t.sent[1]!.title, /^❌ Demo: Shop checkout \(WooCommerce\) got worse/);
      assert.match(t.sent[1]!.text, /Now also failing: Products\. Reported earlier: Payment\./);
      assert.match(t.sent[1]!.text, /Failed at: Products/);
      assert.match(t.sent[2]!.text, /Now also failing: Website\. Reported earlier: Payment, Products\./);
      assert.deepEqual(await t.play('blocked:Payment, pass, fail:Payment, fail:Products'), ['-', 'recovery', 'failure', 'worse'], 'a new outage starts from its own alert');
    });
  });

  test('R10: it counts as a reminder; hook:down -> it is due again; remindEvery off does not switch it off; the next reminder names the stage that fails then', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Payment, +20h, hook:down, fail:Cart, hook:up, fail:Cart, +20h, fail:Cart, +5h, fail:Payment'), ['failure', '-', 'worse', '-', 'reminder']);
      assert.match(t.sent.at(-1)!.text, /Failed at: Payment/);
      await t.reset();
      assert.deepEqual(await t.play('fail:Cart, +1d, fail:Payment, fail:Products'), ['failure', 'reminder', 'worse']);
      assert.match(t.sent.at(-1)!.text, /Reported earlier: Cart, Payment\./, 'the reminder told about the payment');
    });
    await withTable(async (t) => assert.deepEqual(await t.play('fail:Payment, fail:Cart'), ['failure', 'worse']), { remindEvery: 'off' });
  });

  test('the new messages in Telegram and email form: the same facts, names escaped, the screenshot with reminder and worse only', () => {
    const run: RunResult = {
      id: 'r', siteId: 's', siteName: 'A & B', siteUrl: 'https://a.example', journeyId: 'j', journeyName: 'Shop <1>',
      status: 'failed', failedStage: 'Products', startedAt: '2026-03-04T10:00:00Z', durationMs: 1, attempts: 1,
      stages: [{ name: 'Products', status: 'failed', durationMs: 1, steps: [], error: 'HTTP 500' }], hints: [], info: {},
    };
    const opts = { screenshotPath: '/tmp/failure.png', timezone: ATHENS };
    const cases = [
      { m: buildMessage(run, 'reminder', 'en', { ...opts, downForMs: 2 * DAY }), says: ['still not working (2 days)', 'Not working for 2 days.', 'Reminders stop by themselves'], picture: true },
      { m: buildMessage(run, 'worse', 'en', { ...opts, toldStages: ['Payment'] }), says: ['got worse', 'Now also failing: Products. Reported earlier: Payment.'], picture: true },
      { m: buildMessage(run, 'failure', 'en', { ...opts, since: '2026-03-04T00:00:00Z' }), says: ['Not working since 4 Mar 2026, 02:00 EET.'], picture: true },
      {
        m: buildMessage({ ...run, status: 'passed', stages: [] }, 'recovery', 'en', { ...opts, quietOutage: { from: '2026-03-04T00:00:00Z', to: '2026-03-04T01:10:00Z', count: 1, inQuietHours: true } }),
        says: ['did not work from 02:00 to 03:10, during your quiet hours. It works now.', 'You were not told at the time'],
        picture: false,
      },
    ];
    for (const { m, says, picture } of cases) {
      for (const body of [m.telegramHtml, m.emailHtml, `${m.title}\n${m.text}`]) for (const text of says) assert.ok(body.includes(text), `${m.kind}: ${text}`);
      for (const html of [m.telegramHtml, m.emailHtml]) assert.ok(html.includes('A &amp; B') && html.includes('Shop &lt;1&gt;') && !html.includes('<1>'), m.kind);
      assert.deepEqual([m.screenshotPath !== undefined, m.emailHtml.includes('cid:failure-screenshot')], [picture, picture], m.kind);
    }
  });

  test('R10 in Greek and Spanish', async () => {
    await withTable(async (t) => {
      t.language('el');
      await t.play('fail:Payment, fail:Products');
      assert.match(t.sent.at(-1)!.text, /Τώρα αποτυγχάνει και: Προϊόντα\. Είχε ήδη αναφερθεί: Πληρωμή\./);
      await t.reset();
      t.language('es');
      await t.play('fail:Payment, fail:Products');
      assert.match(t.sent.at(-1)!.text, /Ahora también falla: Products\. Ya se había avisado de: Payment\./);
    });
  });

  test('state of 0.2.0 with an open alert: no burst after the upgrade, the first reminder a day later, "it got worse" from then on', async () => {
    await withTable(async (t) => {
      const old = iso(t.now() - 21 * DAY);
      await t.reset({ status: 'failed', since: old, lastRunAt: old, lastRunId: 'r-old', alerted: 'failure', failingSince: old, failedStage: 'Payment', guestPassed: [], lang: 'en' });
      assert.deepEqual(await t.play('fail:Checkout, fail:Checkout, fail:Products'), ['-', '-', 'worse']);
      await t.reset({ status: 'failed', since: iso(t.now() - DAY), lastRunAt: old, lastRunId: 'r-old', alerted: 'failure', failingSince: iso(t.now() - DAY), failedStage: 'Payment', guestPassed: [], lang: 'en' });
      assert.deepEqual(await t.play('fail:Payment, +23h, fail:Payment, +1h, fail:Payment, pass'), ['-', '-', 'reminder', 'recovery']);
    });
  });

  test('another report language: the told stages are forgotten with their names, the reminder clock is not', () => {
    const s = { lang: 'en', alerted: 'failure', alertedAt: 'x', toldStages: ['Payment'], quietOutage: { from: 'a', to: 'b', count: 1, stage: 'Payment' } } as unknown as JourneyState;
    const el = inLanguage(s, 'el')!;
    assert.deepEqual([el.toldStages, el.quietOutage, el.alertedAt], [undefined, { from: 'a', to: 'b', count: 1, stage: undefined }, 'x']);
  });

  test('R1 held: @02:00 fail, @08:00 fail -> the alert at 08:00, saying since when; the reminder clock starts there', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Checkout, fail:Checkout'), ['-', '-']);
      const s = (await t.state())!;
      assert.deepEqual([s.alerted, again(s)], [undefined, '2026-03-02T06:00:00.000Z']);
      assert.deepEqual(await t.play('@08:00, fail:Checkout, fail:Checkout'), ['failure', '-']);
      assert.match(t.sent[0]!.text, /Not working since 2 Mar 2026, 02:00 EET\./);
      assert.equal((await t.state())!.held, undefined);
      assert.deepEqual(await t.play('@07:45, fail:Checkout, @08:00, fail:Checkout'), ['-', 'reminder']);
    }, NIGHT);
  });

  test('R3 held: @22:00 fail, @01:00 pass, @08:00 pass -> "working again" at 08:00 with the 3 hours it lasted; broken again at 04:00 -> a new failure alert at 08:00 that names both; repaired again by then -> one "working again"', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@22:00, fail:Checkout, @01:00, pass, pass, @08:00, pass'), ['failure', '-', '-', 'recovery']);
      assert.match(t.sent[1]!.text, /Downtime: 3 hours$/m);
      assert.deepEqual(await t.play('@22:00, fail:Checkout, @01:00, pass, @04:00, fail:Payment, @08:00, fail:Payment, @20:00, fail:Payment, @22:00, pass'), ['failure', '-', '-', 'failure', '-', 'recovery']);
      assert.match(t.sent.at(-2)!.text, /Not working since [^\n]*04:00 EET\.\n[^\n]*did not work from [^\n]*22:00 EET to [^\n]*01:00 EET\. That was over before this new problem began\./);
      assert.match(t.sent.at(-1)!.text, /Downtime: 18 hours$/m);
      assert.deepEqual(await t.play('@22:00, fail:Checkout, @01:00, pass, @04:00, fail:Payment, @05:00, pass, @08:00, pass, pass'), ['failure', '-', '-', '-', 'recovery', '-']);
      // The check at 08:00 cannot tell: the alert has waited for one night and does not wait for a second one.
      assert.deepEqual(await t.play('@22:00, fail:Checkout, @01:00, pass, @04:00, fail:Payment, @08:00, blocked:Website, @02:00, fail:Payment, pass'), ['failure', '-', '-', '-', 'failure', '-']);
    }, NIGHT);
  });

  test('R10 held: @22:00 fail:Payment, @02:00 fail:Website, @08:00 -> "it got worse" if that is still so, nothing if the website is back', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@22:00, fail:Payment, @02:00, fail:Website, @08:00, fail:Website'), ['failure', '-', 'worse']);
      await t.reset();
      assert.deepEqual(await t.play('@22:00, fail:Payment, @02:00, fail:Website, @08:00, fail:Payment'), ['failure', '-', '-']);
    }, NIGHT);
  });

  test('R6 and R8 held: the login notice and the "not tested" reminder come at 08:00', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('pass, @02:00, login, @08:00, login, login'), ['-', '-', 'login-started', '-']);
      await t.reset();
      assert.deepEqual(await t.play('@01:00, blocked:Website, +1d, blocked:Website, @08:00, blocked:Website'), ['-', '-', 'untested']);
      // The checkout failed and then asked for a login, and nobody was told of either: the notice says to look at it, once.
      await t.reset();
      assert.deepEqual(await t.play('pass, @02:00, fail:Checkout, login, @08:00, login, login, pass'), ['-', '-', '-', 'login-started', '-', '-']);
    }, NIGHT);
  });

  test('R12 held: the payment notice comes once after quiet hours if the method is still missing, never if it is offered again', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('pass, pass, pass, @02:00, no-card, no-card, no-card'), ['-', '-', '-', '-', '-', '-']);
      const { payments, held } = (await t.state())!;
      assert.equal(held!['payment-change'], '2026-03-02T06:00:00.000Z');
      assert.deepEqual([payments!.told, payments!.changes.map((c) => c.told)], [[], [undefined]], 'held is not told');
      assert.deepEqual(await t.play('@08:00, no-card, no-card, @02:00, no-card'), ['payment-change', '-', '-']);
      await t.reset();
      assert.deepEqual(await t.play('pass, pass, pass, @02:00, no-card, no-card, pass, @08:00, pass, no-card'), ['-', '-', '-', '-', '-', '-', '-', '-']);
      // Next to a held failure the notice waits as well: both are told in the morning.
      await t.reset();
      assert.deepEqual(await t.play('pass, pass, pass, @02:00, no-card, no-card, fail:Payment, @08:00, fail:Payment, no-card'), ['-', '-', '-', '-', '-', '-', 'failure', 'recovery+payment-change']);
    }, NIGHT);
  });

  test('R12 goes to the journey, the site and the global channels; one that refuses is named and the notice is not repeated', async () => {
    await withTable(async (t) => {
      t.refusing.add('client');
      const played = await t.play('pass, pass, pass, no-card, no-card, no-card');
      assert.deepEqual(played, ['-', '-', '-', '-', 'payment-change+payment-change', '-']);
      assert.deepEqual(t.sent.map((m) => m.to).sort(), ['hook', 'manager']);
      assert.deepEqual((await t.state())!.undelivered, ['client']);
    }, {}, { site: (channel) => ({ alerts: [channel('client')], journeys: [{ preset: 'woocommerce', alerts: [channel('manager')] }] }) });
  });

  test('R11: @02:00 fail, @03:00 pass, @08:00 pass -> one message with the times; it opens and closes nothing (en, el, es)', async () => {
    const says = {
      en: /^✅ Demo: “Shop checkout \(WooCommerce\)” did not work from 02:00 to 03:00, during your quiet hours\. It works now\.$/,
      el: /^✅ Demo: Η διαδρομή «.+» δεν λειτουργούσε από 02:00 έως 03:00, μέσα στις ώρες ησυχίας σας\. Τώρα λειτουργεί\.$/,
      es: /^✅ Demo: «.+» no funcionó de 02:00 a 03:00, durante tus horas de silencio\. Ahora funciona\.$/,
    };
    await withTable(async (t) => {
      for (const lang of ['en', 'el', 'es'] as const) {
        t.language(lang);
        await t.reset();
        assert.deepEqual(await t.play('@02:00, fail:Checkout, fail:Checkout, @03:00, pass, pass'), ['-', '-', '-', '-']);
        assert.ok(again(await t.state()), 'the journey is checked again when quiet hours end');
        assert.deepEqual(await t.play('@08:00, pass, pass, @02:00, pass, @08:00, pass'), ['quiet-outage', '-', '-', '-']);
        const m = t.sent.at(-1)!;
        assert.deepEqual([m.event, m.quietOutage], ['recovery', true]);
        assert.match(m.title, says[lang]);
        const s = (await t.state())!;
        assert.deepEqual([s.alerted, s.quietOutage, s.held, s.failingSince], [undefined, undefined, undefined, undefined]);
      }
    }, NIGHT);
  });

  test('R11: told days later -> the times with their dates, for one outage and for several (en, el, es)', async () => {
    const says = {
      en: / from 2 Mar 2026, 02:00 EET to 2 Mar 2026, 02:15 EET, during/,
      el: / από τις 2 Μαρ 2026, 02:00 EET έως τις 2 Μαρ 2026, 02:15 EET, μέσα/,
      es: / del 2 mar 2026, 02:00 EET al 2 mar 2026, 02:15 EET, durante/,
    };
    const several = {
      en: / 2 times between \d+ Mar 2026, 02:00 EET and \d+ Mar 2026, 02:45 EET, during/,
      el: / 2 φορές από τις \d+ Μαρ 2026, 02:00 EET έως τις \d+ Μαρ 2026, 02:45 EET, μέσα/,
      es: / 2 veces entre el \d+ mar 2026, 02:00 EET y el \d+ mar 2026, 02:45 EET, durante/,
    };
    for (const lang of ['en', 'el', 'es'] as const) {
      await withTable(async (t) => {
        t.language(lang);
        assert.deepEqual(await t.play('hook:down, @02:00, fail:Payment, pass, @08:00, pass, hook:up, +2d, pass'), ['-', '-', '-', 'quiet-outage']);
        assert.match(t.sent[0]!.title, says[lang]);
        await t.reset();
        await t.play('hook:down, @02:00, fail:Payment, pass, fail:Payment, pass, @08:00, pass, hook:up, +2d, pass');
        assert.match(t.sent.at(-1)!.title, several[lang]);
      }, NIGHT);
    }
  });

  test('R9 and R3 after a run with a clock that was ahead: reminders go on, and no wrong downtime is said', async () => {
    await withTable(async (t) => {
      const ahead = '2027-12-02T10:00:00.000Z';
      await t.reset({ status: 'failed', since: ahead, lastRunAt: ahead, lastRunId: 'r', alerted: 'failure', failingSince: ahead, failedStage: 'Payment', alertedAt: ahead, toldStages: ['Payment'] });
      assert.deepEqual(await t.play('fail:Payment, fail:Payment, +1d, fail:Payment, pass'), ['reminder', '-', 'reminder', 'recovery']);
      for (const m of t.sent) assert.doesNotMatch(m.text, /less than a minute|Not working for|Downtime/);
    });
  });

  test('R12: the notice gives its times on the clock of the site', async () => {
    await withTable(async (t) => {
      await t.play('pass, pass, pass, no-card, no-card');
      assert.match(t.sent[0]!.text, /2026, \d\d:\d\d EET/);
    }, { timezone: ATHENS });
  });

  test('R11: three outages in one night -> one message with the first start, the last end and the count', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@23:30, fail:Payment, pass, @02:00, fail:Website, pass, @05:00, fail:Products, pass, @08:00, pass'), ['-', '-', '-', '-', '-', '-', 'quiet-outage']);
      assert.match(t.sent[0]!.title, /stopped working 3 times between 23:30 and 05:15, during your quiet hours\. It works now\.$/);
    }, NIGHT);
  });

  test('R11: broken when quiet hours end -> the failure alert only, saying since when; it also names the outage that was over before', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Checkout, pass, @06:00, fail:Checkout, @08:00, fail:Checkout, pass'), ['-', '-', '-', 'failure', 'recovery']);
      assert.match(t.sent[0]!.text, /Not working since 2 Mar 2026, 06:00 EET\./);
      assert.match(t.sent[0]!.text, /“Shop checkout \(WooCommerce\)” did not work from 02:00 to 02:15, during your quiet hours\. That was over before this new problem began\.$/m);
      assert.doesNotMatch(t.sent[0]!.text, /works now|not told at the time/);
      assert.deepEqual(t.sent.map((m) => m.quietOutage), [undefined, undefined], 'a failure is not about an outage that is over');
      // The message about the night could not be sent, and the journey breaks again later that day.
      for (const morning of ['hook:down, @08:00, pass, hook:up', '@08:00, blocked:Website']) {
        await t.reset();
        assert.deepEqual(await t.play(`@02:00, fail:Payment, @03:00, pass, ${morning}, @09:00, fail:Payment, pass`), ['-', '-', '-', 'failure', 'recovery']);
        assert.match(t.sent.at(-2)!.text, /did not work from 02:00 to 03:00, during your quiet hours\. That was over/m);
      }
    }, NIGHT);
  });

  test('R11: a run that cannot see it working does not say so; "during your quiet hours" is said only when it is true', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Payment, pass, blocked:Checkout'), ['-', '-', '-']);
      assert.equal(again(await t.state()), '2026-03-02T06:00:00.000Z', 'the check in the morning is still needed');
      assert.deepEqual(await t.play('@08:00, blocked:Checkout, @09:00, pass'), ['-', 'quiet-outage']);
      assert.match(t.sent[0]!.title, /from 02:00 to 02:15, during your quiet hours/);
      // The night's fault was seen over only in the late morning.
      await t.reset();
      assert.deepEqual(await t.play('@02:00, fail:Payment, @08:00, blocked:Website, @10:00, pass'), ['-', '-', 'quiet-outage']);
      assert.match(t.sent[1]!.title, /did not work from 3 Mar 2026, 02:00 EET to 3 Mar 2026, 10:00 EET\. It works now\.$/);
      assert.doesNotMatch(t.sent[1]!.text, /Downtime/, 'the times say it');
    }, NIGHT);
  });

  test('R11 on a shop that asks for a login: it says what was seen, not that the shop works', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login, @02:00, fail:Checkout, login, @08:00, login'), ['-', '-', '-', 'quiet-outage']);
      assert.match(t.sent[0]!.title, /during your quiet hours\. The cart or the checkout page now loads again and asks customers to log in\.$/);
      assert.doesNotMatch(t.sent[0]!.text, /works now|working again/);
      assert.match(t.sent[0]!.text, /JourneyGuard cannot test beyond the login\./);
    }, NIGHT);
  });

  test('R11: hook:down in the morning -> it is due again; alerts:off -> nothing is sent and nothing is forgotten', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Checkout, pass, alerts:off, pass, alerts:on'), ['-', '-', '-']);
      assert.equal(again(await t.state()), '2026-03-02T06:00:00.000Z');
      assert.deepEqual(await t.play('@08:00, alerts:off, pass, alerts:on, hook:down, pass, hook:up, pass, pass'), ['-', '-', 'quiet-outage', '-']);
    }, NIGHT);
  });

  test('without quiet hours, an outage that no channel could be told about leaves no such message', async () => {
    await withTable(async (t) => assert.deepEqual(await t.play('hook:down, fail:Checkout, pass, hook:up, pass'), ['-', '-', '-']));
  });

  test('a journey that only ever runs at night: held once, sent the next night', async () => {
    await withTable(async (t) => assert.deepEqual(await t.play('@03:00, fail:Checkout, @03:00, fail:Checkout, @03:00, fail:Checkout'), ['-', 'failure', '-']), NIGHT);
  });

  const NIGHTS = (...runs: string[]) => runs.map((r) => (r.startsWith('hook') || r.startsWith('alerts') ? r : `@03:00, ${r}`)).join(', ');

  test('R1 held, then a night that could not tell or not send: blocked:Website, hook:down or alerts:off -> the alert in the next night, not held again', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play(NIGHTS('fail:Payment', 'blocked:Website', 'fail:Payment', 'blocked:Website', 'fail:Payment')), ['-', '-', 'failure', '-', '-']);
      await t.reset();
      assert.deepEqual(await t.play(NIGHTS('fail:Payment', 'hook:down', 'fail:Payment', 'hook:up', 'fail:Payment')), ['-', '-', 'failure']);
      await t.reset();
      assert.deepEqual(await t.play(NIGHTS('fail:Payment', 'alerts:off', 'fail:Payment', 'alerts:on', 'fail:Payment')), ['-', '-', 'failure']);
      // A second outage while the first is still untold: its alert tells about both, and has waited long enough.
      await t.reset();
      assert.deepEqual(await t.play(NIGHTS('fail:Payment', 'hook:down', 'pass', 'hook:up', 'fail:Payment', 'pass')), ['-', '-', 'failure', '-']);
      assert.match(t.sent.at(-1)!.text, /did not work from \d+ Mar 2026, 03:00 EET to \d+ Mar 2026, 03:00 EET\. That was over before this new problem began\.$/m);
      // Also when quiet hours ended in between with a check that could not tell.
      await t.reset();
      assert.deepEqual(await t.play('@02:00, fail:Payment, @08:00, blocked:Website, @23:00, fail:Payment'), ['-', '-', 'failure']);
    }, NIGHT);
  });

  test('every other message waits through one night at most too, whatever the second night could tell or send', async () => {
    await withTable(async (t) => {
      const cases: [before: string, night: string, sent: string][] = [
        ['', 'fail:Payment, pass', 'quiet-outage'],
        ['fail:Payment', 'pass', 'recovery'],
        ['fail:Payment', 'fail:Cart', 'worse'],
        ['pass', 'login', 'login-started'],
        ['pass, pass, pass, no-card', 'no-card', 'payment-change'],
      ];
      for (const [before, night, message] of cases) {
        const now = night.split(', ').at(-1)!;
        for (const second of ['@03:00, blocked:Website', `@03:00, alerts:off, ${now}, alerts:on`]) {
          await t.reset();
          const played = await t.play(`@12:00, ${before && `${before}, `}@03:00, ${night}, ${second}, @03:00, ${now}, ${now}`);
          assert.deepEqual(played.slice(-3), ['-', message, '-'], `${before} | ${night} | ${second}`);
        }
      }
    }, NIGHT);
  });

  test('a message that is no longer due does not open the next night for a new one', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Payment, @08:00, fail:Payment, pass, @02:00, fail:Payment'), ['-', 'failure', 'recovery', '-']);
      await t.reset();
      assert.deepEqual(await t.play('@12:00, fail:Payment, @02:00, fail:Cart, @08:00, fail:Payment, @02:00, fail:Cart'), ['failure', '-', '-', '-']);
      await t.reset();
      assert.deepEqual(await t.play('@12:00, fail:Payment, @02:00, pass, @08:00, fail:Payment, @02:00, pass'), ['failure', '-', 'failure', '-']);
      await t.reset();
      assert.deepEqual(await t.play('@12:00, pass, pass, pass, @02:00, no-card, no-card, @08:00, pass, @02:00, no-card, no-card'), ['-', '-', '-', '-', '-', '-', '-', '-']);
    }, NIGHT);
  });

  test('a night with a clock that was a year ahead does not hold the messages for a year', async () => {
    await withTable(async (t) => {
      const ahead = iso(t.now() + 365 * DAY);
      await t.reset({ status: 'failed', since: ahead, lastRunAt: ahead, lastRunId: 'r', failingSince: ahead, failedStage: 'Payment', guestPassed: [], lang: 'en', held: { failure: ahead } });
      assert.deepEqual(await t.play(NIGHTS('fail:Payment', 'fail:Payment')), ['-', 'failure']);
    }, NIGHT);
  });

  test('R11: the night the clocks go back -> the times with their time zones', async () => {
    await withTable(async (t) => {
      const days = Math.round((at('2026-10-24T10:00:00Z') - at('2026-03-01T08:00:00Z')) / DAY);
      assert.deepEqual(await t.play(`+${days}d, @03:45, fail:Payment, pass, pass, @08:00, pass`), ['-', '-', '-', 'quiet-outage']);
      assert.match(t.sent[0]!.title, /did not work from 25 Oct 2026, 03:45 \S+ to 25 Oct 2026, 03:00 \S+, during your quiet hours\./);
      const zones = [...t.sent[0]!.title.matchAll(/03:\d\d (\S+?),? /g)].map((m) => m[1]);
      assert.equal(new Set(zones).size, 2, t.sent[0]!.title);
    }, NIGHT);
  });

  test('failures: send -> the first alert and "it got worse" at night; the reminder, "working again" and the payment notice wait', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Payment, fail:Website, +1d, fail:Payment, @08:00, fail:Payment'), ['failure', 'worse', '-', 'reminder']);
      assert.deepEqual(await t.play('@02:00, pass, pass, pass, no-card, no-card, @08:00, no-card'), ['-', '-', '-', '-', '-', 'recovery+payment-change']);
    }, NIGHT_BUT_FAILURES);
  });

  test('R13, failures: send: @02:00 fail, pass, fail -> a second alert at once that names the first outage; its own "working again", with its own downtime, at 08:00', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Payment, @03:10, pass, @04:00, fail:Checkout, fail:Checkout, fail:Website'), ['failure', '-', 'failure', '-', 'worse']);
      assert.match(t.sent[1]!.text, /did not work from 02:00 to 03:10, during your quiet hours\. That was over before this new problem began\./);
      assert.doesNotMatch(t.sent[1]!.text, /Not working since/);
      assert.deepEqual(await t.play('@06:00, pass, @08:00, pass, pass'), ['-', 'recovery', '-']);
      assert.match(t.sent.at(-1)!.text, /Downtime: 2 hours$/m);
      // The reminder counts from the second alert, and a fault that begins right when quiet hours end is new too.
      assert.deepEqual(await t.play('@02:00, fail:Payment, pass, @08:00, fail:Payment, @02:00, fail:Payment, @08:00, fail:Payment'), ['failure', '-', 'failure', '-', 'reminder']);
    }, NIGHT_BUT_FAILURES);
  });

  test('R13: once the second alert was sent, the stage of the second outage is the one to see fixed; for a shop that asks for a login the first one is not said to have "worked again"', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@01:00, fail:Payment, @02:00, pass, @03:00, fail:Website, @08:00, blocked:Checkout'), ['failure', '-', 'failure', 'recovery']);
      await t.reset();
      assert.deepEqual(await t.play('@01:00, login, fail:Checkout, @02:00, login, @03:00, fail:Checkout'), ['-', 'failure', '-', 'failure']);
      assert.match(t.sent.at(-1)!.text, /did not work from 01:15 to 02:00, during your quiet hours\. That was over before this new problem began\./);
      assert.doesNotMatch(t.sent.at(-1)!.text, /worked again/);
    }, NIGHT_BUT_FAILURES);
  });

  test('R13: only the second outage has to be seen fixed, at the furthest stage it failed at, also before anybody was told about it; its time counts from its own start', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@22:00, fail:Checkout, @01:00, pass, @03:00, fail:Payment, @08:00, fail:Website, blocked:Checkout, pass'), ['failure', '-', '-', 'failure', '-', 'recovery']);
      await t.reset();
      assert.deepEqual(await t.play('@22:00, fail:Payment, @01:00, pass, @03:00, fail:Website, @08:00, blocked:Checkout, @10:00, fail:Website'), ['failure', '-', '-', 'recovery', 'failure']);
      assert.doesNotMatch(t.sent.at(-1)!.text, /Not working since|did not work from/);
    }, NIGHT);
  });

  test('R13: three outages in a night are counted; a journey that is only checked at night, broken one night and fine the next, is told every second night', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@22:00, fail:Payment, @23:30, pass, @00:30, fail:Payment, @01:00, pass, @02:00, fail:Website, @08:00, fail:Website'), ['failure', '-', '-', '-', '-', 'failure']);
      assert.match(t.sent.at(-1)!.text, /Not working since [^\n]*02:00 EET\.\n[^\n]*stopped working 2 times between [^\n]*22:00 EET and [^\n]*01:00 EET\. That was over/);
      await t.reset();
      assert.deepEqual(await t.play('@12:00, fail:Payment, @03:00, pass, @03:00, fail:Payment, @03:00, pass, @03:00, fail:Payment'), ['failure', '-', 'failure', '-', 'failure']);
    }, NIGHT);
  });

  test('R13: the check at the end of quiet hours still comes when the second outage was first seen by a check that may not send anything (--no-alerts)', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@22:00, fail:Payment, @01:00, pass, alerts:off, @03:00, fail:Payment'), ['failure', '-', '-']);
      assert.equal(again(await t.state()), '2026-03-02T06:00:00.000Z');
      assert.deepEqual(await t.play('alerts:on, @08:00, fail:Payment'), ['failure']);
    }, NIGHT);
  });

  test('R11: "it works now" is not said of an outage that is over while a later one goes on', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Website, @03:00, pass, @04:00, fail:Payment, @08:00, blocked:Checkout, fail:Payment'), ['-', '-', '-', '-', 'failure']);
      assert.match(t.sent[0]!.text, /Not working since [^\n]*04:00 EET\.\n[^\n]*did not work from 02:00 to 03:00, during your quiet hours\./);
      await t.reset();
      assert.deepEqual(await t.play('@02:00, fail:Website, @03:00, pass, @04:00, fail:Payment, @08:00, blocked:Checkout, pass'), ['-', '-', '-', '-', 'quiet-outage']);
      assert.match(t.sent.at(-1)!.title, /stopped working 2 times between [^\n]*02:00 EET and [^\n]*08:15 EET\. It works now\./);
    }, NIGHT);
  });

  test('R13: outages are counted from the last alert or the last "working again", not from the night before', async () => {
    await withTable(async (t) => {
      const night = '@22:00, fail:Payment, @01:00, pass, @03:00, fail:Payment, @08:00, fail:Payment';
      assert.deepEqual(await t.play(`${night}, @01:00, pass, @03:00, fail:Payment, @08:00, fail:Payment`), ['failure', '-', '-', 'failure', '-', '-', 'failure']);
      assert.match(t.sent.at(-1)!.text, /did not work from [^\n]*03:00 EET to [^\n]*01:00 EET\. That was over/);
      await t.reset();
      assert.deepEqual(await t.play(`@22:00, fail:Payment, @01:00, pass, @03:00, fail:Payment, @04:00, pass, @08:00, pass, ${night}`), ['failure', '-', '-', '-', 'recovery', 'failure', '-', '-', 'failure']);
      assert.match(t.sent.at(-1)!.text, /did not work from [^\n]*22:00 EET to [^\n]*01:00 EET\. That was over/);
    }, NIGHT);
  });

  test('R6, R11: website down and back, then the payment fails, then the checkout asks for a login -> the notice; what was held says that the page loads again, never "it works now"', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@10:00, pass, @02:00, fail:Website, @03:00, pass, @04:00, fail:Payment, @08:00, login, login'), ['-', '-', '-', '-', 'login-started', 'quiet-outage']);
      assert.match(t.sent.at(-1)!.title, /did not work from [^\n]* The cart or the checkout page now loads again and asks customers to log in\.$/);
      assert.doesNotMatch(t.sent.at(-1)!.title, /works now/);
    }, NIGHT);
  });

  test('an outage nobody was told about, and the report language changes: a check that gets past the stage of a later failure proves no repair', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Payment'), ['-']);
      t.language('el');
      assert.deepEqual(await t.play('@04:00, fail:Website, @08:00, blocked:Checkout, fail:Payment'), ['-', '-', 'failure']);
      assert.match(t.sent.at(-1)!.text, /02:00/);
    }, NIGHT);
  });

  test('R13: a check that could not test the journey in between proves no repair; a second alert that no channel accepted is due again; when that outage is over too, "working again" closes both in the morning', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Payment, blocked:Website, fail:Payment'), ['failure', '-', '-']);
      await t.reset();
      assert.deepEqual(await t.play('@02:00, fail:Payment, pass, hook:down, fail:Payment, hook:up, fail:Payment'), ['failure', '-', '-', 'failure']);
      await t.reset();
      assert.deepEqual(await t.play('@02:00, fail:Payment, pass, hook:down, fail:Payment, hook:up, @04:00, pass, @08:00, pass, pass'), ['failure', '-', '-', '-', 'recovery', '-']);
      assert.match(t.sent.at(-1)!.text, /Downtime: 2 hours$/m);
    }, NIGHT_BUT_FAILURES);
  });

  test('R13: a check that may not send anything (--no-alerts) fails after the repair -> the owner was told, so the morning says "working again"; if it still fails, the new alert is due at the next check, with its own start', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('@02:00, fail:Payment, @03:00, pass, alerts:off, fail:Checkout, pass, alerts:on, @08:00, pass, pass'), ['failure', '-', '-', '-', 'recovery', '-']);
      assert.match(t.sent.at(-1)!.title, /is working again$/);
      await t.reset();
      assert.deepEqual(await t.play('@02:00, fail:Payment, @03:00, pass, alerts:off, @04:00, fail:Checkout, blocked:Website, alerts:on, @05:00, fail:Checkout, fail:Checkout'), ['failure', '-', '-', '-', 'failure', '-']);
      assert.match(t.sent.at(-1)!.text, /did not work from 02:00 to 03:00, during your quiet hours\./);
      assert.match(t.sent.at(-1)!.text, /Not working since [^\n]*04:00/);
      // A checkout that now asks for a login closes the open alert, as it always does.
      await t.reset();
      assert.deepEqual(await t.play('@01:00, pass, @02:00, fail:Payment, pass, alerts:off, fail:Payment, alerts:on, @08:00, login, login'), ['-', 'failure', '-', '-', 'login-started', '-']);
      assert.match(t.sent.at(-1)!.text, /can no longer be confirmed as fixed/);
    }, NIGHT_BUT_FAILURES);
  });
});

describe('the check at the end of quiet hours', () => {
  const run = (config: Config, startedAt: number, monitorError?: string): RunResult => {
    const site = resolveSites(config)[0]!;
    const journey = site.journeys[0]!;
    return {
      id: `run-${startedAt}`, siteId: site.id, siteName: site.name, siteUrl: site.url, journeyId: journey.id, journeyName: journey.name,
      status: 'passed', startedAt: iso(startedAt), durationMs: 1, attempts: 1, stages: [], hints: [], info: {}, monitorError,
    };
  };
  /** `channel`: what the one channel answers, and what happens elsewhere while it does. */
  async function withEngine(body: (e: { engine: Engine; config: Config; events: string[]; clock: { now: number }; channel: { code: number; meanwhile?: () => Promise<void> } }) => Promise<void>, settings: object = NIGHT): Promise<void> {
    const events: string[] = [];
    const channel: { code: number; meanwhile?: () => Promise<void> } = { code: 200 };
    const hook = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', async () => {
        await channel.meanwhile?.();
        res.statusCode = channel.code;
        if (channel.code === 200) events.push(JSON.parse(data).event);
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-quiet-'));
    const clock = { now: at('2026-12-16T00:00:00Z') };
    try {
      const config = normalizeConfig({
        settings: { dataDir: dir, ...settings },
        alerts: [{ type: 'webhook', url: `http://127.0.0.1:${port}/` }],
        sites: [{ name: 'Demo', url: 'http://127.0.0.1:9/', journeys: [{ preset: 'contact-form' }] }],
      });
      await body({ engine: new Engine(config, resolveSites(config), {}, { save: true, alert: true, now: () => clock.now }), config, events, clock, channel });
    } finally {
      hook.close();
      await rm(dir, { recursive: true, force: true });
    }
  }
  const stateWith = (engine: Engine, more: Partial<JourneyState>) => {
    const site = engine.sites[0]!;
    const last = iso(Date.now() - HOUR);
    return engine.store.writeState({ [stateKey(site.id, site.journeys[0]!.id)]: { status: 'failed', since: last, lastRunAt: last, lastRunId: 'r', ...more } });
  };

  test('run --due: a daily journey with a held message is due when quiet hours end, not a day after its last run', async () => {
    await withEngine(async ({ engine }) => {
      await stateWith(engine, { held: { failure: iso(Date.now() + HOUR) } });
      assert.equal((await engine.dueTargets()).length, 0);
      assert.equal((await engine.dueTargets(Date.now() + HOUR + 1000)).length, 1);
    });
  });

  test('run --due: a check that ran after quiet hours ends the wait, also with --no-alerts and when it could not send or tell; one that could not run does not', async () => {
    await withEngine(async ({ engine, config, clock }) => {
      const site = engine.sites[0]!;
      const record = (e: Engine, r: RunResult) => (e as unknown as { record: (s: typeof site, j: (typeof site.journeys)[0], r: RunResult) => Promise<void> }).record(site, site.journeys[0]!, r);
      const silent = new Engine(config, engine.sites, {}, { save: true, alert: false, now: () => clock.now });
      const states = async () => Object.values(await engine.store.readState())[0]!;
      const failed = (monitorError?: string): RunResult => ({ ...run(config, clock.now, monitorError), status: 'failed', failedStage: 'Form', stages: [{ name: 'Form', status: 'failed', durationMs: 1, steps: [] }] });
      await record(engine, failed());
      await record(silent, failed());
      clock.now = at('2026-12-16T06:00:00Z');
      assert.equal((await engine.dueTargets(clock.now)).length, 1);
      await record(engine, failed('no browser'));
      clock.now += 15 * 60_000;
      assert.equal((await engine.dueTargets(clock.now)).length, 1, 'nothing was checked: tried again at the next call');
      await record(silent, failed());
      assert.ok((await states()).held?.failure, 'that it has waited is remembered');
      assert.equal((await engine.dueTargets(clock.now + 60_000)).length, 0, 'but it does not start the journey on every call');
      await record(engine, { ...failed(), status: 'warning', failedStage: undefined, inconclusive: true, stages: [{ name: 'Form', status: 'not_tested', durationMs: 1, steps: [] }] });
      assert.equal((await engine.dueTargets(clock.now + 60_000)).length, 0);
      // Channels taken out of the file: nobody can be told, and the journey keeps its interval.
      const alone = resolveSites({ ...config, alerts: [] });
      await record(new Engine({ ...config, alerts: [] }, alone, {}, { save: true, alert: true, now: () => clock.now }), failed());
      assert.equal((await engine.dueTargets(clock.now + 60_000)).length, 0);
    });
  });

  test('start: a check that ran ends the wait for the next try: the next message that is held has its own time', async () => {
    await withEngine(async ({ engine }) => {
      let started = 0;
      engine.run = async (targets) => ((started += targets.length), []);
      const ended = () => ({ held: { failure: iso(Date.now() - 5) } });
      await stateWith(engine, ended());
      const scheduler = new Scheduler(engine, 5, undefined, HOUR);
      const settle = ticksOf(engine);
      try {
        await scheduler.start();
        await settle();
        assert.equal(started, 1);
        await stateWith(engine, {});
        await settle();
        await stateWith(engine, ended());
        await settle();
        assert.equal(started, 2);
      } finally {
        scheduler.stop();
      }
    });
  });

  test('start: a check at the end of quiet hours that could not run is tried again, not on every tick and not only a day later', async () => {
    await withEngine(async ({ engine }) => {
      const tries: number[] = [];
      let broken = true;
      engine.run = async () => {
        tries.push(Date.now());
        if (!broken) await engine.store.writeState({ [key]: { status: 'failed', since: iso(Date.now()), lastRunAt: iso(Date.now()), lastRunId: 'r', held: { failure: end } } });
        return [];
      };
      const site = engine.sites[0]!;
      const key = stateKey(site.id, site.journeys[0]!.id);
      const end = iso(Date.now() - 5);
      await stateWith(engine, { held: { failure: end } });
      const scheduler = new Scheduler(engine, 5, undefined, 200);
      const nextTry = () => scheduler.nextRunAt(site.id, site.journeys[0]!.id)! - Date.now();
      await scheduler.start();
      try {
        assert.ok(nextTry() < HOUR, 'the dashboard shows the next try');
        await until(() => tries.length === 4);
        // A slow machine makes a wait longer, never shorter. Half of each is left for the time a tick takes to read its files.
        const waits = tries.slice(1).map((time, i) => time - tries[i]!);
        [200, 400, 800].forEach((wait, i) => assert.ok(waits[i]! > wait / 2, `not on every tick, and the pauses grow: ${waits.join()}`));
        broken = false;
        await until(() => tries.length === 5);
        await until(() => nextTry() > 23 * HOUR); // a check that ran ends it, even if its message still waits
        assert.equal(tries.length, 5);
      } finally {
        scheduler.stop();
      }
    });
  });

  test('Greek times use the 24-hour clock in messages, on the dashboard and in the report', async () => {
    assert.deepEqual((['en', 'el', 'es'] as const).map((lang) => dateTime('2026-07-02T15:05:00Z', lang, ATHENS)), ['2 Jul 2026, 18:05 EEST', '2 Ιουλ 2026, 18:05 EEST', '2 jul 2026, 18:05 EEST']);
    await withEngine(async ({ engine, config }) => {
      config.settings.language = 'el';
      await engine.store.saveRun(run(config, Date.now()), 10);
      const views = await buildViews(engine.sites, engine.store);
      const pages = [renderJourney(views[0]!, { lang: 'el' } as Parameters<typeof renderJourney>[1]), await renderReport(views, config.settings, () => '')];
      for (const html of pages) {
        assert.match(html, / 20\d\d, \d\d:\d\d [A-Z][\w+:]*[<"]/);
        assert.doesNotMatch(html, /[πμ]\.μ\./);
      }
    });
  });

  test('the dashboard gives the time of a payment note in the time zone of the site', async () => {
    await withEngine(async ({ engine, config }) => {
      const noticed = new Date();
      noticed.setUTCHours(0, 30, 0, 0);
      const r = run(config, Date.now());
      await engine.store.saveRun(r, 10);
      for (const [timezone, clock] of [['Asia/Tokyo', '09:30'], ['Asia/Kolkata', '06:00']] as const) {
        await stateWith(engine, { payments: { cart: '/', seen: [], told: [], changes: [{ id: 'stripe', name: 'Card', at: noticed.toISOString(), told: true }] } });
        const [view] = await buildViews(engine.sites.map((s) => ({ ...s, timezone })), engine.store);
        assert.match(renderJourney(view!, { lang: 'en' } as Parameters<typeof renderJourney>[1]), new RegExp(`Card.*${clock}`, 's'));
      }
    });
  });

  test('start: the check is pulled forward once, also when the message was held by a run of another process; the dashboard shows that time', async () => {
    await withEngine(async ({ engine }) => {
      const site = engine.sites[0]!;
      const ids = [site.id, site.journeys[0]!.id] as const;
      let started = 0;
      // A check that could not run leaves the state as it was: it must not start again on every tick.
      engine.run = async (targets) => ((started += targets.length), []);
      await stateWith(engine, {});
      const scheduler = new Scheduler(engine, 10);
      const settle = ticksOf(engine);
      await scheduler.start();
      try {
        await settle();
        assert.equal(started, 0, 'the last run was an hour ago and the journey runs once a day');
        const later = Date.now() + HOUR;
        await stateWith(engine, { held: { failure: iso(later) } });
        await settle();
        assert.equal(scheduler.nextRunAt(...ids), later);
        assert.equal(started, 0);
        await stateWith(engine, { held: { failure: iso(Date.now() - 10) } });
        await settle();
        assert.equal(started, 1);
        const next = scheduler.nextRunAt(...ids)! - Date.now();
        assert.ok(next > 9 * 60_000 && next <= 10 * 60_000, 'the next try, ten minutes later');
      } finally {
        scheduler.stop();
      }
    });
  });

  test('run and start are told that quiet hours hold a message, and until when; not when nobody would get it', async () => {
    await withEngine(async ({ engine, config, clock, events }) => {
      const site = engine.sites[0]!;
      const waits: string[] = [];
      const failed: RunResult = { ...run(config, clock.now), status: 'failed', failedStage: 'Form', stages: [{ name: 'Form', status: 'failed', durationMs: 1, steps: [] }] };
      for (const alert of [true, false]) {
        const e = new Engine(config, engine.sites, { onHeld: (title, end, s) => waits.push(`${s.name} ${end} ${title}`) }, { save: true, alert, now: () => clock.now });
        await (e as unknown as { record: (s: typeof site, j: (typeof site.journeys)[0], r: RunResult) => Promise<void> }).record(site, site.journeys[0]!, failed);
      }
      assert.equal(waits.length, 1);
      assert.match(waits[0]!, /^Demo 2026-12-16T06:00:00\.000Z ❌ Demo: .* failed$/);
      assert.deepEqual(events, []);
    });
  });

  const track = (engine: Engine, r: RunResult) => (engine as unknown as { trackMonitorHealth: (r: RunResult) => Promise<void> }).trackMonitorHealth(r);

  test('messages about JourneyGuard itself wait too: "cannot run checks" and "checking again" come after quiet hours', async () => {
    await withEngine(async ({ engine, config, events, clock }) => {
      const broken = () => track(engine, run(config, clock.now, 'no browser'));
      const fine = () => track(engine, run(config, clock.now));
      for (let i = 0; i < 4; i++) await broken();
      assert.deepEqual(events, []);
      clock.now = at('2026-12-16T06:00:00Z');
      await broken();
      assert.deepEqual(events, ['monitor']);
      clock.now = at('2026-12-16T22:00:00Z');
      await fine();
      await fine();
      assert.deepEqual(events, ['monitor']);
      clock.now = at('2026-12-17T06:15:00Z');
      await fine();
      await fine();
      assert.deepEqual(events, ['monitor', 'monitor-recovered']);
    });
  });

  test('"checking again" that no channel accepted is due again after the next check, at any hour', async () => {
    await withEngine(async ({ engine, config, events, clock, channel }) => {
      clock.now = at('2026-12-16T12:00:00Z');
      for (let i = 0; i < 3; i++) await track(engine, run(config, clock.now, 'no browser'));
      channel.code = 503;
      await track(engine, run(config, clock.now));
      assert.deepEqual(events, ['monitor']);
      channel.code = 200;
      await track(engine, run(config, clock.now));
      await track(engine, run(config, clock.now));
      assert.deepEqual(events, ['monitor', 'monitor-recovered']);
    });
  });

  test('what another process records while a message is being sent is kept', async () => {
    await withEngine(async ({ engine, config, events, clock, channel }) => {
      clock.now = at('2026-12-16T12:00:00Z');
      const site = engine.sites[0]!;
      const other = { status: 'passed', since: iso(clock.now), lastRunAt: iso(clock.now), lastRunId: 'o', alerted: 'recovery' } as JourneyState;
      channel.meanwhile = async () => engine.store.writeState({ ...(await engine.store.readState()), 'client-b/shop': other });
      const failed: RunResult = { ...run(config, clock.now), status: 'failed', failedStage: 'Form', stages: [{ name: 'Form', status: 'failed', durationMs: 1, steps: [] }] };
      await (engine as unknown as { record: (s: typeof site, j: (typeof site.journeys)[0], r: RunResult) => Promise<void> }).record(site, site.journeys[0]!, failed);
      const state = await engine.store.readState();
      assert.deepEqual(events, ['failure']);
      assert.deepEqual(state['client-b/shop'], other);
      assert.equal(state[stateKey(site.id, site.journeys[0]!.id)]!.alerted, 'failure');
    });
  });

  test('state.json is gone when it is read again before writing: what was read before is kept', async () => {
    await withEngine(async ({ engine, config, clock, channel }) => {
      clock.now = at('2026-12-16T12:00:00Z');
      const site = engine.sites[0]!;
      const other = { status: 'passed', since: iso(clock.now), lastRunAt: iso(clock.now), lastRunId: 'o' } as JourneyState;
      await engine.store.writeState({ 'client-b/shop': other });
      channel.meanwhile = () => rm(path.join(config.settings.dataDir, 'state.json'));
      const failed: RunResult = { ...run(config, clock.now), status: 'failed', failedStage: 'Form', stages: [{ name: 'Form', status: 'failed', durationMs: 1, steps: [] }] };
      await (engine as unknown as { record: (s: typeof site, j: (typeof site.journeys)[0], r: RunResult) => Promise<void> }).record(site, site.journeys[0]!, failed);
      assert.deepEqual((await engine.store.readState())['client-b/shop'], other);
    });
  });

  test('"checking again" that is no longer true is forgotten: the next one waits for its own morning', async () => {
    await withEngine(async ({ engine, config, events, clock }) => {
      const broken = () => track(engine, run(config, clock.now, 'no browser'));
      const fine = () => track(engine, run(config, clock.now));
      clock.now = at('2026-12-16T12:00:00Z');
      for (let i = 0; i < 3; i++) await broken();
      clock.now = at('2026-12-17T01:00:00Z');
      await fine();
      await broken();
      clock.now = at('2026-12-18T01:00:00Z');
      await fine();
      assert.deepEqual(events, ['monitor'], 'it is night again');
      clock.now = at('2026-12-18T06:00:00Z');
      await fine();
      assert.deepEqual(events, ['monitor', 'monitor-recovered']);
    });
  });

  test('"cannot run checks" that no channel accepted in the second night is not held again in the third', async () => {
    await withEngine(async ({ engine, config, events, clock }) => {
      const errors = async (n: number) => {
        for (let i = 0; i < n; i++) await track(engine, run(config, clock.now, 'no browser'));
      };
      const send = engine as unknown as { sendMonitorAlert: (...args: unknown[]) => Promise<boolean> };
      const real = send.sendMonitorAlert.bind(engine);
      await errors(3);
      clock.now += DAY;
      send.sendMonitorAlert = async () => false;
      await errors(1);
      send.sendMonitorAlert = real;
      clock.now += DAY;
      await errors(1);
      assert.deepEqual(events, ['monitor']);
    });
  });

  test('"cannot run checks" is held for one night at most, and not at all with failures: send', async () => {
    await withEngine(async ({ engine, config, events, clock }) => {
      for (let night = 0; night < 4; night++) {
        await track(engine, run(config, clock.now, 'no browser'));
        clock.now += DAY;
      }
      assert.deepEqual(events, ['monitor'], 'checks that only run at night');
    });
    await withEngine(async ({ engine, config, events, clock }) => {
      for (let i = 0; i < 3; i++) await track(engine, run(config, clock.now, 'no browser'));
      assert.deepEqual(events, ['monitor']);
      await track(engine, run(config, clock.now));
      assert.deepEqual(events, ['monitor'], 'good news waits');
    }, NIGHT_BUT_FAILURES);
  });
});
