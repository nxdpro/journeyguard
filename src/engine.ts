import type { Browser } from 'playwright';
import type { Config, Language, ResolvedJourney, ResolvedSite, RunResult } from './types.js';
import { launchBrowser, MonitorError, newRunId, runJourney } from './runner.js';
import { Store, stateKey, type HeldKind, type HeldMessages, type JourneyState } from './store.js';
import { addQuietOutage, brokeAgain, buildMessage, checkAgainAt, dispatchTo, guestPassedStages, heldKind, inLanguage, loginNotice, loginStage, loginStop, messageFor, NO_OUTAGE, outageStage, quietDecision, repeatAlert, seenFixed, stillWaiting, toldStages, transition, translateRun, uniqueChannels, type AlertMessage } from './alerts/index.js';
import { forgetPayments, goneNames, observePayments, offeredNow } from './payments.js';
import { activePause, pausedDuring, pausedUntil, readPauses, type ActivePause } from './pause.js';
import { redact } from './util.js';

/** After this many checks in a row that could not run, the monitor itself is reported as broken. */
const MONITOR_FAILURE_THRESHOLD = 3;

export interface EngineEvents {
  onResult?: (run: RunResult) => void;
  onAlert?: (title: string, results: { channel: string; ok: boolean; error?: string }[]) => void;
  onError?: (message: string) => void;
  /** Quiet hours hold a message about this site until then (ISO time). */
  onHeld?: (title: string, until: string, site: ResolvedSite) => void;
  /** A site is paused now, or until another time than was said before; without `pause`, it is checked again. */
  onPause?: (site: ResolvedSite, pause: ActivePause | undefined) => void;
  /** The result of a check was dropped because the site was paused while it ran. */
  onDropped?: (run: RunResult) => void;
}

export interface RunOptions {
  /** Started by a person: a paused site is checked too, and nothing is sent about it. */
  manual?: boolean;
  /** Called for every journey that was not checked, or whose result was dropped, because its site is paused. */
  skipped?: (target: Target) => void;
}

type Target = { site: ResolvedSite; journey: ResolvedJourney };

/** How long a journey may stay "not tested" before the owner hears about it. */
const UNTESTED_AFTER_MS = 24 * 60 * 60 * 1000;

/** Runs journeys, stores results, and sends alerts on state changes. */
export class Engine {
  readonly store: Store;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = new Set<string>();
  private monitorErrorsInRow = 0;
  private monitorAlerted = false;
  /** The end of the quiet hours that held a message about the monitor itself, until it is delivered or no longer due. */
  private monitorHeldUntil?: string;
  private lastRealCheck = 0;
  private readonly startedAt = Date.now();
  private lastAllPausedAt = 0;
  /** What was last said about each paused site. */
  private saidPaused = new Map<string, string>();
  private saidDamaged = false;

  constructor(
    readonly config: Config,
    readonly sites: ResolvedSite[],
    private readonly events: EngineEvents = {},
    /** `now` is the clock that quiet hours and pauses go by. */
    private readonly options: { save: boolean; alert: boolean; now?: () => number } = { save: true, alert: true },
  ) {
    this.store = new Store(config.settings.dataDir);
  }

  /** True while the journey is queued or running (used to refuse duplicate "run now" requests). */
  isPending(siteId: string, journeyId: string): boolean {
    return this.pending.has(stateKey(siteId, journeyId));
  }

  /**
   * Is the monitor actually able to check? False after repeated monitor errors, or when no real
   * check has completed for twice the longest journey interval (plus a grace period after start and
   * after a pause of every site).
   */
  healthy(now = Date.now()): boolean {
    if (this.monitorErrorsInRow >= MONITOR_FAILURE_THRESHOLD) return false;
    const longest = Math.max(0, ...this.sites.flatMap((s) => s.journeys.map((j) => j.intervalMs)));
    const since = Math.max(this.lastRealCheck, this.lastAllPausedAt) || this.startedAt;
    return now - since < longest * 2 + 10 * 60_000;
  }

