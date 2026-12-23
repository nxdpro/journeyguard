import type { AlertConfig, Config, ResolvedSite } from '../types.js';

/** The addresses of an email channel, as a list, also when they were written in one line. */
function recipients(a: AlertConfig): string[] {
  return [a.to].flat().flatMap((x) => String(x ?? '').split(',')).map((x) => x.trim()).filter(Boolean);
}

/** Two entries with the same key are the same destination and get one message. */
export function destinationKey(a: AlertConfig): string {
  switch (a.type) {
    case 'telegram':
      return `telegram:${a.botToken}:${a.chatId}`;
    case 'discord':
    case 'slack':
      return `${a.type}:${a.webhookUrl}`;
    case 'webhook':
      return `webhook:${a.url}`;
    case 'email':
      return `email:${a.smtp}|${a.from}|${recipients(a).map((x) => x.toLowerCase()).sort().join(',')}`;
  }
}

/** Keeps the first entry for each destination. Lists are ordered journey, site, global: the most specific one wins. */
export function uniqueChannels(list: AlertConfig[]): AlertConfig[] {
  const seen = new Set<string>();
  return list.filter((a) => {
    const key = destinationKey(a);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * An address, a login or a token, as opposed to a name a person would give: for text that was written where a
 * name belongs, and that must then not be repeated.
 */
export function looksSecret(text: string): boolean {
  return (
    /:\/\/|\S:\S+@\S/.test(text) || // any address, or user:password@host
    /^\s*(bot)?\d{3,}:[\w-]{8,}\s*$/i.test(text) || // a Telegram token
    /[0-9a-f-]{32,}/i.test(text) ||
    (text.match(/[A-Za-z0-9]{20,}/g) ?? []).some((run) => /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run))
  );
}

/**
 * The part of a channel's destination that may be shown. Only what has the form of a chat, an email address or
 * a web address: under a wrong key (botToken and chatId swapped, the mail server under "to:") stands a secret.
 */
function shownDestination(a: AlertConfig): string | undefined {
  if (a.type === 'telegram') return /^(-?\d+|@\w+)$/.exec(String(a.chatId).trim())?.[0];
  if (a.type === 'email') {
    const [first = '', ...others] = recipients(a);
    const address = /^(?:[^<>]*<)?([^\s<>:/@]+@[^\s<>:/@]+)>?$/.exec(first)?.[1];
    return address && !looksSecret(address) ? `${address}${others.length ? ` +${others.length}` : ''}` : undefined;
  }
  // The whole address of a Discord or Slack webhook is the secret; of any other webhook the host tells enough.
  if (a.type === 'webhook' && /^https?:/i.test(String(a.url)) && URL.canParse(a.url!)) return new URL(a.url!).hostname;
  return undefined;
}

/** How a channel is shown in logs, by the commands and on the dashboard. Never a token or a full address of a webhook. */
export function channelLabel(a: AlertConfig): string {
  if (a.name && !looksSecret(String(a.name))) return String(a.name);
  const destination = shownDestination(a);
  return destination ? `${a.type} ${destination}` : a.type;
}

/** Channels that messages of this site can reach: those of its journeys, its own and the global ones. */
function reachedBy(site: ResolvedSite): AlertConfig[] {
  return uniqueChannels([...site.journeys.flatMap((j) => j.alerts), ...site.alerts]);
}

/** The channels in `list` whose destination is not in `other`. */
export function without(list: AlertConfig[], other: AlertConfig[]): AlertConfig[] {
  const known = new Set(other.map(destinationKey));
  return list.filter((a) => !known.has(destinationKey(a)));
}

export const NO_GLOBAL_CHANNEL = 'No global alert channel: nobody will be told if JourneyGuard itself cannot run checks. Add one under the top-level "alerts:".';

/** What the owner should know about who is not told, and about channels that a log cannot tell apart. */
export function routingWarnings(config: Config, sites: ResolvedSite[]): string[] {
  const all = uniqueChannels([...config.alerts, ...sites.flatMap(reachedBy)]);
  if (!all.length) return ['No alerts configured: failures will only show on the dashboard.'];
  const out: string[] = [];
  for (const site of sites) {
    // Without the global channels and with none of its own, a site is silent because the owner wrote so.
    if (!site.globalAlerts) continue;
    const untold = site.journeys.filter((j) => !j.alerts.length);
    if (untold.length && untold.length === site.journeys.length) out.push(`"${site.name}" has no alert channel: its failures will only show on the dashboard.`);
    else for (const j of untold) out.push(`"${site.name}", journey "${j.name}" has no alert channel: its failures will only show on the dashboard.`);
  }
  if (!config.alerts.length) out.push(NO_GLOBAL_CHANNEL);
  const labels = all.map(channelLabel);
  for (const label of new Set(labels.filter((l, i) => labels.indexOf(l) !== i))) {
    out.push(`More than one channel is shown as "${label}": give each its own "name:" so that logs and the dashboard can tell them apart.`);
  }
  return out;
}

export interface TestPlan {
  sends: { site: ResolvedSite; channels: AlertConfig[] }[];
  /** Channels that only sites use and that this choice does not test. */
  leftOut: AlertConfig[];
}

/**
 * Which channels `test-alerts` sends to, and which site each message names. A channel is never sent
 * the name of a site that does not send to it: one client must not read about another. Only a global
 * channel that no site uses gets the name of the first site, because a message has to name one.
 */
export function testPlan(config: Config, sites: ResolvedSite[], choice: { only?: ResolvedSite[]; all?: boolean }): TestPlan {
  const { only } = choice;
  const everything = uniqueChannels([...(only ?? sites).flatMap(reachedBy), ...(only ? [] : config.alerts)]);
  const tested = only || choice.all ? everything : uniqueChannels(config.alerts);
  const bySite = new Map<ResolvedSite, AlertConfig[]>();
  for (const channel of tested) {
    const site = (only ?? sites).find((s) => !without([channel], reachedBy(s)).length) ?? sites[0]!;
    bySite.set(site, [...(bySite.get(site) ?? []), channel]);
  }
  return { sends: [...bySite].map(([site, channels]) => ({ site, channels })), leftOut: without(everything, tested) };
}
