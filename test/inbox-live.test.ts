// Inbox verification against real mail servers. Skipped unless the servers are named:
//   JG_LIVE_GREENMAIL=host:imapPort:smtpPort            user "info", password "gm-secret", address info@shop.test (plain IMAP)
//   JG_LIVE_DOVECOT=host:imapsPort:lmtpHost:lmtpsPort   user info@shop.test, password "dc-secret" (TLS, self-signed certificate)
//   JG_LIVE_EXPECT_DOWN=1                               the servers were stopped on purpose: only the "server down" tests run
// The test messages are sent with nodemailer, the way a site sends its form notifications.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { normalizeConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { ImapClient, ImapError, type ImapOptions } from '../src/imap.js';
import { inboxBaseline, newToken, waitForMessage, type InboxOutcome, type InboxSettings } from '../src/inbox.js';
import { reportInbox } from '../src/presets/contact-form.js';
import { resolveSites } from '../src/resolve.js';
import { NotTestedError, StepError } from '../src/steps.js';
import { startDemoShop, type DemoShop } from '../src/demo/shop.js';
import type { InboxConfig, RunResult } from '../src/types.js';

interface Target {
  name: string;
  imap: ImapOptions;
  /** Sends a message into the inbox the way a site's mail system would. */
  send: (mail: Record<string, unknown>) => Promise<void>;
  wrongPassword: RegExp;
}

const down = !!process.env.JG_LIVE_EXPECT_DOWN;
const targets: Target[] = [];
const gm = process.env.JG_LIVE_GREENMAIL?.split(':');
if (gm) {
  const [host, imap, smtp] = gm as [string, string, string];
  targets.push({
    name: 'GreenMail',
    imap: { host, port: Number(imap), security: 'none', user: 'info', password: 'gm-secret', checkCertificate: true, timeoutMs: 10_000 },
    wrongPassword: /refused the user name or password: .*Invalid login\/password/,
    send: async (mail) => {
      const t = nodemailer.createTransport({ host, port: Number(smtp), secure: false, ignoreTLS: true });
      await t.sendMail(mail);
      t.close();
    },
  });
}
const dc = process.env.JG_LIVE_DOVECOT?.split(':');
if (dc) {
  const [host, imaps, lmtpHost, lmtps] = dc as [string, string, string, string];
  targets.push({
    name: 'Dovecot',
    imap: { host, port: Number(imaps), security: 'tls', user: 'info@shop.test', password: 'dc-secret', checkCertificate: false, timeoutMs: 10_000 },
    wrongPassword: /refused the user name or password: \[AUTHENTICATIONFAILED\]/,
    send: async (mail) => {
      // Dovecot has no SMTP of its own: a site's mail server hands messages to it over LMTP.
      const t = nodemailer.createTransport({ host: lmtpHost, port: Number(lmtps), lmtp: true, secure: true, tls: { rejectUnauthorized: false } });
      await t.sendMail(mail);
      t.close();
    },
  });
}

const settings = (t: Target, extra: Partial<InboxSettings> = {}): InboxSettings => ({ ...t.imap, folder: 'INBOX', spamFolder: undefined, waitMs: 15_000, noticeWaitMs: 1_500, keepMessage: false, ...extra });
const quick = { pauses: [300, 500, 1_000] };
const asConfig = (t: Target, wait = '15s'): InboxConfig => ({ host: t.imap.host, port: t.imap.port, user: t.imap.user, password: 'x', folder: 'INBOX', tls: t.imap.security !== 'none', wait, delete: true });

/** The notification a form plugin sends, in the shapes mail software produces. */
const SHAPES: Record<string, (token: string) => Record<string, unknown>> = {
  'text and HTML, Greek, whatever encoding nodemailer picks': (token) => ({
    from: 'Το κατάστημά μου <wordpress@shop.test>',
    to: 'info@shop.test',
    replyTo: 'journeyguard-test@example.com',
    subject: 'Νέο μήνυμα από τη φόρμα επικοινωνίας',
    text: `Από: JourneyGuard Test\n\nAutomated test message from JourneyGuard to confirm this form works. Please ignore.\n\nReference: ${token}\n`,
    html: `<table><tr><td>Μήνυμα</td><td>Automated test message from JourneyGuard to confirm this form works. Please ignore.<br><br>Reference: ${token}</td></tr></table>`,
  }),
  'HTML only, forced base64': (token) => ({
    from: 'Shop <wordpress@shop.test>',
    to: 'info@shop.test',
    subject: 'New message',
    html: `<p>Μήνυμα: Automated test message. Reference: <b>${token}</b></p>`,
    textEncoding: 'base64',
  }),
  'HTML only, forced quoted-printable with a long line': (token) => ({
    from: 'Shop <wordpress@shop.test>',
    to: 'info@shop.test',
    subject: 'New message',
    html: `<p>${'Μήνυμα πελάτη από τη φόρμα επικοινωνίας. '.repeat(3)}Reference: ${token}</p>`,
    textEncoding: 'quoted-printable',
  }),
  'code only in a long Greek subject (encoded and folded)': (token) => ({
    from: 'Shop <wordpress@shop.test>',
    to: 'info@shop.test',
    subject: `[Το κατάστημά μου στη Λεμεσό] Νέο μήνυμα από τη φόρμα επικοινωνίας: JourneyGuard automated test ${token}`,
    text: 'Το μήνυμα δεν περιέχει τον κωδικό.\n',
  }),
};