  private async pauseEntries() {
    const { entries, damaged } = await readPauses(this.store.dataDir);
    if (damaged && !this.saidDamaged) {
      this.events.onError?.('pause.json could not be read, or not all of it. What could not be read pauses nothing. "journeyguard resume" writes the file anew.');
    }
    this.saidDamaged = damaged;
    return entries;
  }

  /** The sites that are paused, by id. */
  async paused(now = this.now()): Promise<Map<string, ActivePause>> {
    const entries = await this.pauseEntries();
    return new Map(
      this.sites.flatMap((site) => {
        const pause = activePause(site, entries, now);
        return pause ? [[site.id, pause] as const] : [];
      }),
    );
  }

  /**
   * The journeys that are checked at some time whatever their interval, and when (checkAgainAt()). By key.
   * A check in `tries` was started for it and has not run: it waits for its next try, but not longer than
   * until a pause or quiet hours end that were not over when it was started.
   */
  async checksAgain(state: Record<string, JourneyState>, tries: ReadonlyMap<string, { since: number; at: number }> = new Map()): Promise<Map<string, number>> {
    const entries = await this.pauseEntries();
    const times = this.sites.flatMap((site) =>
      site.journeys.map((journey) => {
        const key = stateKey(site.id, journey.id);
        const pauseEnd = pausedUntil(entries, site.id);
        const due = checkAgainAt(state[key], pauseEnd);
        const tried = tries.get(key);
        if (due === undefined || !tried) return [key, due] as const;
        const news = checkAgainAt({ lastRunAt: new Date(tried.since).toISOString(), held: state[key]?.held }, pauseEnd);
        return [key, Math.min(Math.max(due, tried.at), news ?? Infinity)] as const;
      }),
    );
    return new Map(times.filter((entry): entry is [string, number] => entry[1] !== undefined));
  }

  /** For the scheduler, on every tick: what is paused is news once, and a monitor that has nothing to check is healthy. */
  notePaused(paused: Map<string, ActivePause>, now = Date.now()): void {
    const watched = this.sites.filter((s) => s.journeys.length);
    if (watched.length && watched.every((s) => paused.has(s.id))) this.lastAllPausedAt = now;
    for (const site of watched) {
      const pause = paused.get(site.id);
      const news = pause && JSON.stringify(pause);
      if (news === this.saidPaused.get(site.id)) continue;
      if (news) this.saidPaused.set(site.id, news);
      else this.saidPaused.delete(site.id);
      this.events.onPause?.(site, pause);
    }
  }

