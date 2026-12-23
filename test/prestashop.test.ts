import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { detectFromHtml, suggestJourneys } from '../src/detect.js';
import { diagnose } from '../src/diagnose.js';
import { normalizeConfig } from '../src/config.js';
import { PRESETS } from '../src/presets/index.js';
import { combinations, rankProducts, isVirtual, readAddAnswer, readProductPage, withParams, type ListedProduct } from '../src/presets/prestashop.js';
import { Opened, pageError, spreadFirst, spreadPages } from '../src/presets/common.js';
import { postcodeFor } from '../src/presets/prestashop-payment.js';
import { isDangerousTarget, orderRequestReason, type ClickTarget } from '../src/safety.js';
import type { RunResult } from '../src/types.js';
import * as m from './helpers/prestashop-markup.js';

const button = (text: string, extra: Partial<ClickTarget> = {}): ClickTarget => ({ tag: 'button', type: 'submit', role: '', texts: [text], id: '', name: '', className: 'btn btn-primary', innerId: '', submitCapable: true, ...extra });

test('safe mode: the order buttons of PrestaShop are refused in English, Greek and Spanish', () => {
  // As PrestaShop's own translations have them.
  for (const text of ['Place order', 'Order with an obligation to pay', 'Υποβολή παραγγελίας', 'Παραγγελία με υποχρέωση πληρωμής', 'Realizar pedido', 'Pedido con obligación de pago', 'Pagar ahora', 'Pagar 24,90 €']) {
    assert.ok(isDangerousTarget(button(text)), text);
  }
  // As other shops and modules write it.
  for (const text of ['Καταχώριση παραγγελίας', 'Καταχώρηση της παραγγελίας', 'Τοποθέτηση παραγγελίας', 'Παραγγελία με δέσμευση πληρωμής', 'Επιβεβαίωση και πληρωμή', 'Καταχωρίστε την παραγγελία', 'Confirmar y pagar', 'Hacer pedido', 'Realizar un pedido', 'Efectuar el pedido']) {
    assert.ok(isDangerousTarget(button(text)), text);
  }
  assert.ok(isDangerousTarget(button('Pay €11.90', { type: 'button', id: 'opc-pay-button' })));
  assert.ok(isDangerousTarget(button('Weiter', { id: 'opc-pay-button' })), 'by its id in any language');
  // On the way there: these are not orders.
  for (const text of ['Continue', 'Proceed to checkout', 'Finalizar compra', 'Continuar', 'Συνέχεια', 'Add to cart', 'Añadir al carrito']) assert.equal(isDangerousTarget(button(text)), undefined, text);
  assert.ok(isDangerousTarget(button('Continue to Payment')), 'in general it may be a gateway');
  assert.equal(isDangerousTarget(button('Continue to Payment', { name: 'confirmDeliveryOption' })), undefined, 'the delivery step only opens the payment step');
});

