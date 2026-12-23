import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { observePayments, type PaymentMemory } from '../src/payments.js';
import type { BreakMode } from '../src/demo/shop.js';
import { shop, useDemoShop } from './helpers/demo.js';
import { passes, woo } from './helpers/shops.js';

// The memory of the payment methods (rule R12) on the shops of lab/woocommerce.
useDemoShop();
afterEach(() => shop.setPayments());

const card = { id: 'stripe', label: 'Credit / debit card' };
const cod = { id: 'cod', label: 'Cash on delivery' };

describe('what a check of an unusual or broken shop teaches the payment memory', () => {
  test('a checkout in several steps: the list that waits in the page is read like any other', async () => {
    for (const mode of ['steps-checkout', 'steps-login-first'] as const) {
      const run = await woo(mode);
      passes(run);
      assert.deepEqual(run.payments, { cart: '/product/espresso-blend/', methods: [card, cod] }, mode);
    }
    shop.setPayments([cod]);
    assert.deepEqual((await woo('steps-checkout')).payments!.methods, [cod], 'one that is gone is not there');
  });

  test('a classic checkout that waits long for its totals: the list is read after the answer', async () => {
    const run = await woo('order-review-slow', {}, { timeout: '15s' });
    passes(run);
    assert.deepEqual(run.payments!.methods, [card, cod]);
  });

  test('a checkout in several steps that waits long for its totals: the list is read after the answer too', async () => {
    const run = await woo('steps-review-slow', {}, { timeout: '15s' });
    passes(run);
    assert.deepEqual(run.payments?.methods, [card, cod]);
  });

  test('the list is the one a customer first sees, not the one after JourneyGuard chose another method', async () => {
    const run = await woo('own-pay-button-fee');
    passes(run);
    assert.deepEqual(run.payments?.methods, [card, cod]);
  });

  test('an address that JourneyGuard had to give its cart belongs to what is learned; one it only asked about is taken back', async () => {
    for (const mode of ['payment-after-address', 'blocks-payment-after-address'] as const) {
      const run = await woo(mode);
      passes(run);
      assert.deepEqual(run.payments, { cart: '/product/espresso-blend/ > CY 1065', methods: [card, cod] }, mode);
    }
    const run = await woo('cod-with-postcode');
    passes(run);
    assert.deepEqual(run.payments, { cart: '/product/espresso-blend/', methods: [card] });
  });

  test('a stage that failed or was "not tested" teaches nothing, also when the list was there to read', async () => {
    const cases: [BreakMode, Record<string, unknown>?][] = [['no-delivery'], ['payment-hidden'], ['order-review-crash'], ['order-review-firewall'], ['steps-no-payment'], ['steps-review-crash'], ['min-order'], ['blocks-no-payment'], ['steps-script-gone'], ['payment-list-hidden'], ['steps-list-hidden'], ['order-button-hidden-badge'], ['payment-not-abroad'], ['payment-elsewhere-only']];
    for (const [mode, options] of cases) {
      const run = await woo(mode, options);
      assert.notEqual(run.status, 'passed', mode);
      assert.equal(run.payments, undefined, mode);
    }
  });

  test('deliverTo: with another address the learning starts again, and nothing is reported', async () => {
    const carts: string[] = [];
    let memory: PaymentMemory | undefined;
    const check = async (deliverTo: string | undefined, times: number) => {
      const run = await woo('none', deliverTo ? { deliverTo } : {});
      passes(run);
      carts.push(run.payments!.cart);
      let gone: unknown[] = [];
      for (let i = 0; i < times; i++) ({ memory, gone } = observePayments(memory, run.payments, new Date(Date.UTC(2026, 11, 1, carts.length, i)).toISOString()));
      return gone.length;
    };
    assert.equal(await check(undefined, 4), 0);
    shop.setPayments([card]);
    assert.equal(await check('GR 10563', 4), 0, 'cash on delivery was never offered for this address');
    assert.deepEqual(memory!.seen.map((m) => m.id), ['stripe']);
    assert.equal(await check(' gr  10563 ', 1), 0);
    assert.notEqual(carts[0], carts[1]);
    assert.equal(carts[1], carts[2], 'the same address, written in another way');
    shop.setPayments([cod]);
    assert.equal(await check('GR 10563', 2), 1, 'control: with the same address a missing method is told');
  });
});
