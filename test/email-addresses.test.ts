import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { parse } from 'yaml';
import { normalizeConfig } from '../src/config.js';
import { readAddresses } from '../src/alerts/addresses.js';
import { dispatch } from '../src/alerts/index.js';
import { buildMessage } from '../src/alerts/message.js';
import type { RunResult } from '../src/types.js';

interface Mail {
  from: string;
  to: string[];
  /** The lines of the message up to the first empty one. */
  headers: string;
}

/** A mail server that takes every message and remembers who it was from and who it was for. */
async function mailServer(): Promise<{ smtp: string; mails: Mail[]; close: () => void }> {
  const mails: Mail[] = [];
  const server = net.createServer((socket) => {
    const say = (line: string) => socket.write(`${line}\r\n`);
    let heard = '';
    let body = false;
    let mail: Mail = { from: '', to: [], headers: '' };
    socket.on('error', () => undefined);
    say('220 mail');
    socket.on('data', (data) => {
      heard += data.toString();
      for (;;) {
        const end = heard.indexOf(body ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const line = heard.slice(0, end);
        heard = heard.slice(end + (body ? 5 : 2));
        const address = /<(.*)>/.exec(line)?.[1] ?? '';
        if (body) {
          mails.push({ ...mail, headers: line.split('\r\n\r\n')[0]! });
          mail = { from: '', to: [], headers: '' };
          body = false;
          say('250 taken');
        } else if (/^MAIL FROM:/i.test(line)) {
          mail.from = address;
          say('250 ok');
        } else if (/^RCPT TO:/i.test(line)) {
          mail.to.push(address);
          say('250 ok');
        } else if (/^DATA$/i.test(line)) {
          body = true;
          say('354 go on');
        } else if (/^QUIT$/i.test(line)) {
          say('221 bye');
          socket.end();
        } else say('250 mail');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { smtp: `smtp://127.0.0.1:${(server.address() as net.AddressInfo).port}`, mails, close: () => server.close() };
}

const run = { siteName: 'A', siteUrl: 'https://a.example', journeyName: 'J', stages: [], hints: [], info: {}, startedAt: new Date().toISOString() } as unknown as RunResult;
const msg = buildMessage(run, 'test', 'en');
const header = (mail: Mail, name: string) => new RegExp(`^${name}: (.*(?:\\r\\n[ \\t].*)*)`, 'm').exec(mail.headers)?.[1]?.replace(/\r\n[ \t]+/g, ' ');

/** Sends one message through an email channel with these settings, and says what the mail server got. */
async function sent(email: { from?: string; to: string | string[] }): Promise<{ ok: boolean; error?: string; mail?: Mail }> {
  const server = await mailServer();
  try {
    const [result] = await dispatch([{ type: 'email', smtp: server.smtp, from: 'monitor@a.example', ...email }], msg, 1);
    return { ok: result!.ok, error: result!.error, mail: server.mails[0] };
  } finally {
    server.close();
  }
}

const site = { name: 'A', url: 'https://a.example', journeys: [{ preset: 'website' }] };
const load = (email: object, env: NodeJS.ProcessEnv = {}) =>
  normalizeConfig({ alerts: [{ type: 'email', smtp: 'smtp://mail.example', from: 'monitor@a.example', to: 'owner@a.example', ...email }], sites: [site] }, env);
const warnings = (email: object, env?: NodeJS.ProcessEnv) => load(email, env).warnings ?? [];

describe('an email address that is not written quite right', () => {
  test('two addresses on two lines of the file, without a dash or a comma, are one line with a space', () => {
    assert.deepEqual(parse('to:\n  owner@a.example\n  second@a.example\n'), { to: 'owner@a.example second@a.example' });
  });

  test('every address in such an entry is found; what is written right stays as it is', () => {
    const found = (value: unknown) => readAddresses(value).mailboxes.map((box) => (box.name ? `${box.name} <${box.address}>` : box.address));
    const unread = (value: unknown) => readAddresses(value).unread;
    for (const [value, boxes] of [
      ['owner@a.example', ['owner@a.example']],
      ['Owner <owner@a.example>, second@a.example', ['Owner <owner@a.example>', 'second@a.example']],
      [['owner@a.example', '"Doe, John" <john@a.example>'], ['owner@a.example', 'Doe, John <john@a.example>']],
      ['Γιώργος <owner@a.example>; second@a.example', ['Γιώργος <owner@a.example>', 'second@a.example']],
      [['owner@a.example', '', null, undefined], ['owner@a.example']],
    ] as [unknown, string[]][]) {
      assert.deepEqual(found(value), boxes, String(value));
      assert.deepEqual(unread(value), [], String(value));
    }
    for (const [value, boxes, entries] of [
      ['owner@a.example second@a.example', ['owner@a.example', 'second@a.example'], [['owner@a.example second@a.example', 2]]],
      ['owner@a.example\nsecond@a.example', ['owner@a.example', 'second@a.example'], [['owner@a.example second@a.example', 2]]],
      ['Owner <owner@a.example> shop', ['owner@a.example'], [['Owner <owner@a.example> shop', 1]]],
      ['"owner@a.example"', ['owner@a.example'], [['"owner@a.example"', 1]]],
      [['Boss <boss@a.example>', 'owner@a.example second@a.example'], ['Boss <boss@a.example>', 'owner@a.example', 'second@a.example'], [['owner@a.example second@a.example', 2]]],
      // The same address twice is one recipient, however it is typed.
      [['owner@a.example', 'Owner@A.example second@a.example'], ['owner@a.example', 'second@a.example'], [['Owner@A.example second@a.example', 2]]],
      ['owner at a.example', [], [['owner at a.example', 0]]],
      [['owner@a.example', 'the owner'], ['owner@a.example'], [['the owner', 0]]],
    ] as [unknown, string[], [string, number][]][]) {
      assert.deepEqual(found(value), boxes, String(value));
      assert.deepEqual(unread(value).map((entry) => [entry.text, entry.found.length]), entries, String(value));
    }
  });

  test('the file still loads, with a warning that says who is told and how to write it', () => {
    const notOne = 'is not one email address as it is written';
    const advice = 'Write an address alone or as "Name <address>", and put a comma between two of them';
    const nowhere = 'is not an email address, so no mail can go there. Write it like owner@example.com';
    const sender = 'Write the address alone or as "JourneyGuard <address>"';
    for (const [email, expected] of [
      [{ to: 'owner@a.example second@a.example' }, [`alerts[0].to: "owner@a.example second@a.example" ${notOne}; mail goes to owner@a.example and second@a.example. ${advice}`]],
      [{ to: ['boss@a.example', 'a@a.example b@a.example c@a.example'] }, [`alerts[0].to: "a@a.example b@a.example c@a.example" ${notOne}; mail goes to a@a.example, b@a.example and c@a.example. ${advice}`]],
      [{ to: 'Owner <owner@a.example> shop' }, [`alerts[0].to: "Owner <owner@a.example> shop" ${notOne}; mail goes to owner@a.example. ${advice}`]],
      [{ to: 'owner at a.example' }, [`alerts[0].to: "owner at a.example" ${nowhere}`]],
      // Every entry that is not an address has its own line, and the ones that are right have none.
      [
        { to: 'boss@a.example, owner@a.example second@a.example, the owner' },
        [`alerts[0].to: "owner@a.example second@a.example" ${notOne}; mail goes to owner@a.example and second@a.example. ${advice}`, `alerts[0].to: "the owner" ${nowhere}`],
      ],
      [{ from: 'JourneyGuard <monitor@a.example> alerts' }, [`alerts[0].from: "JourneyGuard <monitor@a.example> alerts" ${notOne}; mail is sent as monitor@a.example. ${sender}`]],
      // One sender: the first address that stands there.
      [{ from: 'monitor@a.example other@a.example' }, [`alerts[0].from: "monitor@a.example other@a.example" ${notOne}; mail is sent as monitor@a.example. ${sender}`]],
      [{ from: 'JourneyGuard, monitor@a.example' }, [`alerts[0].from: "JourneyGuard, monitor@a.example" ${notOne}; mail is sent as monitor@a.example. ${sender}`]],
      // Written on two lines: the message stays on one.
      [{ from: 'JourneyGuard\nmonitor@a.example\n' }, [`alerts[0].from: "JourneyGuard monitor@a.example" ${notOne}; mail is sent as monitor@a.example. ${sender}`]],
      [{ from: 'JourneyGuard' }, ['alerts[0].from: "JourneyGuard" is not an email address, and a message cannot be sent without one: this channel cannot send. Write it like "JourneyGuard <monitor@example.com>"']],
    ] as [object, string[]][]) {
      assert.deepEqual(warnings(email), expected);
    }
    // What the owner wrote is not changed: the same channel stays the same destination.
    assert.equal(load({ to: 'owner@a.example second@a.example' }).alerts[0]!.to, 'owner@a.example second@a.example');
  });

  test('under a site and under a journey too, each with its place in the file', () => {
    const channel = { type: 'email', smtp: 'smtp://mail.example', from: 'monitor@a.example', to: 'owner@a.example second@a.example' };
    const config = normalizeConfig({ sites: [{ ...site, alerts: [channel], journeys: [{ preset: 'website', alerts: [{ ...channel, to: 'third@a.example fourth@a.example' }] }] }] }, {});
    assert.deepEqual(config.warnings!.map((w) => w.split(':')[0]), ['sites[0].alerts[0].to', 'sites[0].journeys[0].alerts[0].to']);
  });

  test('addresses that are written right give no warning', () => {
    for (const email of [
      { from: 'JourneyGuard <monitor@example.com>', to: ['owner@example.com', 'developer@example.com'] },
      { to: 'owner@example.com, developer@example.com' },
      { to: 'Owner <owner@example.com>; "Doe, John" <john@example.com>' },
      { to: ['owner@example.com', ''] },
      { from: 'Παρακολούθηση <monitor@example.com>', to: 'owner@example.com (the owner)' },
    ]) {
      assert.deepEqual(warnings(email), [], JSON.stringify(email));
    }
  });

  test('a variable is named, and what it holds is counted and never shown', () => {
    const notOne = 'is not one email address as it is written';
    const advice = 'Write an address alone or as "Name <address>", and put a comma between two of them';
    for (const [email, env, expected] of [
      [{ to: '${CLIENT_MAIL}' }, { CLIENT_MAIL: 'owner@a.example second@a.example' }, `alerts[0].to: "\${CLIENT_MAIL}" ${notOne}; mail goes to the 2 addresses in it. ${advice}`],
      [{ to: '${CLIENT_MAIL}' }, { CLIENT_MAIL: 'boss@a.example, owner@a.example second@a.example' }, `alerts[0].to: "\${CLIENT_MAIL}" ${notOne}; mail goes to the 3 addresses in it. ${advice}`],
      [{ to: ['boss@a.example', '${CLIENT_MAIL}'] }, { CLIENT_MAIL: 'Owner <owner@a.example> shop' }, `alerts[0].to: "\${CLIENT_MAIL}" ${notOne}; mail goes to the address in it. ${advice}`],
      [{ to: '${CLIENT_MAIL}' }, { CLIENT_MAIL: 'the owner' }, 'alerts[0].to: "${CLIENT_MAIL}" is not an email address, so no mail can go there. Write it like owner@example.com'],
      [{ from: '${ALERT_FROM}' }, { ALERT_FROM: '"monitor@a.example"' }, `alerts[0].from: "\${ALERT_FROM}" ${notOne}; mail is sent as the address in it. Write the address alone or as "JourneyGuard <address>"`],
      [{ from: '${ALERT_FROM}' }, { ALERT_FROM: 'monitor@a.example other@a.example' }, `alerts[0].from: "\${ALERT_FROM}" ${notOne}; mail is sent as the first address in it. Write the address alone or as "JourneyGuard <address>"`],
      [{ from: 'JourneyGuard <${ALERT_FROM}> alerts' }, { ALERT_FROM: 'monitor@a.example' }, `alerts[0].from: "JourneyGuard <\${ALERT_FROM}> alerts" ${notOne}; mail is sent as the address in it. Write the address alone or as "JourneyGuard <address>"`],
    ] as [object, NodeJS.ProcessEnv, string][]) {
      assert.deepEqual(warnings(email, env), [expected]);
    }
    // A recipient that may be missing, and is: nothing to say.
    assert.deepEqual(warnings({ to: ['owner@a.example', '${SECOND_RECIPIENT:-}'] }), []);
  });

  test('the address of a server under the wrong key, or what may be a password, is never repeated', () => {
    const server = 'smtps://user:TOPSECRET@mail.example and more';
    for (const [email, env] of [[{ to: server }, {}], [{ to: ['owner@a.example', server] }, {}], [{ from: server }, {}], [{ to: '${SMTP_URL}' }, { SMTP_URL: server }]] as [object, NodeJS.ProcessEnv][]) {
      const found = warnings(email, env);
      assert.equal(found.length, 1, found.join('\n'));
      assert.doesNotMatch(found[0]!, /TOPSECRET|mail\.example/);
      assert.match(found[0]!, /^alerts\[0\]\.(to|from): (this value|one of the entries|"\$\{SMTP_URL\}") is not an email address/);
    }
    // Nothing in it is taken for a mailbox: the password stands just before the "@".
    assert.deepEqual(readAddresses(server), { mailboxes: [], unread: [{ text: 'TOPSECRET@mail.example and more', found: [] }] });
    // Beside a recipient that is right: that one is told, and nothing of the rest is shown.
    assert.deepEqual(warnings({ to: `owner@a.example, ${server}` }), ['alerts[0].to: this value is not one email address as it is written; mail goes to the address in it. Write an address alone or as "Name <address>", and put a comma between two of them']);
    // One word with capitals, small letters and digits may be a password, also when it can be read as an address.
    assert.deepEqual(warnings({ to: '"Xy7Passw0rd@Host.example"' }), ['alerts[0].to: this value is not one email address as it is written; mail goes to the address in it. Write an address alone or as "Name <address>", and put a comma between two of them']);
    // A list or a block where an address belongs is never shown as "[object Object]".
    assert.deepEqual(warnings({ to: { name: 'Owner' } }), ['alerts[0].to: this value is not an email address, so no mail can go there. Write it like owner@example.com']);
  });

  test('the message goes to every address in the entry, and no longer only to the first one', { timeout: 20_000 }, async () => {
    const two = await sent({ to: 'owner@a.example second@a.example' });
    assert.deepEqual([two.ok, two.mail?.from, two.mail?.to], [true, 'monitor@a.example', ['owner@a.example', 'second@a.example']]);
    assert.equal(header(two.mail!, 'To'), 'owner@a.example, second@a.example');

    const mixed = await sent({ to: ['Boss <boss@a.example>', 'Owner <owner@a.example> shop', '"quoted@a.example"'] });
    assert.deepEqual([mixed.ok, mixed.mail?.to], [true, ['boss@a.example', 'owner@a.example', 'quoted@a.example']]);
    assert.equal(header(mixed.mail!, 'To'), 'Boss <boss@a.example>, owner@a.example, quoted@a.example');
  });

  test('a sender that is not written quite right still sends, from the address that stands in it', { timeout: 20_000 }, async () => {
    const quoted = await sent({ from: '"monitor@a.example"', to: 'owner@a.example' });
    assert.deepEqual([quoted.ok, quoted.mail?.from, quoted.mail?.to], [true, 'monitor@a.example', ['owner@a.example']]);
    const words = await sent({ from: 'JourneyGuard <monitor@a.example> alerts', to: 'owner@a.example' });
    assert.deepEqual([words.ok, words.mail?.from], [true, 'monitor@a.example']);
    const name = await sent({ from: 'JourneyGuard, monitor@a.example', to: 'owner@a.example' });
    assert.deepEqual([name.ok, name.mail?.from], [true, 'monitor@a.example']);
  });

  test('what is written right goes out as it is written', { timeout: 20_000 }, async () => {
    const { ok, mail } = await sent({ from: 'JourneyGuard <monitor@a.example>', to: ['owner@a.example', '"Doe, John" <john@a.example>'] });
    assert.deepEqual([ok, mail?.from, mail?.to], [true, 'monitor@a.example', ['owner@a.example', 'john@a.example']]);
    assert.equal(header(mail!, 'From'), 'JourneyGuard <monitor@a.example>');
    assert.equal(header(mail!, 'To'), 'owner@a.example, "Doe, John" <john@a.example>');
  });

  test('an entry without any address: the others are told; with no address at all the channel says that it could not send', { timeout: 20_000 }, async () => {
    const one = await sent({ to: ['owner@a.example', 'the owner'] });
    assert.deepEqual([one.ok, one.mail?.to], [true, ['owner@a.example']]);
    const none = await sent({ to: 'owner at a.example' });
    assert.equal(none.ok, false);
    assert.match(none.error!, /none of the recipients is a valid address/);
    assert.equal(none.mail, undefined);
    const nobody = await sent({ from: 'JourneyGuard', to: 'owner@a.example' });
    assert.equal(nobody.ok, false);
    assert.match(nobody.error!, /Invalid sender/);
  });
});
