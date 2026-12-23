import type { Response } from 'playwright';
import type { Step, StepContext } from '../types.js';
import { locate, NotTestedError, safeClick, StepError } from '../steps.js';
import { tagPlace } from '../markup.js';
import { assertFinished, assertNoErrorPage, chooseCountry, fillField, guestRefused, judgePaymentMethods, NO_DELIVERY, tick } from './common.js';
import { withoutAccount } from './options.js';

/**
 * The Payment stage of the prestashop preset with `createGuest: true`. PrestaShop puts the payment
 * methods into the page only after it has stored a customer and an address, so each run leaves one
 * guest customer with one address in the shop. It never goes further: the order button is looked at
 * and never pressed, and safe mode blocks it anyway.
 */

const DEFAULT_GUEST: Record<string, string> = {
  firstname: 'JourneyGuard',
  lastname: 'Test',
  email: 'journeyguard-test@example.com',
  address1: 'Test 1',
  city: 'Test',
  phone: '2100000000',
};

const ONE_PAGE = '#opc-form';
const METHODS = 'input[name="payment-option"]';
const ORDER_BUTTON = ['#payment-confirmation button', '#opc-pay-button'];
/** Texts people read when a step refuses what was typed. */
const REFUSED = '.js-current-step .alert-danger:visible, .js-current-step .invalid-feedback:visible, .js-current-step .help-block .alert:visible, #opc-form .invalid-feedback:visible';

/** A postcode in the shape a country asks for: N is a digit, L a letter, C the country's code. */
export function postcodeFor(format: string | undefined, iso = ''): string {
  return (format || 'NNNNN').replace(/[NLC]/g, (c) => (c === 'N' ? '1' : c === 'L' ? 'A' : iso));
}

const isOnePage = async (ctx: StepContext) => (await ctx.page.locator(ONE_PAGE).count()) > 0;

/** Fills the fields of `area` by their name. Fields the shop does not have are skipped. */
async function fill(ctx: StepContext, area: string, values: Record<string, string>): Promise<void> {
  for (const [name, value] of Object.entries(values)) {
    if (!/^[\w[\]-]+$/.test(name)) continue;
    // Another country brings another address form.
    if (name === 'id_country') {
      const field = ctx.page.locator(`${area} [name="id_country"]:visible`).first();
      await chooseCountry(ctx, area, name, value, field, (r) => r.method() === 'POST' && /id_country/.test(`${r.url()} ${r.postData() ?? ''}`));
    } else if ((await fillField(ctx, area, name, value)) === 'typed') {
      // The one-page checkout saves a field when the visitor leaves it.
      await ctx.page.locator(`${area} [name="${name}"]:visible`).first().press('Tab');
    }
  }
}

/** Ticks the boxes that must be ticked (terms, privacy); offers and newsletters stay as they are. */
async function acceptRequired(ctx: StepContext, area: string): Promise<void> {
  for (const box of await ctx.page.locator(`${area} input[type=checkbox][required]`).all()) {
    await tick(ctx, box).catch(() => undefined);
  }
}

/** Required fields that are still empty: the shop asks for something nobody told JourneyGuard. Or it wants it written in another way. */
async function assertComplete(ctx: StepContext, area: string): Promise<void> {
  const invalid = await ctx.page.locator(`${area} :is(input, select, textarea):required`).evaluateAll((els) =>
    // Many themes hide a box to tick and draw another one in its label.
    (els as HTMLInputElement[]).filter((e) => !e.checkValidity() && [e, ...(e.labels ?? [])].some((seen) => seen.getClientRects().length > 0)).map((e) => ({ name: e.name, value: e.validity.valueMissing ? '' : e.value })),
  );
  const open = invalid.filter((f) => !f.value).map((f) => f.name);
  if (open.includes('password')) {
    throw new NotTestedError('Buying in this shop needs an account with a password, and JourneyGuard never creates accounts, so the payment methods were not checked.');
  }
  if (open.length) {
    throw new NotTestedError(`The checkout asks for details JourneyGuard does not have: ${[...new Set(open)].join(', ')}. Add them with the "guest" option.`);
  }
  if (invalid.length) throw new NotTestedError(guestRefused(invalid.map((f) => `${f.name}: ${f.value}`).join(', ')));
}

