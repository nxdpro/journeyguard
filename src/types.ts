import type { Page } from 'playwright';

export type Language = 'en' | 'el' | 'es';

/** A selector can be a single Playwright selector or a list of fallbacks (first match wins). */
export type SelectorInput = string | string[];

/** Steps users can write in YAML. Exactly one action key per step. */
export interface StepBase {
  /** Human-readable label shown in reports. */
  name?: string;
  /** Per-step timeout, e.g. "15s". Defaults to settings.timeout. */
  timeout?: string | number;
  /** If true, a failure of this step is recorded as a warning instead of failing the stage. */
  optional?: boolean;
}

export interface GotoStep extends StepBase { goto: string }
export interface ClickStep extends StepBase { click: SelectorInput | { selector?: SelectorInput; text?: string } }
export interface FillStep extends StepBase { fill: { selector: SelectorInput; value: string } }
export interface SelectStep extends StepBase { select: { selector: SelectorInput; value: string } }
export interface CheckStep extends StepBase { check: SelectorInput }
export interface PressStep extends StepBase { press: { selector?: SelectorInput; key: string } }
export interface ExpectVisibleStep extends StepBase { expectVisible: SelectorInput }
export interface ExpectHiddenStep extends StepBase { expectHidden: SelectorInput }
export interface ExpectTextStep extends StepBase { expectText: string | { selector: SelectorInput; text: string } }
export interface ExpectNoTextStep extends StepBase { expectNoText: string }
export interface ExpectUrlStep extends StepBase { expectUrl: string }
export interface WaitForStep extends StepBase { waitFor: SelectorInput | number }
export interface ScreenshotStep extends StepBase { screenshot: string }

/** Internal step used by presets; never accepted from YAML. */
export interface CustomStep extends StepBase {
  custom: (ctx: StepContext) => Promise<void>;
}

export type Step =
  | GotoStep
  | ClickStep
  | FillStep
  | SelectStep
  | CheckStep
  | PressStep
  | ExpectVisibleStep
  | ExpectHiddenStep
  | ExpectTextStep
  | ExpectNoTextStep
  | ExpectUrlStep
  | WaitForStep
  | ScreenshotStep
  | CustomStep;

export const STEP_ACTIONS = [
  'goto',
  'click',
  'fill',
  'select',
  'check',
  'press',
  'expectVisible',
  'expectHidden',
  'expectText',
  'expectNoText',
  'expectUrl',
  'waitFor',
  'screenshot',
] as const;

export interface Stage {
  name: string;
  steps: Step[];
  /**
   * Marks a stage that is intentionally not executed (e.g. real payments in safe mode).
   * It is reported as "not tested" with this reason.
   */
  notTestedReason?: string;
}

/** Where a contact form's messages arrive, so the test message can be looked for after sending (IMAP). */
export interface InboxConfig {
  host: string;
  port: number;
  user: string;
  /** Always comes from an environment variable; validation refuses a password written into the file. */
  password: string;
  folder: string;
  /** false (plain IMAP) is accepted only for localhost and private test servers. */
  tls: boolean;
  /** How long to wait for the test message, e.g. "3m". */
  wait: string;
  /** Delete the test message once it has been found. */
  delete: boolean;
  /** Not a setting of the file (validation refuses it): the tests shorten the time spent looking for a delivery failure notice. */
  noticeWaitMs?: number;
}

export interface JourneyConfig {
  name?: string;
  preset?: string;
  /** Preset-specific options. */
  options?: Record<string, unknown>;
  /** Flat list of steps (each becomes its own stage unless `stages` is used). */
  steps?: Step[];
  stages?: Stage[];
  /** Override check interval for this journey, e.g. "24h" for contact forms. */
  interval?: string;
  /** Override settings.retries for this journey. */
  retries?: number;
  enabled?: boolean;
  /** contact-form only: the mailbox to look in for the test message. */
  inbox?: InboxConfig;
  /** Channels that only this journey adds. In the file an entry may be the name of a channel; validation puts the channel in its place. */
  alerts?: AlertConfig[];
  /** Milliseconds between reminders about an outage of this journey; 0 = off. In the file: "24h", "2d" or "off". */
  remindEvery?: number;
}

export interface SiteConfig {
  name: string;
  url: string;
  journeys: JourneyConfig[];
  /** Extra headers sent with every request for this site (e.g. a WAF allowlist token). */
  headers?: Record<string, string>;
  interval?: string;
  /** The site's own channels, with names already replaced as on a journey. */
  alerts?: AlertConfig[];
  /** false: messages about this site do not go to the global channels. */
  globalAlerts?: boolean;
  /** As on a journey. */
  remindEvery?: number;
  /** null: "off" for this site. */
  quietHours?: QuietHours | null;
  /** The time zone this site's quiet hours and maintenance windows are written in. */
  timezone?: string;
  /** Windows for this site only, next to those for every site. */
  maintenance?: MaintenanceWindow[];
}

/** Hours in which messages wait: minutes since midnight, on the clock of the time zone they belong to. May cross midnight. */
export interface QuietHours {
  from: number;
  to: number;
  /** 'send': the first alert about a new problem, and the news that one got worse, do not wait. */
  failures: 'hold' | 'send';
}

/** Hours of planned work, in which a site is not checked. Written on the clock of the site's time zone. */
export type MaintenanceWindow =
  /** Minutes since midnight; `days`: 0 = Sunday. One that crosses midnight belongs to the day it starts on. */
  | { kind: 'weekly'; days: number[]; from: number; to: number; name?: string }
  /** "YYYY-MM-DD HH:MM". */
  | { kind: 'once'; from: string; to: string; name?: string };

