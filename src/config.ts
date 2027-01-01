import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { parseDocument } from 'yaml';
import type { AlertConfig, Config, JourneyConfig, Language, MaintenanceWindow, Settings, SiteConfig, Step } from './types.js';
import { STEP_ACTIONS } from './types.js';
import { closest, deepInterpolate, isPrivateHost, looksSecret, parseDuration, quoted, repeated } from './util.js';
import { addressNotes, PRESET_NAMES, PRESET_OPTIONS, optInElsewhere, uselessOptions } from './presets/index.js';
import { destinationKey } from './alerts/routing.js';
import { readAddresses } from './alerts/addresses.js';
import { FEW_FREE_MINUTES, freeMinutes, hoursText, isTimeZone, looksSwapped, looksSwappedQuiet, parseQuietHours, parseRemindEvery, parseWindow, windowLength, windowText, quietRange } from './timewindow.js';
import { VERSION } from './version.js';

export const DEFAULT_SETTINGS: Settings = {
  interval: '15m',
  timeout: '30s',
  retries: 1,
  safeMode: true,
  language: 'en',
  dataDir: './journeyguard-data',
  keepRuns: 200,
  userAgentSuffix: `JourneyGuard/${VERSION} (+https://github.com/nxdpro/journeyguard)`,
  headers: { 'X-JourneyGuard': '1' },
  viewport: { width: 1366, height: 900 },
  browser: { headless: true },
  report: { poweredBy: true },
  dashboard: { host: '127.0.0.1', port: 8080 },
  remindEvery: 86_400_000,
};

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

const ALERT_TYPES = ['telegram', 'discord', 'slack', 'email', 'webhook'] as const;
const LANGUAGES: Language[] = ['en', 'el', 'es'];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** HTTP header values must be strings; numbers from YAML are converted, anything else is an error. */
function normalizeHeaders(value: unknown, where: string, problems: string[]): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (!isObject(value)) {
    problems.push(`${where}: expected a mapping of header names to values`);
    return {};
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(k)) {
      problems.push(`${where}: ${repeated(k) ?? 'one of the names'} is not a valid header name`);
      continue;
    }
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      const value = String(v).trim();
      if (/[\r\n]/.test(value)) problems.push(`${where}.${k}: header values cannot contain line breaks`);
      else out[k] = value;
    } else problems.push(`${where}.${k}: header values must be text`);
  }
  return out;
}

function isHttpUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function validateStep(step: unknown, where: string, problems: string[]): void {
  if (!isObject(step)) {
    problems.push(`${where}: each step must be an object such as { goto: "/" }`);
    return;
  }
  const actions = Object.keys(step).filter((k) => (STEP_ACTIONS as readonly string[]).includes(k));
  if (actions.length !== 1) {
    problems.push(
      `${where}: a step needs exactly one action (${STEP_ACTIONS.join(', ')}); found ${actions.length ? actions.join(', ') : 'none'}`,
    );
    return;
  }
  const action = actions[0]!;
  const value = step[action];
  if (value === undefined || value === null || value === '') problems.push(`${where}.${action}: value is required`);
  if ((action === 'fill' || action === 'select') && (!isObject(value) || !value.selector || value.value === undefined)) {
    problems.push(`${where}.${action}: expected { selector, value }`);
  }
  if (action === 'press' && (!isObject(value) || typeof value.key !== 'string')) {
    problems.push(`${where}.press: expected { key, selector? }`);
  }
  if (step.timeout !== undefined) {
    try {
      parseDuration(step.timeout as string, 'timeout');
    } catch (e) {
      problems.push(`${where}.timeout: ${(e as Error).message}`);
    }
  }
}

export { isPrivateHost };

const INBOX_KEYS = ['host', 'port', 'user', 'password', 'folder', 'tls', 'wait', 'delete'];
/** A whole value that is one variable and nothing else: no default, because a default is a password in the file. */
const ONLY_A_VARIABLE = /^\$\{([A-Z0-9_]+)\}$/i;

/**
 * Checks the "inbox" block of a contact-form journey and fills in its defaults.
 * `raw` is the block before variables were replaced: the password must be a variable there.
 */
