import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { attributes, elements, findTag, tagPlace, tags, without, withoutTags } from '../src/markup.js';
import { detectFromHtml, findContactPath, hasContactForm } from '../src/detect.js';
import { diagnose } from '../src/diagnose.js';
import { localizeError } from '../src/i18n.js';
import { orderRequestReason } from '../src/safety.js';
import { clean, redact } from '../src/util.js';
import { withoutSecrets } from '../src/alerts/channels.js';
import { bounceOfReplyTo, classify, messageContains } from '../src/inbox.js';
import { observePayments } from '../src/payments.js';
import { assertFinished, assertNotLimited, errorPageLabel, finishedByServer, noBrokenAssets, oneLine, Opened, pageError, plain, spreadFirst } from '../src/presets/common.js';
import { asksForAccount, methodSeparator, productKey, readAddAnswer, readCartPage } from '../src/presets/opencart.js';
import { combinations, isVirtual, rankProducts, readAddAnswer as readPrestaAnswer, readProductPage } from '../src/presets/prestashop.js';
import { assertNotKeptOut } from '../src/steps.js';
import { sentByClick, watchRequests } from '../src/presets/woocommerce.js';
import type { FailedRequest, RunResult, StepContext } from '../src/types.js';

describe('reading a page without a browser', () => {
  test('tags and their attributes, however they are written', () => {
    const [tag] = tags('<p><INPUT\n name = "group[1]" value=\'a > b\' checked data-x=1 />', 'input');
    assert.deepEqual({ ...attributes(tag!.text) }, { name: 'group[1]', value: 'a > b', checked: '', 'data-x': '1' });
    // A stray quotation mark holds nothing, and a tag that is never closed ends where the next one begins.
    assert.deepEqual([...tags("<input value=don't><input name=a <input name=b>", 'input')].map((t) => attributes(t.text).name), [undefined, 'a', 'b']);
    assert.equal(findTag('<inputs id="x"><input id="y">', 'input', (a) => a.id !== undefined)?.at, 15);
    assert.deepEqual(elements('<form>a</form><form>b', 'form'), ['<form>a</form>']);
    assert.equal(withoutTags('a <b>c</b>', ''), 'a c');
    assert.equal(without('a<head><title>t</title></HEAD>b<script>"<style>"</script >c<style>d', 'head', 'script', 'style'), 'abc<style>d');
    // The head is never closed here, which HTML allows. The script in it goes all the same.
    assert.equal(without('<head><script>1</script><body>a<script>2</script>b', 'head', 'script'), '<head><body>ab');
  });

  test('PrestaShop: the button, its state and the options', () => {
    const page = (button: string) => `<body><form id="add-to-cart-or-refresh"><select name="group[1]"><option value="1"><option value="2" selected></select><input type="radio" name="group[2]" value="7"><select name="other"><option value="9"></select>${button}</form>`;
    const read = readProductPage(page('<button data-button-action="add-to-cart" title="a > b" disabled>'));
    assert.deepEqual(read, { button: 'disabled', personalised: false, groups: { 'group[1]': ['1', '2'], 'group[2]': ['7'] } });
    assert.equal(readProductPage(page('<button class="disabled" data-button-action="add-to-cart">')).button, 'enabled');
    assert.equal(readProductPage(page('<button>')).button, 'none');
  });

  test('a contact link, a contact form, and what the shop runs on', () => {
    assert.equal(findContactPath('<a href="/x"><b>Shop</b></a><a class=c href="/p?a=1&amp;b=2"><i></i>Contact us</a>', 'https://a.example'), '/p?a=1&b=2');
    assert.equal(findContactPath('<a href="/x">Shop</a> contact <a href="#contact">Contact</a>', 'https://a.example'), undefined);
    // The settings of a cookie banner hold links as a text.
    const settings = (link: string) => `<script>var banner = {"text":"${link}"}</script><a href="/contact-us/">Contact us</a>`;
    for (const link of ['<a href=\\"https:\\/\\/a.example\\/contact\\">Contact us</a>', '<a href=\\u0022/contact\\u0022>Contact us</a>', "<a class=\\'x\\' href=\\'/contact\\'>Contact us</a>"]) {
      assert.equal(findContactPath(settings(link), 'https://a.example'), '/contact-us/', link);
    }
    assert.equal(hasContactForm('<form><input type="email" name="email"><textarea></textarea></form>'), true);
    assert.equal(hasContactForm('<form><input type="email" name="email"></form>'), false);
    assert.equal(detectFromHtml('<script>var a; var prestashop = {}</script>').platform, 'prestashop');
    assert.equal(detectFromHtml('<body class="home woocommerce-no-js">').platform, 'woocommerce');
    assert.equal(detectFromHtml('<meta name="generator" content="WordPress 6.9">').platform, 'wordpress');
  });
});

