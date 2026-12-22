// The IMAP client, the matching of the test code, the inbox logic against a scripted server, and the "inbox" settings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ImapClient, ImapError, decodeMailboxName, describeSocketError, encodeMailboxName, refusedPassword, type ImapOptions } from '../src/imap.js';
import { bounceOfReplyTo, carriesAnotherCode, classify, looksLikeBounce, messageContains, newToken, TOKEN_RE } from '../src/inbox.js';
import { MAX_NEW_MESSAGES, NOTICE_WAIT_MS, inboxBaseline, waitForMessage, type InboxOutcome, type InboxSettings } from '../src/inbox.js';
import { FakeImap, type FakeOptions } from './helpers/fake-imap.js';
import { ConfigError, isPrivateHost, normalizeConfig } from '../src/config.js';
import { RULE_IDS, diagnose } from '../src/diagnose.js';
import { buildMessage } from '../src/alerts/message.js';
import { localizeError, localizeMailboxReason, localizeWarnings } from '../src/i18n.js';
import { infoList } from '../src/render.js';
import { reportInbox, withCode } from '../src/presets/contact-form.js';
import { resolveSites } from '../src/resolve.js';
import { NotTestedError, StepError } from '../src/steps.js';
import type { InboxConfig, RunResult, StageResult } from '../src/types.js';

/** A throw-away self-signed certificate for the TLS tests; they are skipped where openssl is missing. */
function testCertificate(): { key?: Buffer; cert?: Buffer } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'jg-cert-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], { stdio: 'ignore' });
    return { key: readFileSync(path.join(dir, 'key.pem')), cert: readFileSync(path.join(dir, 'cert.pem')) };
  } catch {
    return {};
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const { key, cert } = testCertificate();

const TOKEN = 'JG7K3QX9M2PD';
const plainMail = (token: string, extra = '') =>
  `Return-Path: <wordpress@shop.test>\nFrom: Shop <wordpress@shop.test>\nTo: info@shop.test\nSubject: New message\nContent-Type: text/plain; charset=UTF-8\n${extra}\nFrom: JourneyGuard Test\n\nAutomated test message.\nReference: ${token}\n`;

/** The outcome "missing" with nothing else of note. */
const missing = (o: Partial<Extract<InboxOutcome, { kind: 'missing' }>>): InboxOutcome => ({ kind: 'missing', seconds: 0, seen: 0, vanished: 0, bounced: false, autoReplied: false, toVisitor: false, uncoded: 0, ...o });
const VISITOR = 'tester@shop.test';
/** What a form sends back to the visitor: it quotes the message, code included. */
const visitorCopy = (token: string, extra = '') =>
  `Return-Path: <wordpress@shop.test>\nFrom: Shop <no-reply@shop.test>\nTo: A visitor <${VISITOR}>\nSubject: We received your message\n${extra}Content-Type: text/plain; charset=UTF-8\n\nYou wrote:\nReference: ${token}\n`;

async function withServer<T>(o: FakeOptions, fn: (srv: FakeImap, settings: InboxSettings) => Promise<T>): Promise<T> {
  const srv = new FakeImap(o);
  await srv.listen();
  const settings: InboxSettings = {
    host: '127.0.0.1',
    port: srv.port,
    security: o.implicitTls ? 'tls' : o.starttls ? 'starttls' : 'none',
    user: 'info@shop.test',
    password: 'secret',
    checkCertificate: false,
    timeoutMs: 2_000,
    folder: 'INBOX',
    spamFolder: undefined,
    waitMs: 3_000,
    keepMessage: false,
  };
  try {
    return await fn(srv, settings);
  } finally {
    await srv.close();
  }
}

/** Virtual time: sleep() advances the clock and runs the scenario's scheduled events. */
function clock(events: Record<number, () => void> = {}) {
  let t = 0;
  const due = Object.entries(events).map(([at, fn]) => ({ at: Number(at), fn })).sort((a, b) => a.at - b.at);
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
      while (due.length && due[0]!.at <= t) due.shift()!.fn();
    },
  };
}

test('token: shape and uniqueness', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const tk = newToken();
    assert.match(tk, TOKEN_RE);
    seen.add(tk);
  }
  assert.equal(seen.size, 2000);
});

test('mailbox names: modified UTF-7 round trip', () => {
  assert.equal(encodeMailboxName('Ανεπιθύμητα'), '&A5EDvQO1A8ADuQO4A80DvAO3A8QDsQ-');
  assert.equal(decodeMailboxName('&A5EDvQO1A8ADuQO4A80DvAO3A8QDsQ-'), 'Ανεπιθύμητα');
  assert.equal(encodeMailboxName('Tom & Jerry'), 'Tom &- Jerry');
  assert.equal(decodeMailboxName('[Gmail]/Spam'), '[Gmail]/Spam');
});

test('messageContains: plain, quoted-printable soft breaks, base64, HTML, encoded subject', () => {
  assert.ok(messageContains(Buffer.from(plainMail(TOKEN)), TOKEN));
  assert.ok(!messageContains(Buffer.from(plainMail('JG7K3QX9M2PX')), TOKEN));
  // The encoder broke the line in the middle of the code.
  const qp = `Subject: x\nContent-Transfer-Encoding: quoted-printable\n\n<td>=CE=9C=CE=AE=CE=BD=CF=85=CE=BC=CE=B1 some long line that goes on and on JG7K3Q=\nX9M2PD</td>\n`;
  assert.ok(messageContains(Buffer.from(qp.replace(/\n/g, '\r\n')), TOKEN));
  const b64body = Buffer.from(`<html><body><p>Μήνυμα</p><p>Reference: ${TOKEN}</p></body></html>`, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const b64 = `Subject: x\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64body}\r\n`;
  assert.ok(messageContains(Buffer.from(b64), TOKEN));
  // Cut off in the middle of the base64 body, after the code.
  assert.ok(messageContains(Buffer.from(b64).subarray(0, b64.indexOf(b64body) + 100), TOKEN) || b64body.length < 100);
  const subj = `Subject: =?UTF-8?B?${Buffer.from('Δοκιμή JG7K3Q').toString('base64')}?=\r\n =?UTF-8?B?${Buffer.from('X9M2PD').toString('base64')}?=\r\n\r\nno code in the body\r\n`;
  assert.ok(messageContains(Buffer.from(subj), TOKEN));
  const q = `Subject: =?utf-8?Q?JourneyGuard_automated_test_${TOKEN}?=\r\n\r\nbody\r\n`;
  assert.ok(messageContains(Buffer.from(q), TOKEN));
  assert.ok(messageContains(Buffer.from(plainMail(TOKEN.toLowerCase())), TOKEN));
});

test('looksLikeBounce', () => {
  assert.ok(!looksLikeBounce(Buffer.from(plainMail(TOKEN))));
  assert.ok(looksLikeBounce(Buffer.from(`Return-Path: <>\nFrom: Mail Delivery System <Mailer-Daemon@host.test>\nSubject: Mail delivery failed\n\n${TOKEN}\n`)));
  assert.ok(looksLikeBounce(Buffer.from(`From: a@b.test\nContent-Type: multipart/report; report-type=delivery-status;\n boundary="x"\n\n`)));
  assert.ok(looksLikeBounce(Buffer.from(`From: a@b.test\nX-Failed-Recipients: journeyguard-test@example.com\n\n`)));
  // A failure notice from a postmaster address is still known by what only a mail system writes.
  assert.ok(looksLikeBounce(Buffer.from(`Return-Path: <>\nFrom: Postmaster <postmaster@host.test>\nSubject: Message Delivery Failure\n\n${TOKEN}\n`)));
  assert.ok(looksLikeBounce(Buffer.from(`From: postmaster@outlook.test\nContent-Type: multipart/report; report-type=delivery-status; boundary="x"\n\n${TOKEN}\n`)));
  // The reserved sender name MAILER-DAEMON is a mark by itself, whatever the return path is.
  assert.ok(looksLikeBounce(Buffer.from(`Return-Path: <bounces@host.test>\nFrom: MAILER-DAEMON@host.test (Mail Delivery System)\nSubject: Undelivered Mail Returned to Sender\n\n${TOKEN}\n`)));
  assert.ok(looksLikeBounce(Buffer.from(`From: "Mail Delivery Subsystem" <mailer-daemon@googlemail.test>\nTo: info@shop.test\nSubject: Delivery Status Notification (Failure)\n\n${TOKEN}\n`)));
  // An empty return path alone is not a mark: some sites and forwarders send ordinary mail that way.
  assert.ok(!looksLikeBounce(Buffer.from(plainMail(TOKEN).replace('<wordpress@shop.test>', '<>'))));
  assert.ok(!looksLikeBounce(Buffer.from(`Return-Path: <>\nFrom: Shop <info@shop.test>\nTo: info@shop.test\nSubject: New message\n\n${TOKEN}\n`)));
});

/** A site that sends its form mail from a postmaster address (the default mailbox of some mail services). */
const fromPostmaster = (token: string) => plainMail(token).replaceAll('wordpress@shop.test', 'postmaster@shop.test');

test('a notification sent from a postmaster@ address is the notification, not a delivery failure notice', async () => {
  const raw = Buffer.from(fromPostmaster(TOKEN));
  assert.match(raw.toString(), /^Return-Path: <postmaster@shop\.test>\nFrom: Shop <postmaster@shop\.test>/);
  assert.ok(!looksLikeBounce(raw));
  assert.equal(classify(raw, VISITOR), 'notification');
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', fromPostmaster(TOKEN)) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.ok(out.kind === 'delivered' && out.removed === 'yes' && !out.spam, JSON.stringify(out));
    assert.equal(outcomeText(out).thrown, undefined);
    assert.equal(srv.folders.get('INBOX')!.messages.length, 0, 'the test message was found and removed');
  });
  // Without the code it is "a notification without the code", as from any other sender: never "failed".
  await withServer({}, async (srv, s) => {
    const base = await inboxBaseline(s);
    const bare = `From: Shop <postmaster@shop.test>\nTo: info@shop.test\nReply-To: ${VISITOR}\nSubject: New message\n\nLog in to read it.\n`;
    const c = clock({ 2000: () => void srv.deliver('INBOX', bare) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.deepEqual(out, missing({ seconds: 20, seen: 1, uncoded: 1 }));
  });
});

test("another test's message (it carries a different code) says nothing about this run: a lost message is \"failed\"", async () => {
  const OTHER = 'JG9ZXW8V7T6S';
  const withVisitor = (token: string) => plainMail(token, `Reply-To: ${VISITOR}\n`);
  assert.ok(carriesAnotherCode(Buffer.from(withVisitor(OTHER)), TOKEN));
  assert.ok(!carriesAnotherCode(Buffer.from(withVisitor(TOKEN)), TOKEN));
  assert.ok(!carriesAnotherCode(Buffer.from(`Subject: x\n\nOrder ref JGX1234, see ${OTHER}ABC and XJG9ZXW8V7T6S, jg9zxw8v7t6s\n`), TOKEN), 'only a whole code counts');
  // The other code survives what mail systems do to a message, like this run's own.
  const b64 = Buffer.from(`<p>Reference: ${OTHER}</p>`.padEnd(80, ' ')).toString('base64').replace(/(.{76})/g, '$1\r\n');
  assert.ok(carriesAnotherCode(Buffer.from(`Subject: x\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64}\r\n`), TOKEN));
  assert.ok(carriesAnotherCode(Buffer.from(`Subject: x\nContent-Transfer-Encoding: quoted-printable\n\nsome long line JG9ZXW=\n8V7T6S\n`), TOKEN));
  assert.ok(carriesAnotherCode(Buffer.from(`Subject: =?utf-8?Q?JourneyGuard_automated_test_${OTHER}?=\r\n\r\nbody\r\n`), TOKEN));
  // Random base64 (an attachment) is not read as a code.
  const noise = Array.from({ length: 400 }, (_x, i) => Buffer.from(`${i}-${(i * 2654435761) % 4294967296}-JGnoise-${i * 7919}`).toString('base64')).join('\r\n');
  assert.ok(!carriesAnotherCode(Buffer.from(`Subject: x\r\n\r\n${noise}\r\n`), TOKEN));

  await withServer({}, async (srv, s) => {
    const base = await inboxBaseline(s);
    // A second form on the same mailbox is tested at the same time; this run's own message is lost.
    const c = clock({ 2000: () => void srv.deliver('INBOX', withVisitor(OTHER)) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.deepEqual(out, missing({ seconds: 20, seen: 1 }));
    const verdict = outcomeText(out, VISITOR).thrown;
    assert.ok(verdict instanceof StepError, 'failed, not "not tested"');
    assert.match(verdict.message, /did not reach the mailbox .* 1 other new message arrived in that time\.$/);
    assert.equal(srv.folders.get('INBOX')!.messages.length, 1, "the other test's message is left alone");
  });
});

test('withCode: the code line goes under the text, and a length limit shortens the text, never the code', () => {
  const MESSAGE = 'Automated test message from JourneyGuard to confirm this form works. Please ignore.';
  assert.equal(withCode(MESSAGE, TOKEN), `${MESSAGE}\n\nReference: ${TOKEN}`);
  assert.equal(withCode(MESSAGE, TOKEN, 500), `${MESSAGE}\n\nReference: ${TOKEN}`);
  assert.equal(withCode('', TOKEN, -1), `Reference: ${TOKEN}`);
  const short = withCode(MESSAGE, TOKEN, 90)!;
  assert.ok(short.endsWith(`\n\nReference: ${TOKEN}`) && short.startsWith('Automated test message from JourneyGuard'), short);
  // Browsers may count a line break as two characters.
  assert.ok(short.length + 2 <= 90, String(short.length));
  assert.equal(withCode(MESSAGE, TOKEN, 30), `Reference: ${TOKEN}`);
  assert.equal(withCode(MESSAGE, TOKEN, 12), TOKEN);
  assert.equal(withCode(MESSAGE, TOKEN, 11), undefined);
  assert.equal(withCode('JourneyGuard automated test', TOKEN, -1, ' ', ''), `JourneyGuard automated test ${TOKEN}`);
  assert.equal(withCode('JourneyGuard automated test', TOKEN, 30, ' ', ''), `JourneyGuard auto ${TOKEN}`);
  assert.equal(withCode('JourneyGuard automated test', TOKEN, 20, ' ', ''), TOKEN);
});

test('LOGIN with a quoted password, baseline, delivery, removal with UID EXPUNGE', async () => {
  await withServer({ capabilities: ['UIDPLUS'], users: { 'info@shop.test': 'se"cr\\et' } }, async (srv, s) => {
    s.password = 'se"cr\\et';
    srv.deliver('INBOX', plainMail('JGOLDERMESSAGE'));
    const base = await inboxBaseline(s);
    assert.deepEqual(base.folders.map((f) => [f.name, f.next]), [['INBOX', 2]]);
    const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail('JGSOMEONEELSE')), 5000: () => void srv.deliver('INBOX', plainMail(TOKEN)) });
    const out = await waitForMessage({ ...s, waitMs: 60_000 }, base, TOKEN, c);
    assert.deepEqual(out, { kind: 'delivered', folder: 'INBOX', spam: false, seconds: 5, removed: 'yes', removeNote: undefined });
    const left = srv.folders.get('INBOX')!.messages;
    assert.deepEqual(left.map((m) => m.uid), [1, 2]);
    // Other people's messages were read with PEEK from an EXAMINE'd folder: no flag changed.
    assert.ok(left.every((m) => m.flags.size === 0));
    assert.ok(srv.log.some((l) => l.startsWith('UID EXPUNGE 3')));
    assert.ok(!srv.log.includes('EXPUNGE'));
  });
});

