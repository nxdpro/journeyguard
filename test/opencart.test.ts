import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectFromHtml, suggestJourneys } from '../src/detect.js';
import { diagnose } from '../src/diagnose.js';
import { localizeError } from '../src/i18n.js';
import { errorPageLabel, FATAL_PAGE_TEXT } from '../src/presets/common.js';
import { asksForAccount, methodSeparator, productKey, readAddAnswer, readCartPage } from '../src/presets/opencart.js';
import { errorTexts, readPaymentMethods } from '../src/presets/opencart-payment.js';
import { isDangerousTarget, orderRequestReason, type ClickTarget } from '../src/safety.js';
import type { RunResult } from '../src/types.js';
import * as m from './helpers/opencart-markup.js';

const button = (text: string, extra: Partial<ClickTarget> = {}): ClickTarget => ({ tag: 'input', type: 'button', role: '', texts: [text], id: '', name: '', className: 'btn btn-primary', innerId: '', submitCapable: true, ...extra });

test('safe mode: the buttons of OpenCart that write or place an order are refused in English, Greek and Spanish', () => {
  for (const text of ['Confirm Order', 'Επιβεβαίωση παραγγελίας', 'Επιβεβαιώστε την παραγγελία', 'Ολοκληρώστε την αγορά', 'Confirmar pedido', 'Confirmar orden', 'Confirmar la orden']) assert.ok(isDangerousTarget(button(text)), text);
  assert.ok(isDangerousTarget(button('Weiter', { id: 'button-confirm' })), 'by its id in any language');
  assert.ok(isDangerousTarget(button('Weiter', { id: 'quick-checkout-button-confirm' })));
  assert.ok(isDangerousTarget(button('Continue', { id: 'button-payment-method' })), 'saving a payment method writes an order');
  // On the way there. Mind the plural: this one only lists the payment methods.
  for (const id of ['button-payment-methods', 'button-shipping-method', 'button-shipping-methods', 'button-guest', 'button-register', 'button-account', 'button-cart']) assert.equal(isDangerousTarget(button('Continue', { id })), undefined, id);
  for (const text of ['Continue', 'Choose', 'Add to Cart', 'Checkout', 'Συνέχεια', 'Ταμείο', 'Continuar', 'Ordenar por precio']) assert.equal(isDangerousTarget(button(text)), undefined, text);
});

test('safe mode: requests that write or place an order in OpenCart are blocked, GET included', () => {
  const shop = 'https://s.example/index.php?route=';
  const blocked: [string, string][] = [
    ['GET', 'checkout/confirm'],
    ['GET', 'checkout/confirm&language=en-gb'],
    ['POST', 'checkout/confirm'],
    ['POST', 'checkout/payment_method/save'],
    ['POST', 'checkout/payment_method.save&language=en-gb'],
    ['POST', 'checkout/payment_method|save'],
    ['POST', 'checkout/payment_method%7Csave'],
    ['GET', 'extension/payment/cod/confirm'],
    ['GET', 'extension/opencart/payment/cod.confirm&language=en-gb'],
    ['GET', 'extension/opencart/payment/cod%7Cconfirm'],
    ['POST', 'extension/some_maker/payment/viva.confirm'],
    ['GET', 'extension%2Fpayment%2Fcod%2Fconfirm'],
    ['POST', 'extension/payment/authorizenet_aim/send'],
  ];
  for (const [method, route] of blocked) assert.match(orderRequestReason(method, shop + route) ?? '', /OpenCart/, `${method} ${route}`);
  const free: [string, string][] = [
    ['GET', 'checkout/confirm.confirm&language=en-gb'], // the totals of OpenCart 4
    ['GET', 'checkout/payment_method'],
    ['GET', 'checkout/payment_method.getMethods'],
    ['POST', 'checkout/shipping_method.save'],
    ['POST', 'checkout/guest/save'],
    ['POST', 'checkout/cart.add'],
    ['GET', 'checkout/checkout'],
    ['GET', 'information/information&information_id=5'],
  ];
  for (const [method, route] of free) assert.equal(orderRequestReason(method, shop + route), undefined, `${method} ${route}`);
  // GET stays free for the other platforms.
  assert.equal(orderRequestReason('GET', 'https://s.example/?wc-ajax=checkout'), undefined);
});

