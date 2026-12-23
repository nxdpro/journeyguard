import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { stageReason, useDemoShop } from './helpers/demo.js';
import { contact, failsAt, hinted, notTested, passes, website, woo } from './helpers/shops.js';
import { localizeError } from '../src/i18n.js';

// Faults and oddities found on a real WooCommerce shop (lab/woocommerce); the markup comes from there.
useDemoShop();

describe('outages a customer meets are reported', () => {
  test('a REST API that is closed to visitors stops the block checkout, and only that one', async () => {
    failsAt(await woo('rest-closed'), 'Checkout', /cannot reach the shop.*HTTP 401/, 'rest-closed');
    passes(await woo('rest-closed', { checkoutPath: '/login-checkout/offered/' }));
    passes(await woo('none', { checkoutPath: '/login-checkout/offered-blocks/' }));
  });

  test('a refusal that does not come from WordPress may concern the monitor alone: "not tested"', async () => {
    const run = await woo('rest-firewall');
    notTested(run, 'Checkout', /A firewall blocked the monitor \(HTTP 403\)/, 'bot-protection');
    assert.match(localizeError(stageReason(run, 'Checkout'), 'el'), /^Κάποιο firewall μπλόκαρε/);
    assert.match(localizeError(stageReason(run, 'Checkout'), 'es'), /^Un cortafuegos bloqueó/);
  });

  test('no delivery option: a failure for the address the owner named, otherwise "not tested" after the payment check', async () => {
    failsAt(await woo('no-delivery', { deliverTo: 'CY 3035' }), 'Checkout', /no delivery option to 3035 \(CY\)/, 'no-delivery');
    const unsure = await woo('no-delivery');
    notTested(unsure, 'Payment', /no delivery option to Nicosia 1065 \(CY\)/, 'delivery-unsure');
    assert.match(String(unsure.info.paymentMethods), /Cash on delivery/, 'the payment methods were still checked');
    notTested(await woo('no-delivery', { payment: false }), 'Checkout', /no delivery option/, 'delivery-unsure');
  });

  test('a pop-up that opens later and cannot be closed is "not tested", over the shop and over the form', async () => {
    notTested(await woo('popup'), 'Checkout', /covers the email field of the checkout.*acme-offer/, 'overlay');
    notTested(await contact('popup-at-once'), 'Submit form', /covers the checkbox of the form/, 'overlay');
  });

  test('coming soon mode is named by every journey', async () => {
    failsAt(await woo('coming-soon'), 'Website', /"coming soon" mode/, 'coming-soon');
    failsAt(await website('coming-soon'), 'Homepage', /"coming soon" mode/, 'coming-soon');
    failsAt(await contact('coming-soon'), 'Contact page', /"coming soon" mode/, 'coming-soon');
  });

  test('a checkout without a form says why, after one wait', async () => {
    const script = await woo('checkout-script');
    failsAt(script, 'Checkout', /a script it needs did not load: \S+checkout-frontend\.js\S* \(HTTP 404\)/, 'checkout-script');
    assert.ok(script.stages.find((s) => s.name === 'Checkout')!.durationMs < 7_000, 'waited once (4 s), not twice');
    failsAt(await woo('checkout-page'), 'Checkout', /opens \/checkout\/, and there is no checkout/, 'checkout-page');
  });

  test('lost carts: a cached cart page and a shop that cannot keep carts', async () => {
    failsAt(await woo('cart-cached'), 'Add to cart', /cart session was lost/, 'cart-session');
    const lost = await woo('cart-lost');
    failsAt(lost, 'Add to cart', /does not keep the cart/, 'cart-storage');
    assert.ok(!lost.hints.some((h) => h.id === 'add-to-cart'));
  });

  test('a shop that refuses every product fails with its own words', async () => {
    failsAt(await woo('cart-refused'), 'Add to cart', /still empty: the shop says "Sorry, this product cannot be purchased\."/, 'add-to-cart');
  });

  test('redirect loops, a missing page and lost permalinks each have their own hint', async () => {
    failsAt(await contact('redirect-loop'), 'Contact page', /endless loop/, 'redirect-loop');
    failsAt(await contact('page-gone'), 'Contact page', /HTTP 404/, 'not-found');
    for (const run of [await contact('permalinks'), await woo('permalinks')]) {
      failsAt(run, run.stages.length > 3 ? 'Products' : 'Contact page', /HTTP 404/, 'permalinks');
      assert.ok(!run.hints.some((h) => h.id === 'not-found' || h.id === 'ajax'));
    }
  });

  test('the address of an old copy in the settings is named, also by the website journey', async () => {
    for (const run of [await contact('wrong-address'), await woo('wrong-address')]) {
      failsAt(run, run.stages.length > 3 ? 'Products' : 'Contact page', /another address, which does not open: http:\/\/staging\.aegean-coffee\.invalid/, 'wrong-address');
      assert.ok(!run.hints.some((h) => h.id === 'dns' || h.id === 'unreachable'));
    }
    const home = await website('wrong-address');
    assert.equal(home.status, 'warning', JSON.stringify(home.stages));
    assert.match(stageReason(home, 'Homepage'), /3 script\/style file\(s\) failed to load, e\.g\. http:\/\/staging/);
    hinted(home, 'wrong-address');
  });

  test('products without a price are an outage and the hint says so', async () => {
    const run = await woo('no-price');
    failsAt(run, 'Products', /no price/, 'out-of-stock');
    assert.match(run.hints[0]!.detail, /price/);
  });
});

describe('healthy shops with a rule of their own are not reported as broken', () => {
  test('a product with a field for the customer is passed over', async () => {
    for (const mode of ['required-field', 'required-field-by-script'] as const) {
      const run = await woo(mode);
      passes(run);
      assert.equal(run.info.product, 'Greek Coffee 200g', mode);
    }
    notTested(await woo('required-field', { productUrl: '/product/espresso-blend/' }), 'Add to cart', /fill in a field/, 'product-input');
    notTested(await woo('required-field-everywhere'), 'Add to cart', /fill in a field/, 'product-input');
  });

  test('prices after login are a catalogue, not an outage', async () => {
    notTested(await woo('catalogue'), 'Products', /does not sell them to visitors/, 'catalogue');
  });

  test("a minimum order is told in the shop's own words", async () => {
    const run = await woo('min-order');
    notTested(run, 'Checkout', /does not accept this cart at checkout: "The minimum order is 50,00 €\. Your cart is at 8,90 €: please add more products"\./, 'cart-refused');
    assert.ok(run.durationMs < 9_000);
  });

  test('delivery that needs an address first, or serves one area only', async () => {
    passes(await woo('delivery-after-address'));
    passes(await woo('delivery-by-area', { deliverTo: 'CY 3035' }));
    const area = await woo('delivery-by-area');
    notTested(area, 'Payment', /set deliverTo/, 'delivery-unsure');
    notTested(await woo('none', { deliverTo: 'Limassol' }), 'Checkout', /deliverTo \("Limassol"\) is not an address/, 'delivery-option');
  });

  test('an unknown pop-up with an X is closed like a visitor would', async () => {
    passes(await woo('popup-closable'));
  });
});
