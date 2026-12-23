import type { Locator, Page, Request, Response } from 'playwright';
import type { SelectorInput, Step, StepContext } from './types.js';
import { STEP_ACTIONS } from './types.js';
import { SafetyError } from './safety.js';
import { closeWhatCovers, dismissOverlays } from './overlays.js';
import { formatDuration, resolveUrl, truncate } from './util.js';

export class StepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StepError';
  }
}

/** Thrown when a stage cannot be verified safely (e.g. a CAPTCHA). Reported as "not tested". */
export class NotTestedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotTestedError';
  }
}

export function stepAction(step: Step): string {
  if ('custom' in step) return 'custom';
  return Object.keys(step).find((k) => (STEP_ACTIONS as readonly string[]).includes(k)) ?? 'unknown';
}

function selectorLabel(sel: SelectorInput | undefined): string {
  if (sel === undefined) return '';
  return Array.isArray(sel) ? sel.join(' | ') : sel;
}

/** Default human-readable name for a step when the user did not give one. */
export function describeStep(step: Step): string {
  if (step.name) return step.name;
  if ('goto' in step) return `Open ${step.goto}`;
  if ('click' in step) {
    const c = step.click;
    if (typeof c === 'object' && !Array.isArray(c)) return `Click ${c.text ? `"${c.text}"` : selectorLabel(c.selector)}`;
    return `Click ${selectorLabel(c)}`;
  }
  if ('fill' in step) return `Fill ${selectorLabel(step.fill.selector)}`;
  if ('select' in step) return `Select "${step.select.value}" in ${selectorLabel(step.select.selector)}`;
  if ('check' in step) return `Tick ${selectorLabel(step.check)}`;
  if ('press' in step) return `Press ${step.press.key}`;
  if ('expectVisible' in step) return `See ${selectorLabel(step.expectVisible)}`;
  if ('expectHidden' in step) return `Not see ${selectorLabel(step.expectHidden)}`;
  if ('expectText' in step) {
    const t = step.expectText;
    return `See text "${typeof t === 'string' ? t : t.text}"`;
  }
  if ('expectNoText' in step) return `No text "${step.expectNoText}"`;
  if ('expectUrl' in step) return `URL matches ${step.expectUrl}`;
  if ('waitFor' in step) return typeof step.waitFor === 'number' ? `Wait ${step.waitFor}ms` : `Wait for ${selectorLabel(step.waitFor)}`;
  if ('screenshot' in step) return `Screenshot ${step.screenshot}`;
  return 'Custom check';
}

/** Everything that matches one of several fallback selectors, in page order, hidden or not. */
export function locateAll(page: Page, sel: SelectorInput): Locator {
  const list = Array.isArray(sel) ? sel : [sel];
  if (list.length === 0) throw new StepError('Empty selector list');
  let loc = page.locator(list[0]!);
  for (const s of list.slice(1)) loc = loc.or(page.locator(s));
  return loc;
}

/**
 * The first match a visitor can see. Pages often carry a second, hidden copy of a button or a form (a bar
 * that slides in while scrolling, a menu for phones), and it may well come first in the page.
 */
export function locate(page: Page, sel: SelectorInput): Locator {
  return locateAll(page, sel).filter({ visible: true }).first();
}

async function waitVisible(loc: Locator, sel: string, timeout: number): Promise<void> {
  try {
    await loc.waitFor({ state: 'visible', timeout });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') {
      throw new StepError(`Element not visible after ${formatDuration(timeout)}: ${truncate(sel, 160)}`);
    }
    throw e;
  }
}

type GuardWindow = Window & {
  __journeyguardGuard?: {
    blocked: string[];
    check: (el: Element) => string | undefined;
    checkEnter: (el: Element) => string | undefined;
    checkActive: () => string | undefined;
  };
};

/** Asks the in-page guard whether an element is an order/payment control. */
async function dangerOf(loc: Locator, enter = false): Promise<string | undefined> {
  return loc
    .evaluate((el, isEnter) => {
      const g = (window as GuardWindow).__journeyguardGuard;
      return g ? (isEnter ? g.checkEnter(el) : g.check(el)) ?? null : null;
    }, enter)
    .then((r) => r ?? undefined)
    .catch(() => undefined);
}