test('safe mode: requests that place an order in PrestaShop are blocked', () => {
  const shop = 'https://s.example';
  assert.equal(orderRequestReason('POST', `${shop}/module/ps_onepagecheckout/opcsubmit`), 'PrestaShop checkout');
  assert.equal(orderRequestReason('POST', `${shop}/index.php?fc=module&module=ps_onepagecheckout&controller=opcsubmit`), 'PrestaShop checkout');
  assert.equal(orderRequestReason('POST', `${shop}/module/ps_wirepayment/validation`), 'PrestaShop payment');
  assert.equal(orderRequestReason('POST', `${shop}/index.php?fc=module&module=ps_checkout&controller=validate`), 'PrestaShop payment');
  // PrestaShop places the order for a GET as well.
  for (const path of ['/module/ps_wirepayment/validation', '/el/module/ps_cashondelivery/validation?x=1', '/index.php?fc=module&module=ps_cashondelivery&controller=validation', '/module/ps_checkout/validate', '/index.php?fc=module&module=ps_checkout&id_lang=1&controller=validate&x=1']) {
    assert.equal(orderRequestReason('GET', shop + path), 'PrestaShop payment', path);
  }
  assert.equal(orderRequestReason('GET', `${shop}/module/ps_onepagecheckout/opcsubmit`), 'PrestaShop checkout');
  // A page that only names that address is not an order.
  assert.equal(orderRequestReason('GET', `${shop}/login?back=${encodeURIComponent(`${shop}/module/ps_wirepayment/validation`)}`), undefined);
  assert.equal(orderRequestReason('GET', `${shop}/order`), undefined);
  assert.equal(orderRequestReason('GET', `${shop}/index.php?fc=module&module=ps_checkout&controller=validated`), undefined);
  assert.equal(orderRequestReason('GET', `${shop}/index.php?fc=module&module=ps_checkout&x=1#&controller=validate`), undefined);
  assert.equal(orderRequestReason('POST', `${shop}/cart`, 'id_product=6&add=1&action=update'), undefined);
  assert.equal(orderRequestReason('POST', `${shop}/order`, 'confirmDeliveryOption=1'), undefined);
});

test('readProductPage looks at the button of the product, not at those of related ones', () => {
  const related = m.miniature({ id: 7, name: 'Mug', url: '/7-mug.html', buyable: true });
  const page = (enabled: boolean, extra = {}) => related + m.product({ id: 1, name: 'T', variants: m.variants('1'), addToCart: m.addToCartPart(enabled), details: { availability: 'in_stock', ...extra } });
  assert.equal(readProductPage(page(true)).button, 'enabled');
  const soldOut = readProductPage(page(false));
  assert.equal(soldOut.button, 'disabled');
  assert.deepEqual(soldOut.groups, { 'group[1]': ['1', '2', '3'], 'group[2]': ['8', '11'] });
  assert.equal(soldOut.personalised, false);
  assert.equal(readProductPage(page(false, { customizable: 2 })).personalised, true);
  assert.equal(readProductPage(page(false, { customizable: 2, availability: 'unavailable' })).personalised, false, 'sold out as well');
  const classic = readProductPage(m.CLASSIC_PRODUCT);
  assert.equal(classic.button, 'disabled');
  assert.deepEqual(classic.groups, { 'group[1]': ['1', '2'], 'group[2]': ['8'] });
  assert.equal(readProductPage('<h1>Shoes</h1>').button, 'none');
  // Words that contain "disabled", or a label that says it, do not disable a button.
  assert.equal(readProductPage('<button class="is-disabled" aria-disabled="false" title="not disabled now" data-button-action="add-to-cart">').button, 'enabled');
});

test('rankProducts prefers a simple product with a price, and one above the minimum order amount', () => {
  const p = (name: string, price: number, buyable = true, options = false): ListedProduct => ({ name, url: `https://s.example/${name}.html${options ? '#/1-size-s' : ''}`, price_amount: price, add_to_cart_url: buyable ? 'x' : null });
  assert.equal(rankProducts([p('sold', 5, false), p('free', 0), p('shirt', 20, true, true), p('mug', 10)])[0]!.name, 'mug');
  assert.equal(rankProducts([p('free', 0), p('shirt', 20, true, true)])[0]!.name, 'shirt');
  assert.deepEqual(rankProducts([p('sold', 5, false)]), []);
  assert.equal(rankProducts([p('mug', 10), p('chair', 90), p('table', 300)], 100)[0]!.name, 'table');
  assert.equal(rankProducts([p('mug', 10), p('chair', 90)], 100)[0]!.name, 'chair', 'the dearest there is');
});

test('isVirtual reads what PrestaShop says about the product of the page', () => {
  const page = (value: unknown) => m.product({ id: 12, name: 'T', addToCart: m.addToCartPart(true), details: { is_virtual: value, availability: 'in_stock' } });
  assert.equal(isVirtual(page('1')), true);
  assert.equal(isVirtual(page(1)), true);
  assert.equal(isVirtual(page('0')), false);
  // The parts of a pack come after the pack itself.
  assert.equal(isVirtual(page('0') + page('1')), false);
  assert.equal(isVirtual('<h1>No details in this theme</h1>'), false);
});