test('AUTHENTICATE PLAIN with and without an initial response; non-ASCII password', async () => {
  for (const saslIr of [true, false]) {
    await withServer({ authPlain: true, saslIr, loginDisabled: true, users: { 'info@shop.test': 'κωδικός' } }, async (srv, s) => {
      s.password = 'κωδικός';
      const base = await inboxBaseline(s);
      assert.equal(base.folders.length, 1);
      assert.ok(srv.log.some((l) => (saslIr ? /^AUTHENTICATE PLAIN \S+$/.test(l) : l === 'AUTHENTICATE PLAIN')));
    });
  }
});

test('LOGIN with literals when the password is not plain ASCII', async () => {
  await withServer({ users: { 'info@shop.test': 'κωδικός 1' } }, async (srv, s) => {
    s.password = 'κωδικός 1';
    await inboxBaseline(s);
    assert.ok(srv.log.some((l) => /^LOGIN \{\d+\}$/.test(l)));
  });
});

test('wrong password is a login problem and the message never shows the password', async () => {
  await withServer({ loginError: '[ALERT] Application-specific password required: https://support.google.com/accounts/answer/185833 (Failure)' }, async (_srv, s) => {
    s.password = 'not-the-password';
    await assert.rejects(inboxBaseline(s), (e: unknown) => {
      assert.ok(e instanceof ImapError);
      assert.equal(e.kind, 'login');
      assert.match(e.message, /refused the user name or password/);
      assert.match(e.message, /Application-specific password required/);
      assert.ok(!e.message.includes('not-the-password'));
      return true;
    });
  });
});

test('a server that only takes OAuth is "unsupported"', async () => {
  await withServer({ loginDisabled: true }, async (_srv, s) => {
    await assert.rejects(inboxBaseline(s), (e: unknown) => e instanceof ImapError && e.kind === 'unsupported');
  });
});

test('nothing listens: unreachable', async () => {
  const srv = new FakeImap();
  const port = await srv.listen();
  await srv.close();
  const o: ImapOptions = { host: '127.0.0.1', port, security: 'none', user: 'u', password: 'p', checkCertificate: true, timeoutMs: 1500 };
  await assert.rejects(ImapClient.connect(o), (e: unknown) => e instanceof ImapError && e.kind === 'unreachable' && /refused the connection/.test(e.message));
});

test('the server says BYE in its greeting', async () => {
  await withServer({ greeting: '* BYE Too many connections from your IP' }, async (_srv, s) => {
    await assert.rejects(inboxBaseline(s), (e: unknown) => e instanceof ImapError && e.kind === 'protocol' && /Too many connections/.test(e.message));
  });
});

test('never arrives: missing after the whole wait', async () => {
  await withServer({}, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 4000: () => void srv.deliver('INBOX', plainMail('JGNOTOURS2222')) });
    const out = await waitForMessage({ ...s, waitMs: 120_000 }, base, TOKEN, c);
    assert.deepEqual(out, missing({ seconds: 120, seen: 1 }));
    assert.equal(srv.folders.get('INBOX')!.messages.length, 1);
    assert.ok(!srv.log.some((l) => /^(SELECT|UID STORE|EXPUNGE)/.test(l)), 'a mailbox without our message is only ever read');
  });
});

test('arrives in the spam folder (found by its \\Junk flag)', async () => {
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    srv.addFolder('Ανεπιθύμητα'.normalize(), ['\\Junk']);
    srv.folders.get('Ανεπιθύμητα')!.name = encodeMailboxName('Ανεπιθύμητα');
    srv.folders.set(encodeMailboxName('Ανεπιθύμητα'), srv.folders.get('Ανεπιθύμητα')!);
    srv.folders.delete('Ανεπιθύμητα');
    const base = await inboxBaseline(s);
    assert.deepEqual(base.folders.map((f) => [f.name, f.spam]), [['INBOX', false], ['Ανεπιθύμητα', true]]);
    const c = clock({ 2000: () => void srv.deliver(encodeMailboxName('Ανεπιθύμητα'), plainMail(TOKEN)) });
    const out = await waitForMessage({ ...s, waitMs: 60_000 }, base, TOKEN, c);
    assert.equal(out.kind, 'delivered');
    assert.ok(out.kind === 'delivered' && out.spam && out.folder === 'Ανεπιθύμητα' && out.removed === 'yes');
  });
});

test('spam folder found by a well-known name; spamFolder: false looks only at the inbox', async () => {
  await withServer({}, async (srv, s) => {
    srv.addFolder('Junk');
    assert.equal((await inboxBaseline(s)).folders.length, 2);
    assert.equal((await inboxBaseline({ ...s, spamFolder: false })).folders.length, 1);
    await assert.rejects(inboxBaseline({ ...s, spamFolder: 'Spam-box' }), (e: unknown) => e instanceof ImapError && e.kind === 'mailbox' && /does not exist/.test(e.message));
    await assert.rejects(inboxBaseline({ ...s, folder: 'Website' }), (e: unknown) => e instanceof ImapError && e.kind === 'mailbox');
  });
});

test('a message that another program removed before it could be read is counted, not ignored', async () => {
  await withServer({}, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({
      2000: () => {
        const uid = srv.deliver('INBOX', plainMail(TOKEN));
        srv.take('INBOX', uid); // a POP3 client downloaded and deleted it
      },
    });
    const out = await waitForMessage({ ...s, waitMs: 30_000 }, base, TOKEN, c);
    assert.deepEqual(out, missing({ seconds: 30, vanished: 1 }));
  });
});

test('only a bounce mentions the code: not delivered, and the bounce is left alone', async () => {
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', `Return-Path: <>\nFrom: Mail Delivery System <Mailer-Daemon@host.test>\nSubject: Mail delivery failed\n\nReference: ${TOKEN}\n`) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c);
    assert.deepEqual(out, missing({ seconds: 20, bounced: true }));
    assert.equal(srv.folders.get('INBOX')!.messages.length, 1);
  });
});

