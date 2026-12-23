import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConfigError, DEFAULT_SETTINGS, loadConfig, normalizeConfig } from './config.js';
import { isNamed, resolveSites } from './resolve.js';
import { Engine } from './engine.js';
import { Scheduler } from './scheduler.js';
import { createServer, listen } from './server.js';
import { renderReport, viewsFromRuns } from './report.js';
import { detect, PLATFORM_LABELS } from './detect.js';
import { runSetup } from './setup.js';
import { buildMessage, channelLabel, dispatchTo, NO_GLOBAL_CHANNEL, routingWarnings, testPlan, uniqueChannels, without, type AlertMessage } from './alerts/index.js';
import { startDemoShop, BREAK_MODES, type BreakMode } from './demo/shop.js';
import { Store } from './store.js';
import { infoList } from './render.js';
import { dateTime, localizeError, localizeReason, t } from './i18n.js';
import type { AlertConfig, Config, Language, ResolvedJourney, ResolvedSite, RunResult } from './types.js';
import { formatDuration, looksSecret, siteBase } from './util.js';
import { activePause, changePauses, DEFAULT_PAUSE_MS, parsePauseFor, pauseEnd, pauseFile, readPauses, withoutPause, withPause, type ActivePause } from './pause.js';
import { instantOf, quietRange, windowText } from './timewindow.js';
import { VERSION } from './version.js';

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: number) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = c(1);
const dim = c(2);
const red = c(31);
const green = c(32);
const yellow = c(33);
const cyan = c(36);

/** The break modes of the demo shop, in lines that fit a terminal. */
function breakModes(): string {
  const lines = [''];
  for (const mode of BREAK_MODES.filter((m) => m !== 'none')) {
    const line = lines[lines.length - 1]!;
    if (line && line.length + mode.length > 80) lines.push(mode);
    else lines[lines.length - 1] = line ? `${line}, ${mode}` : mode;
  }
  return lines.map((line, i) => `${' '.repeat(24)}${line}${i < lines.length - 1 ? ',' : ''}`).join('\n');
}

const HELP = `${bold('JourneyGuard')} v${VERSION} — monitors the journeys that make you money.

${bold('Usage')}
  journeyguard init [url]          Guided setup: detects the platform, sets up alerts, writes journeyguard.yml and .env
  journeyguard run                 Run every journey once (exit code 1 on failure)
  journeyguard start               Run on a schedule and serve the dashboard
  journeyguard serve               Serve the dashboard only
  journeyguard check <url>         Check any site once, no setup: detects the platform and runs the fitting journeys
  journeyguard detect <url>        Show what JourneyGuard detects on a site
  journeyguard validate            Check the configuration file
  journeyguard pause               Stop the automatic checks for a while, e.g. during a deployment (--for, --site, --status)
  journeyguard resume              End the pause and have every journey checked once (--site: of one site)
  journeyguard test-alerts         Send a test message to the global alert channels (--site, --all: to those of the sites)
  journeyguard demo                Try it on a built-in demo shop (no setup)

${bold('Options')}
  -c, --config <file>   Config file (default: journeyguard.yml or $JOURNEYGUARD_CONFIG)
  --site <name>         run, test-alerts, pause, resume: only this site (repeat it for several)
  --for <time>          pause: how long, e.g. 30m or 2h (default 1h, at most 7d)
  --status              pause: show what is paused, change nothing
  --all                 test-alerts: every channel in use, also those of clients
  --due                 run: only journeys whose interval has passed (for cron)
  --report <file>       Also write a self-contained HTML report
  --json                Print results as JSON
  --no-save             Do not store results (CI smoke tests)
  --no-alerts           Do not send alerts
  --headed              Show the browser window
  --port <n>            Dashboard port (start/serve/demo)
  --host <addr>         Dashboard host (start/serve/demo)
  --lang <en|el|es>     Language of the results, the demo and the guided setup (check: el for .gr/.cy sites by default)
  --send-test-message   check: really send the contact form (by default it is only filled in)
  --allow-no-password   Allow serving the dashboard on a public address without a password
  --break <mode>        demo: what is wrong with the shop. Faults, and healthy oddities that must not raise an alarm:
${breakModes()}
  -y, --yes             init: no questions, use defaults
  -h, --help            Show help
  -v, --version         Show version
`;

type Lang = Language;
/** The options of a command. `site` is a list, because it can be given more than once. */
type Values = Record<string, string | boolean | string[] | undefined>;