/** Throws if the in-page guard blocked an order/payment action in any frame since the last check. */
export async function assertNotBlocked(page: Page): Promise<void> {
  for (const frame of page.frames()) {
    // Lazy or still-loading iframes (videos, maps) have no document yet: never wait on them.
    if (frame.isDetached() || !frame.url() || frame.url() === 'about:blank' && frame !== page.mainFrame()) continue;
    const read = frame
      .evaluate(() => {
        const g = (window as GuardWindow).__journeyguardGuard;
        if (!g || !g.blocked.length) return null;
        const first = g.blocked[0]!;
        g.blocked.length = 0;
        return first;
      })
      .catch(() => null);
    const hit = await Promise.race([read, new Promise<null>((r) => setTimeout(() => r(null), 1_500))]);
    if (hit) throw new SafetyError(hit);
  }
}

/** Turns Playwright's "<div …> intercepts pointer events" into an answer a site owner understands. */
function coveredError(e: unknown, label: string): unknown {
  const msg = (e as Error)?.message ?? '';
  const at = msg.indexOf('intercepts pointer events');
  if (at < 0) return e;
  // What covers it is named at the beginning of that line.
  const m = /(<[^<>]{1,160}>)/.exec(msg.slice(msg.lastIndexOf('\n', at) + 1, at).slice(0, 2_000));
  if (!m) return e;
  return new NotTestedError(
    `Something on the page covers the ${label}, so it could not be clicked (${truncate(m[1]!, 120)}). Usually a cookie banner or pop-up JourneyGuard could not close.`,
  );
}

/**
 * Waits until a control could be clicked, closing what lies on top of it as a visitor would. A trial
 * click never clicks, so it can wait for the control to be ready (and so show its final label to the
 * safety check) and be repeated after closing a late pop-up.
 */
async function reach(ctx: StepContext, loc: Locator, left: () => number): Promise<void> {
  try {
    await loc.click({ trial: true, timeout: Math.min(left(), 8_000) });
  } catch (e) {
    if ((e as Error).name !== 'TimeoutError' && !/intercepts pointer events/.test((e as Error).message)) throw e;
    await dismissOverlays(ctx.page);
    if (/intercepts pointer events/.test((e as Error).message)) await closeWhatCovers(ctx.page, loc);
    await loc.click({ trial: true, timeout: left() });
  }
}

/** Pop-ups open a moment after the page: give them this long before asking whether one is in the way. */
const POPUP_DELAY_MS = 3_000;

/**
 * Runs in the page. Themes draw a field's label inside the empty field: the label, or anything else in
 * the row that holds this one field only, is a part of the field and not something that covers it.
 */
function underItsOwnLabel(field: Element): boolean {
  const box = field.getBoundingClientRect();
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  if (!top || top === field) return false;
  if (Array.from((field as HTMLInputElement).labels ?? []).some((label) => label.contains(top))) return true;
  let row: Element | null = null;
  for (let el = field.parentElement; el && !el.matches('form, body') && el.querySelectorAll('input:not([type=hidden]), select, textarea, button').length === 1; el = el.parentElement) row = el;
  return row !== null && row.contains(top);
}

/**
 * "Visible" is also true for a field that lies under a pop-up. Asks whether a visitor could click it;
 * "not tested" when something covers it, because JourneyGuard cannot know whether a customer can close
 * that. Any other reason a trial click gives says nothing about pop-ups and is left alone.
 */
export async function assertNotCovered(ctx: StepContext, loc: Locator, label: string, timeout: number): Promise<void> {
  const age = await ctx.page.evaluate(() => performance.now()).catch(() => POPUP_DELAY_MS);
  if (age < POPUP_DELAY_MS) await ctx.page.waitForTimeout(POPUP_DELAY_MS - age);
  await dismissOverlays(ctx.page);
  await loc.scrollIntoViewIfNeeded({ timeout: 2_000 }).catch(() => undefined);
  if (await loc.evaluate(underItsOwnLabel, undefined, { timeout: 2_000 }).catch(() => false)) return;
  const deadline = Date.now() + Math.min(timeout, 12_000);
  try {
    await reach(ctx, loc, () => Math.max(1_000, deadline - Date.now()));
  } catch (e) {
    const covered = coveredError(e, label);
    if (covered instanceof NotTestedError) throw covered;
  }
}