function validateInbox(j: Record<string, unknown>, where: string, problems: string[], warnings: string[], raw: unknown): void {
  const inbox = j.inbox;
  const at = `${where}.inbox`;
  if (j.preset !== 'contact-form') {
    problems.push(`${at}: an inbox can only be set on a contact-form journey`);
    return;
  }
  if (!isObject(inbox)) {
    // No one-line { ... } example here: YAML refuses ${...} inside braces unless it is quoted.
    problems.push(`${at}: expected a block with one setting per line: host, user and password (the password as a variable such as \${JG_INBOX_PASSWORD}); see examples/contact-form-inbox.yml`);
    return;
  }
  const rawInbox = isObject(raw) ? raw : {};
  const before = problems.length;
  for (const k of Object.keys(inbox)) if (!INBOX_KEYS.includes(k)) problems.push(`${at}: unknown setting "${k}" (known: ${INBOX_KEYS.join(', ')})`);
  const unset = (k: string) => (typeof rawInbox[k] === 'string' ? /\$\{([A-Z0-9_]+)/i.exec(rawInbox[k])?.[1] : undefined);

  for (const k of ['host', 'user'] as const) {
    const v = inbox[k];
    if (typeof v === 'string' && v.trim()) inbox[k] = v.trim();
    else problems.push(unset(k) ? `${at}.${k}: the environment variable ${unset(k)} is not set` : `${at}.${k}: required`);
  }
  if (typeof inbox.host === 'string' && /[\s/]|^[a-z]+:/i.test(inbox.host)) problems.push(`${at}.host: write only the name of the mail server, e.g. imap.example.com`);

  // The password is never repeated in a message, whatever was written.
  const rawPassword = rawInbox.password;
  const variable = typeof rawPassword === 'string' ? ONLY_A_VARIABLE.exec(rawPassword.trim())?.[1] : undefined;
  if (rawPassword === undefined || rawPassword === null || rawPassword === '') problems.push(`${at}.password: required; write it as a variable, e.g. password: \${JG_INBOX_PASSWORD}`);
  else if (!variable) {
    problems.push(`${at}.password: a password written into the file is refused. Write password: \${JG_INBOX_PASSWORD} here and put the real password in that variable (for example in the .env file next to this file)`);
  } else if (typeof inbox.password === 'boolean') inbox.password = String(inbox.password);
  else if (typeof inbox.password !== 'string' || !inbox.password) problems.push(`${at}.password: the environment variable ${variable} is not set`);

  if (inbox.tls === undefined || inbox.tls === null) inbox.tls = true;
  if (typeof inbox.tls !== 'boolean') problems.push(`${at}.tls: use true or false`);
  if (inbox.port === undefined || inbox.port === null || inbox.port === '') inbox.port = inbox.tls === false ? 143 : 993;
  inbox.port = Number(inbox.port);
  if (!Number.isInteger(inbox.port) || (inbox.port as number) < 1 || (inbox.port as number) > 65535) problems.push(`${at}.port: must be a port number (usually 993)`);
  if (inbox.folder === undefined || inbox.folder === null || inbox.folder === '') inbox.folder = 'INBOX';
  if (typeof inbox.folder !== 'string') problems.push(`${at}.folder: must be the name of a folder, e.g. INBOX`);
  if (inbox.delete === undefined || inbox.delete === null) inbox.delete = true;
  if (typeof inbox.delete !== 'boolean') problems.push(`${at}.delete: use true or false`);
  if (inbox.wait === undefined || inbox.wait === null || inbox.wait === '') inbox.wait = '3m';
  try {
    const ms = parseDuration(inbox.wait as string, 'wait');
    if (ms < 1_000 || ms > 15 * 60_000) problems.push(`${at}.wait: must be between 1s and 15m (3m suits most sites)`);
  } catch (e) {
    problems.push(`${at}.wait: ${(e as Error).message}`);
  }
  // The form's copy or automatic reply to the visitor carries the code too; it must not arrive in the checked mailbox.
  const visitor = isObject(j.options) && typeof j.options.email === 'string' ? j.options.email.trim().toLowerCase() : '';
  if (visitor && typeof inbox.user === 'string' && visitor === inbox.user.toLowerCase()) {
    problems.push(`${where}.options.email: must not be the mailbox that "inbox" checks (${inbox.user}), because the form's automatic reply to the visitor would arrive there and could not be told apart from the notification. Leave "email" out, or use an address that is not delivered to that mailbox`);
  }
  // With submit: false nothing is sent, the mailbox is never used and a retry is harmless.
  const sends = !(isObject(j.options) && (j.options.submit === false || j.options.submit === 'false'));
  if (sends && j.retries !== undefined && j.retries !== 0) problems.push(`${where}.retries: must be 0 (or left out) when "inbox" is set, because a retry would send the form a second time`);

  if (inbox.tls === false && typeof inbox.host === 'string' && problems.length === before) {
    if (isPrivateHost(inbox.host)) warnings.push(`${at}: tls is off, so the mailbox password travels unencrypted to ${inbox.host}. That is acceptable only for a test server on your own machine or network.`);
    else problems.push(`${at}.tls: an unencrypted connection is only accepted for localhost and private test servers; ${inbox.host} needs tls: true (port 993)`);
  }
}

function validateJourney(j: unknown, where: string, problems: string[], warnings: string[] = [], raw?: unknown): void {
  if (!isObject(j)) {
    problems.push(`${where}: journey must be an object`);
    return;
  }
  const hasPreset = typeof j.preset === 'string';
  const hasSteps = Array.isArray(j.steps);
  const hasStages = Array.isArray(j.stages);
  if (!hasPreset && !hasSteps && !hasStages) {
    problems.push(`${where}: set either "preset" (${PRESET_NAMES.join(', ')}) or "steps"`);
  }
  if (hasPreset && !PRESET_NAMES.includes(j.preset as string)) {
    problems.push(`${where}.preset: unknown preset${repeated(j.preset) ? ` ${quoted(j.preset)}` : ''} (available: ${PRESET_NAMES.join(', ')})`);
  }
  if (hasPreset && isObject(j.options)) warnings.push(...[...uselessOptions(j.preset as string, j.options, PRESET_OPTIONS[j.preset as string] ?? []), ...addressNotes(j.preset as string, j.options)].map((note) => `${where}.options.${note}`));
  if (!hasPreset && typeof j.name !== 'string') problems.push(`${where}: custom journeys need a "name"`);
  if (hasSteps) (j.steps as unknown[]).forEach((s, i) => validateStep(s, `${where}.steps[${i}]`, problems));
  if (hasStages) {
    (j.stages as unknown[]).forEach((st, i) => {
      if (!isObject(st) || typeof st.name !== 'string' || !Array.isArray(st.steps)) {
        problems.push(`${where}.stages[${i}]: expected { name, steps: [...] }`);
        return;
      }
      (st.steps as unknown[]).forEach((s, k) => validateStep(s, `${where}.stages[${i}].steps[${k}]`, problems));
    });
  }
  if (j.retries !== undefined && !(Number.isInteger(j.retries) && (j.retries as number) >= 0 && (j.retries as number) <= 5)) {
    problems.push(`${where}.retries: must be a whole number between 0 and 5`);
  }
  if (j.interval !== undefined) {
    try {
      parseDuration(j.interval as string, 'interval');
    } catch (e) {
      problems.push(`${where}.interval: ${(e as Error).message}`);
    }
  }
  // An option that only switches something off must not be ignored because of how "off" is written (no, off, 0).
  const memory = isObject(j.options) ? j.options.paymentMemory : undefined;
  if (memory !== undefined && memory !== null && !['true', 'false'].includes(String(memory))) problems.push(`${where}.options.paymentMemory: use true or false`);
  if (j.inbox !== undefined && j.inbox !== null) validateInbox(j, where, problems, warnings, isObject(raw) ? raw.inbox : undefined);
  else delete j.inbox;
}

/** The first variable in a value as it was written, before variables were replaced; also inside a list. */
const variableIn = (raw: unknown): string | undefined => /\$\{([A-Z0-9_]+)/i.exec(JSON.stringify(raw) ?? '')?.[1];

/**
 * What the owner wrote, for repeating it in a message: a variable by its name, never by its value.
 * Undefined for an address or a token written into the file, and for a list or a block: the place in the file has to do then.
 */
function written(value: unknown, raw: unknown): string | undefined {
  const variable = variableIn(raw);
  const text = String(variable ? raw : value).trim();
  return typeof value !== 'object' && (variable ? !looksSecret(text) : repeated(text)) ? text : variable ? `\${${variable}}` : undefined;
}

const quotedName = (name: string | undefined) => (name ? `"${name}"` : 'this entry');

/**
 * A channel that is indented one level too deep ("- - type: ...", or a name with the channel below it). Known by
 * its form: apart from the recipients, which are text, no setting of a channel is a list or a block.
 */
function isTooDeep(a: unknown): boolean {
  return Array.isArray(a) || (isObject(a) && isEmpty(a.type) && Object.values(a).flat().some((v) => isObject(v)));
}

/** "a", "a and b", "a, b and c". */
const listed = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : String(items[0]));

/**
 * Names what stands under "from:" and "to:" and is not an email address as it is written: two addresses without a
 * comma (also on two lines without a dash), words after an address, an address in quotation marks. Up to 0.3.0 the
 * mail library sent to the first address in such an entry and said nothing; the one in use now refuses the entry.
 * A file from before has to keep telling the same people, so the addresses in the entry are used (see sendEmail),
 * and the owner learns here how to write them.
 */
function warnAddresses(a: Record<string, unknown>, where: string, warnings: string[], rawAlert: unknown): void {
  const raw = isObject(rawAlert) ? rawAlert : {};
  // What a variable holds is never repeated, only its name. Neither is what may be the address of a server that
  // got under the wrong key: there is a password in it.
  const isHidden = (value: unknown, rawValue: unknown) => variableIn(rawValue) !== undefined || typeof value === 'object' || looksSecret(String(value));
  const shown = (value: unknown, rawValue: unknown, text: string, otherwise: string) => {
    if (!isHidden(value, rawValue)) return repeated(text) ?? otherwise;
    const own = written(value, rawValue);
    return own === undefined ? otherwise : `"${own}"`;
  };
  const inIt = (count: number) => (count > 1 ? `the ${count} addresses in it` : 'the address in it');
  const notOne = 'is not one email address as it is written';

  // One sender: the first address that stands there.
  const sender = readAddresses(a.from);
  if (sender.unread.length) {
    const first = sender.mailboxes[0]?.address;
    const told = first === undefined || isHidden(a.from, raw.from) || !repeated(first) ? (sender.mailboxes.length > 1 ? 'the first address in it' : 'the address in it') : first;
    warnings.push(
      `${where}.from: ${shown(a.from, raw.from, String(a.from).trim().replace(/\s+/g, ' '), 'this value')} ${
        first === undefined
          ? 'is not an email address, and a message cannot be sent without one: this channel cannot send. Write it like "JourneyGuard <monitor@example.com>"'
          : `${notOne}; mail is sent as ${told}. Write the address alone or as "JourneyGuard <address>"`
      }`,
    );
  }

  const values = [a.to].flat();
  const rawValues = [raw.to].flat();
  const advice = 'Write an address alone or as "Name <address>", and put a comma between two of them';
  const nowhere = 'is not an email address, so no mail can go there. Write it like owner@example.com';
  values.forEach((value, i) => {
    const { mailboxes, unread } = readAddresses(value);
    if (!unread.length) return;
    const otherwise = values.length > 1 ? 'one of the entries' : 'this value';
    if (isHidden(value, rawValues[i])) {
      warnings.push(`${where}.to: ${shown(value, rawValues[i], '', otherwise)} ${mailboxes.length ? `${notOne}; mail goes to ${inIt(mailboxes.length)}. ${advice}` : nowhere}`);
      return;
    }
    for (const { text, found } of unread) {
      const told = found.some((one) => !repeated(one)) ? inIt(found.length) : listed(found);
      warnings.push(`${where}.to: ${repeated(text) ?? otherwise} ${found.length ? `${notOne}; mail goes to ${told}. ${advice}` : nowhere}`);
    }
  });
}

function validateAlert(a: unknown, where: string, problems: string[], warnings: string[], rawAlert?: unknown): void {
  if (isTooDeep(a)) {
    problems.push(`${where}: this is indented one level too deep. Write every channel directly under "alerts:", with one dash: "- type: telegram" and its other settings below "type:". A channel that is defined in another place is written as its name: "- Client A"`);
    return;
  }
  if (!isObject(a) || !ALERT_TYPES.includes(a.type as (typeof ALERT_TYPES)[number])) {
    problems.push(`${where}.type: must be one of ${ALERT_TYPES.join(', ')}`);
    return;
  }
  const need = (keys: string[]) => {
    for (const k of keys) {
      // A recipient whose variable is not set would be left out without a word, also when there are others.
      // With "${SECOND:-}" the owner says that this one may be missing.
      const values = [a[k]].flat();
      const rawValues = [isObject(rawAlert) ? rawAlert[k] : undefined].flat();
      const mayBeMissing = (raw: unknown) => values.length > 1 && /:-\}\s*$/.test(String(raw));
      const envVar = values.map((v, i) => (v || mayBeMissing(rawValues[i]) ? undefined : variableIn(rawValues[i]))).find(Boolean);
      if (!envVar && values.some(Boolean)) continue;
      problems.push(
        envVar
          ? `${where}.${k}: the environment variable ${envVar} is not set`
          : `${where}: "${k}" is required for ${String(a.type)} alerts`,
      );
    }
  };
  switch (a.type) {
    case 'telegram':
      need(['botToken', 'chatId']);
      break;
    case 'discord':
    case 'slack':
      need(['webhookUrl']);
      break;
    case 'webhook':
      need(['url']);
      break;
    case 'email': {
      const before = problems.length;
      need(['smtp', 'from', 'to']);
      if (problems.length === before) warnAddresses(a, where, warnings, rawAlert);
      break;
    }
  }
  if (!isEmpty(a.language) && !LANGUAGES.includes(a.language as Language)) {
    // Older versions ignored this key: a file from before has to keep loading.
    const language = isObject(rawAlert) ? written(a.language, rawAlert.language) : undefined;
    warnings.push(`${where}.language: ${language ? `"${language}"` : 'this value'} is not known here, use en, el or es; this channel gets the language of the settings`);
    delete a.language;
  }
  if (isEmpty(a.language)) delete a.language;
  if (typeof a.name === 'object' && a.name !== null) {
    warnings.push(`${where}.name: ignored, because a name is one line of text, e.g. name: Client A`);
    delete a.name;
  }
}