/** A delivery failure notice in the report format that names the address that did not accept the mail and quotes the test. */
const failureNotice = (token: string, failed: string) =>
  [
    'Return-Path: <>', 'From: Mail Delivery Subsystem <mailer-daemon@mail.shop.test>', 'To: info@shop.test', 'Subject: Delivery Status Notification (Failure)',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="b1"', '',
    '--b1', 'Content-Type: text/plain', '', `Your message to ${failed} could not be delivered.`,
    '--b1', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; mail.shop.test', '', `Final-Recipient: rfc822; ${failed}`, 'Action: failed', 'Status: 5.7.26',
    '--b1', 'Content-Type: message/rfc822', '', plainMail(token), '--b1--', '',
  ].join('\n');

test('delivered plus a delivery failure notice that quotes the test: only the test message is removed, and the pass says that a notice arrived', async () => {
  for (const keepMessage of [false, true]) {
    await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
      const base = await inboxBaseline(s);
      const c = clock({
        2000: () => {
          srv.deliver('INBOX', failureNotice(TOKEN, 'owner@gmail.test'));
          srv.deliver('INBOX', plainMail(TOKEN));
        },
      });
      const out = await waitForMessage({ ...s, waitMs: 20_000, keepMessage }, base, TOKEN, { ...c, visitor: VISITOR });
      assert.deepEqual(out, { kind: 'delivered', folder: 'INBOX', spam: false, seconds: 2, removed: keepMessage ? 'kept' : 'yes', removeNote: undefined, notice: true });
      const left = srv.folders.get('INBOX')!.messages.map((m) => m.raw.toString());
      assert.equal(left.length, keepMessage ? 2 : 1);
      assert.match(left[0]!, /^Return-Path: <>\r?\nFrom: Mail Delivery Subsystem/, 'the notice stays in the mailbox');
      const verdict = outcomeText(out);
      assert.equal(verdict.thrown, undefined);
      assert.deepEqual(verdict.warnings, ["The test message arrived, but a delivery failure notice that quotes it arrived in the mailbox forms-test@example.com too. Another recipient of the form's mail is probably not receiving it. The notice was left in the mailbox."]);
    });
  }
});

test("a failure notice about the test's own visitor address (the form's automatic reply bounced) stays too, without a warning", async () => {
  assert.ok(bounceOfReplyTo(Buffer.from(failureNotice(TOKEN, VISITOR)), VISITOR));
  assert.ok(bounceOfReplyTo(Buffer.from(`From: Mailer-Daemon@host.test\nX-Failed-Recipients: ${VISITOR.toUpperCase()}\n\n${TOKEN}\n`), VISITOR));
  // A notice about another address, about two addresses, or one that names none is not known to be harmless.
  assert.ok(!bounceOfReplyTo(Buffer.from(failureNotice(TOKEN, 'owner@gmail.test')), VISITOR));
  assert.ok(!bounceOfReplyTo(Buffer.from(`From: Mailer-Daemon@host.test\nX-Failed-Recipients: ${VISITOR}, owner@gmail.test\n\n${TOKEN}\n`), VISITOR));
  assert.ok(!bounceOfReplyTo(Buffer.from(`Return-Path: <>\nFrom: Mailer-Daemon@host.test\nSubject: Undelivered\n\n${VISITOR} ${TOKEN}\n`), VISITOR));
  assert.ok(!bounceOfReplyTo(Buffer.from(failureNotice(TOKEN, VISITOR))));
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({
      2000: () => {
        srv.deliver('INBOX', failureNotice(TOKEN, VISITOR));
        srv.deliver('INBOX', plainMail(TOKEN));
      },
    });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.deepEqual(out, { kind: 'delivered', folder: 'INBOX', spam: false, seconds: 2, removed: 'yes', removeNote: undefined });
    assert.equal(srv.folders.get('INBOX')!.messages.length, 1, 'only the test message is deleted');
    assert.deepEqual(outcomeText(out).warnings, []);
  });
});

/** Failure notices in plain text, as qmail, sendmail and a few hosting systems write them: no line for programs. */
const plainNotice = (own: string, quoted = `--- Below this line is a copy of the message.\n\n${visitorCopy(TOKEN)}`, from = 'MAILER-DAEMON@mail.shop.test') =>
  Buffer.from(`Return-Path: <>\nFrom: ${from}\nTo: wordpress@shop.test\nSubject: failure notice\n\n${own}\n\n${quoted}`.replace(/\n/g, '\r\n'));

test("a plain-text failure notice: the visitor address is recognised in its text, and whatever is not clear gives the warning", async () => {
  const qmail = (failed: string) => `Hi. This is the mail program at mail.shop.test.\nI'm afraid I wasn't able to deliver your message to the following addresses.\nThis is a permanent error; I've given up. Sorry it didn't work out.\n\n${failed}`;
  const onlyVisitor = [
    qmail(`<${VISITOR}>:\nSorry, no mailbox here by that name. (#5.1.1)`),
    `The original message was received at Mon, 21 Dec 2026 08:00:00 +0200\n\n   ----- The following addresses had permanent fatal errors -----\n<${VISITOR}>\n    (reason: 550 5.1.1 User unknown)`,
    `Your message to ${VISITOR.toUpperCase()} could not be delivered.`,
    `Delivery failed for the recipient ${VISITOR}.`,
  ];
  for (const own of onlyVisitor) assert.ok(bounceOfReplyTo(plainNotice(own), VISITOR), own);
  const unclear = [
    qmail('<owner@gmail.test>:\n550 5.7.26 not authenticated'),
    qmail(`<${VISITOR}>:\nno mailbox\n\n<owner@gmail.test>:\n550 5.7.26 not authenticated`),
    // Another address appears, and nothing says which of the two failed.
    `The message from ${VISITOR} was not accepted by owner@gmail.test.`,
    `The mail from info@shop.test to ${VISITOR} could not be delivered.`,
    // The visitor address is there, but not as the one that failed; or no address is there at all.
    `A message sent by ${VISITOR} was refused: the mailbox of the owner is full.`,
    'One recipient did not accept your message.',
  ];
  for (const own of unclear) assert.ok(!bounceOfReplyTo(plainNotice(own), VISITOR), own);
  // A second failed address after the returned mail, and a notice that does not mark where the returned mail begins.
  assert.ok(!bounceOfReplyTo(plainNotice(qmail(`<${VISITOR}>:\nno mailbox`), `${visitorCopy(TOKEN)}\n--- end\nNot delivered to: owner@gmail.test\n`), VISITOR));
  assert.ok(!bounceOfReplyTo(plainNotice('The mailbox of the owner is full.', `Name\nJourneyGuard Test\n\nEmail\n${VISITOR}\n\nReference: ${TOKEN}\n`), VISITOR));
  // The same through a mailbox: one run with no warning, one with the warning.
  for (const [raw, warns] of [[plainNotice(onlyVisitor[0]!), false], [plainNotice(unclear[1]!), true]] as const) {
    await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
      const base = await inboxBaseline(s);
      const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)), 9000: () => void srv.deliver('INBOX', raw) });
      const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
      assert.ok(out.kind === 'delivered' && out.removed === 'yes');
      assert.equal(out.notice, warns || undefined);
      assert.equal(outcomeText(out).warnings.length, warns ? 1 : 0);
      assert.equal(srv.folders.get('INBOX')!.messages.length, 1, 'the notice stays');
    });
  }
});

test('a failure notice with one very long line is read in no time: a stranger can send any text to a mailbox', () => {
  const started = performance.now();
  for (const line of ['-'.repeat(256 * 1024), ' '.repeat(256 * 1024), `${'- '.repeat(64 * 1024)}`]) {
    assert.ok(!bounceOfReplyTo(Buffer.from(`From: Mailer-Daemon@host.test\nSubject: Undelivered\n\n${line}\n${TOKEN}\n`), VISITOR));
  }
  assert.ok(performance.now() - started < 5_000, `took ${Math.round(performance.now() - started)} ms`);
});

test('a failure notice that arrives after the test message, inside the extra time: a warning at once, and the notice stays', async () => {
  for (const keepMessage of [false, true]) {
    await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
      const base = await inboxBaseline(s);
      const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)), 9000: () => void srv.deliver('INBOX', failureNotice(TOKEN, 'owner@gmail.test')) });
      const out = await waitForMessage({ ...s, waitMs: 60_000, keepMessage }, base, TOKEN, { ...c, visitor: VISITOR });
      assert.deepEqual(out, { kind: 'delivered', folder: 'INBOX', spam: false, seconds: 2, removed: keepMessage ? 'kept' : 'yes', removeNote: undefined, notice: true });
      assert.ok(c.now() < 2_000 + NOTICE_WAIT_MS, `stopped at once, not at the end of the extra time (${c.now()})`);
      const left = srv.folders.get('INBOX')!.messages.map((m) => m.raw.toString());
      assert.equal(left.length, keepMessage ? 2 : 1);
      assert.match(left.at(-1)!, /^Return-Path: <>\r?\nFrom: Mail Delivery Subsystem/);
    });
  }
});

test('no failure notice: a plain pass after the extra time; a notice that comes later is not seen', async () => {
  assert.equal(NOTICE_WAIT_MS, 20_000);
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)), 22_001: () => void srv.deliver('INBOX', failureNotice(TOKEN, 'owner@gmail.test')) });
    const out = await waitForMessage({ ...s, waitMs: 120_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.deepEqual(out, { kind: 'delivered', folder: 'INBOX', spam: false, seconds: 2, removed: 'yes', removeNote: undefined });
    assert.equal(c.now(), 22_000, 'found at 2 s, watched for 20 s, whatever is left of the wait');
    assert.deepEqual(outcomeText(out).warnings, []);
  });
});

test('found at the very end of the wait: the extra time still runs', async () => {
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 10_000: () => void srv.deliver('INBOX', plainMail(TOKEN)), 24_000: () => void srv.deliver('INBOX', failureNotice(TOKEN, 'owner@gmail.test')) });
    const out = await waitForMessage({ ...s, waitMs: 10_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.ok(out.kind === 'delivered' && out.notice === true && out.removed === 'yes' && out.seconds === 10, JSON.stringify(out));
    assert.ok(c.now() > 20_000 && c.now() <= 30_000);
  });
});