const run = (text: string): RunResult => ({
  id: 'r', siteId: 'a', siteName: 'A', siteUrl: 'https://a.example', journeyId: 'j', journeyName: 'J', status: 'failed', startedAt: '2026-12-22T10:00:00.000Z', durationMs: 1, attempts: 1,
  stages: [{ name: 'S', status: 'failed', durationMs: 1, steps: [], error: text.slice(0, 2_000) }], hints: [], info: {}, evidence: { consoleErrors: [], failedRequests: [{ url: text.slice(0, 2_000), method: 'GET', resourceType: 'xhr' }], textSample: text.slice(0, 1_400) },
});
const response = (body: string) => ({ text: async () => body }) as unknown as Parameters<typeof finishedByServer>[0];

/** A shop whose homepage is this page, too. */
const shopOf = (page: string) => {
  const answer = { status: () => 200, ok: () => true, headersArray: () => [], text: async () => page };
  return { baseUrl: 'https://a.example', timeoutMs: 1_000, siteHeaders: {}, page: { url: () => 'https://a.example/', request: { fetch: async () => answer } } } as unknown as StepContext;
};
const finished = (page: string, mark: RegExp | ((html: string) => number)) => assertFinished(shopOf(page), response(page) as Parameters<typeof assertFinished>[1], mark).catch(() => undefined);
const blocked = (page: string) => ({ status: () => 403, url: () => 'https://a.example/', allHeaders: async () => ({}), text: async () => page }) as unknown as Parameters<typeof assertNotKeptOut>[0];

// While an expression runs, no time limit works and no other site is checked. Each of these stood still
// for minutes, or would have, with one of the pages below.
const READERS: [string, (page: string) => unknown][] = [
  ['oneLine', oneLine],
  ['withoutTags', (p) => withoutTags(p)],
  ['without', (p) => without(p, 'head', 'script', 'style')],
  ['plain', plain],
  ['clean', (p) => clean(p)],
  ['redact', redact],
  ['errorPageLabel', (p) => errorPageLabel(p, p, p, p)],
  ['finishedByServer', (p) => finishedByServer(response(p), (page) => findTag(page, 'div', (a) => /\bwoocommerce\b/.test(a.class ?? ''))?.at ?? -1)],
  ['pageError', (p) => pageError(200, 'https://a.example/', p)],
  ['the end of a checkout page', (p) => finished(p, /<body\b/)],
  ['the end of a checkout page with a form', (p) => finished(p, tagPlace('form', (a) => a.id === 'customer-form'))],
  ['a step of the PrestaShop checkout', (p) => finished(p, tagPlace('section', (a) => !!a.id?.startsWith('checkout-')))],
  ['the page of a firewall', (p) => assertNotKeptOut(blocked(p))],
  ['PrestaShop homepage', tagPlace('body', (a) => a.id === 'index')],
  ['PrestaShop product page', readProductPage],
  ['PrestaShop answer', (p) => readPrestaAnswer(JSON.stringify({ hasError: true, errors: [p] }))],
  ['isVirtual', isVirtual],
  ['OpenCart cart page', readCartPage],
  ['OpenCart checkout', asksForAccount],
  ['OpenCart answer', (p) => readAddAnswer(JSON.stringify({ error: { warning: p } }))],
  ['methodSeparator', methodSeparator],
  ['productKey', (p) => productKey(`https://a.example/${p.slice(0, 1_000_000).replace(/[?#]/g, '')}`)],
  ['detectFromHtml', (p) => detectFromHtml(p)],
  ['findContactPath', (p) => findContactPath(p, 'https://a.example')],
  ['hasContactForm', hasContactForm],
  ['order request, address', (p) => orderRequestReason('POST', `https://a.example/${p}`)],
  ['order request, body', (p) => orderRequestReason('POST', 'https://a.example/wp-json/wc/store/v1/batch', p)],
  ['withoutSecrets', (p) => withoutSecrets(p.slice(0, 20_000), { type: 'email', smtp: 'smtp://u%40e.com:pppppp@h:25' })],
  ['localizeError', (p) => localizeError(p.slice(0, 2_000), 'el')],
  ['localizeError, a page with one sentence', (p) => localizeError(`The page shows nothing but "${p.slice(0, 2_000)}`, 'el')],
  ['localizeError, an address of the shop', (p) => localizeError(`The shop's own address https://a.example does not open (${p.slice(0, 2_000)}`, 'es')],
  ['diagnose', (p) => diagnose(run(p))],
  ['diagnose, an address of the shop', (p) => diagnose(run(`The shop's own address ${p}`))],
];
const UNITS = [
  '<', '<a ', '<input ', '<button ', '<select name="group[1]" ', '<select name="group[1]">', '<option value="1" ', '<form ', '<form id="form-register" ', '<div ', '<div class=', ' class="', ' class=text-danger', '<p class="text-danger" ', '>***<', '> ', '<script ', '<script>', '<script>var prestashop',
  '<meta generator ', '<body ', "<body id='", ' id="layout-error"', 'src=', '<a href="/x">', '<a href="/x" ', "<a href='&", '<b>', '<b> ', ' ', '\n', '/', '#', '"', "='", '="', 'smtp://a:', 'admin-ajax.php', '&module=ps_checkout&', '/checkouts/', '&action=', '/module/', 'Error: ', 'Notice: ', 'Warning: x on line 1 ', '" (HTTP 200 on ', '), and ', '<head>', '<style ', '<title>', '<h1 ', '<section id="checkout-', '<body id="index" ', '&#', 'a', '\u200e', '(offered: ', '; ', '<!--',
];

