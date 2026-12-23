import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError, loadConfig, normalizeConfig } from '../src/config.js';
import { resolveSites } from '../src/resolve.js';
import { channelLabel, dispatch, looksSecret, routingWarnings, testPlan, uniqueChannels } from '../src/alerts/index.js';
import { buildMessage } from '../src/alerts/message.js';
import { renderSites, type JourneyView } from '../src/render.js';
import { listen } from '../src/server.js';
import { main } from '../src/cli.js';
import type { AlertConfig, RunResult } from '../src/types.js';

const agency = { type: 'discord', name: 'Agency', webhookUrl: 'https://discord.com/api/webhooks/1/secret-a' };
const clientA = { type: 'slack', name: 'Client A', webhookUrl: 'https://hooks.slack.com/services/T/B/secret-b' };
const manager = { type: 'telegram', name: 'Shop manager', botToken: '123:secret-c', chatId: '42' };
const website = { preset: 'website' };
const shopJourney = { preset: 'woocommerce' };
const site = (name: string, extra: object = {}) => ({ name, url: 'https://client.example', journeys: [website], ...extra });

const resolve = (raw: object) => {
  const config = normalizeConfig(raw, {});
  return { config, sites: resolveSites(config) };
};
const names = (list: AlertConfig[]) => list.map(channelLabel);
function problems(raw: object, env: NodeJS.ProcessEnv = {}): string[] {
  try {
    normalizeConfig(raw, env);
  } catch (e) {
    assert.ok(e instanceof ConfigError, String(e));
    return e.problems;
  }
  return [];
}

describe('who receives the messages of a journey', () => {
  test('a file with only global channels: every journey sends to them, as before', () => {
    const { config, sites } = resolve({ alerts: [agency], sites: [site('A'), site('B', { journeys: [website, shopJourney] })] });
    assert.deepEqual(sites.flatMap((s) => s.journeys.map((j) => names(j.alerts))), [['Agency'], ['Agency'], ['Agency']]);
    assert.deepEqual(names(config.alerts), ['Agency']);
  });

  test('journey + site + global, in that order; another site does not receive them', () => {
    const { sites } = resolve({
      alerts: [agency],
      sites: [site('A', { alerts: [clientA], journeys: [{ ...shopJourney, alerts: [manager] }, website] }), site('B')],
    });
    assert.deepEqual(sites[0]!.journeys.map((j) => names(j.alerts)), [['Shop manager', 'Client A', 'Agency'], ['Client A', 'Agency']]);
    assert.deepEqual(names(sites[1]!.journeys[0]!.alerts), ['Agency']);
  });

  test('globalAlerts: false leaves the global channels out, and a journey still only adds', () => {
    const { sites } = resolve({ alerts: [agency], sites: [site('A', { globalAlerts: false, alerts: [clientA], journeys: [{ ...website, alerts: [manager] }] })] });
    assert.deepEqual(names(sites[0]!.journeys[0]!.alerts), ['Shop manager', 'Client A']);
    assert.equal(sites[0]!.globalAlerts, false);
  });

  test('globalAlerts that is empty, or an unset variable, keeps the global channels', () => {
    for (const value of [undefined, null, '', '${NOT_SET}', true, 'true']) {
      const { sites } = resolve({ alerts: [agency], sites: [site('A', { globalAlerts: value, alerts: [clientA] })] });
      assert.deepEqual(names(sites[0]!.alerts), ['Client A', 'Agency'], String(value));
    }
    for (const value of [false, 'false', '${NOT_SET:-false}']) {
      const { sites } = resolve({ alerts: [agency], sites: [site('A', { globalAlerts: value, alerts: [clientA] })] });
      assert.deepEqual(names(sites[0]!.alerts), ['Client A'], String(value));
    }
  });

  test('a channel can be used by its name, wherever it is defined and however it is typed', () => {
    const { sites } = resolve({
      alerts: [agency],
      sites: [
        site('A', { alerts: [clientA], journeys: [{ ...shopJourney, alerts: [manager] }] }),
        site('B', { alerts: [' client a '], globalAlerts: false, journeys: [{ ...website, alerts: ['Shop manager', 'AGENCY'] }] }),
      ],
    });
    assert.deepEqual(names(sites[1]!.journeys[0]!.alerts), ['Shop manager', 'Agency', 'Client A']);
    assert.deepEqual(sites[1]!.alerts[0], sites[0]!.alerts[0]);
  });

  test('one destination gets one message, and the most specific entry wins', () => {
    const { sites } = resolve({
      alerts: [agency, { ...agency, name: 'Agency again' }],
      sites: [site('A', { alerts: [{ ...agency, name: 'Same Discord' }], journeys: [{ ...website, alerts: ['Same Discord'] }] })],
    });
    assert.deepEqual(names(sites[0]!.journeys[0]!.alerts), ['Same Discord']);
    const mail = { type: 'email' as const, smtp: 'smtp://u:p@mail.example', from: 'm@agency.example' };
    const list = [{ ...mail, to: ['Owner@a.example', 'dev@a.example'] }, { ...mail, to: 'dev@a.example, owner@a.example' }, { ...mail, to: 'dev@a.example' }];
    assert.deepEqual(names(uniqueChannels(list)), ['email Owner@a.example +1', 'email dev@a.example']);
  });

  test('--no-alerts ignores the channels at every level, and their variables do not have to be set', () => {
    const raw = {
      alerts: [{ type: 'discord', webhookUrl: '${UNSET_A}' }],
      sites: [site('A', { alerts: [{ type: 'slack', webhookUrl: '${UNSET_B}' }, 'Nobody'], globalAlerts: 'maybe', journeys: [{ ...website, alerts: [{ type: 'telegram', botToken: '${UNSET_C}' }] }] })],
    };
    assert.equal(problems(raw).length > 0, true);
    const config = normalizeConfig(raw, {}, { skipAlerts: true });
    const sites = resolveSites(config);
    assert.deepEqual([config.alerts, sites[0]!.alerts, sites[0]!.journeys[0]!.alerts], [[], [], []]);
  });
});

