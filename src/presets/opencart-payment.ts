import type { Response } from 'playwright';
import type { Step, StepContext } from '../types.js';
import { assertNotKeptOut, NotTestedError, StepError } from '../steps.js';
import { answerToClick, chooseCountry, fillField, guestRefused, judgePaymentMethods, NO_DELIVERY, oneLine, tick, UNKNOWN_CHECKOUT, unlocked } from './common.js';
import { withoutAccount } from './options.js';

/**
 * The Payment stage of the opencart preset with `fillCheckout: true`: a test guest types an address,
 * takes the first way of delivery and reads the payment methods. OpenCart keeps all of that in the
 * visitor's session: no customer, no address and no order is stored. It ends there, because saving a
 * payment method (the button after this) already writes an order into the shop.
 */

const DEFAULT_GUEST: Record<string, string> = {
  firstname: 'JourneyGuard',
  lastname: 'Test',
  email: 'journeyguard-test@example.com',
  telephone: '2100000000',
  address_1: 'Test 1',
  city: 'Test',
  postcode: '11111',
};

const STOPPED = 'The checkout does not go on after "Continue"';

const isFour = async (ctx: StepContext) => (await ctx.page.locator('#form-register').count()) > 0;

/**
 * OpenCart 3 shows its checkout in panels that slide open one after the other. One that is told to open
 * while another is still moving stays shut, so a click waits for the end of the movement, as people do.
 */
export async function panelsAtRest(ctx: StepContext): Promise<void> {
  await ctx.page.waitForFunction(() => !document.querySelector('.collapsing'), undefined, { timeout: 3_000 }).catch(() => undefined);
}

/** Presses a button and hands back what the shop answered to the request it sends. */
async function press(ctx: StepContext, button: string, route: RegExp): Promise<{ body: string; json?: Record<string, unknown> }> {
  await panelsAtRest(ctx);
  const response = await answerToClick(ctx, ctx.page.locator(button), 'continue button', (r) => route.test(r.url()));
  if (!response) throw new StepError(STOPPED);
  if (response.status() >= 400) {
    await assertNotKeptOut(response);
    throw new StepError(`HTTP ${response.status()} on ${response.url()}`);
  }
  const body = await response.text().catch(() => '');
  try {
    const json = JSON.parse(body) as unknown;
    // An empty PHP array is written as [], also where an object is meant.
    return { body, json: json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : Array.isArray(json) ? {} : undefined };
  } catch {
    return { body };
  }
}

/** The texts in an "error" of the shop, which can be one text or many, by field. */
export function errorTexts(error: unknown): string {
  if (!error) return '';
  const texts = (value: unknown): string[] => (value && typeof value === 'object' ? Object.values(value).flatMap(texts) : value ? [oneLine(String(value))] : []);
  return texts(error).join(' ');
}

async function fill(ctx: StepContext, area: string, guest: Record<string, string>): Promise<void> {
  const field = (name: string) => ctx.page.locator(`${area} [name="${name}"]:visible`).first();
  // OpenCart 4 has its address fields twice, for delivery and, in some shops, for the invoice.
  const prefixes = ['', 'shipping_', 'payment_'];
  // Another country brings other regions, so it comes first. OpenCart 3 also fetches those of its own
  // country when the form opens, and locks the country until they are there.
  for (const prefix of prefixes) {
    const name = `${prefix}country_id`;
    if ((await field(name).count()) === 0) continue;
    if (guest.country_id) {
      const region = ctx.page.locator(`${area} [name="${prefix}zone_id"] option`).first();
      await chooseCountry(ctx, area, name, guest.country_id, region, (r) => /[?&]route=(?:localisation|checkout\/checkout)(?:[./|]|%7C)country\b/i.test(r.url()), 'country_id');
    }
    await unlocked(ctx, field(name));
  }
  for (const [wanted, value] of Object.entries(guest)) {
    if (!/^[\w[\]-]+$/.test(wanted) || wanted === 'zone_id' || wanted === 'country_id') continue;
    for (const prefix of prefixes) await fillField(ctx, area, prefix + wanted, value, wanted);
  }
  // Which region is all the same, unless the owner says so.
  for (const prefix of prefixes) {
    const name = `${prefix}zone_id`;
    if ((await field(name).count()) === 0) continue;
    const selector = `${area} [name="${name}"]`;
    const ready = await ctx.page
      .waitForFunction((s) => {
        const select = document.querySelector<HTMLSelectElement>(s);
        return !!select && !select.disabled && Array.from(select.options).some((o) => o.value !== '');
      }, selector, { timeout: Math.min(ctx.timeoutMs, 5_000) })
      .then(() => true, () => false);
    if (!ready) continue;
    if (guest.zone_id) await fillField(ctx, area, name, guest.zone_id, 'zone_id');
    else if (!(await field(name).inputValue())) {
      const first = await field(name).evaluate((e) => Array.from((e as HTMLSelectElement).options).find((o) => o.value !== '')!.value);
      await field(name).selectOption(first);
    }
  }
}

