import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkAgainAt } from '../src/alerts/index.js';
import { main } from '../src/cli.js';
import { normalizeConfig } from '../src/config.js';
import { Engine, type RunOptions } from '../src/engine.js';
import { activePause, changePauses, parsePauseFor, pausedDuring, readPauses, withoutPause, withPause, writePauses, type ActivePause, type PauseEntry } from '../src/pause.js';
import { renderSites } from '../src/render.js';
import { buildViews } from '../src/report.js';
import { isNamed, resolveSites } from '../src/resolve.js';
import { Scheduler } from '../src/scheduler.js';
import { stateKey, type JourneyState } from '../src/store.js';
import { instantOf, parseWindow, wallStamp, windowEnd, windowText } from '../src/timewindow.js';
import type { ResolvedSite } from '../src/types.js';
import { ATHENS, withTable } from './helpers/table.js';
import { ticksOf, until } from './helpers/until.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const at = (time: string) => Date.parse(time);

describe('maintenance windows', () => {
  const on = (window: object, times: string[], tz = ATHENS) => times.map((time) => windowEnd(parseWindow(window), tz, at(time)) !== undefined);

  test('weekly: from its first minute until its end, on the clock of the site', () => {
    // 2026-12-20 is a Sunday; Athens is two hours ahead of UTC.
    const backup = { every: 'sunday', from: '03:00', to: '05:00' };
    assert.deepEqual(on(backup, ['2026-12-20T00:59:59Z', '2026-12-20T01:00:00Z', '2026-12-20T02:59:59Z', '2026-12-20T03:00:00Z', '2026-12-21T01:30:00Z']), [false, true, true, false, false]);
    assert.deepEqual(on(backup, ['2026-12-20T03:30:00Z'], 'UTC'), [true]);
  });

  test('weekly across midnight: it belongs to the day it starts on', () => {
    const night = { every: ['tue', 'Thursday'], from: '23:30', to: '00:30' };
    // Tuesday 22 December, 23:45 and Wednesday 00:15 in Athens; Tuesday 00:15 belongs to Monday.
    assert.deepEqual(on(night, ['2026-12-22T21:45:00Z', '2026-12-22T22:15:00Z', '2026-12-22T22:30:00Z', '2026-12-21T22:15:00Z', '2026-12-24T22:15:00Z']), [true, true, false, false, true]);
  });

  test('one-off: the end is not part of it; it is over at the right instant, also on the nights the clocks change', () => {
    const move = { from: '2027-01-20 22:00', to: '2027-01-21T2:00' };
    assert.deepEqual(on(move, ['2027-01-20T19:59:00Z', '2027-01-20T20:00:00Z', '2027-01-20T23:59:00Z', '2027-01-21T00:00:00Z']), [false, true, true, false]);
    for (const [stamp, tz, instant] of [
      ['2027-07-01 09:30', ATHENS, '2027-07-01T06:30:00.000Z'],
      ['2027-03-28 03:30', ATHENS, '2027-03-28T01:00:00.000Z'],
      ['2027-10-31 03:30', ATHENS, '2027-10-31T00:30:00.000Z'],
      ['2027-03-14 02:30', 'America/New_York', '2027-03-14T07:00:00.000Z'],
    ] as const) assert.equal(iso(instantOf(stamp, tz)), instant, stamp);
    for (const w of [{ from: '2027-03-27 22:00', to: '2027-03-28 05:15' }, { every: 'saturday', from: '22:00', to: '05:15' }].map(parseWindow)) {
      const end = windowEnd(w, ATHENS, at('2027-03-27T21:00:00Z'))!;
      assert.deepEqual([iso(end), windowEnd(w, ATHENS, end - MIN), windowEnd(w, ATHENS, end)], ['2027-03-28T02:15:00.000Z', end, undefined]);
    }
  });

  /** Every stretch in which the window is on: [first minute, the end it says in every minute of it, first minute after it]. */
  const stretches = (window: object, tz: string, from: string, to: string): string[][] => {
    const w = parseWindow(window);
    const found: string[][] = [];
    let ends: Set<number> | undefined;
    for (let t = at(from); t <= at(to); t += MIN) {
      const end = windowEnd(w, tz, t);
      if (end !== undefined) {
        if (!ends) found.push([iso(t).slice(11, 16)]);
        (ends ??= new Set()).add(end);
      } else if (ends) {
        found.at(-1)!.push([...ends].map((e) => iso(e).slice(11, 16)).join('+'), iso(t).slice(11, 16));
        ends = undefined;
      }
    }
    return found;
  };

  test('the clocks go back: a window that begins or ends in the repeated hour stays one, from the first beginning to the last end', () => {
    // In Athens 03:00 to 04:00 comes twice on 31 October 2027: at 00:00Z and at 01:00Z.
    const night = ['2027-10-30T20:00:00Z', '2027-10-31T08:00:00Z'] as const;
    for (const day of [{ every: 'sunday' }, undefined]) {
      const w = (from: string, to: string) => (day ? { ...day, from, to } : { from: `2027-10-31 ${from}`, to: `2027-10-31 ${to}` });
      assert.deepEqual(stretches(w('02:00', '03:30'), ATHENS, ...night), [['23:00', '01:30', '01:30']]);
      assert.deepEqual(stretches(w('03:30', '05:00'), ATHENS, ...night), [['00:30', '03:00', '03:00']]);
      assert.deepEqual(stretches(w('03:10', '03:40'), ATHENS, ...night), [['00:10', '01:40', '01:40']]);
      assert.deepEqual(stretches(w('02:00', '05:00'), ATHENS, ...night), [['23:00', '03:00', '03:00']]);
    }
  });

  test('the clocks go forward: the end that is shown is the one that counts, also inside the skipped hour', () => {
    const night = ['2027-03-27T20:00:00Z', '2027-03-28T08:00:00Z'] as const;
    assert.deepEqual(stretches({ every: 'sunday', from: '02:30', to: '03:30' }, ATHENS, ...night), [['00:30', '01:00', '01:00']]);
    assert.deepEqual(stretches({ every: 'sunday', from: '03:30', to: '05:00' }, ATHENS, ...night), [['01:00', '02:00', '02:00']]);
    assert.deepEqual(stretches({ every: 'sunday', from: '03:10', to: '03:40' }, ATHENS, ...night), []);
  });

  test('around every clock change: on whenever the clock on the wall is inside the window, and never two ends for one stretch', () => {
    const nights: [string, string][] = [[ATHENS, '2027-03-28'], [ATHENS, '2027-10-31'], ['America/New_York', '2027-03-14'], ['America/New_York', '2027-11-07'], ['Australia/Lord_Howe', '2027-04-04'], ['Australia/Lord_Howe', '2027-10-03'], ['Asia/Kathmandu', '2027-05-05']];
    const clock = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
    for (const [tz, date] of nights) {
      for (const from of [10, 100, 130, 190, 1300]) {
        for (const minutes of [35, 170, 700]) {
          const to = (from + minutes) % 1440;
          const what = `${tz} ${date} ${clock(from)}-${clock(to)}`;
          const w = parseWindow({ every: 'day', from: clock(from), to: clock(to) });
          const ends = new Set<number>();
          for (let t = at(`${date}T00:00:00Z`) - DAY; t < at(`${date}T00:00:00Z`) + DAY; t += 15 * MIN) {
            const wall = wallStamp(t, tz).slice(11);
            const inside = from < to ? wall >= clock(from) && wall < clock(to) : wall >= clock(from) || wall < clock(to);
            const end = windowEnd(w, tz, t);
            if (inside) assert.ok(end !== undefined, `${what}: off at ${wall}`);
            if (end !== undefined) ends.add(end);
          }
          for (const end of ends) assert.deepEqual([windowEnd(w, tz, end - MIN), windowEnd(w, tz, end)], [end, undefined], `${what}: says until ${iso(end)}`);
        }
      }
    }
  });

  test('what may be written, and what is said about the rest', () => {
    assert.deepEqual(parseWindow({ every: 'day', from: '3:00', to: '05:00', name: ' Backup ' }), { kind: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], from: 180, to: 300, name: 'Backup' });
    assert.deepEqual(parseWindow({ from: '2027-01-20 22:00', to: '2027-01-21T2:00' }), { kind: 'once', from: '2027-01-20 22:00', to: '2027-01-21 02:00', name: undefined });
    assert.deepEqual([{ every: ['sat', 'sun'], from: '00:00', to: '24:00' }, { every: 'day', from: '03:00', to: '04:00' }, { from: '2027-01-20 22:00', to: '2027-01-21 02:00' }].map((w) => windowText(parseWindow(w))), [
      'every sunday, saturday 00:00-24:00',
      'every day 03:00-04:00',
      '2027-01-20 22:00 to 2027-01-21 02:00',
    ]);
    const wrong: [unknown, RegExp][] = [
      ['sunday 03:00-05:00', /^Error: expected a window like \{ every: sunday/],
      [{ every: 'sunday', from: '03:00' }, /both "from" and "to"/],
      [{ every: 'sundays', from: '03:00', to: '05:00' }, /"sundays" is not a day; use monday, .* or day for every day/],
      [{ every: [], from: '03:00', to: '05:00' }, /name at least one day/],
      [{ every: null, from: '03:00', to: '05:00' }, /name at least one day/],
      [{ every: 'sunday', from: '03:00', to: '03:00' }, /same time; for a whole day write from "00:00" to "24:00"/],
      [{ every: 'sunday', from: '2027-01-20 22:00', to: '05:00' }, /"2027-01-20 22:00" is not a time of day/],
      [{ from: '2027-01-20', to: '2027-01-21 02:00' }, /"2027-01-20" is not a date and time; write it as YYYY-MM-DD HH:MM/],
      [{ from: '2027-02-30 10:00', to: '2027-03-01 02:00' }, /"2027-02-30 10:00" is not a date and time/],
      [{ from: '2027-01-21 02:00', to: '2027-01-20 22:00' }, /"to" must be later than "from"/],
      [{ from: '2027-01-01 00:00', to: '2027-01-08 00:01' }, /at most 7 days; for longer, set "enabled: false"/],
      [{ day: 'sunday', from: '03:00', to: '05:00' }, /unknown setting "day" \(known: every, from, to, name\)/],
    ];
    for (const [value, message] of wrong) assert.throws(() => parseWindow(value), message);
  });

  const BACKUP = { every: 'sunday', from: '03:00', to: '05:00' };
  const file = (top: object, settings: object = {}, site: object = {}, journey: object = {}) => ({
    settings,
    sites: [{ name: 'A', url: 'https://a.example', journeys: [{ preset: 'website', ...journey }], ...site }, { name: 'B', url: 'https://b.example', journeys: [{ preset: 'website' }] }],
    ...top,
  });
  const problems = (...args: Parameters<typeof file>): string[] => {
    try {
      normalizeConfig(file(...args));
    } catch (e) {
      return (e as { problems: string[] }).problems;
    }
    return [];
  };

  test('windows that leave no time for checks are refused, however they are written; little time, or a day the wrong way round, gets a warning', () => {
    const zone = { timezone: ATHENS };
    const whole = (every: unknown) => ({ every, from: '00:00', to: '24:00' });
    const never = (where: string) => new RegExp(`^${where}: these windows leave no time in the week, so nothing would ever be checked; set "enabled: false"[^|]*$`);
    const week = [whole(['mon', 'tue', 'wed', 'thu', 'fri']), whole(['sat', 'sun'])];
    assert.match(problems({ maintenance: [whole('day')] }, zone).join('|'), never('maintenance'));
    assert.match(problems({ maintenance: week }, zone, { maintenance: [BACKUP] }).join('|'), never('maintenance'), 'said once');
    assert.match(problems({ maintenance: [{ every: 'day', from: '20:00', to: '08:00' }, { every: 'day', from: '07:00', to: '20:00' }] }, zone).join('|'), never('maintenance'));
    assert.match(problems({}, zone, { maintenance: week }).join('|'), never('sites\\[0\\]\\.maintenance'));
    assert.match(problems({ maintenance: [week[0]] }, zone, { maintenance: [week[1]] }).join('|'), never('sites\\[0\\]\\.maintenance \\(with the windows for every site\\)'));

    const warnings = (...args: Parameters<typeof file>) => normalizeConfig(file(...args)).warnings;
    const daily = (from: string, to: string) => ({ every: 'day', from, to });
    assert.deepEqual(warnings({ maintenance: [daily('05:00', '03:00')] }, zone, { maintenance: [BACKUP] }), [
      'maintenance[0]: every day 05:00-03:00 is 22 hours without checks each time (did you swap "from" and "to"?)',
      'maintenance: these windows leave only 14 hours a week for checks. At any other time nobody is told when something breaks',
    ]);
    assert.match(warnings({ maintenance: [{ ...BACKUP, from: '05:00', to: '03:00' }] }, zone)!.join('|'), /^maintenance\[0\]: every sunday 05:00-03:00 is 22 hours[^|]*$/);
    assert.match(warnings({ maintenance: [daily('00:00', '12:00')] }, zone, { maintenance: [daily('12:00', '23:59')] })!.join('|'), /^sites\[0\]\.maintenance \(with the windows for every site\): these windows leave only 7 minutes a week[^|]*$/);
    assert.match(warnings({ maintenance: [daily('00:00', '16:01')] }, zone)!.join('|'), /only 55\.9 hours a week/);
    // Closed nights and weekends are a plan, and a one-off window ends by itself.
    assert.deepEqual(warnings({ maintenance: [daily('00:00', '08:00'), whole(['sat', 'sun']), { from: '2027-01-01 00:00', to: '2027-01-08 00:00' }] }, zone), []);
  });

  test('the windows for every site and those of one site; a file without the key has none', () => {
    const [a, b] = resolveSites(normalizeConfig(file({ maintenance: [BACKUP] }, { timezone: ATHENS }, { maintenance: [{ from: '2027-01-20 22:00', to: '2027-01-21 02:00' }], timezone: 'Europe/Madrid' })));
    assert.deepEqual([a!.maintenance.map((w) => w.kind), a!.timezone], [['weekly', 'once'], 'Europe/Madrid']);
    assert.deepEqual([b!.maintenance.map((w) => w.kind), b!.timezone], [['weekly'], ATHENS]);
    assert.deepEqual(['b', ''].map((name) => resolveSites(normalizeConfig(file({}))).filter((s) => isNamed(s, name)).map((s) => s.name)), [['B'], []], 'an empty name is not "every site"');
    for (const maintenance of [undefined, null, []]) assert.deepEqual(resolveSites(normalizeConfig(file({ maintenance })))[0]!.maintenance, []);
  });

  test('a mistake names its place; windows need a time zone', () => {
    const needed = /^settings\.timezone: required when quietHours or maintenance is used/;
    assert.match(problems({ maintenance: [BACKUP] }).join('|'), needed);
    assert.match(problems({}, {}, { maintenance: [BACKUP] }).join('|'), needed);
    assert.deepEqual(problems({}, {}, { maintenance: [BACKUP], timezone: ATHENS }), []);
    assert.match(problems({ maintenance: [BACKUP] }, {}, { timezone: ATHENS }).join('|'), needed, 'site B has none');
    assert.match(problems({ maintenance: [BACKUP] }, { timezone: 'Athens' }).join('|'), /^settings\.timezone: "Athens" is not a time zone name[^|]*$/);
    const zone = { timezone: ATHENS };
    assert.match(problems({ maintenance: [BACKUP, 'x'] }, zone).join('|'), /^maintenance\[1\]: expected a window/);
    assert.match(problems({}, zone, { maintenance: [{ ...BACKUP, every: 'x' }] }).join('|'), /^sites\[0\]\.maintenance\[0\]: "x" is not a day/);
    assert.match(problems({ maintenance: BACKUP }, zone).join('|'), /^maintenance: expected a list of windows/);
    assert.match(problems({}, { ...zone, maintenance: [BACKUP] }).join('|'), /^settings\.maintenance: move "maintenance" out of settings/);
    assert.match(problems({}, zone, {}, { maintenance: [BACKUP] }).join('|'), /^sites\[0\]\.journeys\[0\]\.maintenance: windows are set per site/);
  });
});

