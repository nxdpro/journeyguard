import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deepInterpolate, formatDuration, interpolateEnv, parseDuration, redact, resolveUrl, siteBase, slugify } from '../src/util.js';
import { ConfigError, loadConfig, normalizeConfig } from '../src/config.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isDangerousTarget, normalizeLabel, isCheckoutUpdate, orderRequestReason, type ClickTarget } from '../src/safety.js';
import { detectFromHtml, findContactPath, hasContactForm, suggestJourneys } from '../src/detect.js';
import { errorPageLabel, NO_PRODUCTS } from '../src/presets/common.js';
import { localizeError } from '../src/i18n.js';
import { label } from '../src/presets/options.js';
import type { JourneyState } from '../src/store.js';
import { fixedBy, guestPassedStages, inLanguage, loginNotice, loginStage, loginStop, outageStage, seenFixed, transition } from '../src/alerts/index.js';
import { buildMessage } from '../src/alerts/message.js';
import { diagnose } from '../src/diagnose.js';
import { resolveSites } from '../src/resolve.js';
import type { RunResult } from '../src/types.js';

const target = (text: string, extra: Partial<ClickTarget> = {}): ClickTarget => ({
  tag: 'button',
  type: 'submit',
  role: '',
  texts: [text],
  id: '',
  name: '',
  className: '',
  innerId: '',
  submitCapable: true,
  ...extra,
});

function fakeRun(overrides: Partial<RunResult> = {}): RunResult {
  return {
    id: 'r1',
    siteId: 'shop',
    siteName: 'Shop',
    siteUrl: 'https://shop.example',
    journeyId: 'checkout',
    journeyName: 'Checkout',
    status: 'failed',
    startedAt: new Date().toISOString(),
    durationMs: 1200,
    attempts: 1,
    stages: [
      { name: 'Website', status: 'passed', durationMs: 10, steps: [] },
      { name: 'Checkout', status: 'failed', durationMs: 10, steps: [], error: 'HTTP 500 on https://shop.example/checkout/' },
    ],
    failedStage: 'Checkout',
    evidence: { consoleErrors: [], failedRequests: [], textSample: 'There has been a critical error on this website.' },
    hints: [],
    info: {},
    ...overrides,
  };
}

test('parseDuration understands common units', () => {
  assert.equal(parseDuration('500ms'), 500);
  assert.equal(parseDuration('30s'), 30_000);
  assert.equal(parseDuration('15m'), 900_000);
  assert.equal(parseDuration('24h'), 86_400_000);
  assert.equal(parseDuration(250), 250);
  assert.throws(() => parseDuration('soon'));
  assert.equal(formatDuration(1500), '1.5s');
});

test('slugify transliterates Greek', () => {
  assert.equal(slugify('Κατάστημα Καφέ'), 'katastima-kafe');
  assert.equal(slugify('Shop checkout (WooCommerce)'), 'shop-checkout-woocommerce');
  assert.equal(slugify('!!!'), 'item');
});

test('interpolateEnv replaces variables and defaults', () => {
  assert.equal(interpolateEnv('a ${X} b ${Y:-fallback}', { X: '1' }), 'a 1 b fallback');
});

test('redact hides secrets in URLs', () => {
  assert.equal(redact('https://api.telegram.org/bot123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ/sendMessage'), 'https://api.telegram.org/bot***/sendMessage');
  assert.equal(redact('smtp://user:secret@mail.example.com'), 'smtp://user:***@mail.example.com');
  assert.match(redact('https://discord.com/api/webhooks/123/abcDEF'), /webhooks\/123\/\*\*\*/);
});

test('normalizeConfig applies defaults and interpolates env', () => {
  const config = normalizeConfig(
    { sites: [{ name: 'Shop', url: 'https://shop.example', journeys: [{ preset: 'woocommerce' }] }], alerts: [{ type: 'telegram', botToken: '${TG}', chatId: '1' }] },
    { TG: 'token' },
  );
  assert.equal(config.settings.safeMode, true);
  assert.equal(config.settings.retries, 1);
  assert.equal(config.alerts[0]!.botToken, 'token');
});