/** A site or a journey that may have its own list of channels, with its place in the file for messages. */
interface AlertPlace {
  where: string;
  owner: Record<string, unknown>;
  raw: unknown;
}

const sameName = (name: unknown) => String(name).trim().toLowerCase();
const isEmpty = (v: unknown) => v === undefined || v === null || v === '';

/**
 * Checks every list of channels in the file: the global one, those of the sites and those of the
 * journeys. In the lists of sites and journeys, a name is replaced by the channel it names. Returns
 * the global channels.
 */
function validateAlerts(data: Record<string, unknown>, raw: Record<string, unknown>, problems: string[], warnings: string[]): AlertConfig[] {
  const rawList = (v: unknown, key: string): unknown[] => (isObject(v) && Array.isArray(v[key]) ? (v[key] as unknown[]) : []);
  const objects = (list: unknown) => (Array.isArray(list) ? list : []).map((o, i) => [o, i] as const).filter((e): e is [Record<string, unknown>, number] => isObject(e[0]));

  const sites = objects(data.sites).map(([owner, i]): AlertPlace => ({ where: `sites[${i}]`, owner, raw: rawList(raw, 'sites')[i] }));
  const journeysOf = (site: AlertPlace) =>
    objects(site.owner.journeys).map(([owner, k]): AlertPlace => ({ where: `${site.where}.journeys[${k}]`, owner, raw: rawList(site.raw, 'journeys')[k] }));

  const defined: { at: string; channel: AlertConfig; shown: string | undefined }[] = [];
  /** Names of channels that have a problem of their own: using such a name is not a second mistake. */
  const faulty = new Set<string>();
  const define = (a: unknown, at: string, rawAlert: unknown) => {
    const before = problems.length;
    validateAlert(a, at, problems, warnings, rawAlert);
    if (problems.length === before) defined.push({ at, channel: a as AlertConfig, shown: written((a as AlertConfig).name, isObject(rawAlert) ? rawAlert.name : undefined) });
    else if (isObject(a) && !isEmpty(a.name)) faulty.add(sameName(a.name));
  };

  /** A natural slip in the short form: the address of a channel where its name, or the channel, belongs. */
  const addressAsName = (at: string, shown: string | undefined) =>
    `${at}: ${shown ? `"${shown}"` : 'this entry'} is an address or a token, not the name of a channel. Define the channel with "type:" and write this value under its own key ("webhookUrl:", "url:", "botToken:" or "smtp:")`;

  // Anything but a list has always been ignored here, and a file that loads today has to keep loading.
  const global = Array.isArray(data.alerts) ? (data.alerts as unknown[]) : [];
  global.forEach((a, i) => {
    const rawAlert = rawList(raw, 'alerts')[i];
    if (typeof a === 'string' && looksSecret(a)) problems.push(addressAsName(`alerts[${i}]`, written(a, rawAlert)));
    else if (typeof a === 'string') {
      problems.push(`alerts[${i}]: ${quotedName(written(a, rawAlert))} is a name, not a channel. Channels are defined here with "type:"; a name can only be used under a site's or a journey's "alerts:"`);
    } else define(a, `alerts[${i}]`, rawAlert);
  });
  if (isObject(data.settings) && !isEmpty(data.settings.alerts)) {
    warnings.push('settings.alerts: ignored in this place. Move "alerts" out of settings, to the top level of the file (next to "sites:")');
  }
  const misplaced = 'this switch belongs to a site; write it under the site, next to its "journeys:"';
  if (data.globalAlerts !== undefined) problems.push(`globalAlerts: ${misplaced}`);
  if (isObject(data.settings) && data.settings.globalAlerts !== undefined) problems.push(`settings.globalAlerts: ${misplaced}`);

  const references: { at: string; name: string; raw: unknown; use: (channel: AlertConfig) => void }[] = [];
  /** Always ignored in this place: a file from before keeps loading, and its owner learns where the key works. */
  const noLanguageHere = ({ where, owner }: AlertPlace, what: string) => {
    if (!isEmpty(owner.language)) warnings.push(`${where}.language: ignored, a ${what} has no language of its own. Put "language:" on the alert channels whose readers need another language than settings.language`);
  };
  const checkList = ({ where, owner, raw: rawOwner }: AlertPlace) => {
    if (isEmpty(owner.alerts)) {
      delete owner.alerts;
      return;
    }
    if (!Array.isArray(owner.alerts)) {
      problems.push(`${where}.alerts: expected a list of channels (each with "type:") or of channel names, e.g. alerts: [Client A]`);
      return;
    }
    const list = owner.alerts as unknown[];
    list.forEach((a, i) => {
      const at = `${where}.alerts[${i}]`;
      const rawAlert = rawList(rawOwner, 'alerts')[i];
      if (isObject(a) && !isTooDeep(a) && isEmpty(a.type) && !isEmpty(a.name)) {
        const name = written(a.name, isObject(rawAlert) ? rawAlert.name : undefined);
        problems.push(`${at}: "type:" is missing. To use a channel that is defined in another place, write only its name${name ? ` (- ${name})` : ''}; to define a channel here, add its "type:"`);
      } else if (isObject(a) || Array.isArray(a)) define(a, at, rawAlert);
      else if (isEmpty(a)) {
        const variable = variableIn(rawAlert);
        problems.push(variable ? `${at}: the environment variable ${variable} is not set` : `${at}: this entry is empty; write the name of a channel, or define one with "type:"`);
      } else references.push({ at, name: String(a).trim(), raw: rawAlert, use: (channel) => (list[i] = channel) });
    });
  };

  for (const site of sites) {
    const { where, owner } = site;
    const journeys = journeysOf(site);
    checkList(site);
    noLanguageHere(site, 'site');
    for (const j of journeys) {
      checkList(j);
      noLanguageHere(j, 'journey');
      if (j.owner.globalAlerts !== undefined) problems.push(`${j.where}.globalAlerts: this switch belongs to the site; move it up, next to "journeys:"`);
    }
    // More recipients is the safe side: only an explicit false leaves the global channels out.
    const only = owner.globalAlerts;
    if (isEmpty(only) || only === true || only === 'true') owner.globalAlerts = true;
    else if (only === false || only === 'false') owner.globalAlerts = false;
    else problems.push(`${where}.globalAlerts: use true or false`);
    const active = journeys.filter((j) => j.owner.enabled !== false);
    const untold = active.filter((j) => !(Array.isArray(j.owner.alerts) && j.owner.alerts.length));
    if (owner.globalAlerts === false && owner.alerts === undefined && untold.length) {
      const who = untold.length === active.length ? 'this site' : untold.map((j) => `${j.where}${repeated(j.owner.name ?? j.owner.preset) ? ` (${String(j.owner.name ?? j.owner.preset)})` : ''}`).join(', ');
      problems.push(`${where}: "globalAlerts: false" leaves ${who} without an alert channel. List the site's own channels under "alerts:", or write "alerts: []" if it should really stay silent`);
    }
  }

  const named = new Map<string, typeof defined>();
  for (const d of defined) {
    if (isEmpty(d.channel.name)) continue;
    const key = sameName(d.channel.name);
    const same = named.get(key) ?? [];
    if (!same.some((x) => destinationKey(x.channel) === destinationKey(d.channel))) named.set(key, [...same, d]);
  }
  for (const [key, same] of named) {
    // Two global channels could always share a name; that is only a problem once the name has to mean one of them.
    if (same.length < 2 || (same.every((d) => d.at.startsWith('alerts[')) && !references.some((r) => sameName(r.name) === key))) continue;
    problems.push(`${same[1]!.at}.name: two different channels are named ${same[0]!.shown ? `"${same[0]!.shown}"` : 'the same'} (${same[0]!.at} and ${same[1]!.at}); give them different names so that it is clear which one is meant`);
  }
  const known = [...named.values()].flatMap(([first]) => (first!.shown ? [`"${first!.shown}"`] : []));
  for (const r of references) {
    const found = named.get(sameName(r.name))?.[0];
    if (found) r.use(found.channel);
    else if (faulty.has(sameName(r.name))) continue;
    else if (looksSecret(r.name)) problems.push(addressAsName(r.at, written(r.name, r.raw)));
    else {
      const variable = variableIn(r.raw);
      const name = written(r.name, r.raw);
      problems.push(
        `${r.at}: ${variable ? `the value of "${name}" is not the name of a channel` : `no channel is named ${name ? `"${name}"` : 'like this'}`}` +
          (named.size
            ? `${known.length ? `. Named channels: ${known.join(', ')}` : ''}. Give the channel a "name:" where it is defined, or define it here with "type:"`
            : ` (no channel has a "name:" yet). Add ${variable || !name ? 'a "name:"' : `"name: ${name}"`} to the channel where it is defined, or define it here with "type:"`),
      );
    }
  }
  return global as AlertConfig[];
}

