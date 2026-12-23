import type { AlertConfig, Config, JourneyConfig, Language, ResolvedJourney, ResolvedSite, SiteConfig, Stage } from './types.js';
import { PRESETS } from './presets/index.js';
import { describeStep } from './steps.js';
import { ConfigError } from './config.js';
import { uniqueChannels } from './alerts/routing.js';
import { parseDuration, slugify } from './util.js';

/**
 * Stable identity of a journey, used for its history and alert state. It depends only on the
 * journey's own definition (name, or preset plus the option that tells two of them apart), never
 * on its position in the file or on whether other journeys are enabled.
 */
export function journeyKey(j: JourneyConfig): string {
  if (j.name) return j.name;
  const o = j.options ?? {};
  const discriminator = [o.path, o.productUrl, o.productHandle].find((v) => typeof v === 'string' && v.trim());
  return discriminator ? `${j.preset} ${String(discriminator)}` : (j.preset ?? 'journey');
}

function resolveJourney(site: SiteConfig, j: JourneyConfig, id: string, fallbackInterval: string, lang: Language, siteAlerts: AlertConfig[], remindEvery: number): ResolvedJourney {
  let name: string;
  let stages: Stage[];
  let presetInterval: string | undefined;
  let presetRetries: number | undefined;

  if (j.preset) {
    const built = PRESETS[j.preset]!(j.options ?? {}, { name: site.name, url: site.url, lang, inbox: j.inbox });
    name = j.name ?? built.name;
    stages = built.stages;
    presetInterval = built.defaultInterval;
    presetRetries = built.defaultRetries;
  } else if (j.stages?.length) {
    name = j.name!;
    stages = j.stages;
  } else {
    name = j.name!;
    // Each step of a flat journey is shown as its own stage, matching how owners think about flows.
    stages = (j.steps ?? []).map((s) => ({ name: describeStep(s), steps: [s] }));
  }

  return {
    id,
    name,
    preset: j.preset,
    stages,
    intervalMs: parseDuration(j.interval ?? presetInterval ?? site.interval ?? fallbackInterval),
    retries: j.retries ?? presetRetries,
    alerts: uniqueChannels([...(j.alerts ?? []), ...siteAlerts]),
    remindEveryMs: j.remindEvery ?? site.remindEvery ?? remindEvery,
  };
}

/** A name as people compare it: case and accents do not matter. */
const plainName = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

/** An id holds Latin and Greek letters only: of a name in another alphabet too little is left in it to know the site by. */
const fitsInId = (name: string) => /[\p{L}\p{N}]/u.test(name) && !/[^\P{L}\p{Script=Latin}\p{Script=Greek}]/u.test(name);

/**
 * Whether a person means this site: by its name, also with another spacing or punctuation ("Client A - eShop" for
 * "Client A – eShop"), or by its id. An empty name means none: in a script it is a variable that was not set.
 */
export const isNamed = (site: { name: string; id: string }, name: string): boolean =>
  plainName(site.name) === plainName(name) || site.id === name || (fitsInId(name) && fitsInId(site.name) && site.id === slugify(name));

export function resolveSites(config: Config): ResolvedSite[] {
  const problems: string[] = [];
  const siteIds = new Map<string, string>();
  const resolved = config.sites.map((site) => {
    const id = slugify(site.name);
    if (siteIds.has(id)) problems.push(`sites: "${site.name}" and "${siteIds.get(id)}" would share the id "${id}"; give each site a distinct name`);
    siteIds.set(id, site.name);

    const globalAlerts = site.globalAlerts !== false;
    const alerts = uniqueChannels([...(site.alerts ?? []), ...(globalAlerts ? config.alerts : [])]);

    // IDs are assigned to every journey, enabled or not, before anything is filtered out.
    const journeyIds = new Map<string, string>();
    const journeys: ResolvedJourney[] = [];
    site.journeys.forEach((j, i) => {
      const key = journeyKey(j);
      const jid = slugify(key);
      if (journeyIds.has(jid)) {
        problems.push(`sites "${site.name}".journeys[${i}]: two journeys would share the id "${jid}"; give one of them a distinct "name"`);
        return;
      }
      journeyIds.set(jid, key);
      if (j.enabled === false) return;
      journeys.push(resolveJourney(site, j, jid, config.settings.interval, config.settings.language, alerts, config.settings.remindEvery));
    });
    return {
      id,
      name: site.name,
      url: site.url,
      headers: site.headers ?? {},
      journeys,
      alerts,
      globalAlerts,
      timezone: site.timezone ?? config.settings.timezone,
      quietHours: site.quietHours === undefined ? config.settings.quietHours : (site.quietHours ?? undefined),
      maintenance: [...config.maintenance, ...(site.maintenance ?? [])],
    };
  });
  if (problems.length) throw new ConfigError(problems);
  return resolved;
}