test('combinations, spreadPages, withParams and postcodeFor', () => {
  assert.deepEqual(combinations({ a: ['1', '2'], b: ['3'] }, 10), { list: [{ a: '1', b: '3' }, { a: '2', b: '3' }], complete: true });
  const many = combinations({ a: Array.from({ length: 30 }, (_, i) => String(i)), b: ['x', 'y'] }, 24);
  assert.equal(many.list.length, 24);
  assert.equal(many.complete, false);
  assert.deepEqual(spreadPages(3, 4), [1, 2, 3]);
  assert.deepEqual(spreadPages(100, 4), [1, 34, 67, 100]);
  assert.equal(withParams('https://s.gr/index.php?controller=cart', { action: 'show' }), 'https://s.gr/index.php?controller=cart&action=show');
  assert.equal(postcodeFor('NNNNN'), '11111');
  assert.equal(postcodeFor('C-NNNN', 'CY'), 'CY-1111');
  assert.equal(postcodeFor('LN NLL'), 'A1 1AA');
  assert.equal(postcodeFor(undefined), '11111');
});

test('readAddAnswer: a refusal comes with HTTP 200', () => {
  assert.deepEqual(readAddAnswer('{"success":true,"id_product":6,"errors":""}'), { added: true });
  assert.deepEqual(readAddAnswer('{"hasError":true,"errors":["This product is <b>no longer</b> available."],"quantity":0}'), { added: false, refused: 'This product is no longer available.' });
  assert.deepEqual(readAddAnswer('<html>'), { added: false });
});

test('detection: the script, the maintenance page and the cookie name PrestaShop', () => {
  assert.equal(detectFromHtml('<script>var prestashop = {"cart":{}};</script>').platform, 'prestashop');
  assert.equal(detectFromHtml(m.MAINTENANCE.hummingbird).platform, 'prestashop');
  assert.equal(detectFromHtml(m.MAINTENANCE.classic).platform, 'prestashop');
  assert.equal(detectFromHtml('<html></html>', new Headers({ 'set-cookie': 'PrestaShop-2067424c4ad42c31bdc0a00719d6d487=x; path=/' })).platform, 'prestashop');
  assert.equal(detectFromHtml('<p>We build PrestaShop stores</p>').platform, 'unknown');
  const picture = '<img src="/blog/wp-content/uploads/2026/11/post.jpg">';
  const found = detectFromHtml(m.page({ id: 'index', title: 'S', data: { cart: {} } }, picture));
  assert.equal(found.platform, 'prestashop', 'a shop that shows its WordPress blog');
  assert.deepEqual(found.signals, ['PrestaShop']);
  const blog = '<link rel="stylesheet" href="/wp-content/themes/x/style.css"><script src="/wp-includes/js/jquery.js"></script>';
  assert.equal(detectFromHtml(`${blog}<img src="/shop/modules/ps_banner/img/sale.jpg"><pre>var prestashop = {}</pre>`).platform, 'wordpress', 'a blog that shows its shop');
  assert.deepEqual(suggestJourneys('prestashop').map((j) => j.preset), ['website', 'prestashop']);
});

test('with createGuest the journey runs once a day and is not retried', () => {
  const build = (options: Record<string, unknown>) => PRESETS.prestashop!(options, { name: 'S', url: 'https://s.example', lang: 'en' });
  assert.equal(build({}).defaultInterval, undefined);
  assert.equal(build({ createGuest: true }).defaultInterval, '24h');
  assert.equal(build({ createGuest: true }).defaultRetries, 0);
  assert.equal(build({ createGuest: true, payment: false }).defaultInterval, undefined);
});