/** Terminal wording in every supported language (Greek capitals take no accents). */
const SAY = {
  en: {
    passed: 'PASSED',
    failed: 'FAILED',
    warning: 'WARNING',
    attempts: (n: number) => `${n} attempts`,
    notTested: 'not tested',
    screenshot: 'Screenshot:',
    reportWritten: 'Report written to',
    journeys: (n: number) => `${n} journey${n === 1 ? '' : 's'}`,
    unchecked: (n: number) => `${n} journey${n === 1 ? '' : 's'} could not be checked`,
    failing: (n: number) => `${n} journey${n === 1 ? '' : 's'} failing`,
    allWorking: 'All checked journeys working',
    nothingChecked: 'Nothing was checked',
    checked: (n: number) => `${n} checked`,
    sent: (title: string) => `sent "${title}"`,
    held: (title: string, until: string) => `Quiet hours, not sent before ${until}: ${title}`,
    checking: 'checking',
    contactAt: (p: string) => `contact form at ${p}`,
    formNotSent: 'The contact form is filled in but not sent; add --send-test-message to send one real test message.',
    reportHint: 'For screenshots and a report you can send, add --report report.html',
    unreachable: (url: string, why: string) => `Could not open ${url}: ${why}. Check the address and that the site is online.`,
    nothingDue: 'Nothing is due yet: every journey ran within its interval.',
    pausedUntil: (site: string, until: string, window?: string) => `${site} is paused until ${until}${window === undefined ? '' : ` (maintenance window${window && ` "${window}"`})`}.`,
    pausedByHand: 'You asked for a check, so it runs all the same. No alerts are sent.',
    pausedMeanwhile: (what: string) => `${what}: the site was paused during this check, so the result does not count.`,
    pauseStarted: (who: string, until: string) => `Paused until ${until}: ${who}. There are no automatic checks and no alerts until then. To end it earlier: journeyguard resume`,
    pauseFile: (file: string) => `Saved in ${file}. The monitor must use the same data folder.`,
    allSites: 'all sites',
    nothingPaused: 'Nothing is paused.',
    notPaused: (who: string) => `Not paused: ${who}.`,
    resumed: (who: string) => `Checked again from now on, beginning with one check of every journey: ${who}.`,
    windowStays: 'That window is written in the configuration file, and "resume" does not end it.',
    safeModeOff: 'Safe mode is OFF: journeys may place real orders and payments.',
    inconclusive: (n: number) => `${n} journey${n === 1 ? '' : 's'} could not be fully checked (see the warnings above)`,
  },
  el: {
    passed: 'ΕΠΙΤΥΧΙΑ',
    failed: 'ΑΠΟΤΥΧΙΑ',
    warning: 'ΠΡΟΕΙΔΟΠΟΙΗΣΗ',
    attempts: (n: number) => `${n} προσπάθειες`,
    notTested: 'δεν ελέγχθηκε',
    screenshot: 'Στιγμιότυπο:',
    reportWritten: 'Η αναφορά αποθηκεύτηκε στο',
    journeys: (n: number) => (n === 1 ? '1 διαδρομή' : `${n} διαδρομές`),
    unchecked: (n: number) => (n === 1 ? 'Δεν ήταν δυνατός ο έλεγχος σε 1 διαδρομή' : `Δεν ήταν δυνατός ο έλεγχος σε ${n} διαδρομές`),
    failing: (n: number) => (n === 1 ? '1 διαδρομή έχει πρόβλημα' : `${n} διαδρομές έχουν πρόβλημα`),
    allWorking: 'Όλες οι διαδρομές που ελέγχθηκαν λειτουργούν',
    nothingChecked: 'Δεν ελέγχθηκε τίποτα',
    checked: (n: number) => `ελέγχθηκαν: ${n}`,
    sent: (title: string) => `στάλθηκε «${title}»`,
    held: (title: string, until: string) => `Ώρες ησυχίας, δεν στέλνεται πριν από τις ${until}: ${title}`,
    checking: 'έλεγχος του',
    contactAt: (p: string) => `φόρμα επικοινωνίας στο ${p}`,
    formNotSent: 'Η φόρμα επικοινωνίας συμπληρώνεται αλλά δεν στέλνεται· με --send-test-message στέλνεται ένα πραγματικό δοκιμαστικό μήνυμα.',
    reportHint: 'Για στιγμιότυπα και αναφορά που μπορείτε να στείλετε, προσθέστε --report report.html',
    unreachable: (url: string, why: string) => `Δεν ήταν δυνατό να ανοίξει το ${url}: ${why}. Ελέγξτε τη διεύθυνση και ότι η ιστοσελίδα λειτουργεί.`,
    nothingDue: 'Δεν είναι ώρα για κανέναν έλεγχο: όλες οι διαδρομές ελέγχθηκαν μέσα στο διάστημά τους.',
    pausedUntil: (site: string, until: string, window?: string) => `${site}: σε παύση έως ${until}${window === undefined ? '' : ` (συντήρηση${window && ` «${window}»`})`}.`,
    pausedByHand: 'Ζητήσατε έλεγχο, οπότε γίνεται κανονικά. Δεν στέλνονται ειδοποιήσεις.',
    pausedMeanwhile: (what: string) => `${what}: η ιστοσελίδα μπήκε σε παύση κατά τη διάρκεια του ελέγχου, οπότε το αποτέλεσμα δεν μετράει.`,
    pauseStarted: (who: string, until: string) => `Παύση έως ${until}: ${who}. Μέχρι τότε δεν γίνονται αυτόματοι έλεγχοι και δεν στέλνονται ειδοποιήσεις. Για να τελειώσει νωρίτερα: journeyguard resume`,
    pauseFile: (file: string) => `Αποθηκεύτηκε στο ${file}. Το πρόγραμμα που κάνει τους ελέγχους πρέπει να χρησιμοποιεί τον ίδιο φάκελο δεδομένων.`,
    allSites: 'όλες οι ιστοσελίδες',
    nothingPaused: 'Τίποτα δεν είναι σε παύση.',
    notPaused: (who: string) => `Δεν είναι σε παύση: ${who}.`,
    resumed: (who: string) => `Ελέγχονται ξανά από τώρα, αρχίζοντας με έναν έλεγχο κάθε διαδρομής: ${who}.`,
    windowStays: 'Αυτή η συντήρηση είναι γραμμένη στο αρχείο ρυθμίσεων και το «resume» δεν την τερματίζει.',
    safeModeOff: 'Η ασφαλής λειτουργία είναι ΑΠΕΝΕΡΓΟΠΟΙΗΜΕΝΗ: οι διαδρομές μπορεί να κάνουν πραγματικές παραγγελίες και πληρωμές.',
    inconclusive: (n: number) => (n === 1 ? '1 διαδρομή δεν ελέγχθηκε πλήρως (δείτε τις προειδοποιήσεις παραπάνω)' : `${n} διαδρομές δεν ελέγχθηκαν πλήρως (δείτε τις προειδοποιήσεις παραπάνω)`),
  },
  es: {
    passed: 'CORRECTO',
    failed: 'FALLIDO',
    warning: 'ADVERTENCIA',
    attempts: (n: number) => `${n} intentos`,
    notTested: 'no comprobado',
    screenshot: 'Captura:',
    reportWritten: 'Informe guardado en',
    journeys: (n: number) => (n === 1 ? '1 recorrido' : `${n} recorridos`),
    unchecked: (n: number) => (n === 1 ? 'No se pudo comprobar 1 recorrido' : `No se pudieron comprobar ${n} recorridos`),
    failing: (n: number) => (n === 1 ? '1 recorrido falla' : `${n} recorridos fallan`),
    allWorking: 'Todos los recorridos comprobados funcionan',
    nothingChecked: 'No se comprobó nada',
    checked: (n: number) => `comprobados: ${n}`,
    sent: (title: string) => `enviado «${title}»`,
    held: (title: string, until: string) => `Horas de silencio, no se envía antes del ${until}: ${title}`,
    checking: 'comprobando',
    contactAt: (p: string) => `formulario de contacto en ${p}`,
    formNotSent: 'El formulario de contacto se rellena pero no se envía; añade --send-test-message para enviar un mensaje de prueba real.',
    reportHint: 'Para capturas y un informe que puedas enviar, añade --report report.html',
    unreachable: (url: string, why: string) => `No se pudo abrir ${url}: ${why}. Comprueba la dirección y que el sitio esté en línea.`,
    nothingDue: 'Aún no toca ninguna comprobación: todos los recorridos se comprobaron dentro de su intervalo.',
    pausedUntil: (site: string, until: string, window?: string) => `${site}: en pausa hasta el ${until}${window === undefined ? '' : ` (mantenimiento${window && ` «${window}»`})`}.`,
    pausedByHand: 'Has pedido una comprobación, así que se hace igualmente. No se envían alertas.',
    pausedMeanwhile: (what: string) => `${what}: el sitio estuvo en pausa durante esta comprobación, así que el resultado no cuenta.`,
    pauseStarted: (who: string, until: string) => `En pausa hasta el ${until}: ${who}. Hasta entonces no hay comprobaciones automáticas ni alertas. Para terminarla antes: journeyguard resume`,
    pauseFile: (file: string) => `Guardado en ${file}. El programa que hace las comprobaciones debe usar la misma carpeta de datos.`,
    allSites: 'todos los sitios',
    nothingPaused: 'No hay nada en pausa.',
    notPaused: (who: string) => `No está en pausa: ${who}.`,
    resumed: (who: string) => `Se comprueban de nuevo desde ahora, empezando por una comprobación de cada recorrido: ${who}.`,
    windowStays: 'Ese mantenimiento está escrito en el archivo de configuración y «resume» no lo termina.',
    safeModeOff: 'El modo seguro está DESACTIVADO: los recorridos pueden realizar pedidos y pagos reales.',
    inconclusive: (n: number) => (n === 1 ? '1 recorrido no se pudo comprobar del todo (mira las advertencias de arriba)' : `${n} recorridos no se pudieron comprobar del todo (mira las advertencias de arriba)`),
  },
} satisfies Record<Lang, unknown>;

