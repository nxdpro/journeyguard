import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Language, RunResult, StageStatus } from './types.js';
import type { ActivePause } from './pause.js';
import { dateTime, inQuotes, localizeError, localizeMailboxReason, statusLabel, t } from './i18n.js';
import { escapeHtml as h, formatDuration } from './util.js';

const CSS = readFileSync(fileURLToPath(new URL('./dashboard/styles.css', import.meta.url)), 'utf8');

export const LOGO_SVG = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2 4 6.5v8.7c0 7.4 5.1 13.6 12 15.3 6.9-1.7 12-7.9 12-15.3V6.5L16 2Z" fill="var(--accent)"/><path d="M9.5 19.5h4l2-6 2 9 2-5h3" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export interface JourneyView {
  siteId: string;
  siteName: string;
  siteUrl: string;
  journeyId: string;
  journeyName: string;
  intervalMs: number;
  latest?: RunResult;
  history: { status: RunResult['status']; startedAt: string; id: string }[];
  nextRunAt?: number;
  /** Channels that refused the last message about this journey. */
  undelivered?: string[];
  /** Quiet hours hold a message about this journey until then. */
  waiting?: string;
  /** The owner switched the global channels off and gave this journey no other: its problems show only here. */
  silent?: boolean;
  /** Payment methods that disappeared in the last days. */
  paymentNotes?: { name: string; at: string; back: boolean }[];
  /** The site is not checked now: a maintenance window, or `journeyguard pause`. */
  paused?: ActivePause;
  /** For the times in the notes; the server's own without it. */
  timezone?: string;
}

export interface RenderOptions {
  lang: Language;
  /** Returns the image src for a run artifact (URL for the dashboard, data: URI for reports). */
  artifactSrc: (run: RunResult, file: string) => string | undefined;
  runButton?: boolean;
  /** Say which channels were not reached, and what is silent or paused. For the dashboard only: a report may go to a client. */
  alertNotes?: boolean;
}

const INFO_LABELS: Record<string, [string, string, string, (v: string | number | boolean, lang: Language) => string]> = {
  homepageLoadMs: ['Homepage load', 'Φόρτωση αρχικής', 'Carga de la página de inicio', (v) => formatDuration(Number(v))],
  platform: ['Platform', 'Πλατφόρμα', 'Plataforma', String],
  product: ['Product', 'Προϊόν', 'Producto', String],
  cartItems: ['Items in cart', 'Τεμάχια στο καλάθι', 'Artículos en el carrito', String],
  paymentMethods: ['Payment methods', 'Τρόποι πληρωμής', 'Métodos de pago', String],
  gateways: ['Payment providers', 'Πάροχοι πληρωμών', 'Proveedores de pago', String],
  form: ['Form', 'Φόρμα', 'Formulario', String],
  fieldsFilled: ['Form fields filled', 'Συμπληρωμένα πεδία', 'Campos del formulario rellenados', String],
  // "Found", not "arrived": the mailbox is looked at every few seconds, so the message may have been there a little earlier.
  emailArrivedAfter: ['Test email found after', 'Το δοκιμαστικό email βρέθηκε μετά από', 'Correo de prueba encontrado tras', String],
  testMessageNotDeleted: ['Test email could not be deleted', 'Το δοκιμαστικό email δεν διαγράφηκε', 'El correo de prueba no se pudo borrar', (v, lang) => localizeMailboxReason(String(v), lang)],
  testMessageMarkedDeleted: [
    'Test email marked as deleted',
    'Το δοκιμαστικό email σημειώθηκε ως διαγραμμένο',
    'Correo de prueba marcado como borrado',
    (_v, lang) => (lang === 'el' ? 'φεύγει στην επόμενη εκκαθάριση του γραμματοκιβωτίου' : lang === 'es' ? 'desaparece cuando se limpie el buzón' : 'it goes when the mailbox is next tidied'),
  ],
  sslDaysLeft: ['SSL expires in (days)', 'Λήξη SSL σε (ημέρες)', 'El SSL caduca en (días)', String],
  sslIssuer: ['SSL issuer', 'Εκδότης SSL', 'Emisor del SSL', String],
  flaky: ['Passed on retry', 'Πέρασε στη 2η προσπάθεια', 'Superado al reintentar', () => '✓'],
  variationSelected: ['Product options chosen', 'Επιλογές προϊόντος', 'Opciones de producto elegidas', () => '✓'],
  freeOrder: ['Free order (no payment step)', 'Δωρεάν παραγγελία (χωρίς πληρωμή)', 'Pedido gratuito (sin paso de pago)', () => '✓'],
  checkoutInSteps: [
    'Checkout in several steps',
    'Ταμείο σε πολλά βήματα',
    'Pago en varios pasos',
    (_v, lang) =>
      lang === 'el'
        ? 'τα επόμενα βήματα διαβάστηκαν από τη σελίδα, δεν ανοίχτηκαν'
        : lang === 'es'
          ? 'los pasos siguientes se leyeron de la página, sin abrirlos'
          : 'the later steps were read from the page, not opened',
  ],
  deliveryNotChecked: [
    'Delivery not checked',
    'Η αποστολή δεν ελέγχθηκε',
    'Envío no comprobado',
    (v, lang) =>
      lang === 'el'
        ? `κανένας τρόπος αποστολής για τη χώρα ${v} που διάλεξε το κατάστημα για αυτή την επίσκεψη· ορίστε deliverTo για να ελέγχεται`
        : lang === 'es'
          ? `ninguna opción de envío para el país ${v} que la tienda eligió para esta visita; define deliverTo para comprobarlo`
          : `no delivery option for ${v}, the country the shop chose for this visit; set deliverTo to have it checked`,
  ],
  loginRequired: ['Login required before checkout', 'Απαιτείται σύνδεση πριν από το ταμείο', 'Inicio de sesión obligatorio antes del proceso de compra', () => '✓'],
};

