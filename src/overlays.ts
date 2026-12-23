import type { Locator, Page } from 'playwright';

/**
 * Cookie-consent banners and newsletter pop-ups cover "add to cart" and "send" on many shops. A
 * customer closes them in a second; the monitor has to do the same or every click times out.
 * Consent is always refused ("necessary only"), so the monitor never switches on tracking.
 */
const CONSENT_REJECT = [
  '#CybotCookiebotDialogBodyButtonDecline',
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll',
  '#onetrust-reject-all-handler',
  '.cky-btn-reject',
  '.cmplz-btn.cmplz-deny',
  '#cookie_action_close_header_reject',
  '.cli_action_button[data-cli_action="reject"]',
  '#cn-refuse-cookie',
  '.moove-gdpr-infobar-reject-btn',
  '.iubenda-cs-reject-btn',
  '#didomi-notice-disagree-button',
  '[data-testid="uc-deny-all-button"]',
  '#shopify-pc__banner__btn-decline',
];
/** Close buttons of common pop-up and newsletter plugins (Popup Maker, Elementor, Klaviyo, Mailchimp, Magnific). */
const POPUP_CLOSE = [
  '.pum-active .pum-close',
  '.elementor-popup-modal .dialog-close-button',
  '.klaviyo-close-form',
  '.mc-closeModal',
  '.mfp-ready .mfp-close',
  '.sgpb-popup-close-button-1',
];

/**
 * Looks for one thing to dismiss: a known reject or close button, or, inside an element that is
 * clearly a cookie banner, a button labelled "reject" / "necessary only" in English or Greek.
 * Marks it so Playwright can click it like a person would.
 */
function findDismissible(selectors: string[]): string | null {
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
  };
  // Some consent tools (Usercentrics) draw their dialog inside a shadow root.
  const roots: ParentNode[] = [document];
  for (const el of Array.from(document.querySelectorAll('*'))) if (el.shadowRoot) roots.push(el.shadowRoot);
  const all = (sel: string) => roots.flatMap((r) => Array.from(r.querySelectorAll(sel)));
  all('[data-journeyguard-dismiss]').forEach((el) => el.removeAttribute('data-journeyguard-dismiss'));
  const mark = (el: Element, why: string) => {
    el.setAttribute('data-journeyguard-dismiss', '');
    return why;
  };
  for (const sel of selectors) {
    const el = all(sel).find(visible);
    if (el) return mark(el, sel);
  }
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ').replace(/\s+/g, ' ').trim();
  const REJECT =
    /^(?:reject(?: all)?(?: cookies)?|reject non-essential(?: cookies)?|decline(?: all)?|deny(?: all)?|refuse(?: all)?|only (?:necessary|essential|required)(?: cookies)?|(?:necessary|essential|required) (?:cookies )?only|accept (?:only )?(?:necessary|essential)(?: cookies)?(?: only)?|use (?:only )?necessary cookies(?: only)?|continue without accepting|απορριψη(?: ολων| μη απαραιτητων)?(?: cookies)?|απορριπτω|αρνηση(?: ολων)?|μονο (?:τα )?(?:απαραιτητα|αναγκαια|βασικα)(?: cookies)?|αποδοχη (?:μονο )?(?:των )?απαραιτητων|συνεχεια χωρισ αποδοχη)$/;
  const banners = all('[id*=cookie i], [class*=cookie i], [id*=consent i], [class*=consent i], [id*=gdpr i], [class*=gdpr i], [aria-label*=cookie i]').filter(visible);
  for (const banner of banners) {
    const button = Array.from(banner.querySelectorAll('button, a, [role=button]')).find(
      (b) => visible(b) && REJECT.test(plain((b as HTMLElement).innerText || b.getAttribute('aria-label') || '')),
    );
    if (button) return mark(button, `cookie banner: ${plain((button as HTMLElement).innerText).slice(0, 40)}`);
  }
  return null;
}