test('methodSeparator tells the versions apart by the page itself', () => {
  const page = (v: m.Version) => m.page({ v, base: 'https://s.example', title: 'x' }, m.product(v, { id: 40, name: 'iPhone' }));
  assert.equal(methodSeparator(page(3)), '/');
  assert.equal(methodSeparator(page(4)), '.');
  assert.equal(methodSeparator("url: 'index.php?route=checkout/cart|add'"), '|');
  assert.equal(methodSeparator('<link href="catalog/view/theme/journal3/stylesheet/style.css">'), '/');
  assert.equal(methodSeparator('<link href="catalog/view/stylesheet/stylesheet.css">'), '.');
});

test('readAddAnswer goes by the keys, because the texts are translated', () => {
  assert.deepEqual(readAddAnswer('{"success":"Success: You have added <a href=\\"x\\">iPhone</a>","total":"1 item(s)"}'), { added: true });
  assert.deepEqual(readAddAnswer('{"error":{"option":{"218":"Radio required!","223":"Checkbox required!"}},"redirect":"x"}'), { added: false, refused: 'Radio required! Checkbox required!', choice: true });
  assert.deepEqual(readAddAnswer('{"error":{"option_218":"Radio required!"},"redirect":"x"}'), { added: false, refused: 'Radio required!', choice: true });
  assert.deepEqual(readAddAnswer('{"error":{"warning":"<b>Not</b> found"}}'), { added: false, refused: 'Not found', choice: false });
  for (const body of ['', '<html>', '[]', 'null', '{}']) assert.deepEqual(readAddAnswer(body), { added: false }, body);
});

test('readCartPage finds the lines and the mark for "not in stock" in both versions', () => {
  for (const v of [3, 4] as const) {
    const line = { key: 13, id: 49, name: 'Samsung Galaxy Tab', missing: true };
    assert.deepEqual(readCartPage(m.cart(v, [line])), { keys: ['13'], missing: true });
    assert.deepEqual(readCartPage(m.cart(v, [{ ...line, missing: false }, { ...line, key: 14, missing: false }])), { keys: ['13', '14'], missing: false });
    assert.deepEqual(readCartPage(m.cart(v, [])), { keys: [], missing: false });
  }
});

test('productKey, errorTexts and readPaymentMethods', () => {
  assert.equal(productKey('https://s.example/index.php?route=product/product&path=20&product_id=42'), '42');
  assert.equal(productKey('https://s.example/desktops/iphone/'), 'iphone');
  assert.equal(productKey('https://s.example/desktops/macbook-50%-off'), 'macbook-50%-off');
  assert.equal(productKey('https://s.example/%F4%F3%E1/'), '%F4%F3%E1', 'an old Greek encoding');
  assert.equal(errorTexts({ firstname: 'First Name!', custom_field: { 1: 'Tax number <b>required</b>!' } }), 'First Name! Tax number required!');
  assert.equal(errorTexts('No Shipping options'), 'No Shipping options');
  assert.equal(errorTexts([]), '');
  assert.deepEqual(readPaymentMethods({ payment_methods: { cod: { name: 'Cash', option: { cod: { code: 'cod.cod', name: 'Cash On Delivery' } } }, old: { name: 'Old', error: 'no', option: { x: { code: 'x', name: 'x' } } } } }), [{ id: 'cod.cod', label: 'Cash On Delivery' }]);
  assert.deepEqual(readPaymentMethods({ error: 'No Payment options are available.' }), []);
  assert.deepEqual(readPaymentMethods(undefined), []);
});

test("OpenCart 4's error page and its missing database are errors, although they answer HTTP 200", () => {
  assert.equal(errorPageLabel('Internal Server Error! There has been a problem loading the page', '500 - INTERNAL ERROR'), 'Internal server error');
  assert.equal(errorPageLabel(m.NO_DATABASE.replace(/<[^>]+>/g, '')), 'Database connection error');
  assert.equal(errorPageLabel('Error: Class "Foo" not found File: /shop/system/engine/loader.php Line: 12 Backtrace: 0 File: x'), 'PHP fatal error');
  assert.equal(errorPageLabel('Our phones. Error: none. '.repeat(100)), undefined);
});