/** Without alerts (`--no-alerts`) the lists are dropped unread: their variables are often not set there. */
function dropAlerts(data: Record<string, unknown>): void {
  for (const site of Array.isArray(data.sites) ? data.sites : []) {
    if (!isObject(site)) continue;
    for (const owner of [site, ...(Array.isArray(site.journeys) ? site.journeys : [])]) {
      if (!isObject(owner)) continue;
      delete owner.alerts;
      delete owner.globalAlerts;
    }
  }
}

/** Other spellings of `timezone`. Unknown keys are not refused, so these would be ignored without a word. */
const TIMEZONE_SLIPS = ['timeZone', 'time_zone', 'tz'];

const SETTINGS_KEYS = [...Object.keys(DEFAULT_SETTINGS), 'timezone', 'quietHours'];
const KNOWN_KEYS = {
  file: ['settings', 'alerts', 'maintenance', 'sites'],
  settings: SETTINGS_KEYS,
  site: ['name', 'url', 'journeys', 'headers', 'interval', 'alerts', 'globalAlerts', 'remindEvery', 'quietHours', 'timezone', 'maintenance'],
  journey: ['name', 'preset', 'options', 'steps', 'stages', 'interval', 'retries', 'enabled', 'inbox', 'alerts', 'remindEvery'],
  channel: ['type', 'name', 'language', 'botToken', 'chatId', 'webhookUrl', 'url', 'smtp', 'from', 'to'],
  dashboard: ['host', 'port', 'password', 'publicUrl'],
  report: ['brandName', 'brandUrl', 'poweredBy'],
  browser: ['executablePath', 'headless'],
  viewport: ['width', 'height'],
  stage: ['name', 'steps'],
  step: [...STEP_ACTIONS, 'name', 'timeout', 'optional'],
};
/** Keys in the wrong place that have a message of their own. */
const EXPLAINED_KEYS: Partial<Record<string, string[]>> = {
  file: ['globalAlerts', 'quietHours', 'timezone', 'remindEvery'],
  settings: ['alerts', 'globalAlerts', 'maintenance', ...TIMEZONE_SLIPS],
  site: ['language'],
  journey: ['language', 'globalAlerts', 'quietHours', 'timezone', 'maintenance'],
};