describe('mistakes in the lists of channels are explained', () => {
  const expectProblem = (raw: object, ...patterns: RegExp[]) => {
    const found = problems(raw);
    assert.equal(found.length, patterns.length, found.join('\n'));
    patterns.forEach((p, i) => assert.match(found[i]!, p));
  };

  test('an unknown name lists the known ones', () => {
    expectProblem({ alerts: [agency], sites: [site('A', { alerts: [clientA, 'Clint A'] })] }, /^sites\[0\]\.alerts\[1\]: no channel is named "Clint A"\. Named channels: "Agency", "Client A"\./);
    expectProblem({ alerts: [{ ...agency, name: undefined }], sites: [site('A', { alerts: ['Client A'] })] }, /no channel is named "Client A" \(no channel has a "name:" yet\)/);
    expectProblem({ sites: [site('A', { journeys: [{ ...website, alerts: ['X'] }] })] }, /^sites\[0\]\.journeys\[0\]\.alerts\[0\]: no channel is named "X"/);
    expectProblem({ sites: [site('A', { alerts: ['${CLIENT}'] })] }, /^sites\[0\]\.alerts\[0\]: the environment variable CLIENT is not set/);
  });

  test('a name used by two different channels is refused, once; the same channel written twice is not', () => {
    const other = { ...clientA, webhookUrl: 'https://hooks.slack.com/services/T/B/other' };
    expectProblem({ sites: [site('A', { alerts: [clientA] }), site('B', { alerts: [{ ...other, name: 'client a' }, 'Client A'] })] }, /two different channels are named "Client A" \(sites\[0\]\.alerts\[0\] and sites\[1\]\.alerts\[0\]\)/);
    expectProblem({ alerts: [clientA, other], sites: [site('A', { alerts: ['Client A'] })] }, /two different channels are named "Client A"/);
    assert.deepEqual(problems({ sites: [site('A', { alerts: [clientA] }), site('B', { alerts: [clientA, 'Client A'] })] }), []);
  });

  test('two global channels with one name that nothing refers to keep loading, as in 0.2.0, with a warning', () => {
    const { config, sites } = resolve({ alerts: [clientA, { ...clientA, webhookUrl: 'https://hooks.slack.com/services/T/B/other' }], sites: [site('A')] });
    assert.equal(sites[0]!.alerts.length, 2);
    assert.match(routingWarnings(config, sites).join('\n'), /more than one channel is shown as "Client A"/i);
  });

  test('a channel under a site is checked like a global one, and an unset variable is named', () => {
    expectProblem(
      { sites: [site('A', { alerts: [{ type: 'pager' }, { type: 'slack', webhookUrl: '${HOOK_A}' }], journeys: [{ ...website, alerts: [{ type: 'telegram', botToken: 'x' }] }] })] },
      /^sites\[0\]\.alerts\[0\]\.type: must be one of telegram/,
      /^sites\[0\]\.alerts\[1\]\.webhookUrl: the environment variable HOOK_A is not set/,
      /^sites\[0\]\.journeys\[0\]\.alerts\[0\]: "chatId" is required for telegram alerts/,
    );
  });

  test('a channel with a problem of its own is reported once, not again where its name is used', () => {
    expectProblem({ sites: [site('A', { alerts: [{ type: 'slack', name: 'Client A', webhookUrl: '${HOOK_A}' }] }), site('B', { alerts: ['Client A'] })] }, /HOOK_A is not set/);
  });

  test('a name in the wrong form or the wrong list says what to write', () => {
    expectProblem({ alerts: [agency, 'Client A'], sites: [site('A')] }, /^alerts\[1\]: "Client A" is a name, not a channel/);
    expectProblem({ sites: [site('A', { alerts: 'Client A' })] }, /^sites\[0\]\.alerts: expected a list/);
    expectProblem({ alerts: [clientA], sites: [site('A', { alerts: [{ name: 'Client A' }] })] }, /^sites\[0\]\.alerts\[0\]: .*"type:".*- Client A/);
  });

  test('globalAlerts in the wrong place or with a wrong value', () => {
    expectProblem({ alerts: [agency], sites: [site('A', { globalAlerts: 'maybe' })] }, /^sites\[0\]\.globalAlerts: use true or false/);
    expectProblem({ alerts: [agency], sites: [site('A', { journeys: [{ ...website, globalAlerts: false }] })] }, /^sites\[0\]\.journeys\[0\]\.globalAlerts: this switch belongs to the site/);
    expectProblem({ globalAlerts: false, sites: [site('A')] }, /^globalAlerts: this switch belongs to a site/);
    expectProblem({ settings: { globalAlerts: false }, sites: [site('A')] }, /^settings\.globalAlerts: this switch belongs to a site/);
  });

  test('"alerts" under settings says where it belongs; the file still loads, as in 0.2.0', () => {
    const config = normalizeConfig({ settings: { alerts: [agency] }, sites: [site('A')] }, {});
    assert.match(config.warnings!.join('\n'), /^settings\.alerts: .*top level/);
    assert.deepEqual(config.alerts, []);
  });

  test('a recipient whose variable is not set is said, in a list as in a single "to:"', () => {
    const mail = (to: unknown) => ({ alerts: [{ type: 'email', smtp: 'smtp://mail.example', from: 'm@x.example', to }], sites: [site('A')] });
    const unset = ['alerts[0].to: the environment variable CLIENT_MAIL is not set'];
    for (const to of ['${CLIENT_MAIL}', ['${CLIENT_MAIL}'], ['a@x.example', '${CLIENT_MAIL}']]) assert.deepEqual(problems(mail(to)), unset, String(to));
    for (const to of ['', [], [null]]) assert.deepEqual(problems(mail(to)), ['alerts[0]: "to" is required for email alerts']);
    assert.deepEqual(problems(mail(['a@x.example', '${CLIENT_MAIL}']), { CLIENT_MAIL: 'c@x.example' }), []);
    // An empty default says that this recipient may be missing, but not that there may be none.
    assert.deepEqual(problems(mail(['a@x.example', '${CLIENT_MAIL:-}'])), []);
    assert.deepEqual(problems(mail('${CLIENT_MAIL:-}')), unset);
    assert.deepEqual(problems(mail(['${CLIENT_MAIL:-}', '${SECOND:-}'])), ['alerts[0]: "to" is required for email alerts']);
  });

  test('a channel or a list that is indented one level too deep: the message says so and shows the right form', () => {
    const deep: unknown[] = [[clientA], [[clientA, manager]], ['Agency'], { 'Client A': { type: 'slack', webhookUrl: 'https://hooks.slack.com/services/T/B/secret-b' } }, { alerts: [clientA] }, { name: 'Client A', slack: clientA }];
    for (const entry of deep) {
      for (const [at, raw] of [
        ['alerts[0]', { alerts: [entry], sites: [site('A')] }],
        ['sites[0].alerts[0]', { sites: [site('A', { alerts: [entry] })] }],
        ['sites[0].journeys[0].alerts[0]', { sites: [site('A', { journeys: [{ ...website, alerts: [entry] }] })] }],
      ] as const) {
        const found = problems(raw);
        assert.equal(found.length, 1, found.join('\n'));
        assert.ok(found[0]!.startsWith(`${at}: this is indented one level too deep. Write every channel directly under "alerts:", with one dash: "- type: telegram"`), found[0]);
        assert.doesNotMatch(found[0]!, /secret|\[object/);
      }
    }
  });

  test('a list or a block where a word belongs is never shown as "[object Object]"', () => {
    const block = { a: 1 };
    const said = [
      ...problems({ settings: { timezone: block, quietHours: { from: block, to: '08:00' }, remindEvery: block }, maintenance: [{ every: block, from: '03:00', to: '05:00' }, { from: block, to: block }], alerts: [{ type: block }], sites: [site('A', { globalAlerts: false, alerts: null, journeys: [{ ...website, name: block }, { ...shopJourney, alerts: [clientA] }] })] }),
      ...normalizeConfig({ alerts: [{ ...agency, name: block, language: block }], sites: [site('A')] }, {}).warnings!,
    ];
    assert.equal(said.length, 9, said.join('\n'));
    assert.doesNotMatch(said.join('\n'), /\[object/);
    assert.deepEqual(names(normalizeConfig({ alerts: [{ ...agency, name: block }], sites: [site('A')] }, {}).alerts), ['discord']);
  });

  test('globalAlerts: false without any channel must be confirmed with alerts: []', () => {
    expectProblem({ alerts: [agency], sites: [site('A', { globalAlerts: false })] }, /^sites\[0\]: "globalAlerts: false" leaves .*"alerts: \[\]"/);
    expectProblem({ alerts: [agency], sites: [site('A', { globalAlerts: false, alerts: null })] }, /"alerts: \[\]"/);
    assert.deepEqual(problems({ alerts: [agency], sites: [site('A', { globalAlerts: false, alerts: [] })] }), []);
    assert.deepEqual(problems({ alerts: [agency], sites: [site('A', { globalAlerts: false, journeys: [{ ...website, alerts: [clientA] }] })] }), []);
  });

  test('globalAlerts: false names the journey without a channel, and a journey that is switched off needs none', () => {
    const told = { ...website, alerts: [clientA] };
    expectProblem({ sites: [site('A', { globalAlerts: false, journeys: [told, shopJourney] })] }, /leaves sites\[0\]\.journeys\[1\] \(woocommerce\) without an alert channel/);
    expectProblem({ sites: [site('A', { globalAlerts: false, journeys: [website, { ...told, name: 'Off', enabled: false }] })] }, /leaves this site without an alert channel/);
    assert.deepEqual(problems({ sites: [site('A', { globalAlerts: false, journeys: [told, { ...shopJourney, enabled: false }] })] }), []);
  });
});

describe('a secret written where a name belongs is never repeated', () => {
  const secrets = {
    DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123456/TOPsecret',
    SLACK_URL: 'https://hooks.slack.com/services/T0/B0/TOPsecret',
    SMTP_URL: 'smtps://user:TOPsecret@smtp.example.com',
    BOT_TOKEN: '123456:TOPsecret-of-the-bot',
    HOOK: 'https://hooks.example.com/in/TOPsecret?key=TOPsecret',
    PLAIN: 'TOPsecret',
  };
  // Every place where a name can stand, with and without another channel that has a name.
  const places = (entry: string): object[] => [
    { sites: [site('A', { alerts: [entry] })] },
    { alerts: [agency], sites: [site('A', { alerts: [entry] })] },
    { alerts: [agency], sites: [site('A', { journeys: [{ ...website, alerts: [entry] }] })] },
    { alerts: [entry], sites: [site('A')] },
    { sites: [site('A', { alerts: [{ name: entry }] })] },
    { sites: [site('A', { alerts: [{ ...clientA, name: entry }, { ...manager, name: entry }] })] },
    { alerts: [{ ...agency, name: entry }], sites: [site('A', { alerts: ['Nobody'] })] },
  ];

  test('from a variable: the message names the variable, whatever its value looks like', () => {
    for (const name of Object.keys(secrets)) {
      for (const entry of [`\${${name}}`, `\${${name}:-TOPsecret}`]) {
        for (const raw of places(entry)) {
          const found = problems(raw, secrets).join('\n');
          assert.ok(found.includes(`\${${name}`), `${name}: ${found}`);
          if (entry === `\${${name}}`) assert.doesNotMatch(found, /TOPsecret/);
        }
      }
    }
  });

  test('from a variable inside a list where one name belongs: the same', () => {
    assert.match(problems({ sites: [site('A', { alerts: [{ name: ['${PLAIN}'] }] })] }, secrets).join('\n'), /^sites\[0\]\.alerts\[0\]: "type:" is missing\. .*\(- \$\{PLAIN\}\)/);
    assert.doesNotMatch(problems({ sites: [site('A', { alerts: [['${PLAIN}']] })] }, secrets).join('\n'), /TOPsecret/);
  });

  test('a default that is an address is not shown either', () => {
    for (const raw of places('${UNSET:-https://discord.com/api/webhooks/1/TOPsecret}')) {
      assert.match(problems(raw).join('\n'), /\$\{UNSET\}/);
      assert.doesNotMatch(problems(raw).join('\n'), /TOPsecret/);
    }
  });

  test('written into the file: the message gives the place and what to do', () => {
    for (const [name, value] of Object.entries(secrets)) {
      if (name === 'PLAIN') continue; // cannot be told from a name
      for (const raw of places(value)) {
        const found = problems(raw);
        assert.ok(found.length, name);
        assert.doesNotMatch(found.join('\n'), /TOPsecret/);
      }
    }
    assert.match(problems({ sites: [site('A', { alerts: [secrets.HOOK] })] })[0]!, /^sites\[0\]\.alerts\[0\]: this entry is an address or a token, not the name of a channel\. .*"type:"/);
  });

  test('ordinary names do not look like a secret, and a label is never one', () => {
    for (const name of ['Agency Discord', 'client-a-production-alerts-2025', 'Πελάτης Α – ειδοποιήσεις', 'info@client-a.example', 'client-a.example/shop', 'Night shift 22:00-06:00', '-1001234567890']) {
      assert.equal(looksSecret(name), false, name);
    }
    for (const value of ['T0ABC/B0ABC/aB3dE5gH7jK9mN1pQ3sT5vX7', '5c3b1f0e-1111-4222-8333-444455556666', 'bot123456789:AAF-abcdefghij']) assert.equal(looksSecret(value), true, value);
    assert.equal(channelLabel({ type: 'discord', name: secrets.HOOK, webhookUrl: secrets.HOOK }), 'discord');
  });
});

describe('channel names and secrets', () => {
  test('a label never holds a token or a full address', () => {
    assert.deepEqual(
      names([
        { type: 'telegram', botToken: '123:SECRET', chatId: '-100200' },
        { type: 'webhook', url: 'https://hooks.example.com/jg?token=SECRET' },
        { type: 'webhook', url: 'SECRET' },
        { type: 'slack', webhookUrl: 'https://hooks.slack.com/services/T/B/SECRET' },
        { type: 'discord', webhookUrl: 'https://discord.com/api/webhooks/1/SECRET' },
        { type: 'email', smtp: 'smtp://u:SECRET@mail.example', from: 'm@x.example', to: ['a@x.example', 'b@x.example'] },
      ]),
      ['telegram -100200', 'webhook hooks.example.com', 'webhook', 'slack', 'discord', 'email a@x.example +1'],
    );
    assert.deepEqual(names([{ type: 'telegram', botToken: '1:S', chatId: '@my_shop' }, { type: 'email', smtp: 's', from: 'f', to: 'Owner <o@x.example>' }]), ['telegram @my_shop', 'email o@x.example']);
  });

  test('a secret under the wrong key of a channel without a name: only the type is shown', () => {
    const smtp = 'smtp://user:SECRET@mail.example';
    assert.deepEqual(
      names([
        { type: 'telegram', botToken: '4242', chatId: '123456789:AAFSECRETsecretSECRETsecretSECRET12' },
        { type: 'telegram', botToken: '4242', chatId: 'SECRET' },
        { type: 'email', smtp, from: 'm@x.example', to: smtp },
        { type: 'email', smtp, from: 'm@x.example', to: ['user:SECRET@mail.example', 'b@x.example'] },
        { type: 'email', smtp, from: 'm@x.example', to: 'SECRET' },
        { type: 'webhook', url: 'bot123456789:AAFSECRET' },
        { type: 'webhook', url: 'token://SECRET' },
      ]),
      ['telegram', 'telegram', 'email', 'email', 'email', 'webhook', 'webhook'],
    );
  });

  test('a channel that repeats its own address in its answer does not put the secret in the log', async () => {
    const hook = http.createServer((req, res) => {
      res.statusCode = 404;
      res.end(`Cannot POST ${req.url}`);
    });
    const port = await listen(hook, '127.0.0.1', 0);
    try {
      const run = { siteName: 'A', siteUrl: 'https://a.example', journeyName: 'J', stages: [], hints: [], info: {}, startedAt: new Date().toISOString() } as unknown as RunResult;
      const msg = buildMessage(run, 'test', 'en');
      const results = await dispatch(
        [
          { type: 'webhook', url: `http://127.0.0.1:${port}/jg?token=TOPSECRET` },
          { type: 'slack', name: 'Client A', webhookUrl: 'not-an-address/TOPSECRET' },
        ],
        msg,
        1,
      );
      assert.deepEqual(results.map((r) => [r.channel, r.ok]), [['webhook 127.0.0.1', false], ['Client A', false]]);
      assert.match(results[0]!.error!, /HTTP 404/);
      assert.doesNotMatch(JSON.stringify(results), /TOPSECRET/);
    } finally {
      hook.close();
    }
  });
});

describe('what a channel answers', () => {
  const run = { siteName: 'A', siteUrl: 'https://a.example', journeyName: 'J', stages: [], hints: [], info: {}, startedAt: new Date().toISOString() } as unknown as RunResult;
  const msg = buildMessage(run, 'test', 'en');
  async function answerOf(pathname: string, answer: http.RequestListener, limitMs?: number, type: 'webhook' | 'slack' = 'webhook'): Promise<string> {
    const hook = http.createServer(answer);
    const url = `http://127.0.0.1:${await listen(hook, '127.0.0.1', 0)}${pathname}`;
    try {
      const [result] = await dispatch([type === 'webhook' ? { type, url } : { type, webhookUrl: url }], msg, 1, limitMs);
      assert.equal(result!.ok, false);
      return result!.error!;
    } finally {
      hook.closeAllConnections();
      hook.close();
    }
  }
  const says = (text: string): http.RequestListener => (_req, res) => {
    res.statusCode = 404;
    res.end(text);
  };

  test('only the secret part of the address: it is hidden, and the rest stays readable', async () => {
    const id = '5c3b1f0e-SECRET-uuid';
    assert.equal(await answerOf(`/webhook/${id}`, says(`The requested webhook "POST ${id}" is not registered.`)), 'Webhook responded HTTP 404: The requested webhook "POST ***" is not registered.');
    assert.equal(await answerOf(`/services/T0/${id}/x1`, says(`no service ${id}`), undefined, 'slack'), 'Slack responded HTTP 404: no service ***');
    assert.equal(await answerOf('/in/caf%C3%A9-SECRET', says('unknown: café-SECRET')), 'Webhook responded HTTP 404: unknown: ***');
    assert.equal(await answerOf(`/webhook/${id}`, says(`no ${id.toUpperCase()}`)), 'Webhook responded HTTP 404: no ***');
    assert.equal(await answerOf('/h?key=K%2BSECRET%3D', says('bad key K%2BSECRET%3D / K%2bSECRET%3d / K+SECRET=')), 'Webhook responded HTTP 404: bad key *** / *** / ***');
    // The address as a person writes it, and an answer that encodes it: the "+" as itself, or read as a space.
    assert.equal(await answerOf('/h?key=K+SECRET=', says('bad key K%2BSECRET%3D / K%20SECRET%3D')), 'Webhook responded HTTP 404: bad key *** / ***');
  });

  test('a mail server that repeats the login in its refusal: the forms in which a login is sent are hidden too', { timeout: 20_000 }, async () => {
    const base64 = (text: string) => Buffer.from(text).toString('base64');
    // Some servers leave the "=" at the end out when they repeat it.
    for (const [method, padding] of [['PLAIN', true], ['LOGIN', true], ['PLAIN', false], ['LOGIN', false], ['CRAM-MD5', true]] as const) {
      const heard: string[] = [];
      const server = net.createServer((socket) => {
        const say = (line: string) => socket.write(`${line}\r\n`);
        socket.on('error', () => undefined);
        say('220 mail');
        socket.on('data', (data) => {
          const line = data.toString().trim();
          if (/^EHLO/.test(line)) say(`250-mail\r\n250 AUTH ${method}`);
          else if (line === 'AUTH LOGIN') say(`334 ${base64('Username:')}`);
          else if (line === 'AUTH CRAM-MD5') say(`334 ${base64('<1.2@mail>')}`);
          else {
            heard.push(line);
            if (method === 'LOGIN' && heard.length % 2) say(`334 ${base64('Password:')}`);
            else say(`535 bad login ${heard.slice(method === 'LOGIN' ? -2 : -1).map((l) => (padding ? l : l.replace(/=+$/, ''))).join(' ')} end`);
          }
        });
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      try {
        const smtp = `smtp://us%40er:PWSECRET%21%C3%A9@127.0.0.1:${(server.address() as net.AddressInfo).port}`;
        const [result] = await dispatch([{ type: 'email', smtp, from: 'm@a.example', to: 'o@a.example' }], msg, 1);
        assert.ok(heard.some((line) => line.includes(method === 'CRAM-MD5' ? base64('us@er ').slice(0, 8) : base64(method === 'PLAIN' ? '\0us@er\0PWSECRET!é' : 'PWSECRET!é'))), 'the server got the login in this form');
        assert.match(result!.error!, method === 'PLAIN' ? /535 bad login AUTH PLAIN \*\*\* end/ : method === 'CRAM-MD5' ? /535 bad login \*\*\* end/ : /535 bad login \*\*\* \*\*\* end/);
      } finally {
        server.close();
      }
    }
  });

  test('a long answer that is cut in the middle of the secret does not show the first half', async () => {
    const id = `FIRSTHALF${'x'.repeat(60)}`;
    assert.doesNotMatch(await answerOf(`/webhook/${id}`, says(`${'.'.repeat(170)} ${id}`)), /FIRSTHALF/);
  });

  test('an address that accepts the connection and never answers is given up after the time limit', { timeout: 20_000 }, async () => {
    assert.equal(await answerOf('/hook', () => undefined, 200), 'no answer within 0.2 seconds');
  });

  test('a mail server that never greets is given up too', { timeout: 20_000 }, async () => {
    const sockets = new Set<net.Socket>();
    const server = net.createServer((s) => void sockets.add(s.on('error', () => undefined)));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const smtp = `smtp://u:p@127.0.0.1:${(server.address() as net.AddressInfo).port}`;
      const [result] = await dispatch([{ type: 'email', smtp, from: 'm@a.example', to: 'o@a.example' }], msg, 1, 200);
      assert.equal(result!.ok, false);
    } finally {
      for (const s of sockets) s.destroy();
      server.close();
    }
  });
});

describe('warnings about who is not told', () => {
  const warn = (raw: object) => {
    const { config, sites } = resolve(raw);
    return routingWarnings(config, sites);
  };

  test('no channel anywhere, no global channel, a site without any', () => {
    assert.deepEqual(warn({ alerts: [agency], sites: [site('A')] }), []);
    assert.deepEqual(warn({ sites: [site('A')] }), ['No alerts configured: failures will only show on the dashboard.']);
    const w = warn({ sites: [site('A', { alerts: [clientA] }), site('C')] });
    assert.equal(w.length, 2);
    assert.match(w[0]!, /^"C" has no alert channel/);
    assert.match(w[1]!, /^No global alert channel: nobody will be told if JourneyGuard itself cannot run checks/);
  });

  test('a journey without a channel is named when only other journeys of its site have one; a silent site is on purpose', () => {
    assert.match(warn({ sites: [site('A', { journeys: [{ ...shopJourney, alerts: [clientA] }, website] })] })[0]!, /^"A", journey "Website health" has no alert channel/);
    assert.deepEqual(warn({ alerts: [agency], sites: [site('A'), site('B', { globalAlerts: false, alerts: [] })] }), []);
  });

  test('two channels that look the same in a log', () => {
    const w = warn({ alerts: [{ ...agency, name: undefined }], sites: [site('A', { alerts: [{ type: 'discord', webhookUrl: 'https://discord.com/api/webhooks/2/x' }] })] });
    assert.equal(w.length, 1);
    assert.match(w[0]!, /shown as "discord"/);
  });
});

describe('test-alerts', () => {
  const raw = {
    alerts: [agency],
    sites: [
      site('Private', { globalAlerts: false, alerts: [clientA] }),
      site('Shop', { journeys: [{ ...shopJourney, alerts: [manager] }] }),
      site('Blog', { alerts: ['Client A'] }),
    ],
  };
  const plan = (choice: { site?: string | string[]; all?: boolean }, from: object = raw) => {
    const { config, sites } = resolve(from);
    const p = testPlan(config, sites, { all: choice.all, only: choice.site ? sites.filter((s) => [choice.site].flat().includes(s.name)) : undefined });
    return { sends: p.sends.map((s) => [s.site.name, ...names(s.channels)]), leftOut: names(p.leftOut) };
  };

  test('alone it tests the global channels only and says what it left out', () => {
    assert.deepEqual(plan({}), { sends: [['Shop', 'Agency']], leftOut: ['Client A', 'Shop manager'] });
  });

  test('--site tests every channel that site reaches, --all every destination once', () => {
    assert.deepEqual(plan({ site: 'Shop' }).sends, [['Shop', 'Shop manager', 'Agency']]);
    assert.deepEqual(plan({ site: 'Private' }).sends, [['Private', 'Client A']]);
    assert.deepEqual(plan({ site: ['Shop', 'Private', 'Blog'] }).sends, [['Private', 'Client A'], ['Shop', 'Shop manager', 'Agency']], 'several sites: every destination once');
    assert.deepEqual(plan({ all: true }), { sends: [['Private', 'Client A'], ['Shop', 'Shop manager', 'Agency']], leftOut: [] });
  });

  test('a channel is never sent the name of a site that does not send to it', () => {
    const { config, sites } = resolve(raw);
    for (const choice of [{}, { all: true }, ...sites.map((s) => ({ only: [s] }))]) {
      for (const { site: s, channels } of testPlan(config, sites, choice).sends) {
        const reach = names([...s.alerts, ...s.journeys.flatMap((j) => j.alerts)]);
        for (const c of names(channels)) assert.ok(reach.includes(c), `${c} was sent the name of ${s.name}`);
      }
    }
  });

  test('a global channel no site uses is still tested, with the first site', () => {
    assert.deepEqual(plan({}, { alerts: [agency], sites: [site('Private', { globalAlerts: false, alerts: [clientA] })] }), { sends: [['Private', 'Agency']], leftOut: ['Client A'] });
  });
});

describe('the commands', () => {
  async function cli(yaml: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-routing-'));
    const saved = { log: console.log, warn: console.warn, error: console.error };
    const out: string[] = [];
    const err: string[] = [];
    console.log = (line?: unknown) => void out.push(String(line));
    console.warn = console.error = (line?: unknown) => void err.push(String(line));
    try {
      const file = path.join(dir, 'journeyguard.yml');
      await writeFile(file, yaml);
      return { code: await main([...args, '--config', file]), out: out.join('\n'), err: err.join('\n') };
    } finally {
      Object.assign(console, saved);
      await rm(dir, { recursive: true, force: true });
    }
  }
  const yaml = (port: number) => `
alerts:
  - { type: webhook, name: Agency, url: "http://127.0.0.1:${port}/agency" }
sites:
  - name: Client A
    url: https://client-a.example
    alerts:
      - { type: webhook, name: Client A hook, url: "http://127.0.0.1:${port}/client-a" }
    journeys:
      - preset: woocommerce
        alerts:
          - { type: webhook, name: Shop manager, url: "http://127.0.0.1:${port}/manager" }
      - preset: website
  - name: Client B
    url: https://client-b.example
    globalAlerts: false
    alerts: [Client A hook]
    journeys: [{ preset: website }]
  - name: Client C
    url: https://client-c.example
    globalAlerts: false
    alerts: []
    journeys: [{ preset: website }]
`;

  test('validate shows where the alerts of every site go', async () => {
    const { code, out, err } = await cli(yaml(9), ['validate']);
    assert.equal(code, 0);
    assert.equal(err, '');
    assert.match(out, /Shop checkout.*\(alerts also to: Shop manager\)/);
    assert.match(out, /Client A https[\s\S]*Alerts go to: Client A hook, Agency\n/);
    assert.match(out, /Client B https[\s\S]*Alerts go to: Client A hook.*global channels switched off for this site/);
    assert.match(out, /Client C https[\s\S]*Alerts go to: nobody.*switched off for this site/);
    assert.match(out, /When JourneyGuard itself cannot run checks: Agency/);
  });

  test('validate shows the reminders of every journey and the quiet hours of every site', async () => {
    const own = '    quietHours: { from: "22:00", to: "07:00", failures: send }\n    remindEvery: off\n';
    const times = `settings: { timezone: Europe/Athens, quietHours: "23:00-08:00" }\n${yaml(9).replace('  - name: Client B', `${own}  - name: Client B`)}`;
    const { code, out } = await cli(times, ['validate']);
    assert.equal(code, 0);
    const [, a, b, c] = out.split(/Client [ABC] https/);
    assert.match(a!, /stages · no reminders/);
    assert.match(a!, /Quiet hours: 22:00-07:00 \(Europe\/Athens\), a new problem is sent at once/);
    assert.match(b!, /reminders every 24h[\s\S]*Quiet hours: 23:00-08:00 \(Europe\/Athens\)\n/);
    assert.doesNotMatch(c!, /reminders/, 'nobody is told about this site, so nobody is reminded');
  });

  test('a channel with its own language: validate shows it where it is not the report language, and test-alerts writes in it', async () => {
    const received: string[] = [];
    const hook = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const msg = JSON.parse(body) as { title: string; stages: { name: string }[] };
        received.push(`${req.url} ${msg.title} | ${msg.stages[0]!.name}`);
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const own = `settings: { language: el }\n${yaml(port).replace('name: Agency,', 'name: Agency, language: el,').replace('name: Client A hook,', 'name: Client A hook, language: en,').replace('name: Shop manager,', 'name: Shop manager, language: es,')}`;
    try {
      const { code, out } = await cli(own, ['validate']);
      assert.equal(code, 0);
      assert.match(out, /\(alerts also to: Shop manager \(es\)\)/);
      assert.match(out, /Alerts go to: Client A hook \(en\), Agency\n/);
      assert.match(out, /cannot run checks: Agency$/m);
      assert.equal((await cli(own, ['test-alerts', '--all'])).code, 0);
      assert.deepEqual(received.sort(), [
        '/agency 🔔 JourneyGuard · Client A: Δοκιμαστικό μήνυμα: εδώ θα λαμβάνετε ειδοποίηση όταν μια διαδρομή χαλάσει ή διορθωθεί | Κανάλι ειδοποιήσεων',
        '/client-a 🔔 JourneyGuard · Client A: Test message: you will get an alert here when a journey breaks or recovers | Alert channel',
        '/manager 🔔 JourneyGuard · Client A: Mensaje de prueba: aquí recibirás un aviso cuando un recorrido falle o se recupere | Canal de alertas',
      ]);
    } finally {
      hook.close();
    }
  });

  test('validate and test-alerts do not print a secret that stands under the wrong key', async () => {
    const swapped = (channel: string) => `
alerts: [${channel}]
sites: [{ name: A, url: "https://a.example", journeys: [{ preset: website }] }]
`;
    const smtp = 'smtp://user:SMTPSECRET@127.0.0.1:1';
    const shown = [
      await cli(swapped('{ type: telegram, botToken: "4242", chatId: "123456789:AAFSECRETsecretSECRETsecretSECRET12" }'), ['validate']),
      await cli(swapped(`{ type: email, smtp: "${smtp}", from: a@a.example, to: "${smtp}" }`), ['validate']),
      await cli(swapped(`{ type: email, smtp: "${smtp}", from: a@a.example, to: "${smtp}" }`), ['test-alerts']),
    ];
    assert.deepEqual(shown.map((r) => r.code), [0, 0, 1]);
    assert.doesNotMatch(shown.map((r) => r.out + r.err).join('\n'), /SECRET/);
    assert.match(shown[0]!.out, /Alerts go to: telegram\n/);
  });

  test('test-alerts sends to the global channels, --site and --all to the others, each with a site it belongs to', async () => {
    const received: string[] = [];
    const hook = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push(`${req.url} ${(JSON.parse(body) as { site: { name: string } }).site.name}`);
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    try {
      const plain = await cli(yaml(port), ['test-alerts']);
      assert.equal(plain.code, 0);
      assert.deepEqual(received.splice(0), ['/agency Client A']);
      assert.match(plain.out, /Not tested: 2 channels that only sites use \(Shop manager, Client A hook\)/);
      assert.match(plain.out, /test-alerts --site "Client A"/);
      assert.equal((await cli(yaml(port), ['test-alerts', '--site', 'Client B'])).code, 0);
      assert.deepEqual(received.splice(0), ['/client-a Client B']);
      assert.equal((await cli(yaml(port), ['test-alerts', '--all'])).code, 0);
      assert.deepEqual(received.splice(0).sort(), ['/agency Client A', '/client-a Client A', '/manager Client A']);
      const silent = await cli(yaml(port), ['test-alerts', '--site', 'Client C']);
      assert.deepEqual([silent.code, received.length], [2, 0]);
      assert.match(silent.err, /"Client C" has no alert channel/);
      const unknown = await cli(yaml(port), ['test-alerts', '--site', 'Client Z']);
      assert.equal(unknown.code, 2);
      assert.match(unknown.err, /No site named "Client Z"/);
      assert.equal((await cli(yaml(port), ['test-alerts', '--site', 'Client B', '--all'])).code, 2);
      // Without a global channel nothing is sent to a client by surprise.
      const noGlobal = await cli(yaml(port).replace(/^alerts:\n.*\n/m, ''), ['test-alerts']);
      assert.deepEqual([noGlobal.code, received.length], [2, 0]);
      assert.match(noGlobal.err, /No global alert channel/);
      assert.match(noGlobal.out, /test-alerts --all/);
    } finally {
      hook.close();
    }
  });
});

describe('the dashboard says who was not reached', () => {
  const run = { id: 'r', siteId: 'a', journeyId: 'j', status: 'passed', startedAt: new Date().toISOString(), durationMs: 1, stages: [], hints: [], info: {} } as unknown as RunResult;
  const view = (extra: Partial<JourneyView>, journeyId = 'j'): JourneyView => ({ siteId: 'a', siteName: 'A', siteUrl: 'https://a.example', journeyId, journeyName: journeyId, intervalMs: 1, latest: run, history: [], ...extra });
  const opts = { lang: 'en' as const, artifactSrc: () => undefined, alertNotes: true };

  test('the channels that refused the last message, escaped, in every language; never in a report', () => {
    const views = [view({ undelivered: ['Client A', '<b>'] })];
    assert.match(renderSites(views, opts), /The last alert did not reach: Client A, &lt;b&gt;/);
    assert.match(renderSites(views, { ...opts, lang: 'el' }), /Η τελευταία ειδοποίηση δεν έφτασε/);
    assert.match(renderSites(views, { ...opts, lang: 'es' }), /La última alerta no llegó/);
    assert.doesNotMatch(renderSites(views, { ...opts, alertNotes: undefined }), /Client A/);
    assert.match(renderSites([view({ undelivered: ['Client A'], latest: undefined })], opts), /did not reach/);
  });

  test('a message that waits for the end of quiet hours, in the time zone of the site; never in a report', () => {
    const views = [view({ waiting: '2026-12-22T06:00:00.000Z', timezone: 'Europe/Athens' })];
    assert.match(renderSites(views, opts), /A message about this waits for the end of quiet hours \(22 Dec 2026, 08:00 EET\)\./);
    assert.match(renderSites(views, { ...opts, lang: 'el' }), /περιμένει να τελειώσουν οι ώρες ησυχίας \(22 Δεκ/);
    assert.match(renderSites(views, { ...opts, lang: 'es' }), /espera a que terminen las horas de silencio \(22 dic/);
    assert.doesNotMatch(renderSites(views, { ...opts, alertNotes: undefined }), /quiet hours/);
  });

  test('a silent site says so once; a silent journey among others says so itself', () => {
    const both = renderSites([view({ silent: true }), view({ silent: true }, 'k')], opts);
    assert.equal(both.match(/Alerts are switched off for this site/g)?.length, 1);
    const one = renderSites([view({ silent: true }), view({}, 'k')], opts);
    assert.match(one, /Alerts are switched off for this journey/);
    assert.doesNotMatch(one, /for this site/);
  });
});

test('every file in examples/ is valid', async () => {
  const dir = fileURLToPath(new URL('../../examples/', import.meta.url));
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.yml'))) {
    const text = await readFile(path.join(dir, file), 'utf8');
    const env = Object.fromEntries([...text.matchAll(/\$\{([A-Z0-9_]+)/gi)].map((m) => [m[1]!, `value-of-${m[1]!}`]));
    const config = await loadConfig(path.join(dir, file), env);
    const sites = resolveSites(config);
    assert.ok(sites.length, file);
    if (file === 'agency.yml') {
      assert.deepEqual(sites.map((s) => names(s.alerts)), [['Client A', 'Agency Discord', 'Agency support'], ['Client A', 'Agency Discord', 'Agency support'], ['Client B']]);
      assert.deepEqual(sites.map((s) => s.alerts[0]!.language), [undefined, undefined, 'en']);
    }
  }
});
