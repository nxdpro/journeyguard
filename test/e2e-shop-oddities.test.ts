import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { shop, stageStatus, useDemoShop } from './helpers/demo.js';
import { infoList } from '../src/render.js';
import { failsAt, notTested, passes, website, woo } from './helpers/shops.js';

// Healthy shops that do things their own way (from lab/woocommerce): none of them may raise an alarm.
useDemoShop();

describe('more healthy shops', () => {
  test('a permanent notice in the style of an error, and a cart that needs a moment', async () => {
    passes(await woo('holiday-notice'));
  });

  test("the block checkout's own update is stopped without a word, and nothing is ordered", async () => {
    const before = shop.orders();
    passes(await woo('blocks'));
    assert.equal(shop.orders(), before);
  });

  test('a product that is sold out is passed over where the REST API is closed', async () => {
    const run = await woo('sold-out-first');
    passes(run);
    assert.match(String(run.info.productUrl), /greek-coffee/);
    failsAt(await woo('sold-out-first', { checkoutPath: '/login-checkout/offered-blocks/' }), 'Checkout', /cannot reach the shop/, 'rest-closed');
    failsAt(await woo('sold-out-first', { productUrl: '/product/espresso-blend/' }), 'Products', /the product is sold out/, 'out-of-stock');
  });

  test('prices after login, made with a snippet or without any price', async () => {
    notTested(await woo('catalogue-snippet'), 'Products', /does not sell them to visitors/, 'catalogue');
    notTested(await woo('catalogue-no-price'), 'Products', /does not sell them to visitors/, 'catalogue');
  });

  test('nothing is said about delivery while no customer has named a country', async () => {
    passes(await woo('no-location'));
    passes(await woo('visitor-abroad'));
    passes(await woo('visitor-abroad', { deliverTo: 'CY 1065' }));
  });

  test("a field's own label on top of it is not a pop-up", async () => {
    passes(await woo('label-over-field'));
    passes(await woo('words-over-field'));
  });

  test('a basket that slides over the checkout is never emptied', async () => {
    notTested(await woo('side-basket'), 'Checkout', /covers the email field/, 'overlay');
  });

  test('a dead widget of another company says nothing about the address of the site', async () => {
    const run = await website('partner-widget');
    assert.equal(stageStatus(run).Homepage, 'passed', JSON.stringify(run.stages));
    assert.deepEqual(run.hints.filter((h) => h.id === 'wrong-address' || h.id === 'missing-files'), []);
  });

  test('a second, hidden add-to-cart button comes first in the page', async () => {
    passes(await woo('floating-bar'));
  });

  test('a checkout in several steps shows the payment methods later', async () => {
    for (const mode of ['steps-checkout', 'steps-login-first'] as const) {
      const run = await woo(mode);
      passes(run);
      assert.match(String(run.info.paymentMethods), /Cash on delivery/);
      assert.equal(run.info.checkoutInSteps, true);
    }
  });

  test('a shop that leads straight to the checkout has no cart page to look at', async () => {
    // From the button, the same where the Store API is closed, and from the cart page to a block checkout.
    passes(await woo('to-checkout'));
    passes(await woo('to-checkout-rest-closed'));
    passes(await woo('to-checkout-blocks'));
  });

  test('a countdown in a permanent notice is not a refusal', async () => {
    passes(await woo('countdown-notice'));
  });

  test('no delivery to a country that may be a guess is noted, not reported', async () => {
    for (const [mode, country] of [['delivery-cyprus-only', 'GR'], ['delivery-none-abroad', 'DE']] as const) {
      const run = await woo(mode);
      passes(run);
      assert.equal(run.info.deliveryNotChecked, country);
      // The owner reads about it in the results, in every language.
      for (const [lang, label] of [['en', 'Delivery not checked'], ['el', 'Η αποστολή δεν ελέγχθηκε'], ['es', 'Envío no comprobado']] as const) {
        assert.match(new Map(infoList(run.info, lang)).get(label) ?? '', new RegExp(`${country}.*deliverTo`));
      }
    }
    failsAt(await woo('delivery-none-abroad', { deliverTo: 'DE 10115' }), 'Checkout', /no delivery option to 10115 \(DE\)/, 'no-delivery');
    assert.equal((await woo('blocks')).info.deliveryNotChecked, undefined);
  });
});
