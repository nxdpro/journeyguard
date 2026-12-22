/**
 * Inbox verification: "did the test message of the contact form reach the mailbox?"
 * Two moments: before the form is sent, note where each folder ends (inboxBaseline); after the
 * site said "sent", look only at messages that arrived since then until one carries this run's
 * code (waitForMessage). Only that message is ever deleted.
 */
import { randomInt } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { ImapClient, ImapError, type ImapFolder, type ImapOptions } from './imap.js';

/** No vowels (no accidental words), no 0/O/1/I/L (no misreading): 27 symbols. */
export const TOKEN_ALPHABET = '23456789BCDFGHJKMNPQRSTVWXZ';
export const TOKEN_RE = /^JG[23456789BCDFGHJKMNPQRSTVWXZ]{10}$/;

/** "JG" + 10 symbols (about 47 random bits). Letters and digits only: nothing a mail system escapes or splits on. */
export function newToken(pick: (max: number) => number = randomInt): string {
  let out = 'JG';
  for (let i = 0; i < 10; i++) out += TOKEN_ALPHABET[pick(TOKEN_ALPHABET.length)];
  return out;
}

function headerBlock(raw: Buffer): string {
  const text = raw.toString('latin1');
  const end = text.search(/\r?\n\r?\n/);
  return (end < 0 ? text : text.slice(0, end)).replace(/\r?\n[ \t]+/g, ' ');
}

function header(block: string, name: string): string {
  const m = new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(block);
  return m ? m[1]!.trim() : '';
}

/** RFC 2047 words in headers ("=?UTF-8?B?...?="), decoded to latin1 so ASCII stays searchable. */
function decodeEncodedWords(text: string): string {
  return text
    .replace(/(\?=)\s+(=\?)/g, '$1$2')
    .replace(/=\?[^?\s]+\?([bBqQ])\?([^?\s]*)\?=/g, (_m, kind: string, data: string) =>
      kind.toUpperCase() === 'B'
        ? Buffer.from(data, 'base64').toString('latin1')
        : data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_x, hex: string) => String.fromCharCode(parseInt(hex, 16))),
    );
}

/**
 * Every way a (possibly truncated) raw message can be read without building a MIME tree: as sent,
 * with quoted-printable soft line breaks removed, with "=XX" decoded, with encoded header words
 * decoded, and with each block of base64-looking lines decoded. The code is plain letters and
 * digits, so looking through these is enough, and it also works on broken or cut-off messages.
 */