/** The modes of the demo in which something is broken for good. Many others look like a fault and are none. */
const DEMO_FAULTS = new Set<string>(['checkout', 'add-to-cart', 'payment', 'cart-session', 'contact', 'down', 'flaky-checkout']);
/** The demo's narration. CI reads the English lines, so keep their wording. */
const DEMO_SAY: Record<Lang, { running: string; healthy: string; broken: (mode: string) => string; changed: (mode: string) => string; dashboard: string; stop: string; toggle: string }> = {
  en: {
    running: 'demo shop running at',
    healthy: '1) The shop is healthy:',
    broken: (mode) => `2) Now we break it (--break ${mode}) — this is what an owner normally never notices:`,
    changed: (mode) => `2) Now we change something (--break ${mode}). This is what JourneyGuard says about it:`,
    dashboard: 'Dashboard:',
    stop: '(Ctrl+C to stop)',
    toggle: 'Toggle failures live',
  },
  el: {
    running: 'το δοκιμαστικό eShop τρέχει στο',
    healthy: '1) Το eShop λειτουργεί κανονικά:',
    broken: (mode) => `2) Τώρα το «σπάμε» (--break ${mode}): αυτό συνήθως δεν το προσέχει κανείς:`,
    changed: (mode) => `2) Τώρα αλλάζουμε κάτι (--break ${mode}). Δείτε τι λέει το JourneyGuard:`,
    dashboard: 'Πίνακας ελέγχου:',
    stop: '(Ctrl+C για τερματισμό)',
    toggle: 'Αλλάξτε τη βλάβη ζωντανά',
  },
  es: {
    running: 'la tienda de demostración funciona en',
    healthy: '1) La tienda funciona bien:',
    broken: (mode) => `2) Ahora la rompemos (--break ${mode}): esto es lo que normalmente nadie nota:`,
    changed: (mode) => `2) Ahora cambiamos algo (--break ${mode}). Esto es lo que dice JourneyGuard:`,
    dashboard: 'Panel:',
    stop: '(Ctrl+C para salir)',
    toggle: 'Cambia el fallo en directo',
  },
};

/** A --lang value, if it names a supported language. */
function langOption(value: unknown): Lang | undefined {
  return value === 'en' || value === 'el' || value === 'es' ? value : undefined;
}


function printRun(run: RunResult, dataDir?: string, lang: Lang = 'en'): void {
  const say = SAY[lang];
  const tag = run.status === 'failed' ? red(bold(say.failed)) : run.status === 'warning' ? yellow(bold(say.warning)) : green(bold(say.passed));
  console.log(`\n${bold(run.siteName)} › ${run.journeyName}  ${tag}  ${dim(formatDuration(run.durationMs))}${run.attempts > 1 ? dim(` (${say.attempts(run.attempts)})`) : ''}`);
  for (const s of run.stages) {
    if (s.status === 'passed') console.log(`  ${green('✔')} ${s.name}`);
    else if (s.status === 'failed') console.log(`  ${red('✖')} ${s.name} ${dim('—')} ${red(localizeError(s.error ?? '', lang))}`);
    else if (s.status === 'warning') console.log(`  ${yellow('!')} ${s.name} ${dim('—')} ${yellow(localizeError(s.reason ?? '', lang))}`);
    else console.log(`  ${dim('○')} ${dim(`${s.name} — ${say.notTested}${s.reason ? ` (${localizeError(s.reason, lang)})` : ''}`)}`);
  }
  for (const hint of run.hints) {
    const color = hint.severity === 'critical' ? red : hint.severity === 'warning' ? yellow : cyan;
    console.log(`  ${color('→')} ${bold(hint.title)}\n    ${dim(hint.detail)}`);
  }
  const info = infoList(run.info, lang);
  if (info.length) console.log(`  ${dim(info.map(([k, v]) => `${k}: ${v}`).join(' · '))}`);
  if (run.evidence?.screenshot && dataDir) {
    const shot = path.join(dataDir, 'runs', run.siteId, run.journeyId, run.id, run.evidence.screenshot);
    const rel = path.relative(process.cwd(), shot);
    console.log(`  ${dim(say.screenshot)} ${rel.startsWith('..') ? shot : rel}`);
  }
}