/** Human-readable observations, hiding internal values such as URLs used between stages. */
export function infoList(info: Record<string, string | number | boolean>, lang: Language = 'en'): [string, string][] {
  return Object.entries(info)
    .filter(([k]) => !['productUrl', 'cartUrl'].includes(k))
    .map(([k, v]) => {
      const label = INFO_LABELS[k];
      return label ? [label[lang === 'el' ? 1 : lang === 'es' ? 2 : 0], label[3](v, lang)] : [k, String(v)];
    });
}

function pill(status: StageStatus | 'none', lang: Language): string {
  const label = status === 'none' ? '—' : statusLabel(lang, status);
  return `<span class="pill s-${status}">${h(label)}</span>`;
}

function timeAgo(iso: string, lang: Language): string {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 5) return t(lang, 'justNow');
  const [n, unit] =
    s < 60 ? [s, lang === 'el' ? 'δευτ.' : lang === 'es' ? 's' : 's'] : s < 3600 ? [Math.round(s / 60), lang === 'el' ? 'λεπ.' : lang === 'es' ? 'min' : 'm'] : s < 86_400 ? [Math.round(s / 3600), lang === 'el' ? 'ώρ.' : lang === 'es' ? 'h' : 'h'] : [Math.round(s / 86_400), lang === 'el' ? 'ημ.' : lang === 'es' ? 'd' : 'd'];
  return lang === 'el' ? `πριν ${n} ${unit}` : lang === 'es' ? `hace ${n} ${unit}` : `${n}${unit} ago`;
}

function renderEvidence(run: RunResult, opts: RenderOptions): string {
  const ev = run.evidence;
  if (!ev) return '';
  const img = ev.screenshot ? opts.artifactSrc(run, ev.screenshot) : undefined;
  const parts: string[] = [];
  if (img) parts.push(`<div><div class="small muted">${h(t(opts.lang, 'screenshot'))}</div>${img.startsWith('data:') ? '' : `<a href="${h(img)}" target="_blank" rel="noopener">`}<img class="shot" loading="lazy" src="${h(img)}" alt="Screenshot">${img.startsWith('data:') ? '' : '</a>'}</div>`);
  if (ev.url) parts.push(`<div class="small"><b>URL:</b> <code>${h(ev.url)}</code>${ev.httpStatus ? ` · HTTP ${ev.httpStatus}` : ''}</div>`);
  if (ev.consoleErrors.length) {
    parts.push(`<div><b class="small">${h(t(opts.lang, 'consoleErrors'))}</b><ul>${ev.consoleErrors.slice(-8).map((e) => `<li><code>${h(e)}</code></li>`).join('')}</ul></div>`);
  }
  if (ev.failedRequests.length) {
    parts.push(
      `<div><b class="small">${h(t(opts.lang, 'failedRequests'))}</b><ul>${ev.failedRequests
        .slice(-10)
        .map((r) => `<li><code>${h(r.method)} ${h(r.url)} → ${h(r.status ?? r.failure ?? '')}</code></li>`)
        .join('')}</ul></div>`,
    );
  }
  if (!parts.length) return '';
  return `<details${run.status === 'failed' ? ' open' : ''}><summary>${h(t(opts.lang, 'evidence'))}</summary><div class="evidence">${parts.join('')}</div></details>`;
}

