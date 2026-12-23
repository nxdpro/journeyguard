import type { PaymentMethod, PaymentSnapshot } from './types.js';
import { plain } from './presets/common.js';

/** A method counts as known after this many checks with the same product in the cart. */
const KNOWN_AFTER = 3;
/** A known method is missing when this many checks in a row, with the same product, did not find it. */
const MISSING_AFTER = 2;
/** No shop offers more. A page made to do harm can, and every method is compared with every remembered one. */
const MAX_METHODS = 100;
const DAY = 86_400_000;
/** How long a method the owner was told about is not mentioned again, also when it comes and goes. */
const SILENCE_MS = 30 * DAY;
/** Offered again for this long, in every check: it was repaired, so its next loss is news again. */
const REPAIRED_MS = 7 * DAY;
/** How long the dashboard and the report show what changed. */
const NOTE_MS = 7 * DAY;

export interface RememberedMethod extends PaymentMethod {
  /** Checks that found it, and the last of them. */
  runs: number;
  lastSeen: string;
  /** The check that first found it. Absent when it was there from the start: nobody can say since when. */
  firstSeen?: string;
  /** Checks in a row that did not find it. */
  missing: number;
  /** An entry of `expectPayments` stands or falls with this method: its absence is a failure, never a notice. */
  expected?: boolean;
}

export interface PaymentChange {
  id: string;
  /** The name the owner reads. */
  name: string;
  /** The check that established that the method is missing. */
  at: string;
  /** The owner had the notice, or there is no channel to send one to. */
  told?: boolean;
  /** It was offered again in the last check that read the methods. */
  back?: boolean;
}

/** What the checks of one journey remember about the payment methods of the shop (in state.json). */
export interface PaymentMemory {
  /** The product in the cart, and the address when the owner named one: shops offer some methods for some of them only. */
  cart: string;
  seen: RememberedMethod[];
  /** Methods the owner was told about, and until when nothing more is said about them. backSince: every check since then found it again. */
  told: { id: string; label?: string; until: string; backSince?: string }[];
  changes: PaymentChange[];
}

const isMissing = (m: RememberedMethod) => m.missing >= MISSING_AFTER;
const sameLabel = (a: string, b: string) => plain(a) === plain(b);

/**
 * Updates the memory with the methods one check read and says which known methods are missing. Without
 * a list nothing is learned and nothing is missing: a check that could not read the methods says
 * nothing about them. What is missing stays missing until forgetPayments() or until it is offered
 * again, so a notice that was not delivered is due again, whatever is in the cart by then.
 */