function configPath(arg?: string): string {
  return arg ?? process.env.JOURNEYGUARD_CONFIG ?? 'journeyguard.yml';
}

async function load(file: string, overrides: { headed?: boolean; port?: string; host?: string; skipAlerts?: boolean }): Promise<Config> {
  const config = await loadConfig(file, process.env, { skipAlerts: overrides.skipAlerts });
  if (overrides.headed) config.settings.browser.headless = false;
  if (overrides.port) config.settings.dashboard.port = Number(overrides.port);
  if (overrides.host) config.settings.dashboard.host = overrides.host;
  return config;
}

async function writeReport(file: string, runs: RunResult[], config: Config, json = false): Promise<boolean> {
  const store = new Store(config.settings.dataDir);
  const html = await renderReport(viewsFromRuns(runs, await store.readState(), resolveSites(config)), config.settings, (run, f) => store.artifactPath(run.siteId, run.journeyId, run.id, f) ?? '');
  try {
    await writeFile(file, html);
  } catch (e) {
    console.error(red(`Could not write ${file}: ${(e as Error).message}`));
    console.error(dim('With Docker, write into a mounted folder, e.g. -v "$PWD:/out" --user "$(id -u):$(id -g)" ... --report /out/report.html'));
    return false;
  }
  // With --json, stdout is one JSON document and nothing else: a program reads it. Notes for people go to stderr.
  (json ? console.error : console.log)(`\n${dim(SAY[config.settings.language].reportWritten)} ${file}`);
  return true;
}

/** With the names there are, as for an unknown channel. */
const noSite = (config: Config, name: string) => `No site named "${name}". Sites in this file: ${config.sites.map((s) => `"${s.name}"`).join(', ')}`;

/** The sites that were named with --site, all without it. A name that is not in the file is an error: another site must not be checked, paused or written to in its place. */
function chosenSites(config: Config, names: string[] | undefined): ResolvedSite[] | { problem: string } {
  const sites = resolveSites(config);
  if (!names) return sites;
  const unknown = names.find((name) => !sites.some((s) => isNamed(s, name)));
  return unknown === undefined ? sites.filter((s) => names.some((name) => isNamed(s, name))) : { problem: noSite(config, unknown) };
}

async function cmdRun(values: Values): Promise<number> {
  const config = await load(configPath(values.config as string), { headed: values.headed as boolean, skipAlerts: !!values['no-alerts'] });
  // An empty name has always meant every site here, where the worst that can happen is one check too many.
  const named = (values.site as string[] | undefined)?.filter(Boolean);
  const sites = chosenSites(config, named?.length ? named : undefined);
  if ('problem' in sites) {
    console.error(red(sites.problem));
    return 2;
  }
  const save = !values['no-save'];
  const json = !!values.json;
  // With --json only the results go to stdout: a program reads it.
  const note = (line: string) => (json ? console.error : console.log)(yellow(line));
  const engine = new Engine(config, sites, {
    onResult: (run) => {
      if (!json) printRun(run, save ? config.settings.dataDir : undefined, config.settings.language);
    },
    onAlert: (title, results) => {
      if (json) return;
      for (const r of results) console.log(`  ${r.ok ? green('✉') : red('✉')} ${dim(`${r.channel}: ${r.ok ? SAY[config.settings.language].sent(title) : r.error}`)}`);
    },
    onHeld: (title, until, site) => note(SAY[config.settings.language].held(title, dateTime(until, config.settings.language, site.timezone))),
    onError: (m) => console.error(red(m)),
    onDropped: (run) => note(SAY[config.settings.language].pausedMeanwhile(`${run.siteName} › ${run.journeyName}`)),
  }, { save: save || !!values.report, alert: !values['no-alerts'] });

  const say = SAY[config.settings.language];
  if (!config.settings.safeMode) console.warn(yellow(bold(say.safeModeOff)));
  for (const w of config.warnings ?? []) console.warn(yellow(`! ${w}`));
  const paused = await engine.paused();
  for (const site of sites) {
    const pause = paused.get(site.id);
    if (pause) note(pausedLine(site, pause, config.settings.language));
  }
  if (paused.size && !values.due) note(say.pausedByHand);
  const targets = values.due ? await engine.dueTargets() : sites.flatMap((site) => site.journeys.map((journey) => ({ site, journey })));
  if (!targets.length) {
    if (json) console.log('[]');
    else if (!paused.size) console.log(dim(say.nothingDue));
    return 0;
  }
  if (!json) console.log(dim(`JourneyGuard v${VERSION} · ${say.journeys(targets.length)}`));
  let skipped = 0;
  const runs = await engine.run(targets, { manual: !values.due, skipped: () => skipped++ });
  // Every site that was due went into a pause meanwhile: there is no result to report, good or bad.
  if (skipped && !runs.length) {
    if (json) console.log('[]');
    return 0;
  }
  const reportOk = values.report ? await writeReport(values.report as string, runs, config, json) : true;
  if (json) console.log(JSON.stringify(runs, null, 2));
  const code = summarize(runs, json, config.settings.language);
  return code === 0 && !reportOk ? 2 : code;
}

function pausedLine(site: ResolvedSite, pause: ActivePause, lang: Lang): string {
  return SAY[lang].pausedUntil(site.name, pauseEnd(site, pause, lang), pause.reason === 'window' ? (pause.name ?? '') : undefined);
}

