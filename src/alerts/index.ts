import path from 'node:path';
import type { AlertConfig, Language, RunResult, Settings } from '../types.js';
import type { JourneyState } from '../store.js';
import { buildMessage, type AlertKind, type AlertMessage } from './message.js';
import { CHANNELS } from './channels.js';
import { redact } from '../util.js';

export { buildMessage } from './message.js';
export type { AlertKind, AlertMessage } from './message.js';

/**
 * The alert rules for a journey, as one table. A run ends PASSED, FAILED at a stage, or INCONCLUSIVE
 * (a stage could not be tested: a login requirement, a firewall, a CAPTCHA). An alert is "open" from
 * the failure alert that reached a channel until the one message that closes it.
 *
 *   R1  FAILED, no open alert                           failure alert; it is now open
 *   R2  FAILED, an alert is open                        nothing; the furthest failed stage is kept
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
 *   R12 a known payment method was missing in two       one notice, never an alert: it opens and closes
 *       checks in a row that read the methods           nothing, and that method is not mentioned again
 *                                                       for 30 days, or until it was offered again for
 *                                                       a week without a gap
 *
 * "Passed" for a stage means it ran and did not fail: a stage with a warning (a slow page) works.
 * A "login shop" carries the mark `loginStage` in its state. The mark is set by the notice, or without
 * a word when a run stops at the login and no guest was ever seen to get through that stage; it is
 * cleared only when a guest gets through it.
 *
 * transition() is R1 to R5 and R7, loginNotice() is R6, the engine sends the reminders of R8, and R12 is
 * decided in src/payments.ts.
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
 * changes `language` they cannot be compared with the names of a new run, so the fields that depend
 * on them go back to their defaults: no remembered stage, no login mark, no stage a guest is known to
 * have got through.
 */
export function inLanguage(prev: JourneyState | undefined, lang: Language): JourneyState | undefined {
  if (!prev || prev.lang === undefined || prev.lang === lang) return prev;
  return { ...prev, lang, failedStage: undefined, loginStage: undefined, guestPassed: [] };
}

export interface DispatchResult {
  channel: string;
  ok: boolean;
  error?: string;
}

/** Sends to every channel; a channel that fails is retried once after a short pause. */
export async function dispatch(alerts: AlertConfig[], msg: AlertMessage, retryDelayMs = 3_000): Promise<DispatchResult[]> {
  const send = async (a: AlertConfig): Promise<DispatchResult> => {
    const channel = a.name ?? a.type;
    try {
      await CHANNELS[a.type](a, msg);
      return { channel, ok: true };
    } catch {
      await new Promise((r) => setTimeout(r, retryDelayMs));
      try {
        await CHANNELS[a.type](a, msg);
        return { channel, ok: true };
      } catch (e) {
        return { channel, ok: false, error: redact(String((e as Error)?.message ?? e)) };
      }
    }
  };
  return Promise.all(alerts.map(send));
}

export function messageFor(run: RunResult, kind: AlertKind, settings: Settings, runDir: string, prev?: JourneyState): AlertMessage {
  const since = prev?.failingSince ?? prev?.since;
  const downForMs = kind === 'recovery' && since ? Date.parse(run.startedAt) - Date.parse(since) : undefined;
  return buildMessage(run, kind, settings.language, {
    downForMs,
    // R5 says what was seen, a checkout page that loads and asks for a login, not that the shop works again.
    loginBack: kind === 'recovery' && fixedBy(prev, run) === 'login',
    publicUrl: settings.dashboard.publicUrl,
    screenshotPath: run.evidence?.screenshot ? path.join(runDir, run.evidence.screenshot) : undefined,
  });
}
