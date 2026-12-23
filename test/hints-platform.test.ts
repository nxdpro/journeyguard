import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { optionWarnings } from './helpers/options.js';
import { diagnose, rewordHints, RULE_IDS } from '../src/diagnose.js';
import { PRESET_OPTIONS } from '../src/presets/index.js';
import type { Language, RunResult } from '../src/types.js';

const LANGS: Language[] = ['en', 'el', 'es'];
const APACHE = 'Not Found The requested URL was not found on this server.';
const failed = (error: string, platform?: string, textSample = ''): RunResult => ({
  id: 'r', siteId: 's', siteName: 'S', siteUrl: 'https://s.example', journeyId: 'j', journeyName: 'J', status: 'failed', startedAt: '2026-12-22T10:00:00.000Z', durationMs: 1, attempts: 1,
  failedStage: 'Products', stages: [{ name: 'Products', status: 'failed', durationMs: 1, steps: [], error }], info: platform ? { platform } : {}, hints: [],
  evidence: { consoleErrors: [], failedRequests: [], textSample },
});

/** Faults of any site, whatever it runs on, and the hint each of them brings. */
const ANYWHERE: [string, string, string?][] = [
  ['wrong-address', 'The site sends visitors to another address, which does not open: http://old.example (ERR_NAME_NOT_RESOLVED)'],
  ['redirect-loop', 'The page redirects in an endless loop (ERR_TOO_MANY_REDIRECTS): https://s.example/'],
  ['permalinks', 'HTTP 404 on https://s.example/a/', APACHE],
  ['not-found', 'HTTP 404 on https://s.example/a/', 'This page could not be found.'],
];
const OTHERS: Record<string, RegExp> = {
  PrestaShop: /WordPress|WooCommerce|OpenCart|Shopify/,
  OpenCart: /WordPress|WooCommerce|PrestaShop|Shopify/,
  Shopify: /WordPress|WooCommerce|PrestaShop|OpenCart|htaccess/,
};

describe('hints for a fault that any site can have', () => {
  test('on PrestaShop, OpenCart and Shopify they name the menus of that platform and no other, for every reader', () => {
    for (const [id, error, text] of ANYWHERE) {
      for (const [platform, others] of Object.entries(OTHERS)) {
        const run = failed(error, platform, text);
        run.hints = diagnose(run, 'en');
        assert.equal(run.hints[0]?.id, id, `${platform}: ${error}`);
        for (const lang of LANGS) {
          assert.doesNotMatch(JSON.stringify(diagnose(run, lang)), others, `${platform}, ${lang}: ${id}`);
          assert.deepEqual(rewordHints(run, lang), diagnose(run, lang), 'reworded for a reader as if it was made for them');
        }
      }
    }
  });

  test('where the platform is not known, what is said about WordPress or WooCommerce is said as a condition', () => {
    const IF = /(?:In WordPress|If it is the cart or the checkout of a WooCommerce shop|Στο WordPress|Αν πρόκειται για το καλάθι ή το ταμείο ενός καταστήματος WooCommerce|En WordPress|Si es el carrito o el pago de una tienda WooCommerce)[^.]*/g;
    for (const [id, error, text] of ANYWHERE) {
      for (const lang of LANGS) {
        const hint = diagnose(failed(error, undefined, text), lang)[0]!;
        assert.equal(hint.id, id);
        assert.doesNotMatch(hint.detail.replace(IF, ''), /WordPress|WooCommerce/, `${lang}: ${id}`);
      }
    }
  });

  test('every rule has its own id: a stored hint is found again by it', () => {
    assert.deepEqual(RULE_IDS.filter((id, i) => RULE_IDS.indexOf(id) !== i), []);
  });

  test('no delivery: the option of each preset, and the menus of its platform', () => {
    const [woo, presta, opencart] = [
      failed('The shop offers no delivery option to 3035 (CY), so customers there cannot complete an order'),
      failed('The checkout offers no way of delivery for the test address', 'PrestaShop'),
      failed('The checkout offers no way of delivery for the test address', 'OpenCart'),
    ].map((run) => diagnose(run)[0]!);
    for (const hint of [woo, presta, opencart]) assert.equal(hint!.id, 'no-delivery');
    assert.match(woo!.detail, /deliverTo.*WooCommerce › Settings › Shipping/);
    assert.match(presta!.detail, /Shipping › Carriers.*"guest"/);
    assert.match(opencart!.detail, /Extensions › Shipping.*"guest"/);
    for (const hint of [presta, opencart]) assert.doesNotMatch(hint!.detail, /deliverTo|WooCommerce/);
  });
});

describe('the option deliverTo', () => {
  test('is known to the woocommerce preset only', () => {
    for (const [preset, options] of Object.entries(PRESET_OPTIONS)) assert.equal(options.includes('deliverTo'), preset === 'woocommerce', preset);
  });

  test('a value that names no address is said when the file is read, not only after the first check', () => {
    for (const deliverTo of ['CY 3035', 'es:m 28013', ' GR  105 63 ', undefined, null, '']) assert.deepEqual(optionWarnings('woocommerce', { deliverTo }), [], String(deliverTo));
    for (const deliverTo of [3035, 'Limassol', '3035', { country: 'CY' }]) {
      const [warning, ...rest] = optionWarnings('woocommerce', { deliverTo });
      assert.match(warning!, /^sites\[0\]\.journeys\[0\]\.options\.deliverTo: .*country code and a postcode, e\.g\. "CY 1065"/, String(deliverTo));
      assert.deepEqual(rest, []);
    }
  });
});