/** Prints the closing line and returns the exit code: 1 = a journey is broken, 2 = nothing could be checked. */
function summarize(runs: RunResult[], json: boolean, lang: Lang = 'en'): number {
  const say = SAY[lang];
  const failed = runs.filter((r) => r.status === 'failed').length;
  const unchecked = runs.filter((r) => r.monitorError);
  if (!json) {
    if (unchecked.length) {
      console.log(`\n${red(bold(say.unchecked(unchecked.length)))}: ${unchecked[0]!.monitorError}`);
      if (/executable doesn't exist/i.test(unchecked[0]!.monitorError ?? '')) {
        console.log(yellow('Chromium is not installed. Run: npx playwright install --with-deps chromium (on Linux it asks for sudo to add system libraries), or use the Docker image.'));
      }
    }
    const checked = runs.length - unchecked.length;
    const partial = runs.filter((r) => r.inconclusive && !r.monitorError).length;
    console.log(`\n${failed ? red(bold(say.failing(failed))) : partial ? yellow(bold(say.inconclusive(partial))) : checked ? green(bold(say.allWorking)) : red(bold(say.nothingChecked))} ${dim(`(${say.checked(checked)})`)}`);
  }
  // 1 = a journey is broken, 2 = JourneyGuard could not check (never report "all good" then).
  return failed ? 1 : unchecked.length ? 2 : 0;
}