async function withClient<T>(o: ImapOptions, fn: (c: ImapClient) => Promise<T>): Promise<T> {
  const c = await ImapClient.connect(o);
  try {
    return await fn(c);
  } finally {
    await c.logout();
  }
}
const count = (o: ImapOptions, folder = 'INBOX') => withClient(o, async (c) => (await c.open(folder, true)).exists);
const searchCount = (o: ImapOptions, what: string) =>
  withClient(o, async (c) => {
    await c.open('INBOX', true);
    const r = await c.command(`UID SEARCH ${what}`);
    return (/^\* SEARCH\b(.*)$/im.exec(r.untagged.map((l) => l.text).join('\n'))?.[1] ?? '').trim().split(/\s+/).filter(Boolean).length;
  });

const PLAIN = 'text and HTML, Greek, whatever encoding nodemailer picks';
/** UIDs of the messages that arrived since `from`, once there is at least one. */
async function arrived(t: Target, from: number): Promise<number[]> {
  for (let i = 0; i < 50; i++) {
    const uids = await withClient(t.imap, async (c) => {
      await c.open('INBOX', true);
      return c.uidsFrom(from);
    });
    if (uids.length) return uids;
    await new Promise((r) => setTimeout(r, 200));
  }
  return [];
}
/** Another program (a POP3 download, a second monitor) deletes what arrived since `from`. Returns how many. */
async function takeAway(t: Target, from: number): Promise<number> {
  const uids = await arrived(t, from);
  if (uids.length) {
    await withClient(t.imap, async (c) => {
      await c.open('INBOX', false);
      await c.remove(uids);
    });
  }
  return uids.length;
}

/** The result of the "Email delivered" stage for an outcome: passed, warning, failed or not tested. */
function stageResult(outcome: InboxOutcome, config: InboxConfig): string {
  const warnings: string[] = [];
  try {
    reportInbox(outcome, config, { info: {}, warn: (m) => warnings.push(m) });
    return warnings.length ? `warning: ${warnings[0]}` : 'passed';
  } catch (e) {
    return `${e instanceof NotTestedError ? 'not tested' : e instanceof StepError ? 'failed' : 'error'}: ${(e as Error).message}`;
  }
}

