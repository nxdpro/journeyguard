import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { errorOf, hinted } from './helpers/shops.js';
import { check as checkOpenCart, useOpenCart } from './helpers/opencart-shop.js';
import { check as checkPrestaShop, usePrestaShop } from './helpers/prestashop-shop.js';
import type { RunResult } from '../src/types.js';

// Pop-ups are closed for every preset, so they are looked at on the other platforms as well.
usePrestaShop();
useOpenCart();

type Mode = 'popup' | 'popup-add-crash' | 'side-cart';
const SHOPS: [string, (mode: Mode, options?: Record<string, unknown>) => Promise<RunResult>, Record<string, unknown>][] = [
  ['PrestaShop', (mode, options) => checkPrestaShop(mode, options), { payment: true, createGuest: true }],
  ['OpenCart 3', (mode, options) => checkOpenCart(3, mode, options), { payment: true, fillCheckout: true }],
  ['OpenCart 4', (mode, options) => checkOpenCart(4, mode, options), { payment: true, fillCheckout: true }],
];

for (const [name, check, toPayment] of SHOPS) {
  describe(`${name}: windows over the page`, () => {
    test('an offer is closed by its X, like a visitor would', async () => {
      const run = await check('popup');
      assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
    });

    // Closing a window nobody told JourneyGuard about takes as long as the time limit of these checks.
    test('the time it takes to close one is not taken from the time the shop has to answer', async () => {
      const run = await check('popup', toPayment);
      assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
      assert.equal(run.stages.find((s) => s.name === 'Payment')?.status, 'passed');
      const crashed = await check('popup-add-crash');
      assert.equal(crashed.failedStage, 'Add to cart', JSON.stringify(crashed.stages, null, 2));
      assert.match(errorOf(crashed), /answered with its error page|add-to-cart request failed \(HTTP 500\)/);
    });

    test('a cart that slides over the page is never emptied: "not tested"', async () => {
      const run = await check('side-cart');
      assert.equal(run.status, 'warning', JSON.stringify(run.stages, null, 2));
      assert.equal(run.inconclusive, true);
      // A click on its X would have taken the cart away, and the check would have passed.
      hinted(run, 'overlay');
      assert.doesNotMatch(JSON.stringify(run.hints), /WooCommerce|WordPress/);
    });
  });
}