test('the hard stop allows for the extra time on the real clock', async () => {
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    srv.deliver('INBOX', plainMail(TOKEN));
    // The extra time is longer than the wait and the clean-up allowance together: the message is still deleted at its end.
    const out = await waitForMessage({ ...s, waitMs: 100, noticeWaitMs: 900 }, base, TOKEN, { graceMs: 400, pauses: [100] });
    assert.ok(out.kind === 'delivered' && out.removed === 'yes', JSON.stringify(out));
  });
  // A server that goes silent during the extra time cannot hold the step, and the message is still delivered.
  let found = false;
  await withServer({ intercept: (cmd) => (/^UID FETCH/.test(cmd) ? ((found = true), undefined) : found && !/^LOGOUT/.test(cmd) ? 'hang' : undefined) }, async (srv, s) => {
    const base = await inboxBaseline(s);
    srv.deliver('INBOX', plainMail(TOKEN));
    const t0 = Date.now();
    const out = await waitForMessage({ ...s, timeoutMs: 20_000, waitMs: 100, noticeWaitMs: 300 }, base, TOKEN, { graceMs: 400, pauses: [100] });
    assert.ok(out.kind === 'delivered' && out.removed === 'no' && !!out.removeNote, JSON.stringify(out));
    assert.ok(Date.now() - t0 < 3_000, `took ${Date.now() - t0} ms`);
  });
});

test('the mailbox drops or refuses during the extra time: still delivered, and the test message is deleted over a second connection', async () => {
  for (const trouble of ['drop', 'NO [UNAVAILABLE] try later'] as const) {
    let fetched = 0;
    let failed = 0;
    const once = (cmd: string) => {
      if (/^UID FETCH/.test(cmd)) fetched++;
      return fetched && /^EXAMINE/.test(cmd) && failed++ === 0 ? trouble : undefined;
    };
    await withServer({ capabilities: ['UIDPLUS'], intercept: once }, async (srv, s) => {
      const base = await inboxBaseline(s);
      const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)), 9000: () => void srv.deliver('INBOX', failureNotice(TOKEN, 'owner@gmail.test')) });
      const out = await waitForMessage({ ...s, waitMs: 60_000 }, base, TOKEN, { ...c, visitor: VISITOR });
      // The mailbox is watched on after the second sign-in, so the notice is still seen.
      assert.deepEqual(out, { kind: 'delivered', folder: 'INBOX', spam: false, seconds: 2, removed: 'yes', removeNote: undefined, notice: true }, trouble);
      assert.equal(srv.folders.get('INBOX')!.messages.length, 1);
      assert.equal(srv.log.filter((l) => /^LOGIN/.test(l)).length, 3, 'baseline, wait, and one more');
    });
  }
  // It keeps failing: the message was deleted right after the second sign-in, and there is no third.
  let fetched = false;
  await withServer({ capabilities: ['UIDPLUS'], intercept: (cmd) => (/^UID FETCH/.test(cmd) ? ((fetched = true), undefined) : fetched && /^EXAMINE/.test(cmd) ? 'drop' : undefined) }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const out = await waitForMessage({ ...s, waitMs: 60_000 }, base, TOKEN, clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)) }));
    assert.deepEqual(out, { kind: 'delivered', folder: 'INBOX', spam: false, seconds: 2, removed: 'yes', removeNote: undefined });
    assert.equal(srv.folders.get('INBOX')!.messages.length, 0);
    assert.equal(srv.log.filter((l) => /^LOGIN/.test(l)).length, 3);
  });
});

test('the mail server is gone during the extra time: delivered, with the note that the test message could not be deleted', async () => {
  for (const keepMessage of [false, true]) {
    let gone = false;
    let fetched = false;
    await withServer({ intercept: (cmd) => {
      if (/^UID FETCH/.test(cmd)) fetched = true;
      else if (fetched && /^EXAMINE/.test(cmd)) gone = true;
      return gone ? 'drop' : undefined;
    } }, async (srv, s) => {
      const base = await inboxBaseline(s);
      const out = await waitForMessage({ ...s, waitMs: 60_000, keepMessage }, base, TOKEN, clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)) }));
      assert.ok(out.kind === 'delivered' && out.removed === (keepMessage ? 'kept' : 'no') && !!out.removeNote === !keepMessage, JSON.stringify(out));
      assert.deepEqual(outcomeText(out).thrown, undefined);
    });
  }
});

test('the folder is rebuilt during the extra time: delivered, and nothing is deleted by its old number', async () => {
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({
      2000: () => void srv.deliver('INBOX', plainMail(TOKEN)),
      5000: () => {
        // Number 1 is a customer's message now.
        const f = srv.folders.get('INBOX')!;
        Object.assign(f, { uidValidity: 4242, uidNext: 1, messages: [] });
        srv.deliver('INBOX', 'From: A customer <customer@example.org>\n\nHello\n');
      },
    });
    const out = await waitForMessage({ ...s, waitMs: 60_000 }, base, TOKEN, c);
    assert.ok(out.kind === 'delivered' && out.removed === 'no' && /was rebuilt/.test(out.removeNote ?? ''), JSON.stringify(out));
    assert.equal(srv.folders.get('INBOX')!.messages.length, 1);
    assert.equal(srv.folders.get('INBOX')!.messages[0]!.flags.size, 0);
  });
});

test('keepMessage: true never opens the folder for writing', async () => {
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)) });
    const out = await waitForMessage({ ...s, keepMessage: true, waitMs: 20_000 }, base, TOKEN, c);
    assert.ok(out.kind === 'delivered' && out.removed === 'kept');
    assert.equal(srv.folders.get('INBOX')!.messages.length, 1);
    assert.ok(!srv.log.some((l) => /^(SELECT|UID STORE|UID EXPUNGE|EXPUNGE)/.test(l)));
  });
});

test('without UIDPLUS: expunge only when nothing else is marked deleted', async () => {
  await withServer({}, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c);
    assert.ok(out.kind === 'delivered' && out.removed === 'yes' && out.removeNote === undefined);
    assert.equal(srv.folders.get('INBOX')!.messages.length, 0);
  });
  await withServer({}, async (srv, s) => {
    const theirs = srv.deliver('INBOX', plainMail('JGTHEIRS22222'));
    srv.folders.get('INBOX')!.messages[0]!.flags.add('\\Deleted'); // the owner's mail program marked it, not yet purged
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c);
    assert.ok(out.kind === 'delivered' && out.removed === 'marked', JSON.stringify(out));
    // The run shows it: the message is still in the mailbox, only marked.
    const info: Record<string, string | number | boolean> = {};
    reportInbox(out, INBOX, { info, warn: () => undefined });
    assert.equal(info.testMessageMarkedDeleted, true);
    const left = srv.folders.get('INBOX')!.messages;
    assert.deepEqual(left.map((m) => m.uid), [theirs, 2], 'their message must survive');
    assert.ok(left[1]!.flags.has('\\Deleted'));
    assert.ok(!srv.log.includes('EXPUNGE'));
  });
});

test('Gmail-style server: the test message goes to the bin with UID MOVE', async () => {
  await withServer({ capabilities: ['UIDPLUS', 'MOVE', 'X-GM-EXT-1'] }, async (srv, s) => {
    srv.addFolder('[Gmail]/Trash', ['\\Trash']);
    srv.addFolder('[Gmail]/Spam', ['\\Junk']);
    const base = await inboxBaseline(s);
    assert.equal(base.trash, '[Gmail]/Trash');
    const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c);
    assert.ok(out.kind === 'delivered' && out.removed === 'yes');
    assert.equal(srv.folders.get('INBOX')!.messages.length, 0);
    assert.equal(srv.folders.get('[Gmail]/Trash')!.messages.length, 1);
    assert.ok(srv.log.some((l) => l.startsWith('UID MOVE 1 "[Gmail]/Trash"')));
  });
});

test('read-only mailbox: delivered, but the message cannot be removed', async () => {
  await withServer({ intercept: (cmd) => (/^UID STORE/.test(cmd) ? 'NO [NOPERM] permission denied' : undefined) }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c);
    assert.ok(out.kind === 'delivered' && out.removed === 'no' && /could not be deleted/.test(out.removeNote ?? ''));
  });
});

test('a dropped connection during the wait is retried', async () => {
  let drops = 0;
  await withServer(
    { capabilities: ['UIDPLUS'], intercept: (cmd) => (/^UID SEARCH UID/.test(cmd) && drops++ === 1 ? 'drop' : undefined) },
    async (srv, s) => {
      const base = await inboxBaseline(s);
      const c = clock({ 6000: () => void srv.deliver('INBOX', plainMail(TOKEN)) });
      const out = await waitForMessage({ ...s, waitMs: 60_000 }, base, TOKEN, c);
      assert.equal(out.kind, 'delivered');
    },
  );
});

test('a mailbox that keeps dropping the connection is "not tested", never "missing"', async () => {
  await withServer({ intercept: (cmd) => (/^UID SEARCH UID/.test(cmd) ? 'drop' : undefined) }, async (_srv, s) => {
    const base = await inboxBaseline(s);
    await assert.rejects(waitForMessage({ ...s, waitMs: 60_000 }, base, TOKEN, clock()), (e: unknown) => e instanceof ImapError && e.kind === 'unreachable');
  });
});

test('UIDVALIDITY changed during the wait: not tested', async () => {
  await withServer({}, async (srv, s) => {
    const base = await inboxBaseline(s);
    srv.folders.get('INBOX')!.uidValidity = 4242;
    await assert.rejects(waitForMessage({ ...s, waitMs: 10_000 }, base, TOKEN, clock()), (e: unknown) => e instanceof ImapError && e.kind === 'mailbox' && /rebuilt/.test(e.message));
  });
});

test('a server without UIDNEXT and without STATUS still gives a baseline', async () => {
  await withServer({ omitUidNext: true, capabilities: ['UIDPLUS'] }, async (srv, s) => {
    srv.deliver('INBOX', plainMail('JGOLD22222222'));
    srv.deliver('INBOX', plainMail('JGOLD33333333'));
    const base = await inboxBaseline(s);
    assert.equal(base.folders[0]!.next, 3);
    const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c);
    assert.equal(out.kind, 'delivered');
    assert.equal(srv.folders.get('INBOX')!.messages.length, 2);
  });
});

test('an old message with the same code before the baseline is not counted', async () => {
  await withServer({}, async (srv, s) => {
    srv.deliver('INBOX', plainMail(TOKEN));
    const base = await inboxBaseline(s);
    const out = await waitForMessage({ ...s, waitMs: 10_000 }, base, TOKEN, clock());
    assert.equal(out.kind, 'missing');
    assert.equal(srv.folders.get('INBOX')!.messages.length, 1);
  });
});

test('a large message is only partly read', async () => {
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const big = `${plainMail('JGNOTOURS3333')}${'x'.repeat(70)}\n`.repeat(8000); // about 2 MB
    const c = clock({ 2000: () => (void srv.deliver('INBOX', big), void srv.deliver('INBOX', plainMail(TOKEN))) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c);
    assert.equal(out.kind, 'delivered');
    assert.ok(srv.log.some((l) => /BODY\.PEEK\[\]<0\.262144>/.test(l)));
  });
});

