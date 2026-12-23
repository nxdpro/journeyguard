import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { resolveSites } from '../src/resolve.js';
import { listen } from '../src/server.js';
import { runWith, shop, stageReason, stageStatus, useDemoShop } from './helpers/demo.js';

useDemoShop();
afterEach(() => shop.setPayments());

const card = { id: 'stripe', label: 'Credit / debit card' };
const cod = { id: 'cod', label: 'Cash on delivery' };
const iris = { id: 'iris', label: 'IRIS' };
const paypal = { id: 'ppcp-gateway', label: 'PayPal <a href="#" class="about_paypal">What is PayPal?</a>' };
const logo = { id: 'jcc', label: '<img src="data:," alt="JCC">' };

/** The method with a script that runs as soon as the checkout shows it (a script tag would not run in the block checkout). */
const atOnce = (m: { id: string; label: string }, script: string) => ({ id: m.id, label: `<img src="data:," onerror="${script}">${m.label}` });
const addMethod = (id: string) =>
  `document.querySelector('.wc_payment_methods').insertAdjacentHTML('beforeend','<li class=wc_payment_method><input type=radio name=payment_method value=${id}><label>${id}</label></li>')`;

describe('the payment methods a check reads', () => {
  for (const checkout of ['classic', 'blocks'] as const) {
    test(`${checkout} checkout: every method with its own id and label, and nothing else`, async () => {
      shop.setPayments([card, cod, paypal, logo], checkout);
      const [run] = await runWith('none', [{ preset: 'woocommerce' }]);
      assert.equal(run!.status, 'passed', JSON.stringify(run!.stages, null, 2));
      assert.doesNotMatch(String(run!.info.paymentMethods), /instalments/, 'the fields of a method are not a method');
      assert.deepEqual(run!.payments, { cart: '/product/espresso-blend/', methods: [card, cod, { id: 'ppcp-gateway', label: 'PayPal' }, { id: 'jcc', label: 'JCC' }] });
      shop.setPayments([card], checkout);
      const [single] = await runWith('none', [{ preset: 'woocommerce' }]);
      assert.deepEqual(single!.payments!.methods, [card], 'a single method is read too');
    });
  }

  test('nothing is recorded when the stage failed or was not tested, and with paymentMemory: false', async () => {
    for (const mode of ['payment', 'free-order', 'login-required', 'checkout'] as const) {
      const [run] = await runWith(mode, [{ preset: 'woocommerce' }]);
      assert.equal(run!.payments, undefined, mode);
    }
    const [off] = await runWith('none', [{ preset: 'woocommerce', options: { paymentMemory: false } }]);
    assert.equal(stageStatus(off!).Payment, 'passed');
    assert.equal(off!.payments, undefined);
  });

  test('P1, P5: the list was read and then the stage failed (no place-order button) -> nothing is recorded', async () => {
    shop.setPayments([card, atOnce(cod, `document.getElementById('place_order').remove()`)]);
    const [run] = await runWith('none', [{ preset: 'woocommerce' }]);
    assert.equal(run!.failedStage, 'Payment');
    assert.match(String(run!.info.paymentMethods), /Cash on delivery/, 'the stage got as far as the list');
    assert.match(run!.stages.find((s) => s.name === 'Payment')!.error ?? '', /no button to place the order/);
    assert.equal(run!.payments, undefined);
  });

  test('a list that is still growing is read when it has settled', async () => {
    const add = ['iris', 'jcc', 'viva'].map((id, i) => `setTimeout(()=>{${addMethod(id)}},${(i + 1) * 700});`).join('');
    shop.setPayments([card, atOnce(cod, add)]);
    const [run] = await runWith('none', [{ preset: 'woocommerce' }], { timeout: '10s' });
    assert.deepEqual(run!.payments!.methods.map((m) => m.id), ['stripe', 'cod', 'iris', 'jcc', 'viva']);
  });

  for (const [checkout, cover, uncover] of [
    ['classic', `const c=document.createElement('div');c.className='blockOverlay';document.getElementById('payment').append(c);`, 'c.remove();'],
    ['blocks', `const c=document.querySelector('.wc-block-components-radio-control');c.classList.add('wc-block-components-loading-mask');`, `c.classList.remove('wc-block-components-loading-mask');`],
  ] as const) {
    test(`${checkout} checkout: nothing is read while the list is covered for a refresh`, async () => {
      // Long enough for the old list under the cover to look settled.
      shop.setPayments([card, atOnce(cod, `${cover}setTimeout(()=>{document.querySelector('input[value=stripe]').value='viva';${uncover}},2500)`)], checkout);
      const [run] = await runWith('none', [{ preset: 'woocommerce' }], { timeout: '10s' });
      assert.deepEqual(run!.payments?.methods.map((m) => m.id), ['viva', 'cod']);
    });
  }

  test('the query string belongs to the product: with plain permalinks nothing else tells two products apart', async () => {
    const carts: unknown[] = [];
    for (const productUrl of ['/product/espresso-blend/?product=1', '/product/espresso-blend/?product=2']) {
      const [run] = await runWith('none', [{ preset: 'woocommerce', options: { productUrl } }]);
      carts.push(run!.payments?.cart);
    }
    assert.deepEqual(carts, ['/product/espresso-blend/?product=1', '/product/espresso-blend/?product=2']);
  });

  test('expectPayments is still answered by the label of a field inside a method, as in 0.2.0', async () => {
    shop.setPayments([{ id: 'eshop', label: 'Online payment' }, cod]);
    const options = { expectPayments: ['instalments'] };
    const [ok] = await runWith('none', [{ preset: 'woocommerce', options }]);
    assert.equal(stageStatus(ok!).Payment, 'passed', stageReason(ok!, 'Payment'));
    assert.equal(ok!.info.paymentMethods, 'Online payment, Cash on delivery', 'the field is not listed as a method');
    assert.deepEqual(ok!.payments, { cart: '/product/espresso-blend/', methods: [{ id: 'eshop', label: 'Online payment' }, cod], expected: ['eshop'] });
  });

  test('a method that expectPayments names is recorded as one whose absence is a failure', async () => {
    const options = { expectPayments: ['Stripe'] };
    const [ok] = await runWith('none', [{ preset: 'woocommerce', options }]);
    assert.deepEqual(ok!.payments!.expected, ['stripe']);
    shop.setPayments([cod]);
    const [missing] = await runWith('none', [{ preset: 'woocommerce', options }]);
    assert.equal(missing!.failedStage, 'Payment');
    assert.equal(missing!.payments, undefined);
  });
});

