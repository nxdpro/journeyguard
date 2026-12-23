import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { loginStop } from '../src/alerts/index.js';
import { detect } from '../src/detect.js';
import { localizeError } from '../src/i18n.js';
import type { RunResult } from '../src/types.js';
import { stageReason, stageStatus } from './helpers/demo.js';
import { check, shop, usePrestaShop, type ShopMode } from './helpers/prestashop-shop.js';

usePrestaShop();

const NOTHING = { guests: 0, addresses: 0, orders: 0 };
const HEALTHY = { Website: 'passed', Products: 'passed', 'Add to cart': 'passed', Checkout: 'passed', Payment: 'not_tested', 'Place order': 'not_tested' };
const why = (run: RunResult) => JSON.stringify(run.stages, null, 2);
const error = (run: RunResult) => run.stages.find((s) => s.status === 'failed')?.error ?? '';

describe('PrestaShop preset: healthy shops', () => {
  const healthy: [string, ShopMode, Record<string, unknown>][] = [
    ['no friendly addresses', 'plain', {}],
    ['checkout in steps', 'none', {}],
    ['one-page checkout', 'one-page', {}],
    ['Greek addresses (/καλάθι, /παραγγελία)', 'greek', {}],
    ['an account with a password is created in the checkout', 'password-needed', {}],
    ['a pinned product', 'none', { productUrl: '/6-mug-the-best-is-yet-to-come.html' }],
    ['one product page that opens among those that crash', 'one-opens', {}],
    ['one product page that dies', 'one-dies', {}],
    ['one product page that never answers', 'one-hangs', {}],
    ['one product page that a rule of the server forbids', 'one-forbidden', {}],
    ['a theme without a closing html tag on any page', 'no-end-tag', {}],
    ['own cart and checkout addresses', 'none', { cartPath: '/cart?action=show', checkoutPath: '/order' }],
  ];
  for (const [what, mode, options] of healthy) {
    test(`${what}: passes and stores nothing in the shop`, async () => {
      const run = await check(mode, options);
      assert.equal(run.status, 'passed', why(run));
      assert.deepEqual(stageStatus(run), HEALTHY);
      assert.equal(run.info.cartItems, 1);
      assert.match(stageReason(run, 'Payment'), /creates nothing in your shop unless you ask for it/);
      assert.deepEqual(shop.stored(), NOTHING);
    });
  }

  test('a sold-out preselected combination is not a sold-out product', async () => {
    const pinned = await check('none', { productUrl: '/1-1-hummingbird-printed-t-shirt.html' });
    assert.equal(pinned.status, 'passed', why(pinned));
    assert.equal(pinned.info.variationSelected, true);
    // The list offers nothing to buy, because it only knows the preselected combinations.
    const found = await check('only-options');
    assert.equal(found.status, 'passed', why(found));
    assert.match(String(found.info.productUrl), /1-3-hummingbird-printed-t-shirt/);
  });

  test('the root category has only the featured products and they are sold out: another category has one', async () => {
    const run = await check('featured-only');
    assert.equal(run.status, 'passed', why(run));
    assert.equal(run.info.product, 'Hummingbird printed t-shirt');
  });

  test('a product that is delivered is preferred to a download, and a shop with downloads only passes too', async () => {
    const mixed = await check('download-first');
    assert.equal(mixed.status, 'passed', why(mixed));
    assert.equal(mixed.info.product, 'Hummingbird printed t-shirt');
    const only = await check('only-downloads');
    assert.equal(only.status, 'passed', why(only));
    assert.equal(only.info.product, 'Mountain fox - Vector graphics');
  });

  test('that holds for a product whose button the list does not show, and behind many downloads', async () => {
    for (const mode of ['download-and-clothes', 'many-downloads'] as const) {
      const run = await check(mode, { createGuest: true, expectPayments: ['ps_cashondelivery'] });
      assert.equal(run.status, 'passed', mode + why(run));
      assert.equal(run.info.product, 'Hummingbird printed t-shirt');
    }
  });

  test('without a product list the homepage is used', async () => {
    const run = await check('no-list');
    assert.equal(run.status, 'passed', why(run));
  });
});