/**
 * Finds a way to close whatever lies on top of a control: an X or a "close" / "no thanks" button in
 * the pop-up itself. Never a button that agrees to something, never a link that leads elsewhere, and
 * never the X that takes a product out of the cart: a basket that slides over the page has one per line.
 */
function findCloseButton(target: Element): boolean {
  const box = target.getBoundingClientRect();
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  if (!top || target.contains(top) || top.contains(target)) return false;
  let layer: Element = top;
  for (let el: Element | null = top; el && el !== document.body && !el.contains(target); el = el.parentElement) layer = el;
  document.querySelectorAll('[data-journeyguard-dismiss]').forEach((el) => el.removeAttribute('data-journeyguard-dismiss'));
  const plain = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ').replace(/\s+/g, ' ').trim();
  const CLOSE = /^(?:x|×|✕|✖|✗|close(?: (?:this )?(?:popup|pop-up|dialog|window|modal))?|dismiss|no,? thanks|not now|κλεισιμο|οχι,? ευχαριστω|οχι τωρα|cerrar|no,? gracias|ahora no)$/;
  for (const el of [layer, ...Array.from(layer.querySelectorAll('*'))]) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const href = el.closest('a')?.getAttribute('href');
    if (href && !/^(?:#|javascript:)/i.test(href)) continue;
    // What a control calls itself comes before the sign drawn on it.
    const names = [el.getAttribute('aria-label'), el.getAttribute('title')].map(plain).filter(Boolean);
    const text = plain((el as HTMLElement).innerText);
    if (!(names.length ? names.every((n) => CLOSE.test(n)) : CLOSE.test(text))) continue;
    // A bare X says nothing about what it closes: inside a basket, or next to other words, it may remove a line.
    if (!names.length && /^[x×✕✖✗]$/.test(text)) {
      const control = el.closest('button, a, [role=button]') ?? el;
      const around: string[] = [];
      for (let up: Element | null = control; up && layer.contains(up); up = up.parentElement) around.push(`${up.id} ${up.getAttribute('class') ?? ''} ${up.getAttribute('aria-label') ?? ''}`);
      if (/cart|basket|item|product|remove|delete/i.test(around.join(' '))) continue;
      if (Array.from(control.parentElement?.childNodes ?? []).some((n) => n.nodeType === 3 && plain(n.textContent) !== '')) continue;
    }
    el.setAttribute('data-journeyguard-dismiss', '');
    return true;
  }
  return false;
}

/** Tries to close a pop-up nobody told JourneyGuard about, the way a visitor would: its X, then the Escape key. */
export async function closeWhatCovers(page: Page, target: Locator): Promise<void> {
  if (await target.evaluate(findCloseButton, undefined, { timeout: 2_000 }).catch(() => false)) {
    await page.locator('[data-journeyguard-dismiss]').first().click({ timeout: 2_000 }).catch(() => undefined);
  } else {
    await page.keyboard.press('Escape').catch(() => undefined);
  }
  // Pop-ups fade out.
  await page.waitForTimeout(600);
}

/** Closes consent banners and pop-ups that are on screen now. Never throws; returns what it closed. */
export async function dismissOverlays(page: Page, budgetMs = 4_000): Promise<string[]> {
  const closed: string[] = [];
  const deadline = Date.now() + budgetMs;
  // A banner and a pop-up can be stacked, so look again after each click.
  for (let i = 0; i < 3 && Date.now() < deadline; i++) {
    const found = await page.evaluate(findDismissible, [...CONSENT_REJECT, ...POPUP_CLOSE]).catch(() => null);
    if (!found) break;
    const clicked = await page
      .locator('[data-journeyguard-dismiss]')
      .first()
      .click({ timeout: Math.max(500, Math.min(2_000, deadline - Date.now())) })
      .then(() => true)
      .catch(() => false);
    if (!clicked) break;
    closed.push(found);
    await page.waitForTimeout(250);
  }
  return closed;
}
