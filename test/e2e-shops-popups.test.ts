import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hinted } from './helpers/shops.js';
import { check as checkOpenCart, useOpenCart } from './helpers/opencart-shop.js';
import { check as checkPrestaShop, usePrestaShop } from './helpers/prestashop-shop.js';
import type { RunResult } from '../src/types.js';

// Pop-ups are closed for every preset, so they are looked at on the other platforms as well.
usePrestaShop();
useOpenCart();

type Mode = 'popup' | 'side-cart';
const SHOPS: [string, (mode: Mode) => Promise<RunResult>][] = [
  ['PrestaShop', (mode) => checkPrestaShop(mode)],
  ['OpenCart 3', (mode) => checkOpenCart(3, mode)],
  ['OpenCart 4', (mode) => checkOpenCart(4, mode)],
];

for (const [name, check] of SHOPS) {
  describe(`${name}: windows over the page`, () => {
    test('an offer is closed by its X, like a visitor would', async () => {
      const run = await check('popup');
      assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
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