/** Under a second, in the best of three tries: the machine may be busy with other tests. */
async function quick(name: string, page: string, read: () => unknown): Promise<void> {
  let best = Infinity;
  for (let i = 0; i < 3 && best >= 1_000; i++) {
    const start = process.cpuUsage();
    await read();
    best = Math.min(best, process.cpuUsage(start).user / 1_000);
  }
  assert.ok(best < 1_000, `${name}: ${Math.round(best)} ms for ${JSON.stringify(page.slice(0, 40))}`);
}

describe('3 MB of tags that are never closed are read in under a second', () => {
  for (const [name, read] of READERS) {
    test(name, async () => {
      const look = async (unit: string, size: number) => {
        for (const page of [unit.repeat(size / unit.length), `<div${unit.repeat(size / unit.length)}`]) {
          await quick(name, page, () => read(page));
        }
      };
      // An expression that takes a second for this needs minutes for a whole page.
      for (const unit of UNITS) await look(unit, 200_000);
      for (const unit of ['<', '<a ', '<input ']) await look(unit, 3_000_000);
    });
  }

  test('a message of the mailbox', async () => {
    for (const unit of [...UNITS, 'to ', 'to:', 'to\t', '=?', '?= ', '=\n', 'a@', '--', '> ', 'recipient a@b ']) {
      const raw = Buffer.from(`From: a@b\n\n${unit.repeat(65_536 / unit.length)}`).subarray(0, 65_536);
      await quick('bounceOfReplyTo', unit, () => bounceOfReplyTo(raw, 'v@example.com'));
      await quick('classify', unit, () => classify(raw, 'v@example.com'));
      await quick('messageContains', unit, () => messageContains(raw, 'JGBCDFGHJKMN'));
    }
  });
});