/**
 * Names every key that JourneyGuard does not know. Older versions ignored them without a word, so they stop
 * nothing; but a slip in "globalAlerts" or "quietHours" decides who is told, and when. Reads the file as it was written.
 */
function warnUnknownKeys(raw: Record<string, unknown>, warnings: string[]): void {
  const look = (value: unknown, kind: keyof typeof KNOWN_KEYS | 'options', where: string, known: string[], preset = '') => {
    if (!isObject(value)) return;
    for (const key of Object.keys(value)) {
      // "x-..." is the usual name for a block that is only there to be repeated with a YAML anchor.
      if (known.includes(key) || EXPLAINED_KEYS[kind]?.includes(key) || key.startsWith('x-')) continue;
      const meant = optInElsewhere(preset, key) ?? closest(key, known);
      const advice =
        kind === 'journey' && PRESET_OPTIONS[String(value.preset)]?.includes(key)
          ? 'write it under "options:"'
          : meant
            ? `did you mean "${meant}"?`
            : kind === 'file' && SETTINGS_KEYS.includes(key)
              ? 'write it under "settings:"'
              : kind === 'channel' && KNOWN_KEYS.site.includes(key)
                ? 'it is set per site or for all sites, not per channel'
                : `known: ${known.join(', ')}`;
      const shown = repeated(key) ? key : 'a key that looks like an address, a token or a password';
      warnings.push(`${where}${shown}: ignored, there is no such setting here (${advice})`);
    }
  };
  const lookIn = (value: unknown, kind: keyof typeof KNOWN_KEYS, where: string) => look(value, kind, where, KNOWN_KEYS[kind]);
  const each = (list: unknown, visit: (value: unknown, i: number) => void) => (Array.isArray(list) ? list.forEach(visit) : undefined);
  const channels = (owner: unknown, where: string) => each(isObject(owner) ? owner.alerts : undefined, (a, i) => lookIn(a, 'channel', `${where}alerts[${i}].`));
  lookIn(raw, 'file', '');
  lookIn(raw.settings, 'settings', 'settings.');
  if (isObject(raw.settings)) for (const block of ['dashboard', 'report', 'browser', 'viewport'] as const) lookIn(raw.settings[block], block, `settings.${block}.`);
  channels(raw, '');
  each(raw.sites, (site, i) => {
    lookIn(site, 'site', `sites[${i}].`);
    channels(site, `sites[${i}].`);
    each(isObject(site) ? site.journeys : undefined, (j, k) => {
      const where = `sites[${i}].journeys[${k}].`;
      lookIn(j, 'journey', where);
      channels(j, where);
      if (!isObject(j)) return;
      // Not there when the preset is written as a variable.
      const options = PRESET_OPTIONS[String(j.preset)];
      if (options) look(j.options, 'options', `${where}options.`, options, String(j.preset));
      each(j.steps, (step, n) => lookIn(step, 'step', `${where}steps[${n}].`));
      each(j.stages, (stage, s) => {
        lookIn(stage, 'stage', `${where}stages[${s}].`);
        each(isObject(stage) ? stage.steps : undefined, (step, n) => lookIn(step, 'step', `${where}stages[${s}].steps[${n}].`));
      });
    });
  });
}

