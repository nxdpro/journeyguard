import type { Language, PaymentMethod, RunResult } from '../types.js';
import type { RememberedMethod } from '../payments.js';
import { dateTime, localizeError, localizeWarnings, STATUS_ICON, statusLabel, t } from '../i18n.js';
import { escapeHtml, formatDuration } from '../util.js';

export type AlertKind = 'failure' | 'recovery' | 'test' | 'monitor' | 'monitor-recovered' | 'untested' | 'login-started' | 'payment-change';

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
  run: RunResult;
}

/** The payment methods a notice is about: what is missing, under which names, and what is offered now. */
export interface PaymentNews {
  gone: RememberedMethod[];
  names: string[];
  offered: (PaymentMethod & { isNew: boolean })[];
}

export function buildMessage(
  run: RunResult,
  kind: AlertKind,
  lang: Language,
  opts: { downForMs?: number; publicUrl?: string; screenshotPath?: string; closesAlert?: boolean; loginBack?: boolean; payments?: PaymentNews } = {},
): AlertMessage {
  const icon = kind === 'recovery' || kind === 'monitor-recovered' ? '✅' : kind === 'test' ? '🔔' : kind === 'monitor' ? '⚠️' : '❌';
  // A login shop whose checkout page loads again and asks for a login was not seen "working again":
  // nobody looked behind the login. Its closing message says what was seen and no more.
  const loginBack = kind === 'recovery' && opts.loginBack === true;
  const what = (loginBack ? t(lang, 'loginBack') : kind === 'recovery' ? t(lang, 'journeyRecovered') : t(lang, 'journeyFailed')).replace('{journey}', run.journeyName);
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
    const { gone, names, offered } = opts.payments;
    const title2 = `⚠️ ${run.siteName}: ${t(lang, gone.length > 1 ? 'paymentsGone' : 'paymentGone').replace('{methods}', () => names.map((n) => `«${n}»`).join(', '))}`;
    const seen = gone.map((g, i) =>
      t(lang, 'paymentLastSeen').replace(/\{(\w+)\}/g, (_, k) => ({ method: names[i], runs: g.runs, date: dateTime(g.lastSeen, lang), missing: g.missing })[k as string] + ''),
    );
    const now = `${t(lang, 'paymentsOffered')}: ${offered.map((o) => (o.isNew ? `${o.label} (${t(lang, 'paymentNew')})` : o.label)).join(', ')}`;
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
    const why = stage ? `${stage.name}: ${localizeError(stage.reason ?? '', lang)}` : '';
    const hint = run.hints[0];
    // A shop that sells to logged-in customers only is not blocking the monitor: "let the monitor
    // through" would send its owner looking for a fault that is not there. The text says what was
    // checked and what cannot be, never that nothing is broken: behind the login nobody looked.
    const loginOnly = run.hints.some((h) => h.id === 'login-required');
    const title2 = `${loginOnly ? 'ℹ️' : '⚠️'} ${run.siteName}: ${t(lang, loginOnly ? 'untestedLogin' : 'untested').replace('{journey}', run.journeyName)}`;
    const detail = loginOnly
      ? t(lang, 'untestedLoginDetail')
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
    const detail = kind === 'monitor' ? `${t(lang, 'monitorDownDetail')}\n${run.monitorError ?? ''}` : t(lang, 'monitorUpDetail');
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
  // "Working again" with a warning left (the test message landed in spam) must say what the warning is.
  // A warning that has no text in the reader's language is left out: the stage list still shows it.
  const notes: string[] = [];
  if (kind === 'recovery') {
    for (const s of run.stages) {
      const warning = s.status === 'warning' ? localizeWarnings(s.reason ?? '', lang) : undefined;
      if (warning) notes.push(`${STATUS_ICON.warning} ${s.name}: ${warning}`);
    }
  }
  const hint = run.hints[0];

  const lines = [title, run.siteUrl, '', ...stageLines];
  if (failed) lines.push('', `${t(lang, 'failedAt')}: ${failed.name}`, `${t(lang, 'error')}: ${localizeError(failed.error ?? '', lang)}`);
  if (notes.length) lines.push('', ...notes);
  if (hint && kind !== 'recovery') lines.push('', `${t(lang, 'likelyCause')}: ${hint.title}`, hint.detail);
  if (loginBack) lines.push('', t(lang, 'loginBackDetail'));
  if (kind === 'recovery' && opts.downForMs) lines.push('', `${t(lang, 'downtime')}: ${formatDuration(opts.downForMs)}`);
  if (link) lines.push('', link);

  const tg = [
    `<b>${escapeHtml(title)}</b>`,
    escapeHtml(run.siteUrl),
    '',
    ...stageLines.map(escapeHtml),
  ];
  if (failed) tg.push('', `<b>${escapeHtml(t(lang, 'failedAt'))}:</b> ${escapeHtml(failed.name)}`, `<code>${escapeHtml(localizeError(failed.error ?? '', lang))}</code>`);
  if (notes.length) tg.push('', ...notes.map(escapeHtml));
  if (hint && kind !== 'recovery') tg.push('', `<b>${escapeHtml(t(lang, 'likelyCause'))}:</b> ${escapeHtml(hint.title)}`, `<i>${escapeHtml(hint.detail)}</i>`);
  if (loginBack) tg.push('', escapeHtml(t(lang, 'loginBackDetail')));
  if (kind === 'recovery' && opts.downForMs) tg.push('', `${escapeHtml(t(lang, 'downtime'))}: ${formatDuration(opts.downForMs)}`);
  if (link) tg.push('', `<a href="${escapeHtml(link)}">${escapeHtml(t(lang, 'dashboard'))}</a>`);

  const color = kind === 'recovery' ? '#15803d' : kind === 'test' ? '#2563eb' : '#b91c1c';
  const emailHtml = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;max-width:640px">
<h2 style="color:${color};margin:0 0 4px">${escapeHtml(title)}</h2>
<p style="margin:0 0 16px;color:#555"><a href="${escapeHtml(run.siteUrl)}">${escapeHtml(run.siteUrl)}</a></p>
<table style="border-collapse:collapse;width:100%">${run.stages
    .map(
      (s) =>
        `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">${STATUS_ICON[s.status]} ${escapeHtml(s.name)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${escapeHtml(statusLabel(lang, s.status))}</td></tr>`,
    )
    .join('')}</table>
${failed ? `<p><b>${escapeHtml(t(lang, 'failedAt'))}:</b> ${escapeHtml(failed.name)}<br><code>${escapeHtml(localizeError(failed.error ?? '', lang))}</code></p>` : ''}
${loginBack ? `<p>${escapeHtml(t(lang, 'loginBackDetail'))}</p>` : ''}
${notes.map((n) => `<p>${escapeHtml(n)}</p>`).join('')}
${hint && kind !== 'recovery' ? `<p style="background:#fff7ed;border-left:4px solid #f59e0b;padding:10px 12px"><b>${escapeHtml(hint.title)}</b><br>${escapeHtml(hint.detail)}</p>` : ''}
${opts.screenshotPath && kind === 'failure' ? '<p><img src="cid:failure-screenshot" alt="Screenshot" style="max-width:100%;border:1px solid #ddd"></p>' : ''}
${link ? `<p><a href="${escapeHtml(link)}">${escapeHtml(t(lang, 'openDashboard'))}</a></p>` : ''}
<p style="color:#888;font-size:12px">JourneyGuard</p></body></html>`;

  return {
    kind,
    title,
    text: lines.join('\n'),
    telegramHtml: tg.join('\n'),
    emailHtml,
    link,
    screenshotPath: kind === 'failure' ? opts.screenshotPath : undefined,
    run,
  };
}