/** Where a journey stands on the page. */
const anchor = (v: JourneyView) => `${v.siteId}/${v.journeyId}`;

export function renderJourney(v: JourneyView, opts: RenderOptions): string {
  const run = v.latest;
  const status: StageStatus | 'none' = run?.status ?? 'none';
  const head = `<div class="journey-head"><h3>${h(v.journeyName)}</h3>${pill(status, opts.lang)}<span class="spacer"></span>${
    run ? `<span class="small muted" title="${h(dateTime(run.startedAt, opts.lang, v.timezone))}">${h(t(opts.lang, 'lastRun'))}: ${h(timeAgo(run.startedAt, opts.lang))} · ${h(formatDuration(run.durationMs))}</span>` : ''
  }${opts.runButton ? `<button class="btn" data-run="${h(anchor(v))}" data-running="${h(t(opts.lang, 'running'))}" data-queued="${h(t(opts.lang, 'queued'))}">${h(t(opts.lang, 'runNow'))}</button>` : ''}</div>`;

  const note = opts.alertNotes
    ? `${v.undelivered ? `<p class="small alert-note">${h(t(opts.lang, 'undelivered'))}: ${h(v.undelivered.join(', '))}</p>` : ''}${v.waiting ? `<p class="small muted">${h(t(opts.lang, 'messageWaiting').replace('{date}', dateTime(v.waiting, opts.lang, v.timezone)))}</p>` : ''}${v.silent ? `<p class="small muted">${h(t(opts.lang, 'journeySilent'))}</p>` : ''}`
    : '';

  if (!run) return `<div class="journey" id="${h(anchor(v))}">${head}${note}<p class="small muted">${h(t(opts.lang, 'noRuns'))}</p></div>`;

  const stages = `<div class="stages">${run.stages
    .map(
      (s) =>
        `<div class="stage st-${s.status}" title="${h(localizeError(s.error ?? s.reason ?? '', opts.lang))}"><div class="name">${h(s.name)}</div><div class="status">${h(statusLabel(opts.lang, s.status))}</div></div>`,
    )
    .join('')}</div>`;

  const failed = run.stages.find((s) => s.status === 'failed');
  let problem = '';
  if (failed) {
    problem = `<div class="alert-box"><h4>${h(t(opts.lang, 'failedAt'))}: ${h(failed.name)}</h4><div class="err">${h(localizeError(failed.error ?? '', opts.lang))}</div>${run.hints
      .map((x) => `<div class="hint ${x.severity}"><b>${h(x.title)}</b>${h(x.detail)}</div>`)
      .join('')}</div>`;
  } else if (run.hints.length) {
    problem = run.hints.map((x) => `<div class="hint ${x.severity}"><b>${h(x.title)}</b>${h(x.detail)}</div>`).join('');
  }
  const payments = (v.paymentNotes ?? [])
    .map((n) => `<div class="hint info"><b>${h(t(opts.lang, n.back ? 'paymentBack' : 'paymentGone').replace('{methods}', () => inQuotes(opts.lang, n.name)))}</b>${h(t(opts.lang, 'paymentNoticed').replace('{date}', dateTime(n.at, opts.lang, v.timezone)))}${n.back ? '' : ` ${h(t(opts.lang, 'paymentReadings'))}`}</div>`)
    .join('');
  const notes = run.stages.filter((s) => s.status !== 'failed' && s.reason).map((s) => `<li><b>${h(s.name)}:</b> ${h(localizeError(s.reason!, opts.lang))}</li>`);
  const notesHtml = notes.length ? `<details><summary>${h(t(opts.lang, 'discovered'))}</summary><ul class="small">${notes.join('')}</ul></details>` : '';

  const infoEntries = infoList(run.info, opts.lang);
  const info = infoEntries.length
    ? `<div class="kv">${infoEntries.map(([k, val]) => `<span>${h(k)}: <b>${h(val)}</b></span>`).join('')}</div>`
    : '';

  const history = v.history.length
    ? `<div class="history" aria-label="${h(t(opts.lang, 'history'))}">${v.history
        .slice(0, 60)
        .reverse()
        .map((r) => `<span class="${r.status}" title="${h(dateTime(r.startedAt, opts.lang, v.timezone))} · ${h(statusLabel(opts.lang, r.status))}"></span>`)
        .join('')}</div>`
    : '';

  return `<div class="journey" id="${h(anchor(v))}">${head}${note}${stages}${problem}${payments}${info}${history}${renderEvidence(run, opts)}${notesHtml}</div>`;
}