describe('PrestaShop preset: each fault is caught where it is, with a hint', () => {
  const faults: [ShopMode, string, RegExp, string][] = [
    ['maintenance', 'Website', /maintenance mode/, 'maintenance'],
    ['maintenance-classic', 'Website', /maintenance mode/, 'maintenance'],
    ['catalog', 'Products', /catalog mode/, 'catalog-mode'],
    ['sold-out', 'Products', /No product is in stock/, 'out-of-stock'],
    // Every category was looked at.
    ['featured-only-sold-out', 'Products', /No product is in stock/, 'out-of-stock'],
    ['product-crash', 'Products', /HTTP 500 on http:\S+\/6-mug-the-best-is-yet-to-come\.html$/, 'server-error'],
    ['product-gone', 'Products', /HTTP 404 on http:\S+\/6-mug-the-best-is-yet-to-come\.html$/, 'not-found'],
    ['product-blank', 'Products', /^The page is empty \(HTTP 200 on http:\S+\/6-mug-the-best-is-yet-to-come\.html\)$/, 'server-error'],
    ['product-text', 'Products', /^The page shows nothing but "Site error: the ionCube .*" \(HTTP 200 on/, 'server-error'],
    ['suspended', 'Website', /^Page shows an error: Hosting account suspended$/, 'host-page'],
    // All products are switched off, also the one a customer could have a text printed on.
    ['not-for-sale', 'Products', /No product is in stock/, 'out-of-stock'],
    ['product-dies', 'Products', /net::ERR_EMPTY_RESPONSE/, 'unreachable'],
    ['all-loop', 'Products', /ERR_TOO_MANY_REDIRECTS\): http:\S+/, 'redirect-loop'],
    ['all-home', 'Products', /^The product page has no add-to-cart button$/, 'add-to-cart'],
    // The homepage shows no product, and the whole menu leads back to it.
    ['all-home-bare', 'Products', /^The homepage opens in place of http:\S+\/3-clothes$/, 'home-instead'],
    ['no-rewrite', 'Products', /HTTP 404 on http:\S+\/1-1-hummingbird-printed-t-shirt\.html$/, 'permalinks'],
    // The homepage has no product, and the menu leads nowhere.
    ['categories-gone', 'Products', /HTTP 404 on http:\S+\/3-clothes$/, 'permalinks'],
    ['add-refused', 'Add to cart', /refused .*no longer available/, 'add-to-cart'],
    ['add-crash', 'Add to cart', /add-to-cart request failed \(HTTP 500\)/, 'add-to-cart'],
    ['script-gone', 'Add to cart', /cart is still empty/, 'add-to-cart'],
    ['cart-lost', 'Add to cart', /cart session was lost/, 'cart-session'],
    ['checkout-lost', 'Checkout', /cart session was lost/, 'cart-session'],
    ['checkout-crash', 'Checkout', /HTTP 500 on/, 'server-error'],
    ['checkout-no-form', 'Checkout', /without the checkout form/, 'checkout-form-missing'],
    ['checkout-cut', 'Checkout', /cut off/, 'checkout-cut-off'],
    ['checkout-short', 'Checkout', /cut off/, 'checkout-cut-off'],
    ['one-page-short', 'Checkout', /cut off/, 'checkout-cut-off'],
    ['refused-back-to-cart', 'Checkout', /back to the cart: "The item Mug/, ''],
    ['login-cut', 'Checkout', /cut off/, 'checkout-cut-off'],
    ['login-crash', 'Checkout', /HTTP 500 on/, 'server-error'],
    ['login-no-redirect', 'Checkout', /Expected the checkout, but landed on/, ''],
  ];
  for (const [mode, stage, message, hint] of faults) {
    test(`${mode} fails at ${stage}`, async () => {
      const run = await check(mode);
      assert.equal(run.status, 'failed', why(run));
      assert.equal(run.failedStage, stage);
      assert.match(error(run), message);
      assert.equal(run.info.loginRequired, undefined);
      if (hint) assert.ok(run.hints.some((h) => h.id === hint), JSON.stringify(run.hints));
      // PrestaShop has no wp-config, no ".maintenance" file and no WooCommerce menu.
      assert.doesNotMatch(JSON.stringify(run.hints), /WordPress|WooCommerce/);
      for (const lang of ['el', 'es'] as const) assert.notEqual(localizeError(error(run), lang), error(run), `${lang}: ${error(run)}`);
      assert.deepEqual(shop.stored(), NOTHING);
    });
  }

  test('a pinned product that is sold out or gone is named as such', async () => {
    assert.match(error(await check('sold-out', { productUrl: '/6-mug-the-best-is-yet-to-come.html' })), /set in productUrl is sold out/);
    assert.match(error(await check('none', { productUrl: '/2-home' })), /does not open a product page/);
  });
});

describe('PrestaShop preset: not sure means "not tested"', () => {
  const unsure: [ShopMode, string, RegExp, string][] = [
    ['prices-hidden', 'Products', /prices only to customers who are logged in/, 'prices-hidden'],
    ['personalised', 'Products', /has to be personalised/, ''],
    ['empty-shop', 'Products', /^No list of this shop shows a product/, 'no-products'],
    ['many-sold-out-options', 'Products', /None of the 20 products/, ''],
    // Five pages, of which four are read.
    ['long-list', 'Products', /None of the 10 products .* there may be others/, ''],
    // Nobody knows which other categories there are.
    ['no-sitemap', 'Products', /None of the 2 products .* there may be others/, ''],
    ['only-the-monitor', 'Products', /None of the 2 products/, ''],
    ['products-refused', 'Products', /Rate limiting blocked the monitor/, 'bot-protection'],
    ['lists-refused', 'Products', /Rate limiting blocked the monitor/, 'bot-protection'],
    ['add-limited', 'Add to cart', /Rate limiting blocked the monitor/, 'bot-protection'],
    // One open category without products, the others are for customers who are logged in.
    ['members-only', 'Products', /could not find a product/, ''],
    // The products are in a category that was not opened.
    ['mostly-empty', 'Products', /could not find a product/, ''],
    // No list, only an old link on the homepage, and a menu that works.
    ['old-link', 'Products', /could not find a product/, ''],
    ['login-no-end-tag', 'Checkout', /requires customers to log in before checkout/, 'login-required'],
    ['own-continue', 'Checkout', /no button to go on that JourneyGuard knows/, ''],
    ['old-version', 'Products', /1\.6 or older/, ''],
    ['minimum', 'Checkout', /minimum order amount/, ''],
    ['unknown-checkout', 'Checkout', /form JourneyGuard does not know/, ''],
    ['login', 'Checkout', /requires customers to log in before checkout/, 'login-required'],
  ];
  for (const [mode, stage, reason, hint] of unsure) {
    test(`${mode} stops at ${stage} in one attempt, without a failure`, async () => {
      const run = await check(mode, {}, { retries: 1 });
      assert.equal(run.status, 'warning', why(run));
      assert.equal(run.failedStage, undefined);
      assert.equal(run.inconclusive, true);
      assert.equal(run.attempts, 1);
      assert.equal(run.stages.find((s) => s.status === 'not_tested')!.name, stage);
      assert.match(stageReason(run, stage), reason);
      if (hint) assert.ok(run.hints.some((h) => h.id === hint), JSON.stringify(run.hints));
      for (const lang of ['el', 'es'] as const) assert.notEqual(localizeError(stageReason(run, stage), lang), stageReason(run, stage), lang);
      // Only the checkout's login counts for the alert rules about shops that require one.
      assert.equal(loginStop(run), mode.startsWith('login') ? 'Checkout' : undefined);
      assert.deepEqual(shop.stored(), NOTHING);
    });
  }
});

describe('PrestaShop preset with createGuest: true', () => {
  for (const mode of ['none', 'one-page', 'greek'] as const) {
    test(`${mode}: reads the payment methods, stores one guest and never orders`, async () => {
      const run = await check(mode, { createGuest: true, expectPayments: ['bank wire', 'ps_cashondelivery'] });
      assert.equal(run.status, 'passed', why(run));
      assert.equal(stageStatus(run).Payment, 'passed');
      assert.equal(run.info.paymentMethods, 'Pay by bank wire, Pay by Cash on Delivery');
      assert.equal(shop.stored().guests, 1);
      assert.ok(shop.stored().addresses >= 1);
      assert.equal(shop.stored().orders, 0);
    });
  }

  const faults: [ShopMode, RegExp, string][] = [
    ['no-payment', /no payment method to choose/, 'no-payment-methods'],
    ['one-page-no-payment', /no payment method to choose/, 'no-payment-methods'],
    ['no-carrier', /no way of delivery/, 'no-delivery'],
    ['address-cut', /cut off/, 'checkout-cut-off'],
    // With a download in the cart nobody would notice.
    ['download-first-no-carrier', /no way of delivery/, 'no-delivery'],
  ];
  for (const [mode, message, hint] of faults) {
    test(`${mode} fails at Payment`, async () => {
      const run = await check(mode, { createGuest: true });
      assert.equal(run.failedStage, 'Payment', why(run));
      assert.match(error(run), message);
      assert.equal(run.hints[0]!.id, hint);
    });
  }

  test('a download in front of the list does not make cash on delivery "missing"', async () => {
    const run = await check('download-first', { createGuest: true, expectPayments: ['ps_cashondelivery'] });
    assert.equal(run.status, 'passed', why(run));
    assert.equal(run.info.paymentMethods, 'Pay by bank wire, Pay by Cash on Delivery');
  });

  test('an expected method that is not offered for a download is not "missing", unless the owner chose the download', async () => {
    const options = { createGuest: true, expectPayments: ['ps_cashondelivery'] };
    const run = await check('only-downloads', options);
    assert.equal(run.status, 'warning', why(run));
    const reason = stageReason(run, 'Payment');
    assert.match(reason, /^Not offered for the product tested, .*: ps_cashondelivery \(offered: Pay by bank wire\)/);
    for (const lang of ['el', 'es'] as const) assert.match(localizeError(reason, lang), /^(?:Δεν προσφέρεται|No se ofrece).*ps_cashondelivery \(/);
    const pinned = await check('only-downloads', { ...options, productUrl: '/12-mountain-fox-vector-graphics.html' });
    assert.match(error(pinned), /Expected payment method is missing: ps_cashondelivery/);
  });

  test('fields a module adds to the first step are filled from "guest"', async () => {
    for (const mode of ['invoice', 'one-page-invoice'] as const) {
      const run = await check(mode, { createGuest: true, guest: { vat_number: '123456789', document: 'Invoice', password: 'never-typed' } });
      assert.equal(run.status, 'passed', mode + why(run));
      assert.equal(shop.guest().vat_number, '123456789');
      assert.equal(shop.guest().document, '2');
    }
    const without = await check('invoice', { createGuest: true });
    assert.match(stageReason(without, 'Payment'), /does not have: vat_number, document\. Add them/);
    const account = await check('password-needed', { createGuest: true, guest: { password: 'never-typed' } });
    assert.match(stageReason(account, 'Payment'), /never creates accounts/);
    assert.deepEqual(shop.stored(), NOTHING);
  });

  test('another country: waits for its address form, however long the shop takes', async () => {
    const run = await check('slow-country', { createGuest: true, guest: { id_country: 'United States', id_state: 'New York', postcode: '10001' } });
    assert.equal(run.status, 'passed', why(run));
    assert.equal(shop.stored().addresses, 1);
  });

  test('a method that is gone is named', async () => {
    const run = await check('none', { createGuest: true, expectPayments: ['Viva'] });
    assert.match(error(run), /Expected payment method is missing: Viva/);
  });

  test('a guest the shop does not take is "not tested", and an account is never created', async () => {
    const refused = await check('guest-refused', { createGuest: true });
    assert.equal(refused.status, 'warning', why(refused));
    assert.match(stageReason(refused, 'Payment'), /did not accept the test guest: "The email is already used/);
    const account = await check('password-needed', { createGuest: true });
    assert.equal(account.status, 'warning', why(account));
    assert.match(stageReason(account, 'Payment'), /never creates accounts/);
    assert.deepEqual(shop.stored(), NOTHING);
  });

  test('payment: false wins over createGuest', async () => {
    const run = await check('none', { payment: false, createGuest: true });
    assert.match(stageReason(run, 'Payment'), /payment: false/);
    assert.deepEqual(shop.stored(), NOTHING);
  });
});

describe('PrestaShop: detection and the other presets', () => {
  test('a shop is recognised, open or in maintenance', async () => {
    for (const mode of ['none', 'maintenance', 'maintenance-classic'] as const) {
      shop.setMode(mode);
      const found = await detect(shop.url);
      assert.equal(found.platform, 'prestashop', mode);
      assert.deepEqual(found.journeys.map((j) => j.preset).slice(0, 2), ['website', 'prestashop'], mode);
    }
  });

  test('the contact page is suggested with its whole address, and never the homepage', async () => {
    for (const [mode, path] of [['none', '/contact-us'], ['plain', '/index.php?controller=contact']] as const) {
      shop.setMode(mode);
      const found = await detect(shop.url);
      assert.equal(found.contactPath, path);
      const run = await check(mode, found.journeys.find((j) => j.preset === 'contact-form')!.options, {}, 'contact-form');
      assert.equal(run.status, 'passed', why(run));
    }
  });

  test('the website preset names maintenance mode too', async () => {
    const run = await check('maintenance', { ssl: false }, {}, 'website');
    assert.equal(run.status, 'failed');
    assert.equal(run.hints[0]!.id, 'maintenance');
    assert.match(run.hints[0]!.detail, /Enable store/);
  });

  test("PrestaShop's contact form: sent is sent, and an error is an error", async () => {
    const sent = await check('none', { path: '/contact-us' }, {}, 'contact-form');
    assert.notEqual(sent.status, 'failed', why(sent));
    assert.equal(stageStatus(sent)['Submit form'], 'passed');
    const failed = await check('contact-failed', { path: '/contact-us' }, {}, 'contact-form');
    assert.equal(failed.failedStage, 'Submit form', why(failed));
    assert.ok(failed.hints.some((h) => h.id === 'mail'), JSON.stringify(failed.hints));
  });
});
