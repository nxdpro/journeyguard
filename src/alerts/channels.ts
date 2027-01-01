import { readFile } from 'node:fs/promises';
import nodemailer from 'nodemailer';
import type { AlertConfig } from '../types.js';
import type { AlertMessage } from './message.js';
import { readAddresses } from './addresses.js';
import { clean, redact, truncate } from '../util.js';

/**
 * How long a channel may take to answer. Checks and messages of all sites wait in one queue, so an
 * address that accepts a connection and never answers must not hold up everybody else.
 */
export const SEND_LIMIT_MS = 30_000;

/** Parts of a webhook's path that are the same for everybody and say nothing about the address. */
const COMMON_PATH_WORDS = new Set(['hook', 'hooks', 'webhook', 'webhooks', 'webhook-test', 'services', 'workflows']);

/** The ways a server may write a part of an address back: as it was sent, decoded, or encoded again. */
function spellings(part: string): string[] {
  try {
    const plain = decodeURIComponent(part);
    const readings = [plain, plain.replaceAll('+', ' ')];
    return [part, ...readings, ...readings.map(encodeURIComponent)];
  } catch {
    return [part]; // a stray percent sign
  }
}

/** The user of the login in the address of a mail server, or its password, as the server gets it. */
const plainPart = (part: string) => spellings(part)[1] ?? part;

/** A login as it is sent to a mail server, which may repeat the line in its refusal: AUTH LOGIN sends the parts, AUTH PLAIN all in one. */
function mailLogin({ username, password }: URL): string[] {
  const [user, pass] = [username, password].map(plainPart);
  // Some servers leave out the "=" at the end when they repeat it.
  return [user!, pass!, `\0${user}\0${pass}`].map((text) => Buffer.from(text).toString('base64')).flatMap((s) => [s, s.replace(/=+$/, '')]);
}

/** AUTH CRAM-MD5 sends the user and a code that is different every time: known by how it begins. */
function withoutCramLogin(text: string, { username }: URL): string {
  const start = `${plainPart(username)} `;
  return username ? text.replace(/[A-Za-z0-9+/]{16,}={0,2}/g, (word) => (Buffer.from(word, 'base64').toString().startsWith(start) ? '***' : word)) : text;
}

/**
 * A text without the secrets of the channel it came from. redact() knows the usual addresses; a server
 * may also repeat the address of any webhook in its answer, whole or only the part that is the secret.
 */
export function withoutSecrets(text: string, a: AlertConfig): string {
  const secrets = [a.botToken, a.webhookUrl, a.url, a.smtp].flatMap((s) => (s ? [String(s)] : []));
  for (const address of [a.webhookUrl, a.url, a.smtp]) {
    if (!address || !URL.canParse(address)) continue;
    const u = new URL(address);
    const segments = u.pathname.split('/').filter((s) => !COMMON_PATH_WORDS.has(s));
    const values = u.search.slice(1).split('&').map((pair) => pair.slice(pair.indexOf('=') + 1));
    if (address === a.smtp) {
      secrets.push(...mailLogin(u));
      text = withoutCramLogin(text, u);
    }
    secrets.push(...[u.pathname + u.search, u.pathname, u.search, u.username, u.password, ...segments, ...values].flatMap(spellings));
  }
  // The longest first, so that a part of an address does not leave the rest of it behind. In any letter case:
  // servers like to answer with an id in capitals.
  const found = secrets.filter((s) => s.length > 3).sort((x, y) => y.length - x.length);
  return redact(found.reduce((out, s) => out.replace(new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '***'), text));
}

async function screenshotBlob(msg: AlertMessage): Promise<Blob | undefined> {
  if (!msg.screenshotPath) return undefined;
  try {
    return new Blob([new Uint8Array(await readFile(msg.screenshotPath))], { type: 'image/png' });
  } catch {
    return undefined;
  }
}

async function post(url: string, limitMs: number, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, method: 'POST', signal: AbortSignal.timeout(limitMs) });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') throw new Error(`no answer within ${limitMs / 1000} seconds`);
    throw e;
  }
}

async function check(res: Response, channel: string, cfg: AlertConfig): Promise<void> {
  if (res.ok) return;
  // Secrets go before the text is cut: half a secret would no longer be recognised.
  const said = (await res.text().catch(() => '')).slice(0, 20_000);
  throw new Error(`${channel} responded HTTP ${res.status}: ${truncate(clean(withoutSecrets(said, cfg)), 200)}`);
}

/** As many lines as fit: every tag is closed on its own line, so none is cut in the middle. */
function wholeLines(html: string, max: number): string {
  if (html.length <= max) return html;
  return `${html.slice(0, html.lastIndexOf('\n', max - 2))}\n…`;
}

export async function sendTelegram(cfg: AlertConfig, msg: AlertMessage, limitMs = SEND_LIMIT_MS): Promise<void> {
  const base = `https://api.telegram.org/bot${cfg.botToken}`;
  const send = (text: string, extra = {}) =>
    post(`${base}/sendMessage`, limitMs, {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.chatId, text, ...extra, disable_web_page_preview: true }),
    });
  let res = await send(wholeLines(msg.telegramHtml, 4000), { parse_mode: 'HTML' });
  // It refuses a text whose markup it does not understand, now and on every later run. Without markup there is nothing to refuse.
  if (res.status === 400) res = await send(truncate(msg.text, 4000));
  await check(res, 'Telegram', cfg);
  // The text alert has been delivered; the screenshot is a bonus, so its failure must not make
  // the whole alert count as failed (that would resend the text on the next run).
  const photo = await screenshotBlob(msg);
  if (photo) {
    const form = new FormData();
    form.set('chat_id', String(cfg.chatId));
    form.set('photo', photo, 'failure.png');
    await post(`${base}/sendPhoto`, limitMs, { body: form }).catch(() => undefined);
  }
}

