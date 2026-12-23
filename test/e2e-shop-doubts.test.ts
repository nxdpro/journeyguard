import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { shop, stageReason, stageStatus, useDemoShop } from './helpers/demo.js';
import { failsAt, hinted, notTested, passes, woo } from './helpers/shops.js';

// Two shops can look much alike, one of them broken and one healthy (from lab/woocommerce).
useDemoShop();

describe('a hidden part of the checkout', () => {
  test('a hidden row of the form is not a later step', async () => {
    for (const mode of ['email-hidden', 'blocks-email-hidden', 'steps-email-hidden'] as const) {
      const run = await woo(mode);
      failsAt(run, 'Checkout', /email field of the checkout/, 'layout-changed');
      assert.equal(run.info.checkoutInSteps, undefined, mode);
    }
  });

  test('hidden payment methods are not a later step', async () => {
    for (const mode of ['blocks-payment-hidden', 'payment-list-hidden'] as const) {
      const run = await woo(mode);
      notTested(run, 'Payment', /a visitor does not see them/, 'payment-hidden');
      assert.equal(run.info.checkoutInSteps, undefined, mode);
    }
    // In a later step the list waits with its step, unless a rule of its own hides it there too.
    notTested(await woo('steps-list-hidden'), 'Payment', /a visitor does not see them/, 'payment-hidden');
  });

  test('a checkout in several steps that lost a script of the shop', async () => {
    notTested(await woo('steps-script-gone'), 'Payment', /a script of the page did not load: \S+script-gone\.js\S* \(HTTP 404\)/, 'order-steps');
    // A widget of another company has nothing to do with the steps.
    passes(await woo('steps-widget-gone'));
  });
});

describe('the order button', () => {
  test('a payment method with a button of its own hides it', async () => {
    const before = shop.orders();
    for (const mode of ['own-pay-button', 'own-pay-button-only', 'blocks-own-pay-button', 'steps-own-pay-button-only'] as const) passes(await woo(mode));
    // This one names no provider, but it changes with the method.
    passes(await woo('own-pay-buttons-nameless'));
    assert.equal(shop.orders(), before);
  });

  test('hidden with every method it is a failure, with a captcha next to it and when it is transparent as well; in a step that is not open nobody can tell', async () => {
    for (const mode of ['order-button-hidden', 'order-button-hidden-captcha', 'order-button-transparent'] as const) failsAt(await woo(mode), 'Payment', /no button to place the order, so nobody can order$/, 'order-button-missing');
    // The rule that makes it transparent may end when its step opens.
    const later = await woo('steps-order-transparent');
    notTested(later, 'Payment', /hidden by itself in a step of the checkout that is not open yet/, 'order-button-step');
    assert.equal(later.attempts, 1);
    passes(await woo('order-button-fades-in'));
  });

  test('something unknown in the place of the hidden button: nobody can tell from outside', async () => {
    for (const mode of ['order-button-hidden-badge', 'order-button-hidden-message'] as const) notTested(await woo(mode), 'Payment', /something else stands in its place/, 'order-button-hidden');
  });
});

describe('payment methods that depend on the address', () => {
  test('an empty list says nothing until the customer has an address', async () => {
    for (const mode of ['payment-after-address', 'blocks-payment-after-address'] as const) {
      const run = await woo(mode);
      passes(run);
      assert.match(String(run.info.paymentMethods), /Cash on delivery/);
    }
  });

  test('none in a country the shop guessed, or none in any country asked about', async () => {
    notTested(await woo('payment-not-abroad'), 'Payment', /to a customer in US.*Nicosia \(CY\)/, 'payment-address');
    notTested(await woo('payment-elsewhere-only'), 'Payment', /has given no address/, 'payment-address');
  });

  test('none for a customer the shop delivers to is a failure', async () => {
    failsAt(await woo('no-location-no-payment'), 'Payment', /no available payment methods/, 'no-payment-methods');
  });
});

describe('the way from the cart to the checkout', () => {
  test('a shop that sends guests to its login page', async () => {
    for (const mode of ['login-redirect', 'login-redirect-script', 'login-redirect-cart'] as const) {
      const run = await woo(mode);
      notTested(run, 'Checkout', /requires customers to log in/, 'login-required');
      assert.equal(run.info.loginRequired, true, mode);
      assert.equal(stageStatus(run)['Add to cart'], 'passed');
    }
    // Sent to any other page, nobody can buy.
    failsAt(await woo('login-redirect-broken'), 'Checkout', /there is no checkout on that page/, 'checkout-page');
  });

  test('a shop that shows a login form in the place of the checkout or the cart', async () => {
    for (const mode of ['login-in-place', 'login-in-place-cart', 'login-account-form'] as const) {
      const run = await woo(mode);
      notTested(run, 'Checkout', /requires customers to log in/, 'login-required');
      assert.equal(run.info.loginRequired, true, mode);
      assert.equal(run.attempts, 1);
      assert.equal(stageStatus(run)['Add to cart'], 'passed');
    }
    // The server never finished the page, a PHP error is on it, or the login belongs to a pop-up.
    failsAt(await woo('login-in-place-cut-off'), 'Checkout', /cut off/, 'checkout-cut-off');
    for (const mode of ['login-in-place-crash', 'login-popup-no-checkout'] as const) {
      const run = await woo(mode);
      assert.equal(run.status, 'failed', mode);
      assert.equal(run.failedStage, 'Checkout');
    }
  });

  test('a page that WordPress protects with a password is closed, not a login for customers', async () => {
    failsAt(await woo('password-checkout'), 'Checkout', /\/checkout\/ is password-protected in WordPress/, 'password');
    const cart = await woo('password-cart');
    failsAt(cart, 'Add to cart', /\/cart\/ is password-protected in WordPress/, 'password');
    assert.equal(cart.info.loginRequired, undefined);
    assert.doesNotMatch(cart.hints[0]!.title, /store is closed/, 'the words for Shopify');
  });

  test('a button to the checkout that shows after scrolling, or that works by a script', async () => {
    for (const mode of ['blocks-cart-below', 'cart-link-on-scroll', 'cart-script-button'] as const) passes(await woo(mode));
  });

  test('a cart page without a button to the checkout', async () => {
    for (const mode of ['no-checkout-button', 'blocks-no-checkout-button'] as const) {
      const run = await woo(mode);
      assert.equal(run.status, 'warning', JSON.stringify(run.stages));
      assert.ok(!run.inconclusive);
      assert.equal(stageStatus(run).Checkout, 'warning');
      assert.match(stageReason(run, 'Checkout'), /JourneyGuard found no button on the cart page that leads to the checkout/);
      hinted(run, 'checkout-button');
    }
    // On a site with other addresses the checkout cannot be found at all.
    notTested(await woo('no-way-to-checkout'), 'Checkout', /no page at the usual address/, 'checkout-button');
    // A link of the theme's own is as good, and a minimum that is not reached explains the missing button.
    passes(await woo('cart-own-checkout-link'));
    notTested(await woo('cart-minimum-no-button'), 'Checkout', /minimum order/, 'cart-refused');
  });
});
