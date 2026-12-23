import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../../src/config.js';
import { resolveSites } from '../../src/resolve.js';
import { Engine } from '../../src/engine.js';
import { listen } from '../../src/server.js';
import { nextLocalTime, parseClock } from '../../src/timewindow.js';
import type { AlertConfig, RunResult } from '../../src/types.js';
import { stateKey, type JourneyState } from '../../src/store.js';

export const STAGES = ['Website', 'Products', 'Cart', 'Checkout', 'Payment'];
export const STAGES_EL = ['Ιστοσελίδα', 'Προϊόντα', 'Καλάθι', 'Ταμείο', 'Πληρωμή'];
export type Sent = { event: string; title: string; text: string; quietOutage?: boolean; to: string };
export interface Table {
  /**
   * Plays the steps; for each run, the events that were sent ("-" for none, "a+b" for two). A step is
   * pass, no-card (a pass where the card is not offered), login, fail:Stage or blocked:Stage, +Nd or
   * +Nh for time going by, @HH:MM to have the next run start at that time in Athens, hook:down /
   * hook:up for the channel, alerts:off / alerts:on for runs with --no-alerts, pause:on / pause:off for
   * checks by hand while the site is paused. "~Stage" after a run
   * makes that stage slow: it passes with a warning. Two messages are "recovery" events with their own
   * wording: the closing message of a login shop is shown as "login-back", the one about an outage
   * during quiet hours as "quiet-outage".
   */
  play: (steps: string) => Promise<string[]>;
  sent: Sent[];
  /** Channels, by name, that refuse every message. */
  refusing: Set<string>;
  /** The time of the last run. */
  now: () => number;
  state: () => Promise<JourneyState | undefined>;
  /** Starts a new journey history, optionally from a stored state. */
  reset: (state?: object) => Promise<void>;
  /** Changes the report language, as an owner who edits `language` does. Greek runs carry Greek stage names. */
  language: (lang: 'en' | 'el' | 'es') => void;
}
export const LOGIN_BACK = /loads again and asks customers to log in|φορτώνει ξανά και ζητά από τους πελάτες να συνδεθούν|vuelve a cargarse y pide a los clientes que inicien sesión/;
export const LOGIN_REMINDER = /only checked up to the checkout login/;
export const DAY = 86_400_000;

export const ATHENS = 'Europe/Athens';
const shown = (m: Sent) => (m.quietOutage ? 'quiet-outage' : m.event === 'recovery' && LOGIN_BACK.test(m.title) ? 'login-back' : m.event);

/**
 * `settings` are those of the file. The one global channel is called "hook"; `site` gives more settings
 * of the site, with channels it makes from a name.
 */