async function cmdStart(values: Values, withScheduler: boolean): Promise<number> {
  const config = await load(configPath(values.config as string), { headed: values.headed as boolean, port: values.port as string, host: values.host as string });
  const sites = resolveSites(config);
  const { host, port, password } = config.settings.dashboard;
  const publicHost = !['127.0.0.1', 'localhost', '::1'].includes(host);
  if (publicHost && !values['allow-no-password']) {
    // The dashboard shows screenshots of client sites and can trigger checks: never expose it open.
    if (!password) {
      console.error(red(`Refusing to serve the dashboard on ${host} without a password. Set JOURNEYGUARD_PASSWORD (or settings.dashboard.password), or bind to 127.0.0.1.`));
      return 2;
    }
    if (password.length < 10 || /^(change-?me|password|admin|journeyguard)$/i.test(password)) {
      console.error(red('The dashboard password is too weak for a public address: use at least 10 characters (e.g. openssl rand -hex 12).'));
      return 2;
    }
  }
  if (!config.settings.safeMode) console.warn(yellow(bold('Safe mode is OFF: journeys may place real orders and payments.')));
  for (const w of config.warnings ?? []) console.warn(yellow(`! ${w}`));
  let engine: Engine | undefined;
  let scheduler: Scheduler | undefined;
  if (withScheduler) {
    engine = new Engine(config, sites, {
      onResult: (run) => console.log(`${new Date().toISOString()} ${run.status.toUpperCase().padEnd(7)} ${run.siteName} › ${run.journeyName}${run.failedStage ? ` (at ${run.failedStage})` : ''}`),
      onAlert: (title, results) => results.forEach((r) => console.log(`${new Date().toISOString()} ALERT   ${r.channel}: ${r.ok ? title : `failed: ${r.error}`}`)),
      onHeld: (title, until, site) => console.log(`${new Date().toISOString()} WAITING ${title} (quiet hours, until ${dateTime(until, 'en', site.timezone)})`),
      onError: (m) => console.error(`${new Date().toISOString()} ERROR   ${m}`),
      onPause: (site, pause) => console.log(`${new Date().toISOString()} ${pause ? 'PAUSED ' : 'RESUMED'} ${site.name}${pause ? ` until ${pauseEnd(site, pause, 'en')} (${pause.reason === 'command' ? 'journeyguard pause' : `maintenance window${pause.name ? ` "${pause.name}"` : ''}`})` : ''}`),
      onDropped: (run) => console.log(`${new Date().toISOString()} SKIPPED ${run.siteName} › ${run.journeyName} (the site was paused during this check: the result does not count)`),
    });
    scheduler = new Scheduler(engine, 15_000, (m) => console.error(`${new Date().toISOString()} ERROR   ${m}`));
  }
  const server = createServer({ config, sites, engine, scheduler });
  const actual = await listen(server, host, port);
  console.log(`${bold('JourneyGuard')} v${VERSION} dashboard on ${cyan(`http://${host === '0.0.0.0' ? 'localhost' : host}:${actual}`)}`);
  if (scheduler) {
    console.log(dim(`Watching ${sites.reduce((n, s) => n + s.journeys.length, 0)} journey(s) across ${sites.length} site(s)…`));
    for (const w of routingWarnings(config, sites)) console.warn(yellow(`! ${w}`));
  }
  const stop = () => {
    scheduler?.stop();
    server.close();
    process.exit(0);
  };
  // Before the first round of checks, which can take minutes: a stop during that round must not be lost.
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  await scheduler?.start();
  return new Promise<number>(() => undefined);
}

/** One-off check of any site with the journeys detection suggests: no config, no alerts, no messages sent. */
async function cmdCheck(url: string | undefined, values: Values): Promise<number> {
  if (!url) {
    console.error('Usage: journeyguard check <url> [--lang el] [--report report.html] [--json]');
    return 2;
  }
  const json = !!values.json;
  const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  const guess: Lang = langOption(values.lang) ?? (/\.(gr|cy)(?:[:/]|$)/i.test(target) ? 'el' : 'en');
  let d: Awaited<ReturnType<typeof detect>>;
  try {
    d = await detect(target);
  } catch (e) {
    const raw = (e as Error).message || 'no answer';
    const why = localizeReason(raw, guess);
    // A program that reads the JSON (the GitHub Action) must be able to tell "the site did not answer"
    // from "JourneyGuard could not run": for a monitor the first is an outage, the second is not.
    // An address that is not an address is neither: it is a mistake to correct, so it gets its own key.
    const key = raw === 'this is not a valid web address' ? 'invalid' : 'unreachable';
    if (json) console.log(JSON.stringify({ detection: null, runs: [], [key]: { url: target, reason: why } }, null, 2));
    console.error(red(SAY[guess].unreachable(target, why)));
    return 2;
  }
  const home = new URL(d.url);
  // Keep the folder the user typed (a shop in /eshop/), but not one a redirect added (/el/, /en/).
  const siteUrl = siteBase(target, d.url);
  const lang: Lang = langOption(values.lang) ?? (/\.(gr|cy)$/i.test(home.hostname) ? 'el' : 'en');
  const say = SAY[lang];
  const send = !!values['send-test-message'];
  const journeys = d.journeys.map((j) => (j.preset === 'contact-form' ? { ...j, options: { ...(j.options ?? {}), submit: send } } : j));
  // A private scratch folder: a one-off check never mixes with a monitor's history.
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'journeyguard-check-'));
  try {
    const config = normalizeConfig({
      settings: { dataDir, language: lang, browser: { headless: !values.headed } },
      sites: [{ name: home.hostname.replace(/^www\./, ''), url: siteUrl, journeys }],
    });
    const sites = resolveSites(config);
    if (!json) {
      const found = [d.platform !== 'unknown' ? PLATFORM_LABELS[d.platform] : undefined, d.contactPath ? say.contactAt(d.contactPath) : undefined, d.cdn].filter(Boolean);
      console.log(`${bold('JourneyGuard')} v${VERSION} · ${say.checking} ${cyan(siteUrl)}${found.length ? dim(` (${found.join(' · ')})`) : ''}`);
      if (d.contactPath && !send) console.log(dim(say.formNotSent));
    }
    const engine = new Engine(config, sites, { onResult: (run) => (json ? undefined : printRun(run, undefined, lang)), onError: (m) => console.error(red(m)) }, { save: true, alert: false });
    const runs = await engine.runAll();
    const reportOk = values.report ? await writeReport(values.report as string, runs, config, json) : true;
    if (json) console.log(JSON.stringify({ detection: d, runs }, null, 2));
    const code = summarize(runs, json, lang);
    if (!json && !values.report && runs.some((r) => r.status !== 'passed')) console.log(dim(say.reportHint));
    return code === 0 && !reportOk ? 2 : code;
  } finally {
    await rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function cmdDetect(url: string | undefined): Promise<number> {
  if (!url) {
    console.error('Usage: journeyguard detect <url>');
    return 2;
  }
  let d: Awaited<ReturnType<typeof detect>>;
  try {
    d = await detect(/^https?:\/\//i.test(url) ? url : `https://${url}`);
  } catch (e) {
    console.error(red(SAY.en.unreachable(url, (e as Error).message || 'no answer')));
    return 2;
  }
  console.log(`${bold(d.url)}  ${dim(`HTTP ${d.status}`)}`);
  console.log(`  Platform:  ${bold(d.platform)}${d.signals.length ? dim(` (${d.signals.join(', ')})`) : ''}`);
  if (d.contactPath) console.log(`  Contact:   ${d.contactPath}`);
  if (d.captcha) console.log(`  CAPTCHA:   ${d.captcha}`);
  if (d.cdn) console.log(`  CDN/WAF:   ${d.cdn}`);
  console.log(`  Suggested: ${d.journeys.map((j) => j.preset).join(', ')}`);
  return 0;
}

async function cmdInit(url: string | undefined, values: Values): Promise<number> {
  const file = configPath(values.config as string);
  if (existsSync(file) && !values.force) {
    console.error(red(`${file} already exists (use --force to overwrite)`));
    return 2;
  }
  const interactive = !values.yes && !!process.stdin.isTTY && !!process.stdout.isTTY;
  try {
    await runSetup({
      configFile: file,
      url,
      interactive,
      language: langOption(values.lang),
      // Without a terminal (CI, docker without -it) use defaults and just report what was written.
      prompter: interactive ? undefined : { ask: async (_q, fallback) => fallback ?? '', say: (m) => console.log(m), close: () => undefined },
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'ABORT_ERR') {
      console.log(`\n${yellow('Setup cancelled. Nothing was written.')}`);
      return 130;
    }
    throw e;
  }
  return 0;
}

const labels = (list: AlertConfig[]) => list.map(channelLabel).join(', ');

/** The channels as `validate` lists them, with the language of those that do not get the report language. */
const readers = (list: AlertConfig[], standard: Lang) => list.map((a) => `${channelLabel(a)}${(a.language ?? standard) === standard ? '' : ` (${a.language})`}`).join(', ');

/** The line of `validate` about one site. Nothing for a site that has no channel without meaning to: that is a warning. */
function alertsGoTo(site: ResolvedSite, lang: Lang): string | undefined {
  const off = 'global channels switched off for this site';
  if (site.alerts.length) return `Alerts go to: ${readers(site.alerts, lang)}${site.globalAlerts ? '' : `   (${off})`}`;
  if (site.globalAlerts) return undefined;
  if (site.journeys.some((j) => j.alerts.length)) return `Alerts go to: only the channels of its journeys   (${off})`;
  return 'Alerts go to: nobody, switched off for this site: failures will only show on the dashboard';
}

/** How often `validate` says an alert about this journey is repeated. Nothing when there is nobody to repeat it to. */
function reminders(j: ResolvedJourney): string {
  if (!j.alerts.length) return '';
  return j.remindEveryMs ? ` · reminders every ${formatDuration(j.remindEveryMs)}` : ' · no reminders';
}

async function cmdValidate(values: Values): Promise<number> {
  const config = await loadConfig(configPath(values.config as string));
  const sites = resolveSites(config);
  const lang = config.settings.language;
  console.log(`${green('✔')} ${config.path} is valid`);
  for (const w of config.warnings ?? []) console.warn(yellow(`! ${w}`));
  for (const s of sites) {
    // The name is not checked, so anything can stand there; of an address with a secret the host is enough.
    console.log(`  ${bold(looksSecret(s.name) ? '(a name that looks like an address or a token)' : s.name)} ${dim(looksSecret(s.url.replace(/^https?:\/\//i, '')) ? new URL(s.url).origin : s.url)}`);
    for (const j of s.journeys) {
      const extra = without(j.alerts, s.alerts);
      console.log(`    • ${j.name} ${dim(`every ${formatDuration(j.intervalMs)} · ${j.stages.length} stages${reminders(j)}`)}${extra.length ? `   (alerts ${s.alerts.length ? 'also ' : ''}to: ${readers(extra, lang)})` : ''}`);
    }
    const to = alertsGoTo(s, lang);
    if (to) console.log(`    ${to}`);
    if (s.quietHours) console.log(`    Quiet hours: ${quietRange(s.quietHours)} (${s.timezone})${s.quietHours.failures === 'send' ? ', a new problem is sent at once' : ''}`);
    for (const w of s.maintenance) {
      const over = w.kind === 'once' && instantOf(w.to, s.timezone!, true) <= Date.now();
      console.log(`    Not checked: ${windowText(w)}${w.name ? ` "${w.name}"` : ''} (${s.timezone})${over ? ' (over)' : ''}`);
    }
  }
  if (config.alerts.length) console.log(`  When JourneyGuard itself cannot run checks: ${readers(uniqueChannels(config.alerts), lang)}`);
  for (const w of routingWarnings(config, sites)) console.log(yellow(`  ${w}`));
  return 0;
}

/** An empty name is a variable of a script that was not set. Taken for "all sites" or for the first one, it would act on the site of another client. */
const EMPTY_SITE = '--site is empty: write the name of the site, or leave --site out.';

/** `pause` and `resume`: they only write a file, which `start`, `run --due` and the dashboard read. */
async function cmdPause(command: 'pause' | 'resume', arg: string | undefined, values: Values): Promise<number> {
  const refuse = (message: string) => {
    console.error(red(message));
    return 2;
  };
  // A name or a time without its option would be ignored, and all sites paused in place of one.
  if (arg !== undefined) return refuse(`"${arg}" is not understood here. For one site write --site "My Shop"${command === 'pause' ? ', for a length of time --for 30m' : ''}.`);
  const names = values.site as string[] | undefined;
  if (names?.includes('')) return refuse(EMPTY_SITE);
  if (command === 'resume' && (values.for !== undefined || values.status)) return refuse('--for and --status belong to "journeyguard pause".');
  if (values.status && values.for !== undefined) return refuse('Use either --for or --status, not both.');
  let forMs = DEFAULT_PAUSE_MS;
  try {
    if (values.for !== undefined) forMs = parsePauseFor(values.for as string);
  } catch (e) {
    return refuse((e as Error).message);
  }

  // Channels are not needed here: a deploy script may not have their secrets.
  const config = await load(configPath(values.config as string), { skipAlerts: true });
  const { language: lang, dataDir, timezone } = config.settings;
  const say = SAY[lang];
  const sites = chosenSites(config, names);
  if ('problem' in sites) return refuse(sites.problem);
  const who = (list: ResolvedSite[]) => (!names && list.length === sites.length ? say.allSites : list.map((s) => s.name).join(', '));
  const ids = sites.map((s) => s.id);
  const { entries, damaged } = await readPauses(dataDir);
  let now = Date.now();
  const pausesOf = (list: typeof entries, of = sites) => of.flatMap((site) => {
    const pause = activePause(site, list, now);
    return pause ? [{ site, pause }] : [];
  });
  /** With the other sites that are paused: "nothing is paused" would be taken for all of them. */
  const sayNotPaused = (list: typeof entries) => {
    console.log(names ? say.notPaused(who(sites)) : say.nothingPaused);
    if (names) for (const { site, pause } of pausesOf(list, resolveSites(config))) console.log(pausedLine(site, pause, lang));
  };

  if (values.status) {
    if (damaged) console.error(yellow('pause.json could not be read, or not all of it. "journeyguard resume" writes the file anew.'));
    const paused = pausesOf(entries);
    for (const { site, pause } of paused) console.log(pausedLine(site, pause, lang));
    if (!paused.length) sayNotPaused(entries);
    return 0;
  }

  let [before, next] = [entries, entries];
  if (command === 'pause' || entries.length || damaged) {
    try {
      ({ before, after: next, now } = await changePauses(dataDir, (list, at) => (command === 'pause' ? withPause(list, ids, forMs, at) : withoutPause(list, ids, at))));
    } catch (e) {
      return refuse(`Could not write pause.json in ${dataDir}: ${(e as Error).message}. Run this command as the user that runs JourneyGuard.`);
    }
  }
  const after = pausesOf(next);
  if (command === 'pause') {
    const until = now + forMs;
    const zone = new Set(sites.map((s) => s.timezone)).size === 1 ? sites[0]! : { timezone };
    console.log(say.pauseStarted(who(sites), pauseEnd(zone, { until, reason: 'command' }, lang)));
    for (const { site, pause } of after) if (pause.until > until) console.log(pausedLine(site, pause, lang));
    // A monitor with another data folder does not see the pause, and nothing else would show it.
    console.log(dim(say.pauseFile(pauseFile(dataDir))));
    return 0;
  }
  const resumed = pausesOf(before).map((p) => p.site).filter((site) => !after.some((p) => p.site === site));
  if (resumed.length) console.log(say.resumed(who(resumed)));
  for (const { site, pause } of after) console.log(pausedLine(site, pause, lang));
  if (after.length) console.log(say.windowStays);
  if (!resumed.length && !after.length) sayNotPaused(next);
  return 0;
}

async function cmdTestAlerts(values: Values): Promise<number> {
  if (values.site !== undefined && values.all) {
    console.error(red('Use either --site or --all, not both.'));
    return 2;
  }
  const names = values.site as string[] | undefined;
  if (names?.includes('')) {
    console.error(red(EMPTY_SITE));
    return 2;
  }
  const config = await loadConfig(configPath(values.config as string));
  const sites = resolveSites(config);
  const only = chosenSites(config, names);
  if ('problem' in only) {
    console.error(red(only.problem));
    return 2;
  }
  const { sends, leftOut } = testPlan(config, sites, { only: names && only, all: !!values.all });
  if (!sends.length && !leftOut.length) {
    console.error(yellow(names ? `${only.map((s) => `"${s.name}"`).join(', ')} ${only.length > 1 ? 'have' : 'has'} no alert channel.` : 'No alerts configured.'));
    return 2;
  }
  if (!config.alerts.length) console.error(yellow(NO_GLOBAL_CHANNEL));
  const results = (await Promise.all(sends.map(({ site, channels }) => dispatchTo(channels, (lang) => testMessage(site, lang), config.settings.language)))).flat();
  for (const r of results) console.log(`${r.ok ? green('✔') : red('✖')} ${r.channel}${r.error ? `: ${r.error}` : ''}`);
  if (leftOut.length) {
    const example = sites.find((s) => without(leftOut, [...s.alerts, ...s.journeys.flatMap((j) => j.alerts)]).length < leftOut.length)!;
    console.log(`Not tested: ${leftOut.length} channel${leftOut.length === 1 ? '' : 's'} that only sites use (${labels(leftOut)}).`);
    console.log(dim(`  Test one site:   journeyguard test-alerts --site "${example.name}"`));
    console.log(dim('  Test everything: journeyguard test-alerts --all'));
  }
  if (!results.length) return 2;
  return results.every((r) => r.ok) ? 0 : 1;
}

function testMessage(site: ResolvedSite, lang: Lang): AlertMessage {
  const fake: RunResult = {
    id: 'test',
    siteId: site.id,
    siteName: site.name,
    siteUrl: site.url,
    journeyId: 'test',
    journeyName: t(lang, 'alertTest'),
    status: 'passed',
    startedAt: new Date().toISOString(),
    durationMs: 0,
    attempts: 1,
    stages: [{ name: t(lang, 'alertChannel'), status: 'passed', durationMs: 0, steps: [] }],
    hints: [],
    info: {},
  };
  return buildMessage(fake, 'test', lang);
}

async function cmdDemo(values: Values): Promise<number> {
  const mode = (values.break as BreakMode | undefined) ?? 'checkout';
  if (!BREAK_MODES.includes(mode)) {
    console.error(`Unknown --break mode. Use one of:\n${breakModes()}`);
    return 2;
  }
  const shop = await startDemoShop(0, 'none');
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'journeyguard-demo-'));
  const config = normalizeConfig({
    settings: {
      dataDir,
      interval: '1h',
      timeout: '10s',
      retries: 0,
      language: langOption(values.lang) ?? 'en',
      browser: { headless: !values.headed },
      dashboard: { ...DEFAULT_SETTINGS.dashboard, port: Number(values.port ?? 8080) },
    },
    sites: [
      {
        name: 'Aegean Coffee Co. (demo)',
        url: shop.url,
        journeys: [{ preset: 'woocommerce' }, { preset: 'contact-form', options: { path: '/contact/' } }, { preset: 'website', options: { ssl: false } }],
      },
    ],
  });
  const sites = resolveSites(config);
  const engine = new Engine(config, sites, { onResult: (run) => printRun(run, dataDir, config.settings.language) }, { save: true, alert: false });

  const demo = DEMO_SAY[config.settings.language];
  console.log(`${bold('JourneyGuard demo')} · ${demo.running} ${cyan(shop.url)}\n`);
  console.log(bold(demo.healthy));
  await engine.runAll();
  console.log(`\n${bold((DEMO_FAULTS.has(mode) ? demo.broken : demo.changed)(mode))}`);
  shop.setMode(mode);
  await engine.runAll();

  const server = createServer({ config, sites, engine });
  // The demo only shows fake data, so it may listen on all interfaces (needed inside Docker).
  const demoHost = (values.host as string | undefined) ?? '127.0.0.1';
  const port = await listen(server, demoHost, config.settings.dashboard.port).catch(() => listen(server, demoHost, 0));
  console.log(`\n${bold(demo.dashboard)} ${cyan(`http://localhost:${port}`)}   ${dim(demo.stop)}`);
  console.log(dim(`${demo.toggle}: ${shop.url}/__demo/break?mode=none|checkout|…  (journeyguard --help)`));
  const stop = async () => {
    server.close();
    await shop.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  return new Promise<number>(() => undefined);
}

const readOptions = (args: string[]) =>
  parseArgs({
    args,
    allowPositionals: true,
    options: {
      config: { type: 'string', short: 'c' },
      site: { type: 'string', multiple: true },
      report: { type: 'string' },
      json: { type: 'boolean' },
      'no-save': { type: 'boolean' },
      'no-alerts': { type: 'boolean' },
      headed: { type: 'boolean' },
      port: { type: 'string' },
      host: { type: 'string' },
      break: { type: 'string' },
      force: { type: 'boolean' },
      'allow-no-password': { type: 'boolean' },
      lang: { type: 'string' },
      'send-test-message': { type: 'boolean' },
      due: { type: 'boolean' },
      all: { type: 'boolean' },
      for: { type: 'string' },
      status: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });

/** What is wrong with the options, in one line; Node adds advice about its own rules. */
function optionProblem(e: Error): string {
  const option = /'(?:-\w, )?(--?[\w-]+)/.exec(e.message)?.[1] ?? '';
  const code = (e as { code?: string }).code;
  if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') return `Unknown option ${option}.`;
  if (/does not take an argument/.test(e.message)) return `${option} takes no value.`;
  return `${option} needs a value${option === '--for' ? ', e.g. --for 30m' : option === '--site' ? ', e.g. --site "My Shop"' : ''}.`;
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  let parsed: ReturnType<typeof readOptions>;
  try {
    parsed = readOptions(argv);
  } catch (e) {
    if (!String((e as { code?: string }).code).startsWith('ERR_PARSE_ARGS_')) throw e;
    console.error(red(`${optionProblem(e as Error)} Nothing was done. "journeyguard --help" lists the options.`));
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const [command, arg] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return command || values.help ? 0 : 1;
  }
  try {
    switch (command) {
      case 'run':
        return await cmdRun(values);
      case 'start':
      case 'watch':
        return await cmdStart(values, true);
      case 'serve':
        return await cmdStart(values, false);
      case 'check':
        return await cmdCheck(arg, values);
      case 'detect':
        return await cmdDetect(arg);
      case 'init':
        return await cmdInit(arg, values);
      case 'validate':
        return await cmdValidate(values);
      case 'pause':
      case 'resume':
        return await cmdPause(command, arg, values);
      case 'test-alerts':
        return await cmdTestAlerts(values);
      case 'demo':
        return await cmdDemo(values);
      default:
        console.error(`Unknown command "${command}"\n`);
        console.log(HELP);
        return 2;
    }
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(red(e.message));
      return 2;
    }
    const message = (e as Error).message ?? String(e);
    if (/executable doesn't exist/i.test(message)) {
      console.error(red('Chromium is not installed. Run: npx playwright install --with-deps chromium (on Linux it asks for sudo to add system libraries), or use the Docker image.'));
      return 2;
    }
    if (/missing dependencies|install-deps|error while loading shared libraries/i.test(message)) {
      console.error(red('Chromium is installed but system libraries are missing. Run: npx playwright install-deps chromium (it asks for sudo)'));
      console.error(dim(message.split('\n').slice(0, 6).join('\n')));
      return 2;
    }
    throw e;
  }
}