test('detection: the paths of its files and its cookie name OpenCart, a mention does not', () => {
  const page = (v: m.Version) => m.page({ v, base: 'https://s.example', title: 'x' }, m.maintenance);
  assert.equal(detectFromHtml(page(3)).platform, 'opencart');
  assert.equal(detectFromHtml(page(4)).platform, 'opencart');
  assert.equal(detectFromHtml('<a href="https://s.example/en-gb?route=common/home">Home</a>').platform, 'opencart');
  assert.equal(detectFromHtml('<html></html>', new Headers({ 'set-cookie': 'OCSESSID=0a1b2c; path=/' })).platform, 'opencart');
  const picture = '<img src="/blog/wp-content/uploads/2026/11/post.jpg">';
  for (const v of [3, 4] as const) assert.equal(detectFromHtml(page(v) + picture).platform, 'opencart', 'a shop that shows its WordPress blog');
  const blog = '<link rel="stylesheet" href="/wp-content/themes/x/style.css"><script src="/wp-includes/js/jquery.js"></script>';
  assert.equal(detectFromHtml(`${blog}<img src="/shop/catalog/view/theme/default/image/sale.jpg"><script src="/shop/catalog/view/javascript/common.js"></script>`).platform, 'wordpress', 'a blog that shows its shop');
  assert.equal(detectFromHtml(page(3) + blog, new Headers({ 'set-cookie': 'OCSESSID=0a1b2c; path=/' })).platform, 'opencart', 'its own cookie decides');
  assert.equal(detectFromHtml('<p>We build OpenCart shops; edit catalog/view/theme/default to change the look</p>').platform, 'unknown');
  assert.deepEqual(suggestJourneys('opencart').map((j) => j.preset), ['website', 'opencart']);
});

test('hints speak of OpenCart to OpenCart shops', () => {
  const run = (text: string): RunResult => ({ status: 'failed', failedStage: 'Website', stages: [{ name: 'Website', status: 'failed', durationMs: 1, steps: [], error: text }], info: { platform: 'OpenCart' }, hints: [] }) as unknown as RunResult;
  for (const text of ['The shop is in maintenance mode, so', 'Page shows an error: Internal server error', 'Page shows an error: PHP fatal error', 'the cart session was lost', 'No product is in stock', 'opens without the checkout form', 'offers no way of delivery', 'no payment method to choose', 'requires customers to log in before checkout']) {
    for (const lang of ['en', 'el', 'es'] as const) {
      const hints = diagnose(run(text), lang);
      assert.equal(hints.length, 1, text);
      assert.doesNotMatch(JSON.stringify(hints), /WordPress|WooCommerce|PrestaShop|plugin/i, `${lang}: ${text}`);
      assert.match(hints[0]!.detail, /System ›|Extensions ›|OCSESSID/, `${lang}: ${text}`);
    }
  }
});

test('the kind of error page is said in the language of the reader', () => {
  const labels = [...FATAL_PAGE_TEXT.map((f) => f.label), 'PHP fatal error', 'WordPress error page'];
  for (const label of new Set(labels)) {
    for (const lang of ['el', 'es'] as const) assert.doesNotMatch(localizeError(`Page shows an error: ${label}`, lang), new RegExp(label), `${lang}: ${label}`);
  }
  assert.equal(localizeError('Page shows an error: Internal server error', 'el'), 'Η σελίδα εμφανίζει σφάλμα: εσωτερικό σφάλμα του διακομιστή');
});

test('OpenCart: a checkout asks for an account when it has its form without the choice "guest"', () => {
  const four = (choice: string) => `<div id="checkout-checkout"><form id="form-register">${choice}<input name="email"></form></div>`;
  assert.equal(asksForAccount(four('')), true);
  assert.equal(asksForAccount(four('<input type="radio" name="account" value="0" id="input-guest"/>')), false);
  const three = (value: string) => `<input type="radio" name="account" value="${value}" />`;
  assert.equal(asksForAccount(three('register')), true);
  assert.equal(asksForAccount(three('register') + three('guest')), false);
  // Nothing that can be read says nothing.
  for (const html of ['', '<div id="checkout-checkout"></div>']) assert.equal(asksForAccount(html), false);
});
