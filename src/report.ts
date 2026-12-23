import { readFile } from 'node:fs/promises';
import type { ResolvedSite, RunResult, Settings } from './types.js';
import { paymentNotes } from './payments.js';
import { activePause, readPauses } from './pause.js';
import { stateKey, type JourneyState, type Store } from './store.js';
import { LOGO_SVG, page, renderSites, summaryPills, type JourneyView } from './render.js';
import { dateTime, t } from './i18n.js';
import { channelLabel } from './alerts/routing.js';
import { escapeHtml as h } from './util.js';

export async function buildViews(
  sites: ResolvedSite[],
  store: Store,
  nextRunAt?: (siteId: string, journeyId: string) => number | undefined,
): Promise<JourneyView[]> {
  const views: JourneyView[] = [];
  const state = await store.readState();
  const { entries } = await readPauses(store.dataDir);
  for (const site of sites) {
    const paused = activePause(site, entries, Date.now());
    for (const journey of site.journeys) {
      const runs = await store.listRuns(site.id, journey.id, 60);
      // A channel that was taken out of the file since then is no longer worth a note.
      const labels = journey.alerts.map(channelLabel);
      const { undelivered: refused, held = {} } = state[stateKey(site.id, journey.id)] ?? {};
      const undelivered = refused?.filter((l) => labels.includes(l));
      // One whose time has passed is told by the next check, or was refused.
      const waiting = Object.values(held).filter((end) => Date.parse(end) > Date.now()).sort()[0];
      const next = nextRunAt?.(site.id, journey.id);
      views.push({
        siteId: site.id,
        siteName: site.name,
        siteUrl: site.url,
        journeyId: journey.id,
        journeyName: journey.name,
        intervalMs: journey.intervalMs,
        latest: runs[0],
        history: runs.map((r) => ({ id: r.id, status: r.status, startedAt: r.startedAt })),
        nextRunAt: next && paused ? Math.max(next, paused.until) : next,
        paused,
        undelivered: undelivered?.length ? undelivered : undefined,
        waiting: journey.alerts.length ? waiting : undefined,
        silent: (!site.globalAlerts && !journey.alerts.length) || undefined,
        paymentNotes: paymentNotes(state[stateKey(site.id, journey.id)]?.payments),
        timezone: site.timezone,
      });
    }
  }
  return views;
}

/** Views built straight from fresh results, with the notes the state holds about their journeys, in the time zone of each site. */
export function viewsFromRuns(runs: RunResult[], state: Record<string, JourneyState> = {}, sites: Pick<ResolvedSite, 'id' | 'timezone'>[] = []): JourneyView[] {
  return runs.map((r) => ({
    siteId: r.siteId,
    siteName: r.siteName,
    siteUrl: r.siteUrl,
    journeyId: r.journeyId,
    journeyName: r.journeyName,
    intervalMs: 0,
    latest: r,
    history: [{ id: r.id, status: r.status, startedAt: r.startedAt }],
    paymentNotes: paymentNotes(state[stateKey(r.siteId, r.journeyId)]?.payments),
    timezone: sites.find((s) => s.id === r.siteId)?.timezone,
  }));
}

/** A single self-contained HTML file (screenshots embedded) that can be emailed to a client. */
export async function renderReport(views: JourneyView[], settings: Settings, artifactPath: (run: RunResult, file: string) => string): Promise<string> {
  const lang = settings.language;
  const images = new Map<string, string>();
  for (const v of views) {
    const run = v.latest;
    if (!run?.evidence?.screenshot) continue;
    try {
      const data = await readFile(artifactPath(run, run.evidence.screenshot));
      images.set(`${run.siteId}/${run.journeyId}/${run.id}`, `data:image/png;base64,${data.toString('base64')}`);
    } catch {
      // Screenshot pruned or never captured.
    }
  }
  // Only what failed is a problem. A shop that lets nobody buy without an account is healthy, and this file goes to clients.
  const problems = views.filter((v) => v.latest?.status === 'failed').length;
  const checked = views.some((v) => v.latest);
  const open = checked ? views.filter((v) => !v.latest || v.latest.status === 'warning').length : 0;
  const headline = problems ? `${problems} ${t(lang, problems === 1 ? 'problemFound' : 'problemsFound')}` : t(lang, !checked ? 'noRuns' : open ? 'noFailure' : 'noProblems');
  const brand = settings.report.brandName;
  const brandHtml = brand
    ? settings.report.brandUrl
      ? `<a href="${h(settings.report.brandUrl)}">${h(brand)}</a>`
      : h(brand)
    : `${LOGO_SVG}<span>JourneyGuard</span>`;

  const body = `<div class="wrap">
<header class="top"><div class="brand">${brandHtml}</div><span class="spacer"></span><div class="summary">${summaryPills(views, lang)}</div></header>
<h1 class="headline">${h(t(lang, 'report'))}: ${h(headline)}</h1>
${open ? `<p>${h(t(lang, open === 1 ? 'openPoint' : 'openPoints').replace('{n}', String(open)))}</p>
` : ''}<div class="report-meta"><span>${h(t(lang, 'generated'))}: ${h(dateTime(new Date().toISOString(), lang, settings.timezone))}</span></div>
${renderSites(views, { lang, artifactSrc: (run, file) => (file === run.evidence?.screenshot ? images.get(`${run.siteId}/${run.journeyId}/${run.id}`) : undefined) })}
${settings.report.poweredBy ? `<footer class="foot">${h(t(lang, 'poweredBy'))} · <a href="https://github.com/nxdpro/journeyguard">github.com/nxdpro/journeyguard</a></footer>` : ''}
</div>`;
  return page({ title: `${brand ?? 'JourneyGuard'} · ${t(lang, 'report')}`, lang, body });
}
