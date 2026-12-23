import path from 'node:path';
import type { AlertConfig, Language, QuietHours, RunResult, Settings } from '../types.js';
import type { HeldKind, JourneyState, QuietOutage } from '../store.js';
import { relabel } from '../presets/options.js';
import { isQuiet, nextLocalTime } from '../timewindow.js';
import { buildMessage, type AlertKind, type AlertMessage } from './message.js';
import { CHANNELS, SEND_LIMIT_MS, withoutSecrets } from './channels.js';
import { channelLabel } from './routing.js';
import { translateRun } from './translate.js';

export { buildMessage } from './message.js';
export type { AlertKind, AlertMessage } from './message.js';
export * from './routing.js';
export { translateRun } from './translate.js';

/**
 * The alert rules for a journey, as one table. A run ends PASSED, FAILED at a stage, or INCONCLUSIVE
 * (a stage could not be tested: a login requirement, a firewall, a CAPTCHA). An alert is "open" from
 * the failure alert that reached a channel until the one message that closes it.
 *
 *   R1  FAILED, no open alert                           failure alert; it is now open
 *   R2  FAILED, an alert is open                        nothing, except for R9 and R10; the furthest
 *                                                       failed stage is kept
 *   R3  PASSED, an alert is open                        "working again"; closed
 *   R4  INCONCLUSIVE, open, the stage to see fixed
 *       passed in this run                              "working again"; closed
 *   R5  INCONCLUSIVE at the login, open, a login shop
 *       or a shop no guest was ever seen to buy from,
 *       every stage before the checkout passed          "the checkout page loads again and asks customers
 *                                                       to log in"; closed (its healthy result)
 *   R6  INCONCLUSIVE at the login, not a login shop,
 *       a guest got through the checkout before         the login notice, once; it closes an open alert
 *   R7  INCONCLUSIVE for any other reason, open         nothing; the alert stays as it is
 *   R8  INCONCLUSIVE for a day                          one reminder, never an alert. At the login of a
 *                                                       login shop: once for as long as it asks for a
 *                                                       login. Stopped anywhere else: once per stretch
 *                                                       of such runs, on a login shop too; a run that
 *                                                       reaches the login ends the stretch
 *   R9  FAILED, an alert is open, and the last message
 *       about this outage is `remindEvery` old (24h;
 *       a week once the outage was a week old then)     a reminder; the alert stays open
 *   R10 FAILED, an alert is open, at an earlier stage
 *       than any the owner was told about in this
 *       outage                                          "it got worse", in place of a reminder; the alert
 *                                                       stays open, and the time to R9 starts again
 *   R11 the failure alert of an outage was held by
 *       quiet hours, and the outage was seen over
 *       before the alert could be sent                  after quiet hours, in the first run that sees it
 *                                                       working: one message about all such outages. If
 *                                                       the journey fails then, R1, which names them too
 *   R12 a known payment method was missing in two       one notice, never an alert: it opens and closes
 *       checks in a row that read the methods           nothing, and that method is not mentioned again
 *                                                       for 30 days, or until it was offered again for
 *                                                       a week without a gap
 *   R13 FAILED, an alert is open, quiet hours with
 *       `failures: send` hold its "working again"      a new outage: failure alert at once, which also
 *                                                       names the earlier one, in place of its "working
 *                                                       again"
 *
 * "Passed" for a stage means it ran and did not fail: a stage with a warning (a slow page) works.
 * A "login shop" carries the mark `loginStage` in its state. The mark is set by the notice, or without
 * a word when a run stops at the login and no guest was ever seen to get through that stage; it is
 * cleared only when a guest gets through it.
 *
 * Quiet hours hold every message of this table. With `failures: send` R1 and R10 are not held. A held
 * message counts as not delivered, so it is due again, and the journey is checked again when quiet hours
 * end: that run decides what is sent. No message waits through a second quiet period: that it has waited
 * is remembered until it is delivered or no longer due, whatever the runs in between could tell or send
 * (quietDecision(), stillWaiting()).
 *
 * While a site is paused (a maintenance window, or `journeyguard pause`) there are no runs, so nothing in
 * this table happens and the state waits as it is. After `journeyguard pause` every journey of the site is
 * checked once, after a window only what is due. A check started by hand during either is recorded and
 * sends nothing; when it called for a message, the journey is checked again right after the pause.
 *
 * transition() is R1 to R5 and R7, loginNotice() is R6, the engine sends the reminders of R8, repeatAlert()
 * is R9 and R10, addQuietOutage() collects what R11 tells, brokeAgain() is R13, and R12 is decided in src/payments.ts.
 * Every message of this table goes to the channels of the journey: its own, those of its site and the
 * global ones (src/resolve.ts makes the list, one entry per destination). It is delivered when at least
 * one of them accepted it; the others are named in the state (`undelivered`) and it is not repeated.
 * Every channel gets the message in its own language. The decision is made once, on the stored run and
 * the state, which are both in the report language: how a channel is worded changes nothing in this table.
 * Messages about JourneyGuard itself are not in this table and go to the global channels only.
 * Decisions follow the last alert that was actually delivered, so a message no channel accepted is due
 * again on the next run that calls for it.
 * Warnings (slow pages, flaky runs) are shown on the dashboard but never page anyone.
 */