test('TLS: implicit and STARTTLS; a certificate that is not trusted is refused unless checkCertificate is false', { skip: !key }, async () => {
  for (const mode of ['implicitTls', 'starttls'] as const) {
    await withServer({ [mode]: true, key, cert, capabilities: ['UIDPLUS'] }, async (srv, s) => {
      const base = await inboxBaseline(s);
      const c = clock({ 2000: () => void srv.deliver('INBOX', plainMail(TOKEN)) });
      assert.equal((await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c)).kind, 'delivered');
      await assert.rejects(inboxBaseline({ ...s, checkCertificate: true }), (e: unknown) => e instanceof ImapError && e.kind === 'tls' && /self-signed/.test(e.message));
    });
  }
});

test('security: starttls against a server that does not offer it', async () => {
  await withServer({}, async (_srv, s) => {
    await assert.rejects(inboxBaseline({ ...s, security: 'starttls' }), (e: unknown) => e instanceof ImapError && e.kind === 'unsupported' && /does not offer an encrypted connection/.test(e.message));
  });
});

test('security: tls against a plain port', async () => {
  await withServer({}, async (_srv, s) => {
    await assert.rejects(inboxBaseline({ ...s, security: 'tls' }), (e: unknown) => e instanceof ImapError && (e.kind === 'tls' || e.kind === 'unreachable'));
  });
});

test('messageContains: every character written as =XX, and a UTF-16 body in base64', () => {
  const allEncoded = [...`Reference: ${TOKEN}`].map((ch) => `=${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`).join('');
  const lines = allEncoded.replace(/(.{72})/g, '$1=\r\n');
  assert.ok(messageContains(Buffer.from(`Subject: x\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${lines}\r\n`), TOKEN));
  const utf16 = Buffer.from(`Reference: ${TOKEN}\r\n`, 'utf16le').toString('base64');
  assert.ok(messageContains(Buffer.from(`Subject: x\r\nContent-Type: text/plain; charset=utf-16le\r\nContent-Transfer-Encoding: base64\r\n\r\n${utf16}\r\n`), TOKEN));
  assert.ok(!messageContains(Buffer.from(`Subject: x\r\n\r\nReference: JG7K3QX9 M2PD\r\n`), TOKEN), 'a code that was really split does not count');
});

test('a server that repeats the password in its answer: the password never reaches the message', async () => {
  const b64 = Buffer.from('\0info@shop.test\0wrong-pass-1234', 'utf8').toString('base64');
  await withServer({ loginError: `LOGIN failed for "info@shop.test" "wrong-pass-1234" (${b64})` }, async (_srv, s) => {
    s.password = 'wrong-pass-1234';
    await assert.rejects(inboxBaseline(s), (e: unknown) => {
      assert.ok(e instanceof ImapError && e.kind === 'login');
      assert.ok(!e.message.includes('wrong-pass-1234') && !e.message.includes(b64), e.message);
      assert.match(e.message, /LOGIN failed for "info@shop\.test" "\*\*\*" \(\*\*\*\)/);
      return true;
    });
  });
});

test('an Exchange server that refuses the password is told "wrong password"; only Microsoft\'s own cloud gets the note about OAuth', async () => {
  await withServer({ greeting: '* OK The Microsoft Exchange IMAP4 service is ready. [QgBMADIAUABSADAANQ==]', loginError: 'LOGIN failed.' }, async (_srv, s) => {
    s.password = 'whatever-it-is';
    await assert.rejects(inboxBaseline(s), (e: unknown) => e instanceof ImapError && e.kind === 'login' && /refused the user name or password/.test(e.message) && !/Microsoft|OAuth/.test(e.message));
  });
  assert.equal(refusedPassword('mail.example.com', '').message, 'mail.example.com refused the user name or password');
  assert.equal(refusedPassword('exchange.myoffice365.company.gr', 'LOGIN failed.').message, 'exchange.myoffice365.company.gr refused the user name or password: LOGIN failed.');
  for (const host of ['outlook.office365.com', 'imap-mail.outlook.com']) {
    const e = refusedPassword(host, 'LOGIN failed.');
    assert.equal(e.kind, 'login');
    assert.equal(e.message, `${host} refused the user name or password: LOGIN failed. (Microsoft 365 and Outlook.com mailboxes accept only OAuth sign-in for IMAP, which JourneyGuard does not support, so they cannot be used)`);
    assert.match(localizeMailboxReason(e.message, 'el'), /τα γραμματοκιβώτια του Microsoft 365 και του Outlook\.com δέχονται μόνο σύνδεση OAuth/);
    assert.match(localizeMailboxReason(e.message, 'es'), /los buzones de Microsoft 365 y Outlook\.com solo aceptan el inicio de sesión OAuth/);
  }
});

test('a certificate for another name: the message says which names it has', () => {
  const err = Object.assign(new Error("Hostname/IP does not match certificate's altnames: Host: mail.shop.test. is not in the cert's altnames: DNS:server12.hosting.example, DNS:*.hosting.example"), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
  const e = describeSocketError(err, 'mail.shop.test', 993);
  assert.equal(e.kind, 'tls');
  assert.equal(e.message, 'the security certificate of mail.shop.test was not accepted: it was issued for server12.hosting.example, *.hosting.example, not for mail.shop.test');
});

test('a server that stops answering cannot hold the first step longer than its budget', async () => {
  await withServer({ intercept: (cmd) => (/^LIST/.test(cmd) ? 'hang' : undefined) }, async (_srv, s) => {
    const t0 = Date.now();
    await assert.rejects(inboxBaseline({ ...s, timeoutMs: 20_000 }, 400), (e: unknown) => e instanceof ImapError && e.kind === 'timeout');
    assert.ok(Date.now() - t0 < 2_000, `took ${Date.now() - t0} ms`);
  });
});

test('a server that stops answering during the wait is "not tested" after the hard stop, never "missing"', async () => {
  await withServer({ intercept: (cmd) => (/^UID SEARCH UID/.test(cmd) ? 'hang' : undefined) }, async (_srv, s) => {
    const base = await inboxBaseline(s);
    const t0 = Date.now();
    await assert.rejects(waitForMessage({ ...s, timeoutMs: 20_000, waitMs: 300 }, base, TOKEN, { graceMs: 300 }), (e: unknown) => e instanceof ImapError && (e.kind === 'timeout' || e.kind === 'unreachable'));
    assert.ok(Date.now() - t0 < 3_000, `took ${Date.now() - t0} ms`);
  });
});

test('a flood of new messages is "not tested", not read without end', async () => {
  await withServer({}, async (srv, s) => {
    const base = await inboxBaseline(s);
    for (let i = 0; i <= MAX_NEW_MESSAGES; i++) srv.deliver('INBOX', `Subject: newsletter ${i}\n\nhello\n`);
    await assert.rejects(waitForMessage({ ...s, waitMs: 10_000 }, base, TOKEN, clock()), (e: unknown) => e instanceof ImapError && e.kind === 'mailbox' && /more than 500 new messages/.test(e.message));
  });
});

test('a server that skips numbers: a lost message is "failed", not "removed by another program" (RFC 3501: UIDs need not be consecutive)', async () => {
  await withServer({}, async (srv, s) => {
    const inbox = srv.folders.get('INBOX')!;
    const base = await inboxBaseline(s);
    const c = clock({
      2000: () => {
        inbox.uidNext += 4;
        srv.deliver('INBOX', plainMail('JGNOTOURS4444')); // uid 5
      },
      9000: () => {
        inbox.uidNext += 7;
        srv.deliver('INBOX', plainMail('JGNOTOURS5555')); // uid 13
      },
    });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c);
    assert.deepEqual(out, missing({ seconds: 20, seen: 2 }));
    const verdict = outcomeText(out).thrown;
    assert.ok(verdict instanceof StepError, String(verdict));
    assert.match(verdict.message, /did not reach the mailbox .* 2 other new messages arrived in that time\.$/);
  });
});

test('a message taken away before it could be read is noticed with or without gaps in the numbering, and once across a dropped connection', async () => {
  let drops = 0;
  await withServer({ intercept: (cmd) => (/^UID FETCH 13 /.test(cmd) && drops++ === 0 ? 'drop' : undefined) }, async (srv, s) => {
    const inbox = srv.folders.get('INBOX')!;
    const base = await inboxBaseline(s);
    const c = clock({
      2000: () => {
        inbox.uidNext += 4;
        srv.deliver('INBOX', plainMail('JGNOTOURS4444')); // uid 5
      },
      4000: () => {
        inbox.uidNext += 3;
        srv.take('INBOX', srv.deliver('INBOX', plainMail(TOKEN))); // uid 9: taken by another program
      },
      6000: () => {
        inbox.uidNext += 3;
        srv.deliver('INBOX', plainMail('JGNOTOURS5555')); // uid 13: the connection drops while reading it
      },
    });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, c);
    assert.equal(drops, 2, 'the message was asked for again after the drop');
    assert.deepEqual(out, missing({ seconds: 20, seen: 2, vanished: 1 }));
    assert.ok(outcomeText(out).thrown instanceof NotTestedError);
  });
});

test('a message that arrives between opening the folder and searching it is not mistaken for one taken away', async () => {
  let once = true;
  const intercept = (cmd: string, srv: FakeImap) => {
    if (once && /^UID SEARCH UID/.test(cmd)) {
      once = false;
      srv.deliver('INBOX', plainMail('JGNOTOURS4444'));
    }
    return undefined;
  };
  await withServer({ intercept }, async (_srv, s) => {
    const base = await inboxBaseline(s);
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, clock());
    assert.deepEqual(out, missing({ seconds: 20, seen: 1 }));
  });
});

test('classify: only the notification counts, not a bounce, an automatic reply or a copy addressed to the visitor', () => {
  const b = (text: string) => Buffer.from(text.replace(/\n/g, '\r\n'));
  assert.equal(classify(b(plainMail(TOKEN)), VISITOR), 'notification');
  assert.equal(classify(b(visitorCopy(TOKEN)), VISITOR), 'to-visitor');
  assert.equal(classify(b(visitorCopy(TOKEN).replace('To: A visitor <tester@shop.test>', 'To: =?UTF-8?Q?=CE=95?= <TESTER@shop.test>')), VISITOR), 'to-visitor');
  assert.equal(classify(b(visitorCopy(TOKEN, 'Auto-Submitted: auto-replied\n')), VISITOR), 'auto-reply');
  assert.equal(classify(b(visitorCopy(TOKEN, 'Auto-Submitted: auto-replied\n'))), 'auto-reply');
  // Without knowing the visitor address, or with the shop among the recipients, it is the notification.
  assert.equal(classify(b(visitorCopy(TOKEN))), 'notification');
  assert.equal(classify(b(visitorCopy(TOKEN).replace('To: A visitor', 'To: info@shop.test, A visitor')), VISITOR), 'notification');
  // Many form plugins mark their notification as generated by a machine: that is not an automatic reply.
  assert.equal(classify(b(visitorCopy(TOKEN, 'Auto-Submitted: auto-generated\n').replace(VISITOR, 'info@shop.test')), VISITOR), 'notification');
  // An ordinary notification sent with an empty envelope sender is still the notification.
  assert.equal(classify(b(plainMail(TOKEN).replace('<wordpress@shop.test>', '<>')), VISITOR), 'notification');
  assert.equal(classify(b(plainMail(TOKEN).replace('<wordpress@shop.test>', '<>').replace('Shop <wordpress@', 'Postmaster <postmaster@')), VISITOR), 'bounce');
  assert.equal(classify(b(plainMail(TOKEN).replace('Shop <wordpress@shop.test>', 'MAILER-DAEMON@shop.test')), VISITOR), 'bounce');
});