/** Several windows can leave as little time for checks as one that never ends, so they are looked at together, site by site. */
function checkFreeTime(data: Record<string, unknown>, problems: string[], warnings: string[]): void {
  const everywhere = (data.maintenance ?? []) as MaintenanceWindow[];
  const look = (where: string, windows: MaintenanceWindow[], warn: boolean): number => {
    const free = freeMinutes(windows);
    if (!free) problems.push(`${where}: these windows leave no time in the week, so nothing would ever be checked; set "enabled: false" on the journeys instead`);
    else if (free < FEW_FREE_MINUTES && warn) warnings.push(`${where}: these windows leave only ${hoursText(free)} a week for checks. At any other time nobody is told when something breaks`);
    return free;
  };
  const free = look('maintenance', everywhere, true);
  if (!free || !Array.isArray(data.sites)) return;
  data.sites.forEach((site: unknown, i) => {
    if (!isObject(site) || !site.maintenance) return;
    // What the windows for every site leave is said once, not again for each site.
    look(`sites[${i}].maintenance${everywhere.length ? ' (with the windows for every site)' : ''}`, [...everywhere, ...(site.maintenance as MaintenanceWindow[])], free >= FEW_FREE_MINUTES);
  });
}

/**
 * Checks when messages may be sent and when sites are checked (`timezone`, `quietHours`, `remindEvery`,
 * `maintenance`) at every level, and puts the parsed values in their place. Returns the maintenance
 * windows for every site.
 */