export function transition(prev: JourneyState | undefined, run: RunResult): 'failure' | 'recovery' | undefined {
  if (run.monitorError) return undefined;
  const open = prev?.alerted === 'failure';
  if (run.status === 'failed') return open ? undefined : 'failure';
  return open && seenFixed(prev, run) ? 'recovery' : undefined;
}

const DAY = 86_400_000;

/** Every `remindEvery` in the first week of an outage, then at most once a week: daily noise teaches people to ignore a channel. */
function reminderDue(prev: JourneyState, run: RunResult, journey: { remindEveryMs: number; intervalMs: number }): boolean {
  if (!journey.remindEveryMs || !prev.alertedAt) return false;
  // Runs are never exactly one interval apart. Without the slack a daily journey would remind every second day.
  const slack = Math.min(120_000, journey.intervalMs / 10);
  const last = Date.parse(prev.remindedAt ?? prev.alertedAt);
  // The clock was ahead when that message was sent: remind now, and count from this run.
  if (last > Date.parse(run.startedAt) + slack) return true;
  const age = last - Date.parse(prev.failingSince ?? prev.since);
  const every = age >= 7 * DAY - slack ? Math.max(journey.remindEveryMs, 7 * DAY) : journey.remindEveryMs;
  return Date.parse(run.startedAt) - last >= every - slack;
}

/**
 * R9 and R10: what to say about an outage the owner knows about. State written before 0.3 does not say
 * when the alert was sent or which stage it named: the first run after the upgrade only notes both.
 */
export function repeatAlert(prev: JourneyState | undefined, run: RunResult, journey: { remindEveryMs: number; intervalMs: number }): 'worse' | 'reminder' | undefined {
  if (run.status !== 'failed' || prev?.alerted !== 'failure') return undefined;
  const order = run.stages.map((s) => s.name);
  const told = (prev.toldStages ?? []).map((name) => order.indexOf(name)).filter((i) => i >= 0);
  const now = order.indexOf(run.failedStage ?? '');
  if (now >= 0 && told.length && now < Math.min(...told)) return 'worse';
  return reminderDue(prev, run, journey) ? 'reminder' : undefined;
}

/** The stages the owner was told about once a message about this failed run was delivered. */
export function toldStages(prev: JourneyState | undefined, run: RunResult): string[] {
  return [...new Set([...(prev?.toldStages ?? []), ...(run.failedStage ? [run.failedStage] : [])])];
}

/** R11: adds an outage that is over, and whose alert quiet hours held, to those the owner still has to hear about. */
export function addQuietOutage(prev: JourneyState, run: RunResult): QuietOutage {
  const { quietOutage: before, failedStage } = prev;
  const order = run.stages.map((s) => s.name);
  const further = before && order.indexOf(before.stage ?? '') > order.indexOf(failedStage ?? '') ? before.stage : failedStage;
  return { from: before?.from ?? prev.failingSince ?? prev.since, to: run.startedAt, count: (before?.count ?? 0) + 1, stage: further };
}

/** What stays in the state of an outage that is over, whether the owner was told about it or not: nothing. */
export const NO_OUTAGE = {
  failingSince: undefined,
  failedStage: undefined,
  alertedAt: undefined,
  remindedAt: undefined,
  toldStages: undefined,
  recoveredAt: undefined,
  brokeAgain: undefined,
} satisfies Partial<JourneyState>;

/**
 * R13: with `failures: send` the owner is woken for a new problem. One that comes after a repair is new, also when
 * "working again" still waits for the morning: without this the open alert would hide it. Everywhere else the same
 * outage goes on (R2), and here too until the alert about the new one was delivered: a check that could not send it
 * (paused, --no-alerts, a refused message) must not take away the "working again" the owner is waiting for.
 */
