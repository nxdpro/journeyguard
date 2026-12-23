import { mkdir, readdir, readFile, rm, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import type { PaymentMemory } from './payments.js';
import type { Language, ResolvedJourney, ResolvedSite, RunResult, RunStatus } from './types.js';

/** Outages that began, and were seen to be over, while quiet hours kept their alerts back. */
export interface QuietOutage {
  /** The first check that failed. */
  from: string;
  /** The first check that saw it working again after the last of them. */
  to: string;
  count: number;
  /** The furthest stage that failed: "it works now" is only said by a run that saw it working. */
  stage?: string;
}

/**
 * Messages that carry the same news wait as one. 'failure' is an outage the owner does not know about,
 * whether it goes on (R1) or is over (R11); 'reminder' is news about one the owner knows (R9 and R10).
 */
export type HeldKind = 'failure' | 'recovery' | 'reminder' | 'login-started' | 'untested' | 'payment-change';
export type HeldMessages = Partial<Record<HeldKind, string>>;

export interface JourneyState {
  status: RunStatus;
  since: string;
  lastRunAt: string;
  lastRunId: string;
  /** The last alert that actually reached at least one channel. 'failure' means an alert is open. */
  alerted?: 'failure' | 'recovery';
  /** When the outage that was alerted on started, for the downtime in the recovery message. */
  failingSince?: string;
  /** The furthest stage that failed during the current outage: when it passes again, the outage is over. */
  failedStage?: string;
  /**
   * Stages a guest got through (passed, with or without a warning) the last time they were tested with
   * success. Tells a shop a guest could buy from, which gets the login notice, from one that has asked
   * for a login as long as anyone knows. The login stage leaves the list when the journey is marked
   * a login shop.
   */
  guestPassed?: string[];
  /** The runs whose failure alert, and whose last message about the same outage (a reminder, "it got worse"), were delivered. */
  alertedAt?: string;
  remindedAt?: string;
  /** The stages the owner was told about in this outage, in that order. */
  toldStages?: string[];
  /** The first run that saw the alerted outage over, while the message that says so has not been delivered. */
  recoveredAt?: string;
  /**
   * R13: the journey failed again (`since`) after it had been seen repaired (`repairedAt`), and the alert about that
   * has not been delivered. Until it is, the open alert is about the first outage; `failedStage` is about this one.
   */
  brokeAgain?: { repairedAt: string; since: string };
  /** R13: how many outages there were since the open alert was sent, that one included, when there was more than one. */
  outages?: number;
  /**
   * The messages that quiet hours kept back, each with the end of the quiet period that held it first.
   * An entry stays until its message was delivered or is no longer due (stillWaiting()), so a message
   * is never held twice; the journey is checked again at that time, whatever its interval (checkAgainAt()).
   */
  held?: HeldMessages;
  /** Outages that are over and whose failure alert was held until then: the owner has not been told about them. */
  quietOutage?: QuietOutage;
  /**
   * The messages that checks by hand called for while the site was paused, and that were not sent: the
   * journey is checked again as soon as the pause or the window is over (checkAgainAt()). Like `held`, an
   * entry stays when a later check by hand cannot tell (stillWaiting()).
   */
  checkAfterPause?: HeldKind[];
  /** The report language of the stage names stored here (`failedStage`, `toldStages`, `loginStage`, `guestPassed`, `quietOutage`). */
  lang?: Language;
  /**
   * The "login shop" mark: the stage that is known to ask customers to log in first. Set without a
   * word when no guest was ever seen to get through that stage, or by the login notice; cleared only
   * when a guest gets through that stage again.
   */
  loginStage?: string;
  /** The owner already has the reminder for this period of login requirement. */
  loginReminded?: boolean;
  /** Since when every run of this journey has been "not tested" (firewall, CAPTCHA, a banner in the way, a checkout login). */
  untestedSince?: string;
  /**
   * The last of those runs that stopped at a checkout login. Runs that are stopped anywhere else are
   * counted from it: reaching the login ends one stretch of them, and the next has its own reminder.
   */
  loginReachedAt?: string;
  /** Whether the owner was already told that this journey cannot be tested, for the current stretch of runs stopped by something other than a checkout login. */
  untestedAlerted?: boolean;
  /** Labels of the channels that refused the last message about this journey. Gone once a message reached them all. */
  undelivered?: string[];
  /** The payment methods the checks have seen, to notice when one disappears. */
  payments?: PaymentMemory;
}

/**
 * Plain-file storage: one folder per run with run.json plus screenshots.
 * Easy to back up, inspect and delete, and needs no database server.
 */
export class Store {
  constructor(readonly dataDir: string) {}

  runsDir(siteId: string, journeyId: string): string {
    return path.join(this.dataDir, 'runs', siteId, journeyId);
  }

  artifactDir = (site: ResolvedSite, journey: ResolvedJourney, runId: string): string =>
    path.join(this.runsDir(site.id, journey.id), runId);

  async saveRun(run: RunResult, keep: number): Promise<void> {
    const dir = path.join(this.runsDir(run.siteId, run.journeyId), run.id);
    await mkdir(dir, { recursive: true });
    await writeJsonAtomic(path.join(dir, 'run.json'), run);
    await this.prune(run.siteId, run.journeyId, keep);
  }

  /** Deletes what a run that does not count has written so far. */
  async dropRun(run: RunResult): Promise<void> {
    await rm(path.join(this.runsDir(run.siteId, run.journeyId), run.id), { recursive: true, force: true });
  }

  private async runIds(siteId: string, journeyId: string): Promise<string[]> {
    try {
      const entries = await readdir(this.runsDir(siteId, journeyId), { withFileTypes: true });
      return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
    } catch {
      return [];
    }
  }

  private async prune(siteId: string, journeyId: string, keep: number): Promise<void> {
    const ids = await this.runIds(siteId, journeyId);
    for (const id of ids.slice(Math.max(keep, 1))) {
      await rm(path.join(this.runsDir(siteId, journeyId), id), { recursive: true, force: true });
    }
  }

  async listRuns(siteId: string, journeyId: string, limit = 50): Promise<RunResult[]> {
    const ids = (await this.runIds(siteId, journeyId)).slice(0, limit);
    const runs: RunResult[] = [];
    for (const id of ids) {
      try {
        runs.push(JSON.parse(await readFile(path.join(this.runsDir(siteId, journeyId), id, 'run.json'), 'utf8')) as RunResult);
      } catch {
        // A run still being written or a stray folder; skip it.
      }
    }
    return runs;
  }

  async latestRun(siteId: string, journeyId: string): Promise<RunResult | undefined> {
    return (await this.listRuns(siteId, journeyId, 1))[0];
  }

  /** Resolves a stored artifact path, refusing anything outside the data directory. */
  artifactPath(siteId: string, journeyId: string, runId: string, file: string): string | undefined {
    const safe = [siteId, journeyId, runId, file].every((p) => /^[A-Za-z0-9._-]+$/.test(p) && !p.includes('..'));
    if (!safe) return undefined;
    return path.join(this.runsDir(siteId, journeyId), runId, file);
  }

  private get statePath(): string {
    return path.join(this.dataDir, 'state.json');
  }

  async readState(): Promise<Record<string, JourneyState>> {
    try {
      return JSON.parse(await readFile(this.statePath, 'utf8')) as Record<string, JourneyState>;
    } catch {
      return {};
    }
  }

  async writeState(state: Record<string, JourneyState>): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    await writeJsonAtomic(this.statePath, state);
  }
}

export async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}

export function stateKey(siteId: string, journeyId: string): string {
  return `${siteId}/${journeyId}`;
}