test('hints speak of PrestaShop to PrestaShop shops, and of WordPress to the others', () => {
  const run = (platform?: string): RunResult =>
    ({ status: 'failed', failedStage: 'Website', stages: [{ name: 'Website', status: 'failed', durationMs: 1, steps: [], error: 'Stuck in WordPress maintenance mode' }], info: platform ? { platform } : {}, hints: [] }) as unknown as RunResult;
  for (const lang of ['en', 'el', 'es'] as const) {
    assert.match(diagnose(run(), lang)[0]!.detail, /WordPress/, lang);
    const own = diagnose(run('PrestaShop'), lang)[0]!;
    assert.match(own.detail, /PrestaShop/, lang);
    assert.doesNotMatch(own.detail, /WordPress/, lang);
  }
});

test('validate says which payment options do nothing the way they are written', () => {
  const warnings = (preset: string, options: Record<string, unknown>) =>
    normalizeConfig({ sites: [{ name: 'S', url: 'https://s.example', journeys: [{ preset, options }] }] }).warnings!.map((w) => w.replace('sites[0].journeys[0].options.', ''));
  assert.deepEqual(warnings('prestashop', { expectPayments: ['Viva'], guest: { email: 'a@b.gr' } }), [
    'expectPayments: has no effect without createGuest: true, so these payment methods are not watched',
    'guest: has no effect without createGuest: true',
  ]);
  // The "yes" under a wrong name is one slip and one warning: the options that wait for it are not named as well.
  const waiting = { expectPayments: ['Viva'], guest: { email: 'a@b.gr' } };
  assert.deepEqual(warnings('opencart', { createGuest: true, ...waiting }), ['createGuest: ignored, there is no such setting here (did you mean "fillCheckout"?)']);
  assert.deepEqual(warnings('prestashop', { fillCheckout: true, ...waiting }), ['fillCheckout: ignored, there is no such setting here (did you mean "createGuest"?)']);
  assert.deepEqual(warnings('prestashop', { createguest: true, ...waiting }), ['createguest: ignored, there is no such setting here (did you mean "createGuest"?)']);
  // Two slips stay two: the right name alone would not make the payment methods watched.
  for (const slip of [{ fillCheckout: false }, { fillCheckout: true, payment: false }, { productURL: '/x' }]) {
    assert.deepEqual(warnings('prestashop', { ...slip, ...waiting }).map((w) => w.replace(/ .*/, '')), ['expectPayments:', 'guest:', `${Object.keys(slip)[0]}:`]);
  }
  // Said, because the owner may believe that an account is part of the check.
  assert.deepEqual(warnings('opencart', { fillCheckout: true, guest: { account: '1', password: 'x', confirm: 'x', 'custom_field[account][1]': 'Receipt', city: 'Αθήνα' } }), [
    'guest: account, password, confirm would create an account, and JourneyGuard never does that, so it is ignored',
  ]);
  assert.match(warnings('prestashop', { createGuest: true, guest: { password: 'x' } })[0]!, /guest: password would create an account/);
  assert.match(warnings('opencart', { fillCheckout: true, payment: false, expectPayments: ['Viva'] })[0]!, /has no effect while payment is false/);
  assert.deepEqual(warnings('prestashop', { fillCheckout: true }), ['fillCheckout: ignored, there is no such setting here (did you mean "createGuest"?)']);
  // A slip is named once, by the list of unknown settings.
  assert.deepEqual(warnings('prestashop', { productURL: '/x' }), ['productURL: ignored, there is no such setting here (did you mean "productUrl"?)']);
  for (const preset of ['prestashop', 'opencart']) assert.match(warnings(preset, { paymentMemory: false }).join('|'), /^paymentMemory: ignored, [^|]*$/, 'the memory is for woocommerce only');
  assert.deepEqual(warnings('prestashop', { createGuest: true, expectPayments: ['Viva'], guest: { city: 'Αθήνα' }, categoryPath: '/3-clothes' }), []);
  assert.deepEqual(warnings('opencart', { fillCheckout: true, expectPayments: ['Viva'], productUrl: '/x', cartPath: '/c', checkoutPath: '/d' }), []);
  assert.deepEqual(warnings('woocommerce', { expectPayments: ['Viva'] }), []);
});