/** Presses Continue and waits until the shop has opened another step. */
async function nextStep(ctx: StepContext, step: string, button: string): Promise<void> {
  // Each step is a page of its own, and the server can stop in the middle of every one of them.
  let page: Response | undefined;
  const note = (r: Response) => {
    if (r.request().isNavigationRequest() && r.frame() === ctx.page.mainFrame() && r.status() === 200) page = r;
  };
  ctx.page.on('response', note);
  await safeClick(ctx, ctx.page.locator(`${step} ${button}`).first(), 'continue button', ctx.timeoutMs);
  const moved = await ctx.page
    .waitForFunction((s) => document.readyState !== 'loading' && !!document.querySelector('.js-current-step') && !document.querySelector(`${s}.js-current-step`), step, { timeout: ctx.timeoutMs })
    .then(() => true, () => false);
  ctx.page.off('response', note);
  const status = ctx.lastStatus() ?? 200;
  if (status >= 400) throw new StepError(`HTTP ${status} on ${ctx.page.url()}`);
  await assertNoErrorPage(ctx);
  if (moved) return assertFinished(ctx, page ?? null, tagPlace('section', (a) => !!a.id?.startsWith('checkout-')));
  const said = (await ctx.page.locator(REFUSED).allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (said.length) throw new NotTestedError(guestRefused(said.join(' ')));
  throw new StepError('The checkout does not go on after "Continue"');
}

async function personalInformation(ctx: StepContext, guest: Record<string, string>): Promise<void> {
  const area = '#customer-form';
  const { email, ...rest } = guest;
  if (await isOnePage(ctx)) {
    // Fields that a module has added next to the email, before the shop reads them.
    await fill(ctx, `${ONE_PAGE} .js-opc-contact-section`, rest);
    // It stores the guest by itself, and an address typed before that is done is refused.
    const stored = ctx.page.waitForResponse((r) => /guestinit/i.test(`${r.url()} ${r.request().postData() ?? ''}`), { timeout: Math.min(ctx.timeoutMs, 10_000) }).catch(() => undefined);
    await fill(ctx, ONE_PAGE, { email: email! });
    await acceptRequired(ctx, ONE_PAGE);
    await stored;
    return;
  }
  // Modules for invoices add their fields here. A password would create an account, so none is ever typed.
  await fill(ctx, area, { ...rest, email: email! });
  await acceptRequired(ctx, area);
  await assertComplete(ctx, area);
  await nextStep(ctx, '#checkout-personal-information-step', 'button[name="continue"]');
}

async function address(ctx: StepContext, guest: Record<string, string>, own: Record<string, string>): Promise<void> {
  const onePage = await isOnePage(ctx);
  const area = onePage ? '#opc-delivery-address-fields' : '#checkout-addresses-step';
  if (own.id_country) await fill(ctx, area, { id_country: own.id_country });
  const country = await ctx.page
    .evaluate(() => (window as unknown as { prestashop?: { country?: { zip_code_format?: string; iso_code?: string } } }).prestashop?.country)
    .catch(() => undefined);
  const rest = Object.entries({ postcode: postcodeFor(country?.zip_code_format, country?.iso_code), ...guest });
  await fill(ctx, area, Object.fromEntries(rest.filter(([name]) => name !== 'email' && name !== 'id_country')));
  await assertComplete(ctx, area);
  if (!onePage) return nextStep(ctx, area, 'button[name="confirm-addresses"]');
  // The payment methods stay hidden until the shop has stored the address.
  const waiting = ctx.page.locator('[data-opc-payment-methods-state="awaiting-address"]');
  const stored = await waiting.waitFor({ state: 'detached', timeout: ctx.timeoutMs }).then(() => true, () => false);
  if (stored) return;
  const said = (await waiting.innerText({ timeout: 1_000 }).catch(() => '')).replace(/\s+/g, ' ').trim();
  throw new NotTestedError(guestRefused(said));
}

/** The state a part of the one-page checkout names once it has what it was waiting for. */
async function settled(ctx: StepContext, part: string, attribute: string): Promise<string | undefined> {
  const box = ctx.page.locator(part).first();
  await ctx.page.locator(`${part}:is([${attribute}="available"], [${attribute}="empty"])`).first().waitFor({ state: 'attached', timeout: ctx.timeoutMs }).catch(() => undefined);
  return (await box.getAttribute(attribute, { timeout: 1_000 }).catch(() => null)) ?? undefined;
}

/** PrestaShop leaves the part about the delivery out of the page when nothing in the cart is shipped. */
const isDelivered = async (ctx: StepContext) => (await ctx.page.locator('#checkout-delivery-step, #opc-delivery-methods').count()) > 0;

async function delivery(ctx: StepContext): Promise<void> {
  const step = '#checkout-delivery-step';
  if (await isOnePage(ctx)) {
    if (!(await isDelivered(ctx))) return;
    // It says itself when it has looked: "available" or "empty".
    const state = await settled(ctx, '[data-opc-carriers-state]', 'data-opc-carriers-state');
    if (state === 'empty') throw new StepError(NO_DELIVERY);
    return;
  }
  // Downloads and vouchers are not shipped: the shop then goes straight to the payment.
  if ((await ctx.page.locator(`${step}.js-current-step`).count()) === 0) return;
  // Without a carrier for the address the shop says so and offers no button to go on.
  if ((await ctx.page.locator(`${step} input[name^="delivery_option["]`).count()) === 0) {
    throw new StepError(NO_DELIVERY);
  }
  await nextStep(ctx, step, 'button[name="confirmDeliveryOption"]');
}

async function paymentMethods(ctx: StepContext, expected: string[], pinned: boolean): Promise<void> {
  // The one-page checkout fetches them when the address is complete; the other one has them in the page.
  if (await isOnePage(ctx)) await settled(ctx, '[data-opc-payment-methods-state]', 'data-opc-payment-methods-state');
  else await ctx.page.locator(`${METHODS}, #checkout-payment-step .alert-danger:visible`).first().waitFor({ state: 'attached', timeout: ctx.timeoutMs }).catch(() => undefined);
  const methods = await ctx.page
    .locator(METHODS)
    .evaluateAll((els) =>
      els.map((e) => ({
        id: (e as HTMLElement).dataset.moduleName ?? '',
        label: (document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      })),
    )
    .catch(() => []);
  // The number in the input's id is only a position: the module's name is what identifies a method.
  judgePaymentMethods(ctx, methods, expected, !pinned && !(await isDelivered(ctx)));
}

export function paymentAsGuest(own: Record<string, string>, expectPayments: string[], pinned: boolean): Step[] {
  const guest = { ...DEFAULT_GUEST, ...withoutAccount('prestashop', own) };
  return [
    { name: 'Test guest accepted', custom: (ctx) => personalInformation(ctx, guest) },
    { name: 'Test address accepted', custom: (ctx) => address(ctx, guest, own) },
    { name: 'Delivery offered', custom: delivery },
    { name: 'Payment methods offered', custom: (ctx) => paymentMethods(ctx, expectPayments, pinned) },
    {
      name: 'Order button present (not clicked)',
      // Attached, not visible: some payment modules replace the button with their own once chosen.
      custom: async (ctx) => {
        await locate(ctx.page, ORDER_BUTTON)
          .waitFor({ state: 'attached', timeout: ctx.timeoutMs })
          .catch(() => {
            throw new StepError('The checkout shows payment methods but no order button');
          });
      },
    },
  ];
}
