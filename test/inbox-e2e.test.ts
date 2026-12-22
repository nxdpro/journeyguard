// Inbox verification from end to end: the demo shop's contact form sends its email into a scripted mailbox.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig as readConfig } from '../src/config.js';
import { resolveSites } from '../src/resolve.js';
import { Engine } from '../src/engine.js';
import { localizeError } from '../src/i18n.js';
import { startDemoShop, type DemoMailbox, type DemoShop, type MailFate } from '../src/demo/shop.js';
import type { Language, RunResult } from '../src/types.js';
import { FakeImap } from './helpers/fake-imap.js';

/** The configuration as it is read from a file, with the time spent looking for a delivery failure notice shortened. */
const normalizeConfig: typeof readConfig = (...args) => {
  const config = readConfig(...args);
  for (const site of config.sites) for (const j of site.journeys) if (j.inbox) j.inbox.noticeWaitMs = 300;
  return config;
};

const USER = 'info@aegean-coffee.test';
const PASSWORD = 'demo-app-password';
let shop: DemoShop;
let mailbox: FakeImap;
let dataDir: string;

before(async () => {
  shop = await startDemoShop();
  mailbox = new FakeImap({ users: { [USER]: PASSWORD }, capabilities: ['UIDPLUS'] });
  mailbox.addFolder('Junk', ['\\Junk']);
  await mailbox.listen();
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'jg-inbox-'));
});

after(async () => {
  await shop.close();
  await mailbox.close();
  await rm(dataDir, { recursive: true, force: true });
});

beforeEach(() => {
  for (const f of mailbox.folders.values()) f.messages = [];
  mailbox.log.length = 0;
});

interface Scenario {
  fate?: MailFate;
  lang?: Language;
  inbox?: Record<string, unknown>;
  options?: Record<string, unknown>;
  password?: string;
  /** Where the shop's mail goes instead of straight into the mailbox. */
  mail?: DemoMailbox;
  /** Alerts go to this webhook; the state is kept in this folder. */
  alerts?: { url: string; dataDir: string };
}

async function check({ fate = 'inbox', lang = 'en', inbox = {}, options = {}, password = PASSWORD, mail = mailbox, alerts }: Scenario = {}): Promise<RunResult> {
  shop.setMode('none');
  shop.setMail(mail, fate, 1_200);
  const config = normalizeConfig(
    {
      settings: { dataDir: alerts?.dataDir ?? dataDir, timeout: '4s', language: lang },
      ...(alerts ? { alerts: [{ type: 'webhook', url: alerts.url }] } : {}),
      sites: [
        {
          name: 'Demo',
          url: shop.url,
          journeys: [
            {
              preset: 'contact-form',
              options: { path: '/contact/', ...options },
              inbox: { host: '127.0.0.1', port: mailbox.port, user: USER, password: '${JG_TEST_INBOX_PASSWORD}', tls: false, wait: '4s', ...inbox },
            },
          ],
        },
      ],
    },
    { JG_TEST_INBOX_PASSWORD: password },
  );
  const engine = new Engine(config, resolveSites(config), {}, { save: true, alert: !!alerts });
  const [run] = await engine.runAll();
  return run!;
}

const statuses = (run: RunResult) => run.stages.map((s) => s.status);
const last = (run: RunResult) => run.stages.at(-1)!;
const inboxMessages = (folder = 'INBOX') => mailbox.folders.get(folder)!.messages;
const customerMail = 'From: A customer <customer@example.org>\nTo: info@aegean-coffee.test\nSubject: Wholesale prices\n\nHello, do you sell to cafes?\n';

