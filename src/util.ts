const DURATION_RE = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i;
const UNIT_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** Parses "500ms", "30s", "15m", "24h", "1d" or a bare number of milliseconds. */
export function parseDuration(value: string | number, field = 'duration'): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${field}: ${value}`);
    return value;
  }
  const match = typeof value === 'string' ? DURATION_RE.exec(value.trim()) : null;
  if (!match) throw new Error(`Invalid ${field}: ${quoted(value)} (use e.g. 30s, 15m, 24h)`);
  const unit = (match[2] ?? 'ms').toLowerCase();
  return Math.round(Number(match[1]) * (UNIT_MS[unit] ?? 1));
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  const hours = ms / 3_600_000;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

const GREEK_MAP: Record<string, string> = {
  α: 'a', ά: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', έ: 'e', ζ: 'z', η: 'i', ή: 'i', θ: 'th',
  ι: 'i', ί: 'i', ϊ: 'i', ΐ: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', ό: 'o',
  π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', ύ: 'y', ϋ: 'y', ΰ: 'y', φ: 'f', χ: 'ch',
  ψ: 'ps', ω: 'o', ώ: 'o',
};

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
 * A value from the configuration file in quotation marks, for repeating it in a message, or undefined when it
 * may be a secret that got into the wrong place: a password is one word that mixes capitals, small letters
 * and digits, and not only at its end ("ClientA2024" is a name). The same for a list or a block, because
 * anything can stand in it.
 */
export function repeated(value: unknown): string | undefined {
  const text = String(value).trim();
  const isPassword = /^\S{8,}$/.test(text) && /\p{Ll}/u.test(text) && /\p{Lu}/u.test(text) && /\d\p{L}/u.test(text);
  return (typeof value === 'object' && value !== null) || isPassword || looksSecret(text) ? undefined : `"${truncate(text, 80)}"`;
}
/** The same for the middle of a sentence. */
export const quoted = (value: unknown): string => repeated(value) ?? 'this value';

/** URL/file-safe identifier. Transliterates Greek so "Κατάστημα" becomes "katastima". */
export function slugify(input: string): string {
  const lower = input.toLowerCase();
  let out = '';
  for (const ch of lower) out += GREEK_MAP[ch] ?? ch;
  return (
    out
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'item'
  );
}

/** Replaces ${VAR} and ${VAR:-default} with environment values. */
export function interpolateEnv(value: string, env: NodeJS.ProcessEnv = process.env): string {
  return value.replace(/\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/gi, (_m, name: string, fallback?: string) => {
    const v = env[name];
    if (v !== undefined && v !== '') return v;
    return fallback ?? '';
  });
}

/** Settings that are numbers, so `${RETRIES:-1}` becomes 1, not "1". */
const NUMERIC_KEYS = new Set(['retries', 'keepRuns', 'port', 'sslMinDays', 'width', 'height']);
const SINGLE_PLACEHOLDER = /^\$\{[A-Z0-9_]+(?::-[^}]*)?\}$/i;

export function deepInterpolate<T>(input: T, env: NodeJS.ProcessEnv = process.env, key?: string): T {
  if (typeof input === 'string') {
    const value = interpolateEnv(input, env);
    // A value that is only a placeholder takes the type it would have had in YAML.
    if (SINGLE_PLACEHOLDER.test(input.trim())) {
      if (value === 'true' || value === 'false') return (value === 'true') as T;
      if (key && NUMERIC_KEYS.has(key) && /^-?\d+$/.test(value)) return Number(value) as T;
    }
    return value as T;
  }
  if (Array.isArray(input)) return input.map((v) => deepInterpolate(v, env)) as T;
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) out[k] = deepInterpolate(v, env, k);
    return out as T;
  }
  return input;
}

/**
 * The folder a site lives in, from an address a person typed: https://x.gr/eshop → /eshop/,
 * https://x.gr/eshop/index.php → /eshop/, https://x.gr → /.
 */
export function siteFolder(url: string): string {
  const p = new URL(url).pathname;
  if (p.endsWith('/')) return p;
  const last = p.slice(p.lastIndexOf('/') + 1);
  return last.includes('.') ? p.slice(0, p.lastIndexOf('/') + 1) : `${p}/`;
}

/** The base address of a site: its origin plus the folder the person typed (never one a redirect added). */
export function siteBase(typedUrl: string, finalUrl = typedUrl): string {
  const folder = siteFolder(typedUrl);
  return folder === '/' ? new URL(finalUrl).origin : new URL(finalUrl).origin + folder;
}

export function resolveUrl(base: string, target: string): string {
  const root = new URL(base.endsWith('/') ? base : `${base}/`);
  const folder = root.pathname;
  // A site installed in a folder: "/cart/" means https://example.gr/eshop/cart/, not the domain's root.
  if (target.startsWith('/') && !target.startsWith('//') && folder !== '/' && target !== folder.slice(0, -1) && !target.startsWith(folder)) {
    return new URL(folder + target.slice(1), root).toString();
  }
  return new URL(target, root).toString();
}

/** The same host. "www." in front makes no difference: the usual www redirect stays on the same site. */
export function sameHost(a: string, b: string): boolean {
  if (!URL.canParse(a) || !URL.canParse(b)) return false;
  const [x, y] = [a, b].map((url) => new URL(url).hostname.replace(/^www\./, ''));
  return x !== '' && x === y;
}

export function originOf(url: string): string {
  return new URL(url).origin;
}

export function truncate(text: string, max: number): string {
  // Never half of a character that takes two places (an emoji): chat services refuse such a text.
  return text.length > max ? `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : text;
}

