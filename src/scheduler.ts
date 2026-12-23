import type { Engine } from './engine.js';
import type { ResolvedJourney, ResolvedSite } from './types.js';
import { stateKey } from './store.js';

/** A check that was started at `since` and may not have run: it is tried again, but not before `at`. */
interface Retry {
  since: number;
  at: number;
  wait: number;
}

/** How long a check at the end of quiet hours or of a pause that could not run waits for its next try. The wait doubles every time. */
const RETRY_MS = 10 * 60_000;

/**
 * Runs each journey on its own interval. Journeys that are due are batched into one
 * browser session; the engine serialises batches so checks never overlap.
 */
export class Scheduler {
  private timer?: NodeJS.Timeout;
  private nextRun = new Map<string, number>();
  /** When journeys are checked whatever their interval: the end of quiet hours or of a pause, or the next try. */
  private again = new Map<string, number>();
  /** Checks of `again` that were started, until one is known to have run. */
  private retry = new Map<string, Retry>();
  private busy = false;

  constructor(
    private readonly engine: Engine,
    private readonly tickMs = 15_000,
    private readonly onError?: (message: string) => void,
    private readonly retryMs = RETRY_MS,
  ) {}

  async start(): Promise<void> {
    const state = await this.engine.store.readState();
    const now = Date.now();
    for (const site of this.engine.sites) {
      for (const journey of site.journeys) {
        const last = state[stateKey(site.id, journey.id)]?.lastRunAt;
        // Resume where we left off after a restart instead of re-running everything at once.
        const due = last ? Date.parse(last) + journey.intervalMs : now;
        this.nextRun.set(stateKey(site.id, journey.id), Math.max(now, due));
      }
    }
    await this.tick();
    this.timer = setInterval(() => void this.tick(), this.tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  nextRunAt(siteId: string, journeyId: string): number | undefined {
    const key = stateKey(siteId, journeyId);
    const next = this.nextRun.get(key);
    const again = this.again.get(key);
    return next !== undefined && again !== undefined ? Math.min(next, again) : next;
  }

  /**
   * Read from the files on every tick. Other processes write them: a check started by hand can hold a message,
   * and a pause can begin and end between two ticks. Only a check that ran is written to the state and ends the wait.
   */
  private async readAgain(): Promise<void> {
    const state = await this.engine.store.readState();
    // The journey can still have a time of its own, for a message that this very check left waiting.
    for (const [key, { since }] of this.retry) if (Date.parse(state[key]?.lastRunAt ?? '') >= since) this.retry.delete(key);
    this.again = await this.engine.checksAgain(state, this.retry);
    for (const key of this.retry.keys()) if (!this.again.has(key)) this.retry.delete(key);
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.runDue();
    } catch (e) {
      // Never let one bad batch (disk full, browser cannot start) stop the monitor for good.
      this.onError?.(`Scheduled checks failed: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  private async runDue(): Promise<void> {
    const now = Date.now();
    // Before the times are read: a pause that ends in between is over for both at the next tick.
    const paused = await this.engine.paused(now);
    await this.readAgain();
    this.engine.notePaused(paused, now);
    const due: { site: ResolvedSite; journey: ResolvedJourney }[] = [];
    for (const site of this.engine.sites) {
      // Its times stay as they are: what is overdue runs at the first tick afterwards.
      if (paused.has(site.id)) continue;
      for (const journey of site.journeys) {
        const key = stateKey(site.id, journey.id);
        const again = (this.again.get(key) ?? Infinity) <= now;
        if (!again && (this.nextRun.get(key) ?? 0) > now) continue;
        // A check by hand is under way. It may have begun during the pause and not count: a later tick knows.
        if (again && this.engine.isPending(site.id, journey.id)) continue;
        due.push({ site, journey });
        if (again) {
          const last = this.retry.get(key);
          // Before its time: another pause or other quiet hours have ended since, and the waits begin anew.
          const wait = last && last.at <= now ? 2 * last.wait : this.retryMs;
          this.retry.set(key, { since: now, at: now + wait, wait });
        }
        this.nextRun.set(key, now + journey.intervalMs);
      }
    }
    if (!due.length) return;
    await this.engine.run(due, {
      skipped: ({ site, journey }) => {
        const key = stateKey(site.id, journey.id);
        this.nextRun.set(key, now);
        this.retry.delete(key);
      },
    });
    await this.readAgain();
  }
}