describe('a payment method disappears from a shop', () => {
  test('gone, back, renamed: one notice with what is offered now, the journey stays passed, and no order is placed', async () => {
    const received: { event: string; title: string; text: string }[] = [];
    const hook = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        received.push(JSON.parse(data));
        res.end('ok');
      });
    });
    const port = await listen(hook, '127.0.0.1', 0);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-payments-'));
    try {
      const config = normalizeConfig({
        settings: { dataDir: dir, timeout: '4s', retries: 0 },
        alerts: [{ type: 'webhook', url: `http://127.0.0.1:${port}/hook` }],
        sites: [{ name: 'Demo', url: shop.url, journeys: [{ preset: 'woocommerce' }] }],
      });
      const engine = new Engine(config, resolveSites(config));
      shop.setMode('none');
      const checks = async (n: number) => {
        for (let i = 0; i < n; i++) assert.equal((await engine.runAll())[0]!.status, 'passed');
        return received.length;
      };
      await checks(3);
      shop.setPayments([cod]);
      assert.equal(await checks(1), 0, 'one miss is not enough');
      shop.setPayments([card, cod]);
      await checks(1);
      // The card gateway is replaced by one that customers know under another name.
      shop.setPayments([cod, iris]);
      assert.equal(await checks(3), 1, 'told at the second miss, once');
      assert.equal(received[0]!.event, 'payment-change');
      assert.match(received[0]!.title, /Demo: “Credit \/ debit card” is no longer offered at checkout$/);
      assert.match(received[0]!.text, /offered in 4 checks/);
      assert.match(received[0]!.text, /Offered now: Cash on delivery, IRIS \(new\)/);
      // The same label behind another gateway is the same method; moving to the block checkout changes nothing.
      shop.setPayments([cod, { id: 'irispay', label: 'IRIS' }], 'blocks');
      assert.equal(await checks(2), 1);
      shop.setPayments([card, cod, iris]);
      assert.equal(await checks(1), 1, 'nothing is sent when it comes back');
      assert.equal(shop.orders(), 0);
    } finally {
      hook.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