export interface AlertConfig {
  type: 'telegram' | 'discord' | 'slack' | 'email' | 'webhook';
  name?: string;
  /** Language of the messages to this channel. The report language (settings.language) without it. */
  language?: Language;
  // telegram
  botToken?: string;
  chatId?: string;
  // discord / slack / webhook
  webhookUrl?: string;
  url?: string;
  // email
  smtp?: string;
  from?: string;
  to?: string | string[];
}

export interface Settings {
  interval: string;
  timeout: string;
  retries: number;
  safeMode: boolean;
  language: Language;
  dataDir: string;
  keepRuns: number;
  userAgentSuffix: string;
  headers: Record<string, string>;
  viewport: { width: number; height: number };
  browser: { executablePath?: string; headless: boolean };
  report: { brandName?: string; brandUrl?: string; poweredBy: boolean };
  /** publicUrl is used to link alerts to the dashboard, e.g. https://monitor.example.com */
  dashboard: { host: string; port: number; password?: string; publicUrl?: string };
  /** IANA name, e.g. Europe/Athens. Required once quiet hours or maintenance windows are used: servers often run on UTC. */
  timezone?: string;
  /** Milliseconds between two reminders about an outage that goes on; 0 = off. In the file: "24h", "2d" or "off". */
  remindEvery: number;
  quietHours?: QuietHours;
}

export interface Config {
  settings: Settings;
  /** The global channels: they hear about every site (unless it says otherwise) and about JourneyGuard itself. */
  alerts: AlertConfig[];
  sites: SiteConfig[];
  /** Windows in which no site is checked. */
  maintenance: MaintenanceWindow[];
  /** Absolute path of the config file, if loaded from disk. */
  path?: string;
  /** Things the owner should know about this configuration that do not stop it from working. */
  warnings?: string[];
}

/** A journey after presets have been expanded into concrete stages. */
export interface ResolvedJourney {
  id: string;
  name: string;
  preset?: string;
  stages: Stage[];
  intervalMs: number;
  /** Re-runs before reporting a failure (journeys that send messages default to 0: no duplicates). */
  retries?: number;
  /** Every channel the messages about this journey go to: its own, the site's and the global ones, one per destination. */
  alerts: AlertConfig[];
  /** 0 = no reminders. */
  remindEveryMs: number;
}

export interface ResolvedSite {
  id: string;
  name: string;
  url: string;
  headers: Record<string, string>;
  journeys: ResolvedJourney[];
  /** The site's own channels and the global ones (unless switched off), one per destination. */
  alerts: AlertConfig[];
  globalAlerts: boolean;
  /** Always set together with `quietHours` and with windows in `maintenance`. */
  timezone?: string;
  quietHours?: QuietHours;
  /** The windows for every site and the site's own. */
  maintenance: MaintenanceWindow[];
}

export type StageStatus = 'passed' | 'failed' | 'warning' | 'not_tested';
export type RunStatus = 'passed' | 'failed' | 'warning';

export interface FailedRequest {
  url: string;
  method: string;
  status?: number;
  failure?: string;
  resourceType: string;
}

export interface Evidence {
  url?: string;
  title?: string;
  httpStatus?: number;
  screenshot?: string;
  html?: string;
  consoleErrors: string[];
  failedRequests: FailedRequest[];
  textSample?: string;
  responseHeaders?: Record<string, string>;
}

export interface Hint {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
}

export interface StepResult {
  name: string;
  status: 'passed' | 'failed' | 'warning';
  durationMs: number;
  error?: string;
}

export interface StageResult {
  name: string;
  status: StageStatus;
  durationMs: number;
  steps: StepResult[];
  error?: string;
  reason?: string;
}

export interface PaymentMethod {
  /** The technical id of the method (the value of its input). */
  id: string;
  /** What the customer reads. */
  label: string;
}

/** The payment methods a customer could choose from in one check. */
export interface PaymentSnapshot {
  /** The path of the product that was in the cart, with its query string, and the address of the option deliverTo. */
  cart: string;
  methods: PaymentMethod[];
  /** Ids of the methods whose absence fails the check, because an entry of `expectPayments` names only them. */
  expected?: string[];
}

export interface RunResult {
  id: string;
  siteId: string;
  siteName: string;
  siteUrl: string;
  journeyId: string;
  journeyName: string;
  status: RunStatus;
  startedAt: string;
  durationMs: number;
  attempts: number;
  stages: StageResult[];
  failedStage?: string;
  evidence?: Evidence;
  hints: Hint[];
  info: Record<string, string | number | boolean>;
  /** The payment methods on offer, when the stage that reads them worked. */
  payments?: PaymentSnapshot;
  /** A stage could not be verified (CAPTCHA, bot challenge): the run proves neither failure nor recovery. */
  inconclusive?: boolean;
  /** The monitor itself failed (browser crash, configuration error); the site may be fine. */
  monitorError?: string;
}

export interface StepContext {
  page: Page;
  baseUrl: string;
  timeoutMs: number;
  safeMode: boolean;
  /** Values discovered during the run (e.g. product URL), shown in reports. */
  info: Record<string, string | number | boolean>;
  /** Records the payment methods on offer, for the notice about one that disappears. Kept only when the stage works. */
  recordPayments: (snapshot: PaymentSnapshot) => void;
  /** Record a non-fatal observation. */
  warn: (message: string) => void;
  /** HTTP status of the last main-frame navigation. */
  lastStatus: () => number | undefined;
  /** Saves a named screenshot as run evidence and returns its file name. */
  screenshot: (name: string) => Promise<string | undefined>;
  /** Requests that failed (network error or HTTP >= 400) so far in this run. */
  failedRequests: () => FailedRequest[];
  /** Extra headers for requests to the monitored site, for API calls made outside the page. */
  siteHeaders: Record<string, string>;
}