export function brokeAgain(prev: JourneyState | undefined, run: RunResult, quietHours: QuietHours | undefined): JourneyState['brokeAgain'] {
  if (prev?.alerted !== 'failure' || seenFixed(prev, run)) return undefined;
  if (prev.brokeAgain) return prev.brokeAgain;
  if (run.status !== 'failed' || quietHours?.failures !== 'send' || !prev.recoveredAt || !prev.held?.recovery) return undefined;
  return { repairedAt: prev.recoveredAt, since: run.startedAt };
}

/**
 * 'send', or the instant until which the message waits. `heldUntil` is the end of the quiet period that
 * held it before, if one did: a message that has waited for that is sent even if it is quiet again. A
 * journey that only runs at night (a cron job at 03:00) would otherwise never be able to tell anything.
 * It never waits longer than the present quiet period, also after a run with a clock that was ahead.
 */
export function quietDecision(at: { quietHours?: QuietHours; timezone?: string }, now: number, heldUntil: string | undefined, kind: AlertKind): string {
  const { quietHours, timezone } = at;
  if (!quietHours || !timezone || kind === 'test') return 'send';
  if (quietHours.failures === 'send' && (kind === 'failure' || kind === 'worse' || kind === 'monitor')) return 'send';
  if (!isQuiet(quietHours, timezone, now)) return 'send';
  const until = Math.min(Date.parse(heldUntil ?? '') || Infinity, nextLocalTime(now, quietHours.to, timezone));
  return until <= now ? 'send' : new Date(until).toISOString();
}

/** Under which name a message waits (see HeldKind). */
export function heldKind(msg: AlertMessage): HeldKind {
  if (msg.quietOutage) return 'failure';
  return (msg.kind === 'worse' ? 'reminder' : msg.kind) as HeldKind;
}

/**
 * Which of the messages that waited before a run (for the end of quiet hours, or of a pause) still wait
 * after it. `due` are the messages this run called for and that were not delivered:
 * held, refused by every channel, or switched off with --no-alerts. A message the run did not call for
 * is no longer due, except when the run could not tell: a check stopped by a firewall does not see
 * whether the payment still fails.
 */
export function stillWaiting(kinds: HeldKind[], due: Set<HeldKind>, run: RunResult, next: JourneyState): HeldKind[] {
  const open = next.alerted === 'failure';
  const cannotTell: Record<HeldKind, boolean> = {
    failure: next.quietOutage !== undefined || (!open && next.failingSince !== undefined),
    recovery: open && run.status !== 'failed',
    reminder: open && run.status !== 'failed',
    'login-started': next.loginStage === undefined && (run.status === 'failed' || !!run.inconclusive),
    untested: false,
    'payment-change': next.payments !== undefined && !run.payments,
  };
  return kinds.filter((kind) => due.has(kind) || cannotTell[kind]);
}

/**
 * When a journey is checked whatever its interval, until a run has started after that time:
 * - at the end of the quiet hours that held a message. What that run cannot deliver waits for the ordinary checks;
 * - at the end of a pause made with `journeyguard pause` (`pausedUntil`): somebody has just deployed and wants
 *   to know. A maintenance window does not do this: a weekly test of a contact form must not become a daily one;
 * - at once after a check by hand that had something to tell while the site was paused, in a window too.
 * Whether the site is paused is asked first wherever checks start by themselves.
 */
export function checkAgainAt(state: Pick<JourneyState, 'held' | 'lastRunAt' | 'checkAfterPause'> | undefined, pausedUntil = 0): number | undefined {
  const last = Date.parse(state?.lastRunAt ?? '') || 0;
  if (state?.checkAfterPause) return last;
  const ends = [...Object.values(state?.held ?? {}).map((end) => Date.parse(end)), pausedUntil].filter((end) => end > last);
  return ends.length ? Math.min(...ends) : undefined;
}

/** A stage that ran and did not fail works, slow or not. */
function works(run: RunResult, name: string | undefined): boolean {
  const status = run.stages.find((s) => s.name === name)?.status;
  return status === 'passed' || status === 'warning';
}

/**
 * What in this run shows that the outage remembered in the state is over: the whole 'run' (R3), the
 * 'stage' that had failed (R4), or the 'login' of a shop whose checks never get further (R5).
 */