describe('contact form with inbox verification', () => {
  test('the message arrives: the stage passes, the test message is deleted, a customer message is left unread', async () => {
    mailbox.deliver('INBOX', customerMail);
    const sent = shop.contactMessages();
    const run = await check();
    assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
    assert.deepEqual(statuses(run), ['passed', 'passed', 'passed']);
    assert.equal(last(run).name, 'Email delivered');
    assert.match(String(run.info.emailArrivedAfter), /^\d+s$/);
    assert.equal(shop.contactMessages(), sent + 1, 'exactly one submission');
    assert.equal(inboxMessages().length, 1, 'only the test message was deleted');
    assert.equal(inboxMessages()[0]!.flags.size, 0, 'the customer message was not marked as read or deleted');
    // The customer message arrived before the run: it is never even fetched.
    assert.equal(mailbox.log.filter((c) => /^UID FETCH/.test(c)).length, 1);
    assert.deepEqual(mailbox.log.filter((c) => /^(UID STORE|UID EXPUNGE|EXPUNGE)/.test(c)), ['UID STORE 2 +FLAGS.SILENT (\\Deleted)', 'UID EXPUNGE 2']);
    assert.ok(!mailbox.log.join('\n').includes(PASSWORD) || mailbox.log.filter((c) => c.includes(PASSWORD)).every((c) => /^LOGIN /.test(c)));
  });

  test('the message arrives late, within the wait: passes', async () => {
    const run = await check({ fate: 'late' });
    assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
    assert.equal(inboxMessages().length, 0);
  });

  test('delete: false leaves the test message where it is and opens nothing for writing', async () => {
    const run = await check({ inbox: { delete: false }, options: { fields: { 'input[name="your-name"]': 'Robot {token}' } } });
    assert.equal(run.status, 'passed');
    assert.equal(inboxMessages().length, 1);
    const raw = inboxMessages()[0]!.raw.toString('latin1');
    assert.match(raw, /Content-Transfer-Encoding: quoted-printable/);
    // The same code is in the message, in the subject, and wherever {token} was written in "fields".
    const body = raw.replace(/=\r\n/g, '');
    const code = /Reference: (JG[2-9A-Z]{10})/.exec(body)?.[1];
    assert.ok(code, body);
    assert.ok(body.includes(`Robot ${code}`), body);
    assert.ok(Buffer.from(/Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(raw)![1]!, 'base64').toString('utf8').endsWith(`JourneyGuard automated test ${code}`));
    assert.ok(!mailbox.log.some((c) => /^(SELECT|UID STORE|UID EXPUNGE|EXPUNGE|UID MOVE)/.test(c)), mailbox.log.join('\n'));
  });

  test('the owner\'s own message and subject text ("fields") do not push the code out of the form', async () => {
    const sent = shop.contactMessages();
    const fields = { '[name="your-message"]': 'Hello, this is my own test text', '[name="your-subject"]': 'Monitor test' };
    const run = await check({ inbox: { delete: false }, options: { fields } });
    assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
    assert.deepEqual(statuses(run), ['passed', 'passed', 'passed']);
    assert.equal(shop.contactMessages(), sent + 1);
    const raw = inboxMessages()[0]!.raw.toString('latin1');
    // The owner's words are sent as written; the code follows the message text.
    assert.match(raw.replace(/=\r\n/g, ''), /Hello, this is my own test text<br><br>Reference: JG[2-9A-Z]{10}</);
    assert.equal(Buffer.from(/Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(raw)![1]!, 'base64').toString('utf8'), '[Aegean Coffee Co.] Monitor test');
  });

  test('only the subject is replaced: the code is still in the message, which is left as it is', async () => {
    const run = await check({ inbox: { delete: false }, options: { fields: { '[name="your-subject"]': 'Monitor test' } } });
    assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
    const raw = inboxMessages()[0]!.raw.toString('latin1').replace(/=\r\n/g, '');
    assert.equal(raw.match(/Reference: JG/g)?.length, 1);
  });

  test('the notification arrives without the message and subject text: "not tested" with what to change, no failure', async () => {
    const run = await check({ fate: 'bare', inbox: { wait: '2s' } });
    assert.deepEqual(statuses(run), ['passed', 'passed', 'not_tested']);
    assert.equal(run.status, 'warning');
    assert.equal(run.failedStage, undefined);
    assert.equal(run.inconclusive, true);
    assert.match(last(run).reason!, /^A new message that mentions the test's visitor address journeyguard-test@example\.com arrived in the mailbox info@aegean-coffee\.test, but it does not contain the test code/);
    assert.deepEqual(run.hints.map((h) => h.id), ['inbox-unsure']);
    assert.equal(inboxMessages().length, 1, 'a message that is not certainly ours is never deleted');
    const el = await check({ fate: 'bare', lang: 'el', inbox: { wait: '1s' } });
    assert.match(localizeError(last(el).reason!, 'el'), /^Στο γραμματοκιβώτιο info@aegean-coffee\.test έφτασε νέο μήνυμα .* δεν περιέχει τον δοκιμαστικό κωδικό/);
    assert.equal(el.hints[0]!.title, 'Έφτασε μήνυμα, αλλά ίσως δεν είναι η ειδοποίηση');
  });

  test('only the form\'s reply to the visitor reaches the mailbox: that is not delivery', async () => {
    const run = await check({ fate: 'reply-only', inbox: { wait: '2s' } });
    assert.deepEqual(statuses(run), ['passed', 'passed', 'not_tested']);
    assert.match(last(run).reason!, /^A message with the test code arrived in the mailbox info@aegean-coffee\.test, but it is addressed to journeyguard-test@example\.com, the visitor address the test typed into the form/);
    assert.deepEqual(run.hints.map((h) => h.id), ['inbox-unsure']);
    const es = await check({ fate: 'reply-only', lang: 'es', inbox: { wait: '1s' } });
    assert.match(localizeError(last(es).reason!, 'es'), /^Un mensaje con el código de prueba llegó al buzón info@aegean-coffee\.test, pero va dirigido a journeyguard-test@example\.com/);
    assert.equal(es.hints[0]!.title, 'Llegó un mensaje, pero puede no ser la notificación');
  });

  test('the message lands in the junk folder: a warning with a hint, never a failure', async () => {
    const run = await check({ fate: 'junk' });
    assert.equal(run.status, 'warning');
    assert.deepEqual(statuses(run), ['passed', 'passed', 'warning']);
    assert.match(last(run).reason!, /arrived in the spam folder "Junk" of info@aegean-coffee\.test, not in "INBOX"/);
    assert.deepEqual(run.hints.map((h) => h.id), ['inbox-junk']);
    assert.ok(!run.inconclusive);
    assert.equal(inboxMessages('Junk').length, 0, 'the test message is deleted from the junk folder too');
  });

  test('the message arrives and a delivery failure notice that quotes it arrives too: a warning with its own hint, and the notice stays', async () => {
    // A second recipient of the form refuses the mail: its server's notice comes back to the checked mailbox.
    const withNotice: DemoMailbox = {
      deliver: (folder, raw) => {
        mailbox.deliver('INBOX', `Return-Path: <>\nFrom: Mail Delivery Subsystem <mailer-daemon@mail.aegean-coffee.test>\nTo: ${USER}\nSubject: Delivery Status Notification (Failure)\nContent-Type: multipart/report; report-type=delivery-status; boundary="b1"\n\n--b1\nContent-Type: message/delivery-status\n\nFinal-Recipient: rfc822; owner@gmail.test\nAction: failed\n\n--b1\nContent-Type: message/rfc822\n\n${raw}\n--b1--\n`);
        return mailbox.deliver(folder, raw);
      },
    };
    const run = await check({ mail: withNotice });
    assert.equal(run.status, 'warning');
    assert.deepEqual(statuses(run), ['passed', 'passed', 'warning']);
    assert.match(last(run).reason!, /^The test message arrived, but a delivery failure notice that quotes it arrived in the mailbox info@aegean-coffee\.test too\. Another recipient of the form's mail is probably not receiving it\. The notice was left in the mailbox\.$/);
    assert.deepEqual(run.hints.map((h) => h.id), ['inbox-notice']);
    assert.ok(!run.inconclusive);
    const left = inboxMessages('INBOX');
    assert.equal(left.length, 1, 'only the test message is deleted');
    assert.match(left[0]!.raw.toString(), /^Return-Path: <>\r\nFrom: Mail Delivery Subsystem/);
    const el = await check({ mail: withNotice, lang: 'el' });
    assert.match(localizeError(last(el).reason!, 'el'), /^Το δοκιμαστικό μήνυμα έφτασε, αλλά στο γραμματοκιβώτιο info@aegean-coffee\.test έφτασε και μια ειδοποίηση αποτυχίας παράδοσης/);
    assert.equal(el.hints[0]!.title, 'Ένας παραλήπτης των email της φόρμας πιθανότατα δεν τα λαμβάνει');
    const es = await check({ mail: withNotice, lang: 'es' });
    assert.equal(es.hints[0]!.title, 'Es probable que un destinatario del correo del formulario no lo reciba');
  });

  test('the form says "sent" but nothing arrives: the stage and the journey fail, with what to look at', async () => {
    mailbox.deliver('INBOX', customerMail);
    const sent = shop.contactMessages();
    const run = await check({ fate: 'lost' });
    assert.equal(run.status, 'failed');
    assert.deepEqual(statuses(run), ['passed', 'passed', 'failed']);
    assert.equal(run.failedStage, 'Email delivered');
    assert.match(last(run).error!, /^The form said the message was sent, but it did not reach the mailbox info@aegean-coffee\.test within 4\.0s\.$/);
    assert.equal(run.hints[0]!.id, 'inbox-missing');
    assert.match(run.hints[0]!.detail, /mail settings of the site .* spam filtering.* make sure it contains the message or the subject text/);
    assert.equal(run.attempts, 1);
    assert.equal(shop.contactMessages(), sent + 1, 'a missing message never causes a second submission');
    assert.equal(inboxMessages().length, 1, 'nothing else was touched');
  });

  test('wrong mailbox password: "not tested" with the reason; the form test itself still counts', async () => {
    const sent = shop.contactMessages();
    const run = await check({ password: 'not-the-password' });
    assert.deepEqual(statuses(run), ['passed', 'passed', 'not_tested']);
    assert.equal(run.status, 'warning');
    assert.equal(run.failedStage, undefined);
    assert.equal(run.inconclusive, true);
    assert.match(last(run).reason!, /^The mailbox info@aegean-coffee\.test could not be checked: 127\.0\.0\.1 refused the user name or password: \[AUTHENTICATIONFAILED\] Authentication failed\. This is a problem with the monitor's mailbox settings, not with the website\.$/);
    assert.ok(!JSON.stringify(run).includes('not-the-password'));
    assert.deepEqual(run.hints.map((h) => h.id), ['inbox-setup']);
    assert.equal(shop.contactMessages(), sent + 1);
    assert.equal(mailbox.log.filter((c) => /^LOGIN/.test(c)).length, 1, 'a refused password is not tried again');
  });

  test('mail server down: "not tested", never a failure of the site', async () => {
    const down = new FakeImap();
    const port = await down.listen();
    await down.close();
    const run = await check({ inbox: { port } });
    assert.deepEqual(statuses(run), ['passed', 'passed', 'not_tested']);
    assert.match(last(run).reason!, new RegExp(`could not be checked: 127\\.0\\.0\\.1 refused the connection on port ${port}\\.`));
    assert.equal(run.status, 'warning');
    assert.deepEqual(run.hints.map((h) => h.id), ['inbox-setup']);
  });

  test('an alert about a lost message stays open while the mailbox cannot be reached, and closes with the sentence about the spam folder', async () => {
    const received: { event: string; failedStage?: string; text?: string }[] = [];
    const hook = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(JSON.parse(body));
        res.end('ok');
      });
    });
    await new Promise<void>((r) => hook.listen(0, '127.0.0.1', r));
    const alerts = { url: `http://127.0.0.1:${(hook.address() as AddressInfo).port}/hook`, dataDir: await mkdtemp(path.join(os.tmpdir(), 'jg-inbox-alert-')) };
    const events = () => received.map((r) => r.event);
    try {
      const lost = await check({ alerts, fate: 'lost', inbox: { wait: '1s' } });
      assert.deepEqual([lost.status, lost.failedStage], ['failed', 'Email delivered']);
      assert.deepEqual(events(), ['failure']);
      assert.equal(received[0]!.failedStage, 'Email delivered');

      const dead = new FakeImap();
      await dead.listen();
      await dead.close();
      const unreachable = await check({ alerts, inbox: { port: dead.port } });
      assert.deepEqual(statuses(unreachable), ['passed', 'passed', 'not_tested']);
      assert.deepEqual(events(), ['failure'], 'nothing is known about the mail yet: the alert stays open');

      const spam = await check({ alerts, fate: 'junk' });
      assert.deepEqual(statuses(spam), ['passed', 'passed', 'warning']);
      assert.deepEqual(events(), ['failure', 'recovery']);
      assert.match(received[1]!.text!, /is working again/);
      assert.match(received[1]!.text!, /The test message arrived in the spam folder "Junk" of info@aegean-coffee\.test/);

      await check({ alerts });
      assert.deepEqual(events(), ['failure', 'recovery'], 'closed once');
    } finally {
      await new Promise((r) => hook.close(r));
      await rm(alerts.dataDir, { recursive: true, force: true });
    }
  });

  test('submit: false never touches the mailbox', async () => {
    const sent = shop.contactMessages();
    const run = await check({ options: { submit: false } });
    assert.equal(run.status, 'passed');
    assert.match(last(run).reason!, /submit: false/);
    assert.equal(mailbox.log.length, 0);
    assert.equal(shop.contactMessages(), sent);
  });

  test('a form that fails to send never reaches the mailbox step, and no connection is left waiting', async () => {
    shop.setMail(mailbox, 'inbox');
    const config = normalizeConfig(
      { settings: { dataDir, timeout: '4s' }, sites: [{ name: 'Demo', url: shop.url, journeys: [{ preset: 'contact-form', options: { path: '/contact/' }, inbox: { host: '127.0.0.1', port: mailbox.port, user: USER, password: '${P}', tls: false, wait: '4s' } }] }] },
      { P: PASSWORD },
    );
    shop.setMode('contact');
    const [run] = await new Engine(config, resolveSites(config), {}, { save: true, alert: false }).runAll();
    shop.setMode('none');
    assert.equal(run!.failedStage, 'Submit form');
    assert.equal(last(run!).status, 'not_tested');
    assert.ok(!mailbox.log.some((c) => /^(EXAMINE|SELECT|UID)/.test(c)), 'only the look before sending happened');
  });

  test('Greek and Spanish: stage name, error and hint are in the reader\'s language', async () => {
    const el = await check({ fate: 'lost', lang: 'el', inbox: { wait: '1s' } });
    assert.equal(el.failedStage, 'Παράδοση email');
    assert.match(localizeError(last(el).error!, 'el'), /^Η φόρμα είπε ότι το μήνυμα στάλθηκε, αλλά δεν έφτασε στο γραμματοκιβώτιο info@aegean-coffee\.test μέσα σε 1\.0s\.$/);
    assert.equal(el.hints[0]!.title, 'Η φόρμα λέει «στάλθηκε», αλλά το μήνυμα δεν φτάνει ποτέ');
    const es = await check({ fate: 'junk', lang: 'es' });
    assert.equal(last(es).name, 'Correo entregado');
    assert.match(localizeError(last(es).reason!, 'es'), /^El mensaje de prueba llegó a la carpeta de spam «Junk» de info@aegean-coffee\.test y no a «INBOX»\./);
    assert.equal(es.hints[0]!.title, 'Los mensajes del formulario acaban en spam');
  });
});