function* readings(raw: Buffer): Generator<string> {
  const text = raw.toString('latin1');
  yield text;
  // Quoted-printable may break a long line anywhere with "=" at the end of the line, and an
  // over-careful encoder may write any character as "=XX".
  const unfolded = text.replace(/=\r?\n/g, '');
  yield unfolded;
  yield unfolded.replace(/=([0-9A-Fa-f]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  yield decodeEncodedWords(headerBlock(raw));
  let run = '';
  for (const line of [...text.split(/\r?\n/), '']) {
    if (line && /^[A-Za-z0-9+/]+={0,2}$/.test(line)) {
      run += line;
      continue;
    }
    // Zero bytes are dropped so that a UTF-16 body ("J\0G\0...") is found too.
    if (run.length >= 16) yield Buffer.from(run, 'base64').toString('latin1').replace(/\0/g, '');
    run = '';
  }
}

/** Does this (possibly truncated) raw message contain the code? */
export function messageContains(raw: Buffer, token: string): boolean {
  const needle = token.toUpperCase();
  for (const text of readings(raw)) if (text.toUpperCase().includes(needle)) return true;
  return false;
}

/** A whole code as newToken writes it (upper case, not part of a longer word). */
const ANY_TOKEN = new RegExp(`(?<![A-Za-z0-9])JG[${TOKEN_ALPHABET}]{10}(?![A-Za-z0-9])`, 'g');

/**
 * Does this message carry the code of another test: a second form or a second monitor on the same
 * mailbox, or an earlier run's message that arrived late? Such a message is somebody else's test
 * message, so it says nothing about this run's own.
 */
export function carriesAnotherCode(raw: Buffer, token: string): boolean {
  for (const text of readings(raw)) for (const m of text.matchAll(ANY_TOKEN)) if (m[0] !== token.toUpperCase()) return true;
  return false;
}

/** The lengths are limited so that a huge line without spaces cannot keep the search busy. */
const ADDRESS = /[^\s<>,;:"()]{1,254}@[^\s<>,;:"()]{1,254}/g;

/** Every address in the To line, lower case. */
function recipients(block: string): string[] {
  return decodeEncodedWords(header(block, 'To')).toLowerCase().match(ADDRESS) ?? [];
}

/** Where a notice stops speaking for itself and quotes the returned mail: a dashed line, or the first header line. */
const QUOTE_STARTS = /^(?:[ \t>|]*(?:Return-Path|Received|From|To|Cc|Reply-To|Subject|Date|Message-ID|MIME-Version|Content-Type):|[ \t]*--.{0,400}(?:copy|original|returned|message|header))/im;
/** An address named as the one that failed: at the start of its own line ("<a@b>:"), or right after "to", "recipient", "address". */
const NAMED_AS_FAILED = /(?:^[ \t]*|\b(?:to|for|recipients?|address(?:es)?)(?:\(es\)|\(s\))?[ \t]*:?[ \t]*)<?([^\s<>,;:"()]{1,254}@[^\s<>,;:"()]{1,254})>?(?=[ \t]*(?:\r?$|[:(,])|[ \t]+(?:could|cannot|was|were|has|failed)\b)/gim;
const bare = (address: string) => address.toLowerCase().replace(/[.'\]]+$/, '');

/**
 * Is this delivery failure notice only about the visitor address the test typed into the form?
 * Then it is the form's automatic reply that could not be delivered, which says nothing about
 * the owner's mail. The lines written for programs decide (Final-Recipient, X-Failed-Recipients).
 * A plain-text notice without them is read as a person would read it: it must name the visitor
 * address as the one that failed and mention no other address before the returned mail begins.
 * Whatever is not clear counts as a notice about the owner's mail, also when nothing marks where
 * the returned mail begins (the code is then in the notice's own words).
 */
export function bounceOfReplyTo(raw: Buffer, visitor?: string): boolean {
  if (!visitor) return false;
  const only = (addresses: string[]) => addresses.length > 0 && addresses.every((a) => bare(a) === visitor.toLowerCase());
  const text = raw.toString('latin1');
  const lines = [...text.matchAll(/^(?:Final-Recipient:[^;\r\n]*;|X-Failed-Recipients:)(.*)$/gim)].map((m) => m[1]!);
  if (lines.length) return only(lines.flatMap((l) => l.match(ADDRESS) ?? []));
  const start = text.search(/\r?\n\r?\n/);
  if (start < 0) return false;
  const body = text.slice(start).trimStart();
  const quote = body.search(QUOTE_STARTS);
  const own = quote < 0 ? body : body.slice(0, quote);
  if (own.replace(/=\r?\n/g, '').search(ANY_TOKEN) >= 0) return false;
  const named = (part: string) => [...part.matchAll(NAMED_AS_FAILED)].map((m) => m[1]!);
  // The whole text is searched for a second failed address: some systems list them after the returned mail.
  return only(own.match(ADDRESS) ?? []) && only(named(own)) && named(body.replace(/^[ \t>|]*[A-Za-z-]+:.*$/gm, '')).every((a) => bare(a) === visitor.toLowerCase());
}

/**
 * What a message that carries the code is. Only 'notification' counts as delivery:
 * - 'bounce': a delivery failure notice that quotes the test;
 * - 'auto-reply': the form's automatic answer to the visitor (it says so in Auto-Submitted);
 * - 'to-visitor': addressed only to the address the test typed into the form, so it may be that
 *   automatic answer without the header. JourneyGuard cannot tell, and says so.
 */
export function classify(raw: Buffer, visitor?: string): 'notification' | 'bounce' | 'auto-reply' | 'to-visitor' {
  if (looksLikeBounce(raw)) return 'bounce';
  const block = headerBlock(raw);
  if (/^auto-replied\b/i.test(header(block, 'Auto-Submitted'))) return 'auto-reply';
  const to = recipients(block);
  if (visitor && to.length > 0 && to.every((a) => a === visitor.toLowerCase())) return 'to-visitor';
  return 'notification';
}

/**
 * A delivery failure notice (it may quote our message, but it is not the message arriving).
 * Recognised by what only a mail system writes: the report format, the failed-recipients line, or
 * the reserved sender name MAILER-DAEMON. Two weaker marks count only together: an empty return
 * path (some sites and forwarders send ordinary mail that way) and a "postmaster@" sender (an
 * ordinary address, and some sites send their form mail from it).
 */
export function looksLikeBounce(raw: Buffer): boolean {
  const block = headerBlock(raw);
  if (/^multipart\/report\b/i.test(header(block, 'Content-Type'))) return true;
  if (/mailer-daemon/i.test(header(block, 'From'))) return true;
  if (/^X-Failed-Recipients:/im.test(block)) return true;
  return /^<>$/.test(header(block, 'Return-Path')) && /(^|[\s<"'])postmaster@/i.test(header(block, 'From'));
}

export interface InboxSettings extends ImapOptions {
  /** Folder the form's messages arrive in. */
  folder: string;
  /** Spam folder name, undefined = find it, false = do not look. */
  spamFolder: string | false | undefined;
  waitMs: number;
  /** How long to look for a failure notice after the message was found (left out: NOTICE_WAIT_MS). */
  noticeWaitMs?: number;
  keepMessage: boolean;
}

interface Watched {
  wire: string;
  name: string;
  spam: boolean;
  uidValidity: number;
  /** First UID that has not been looked at yet. */
  next: number;
  /** UIDNEXT as the server last reported it (left out: the same as next). */
  reported?: number;
  /** Highest UID the server ever listed among the new messages. */
  top?: number;
}

export interface InboxBaseline {
  folders: Watched[];
  trash?: string;
}

export type InboxOutcome =
  /** removed 'marked': the message carries the deleted flag and goes when the mailbox is next tidied. */
  | {
      kind: 'delivered';
      folder: string;
      spam: boolean;
      seconds: number;
      removed: 'yes' | 'kept' | 'no' | 'marked';
      removeNote?: string;
      /** A delivery failure notice that quotes the test arrived too (and is not about the visitor address): it stays in the mailbox. */
      notice?: boolean;
    }
  | {
      kind: 'missing';
      seconds: number;
      /** Other new messages that did arrive meanwhile. */
      seen: number;
      /** New messages that were certainly there and were gone before they could be read. */
      vanished: number;
      /** Messages that quote the code without being the notification: a delivery failure notice, an automatic reply. */
      bounced: boolean;
      autoReplied?: boolean;
      /** A message with the code arrived, addressed only to the visitor address the test typed in. */
      toVisitor?: boolean;
      /** New messages that mention the visitor address but do not carry the code (a notification whose template leaves the text out). */
      uncoded?: number;
    };

/** How much of each new message is read while looking for the code. */
const FETCH_BYTES = 256 * 1024;
/** Signing in and noting where the folders end may take this long in total (step "Look at the mailbox before sending"). */
export const BASELINE_BUDGET_MS = 25_000;
/**
 * After the test message was found, the mailbox is watched this much longer for a delivery failure
 * notice that quotes it: another mail server can refuse its copy only after ours was delivered.
 */
export const NOTICE_WAIT_MS = 20_000;
/** After the configured wait and the time for a notice, the last look and the clean-up get this much more, then everything stops. */
export const WAIT_GRACE_MS = 40_000;
/** A mailbox that receives more new messages than this during one check is not read to the end. */
export const MAX_NEW_MESSAGES = 500;
const SPAM_NAMES = ['junk', 'spam', 'junk e-mail', 'junk email', 'bulk mail', 'bulk', 'inbox.junk', 'inbox.spam', 'inbox/junk', 'inbox/spam', 'ανεπιθύμητα', 'ανεπιθύμητη αλληλογραφία', 'correo no deseado'];

function find(folders: ImapFolder[], wanted: string): ImapFolder | undefined {
  const w = wanted.toLowerCase();
  return folders.find((f) => f.name.toLowerCase() === w) ?? folders.find((f) => f.wire.toLowerCase() === w);
}

function selectable(f: ImapFolder): boolean {
  return !f.flags.some((x) => /^\\(Noselect|NonExistent)$/i.test(x));
}

/**
 * Step 1, before the form is sent: sign in and note where each folder ends, so that later only
 * messages that arrived after this moment are looked at. Throws ImapError (= "not tested").
 */
export async function inboxBaseline(s: InboxSettings, budgetMs = BASELINE_BUDGET_MS): Promise<InboxBaseline> {
  const client = await ImapClient.connect({ ...s, giveUpAt: performance.now() + budgetMs });
  try {
    const all = (await client.list()).filter(selectable);
    const inbox = s.folder.toUpperCase() === 'INBOX' ? { wire: 'INBOX', name: 'INBOX', flags: [], delimiter: null } : find(all, s.folder);
    if (!inbox) throw new ImapError('mailbox', `the folder "${s.folder}" does not exist in this mailbox (folders: ${all.map((f) => f.name).slice(0, 12).join(', ')})`);
    let spam: ImapFolder | undefined;
    if (typeof s.spamFolder === 'string') {
      spam = find(all, s.spamFolder);
      if (!spam) throw new ImapError('mailbox', `the spam folder "${s.spamFolder}" does not exist in this mailbox (folders: ${all.map((f) => f.name).slice(0, 12).join(', ')})`);
    } else if (s.spamFolder === undefined) {
      spam = all.find((f) => f.flags.some((x) => /^\\(Junk|Spam)$/i.test(x))) ?? all.find((f) => SPAM_NAMES.includes(f.name.toLowerCase()));
    }
    const trash = all.find((f) => f.flags.some((x) => /^\\Trash$/i.test(x)));
    const folders: Watched[] = [];
    for (const [f, isSpam] of [[inbox, false], [spam, true]] as const) {
      if (!f || folders.some((w) => w.wire === f.wire)) continue;
      const st = (await client.status(f.wire)) ?? (await client.open(f.wire, true));
      folders.push({ wire: f.wire, name: f.name, spam: isSpam, uidValidity: st.uidValidity, next: st.uidNext });
    }
    return { folders, trash: trash?.wire };
  } finally {
    await client.logout();
  }
}

/** Message numbers mean nothing any more once the server has rebuilt the folder. */
function sameFolder(f: Watched, uidValidity: number): void {
  if (uidValidity !== f.uidValidity) throw new ImapError('mailbox', `the folder "${f.name}" was rebuilt on the mail server during the check`);
}

export interface WaitOptions {
  /** Pauses between looks, in ms; the last one repeats. */
  pauses?: number[];
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Real time allowed after the configured wait (tests shorten it). */
  graceMs?: number;
  /** The visitor address the test typed into the form: a message addressed only to it is not the notification. */
  visitor?: string;
}

/**
 * Step 2, after the site said "sent": look at new messages until the code turns up or time runs out.
 * Once it turned up, delivery is proven: the mailbox is watched a little longer for a delivery
 * failure notice, and nothing that goes wrong in that time takes the result back.
 * Returns what happened; throws ImapError when the mailbox itself failed (= "not tested").
 */
export async function waitForMessage(s: InboxSettings, baseline: InboxBaseline, token: string, o: WaitOptions = {}): Promise<InboxOutcome> {
  const now = o.now ?? (() => performance.now());
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pauses = o.pauses ?? [2_000, 3_000, 5_000, 8_000, 10_000];
  const started = now();
  const deadline = started + s.waitMs;
  const noticeWaitMs = s.noticeWaitMs ?? NOTICE_WAIT_MS;
  // The hard stop is on the real clock even when a test drives "now": no server may hold the step longer.
  // It moves by the time for a notice once the message is found; the open connection reads the new value.
  const settings: InboxSettings = { ...s, giveUpAt: performance.now() + s.waitMs + (o.graceMs ?? WAIT_GRACE_MS) };
  const folders = baseline.folders.map((f) => ({ ...f }));
  let found: { folder: Watched; uid: number; at: number } | undefined;
  let seen = 0;
  let vanished = 0;
  let bounced = false;
  let notice = false;
  let autoReplied = false;
  let toVisitor = false;
  let uncoded = 0;
  let reconnects = 0;
  let removed: 'yes' | 'kept' | 'no' | 'marked' = 'kept';
  let removeNote: string | undefined;
  let client = await ImapClient.connect(settings);

  const look = async (): Promise<void> => {
    for (const f of folders) {
      const st = await client.open(f.wire, true);
      sameFolder(f, st.uidValidity);
      const uids = await client.uidsFrom(f.next);
      const reported = f.reported ?? f.next;
      // RFC 3501 2.3.1.1: UIDs go up but need not be consecutive, so a skipped number proves nothing.
      // UIDNEXT, however, only moves when a message is added: when it moved and no message at or above
      // its old value was ever listed, what was added is already gone.
      if (st.uidNext > reported && !uids.length && (f.top ?? 0) < reported) vanished++;
      f.reported = Math.max(reported, st.uidNext);
      if (uids.length) f.top = Math.max(f.top ?? 0, uids[uids.length - 1]!);
      for (const uid of uids) {
        const raw = await client.fetchStart(uid, FETCH_BYTES);
        f.next = uid + 1;
        if (!raw) {
          // Listed a moment ago and gone now.
          vanished++;
          continue;
        }
        if (!messageContains(raw, token)) {
          if (++seen > MAX_NEW_MESSAGES) throw new ImapError('mailbox', `more than ${MAX_NEW_MESSAGES} new messages arrived in this mailbox during the check`);
          // Another test's message (it has its own code) is not "this run's notification without the code".
          if (o.visitor && !looksLikeBounce(raw) && !carriesAnotherCode(raw, token) && messageContains(raw, o.visitor)) uncoded++;
          continue;
        }
        const what = classify(raw, o.visitor);
        if (what === 'bounce') {
          bounced = true;
          if (!bounceOfReplyTo(raw, o.visitor)) notice = true;
        } else if (what === 'auto-reply') autoReplied = true;
        else if (what === 'to-visitor') toVisitor = true;
        else if (!found) {
          found = { folder: f, uid, at: now() };
          settings.giveUpAt! += noticeWaitMs;
        }
      }
      if (st.uidNext > f.next) f.next = st.uidNext;
    }
  };

  /** Only the test message itself goes. Whatever else quotes the code (a delivery failure notice, the form's automatic reply) is the owner's mail and stays. */
  const removeFound = async (): Promise<void> => {
    if (!found || s.keepMessage) return;
    try {
      const st = await client.open(found.folder.wire, false);
      // A rebuilt folder has new numbers: ours may now belong to somebody else's message.
      sameFolder(found.folder, st.uidValidity);
      if (st.readOnly) throw new ImapError('mailbox', `the folder "${found.folder.name}" is read-only for this user`);
      removed = (await client.remove([found.uid], baseline.trash)) === 'flagged' ? 'marked' : 'yes';
    } catch (e) {
      removed = 'no';
      removeNote = (e as Error).message;
    }
  };

  try {
    let step = 0;
    let watching = false;
    let cleanedUp = false;
    for (;;) {
      try {
        await look();
      } catch (e) {
        if (found) {
          // Delivery is proven, so this is only about the clean-up and a possible notice: sign in once
          // more, delete the test message while the connection holds, and go on watching.
          if (cleanedUp) break;
          cleanedUp = true;
          await client.logout();
          try {
            client = await ImapClient.connect(settings);
          } catch (again) {
            if (!s.keepMessage) {
              removed = 'no';
              removeNote = (again as Error).message;
            }
            break;
          }
          await removeFound();
          continue;
        }
        // One dropped connection is normal on a long wait; a mailbox that keeps failing is "not tested".
        if (!(e instanceof ImapError) || e.kind === 'mailbox' || e.kind === 'login' || e.kind === 'unsupported' || ++reconnects > 2) throw e;
        await client.logout();
        client = await ImapClient.connect(settings);
        continue;
      }
      // The time for a notice counts from the moment the message was found, also at the very end of the wait.
      const end = found ? found.at + noticeWaitMs : deadline;
      if ((found && notice) || now() >= end) break;
      if (found && !watching) {
        watching = true;
        step = 0;
      }
      await sleep(Math.min(pauses[Math.min(step++, pauses.length - 1)]!, Math.max(0, end - now())));
    }

    if (!found) return { kind: 'missing', seconds: Math.round((now() - started) / 1000), seen, vanished, bounced, autoReplied, toVisitor, uncoded };

    if (!cleanedUp) await removeFound();
    return { kind: 'delivered', folder: found.folder.name, spam: found.folder.spam, seconds: Math.round((found.at - started) / 1000), removed, removeNote, ...(notice ? { notice } : {}) };
  } finally {
    await client.logout();
  }
}
