import type { APIResponse } from 'playwright';
import type { StepContext } from './types.js';
import { orderRequestReason } from './safety.js';
import { sameHost } from './util.js';

export interface SiteRequest {
  timeout?: number;
  headers?: Record<string, string>;
  /** Sent as a form. */
  form?: [string, string][] | Record<string, string>;
  /** Sent as JSON. */
  json?: unknown;
}

/**
 * Where an answer sends the visitor. Shops write Greek letters into this header as they are (PrestaShop
 * does), and each of their bytes arrives as a character of its own: browsers send the same bytes back as %XX.
 * When the shop and a proxy in front of it both write the header, browsers go by the first one.
 */
const redirectOf = (res: APIResponse): string | undefined =>
  res.status() >= 300 && res.status() < 400
    ? res
        .headersArray()
        .find((h) => h.name.toLowerCase() === 'location')
        ?.value.replace(/[\x80-\xff]/g, (byte) => `%${byte.charCodeAt(0).toString(16).toUpperCase()}`)
    : undefined;

/** Browsers give up after 20. */
const MAX_REDIRECTS = 20;

/**
 * An address of the site itself, or of the host its pages were opened on: a shop may send its visitors
 * from the address in the configuration to another one.
 */
export function isSiteAddress(ctx: Pick<StepContext, 'baseUrl' | 'page'>, url: string): boolean {
  return sameHost(url, ctx.baseUrl) || sameHost(url, ctx.page.url());
}

/**
 * Why there is no answer. "dropped": the server closed the connection, as it does when the process that builds
 * the page dies, or the shop leads to a server that is gone. "not-sent": it was not asked, see below, so this
 * says nothing about the shop.
 */
export type NoAnswer = 'dropped' | 'not-sent' | 'none';

/** For callers to whom it makes no difference why there is no answer. */
export async function siteRequest(ctx: StepContext, address: string, options?: SiteRequest): Promise<APIResponse | undefined> {
  const answer = await siteAnswer(ctx, address, options);
  return typeof answer === 'string' ? undefined : answer;
}

/**
 * Every request that is sent with the visitor's cookies but outside the page goes through here, because the
 * runner's rules for the browser do not see it. It is not sent when it should not be:
 * - The site's own headers can hold a secret (the key to its firewall). They go to the site's host only.
 *   Redirects are followed one by one, so that they stay behind when one leads elsewhere.
 * - An address on another host, taken from a page of the shop, is not asked for at all.
 * - Safe mode: neither is one that would place an order.
 */
export async function siteAnswer(ctx: StepContext, address: string, { timeout = ctx.timeoutMs, headers = {}, form, json }: SiteRequest = {}): Promise<APIResponse | NoAnswer> {
  if (!URL.canParse(address) || !isSiteAddress(ctx, address)) return 'not-sent';
  const deadline = Date.now() + timeout;
  let url = new URL(address).toString();
  let sent: { type: string; data: string } | undefined;
  if (form) sent = { type: 'application/x-www-form-urlencoded', data: new URLSearchParams(form).toString() };
  else if (json !== undefined) sent = { type: 'application/json', data: JSON.stringify(json) };
  for (let hop = 0; ; hop++) {
    const method = sent ? 'POST' : 'GET';
    if (ctx.safeMode && orderRequestReason(method, url, sent?.data)) return 'not-sent';
    const own = sameHost(url, ctx.baseUrl) ? ctx.siteHeaders : {};
    const res = await ctx.page.request
      .fetch(url, {
        method,
        failOnStatusCode: false,
        maxRedirects: 0,
        timeout: Math.max(1, deadline - Date.now()),
        headers: { ...own, ...headers, ...(sent ? { 'content-type': sent.type } : {}) },
        data: sent?.data,
      })
      // A name that cannot be looked up for the moment (EAI_AGAIN) is a trouble of this machine.
      .catch((e: Error): NoAnswer => (/ECONNRESET|socket hang up|EPIPE|ECONNREFUSED|ENOTFOUND/.test(e.message) ? 'dropped' : 'none'));
    if (typeof res === 'string') return res;
    const location = redirectOf(res);
    if (location && Date.now() >= deadline) return 'none';
    if (!location || hop === MAX_REDIRECTS || !URL.canParse(location, url)) return res;
    const next = new URL(location, url);
    if (!/^https?:$/.test(next.protocol)) return res;
    // As browsers do it: only 307 and 308 send the same thing again.
    if (![307, 308].includes(res.status())) sent = undefined;
    if (!sameHost(next.toString(), url)) {
      // What was meant for the shop (the test guest, a key of the cart) is not handed on.
      if (sent) return res;
      headers = headers.accept ? { accept: headers.accept } : {};
    }
    url = next.toString();
  }
}