function validateTimes(data: Record<string, unknown>, settings: Settings, problems: string[], warnings: string[]): MaintenanceWindow[] {
  // Older versions ignored a `timezone` without a word. A mistake in one stops the file only when the
  // time zone decides something, so that a file from before keeps working.
  const zoneProblems: string[] = [];
  const read = <T>(owner: object, key: string, where: string, parse: (value: unknown) => T, list = problems): T | undefined => {
    const values = owner as Record<string, unknown>;
    let value: T | undefined;
    try {
      value = parse(values[key]);
    } catch (e) {
      list.push(`${where}.${key}: ${(e as Error).message}`);
    }
    if (value === undefined) delete values[key];
    else values[key] = value;
    return value;
  };
  const timeZone = (value: unknown): string | undefined => {
    if (isEmpty(value)) return undefined;
    const name = typeof value === 'string' ? value.trim() : value;
    if (!isTimeZone(name)) throw new Error(`${quoted(value)} is not a time zone name; use an IANA name such as Europe/Athens, Europe/Nicosia, Europe/Madrid or UTC`);
    return name;
  };

  /** True when windows are written there, right or wrong: they need a time zone. */
  const readWindows = (owner: Record<string, unknown>, where: string): boolean => {
    if (isEmpty(owner.maintenance)) {
      delete owner.maintenance;
      return false;
    }
    if (!Array.isArray(owner.maintenance)) {
      problems.push(`${where}: expected a list of windows, e.g. maintenance: [{ every: sunday, from: "03:00", to: "05:00" }]`);
      return true;
    }
    owner.maintenance = (owner.maintenance as unknown[]).map((w, i) => {
      try {
        const window = parseWindow(w);
        if (window.kind === 'weekly' && looksSwapped(window)) warnings.push(`${where}[${i}]: ${windowText(window)} is ${windowLength(window)} without checks each time (did you swap "from" and "to"?)`);
        return window;
      } catch (e) {
        problems.push(`${where}[${i}]: ${(e as Error).message}`);
        return w;
      }
    });
    return (owner.maintenance as unknown[]).length > 0;
  };

  const readQuietHours = (owner: object, where: string) => {
    const quiet = read(owner, 'quietHours', where, parseQuietHours);
    if (quiet && looksSwappedQuiet(quiet)) warnings.push(`${where}.quietHours: ${quietRange(quiet)} holds the messages of the whole day, not those of the night (did you swap "from" and "to"?)`);
    return quiet;
  };

  read(settings, 'timezone', 'settings', timeZone, zoneProblems);
  const zoneIsFaulty = zoneProblems.length > 0;
  if (!readQuietHours(settings, 'settings')) delete settings.quietHours;
  // What the file says: in `settings` the default is already in place.
  const written = isObject(data.settings) ? data.settings : {};
  settings.remindEvery = read(written, 'remindEvery', 'settings', parseRemindEvery) ?? DEFAULT_SETTINGS.remindEvery;

  const planned = readWindows(data, 'maintenance');
  if (!isEmpty(written.maintenance)) problems.push('settings.maintenance: move "maintenance" out of settings, to the top level of the file (next to "sites:")');

  let used = !!settings.quietHours || planned;
  let needsZone = !!settings.quietHours && !settings.timezone;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  list(data.sites).forEach((site: unknown, i) => {
    if (!isObject(site)) return;
    const where = `sites[${i}]`;
    const known = zoneProblems.length;
    const hasZone = !!read(site, 'timezone', where, timeZone, zoneProblems) || zoneProblems.length > known;
    const own = [!!readQuietHours(site, where), readWindows(site, `${where}.maintenance`)].includes(true);
    used ||= own;
    if ((own || planned) && !hasZone && !settings.timezone) needsZone = true;
    read(site, 'remindEvery', where, parseRemindEvery);
    list(site.journeys).forEach((j: unknown, k) => {
      if (!isObject(j)) return;
      read(j, 'remindEvery', `${where}.journeys[${k}]`, parseRemindEvery);
      for (const key of ['quietHours', 'timezone']) {
        if (j[key] !== undefined) (key === 'timezone' ? zoneProblems : problems).push(`${where}.journeys[${k}].${key}: this is set per site or under settings, not per journey`);
      }
      if (!isEmpty(j.maintenance)) problems.push(`${where}.journeys[${k}].maintenance: windows are set per site or at the top level, not per journey (to switch a journey off: "enabled: false")`);
    });
  });
  if (!problems.some((p) => p.includes('maintenance'))) checkFreeTime(data, problems, warnings);
  for (const key of ['quietHours', 'timezone', 'remindEvery']) {
    if (data[key] !== undefined) (key === 'timezone' ? zoneProblems : problems).push(`${key}: write it under "settings:" (for every site) or under a site`);
  }

  if (used || problems.some((p) => /quietHours|maintenance/.test(p))) problems.push(...zoneProblems);
  else warnings.push(...zoneProblems.map((p) => `${p} (ignored: no quiet hours or maintenance windows are set)`));

  const slip = TIMEZONE_SLIPS.find((k) => k in settings);
  if (needsZone && !zoneIsFaulty) {
    problems.push(
      slip
        ? `settings.${slip}: write this key as "timezone" (all lower-case)`
        : 'settings.timezone: required when quietHours or maintenance is used, e.g. timezone: Europe/Athens (the clock of a server is often on UTC, so JourneyGuard does not guess)',
    );
  } else if (slip) warnings.push(`settings.${slip}: ignored. Write this key as "timezone" (all lower-case)`);
  return planned ? (data.maintenance as MaintenanceWindow[]) : [];
}

/** Validates and normalises a parsed config object. Throws ConfigError listing every problem. */
export interface LoadOptions {
  /** Ignore the alerts at every level (e.g. `run --no-alerts` in CI, where alert secrets are absent). */
  skipAlerts?: boolean;
}

