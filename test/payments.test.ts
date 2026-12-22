import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildMessage } from '../src/alerts/index.js';
import { normalizeConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { forgetPayments, goneNames, observePayments, offeredNow, paymentNotes, type PaymentMemory } from '../src/payments.js';
import { soleMatches } from '../src/presets/woocommerce.js';
import { buildViews, renderReport, viewsFromRuns } from '../src/report.js';
import { resolveSites } from '../src/resolve.js';
import { listen } from '../src/server.js';
import type { PaymentMethod, PaymentSnapshot, RunResult } from '../src/types.js';

const DAY = 86_400_000;
const START = Date.parse('2026-12-01T10:00:00Z');
const card = { id: 'stripe', label: 'Credit / debit card' };
const cod = { id: 'cod', label: 'Cash on delivery' };
const viva = { id: 'vivawallet_native', label: 'Credit / debit card' };
const iris = { id: 'iris', label: 'IRIS' };
const A = (...methods: PaymentMethod[]): PaymentSnapshot => ({ cart: '/product/espresso-blend/', methods });
const B = (...methods: PaymentMethod[]): PaymentSnapshot => ({ cart: '/product/greek-coffee/', methods });
const times = <T>(n: number, x: T): T[] => Array.from({ length: n }, () => x);

type Step = PaymentSnapshot | undefined;
/** Plays checks 15 minutes apart. Returns the notices as "check number:methods"; deliver() says whether a notice gets out. */
function play(steps: Step[], opts: { deliver?: (i: number) => boolean; memory?: PaymentMemory; everyMs?: number; start?: number } = {}) {
  const notices: string[] = [];
  let memory = opts.memory;
  let at = '';
  steps.forEach((snapshot, i) => {
    at = new Date((opts.start ?? START) + i * (opts.everyMs ?? 15 * 60_000)).toISOString();
    const seen = observePayments(memory, snapshot, at);
    memory = seen.memory;
    if (seen.gone.length && (opts.deliver?.(i) ?? true)) {
      notices.push(`${i}:${seen.gone.map((g) => g.id).join('+')}`);
      memory = forgetPayments(memory!, seen.gone, at);
    }
  });
  return { notices, memory, at };
}

describe('the memory of payment methods', () => {
  test('P2, P3: seen 3 times, absent twice in a row -> one notice at the second miss, then silence', () => {
    assert.deepEqual(play([...times(3, A(card, cod)), ...times(5, A(cod))]).notices, ['4:stripe']);
  });

  test('P2: absent once at a time -> no notice; seen only twice before it went -> no notice', () => {
    assert.deepEqual(play([...times(3, A(card, cod)), A(cod), A(card, cod), A(cod), A(card, cod)]).notices, []);
    assert.deepEqual(play([...times(2, A(card, cod)), ...times(4, A(cod))]).notices, []);
  });

  test('P3: two methods that go together -> one notice that names both', () => {
    assert.deepEqual(play([...times(3, A(card, cod)), ...times(3, A(iris))]).notices, ['4:stripe+cod']);
  });

  test('P3: a method that was renamed under a new id shows up as new; one that was there all along does not', () => {
    const { memory } = play([...times(4, A(card, cod)), ...times(2, A(cod, iris))], { deliver: () => false });
    const { gone } = observePayments(memory, A(cod, iris), new Date(START + DAY).toISOString());
    assert.deepEqual(gone.map((g) => [g.id, g.runs, g.missing, g.lastSeen]), [['stripe', 4, 3, new Date(START + 3 * 15 * 60_000).toISOString()]]);
    assert.deepEqual(offeredNow(memory!, A(cod, iris), gone), [{ ...cod, isNew: false }, { ...iris, isNew: true }]);
  });

  test('P3, P4: not delivered -> due at every check until it is delivered; back before that -> nothing is sent', () => {
    assert.deepEqual(play([...times(3, A(card, cod)), ...times(5, A(cod))], { deliver: (i) => i >= 6 }).notices, ['6:stripe']);
    assert.deepEqual(play([...times(3, A(card, cod)), ...times(2, A(cod)), ...times(3, A(card, cod))], { deliver: (i) => i >= 6 }).notices, []);
  });

  test('P4: told, back, gone again within 30 days -> nothing; after 30 days it is learned again', () => {
    const told = play([...times(3, A(card, cod)), ...times(2, A(cod)), ...times(5, A(card, cod)), ...times(5, A(cod))]);
    assert.deepEqual(told.notices, ['4:stripe']);
    const later = play([...times(3, A(card, cod)), ...times(2, A(cod))], { memory: told.memory, start: START + 31 * DAY });
    assert.deepEqual(later.notices, ['4:stripe']);
  });

  test('P4: told, back for a week without a gap, gone again -> told again; one gap in that week -> still silent', () => {
    const start = [...times(3, A(card, cod)), ...times(2, A(cod))];
    assert.deepEqual(play([...start, ...times(11, A(card, cod)), ...times(2, A(cod))], { everyMs: DAY }).notices, ['4:stripe', '17:stripe']);
    assert.deepEqual(play([...start, ...times(5, A(card, cod)), A(cod), ...times(5, A(card, cod)), ...times(2, A(cod))], { everyMs: DAY }).notices, ['4:stripe']);
    // A check that read nothing is no gap; a new gateway under the same label is the same method.
    assert.deepEqual(play([...start, ...times(5, A(viva, cod)), undefined, ...times(5, A(viva, cod)), ...times(2, A(cod))], { everyMs: DAY }).notices, ['4:stripe', '17:vivawallet_native']);
  });

  test('P4: being told about one method does not end the silence of another', () => {
    const steps = [...times(3, A(card, iris, cod)), ...times(2, A(iris, cod)), ...times(2, A(cod)), ...times(4, A(card, cod)), ...times(3, A(cod))];
    assert.deepEqual(play(steps).notices, ['4:stripe', '6:iris']);
  });

  test('P4, P6: told, then back under a new id with the same label -> still not mentioned for 30 days', () => {
    assert.deepEqual(play([...times(3, A(card, cod)), ...times(2, A(cod)), ...times(5, A(viva, cod)), ...times(5, A(cod))]).notices, ['4:stripe']);
  });

  test('P4: a method that comes and goes for 60 days at 15-minute checks -> at most two notices', () => {
    const flip = Array.from({ length: 60 * 96 }, (_, i) => (Math.floor(i / 4) % 2 ? A(cod) : A(card, cod)));
    assert.ok(play(flip).notices.length <= 2);
  });

  test('P5: a check that read no methods changes nothing, also between two misses', () => {
    const steps = [...times(3, A(card, cod)), A(cod)];
    const { memory } = play(steps);
    assert.deepEqual(observePayments(memory, undefined, new Date(START + DAY).toISOString()), { memory, gone: [] });
    assert.deepEqual(play([...steps, undefined, A(), undefined, A(cod)]).notices, ['7:stripe']);
  });

  test('P5: another product in the cart -> the memory starts again without a word', () => {
    assert.deepEqual(play([...times(3, A(card, cod)), ...times(4, B(cod))]).notices, []);
    assert.deepEqual(play([...times(3, A(card, cod)), B(cod), A(card, cod), B(cod), ...times(3, A(cod))]).notices, []);
    // What was told stays told, whatever is in the cart.
    assert.deepEqual(play([...times(3, A(card, cod)), ...times(2, A(cod)), ...times(3, B(card, cod)), ...times(3, B(cod))]).notices, ['4:stripe']);
  });

  test('P5, P9, P11: found missing but not told, then another product in the cart -> the notice is still due and the note stays', () => {
    const due = play([...times(3, A(card, cod)), ...times(2, A(cod))], { deliver: () => false });
    const next = play(times(4, B(cod)), { memory: due.memory, start: START + DAY, deliver: (i) => i >= 2 });
    assert.deepEqual(next.notices, ['2:stripe']);
    const waiting = play(times(2, B(cod)), { memory: due.memory, start: START + DAY, deliver: () => false });
    assert.deepEqual(paymentNotes(waiting.memory, START + DAY), paymentNotes(due.memory, START + DAY));
    assert.equal(paymentNotes(waiting.memory, START + DAY).length, 1);
    assert.deepEqual(waiting.memory!.seen.map((m) => [m.id, m.runs, m.missing]), [['stripe', 3, 4], ['cod', 2, 0]], 'the others are learned again');
    // The shop offers it with the other product: "no longer offered" would not be true.
    assert.deepEqual(play([B(card, cod), ...times(2, B(cod))], { memory: due.memory, start: START + DAY }).notices, []);
  });

  test('P3, P5: "new" is said of a method that appeared since, not of one that is only offered with the other product', () => {
    const due = play([...times(3, A(card, cod)), ...times(2, A(cod, iris))], { deliver: () => false });
    const bank = { id: 'bacs', label: 'Bank transfer' };
    const now = B(cod, iris, bank);
    const { memory, gone } = observePayments(due.memory, now, new Date(START + DAY).toISOString());
    assert.deepEqual(offeredNow(memory!, now, gone).map((m) => [m.id, m.isNew]), [['cod', false], ['iris', true], ['bacs', false]]);
  });

  test('P6: the same label under a new id, whatever its accents and case -> the same method, with its history', () => {
    const { notices, memory } = play([...times(3, A({ id: 'bank', label: 'Κάρτα' }, cod)), ...times(3, A({ id: 'viva', label: 'ΚΑΡΤΑ' }, cod))]);
    assert.deepEqual(notices, []);
    assert.deepEqual(memory!.seen.map((m) => [m.id, m.runs]), [['viva', 6], ['cod', 6]]);
    // The new label of a known id is only a new label.
    assert.deepEqual(play([...times(3, A(card, cod)), ...times(3, A({ id: 'stripe', label: 'Pay by card' }, cod))]).notices, []);
  });

  test('P6: two gateways with the same label are two methods: one of them goes -> notice, with the id that tells them apart', () => {
    const { memory } = play([...times(3, A(card, viva)), ...times(2, A(viva))], { deliver: () => false });
    const at = new Date(START + DAY).toISOString();
    const { gone } = observePayments(memory, A(viva), at);
    assert.deepEqual(goneNames(gone, A(viva)), ['Credit / debit card (stripe)']);
    // Being told about one does not silence the other.
    assert.deepEqual(play([...times(3, A(card, viva, cod)), ...times(2, A(viva, cod)), ...times(2, A(cod))]).notices, ['4:stripe', '6:vivawallet_native']);
  });

  test('P6: told about one of two gateways with the same label -> the other is not silenced, also after another product', () => {
    const steps = [...times(3, A(card, viva, cod)), ...times(2, A(viva, cod)), B(cod), ...times(3, A(viva, cod)), ...times(2, A(cod))];
    assert.deepEqual(play(steps).notices, ['4:stripe', '10:vivawallet_native']);
  });

  test('P7: the only method that answers an expectPayments entry is never told, also after the entry is removed', () => {
    const named = (s: PaymentSnapshot): PaymentSnapshot => ({ ...s, expected: ['stripe'] });
    assert.deepEqual(play([...times(5, named(A(card, cod))), ...times(4, A(cod))]).notices, []);
    // An entry that is gone from the configuration while the method is still offered: remembered like any other.
    assert.deepEqual(play([...times(3, named(A(card, cod))), A(card, cod), ...times(2, A(cod))]).notices, ['5:stripe']);
  });

  test('P7: an entry that two methods answer protects neither: the check still passes when one goes, so the notice is due', () => {
    assert.deepEqual(soleMatches([card, cod], ['Stripe', 'cash on delivery']), ['stripe', 'cod'], 'by the provider behind the id, and by the label');
    assert.deepEqual(soleMatches([card, viva, cod], ['card']), []);
    assert.deepEqual(soleMatches([card, viva, cod], ['card', 'Viva']), ['vivawallet_native']);
    assert.deepEqual(soleMatches([{ id: 'cod', label: 'Αντικαταβολή' }], ['αντικαταβολη']), ['cod']);
    assert.deepEqual(soleMatches([card, cod], []), []);
    // The check counts the labels of a method's fields, so the same is counted here.
    assert.deepEqual(soleMatches([{ id: 'x', label: 'Online payment', fields: 'Card number' }, cod], ['card']), ['x']);
    assert.deepEqual(soleMatches([card, { id: 'x', label: 'Online payment', fields: 'Card number' }], ['card']), []);
  });

  test('P9: the note is there from the second miss for 7 days, delivered or not, and says when the method is back', () => {
    const gone = [...times(3, A(card, cod)), ...times(2, A(cod))];
    const at = START + 4 * 15 * 60_000;
    const told = play(gone).memory;
    for (const memory of [told, play(gone, { deliver: () => false }).memory]) {
      assert.deepEqual(paymentNotes(memory, at + 6 * DAY).map((n) => [n.name, n.at, n.back]), [[card.label, new Date(at).toISOString(), false]]);
      assert.deepEqual(paymentNotes(memory, at + 8 * DAY), []);
    }
    const back = observePayments(told, A(card, cod), new Date(at + DAY).toISOString()).memory;
    assert.deepEqual(paymentNotes(back, at + DAY).map((n) => n.back), [true]);
    // Back before anybody was told: there is nothing to note.
    assert.deepEqual(paymentNotes(play([...gone, A(card, cod)], { deliver: () => false }).memory, at + DAY), []);
    assert.deepEqual(paymentNotes(undefined), []);
  });

  test('paymentMemory takes true or false and nothing else: "no" is refused, not ignored', () => {
    const config = (paymentMemory: unknown) => normalizeConfig({ sites: [{ name: 'Demo', url: 'http://127.0.0.1:9/', journeys: [{ preset: 'woocommerce', options: { paymentMemory } }] }] });
    for (const ok of [true, false, 'false', undefined]) config(ok);
    for (const bad of ['no', 'off', 0]) assert.throws(() => config(bad), (e: { problems?: string[] }) => /paymentMemory: use true or false/.test(e.problems?.join() ?? ''));
  });

  test('ids and labels from the shop are only data, whatever they are called', () => {
    const odd = { id: '__proto__', label: 'constructor' };
    assert.deepEqual(play([...times(3, A(odd, cod)), ...times(2, A(cod))]).notices, ['4:__proto__']);
    assert.equal(({} as Record<string, unknown>).missing, undefined);
  });
});

describe('the notice about a payment method and the stored state', () => {
  type Sent = { event: string; title: string; text: string; status: string };
  interface Bench {
    /** Records one check: the methods it read, or the stage state it ended in. */
    check: (what: PaymentSnapshot | 'failed' | 'blocked') => Promise<string>;
    sent: Sent[];
    hook: (up: boolean) => void;
    later: (ms: number) => void;
    engine: Engine;
    /** The dashboard as an owner sees it now. */
    dashboard: () => Promise<string>;
  }
  async function bench(body: (b: Bench) => Promise<void>, opts: { channel?: boolean; alert?: boolean; language?: string; publicUrl?: string } = {}): Promise<void> {
    const sent: Sent[] = [];
    let up = true;
    const hook = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        if (up) sent.push(JSON.parse(data));
        else res.statusCode = 503;
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-payments-'));
    try {
      const config = normalizeConfig({
        settings: { dataDir: dir, language: opts.language ?? 'en', ...(opts.publicUrl ? { dashboard: { publicUrl: opts.publicUrl } } : {}) },
        alerts: opts.channel === false ? [] : [{ type: 'webhook', url: `http://127.0.0.1:${port}/hook` }],
        sites: [{ name: 'Demo', url: 'http://127.0.0.1:9/', journeys: [{ preset: 'woocommerce' }] }],
      });
      const sites = resolveSites(config);
      const site = sites[0]!;
      const journey = site.journeys[0]!;
      const engine = new Engine(config, sites, {}, { save: true, alert: opts.alert ?? true });
      const record = (run: RunResult) => (engine as unknown as { record: (s: typeof site, j: typeof journey, r: RunResult) => Promise<void> }).record(site, journey, run);
      let clock = Date.now();
      let n = 0;
      await body({
        sent,
        engine,
        hook: (state) => (up = state),
        later: (ms) => (clock += ms),
        dashboard: async () => renderReport(await buildViews(sites, engine.store), config.settings, () => ''),
        check: async (what) => {
          clock += 1000;
          const payment = what === 'failed' ? 'failed' : what === 'blocked' ? 'not_tested' : 'passed';
          const before = sent.length;
          await record({
            id: `run-${String(++n).padStart(5, '0')}`,
            siteId: site.id,
            siteName: site.name,
            siteUrl: site.url,
            journeyId: journey.id,
            journeyName: journey.name,
            status: what === 'failed' ? 'failed' : what === 'blocked' ? 'warning' : 'passed',
            inconclusive: what === 'blocked' ? true : undefined,
            failedStage: what === 'failed' ? 'Payment' : undefined,
            startedAt: new Date(clock).toISOString(),
            durationMs: 1,
            attempts: 1,
            stages: [
              { name: 'Checkout', status: 'passed', durationMs: 1, steps: [] },
              { name: 'Payment', status: payment, durationMs: 1, steps: [] },
            ],
            hints: [],
            info: {},
            payments: typeof what === 'string' ? undefined : what,
          });
          return sent.slice(before).map((m) => m.event).join('+') || '-';
        },
      });
    } finally {
      hook.close();
      await rm(dir, { recursive: true, force: true });
    }
  }
  const all = async (b: Bench, steps: Parameters<Bench['check']>[0][]) => {
    const out: string[] = [];
    for (const s of steps) out.push(await b.check(s));
    return out;
  };
  const stateOf = async (b: Bench) => Object.values(await b.engine.store.readState())[0]!;

  test('R12: known, gone, gone -> one payment-change notice; the check stays passed and no alert is opened or closed', async () => {
    await bench(async (b) => {
      assert.deepEqual(await all(b, [...times(3, A(card, cod)), ...times(4, A(cod))]), ['-', '-', '-', '-', 'payment-change', '-', '-']);
      assert.equal(b.sent[0]!.status, 'passed');
      const s = await stateOf(b);
      assert.deepEqual([s.status, s.alerted, s.failingSince], ['passed', undefined, undefined]);
      assert.deepEqual(await all(b, ['failed', A(cod)]), ['failure', 'recovery']);
    });
  });

  test('R12, P5: failed and blocked checks between two misses teach nothing; an open alert is closed as always, next to the notice', async () => {
    await bench(async (b) => {
      assert.deepEqual(await all(b, [...times(3, A(card, cod)), A(cod), 'failed', 'blocked', A(cod), A(cod)]), ['-', '-', '-', '-', 'failure', '-', 'recovery+payment-change', '-']);
    });
  });

  test('R12: hook down -> the notice is due again until it is delivered, then never again', async () => {
    await bench(async (b) => {
      await all(b, [...times(3, A(card, cod)), A(cod)]);
      b.hook(false);
      assert.equal(await b.check(A(cod)), '-');
      assert.match(await b.dashboard(), /«Credit \/ debit card» is no longer offered/);
      b.hook(true);
      assert.deepEqual(await all(b, [A(cod), A(cod)]), ['payment-change', '-']);
      assert.match(b.sent[0]!.text, /The last 3 checks/);
    });
  });

  test('R12: hook down, then another product in the cart -> the notice is sent once the hook is up, and the note stays', async () => {
    await bench(async (b) => {
      await all(b, [...times(3, A(card, cod)), A(cod)]);
      b.hook(false);
      assert.deepEqual(await all(b, [A(cod), B(cod)]), ['-', '-']);
      assert.match(await b.dashboard(), /«Credit \/ debit card» is no longer offered/);
      b.hook(true);
      assert.deepEqual(await all(b, [B(cod), B(cod)]), ['payment-change', '-']);
      assert.match(await b.dashboard(), /«Credit \/ debit card» is no longer offered/);
    });
  });

  test('P11: alerts off for a while (--no-alerts) -> the method is remembered as missing and the notice stays due', async () => {
    await bench(
      async (b) => {
        await all(b, [...times(3, A(card, cod)), ...times(4, A(cod))]);
        const memory = (await stateOf(b)).payments!;
        assert.equal(memory.seen.find((m) => m.id === 'stripe')?.missing, 4);
        assert.deepEqual(memory.told, []);
      },
      { alert: false },
    );
  });

  test('P9: no alert channel at all -> the note on the dashboard and in the report is all there is, for 7 days', async () => {
    await bench(
      async (b) => {
        await all(b, [...times(3, A(card, cod)), ...times(2, A(cod))]);
        assert.match(await b.dashboard(), /«Credit \/ debit card» is no longer offered at checkout/);
        assert.deepEqual((await stateOf(b)).payments!.told.map((m) => m.id), ['stripe'], 'the note counts as told');
        await b.check(A(card, cod));
        assert.match(await b.dashboard(), /«Credit \/ debit card» was missing from checkout for a while and is offered again/);
        const state = await b.engine.store.readState();
        for (const c of Object.values(state)[0]!.payments!.changes) c.at = new Date(Date.now() - 8 * DAY).toISOString();
        await b.engine.store.writeState(state);
        assert.doesNotMatch(await b.dashboard(), /Credit \/ debit card/);
      },
      { channel: false },
    );
  });

  test('with dashboard.publicUrl the notice links to the journey, where the note is', async () => {
    await bench(
      async (b) => {
        await all(b, [...times(3, A(card, cod)), ...times(2, A(cod))]);
        assert.match(b.sent[0]!.text, /https:\/\/monitor\.example\.com\/#demo%2Fwoocommerce$/);
      },
      { publicUrl: 'https://monitor.example.com' },
    );
  });

  test('a report of fresh results (run --report) shows the note when it is given the state', async () => {
    await bench(async (b) => {
      await all(b, [...times(3, A(card, cod)), ...times(2, A(cod))]);
      const state = await b.engine.store.readState();
      const runs = await b.engine.store.listRuns('demo', 'woocommerce', 1);
      assert.equal(viewsFromRuns(runs, state)[0]!.paymentNotes!.length, 1);
      assert.deepEqual(viewsFromRuns(runs)[0]!.paymentNotes, []);
    });
  });

  test('a state file of 0.2.0 has no memory: learning starts quietly', async () => {
    await bench(async (b) => {
      const at = new Date().toISOString();
      await b.engine.store.writeState({ 'demo/woocommerce': { status: 'passed', since: at, lastRunAt: at, lastRunId: 'r-old', guestPassed: ['Checkout', 'Payment'], lang: 'en' } });
      assert.deepEqual(await all(b, [A(cod), ...times(3, A(card, cod)), ...times(2, A(cod))]), ['-', '-', '-', '-', '-', 'payment-change']);
    });
  });

  test('the notice in en, el and es: what is gone, since when, what is offered, both readings, and expectPayments last', async () => {
    const says = {
      en: [/«Credit \/ debit card» is no longer offered at checkout$/, /offered in 3 checks, the last time on/, /Offered now: Cash on delivery, IRIS \(new\)/, /you made this change yourself/, /expired keys/],
      el: [/Ο τρόπος πληρωμής «Credit \/ debit card» δεν προσφέρεται πλέον στο ταμείο$/, /σε 3 ελέγχους, τελευταία φορά/, /Προσφέρονται τώρα: Cash on delivery, IRIS \(νέος\)/, /κάνατε εσείς αυτή την αλλαγή/, /κλειδιά που έληξαν/],
      es: [/«Credit \/ debit card» ya no se ofrece en el proceso de compra$/, /en 3 comprobaciones, la última vez/, /Se ofrecen ahora: Cash on delivery, IRIS \(nuevo\)/, /has hecho tú este cambio/, /claves caducadas/],
    };
    for (const language of ['en', 'el', 'es'] as const) {
      await bench(
        async (b) => {
          await all(b, [...times(3, A(card, cod)), ...times(2, A(cod, iris))]);
          const { title, text } = b.sent[0]!;
          assert.match(title, says[language][0]!);
          for (const line of says[language].slice(1)) assert.match(text, line);
          assert.match(text, /expectPayments\.$/);
          assert.doesNotMatch(text, /undefined|\{\w+\}/);
        },
        { language },
      );
    }
  });

  test('several methods are named in one title, and markup in a label stays text in every form', () => {
    const run = { siteId: 'demo', journeyId: 'woocommerce', siteName: 'Demo', siteUrl: 'http://127.0.0.1/', stages: [], hints: [], info: {}, startedAt: new Date(START).toISOString() } as unknown as RunResult;
    const { memory } = play([...times(3, A({ id: 'x', label: '<b>Card</b>' }, cod)), ...times(2, A(iris))], { deliver: () => false });
    const { gone } = observePayments(memory, A(iris), new Date(START + DAY).toISOString());
    const msg = buildMessage(run, 'payment-change', 'en', { payments: { gone, names: goneNames(gone, A(iris)), offered: offeredNow(memory!, A(iris), gone) } });
    assert.equal(msg.link, undefined);
    const linked = buildMessage(run, 'payment-change', 'en', { publicUrl: 'https://monitor.example.com/', payments: { gone, names: ['Card'], offered: [] } });
    assert.equal(linked.link, 'https://monitor.example.com/#demo%2Fwoocommerce', 'the note is on the journey');
    assert.match(linked.text, /\n\nhttps:\/\/monitor\.example\.com\/#demo%2Fwoocommerce$/);
    for (const html of [linked.telegramHtml, linked.emailHtml]) assert.match(html, /<a href="https:\/\/monitor\.example\.com\/#demo%2Fwoocommerce">/);
    assert.match(msg.title, /«<b>Card<\/b>», «Cash on delivery» are no longer offered at checkout$/);
    for (const html of [msg.telegramHtml, msg.emailHtml]) {
      assert.match(html, /&lt;b&gt;Card&lt;\/b&gt;/);
      assert.doesNotMatch(html, /<b>Card<\/b>/);
    }
  });
});