test('only an automatic reply to the visitor arrives: not delivered; with the notification only the notification is removed', async () => {
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', visitorCopy(TOKEN, 'Auto-Submitted: auto-replied\n')) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.deepEqual(out, missing({ seconds: 20, autoReplied: true }));
    const verdict = outcomeText(out).thrown;
    assert.ok(verdict instanceof StepError);
    assert.match(verdict.message, /within 3m\. An automatic reply that quotes the test did arrive, but not the notification itself\.$/);
    assert.equal(srv.folders.get('INBOX')!.messages.length, 1, 'nothing is deleted when the test message was not found');
  });
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', visitorCopy(TOKEN)) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.deepEqual(out, missing({ seconds: 20, toVisitor: true }));
    const verdict = outcomeText(out, VISITOR).thrown;
    assert.ok(verdict instanceof NotTestedError);
    assert.match(verdict.message, /^A message with the test code arrived in the mailbox forms-test@example\.com, but it is addressed to tester@shop\.test, .* may be the form's automatic reply/);
  });
  await withServer({ capabilities: ['UIDPLUS'] }, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({
      2000: () => void srv.deliver('INBOX', visitorCopy(TOKEN)),
      4000: () => void srv.deliver('INBOX', plainMail(TOKEN)),
    });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.ok(out.kind === 'delivered' && out.seconds === 5 && out.removed === 'yes', JSON.stringify(out));
    assert.equal(srv.folders.get('INBOX')!.messages.length, 1, 'the copy to the visitor carries the code too, and it stays');
  });
});

test('a notification that leaves out the message and the subject is "not tested", never "enquiries are lost"', async () => {
  const bare = `From: Shop <wordpress@shop.test>\nTo: info@shop.test\nReply-To: ${VISITOR}\nSubject: New message from the website\n\nSomebody wrote through the contact form. Log in to read it.\n`;
  await withServer({}, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', bare) });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.deepEqual(out, missing({ seconds: 20, seen: 1, uncoded: 1 }));
    const verdict = outcomeText(out, VISITOR).thrown;
    assert.ok(verdict instanceof NotTestedError);
    assert.match(verdict.message, /mentions the test's visitor address tester@shop\.test arrived in the mailbox forms-test@example\.com, but it does not contain the test code/);
  });
  // Somebody else's message says nothing about the test: the test message is missing.
  await withServer({}, async (srv, s) => {
    const base = await inboxBaseline(s);
    const c = clock({ 2000: () => void srv.deliver('INBOX', 'From: A customer <customer@example.org>\nTo: info@shop.test\nSubject: Prices\n\nHello\n') });
    const out = await waitForMessage({ ...s, waitMs: 20_000 }, base, TOKEN, { ...c, visitor: VISITOR });
    assert.deepEqual(out, missing({ seconds: 20, seen: 1 }));
    assert.match(outcomeText(out).thrown!.message, /within 3m\. 1 other new message arrived in that time\.$/);
  });
});

// ---- configuration ("inbox" block of a contact-form journey) ----

const ENV = { JG_INBOX_PASSWORD: 'app-password-1' };
function configWith(inbox: unknown, journey: Record<string, unknown> = {}, env: NodeJS.ProcessEnv = ENV) {
  return normalizeConfig({ sites: [{ name: 'Shop', url: 'https://shop.example', journeys: [{ preset: 'contact-form', ...journey, inbox }] }] }, env);
}
function problemsOf(inbox: unknown, journey: Record<string, unknown> = {}, env: NodeJS.ProcessEnv = ENV): string {
  try {
    configWith(inbox, journey, env);
    return '';
  } catch (e) {
    assert.ok(e instanceof ConfigError);
    return e.problems.join('\n');
  }
}
const GOOD = { host: 'imap.example.com', user: 'forms-test@example.com', password: '${JG_INBOX_PASSWORD}' };

test('inbox settings: defaults are filled in and the password comes from the variable', () => {
  const config = configWith(GOOD);
  assert.deepEqual(config.sites[0]!.journeys[0]!.inbox, { ...GOOD, password: 'app-password-1', tls: true, port: 993, folder: 'INBOX', delete: true, wait: '3m' });
  assert.deepEqual(config.warnings, []);
});

test('inbox settings: without the block nothing changes', () => {
  const config = normalizeConfig({ sites: [{ name: 'Shop', url: 'https://shop.example', journeys: [{ preset: 'contact-form' }] }] }, {});
  assert.equal(config.sites[0]!.journeys[0]!.inbox, undefined);
  const stages = resolveSites(config)[0]!.journeys[0]!.stages;
  assert.equal(stages.at(-1)!.steps.length, 0);
  assert.match(stages.at(-1)!.notTestedReason!, /No mailbox is configured/);
  assert.ok(!stages.some((st) => st.steps.some((s) => /mailbox/.test(s.name ?? ''))));
});

test('inbox settings: a password written into the file is refused, and never repeated', () => {
  for (const password of ['hunter2-secret', 'x${JG_INBOX_PASSWORD}', '${JG_INBOX_PASSWORD:-hunter2-secret}']) {
    const out = problemsOf({ ...GOOD, password });
    assert.match(out, /inbox\.password: a password written into the file is refused\. Write password: \$\{JG_INBOX_PASSWORD\}/);
    assert.ok(!out.includes('hunter2'), out);
  }
  assert.match(problemsOf(GOOD, {}, {}), /inbox\.password: the environment variable JG_INBOX_PASSWORD is not set/);
  assert.match(problemsOf({ host: 'imap.example.com', user: 'a@b.c' }), /inbox\.password: required; write it as a variable/);
});