test('the examples load without a warning, also with their optional parts switched on', async () => {
  const load = (text: string) => normalizeConfig(parse(text));
  const asWritten = await Promise.all(['prestashop', 'opencart'].map((name) => readFile(`examples/${name}.yml`, 'utf8')));
  for (const text of asWritten) assert.deepEqual(load(text).warnings, []);
  // What is switched on: every commented line that is YAML, not the sentences between them.
  const [presta, opencart] = asWritten.map((text) => load(text.replace(/^( +)# (?=( *)(- preset: \w+$|[a-z]\w*:( |$)))/gm, '$1')));
  assert.deepEqual([presta!.warnings, opencart!.warnings], [[], []]);
  assert.deepEqual(presta!.sites[0]!.journeys.map((j) => [j.preset, j.options?.createGuest]), [['website', undefined], ['prestashop', undefined], ['prestashop', true]]);
  assert.equal(opencart!.sites[0]!.journeys[1]!.options!.fillCheckout, true);
});

test('a page that does not open is told from one that keeps the monitor out', () => {
  const url = 'https://s.example/1-mug.html';
  for (const status of [404, 410, 500, 503]) assert.equal(pageError(status, url, ''), `HTTP ${status} on ${url}`);
  for (const status of [401, 403, 429]) assert.equal(pageError(status, url, ''), undefined);
  assert.equal(pageError(200, url, m.page({ id: 'product', title: 'Mug' }, '<h1>Mug</h1><p>How we fixed a fatal error</p>')), undefined);
  assert.equal(pageError(200, url, '<!doctype html><html><head><title>Mug</title></head><body><br />\n<b>Fatal error</b>:  Uncaught Error in /var/www/x.php:12'), 'Page shows an error: PHP fatal error');
  assert.equal(pageError(200, url, '<html><head><title>500 - INTERNAL ERROR</title></head><body><h5>Internal Server Error!</h5></body></html>'), 'Page shows an error: Internal server error');
});

test('"every page is broken" takes five of them, or all there are, and not one that opens or keeps the monitor out', () => {
  const opened = (...statuses: number[]) => {
    const pages = new Opened();
    statuses.forEach((status, i) => pages.note(`/${i}`, status, pageError(status, `/${i}`, '<!doctype html><title>Mug</title><body>Mug')));
    return pages;
  };
  assert.equal(opened().allBroken(0), false);
  assert.equal(opened(404, 404).allBroken(2), true);
  assert.equal(opened(404, 404).allBroken(3), false);
  assert.equal(opened(500, 500, 500, 500, 500).allBroken(300), true);
  assert.equal(opened(500, 500, 500, 500, 500, 200).allBroken(300), false);
  assert.equal(opened(500, 500, 500, 500, 500, 403).allBroken(300), false);
  // An empty answer and one bare sentence are no pages. A firewall's are left alone.
  assert.equal(pageError(200, '/a', '\n'), 'The page is empty (HTTP 200 on /a)');
  assert.equal(pageError(200, '/a', '<html><body></body></html>'), 'The page is empty (HTTP 200 on /a)');
  assert.equal(pageError(200, '/a', 'Site error: no <b>loader</b>.'), 'The page shows nothing but "Site error: no loader." (HTTP 200 on /a)');
  for (const text of ['Access denied', 'Your request was blocked.', '<script>challenge()</script>', '<html><body><p>Mug</p></body></html>']) assert.equal(pageError(200, '/a', text), undefined, text);
  // After one that is broken, the next ones come from all over the list, and none is lost.
  assert.deepEqual(spreadFirst([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), [1, 4, 7, 10, 2, 3, 5, 6, 8, 9]);
  assert.deepEqual(spreadFirst([1, 2]), [1, 2]);
});
