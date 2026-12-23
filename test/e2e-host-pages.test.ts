import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../src/config.js';
import { Engine } from '../src/engine.js';
import { localizeError } from '../src/i18n.js';
import { errorPageLabel } from '../src/presets/common.js';
import { resolveSites } from '../src/resolve.js';
import type { RunResult } from '../src/types.js';
import { HOST_PAGES, SUSPENDED } from './helpers/host-pages.js';

let page = SUSPENDED;
let url: string;
let dir: string;
/** Another page for one address. */
let special: Record<string, string> = {};
const server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(special[req.url!] ?? page));

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  dir = await mkdtemp(path.join(os.tmpdir(), 'jg-host-page-'));
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await rm(dir, { recursive: true, force: true });
});

async function check(preset: string, folder = '', options = {}): Promise<RunResult> {
  const config = normalizeConfig({ settings: { dataDir: dir, timeout: '3s', retries: 0 }, sites: [{ name: 'Shop', url: url + folder, journeys: [{ preset, options }] }] });
  return (await new Engine(config, resolveSites(config), {}, { save: false, alert: false }).runAll())[0]!;
}

function isNamed(run: RunResult, what: string): void {
  assert.equal(run.status, 'failed', what);
  assert.equal(run.failedStage, run.stages[0]!.name, what);
  const error = run.stages[0]!.error ?? '';
  assert.match(error, /^Page shows an error: (?:Hosting account suspended|Domain expired|Default page of the web server)$/, what);
  assert.deepEqual(run.hints.map((h) => h.id), ['host-page'], what);
  for (const lang of ['el', 'es'] as const) assert.doesNotMatch(localizeError(error, lang), /suspended|expired|Default/, `${what}, ${lang}`);
}

// The server answers "200 OK", so nothing but the words tells that the site is gone.
describe('a page of the web host in place of the site', () => {
  for (const preset of ['website', 'woocommerce', 'shopify', 'prestashop', 'opencart', 'contact-form']) {
    test(`${preset}: fails at once and says why`, async () => {
      page = SUSPENDED;
      isNamed(await check(preset), preset);
    });
  }

  for (const [what, html] of Object.entries(HOST_PAGES)) {
    test(`${what} is recognised`, async () => {
      page = html;
      isNamed(await check('website'), what);
    });
  }

  test('a site that writes about such pages is no such page', () => {
    const article = 'How a small shop got its hosting back. '.repeat(60);
    for (const title of ['Welcome to nginx! A guide', 'Account suspended: what to do', 'Index of products', 'It works! Ten tips for your shop', 'Domain expired? Renew it here', 'Apache2 default pages and how to replace them']) {
      assert.equal(errorPageLabel(article, title, title), undefined, title);
      assert.equal(errorPageLabel(`${title} Our shop is open every day from nine to five.`, title, title), undefined, title);
    }
    assert.equal(errorPageLabel('It works! Our new shop is open.', 'Shop', 'It works!'), undefined);
    // An entry of a menu on a short page, and an article with its question in the heading.
    assert.equal(errorPageLabel('Home\nShop\nContact\nHelp\nLost password\nAccount suspended\nIIS Windows\nOpening hours', 'Help', 'Help'), undefined);
    for (const title of ['Your domain has expired: what now?', 'This domain has expired? Renew it here', 'Welcome to nginx on Docker!']) {
      assert.equal(errorPageLabel(`${title}\nRead on.`, `${title} | Web Studio`, title), undefined, title);
    }
  });

  test('a page of the host that says it further down, or in more words', () => {
    assert.equal(errorPageLabel('HostCo\n\nAccount suspended\n\nPlease contact billing.', 'shop.example', 'HostCo'), 'Hosting account suspended');
    for (const said of ['This domain name has expired and is pending renewal or deletion.', 'This domain has expired, please contact your registrar', 'Your domain has expired.']) {
      assert.equal(errorPageLabel(said, 'shop.example', ''), 'Domain expired', said);
    }
  });

  test('a folder that is open on purpose is fine; the folder of the site itself is not', async () => {
    const listing = (folder: string) => `<html><head><title>Index of ${folder}</title></head><body><h1>Index of ${folder}</h1><ul><li><a href="manual.pdf">manual.pdf</a></li></ul></body></html>`;
    page = '<html><head><title>Shop</title></head><body><h1>Shop</h1><p>Welcome</p></body></html>';
    special = { '/downloads/': listing('/downloads'), '/shop/': listing('/shop'), [encodeURI('/το κατάστημα/')]: listing('/το κατάστημα/') };
    try {
      const run = await check('website', '', { pages: ['/downloads/'] });
      assert.notEqual(run.status, 'failed', JSON.stringify(run.stages));
      isNamed(await check('website', '/shop/'), 'a shop in a folder of its own');
      isNamed(await check('website', '/το κατάστημα/'), 'a folder with a Greek name and a space');
    } finally {
      special = {};
    }
  });
});