/**
 * A text of the shop without what nobody can see but what changes the text around it: control characters
 * (colours and commands for a terminal) and the marks that turn the direction of writing. Line breaks and
 * tabs become spaces unless `lines` keeps them.
 */
export function clean(text: string, lines = false): string {
  const plain = text.replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/\r\n?/g, '\n');
  return (lines ? plain : plain.replace(/[\n\t\u2028\u2029]/g, ' ')).replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '');
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Removes secrets such as bot tokens from URLs before they are logged. */
export function redact(text: string): string {
  return text
    .replace(/bot\d+:[A-Za-z0-9_-]{20,}/g, 'bot***')
    .replace(/(webhooks\/\d+\/)[A-Za-z0-9_-]+/g, '$1***')
    .replace(/(hooks\.slack\.com\/services\/)[^\s"']+/g, '$1***')
    .replace(/(smtps?:\/\/[^:\s]{1,300}:)[^@\s]{1,300}@/g, '$1***@');
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** How many letters have to be typed, removed, replaced or swapped with the next one to get from one word to the other. */
function typos(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, k) => (i && k ? 0 : i + k)));
  for (let i = 1; i <= a.length; i++) {
    for (let k = 1; k <= b.length; k++) {
      d[i]![k] = Math.min(d[i - 1]![k]! + 1, d[i]![k - 1]! + 1, d[i - 1]![k - 1]! + (a[i - 1] === b[k - 1] ? 0 : 1));
      if (i > 1 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1]) d[i]![k] = Math.min(d[i]![k]!, d[i - 2]![k - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

/** The known word that was probably meant, if one is close enough: case, "-" and "_" do not matter. */
export function closest(word: string, known: readonly string[]): string | undefined {
  const plain = (s: string) => s.toLowerCase().replace(/[-_\s]/g, '');
  const best = known.map((k) => ({ k, n: typos(plain(word), plain(k)) })).sort((x, y) => x.n - y.n)[0];
  return best && best.n <= (Math.min(word.length, best.k.length) > 5 ? 2 : 1) ? best.k : undefined;
}

/** localhost, private address ranges and names that never leave a local network (a Docker service, *.test, *.local). */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || /^(127|10)\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h)) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(h)) return true;
  return !h.includes(':') && (!h.includes('.') || /\.(localhost|local|test|internal|lan|home\.arpa)$/.test(h));
}