export function normalizeConfig(raw: unknown, env: NodeJS.ProcessEnv = process.env, options: LoadOptions = {}): Config {
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!isObject(raw)) throw new ConfigError(['config file is empty or not a YAML mapping']);
  const data = deepInterpolate(raw, env);

  const rawSettings = isObject(data.settings) ? data.settings : {};
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    ...rawSettings,
    headers: { ...DEFAULT_SETTINGS.headers, ...normalizeHeaders(rawSettings.headers, 'settings.headers', problems) },
    viewport: { ...DEFAULT_SETTINGS.viewport, ...(isObject(rawSettings.viewport) ? rawSettings.viewport : {}) },
    browser: { ...DEFAULT_SETTINGS.browser, ...(isObject(rawSettings.browser) ? rawSettings.browser : {}) },
    report: { ...DEFAULT_SETTINGS.report, ...(isObject(rawSettings.report) ? rawSettings.report : {}) },
    dashboard: { ...DEFAULT_SETTINGS.dashboard, ...(isObject(rawSettings.dashboard) ? rawSettings.dashboard : {}) },
  } as Settings;

  for (const key of ['interval', 'timeout'] as const) {
    try {
      parseDuration(settings[key], key);
    } catch (e) {
      problems.push(`settings.${key}: ${(e as Error).message}`);
    }
  }
  if (!LANGUAGES.includes(settings.language)) problems.push('settings.language: use "en", "el" or "es"');
  if (typeof settings.retries !== 'number' || settings.retries < 0 || settings.retries > 5) {
    problems.push('settings.retries: must be a number between 0 and 5');
  }
  // Safe mode fails closed: only an explicit false turns it off (an unset ${VAR} keeps it on).
  const rawSafe = rawSettings.safeMode;
  if (rawSafe === false || rawSafe === 'false') settings.safeMode = false;
  else if (rawSafe === undefined || rawSafe === null || rawSafe === '' || rawSafe === true || rawSafe === 'true') settings.safeMode = true;
  else {
    settings.safeMode = true;
    problems.push('settings.safeMode: use true or false');
  }
  if (!Number.isInteger(Number(settings.retries))) problems.push('settings.retries: must be a whole number');
  settings.retries = Number(settings.retries);
  settings.keepRuns = Number(settings.keepRuns);
  if (!Number.isInteger(settings.keepRuns) || settings.keepRuns < 1) problems.push('settings.keepRuns: must be a whole number of at least 1');
  settings.viewport = { width: Number(settings.viewport.width), height: Number(settings.viewport.height) };
  if (!(settings.viewport.width > 0 && settings.viewport.height > 0)) problems.push('settings.viewport: width and height must be positive numbers');

  if (!settings.dashboard.password && env.JOURNEYGUARD_PASSWORD) settings.dashboard.password = env.JOURNEYGUARD_PASSWORD;
  if (settings.dashboard.password === '' || settings.dashboard.password === undefined || settings.dashboard.password === null) {
    delete settings.dashboard.password;
  } else {
    settings.dashboard.password = String(settings.dashboard.password);
  }
  settings.dashboard.port = Number(settings.dashboard.port);
  if (!Number.isInteger(settings.dashboard.port) || settings.dashboard.port < 0 || settings.dashboard.port > 65535) {
    problems.push('settings.dashboard.port: must be a port number');
  }
  if (settings.dashboard.publicUrl === '') delete settings.dashboard.publicUrl;
  if (settings.dashboard.publicUrl !== undefined && !isHttpUrl(settings.dashboard.publicUrl)) {
    problems.push('settings.dashboard.publicUrl: must start with http:// or https://');
  }
  if (settings.report.brandUrl === '') delete settings.report.brandUrl;
  if (settings.report.brandUrl !== undefined && !isHttpUrl(settings.report.brandUrl)) {
    problems.push('settings.report.brandUrl: must start with http:// or https://');
  }

  const maintenance = validateTimes(data, settings, problems, warnings);

  let alerts: AlertConfig[] = [];
  if (options.skipAlerts) dropAlerts(data);
  else alerts = validateAlerts(data, raw, problems, warnings);

  if (!Array.isArray(data.sites) || data.sites.length === 0) {
    problems.push('sites: add at least one site, e.g. sites: [{ name: My shop, url: https://example.com, journeys: [{ preset: website }] }]');
  } else {
    (data.sites as unknown[]).forEach((s, i) => {
      const where = `sites[${i}]`;
      if (!isObject(s)) {
        problems.push(`${where}: must be an object`);
        return;
      }
      if (typeof s.name !== 'string' || !s.name.trim()) problems.push(`${where}.name: required`);
      if (typeof s.url !== 'string') {
        problems.push(`${where}.url: required`);
      } else {
        try {
          const u = new URL(s.url);
          if (!['http:', 'https:'].includes(u.protocol)) problems.push(`${where}.url: must start with http:// or https://`);
        } catch {
          // A slip in an address has a dot or a slash in it. Anything else got here by mistake, and may be a password.
          problems.push(`${where}.url: ${/[./]/.test(s.url) ? quoted(s.url) : 'this value'} is not a valid URL`);
        }
      }
      // An unset variable (interval: ${INTERVAL}) has always been a mistake here, a key without a value never.
      if (s.interval !== undefined && s.interval !== null) {
        try {
          parseDuration(s.interval as string, 'interval');
        } catch (e) {
          problems.push(`${where}.interval: ${(e as Error).message}`);
        }
      }
      s.headers = normalizeHeaders(s.headers, `${where}.headers`, problems);
      if (!Array.isArray(s.journeys) || s.journeys.length === 0) {
        problems.push(`${where}.journeys: add at least one journey (e.g. - preset: website)`);
      } else {
        const rawSite = Array.isArray(raw.sites) ? (raw.sites as unknown[])[i] : undefined;
        const rawJourneys = isObject(rawSite) && Array.isArray(rawSite.journeys) ? (rawSite.journeys as unknown[]) : [];
        (s.journeys as unknown[]).forEach((j, k) => validateJourney(j, `${where}.journeys[${k}]`, problems, warnings, rawJourneys[k]));
      }
    });
  }

  if (problems.length) throw new ConfigError(problems);
  warnUnknownKeys(raw, warnings);

  return {
    settings,
    warnings,
    alerts,
    maintenance,
    sites: (data.sites as SiteConfig[]).map((s) => ({
      ...s,
      journeys: s.journeys.map((j: JourneyConfig) => ({ ...j, steps: j.steps as Step[] | undefined })),
    })),
  };
}

/**
 * What the YAML parser says and where, without the piece of the file that it quotes: there may be a password in it.
 * For an alias that names nothing (a value that begins with "*") it knows no place.
 */
function yamlProblem(e: Error & { linePos?: [{ line: number; col: number }, ...unknown[]] }, text: string): string {
  const [what, quoted] = e.message.split('\n')[0]!.replace(/ at line \d+, column \d+:?$/, '').split(/(?<=\S): (.*)/) as [string, string?];
  const found = quoted ? text.indexOf(`*${quoted}`) : -1;
  const line = e.linePos?.[0].line ?? (found < 0 ? undefined : text.slice(0, found).split('\n').length);
  return line ? `${what} at line ${line}${e.linePos ? `, column ${e.linePos[0].col}` : ''}` : what;
}

export async function loadConfig(file: string, env: NodeJS.ProcessEnv = process.env, options: LoadOptions = {}): Promise<Config> {
  const abs = path.resolve(file);
  // Secrets that `journeyguard init` wrote to .env next to the config; real environment variables win.
  const dotenv = await readFile(path.join(path.dirname(abs), '.env'), 'utf8').then(
    (text) => parseEnv(text) as NodeJS.ProcessEnv,
    () => ({}) as NodeJS.ProcessEnv,
  );
  env = { ...dotenv, ...env };
  let text: string;
  try {
    text = await readFile(abs, 'utf8');
  } catch {
    throw new ConfigError([`cannot read ${abs} — create one with: journeyguard init https://your-site.com`]);
  }
  const doc = parseDocument(text);
  let raw: unknown;
  try {
    if (doc.errors[0]) throw doc.errors[0];
    raw = doc.toJS();
  } catch (e) {
    // The parser names the place where it gave up, in its own words. The mistake is often the line below.
    throw new ConfigError([`YAML syntax error in ${abs}: ${yamlProblem(e as Error, text)}\n    Usually a line there, or just before or after it, starts too far to the left or to the right.`]);
  }
  const config = normalizeConfig(raw, env, options);
  config.path = abs;
  config.warnings!.unshift(...doc.warnings.map((w) => `YAML: ${yamlProblem(w, text)}`));
  // JOURNEYGUARD_DATA_DIR wins (Docker volumes); relative paths resolve next to the config file.
  config.settings.dataDir = env.JOURNEYGUARD_DATA_DIR
    ? path.resolve(env.JOURNEYGUARD_DATA_DIR)
    : path.resolve(path.dirname(abs), config.settings.dataDir);
  return config;
}
