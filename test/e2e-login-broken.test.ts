import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { shop, runWith, useDemoShop } from './helpers/demo.js';

useDemoShop();

describe('a broken checkout is never taken for a login requirement', () => {
  // "Guest checkout: no" is also what a shop says that creates the account at checkout, where guests
  // do get the form: on such a shop a missing form is an outage, never "log in first".
  // The same holds when the host shows PHP warnings: a warning is text in the checkout area, but it
  // is not WooCommerce's "log in first" sentence.
  const broken = [
    'no-form',
    'wiped',
    'wiped-no-params',
    'acct-no-form',
    'acct-cart-error',
    'acct-no-form-warning',
    'acct-no-form-warning-plain',
    'no-form-warning-no-params',
    'no-form-warning-plain-no-params',
    'acct-no-form-stray-text',
  ];
  // An uncaught PHP error as plain text below a long header, on a page that was cut off and on one
  // that an output handler closed all the same: a stack trace is never the "log in first" sentence.
  const fatal = ['acct-fatal-plain-cut-off', 'acct-fatal-plain'];
  // The server stopped while it was building the page and its last output is plain text where the
  // form belongs: in the browser that is the shape of the bare "log in first" sentence.
  const cutOff = ['acct-cut-off-text', 'cut-off-text-no-params'];
  // What the page itself tells about the fault is said; the rest is a form that did not appear.
  const expected: Record<string, RegExp> = {
    wiped: /there is no checkout on that page/,
    'wiped-no-params': /there is no checkout on that page/,
    'acct-cart-error': /Checkout refuses the cart/,
  };
  for (const shape of [...broken, ...fatal, ...cutOff]) {
    test(`a checkout page with neither a form nor a login requirement (${shape}) still fails`, async () => {
      const [run] = await runWith('none', [{ preset: 'woocommerce', options: { checkoutPath: `/login-checkout/${shape}/` } }], { timeout: '2s' });
      assert.equal(run!.status, 'failed', JSON.stringify(run!.stages, null, 2));
      assert.equal(run!.failedStage, 'Checkout');
      assert.notEqual(run!.inconclusive, true);
      assert.match(run!.stages.find((s) => s.name === 'Checkout')!.error!, cutOff.includes(shape) ? /cut off where the checkout form belongs/ : fatal.includes(shape) ? /Page shows an error: PHP fatal error/ : expected[shape] ?? /Element not visible/);
      assert.equal(run!.info.loginRequired, undefined);
      assert.ok(!run!.hints.some((h) => h.id === 'login-required'));
    });
  }

  test('the cut-off pages have no closing html tag, and the login pages have one', async () => {
    const body = async (shape: string) => (await fetch(`${shop.url}/login-checkout/${shape}/`, { headers: { cookie: 'demo_cart=1' } })).text();
    for (const shape of [...cutOff, 'acct-fatal-plain-cut-off']) assert.doesNotMatch(await body(shape), /<\/html>/i, shape);
    for (const shape of ['required-bare', 'required-no-params', 'required-warning-plain', 'acct-fatal-plain']) assert.match(await body(shape), /<\/html>\s*$/, shape);
    assert.match(await body('required-script-after-html'), /<\/html>\s*<script>[^<]+<\/script>\s*$/, 'the tag is there, but not at the end');
  });
});