/** Ticks a checkbox or radio button; "not tested" when a pop-up lies on top of it. */
export async function safeCheck(ctx: StepContext, loc: Locator, label: string, timeout: number): Promise<void> {
  const deadline = Date.now() + timeout;
  const left = () => Math.max(1_000, deadline - Date.now());
  try {
    try {
      await loc.check({ timeout: Math.min(left(), 8_000) });
    } catch (e) {
      if (!/intercepts pointer events/.test((e as Error).message)) {
        if ((e as Error).name !== 'TimeoutError') throw e;
      } else {
        await dismissOverlays(ctx.page);
        await closeWhatCovers(ctx.page, loc);
      }
      await loc.check({ timeout: left() });
    }
  } catch (e) {
    throw coveredError(e, label);
  }
}

/** Clicks a locator, refusing order/payment controls while safe mode is on. */
export async function safeClick(ctx: StepContext, loc: Locator, label: string, timeout: number): Promise<void> {
  await waitVisible(loc, label, timeout);
  const deadline = Date.now() + timeout;
  const left = () => Math.max(1_000, deadline - Date.now());
  // Close cookie banners and pop-ups that appeared since the page loaded, as a visitor would.
  await dismissOverlays(ctx.page);
  try {
    await reach(ctx, loc, left);
    if (ctx.safeMode) {
      const danger = await dangerOf(loc);
      if (danger) throw new SafetyError(danger);
    }
    await loc.click({ timeout: left() });
  } catch (e) {
    throw coveredError(e, label);
  }
  if (ctx.safeMode) await assertNotBlocked(ctx.page);
}

const SUBMIT_KEYS = /^(?:Enter|NumpadEnter|Space| |\r|\n)$/;

/** Statuses a web application firewall answers with when it challenges or blocks a visitor. */
const FIREWALL_STATUSES = new Set([403, 415, 429, 503]);

/** Recognises firewall/bot-protection block pages by the answer and its `content`: they say nothing about what real visitors see. */
async function firewallName(response: Response, content: () => Promise<string>): Promise<string | undefined> {
  if (!FIREWALL_STATUSES.has(response.status())) return undefined;
  const headers = await response.allHeaders().catch(() => ({}) as Record<string, string>);
  if (headers['cf-mitigated']) return 'Cloudflare';
  if (headers['x-sucuri-block']) return 'Sucuri';
  const html = await Promise.race([content().catch(() => ''), new Promise<string>((r) => setTimeout(() => r(''), 3_000))]);
  // Only the block pages themselves count; a normal error page that loads a security plugin's assets does not.
  // Not /cdn-cgi/challenge-platform/scripts/: Cloudflare's bot detection injects that into ordinary pages too.
  if (/window\._cf_chl_opt|\/cdn-cgi\/challenge-platform\/h\/|<title>\s*(?:Attention Required! \| Cloudflare|Just a moment\.\.\.)\s*<\/title>/i.test(html)) return 'Cloudflare';
  if (/<title>\s*Sucuri WebSite Firewall/i.test(html)) return 'Sucuri';
  if (/Generated by Wordfence|access to this site has been limited by the site owner/i.test(html)) return 'Wordfence';
  if (/imunify360-webshield|<title>[^<]*Imunify360/i.test(html)) return 'Imunify360';
  if (response.status() === 429) return 'Rate limiting';
  return undefined;
}

export const keptOut = (firewall: string, status: number, url: string): string =>
  `${firewall} blocked the monitor (HTTP ${status}) on ${url}. Allow-list the monitor's IP address, or a secret header set for this site under "headers".`;

/** The same for a request that a page sends by itself (add to cart): stops with "not tested" when a firewall answered it. */
export async function assertNotKeptOut(response: Response): Promise<void> {
  const firewall = await firewallName(response, () => response.text());
  if (firewall) throw new NotTestedError(keptOut(firewall, response.status(), response.url()));
}

