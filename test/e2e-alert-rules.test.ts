import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../src/config.js';
import { resolveSites } from '../src/resolve.js';
import { Engine } from '../src/engine.js';
import { listen } from '../src/server.js';
import type { RunResult } from '../src/types.js';
import { stateKey, type JourneyState } from '../src/store.js';
import { useDemoShop } from './helpers/demo.js';

useDemoShop();

describe('journey alerts follow one rule table', () => {
  const STAGES = ['Website', 'Products', 'Cart', 'Checkout', 'Payment'];
  const STAGES_EL = ['Ιστοσελίδα', 'Προϊόντα', 'Καλάθι', 'Ταμείο', 'Πληρωμή'];
  type Sent = { event: string; title: string; text: string };
  interface Table {
    /**
     * Plays the steps; for each run, the events that were sent ("-" for none, "a+b" for two). A step is
     * pass, no-card (a pass where the card is not offered), login, fail:Stage or blocked:Stage, +Nd for time going by, hook:down / hook:up for the
     * channel. "~Stage" after a run makes that stage slow: it passes with a warning. The closing
     * message of a login shop is a "recovery" event with its own wording: it is shown as "login-back".
     */
    play: (steps: string) => Promise<string[]>;
    sent: Sent[];
    state: () => Promise<JourneyState | undefined>;
    /** Starts a new journey history, optionally from a stored state. */
    reset: (state?: object) => Promise<void>;
    /** Changes the report language, as an owner who edits `language` does. Greek runs carry Greek stage names. */
    language: (lang: 'en' | 'el' | 'es') => void;
  }
  const LOGIN_BACK = /loads again and asks customers to log in|φορτώνει ξανά και ζητά από τους πελάτες να συνδεθούν|vuelve a cargarse y pide a los clientes que inicien sesión/;
  const LOGIN_REMINDER = /only checked up to the checkout login/;
  const DAY = 86_400_000;

  async function withTable(body: (t: Table) => Promise<void>): Promise<void> {
    const sent: Sent[] = [];
    let down = false;
    const hook = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        if (down) res.statusCode = 503;
        else sent.push(JSON.parse(data));
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-table-'));
    try {
      const config = normalizeConfig({
        settings: { dataDir: dir },
        alerts: [{ type: 'webhook', url: `http://127.0.0.1:${port}/hook` }],
        sites: [{ name: 'Demo', url: 'http://127.0.0.1:9/', journeys: [{ preset: 'woocommerce', interval: '15m' }] }],
      });
      const sites = resolveSites(config);
      const site = sites[0]!;
      const journey = site.journeys[0]!;
      const engine = new Engine(config, sites);
      const key = stateKey(site.id, journey.id);
      const record = (run: RunResult) => (engine as unknown as { record: (s: typeof site, j: typeof journey, r: RunResult) => Promise<void> }).record(site, journey, run);
      let clock = Date.parse('2026-03-01T08:00:00Z');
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
        state: async () => (await engine.store.readState())[key],
        reset: async (state) => engine.store.writeState(state ? { [key]: state as JourneyState } : {}),
        language: (lang) => {
          config.settings.language = lang;
          names = lang === 'el' ? STAGES_EL : STAGES;
        },
        play: async (steps) => {
          const out: string[] = [];
          for (const step of steps.split(/,\s*/)) {
            const days = /^\+(\d+)d$/.exec(step);
            if (days) clock += Number(days[1]) * 86_400_000;
            else if (step.startsWith('hook:')) down = step === 'hook:down';
            else {
              clock += 15 * 60_000;
              const before = sent.length;
              await record(makeRun(step));
              out.push(sent.slice(before).map((m) => (m.event === 'recovery' && LOGIN_BACK.test(m.title) ? 'login-back' : m.event)).join('+') || '-');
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
  const CLOSES = /can no longer be confirmed as fixed/;

  test('R1: fail:Checkout -> failure alert, now open; closed by pass; fail:Checkout -> failure alert again', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Checkout'), ['failure']);
      const s = (await t.state())!;
      assert.deepEqual([s.alerted, s.failedStage], ['failure', 'Checkout']);
      assert.deepEqual(await t.play('pass, fail:Checkout'), ['recovery', 'failure']);
    });
  });

  test('R2: fail:Payment, fail:Payment, fail:Website, fail:Products -> one alert, and Payment stays the stage to see fixed', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Payment, fail:Payment, fail:Website, fail:Products'), ['failure', '-', '-', '-']);
      assert.equal((await t.state())!.failedStage, 'Payment');
      // Also after a reminder: there is no second alert for another stage while one is open.
      assert.deepEqual(await t.play('blocked:Website, +2d, blocked:Website, fail:Products, fail:Payment, fail:Checkout'), ['-', 'untested', '-', '-', '-']);
      assert.equal((await t.state())!.failedStage, 'Payment');
      // A later stage that fails becomes the one to see fixed.
      await t.reset();
      assert.deepEqual(await t.play('fail:Cart, fail:Payment, blocked:Payment'), ['failure', '-', '-']);
      assert.equal((await t.state())!.failedStage, 'Payment');
    });
  });

  test('R3: fail:Checkout, pass, pass -> one "working again", closed', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Checkout, +1d, pass, pass'), ['failure', 'recovery', '-']);
      assert.match(t.sent[1]!.title, /working again/);
      assert.match(t.sent[1]!.text, /Downtime: 24/, 'the downtime is in the message');
      const s = (await t.state())!;
      assert.deepEqual([s.alerted, s.failedStage, s.failingSince], ['recovery', undefined, undefined]);
    });
  });

  test('R4: fail:Products, blocked:Products, blocked:Checkout -> "working again" only when Products was seen passing', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Products, blocked:Products, blocked:Website, blocked:Checkout, blocked:Checkout'), ['failure', '-', '-', 'recovery', '-']);
      assert.equal((await t.state())!.failedStage, undefined);
    });
  });

  test('R5: login, fail:Checkout, login -> the login is back; fail:Checkout, login -> alert and the login is back again', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login, login, fail:Checkout, fail:Checkout, login, login'), ['-', '-', 'failure', '-', 'login-back', '-']);
      assert.deepEqual(await t.play('fail:Checkout, login, fail:Website, fail:Checkout, login'), ['failure', 'login-back', 'failure', '-', 'login-back']);
      assert.ok(!t.sent.some((m) => m.event === 'login-started'), 'this shop has always asked for a login: never the notice');
      assert.equal((await t.state())!.loginStage, 'Checkout');
      // Only the login itself is this shop's healthy result: a firewall at the checkout proves nothing.
      assert.deepEqual(await t.play('fail:Checkout, blocked:Checkout, blocked:Website, login'), ['failure', '-', '-', 'login-back']);
      // A fault before the checkout that is seen fixed is "working again", on a login shop as on any other (R4).
      assert.deepEqual(await t.play('fail:Products, login'), ['failure', 'recovery']);
    });
  });

  test('R6: pass, login, login -> the login notice once; pass, fail:Checkout, login -> the notice closes the alert, no "working again"', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('pass, login, login'), ['-', 'login-started', '-']);
      assert.doesNotMatch(t.sent[0]!.text, CLOSES);
      assert.equal((await t.state())!.loginStage, 'Checkout');
      // Open to guests again, broken, then login only: the notice closes the alert and says so.
      assert.deepEqual(await t.play('pass, fail:Checkout, login, login, pass'), ['-', 'failure', 'login-started', '-', '-']);
      assert.match(t.sent[2]!.text, CLOSES);
      assert.doesNotMatch(t.sent[2]!.text, /Until the last check|could reach/);
      // Closed means closed: the next failure is alerted.
      assert.deepEqual(await t.play('fail:Payment, login, fail:Checkout, login'), ['failure', 'login-started', 'failure', 'login-back']);
      // An alert about a stage before the login was seen fixed: it gets its "working again", and the notice closes nothing.
      await t.reset();
      assert.deepEqual(await t.play('pass, fail:Products, login, login'), ['-', 'failure', 'recovery+login-started', '-']);
      assert.doesNotMatch(t.sent.at(-1)!.text, CLOSES);
    });
  });

  test('R7: fail:Payment, blocked:Checkout, +2d, blocked:Checkout -> the reminder, and the alert stays open, untouched', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('fail:Payment, blocked:Checkout'), ['failure', '-']);
      const before = (await t.state())!;
      assert.deepEqual(await t.play('+2d, blocked:Checkout, blocked:Checkout, blocked:Website'), ['untested', '-', '-']);
      const after = (await t.state())!;
      assert.deepEqual([after.alerted, after.failedStage, after.failingSince], ['failure', 'Payment', before.failingSince]);
      assert.deepEqual(await t.play('fail:Payment, blocked:Payment, pass, fail:Payment'), ['-', '-', 'recovery', 'failure']);
    });
  });

  test('R8: login, +2d, login -> one reminder; fail:Products, login, +2d, login -> not again in the same period of login requirement', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login, login, +2d, login, login'), ['-', '-', 'untested', '-']);
      assert.match(t.sent[0]!.title, /only checked up to the checkout login/);
      assert.doesNotMatch(t.sent[0]!.text, /Nothing is broken/);
      assert.match(t.sent[0]!.text, /Checked on every run: the website, the products and the cart\. Not checked: the checkout form and the payment methods/);
      assert.match(t.sent[0]!.text, /If your shop does not require a login before checkout, open the checkout page/);
      assert.deepEqual(await t.play('fail:Products, login, +2d, login, login, +9d, login'), ['failure', 'recovery', '-', '-', '-']);
      // The period ends when a guest gets through; the next one starts with the notice, and has its own reminder.
      assert.deepEqual(await t.play('pass, login, +2d, login, login'), ['-', 'login-started', 'untested', '-']);
      // A firewall is another matter and has its own reminder.
      assert.deepEqual(await t.play('pass, blocked:Website, +2d, blocked:Website, blocked:Website'), ['-', '-', 'untested', '-']);
      assert.match(t.sent.at(-1)!.title, /could not be tested for a while/);
    });
  });

  test('R8: login, +1d, login -> the login reminder; blocked:Website, +2d, blocked:Website -> the ordinary reminder, once; login -> the stretch is over; blocked:Website, +2d, blocked:Website -> the ordinary reminder once more', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login, +1d, login'), ['-', 'untested']);
      assert.match(t.sent[0]!.title, LOGIN_REMINDER);
      // The firewall starts a stretch of its own: it is counted from the last run that reached the login, not from the first login.
      assert.deepEqual(await t.play('login, blocked:Website, blocked:Website, +2d, blocked:Website, blocked:Website, +5d, blocked:Website'), ['-', '-', '-', 'untested', '-', '-']);
      assert.match(t.sent[1]!.title, /could not be tested for a while/);
      assert.match(t.sent[1]!.text, /A firewall stopped the check/);
      // The checks reach the login again: the stretch is over, and the login reminder is not sent a second time.
      assert.deepEqual(await t.play('login, +2d, login'), ['-', '-']);
      assert.deepEqual(await t.play('blocked:Website, blocked:Checkout, +2d, blocked:Website, blocked:Website'), ['-', '-', 'untested', '-']);
      assert.match(t.sent[2]!.title, /could not be tested for a while/);
      const s = (await t.state())!;
      assert.deepEqual([s.loginStage, s.loginReminded, s.alerted], ['Checkout', true, undefined], 'still a login shop, and no alert was opened');
      // The other order: the firewall first, then the login. Each has its reminder.
      await t.reset();
      assert.deepEqual(await t.play('blocked:Website, +2d, blocked:Website, login, login, blocked:Website, +2d, blocked:Website'), ['-', 'untested', 'untested', '-', '-', 'untested']);
      assert.deepEqual(t.sent.slice(3).map((m) => LOGIN_REMINDER.test(m.title)), [false, true, false]);
    });
  });

  test('R12: pass x3, no-card, no-card -> one notice; next to the message that closes an alert, and never one of its own kind again for 30 days', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('pass, pass, pass, no-card, fail:Payment, blocked:Website, no-card, no-card'), ['-', '-', '-', '-', 'failure', '-', 'recovery+payment-change', '-']);
      const s = (await t.state())!;
      assert.deepEqual([s.alerted, s.failedStage], ['recovery', undefined]);
      assert.deepEqual(await t.play('pass, pass, pass, no-card, no-card, +31d, pass, pass, pass, no-card, no-card'), ['-', '-', '-', '-', '-', '-', '-', '-', '-', 'payment-change']);
    });
  });

  test('in 300 random sequences, with slow stages, every failure alert is closed by exactly one message, none is sent twice, and each message, reminders included, is the one the table gives', async () => {
    let seed = 20261220;
    const pick = <T>(list: T[]): T => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return list[(seed >> 8) % list.length]!;
    };
    const steps = ['pass', 'pass', 'pass', 'no-card', 'no-card', 'login', 'login', 'fail:Website', 'fail:Products', 'fail:Checkout', 'fail:Payment', 'blocked:Website', 'blocked:Checkout', 'blocked:Payment', '+2d'];
    const slow = ['', '', '', '~Website', '~Products', '~Cart', '~Checkout'];
    const CHECKOUT = STAGES.indexOf('Checkout');
    const seen = new Set<string>();
    await withTable(async (t) => {
      for (let i = 0; i < 300; i++) {
        await t.reset();
        // The model: the rule table, written down a second time.
        let open = false;
        let toFix = -1; // the furthest stage that failed while the alert has been open
        let loginShop = false; // the mark
        let guestBought = false; // a guest got through the checkout since the journey was last marked
        let time = 0; // only differences count
        let untestedSince: number | undefined; // since when every run has been "not tested"
        let loginAt: number | undefined; // the last of those runs that reached the login
        let loginReminded = false; // R8, once for as long as the shop asks for a login
        let reminded = false; // R8, once per stretch of runs stopped anywhere else
        let cardSeen = 0; // R12: passed checks that found the card, since it was last forgotten
        let cardMissing = 0; // passed checks in a row that did not
        let silentUntil = -1; // no word about the card before then
        const trail: string[] = [];
        for (let j = 0; j < 18; j++) {
          let step = pick(steps);
          if (!step.startsWith('+')) step += pick(slow);
          const from = t.sent.length;
          const [events] = await t.play(step);
          trail.push(`${step} -> ${events ?? ''}`);
          if (events === undefined) {
            time += 2 * DAY; // "+2d"
            continue;
          }
          time += 15 * 60_000;
          const where = trail.join(' | ');
          const shape = step.split('~')[0]!;
          const [what, at] = shape === 'no-card' ? ['pass'] : shape.split(':');
          // The first stage that did not work in this run. A slow stage works, so the model never looks at "~".
          const reached = what === 'pass' ? STAGES.length : what === 'login' ? CHECKOUT : STAGES.indexOf(at!);
          const expected: string[] = [];
          if (reached > CHECKOUT) {
            guestBought = true;
            loginShop = false; // only a guest who gets through the checkout clears the mark
            loginReminded = false;
          }
          if (what === 'fail') {
            if (!open) expected.push('failure'); // R1; R2 otherwise
            toFix = open ? Math.max(toFix, reached) : reached;
            open = true;
          } else {
            if (open && (what === 'pass' || toFix < reached)) {
              expected.push('recovery'); // R3, R4
              open = false;
            }
            if (what === 'login') {
              if (!loginShop && guestBought) {
                expected.push(open ? 'login-started closes' : 'login-started'); // R6, with proof only
                guestBought = false;
                untestedSince = time; // the day until the login reminder counts from the notice
              } else if (open) {
                expected.push('login-back'); // R5, also where no guest was ever seen to buy
              }
              open = false;
              loginShop = true;
            }
          }
          // R8: a run that tested everything or failed ends every "not tested" stretch.
          if (what === 'pass' || what === 'fail') {
            untestedSince = loginAt = undefined;
            reminded = false;
          } else {
            untestedSince ??= time;
            if (what === 'login') {
              loginAt = time; // reaching the login ends a stretch of runs stopped before it
              reminded = false;
              if (!loginReminded && time - untestedSince >= DAY) {
                expected.push('login-reminder');
                loginReminded = true;
              }
            } else if (!reminded && time - (loginAt ?? untestedSince) >= DAY) {
              expected.push('untested');
              reminded = true;
            }
          }
          // R12: only a check that passed the payment stage says anything about the methods.
          if (shape === 'pass' && time >= silentUntil) {
            cardSeen++;
            cardMissing = 0;
          } else if (shape === 'no-card') {
            if (cardSeen < 3) cardSeen = 0;
            else if (++cardMissing === 2) {
              expected.push('payment-change');
              cardSeen = cardMissing = 0;
              silentUntil = time + 30 * DAY;
            }
          }
          const names = t.sent.slice(from).map((m) =>
            m.event === 'login-started' && CLOSES.test(m.text)
              ? 'login-started closes'
              : m.event === 'recovery' && LOGIN_BACK.test(m.title)
                ? 'login-back'
                : m.event === 'untested' && LOGIN_REMINDER.test(m.title)
                  ? 'login-reminder'
                  : m.event,
          );
          assert.deepEqual(names, expected, where);
          for (const name of names) seen.add(name);
          const now = (await t.state())!;
          assert.equal(now.alerted === 'failure', open, `stored state and sent messages disagree: ${where}`);
          if (open) assert.equal(now.failedStage, STAGES[toFix], where);
          assert.equal(now.loginStage, loginShop ? 'Checkout' : undefined, where);
          assert.equal(now.guestPassed!.includes('Checkout'), guestBought, where);
          assert.equal(now.loginReminded === true, loginReminded, where);
        }
      }
    });
    assert.deepEqual([...seen].sort(), ['failure', 'login-back', 'login-reminder', 'login-started', 'login-started closes', 'payment-change', 'recovery', 'untested'], 'the sequences reached every kind of message');
  });

  test('login~Website, fail:Checkout~Website, login~Website -> alert, the login is back; fail:Products, blocked:Checkout~Products -> "working again"; fail:Checkout, pass~Cart -> "working again"', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login~Website, fail:Checkout~Website, login~Website'), ['-', 'failure', 'login-back']);
      assert.deepEqual(await t.play('fail:Products, blocked:Checkout~Products'), ['failure', 'recovery']);
      // A full run with a warning tested every stage: it closes the alert, clears the mark and counts as a guest who could buy.
      assert.deepEqual(await t.play('fail:Checkout, pass~Cart'), ['failure', 'recovery']);
      assert.match(t.sent.at(-1)!.title, /working again/);
      const s = (await t.state())!;
      assert.deepEqual([s.status, s.alerted, s.loginStage, s.guestPassed], ['warning', 'recovery', undefined, STAGES]);
      assert.deepEqual(await t.play('login~Website'), ['login-started']);
      // A slow checkout a guest got through clears the mark as well.
      assert.deepEqual(await t.play('fail:Payment~Checkout'), ['failure']);
      assert.equal((await t.state())!.loginStage, undefined);
    });
  });

  test('login~Website, fail:Checkout~Website, login~Website, login~Website, fail:Checkout~Website, fail:Website, login~Website -> alert, the login is back, alert, nothing for the site going down, the login is back', async () => {
    await withTable(async (t) => {
      // A login shop whose homepage is slow on every check: its checkout fails, comes back, fails again, then the whole site goes down and comes back.
      assert.deepEqual(await t.play('login~Website, fail:Checkout~Website, login~Website, login~Website, fail:Checkout~Website, fail:Website, login~Website'), ['-', 'failure', 'login-back', '-', 'failure', '-', 'login-back']);
      const s = (await t.state())!;
      assert.deepEqual([s.alerted, s.failedStage, s.loginStage], ['recovery', undefined, 'Checkout']);
      assert.ok(!t.sent.some((m) => m.event === 'login-started'));
    });
  });

  test('login, fail:Checkout, login -> the failed checkout keeps the login mark; fail:Payment -> a guest got through the checkout, the mark is cleared', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login, fail:Checkout'), ['-', 'failure']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
      assert.deepEqual(await t.play('fail:Checkout, blocked:Checkout, fail:Website, login'), ['-', '-', '-', 'login-back']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
      assert.deepEqual(await t.play('fail:Payment'), ['failure']);
      assert.equal((await t.state())!.loginStage, undefined);
      // From here it is a shop a guest could buy from: the next login stop is the notice, not the login coming back.
      assert.deepEqual(await t.play('login'), ['login-started']);
    });
  });

  test('login, fail:Checkout, login -> "the checkout page loads again and asks customers to log in", never "working again", "is back" or "as before" (en, el, es)', async () => {
    const says = {
      en: [/«.+»: the checkout page loads again and asks customers to log in$/, /JourneyGuard cannot test beyond the login\./, /working again|is back|as before/],
      el: [/η σελίδα του ταμείου φορτώνει ξανά και ζητά από τους πελάτες να συνδεθούν$/, /Το JourneyGuard δεν μπορεί να ελέγξει πέρα από τη σύνδεση\./, /λειτουργεί ξανά|επανήλθε|όπως πριν/],
      es: [/la página del proceso de compra vuelve a cargarse y pide a los clientes que inicien sesión$/, /JourneyGuard no puede comprobar más allá del inicio de sesión\./, /vuelve a funcionar|ha vuelto|como antes/],
    };
    await withTable(async (t) => {
      for (const lang of ['en', 'el', 'es'] as const) {
        await t.reset();
        t.language(lang);
        assert.deepEqual(await t.play('login, fail:Checkout, +1d, login'), ['-', 'failure', 'login-back'], lang);
        const msg = t.sent.at(-1)!;
        assert.equal(msg.event, 'recovery', 'for a webhook it is the event that closes the failure');
        assert.match(msg.title, says[lang][0]!, lang);
        assert.match(msg.text, says[lang][1]!, lang);
        assert.doesNotMatch(`${msg.title}\n${msg.text}`, says[lang][2]!, lang);
        assert.match(msg.text, /24/, 'how long it lasted is in the message');
      }
    });
  });

  test('fail:Checkout, login -> alert, then the login closes it and the journey is a login shop; pass, fail:Checkout, login -> the notice closes the alert; login on a first run -> marked without a word', async () => {
    await withTable(async (t) => {
      // No guest was ever seen to buy: the login prompt is all this shop was ever known to show.
      assert.deepEqual(await t.play('fail:Checkout, login, login'), ['failure', 'login-back', '-']);
      let s = (await t.state())!;
      assert.deepEqual([s.alerted, s.loginStage, s.guestPassed], ['recovery', 'Checkout', ['Website', 'Products', 'Cart']]);
      // A guest was seen to buy, then the checkout failed: the login that follows proves nothing.
      assert.deepEqual(await t.play('pass, fail:Checkout, login, login'), ['-', 'failure', 'login-started', '-']);
      assert.match(t.sent.at(-1)!.text, CLOSES);
      s = (await t.state())!;
      assert.deepEqual([s.alerted, s.loginStage, s.guestPassed!.includes('Checkout')], [undefined, 'Checkout', false], 'marked a login shop: the proof is gone');
      // The mark took the proof with it: the next outage of this shop ends with the login coming back.
      assert.deepEqual(await t.play('fail:Checkout, login'), ['failure', 'login-back']);
      // No proof and no alert: marked without a word, as on a first run.
      await t.reset();
      assert.deepEqual(await t.play('login'), ['-']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
      await t.reset();
      assert.deepEqual(await t.play('fail:Products, blocked:Checkout, login'), ['failure', 'recovery', '-']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
    });
  });

  test('pass, login, login, +1d, login, login -> the login notice, then the login reminder once, a day later; also after days behind a firewall', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('pass, login, login, +1d, login, login, +9d, login'), ['-', 'login-started', '-', 'untested', '-', '-']);
      const [notice, reminder] = t.sent;
      const body = notice!.text.split('\n\n')[1]!;
      assert.match(body, /^The checkout page now shows a guest a login requirement in place of the checkout form\./, 'what was seen comes first');
      assert.match(body, /Either you switched guest checkout off yourself: then nothing is wrong, .* Or you did not: then the checkout page may be broken, so open it in a private window and look at it now\.$/);
      assert.match(reminder!.title, /only checked up to the checkout login/);
      // The day counts from the notice, also when the journey was "not tested" for other reasons before it.
      assert.deepEqual(await t.play('pass, blocked:Website, +2d, blocked:Website, login, login, +1d, login, login'), ['-', '-', 'untested', 'login-started', '-', 'untested', '-']);
      assert.match(t.sent.at(-3)!.title, /could not be tested for a while/);
      assert.match(t.sent.at(-1)!.title, /only checked up to the checkout login/);
      // A notice that closes an alert is followed by the reminder too.
      assert.deepEqual(await t.play('pass, fail:Checkout, login, +1d, login, login'), ['-', 'failure', 'login-started', 'untested', '-']);
    });
  });

  test('0.1.1 state failed+alerted: fail:Products, blocked:Checkout, fail:Payment, pass -> nothing until the full run, then "working again"; 0.1.1 state warning: login -> the notice', async () => {
    await withTable(async (t) => {
      const at = '2026-02-27T08:00:00.000Z';
      const old = { status: 'failed', since: at, lastRunAt: at, lastRunId: 'r-old', alerted: 'failure', failingSince: at };
      // 0.1.1 did not store which stage failed. A stage that fails later is not taken for it.
      await t.reset(old);
      assert.deepEqual(await t.play('fail:Products, blocked:Checkout, fail:Payment'), ['-', '-', '-']);
      assert.equal((await t.state())!.failedStage, undefined);
      assert.deepEqual(await t.play('blocked:Payment, pass, fail:Payment'), ['-', 'recovery', 'failure']);
      assert.equal((await t.state())!.failedStage, 'Payment', 'a new alert remembers its stage');
      // R5 closes such an alert too: no check ever saw a guest get through this checkout, so the login is all there is to see.
      await t.reset(old);
      assert.deepEqual(await t.play('fail:Checkout, login'), ['-', 'login-back']);
      // A last 0.1.1 run with a warning (a slow page) and no "not tested since" was a full run.
      await t.reset({ status: 'warning', since: at, lastRunAt: at, lastRunId: 'r-old' });
      assert.deepEqual(await t.play('login, login'), ['login-started', '-']);
      // With "not tested since" it was not: nothing is known about the checkout.
      const justNow = '2026-03-01T07:45:00.000Z';
      await t.reset({ status: 'warning', since: justNow, lastRunAt: justNow, lastRunId: 'r-old', untestedSince: justNow });
      assert.deepEqual(await t.play('login, login'), ['-', '-']);
      assert.equal((await t.state())!.loginStage, 'Checkout');
    });
  });

  test('login (en), language el, pass, pass, login -> the mark is dropped with the old names and the notice is sent; fail:Checkout (en), language el, blocked:Payment, pass -> "working again" only after the full run', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('login'), ['-']);
      let s = (await t.state())!;
      assert.deepEqual([s.lang, s.loginStage], ['en', 'Checkout']);
      t.language('el');
      assert.deepEqual(await t.play('pass, pass'), ['-', '-']);
      s = (await t.state())!;
      assert.deepEqual([s.lang, s.loginStage, s.guestPassed], ['el', undefined, STAGES_EL]);
      assert.deepEqual(await t.play('login, login'), ['login-started', '-']);
      assert.equal((await t.state())!.loginStage, 'Ταμείο');
      // An open alert keeps its place, without the stage name: only a full run (or the login of a login shop) closes it.
      await t.reset();
      t.language('en');
      assert.deepEqual(await t.play('fail:Checkout'), ['failure']);
      t.language('el');
      assert.deepEqual(await t.play('blocked:Payment, fail:Products, blocked:Checkout'), ['-', '-', '-']);
      s = (await t.state())!;
      assert.deepEqual([s.alerted, s.failedStage, s.lang], ['failure', undefined, 'el']);
      assert.deepEqual(await t.play('pass, fail:Checkout'), ['recovery', 'failure']);
      assert.equal((await t.state())!.failedStage, 'Ταμείο');
      // A login shop that changes language is marked again without a word, and is not reminded twice.
      await t.reset();
      t.language('en');
      assert.deepEqual(await t.play('login, +2d, login'), ['-', 'untested']);
      t.language('es');
      assert.deepEqual(await t.play('login, +2d, login, fail:Checkout, login'), ['-', '-', 'failure', 'login-back']);
    });
  });

  test('a state file written by 0.1.1 keeps working (failed+alerted: login -> the login closes the alert, in the first run)', async () => {
    await withTable(async (t) => {
      const at = '2026-02-27T08:00:00.000Z';
      // 0.1.1 reported a login shop as failed and alerted it. No failed stage, no tested stages, no mark.
      await t.reset({ status: 'failed', since: at, lastRunAt: at, lastRunId: 'r-old', alerted: 'failure', failingSince: at });
      assert.deepEqual(await t.play('login, login, login, fail:Checkout, login'), ['login-back', '-', '-', 'failure', 'login-back']);
      assert.match(t.sent[0]!.text, /Downtime: 48/, 'the downtime is counted from the 0.1.1 alert');
      // The same state on a shop that works in full again.
      await t.reset({ status: 'failed', since: at, lastRunAt: at, lastRunId: 'r-old', alerted: 'failure', failingSince: at });
      assert.deepEqual(await t.play('fail:Checkout, blocked:Checkout, pass'), ['-', '-', 'recovery']);
      // A shop that passed under 0.1.1 had its checkout tested: switching to login only is told at once.
      await t.reset({ status: 'passed', since: at, lastRunAt: at, lastRunId: 'r-old', alerted: 'recovery' });
      assert.deepEqual(await t.play('login, login, fail:Checkout'), ['login-started', '-', 'failure']);
      // A journey 0.1.1 already sent the reminder for is not reminded again.
      await t.reset({ status: 'warning', since: at, lastRunAt: at, lastRunId: 'r-old', untestedSince: at, untestedAlerted: true });
      assert.deepEqual(await t.play('blocked:Website, blocked:Website'), ['-', '-']);
    });
  });

  test('hook:down, fail:Checkout, hook:up, fail:Checkout -> the alert is sent by the next run; the same for the login notice', async () => {
    await withTable(async (t) => {
      assert.deepEqual(await t.play('pass, hook:down, fail:Checkout, hook:up, fail:Checkout, fail:Checkout'), ['-', '-', 'failure', '-']);
      assert.deepEqual(await t.play('pass, hook:down, login, hook:up, login, login'), ['recovery', '-', 'login-started', '-']);
    });
  });
});