test('normalizeConfig reports every problem at once', () => {
  try {
    normalizeConfig({
      settings: { interval: 'often' },
      alerts: [{ type: 'discord' }],
      sites: [{ name: 'X', url: 'ftp://nope', journeys: [{ preset: 'magic' }, { name: 'Custom', steps: [{ goto: '/', click: 'a' }] }] }],
    });
    assert.fail('expected ConfigError');
  } catch (e) {
    assert.ok(e instanceof ConfigError);
    const text = e.problems.join('\n');
    assert.match(text, /settings\.interval/);
    assert.match(text, /webhookUrl/);
    assert.match(text, /http:\/\/ or https:\/\//);
    assert.match(text, /unknown preset "magic"/);
    assert.match(text, /exactly one action/);
  }
});

test('safe mode fails closed and the dashboard password can come from the environment', () => {
  const base = { sites: [{ name: 'S', url: 'https://s.example', journeys: [{ preset: 'website' }] }] };
  assert.equal(normalizeConfig({ ...base, settings: { safeMode: '${UNSET_VAR}' } }, {}).settings.safeMode, true);
  assert.equal(normalizeConfig({ ...base, settings: { safeMode: false } }, {}).settings.safeMode, false);
  assert.throws(() => normalizeConfig({ ...base, settings: { safeMode: 0 } }, {}), ConfigError);
  assert.equal(normalizeConfig(base, { JOURNEYGUARD_PASSWORD: 'a-strong-secret' }).settings.dashboard.password, 'a-strong-secret');
  assert.throws(() => normalizeConfig({ ...base, settings: { report: { brandUrl: 'javascript:alert(1)' } } }, {}), ConfigError);
});

test('journey ids are stable and duplicates are rejected', () => {
  const mk = (journeys: unknown[]) =>
    resolveSites(normalizeConfig({ sites: [{ name: 'Shop', url: 'https://s.example', journeys }] }, {}))[0]!.journeys.map((j) => j.id);
  assert.deepEqual(mk([{ preset: 'contact-form', options: { path: '/contact/' } }, { preset: 'contact-form', options: { path: '/wholesale/' } }]), [
    'contact-form-contact',
    'contact-form-wholesale',
  ]);
  // Disabling the first journey must not hand its id (and history) to the second.
  assert.deepEqual(mk([{ preset: 'contact-form', options: { path: '/contact/' }, enabled: false }, { preset: 'contact-form', options: { path: '/wholesale/' } }]), [
    'contact-form-wholesale',
  ]);
  assert.throws(() => mk([{ preset: 'woocommerce' }, { preset: 'woocommerce' }]), ConfigError);
});

test('flat custom journeys become one stage per step; presets keep their interval', () => {
  const config = normalizeConfig({
    sites: [
      {
        name: 'App',
        url: 'https://app.example',
        journeys: [
          { name: 'Login', steps: [{ goto: '/login' }, { fill: { selector: '#email', value: 'a@b.c' } }, { name: 'Dashboard shows', expectText: 'Welcome' }] },
          { preset: 'contact-form' },
        ],
      },
    ],
  });
  const [site] = resolveSites(config);
  assert.deepEqual(site!.journeys[0]!.stages.map((s) => s.name), ['Open /login', 'Fill #email', 'Dashboard shows']);
  assert.equal(site!.journeys[1]!.intervalMs, 86_400_000);
});

test('safe mode recognises order and payment buttons (EN + EL)', () => {
  for (const label of [
    'Place order',
    'Pay now',
    'Pay €24.90',
    'Pay EUR 24.90',
    'Pay',
    'Confirm Order',
    'Complete checkout',
    'Submit payment',
    'Order with obligation to pay',
    'Ολοκλήρωση παραγγελίας',
    'ΟΛΟΚΛΗΡΩΣΗ ΠΑΡΑΓΓΕΛΙΑΣ',
    'Καταχώρηση παραγγελίας',
    'Πληρωμή τώρα',
    'ΠΛΗΡΩΜΗ',
    'Πληρώστε 25,00 €',
    'Proceed to PayPal',
    'Παραγγελία τώρα',
    'Αποστολή παραγγελίας',
    'Συνέχεια στην πληρωμή',
    `Place order · Total €24.90 · By placing your order you agree to our terms and conditions and privacy policy ${'.'.repeat(80)}`,
  ]) {
    assert.ok(isDangerousTarget(target(label)), label);
  }
  assert.ok(isDangerousTarget(target('Continue', { id: 'place_order' })));
  assert.ok(isDangerousTarget(target('', { tag: 'span', innerId: 'place_order', submitCapable: false })), 'span inside #place_order');
  assert.ok(isDangerousTarget(target('', { className: 'wc-block-components-checkout-place-order-button' })));
  assert.ok(isDangerousTarget(target('Confirm Order', { id: 'button-confirm' })), 'OpenCart confirm');
});

test('safe mode does not refuse harmless controls', () => {
  for (const label of ['Add to cart', 'Proceed to checkout', 'Προσθήκη στο καλάθι', 'Μετάβαση στο ταμείο', 'Συνέχεια αγορών', 'Payment options', 'Pay later with Klarna info', 'Send', 'Apply coupon']) {
    assert.equal(isDangerousTarget(target(label)), undefined, label);
  }
  // Selecting a payment method (a radio or its label) is never an order.
  assert.equal(isDangerousTarget(target('Pay now', { tag: 'input', type: 'radio', submitCapable: false })), undefined);
  // Only the start of a long label counts, so a container's text further down is ignored.
  assert.equal(isDangerousTarget(target(`Order summary ${'x'.repeat(200)} Place order`)), undefined);
});

test('order requests are recognised on common platforms', () => {
  assert.equal(orderRequestReason('POST', 'https://s.example/?wc-ajax=checkout'), 'WooCommerce checkout');
  assert.equal(orderRequestReason('POST', 'https://s.example/wp-json/wc/store/v1/checkout'), 'WooCommerce checkout');
  assert.equal(orderRequestReason('POST', 'https://s.example/checkouts/unstable/graphql?operationName=SubmitForCompletion'), 'Shopify checkout');
  assert.equal(orderRequestReason('POST', 'https://s.example/index.php?route=checkout/confirm'), 'OpenCart checkout');
  assert.equal(orderRequestReason('POST', 'https://api.stripe.com/v1/payment_intents/pi_123/confirm'), 'Stripe payment');
  assert.equal(orderRequestReason('GET', 'https://s.example/?wc-ajax=checkout'), undefined);
  assert.equal(orderRequestReason('POST', 'https://s.example/?wc-ajax=add_to_cart'), undefined);
  assert.equal(orderRequestReason('POST', 'https://s.example/wp-json/wc/store/v1/cart/add-item'), undefined);
});

test('a journey that stays "not tested" because the lists of the shop are empty: the message says that, and not to let the monitor through', () => {
  const stages = [{ name: 'Products', status: 'not_tested' as const, durationMs: 1, steps: [], reason: NO_PRODUCTS }];
  const run = { id: 'r', siteId: 's', siteName: 'Shop', siteUrl: 'https://s.example', journeyId: 'j', journeyName: 'Shop checkout', status: 'warning' as const, startedAt: '2026-12-22T10:00:00.000Z', durationMs: 1, attempts: 1, stages, hints: [] as RunResult['hints'], info: { platform: 'OpenCart' } } as RunResult;
  run.hints = diagnose(run, 'en');
  assert.deepEqual(run.hints.map((h) => h.id), ['no-products']);
  const says = { en: [/^⚠️ Shop: “Shop checkout”: the lists of the shop are empty/, /nobody can buy.*productUrl/s, /Let the monitor through/], el: [/^⚠️ Shop: Διαδρομή «Shop checkout»: οι λίστες του καταστήματος είναι άδειες/, /κανείς δεν μπορεί να αγοράσει.*productUrl/s, /Επιτρέψτε στον έλεγχο/], es: [/^⚠️ Shop: «Shop checkout»: las listas de la tienda están vacías/, /nadie puede comprar.*productUrl/s, /Deja pasar/] } as const;
  for (const lang of ['en', 'el', 'es'] as const) {
    const { title, text } = buildMessage(run, 'untested', lang);
    assert.match(title, says[lang][0]);
    assert.match(text, says[lang][1]);
    assert.doesNotMatch(text, says[lang][2]);
  }
});

test('the places JourneyGuard asks a delivery for have their own names in Greek and Spanish', () => {
  const text = 'The shop offers no delivery option to Athens 10563 (GR), so customers there cannot complete an order';
  assert.match(localizeError(text, 'el'), /για Αθήνα 10563 \(GR\), οπότε/);
  assert.match(localizeError(text, 'es'), /a Atenas 10563 \(GR\), así/);
  // An address the owner wrote stays as it is.
  assert.match(localizeError(text.replace('Athens 10563 (GR)', '3035 (CY)'), 'el'), /για 3035 \(CY\), οπότε/);
});

test('normalizeLabel strips accents, case and final sigma', () => {
  assert.equal(normalizeLabel('  ΟΛΟΚΛΉΡΩΣΗ   Παραγγελίας '), 'ολοκληρωση παραγγελιασ');
});

test('error phrases only count on actual error pages', () => {
  const blog = `Welcome to our hosting blog. ${'Lorem ipsum dolor sit amet. '.repeat(80)} How to fix a 502 Bad Gateway error. "Error establishing a database connection": 5 quick fixes.`;
  assert.equal(errorPageLabel(blog, 'Fast WordPress hosting', 'Fast WordPress hosting'), undefined);
  assert.equal(errorPageLabel('There has been a critical error on this website. Learn more about troubleshooting WordPress.'), 'WordPress critical error');
  assert.equal(errorPageLabel(`${'x '.repeat(1000)}`, 'Database Error', 'Error establishing a database connection'), 'Database connection error');
  assert.equal(errorPageLabel(`Fatal error: Uncaught Error: Call to undefined function foo() in /var/www/wp-content/plugins/x/x.php on line 12\n${'page '.repeat(500)}`), 'PHP fatal error');
  // A checkout template that dies halfway down the page, after the header and menu.
  const midPage = `<header>${'menu '.repeat(400)}</header><br />\n<b>Fatal error</b>:  Uncaught TypeError: x in /var/www/a.php:3`;
  assert.equal(errorPageLabel('menu '.repeat(400) + 'Fatal error: Uncaught TypeError', '', '', midPage), 'PHP fatal error');
  assert.equal(errorPageLabel('Το ιστότοπο αντιμετωπίζει τεχνικές δυσκολίες.', '', '', '<body id="error-page"><div class="wp-die-message">x</div>'), 'WordPress error page');
  // Quoting an error in an article escapes the markup.
  // PHP warnings and nothing else are no page. Above a page that is there they are only ugly.
  const warning = "Warning: mysqli::query(): (42000/1142): DELETE command denied to user 'shop'@'10.0.0.4' in /var/www/html/db/mysqli.php on line 25";
  assert.equal(errorPageLabel(warning + warning, '', '', '<b>Warning</b>: mysqli::query()'), 'Database query error');
  assert.equal(errorPageLabel('Deprecated: Function strftime() is deprecated in /var/www/html/x.php on line 7\n'), 'PHP warnings instead of the page');
  assert.equal(errorPageLabel(`${warning}\nHome Shop Cart`), undefined);
  assert.equal(errorPageLabel(warning, '', '', '<b>Warning</b>: x<div id="app"></div><script src="/app.js"></script>'), undefined);
  assert.equal(errorPageLabel('how to fix', 'Blog', 'Blog', '<p>&lt;b&gt;Fatal error&lt;/b&gt;: in x.php</p>'), undefined);
});

test('detectFromHtml identifies platforms', () => {
  assert.equal(detectFromHtml('<body class="woocommerce-js"><link href="/wp-content/x.css">').platform, 'woocommerce');
  assert.equal(detectFromHtml('<script src="https://cdn.shopify.com/s/x.js"></script>').platform, 'shopify');
  assert.equal(detectFromHtml('<meta name="generator" content="WordPress 6.8">').platform, 'wordpress');
  assert.equal(detectFromHtml('<html></html>').platform, 'unknown');
  // An agency page that only talks about shops is not a shop.
  const agency = '<link href="/wp-content/themes/x/style.css"><p>We build WooCommerce and Shopify stores. Woocommerce experts.</p>';
  assert.equal(detectFromHtml(agency).platform, 'wordpress');
  assert.equal(detectFromHtml('<script src="/wp-content/plugins/woocommerce/assets/js/frontend/cart.js"></script>').platform, 'woocommerce');
  const cf = detectFromHtml('<script src="https://www.google.com/recaptcha/api.js"></script>', new Headers({ 'cf-ray': 'abc' }));
  assert.equal(cf.captcha, 'reCAPTCHA');
  assert.equal(cf.cdn, 'Cloudflare');
});

test('hasContactForm ignores search, comment and email-less forms', () => {
  assert.equal(hasContactForm('<form class="wpcf7-form"><input type="email" name="your-email"><textarea></textarea></form>'), true);
  assert.equal(hasContactForm('<form role="search"><input type="text" name="s"></form>'), false);
  assert.equal(hasContactForm('<form id="commentform" action="/wp-comments-post.php"><textarea></textarea><input type="email"></form>'), false);
  assert.equal(hasContactForm('<p>Call us on 25 000000</p>'), false);
  // PrestaShop's newsletter box: only an email, and nothing at its start says "newsletter".
  assert.equal(hasContactForm('<form class="col-lg-6"><input type="hidden" name="x"><input type="email" name="email"><input type="checkbox" name="psgdpr"><input type="submit" name="go"></form>'), false);
  assert.equal(hasContactForm('<form id="login-form"><input type="email" name="email"><input type="password" name="password"></form>'), false);
  assert.equal(hasContactForm('<form><input name="name"><input type="email" name="email"></form>'), true);
});

test('findContactPath finds Greek and English contact links', () => {
  assert.equal(findContactPath('<a href="/about">About</a><a href="/epikoinonia/">Επικοινωνία</a>', 'https://x.gr/'), '/epikoinonia/');
  assert.equal(findContactPath('<a href="https://other.com/contact">Contact</a>', 'https://x.gr/'), undefined);
  // WordPress writes "&" as "&#038;".
  for (const and of ['&', '&amp;', '&#038;', '&#38;', '&#x26;']) assert.equal(findContactPath(`<a href="/?page_id=12${and}lang=el">Contact</a>`, 'https://x.gr/'), '/?page_id=12&lang=el', and);
  assert.equal(findContactPath('<a href="#contact">Contact</a><a href="/#contact">Contact</a>', 'https://x.gr/'), undefined, 'a place on the same page');
  assert.deepEqual(suggestJourneys('woocommerce', '/contact').map((j) => j.preset), ['website', 'woocommerce', 'contact-form']);
});

test('alerts follow delivered alerts, not just the last status', () => {
  const failed = fakeRun();
  const passed = fakeRun({ status: 'passed' });
  const state = (alerted?: 'failure' | 'recovery') => ({ status: 'failed' as const, since: '', lastRunAt: '', lastRunId: '', alerted });
  assert.equal(transition(undefined, failed), 'failure');
  assert.equal(transition(state(undefined), failed), 'failure', 'a failure alert that never got through is retried');
  assert.equal(transition(state('failure'), failed), undefined, 'no repeat while still failing');
  assert.equal(transition(state('failure'), passed), 'recovery');
  assert.equal(transition(state('recovery'), passed), undefined);
  assert.equal(transition(state('recovery'), failed), 'failure');
  assert.equal(transition(state('failure'), fakeRun({ status: 'warning' })), 'recovery', 'a slow but working page is a recovery');
  assert.equal(transition(state('failure'), fakeRun({ status: 'warning', inconclusive: true })), undefined, 'a CAPTCHA is not a recovery');
  // A run that cannot reach the end still proves a recovery when it gets past the stage that was broken.
  const stoppedAt = (website: 'passed' | 'not_tested', checkout: 'passed' | 'not_tested') =>
    fakeRun({
      status: 'warning',
      inconclusive: true,
      failedStage: undefined,
      stages: [
        { name: 'Website', status: website, durationMs: 1, steps: [] },
        { name: 'Checkout', status: checkout, durationMs: 1, steps: [] },
      ],
    });
  const brokenAt = (failedStage?: string) => ({ ...state('failure'), failedStage });
  assert.equal(transition(brokenAt('Website'), stoppedAt('passed', 'not_tested')), 'recovery', 'the broken stage works again');
  assert.equal(transition(brokenAt('Checkout'), stoppedAt('passed', 'not_tested')), undefined, 'the broken stage was not reached');
  assert.equal(transition(brokenAt('Website'), stoppedAt('not_tested', 'not_tested')), undefined, 'a firewall in front of everything proves nothing');
  assert.equal(transition(brokenAt(undefined), stoppedAt('passed', 'not_tested')), undefined, 'an old alarm without a stage is not guessed at');
  assert.equal(transition({ ...state('recovery'), failedStage: 'Website' }, stoppedAt('passed', 'not_tested')), undefined);
  assert.equal(transition(state(undefined), fakeRun({ monitorError: 'browser crashed' })), undefined, 'monitor errors never alert');
});

test('an outage is over when the furthest stage that failed during it is seen working, not the last one', () => {
  const names = ['Website', 'Products', 'Checkout', 'Payment'];
  const run = (failedAt: string | undefined, reached: number, inconclusive = false) =>
    fakeRun({
      status: failedAt ? 'failed' : inconclusive ? 'warning' : 'passed',
      inconclusive,
      failedStage: failedAt,
      stages: names.map((name, i) => ({ name, status: name === failedAt ? ('failed' as const) : i < reached ? ('passed' as const) : ('not_tested' as const), durationMs: 1, steps: [] })),
    });
  const alerted = (failedStage?: string) => ({ status: 'failed' as const, since: '', lastRunAt: '', lastRunId: '', alerted: 'failure' as const, failedStage });
  assert.equal(outageStage(undefined, run('Payment', 3)), 'Payment');
  assert.equal(outageStage(alerted('Payment'), run('Website', 0)), 'Payment', 'the site was down for one run: the payment is still unverified');
  assert.equal(outageStage(alerted('Website'), run('Payment', 3)), 'Payment', 'a later fault replaces an earlier one');
  assert.equal(outageStage(alerted('Payment'), run('Payment', 3)), 'Payment');
  assert.equal(outageStage(alerted('Αγορά'), run('Website', 0)), 'Website', 'a stage this journey no longer has cannot be waited for');
  assert.equal(outageStage(alerted(undefined), run('Website', 0)), undefined, 'an alert that is open without a remembered stage never gets one');
  assert.equal(outageStage(alerted('Payment'), run(undefined, 2, true)), 'Payment', 'a run that did not fail changes nothing');
  // Payment broken, site down once, then stopped at the checkout: the last run says nothing about the payment.
  let state = alerted(outageStage(undefined, run('Payment', 3)));
  state = alerted(outageStage(state, run('Website', 0)));
  const stopped = run(undefined, 2, true);
  assert.equal(transition(state, stopped), undefined, 'the payment was not checked again');
  assert.equal(seenFixed(state, stopped), false);
  assert.equal(transition(state, run(undefined, 4, true)), 'recovery', 'stopped after the payment: it was seen working');
  assert.equal(transition(state, run(undefined, 4)), 'recovery');
  assert.equal(seenFixed(alerted('Website'), stopped), true);
  assert.equal(seenFixed(alerted('Payment'), run('Website', 0)), false);
});

test('diagnosis explains a WordPress critical error in both languages', () => {
  const en = diagnose(fakeRun(), 'en');
  assert.equal(en[0]!.id, 'wp-critical');
  assert.ok(!en.some((h) => h.id === 'server-error'), 'generic 5xx hint is suppressed by the specific one');
  const el = diagnose(fakeRun(), 'el');
  assert.match(el[0]!.title, /σφάλμα/i);
  assert.deepEqual(diagnose(fakeRun({ status: 'passed' })), []);
});

test('alert messages carry the failed stage and the likely cause', () => {
  const run = fakeRun();
  run.hints = diagnose(run, 'en');
  const msg = buildMessage(run, 'failure', 'en', { publicUrl: 'https://monitor.example/' });
  assert.match(msg.title, /❌ Shop: Checkout journey failed/);
  assert.match(msg.text, /Failed at: Checkout/);
  assert.match(msg.text, /Likely cause: PHP\/WordPress fatal error/);
  assert.match(msg.text, /https:\/\/monitor\.example\/#shop%2Fcheckout/);
  assert.match(msg.telegramHtml, /<b>/);
  assert.doesNotMatch(msg.telegramHtml, /<script/);
  const recovery = buildMessage(fakeRun({ status: 'passed' }), 'recovery', 'el', { downForMs: 600_000 });
  assert.match(recovery.title, /λειτουργεί ξανά/);
  assert.match(recovery.text, /Διάρκεια βλάβης: 10 λεπτά/);
});

test('Greek reports translate common step errors and keep unknown ones', () => {
  assert.equal(localizeError('HTTP 500 on https://shop.gr/checkout/', 'el'), 'HTTP 500 στη σελίδα https://shop.gr/checkout/');
  assert.equal(localizeError('Expected payment method is missing: Viva (offered: Αντικαταβολή)', 'el'), 'Λείπει ο τρόπος πληρωμής: Viva (διαθέσιμοι: Αντικαταβολή)');
  assert.equal(localizeError('HTTP 500 on https://shop.gr/', 'en'), 'HTTP 500 on https://shop.gr/');
  assert.equal(localizeError('Something new', 'el'), 'Something new');
  assert.equal(localizeError('SSL certificate expires in 1 day(s)', 'el'), 'Το πιστοποιητικό SSL λήγει αύριο');
  assert.equal(localizeError('SSL certificate expired 1 day(s) ago', 'el'), 'Το πιστοποιητικό SSL έληξε πριν από 1 ημέρα');
  assert.equal(localizeError('The form rejected the test input. Tell JourneyGuard how to fill the required fields with the "fields" option.', 'el'), 'Η φόρμα απέρριψε τα δοκιμαστικά στοιχεία. Ορίστε τι να συμπληρώνεται με την επιλογή «fields».');
  assert.match(localizeError('Rate limiting blocked the monitor (HTTP 429) on https://x.gr/. Allow-list it.', 'el'), /^Ο περιορισμός αιτημάτων/);
  assert.match(localizeError('Something on the page covers the add to cart button, so it could not be clicked (<div id="x">). Usually a banner.', 'el'), /κουμπί «Προσθήκη στο καλάθι»/);
});

test('loadConfig reads secrets from the .env that init writes next to the config', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-env-'));
  await writeFile(
    path.join(dir, 'journeyguard.yml'),
    'alerts:\n  - type: telegram\n    botToken: ${TELEGRAM_BOT_TOKEN}\n    chatId: ${TELEGRAM_CHAT_ID}\nsites:\n  - name: X\n    url: https://example.com\n    journeys:\n      - preset: website\n',
  );
  await writeFile(path.join(dir, '.env'), "TELEGRAM_BOT_TOKEN='123:abc'\nTELEGRAM_CHAT_ID=42\nJOURNEYGUARD_PASSWORD='from-dotenv-file'\n");
  const fromFile = await loadConfig(path.join(dir, 'journeyguard.yml'), {});
  assert.deepEqual(fromFile.alerts[0], { type: 'telegram', botToken: '123:abc', chatId: '42' });
  assert.equal(fromFile.settings.dashboard.password, 'from-dotenv-file');
  // A real environment variable wins over the file.
  const overridden = await loadConfig(path.join(dir, 'journeyguard.yml'), { TELEGRAM_CHAT_ID: '7' });
  assert.equal((overridden.alerts[0] as { chatId: string }).chatId, '7');
  await rm(dir, { recursive: true, force: true });
});

test('a value that is only a variable keeps its YAML type', () => {
  const out = deepInterpolate({ enabled: '${ON:-false}', retries: '${R:-2}', chatId: '${CHAT}', note: 'v${R}' }, { R: '3', CHAT: '42' });
  assert.deepEqual(out, { enabled: false, retries: 3, chatId: '42', note: 'v3' });
});

test('a shop installed in a folder is checked inside that folder', () => {
  assert.equal(resolveUrl('https://x.gr/eshop', '/cart/'), 'https://x.gr/eshop/cart/');
  assert.equal(resolveUrl('https://x.gr/eshop/', '/eshop/checkout/'), 'https://x.gr/eshop/checkout/');
  assert.equal(resolveUrl('https://x.gr/eshop', '/eshop'), 'https://x.gr/eshop');
  assert.equal(resolveUrl('https://x.gr', '/cart/'), 'https://x.gr/cart/');
  assert.equal(resolveUrl('https://x.gr/eshop', 'https://cdn.example/a.js'), 'https://cdn.example/a.js');
  assert.equal(siteBase('https://x.gr/eshop'), 'https://x.gr/eshop/');
  assert.equal(siteBase('https://x.gr/index.php'), 'https://x.gr');
  // A redirect to a language folder is not the shop's folder.
  assert.equal(siteBase('https://x.gr', 'https://x.gr/el/'), 'https://x.gr');
});

test('a stray percent sign in a link does not stop detection', () => {
  assert.equal(findContactPath('<a href="/offers/up-to-50%-off/">Offers</a><a href="/contact/">Contact</a>', 'https://x.gr/'), '/contact/');
  assert.equal(hasContactForm('<form class="mc4wp-form"><input type="text" name="FNAME"><input type="email" name="EMAIL"></form>'), false);
});

test('Spanish translates diagnosis, dashboard labels and common step errors', () => {
  const es = diagnose(fakeRun(), 'es');
  assert.match(es[0]!.title, /PHP\/WordPress|fatal/i);
  assert.match(es[0]!.detail, /plugin|tema/i);
  assert.equal(label('es', 'checkout'), 'Proceso de compra');
  assert.equal(localizeError('HTTP 500 on https://shop.es/checkout/', 'es'), 'HTTP 500 en la página https://shop.es/checkout/');
  assert.equal(localizeError('Something new', 'es'), 'Something new');
  const alert = buildMessage(Object.assign(fakeRun(), { hints: es }), 'failure', 'es');
  assert.match(alert.title, /ha fallado/);
  assert.match(alert.text, /Causa probable/);
});

test('every language translates every message and every common error', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../../src/i18n.ts', import.meta.url), 'utf8');
  const keys = (lang: string) => {
    const start = src.indexOf(`  ${lang}: {`);
    return [...src.slice(start, src.indexOf('\n  },', start)).matchAll(/^    (\w+):/gm)].map((m) => m[1]);
  };
  const patterns = (table: string) => {
    const start = src.indexOf(`const ${table}`);
    return [...src.slice(start, src.indexOf('\n];', start)).matchAll(/^  \[(\/.*?\/[a-z]*),/gm)].map((m) => m[1]);
  };
  const english = keys('en');
  assert.ok(english.length > 30);
  for (const lang of ['el', 'es']) assert.deepEqual(keys(lang).sort(), [...english].sort(), lang);
  const greek = patterns('GREEK_ERRORS');
  assert.ok(greek.length > 30);
  assert.deepEqual(patterns('SPANISH_ERRORS').sort(), [...greek].sort());
});

test('firewall advice in every language points to the IP address or a secret header, never the public header alone', () => {
  const blocked = 'Cloudflare blocked the monitor (HTTP 403) on https://shop.example/. Allow-list the IP address of the server JourneyGuard runs on.';
  for (const lang of ['el', 'es'] as const) {
    const text = localizeError(blocked, lang);
    assert.notEqual(text, blocked, lang);
    assert.match(text, /IP/, lang);
  }
  const run = fakeRun({ stages: [{ name: 'Website', status: 'not_tested', durationMs: 10, steps: [], reason: blocked }], failedStage: undefined });
  for (const lang of ['en', 'el', 'es'] as const) {
    const hint = diagnose(run, lang).find((h) => h.id === 'bot-protection');
    assert.ok(hint, lang);
    assert.match(hint.detail, /IP/, lang);
    assert.match(hint.detail, /headers/, lang);
  }
});

test('a login-required checkout is explained in every language, and its reminder never asks to "let the monitor through"', () => {
  const reason = 'The shop requires customers to log in before checkout, so the guest check stops here. The checkout form and the payment methods were not checked: JourneyGuard never logs in.';
  assert.match(localizeError(reason, 'el'), /^Το κατάστημα ζητά από τους πελάτες να συνδεθούν/);
  assert.match(localizeError(reason, 'es'), /^La tienda exige a los clientes iniciar sesión/);
  const stages: RunResult['stages'] = [
    { name: 'Add to cart', status: 'passed', durationMs: 10, steps: [] },
    { name: 'Checkout', status: 'not_tested', durationMs: 10, steps: [], reason },
  ];
  const titles = new Set<string>();
  for (const lang of ['en', 'el', 'es'] as const) {
    const run = fakeRun({ status: 'warning', inconclusive: true, failedStage: undefined, evidence: undefined, stages });
    run.hints = diagnose(run, lang);
    assert.deepEqual(run.hints.map((h) => h.id), ['login-required'], lang);
    assert.equal(run.hints[0]!.severity, 'info');
    assert.match(run.hints[0]!.detail, /WooCommerce ›/, lang);
    // A membership plugin or a wrong page in the settings looks the same, so guest checkout is only one of the reasons.
    assert.match(run.hints[0]!.detail, { en: /a membership plugin/, el: /plugin για μέλη/, es: /plugin de membresía/ }[lang], lang);
    assert.doesNotMatch(run.hints[0]!.detail, /not a fault|δεν είναι βλάβη|no es una avería/, lang);
    const msg = buildMessage(run, 'untested', lang);
    titles.add(msg.title);
    assert.match(msg.title, /^ℹ️ Shop: /, lang);
    assert.doesNotMatch(msg.text, /Let the monitor through|Επιτρέψτε στον έλεγχο να περάσει|Deja pasar la comprobación/, lang);
    // R8: it says what was checked and what cannot be, never outright that nothing is broken, and it
    // tells a shop that does not require login to look at its checkout page.
    assert.doesNotMatch(msg.text, /Nothing is broken|Δεν υπάρχει βλάβη|No hay ninguna avería/, lang);
    assert.match(msg.text, { en: /Checked on every run: the website, the products and adding to the cart\. Not checked: the checkout form and the payment methods/, el: /Ελέγχονται σε κάθε εκτέλεση: η ιστοσελίδα, τα προϊόντα και η προσθήκη στο καλάθι\. Δεν ελέγχονται: η φόρμα του ταμείου και οι τρόποι πληρωμής/, es: /Se comprueban en cada ejecución: la web, los productos y la adición al carrito\. No se comprueban: el formulario del proceso de compra y los métodos de pago/ }[lang], lang);
    assert.match(msg.text, { en: /If your shop does not require a login before checkout, put a product in the cart in a private window, open the cart and the checkout,/, el: /Αν το κατάστημά σας δεν απαιτεί σύνδεση πριν από το ταμείο, βάλτε ένα προϊόν στο καλάθι σε παράθυρο ανώνυμης περιήγησης, ανοίξτε το καλάθι και το ταμείο/, es: /Si tu tienda no exige iniciar sesión antes del proceso de compra, añade un producto al carrito en una ventana privada, abre el carrito y el proceso de compra/ }[lang], lang);
    assert.match(msg.text, /JourneyGuard/, lang);
    // In Spanish "pago" is the Payment stage: the checkout is "proceso de compra" everywhere.
    const shown = [run.hints[0]!.title, run.hints[0]!.detail, msg.title, msg.text, localizeError(reason, lang)].join(' ');
    if (lang === 'es') {
      assert.doesNotMatch(shown, /antes de pagar|en el pago|formulario de pago|sesión del pago|^El pago es/m);
      assert.match(run.hints[0]!.title, /proceso de compra/);
      assert.match(msg.title, /proceso de compra/);
    }
    // The hint names the two settings that together close the checkout to guests.
    assert.match(run.hints[0]!.detail, { en: /accounts cannot be created at checkout/, el: /δεν δημιουργείται λογαριασμός στο ταμείο/, es: /no se pueden crear cuentas durante el proceso de compra/ }[lang], lang);
  }
  assert.equal(titles.size, 3, 'each language has its own wording');
  // Any other "not tested" keeps the general wording.
  const other = fakeRun({ status: 'warning', inconclusive: true, failedStage: undefined, evidence: undefined, stages: [{ name: 'Form', status: 'not_tested', durationMs: 1, steps: [], reason: 'The form has a CAPTCHA, so no robot can submit it.' }] });
  other.hints = diagnose(other, 'en');
  assert.match(buildMessage(other, 'untested', 'en').title, /could not be tested for a while/);
});

// The rule table of src/alerts/index.ts, one decision at a time. The sequences are in test/e2e-alert-rules.test.ts.
const TABLE_STAGES = ['Website', 'Cart', 'Checkout', 'Payment'];
type Shape = 'pass' | 'login' | `fail:${string}` | `blocked:${string}`;
function shaped(shape: Shape): RunResult {
  const [what, at] = shape === 'login' ? ['login', 'Checkout'] : shape.split(':');
  const stop = at ? TABLE_STAGES.indexOf(at) : TABLE_STAGES.length;
  const r = fakeRun({
    status: what === 'fail' ? 'failed' : what === 'pass' ? 'passed' : 'warning',
    inconclusive: what === 'login' || what === 'blocked',
    failedStage: what === 'fail' ? at : undefined,
    stages: TABLE_STAGES.map((name, i) => ({ name, status: i < stop ? ('passed' as const) : i === stop && what === 'fail' ? ('failed' as const) : ('not_tested' as const), durationMs: 1, steps: [] })),
  });
  r.info = what === 'login' ? { loginRequired: true } : {};
  return r;
}
const journeyState = (over: Partial<JourneyState> = {}): JourneyState => ({ status: 'warning', since: '', lastRunAt: '', lastRunId: '', guestPassed: TABLE_STAGES, ...over });
const openAlert = (failedStage: string | undefined, over: Partial<JourneyState> = {}) => journeyState({ alerted: 'failure', failedStage, ...over });

test('rule table: a failure opens an alert once, and only what was seen fixed closes it', () => {
  // R1, R2
  assert.equal(transition(journeyState(), shaped('fail:Checkout')), 'failure');
  assert.equal(transition(openAlert('Checkout'), shaped('fail:Checkout')), undefined);
  assert.equal(transition(openAlert('Checkout'), shaped('fail:Cart')), undefined, 'no second alert for another stage while one is open');
  assert.equal(transition(openAlert('Checkout', { loginStage: 'Checkout' }), shaped('fail:Website')), undefined);
  // R3, R4
  assert.equal(transition(openAlert('Checkout'), shaped('pass')), 'recovery');
  assert.equal(transition(openAlert('Cart'), shaped('blocked:Checkout')), 'recovery', 'the stage to see fixed passed');
  assert.equal(transition(openAlert('Cart'), shaped('login')), 'recovery');
  // R7
  assert.equal(transition(openAlert('Checkout'), shaped('blocked:Checkout')), undefined);
  assert.equal(transition(openAlert('Payment'), shaped('blocked:Website')), undefined);
  assert.equal(transition(openAlert(undefined), shaped('blocked:Payment')), undefined, 'an alert without a stage is not guessed at');
  // R5: only at the login, only for a login shop
  assert.equal(transition(openAlert('Checkout', { loginStage: 'Checkout' }), shaped('login')), 'recovery');
  assert.equal(transition(openAlert(undefined, { loginStage: 'Checkout' }), shaped('login')), 'recovery');
  assert.equal(transition(openAlert('Checkout', { loginStage: 'Checkout' }), shaped('blocked:Checkout')), undefined, 'a firewall at the checkout is not the login');
  assert.equal(transition(openAlert('Checkout'), shaped('login')), undefined, 'not a login shop: that is the notice');
  // A stage with a warning ran and did not fail: it counts as passed in R3, R4 and R5.
  const slow = (shape: Shape): RunResult => {
    const r = shaped(shape);
    r.stages[1]!.status = 'warning';
    if (r.status === 'passed') r.status = 'warning';
    return r;
  };
  assert.equal(fixedBy(openAlert('Checkout'), slow('pass')), 'run');
  assert.equal(transition(openAlert('Checkout'), slow('pass')), 'recovery', 'a full run with a warning closes the alert');
  assert.equal(fixedBy(openAlert('Cart'), slow('blocked:Checkout')), 'stage');
  assert.equal(transition(openAlert('Cart'), slow('blocked:Checkout')), 'recovery');
  assert.equal(fixedBy(openAlert('Checkout', { loginStage: 'Checkout' }), slow('login')), 'login');
  assert.equal(transition(openAlert('Checkout', { loginStage: 'Checkout' }), slow('login')), 'recovery', 'a slow stage before the login works');
  // R5 also holds where no guest was ever seen to get through the checkout: the login is all there is to see.
  assert.equal(fixedBy(openAlert('Checkout', { guestPassed: ['Website', 'Cart'] }), shaped('login')), 'login');
  assert.equal(loginStage(openAlert('Checkout', { guestPassed: ['Website', 'Cart'] }), shaped('login')), 'Checkout');
  assert.equal(transition(journeyState({ loginStage: 'Checkout' }), shaped('login')), undefined, 'nothing open, nothing to close');
});

test('rule table: the login notice is for a checkout a guest got through, once, and closes what it hides', () => {
  assert.equal(loginStop(shaped('login')), 'Checkout');
  assert.equal(loginStop(shaped('blocked:Checkout')), undefined);
  assert.equal(loginStop(shaped('pass')), undefined);
  // R6
  assert.equal(loginNotice(journeyState(), shaped('login')), 'plain');
  assert.equal(loginNotice(openAlert('Checkout'), shaped('login')), 'closes');
  assert.equal(loginNotice(openAlert('Payment'), shaped('login')), 'closes');
  assert.equal(loginNotice(openAlert('Cart'), shaped('login')), 'plain', 'that alert gets its "working again" in the same run');
  assert.equal(loginNotice(journeyState({ loginStage: 'Checkout' }), shaped('login')), undefined, 'told once');
  assert.equal(loginNotice(undefined, shaped('login')), undefined, 'login required since the first run');
  assert.equal(loginNotice(journeyState({ guestPassed: ['Website', 'Cart'] }), shaped('login')), undefined, 'no guest was seen to get through the checkout');
  assert.equal(loginNotice(openAlert('Checkout', { guestPassed: ['Website', 'Cart'] }), shaped('login')), undefined, 'a checkout that only ever failed is no proof');
  assert.equal(loginNotice(journeyState(), shaped('blocked:Checkout')), undefined, 'any other "not tested" is not a login');
  assert.equal(loginNotice(journeyState(), shaped('pass')), undefined);
  // The mark: set without a word when no guest was seen to get through the checkout, kept until one does.
  assert.equal(loginStage(undefined, shaped('login')), 'Checkout');
  assert.equal(loginStage(journeyState(), shaped('login')), undefined, 'a checkout a guest got through waits for the notice');
  assert.equal(loginStage(journeyState({ loginStage: 'Checkout' }), shaped('login')), 'Checkout');
  assert.equal(loginStage(journeyState({ loginStage: 'Checkout' }), shaped('fail:Cart')), 'Checkout');
  assert.equal(loginStage(journeyState({ loginStage: 'Checkout' }), shaped('blocked:Website')), 'Checkout');
  assert.equal(loginStage(journeyState({ loginStage: 'Checkout' }), shaped('fail:Checkout')), 'Checkout', 'the login page failed: still a login shop');
  assert.equal(loginStage(journeyState({ loginStage: 'Checkout' }), shaped('fail:Payment')), undefined, 'a guest got through the checkout');
  assert.equal(loginStage(journeyState({ loginStage: 'Checkout' }), shaped('pass')), undefined);
  const warned = shaped('fail:Payment');
  warned.stages[2]!.status = 'warning';
  assert.equal(loginStage(journeyState({ loginStage: 'Checkout' }), warned), undefined, 'a slow checkout a guest got through clears it too');
  // Stages a guest got through: those of this run, and for what failed or was not reached, what was seen before.
  assert.deepEqual(guestPassedStages(undefined, shaped('pass')), TABLE_STAGES);
  assert.deepEqual(guestPassedStages(undefined, shaped('login')), ['Website', 'Cart']);
  assert.deepEqual(guestPassedStages(journeyState(), shaped('login')), TABLE_STAGES);
  assert.deepEqual(guestPassedStages(journeyState(), shaped('fail:Website')), TABLE_STAGES);
  assert.deepEqual(guestPassedStages(undefined, shaped('fail:Checkout')), ['Website', 'Cart'], 'a stage that failed is no proof that a guest can buy');
  assert.deepEqual(guestPassedStages(undefined, warned), ['Website', 'Cart', 'Checkout'], 'a stage with a warning is');
});

test('rule table: state written by 0.1.1 has no new fields and gets sensible defaults', () => {
  const old = (status: 'passed' | 'failed' | 'warning', alerted?: 'failure' | 'recovery'): JourneyState => ({ status, since: '', lastRunAt: '', lastRunId: '', alerted });
  assert.equal(loginNotice(old('passed', 'recovery'), shaped('login')), 'plain', 'a journey that passed had its checkout tested');
  assert.equal(loginNotice(old('failed', 'failure'), shaped('login')), undefined, 'which stage failed is not known: no notice');
  assert.equal(loginStage(old('failed', 'failure'), shaped('login')), 'Checkout');
  assert.equal(transition(old('failed', 'failure'), shaped('login')), 'recovery', 'no guest was seen to buy: the login is the healthy result');
  assert.equal(transition({ ...old('warning', 'failure'), loginStage: 'Checkout' }, shaped('login')), 'recovery');
  assert.equal(transition(old('failed', 'failure'), shaped('pass')), 'recovery');
  assert.equal(transition(old('failed', 'failure'), shaped('fail:Cart')), undefined);
  assert.equal(transition(old('passed'), shaped('fail:Cart')), 'failure');
  assert.deepEqual(guestPassedStages(old('passed'), shaped('blocked:Cart')), TABLE_STAGES);
  // A last run with a warning and no "not tested since" was a full run: every stage was tested.
  assert.equal(loginNotice(old('warning'), shaped('login')), 'plain');
  assert.equal(loginNotice({ ...old('warning'), untestedSince: '2026-03-01T08:00:00Z' }, shaped('login')), undefined);
  // An alert that is open without a remembered stage never gets one: a later failure is not the fault that was alerted.
  assert.equal(outageStage(old('failed', 'failure'), shaped('fail:Cart')), undefined);
  assert.equal(outageStage(old('passed'), shaped('fail:Cart')), 'Cart');
});

test('rule table: stage names stored in another report language are dropped, not compared', () => {
  const stored = openAlert('Ταμείο', { lang: 'el', loginStage: 'Ταμείο', loginReminded: true, guestPassed: ['Ιστοσελίδα'] });
  assert.equal(inLanguage(stored, 'el'), stored);
  const now = inLanguage(stored, 'en')!;
  assert.deepEqual([now.failedStage, now.loginStage, now.guestPassed, now.alerted, now.loginReminded], [undefined, undefined, [], 'failure', true]);
  const unknown = journeyState({ loginStage: 'Checkout' });
  assert.equal(inLanguage(unknown, 'es'), unknown, 'state without a language is taken as it is');
  assert.equal(inLanguage(undefined, 'en'), undefined);
});

test('the closing message of a login shop says what was seen, in English, Greek and Spanish', () => {
  const run = shaped('login');
  const says = {
    en: [/^✅ Shop: “.+”: the cart or the checkout page loads again and asks customers to log in$/, /JourneyGuard cannot test beyond the login\./, /working again|is back|as before/],
    el: [/^✅ Shop: Διαδρομή «.+»: το καλάθι ή το ταμείο φορτώνει ξανά και ζητά από τους πελάτες να συνδεθούν$/, /Το JourneyGuard δεν μπορεί να ελέγξει πέρα από τη σύνδεση\./, /λειτουργεί ξανά|επανήλθε|όπως πριν/],
    es: [/^✅ Shop: «.+»: el carrito o el proceso de compra vuelve a cargarse y pide a los clientes que inicien sesión$/, /JourneyGuard no puede comprobar más allá del inicio de sesión\./, /vuelve a funcionar|ha vuelto|como antes/],
  };
  for (const lang of ['en', 'el', 'es'] as const) {
    const msg = buildMessage(run, 'recovery', lang, { loginBack: true, downForMs: 3_600_000 });
    const [title, detail, generic] = says[lang];
    assert.equal(msg.kind, 'recovery', 'it closes the alert, as "working again" does');
    assert.match(msg.title, title!, lang);
    for (const body of [msg.text, msg.telegramHtml, msg.emailHtml]) {
      assert.match(body, detail!, lang);
      assert.doesNotMatch(body, generic!, lang);
    }
    assert.match(buildMessage(run, 'recovery', lang).title, generic!, lang);
    assert.doesNotMatch(buildMessage(run, 'recovery', lang).text, detail!, lang);
  }
});

test('the notice that a checkout now asks for a login reads the same in English, Greek and Spanish', () => {
  const run = fakeRun({ status: 'warning', inconclusive: true, failedStage: undefined, evidence: undefined });
  // What was seen comes first and is true for either page, then the two readings side by side: the owner's own change, or a broken page.
  const says = {
    en: /^The cart or the checkout page now asks a guest to log in\. .* Either you closed that page to guests yourself, in the settings of the shop or with a plugin: then nothing is wrong, .* Or you did not: then that page may be broken, .* open the cart and the checkout, and look at them now\.$/,
    el: /^Το καλάθι ή η σελίδα του ταμείου ζητά τώρα από τον επισκέπτη να συνδεθεί\. .* Είτε κλείσατε εσείς αυτή τη σελίδα για τους επισκέπτες, από τις ρυθμίσεις του καταστήματος ή με κάποιο plugin: τότε δεν υπάρχει πρόβλημα, .* Είτε δεν την κλείσατε: τότε αυτή η σελίδα μπορεί να έχει βλάβη, .* ελέγξτε τα τώρα\.$/,
    es: /^El carrito o la página del proceso de compra pide ahora a un invitado que inicie sesión\. .* O has cerrado tú esa página a los invitados, en los ajustes de la tienda o con un plugin: entonces no pasa nada, .* O no la has cerrado: entonces puede que esa página esté averiada, .* revísalos ahora\.$/,
  };
  const titles = new Set<string>();
  for (const lang of ['en', 'el', 'es'] as const) {
    const msg = buildMessage(run, 'login-started', lang);
    titles.add(msg.title);
    assert.equal(msg.kind, 'login-started');
    assert.match(msg.title, /^⚠️ /, lang);
    assert.match(msg.text.split('\n\n')[1]!, says[lang], lang);
    assert.match(msg.text, /JourneyGuard/, lang);
    assert.ok(msg.telegramHtml.includes(msg.title.replace(/&/g, '&amp;')) && msg.emailHtml.length > 0, lang);
    assert.doesNotMatch(msg.text, /Nothing is broken|Δεν υπάρχει βλάβη\.|No hay ninguna avería/, lang);
    // The journey's own name aside, nothing is left in English.
    if (lang !== 'en') assert.doesNotMatch(msg.text.split('\n\n')[1]!, /checkout|log in|guest/i, lang);
    if (lang === 'es') assert.doesNotMatch(msg.text, /antes de pagar|en el pago|formulario de pago/);
  }
  assert.equal(titles.size, 3);
  // True whether the last checkout test passed or failed: no claim that a guest could reach the form.
  assert.doesNotMatch(buildMessage(run, 'login-started', 'en').text, /Until the last check|could reach/);
  // When the notice closes an open alert it says that no "working again" follows; otherwise it does not.
  const closing = { en: /can no longer be confirmed as fixed.*No "working again" message will follow/s, el: /Δεν μπορεί πλέον να επιβεβαιωθεί ότι διορθώθηκε.*Δεν θα ακολουθήσει μήνυμα «λειτουργεί ξανά»/s, es: /ya no se puede confirmar como resuelto.*No habrá un mensaje de «vuelve a funcionar»/s };
  for (const lang of ['en', 'el', 'es'] as const) {
    const msg = buildMessage(run, 'login-started', lang, { closesAlert: true });
    assert.match(msg.text, closing[lang], lang);
    assert.match(msg.text.split('\n\n')[1]!, says[lang], lang);
    assert.ok(msg.telegramHtml.length > 0 && msg.emailHtml.includes('<br>'), lang);
    assert.doesNotMatch(buildMessage(run, 'login-started', lang).text, closing[lang], lang);
  }
  const cutOff = 'The checkout page is cut off where the checkout form belongs: the server stopped before it finished the page (often an add-on that ends the page early, or a PHP error)';
  assert.match(localizeError(cutOff, 'el'), /^Η σελίδα του ταμείου κόβεται/);
  assert.match(localizeError(cutOff, 'es'), /^La página del proceso de compra se corta/);
});

test("safe mode: the block checkout's own updates are told apart from an order", () => {
  const url = 'https://s.example/wp-json/wc/store/v1/checkout';
  assert.equal(isCheckoutUpdate('POST', `${url}?__experimental_calc_totals=true&_locale=site`, 'PUT'), true);
  assert.equal(isCheckoutUpdate('PUT', url), true);
  assert.equal(isCheckoutUpdate('POST', 'https://s.example/index.php?rest_route=/wc/store/v1/checkout', 'PUT'), true);
  // A plain POST places the order, whatever else the address says.
  assert.equal(isCheckoutUpdate('POST', url), false);
  assert.equal(isCheckoutUpdate('POST', `${url}?__experimental_calc_totals=true`), false);
  assert.equal(isCheckoutUpdate('POST', 'https://s.example/?wc-ajax=checkout', 'PUT'), false);
  // Both are stopped: an update would leave a draft order in the shop.
  assert.equal(orderRequestReason('POST', `${url}?__experimental_calc_totals=true`), 'WooCommerce checkout');
});
