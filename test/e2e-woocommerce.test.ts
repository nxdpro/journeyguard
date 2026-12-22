import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { dataDir, runWith, stageStatus, stageReason, useDemoShop } from './helpers/demo.js';

useDemoShop();

describe('WooCommerce preset against the demo shop', () => {
  test('healthy shop passes and never places the order', async () => {
    const [run] = await runWith('none', [{ preset: 'woocommerce' }]);
    assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
    assert.deepEqual(stageStatus(run!), {
      Website: 'passed',
      Products: 'passed',
      'Add to cart': 'passed',
      Checkout: 'passed',
      Payment: 'passed',
      'Place order': 'not_tested',
    });
    assert.equal(run!.info.cartItems, 1);
    assert.match(String(run!.info.paymentMethods), /Cash on delivery/);
  });

  test('checkout crash is caught with a screenshot and a WordPress hint', async () => {
    const [run] = await runWith('checkout', [{ preset: 'woocommerce' }]);
    assert.equal(run!.status, 'failed');
    assert.equal(run!.failedStage, 'Checkout');
    assert.equal(stageStatus(run!).Payment, 'not_tested');
    assert.equal(run!.hints[0]!.id, 'wp-critical');
    assert.equal(run!.evidence?.screenshot, 'failure.png');
    const png = await readFile(path.join(dataDir, 'runs', run!.siteId, run!.journeyId, run!.id, 'failure.png'));
    assert.ok(png.length > 1000);
  });

  test('broken add-to-cart button is detected', async () => {
    const [run] = await runWith('add-to-cart', [{ preset: 'woocommerce' }]);
    assert.equal(run!.failedStage, 'Add to cart');
    const ids = run!.hints.map((h) => h.id);
    assert.ok(ids.includes('add-to-cart'), ids.join());
    assert.ok(ids.includes('js-error'), ids.join());
  });

  test('a card gateway that disappears is caught even while cash on delivery remains', async () => {
    const [ok] = await runWith('none', [{ preset: 'woocommerce', options: { expectPayments: ['Stripe', 'cash on delivery'] } }]);
    assert.equal(ok!.status, 'passed', JSON.stringify(ok!.stages, null, 2));
    assert.match(String(ok!.info.gateways), /Stripe/);
    const [missing] = await runWith('none', [{ preset: 'woocommerce', options: { expectPayments: ['Viva'] } }]);
    assert.equal(missing!.failedStage, 'Payment');
    assert.equal(missing!.hints[0]!.id, 'payment-missing');
  });

  test('missing payment methods are detected', async () => {
    const [run] = await runWith('payment', [{ preset: 'woocommerce' }]);
    assert.equal(run!.failedStage, 'Payment');
    assert.equal(run!.hints[0]!.id, 'no-payment-methods');
  });

  test('a cookie banner covering the shop is closed with "necessary only"', async () => {
    const [shopRun, formRun] = await runWith('cookie-banner', [
      { preset: 'woocommerce' },
      { preset: 'contact-form', options: { path: '/contact/' } },
    ]);
    assert.equal(shopRun!.status, 'passed', JSON.stringify(shopRun!.stages, null, 2));
    assert.equal(formRun!.status, 'passed', JSON.stringify(formRun!.stages, null, 2));
  });

  test('a free order skips the payment check instead of raising a false alarm', async () => {
    const [run] = await runWith('free-order', [{ preset: 'woocommerce' }]);
    assert.equal(run!.status, 'warning', JSON.stringify(run!.stages, null, 2));
    assert.equal(run!.info.freeOrder, true);
    assert.match(stageReason(run!, 'Payment'), /cart total is zero/);
  });

  test('a cart lost on the way to checkout is detected', async () => {
    const [run] = await runWith('cart-session', [{ preset: 'woocommerce' }]);
    assert.equal(run!.failedStage, 'Checkout');
    assert.equal(run!.hints[0]!.id, 'cart-session');
  });
});

describe('no false alarms on healthy but unusual shops', () => {
  test('shops that redirect to the cart after adding a product pass', async () => {
    const [run] = await runWith('redirect-to-cart', [{ preset: 'woocommerce' }]);
    assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
  });

  test('variable products with hidden swatch selects and a sold-out first size pass', async () => {
    const [run] = await runWith('none', [{ preset: 'woocommerce', options: { productUrl: '/product/aegean-tee/' } }]);
    assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
    assert.equal(run!.info.variationSelected, true);
  });

  test('a firewall block page is "not tested", not an outage', async () => {
    const [run] = await runWith('firewall', [{ preset: 'website', options: { ssl: false } }]);
    assert.equal(run!.status, 'warning');
    assert.equal(run!.inconclusive, true);
    assert.ok(run!.hints.some((h) => h.id === 'bot-protection'));
  });

  test('anti-spam and validation rejections are "not tested", not a mail outage', async () => {
    const [spam] = await runWith('contact-spam', [{ preset: 'contact-form', options: { path: '/contact/' } }]);
    assert.equal(spam!.status, 'warning', JSON.stringify(spam!.stages));
    assert.ok(spam!.hints.some((h) => h.id === 'spam'));
    assert.ok(!spam!.hints.some((h) => h.id === 'mail'));
    const [invalid] = await runWith('contact-invalid', [{ preset: 'contact-form', options: { path: '/contact/' } }]);
    assert.equal(invalid!.status, 'warning');
    assert.match(invalid!.stages[1]!.reason!, /rejected the test input/);
    // A custom form answering in Greek that the visitor looks like a robot: blocked, not broken.
    const [robot] = await runWith('contact-robot', [{ preset: 'contact-form', options: { path: '/contact/' } }]);
    assert.equal(robot!.status, 'warning', JSON.stringify(robot!.stages));
    assert.match(robot!.stages[1]!.reason!, /ρομπότ/);
    assert.ok(robot!.hints.some((h) => h.id === 'spam'));
    assert.ok(!robot!.hints.some((h) => h.id === 'mail'));
  });
});
