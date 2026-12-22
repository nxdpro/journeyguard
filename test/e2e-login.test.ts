import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { BreakMode } from '../src/demo/shop.js';
import { shop, runWith, stageStatus, stageReason, useDemoShop } from './helpers/demo.js';

useDemoShop();

describe('WooCommerce shops that require login before checkout', () => {
  // The shapes a guest can meet: the classic login form in place of the checkout form, one bare
  // sentence (in Greek), and the block checkout's prompt that appears after the page has loaded.
  const required: [string, BreakMode, Record<string, unknown>][] = [
    ['classic, login form shown', 'login-required', {}],
    ['classic, bare sentence in Greek', 'none', { checkoutPath: '/login-checkout/required-bare/' }],
    ['classic, settings hidden by a script optimiser', 'none', { checkoutPath: '/login-checkout/required-no-params/' }],
    ['block checkout, prompt in Greek', 'none', { checkoutPath: '/login-checkout/required-blocks/' }],
    ['classic, host shows a PHP warning as HTML', 'none', { checkoutPath: '/login-checkout/required-warning/' }],
    ['classic, host shows a PHP warning as plain text', 'none', { checkoutPath: '/login-checkout/required-warning-plain/' }],
    ['classic, a script printed after the closing html tag', 'none', { checkoutPath: '/login-checkout/required-script-after-html/' }],
  ];
  for (const [shape, mode, options] of required) {
    test(`login required (${shape}) is "not tested" with a hint, at once, and never failed`, async () => {
      const [run] = await runWith(mode, [{ preset: 'woocommerce', options }], { retries: 1 });
      assert.equal(run!.status, 'warning', JSON.stringify(run!.stages, null, 2));
      assert.equal(run!.failedStage, undefined);
      assert.equal(run!.inconclusive, true);
      assert.deepEqual(stageStatus(run!), {
        Website: 'passed',
        Products: 'passed',
        'Add to cart': 'passed',
        Checkout: 'not_tested',
        Payment: 'not_tested',
        'Place order': 'not_tested',
      });
      assert.match(stageReason(run!, 'Checkout'), /requires customers to log in before checkout/);
      assert.ok(run!.hints.some((h) => h.id === 'login-required'), JSON.stringify(run!.hints));
      assert.ok(!run!.hints.some((h) => h.id === 'layout-changed'));
      assert.equal(run!.info.loginRequired, true);
      // No waiting out the 4 s step timeout, and no second attempt.
      assert.equal(run!.attempts, 1);
      const checkout = run!.stages.find((s) => s.name === 'Checkout')!;
      assert.ok(checkout.durationMs < 2_500, `checkout stage took ${checkout.durationMs} ms`);
      assert.equal(shop.orders(), 0);
    });
  }

  for (const shape of ['offered', 'offered-blocks']) {
    test(`a checkout that only offers a login (${shape}) is still tested in full`, async () => {
      const [run] = await runWith('none', [{ preset: 'woocommerce', options: { checkoutPath: `/login-checkout/${shape}/` } }]);
      assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
      assert.equal(stageStatus(run!).Checkout, 'passed');
      assert.equal(stageStatus(run!).Payment, 'passed');
      assert.equal(run!.info.paymentMethods, 'Credit / debit card, Cash on delivery');
      assert.equal(run!.info.loginRequired, undefined);
    });
  }

  test('a login form on a page that crashed is a failure, not "log in first"', async () => {
    const [run] = await runWith('none', [{ preset: 'woocommerce', options: { checkoutPath: '/login-checkout/required-crash/' } }], { timeout: '2s' });
    assert.equal(run!.status, 'failed', JSON.stringify(run!.stages, null, 2));
    assert.equal(run!.failedStage, 'Checkout');
    assert.match(run!.stages.find((s) => s.name === 'Checkout')!.error!, /Page shows an error/);
    assert.equal(run!.info.loginRequired, undefined);
  });
});