function pauseText(pause: ActivePause, timezone: string | undefined, { lang, runButton }: RenderOptions): string {
  const words: Record<string, string> = { date: dateTime(new Date(pause.until).toISOString(), lang, timezone), name: pause.name ? ` ${inQuotes(lang, pause.name)}` : '' };
  const text = t(lang, pause.reason === 'window' ? 'pausedByWindow' : 'pausedByCommand').replace(/\{(\w+)\}/g, (_, k: string) => words[k]!);
  return runButton ? `${text} ${t(lang, 'pausedRunNow')}` : text;
}

export function renderSites(views: JourneyView[], opts: RenderOptions): string {
  const bySite = new Map<string, JourneyView[]>();
  for (const v of views) bySite.set(v.siteId, [...(bySite.get(v.siteId) ?? []), v]);
  return [...bySite.values()]
    .map((list) => {
      const first = list[0]!;
      // Said once for the whole site when none of its journeys tells anybody.
      const silent = list.every((v) => v.silent);
      const journeys = silent ? list.map((v) => ({ ...v, silent: undefined })) : list;
      const note = silent && opts.alertNotes ? `<span class="small muted">${h(t(opts.lang, 'siteSilent'))}</span>` : '';
      const pause = opts.alertNotes ? first.paused : undefined;
      const pill = pause ? `<span class="pill s-none">${h(t(opts.lang, 'paused'))}</span>` : '';
      const until = pause ? `<p class="small muted site-note">${h(pauseText(pause, first.timezone, opts))}</p>` : '';
      return `<section class="site"><div class="site-head"><h2>${h(first.siteName)}</h2>${pill}<a class="small" href="${h(first.siteUrl)}" rel="noopener" target="_blank">${h(first.siteUrl)}</a>${note}${until}</div>${journeys
        .map((v) => renderJourney(v, opts))
        .join('')}</section>`;
    })
    .join('');
}

export function summaryPills(views: JourneyView[], lang: Language): string {
  const count = (s: string) => views.filter((v) => (v.latest?.status ?? 'none') === s).length;
  // Greek and Spanish read «Αποτυχία: 2» / «Fallido: 2» (a count before a singular noun would not agree); English reads "2 Failed".
  const pillText = (s: 'failed' | 'warning' | 'passed') => (lang === 'en' ? `${count(s)} ${statusLabel(lang, s)}` : `${statusLabel(lang, s)}: ${count(s)}`);
  // With many sites the broken one is far down the page: its count leads there.
  const pill = (s: 'failed' | 'warning') => {
    const first = views.find((v) => v.latest?.status === s);
    return first ? `<a class="pill s-${s}" href="#${h(anchor(first))}">${h(pillText(s))}</a>` : '';
  };
  return `${pill('failed')}${pill('warning')}<span class="pill s-passed">${h(pillText('passed'))}</span>`;
}

export function page(opts: { title: string; lang: Language; body: string; head?: string; script?: string }): string {
  return `<!doctype html>
<html lang="${opts.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(opts.title)}</title>
<style>${CSS}</style>
${opts.head ?? ''}
</head>
<body>
${opts.body}
${opts.script ? `<script>${opts.script}</script>` : ''}
</body>
</html>`;
}