test('inbox settings: every other mistake is named in plain words', () => {
  assert.match(problemsOf({ ...GOOD, pass: 'x' }), /unknown setting "pass" \(known: host, port, user, password, folder, tls, wait, delete\)/);
  assert.match(problemsOf({ ...GOOD, host: 'imaps://imap.example.com' }), /inbox\.host: write only the name of the mail server/);
  assert.match(problemsOf({ ...GOOD, host: undefined }), /inbox\.host: required/);
  assert.match(problemsOf({ ...GOOD, port: 99999 }), /inbox\.port: must be a port number/);
  assert.match(problemsOf({ ...GOOD, wait: '2 hours' }), /inbox\.wait: Invalid wait/);
  assert.match(problemsOf({ ...GOOD, wait: '1h' }), /inbox\.wait: must be between 1s and 15m/);
  assert.match(problemsOf({ ...GOOD, delete: 'maybe' }), /inbox\.delete: use true or false/);
  assert.match(problemsOf({ ...GOOD, tls: 'yes' }), /inbox\.tls: use true or false/);
  assert.match(problemsOf(GOOD, { retries: 2 }), /retries: must be 0 \(or left out\) when "inbox" is set, because a retry would send the form a second time/);
  // The advice must be something YAML accepts: ${...} inside { } is a syntax error there.
  assert.match(problemsOf('imap.example.com'), /inbox: expected a block with one setting per line: host, user and password \(the password as a variable such as \$\{JG_INBOX_PASSWORD\}\)/);
  assert.ok(!/\{ *host/.test(problemsOf('imap.example.com')));
  // The visitor address the test types must not be the checked mailbox: the form's reply to the visitor would count as delivery.
  assert.match(problemsOf(GOOD, { options: { email: ' Forms-Test@Example.com' } }), /options\.email: must not be the mailbox that "inbox" checks \(forms-test@example\.com\)/);
  assert.equal(problemsOf(GOOD, { options: { email: 'someone@example.org' } }), '');
  const onShop = () => normalizeConfig({ sites: [{ name: 'S', url: 'https://s.example', journeys: [{ preset: 'woocommerce', inbox: GOOD }] }] }, ENV);
  assert.throws(onShop, /an inbox can only be set on a contact-form journey/);
});

test('inbox settings: plain IMAP only for localhost and private test servers, with a warning', () => {
  assert.match(problemsOf({ ...GOOD, tls: false }), /inbox\.tls: an unencrypted connection is only accepted for localhost and private test servers; imap\.example\.com needs tls: true/);
  for (const host of ['localhost', '127.0.0.1', '192.168.1.20', '10.0.0.5', '172.20.0.3', 'mailserver', 'mail.shop.test', 'greenmail.local']) {
    const config = configWith({ ...GOOD, host, tls: false });
    assert.equal(config.sites[0]!.journeys[0]!.inbox!.port, 143);
    assert.match(config.warnings![0]!, /tls is off, so the mailbox password travels unencrypted/);
    assert.equal(isPrivateHost(host), true);
  }
  for (const host of ['imap.gmail.com', '8.8.8.8', '172.32.0.1', 'mail.example.local.com', '2001:db8::1']) assert.equal(isPrivateHost(host), false, host);
});

// ---- from what the mailbox showed to the result of the stage, in three languages ----

const INBOX: InboxConfig = { host: 'imap.example.com', port: 993, user: 'forms-test@example.com', password: 'x', folder: 'INBOX', tls: true, wait: '3m', delete: true };
function outcomeText(outcome: InboxOutcome, visitor?: string): { thrown?: Error; warnings: string[]; info: Record<string, string | number | boolean> } {
  const warnings: string[] = [];
  const info: Record<string, string | number | boolean> = {};
  try {
    reportInbox(outcome, INBOX, { info, warn: (m) => warnings.push(m) }, visitor);
    return { warnings, info };
  } catch (e) {
    return { thrown: e as Error, warnings, info };
  }
}

test('outcomes: arrived passes, junk warns, missing fails, a mailbox emptied by another program is not tested', () => {
  const ok = outcomeText({ kind: 'delivered', folder: 'INBOX', spam: false, seconds: 7, removed: 'yes' });
  assert.deepEqual([ok.thrown, ok.warnings, ok.info], [undefined, [], { emailArrivedAfter: '7s' }]);
  const kept = outcomeText({ kind: 'delivered', folder: 'INBOX', spam: false, seconds: 1, removed: 'no', removeNote: 'the folder "INBOX" is read-only for this user' });
  assert.equal(kept.thrown, undefined);
  assert.match(String(kept.info.testMessageNotDeleted), /read-only/);
  const junk = outcomeText({ kind: 'delivered', folder: 'Junk', spam: true, seconds: 3, removed: 'yes' });
  assert.equal(junk.thrown, undefined);
  assert.match(junk.warnings[0]!, /arrived in the spam folder "Junk" of forms-test@example\.com, not in "INBOX"/);
  const lost = outcomeText({ kind: 'missing', seconds: 180, seen: 2, vanished: 0, bounced: true });
  assert.ok(lost.thrown instanceof StepError);
  assert.match(lost.thrown.message, /^The form said the message was sent, but it did not reach the mailbox forms-test@example\.com within 3m\. 2 other new messages arrived in that time\. A delivery failure notice/);
  const emptied = outcomeText({ kind: 'missing', seconds: 180, seen: 0, vanished: 1, bounced: false });
  assert.ok(emptied.thrown instanceof NotTestedError);
  assert.match(emptied.thrown.message, /^Another program removed new mail from the mailbox forms-test@example\.com before JourneyGuard could read it/);
  // Whenever something that may be the test did arrive, the verdict is "not tested", whatever else is known.
  assert.ok(outcomeText(missing({ seen: 3, bounced: true, toVisitor: true })).thrown instanceof NotTestedError);
  assert.ok(outcomeText(missing({ seen: 3, uncoded: 1 })).thrown instanceof NotTestedError);
  // In spam and with a failure notice: both are said, and the result is still a warning, not a failure.
  const both = outcomeText({ kind: 'delivered', folder: 'Junk', spam: true, seconds: 3, removed: 'yes', notice: true });
  assert.equal(both.thrown, undefined);
  assert.equal(both.warnings.length, 2);
  assert.match(both.warnings[1]!, /^The test message arrived, but a delivery failure notice that quotes it arrived in the mailbox forms-test@example\.com too\./);
  const marked = outcomeText({ kind: 'delivered', folder: 'INBOX', spam: false, seconds: 2, removed: 'marked' });
  assert.deepEqual([marked.thrown, marked.info], [undefined, { emailArrivedAfter: '2s', testMessageMarkedDeleted: true }]);
  // What the dashboard shows for these lines, in the reader's language.
  const shown = (lang: 'en' | 'el' | 'es') => infoList({ ...marked.info, testMessageNotDeleted: 'the folder "INBOX" is read-only for this user' }, lang).map((p) => p.join(': '));
  assert.deepEqual(shown('en'), ['Test email found after: 2s', 'Test email marked as deleted: it goes when the mailbox is next tidied', 'Test email could not be deleted: the folder "INBOX" is read-only for this user']);
  assert.deepEqual(shown('el'), ['Το δοκιμαστικό email βρέθηκε μετά από: 2s', 'Το δοκιμαστικό email σημειώθηκε ως διαγραμμένο: φεύγει στην επόμενη εκκαθάριση του γραμματοκιβωτίου', 'Το δοκιμαστικό email δεν διαγράφηκε: ο φάκελος «INBOX» είναι μόνο για ανάγνωση για αυτόν τον χρήστη']);
  assert.deepEqual(shown('es'), ['Correo de prueba encontrado tras: 2s', 'Correo de prueba marcado como borrado: desaparece cuando se limpie el buzón', 'El correo de prueba no se pudo borrar: la carpeta «INBOX» es de solo lectura para este usuario']);
});

/** One example of every reason a mailbox step can give (src/imap.ts, src/inbox.ts, the contact-form preset). */
const H = 'imap.example.com';
const CERT = `the security certificate of ${H} was not accepted`;
const MAILBOX_REASON_SAMPLES = [
  `${H} refused the connection on port 993`,
  `${H} did not answer on port 993`,
  `the mail server name ${H} could not be found`,
  `${H} refused the user name or password: [AUTHENTICATIONFAILED] Invalid credentials`,
  refusedPassword('outlook.office365.com', 'LOGIN rejected.').message,
  `${CERT}: it has expired`,
  `${CERT}: it is self-signed`,
  `${CERT}: it was issued for mail.host.gr, *.host.gr, not for ${H}`,
  `${CERT}: it was issued for another name, not for ${H}`,
  `${CERT}: it could not be verified`,
  `${H}:143 did not start an encrypted connection (check the port: the encrypted port is usually 993)`,
  `the connection to ${H}:993 failed (EPIPE)`,
  `${H}:993 did not greet (if this is the encrypted port, usually 993, set tls: true)`,
  'the mail server refused the connection: Too many connections',
  `${H}:80 does not look like an IMAP mail server`,
  `${H} does not offer an encrypted connection on port 143 (try port 993)`,
  `${H} could not start encryption: Internal error`,
  `${H} did not finish starting encryption`,
  `${H} stopped answering`,
  'the mail server closed the connection',
  'the mail server ended the session: Autologout',
  'the mail server sent more data than expected',
  'the mail server sent an answer JourneyGuard does not understand',
  'the mail server did not list what it supports',
  'the mail server sent unexpected data before encryption started',
  `${H} does not accept a password sign-in (it asks for a method such as OAuth, which JourneyGuard does not support)`,
  `${H} only accepts a password over an encrypted connection (set tls: true and the encrypted port, usually 993)`,
  'the mail server could not list its folders: Internal error',
  'the mail server could not search the folder: Internal error',
  'the folder "Forms" could not be opened: Mailbox missing',
  'the folder "Forms" does not exist in this mailbox (folders: INBOX, Sent)',
  'the spam folder "Junk" does not exist in this mailbox (folders: INBOX, Sent)',
  'the folder "INBOX" was rebuilt on the mail server during the check',
  `more than ${MAX_NEW_MESSAGES} new messages arrived in this mailbox during the check`,
  'the folder "INBOX" is read-only for this user',
  'the test message could not be deleted: Permission denied',
  'the mail server refused',
  'it was not looked at before sending',
  'unexpected error (boom)',
];

test('every reason a mailbox step can give reads in Greek and in Spanish', () => {
  const ENGLISH = /\b(the|not|could|refused|does|did|was|only|sent|failed|usually|check|try|set)\b/;
  for (const reason of MAILBOX_REASON_SAMPLES) {
    assert.equal(localizeMailboxReason(reason, 'en'), reason);
    const el = localizeMailboxReason(reason, 'el');
    const es = localizeMailboxReason(reason, 'es');
    assert.match(el, /[α-ω]/, el);
    assert.ok(!ENGLISH.test(el.replace('tls: true', '')), el);
    assert.ok(es !== reason && !ENGLISH.test(es.replace('tls: true', '')), es);
    // Names, ports and the server's own words survive.
    for (const keep of reason.match(/imap\.example\.com(:\d+)?|outlook\.office365\.com|"[^"]+"|\d{3,}|Internal error|EPIPE|boom/g) ?? []) {
      for (const out of [el, es]) assert.ok(out.includes(keep.replace(/"/g, '')), `${keep} in ${out}`);
    }
    // Inside the whole sentence of the stage, too.
    const sentence = `The mailbox forms-test@example.com could not be checked: ${reason}. This is a problem with the monitor's mailbox settings, not with the website.`;
    assert.ok(localizeError(sentence, 'el').includes(el) && localizeError(sentence, 'es').includes(es), reason);
  }
  // The list above is complete: every place where the code writes a reason has an example in it.
  const sources = ['src/imap.ts', 'src/inbox.ts'].map((f) => readFileSync(path.resolve(f), 'utf8')).join('\n');
  assert.equal((sources.match(/new ImapError\(/g) ?? []).length, 31, 'a new mailbox reason needs a line in MAILBOX_REASONS (src/i18n.ts) and an example in this test');
  let checked = 0;
  for (const m of sources.matchAll(/new ImapError\(\s*'\w+',\s*([`'])((?:\\.|(?!\1)[^\\])*)\1/g)) {
    const fixed = m[2]!.split(/\$\{[^}]*\}?/).sort((a, b) => b.length - a.length)[0]!.trim();
    if (fixed.length < 12) continue;
    checked++;
    assert.ok(MAILBOX_REASON_SAMPLES.some((s) => s.includes(fixed)), `no example for the reason "${m[2]}"`);
  }
  assert.ok(checked >= 20, `only ${checked} reasons were read from the sources`);
});

test('every inbox message reads in Greek and in Spanish, and each has its hint in three languages', () => {
  const samples = [
    outcomeText({ kind: 'missing', seconds: 180, seen: 0, vanished: 0, bounced: false }).thrown!.message,
    outcomeText({ kind: 'missing', seconds: 180, seen: 3, vanished: 0, bounced: true }).thrown!.message,
    outcomeText({ kind: 'missing', seconds: 180, seen: 0, vanished: 2, bounced: false }).thrown!.message,
    outcomeText(missing({ seen: 1, autoReplied: true })).thrown!.message,
    outcomeText(missing({ toVisitor: true }), 'forms-test@example.com').thrown!.message,
    outcomeText(missing({ seen: 1, uncoded: 1 }), 'forms-test@example.com').thrown!.message,
    "The mailbox forms-test@example.com could not be checked: 127.0.0.1:3743 did not start an encrypted connection (check the port: the encrypted port is usually 993). This is a problem with the monitor's mailbox settings, not with the website.",
    outcomeText({ kind: 'delivered', folder: 'Junk', spam: true, seconds: 3, removed: 'yes' }).warnings[0]!,
    "The mailbox forms-test@example.com could not be checked: imap.example.com refused the user name or password: [AUTHENTICATIONFAILED] Invalid credentials. This is a problem with the monitor's mailbox settings, not with the website.",
    "The mailbox forms-test@example.com could not be checked: imap.example.com refused the connection on port 993. This is a problem with the monitor's mailbox settings, not with the website.",
    "The mailbox forms-test@example.com could not be checked: the security certificate of imap.example.com was not accepted: it has expired. This is a problem with the monitor's mailbox settings, not with the website.",
    'No field of the form carries the test code (the form has no message or subject field, the "fields" option replaced their text, or the field is too short for the code), so the mailbox was not checked. Put {token} into a value of the "fields" option.',
    outcomeText({ kind: 'delivered', folder: 'INBOX', spam: false, seconds: 3, removed: 'yes', notice: true }).warnings[0]!,
  ];
  for (const text of samples) {
    assert.equal(localizeError(text, 'en'), text);
    const el = localizeError(text, 'el');
    const es = localizeError(text, 'es');
    assert.match(el, /[α-ω]/, el);
    assert.ok(!/The |could not|refused|within|did not|message|mailbox|\(s\)/.test(el), el);
    assert.ok(es !== text && !/The |could not|refused|within|did not|message|mailbox|\(s\)/.test(es), es);
    for (const out of [el, es]) assert.ok(out.includes('forms-test@example.com') || out.includes('{token}'), out);
  }
  assert.match(localizeError(samples[1]!, 'el'), /μέσα σε 3m\. Στο ίδιο διάστημα έφτασαν 3 άλλα νέα μηνύματα\. Έφτασε όμως ειδοποίηση/);
  assert.match(localizeError(samples[8]!, 'es'), /rechazó el usuario o la contraseña: \[AUTHENTICATIONFAILED\] Invalid credentials\. Es un problema/);
  // One message is "1 other new message", in every language.
  const one = outcomeText(missing({ seen: 1 })).thrown!.message;
  assert.match(localizeError(one, 'el'), /Στο ίδιο διάστημα έφτασε 1 άλλο νέο μήνυμα\.$/);
  assert.match(localizeError(one, 'es'), /En ese tiempo llegó otro mensaje nuevo\.$/);
  assert.match(localizeError(samples[1]!, 'es'), /En ese tiempo llegaron otros 3 mensajes nuevos\. Sí llegó un aviso/);
  assert.match(localizeError(samples[2]!, 'el'), /^Άλλο πρόγραμμα αφαίρεσε νέα μηνύματα από το γραμματοκιβώτιο forms-test@example\.com/);
  assert.match(localizeError(samples[3]!, 'el'), /Έφτασε αυτόματη απάντηση που παραθέτει τη δοκιμή, όχι όμως η ίδια η ειδοποίηση\.$/);
  assert.match(localizeError(samples[6]!, 'el'), /: ο διακομιστής 127\.0\.0\.1:3743 δεν ξεκίνησε κρυπτογραφημένη σύνδεση \(ελέγξτε τη θύρα: η κρυπτογραφημένη θύρα είναι συνήθως η 993\)\. Το πρόβλημα/);
  for (const id of ['inbox-missing', 'inbox-junk', 'inbox-notice', 'inbox-setup', 'inbox-unsure', 'inbox-shared', 'inbox-code']) assert.ok(RULE_IDS.includes(id), id);
  assert.match(localizeError(samples[12]!, 'el'), /^Το δοκιμαστικό μήνυμα έφτασε, αλλά στο γραμματοκιβώτιο forms-test@example\.com έφτασε και μια ειδοποίηση αποτυχίας παράδοσης που το παραθέτει\./);
  assert.match(localizeError(samples[12]!, 'es'), /^El mensaje de prueba llegó, pero al buzón forms-test@example\.com llegó también un aviso de entrega fallida que lo cita\./);
  assert.match(localizeError(samples[11]!, 'el'), /ή το πεδίο είναι πολύ μικρό για τον κωδικό\)/);
  assert.match(localizeError(samples[11]!, 'es'), /o el campo es demasiado corto para el código\)/);

  // Each "not tested" reason gets the one hint that fits it: advice about server, port and password
  // only when the mailbox itself could not be used.
  const hintFor = (reason: string, lang: 'en' | 'el' | 'es' = 'en') => diagnose(runWith({ name: 'Email delivered', status: 'not_tested', durationMs: 1, steps: [], reason }, 'warning'), lang);
  const expected: [number, string][] = [[2, 'inbox-shared'], [11, 'inbox-code'], [4, 'inbox-unsure'], [5, 'inbox-unsure'], [6, 'inbox-setup'], [8, 'inbox-setup']];
  for (const [i, id] of expected) assert.deepEqual(hintFor(samples[i]!).map((h) => h.id), [id], samples[i]);
  assert.doesNotMatch(hintFor(samples[2]!)[0]!.detail + hintFor(samples[11]!)[0]!.detail, /password|port/);
  // A pass with a failure notice is a warning with its own hint, which says what to look at.
  const noticeHint = (lang: 'en' | 'el' | 'es') => diagnose(runWith({ name: 'Email delivered', status: 'warning', durationMs: 1, steps: [], reason: samples[12]! }, 'warning'), lang);
  assert.deepEqual(noticeHint('en').map((h) => [h.id, h.severity]), [['inbox-notice', 'warning']]);
  assert.match(noticeHint('en')[0]!.detail, /Open the notice in the mailbox: it names the address/);
  for (const i of [2, 11, 12]) {
    const [en, el, es] = (['en', 'el', 'es'] as const).map((lang) => (i === 12 ? noticeHint(lang) : hintFor(samples[i]!, lang))[0]!);
    assert.match(el!.title + el!.detail, /[α-ω]/);
    assert.ok(new Set([en!.detail, el!.detail, es!.detail]).size === 3 && !/The |mailbox|message/.test(el!.detail + es!.detail), es!.detail);
  }
});

function runWith(lastStage: StageResult, status: RunResult['status']): RunResult {
  const passed = (name: string): StageResult => ({ name, status: 'passed', durationMs: 1, steps: [] });
  return {
    id: 'r1', siteId: 'demo', siteName: 'Demo', siteUrl: 'https://shop.example', journeyId: 'contact', journeyName: 'Contact form', status,
    startedAt: new Date(0).toISOString(), durationMs: 5, attempts: 1, stages: [passed('Contact page'), passed('Submit form'), lastStage], hints: [], info: {},
  } as RunResult;
}

test('"working again" after a failure says so when the test message only reached the spam folder', () => {
  const reason = outcomeText({ kind: 'delivered', folder: 'Junk', spam: true, seconds: 3, removed: 'yes' }).warnings[0]!;
  const run = runWith({ name: 'Email delivered', status: 'warning', durationMs: 1, steps: [], reason }, 'warning');
  const msg = buildMessage(run, 'recovery', 'en', { downForMs: 3_700 });
  assert.match(msg.title, /Contact form is working again/);
  for (const body of [msg.text, msg.telegramHtml, msg.emailHtml]) {
    assert.match(body, /Email delivered: The test message arrived in the spam folder (&quot;|")Junk(&quot;|") of forms-test@example\.com/, body);
  }
  assert.match(buildMessage(run, 'recovery', 'el').text, /Email delivered: Το δοκιμαστικό μήνυμα έφτασε στον φάκελο ανεπιθύμητων «Junk»/);
  assert.match(buildMessage(run, 'recovery', 'es').text, /Email delivered: El mensaje de prueba llegó a la carpeta de spam «Junk»/);
  // A clean recovery has no such line.
  const clean = buildMessage(runWith({ name: 'Email delivered', status: 'passed', durationMs: 1, steps: [] }, 'passed'), 'recovery', 'en');
  assert.doesNotMatch(clean.text, /spam/);
  assert.equal(clean.text.split('\n').filter((l) => l.startsWith('⚠️')).length, 0);
});

/** Lines of an alert that begin with the warning sign: the stage list has one per warning stage, the extra line is one more. */
const warningLines = (body: string) => body.split('\n').filter((l) => l.startsWith('⚠️'));

test('a failure alert is unchanged: the warning line belongs to "working again" only', () => {
  const reason = outcomeText({ kind: 'delivered', folder: 'Junk', spam: true, seconds: 3, removed: 'yes' }).warnings[0]!;
  const run = runWith({ name: 'Email delivered', status: 'warning', durationMs: 1, steps: [], reason }, 'failed');
  run.stages[1] = { name: 'Submit form', status: 'failed', durationMs: 1, steps: [], error: 'No confirmation message appeared after sending the form' };
  for (const lang of ['en', 'el', 'es'] as const) {
    const msg = buildMessage(run, 'failure', lang);
    for (const body of [msg.text, msg.telegramHtml, msg.emailHtml]) assert.doesNotMatch(body, /spam folder|ανεπιθύμητων|carpeta de spam/, body);
    assert.equal(warningLines(msg.text).length, 1, msg.text);
    assert.equal(warningLines(buildMessage(run, 'recovery', lang).text).length, 2);
  }
});

test('"working again" never carries a sentence in another language: a warning without Greek or Spanish text is left out', () => {
  const spam = outcomeText({ kind: 'delivered', folder: 'Junk', spam: true, seconds: 3, removed: 'yes', notice: true }).warnings;
  // Two inbox warnings in one stage: both are translated.
  const inbox = runWith({ name: 'Email delivered', status: 'warning', durationMs: 1, steps: [], reason: spam.join('; ') }, 'warning');
  assert.match(buildMessage(inbox, 'recovery', 'el').text, /⚠️ Email delivered: Το δοκιμαστικό μήνυμα έφτασε στον φάκελο ανεπιθύμητων «Junk».*; Το δοκιμαστικό μήνυμα έφτασε, αλλά στο γραμματοκιβώτιο forms-test@example\.com έφτασε και μια ειδοποίηση αποτυχίας παράδοσης/);
  assert.match(buildMessage(inbox, 'recovery', 'es').text, /⚠️ Email delivered: El mensaje de prueba llegó a la carpeta de spam «Junk».*; El mensaje de prueba llegó, pero al buzón forms-test@example\.com llegó también un aviso/);
  assert.equal(localizeError(spam.join('; '), 'el'), localizeWarnings(spam.join('; '), 'el'));
  // Warnings of other presets: only those that have a translation appear outside English.
  const website = (reason: string) => runWith({ name: 'Home page', status: 'warning', durationMs: 1, steps: [], reason }, 'warning');
  const untranslated = website('Slow page: 9.2s to load; SSL certificate expires in 12 days');
  assert.equal(warningLines(buildMessage(untranslated, 'recovery', 'en').text)[1], '⚠️ Home page: Slow page: 9.2s to load; SSL certificate expires in 12 days');
  for (const lang of ['el', 'es'] as const) {
    const msg = buildMessage(untranslated, 'recovery', lang);
    assert.equal(warningLines(msg.text).length, 1, msg.text);
    for (const body of [msg.text, msg.telegramHtml, msg.emailHtml]) assert.doesNotMatch(body, /Slow page|expires/, body);
    assert.equal(localizeWarnings('Could not fill the field "date"; set it with the "fields" option if the form needs it', lang), undefined);
  }
  assert.equal(warningLines(buildMessage(website('Site is not served over HTTPS'), 'recovery', 'el').text)[1], '⚠️ Home page: Η ιστοσελίδα δεν χρησιμοποιεί HTTPS');
  assert.equal(warningLines(buildMessage(website('Site is not served over HTTPS'), 'recovery', 'es').text)[1], '⚠️ Home page: El sitio no se sirve mediante HTTPS');
  // One translated warning next to one that is not: the whole line is left out, never half of it.
  assert.equal(warningLines(buildMessage(website('Slow page: 9.2s to load; Site is not served over HTTPS'), 'recovery', 'el').text).length, 1);
});
