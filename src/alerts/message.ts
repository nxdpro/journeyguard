import type { Language, PaymentMethod, RunResult } from '../types.js';
import type { RememberedMethod } from '../payments.js';
import { clockTime, dateTime, humanDuration, inQuotes, localizeError, localizeWarnings, statusLabel, t, STATUS_ICON } from '../i18n.js';
import type { QuietOutage } from '../store.js';
import { wallMinutes } from '../timewindow.js';
import { clean, escapeHtml, truncate } from '../util.js';

export type AlertKind = 'failure' | 'recovery' | 'test' | 'monitor' | 'monitor-recovered' | 'untested' | 'login-started' | 'payment-change' | 'reminder' | 'worse';

export interface AlertMessage {
  kind: AlertKind;
  title: string;
  /** Plain text body (Slack, email text part, webhooks). */
  text: string;
  /** Minimal HTML for Telegram (b, i, a, code tags only). */
  telegramHtml: string;
  /** Full HTML for email. */
  emailHtml: string;
  link?: string;
  /** Absolute path of the failure screenshot, attached where the channel supports files. */
  screenshotPath?: string;
  /** The outage this message tells about began and ended while quiet hours held the alerts. */
  quietOutage?: true;
  run: RunResult;
}

/** The payment methods a notice is about: what is missing, under which names, and what is offered now. */
export interface PaymentNews {
  gone: RememberedMethod[];
  names: string[];
  offered: (PaymentMethod & { isNew: boolean })[];
}

export interface MessageOptions {
  downForMs?: number;
  /** When the outage began, for a failure alert that comes later than that. */
  since?: string;
  /** The stages the owner was already told about, for "it got worse". */
  toldStages?: string[];
  quietOutage?: QuietOutage & { inQuietHours: boolean };
  /** The time zone for the times in the text; the server's own without it. */
  timezone?: string;
  publicUrl?: string;
  screenshotPath?: string;
  closesAlert?: boolean;
  loginBack?: boolean;
  payments?: PaymentNews;
}

/** Whether the clocks changed in between: "from 03:45 to 03:00" makes no sense without the time zone. */
function clocksChanged({ from, to }: QuietOutage, timezone: string): boolean {
  const [a, b] = [Date.parse(from), Date.parse(to)];
  const passed = Math.floor(b / 60_000) - Math.floor(a / 60_000);
  return (passed - (wallMinutes(b, timezone) - wallMinutes(a, timezone))) % 1440 !== 0;
}

/** "«Shop checkout» did not work from 02:00 to 03:10, during your quiet hours." */
function quietOutageFacts(run: RunResult, lang: Language, outage: NonNullable<MessageOptions['quietOutage']>, timezone?: string): string {
  // Times alone are clear only for the night that has just ended.
  const lastNight = outage.inQuietHours && Date.parse(run.startedAt) - Date.parse(outage.from) < 86_400_000 && !(timezone && clocksChanged(outage, timezone));
  const when = (iso: string) => (lastNight ? clockTime(iso, lang, timezone) : dateTime(iso, lang, timezone));
  const values: Record<string, string> = { journey: run.journeyName, from: when(outage.from), to: when(outage.to), count: String(outage.count) };
  const what = t(lang, `${outage.count > 1 ? 'quietOutages' : 'quietOutage'}${lastNight ? '' : 'Dates'}`).replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);
  return `${what}${outage.inQuietHours ? t(lang, 'duringQuietHours') : ''}.`;
}

/**
 * How much of a text from the shop goes into a message. The chat services take about 4,000 characters, and
 * an error can hold an address or a list as long as the shop likes. The dashboard shows more.
 */
const LONGEST_TEXT = 600;
const LONGEST_LABEL = 100;
/** Labels in a row, for a title or a list. */
const labels = (list: string[], max: number) => truncate(list.join(', '), max);
/** An error or a reason in the reader's language: known by its words first, shortened afterwards. */
const inShort = (text: string | undefined, lang: Language) => truncate(localizeError(clean(text ?? ''), lang), LONGEST_TEXT);

/** Names stand in the title, the one line of a message that is never left out. */
export function buildMessage(run: RunResult, kind: AlertKind, lang: Language, opts: MessageOptions = {}): AlertMessage {
  // A stored run can be older than one of the names, and an alert never fails for that.
  const short = (name: string) => name && truncate(name, LONGEST_LABEL);
  const named = { ...run, siteName: short(run.siteName), journeyName: short(run.journeyName) };
  return { ...compose(named, kind, lang, opts), run };
}

