import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dateTime } from './i18n.js';
import { writeJsonAtomic } from './store.js';
import { windowEnd, windowSpans } from './timewindow.js';
import type { Language, ResolvedSite } from './types.js';

/**
 * A pause started with `journeyguard pause`. It lives in a file of its own, pause.json in the data folder:
 * only the commands write it and every process reads it, so a check that saves its state at the same
 * moment cannot undo it. There is one entry per site, for its last pause. It stays when the pause is over,
 * for the check that follows every pause (pausedUntil()) and for those that were running then (pausedDuring()).
 */
export interface PauseEntry {
  /** The id of the site. */
  site: string;
  since: string;
  until: string;
}

/** Why and until when a site is not checked. */
export interface ActivePause {
  until: number;
  reason: 'command' | 'window';
  /** The name of the maintenance window. */
  name?: string;
}

const MINUTE = 60_000;
const DAY = 86_400_000;
/** So that a forgotten pause cannot switch monitoring off for good. */
const MAX_PAUSE_MS = 7 * DAY;
export const DEFAULT_PAUSE_MS = 60 * MINUTE;

/** Milliseconds of `--for`. Throws what is wrong. */
export function parsePauseFor(value: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(m|h|d)$/i.exec(value.trim());
  if (!m) throw new Error(`--for: "${value}" is not understood; use a number with a unit, e.g. 30m, 2h or 1d`);
  const ms = Math.round(Number(m[1]) * { m: MINUTE, h: 60 * MINUTE, d: DAY }[m[2]!.toLowerCase() as 'm' | 'h' | 'd']);
  if (ms < MINUTE) throw new Error('--for: the shortest pause is 1m');
  if (ms > MAX_PAUSE_MS) throw new Error('--for: a pause can last at most 7d; for longer, set "enabled: false" on the journeys');
  return ms;
}

/** The file that `pause` writes, also shown to the person who runs it. */
export const pauseFile = (dataDir: string) => path.join(dataDir, 'pause.json');

function isEntry(e: unknown): e is PauseEntry {
  const { site, since, until } = (e ?? {}) as PauseEntry;
  return typeof site === 'string' && Date.parse(until) - Date.parse(since) <= MAX_PAUSE_MS;
}

/**
 * Never throws. A file that cannot be read pauses nothing: an alert during a deployment is a smaller
 * harm than a monitor that is silent without anybody knowing.
 */
export async function readPauses(dataDir: string): Promise<{ entries: PauseEntry[]; damaged: boolean }> {
  try {
    const { pauses } = JSON.parse(await readFile(pauseFile(dataDir), 'utf8')) as { pauses: unknown[] };
    const entries = pauses.filter(isEntry);
    return { entries, damaged: entries.length < pauses.length };
  } catch (e) {
    return { entries: [], damaged: (e as { code?: string }).code !== 'ENOENT' };
  }
}

export async function writePauses(dataDir: string, entries: PauseEntry[]): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  await writeJsonAtomic(pauseFile(dataDir), { version: 1, pauses: entries });
}

/** A command holds the lock for a few milliseconds: one that is still there after this long was left behind by a command that died. */
const LOCK_WAIT_MS = 5000;

/** Reads the pauses, changes them and writes them, one command at a time: two that start together must not undo each other. */
export async function changePauses(dataDir: string, change: (before: PauseEntry[], now: number) => PauseEntry[], waitMs = LOCK_WAIT_MS): Promise<{ before: PauseEntry[]; after: PauseEntry[]; now: number }> {
  await mkdir(dataDir, { recursive: true });
  const lock = `${pauseFile(dataDir)}.lock`;
  for (let waited = 0; ; waited += 25) {
    try {
      await writeFile(lock, '', { flag: 'wx' });
      break;
    } catch (e) {
      if ((e as { code?: string }).code !== 'EEXIST') throw e;
      if (waited >= waitMs) await rm(lock, { force: true });
      else await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  try {
    const before = (await readPauses(dataDir)).entries;
    const now = Date.now();
    const after = change(before, now);
    await writePauses(dataDir, after);
    return { before, after, now };
  } finally {
    await rm(lock, { force: true });
  }
}

const iso = (ms: number) => new Date(ms).toISOString();

/** Starts a pause for these sites. It takes the place of the one before it: the last command decides. */
export function withPause(entries: PauseEntry[], siteIds: string[], forMs: number, now: number): PauseEntry[] {
  const pause = { since: iso(now), until: iso(now + forMs) };
  return [...entries.filter((e) => !siteIds.includes(e.site)), ...siteIds.map((site) => ({ site, ...pause }))];
}

/** Ends the pauses of these sites. */
export function withoutPause(entries: PauseEntry[], siteIds: string[], now: number): PauseEntry[] {
  return entries.map((e) => (siteIds.includes(e.site) && Date.parse(e.until) > now ? { ...e, until: iso(now) } : e));
}

/** When the last pause of a site ended, or will end: from then on every journey of the site is due once (checkAgainAt()). */
export const pausedUntil = (entries: PauseEntry[], siteId: string): number => Math.max(0, ...entries.filter((e) => e.site === siteId).map((e) => Date.parse(e.until)));

/**
 * A pause that begins in the future was written while the clock was wrong. It is not on before its time
 * comes; then it is one pause of its usual length. `resume` ends it before that too.
 */
const isOn = (e: PauseEntry, now: number): boolean => Date.parse(e.until) > now && Date.parse(e.since) <= now + 5 * MINUTE;

/** The longest pause that is on at this instant. */
function pauseAt(site: ResolvedSite, entries: PauseEntry[], now: number): ActivePause | undefined {
  const found: ActivePause[] = entries
    .filter((e) => e.site === site.id && isOn(e, now))
    .map((e) => ({ until: Date.parse(e.until), reason: 'command' }));
  const { timezone } = site;
  if (timezone) {
    for (const w of site.maintenance) {
      const until = windowEnd(w, timezone, now);
      if (until !== undefined) found.push({ until, reason: 'window', name: w.name });
    }
  }
  return found.sort((a, b) => b.until - a.until)[0];
}

/** Whether and until when a site is paused. Windows that follow each other without a gap are one pause. */
export function activePause(site: ResolvedSite, entries: PauseEntry[], now: number): ActivePause | undefined {
  const first = pauseAt(site, entries, now);
  if (!first) return undefined;
  let { until } = first;
  // It comes to an end: a configuration whose windows leave no time for checks is refused.
  for (let next = pauseAt(site, entries, until); next; next = pauseAt(site, entries, until)) until = next.until;
  return { ...first, until };
}

/** Whether a site was paused at any time between two instants: a check that ran then may have met work in progress. */
export function pausedDuring(site: ResolvedSite, entries: PauseEntry[], from: number, to: number): boolean {
  if (entries.some((e) => e.site === site.id && Date.parse(e.since) < to && Date.parse(e.until) > from)) return true;
  const { timezone } = site;
  return !!timezone && site.maintenance.some((w) => windowSpans(w, timezone, from, to).length > 0);
}

/** The end of a pause as people write it, on the clock of the site. */
export const pauseEnd = (site: { timezone?: string }, pause: ActivePause, lang: Language): string => dateTime(iso(pause.until), lang, site.timezone);