  /** Runs the given journeys one after another in a shared browser. Calls are serialised. */
  run(targets: Target[], options: RunOptions = {}): Promise<RunResult[]> {
    const fresh = targets.filter((t) => !this.pending.has(stateKey(t.site.id, t.journey.id)));
    for (const t of fresh) this.pending.add(stateKey(t.site.id, t.journey.id));
    const job = this.queue.then(() => this.runNow(fresh, options)).finally(() => {
      // Normally released one by one in runNow; this also covers a batch that threw.
      for (const t of fresh) this.pending.delete(stateKey(t.site.id, t.journey.id));
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  runAll(): Promise<RunResult[]> {
    return this.run(this.sites.flatMap((site) => site.journeys.map((journey) => ({ site, journey }))));
  }

  /**
   * Journeys whose interval has passed since their last run, for cron jobs that call `run --due`
   * every few minutes. A little slack keeps a 15m journey on a 15-minute cron from skipping turns.
   * After quiet hours that kept a message back, and after `journeyguard pause`, a journey is due at once
   * (checksAgain()). A paused site is not checked.
   */
  async dueTargets(now = Date.now()): Promise<Target[]> {
    const state = await this.store.readState().catch(() => ({}) as Awaited<ReturnType<Store['readState']>>);
    const paused = await this.paused(now);
    const again = await this.checksAgain(state);
    return this.sites.filter((site) => !paused.has(site.id)).flatMap((site) =>
      site.journeys
        .filter((journey) => {
          const key = stateKey(site.id, journey.id);
          const last = state[key]?.lastRunAt;
          if ((again.get(key) ?? Infinity) <= now) return true;
          const slack = Math.min(120_000, journey.intervalMs / 10);
          return !last || Date.parse(last) + journey.intervalMs - slack <= now;
        })
        .map((journey) => ({ site, journey })),
    );
  }

  private async runNow(targets: Target[], { manual, skipped }: RunOptions): Promise<RunResult[]> {
    if (!targets.length) return [];
    const results: RunResult[] = [];
    let browser: Browser | undefined;
    const ensureBrowser = async () => {
      if (!browser || !browser.isConnected()) {
        await browser?.close().catch(() => undefined);
        browser = await launchBrowser(this.config.settings);
      }
      return browser;
    };
    try {
      for (const { site, journey } of targets) {
        const from = this.now();
        // Asked before each journey: a pause can begin while a long batch is under way.
        if (!manual && (await this.paused(from)).has(site.id)) {
          this.pending.delete(stateKey(site.id, journey.id));
          skipped?.({ site, journey });
          continue;
        }
        let run: RunResult | undefined;
        let lastError = '';
        // One extra try when the browser itself crashed, so an OOM kill is not reported as an outage.
        for (let attempt = 0; attempt < 2 && !run; attempt++) {
          try {
            run = await runJourney(site, journey, { settings: this.config.settings, artifactDir: this.store.artifactDir, browser: await ensureBrowser() });
          } catch (e) {
            lastError = redact((e as Error).message.split('\n')[0] ?? String(e));
            if (!(e instanceof MonitorError) && browser?.isConnected()) break;
          }
        }
        if (!run) {
          this.events.onError?.(`${site.name} / ${journey.name}: ${lastError}`);
          run = monitorErrorRun(site, journey, lastError);
        }
        const inPause = pausedDuring(site, await this.pauseEntries(), from, this.now());
        // It may have met work in progress, and says nothing about the site as its visitors will find it.
        if (inPause && !manual) {
          await this.store.dropRun(run).catch(() => undefined);
          this.pending.delete(stateKey(site.id, journey.id));
          this.events.onDropped?.(run);
          skipped?.({ site, journey });
          continue;
        }
        try {
          await this.record(site, journey, run, inPause);
        } catch (e) {
          this.events.onError?.(`Could not save the result for ${site.name} / ${journey.name}: ${(e as Error).message}`);
        }
        results.push(run);
        this.pending.delete(stateKey(site.id, journey.id));
        this.events.onResult?.(run);
        await this.trackMonitorHealth(run);
      }
    } finally {
      await browser?.close().catch(() => undefined);
    }
    return results;
  }

  /** Tells the owner (once) when JourneyGuard itself cannot run checks, and when it recovers. */
  private async trackMonitorHealth(run: RunResult): Promise<void> {
    if (!run.monitorError) {
      this.monitorErrorsInRow = 0;
      this.lastRealCheck = Date.now();
      if (this.monitorAlerted) {
        // Held by quiet hours: the first check that works after them says it.
        if (this.monitorIsQuiet('monitor-recovered')) return;
        // Refused by every channel: due again after the next check, like every message.
        if (!(await this.sendMonitorAlert(run, 'recovery'))) return;
        this.monitorAlerted = false;
      }
      this.monitorHeldUntil = undefined;
      return;
    }
    this.monitorErrorsInRow++;
    if (!this.monitorAlerted && this.monitorErrorsInRow >= MONITOR_FAILURE_THRESHOLD && !this.monitorIsQuiet('monitor')) {
      this.monitorAlerted = await this.sendMonitorAlert(run, 'monitor');
    }
    // Nothing waits any more: the alert was delivered, or "checking again" is no longer true.
    if (this.monitorAlerted) this.monitorHeldUntil = undefined;
  }

  /** The quiet hours of the settings: these messages go to the global channels, not to those of a site. */
  private monitorIsQuiet(kind: 'monitor' | 'monitor-recovered'): boolean {
    const decision = quietDecision(this.config.settings, this.now(), this.monitorHeldUntil, kind);
    if (decision === 'send') return false;
    this.monitorHeldUntil = decision;
    return true;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Only to the global channels: a site's own channels may belong to a client, who cannot repair the monitor. */
  private async sendMonitorAlert(run: RunResult, kind: 'monitor' | 'recovery'): Promise<boolean> {
    if (!this.options.alert || !this.config.alerts.length) return false;
    const { language, dashboard } = this.config.settings;
    const build = (lang: Language) => buildMessage(translateRun(run, language, lang), kind === 'monitor' ? 'monitor' : 'monitor-recovered', lang, { publicUrl: dashboard.publicUrl });
    const results = await dispatchTo(uniqueChannels(this.config.alerts), build, language);
    this.events.onAlert?.(build(language).title, results);
    return results.some((r) => r.ok);
  }

  /** `inPause`: a check by hand during a pause. It is recorded, and sends and holds nothing. */
  private async record(site: ResolvedSite, journey: ResolvedJourney, run: RunResult, inPause = false): Promise<void> {
    if (!this.options.save) return;
    // Saving the run is best effort: a full disk must never stop a failure alert from going out.
    await this.store.saveRun(run, this.config.settings.keepRuns).catch((e: Error) => {
      this.events.onError?.(`Could not save the run for ${site.name} / ${journey.name}: ${e.message}`);
    });
    if (run.monitorError) return; // says nothing about the site: leave its state alone

    const state = await this.store.readState();
    const key = stateKey(site.id, journey.id);
    const prev = inLanguage(state[key], this.config.settings.language);
    const again = brokeAgain(prev, run);
    const kind = again && run.status === 'failed' ? 'failure' : transition(prev, run);
    const notice = loginNotice(prev, run);
    const mark = loginStage(prev, run);
    const login = loginStop(run) !== undefined;
    const next: JourneyState = {
      status: run.status,
      since: prev && prev.status === run.status ? prev.since : run.startedAt,
      lastRunAt: run.startedAt,
      lastRunId: run.id,
      alerted: prev?.alerted,
      // Start of the current outage; kept until it is resolved so downtime is measured correctly.
      failingSince: run.status === 'failed' ? (prev?.failingSince ?? run.startedAt) : prev?.failingSince,
      // The furthest stage that failed during the outage: the one a later run must see working.
      failedStage: outageStage(again && !prev?.brokeAgain ? undefined : prev, run),
      alertedAt: prev?.alertedAt,
      remindedAt: prev?.remindedAt,
      toldStages: prev?.toldStages,
      recoveredAt: run.status === 'failed' ? undefined : (prev?.recoveredAt ?? (kind === 'recovery' ? run.startedAt : undefined)),
      brokeAgain: again,
      outages: again && !prev?.brokeAgain ? (prev?.outages ?? 1) + 1 : prev?.outages,
      quietOutage: prev?.quietOutage,
      untestedSince: run.inconclusive ? (prev?.untestedSince ?? run.startedAt) : undefined,
      // A run that reaches the checkout login ends a stretch of runs stopped before it (a firewall, a
      // CAPTCHA): the next stretch is counted from that run and has its own reminder.
      loginReachedAt: login ? run.startedAt : run.inconclusive ? prev?.loginReachedAt : undefined,
      untestedAlerted: run.inconclusive && !login ? prev?.untestedAlerted : undefined,
      // A journey that is marked a login shop starts again without proof that a guest can buy.
      guestPassed: guestPassedStages(prev, run).filter((name) => name !== mark),
      lang: this.config.settings.language,
      loginStage: mark,
      loginReminded: mark ? prev?.loginReminded : undefined,
      undelivered: prev?.undelivered,
    };
    const alerting = this.options.alert && !inPause;
    const canAlert = alerting && journey.alerts.length > 0;
    const { settings } = this.config;
    const publicUrl = settings.dashboard.publicUrl;
    /** The run as a reader of this language sees it. Only for the text of a message, never for a decision. */
    const runIn = (lang: Language) => translateRun(run, settings.language, lang);
    const { timezone } = site;
    const runDir = this.store.artifactDir(site, journey, run.id);
    const held: HeldMessages = { ...prev?.held };
    // R13: the alert about the new outage and the "working again" it replaces are one piece of news. The time that
    // one of them has waited counts for the other, or a journey that breaks and recovers every night tells nothing.
    if (again || prev?.brokeAgain) {
      held.failure ??= held.recovery;
      held.recovery ??= held.failure;
    }
    const due = new Set<HeldKind>();
    /**
     * Words the message for every channel and sends it. True when at least one channel accepted it;
     * otherwise, also when quiet hours hold it, it is due again on the next run. The log has it in the
     * report language.
     */
    const send = async (build: (lang: Language) => AlertMessage): Promise<boolean> => {
      const msg = build(settings.language);
      const kind = heldKind(msg);
      due.add(kind);
      if (!canAlert) return false;
      const decision = quietDecision(site, this.now(), held[kind], msg.kind);
      if (decision !== 'send') {
        held[kind] = decision;
        this.events.onHeld?.(msg.title, decision, site);
        return false;
      }
      const results = await dispatchTo(journey.alerts, build, settings.language);
      this.events.onAlert?.(msg.title, results);
      const refused = results.filter((r) => !r.ok).map((r) => r.channel);
      next.undelivered = refused.length ? [...new Set(refused)] : undefined;
      const delivered = results.some((r) => r.ok);
      if (delivered) due.delete(kind);
      return delivered;
    };

    // R1 to R5 and R13: the failure alert opens, "working again" closes.
    if (kind) {
      const outage = again ? { ...prev!, failingSince: again.since } : prev;
      // The failure alert also names the outages of the night that are over: no other message will.
      const over = again ? { from: prev!.failingSince ?? prev!.since, to: again.repairedAt, count: next.outages! - 1 } : prev?.quietOutage;
      if (await send((lang) => messageFor(run, kind, lang, settings, runDir, outage, site, kind === 'failure' ? over : undefined))) {
        next.alerted = kind;
        if (kind === 'recovery') Object.assign(next, NO_OUTAGE);
        else {
          Object.assign(next, { alertedAt: run.startedAt, remindedAt: undefined, toldStages: toldStages(undefined, run), quietOutage: undefined, brokeAgain: undefined, outages: undefined });
          // From here on the open alert is about the new outage.
          if (again) next.failingSince = again.since;
        }
      }
    } else if (prev?.alerted !== 'failure' && seenFixed(prev, run)) {
      // An outage nobody was told about is over: the next one starts from a clean record. When quiet
      // hours are the reason that nobody was told, the owner hears about it when they end.
      if (prev?.failingSince && held.failure) next.quietOutage = addQuietOutage(prev, run);
      Object.assign(next, NO_OUTAGE);
    }
    // R9 and R10: an outage that goes on, or that got worse.
    if (run.status === 'failed' && prev?.alerted === 'failure' && !again) {
      next.alertedAt ??= run.startedAt;
      next.toldStages ??= toldStages(undefined, run);
      const repeat = repeatAlert(prev, run, journey);
      if (repeat && (await send((lang) => messageFor(run, repeat, lang, settings, runDir, prev, site)))) {
        next.remindedAt = run.startedAt;
        next.toldStages = toldStages(next, run);
      }
    }
    // R11: outages that came and went in quiet hours, told by the first run after them that sees the
    // journey working. Nothing was open, so nothing is closed. Not while a later outage goes on.
    if (next.quietOutage && !next.failingSince) {
      const past = { ...prev!, failedStage: next.quietOutage.stage };
      const outage = next.quietOutage;
      if (seenFixed(past, run) && (await send((lang) => messageFor(run, 'recovery', lang, settings, runDir, past, site, outage)))) next.quietOutage = undefined;
    }
    // R6: a checkout a guest got through and that now asks for a login is told in this run. It is the
    // owner's own change, or a broken page that looks like one. From here on the journey is a login
    // shop, and an alert whose fault can no longer be seen fixed is closed by this notice, which says
    // so. The login reminder still follows, a day after the notice.
    if (notice) {
      if (await send((lang) => buildMessage(runIn(lang), 'login-started', lang, { publicUrl, closesAlert: notice === 'closes' }))) {
        next.loginStage = loginStop(run);
        next.guestPassed = next.guestPassed?.filter((name) => name !== next.loginStage);
        // The day until the reminder counts from the notice, whatever kept the journey "not tested" before it.
        next.untestedSince = run.startedAt;
        if (notice === 'closes') next.alerted = undefined;
        // A later outage of the night was not seen fixed: what R11 says of the one before it is then the login, not "it works now".
        if (next.quietOutage && next.failingSince) next.quietOutage = { ...next.quietOutage, stage: undefined };
        // The notice asks the owner to look at the checkout: a failure that quiet hours held is not told on top of it.
        if (notice === 'closes' || (held.failure && next.alerted !== 'failure')) Object.assign(next, NO_OUTAGE);
      }
    }
    // R8: "not tested" never alerts on its own, but forever "not tested" means nobody is watching: say
    // so once. A login shop hears about its login once for as long as it asks for one. Runs that are
    // stopped anywhere else (a firewall, a CAPTCHA) get the ordinary reminder once per stretch, on a
    // login shop too, where the stretch is counted from the last run that reached the login. The
    // reminder never touches an open alert (R7).
    const reminded = login ? next.loginStage === undefined || next.loginReminded : next.untestedAlerted;
    const since = login ? next.untestedSince : (next.loginReachedAt ?? next.untestedSince);
    const untestedFor = since ? Date.parse(run.startedAt) - Date.parse(since) : 0;
    if (run.inconclusive && !reminded && untestedFor >= Math.max(UNTESTED_AFTER_MS, 3 * journey.intervalMs)) {
      if (await send((lang) => buildMessage(runIn(lang), 'untested', lang, { publicUrl }))) {
        if (login) next.loginReminded = true;
        else next.untestedAlerted = true;
      }
    }
    // R12: a payment method that disappeared is told once, as a notice: it opens no alert and closes
    // none. Without any channel the note on the dashboard is the notice. With alerts switched off for
    // this run it stays due.
    const { memory, gone } = observePayments(prev?.payments, run.payments, run.startedAt);
    next.payments = memory;
    if (memory && run.payments && gone.length) {
      const payments = { gone, names: goneNames(gone, run.payments), offered: offeredNow(memory, run.payments, gone) };
      const noChannel = alerting && !canAlert;
      if (noChannel || (await send((lang) => buildMessage(runIn(lang), 'payment-change', lang, { publicUrl, payments, timezone })))) {
        next.payments = forgetPayments(memory, gone, run.startedAt);
      }
    }
    const waiting = stillWaiting(Object.keys(held) as HeldKind[], due, run, next);
    next.held = waiting.length ? Object.fromEntries(waiting.map((kind) => [kind, held[kind]])) : undefined;
    if (inPause && journey.alerts.length) {
      const untold = new Set([...due, ...waiting, ...stillWaiting(prev?.checkAfterPause ?? [], due, run, next)]);
      if (untold.size) next.checkAfterPause = [...untold];
    }
    // Read again: sending takes a while, and a check started by hand may have recorded another journey meanwhile.
    // A file that cannot be read comes back empty: then what was read before is the better copy.
    const latest = await this.store.readState();
    await this.store.writeState({ ...(Object.keys(latest).length ? latest : state), [key]: next }).catch((e: Error) => {
      this.events.onError?.(`Could not save the alert state: ${e.message}`);
    });
  }
}

/** A placeholder result shown on the dashboard when the monitor itself failed. Never alerts. */
function monitorErrorRun(site: ResolvedSite, journey: ResolvedJourney, message: string): RunResult {
  const startedAt = new Date().toISOString();
  return {
    id: newRunId(),
    siteId: site.id,
    siteName: site.name,
    siteUrl: site.url,
    journeyId: journey.id,
    journeyName: journey.name,
    status: 'warning',
    startedAt,
    durationMs: 0,
    attempts: 1,
    stages: [{ name: 'Monitor', status: 'warning', durationMs: 0, steps: [], reason: `JourneyGuard could not run this check: ${message}` }],
    hints: [],
    info: {},
    monitorError: message,
  };
}