function compose(run: RunResult, kind: AlertKind, lang: Language, opts: MessageOptions): AlertMessage {
  const icon = kind === 'recovery' || kind === 'monitor-recovered' ? '✅' : kind === 'reminder' ? '⏰' : kind === 'test' ? '🔔' : kind === 'monitor' ? '⚠️' : '❌';
  // A login shop whose cart or checkout page loads again and asks for a login was not seen "working again":
  // nobody looked behind the login. Its closing message says what was seen and no more.
  const loginBack = kind === 'recovery' && opts.loginBack === true;
  const downFor = opts.downForMs ? humanDuration(opts.downForMs, lang) : undefined;
  const headline = loginBack ? 'loginBack' : kind === 'recovery' ? 'journeyRecovered' : kind === 'reminder' ? 'stillFailing' : kind === 'worse' ? 'gotWorse' : 'journeyFailed';
  const pastOutage = opts.quietOutage && quietOutageFacts(run, lang, opts.quietOutage, opts.timezone);
  const what = pastOutage && kind === 'recovery'
    ? `${pastOutage} ${t(lang, loginBack ? 'quietOutageLoginBack' : 'quietOutageOver')}`
    : `${t(lang, headline).replace('{journey}', () => run.journeyName)}${kind === 'reminder' && downFor ? ` (${downFor})` : ''}`;
  const title =
    kind === 'monitor'
      ? `${icon} ${t(lang, 'monitorDown')}`
      : kind === 'monitor-recovered'
        ? `${icon} ${t(lang, 'monitorUp')}`
        : kind === 'test'
          ? `${icon} JourneyGuard · ${run.siteName}: ${t(lang, 'testAlert')}`
          : `${icon} ${run.siteName}: ${what}`;
  if (kind === 'login-started') {
    // A checkout a guest got through before now asks for a login. That is either the owner's own
    // change or a broken page that looks like one: say what was seen, then both readings side by
    // side. When it closes an open failure alert it says that too, so the owner does not wait for a
    // "working again".
    const title2 = `⚠️ ${run.siteName}: ${t(lang, 'loginStarted').replace('{journey}', run.journeyName)}`;
    const detail = [t(lang, 'loginStartedDetail'), opts.closesAlert ? t(lang, 'loginStartedClosesAlert') : ''].filter(Boolean).join('\n\n');
    return {
      kind,
      title: title2,
      text: `${title2}\n${run.siteUrl}\n\n${detail}`,
      telegramHtml: `<b>${escapeHtml(title2)}</b>\n${escapeHtml(run.siteUrl)}\n\n${escapeHtml(detail)}`,
      emailHtml: `<!doctype html><html><body style="font-family:system-ui,sans-serif;max-width:640px"><h2 style="color:#b45309">${escapeHtml(title2)}</h2><p><a href="${escapeHtml(run.siteUrl)}">${escapeHtml(run.siteUrl)}</a></p><p>${escapeHtml(detail).replace(/\n/g, '<br>')}</p></body></html>`,
      run,
    };
  }
  const link = opts.publicUrl
    ? `${opts.publicUrl.replace(/\/$/, '')}/#${encodeURIComponent(`${run.siteId}/${run.journeyId}`)}`
    : undefined;
  if (kind === 'payment-change' && opts.payments) {
    // Only the owner knows whether the method was removed on purpose: say what was seen, then both
    // readings side by side. The journey itself did not fail.
    const { gone } = opts.payments;
    const names = opts.payments.names.map((n) => truncate(clean(n), LONGEST_LABEL));
    const offered = opts.payments.offered.map((o) => ({ ...o, label: truncate(clean(o.label), LONGEST_LABEL) }));
    const title2 = `⚠️ ${run.siteName}: ${t(lang, gone.length > 1 ? 'paymentsGone' : 'paymentGone').replace('{methods}', () => labels(names.map((n) => inQuotes(lang, n)), 300))}`;
    const seen = gone.map((g, i) =>
      t(lang, 'paymentLastSeen').replace(/\{(\w+)\}/g, (_, k) => ({ method: names[i], runs: g.runs, date: dateTime(g.lastSeen, lang, opts.timezone), missing: g.missing })[k as string] + ''),
    );
    const now = `${t(lang, 'paymentsOffered')}: ${labels(offered.map((o) => (o.isNew ? `${o.label} (${t(lang, 'paymentNew')})` : o.label)), LONGEST_TEXT)}`;
    const detail = [[...seen, now].join('\n'), t(lang, 'paymentReadings'), t(lang, 'paymentNotice')].join('\n\n');
    return {
      kind,
      title: title2,
      text: `${title2}\n${run.siteUrl}\n\n${detail}${link ? `\n\n${link}` : ''}`,
      telegramHtml: `<b>${escapeHtml(title2)}</b>\n${escapeHtml(run.siteUrl)}\n\n${escapeHtml(detail)}${link ? `\n\n<a href="${escapeHtml(link)}">${escapeHtml(t(lang, 'dashboard'))}</a>` : ''}`,
      emailHtml: `<!doctype html><html><body style="font-family:system-ui,sans-serif;max-width:640px"><h2 style="color:#b45309">${escapeHtml(title2)}</h2><p><a href="${escapeHtml(run.siteUrl)}">${escapeHtml(run.siteUrl)}</a></p><p>${escapeHtml(detail).replace(/\n/g, '<br>')}</p>${link ? `<p><a href="${escapeHtml(link)}">${escapeHtml(t(lang, 'openDashboard'))}</a></p>` : ''}</body></html>`,
      link,
      run,
    };
  }
  if (kind === 'untested') {
    // The journey has been "not tested" for a long time: say why, so the owner can let the monitor through.
    const stage = run.stages.find((s) => s.status === 'not_tested' && s.reason) ?? run.stages.find((s) => s.reason);
    const why = stage ? `${stage.name}: ${inShort(stage.reason, lang)}` : '';
    const hint = run.hints[0];
    // A shop that sells to logged-in customers only is not blocking the monitor: "let the monitor
    // through" would send its owner looking for a fault that is not there. The text says what was
    // checked and what cannot be, never that nothing is broken: behind the login nobody looked.
    // The same goes for a shop that hides its prices from visitors.
    // A shop whose lists are empty has perhaps lost its products: that is the news, and not that a check is held up.
    const wordings = { 'login-required': 'untestedLogin', 'prices-hidden': 'untestedPrices', 'no-products': 'untestedEmpty' } as const;
    const known = (Object.keys(wordings) as (keyof typeof wordings)[]).find((id) => run.hints.some((h) => h.id === id));
    const wording = known && wordings[known];
    const title2 = `${wording && wording !== 'untestedEmpty' ? 'ℹ️' : '⚠️'} ${run.siteName}: ${t(lang, wording ?? 'untested').replace('{journey}', run.journeyName)}`;
    const detail = wording
      ? t(lang, `${wording}Detail`)
      : [t(lang, 'untestedDetail'), why, hint ? `${hint.title}: ${hint.detail}` : ''].filter(Boolean).join('\n\n');
    return {
      kind,
      title: title2,
      text: `${title2}\n${run.siteUrl}\n\n${detail}`,
      telegramHtml: `<b>${escapeHtml(title2)}</b>\n${escapeHtml(run.siteUrl)}\n\n${escapeHtml(detail)}`,
      emailHtml: `<!doctype html><html><body style="font-family:system-ui,sans-serif;max-width:640px"><h2 style="color:#b45309">${escapeHtml(title2)}</h2><p><a href="${escapeHtml(run.siteUrl)}">${escapeHtml(run.siteUrl)}</a></p><p>${escapeHtml(detail).replace(/\n/g, '<br>')}</p></body></html>`,
      run,
    };
  }
  if (kind === 'monitor' || kind === 'monitor-recovered') {
    const detail = kind === 'monitor' ? `${t(lang, 'monitorDownDetail')}\n${truncate(clean(run.monitorError ?? ''), LONGEST_TEXT)}` : t(lang, 'monitorUpDetail');
    return {
      kind,
      title,
      text: `${title}\n\n${detail}`,
      telegramHtml: `<b>${escapeHtml(title)}</b>\n\n${escapeHtml(detail)}`,
      emailHtml: `<!doctype html><html><body style="font-family:system-ui,sans-serif"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(detail).replace(/\n/g, '<br>')}</p></body></html>`,
      run,
    };
  }

  const stageLines = run.stages.map((s) => `${STATUS_ICON[s.status]} ${s.name}: ${statusLabel(lang, s.status)}`);
  const failed = run.stages.find((s) => s.status === 'failed');
  const error = inShort(failed?.error, lang);
  // "Working again" with a warning left (the test message landed in spam) must say what the warning is.
  // A warning that has no text in the reader's language is left out: the stage list still shows it.
  const notes: string[] = [];
  if (kind === 'recovery') {
    for (const s of run.stages) {
      const warning = s.status === 'warning' ? localizeWarnings(clean(s.reason ?? ''), lang) : undefined;
      if (warning) notes.push(`${STATUS_ICON.warning} ${s.name}: ${truncate(warning, LONGEST_TEXT)}`);
    }
  }
  const hint = run.hints[0];
  // What the owner has to know before the list of stages: that this is not a new problem, or since when it is one.
  const intro: string[] = [];
  if (kind === 'reminder') intro.push(`${t(lang, 'reminderIntro')}${downFor ? ` ${t(lang, 'notWorkingFor').replace('{time}', downFor)}` : ''}`);
  if (kind === 'failure' && opts.since) intro.push(t(lang, 'notWorkingSince').replace('{date}', dateTime(opts.since, lang, opts.timezone)));
  if (kind === 'worse') intro.push(`${t(lang, 'nowAlsoFailing')}: ${run.failedStage ?? ''}. ${t(lang, 'reportedEarlier')}: ${(opts.toldStages ?? []).join(', ')}.`);
  // A failure alert is the only message about the night: it also names the outages that were over before this one.
  if (pastOutage) intro.push(kind === 'failure' ? `${pastOutage} ${t(lang, 'quietOutageBefore')}` : t(lang, 'quietOutageDetail'));
  const showsDowntime = kind === 'recovery' && !!downFor;

  const lines = [title, run.siteUrl, ''];
  if (intro.length) lines.push(...intro, '');
  lines.push(...stageLines);
  if (failed) lines.push('', `${t(lang, 'failedAt')}: ${failed.name}`, `${t(lang, 'error')}: ${error}`);
  if (notes.length) lines.push('', ...notes);
  if (hint && kind !== 'recovery') lines.push('', `${t(lang, 'likelyCause')}: ${hint.title}`, hint.detail);
  if (loginBack) lines.push('', t(lang, 'loginBackDetail'));
  if (showsDowntime) lines.push('', `${t(lang, 'downtime')}: ${downFor}`);
  if (kind === 'reminder') lines.push('', t(lang, 'reminderStops'));
  if (link) lines.push('', link);

  const tg = [`<b>${escapeHtml(title)}</b>`, escapeHtml(run.siteUrl), ''];
  if (intro.length) tg.push(...intro.map(escapeHtml), '');
  tg.push(...stageLines.map(escapeHtml));
  if (failed) tg.push('', `<b>${escapeHtml(t(lang, 'failedAt'))}:</b> ${escapeHtml(failed.name)}`, `<code>${escapeHtml(error)}</code>`);
  if (notes.length) tg.push('', ...notes.map(escapeHtml));
  if (hint && kind !== 'recovery') tg.push('', `<b>${escapeHtml(t(lang, 'likelyCause'))}:</b> ${escapeHtml(hint.title)}`, `<i>${escapeHtml(hint.detail)}</i>`);
  if (loginBack) tg.push('', escapeHtml(t(lang, 'loginBackDetail')));
  if (showsDowntime) tg.push('', escapeHtml(`${t(lang, 'downtime')}: ${downFor}`));
  if (kind === 'reminder') tg.push('', `<i>${escapeHtml(t(lang, 'reminderStops'))}</i>`);
  if (link) tg.push('', `<a href="${escapeHtml(link)}">${escapeHtml(t(lang, 'dashboard'))}</a>`);

  const showsFault = kind === 'failure' || kind === 'reminder' || kind === 'worse';
  const color = kind === 'recovery' ? '#15803d' : kind === 'test' ? '#2563eb' : '#b91c1c';
  const emailHtml = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;max-width:640px">
<h2 style="color:${color};margin:0 0 4px">${escapeHtml(title)}</h2>
<p style="margin:0 0 16px;color:#555"><a href="${escapeHtml(run.siteUrl)}">${escapeHtml(run.siteUrl)}</a></p>
${intro.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}
<table style="border-collapse:collapse;width:100%">${run.stages
    .map(
      (s) =>
        `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">${STATUS_ICON[s.status]} ${escapeHtml(s.name)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${escapeHtml(statusLabel(lang, s.status))}</td></tr>`,
    )
    .join('')}</table>
${failed ? `<p><b>${escapeHtml(t(lang, 'failedAt'))}:</b> ${escapeHtml(failed.name)}<br><code>${escapeHtml(error)}</code></p>` : ''}
${loginBack ? `<p>${escapeHtml(t(lang, 'loginBackDetail'))}</p>` : ''}
${notes.map((n) => `<p>${escapeHtml(n)}</p>`).join('')}
${hint && kind !== 'recovery' ? `<p style="background:#fff7ed;border-left:4px solid #f59e0b;padding:10px 12px"><b>${escapeHtml(hint.title)}</b><br>${escapeHtml(hint.detail)}</p>` : ''}
${showsDowntime ? `<p>${escapeHtml(`${t(lang, 'downtime')}: ${downFor}`)}</p>` : ''}
${kind === 'reminder' ? `<p>${escapeHtml(t(lang, 'reminderStops'))}</p>` : ''}
${opts.screenshotPath && showsFault ? '<p><img src="cid:failure-screenshot" alt="Screenshot" style="max-width:100%;border:1px solid #ddd"></p>' : ''}
${link ? `<p><a href="${escapeHtml(link)}">${escapeHtml(t(lang, 'openDashboard'))}</a></p>` : ''}
<p style="color:#888;font-size:12px">JourneyGuard</p></body></html>`;

  return {
    kind,
    title,
    text: lines.join('\n'),
    telegramHtml: tg.join('\n'),
    emailHtml,
    link,
    screenshotPath: showsFault ? opts.screenshotPath : undefined,
    quietOutage: opts.quietOutage && kind === 'recovery' ? true : undefined,
    run,
  };
}