/** The bar beside a message in Discord: green for good news, blue for a test, amber for what is no outage. The rest is red. */
const COLORS: Partial<Record<AlertMessage['kind'], number>> = { recovery: 0x15803d, 'monitor-recovered': 0x15803d, test: 0x2563eb, 'payment-change': 0xb45309, untested: 0xb45309, 'login-started': 0xb45309 };

export async function sendDiscord(cfg: AlertConfig, msg: AlertMessage, limitMs = SEND_LIMIT_MS): Promise<void> {
  const color = COLORS[msg.kind] ?? 0xb91c1c;
  const photo = await screenshotBlob(msg);
  const payload = {
    username: 'JourneyGuard',
    embeds: [
      {
        title: truncate(msg.title, 250),
        url: msg.link ?? msg.run.siteUrl,
        description: truncate(msg.text.split('\n').slice(2).join('\n'), 4000),
        color,
        image: photo ? { url: 'attachment://failure.png' } : undefined,
        timestamp: msg.run.startedAt,
      },
    ],
  };
  if (photo) {
    const form = new FormData();
    form.set('payload_json', JSON.stringify(payload));
    form.set('files[0]', photo, 'failure.png');
    const res = await post(cfg.webhookUrl!, limitMs, { body: form }).catch(() => undefined);
    if (res?.ok) return;
    // Fall back to a text-only alert if the upload was rejected (e.g. size limits).
    payload.embeds[0]!.image = undefined;
  }
  await check(
    await post(cfg.webhookUrl!, limitMs, { headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }),
    'Discord',
    cfg,
  );
}

export async function sendSlack(cfg: AlertConfig, msg: AlertMessage, limitMs = SEND_LIMIT_MS): Promise<void> {
  await check(
    await post(cfg.webhookUrl!, limitMs, {
      headers: { 'content-type': 'application/json' },
      // In Slack's own markup <!channel> calls everybody and <https://...|text> is a link. Escaped after the cut, so that no "&amp;" is halved.
      body: JSON.stringify({ text: truncate(msg.text, 3000).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }),
    }),
    'Slack',
    cfg,
  );
}

export async function sendWebhook(cfg: AlertConfig, msg: AlertMessage, limitMs = SEND_LIMIT_MS): Promise<void> {
  const { run } = msg;
  await check(
    await post(cfg.url!, limitMs, {
      headers: { 'content-type': 'application/json', 'user-agent': 'JourneyGuard' },
      body: JSON.stringify({
        event: msg.kind,
        quietOutage: msg.quietOutage,
        title: msg.title,
        text: msg.text,
        link: msg.link,
        site: { id: run.siteId, name: run.siteName, url: run.siteUrl },
        journey: { id: run.journeyId, name: run.journeyName },
        status: run.status,
        failedStage: run.failedStage,
        stages: run.stages.map((s) => ({ name: s.name, status: s.status, error: s.error, reason: s.reason })),
        hints: run.hints,
        startedAt: run.startedAt,
        runId: run.id,
      }),
    }),
    'Webhook',
    cfg,
  );
}

export async function sendEmail(cfg: AlertConfig, msg: AlertMessage, limitMs = SEND_LIMIT_MS): Promise<void> {
  // A mail server may think for longer than a webhook, but not for the ten minutes of the default.
  const limits = { connectionTimeout: limitMs, greetingTimeout: limitMs, socketTimeout: limitMs * 2 };
  const isAddress = /^(smtps?|direct):/i.test(String(cfg.smtp));
  const transport = nodemailer.createTransport(isAddress ? { ...limits, url: cfg.smtp! } : cfg.smtp!);
  const attachments = msg.screenshotPath
    ? [{ filename: 'failure.png', path: msg.screenshotPath, cid: 'failure-screenshot' }]
    : [];
  // The mail library refuses an entry that is not an address as it stands, and with such a sender the whole
  // message. The addresses that stand in the entry are told all the same; what it can read goes out as written.
  const sender = readAddresses(cfg.from);
  const recipients = readAddresses(cfg.to);
  await transport.sendMail({
    from: sender.unread.length && sender.mailboxes[0] ? sender.mailboxes[0] : cfg.from,
    to: recipients.unread.some((entry) => entry.found.length) ? recipients.mailboxes : Array.isArray(cfg.to) ? cfg.to.join(', ') : cfg.to,
    subject: msg.title,
    text: msg.text,
    html: msg.emailHtml,
    attachments,
  });
}

export const CHANNELS: Record<AlertConfig['type'], (cfg: AlertConfig, msg: AlertMessage, limitMs?: number) => Promise<void>> = {
  telegram: sendTelegram,
  discord: sendDiscord,
  slack: sendSlack,
  webhook: sendWebhook,
  email: sendEmail,
};
