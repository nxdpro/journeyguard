import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { useDemoShop } from './helpers/demo.js';
import { contact, failsAt, notTested, passes, website, woo } from './helpers/shops.js';

// Shops where a real fault and an unusual but healthy rule look alike at first (from lab/woocommerce).
useDemoShop();

describe('evidence of a fault wins over a rule of the shop', () => {
  test('optional fields do not excuse a crash, a dead button or a failed request', async () => {
    failsAt(await woo('optional-field-crash'), 'Add to cart', /Page shows an error: WordPress/, 'wp-critical');
    failsAt(await woo('optional-field-dead'), 'Add to cart', /cart is still empty$/, 'add-to-cart');
    const ajax = await woo('optional-field-ajax-crash');
    failsAt(ajax, 'Add to cart', /answered with an error \(HTTP 500\)/, 'server-error');
    assert.ok(ajax.hints.some((h) => h.id === 'add-to-cart'));
    passes(await woo('optional-field'));
  });

  test('a field that a script of the page insists on is still "not tested"', async () => {
    notTested(await woo('required-field-in-page'), 'Add to cart', /fill in a field/, 'product-input');
  });

  test('coming soon mode on a classic theme is named by every journey', async () => {
    failsAt(await woo('coming-soon-classic'), 'Website', /"coming soon" mode/, 'coming-soon');
    failsAt(await website('coming-soon-classic'), 'Homepage', /"coming soon" mode/, 'coming-soon');
    failsAt(await contact('coming-soon-classic'), 'Contact page', /"coming soon" mode/, 'coming-soon');
  });

  test('a small cart that slides open is not the cart page', async () => {
    const run = await woo('mini-cart');
    passes(run);
    assert.match(String(run.info.cartUrl), /\/kalathi\/$/);
    failsAt(await woo('mini-cart-crash'), 'Add to cart', /HTTP 500 on \S+\/kalathi\//, 'wp-critical');
    failsAt(await woo('mini-cart-wrong-page'), 'Checkout', /opens \/privacy-policy\//, 'checkout-page');
  });

  test('no payment methods on the block checkout is named, although the page updates its totals', async () => {
    failsAt(await woo('blocks-no-payment'), 'Payment', /no available payment methods/, 'no-payment-methods');
  });

  test('an order button that stays locked is an outage; a refusal by a firewall is "not tested"', async () => {
    failsAt(await woo('order-review-crash'), 'Payment', /order button stays locked.*HTTP 500/, 'order-locked');
    const stale = await woo('order-review-stale');
    failsAt(stale, 'Payment', /order button stays locked.*HTTP 403/, 'order-locked');
    assert.ok(!stale.hints.some((h) => h.id === 'forbidden'), 'no firewall is to blame');
    failsAt(await woo('order-review-crash', { payment: false }), 'Checkout', /order button stays locked/, 'order-locked');
    failsAt(await woo('order-review-slow', { paymentMemory: false }, { timeout: '1s' }), 'Payment', /still loading after/, 'order-locked');
    notTested(await woo('order-review-firewall'), 'Payment', /A firewall blocked the monitor \(HTTP 403\)/, 'bot-protection');
    passes(await woo('order-review-slow'));
  });

  test('a lost button is an outage, whatever else on the page asks for a login', async () => {
    failsAt(await woo('button-gone'), 'Products', /Element not visible/, 'layout-changed');
  });

  test('a cart refused with words that may mean a fault is a warning, not a note', async () => {
    const run = await woo('cart-service-down');
    notTested(run, 'Checkout', /The delivery service does not answer/, 'cart-refused');
    assert.equal(run.hints[0]!.severity, 'warning');
  });

  test('requests that come by themselves are not the answer to a click', async () => {
    failsAt(await woo('optional-field-dead-polling'), 'Add to cart', /cart is still empty$/, 'add-to-cart');
  });

  test('a lost button next to "log in to earn points" is not taken for a wholesale shop', async () => {
    const run = await woo('points-button-gone');
    notTested(run, 'Products', /shows its price but no add-to-cart button/, 'button-missing');
    assert.equal(run.hints[0]!.severity, 'warning');
    passes(await woo('points-line'));
  });

  test('faults behind a later step of the checkout are still found', async () => {
    failsAt(await woo('steps-no-payment'), 'Payment', /no available payment methods/, 'no-payment-methods');
    failsAt(await woo('steps-review-crash'), 'Payment', /order button stays locked.*HTTP 500/, 'order-locked');
  });

  test('payment methods that nobody sees, on a checkout without steps', async () => {
    notTested(await woo('payment-hidden'), 'Payment', /a visitor does not see them/, 'payment-hidden');
  });

  test('no payment methods is recognised at once in any language', async () => {
    const run = await woo('payment-greek', {}, { timeout: '20s' });
    failsAt(run, 'Payment', /no available payment methods/, 'no-payment-methods');
    assert.ok(run.durationMs < 15_000, `${run.durationMs} ms`);
  });
});
