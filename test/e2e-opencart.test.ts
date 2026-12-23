import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { loginStop } from '../src/alerts/index.js';
import { detect } from '../src/detect.js';
import { localizeError } from '../src/i18n.js';
import type { RunResult } from '../src/types.js';
import { stageReason, stageStatus } from './helpers/demo.js';
import { check, runJourney, shops, useOpenCart, type ShopMode } from './helpers/opencart-shop.js';

useOpenCart();

const NOTHING = { orders: 0, accounts: 0, details: 0 };
const HEALTHY = { Website: 'passed', Products: 'passed', 'Add to cart': 'passed', Checkout: 'passed', Payment: 'not_tested', 'Place order': 'not_tested' };
const why = (run: RunResult) => JSON.stringify(run.stages, null, 2);
const error = (run: RunResult) => run.stages.find((s) => s.status === 'failed')?.error ?? '';
const pinned = (id: number) => ({ productUrl: `/index.php?route=product/product&product_id=${id}` });

for (const v of [3, 4] as const) {
  describe(`OpenCart ${v}: healthy shops`, () => {
    const healthy: [string, ShopMode, Record<string, unknown>, string][] = [
      ['the first product that is in stock and delivered', 'none', {}, 'iPhone'],
      ['"SEO URLs"', 'friendly', {}, 'iPhone'],
      ['a theme without the usual menu', 'no-menu', {}, 'iPhone'],
      ['a pinned product', 'none', pinned(40), 'iPhone'],
      ['a pinned product with a required option', 'none', pinned(30), 'Canon EOS'],
      ['only products with required options', 'only-options', {}, 'Shirt'],
      ['a theme that marks the label of a required option', 'required-label', {}, 'Canon EOS'],
      ['the same with a pinned product', 'required-label', pinned(30), 'Canon EOS'],
      ['a theme with an asterisk in the label', 'required-asterisk', pinned(30), 'Canon EOS'],
      ['seven downloads before the first product that is delivered', 'downloads-first', {}, 'iPhone'],
      ['fourteen downloads before it', 'many-downloads', {}, 'iPhone'],
      ['a printed book with a download, which needs an account, before it', 'book-with-file', {}, 'iPhone'],
      ['products with a bare % or an old encoding in their address', 'bad-address', {}, 'iPhone'],
      ['one product page that opens among those that crash', 'one-opens', {}, 'iPhone'],
      ['product pages that die before one that opens', 'one-dies', {}, 'iPhone'],
      ['a landing page of the owner, with the product pinned', 'landing', { productUrl: '/smartphone/iphone' }, 'iPhone'],
      ['a theme without a closing html tag on any page', 'no-end-tag', {}, 'iPhone'],
      ['45 brands whose products are one level deeper, beside empty categories', 'deep', {}, 'iPhone'],
      ['own cart and checkout addresses', 'none', { cartPath: '/index.php?route=checkout/cart', checkoutPath: '/index.php?route=checkout/checkout' }, 'iPhone'],
    ];
    for (const [what, mode, options, name] of healthy) {
      test(`${what}: passes and sends nothing about a person`, async () => {
        const run = await check(v, mode, options);
        assert.equal(run.status, 'passed', why(run));
        assert.deepEqual(stageStatus(run), HEALTHY);
        assert.equal(run.info.product, name);
        assert.equal(run.info.cartItems, 1);
        assert.match(stageReason(run, 'Payment'), /types nothing into your checkout unless you ask for it/);
        assert.deepEqual(shops[v].stored(), NOTHING);
        // The products that were only looked at are out of the cart again.
        assert.equal(shops[v].cartLines(), 1);
      });
    }

    test('a pinned download asks for an account: not tested, and not the login of the whole shop', async () => {
      const run = await check(v, 'none', pinned(43));
      assert.equal(run.status, 'warning', why(run));
      assert.match(stageReason(run, 'Checkout'), /not shipped/);
      assert.equal(run.info.loginRequired, undefined);
    });

    if (v === 4) {
      test('a subscription needs an account, and that is not the login of the whole shop', async () => {
        const other = await check(v, 'subscriptions');
        assert.equal(other.status, 'passed', why(other));
        assert.equal(other.info.product, 'iPhone');
        for (const options of [{}, pinned(45)]) {
          const only = await check(v, 'only-subscriptions', options);
          assert.equal(only.status, 'warning', why(only));
          const reason = stageReason(only, 'Checkout');
          assert.match(reason, /tested is a subscription/);
          assert.equal(only.info.loginRequired, undefined);
          assert.equal(only.info.subscription, undefined);
          assert.equal(loginStop(only), undefined);
          assert.deepEqual(only.hints.filter((h) => h.id === 'login-required'), []);
          for (const lang of ['el', 'es'] as const) assert.notEqual(localizeError(reason, lang), reason, lang);
        }
      });
    }

    test('with productUrl on another host than the shop itself the message says so', async () => {
      const run = await check(v, 'other-host', pinned(40));
      assert.equal(run.status, 'warning', why(run));
      assert.match(stageReason(run, 'Products'), /as the address of the site/);
      const own = await check(v, 'other-host', { productUrl: shops[v].url.replace('127.0.0.1', 'localhost') + pinned(40).productUrl });
      assert.equal(own.status, 'passed', why(own));
    });

    test('a shop that sells without stock is not sold out', async () => {
      const run = await check(v, 'sells-without-stock', pinned(49));
      assert.equal(run.status, 'passed', why(run));
    });

    test('a checkout that saves a payment method by itself creates no order, and that is no failure', async () => {
      const run = await check(v, 'saves-by-itself');
      assert.equal(run.status, 'passed', why(run));
      assert.deepEqual(shops[v].stored(), NOTHING);
    });
  });

  describe(`OpenCart ${v}: each fault is caught where it is, with a hint`, () => {
    const crashed = v === 4 ? /Page shows an error: Internal server error/ : /HTTP 500 on/;
    const faults: [ShopMode, string, RegExp, string][] = [
      ['maintenance', 'Website', /maintenance mode/, 'maintenance'],
      ['home-crash', 'Website', crashed, 'server-error'],
      ['database', 'Website', v === 4 ? /Database connection error/ : /HTTP 500 on/, v === 4 ? 'database' : 'server-error'],
      ['sold-out', 'Products', /No product is in stock/, 'out-of-stock'],
      ['no-button', 'Products', /None of the 7 product pages .* has an add-to-cart button/, 'no-buy-buttons'],
      ['product-crash', 'Products', crashed, 'server-error'],
      ['product-gone', 'Products', /HTTP 404 on http:\S+product_id=49$/, 'not-found'],
      ['product-blank', 'Products', /^The page is empty \(HTTP 200 on http:\S+product_id=49\)$/, 'server-error'],
      ['product-text', 'Products', /^The page shows nothing but "Site error: the ionCube .*" \(HTTP 200 on/, 'server-error'],
      ['product-home', 'Products', /^The product page has no add-to-cart button$/, 'add-to-cart'],
      ['suspended', 'Website', /^Page shows an error: Hosting account suspended$/, 'host-page'],
      ['product-dies', 'Products', /net::ERR_EMPTY_RESPONSE/, 'unreachable'],
      ['product-loop', 'Products', /ERR_TOO_MANY_REDIRECTS\): http:\S+product_id=49$/, 'redirect-loop'],
      ['all-loop', 'Products', /ERR_TOO_MANY_REDIRECTS\): http:\S+product_id=49$/, 'redirect-loop'],
      ['product-elsewhere', 'Products', /to another address, which does not open: http:\/\/old-shop\.invalid/, 'wrong-address'],
      ['product-forbidden', 'Products', /^HTTP 403 on http:\S+product_id=49$/, 'forbidden'],
      ['product-empty', 'Products', /^The product page has no add-to-cart button$/, 'add-to-cart'],
      ['pages-cut', 'Products', /^The product page has no add-to-cart button$/, 'add-to-cart'],
      // The same without a product on the homepage.
      ['pages-cut-bare', 'Products', /^The page opens without its content: http:\S+path=20$/, 'server-error'],
      ['old-address', 'Products', /^The shop's own address http:\/\/old-shop\.invalid does not open \(net::ERR_NAME_NOT_RESOLVED\)/, 'old-address'],
      ['query-failed', 'Website', /Database query error/, 'database-query'],
      ['no-rewrite', 'Products', /HTTP 404 on http:\S+\/smartphone\/samsung-galaxy-tab$/, 'permalinks'],
      // The slideshow links to a product by its number, and that address still opens.
      ['no-rewrite-banner', 'Products', /HTTP 404 on http:\S+\/brand-1$/, 'permalinks'],
      // The homepage has no product, and the menu leads nowhere.
      ['categories-gone', 'Products', /HTTP 404 on http:\S+\/desktops$/, 'permalinks'],
      ['add-crash', 'Add to cart', v === 4 ? /answered with its error page/ : /add-to-cart request failed \(HTTP 500\)/, 'add-to-cart'],
      ['add-refused', 'Add to cart', /refused .*could not be found/, 'add-to-cart'],
      ['script-gone', 'Add to cart', /cart is still empty/, 'add-to-cart'],
      ['cart-lost', 'Add to cart', /cart session was lost/, 'cart-session'],
      ['checkout-lost', 'Checkout', /cart session was lost/, 'cart-session'],
      ['checkout-crash', 'Checkout', crashed, 'server-error'],
      ['checkout-step', 'Checkout', /without the checkout form/, 'checkout-form-missing'],
      ['checkout-empty', 'Checkout', /without the checkout form/, 'checkout-form-missing'],
      ['checkout-cut', 'Checkout', /cut off/, 'checkout-cut-off'],
      ['checkout-short', 'Checkout', /cut off/, 'checkout-cut-off'],
      ['guest-off-cut', 'Checkout', /cut off/, 'checkout-cut-off'],
      ['guest-off-empty', 'Checkout', /without the checkout form/, 'checkout-form-missing'],
      ['login-cut', 'Checkout', /cut off/, 'checkout-cut-off'],
      ['login-no-redirect', 'Checkout', /Expected the checkout, but landed on/, ''],
    ];
    for (const [mode, stage, message, hint] of faults) {
      test(`${mode} fails at ${stage}`, async () => {
        const run = await check(v, mode);
        assert.equal(run.status, 'failed', why(run));
        assert.equal(run.failedStage, stage, why(run));
        assert.match(error(run), message);
        assert.equal(run.info.loginRequired, undefined);
        if (hint) assert.ok(run.hints.some((h) => h.id === hint), JSON.stringify(run.hints));
        assert.doesNotMatch(JSON.stringify(run.hints), /WordPress|WooCommerce|PrestaShop/);
        for (const lang of ['el', 'es'] as const) assert.notEqual(localizeError(error(run), lang), error(run), `${lang}: ${error(run)}`);
        assert.deepEqual(shops[v].stored(), NOTHING);
      });
    }

    test('a pinned product that is sold out or gone is named as such', async () => {
      assert.match(error(await check(v, 'none', pinned(49))), /set in productUrl is sold out/);
      assert.match(error(await check(v, 'none', pinned(51))), /set in productUrl is sold out/, 'no size is left');
      assert.match(error(await check(v, 'none', pinned(9999))), /HTTP 404/);
      // OpenCart 4 shows its homepage for an unknown address, with HTTP 200.
      assert.match(error(await check(v, 'none', { productUrl: '/old-phone' })), v === 4 ? /does not open a product page/ : /HTTP 404/);
    });
  });

  describe(`OpenCart ${v}: not sure means "not tested"`, () => {
    const unsure: [ShopMode, string, RegExp, string][] = [
      // Nothing in any list, and an old picture on the homepage that still links to a product.
      ['empty-shop', 'Products', /^No list of this shop shows a product/, 'no-products'],
      // The same homepage, but the lists are those of a theme nobody knows.
      ['own-theme', 'Products', /could not find a product/, ''],
      // The banner on the homepage shows a product that is sold out, and nobody can read the lists.
      ['own-theme-sold-out', 'Products', /None of the 1 products .* there may be others/, ''],
      // Nothing in any list, and a homepage that leads to a product in the owner's own words.
      ['landing', 'Products', /could not find a product/, ''],
      // Beside it, a picture with a product that is sold out.
      ['landing-old-banner', 'Products', /None of the 1 products .* there may be others/, ''],
      ['own-home', 'Products', /^No list of this shop shows a product.* set productUrl/, 'no-products'],
      // The pages are filled by a script.
      ['script-pages', 'Products', /could not find a product/, ''],
      // No list at all, only an old link on the homepage.
      ['old-banner', 'Products', /could not find a product/, ''],
      // The products are in a category that was not opened.
      ['mostly-empty', 'Products', /could not find a product/, ''],
      ['products-refused', 'Products', /Rate limiting blocked the monitor/, 'bot-protection'],
      ['add-limited', 'Add to cart', /Rate limiting blocked the monitor/, 'bot-protection'],
      ['guest-off-no-end-tag', 'Checkout', /requires customers to log in before checkout/, 'login-required'],
      ['only-the-monitor', 'Products', /could not find a product/, ''],
      ['own-continue', 'Checkout', /no button to go on that JourneyGuard knows/, ''],
      ['only-files', 'Products', /has to be personalised/, ''],
      ['many-sold-out', 'Products', /None of the 30 products/, ''],
      // Only the last of 45 has a button.
      ['late-button', 'Products', /None of the 30 products .* there may be others/, ''],
      ['own-button', 'Products', /no add-to-cart button JourneyGuard knows/, ''],
      ['minimum', 'Checkout', /minimum order amount is 200/, ''],
      ['unknown-checkout', 'Checkout', /form JourneyGuard does not know/, ''],
      ['guest-off', 'Checkout', /requires customers to log in before checkout/, 'login-required'],
      // Says nothing about what else the shop may sell to guests.
      ['only-downloads', 'Checkout', /not shipped .* asks for an account to buy it/, ''],
      ['other-host', 'Products', /own address is http:\/\/localhost:\d+, but JourneyGuard was given http:\/\/127\.0\.0\.1:\d+/, ''],
      ['login-wall', 'Checkout', /requires customers to log in before checkout/, 'login-required'],
    ];
    for (const [mode, stage, reason, hint] of unsure) {
      test(`${mode} stops at ${stage} in one attempt, without a failure`, async () => {
        const run = await check(v, mode, {}, { retries: 1 });
        assert.equal(run.status, 'warning', why(run));
        assert.equal(run.failedStage, undefined);
        assert.equal(run.inconclusive, true);
        assert.equal(run.attempts, 1);
        assert.equal(run.stages.find((s) => s.status === 'not_tested')!.name, stage);
        assert.match(stageReason(run, stage), reason);
        const login = hint === 'login-required';
        assert.equal(run.info.loginRequired, login ? true : undefined);
        if (hint) assert.ok(run.hints.some((h) => h.id === hint && (!login || /Guest Checkout/.test(h.detail))), JSON.stringify(run.hints));
        for (const lang of ['el', 'es'] as const) assert.notEqual(localizeError(stageReason(run, stage), lang), stageReason(run, stage), lang);
        assert.equal(loginStop(run), login ? 'Checkout' : undefined);
        assert.deepEqual(shops[v].stored(), NOTHING);
      });
    }
  });

  describe(`OpenCart ${v} with fillCheckout: true`, () => {
    test('reads the payment methods and creates neither an account nor an order', async () => {
      const run = await check(v, 'none', { fillCheckout: true, expectPayments: ['bank transfer', 'cod'] });
      assert.equal(run.status, 'passed', why(run));
      assert.equal(stageStatus(run).Payment, 'passed');
      assert.equal(run.info.paymentMethods, 'Bank Transfer, Cash On Delivery');
      assert.deepEqual(shops[v].stored(), { orders: 0, accounts: 0, details: 1 });
    });

    test('takes the details of the "guest" option, also a country by its name', async () => {
      const run = await check(v, 'none', { fillCheckout: true, guest: { country_id: 'Cyprus', zone_id: 'Limassol' } });
      assert.equal(run.status, 'passed', why(run));
      const unknown = await check(v, 'none', { fillCheckout: true, guest: { country_id: 'Atlantis' } });
      assert.equal(unknown.status, 'warning', why(unknown));
      assert.match(stageReason(unknown, 'Payment'), /did not accept the test guest: "country_id: Atlantis"/);
    });

    test('details that would register a customer are never filled in', async () => {
      const guest = { account: '1', password: 'secret-1234', confirm: 'secret-1234', agree: '1' };
      const run = await check(v, 'none', { fillCheckout: true, guest });
      assert.equal(run.status, 'passed', why(run));
      assert.deepEqual(shops[v].stored(), { orders: 0, accounts: 0, details: 1 });
    });

    const faults: [ShopMode, RegExp, string][] = [
      ['no-payment', /no payment method to choose/, 'no-payment-methods'],
      ['no-delivery', /no way of delivery/, 'no-delivery'],
    ];
    for (const [mode, message, hint] of faults) {
      test(`${mode} fails at Payment`, async () => {
        const run = await check(v, mode, { fillCheckout: true });
        assert.equal(run.failedStage, 'Payment', why(run));
        assert.match(error(run), message);
        assert.equal(run.hints[0]!.id, hint);
        assert.match(run.hints[0]!.detail, /Extensions ›/);
      });
    }

    test('a method that is gone is named, and a guest the shop does not take is "not tested"', async () => {
      assert.match(error(await check(v, 'none', { fillCheckout: true, expectPayments: ['Viva'] })), /Expected payment method is missing: Viva/);
      const refused = await check(v, 'guest-refused', { fillCheckout: true });
      assert.equal(refused.status, 'warning', why(refused));
      assert.match(stageReason(refused, 'Payment'), /did not accept the test guest: "Postcode must be/);
    });

    test('a custom field to tick is ticked, by its value or its text, and one that does not fit is "not tested"', async () => {
      const field = 'custom_field[account][900]';
      const fits: [ShopMode, Record<string, string>][] = [
        ['custom-radio', { [field]: '901' }],
        ['custom-radio', { [field]: 'invoice' }],
        ['custom-checkbox', { [field]: '901' }],
        ['custom-checkbox', { [`${field}[]`]: 'Receipt, Invoice' }],
        ...(v === 4 ? [['custom-date', { [field]: '1990-01-31' }] as [ShopMode, Record<string, string>]] : []),
      ];
      for (const [mode, guest] of fits) {
        const run = await check(v, mode, { fillCheckout: true, guest });
        assert.equal(run.status, 'passed', mode + why(run));
      }
      for (const [mode, guest, said] of [['custom-radio', {}, /Document required!/], ['custom-radio', { [field]: 'Both' }, /900\]: Both"/], ['custom-date', { [field]: '31/1/1990' }, /900\]: 31\/1\/1990"/]] as const) {
        // OpenCart 3 has a plain text field for it.
        if (v === 3 && mode === 'custom-date') continue;
        const run = await check(v, mode, { fillCheckout: true, guest });
        assert.equal(run.status, 'warning', mode + why(run));
        assert.match(stageReason(run, 'Payment'), said);
      }
    });

    test('another country: waits for its regions, however long the shop takes', async () => {
      for (const country_id of ['Cyprus', 'Greece']) {
        const run = await check(v, 'slow-regions', { fillCheckout: true, guest: { country_id } });
        assert.equal(run.status, 'passed', country_id + why(run));
      }
    });

    test('an expected method that is not offered for what is not shipped is not "missing"', async () => {
      const options = { fillCheckout: true, expectPayments: ['Viva'] };
      const run = await check(v, 'services', options);
      assert.equal(run.status, 'warning', why(run));
      const reason = stageReason(run, 'Payment');
      assert.match(reason, /^Not offered for the product tested, .*: Viva \(offered: Bank Transfer/);
      for (const lang of ['el', 'es'] as const) assert.match(localizeError(reason, lang), /^(?:Δεν προσφέρεται|No se ofrece).*: Viva \(/);
      // The owner chose this product, and the methods to it.
      assert.match(error(await check(v, 'services', { ...options, ...pinned(48) })), /Expected payment method is missing: Viva/);
    });

    test('never fills in a checkout that only makes accounts, and payment: false wins', async () => {
      const account = await check(v, 'guest-off', { fillCheckout: true });
      assert.equal(account.info.loginRequired, true, why(account));
      assert.deepEqual(shops[v].stored(), NOTHING);
      const off = await check(v, 'none', { payment: false, fillCheckout: true });
      assert.match(stageReason(off, 'Payment'), /payment: false/);
      assert.deepEqual(shops[v].stored(), NOTHING);
    });
  });

  describe(`OpenCart ${v}: safe mode in a journey of one's own`, () => {
    const confirm = `/index.php?route=${v === 4 ? 'extension/opencart/payment/cod.confirm' : 'extension/payment/cod/confirm'}`;
    test('the address that places the order is not opened, although it is only a GET', async () => {
      const run = await runJourney(v, 'none', { name: 'Own', steps: [{ goto: '/' }, { goto: confirm }] });
      assert.equal(run.status, 'failed', why(run));
      assert.match(error(run), /Safe mode blocked an order request \(OpenCart payment\)/);
      assert.equal(run.hints[0]!.id, 'safe-mode');
      assert.deepEqual(shops[v].stored(), NOTHING);
    });

    test('the button that saves a payment method is not pressed', async () => {
      const guest = { goto: '/index.php?route=checkout/payment_method' };
      const steps = v === 3 ? [guest, { click: '#button-payment-method' }] : [{ goto: '/index.php?route=product/product&product_id=40' }, { click: '#button-cart' }, { waitFor: '.alert-success' }, { goto: '/index.php?route=checkout/checkout' }, { click: '#button-payment-methods' }, { click: '#button-payment-method' }];
      const run = await runJourney(v, 'none', { name: 'Own', steps });
      assert.equal(run.status, 'failed', why(run));
      assert.match(error(run), /Safe mode blocked element #button-payment-method/);
      assert.deepEqual(shops[v].stored(), NOTHING);
    });
  });

  describe(`OpenCart ${v}: detection and the other presets`, () => {
    test('a shop is recognised, open, with "SEO URLs" or in maintenance', async () => {
      for (const mode of ['none', 'friendly', 'maintenance'] as const) {
        shops[v].setMode(mode);
        const found = await detect(shops[v].url);
        assert.equal(found.platform, 'opencart', mode);
        assert.deepEqual(found.journeys.map((j) => j.preset).slice(0, 2), ['website', 'opencart'], mode);
      }
    });

    test('the contact form is suggested with its whole address, and works there', async () => {
      shops[v].setMode('none');
      const found = await detect(shops[v].url);
      assert.equal(found.contactPath, `/index.php?route=information/contact${v === 4 ? '&language=en-gb' : ''}`);
      const run = await runJourney(v, 'none', found.journeys.find((j) => j.preset === 'contact-form') as unknown as Record<string, unknown>);
      assert.equal(run.status, 'passed', why(run));
    });

    test('an option without any value left is sold out, wherever the theme says "required"', async () => {
      for (const mode of ['only-options', 'required-label', 'required-asterisk'] as const) {
        for (const id of [51, 52]) assert.match(error(await check(v, mode, pinned(id))), /productUrl is sold out/, `${mode} ${id}`);
      }
    });

    test('the website preset names maintenance mode too', async () => {
      const run = await check(v, 'maintenance', { ssl: false }, {}, 'website');
      assert.equal(run.status, 'failed');
      assert.equal(run.hints[0]!.id, 'maintenance');
      assert.match(run.hints[0]!.detail, /Server › Maintenance Mode/);
    });
  });
}

test('OpenCart: a slow shop does not run the search over the time of its step', async () => {
  const run = await check(3, 'slow');
  assert.equal(run.status, 'warning', why(run));
  assert.match(stageReason(run, 'Products'), /answers so slowly/);
  for (const lang of ['el', 'es'] as const) assert.notEqual(localizeError(stageReason(run, 'Products'), lang), stageReason(run, 'Products'), lang);
});

test('OpenCart 3: a step of the checkout that the monitor asked for too often is no missing form', async () => {
  const run = await check(3, 'steps-limited');
  assert.equal(run.status, 'warning', why(run));
  assert.match(stageReason(run, 'Checkout'), /Rate limiting blocked the monitor/);
});

test('OpenCart: a shop whose product pages crash slowly fails with the crash, not with its slowness', async () => {
  const run = await check(3, 'slow-crash', {}, { timeout: '8s' });
  assert.equal(run.failedStage, 'Products', why(run));
  assert.match(error(run), /HTTP 500 on/);
});