/** The page each platform shows for a shop in maintenance mode: a finished page with the owner's text, not a crash. */
const MAINTENANCE_PAGES: Record<string, string> = {
  PrestaShop: '#layout-error .page-maintenance, #layout-error .page-content--maintenance',
  OpenCart: '#common-maintenance',
};

/** Host and port, without a leading "www.": the usual www redirect stays on the same site. */
const hostOf = (url: string) => new URL(url).host.replace(/^www\./, '');

export async function gotoUrl(ctx: StepContext, target: string, timeout: number): Promise<void> {
  await openPage(ctx, target, timeout);
}

/** gotoUrl that also hands back the response of the navigation: its raw body is what the server really sent. */
export async function openPage(ctx: StepContext, target: string, timeout: number): Promise<Response | null> {
  const url = resolveUrl(ctx.baseUrl, target);
  let response;
  // The address the browser was asking for last: a redirect may lead somewhere else than to `url`.
  let asked = url;
  const follow = (r: Request) => {
    if (r.isNavigationRequest() && r.frame() === ctx.page.mainFrame()) asked = r.url();
  };
  ctx.page.on('request', follow);
  try {
    response = await ctx.page.goto(url, { waitUntil: 'domcontentloaded', timeout });
  } catch (e) {
    const msg = (e as Error).message.split('\n')[0] ?? '';
    if ((e as Error).name === 'TimeoutError') throw new StepError(`Page did not load within ${formatDuration(timeout)}: ${url}`);
    if (/ERR_TOO_MANY_REDIRECTS/.test(msg)) throw new StepError(`The page redirects in an endless loop (ERR_TOO_MANY_REDIRECTS): ${url}`);
    const code = /net::(ERR_(?:NAME_NOT_RESOLVED|CONNECTION|ADDRESS)\w*)/.exec(msg)?.[1];
    if (code && hostOf(asked) !== hostOf(ctx.baseUrl)) {
      throw new StepError(`The site sends visitors to another address, which does not open: ${new URL(asked).origin} (${code})`);
    }
    throw new StepError(`Could not open ${url}: ${msg}`);
  } finally {
    ctx.page.off('request', follow);
  }
  const status = response?.status();
  if (response && status !== undefined && status >= 400) {
    const firewall = await firewallName(response, () => ctx.page.content());
    if (firewall) throw new NotTestedError(keptOut(firewall, status, url));
    for (const [platform, selector] of status === 503 ? Object.entries(MAINTENANCE_PAGES) : []) {
      if ((await ctx.page.locator(selector).count().catch(() => 0)) === 0) continue;
      ctx.info.platform = platform;
      throw new StepError(`The shop is in maintenance mode, so visitors only see a "back soon" page (HTTP 503 on ${url})`);
    }
    throw new StepError(`HTTP ${status} on ${url}`);
  }
  await ctx.page.waitForLoadState('load', { timeout: Math.min(timeout, 15_000) }).catch(() => undefined);
  await dismissOverlays(ctx.page);
  return response;
}