export async function withTable(body: (t: Table) => Promise<void>, settings: object = {}, more: { site?: (channel: (name: string) => AlertConfig) => object } = {}): Promise<void> {
  const sent: Sent[] = [];
  const refusing = new Set<string>();
  let down = false;
  const hook = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const to = req.url!.slice(1);
      if (down || refusing.has(to)) res.statusCode = 503;
      else sent.push({ ...JSON.parse(data), to });
      res.end('ok');
    });
  });
  const port = await listen(hook, '127.0.0.1', 0);
  const channel = (name: string): AlertConfig => ({ type: 'webhook', name, url: `http://127.0.0.1:${port}/${name}` });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-table-'));
  try {
    const config = normalizeConfig({
      settings: { dataDir: dir, ...settings },
      alerts: [channel('hook')],
      sites: [{ name: 'Demo', url: 'http://127.0.0.1:9/', journeys: [{ preset: 'woocommerce', interval: '15m' }], ...more.site?.(channel) }],
    });
    const sites = resolveSites(config);
    const site = sites[0]!;
    const journey = site.journeys[0]!;
    let clock = Date.parse('2026-03-01T08:00:00Z');
    const engines = [true, false].map((alert) => new Engine(config, sites, {}, { save: true, alert, now: () => clock }));
    let engine = engines[0]!;
    const key = stateKey(site.id, journey.id);
    const record = (run: RunResult) => (engine as unknown as { record: (s: typeof site, j: typeof journey, r: RunResult, inPause: boolean) => Promise<void> }).record(site, journey, run, inPause);
    let inPause = false;
    let n = 0;
    let names = STAGES;
    const makeRun = (step: string): RunResult => {
      const [shape, slow] = step.split('~') as [string, string | undefined];
      assert.ok(slow === undefined || STAGES.includes(slow), `unknown stage in "${step}"`);
      const [what, at] = shape === 'login' ? ['login', 'Checkout'] : shape === 'no-card' ? ['pass'] : shape.split(':');
      const stop = at ? STAGES.indexOf(at) : STAGES.length;
      assert.ok(['pass', 'login', 'fail', 'blocked'].includes(what!) && stop >= 0, `unknown step "${shape}"`);
      const reason = what === 'login' ? 'The shop requires customers to log in before checkout, so the guest check stops here.' : 'A firewall stopped the check.';
      return {
        id: `run-${String(++n).padStart(5, '0')}`,
        siteId: site.id,
        siteName: site.name,
        siteUrl: site.url,
        journeyId: journey.id,
        journeyName: journey.name,
        status: what === 'fail' ? 'failed' : what === 'pass' && !slow ? 'passed' : 'warning',
        inconclusive: what === 'login' || what === 'blocked' ? true : undefined,
        failedStage: what === 'fail' ? names[stop] : undefined,
        startedAt: new Date(clock).toISOString(),
        durationMs: 1000,
        attempts: 1,
        stages: names.map((name, i) =>
          i < stop
            ? { name, status: STAGES[i] === slow ? ('warning' as const) : ('passed' as const), durationMs: 1, steps: [] }
            : i === stop && what === 'fail'
              ? { name, status: 'failed' as const, durationMs: 1, steps: [], error: `HTTP 500 on ${site.url}` }
              : { name, status: 'not_tested' as const, durationMs: 1, steps: [], reason: i === stop ? reason : undefined },
        ),
        hints: what === 'login' ? [{ id: 'login-required', severity: 'info', title: 'The shop requires login before checkout', detail: 'This is how the shop is set up.' }] : [],
        info: what === 'login' ? { loginRequired: true } : {},
        payments: what === 'pass' ? { cart: '/product/coffee/', methods: [...(shape === 'no-card' ? [] : [{ id: 'stripe', label: 'Card' }]), { id: 'cod', label: 'Cash on delivery' }] } : undefined,
      };
    };
    await body({
      sent,
      refusing,
      now: () => clock,
      state: async () => (await engine.store.readState())[key],
      reset: async (state) => engine.store.writeState(state ? { [key]: state as JourneyState } : {}),
      language: (lang) => {
        config.settings.language = lang;
        names = lang === 'el' ? STAGES_EL : STAGES;
      },
      play: async (steps) => {
        const out: string[] = [];
        for (const step of steps.split(/,\s*/)) {
          const pause = /^\+(\d+)([dh])$/.exec(step);
          if (pause) clock += Number(pause[1]) * (pause[2] === 'd' ? DAY : DAY / 24);
          else if (step.startsWith('@')) clock = nextLocalTime(clock, parseClock(step.slice(1)), ATHENS) - 15 * 60_000;
          else if (step.startsWith('alerts:')) engine = engines[step === 'alerts:on' ? 0 : 1]!;
          else if (step.startsWith('pause:')) inPause = step === 'pause:on';
          else if (step.startsWith('hook:')) down = step === 'hook:down';
          else {
            clock += 15 * 60_000;
            const before = sent.length;
            await record(makeRun(step));
            out.push(sent.slice(before).map((m) => (shown(m))).join('+') || '-');
          }
        }
        return out;
      },
    });
  } finally {
    hook.close();
    await rm(dir, { recursive: true, force: true });
  }
}