for (const t of down ? [] : targets) {
  for (const [shape, build] of Object.entries(SHAPES)) {
    test(`${t.name}: found and deleted (${shape})`, async () => {
      const token = newToken();
      const before = await count(t.imap);
      const base = await inboxBaseline(settings(t));
      setTimeout(() => void t.send(build(token)), 600);
      const out = await waitForMessage(settings(t), base, token, quick);
      assert.equal(stageResult(out, asConfig(t)), 'passed', JSON.stringify(out));
      assert.ok(out.kind === 'delivered' && out.removed === 'yes' && out.removeNote === undefined, JSON.stringify(out));
      assert.equal(await count(t.imap), before, 'the test message is gone and nothing else was touched');
    });
  }

  test(`${t.name}: not found; a customer's message that arrived meanwhile stays, unread`, async () => {
    const before = await count(t.imap);
    const unseenBefore = await searchCount(t.imap, 'UNSEEN');
    const base = await inboxBaseline(settings(t, { waitMs: 3_000 }));
    await t.send(SHAPES['text and HTML, Greek, whatever encoding nodemailer picks']!(newToken()));
    const out = await waitForMessage(settings(t, { waitMs: 3_000 }), base, newToken(), quick);
    assert.match(stageResult(out, asConfig(t, '3s')), /^failed: The form said the message was sent, but it did not reach the mailbox \S+ within 3\.0s\. 1 other new message arrived in that time\.$/);
    assert.equal(await count(t.imap), before + 1);
    assert.equal(await searchCount(t.imap, 'UNSEEN'), unseenBefore + 1, 'reading must not mark the customer message as read');
    assert.equal(await searchCount(t.imap, 'DELETED'), 0);
  });

  test(`${t.name}: another program takes the test message away before it is read: not tested, with the reason`, async () => {
    const token = newToken();
    const base = await inboxBaseline(settings(t, { waitMs: 3_000 }));
    await t.send(SHAPES[PLAIN]!(token));
    assert.equal(await takeAway(t, base.folders[0]!.next), 1);
    const out = await waitForMessage(settings(t, { waitMs: 3_000 }), base, token, quick);
    assert.ok(out.kind === 'missing' && out.vanished === 1 && out.seen === 0, JSON.stringify(out));
    assert.match(stageResult(out, asConfig(t, '3s')), /^not tested: Another program removed new mail from the mailbox \S+ before JourneyGuard could read it/);
  });

  test(`${t.name}: a skipped number followed by a message that is still there proves nothing: the lost test message is "failed"`, async () => {
    const before = await count(t.imap);
    const base = await inboxBaseline(settings(t, { waitMs: 3_000 }));
    await t.send(SHAPES[PLAIN]!(newToken()));
    assert.equal(await takeAway(t, base.folders[0]!.next), 1);
    await t.send(SHAPES[PLAIN]!(newToken()));
    await arrived(t, base.folders[0]!.next);
    const out = await waitForMessage(settings(t, { waitMs: 3_000 }), base, newToken(), quick);
    assert.ok(out.kind === 'missing' && out.vanished === 0 && out.seen === 1, JSON.stringify(out));
    assert.match(stageResult(out, asConfig(t, '3s')), /^failed: .* 1 other new message arrived in that time\.$/);
    assert.equal(await takeAway(t, base.folders[0]!.next), 1);
    assert.equal(await count(t.imap), before);
  });

  test(`${t.name}: only an automatic reply or a copy to the visitor arrives: not delivery; with the notification only the notification is removed`, async () => {
    const before = await count(t.imap);
    const visitor = 'journeyguard-test@example.com';
    const copy = (token: string, headers: Record<string, string> = {}) => ({
      from: 'Shop <no-reply@shop.test>',
      to: visitor,
      // Delivered to the checked mailbox all the same (a catch-all, or an owner who typed in the shop's own address).
      envelope: { from: 'no-reply@shop.test', to: 'info@shop.test' },
      subject: 'We received your message',
      text: `Thank you. You wrote:\n\nReference: ${token}\n`,
      headers,
    });
    let token = newToken();
    let base = await inboxBaseline(settings(t, { waitMs: 3_000 }));
    await t.send(copy(token, { 'Auto-Submitted': 'auto-replied' }));
    let out = await waitForMessage(settings(t, { waitMs: 3_000 }), base, token, { ...quick, visitor });
    assert.match(stageResult(out, asConfig(t, '3s')), /^failed: .* within 3\.0s\. An automatic reply that quotes the test did arrive, but not the notification itself\.$/);
    assert.equal(await takeAway(t, base.folders[0]!.next), 1);

    token = newToken();
    base = await inboxBaseline(settings(t, { waitMs: 3_000 }));
    await t.send(copy(token));
    out = await waitForMessage(settings(t, { waitMs: 3_000 }), base, token, { ...quick, visitor });
    assert.match(stageResult(out, asConfig(t, '3s')), /^not tested: A message with the test code arrived in the mailbox \S+, but it is addressed to journeyguard-test@example\.com/);
    assert.equal(await takeAway(t, base.folders[0]!.next), 1);

    token = newToken();
    base = await inboxBaseline(settings(t));
    await t.send(copy(token));
    setTimeout(() => void t.send(SHAPES[PLAIN]!(token)), 600);
    out = await waitForMessage(settings(t), base, token, { ...quick, visitor });
    assert.equal(stageResult(out, asConfig(t)), 'passed', JSON.stringify(out));
    assert.equal(await count(t.imap), before + 1, 'only the notification is gone: the copy to the visitor stays');
    assert.equal(await takeAway(t, base.folders[0]!.next), 1);
  });

  test(`${t.name}: a failure notice that quotes the test arrives just before the notification or a few seconds after it: passed with a warning, and the notice stays`, async () => {
    const before = await count(t.imap);
    const visitor = 'journeyguard-test@example.com';
    // What a mail server sends back when another recipient of the form's mail refuses it: the report format, the test quoted inside.
    const notice = (token: string, failed: string) => ({
      envelope: { from: '', to: 'info@shop.test' },
      raw: [
        'From: Mail Delivery Subsystem <mailer-daemon@mail.shop.test>', 'To: info@shop.test', 'Subject: Delivery Status Notification (Failure)',
        'MIME-Version: 1.0', 'Content-Type: multipart/report; report-type=delivery-status; boundary="jg-b1"', '',
        '--jg-b1', 'Content-Type: text/plain; charset=UTF-8', '', `Your message to ${failed} could not be delivered: 550 5.7.26 the sender is not authenticated.`, '',
        '--jg-b1', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; mail.shop.test', '', `Final-Recipient: rfc822; ${failed}`, 'Action: failed', 'Status: 5.7.26', '',
        '--jg-b1', 'Content-Type: message/rfc822', '', 'From: Shop <wordpress@shop.test>', `To: info@shop.test, ${failed}`, `Reply-To: ${visitor}`, 'Subject: New message', '', `Reference: ${token}`, '',
        '--jg-b1--', '',
      ].join('\r\n'),
    });
    for (const keepMessage of [false, true]) {
      const token = newToken();
      const base = await inboxBaseline(settings(t, { keepMessage }));
      await t.send(notice(token, 'owner@gmail.test'));
      setTimeout(() => void t.send(SHAPES[PLAIN]!(token)), 600);
      const out = await waitForMessage(settings(t, { keepMessage }), base, token, { ...quick, visitor });
      assert.ok(out.kind === 'delivered' && out.notice === true && out.removed === (keepMessage ? 'kept' : 'yes'), JSON.stringify(out));
      assert.match(stageResult(out, asConfig(t)), /^warning: The test message arrived, but a delivery failure notice that quotes it arrived in the mailbox \S+ too\. Another recipient of the form's mail is probably not receiving it\. The notice was left in the mailbox\.$/);
      assert.equal(await count(t.imap), before + (keepMessage ? 2 : 1), 'the notice is still in the mailbox');
      assert.equal(await searchCount(t.imap, `UID ${base.folders[0]!.next}:* SUBJECT "Delivery Status Notification"`), 1, 'the message that stayed is the notice');
      assert.equal(await takeAway(t, base.folders[0]!.next), keepMessage ? 2 : 1);
    }

    // The usual order: another mail server refuses its copy a few seconds after ours was delivered. The times are the real ones.
    const lateToken = newToken();
    const lateBase = await inboxBaseline(settings(t));
    await t.send(SHAPES[PLAIN]!(lateToken));
    setTimeout(() => void t.send(notice(lateToken, 'owner@gmail.test')), 6_000);
    const t0 = Date.now();
    const lateOut = await waitForMessage(settings(t, { noticeWaitMs: undefined }), lateBase, lateToken, { visitor });
    assert.ok(lateOut.kind === 'delivered' && lateOut.notice === true && lateOut.removed === 'yes' && lateOut.seconds <= 2, JSON.stringify(lateOut));
    assert.ok(Date.now() - t0 > 5_000 && Date.now() - t0 < 16_000, `stopped once the notice was there (${Date.now() - t0} ms)`);
    assert.match(stageResult(lateOut, asConfig(t)), /^warning: The test message arrived, but a delivery failure notice/);
    assert.equal(await searchCount(t.imap, `UID ${lateBase.folders[0]!.next}:* SUBJECT "Delivery Status Notification"`), 1);
    assert.equal(await takeAway(t, lateBase.folders[0]!.next), 1);

    // The notice is about the test's own visitor address (the form's automatic reply bounced): it stays as well, and nothing is said.
    const token = newToken();
    const base = await inboxBaseline(settings(t));
    await t.send(notice(token, visitor));
    setTimeout(() => void t.send(SHAPES[PLAIN]!(token)), 600);
    const out = await waitForMessage(settings(t), base, token, { ...quick, visitor });
    assert.equal(stageResult(out, asConfig(t)), 'passed', JSON.stringify(out));
    assert.equal(await count(t.imap), before + 1);
    assert.equal(await takeAway(t, base.folders[0]!.next), 1);

    // An ordinary notification sent with an empty envelope sender is the notification, not a failure notice.
    const plainToken = newToken();
    const plainBase = await inboxBaseline(settings(t));
    await t.send({ ...SHAPES[PLAIN]!(plainToken), from: 'Shop <info@shop.test>', envelope: { from: '', to: 'info@shop.test' } });
    const plainOut = await waitForMessage(settings(t), plainBase, plainToken, { ...quick, visitor });
    assert.equal(stageResult(plainOut, asConfig(t)), 'passed', JSON.stringify(plainOut));
    assert.equal(await count(t.imap), before, 'the test message is gone and nothing else was touched');
  });

  test(`${t.name}: a notification without the code but with the visitor address: not tested, and it stays`, async () => {
    const before = await count(t.imap);
    const visitor = 'journeyguard-test@example.com';
    const base = await inboxBaseline(settings(t, { waitMs: 3_000 }));
    await t.send({ from: 'Shop <wordpress@shop.test>', to: 'info@shop.test', replyTo: visitor, subject: 'New message from the website', text: 'Somebody wrote through the contact form.\n' });
    const out = await waitForMessage(settings(t, { waitMs: 3_000 }), base, newToken(), { ...quick, visitor });
    assert.match(stageResult(out, asConfig(t, '3s')), /^not tested: A new message that mentions the test's visitor address journeyguard-test@example\.com arrived .* does not contain the test code/);
    assert.equal(await count(t.imap), before + 1);
    assert.equal(await takeAway(t, base.folders[0]!.next), 1);
  });

  test(`${t.name}: the site sends from a postmaster@ address: the notification counts, and a real failure notice still does not`, async () => {
    const before = await count(t.imap);
    const visitor = 'journeyguard-test@example.com';
    const fromPostmaster = (token: string) => ({ ...SHAPES[PLAIN]!(token), from: 'Shop <postmaster@shop.test>', envelope: { from: 'postmaster@shop.test', to: 'info@shop.test' } });
    let token = newToken();
    let base = await inboxBaseline(settings(t));
    await t.send(fromPostmaster(token));
    let out = await waitForMessage(settings(t), base, token, { ...quick, visitor });
    assert.equal(stageResult(out, asConfig(t)), 'passed', JSON.stringify(out));
    assert.equal(await count(t.imap), before, 'the test message is gone and nothing else was touched');

    // A failure notice from a postmaster address, in the report format, with the test quoted inside.
    token = newToken();
    base = await inboxBaseline(settings(t, { waitMs: 3_000 }));
    await t.send({
      from: 'Postmaster <postmaster@mail.shop.test>',
      to: 'info@shop.test',
      envelope: { from: 'bounces@mail.shop.test', to: 'info@shop.test' },
      subject: 'Undeliverable: New message',
      headers: { 'X-Failed-Recipients': 'owner@elsewhere.test' },
      text: `Delivery has failed to these recipients: owner@elsewhere.test\n\n----- Original message -----\nReference: ${token}\n`,
    });
    out = await waitForMessage(settings(t, { waitMs: 3_000 }), base, token, { ...quick, visitor });
    assert.match(stageResult(out, asConfig(t, '3s')), /^failed: .* within 3\.0s\. A delivery failure notice that mentions the test did arrive\.$/);
    assert.equal(await takeAway(t, base.folders[0]!.next), 1);
  });

  test(`${t.name}: another test's notification (a different code, the same visitor address) arrives while this run's message is lost: failed`, async () => {
    const before = await count(t.imap);
    const visitor = 'journeyguard-test@example.com';
    const base = await inboxBaseline(settings(t, { waitMs: 3_000 }));
    await t.send(SHAPES[PLAIN]!(newToken()));
    await t.send(SHAPES['HTML only, forced base64']!(newToken()));
    const out = await waitForMessage(settings(t, { waitMs: 3_000 }), base, newToken(), { ...quick, visitor });
    assert.match(stageResult(out, asConfig(t, '3s')), /^failed: The form said the message was sent, but it did not reach the mailbox \S+ within 3\.0s\. 2 other new messages arrived in that time\.$/);
    assert.equal(await count(t.imap), before + 2, "the other tests' messages stay");
    assert.equal(await takeAway(t, base.folders[0]!.next), 2);
  });

  test(`${t.name}: found only in the junk folder`, async () => {
    await withClient(t.imap, async (c) => void (await c.command('CREATE "Junk"')));
    const token = newToken();
    const base = await inboxBaseline(settings(t));
    assert.deepEqual(base.folders.map((f) => [f.name, f.spam]), [['INBOX', false], ['Junk', true]]);
    // A spam filter files the message on the server; over IMAP that is an APPEND into the junk folder.
    const raw = Buffer.from(`From: Shop <wordpress@shop.test>\r\nTo: info@shop.test\r\nSubject: New message\r\nX-Spam-Flag: YES\r\n\r\nReference: ${token}\r\n`);
    await withClient(t.imap, async (c) => assert.equal((await c.command(`APPEND "Junk" {${raw.length}}`, raw)).status, 'OK'));
    const out = await waitForMessage(settings(t), base, token, quick);
    assert.match(stageResult(out, asConfig(t)), /^warning: The test message arrived in the spam folder "Junk" of \S+, not in "INBOX"\./);
    assert.equal(await count(t.imap, 'Junk'), 0, 'deleted from the junk folder');
  });

  test(`${t.name}: wrong password`, async () => {
    await assert.rejects(inboxBaseline(settings({ ...t, imap: { ...t.imap, password: 'wrong-password-1' } })), (e: unknown) => {
      assert.ok(e instanceof ImapError);
      assert.equal(e.kind, 'login');
      assert.match(e.message, t.wrongPassword);
      assert.ok(!e.message.includes('wrong-password-1'));
      return true;
    });
  });
}

for (const t of targets) {
  test(`${t.name}: server down${down ? ' (really stopped)' : ' (a port where nothing listens)'}`, async () => {
    const imap = down ? t.imap : { ...t.imap, port: 3999 };
    await assert.rejects(inboxBaseline(settings({ ...t, imap })), (e: unknown) => {
      assert.ok(e instanceof ImapError, String(e));
      assert.ok(['unreachable', 'timeout', 'tls'].includes(e.kind), `${e.kind}: ${e.message}`);
      return true;
    });
  });
}

// ---- the whole journey: browser -> demo shop's form -> nodemailer -> GreenMail -> IMAP ----

const greenmail = targets.find((t) => t.name === 'GreenMail');
let shop: DemoShop | undefined;
let dataDir = '';
before(async () => {
  if (!greenmail) return;
  shop = await startDemoShop();
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'jg-live-'));
});
after(async () => {
  await shop?.close();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

async function journey(fate: 'inbox' | 'lost', password = 'gm-secret'): Promise<RunResult> {
  const t = greenmail!;
  // The demo shop hands its notification to a real SMTP server.
  shop!.setMail({ deliver: (_folder, raw) => void t.send({ envelope: { from: 'wordpress@shop.test', to: 'info@shop.test' }, raw }) }, fate);
  const config = normalizeConfig(
    {
      settings: { dataDir, timeout: '8s' },
      sites: [{ name: 'Live', url: shop!.url, journeys: [{ preset: 'contact-form', options: { path: '/contact/' }, inbox: { host: t.imap.host, port: t.imap.port, user: t.imap.user, password: '${JG_LIVE_PASSWORD}', tls: false, wait: '6s' } }] }],
    },
    { JG_LIVE_PASSWORD: password },
  );
  const [run] = await new Engine(config, resolveSites(config), {}, { save: true, alert: false }).runAll();
  return run!;
}
const lastStatus = (run: RunResult) => run.stages.at(-1)!.status;

test('GreenMail, whole journey: found', { skip: !greenmail || down }, async () => {
  const before = await count(greenmail!.imap);
  const run = await journey('inbox');
  assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
  assert.equal(lastStatus(run), 'passed');
  assert.equal(await count(greenmail!.imap), before);
});

test('GreenMail, whole journey: not found', { skip: !greenmail || down }, async () => {
  const run = await journey('lost');
  assert.equal(run.status, 'failed');
  assert.equal(run.failedStage, 'Email delivered');
  assert.equal(run.hints[0]!.id, 'inbox-missing');
});

test('GreenMail, whole journey: wrong password', { skip: !greenmail || down }, async () => {
  const run = await journey('inbox', 'wrong-password-1');
  assert.equal(lastStatus(run), 'not_tested');
  assert.equal(run.failedStage, undefined);
  assert.ok(!JSON.stringify(run).includes('wrong-password-1'));
});

test('GreenMail, whole journey: server really stopped', { skip: !greenmail || !down }, async () => {
  const run = await journey('lost');
  assert.equal(lastStatus(run), 'not_tested');
  assert.equal(run.failedStage, undefined);
  assert.match(run.stages.at(-1)!.reason!, /could not be checked: /);
});

test('live mail servers configured', { skip: targets.length > 0 }, () => {
  // Nothing to do: set JG_LIVE_GREENMAIL / JG_LIVE_DOVECOT to run the live tests.
});
