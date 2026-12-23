import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { loadConfig } from '../src/config.js';
import { runSetup } from '../src/setup.js';
import type { Language } from '../src/types.js';
import { shops, useOpenCart } from './helpers/opencart-shop.js';
import { shop as prestashop, usePrestaShop } from './helpers/prestashop-shop.js';
import { assertReads, LANGS, withReaders, type Message, type Readers } from './helpers/readers.js';

usePrestaShop();
useOpenCart();

/** The two platforms with the modes of their test shops that mean the same. */
const SHOPS = [
  {
    preset: 'prestashop',
    name: 'PrestaShop',
    url: () => prestashop.url,
    set: (mode: 'fine' | 'broken' | 'cart' | 'login') => prestashop.setMode(({ fine: 'none', broken: 'login-crash', cart: 'cart-lost', login: 'login' } as const)[mode]),
    others: /WooCommerce|WordPress|Shopify|OpenCart|fillCheckout|Guest Checkout/,
  },
  ...([3, 4] as const).map((v) => ({
    preset: 'opencart',
    name: `OpenCart ${v}`,
    url: () => shops[v].url,
    set: (mode: 'fine' | 'broken' | 'cart' | 'login') => shops[v].setMode(({ fine: 'none', broken: 'login-cut', cart: 'cart-lost', login: 'guest-off' } as const)[mode]),
    others: /WooCommerce|WordPress|Shopify|PrestaShop|createGuest/,
  })),
];

for (const s of SHOPS) {
  describe(`${s.name}: a shop that requires an account, and its alerts`, () => {
    /** Nothing about another platform, for any reader. */
    const own = (sent: Record<Language, Message[]>) => {
      for (const lang of LANGS) for (const m of sent[lang]) assert.doesNotMatch(`${m.title}\n${m.text}`, s.others, lang);
    };
    const play = async (r: Readers, mode: Parameters<typeof s.set>[0]) => {
      s.set(mode);
      const result = await r.run();
      own(result.sent);
      return result;
    };

    test('known as a login shop: silent, the login page breaks and comes back (R5), a fault in the cart, one reminder (R8)', async () => {
      await withReaders(s.url(), { preset: s.preset }, 'el', async (r) => {
        const first = await play(r, 'login');
        assert.deepEqual([first.run.info.loginRequired, first.events], [true, []], JSON.stringify(first.run.stages));
        const broken = await play(r, 'broken');
        assert.deepEqual([broken.run.failedStage, broken.events], ['Ταμείο', ['failure']]);
        const back = await play(r, 'login');
        assert.deepEqual(back.events, ['recovery']);
        assert.match(back.sent.en[0]!.title, /the cart or the checkout page loads again and asks customers to log in/);
        assert.match(back.sent.en[0]!.text, /JourneyGuard cannot test beyond the login\./);
        assert.match(back.sent.el[0]!.title, /φορτώνει ξανά και ζητά από τους πελάτες να συνδεθούν/);
        assert.match(back.sent.es[0]!.title, /vuelve a cargarse y pide a los clientes que inicien sesión/);
        assert.deepEqual((await play(r, 'cart')).events, ['failure']);
        assert.match((await play(r, 'login')).sent.en[0]!.title, /working again/);
        await r.aDayLater();
        const reminder = await play(r, 'login');
        assert.deepEqual(reminder.events, ['untested']);
        assert.match(reminder.sent.en[0]!.title, /only checked up to the checkout login/);
        assert.match(reminder.sent.el[0]!.title, /μόνο μέχρι τη σύνδεση στο ταμείο/);
        assert.match(reminder.sent.es[0]!.title, /solo se comprueba hasta el inicio de sesión/);
        assert.deepEqual((await play(r, 'login')).events, [], 'told once');
      });
    });

    test('a guest got through before, although the payment stage is not tested: the login notice, once (R6), and it closes an open alert', async () => {
      await withReaders(s.url(), { preset: s.preset }, 'en', async (r) => {
        assert.deepEqual((await play(r, 'fine')).run.status, 'passed');
        assert.deepEqual((await play(r, 'broken')).events, ['failure']);
        const notice = await play(r, 'login');
        assert.deepEqual(notice.events, ['login-started']);
        assert.match(notice.sent.en[0]!.text, /Either you closed that page to guests yourself.*Or you did not[\s\S]*can no longer be confirmed as fixed/);
        assert.deepEqual((await play(r, 'login')).events, []);
      });
    });
  });

  test(`${s.name}: the setup wizard writes a file with this preset that loads without a warning`, async () => {
    s.set('fine');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-setup-'));
    try {
      const result = await runSetup({
        configFile: path.join(dir, 'journeyguard.yml'),
        url: s.url(),
        interactive: false,
        prompter: { ask: async (_question, fallback) => fallback ?? '', say: () => undefined, close: () => undefined },
      });
      const config = await loadConfig(result.configFile, parseEnv(await readFile(result.envFile, 'utf8')) as NodeJS.ProcessEnv);
      assert.deepEqual(config.sites[0]!.journeys.map((j) => j.preset), ['website', s.preset, 'contact-form']);
      assert.deepEqual(config.warnings, []);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test('PrestaShop: the reminder of a shop that hides its prices asks nobody to let the monitor through (R8)', async () => {
  await withReaders(prestashop.url, { preset: 'prestashop' }, 'el', async (r) => {
    prestashop.setMode('prices-hidden');
    assert.deepEqual((await r.run()).events, []);
    await r.aDayLater();
    const { events, sent } = await r.run();
    assert.deepEqual(events, ['untested']);
    assert.match(sent.en[0]!.title, /^ℹ️ .*cannot be checked without a login$/);
    assert.match(sent.el[0]!.title, /δεν μπορεί να ελεγχθεί χωρίς σύνδεση$/);
    assert.match(sent.es[0]!.title, /no se puede comprobar sin iniciar sesión$/);
    assert.match(sent.en[0]!.text, /Not checked: the cart, the checkout and the payment methods\./);
    for (const lang of LANGS) assert.doesNotMatch(sent[lang][0]!.text, /Let the monitor through|Επιτρέψτε στον έλεγχο|Deja pasar|WooCommerce|OpenCart/, lang);
    assert.deepEqual((await r.run()).events, [], 'told once');
  });
});

test('assertReads finds a word of another language', () => {
  assertReads('The checkout is broken', 'en', 'x');
  assert.throws(() => assertReads('The checkout is broken: Ταμείο', 'en', 'x'));
  assert.throws(() => assertReads('Το ταμείο: the page is gone', 'el', 'x'));
  assert.throws(() => assertReads('La página está rota: not reached', 'es', 'x'));
});