/** Two sites, A and B, with a daily and a 15-minute journey each. */
async function withSites(body: (e: { engine: Engine; a: ResolvedSite; b: ResolvedSite; dir: string; log: string[] }) => Promise<void>, more: object = {}): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-pause-'));
  try {
    const journeys = [{ name: 'Daily', interval: '24h', steps: [{ goto: '/' }] }, { name: 'Often', interval: '15m', steps: [{ goto: '/' }] }];
    const config = normalizeConfig({
      settings: { dataDir: dir, timezone: 'UTC' },
      sites: ['A', 'B'].map((name) => ({ name, url: 'http://127.0.0.1:9/', journeys })),
      ...more,
    });
    const log: string[] = [];
    const engine = new Engine(config, resolveSites(config), {
      onPause: (site, pause) => log.push(`${site.name} ${pause ? 'paused' : 'resumed'}`),
      onError: (m) => log.push(m),
    });
    await body({ engine, a: engine.sites[0]!, b: engine.sites[1]!, dir, log });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('pause and resume', () => {
  const now = at('2026-12-20T20:00:00Z');

  test('--for: minutes, hours or days, from 1m to 7d', () => {
    assert.deepEqual(['30m', '2h', '7d', '1.5h'].map(parsePauseFor), [30 * MIN, 2 * HOUR, 7 * DAY, 90 * MIN]);
    for (const value of ['30', 'an hour', '']) assert.throws(() => parsePauseFor(value), /--for: .* is not understood; .*30m, 2h or 1d/);
    assert.throws(() => parsePauseFor('0m'), /shortest pause is 1m/);
    assert.throws(() => parsePauseFor('8d'), /at most 7d; .*enabled: false/);
  });

  test('one site or all; the last command decides; every pause ends by itself; resuming one site leaves the others paused', async () => {
    await withSites(async ({ a, b }) => {
      const ids = [a.id, b.id];
      const until = (entries: PauseEntry[], time: number) => [a, b].map((site) => {
        const pause = activePause(site, entries, time);
        return pause && (pause.until - now) / MIN;
      });
      const one = withPause([], [a.id], 30 * MIN, now);
      assert.deepEqual(until(one, now), [30, undefined]);
      assert.deepEqual(until(one, now + 30 * MIN), [undefined, undefined]);
      const both = withPause(one, ids, 2 * HOUR, now);
      assert.deepEqual(until(both, now), [120, 120]);
      assert.deepEqual(until(withPause(both, [a.id], 10 * MIN, now + MIN), now + MIN), [11, 120]);
      assert.deepEqual(until(withoutPause(both, [a.id], now + MIN), now + MIN), [undefined, 120]);
      assert.deepEqual(until(withoutPause(both, ids, now + MIN), now + MIN), [undefined, undefined]);
    });
  });

  test('a file that is missing, damaged or was written with a wrong clock pauses nothing', async () => {
    await withSites(async ({ engine, a, dir, log }) => {
      const file = path.join(dir, 'pause.json');
      assert.deepEqual(await readPauses(dir), { entries: [], damaged: false });
      const entry = (since: number, until: number) => ({ site: a.id, since: iso(since), until: iso(until) });
      await writeFile(file, JSON.stringify({ version: 1, pauses: [entry(Date.now() - MIN, Date.now() + 30 * DAY)] }));
      assert.equal((await engine.paused()).size, 0, 'longer than a pause can be');
      for (const text of ['{ "pauses": [', '[]', 'null', '{"pauses":[{"site":"a"}]}']) {
        await writeFile(file, text);
        assert.equal((await engine.paused()).size, 0, text);
      }
      assert.equal(log.length, 1, 'said once, not on every tick');
      assert.match(log[0]!, /pause\.json could not be read.*journeyguard resume/);
      assert.equal(activePause(a, [entry(Date.now() + 300 * DAY, Date.now() + 301 * DAY)], Date.now()), undefined);
    });
  });

  test('a pause that was written while the clock was ahead: not on before its time comes, never longer than it was asked for, and `resume` ends it', async () => {
    await withSites(async ({ a, b }) => {
      const ahead = withPause([], [a.id, b.id], HOUR, now + 3 * HOUR);
      const on = (entries: PauseEntry[]) => [0, 2, 3.5, 4.5].map((h) => !!activePause(a, entries, now + h * HOUR));
      assert.deepEqual(on(ahead), [false, false, true, false]);
      assert.deepEqual(on(withoutPause(ahead, [a.id, b.id], now)), [false, false, false, false]);
    });
  });

  test('commands that run at the same moment do not undo each other; a lock left behind does not block them for long', async () => {
    await withSites(async ({ dir }) => {
      const names = Array.from({ length: 20 }, (_, i) => `site-${i}`);
      await Promise.all(names.map((name) => changePauses(dir, (list, at) => withPause(list, [name], HOUR, at))));
      assert.deepEqual((await readPauses(dir)).entries.map((e) => e.site).sort(), [...names].sort());
      await writeFile(path.join(dir, 'pause.json.lock'), '');
      const { after } = await changePauses(dir, (list, at) => withoutPause(list, names, at), 100);
      assert.ok(after.every((e) => Date.parse(e.until) <= Date.now()));
      assert.deepEqual((await readdir(dir)).filter((f) => f.startsWith('pause')), ['pause.json']);
    });
  });

  test('windows and pauses that touch are one pause, with the last end', async () => {
    await withSites(async ({ a }) => {
      const pause = activePause(a, withPause([], [a.id], 30 * MIN, now), now);
      assert.deepEqual(pause, { until: at('2026-12-21T02:00:00Z'), reason: 'command' });
      assert.deepEqual(activePause(a, [], at('2026-12-20T20:30:00Z')), { until: at('2026-12-21T02:00:00Z'), reason: 'window', name: 'Late' });
      assert.equal(activePause(a, [], now), undefined);
      const hours = Array.from({ length: 23 }, (_, h) => ({ every: 'tuesday', from: `${h}:00`, to: `${h + 1}:00` }));
      const [split] = resolveSites(normalizeConfig({ settings: { timezone: 'UTC' }, sites: [{ name: 'A', url: 'http://127.0.0.1:9/', journeys: [{ preset: 'website' }], maintenance: hours }] }));
      assert.equal(iso(activePause(split!, [], at('2026-12-22T00:00:00Z'))!.until), '2026-12-22T23:00:00.000Z', 'however many windows follow each other');
    }, { maintenance: [{ every: 'sunday', from: '20:20', to: '24:00', name: 'Late' }, { every: 'monday', from: '00:00', to: '02:00' }] });
  });

  test('a check that overlaps a pause is found, whether the pause goes on, is over, or was ended by hand', async () => {
    await withSites(async ({ a, b }) => {
      const deploy = withoutPause(withPause([], [a.id], HOUR, now), [a.id], now + 20_000);
      const during = (site: ResolvedSite, from: number, to: number) => pausedDuring(site, deploy, now + from, now + to);
      assert.deepEqual([during(a, -10_000, 10_000), during(a, -10_000, 60_000), during(a, 25_000, 60_000), during(a, -60_000, -1000), during(b, -10_000, 60_000)], [true, true, false, false, false]);
      const start = at('2026-12-20T22:00:00Z');
      assert.deepEqual([[-30_000, 5000], [-10 * MIN, 20 * MIN], [-30_000, -1000], [5 * MIN, 6 * MIN]].map(([from, to]) => pausedDuring(a, [], start + from!, start + to!)), [true, true, false, false]);
    }, { maintenance: [{ from: '2026-12-20 22:00', to: '2026-12-20 22:05' }] });
  });
});

describe('who honours a pause', () => {
  const state = (site: ResolvedSite, lastRunAt: number, more: Partial<JourneyState> = {}) =>
    Object.fromEntries(site.journeys.map((j) => [stateKey(site.id, j.id), { status: 'passed', since: iso(lastRunAt), lastRunAt: iso(lastRunAt), lastRunId: 'r', ...more } as JourneyState]));
  const names = (targets: { site: ResolvedSite; journey: { name: string } }[]) => targets.map((t) => `${t.site.name} ${t.journey.name}`);

  test('run --due skips a paused site; what is overdue is due when the pause ends', async () => {
    await withSites(async ({ engine, a, b, dir }) => {
      const now = Date.now();
      await engine.store.writeState({ ...state(a, now - HOUR), ...state(b, now - HOUR) });
      await writePauses(dir, withPause([], [a.id], HOUR, now));
      assert.deepEqual(names(await engine.dueTargets(now)), ['B Often']);
      assert.deepEqual(names(await engine.dueTargets(now + HOUR)), ['A Daily', 'A Often', 'B Often']);
    });
  });

  test('run --due: every journey is checked once after a pause, by `resume` or when its time ran out, also when it was checked by hand meanwhile', async () => {
    await withSites(async ({ engine, a, b, dir }) => {
      const now = Date.now();
      const due = async (time: number) => names(await engine.dueTargets(time));
      const checkedAt = (time: number) => engine.store.writeState({ ...state(a, time), ...state(b, now) });
      await checkedAt(now - MIN);
      await writePauses(dir, withPause([], [a.id], 10 * MIN, now));
      assert.deepEqual([await due(now + 9 * MIN), await due(now + 10 * MIN)], [[], ['A Daily', 'A Often']]);
      await writePauses(dir, withoutPause((await readPauses(dir)).entries, [a.id], now + 1));
      assert.deepEqual(await due(now + 2), ['A Daily', 'A Often'], 'resumed after a moment');
      await writePauses(dir, withPause((await readPauses(dir)).entries, [b.id], MIN, now - 3 * DAY));
      await checkedAt(now);
      assert.deepEqual(await due(now + 2), ['A Daily', 'A Often'], 'a check by hand during the pause does not count, and a pause of another site changes nothing');
      await checkedAt(now + 1);
      assert.deepEqual([await due(now + 2), await due(now + 20 * MIN)], [[], ['A Often', 'B Often']], 'once, then the normal interval');
    });
  });

  test('after a maintenance window only what became due is checked; a pause that ends inside a window is followed by its check after the window', async () => {
    await withSites(async ({ engine, a, b, dir }) => {
      const now = at('2026-12-20T20:00:00Z');
      await engine.store.writeState({ ...state(a, now - 10 * MIN), ...state(b, now - 10 * MIN) });
      const due = async (time: number) => names(await engine.dueTargets(time));
      assert.deepEqual([await due(now + 29 * MIN), await due(now + 30 * MIN)], [[], ['A Often', 'B Often']]);
      await writePauses(dir, withPause([], [a.id], 5 * MIN, now));
      assert.deepEqual([await due(now + 29 * MIN), await due(now + 30 * MIN)], [[], ['A Daily', 'A Often', 'B Often']]);
    }, { maintenance: [{ from: '2026-12-20 20:00', to: '2026-12-20 20:30' }] });
  });

  test('start: the check after a pause comes once, also when the pause was shorter than a tick or the monitor was restarted since; one that cannot run is not tried on every tick', async () => {
    await withSites(async ({ engine, a, b, dir }) => {
      const ran: string[] = [];
      let works = true;
      engine.run = async (targets) => {
        ran.push(...names(targets));
        if (works) await engine.store.writeState({ ...(await engine.store.readState()), ...state(a, Date.now()) });
        return [];
      };
      const pauseA = async () => writePauses(dir, withoutPause(withPause([], [a.id], HOUR, Date.now() - 1), [a.id], Date.now()));
      const settle = ticksOf(engine);
      await engine.store.writeState({ ...state(a, Date.now() - MIN), ...state(b, Date.now() - MIN) });
      const first = new Scheduler(engine, 5);
      const second = new Scheduler(engine, 5);
      try {
        await first.start();
        await settle();
        assert.deepEqual(ran, []);
        await pauseA();
        await settle();
        assert.deepEqual(ran.splice(0), ['A Daily', 'A Often']);
        assert.ok(first.nextRunAt(a.id, a.journeys[0]!.id)! > Date.now() + 23 * HOUR, 'then the normal interval');
        first.stop();
        await until(() => !(first as unknown as { busy: boolean }).busy);

        await pauseA();
        works = false;
        await second.start();
        await settle();
        assert.deepEqual(ran, ['A Daily', 'A Often']);
        const next = second.nextRunAt(a.id, a.journeys[0]!.id)! - Date.now();
        assert.ok(next > 9 * MIN && next <= 10 * MIN, 'the next try, ten minutes later');
      } finally {
        first.stop();
        second.stop();
      }
    });
  });

  test('start: the check after a second pause comes at once, also when the one before it left a message waiting for the end of quiet hours, or could not run', async () => {
    await withSites(async ({ engine, a, b, dir }) => {
      const ran: string[] = [];
      let held: JourneyState['held'] | undefined = { failure: iso(Date.now() + HOUR) };
      let works = true;
      engine.run = async (targets) => {
        ran.push(...names(targets));
        if (works) await engine.store.writeState({ ...(await engine.store.readState()), ...state(a, Date.now(), { held }) });
        return [];
      };
      // The pause ends a moment ago and the last check was before it.
      const pauseA = async () => {
        await new Promise((r) => setTimeout(r, 5));
        await writePauses(dir, withoutPause(withPause([], [a.id], HOUR, Date.now() - 1), [a.id], Date.now()));
      };
      const both = ['A Daily', 'A Often'];
      await engine.store.writeState({ ...state(a, Date.now() - MIN), ...state(b, Date.now() - MIN) });
      const settle = ticksOf(engine);
      const scheduler = new Scheduler(engine, 5);
      try {
        await scheduler.start();
        for (const what of ['the first pause', 'the first check ran and its message waits', 'and once more']) {
          await pauseA();
          await settle();
          assert.deepEqual(ran.splice(0), both, what);
        }
        // Quiet hours are over, and that check cannot run. A pause after it is a reason of its own.
        works = false;
        held = undefined;
        await engine.store.writeState({ ...(await engine.store.readState()), ...state(a, Date.now() - MIN, { held: { failure: iso(Date.now() - 1) } }) });
        for (const what of ['the end of quiet hours', 'a pause after a check that could not run', 'and another one']) {
          await settle();
          assert.deepEqual(ran.splice(0), both, what);
          assert.ok(scheduler.nextRunAt(a.id, a.journeys[0]!.id)! - Date.now() > 9 * MIN, 'then the next try waits');
          await pauseA();
        }
      } finally {
        scheduler.stop();
      }
    });
  });

  test('start: a check that ran ends the growing waits: the next one that cannot run is tried again after the first wait, not after twice as long', async () => {
    await withSites(async ({ engine, a, b, dir }) => {
      let works = true;
      let runs = 0;
      engine.run = async () => {
        runs++;
        if (works) await engine.store.writeState({ ...(await engine.store.readState()), ...state(a, Date.now(), { held: { failure: iso(Date.now() + HOUR) } }) });
        return [];
      };
      const pauseA = async () => writePauses(dir, withoutPause(withPause([], [a.id], HOUR, Date.now() - 1), [a.id], Date.now()));
      await engine.store.writeState({ ...state(a, Date.now() - MIN), ...state(b, Date.now() - MIN) });
      const wait = 1500;
      const settle = ticksOf(engine);
      const scheduler = new Scheduler(engine, 5, undefined, wait);
      try {
        await scheduler.start();
        await pauseA();
        await until(() => runs === 1);
        const ran = Date.now();
        await until(() => Date.now() > ran + wait);
        works = false;
        await pauseA();
        await until(() => runs === 2);
        await settle();
        assert.ok(scheduler.nextRunAt(a.id, a.journeys[0]!.id)! - Date.now() <= wait);
      } finally {
        scheduler.stop();
      }
    });
  });

  test('start: the waits begin anew when another pause ends before the next try; the wait of a check that was skipped is forgotten', async () => {
    await withSites(async ({ engine, a, b, dir }) => {
      let runs = 0;
      let skip = false;
      // No check of A ever runs to its end.
      engine.run = async (targets, options: RunOptions = {}) => {
        runs++;
        if (skip) {
          skip = false;
          await writePauses(dir, withPause([], [a.id], HOUR, Date.now()));
          for (const target of targets) options.skipped?.(target);
        }
        return [];
      };
      const pauseA = async () => {
        await new Promise((r) => setTimeout(r, 5));
        await writePauses(dir, withoutPause(withPause([], [a.id], HOUR, Date.now() - 1), [a.id], Date.now()));
      };
      const settle = ticksOf(engine);
      const scheduler = new Scheduler(engine, 5);
      const { retry } = scheduler as unknown as { retry: Map<string, { wait: number }> };
      const waits = () => [...retry.values()].map((r) => r.wait / MIN);
      await engine.store.writeState({ ...state(a, Date.now() - MIN), ...state(b, Date.now() - MIN) });
      try {
        await scheduler.start();
        for (const n of [1, 2, 3]) {
          await pauseA();
          await until(() => runs === n);
          await settle();
          assert.deepEqual(waits(), [10, 10], `pause ${n}`);
        }
        skip = true;
        await pauseA();
        await until(() => runs === 4);
        await settle();
        assert.deepEqual(waits(), []);
      } finally {
        scheduler.stop();
      }
    });
  });

  test('start: a check by hand that began during the pause and is still under way does not cost the check after it', async () => {
    await withSites(async ({ engine, a, b, dir }) => {
      await engine.store.writeState({ ...state(a, Date.now()), ...state(b, Date.now()) });
      await writePauses(dir, withoutPause(withPause([], [a.id], HOUR, Date.now()), [a.id], Date.now() + 1));
      const ran: string[] = [];
      let byHand = true;
      engine.isPending = () => byHand;
      engine.run = async (targets) => ((ran.push(...names(targets))), []);
      const scheduler = new Scheduler(engine, 5);
      const settle = ticksOf(engine);
      try {
        await scheduler.start();
        await settle();
        assert.deepEqual(ran, []);
        byHand = false;
        await settle();
        assert.deepEqual(ran, ['A Daily', 'A Often']);
      } finally {
        scheduler.stop();
      }
    });
  });

  test('a message held by quiet hours that end inside a window: the journey is due after the window', async () => {
    await withSites(async ({ engine, a, b }) => {
      const now = at('2026-12-20T20:00:00Z');
      await engine.store.writeState({ ...state(a, now - MIN, { held: { failure: iso(now + 10 * MIN) } }), ...state(b, now - MIN) });
      assert.deepEqual(names(await engine.dueTargets(now + 20 * MIN)), []);
      assert.deepEqual(names(await engine.dueTargets(now + 30 * MIN)), ['A Daily', 'A Often', 'B Often']);
    }, { maintenance: [{ from: '2026-12-20 20:00', to: '2026-12-20 20:30' }] });
  });

  test('start: nothing runs during a pause, one log line at each end, overdue journeys run right after it', async () => {
    await withSites(async ({ engine, a, b, dir, log }) => {
      const ran: string[] = [];
      engine.run = async (targets) => ((ran.push(...names(targets))), []);
      await writePauses(dir, withPause([], [a.id], HOUR, Date.now()));
      const scheduler = new Scheduler(engine, 5);
      const settle = ticksOf(engine);
      await scheduler.start();
      try {
        await settle();
        assert.deepEqual([ran.splice(0), log.splice(0)], [['B Daily', 'B Often'], ['A paused']]);
        await writePauses(dir, withoutPause((await readPauses(dir)).entries, [a.id, b.id], Date.now()));
        await settle();
        assert.deepEqual([ran, log], [['A Daily', 'A Often'], ['A resumed']]);
      } finally {
        scheduler.stop();
      }
    });
  });

  test('start: a check whose result was dropped is due again after the pause, not an interval later', async () => {
    await withSites(async ({ engine, a, b, dir }) => {
      const now = Date.now();
      await engine.store.writeState({ ...state(a, now - 2 * DAY), ...state(b, now) });
      let runs = 0;
      engine.run = async (targets, options: RunOptions = {}) => {
        if (runs++ === 0) {
          await writePauses(dir, withPause([], [a.id, b.id], HOUR, Date.now()));
          for (const target of targets) options.skipped?.(target);
        }
        return [];
      };
      const scheduler = new Scheduler(engine, 5);
      const settle = ticksOf(engine);
      await scheduler.start();
      try {
        await settle();
        assert.equal(runs, 1);
        await writePauses(dir, []);
        await settle();
        assert.equal(runs, 2);
        assert.ok(scheduler.nextRunAt(a.id, a.journeys[0]!.id)! > now + 23 * HOUR);
      } finally {
        scheduler.stop();
      }
    });
  });

  test('the health check: a monitor with every site paused is healthy, and has the usual time after the pause', async () => {
    await withSites(async ({ engine, a, b }) => {
      const now = Date.now();
      const grace = 2 * DAY + 10 * MIN;
      const pause = (...sites: ResolvedSite[]) => new Map(sites.map((s): [string, ActivePause] => [s.id, { until: now + 7 * DAY, reason: 'command' }]));
      const later = now + 7 * DAY;
      assert.equal(engine.healthy(later), false);
      engine.notePaused(pause(a), later);
      assert.equal(engine.healthy(later), false, 'the other site should have been checked');
      engine.notePaused(pause(a, b), later);
      assert.deepEqual([engine.healthy(later), engine.healthy(later + grace - MIN), engine.healthy(later + grace)], [true, true, false]);
      (engine as unknown as { monitorErrorsInRow: number }).monitorErrorsInRow = 3;
      assert.equal(engine.healthy(later), false, 'a browser that does not start is a fault, paused or not');
    });
  });

  test('the dashboard: a pill and until when, in the time zone of the site (en, el, es); nothing in a report for a client', async () => {
    await withSites(async ({ engine, a, dir }) => {
      const hour = 3_600_000;
      await writePauses(dir, withPause([], [a.id], hour, Date.now()));
      const views = await buildViews(engine.sites, engine.store, () => Date.now());
      assert.equal(views[0]!.nextRunAt, views[0]!.paused!.until);
      const show = (lang: 'en' | 'el' | 'es', more: object = {}) => renderSites(views, { lang, alertNotes: true, artifactSrc: () => undefined, ...more });
      assert.equal(show('en').split('Checks are paused until ').length, 2, 'only on the site that is paused');
      assert.match(show('en', { runButton: true }), /&quot;Run now&quot; still checks, and sends no alert\./);
      assert.match(show('el'), /Σε παύση.*Οι έλεγχοι είναι σε παύση έως .*UTC\./s);
      assert.match(show('es'), /En pausa.*Las comprobaciones están en pausa hasta el .*UTC\./s);
      assert.doesNotMatch(show('en', { alertNotes: false }), /paused/i);
      const window = views.map((v) => ({ ...v, paused: { until: at('2026-12-21T00:00:00Z'), reason: 'window' as const, name: 'Server <move>' }, timezone: ATHENS }));
      assert.match(renderSites(window, { lang: 'en', alertNotes: true, artifactSrc: () => undefined }), /Planned maintenance “Server &lt;move&gt;” until 21 Dec 2026, 02:00 .*: no automatic checks\./);
    });
  });
});

describe('the alert table around a pause', () => {
  // A pause is a time without runs, so "+Nh" is a pause here.
  test('R1 pass, pause, fail -> the alert at the first check after it; broken and repaired inside -> nothing', async () => {
    await withTable(async ({ play }) => {
      assert.deepEqual(await play('pass, +4h, fail:Checkout, pass, +4h, pass'), ['-', 'failure', 'recovery', '-']);
    });
  });

  test('R3 and R9: fail, pause, fail -> no second alert, the reminder at its normal time; fail, pause, pass -> "working again", with the whole downtime', async () => {
    await withTable(async ({ play, sent }) => {
      assert.deepEqual(await play('fail:Checkout, +7h, fail:Checkout, +16h, fail:Checkout, fail:Checkout, fail:Checkout, +5h, pass'), ['failure', '-', '-', '-', 'reminder', 'recovery']);
      assert.match(sent.at(-1)!.text, /1 day 5 hours/);
    });
  });

  test('a check by hand in a pause: recorded, nothing sent, nothing held; the journey is checked again after the pause and tells it then', async () => {
    await withTable(async ({ play, state }) => {
      assert.deepEqual(await play('pass, pause:on, fail:Checkout'), ['-', '-']);
      assert.deepEqual([(await state())!.status, (await state())!.alerted, (await state())!.held, (await state())!.checkAfterPause], ['failed', undefined, undefined, ['failure']]);
      assert.deepEqual(await play('pause:off, fail:Checkout'), ['failure']);
      assert.equal((await state())!.checkAfterPause, undefined);
      assert.deepEqual(await play('pause:on, pass, pause:off, pass'), ['-', 'recovery']);
      assert.deepEqual(await play('pause:on, fail:Cart, pass'), ['-', '-']);
      assert.equal((await state())!.checkAfterPause, undefined, 'nothing is left to tell');
    });
  });

  test('checks by hand in a pause: one that cannot tell does not hide what the one before it found', async () => {
    for (const [steps, waits, then, told] of [
      ['pass, pause:on, fail:Checkout, blocked:Website', ['failure'], 'fail:Checkout', 'failure'],
      ['pass, pause:on, fail:Checkout, blocked:Website, blocked:Cart', ['failure'], 'fail:Checkout', 'failure'],
      ['fail:Checkout, pause:on, pass, blocked:Website', ['recovery'], 'pass', 'recovery'],
      ['pass, pause:on, fail:Checkout, blocked:Website, pass', undefined, 'pass', '-'],
      ['fail:Checkout, pause:on, pass, blocked:Website, fail:Checkout', undefined, 'fail:Checkout', '-'],
      ['pass, fail:Checkout, pause:on, blocked:Website', undefined, 'fail:Checkout', '-'],
      ['pass, pause:on, blocked:Website', undefined, 'pass', '-'],
      [`${Array(6).fill('pass').join(', ')}, pause:on, no-card, no-card, blocked:Website`, ['payment-change'], 'no-card', 'payment-change'],
    ] as const) {
      await withTable(async ({ play, state }) => {
        await play(steps);
        const before = (await state())!;
        assert.deepEqual(before.checkAfterPause, waits, steps);
        assert.equal(checkAgainAt(before), waits && Date.parse(before.lastRunAt), steps);
        assert.deepEqual(await play(`pause:off, ${then}`), [told], steps);
        assert.equal((await state())!.checkAfterPause, undefined, steps);
      });
    }
  });

  test('a check by hand in a pause never enters the quiet hours, and keeps what they hold', async () => {
    await withTable(async ({ play, state }) => {
      assert.deepEqual(await play('@02:00, pause:on, fail:Checkout'), ['-']);
      assert.equal((await state())!.held, undefined);
      assert.deepEqual(await play('pause:off, fail:Checkout, pause:on, @08:15, blocked:Website'), ['-', '-']);
      assert.ok((await state())!.held!.failure);
      assert.deepEqual((await state())!.checkAfterPause, ['failure']);
      assert.deepEqual(await play('pause:off, fail:Checkout'), ['failure']);
    }, { timezone: ATHENS, quietHours: '23:00-08:00' });
  });

  test('R12: the payment notice waits too, also without any channel', async () => {
    await withTable(async ({ play }) => {
      const learn = Array(6).fill('pass').join(', ');
      const out = await play(`${learn}, pause:on, no-card, no-card, no-card, pause:off, no-card`);
      assert.deepEqual(out.slice(6), ['-', '-', '-', 'payment-change']);
    });
  });
});

/** A folder for configuration files, and the commands as a person or a script runs them: exit code and output. */
async function withCommands(body: (e: { dir: string; command: (file: string, ...args: string[]) => Promise<readonly [number, string]> }) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-pause-cli-'));
  const [log, error] = [console.log, console.error];
  const oldDataDir = process.env.JOURNEYGUARD_DATA_DIR;
  delete process.env.JOURNEYGUARD_DATA_DIR;
  const command = async (file: string, ...args: string[]) => {
    const out: string[] = [];
    console.log = console.error = (line: unknown) => out.push(String(line));
    try {
      return [await main([...args, '-c', path.join(dir, file)]), out.join('\n')] as const;
    } finally {
      [console.log, console.error] = [log, error];
    }
  };
  try {
    await body({ dir, command });
  } finally {
    if (oldDataDir !== undefined) process.env.JOURNEYGUARD_DATA_DIR = oldDataDir;
    await rm(dir, { recursive: true, force: true });
  }
}

describe('journeyguard pause and resume', () => {
  const sites = (...names: string[]) => `sites:\n${names.map((name) => `  - { name: "${name}", url: "http://127.0.0.1:9", journeys: [{ preset: website }] }\n`).join('')}`;

  test('pause and resume without --site are for the sites of this file, not for another file with the same data folder', async () => {
    await withCommands(async ({ dir, command }) => {
      await writeFile(path.join(dir, 'one.yml'), sites('A', 'B'));
      await writeFile(path.join(dir, 'two.yml'), sites('C'));
      assert.match((await command('one.yml', 'pause'))[1], /: all sites\. /);
      assert.deepEqual((await readPauses(path.join(dir, 'journeyguard-data'))).entries.map((e) => e.site), ['a', 'b']);
      assert.equal((await command('two.yml', 'pause', '--status'))[1], 'Nothing is paused.');
      await command('two.yml', 'pause');
      assert.match((await command('one.yml', 'resume'))[1], /^Checked again from now on, .*: all sites\.$/);
      assert.match((await command('two.yml', 'pause', '--status'))[1], /^C is paused until /);
    });
  });

  test('--site finds a site by its name, whatever the case, the accents and the punctuation, or by its id, and never one that was not named', async () => {
    await withCommands(async ({ dir, command }) => {
      await writeFile(path.join(dir, 'a.yml'), sites('Магазин 2', 'Καφές Αιγαίου', 'Café – Sol', '店', 'Магазин Shop'));
      const paused = async (name: string) => {
        const [code] = await command('a.yml', 'pause', '--site', name);
        const status = (await command('a.yml', 'pause', '--status'))[1];
        await command('a.yml', 'resume');
        return code ? code : status.replace(/ is paused.*/, '');
      };
      // The id of the first site is "2": no more of its name is left in it.
      for (const name of ['Склад 2', 'Магазин', ' ', '-', '茶', 'Shop', 'kafes aigaiou', 'cafe']) assert.equal(await paused(name), 2, name);
      for (const [name, site] of [['МАГАЗИН 2', 'Магазин 2'], ['2', 'Магазин 2'], ['店', '店'], ['item', '店'], ['ΚΑΦΕΣ ΑΙΓΑΙΟΥ', 'Καφές Αιγαίου'], ['kafes-aigaioy', 'Καφές Αιγαίου'], ['cafe sol', 'Café – Sol'], ['Café - Sol', 'Café – Sol'], ['cafe-sol', 'Café – Sol']] as const) assert.equal(await paused(name), site, name);
    });
  });

  test('--site more than once: each of these sites; one unknown name and nothing is done', async () => {
    await withCommands(async ({ dir, command }) => {
      await writeFile(path.join(dir, 'a.yml'), sites('Shop', 'Shop (studio)', 'Blog'));
      const status = async () => (await command('a.yml', 'pause', '--status'))[1].replace(/ is paused until .*/g, '');
      for (const names of [['Shop', 'Nope'], ['Nope', 'Shop']]) {
        const [code, said] = await command('a.yml', 'pause', ...names.flatMap((name) => ['--site', name]));
        assert.deepEqual([code, /^No site named "Nope"\./.test(said)], [2, true]);
      }
      assert.equal(await status(), 'Nothing is paused.');
      assert.match((await command('a.yml', 'pause', '--site', 'Shop', '--site', 'Shop (studio)'))[1], /^Paused until [^\n]*: Shop, Shop \(studio\)\. /);
      assert.equal(await status(), 'Shop\nShop (studio)');
      assert.match((await command('a.yml', 'resume', '--site', 'Shop', '--site', 'Shop (studio)'))[1], /: Shop, Shop \(studio\)\.$/);
      assert.equal(await status(), 'Nothing is paused.');
    });
  });

  test('resume or --status for a site that is not paused names it, and says which others still are', async () => {
    await withCommands(async ({ dir, command }) => {
      await writeFile(path.join(dir, 'a.yml'), sites('A', 'B'));
      assert.equal((await command('a.yml', 'resume', '--site', 'A'))[1], 'Not paused: A.');
      await command('a.yml', 'pause', '--site', 'B');
      for (const args of [['resume'], ['pause', '--status']]) assert.match((await command('a.yml', ...args, '--site', 'A'))[1], /^Not paused: A\.\nB is paused until [^\n]*$/);
    });
  });

  test('a mistake in the options: one plain line, exit code 2, nothing paused; an unknown site lists the names', async () => {
    await withCommands(async ({ dir, command }) => {
      await writeFile(path.join(dir, 'a.yml'), sites('A', 'Café'));
      const first = async (...args: string[]) => {
        const [log, out] = [console.error, [] as string[]];
        console.error = (line: unknown) => out.push(String(line));
        try {
          return [await main(['pause', '-c', path.join(dir, 'a.yml'), ...args]), ...out];
        } finally {
          console.error = log;
        }
      };
      const rest = 'Nothing was done. "journeyguard --help" lists the options.';
      assert.deepEqual(await first('--for'), [2, `--for needs a value, e.g. --for 30m. ${rest}`]);
      assert.deepEqual(await first('--site', '--for', '20m'), [2, `--site needs a value, e.g. --site "My Shop". ${rest}`]);
      assert.deepEqual(await first('--until', '20:00'), [2, `Unknown option --until. ${rest}`]);
      assert.deepEqual(await first('--status=yes'), [2, `--status takes no value. ${rest}`]);
      assert.deepEqual(await first('-c'), [2, `--config needs a value. ${rest}`]);
      assert.deepEqual(await first('--site', 'Kafe'), [2, 'No site named "Kafe". Sites in this file: "A", "Café"']);
      assert.equal((await command('a.yml', 'pause', '--status'))[1], 'Nothing is paused.');
    });
  });

  test('a window that goes on after the time that was asked for is said', async () => {
    await withCommands(async ({ dir, command }) => {
      const stamp = (ms: number) => iso(ms).slice(0, 16);
      await writeFile(path.join(dir, 'a.yml'), `settings: { timezone: UTC }\nmaintenance: [{ from: "${stamp(Date.now() - HOUR)}", to: "${stamp(Date.now() + 2 * HOUR)}", name: Move }]\n${sites('A', 'B')}`);
      const [, said] = await command('a.yml', 'pause', '--for', '20m', '--site', 'A');
      assert.match(said, /^Paused until .*\nA is paused until .* UTC \(maintenance window "Move"\)\.\nSaved in /);
      assert.doesNotMatch((await command('a.yml', 'pause', '--for', '1d', '--site', 'A'))[1], /is paused until/);
    });
  });

  test('validate marks a one-off window as over at its end, not in the hour that comes twice', async (t) => {
    await withCommands(async ({ dir, command }) => {
      await writeFile(path.join(dir, 'a.yml'), `settings: { timezone: Europe/Athens }\nmaintenance: [{ from: "2027-10-31 02:00", to: "2027-10-31 03:30" }]\n${sites('A')}`);
      t.mock.timers.enable({ apis: ['Date'], now: at('2027-10-31T00:35:00Z') });
      const line = async () => /Not checked: .*/.exec((await command('a.yml', 'validate'))[1])![0];
      assert.equal(await line(), 'Not checked: 2027-10-31 02:00 to 2027-10-31 03:30 (Europe/Athens)');
      t.mock.timers.setTime(at('2027-10-31T01:30:00Z'));
      assert.match(await line(), /\(over\)$/);
    });
  });

  test('pause, pause --status, resume, in the language of the file; the end of a window is not theirs to change', async () => {
    await withCommands(async ({ dir, command }) => {
      const file = path.join(dir, 'journeyguard.yml');
      const run = (...args: string[]) => command('journeyguard.yml', ...args);
      const write = (language: string, window = '') =>
        // The variable of the channel is not set: a deploy script does not need the secrets of the alerts.
        writeFile(file, `settings: { language: ${language}, timezone: UTC, dataDir: ./data }
alerts: [{ type: discord, webhookUrl: "\${JG_NOT_SET}" }]
sites:
  - { name: My Shop, url: "http://127.0.0.1:9", journeys: [{ preset: website }]${window} }
  - { name: Blog, url: "http://127.0.0.1:9", journeys: [{ preset: website }] }
`);
      await write('en');
      assert.deepEqual(await run('pause', '--status'), [0, 'Nothing is paused.']);
      assert.deepEqual(await run('resume'), [0, 'Nothing is paused.']);
      const [code, said] = await run('pause', '--for', '30m');
      assert.equal(code, 0);
      assert.match(said, /^Paused until \d+ \w+ \d{4}, \d\d:\d\d UTC: all sites\. .*journeyguard resume\n/);
      assert.ok(said.endsWith(`\nSaved in ${path.join(dir, 'data', 'pause.json')}. The monitor must use the same data folder.`), said);
      const saved = JSON.parse(await readFile(path.join(dir, 'data', 'pause.json'), 'utf8')) as { pauses: PauseEntry[] };
      assert.equal(Date.parse(saved.pauses[0]!.until) - Date.parse(saved.pauses[0]!.since), 30 * MIN);
      assert.match((await run('resume', '--site', 'my shop'))[1], /^Checked again from now on, beginning with one check of every journey: My Shop\.$/);
      assert.match((await run('pause', '--status'))[1], /^Blog is paused until .*UTC\.$/);
      assert.equal((await run('resume'))[1], 'Checked again from now on, beginning with one check of every journey: Blog.');

      for (const args of [['pause', '30m'], ['resume', 'My Shop'], ['pause', '--for', '8d'], ['pause', '--site', 'Nope'], ['pause', '--status', '--for', '1h'], ['resume', '--for', '1h']]) assert.equal((await run(...args))[0], 2, args.join(' '));
      assert.deepEqual(await run('pause', '--status'), [0, 'Nothing is paused.'], 'a command that is refused pauses nothing');

      // What a deploy script passes on when its variable is not set.
      for (const command of ['pause', 'resume', 'test-alerts']) {
        const [refused, why] = await run(command, '--site', '');
        assert.deepEqual([refused, /^--site is empty/.test(why)], [2, true], `${command}: ${why}`);
      }
      assert.deepEqual(await run('pause', '--status'), [0, 'Nothing is paused.']);

      const day = (ms: number) => iso(ms).slice(0, 16).replace('T', ' ');
      await write('el', `, maintenance: [{ from: ${day(Date.now() - HOUR)}, to: ${day(Date.now() + HOUR)}, name: Server move }]`);
      assert.match((await run('pause', '--status'))[1], /^My Shop: σε παύση έως .*UTC \(συντήρηση «Server move»\)\.$/);
      const [, resumed] = await run('resume');
      assert.match(resumed, /συντήρηση «Server move».*\n.*«resume» δεν την τερματίζει\.$/s);
    });
  });
});