export function fixedBy(prev: JourneyState | undefined, run: RunResult): 'run' | 'stage' | 'login' | undefined {
  if (run.status === 'failed') return undefined;
  if (!run.inconclusive) return 'run';
  if (works(run, prev?.failedStage)) return 'stage';
  const stop = loginStop(run);
  if (stop === undefined) return undefined;
  // A shop that a guest could buy from and that now asks for a login is R6's case: the login proves nothing there.
  if (prev?.loginStage === undefined && guestPassed(prev, stop)) return undefined;
  const before = run.stages.slice(0, run.stages.findIndex((s) => s.name === stop));
  return before.every((s) => works(run, s.name)) ? 'login' : undefined;
}

/** True when this run shows that the outage remembered in the state is over (R3, R4, R5). */
export function seenFixed(prev: JourneyState | undefined, run: RunResult): boolean {
  return fixedBy(prev, run) !== undefined;
}

/** The stage where this run stopped because the shop asks for a login, if that is how it ended. */
export function loginStop(run: RunResult): string | undefined {
  if (run.status === 'failed' || !run.inconclusive || run.info.loginRequired !== true) return undefined;
  return run.stages.find((s) => s.status === 'not_tested')?.name;
}

/**
 * R6: the run stopped at a login where a guest got through before, and the journey is not yet known
 * as a login shop. 'closes' when the notice also has to close an open alert whose fault this run
 * could not see fixed: no "working again" will follow for it.
 */
export function loginNotice(prev: JourneyState | undefined, run: RunResult): 'plain' | 'closes' | undefined {
  const stop = loginStop(run);
  if (stop === undefined || prev?.loginStage !== undefined || !guestPassed(prev, stop)) return undefined;
  return prev?.alerted === 'failure' && !seenFixed(prev, run) ? 'closes' : 'plain';
}

/**
 * The "login shop" mark after this run, before any notice: the stage that is known to ask for a
 * login. Set without a word when a run stops at the login and no guest was ever seen to get through
 * that stage (as far as anyone knows the shop has always worked this way); a stage a guest got
 * through waits for the notice. Cleared only when a guest gets through that stage again. A failure
 * there does not clear it: on a login shop the page that failed is the login page, and its return is
 * the shop's normal result.
 */
export function loginStage(prev: JourneyState | undefined, run: RunResult): string | undefined {
  const stop = loginStop(run);
  if (stop !== undefined) return prev?.loginStage ?? (guestPassed(prev, stop) ? undefined : stop);
  return works(run, prev?.loginStage) ? undefined : prev?.loginStage;
}

/**
 * Whether a guest is known to have got through this stage. State written by 0.1.1 has no list: there a
 * run that could not test a stage always set `untestedSince`, so a last run that passed, with or
 * without a warning, and has no `untestedSince` had every stage tested.
 */
function guestPassed(prev: JourneyState | undefined, stage: string): boolean {
  if (prev?.guestPassed) return prev.guestPassed.includes(stage);
  return (prev?.status === 'passed' || prev?.status === 'warning') && prev.untestedSince === undefined;
}

/**
 * The stages a guest got through in this run, plus those that failed or were not reached and that a
 * guest got through before. The engine takes the login stage out when it marks the journey a login shop.
 */
export function guestPassedStages(prev: JourneyState | undefined, run: RunResult): string[] {
  return run.stages.filter((s) => works(run, s.name) || guestPassed(prev, s.name)).map((s) => s.name);
}

/**
 * The stage that must be seen passing before an outage counts as over: the furthest one that failed
 * while it lasted, not the last one. A shop whose payment broke and that was then down for one run
 * is not "working again" because the next run got past the homepage and was stopped (firewall,
 * CAPTCHA, login) before the payment. An alert that is open without a remembered stage (written by
 * 0.1.1, or after the report language changed) never gets one: a stage that fails later says nothing
 * about the fault that was alerted, so only R3 and R5 close such an alert.
 */
export function outageStage(prev: JourneyState | undefined, run: RunResult): string | undefined {
  if (run.status !== 'failed') return prev?.failedStage;
  if (prev?.alerted === 'failure' && prev.failedStage === undefined) return undefined;
  const order = run.stages.map((s) => s.name);
  const before = prev?.failedStage ? order.indexOf(prev.failedStage) : -1;
  const now = run.failedStage ? order.indexOf(run.failedStage) : -1;
  return before > now ? prev?.failedStage : run.failedStage;
}

