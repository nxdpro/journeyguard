import type { MaintenanceWindow, QuietHours } from './types.js';
import { quoted, repeated } from './util.js';

const DAY_MS = 86_400_000;

const formats = new Map<string, Intl.DateTimeFormat>();
function format(tz: string): Intl.DateTimeFormat {
  let f = formats.get(tz);
  if (!f) formats.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })));
  return f;
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    format(tz);
    return true;
  } catch {
    return false;
  }
}

const shownAt = (ms: number, tz: string) => Object.fromEntries(format(tz).formatToParts(ms).map((p) => [p.type, p.value])) as Record<string, string>;

/** Minutes since midnight that a clock on the wall shows at this instant. */
export function wallMinutes(ms: number, tz: string): number {
  const { hour, minute } = shownAt(ms, tz);
  return Number(hour) * 60 + Number(minute);
}

/** What a clock and a calendar on the wall show: "2027-01-20 22:00". Such texts sort by time. */
export function wallStamp(ms: number, tz: string): string {
  const { year, month, day, hour, minute } = shownAt(ms, tz);
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

/** The instant such a text would mean if the clock on the wall were on UTC: for arithmetic only. */
const asUtc = (stamp: string) => Date.parse(`${stamp.replace(' ', 'T')}:00Z`);

/** Decided by the clock on the wall, so the range ends at the same local time on the nights the clocks change. */
export function isQuiet(q: QuietHours, tz: string, ms: number): boolean {
  const now = wallMinutes(ms, tz);
  return q.from < q.to ? now >= q.from && now < q.to : now >= q.from || now < q.to;
}

/** What `asUtc()` reads, written back. */
const stampOf = (utc: number) => new Date(utc).toISOString().slice(0, 16).replace('T', ' ');

/**
 * The instant at which the clock on the wall shows this time. When the clocks go back it shows it twice:
 * `last` asks for the second one. A time that the clocks skip has come once they have moved.
 */
export function instantOf(stamp: string, tz: string, last = false): number {
  const utc = asUtc(stamp);
  // How far the clock on the wall is ahead of UTC, a day before and a day after: different around a clock change.
  const offsets = [utc - DAY_MS, utc + DAY_MS].map((at) => asUtc(wallStamp(at, tz)) - at);
  const guesses = offsets.map((offset) => utc - offset).sort((a, b) => a - b);
  const exact = guesses.filter((at) => wallStamp(at, tz) === stamp);
  if (exact.length) return exact[last ? exact.length - 1 : 0]!;
  let at = guesses[0]!;
  while (wallStamp(at, tz) < stamp) at += 60_000;
  return at;
}

/** The next instant, strictly after ms, at which the clock on the wall reads `minutes`, or has skipped them. */
export function nextLocalTime(ms: number, minutes: number, tz: string): number {
  const today = asUtc(`${wallStamp(ms, tz).slice(0, 10)} 00:00`) + minutes * 60_000;
  const times = [0, 1, 2].flatMap((day) => [false, true].map((last) => instantOf(stampOf(today + day * DAY_MS), tz, last)));
  return times.find((at) => at > ms)!;
}

/** How many minutes a weekly window lasts on each of its days. */
const windowMinutes = (w: { from: number; to: number }) => (w.to - w.from + 1440) % 1440 || 1440;

/**
 * The stretches of a window that touch the time between two instants; the end is not part of them. They
 * are worked out as instants once, and not minute by minute from the clock on the wall: when the clocks
 * go back, that clock leaves a window and enters it again. A stretch then lasts from the first time the
 * clock shows the beginning until the last time it shows the end.
 */
export function windowSpans(w: MaintenanceWindow, tz: string, from: number, to: number): { from: number; to: number }[] {
  const written: [string, string][] = [];
  if (w.kind === 'once') written.push([w.from, w.to]);
  else {
    const midnight = (ms: number) => asUtc(`${wallStamp(ms, tz).slice(0, 10)} 00:00`);
    // A window that crosses midnight belongs to the day it starts on: the day before can reach into the first one.
    for (let day = midnight(from) - DAY_MS; day <= midnight(to); day += DAY_MS) {
      if (!w.days.includes(new Date(day).getUTCDay())) continue;
      const start = day + w.from * 60_000;
      written.push([stampOf(start), stampOf(start + windowMinutes(w) * 60_000)]);
    }
  }
  return written
    .map(([start, end]) => ({ from: instantOf(start, tz), to: instantOf(end, tz, true) }))
    .filter((span) => span.from < to && span.to > from);
}

/** When a window that is on at this instant ends; undefined when it is not on. */
export function windowEnd(w: MaintenanceWindow, tz: string, now: number): number | undefined {
  const ends = windowSpans(w, tz, now, now + 1).map((span) => span.to);
  return ends.length ? Math.max(...ends) : undefined;
}

const WEEK_MINUTES = 7 * 1440;
/** Less than 8 hours a day on average: more likely a mistake than a plan. */
export const FEW_FREE_MINUTES = WEEK_MINUTES / 3;

/** The minutes of a week that the weekly windows of a site, taken together, leave for checks. */
export function freeMinutes(windows: MaintenanceWindow[]): number {
  const taken = new Set<number>();
  for (const w of windows) {
    if (w.kind === 'once') continue;
    for (const day of w.days) for (let i = 0; i < windowMinutes(w); i++) taken.add((day * 1440 + w.from + i) % WEEK_MINUTES);
  }
  return WEEK_MINUTES - taken.size;
}

/** "14 hours", for messages. */
export function hoursText(minutes: number): string {
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : [+(minutes / 60).toFixed(1), 'hour'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;
export function parseClock(value: unknown): number {
  const m = typeof value === 'string' ? CLOCK.exec(value.trim()) : null;
  if (!m) throw new Error(`${quoted(value)} is not a time of day; write it as HH:MM on a 24-hour clock, e.g. 23:00 or 08:30`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** YAML reads only "false" as a boolean: "off" and "no" arrive as text. */
const isOff = (v: unknown) => v === false || (typeof v === 'string' && /^(off|no|none|false)$/i.test(v.trim()));
const isUnset = (v: unknown) => v === undefined || v === null || v === '';

const MAX_QUIET_MINUTES = 16 * 60;

/** undefined = not set, null = switched off. Throws what is wrong, in words for the owner. */
export function parseQuietHours(value: unknown): QuietHours | null | undefined {
  if (isUnset(value)) return undefined;
  if (isOff(value)) return null;
  let range: { from?: unknown; to?: unknown; failures?: unknown };
  if (typeof value === 'string') {
    const m = /^\s*(\S+?)\s*(?:-|–|to)\s*(\S+)\s*$/i.exec(value);
    if (!m) throw new Error(`${quoted(value)} is not a time range; write it as 23:00-08:00 (from-to, 24-hour clock), or off`);
    range = { from: m[1], to: m[2] };
  } else if (typeof value === 'object' && !Array.isArray(value)) range = value as typeof range;
  else throw new Error('write it as 23:00-08:00, or off');

  const unknown = Object.keys(range).filter((k) => !['from', 'to', 'failures'].includes(k));
  if (unknown.length) throw new Error(`unknown setting${repeated(unknown[0]) ? ` "${unknown[0]}"` : ''} (known: from, to, failures)`);
  if (isUnset(range.from) || isUnset(range.to)) throw new Error('give both "from" and "to", e.g. { from: "23:00", to: "08:00" }');
  const from = parseClock(range.from);
  const to = parseClock(range.to);
  const failures = isUnset(range.failures) ? 'hold' : range.failures;
  if (failures !== 'hold' && failures !== 'send') throw new Error('failures: use "hold" (wait for the morning) or "send" (a new problem is sent at once)');
  if (from === to) throw new Error('"from" and "to" are the same time, which would silence alerts all day; write the hours you sleep, e.g. 23:00-08:00');
  const minutes = (to - from + 1440) % 1440;
  if (minutes > MAX_QUIET_MINUTES) {
    throw new Error(`that is ${+(minutes / 60).toFixed(1)} hours of silence a day; quiet hours may cover at most 16 hours (did you swap "from" and "to"?)`);
  }
  return { from, to, failures };
}

const UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** Milliseconds between two reminders; 0 = off, undefined = not set. */
export function parseRemindEvery(value: unknown): number | undefined {
  if (isUnset(value)) return undefined;
  if (isOff(value) || value === 0 || value === '0') return 0;
  const m = typeof value === 'string' ? /^(\d+(?:\.\d+)?)\s*(m|h|d)$/i.exec(value.trim()) : null;
  if (!m) throw new Error(`${quoted(value)} is not understood; write how often to repeat the alert while a journey stays broken, e.g. 24h or 2d, or off`);
  const ms = Math.round(Number(m[1]) * UNIT_MS[m[2]!.toLowerCase()]!);
  if (ms < UNIT_MS.h!) throw new Error('reminders more often than once an hour would be noise; use 1h or more, or off');
  return ms;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function parseDays(value: unknown): number[] {
  const days = new Set<number>();
  for (const day of Array.isArray(value) ? value : [value]) {
    if (isUnset(day)) continue;
    const name = String(day).trim().toLowerCase();
    if (['day', 'daily'].includes(name)) DAYS.forEach((_, i) => days.add(i));
    else {
      const i = DAYS.findIndex((d) => d === name || d.slice(0, 3) === name);
      if (i < 0) throw new Error(`${quoted(day)} is not a day; use monday, tuesday, wednesday, thursday, friday, saturday or sunday (or a list of them), or day for every day`);
      days.add(i);
    }
  }
  if (!days.size) throw new Error('name at least one day, e.g. every: sunday');
  return [...days].sort();
}

/** "2027-01-20 22:00" with every part at its full width, so that two of them can be compared. */
function parseStamp(value: unknown): string {
  const m = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})$/.exec(value.trim()) : null;
  const stamp = m ? `${m[1]} ${m[2]!.padStart(2, '0')}:${m[3]}` : '';
  // A date that does not exist, such as February 30, either cannot be read or comes back as another one.
  const ms = asUtc(stamp);
  if (!stamp || Number.isNaN(ms) || wallStamp(ms, 'UTC') !== stamp) {
    throw new Error(`${quoted(value)} is not a date and time; write it as YYYY-MM-DD HH:MM, e.g. 2027-01-20 22:00`);
  }
  return stamp;
}

const MAX_WINDOW_MS = 7 * UNIT_MS.d!;

/** One entry of a `maintenance` list. Throws what is wrong, in words for the owner. */
export function parseWindow(value: unknown): MaintenanceWindow {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected a window like { every: sunday, from: "03:00", to: "05:00" } or { from: 2027-01-20 22:00, to: 2027-01-21 02:00 }');
  }
  const w = value as Record<string, unknown>;
  const unknown = Object.keys(w).filter((k) => !['every', 'from', 'to', 'name'].includes(k));
  if (unknown.length) throw new Error(`unknown setting${repeated(unknown[0]) ? ` "${unknown[0]}"` : ''} (known: every, from, to, name)`);
  if (isUnset(w.from) || isUnset(w.to)) throw new Error('give both "from" and "to"');
  const name = isUnset(w.name) ? undefined : String(w.name).trim() || undefined;
  if ('every' in w) {
    const days = parseDays(w.every);
    const from = parseClock(w.from);
    const to = w.to === '24:00' ? 24 * 60 : parseClock(w.to);
    if (from === to) throw new Error('"from" and "to" are the same time; for a whole day write from "00:00" to "24:00"');
    return { kind: 'weekly', days, from, to, name };
  }
  const from = parseStamp(w.from);
  const to = parseStamp(w.to);
  if (to <= from) throw new Error('"to" must be later than "from"');
  if (asUtc(to) - asUtc(from) > MAX_WINDOW_MS) throw new Error('a window can last at most 7 days; for longer, set "enabled: false" on the journeys');
  return { kind: 'once', from, to, name };
}

/** A weekly window that crosses midnight and is longer than any night: the times are probably the wrong way round. */
export const looksSwapped = (w: MaintenanceWindow): boolean => w.kind === 'weekly' && w.to < w.from && windowMinutes(w) > MAX_QUIET_MINUTES;

/** From the morning until late: a night that was written the wrong way round. A short break at noon is nobody's mistake. */
export const looksSwappedQuiet = (q: QuietHours): boolean => q.from >= 5 * 60 && q.from < q.to && q.to - q.from > 8 * 60;

/** How long a weekly window lasts, for a message about it. */
export const windowLength = (w: { from: number; to: number }): string => hoursText(windowMinutes(w));

const pad = (n: number) => String(n).padStart(2, '0');
/** "23:00-08:00", as the owner writes it. */
export const quietRange = (q: { from: number; to: number }): string => [q.from, q.to].map((m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`).join('-');

/** "every sunday 03:00-05:00", or the two dates, for `validate`. */
export function windowText(w: MaintenanceWindow): string {
  if (w.kind === 'once') return `${w.from} to ${w.to}`;
  return `every ${w.days.length === 7 ? 'day' : w.days.map((d) => DAYS[d]).join(', ')} ${quietRange(w)}`;
}