// The harm can come from a loop as well: these took ten seconds and more for a page of 100 KB.
describe('thousands of different things on a page', () => {
  const page = (options: number, values: number) => {
    const list = Array.from({ length: values }, (_, i) => `<option value="${i}">`).join('');
    return `<form id="add-to-cart-or-refresh">${Array.from({ length: options }, (_, i) => `<select name="group[${i}]">${list}</select>`).join('')}<button data-button-action="add-to-cart" disabled></form>`;
  };

  test('options of a PrestaShop product', async () => {
    for (const [options, values] of [[2_000, 2], [30_000, 1], [20, 20_000]] as const) {
      const html = page(options, values);
      await quick(`${options} options`, html, () => combinations(readProductPage(html).groups, 24));
    }
    // Too many to try: nothing is said about the product. As many as a shop can have are tried.
    assert.deepEqual(combinations(readProductPage(page(2_000, 2)).groups, 24), { list: [], complete: false });
    const { list, complete } = combinations(readProductPage(page(10, 2)).groups, 24);
    assert.deepEqual([list.length, Object.keys(list[0]!).length, complete], [24, 10, false]);
  });

  test('products and categories of a shop', async () => {
    const address = (i: number) => `https://a.example/${i}-${'x'.repeat(200)}.html`;
    const products = Array.from({ length: 50_000 }, (_, i) => ({ url: address(i), add_to_cart_url: '/cart', price_amount: i % 7 }));
    await quick('rankProducts', '50,000 products', () => rankProducts(products, 3));
    await quick('spreadFirst', '50,000 products', () => assert.equal(spreadFirst(products).length, products.length));
    await quick('Opened', '50,000 pages', () => {
      const pages = new Opened();
      for (let i = 0; i < 50_000; i++) pages.note(address(i), 500, 'HTTP 500'), pages.allBroken(50_000);
    });
  });

  test('requests that a page sent before the monitor was asked to slow down', async () => {
    const failed = (host: string, status: number) => ({ url: `https://${host}/${'x'.repeat(200)}`, resourceType: 'xhr', method: 'GET', status });
    const ctx = (files: FailedRequest[]) => ({ baseUrl: 'https://a.example', failedRequests: () => files }) as unknown as StepContext;
    const others = Array.from({ length: 20_000 }, () => failed('a.example.evil.example', 429));
    await quick('assertNotLimited', '20,000 requests', () => assertNotLimited(ctx(others)));
    assert.throws(() => assertNotLimited(ctx([...others, failed('www.a.example', 429)])), /Rate limiting blocked the monitor \(HTTP 429\) on https:\/\/www\.a\.example/);
  });

  test('payment methods', async () => {
    const offered = (name: string, n: number) => ({ cart: 'x', methods: Array.from({ length: n }, (_, i) => ({ id: `${name}${i}`, label: `Card ${name}${i}` })) });
    const before = observePayments(undefined, offered('a', 5_000), '2026-12-22T10:00:00.000Z').memory;
    await quick('observePayments', '5,000 methods', () => observePayments(before, offered('b', 5_000), '2026-12-22T11:00:00.000Z'));
    assert.equal(observePayments(undefined, offered('a', 60), '2026-12-22T10:00:00.000Z').memory?.seen.length, 60);
  });

  test('requests of a WooCommerce product page', async () => {
    const heard: Record<string, (r: unknown) => void> = {};
    const page = { on: (event: string, listen: (r: unknown) => void) => void (heard[event] = listen), url: () => 'https://a.example/p/' };
    const run: Parameters<typeof watchRequests>[1] = {};
    watchRequests({ baseUrl: 'https://a.example', page } as unknown as StepContext, run);
    const click = { startedAt: Date.now(), doneAt: Date.now() + 60_000 };
    const ask = (path: string) => heard.request!({ url: () => `https://a.example/${path}`, method: () => 'POST', postData: () => null, resourceType: () => 'fetch', isNavigationRequest: () => false });
    await quick('watchRequests', '3,000 requests', () => {
      for (let i = 0; i < 3_000; i++) ask(`${'a'.repeat(20_000)}${i}`);
      for (let i = 0; i < 20; i++) sentByClick({ ...run, click });
    });
    ask('?wc-ajax=add_to_cart');
    assert.equal(sentByClick({ ...run, click }).at(-1)?.key, 'POST add_to_cart /');
    assert.equal(run.requests?.length, 500);
  });

  test('lost files, each from another address', async () => {
    const lost = (url: string, resourceType = 'script'): FailedRequest => ({ url, resourceType, method: 'GET', status: 404 });
    const step = noBrokenAssets();
    const look = (files: FailedRequest[]) => ('custom' in step ? step.custom({ baseUrl: 'https://a.example', failedRequests: () => files } as unknown as StepContext) : undefined);
    const files = Array.from({ length: 5_000 }, (_, i) => lost(`https://h${i}.example/a.js`));
    await quick('noBrokenAssets', '5,000 files', () => look(files));
    const cdn = ['a.js', 'b.js', 'c.css'].map((f) => lost(`https://cdn.example/${f}`, f.endsWith('css') ? 'stylesheet' : 'script'));
    await assert.rejects(async () => look([...files, ...cdn, lost('https://a.example/x.js')]), /4 script\/style file\(s\) failed to load, e\.g\. https:\/\/cdn\.example\/a\.js/);
  });
});