async function guestDetails(ctx: StepContext, guest: Record<string, string>): Promise<void> {
  const four = await isFour(ctx);
  const asGuest = async () => {
    if (!(await ctx.page.locator('#form-register input[name="account"][value="0"]').isChecked())) throw new NotTestedError(UNKNOWN_CHECKOUT);
  };
  const area = four ? '#form-register' : '#collapse-payment-address';
  if (four) {
    // "Register" is chosen at first, and this button would then create an account.
    await tick(ctx, ctx.page.locator('#input-guest'));
    await asGuest();
  }
  await fill(ctx, area, guest);
  // Whatever was filled in, the button must not make a customer.
  if (four) await asGuest();
  const { json } = await press(ctx, four ? '#button-register' : '#button-guest', /[?&]route=checkout\/(?:guest|register)(?:[./|]|%7C)save\b/i);
  if (!json) throw new StepError(STOPPED);
  const said = errorTexts(json.error);
  if (said) throw new NotTestedError(guestRefused(said));
}

/** OpenCart leaves the part about the delivery out of the page when nothing in the cart is shipped. */
export const isDelivered = async (ctx: StepContext) => (await ctx.page.locator('#checkout-shipping-method, #collapse-shipping-method').count()) > 0;

async function delivery(ctx: StepContext): Promise<void> {
  if (await isFour(ctx)) {
    if (!(await isDelivered(ctx))) return;
    if ((await ctx.page.locator('#button-shipping-methods').count()) === 0) throw new NotTestedError(UNKNOWN_CHECKOUT);
    const { json } = await press(ctx, '#button-shipping-methods', /[?&]route=checkout\/shipping_method(?:[./|]|%7C)quote\b/i);
    if (!json?.shipping_methods) throw new StepError(json?.error ? NO_DELIVERY : STOPPED);
  } else {
    // The first of the two that opens: downloads go straight to the payment.
    const open = ctx.page.locator('#button-shipping-method:visible, #button-payment-method:visible').first();
    await open.waitFor({ state: 'visible', timeout: ctx.timeoutMs }).catch(() => {
      throw new StepError(STOPPED);
    });
    if ((await open.getAttribute('id')) === 'button-payment-method') return;
  }
  const ways = ctx.page.locator('#collapse-shipping-method input[name="shipping_method"], #form-shipping-method input[name="shipping_method"]');
  if ((await ways.count()) === 0) throw new StepError(NO_DELIVERY);
  if (!(await ways.evaluateAll((els) => els.some((e) => (e as HTMLInputElement).checked)))) await tick(ctx, ways.first());
  const { json } = await press(ctx, '#button-shipping-method', /[?&]route=checkout\/shipping_method(?:[./|]|%7C)save\b/i);
  const said = errorTexts(json?.error);
  if (said) throw new NotTestedError(guestRefused(said));
  if (!json) throw new StepError(STOPPED);
}

/** The answer of OpenCart 4: {"payment_methods":{"cod":{"name":"...","option":{"cod":{"code":"cod.cod","name":"..."}}}}} */
export function readPaymentMethods(json: Record<string, unknown> | undefined): { id: string; label: string }[] {
  const methods = Object.entries((json?.payment_methods ?? {}) as Record<string, { name?: string; error?: unknown; option?: Record<string, { code?: string; name?: string }> }>);
  return methods.flatMap(([code, m]) => (m.error ? [] : Object.values(m.option ?? {}).map((o) => ({ id: o.code ?? code, label: oneLine(o.name ?? m.name ?? '') }))));
}

async function paymentMethods(ctx: StepContext, expected: string[], pinned: boolean): Promise<void> {
  const unsure = !pinned && !(await isDelivered(ctx));
  if (await isFour(ctx)) {
    if ((await ctx.page.locator('#button-payment-methods').count()) === 0) throw new NotTestedError(UNKNOWN_CHECKOUT);
    // The window with the ways of delivery closes slowly, and covers the button until it is gone.
    await ctx.page.locator('.modal-backdrop').waitFor({ state: 'detached', timeout: 5_000 }).catch(() => undefined);
    // Mind the plural: #button-payment-methods lists them, #button-payment-method saves one.
    const { json } = await press(ctx, '#button-payment-methods', /[?&]route=checkout\/payment_method(?:[./|]|%7C)getMethods\b/i);
    if (!json) throw new StepError(STOPPED);
    return judgePaymentMethods(ctx, readPaymentMethods(json), expected, unsure);
  }
  await ctx.page
    .locator('#collapse-payment-method #button-payment-method')
    .waitFor({ state: 'visible', timeout: ctx.timeoutMs })
    .catch(() => {
      throw new StepError(STOPPED);
    });
  const methods = await ctx.page
    .locator('#collapse-payment-method input[name="payment_method"]')
    .evaluateAll((els) => els.map((e) => ({ id: (e as HTMLInputElement).value, label: (e.closest('label')?.textContent ?? '').replace(/\s+/g, ' ').trim() })));
  judgePaymentMethods(ctx, methods, expected, unsure);
}

export function payAsGuest(own: Record<string, string>, expectPayments: string[], pinned: boolean): Step[] {
  const guest = { ...DEFAULT_GUEST, ...withoutAccount('opencart', own) };
  return [
    { name: 'Test guest accepted', custom: (ctx) => guestDetails(ctx, guest) },
    { name: 'Delivery offered', custom: delivery },
    { name: 'Payment methods offered', custom: (ctx) => paymentMethods(ctx, expectPayments, pinned) },
  ];
}