export async function executeStep(step: Step, ctx: StepContext, timeout: number): Promise<void> {
  const { page } = ctx;

  if ('custom' in step) return step.custom({ ...ctx, timeoutMs: timeout });

  if ('goto' in step) {
    // An address the owner wrote into the journey is expected, even on another host.
    const url = resolveUrl(ctx.baseUrl, step.goto);
    return gotoUrl({ ...ctx, baseUrl: url }, url, timeout);
  }

  if ('click' in step) {
    const c = step.click;
    if (typeof c === 'object' && !Array.isArray(c)) {
      if (c.selector) return safeClick(ctx, locate(page, c.selector), selectorLabel(c.selector), timeout);
      if (c.text) {
        const loc = page
          .getByRole('button', { name: c.text })
          .or(page.getByRole('link', { name: c.text }))
          .or(page.getByText(c.text))
          .first();
        return safeClick(ctx, loc, `"${c.text}"`, timeout);
      }
      throw new StepError('click needs a selector or text');
    }
    return safeClick(ctx, locate(page, c), selectorLabel(c), timeout);
  }

  if ('fill' in step) {
    const loc = locate(page, step.fill.selector);
    await waitVisible(loc, selectorLabel(step.fill.selector), timeout);
    await loc.fill(String(step.fill.value), { timeout });
    return;
  }

  if ('select' in step) {
    const loc = locate(page, step.select.selector);
    await waitVisible(loc, selectorLabel(step.select.selector), timeout);
    await loc.selectOption(String(step.select.value), { timeout });
    return;
  }

  if ('check' in step) {
    const loc = locate(page, step.check);
    await waitVisible(loc, selectorLabel(step.check), timeout);
    return safeCheck(ctx, loc, selectorLabel(step.check), timeout);
  }

  if ('press' in step) {
    const key = step.press.key;
    const submits = SUBMIT_KEYS.test(key.split('+').pop() ?? key);
    if (step.press.selector) {
      const loc = locate(page, step.press.selector);
      await waitVisible(loc, selectorLabel(step.press.selector), timeout);
      if (ctx.safeMode && submits) {
        const danger = await dangerOf(loc, true);
        if (danger) throw new SafetyError(`pressing ${key} (it would submit ${danger})`);
      }
      await loc.press(key, { timeout });
    } else {
      if (ctx.safeMode && submits) {
        // The focused element, even when it lives inside a web component's shadow DOM.
        const danger = await page
          .evaluate(() => (window as GuardWindow).__journeyguardGuard?.checkActive() ?? null)
          .catch(() => null);
        if (danger) throw new SafetyError(`pressing ${key} (it would submit ${danger})`);
      }
      await page.keyboard.press(key);
    }
    if (ctx.safeMode) await assertNotBlocked(page);
    return;
  }

  if ('expectVisible' in step) {
    return waitVisible(locate(page, step.expectVisible), selectorLabel(step.expectVisible), timeout);
  }

  if ('expectHidden' in step) {
    try {
      await locateAll(page, step.expectHidden).first().waitFor({ state: 'hidden', timeout });
    } catch {
      throw new StepError(`Element is still visible: ${selectorLabel(step.expectHidden)}`);
    }
    return;
  }

  if ('expectText' in step) {
    const t = step.expectText;
    if (typeof t === 'string') {
      try {
        await page.getByText(t).first().waitFor({ state: 'visible', timeout });
      } catch {
        throw new StepError(`Text "${t}" did not appear within ${formatDuration(timeout)}`);
      }
      return;
    }
    const loc = locate(page, t.selector).filter({ hasText: t.text });
    try {
      await loc.first().waitFor({ state: 'visible', timeout });
    } catch {
      throw new StepError(`Text "${t.text}" did not appear in ${selectorLabel(t.selector)}`);
    }
    return;
  }

  if ('expectNoText' in step) {
    const body = (await page.locator('body').innerText({ timeout }).catch(() => '')).toLowerCase();
    if (body.includes(step.expectNoText.toLowerCase())) {
      throw new StepError(`Unexpected text on page: "${step.expectNoText}"`);
    }
    return;
  }

  if ('expectUrl' in step) {
    const pattern = step.expectUrl;
    const re = /^\/(.+)\/([gimsuy]*)$/.exec(pattern);
    const matcher = re ? new RegExp(re[1]!, re[2]) : null;
    try {
      await page.waitForURL((u) => (matcher ? matcher.test(u.toString()) : u.toString().includes(pattern)), {
        timeout,
        waitUntil: 'commit',
      });
    } catch {
      throw new StepError(`URL ${page.url()} does not match ${pattern}`);
    }
    return;
  }

  if ('waitFor' in step) {
    if (typeof step.waitFor === 'number') {
      await page.waitForTimeout(Math.min(step.waitFor, timeout));
      return;
    }
    return waitVisible(locate(page, step.waitFor), selectorLabel(step.waitFor), timeout);
  }

  if ('screenshot' in step) {
    await ctx.screenshot(step.screenshot);
    return;
  }

  throw new StepError(`Unknown step: ${JSON.stringify(step)}`);
}