export function observePayments(prev: PaymentMemory | undefined, snapshot: PaymentSnapshot | undefined, at: string): { memory: PaymentMemory | undefined; gone: RememberedMethod[] } {
  if (!snapshot?.methods.length) return { memory: prev, gone: [] };
  const now = Date.parse(at);
  const offered = snapshot.methods.slice(0, MAX_METHODS);
  const isOffered = (id: string) => offered.some((m) => m.id === id);
  const told = (prev?.told ?? []).filter((m) => Date.parse(m.until) > now);
  const sameCart = prev?.cart === snapshot.cart;
  let seen = (prev?.seen ?? []).map((m) => ({ ...m }));

  // The same label under a new id is the same method for the customer: a gateway plugin was replaced.
  for (const m of seen) {
    if (isOffered(m.id)) continue;
    const twin = offered.find((o) => sameLabel(o.label, m.label) && !seen.some((s) => s.id === o.id));
    if (twin) m.id = twin.id;
  }
  // Another product: the learning starts again. A method already found missing is a finding, not
  // something being learned: it stays until the owner was told or the shop offers it again.
  if (!sameCart) seen = seen.filter((m) => isOffered(m.id) || isMissing(m)).map((m) => (isOffered(m.id) ? { ...m, runs: 0 } : m));
  /** The id of the method the owner was told about that this one is, under its own id or a new one. */
  const toldAs = (o: PaymentMethod) =>
    told.find((m) => m.id === o.id || (m.label !== undefined && sameLabel(m.label, o.label) && !seen.some((s) => s.id === o.id)))?.id;
  const silenced = new Map(offered.map((o) => [o.id, toldAs(o)]));
  seen = seen.filter((m) => silenced.get(m.id) === undefined);

  for (const o of offered) {
    if (silenced.get(o.id) !== undefined) continue;
    let m = seen.find((s) => s.id === o.id);
    if (!m) seen.push((m = { ...o, runs: 0, missing: 0, lastSeen: at, firstSeen: sameCart ? at : undefined }));
    Object.assign(m, { label: o.label, runs: m.runs + 1, missing: 0, lastSeen: at, expected: snapshot.expected?.includes(o.id) || undefined });
  }
  // A method seen once or twice was never trusted: it is forgotten without a word.
  seen = seen.filter((m) => isOffered(m.id) || (m.runs >= KNOWN_AFTER && !m.expected));
  for (const m of seen) if (!isOffered(m.id)) m.missing++;

  const gone = seen.filter(isMissing);
  const names = goneNames(gone, snapshot);
  const back = new Set(silenced.values());
  // The silence is for a method that comes and goes, not for one that was repaired and breaks again.
  const silent = told
    .map(({ backSince = at, ...m }) => (back.has(m.id) ? { ...m, backSince } : m))
    .filter((m) => !('backSince' in m) || Date.parse(m.backSince) + REPAIRED_MS > now);
  const changes = [
    ...(prev?.changes ?? []).filter((c) => c.told && Date.parse(c.at) + NOTE_MS > now).map((c) => ({ ...c, back: back.has(c.id) || undefined })),
    ...gone.map((m, i) => ({ id: m.id, name: names[i]!, at: prev?.changes.find((c) => !c.told && c.id === m.id)?.at ?? at })),
  ];
  return { memory: { cart: snapshot.cart, seen, told: silent, changes }, gone };
}

/** Once the owner was told, or there is nobody to tell: the methods are forgotten and not mentioned for a while. */
export function forgetPayments(memory: PaymentMemory, gone: RememberedMethod[], at: string): PaymentMemory {
  const isGone = (id: string) => gone.some((g) => g.id === id);
  const seen = memory.seen.filter((m) => !isGone(m.id));
  const until = new Date(Date.parse(at) + SILENCE_MS).toISOString();
  return {
    ...memory,
    seen,
    // Another method that is still offered under the same label must not fall silent with this one.
    told: [...memory.told, ...gone.map((g) => ({ id: g.id, label: seen.some((m) => sameLabel(m.label, g.label)) ? undefined : g.label, until }))],
    changes: memory.changes.map((c) => (isGone(c.id) ? { ...c, told: true } : c)),
  };
}

/** The names of the missing methods, with the id where another method is still offered under the same label. */
export function goneNames(gone: RememberedMethod[], snapshot: PaymentSnapshot): string[] {
  return gone.map((g) => (snapshot.methods.some((m) => sameLabel(m.label, g.label)) ? `${g.label} (${g.id})` : g.label));
}

/** What is offered now, and which of it was first seen after the missing methods were last there. */
export function offeredNow(memory: PaymentMemory, snapshot: PaymentSnapshot, gone: RememberedMethod[]): (PaymentMethod & { isNew: boolean })[] {
  const last = Math.min(...gone.map((g) => Date.parse(g.lastSeen)));
  return snapshot.methods.map((o) => ({ ...o, isNew: Date.parse(memory.seen.find((m) => m.id === o.id)?.firstSeen ?? '') > last }));
}

/** The changes the dashboard and the report still show. */
export function paymentNotes(memory: PaymentMemory | undefined, now = Date.now()): { name: string; at: string; back: boolean }[] {
  return (memory?.changes ?? []).filter((c) => Date.parse(c.at) + NOTE_MS > now).map((c) => ({ name: c.name, at: c.at, back: c.back === true }));
}