/**
 * Forms the demo shop does not have: a message box with a length limit, and no text box at all.
 * The "site" is a few lines of HTML; what it receives goes into the scripted mailbox as its notification.
 */
describe('forms that leave little or no room for the code', () => {
  let site: http.Server;
  let variant: 'short' | 'none' = 'short';
  const posted: Record<string, string>[] = [];

  before(async () => {
    site = http.createServer((req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      if (req.method !== 'POST') {
        const box = variant === 'short' ? '<label>Message <textarea name="msg" maxlength="90" required></textarea></label>' : '';
        res.end(`<!doctype html><html lang="en"><head><title>Contact</title></head><body><main><h1>Contact us</h1><form method="post" action="/send">
<label>Name <input name="your-name" required></label><label>Email <input type="email" name="your-email" required></label><label>Phone <input type="tel" name="phone"></label>${box}
<button type="submit">Send</button></form></main></body></html>`);
        return;
      }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const fields = Object.fromEntries(new URLSearchParams(body));
        posted.push(fields);
        mailbox.deliver('INBOX', `From: Site <wordpress@aegean-coffee.test>\nTo: ${USER}\nReply-To: ${fields['your-email']}\nSubject: New message\n\n${fields.msg ?? ''}\nPhone: ${fields.phone ?? ''}\n`);
        res.end('<html><body><h1>Thank you</h1><p>Thank you, your message has been sent.</p></body></html>');
      });
    });
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  });
  after(() => new Promise((r) => site.close(r)));
  beforeEach(() => {
    posted.length = 0;
  });

  async function checkSite(options: Record<string, unknown> = {}): Promise<RunResult> {
    const config = normalizeConfig(
      {
        settings: { dataDir, timeout: '4s', language: 'en' },
        sites: [
          {
            name: 'Small form',
            url: `http://127.0.0.1:${(site.address() as AddressInfo).port}`,
            journeys: [{ preset: 'contact-form', options: { path: '/', ...options }, inbox: { host: '127.0.0.1', port: mailbox.port, user: USER, password: '${JG_TEST_INBOX_PASSWORD}', tls: false, wait: '4s' } }],
          },
        ],
      },
      { JG_TEST_INBOX_PASSWORD: PASSWORD },
    );
    const [run] = await new Engine(config, resolveSites(config), {}, { save: false, alert: false }).runAll();
    return run!;
  }

  test('a message box with a length limit: the text is shortened, the code arrives whole, the stage passes', async () => {
    variant = 'short';
    const run = await checkSite();
    assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
    assert.equal(posted.length, 1);
    assert.match(posted[0]!.msg!, /^Automated test message from JourneyGuard[^]*\r?\n\r?\nReference: JG[2-9B-Z]{10}$/);
    assert.ok(posted[0]!.msg!.length <= 90);
    assert.equal(inboxMessages().length, 0, 'the test message was found and deleted');
  });

  test("the owner's own long message in a box with a length limit still carries the code", async () => {
    variant = 'short';
    const run = await checkSite({ fields: { 'textarea[name="msg"]': 'Δοκιμαστικό μήνυμα από τον ιδιοκτήτη. '.repeat(4) } });
    assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
    assert.match(posted[0]!.msg!, /^Δοκιμαστικό μήνυμα από τον ιδιοκτήτη\.[^]*Reference: JG[2-9B-Z]{10}$/);
  });

  test('no field can carry the code: "not tested" with the hint that fits, the form is sent once and the mailbox is never opened', async () => {
    variant = 'none';
    const run = await checkSite();
    assert.deepEqual(statuses(run), ['passed', 'passed', 'not_tested']);
    assert.equal(run.status, 'warning');
    assert.equal(run.inconclusive, true);
    assert.match(last(run).reason!, /^No field of the form carries the test code \(the form has no message or subject field, the "fields" option replaced their text, or the field is too short for the code\)/);
    assert.deepEqual(run.hints.map((h) => h.id), ['inbox-code']);
    assert.equal(posted.length, 1);
    assert.equal(mailbox.log.length, 0, 'no sign-in without a code to look for');
    // {token} in a field of the owner's choice makes it testable.
    const again = await checkSite({ fields: { '[name="phone"]': '2100000000 {token}' } });
    assert.equal(again.status, 'passed', JSON.stringify(again.stages, null, 2));
  });
});