/**
 * Stage names in the state are in the report language of the run that wrote them. After the owner
 * changes `settings.language` they cannot be compared with the names of a new run, so the fields that depend
 * on them go back to their defaults: no remembered stage, no stage the owner was told about, no login
 * mark, no stage a guest is known to have got through.
 */
export function inLanguage(prev: JourneyState | undefined, lang: Language): JourneyState | undefined {
  if (!prev || prev.lang === undefined || prev.lang === lang) return prev;
  const quietOutage = prev.quietOutage && { ...prev.quietOutage, stage: undefined };
  return { ...prev, lang, failedStage: undefined, toldStages: undefined, loginStage: undefined, guestPassed: [], quietOutage };
}

export interface DispatchResult {
  channel: string;
  ok: boolean;
  error?: string;
}

/** Sends to every channel; a channel that fails is retried once after a short pause. */
export async function dispatch(alerts: AlertConfig[], msg: AlertMessage, retryDelayMs = 3_000, limitMs = SEND_LIMIT_MS): Promise<DispatchResult[]> {
  const send = async (a: AlertConfig): Promise<DispatchResult> => {
    const channel = channelLabel(a);
    try {
      await CHANNELS[a.type](a, msg, limitMs);
      return { channel, ok: true };
    } catch {
      await new Promise((r) => setTimeout(r, retryDelayMs));
      try {
        await CHANNELS[a.type](a, msg, limitMs);
        return { channel, ok: true };
      } catch (e) {
        return { channel, ok: false, error: withoutSecrets(String((e as Error)?.message ?? e), a) };
      }
    }
  };
  return Promise.all(alerts.map(send));
}

/** Sends one message to every channel, each in the language of that channel; `standard` is that of a channel without one. */
export async function dispatchTo(alerts: AlertConfig[], build: (lang: Language) => AlertMessage, standard: Language): Promise<DispatchResult[]> {
  const built = new Map<Language, AlertMessage>();
  for (const { language = standard } of alerts) if (!built.has(language)) built.set(language, build(language));
  return (await Promise.all(alerts.map((a) => dispatch([a], built.get(a.language ?? standard)!)))).flat();
}

/** Whether it is true to say "during your quiet hours": an outage may be older than the night, or have been seen over only later. */
function withinOneQuietPeriod({ from, to }: QuietOutage, { quietHours, timezone }: { quietHours?: QuietHours; timezone?: string }): boolean {
  if (!quietHours || !timezone || !isQuiet(quietHours, timezone, Date.parse(from))) return false;
  return Date.parse(to) <= nextLocalTime(Date.parse(from), quietHours.to, timezone);
}

/**
 * The messages about an outage, for a reader of `lang`. `at` is the site: its time zone is the one the
 * owner reads. `run` is the stored run: the state can only be compared with the names in that one.
 */
export function messageFor(run: RunResult, kind: AlertKind, lang: Language, settings: Settings, runDir: string, prev?: JourneyState, at: { quietHours?: QuietHours; timezone?: string } = {}, quietOutage?: QuietOutage): AlertMessage {
  const began = prev?.failingSince ?? (prev?.alerted === 'failure' ? prev.since : undefined);
  // A message that comes late still tells how long the outage lasted, not how long the message waited.
  const until = kind === 'recovery' ? (prev?.recoveredAt ?? run.startedAt) : run.startedAt;
  // An outage that began after it ended was noted while the clock was ahead: better no time than a wrong one.
  const since = began && Date.parse(began) <= Date.parse(until) ? began : undefined;
  return buildMessage(translateRun(run, settings.language, lang), kind, lang, {
    downForMs: since && !quietOutage ? Date.parse(until) - Date.parse(since) : undefined,
    since: kind === 'failure' && since !== run.startedAt ? since : undefined,
    toldStages: prev?.toldStages?.map((name) => relabel(name, settings.language, lang)),
    timezone: at.timezone,
    quietOutage: quietOutage && { ...quietOutage, inQuietHours: withinOneQuietPeriod(quietOutage, at) },
    // R5 says what was seen, a checkout page that loads and asks for a login, not that the shop works again.
    loginBack: kind === 'recovery' && fixedBy(prev, run) === 'login',
    publicUrl: settings.dashboard.publicUrl,
    screenshotPath: run.evidence?.screenshot ? path.join(runDir, run.evidence.screenshot) : undefined,
  });
}
