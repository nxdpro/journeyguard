import http from 'node:http';

/**
 * A tiny shop that mimics WooCommerce markup, used by `journeyguard demo` and the test suite.
 * Break modes simulate the silent failures JourneyGuard exists to catch.
 */
export const BREAK_MODES = [
  'none',
  'checkout',
  'add-to-cart',
  'payment',
  'cart-session',
  'contact',
  'down',
  'flaky-checkout',
  'rest-closed',
  'no-delivery',
  'popup',
  'popup-at-once',
  'coming-soon',
  'checkout-script',
  'checkout-page',
  'cart-cached',
  'cart-lost',
  'cart-refused',
  'redirect-loop',
  'permalinks',
  'page-gone',
  'wrong-address',
  'no-price',
  'optional-field-dead',
  'optional-field-crash',
  'optional-field-ajax-crash',
  'button-gone',
  'coming-soon-classic',
  'mini-cart-crash',
  'mini-cart-wrong-page',
  'blocks-no-payment',
  'order-review-crash',
  'order-review-stale',
  'cart-service-down',
  'optional-field-dead-polling',
  'points-button-gone',
  'steps-no-payment',
  'steps-review-crash',
  'payment-hidden',
  'payment-greek',
  'email-hidden',
  'blocks-email-hidden',
  'blocks-payment-hidden',
  'steps-email-hidden',
  'payment-list-hidden',
  'order-button-hidden',
  'no-location-no-payment',
  'steps-script-gone',
  'no-checkout-button',
  'blocks-no-checkout-button',
  'login-redirect-broken',
  'no-way-to-checkout',
  'password-checkout',
  'password-cart',
  'steps-order-transparent',
  // Not outages, but situations that must not raise false alarms:
  'redirect-to-cart',
  'contact-spam',
  'contact-invalid',
  'contact-robot',
  'free-order',
  'login-required',
  'cookie-banner',
  'firewall',
  'rest-firewall',
  'required-field',
  'required-field-everywhere',
  'required-field-by-script',
  'catalogue',
  'min-order',
  'delivery-after-address',
  'delivery-by-area',
  'popup-closable',
  'optional-field',
  'required-field-in-page',
  'holiday-notice',
  'blocks',
  'mini-cart',
  'order-review-slow',
  'order-review-firewall',
  'sold-out-first',
  'catalogue-snippet',
  'catalogue-no-price',
  'no-location',
  'visitor-abroad',
  'label-over-field',
  'words-over-field',
  'side-basket',
  'partner-widget',
  'floating-bar',
  'steps-checkout',
  'steps-login-first',
  'to-checkout',
  'to-checkout-rest-closed',
  'to-checkout-blocks',
  'countdown-notice',
  'points-line',
  'delivery-cyprus-only',
  'delivery-none-abroad',
  'own-pay-button',
  'own-pay-button-only',
  'blocks-own-pay-button',
  'payment-after-address',
  'blocks-payment-after-address',
  'payment-not-abroad',
  'payment-elsewhere-only',
  'login-redirect',
  'login-redirect-cart',
  'login-redirect-script',
  'cart-own-checkout-link',
  'cart-minimum-no-button',
  'steps-widget-gone',
  'steps-review-slow',
  'own-pay-button-fee',
  'cod-with-postcode',
  'order-button-hidden-captcha',
  'order-button-hidden-badge',
  'order-button-transparent',
  'order-button-fades-in',
  'own-pay-buttons-nameless',
  'steps-own-pay-button-only',
  'steps-list-hidden',
  'blocks-cart-below',
  'cart-script-button',
  'login-in-place',
  'login-in-place-cart',
  'login-in-place-cut-off',
  'login-in-place-crash',
  'login-popup-no-checkout',
  'login-account-form',
  'order-button-hidden-message',
  'cart-link-on-scroll',
] as const;
export type BreakMode = (typeof BREAK_MODES)[number];

interface Product {
  id: number;
  slug: string;
  name: string;
  price: string;
  inStock: boolean;
}

const PRODUCTS: Product[] = [
  { id: 11, slug: 'espresso-blend', name: 'Espresso Blend 250g', price: '€8.90', inStock: true },
  { id: 12, slug: 'greek-coffee', name: 'Greek Coffee 200g', price: '€5.40', inStock: true },
  { id: 13, slug: 'ceramic-mug', name: 'Ceramic Mug', price: '€12.00', inStock: true },
];

const STYLE = `
*{box-sizing:border-box}body{margin:0;font:16px/1.5 Georgia,'Times New Roman',serif;color:#2b2118;background:#faf6f0}
header{display:flex;gap:24px;align-items:center;padding:18px 32px;background:#2b2118;color:#faf6f0}
header a{color:#faf6f0;text-decoration:none}header .logo{font-weight:bold;font-size:20px;flex:1}
main{max-width:960px;margin:0 auto;padding:32px}
ul.products{list-style:none;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
li.product{background:#fff;border:1px solid #eadfce;border-radius:10px;padding:16px}
li.product a{color:inherit;text-decoration:none}.thumb{height:120px;border-radius:8px;background:linear-gradient(135deg,#c89f6d,#6f4a2c);margin-bottom:10px}
.price{color:#8a5a2b;font-weight:bold}
button,.button,input[type=submit]{background:#8a5a2b;color:#fff;border:0;border-radius:6px;padding:10px 18px;font:inherit;cursor:pointer;text-decoration:none;display:inline-block}
.woocommerce-message{background:#e7f4e4;border-left:4px solid #3c8a2e;padding:12px 16px;margin-bottom:20px}
table{width:100%;border-collapse:collapse;background:#fff}td,th{padding:10px;border-bottom:1px solid #eadfce;text-align:left}
form.checkout label,.wpcf7 label{display:block;margin:10px 0 4px}form.checkout input,.wpcf7 input[type=text],.wpcf7 input[type=email],.wpcf7 textarea{width:100%;padding:8px;border:1px solid #cdbfa9;border-radius:6px;font:inherit}
#payment{background:#f1e8db;border-radius:8px;padding:16px;margin-top:20px}#payment ul{list-style:none;padding:0}
.wpcf7-response-output{margin-top:14px;padding:10px;border:2px solid transparent}.wpcf7 form.sent .wpcf7-response-output{border-color:#46b450}.wpcf7 form.failed .wpcf7-response-output{border-color:#dc3232}
.hero{background:#fff;border:1px solid #eadfce;border-radius:12px;padding:28px;margin-bottom:28px}
`;

/** WooCommerce's "Returning customer?" login form, as the classic checkout prints it above its form. */
const LOGIN_FORM = `<div class="woocommerce-form-login-toggle"><div class="woocommerce-info">Returning customer? <a class="showlogin" href="#">Click here to login</a></div></div>
<form class="woocommerce-form woocommerce-form-login login" method="post" action="/my-account/" style="display:none"><label>Username or email <input name="username"></label><label>Password <input name="password" type="password"></label><button type="submit" class="woocommerce-form-login__submit" name="login" value="Log in">Log in</button></form>`;
/** The settings the classic checkout script receives; guest "no" means an account is needed to buy. */
const checkoutParams = (guest: 'yes' | 'no') => `<script>var wc_checkout_params={"option_guest_checkout":"${guest}","is_checkout":"1"};</script>`;
/**
 * Storefront prints its product search in the header of every page, in a div that also carries
 * the class "woocommerce": that class alone says nothing about what the page shows.
 */
const SEARCH_WIDGET = `<div class="widget woocommerce widget_product_search"><form role="search" method="get" class="woocommerce-product-search" action="/"><input type="search" class="search-field" name="s" aria-label="Search products"><button type="submit" value="Search">Search</button></form></div>`;
/** A payment method of the demo shop. The label may hold markup, as a gateway's logo does. */
export interface DemoPayment {
  id: string;
  label: string;
}
const DEMO_PAYMENTS: DemoPayment[] = [
  { id: 'stripe', label: 'Credit / debit card' },
  { id: 'cod', label: 'Cash on delivery' },
];
/** The payment methods as the classic checkout template prints them; the chosen one shows its own fields. */
const classicPayments = (methods: DemoPayment[]) =>
  methods
    .map(
      ({ id, label }, i) => `<li class="wc_payment_method payment_method_${id}"><input id="payment_method_${id}" type="radio" class="input-radio" name="payment_method" value="${id}"${i ? '' : ' checked'}> <label for="payment_method_${id}">
\t\t${label} </label>${i ? '' : `<div class="payment_box payment_method_${id}"><label><input type="radio" name="${id}_instalments" value="3" checked> 3 instalments</label></div>`}</li>`,
    )
    .join('\n');
const CARD_AND_COD = classicPayments(DEMO_PAYMENTS);
/** The same in the block checkout: the script puts the options in place of a loading skeleton. */
const blockPayments = (methods: DemoPayment[]) => {
  const name = 'radio-control-wc-payment-method-options';
  const options = methods
    .map(
      ({ id, label }, i) => `<div class="wc-block-components-radio-control-accordion-option"><label class="wc-block-components-radio-control__option" for="${name}-${id}"><input id="${name}-${id}" class="wc-block-components-radio-control__input" type="radio" name="${name}" value="${id}"${i ? '' : ' checked'}><div class="wc-block-components-radio-control__option-layout"><div class="wc-block-components-radio-control__label-group"><span id="${name}-${id}__label" class="wc-block-components-radio-control__label"><span class="wc-block-components-payment-method-label">${label}</span></span></div></div></label>${i ? '' : `<div id="${name}-${id}__content" class="wc-block-components-radio-control-accordion-content"><label><input type="radio" name="${id}_instalments" value="3" checked> 3 instalments</label></div>`}</div>`,
    )
    .join('');
  return `<div class="wp-block-woocommerce-checkout wc-block-checkout"><form class="wc-block-components-form wc-block-checkout__form" action="/order/" method="post">
<label for="email">Email address</label><input id="email" type="email">
<div class="wc-block-checkout__payment-method" id="payment-method"><div class="wc-block-components-skeleton">Loading payment options</div></div>
<button type="submit" class="wc-block-components-checkout-place-order-button">Place Order</button></form></div>
<script>setTimeout(function(){document.getElementById('payment-method').innerHTML=${JSON.stringify(`<div class="wc-block-components-radio-control">${options}</div>`).replace(/</g, '\\u003c')};},300);</script>`;
};

/**
 * Checkout pages of shops where logging in matters, by shape (test pages, opened with checkoutPath).
 * "required-*": only logged-in customers may buy, so there is no form for a guest: healthy, not testable.
 * "offered-*": a login is offered next to a complete form: testable in full.
 * "required-no-params": the same, on a shop whose script optimiser drops the checkout's settings.
 * "no-form", "wiped", "acct-*": no form and no login requirement either: a real fault. The "acct-*"
 * shops create the account at checkout, so they also say "guest checkout: no" although guests buy there.
 * "*-warning*": the host shows PHP warnings, as HTML or as plain text. A warning next to the "log in
 * first" sentence changes nothing; a warning where the form should be is not that sentence.
 * "required-crash": a login form on a page that crashed is a crash.
 * "*cut-off*": the server stopped while it was building the page, and what it printed last is plain
 * text where the form belongs. In the browser that looks like the bare "log in first" sentence; the
 * answer of the server has no end. "acct-fatal-plain*": an uncaught PHP error shown as plain text
 * after the top of the page was sent, below a header too long for the error to count as an error page.
 */
/** What PHP prints for a warning when the host shows errors: as HTML, or as one line of plain text. */
const PHP_WARNING_HTML = `<br />
<b>Warning</b>:  Undefined array key "postcode" in <b>/var/www/html/wp-content/plugins/delivery-addon/addon.php</b> on line <b>6</b><br />
`;
const PHP_WARNING_PLAIN = `
Warning: Undefined array key "postcode" in /var/www/html/wp-content/plugins/delivery-addon/addon.php on line 6
`;
const NOTICES = '<div class="woocommerce-notices-wrapper"></div>';
/** Where the server stops sending: nothing after this mark reaches the browser, closing tags included. */
const CUT = '<!--the server stops here-->';
const DIED_WITH_TEXT = 'Checkout add-on: licence could not be verified. Please contact support.';
const PHP_FATAL_PLAIN = `
Fatal error: Uncaught Error: Call to undefined function delivery_addon_boot() in /var/www/html/wp-content/plugins/delivery-addon/addon.php:3
Stack trace:
#0 /var/www/html/wp-includes/class-wp-hook.php(341): {closure}('')
#1 /var/www/html/wp-includes/plugin.php(522): WP_Hook->do_action(Array)
#2 {main}
  thrown in /var/www/html/wp-content/plugins/delivery-addon/addon.php on line 3
`;
/** A menu with enough words to push the checkout area far down the page text. */
const LONG_MENU = `<nav class="mega-menu">${Array.from({ length: 60 }, (_, i) => `<a href="/shop/?cat=${i}">Single origin coffee, region ${i}</a>`).join(' ')}</nav>`;
const LOGIN_CHECKOUTS: Record<string, string> = {
  // Login reminder off: WooCommerce prints one bare sentence, here in Greek.
  'required-bare': `<div class="woocommerce"><div class="woocommerce-notices-wrapper"></div><div class="woocommerce-notices-wrapper"></div>Πρέπει να συνδεθείτε για να ολοκληρώσετε την αγορά.</div>${checkoutParams('no')}`,
  // The block checkout swaps its whole form for a prompt, a moment after the page has loaded.
  'required-blocks': `<div class="wp-block-woocommerce-checkout wc-block-checkout is-loading" id="co"></div>
<script>setTimeout(function(){var c=document.getElementById('co');c.className='wp-block-woocommerce-checkout wc-block-checkout';c.innerHTML='<div class="wc-block-must-login-prompt">Πρέπει να συνδεθείτε για να ολοκληρώσετε την αγορά. <a href="/my-account/">Σύνδεση</a></div>';},300);</script>`,
  // Guest checkout off, but an account is created at checkout: the form is all there.
  offered: `<div class="woocommerce"><div class="woocommerce-notices-wrapper"></div>${LOGIN_FORM}<form name="checkout" method="post" class="checkout woocommerce-checkout" action="/order/">
<label for="billing_email">Email address</label><input id="billing_email" name="billing_email" type="email">
<label for="account_password">Create account password</label><input id="account_password" name="account_password" type="password">
<div id="payment" class="woocommerce-checkout-payment"><ul class="wc_payment_methods payment_methods methods">${CARD_AND_COD}</ul><button type="submit" class="button alt" name="woocommerce_checkout_place_order" id="place_order" value="Place order">Place order</button></div></form></div>${checkoutParams('no')}`,
  'offered-blocks': `<div class="wp-block-woocommerce-checkout wc-block-checkout"><form class="wc-block-components-form wc-block-checkout__form" action="/order/" method="post">
<a class="wc-block-checkout__login-prompt" href="/my-account/">Log in</a><label for="email">Email address</label><input id="email" type="email">
<div class="wc-block-checkout__payment-method"><label><input type="radio" name="radio-control-wc-payment-method-options" value="stripe" checked> <span class="wc-block-components-radio-control__label">Credit / debit card</span></label>
<label><input type="radio" name="radio-control-wc-payment-method-options" value="cod"> <span class="wc-block-components-radio-control__label">Cash on delivery</span></label></div>
<button type="submit" class="wc-block-components-checkout-place-order-button">Place Order</button></form></div>`,
  'required-no-params': `<div class="woocommerce">${LOGIN_FORM}<div class="woocommerce-notices-wrapper"></div>You must be logged in to checkout.</div>`,
  'required-crash': `<div class="woocommerce">${NOTICES}${LOGIN_FORM}${NOTICES}You must be logged in to checkout.</div><p>There has been a critical error on this website.</p>${checkoutParams('no')}`,
  'no-form': `<div class="woocommerce"><div class="woocommerce-notices-wrapper"></div></div>${checkoutParams('yes')}`,
  // The page lost its content altogether; the shop's settings are still printed by the theme.
  wiped: `<p>&nbsp;</p>${checkoutParams('no')}`,
  // The same on a shop whose optimiser hides the settings: nothing at all says "checkout" here.
  'wiped-no-params': `<p>&nbsp;</p>`,
  // The checkout template printed its notices and the login offer, and then no form (a broken override).
  'acct-no-form': `<div class="woocommerce"><div class="woocommerce-notices-wrapper"></div>${LOGIN_FORM}</div>${checkoutParams('no')}`,
  // Login required for real, on a host that shows the warnings of an add-on above the checkout.
  'required-warning': `<div class="woocommerce">${NOTICES}${PHP_WARNING_HTML}${LOGIN_FORM}${NOTICES}You must be logged in to checkout.</div>${checkoutParams('no')}`,
  'required-warning-plain': `<div class="woocommerce">${NOTICES}${PHP_WARNING_PLAIN}${NOTICES}You must be logged in to checkout.</div>${checkoutParams('no')}`,
  // The form template is empty (a failed update) and the only text left in the checkout is a PHP
  // warning: on a shop that creates the account at checkout, and on one that sells to guests but
  // whose optimiser hides the settings. Guests cannot buy on either.
  'acct-no-form-warning': `<div class="woocommerce">${NOTICES}${PHP_WARNING_HTML}</div>${checkoutParams('no')}`,
  'acct-no-form-warning-plain': `<div class="woocommerce">${NOTICES}${PHP_WARNING_PLAIN}</div>${checkoutParams('no')}`,
  'no-form-warning-no-params': `<div class="woocommerce">${NOTICES}${PHP_WARNING_HTML}</div>`,
  'no-form-warning-plain-no-params': `<div class="woocommerce">${NOTICES}${PHP_WARNING_PLAIN}</div>`,
  // Something else left text in the checkout, but not where WooCommerce prints its sentence.
  'acct-no-form-stray-text': `<div class="woocommerce">${NOTICES}Free delivery over €30${LOGIN_FORM}</div>${checkoutParams('no')}`,
  // A plugin ended the page with a message right after the notices: on a shop that creates the
  // account at checkout, and on one that sells to guests but whose optimiser hides the settings.
  'acct-cut-off-text': `${checkoutParams('no')}<div class="woocommerce">${NOTICES}${DIED_WITH_TEXT}${CUT}`,
  'cut-off-text-no-params': `<div class="woocommerce">${NOTICES}${DIED_WITH_TEXT}${CUT}`,
  // An uncaught PHP error at the same spot, shown as plain text. The second page was closed by an
  // output handler all the same: a stack trace is never the "log in first" sentence.
  'acct-fatal-plain-cut-off': `${checkoutParams('no')}${LONG_MENU}<div class="woocommerce">${NOTICES}${PHP_FATAL_PLAIN}${CUT}`,
  'acct-fatal-plain': `${checkoutParams('no')}${LONG_MENU}<div class="woocommerce">${NOTICES}${PHP_FATAL_PLAIN}</div>`,
  // WooCommerce refuses the cart: nobody can check out, logged in or not.
  'acct-cart-error': `<div class="woocommerce"><div class="woocommerce-notices-wrapper"></div><p>There are some issues with the items in your cart. Please go back to the cart page and resolve these issues before checking out.</p><p><a class="button wc-backward" href="/cart/">Return to cart</a></p></div>${checkoutParams('no')}`,
};

/**
 * A GDPR banner like many Greek shops have: it covers the whole
 * page until the visitor chooses, so "add to cart" cannot be clicked before that.
 */
const CONSENT_BANNER = `<div id="cookie-consent" class="consent-banner" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999">
<div style="position:absolute;left:0;right:0;bottom:0;background:#fff;padding:20px 32px;display:flex;gap:12px;align-items:center">
<p style="flex:1;margin:0">Χρησιμοποιούμε cookies για να βελτιώσουμε την εμπειρία σας.</p>
<button type="button" data-choice="all">Αποδοχή όλων</button><button type="button" data-choice="necessary">Μόνο τα απαραίτητα</button></div></div>
<script>(function(){var b=document.getElementById('cookie-consent');if(document.cookie.indexOf('demo_consent=')>=0)return;
b.style.display='block';
b.addEventListener('click',function(e){var c=e.target.getAttribute('data-choice');if(!c)return;document.cookie='demo_consent='+c+';path=/';b.remove();});})();</script>`;

/**
 * A pop-up of an unknown plugin over the whole page, a second after it opened. Its X is a bare span, as
 * such plugins print it; in the broken one the script that should close it is missing.
 */
const popup = (delayMs: number, closes: boolean) => `<div id="acme-offer" style="display:none;position:fixed;inset:0;z-index:2147483000;background:rgba(20,20,20,.92);color:#fff;text-align:center;padding-top:22vh">
<span class="acme-offer-x" style="position:absolute;top:24px;right:32px;font-size:32px;cursor:pointer">&times;</span>
<p>10% off your first order</p><p><input type="email" placeholder="Your email"> <button type="button">Send me the code</button></p></div>
<script>setTimeout(function(){document.getElementById('acme-offer').style.display='block';},${delayMs});
${closes ? "document.querySelector('.acme-offer-x').addEventListener('click',function(){document.getElementById('acme-offer').remove();});" : ''}</script>`;

/** WooCommerce's own page for a shop that is not open yet, in place of every page. */
const COMING_SOON = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Aegean Coffee Co.</title></head><body class="wp-singular"><div class="wp-site-blocks">
<div data-block-name="woocommerce/coming-soon" class="wp-block-woocommerce-coming-soon woocommerce-coming-soon-default"><h1 class="wp-block-heading">Aegean Coffee Co. is coming soon</h1><p>Small-batch coffee, roasted in Limassol</p></div></div></body></html>`;
/** The same page on a classic theme since WooCommerce 11.4: plain markup, no block in it. */
const COMING_SOON_CLASSIC = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Aegean Coffee Co.</title></head><body class="wp-theme-storefront woocommerce-coming-soon-classic-page">
<div class="woocommerce-coming-soon-classic woocommerce-coming-soon-classic--entire-site"><header class="woocommerce-coming-soon-classic__header"><a class="woocommerce-coming-soon-classic__login button" href="/wp-login.php">Log in</a></header>
<main class="woocommerce-coming-soon-classic__content"><h1 class="woocommerce-coming-soon-banner">Aegean Coffee Co. is coming soon</h1><p>Small-batch coffee, roasted in Limassol</p></main></div></body></html>`;
/** What Apache itself answers when the rules that lead an address to WordPress are gone. */
const APACHE_404 = `<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">
<html><head><title>404 Not Found</title></head><body><h1>Not Found</h1><p>The requested URL was not found on this server.</p><hr><address>Apache/2.4.71 (Debian) Server at shop.test Port 80</address></body></html>`;
/** The address of a test copy that is gone; ".invalid" can never be a real one. */
const OLD_ADDRESS = 'http://staging.aegean-coffee.invalid';
const MIN_ORDER = 'The minimum order is 50,00&nbsp;€. Your cart is at 8,90&nbsp;€: please add more products.';
const SERVICE_DOWN = 'The delivery service does not answer. Please try again later.';
const HOLIDAY = '<ul class="woocommerce-error" role="alert"><li>We are on holiday until 7 January: orders are sent after that.</li></ul>';
/** A notice in the style of an error that never stands still. */
const COUNTDOWN = `<ul class="woocommerce-error" role="alert"><li>Order in the next <span id="cd">599</span> seconds for delivery tomorrow.</li></ul>
<script>setInterval(function(){var c=document.getElementById('cd');c.textContent=Number(c.textContent)-1;},300);</script>`;
/** "12 people are looking at this": asks the shop again and again, whatever the visitor does. */
const VIEWERS = `<p><span id="vw">12</span> people are looking at this</p><script>setInterval(function(){fetch('/wp-admin/admin-ajax.php',{method:'POST',body:new URLSearchParams({action:'acme_viewers',product_id:'11'})}).then(function(){document.getElementById('vw').textContent=String(Math.round(Math.random()*20));}).catch(function(){});},900);</script>`;
/** The bar of the theme OceanWP: a second form above the product, hidden until the page is scrolled past the first one. */
const floatingBar = (p: Product) => `<style>.owp-floating-bar{position:fixed;top:0;left:0;width:100%;height:0;z-index:9999;opacity:0;visibility:hidden}.owp-floating-bar.show{height:auto;opacity:1;visibility:visible}</style>
<div class="owp-floating-bar"><div class="right"><form action="/?add-to-cart=${p.id}" class="cart" method="post"><input type="number" name="quantity" value="1" min="1"><button type="submit" name="add-to-cart" value="${p.id}" class="floating_add_to_cart_button button alt">Add to cart</button></form></div></div>
<script>addEventListener('scroll',function(){document.querySelector('.owp-floating-bar').classList.toggle('show',scrollY>100);});</script>`;
/** The product form sent by a script, as many themes do; the page itself stays as it is. */
const AJAX_ADD = `<script>document.querySelector('form.cart').addEventListener('submit',function(e){e.preventDefault();var b=this.querySelector('.single_add_to_cart_button');
fetch('/?wc-ajax=add_to_cart',{method:'POST',body:new URLSearchParams({product_id:b.value,quantity:'1'})}).then(function(r){return r.json()}).then(function(){b.insertAdjacentHTML('afterend','<a class="added_to_cart" href="/cart/">View cart</a>');}).catch(function(){});});</script>`;
/** The small cart of a block theme: it slides open on the product page after the click and lists the cart's rows. */
const MINI_CART = `<div class="wc-block-components-drawer__screen-overlay"><div class="wc-block-mini-cart__drawer wc-block-components-drawer"><div class="wc-block-mini-cart__products-table"><table class="wc-block-cart-items wc-block-mini-cart-items"><tbody><tr class="wc-block-cart-items__row"><td>Espresso Blend 250g</td></tr></tbody></table></div></div></div>`;
/** What the block checkout does by itself after it opened: it tells the shop the chosen payment method and asks for the totals. */
const TOTALS_UPDATE = `<script>setTimeout(function(){fetch('/wp-json/wc/store/v1/checkout?__experimental_calc_totals=true&_locale=site',{method:'POST',headers:{'content-type':'application/json','X-HTTP-Method-Override':'PUT'},body:'{"payment_method":"stripe"}'}).catch(function(){});},700);</script>`;
/** The classic checkout's script: a grey sheet over the order button until the shop has answered. */
const ORDER_REVIEW = `<style>#payment{position:relative}.blockUI.blockOverlay{position:absolute;inset:0;background:#fff;opacity:.6;z-index:1000;cursor:wait}</style>
<script>(function(){var p=document.getElementById('payment');p.insertAdjacentHTML('beforeend','<div class="blockUI" style="display:none"></div><div class="blockUI blockOverlay"></div>');
fetch('/?wc-ajax=update_order_review',{method:'POST',body:'security=1'}).then(function(r){if(!r.ok)throw 0;p.querySelectorAll('.blockUI').forEach(function(e){e.remove();});}).catch(function(){});})();</script>`;
const HIDE_EMAIL = '<style>#billing_email_field{display:none!important}</style>';
const FLOATING = `<style>.form-row{position:relative;margin:12px 0}form.checkout .form-row>label,.fl-ph{position:absolute;inset:0;z-index:3;margin:0;padding:8px 12px;cursor:text}</style>`;
/** A basket that slides over the checkout. Its only X takes the product out of the cart. */
const SIDE_BASKET = `<div id="xo-basket" style="display:none;position:fixed;inset:0;background:#fff;z-index:99999;padding:60px"><h3>Your basket</h3><p>Espresso Blend 250g <button type="button" class="remove" aria-label="Remove this item">&times;</button></p><p><button type="button" class="xo-close">Continue to checkout</button></p></div>
<script>setTimeout(function(){document.getElementById('xo-basket').style.display='block';},900);document.querySelector('#xo-basket .xo-close').onclick=function(){document.getElementById('xo-basket').remove();};
document.querySelector('#xo-basket .remove').onclick=function(){document.cookie='demo_cart=0;path=/';location.reload();};</script>`;
const CART_REFUSED = '<div class="woocommerce"><div class="woocommerce-notices-wrapper"></div><p>There are some issues with the items in your cart. Please go back to the cart page and resolve these issues before checking out.</p><p><a class="button wc-backward" href="/cart/">Return to cart</a></p></div>';

/**
 * A payment method with a button of its own, as PayPal has it: while it is chosen, a script hides the shop's
 * order button and shows the method's in a box after the payment part.
 */
const OWN_PAY_BUTTON = `<style>.ppcp-hidden{display:none!important}</style><script>(function(){var o=document.querySelector('#place_order,.wc-block-components-checkout-place-order-button'),p=document.getElementById('payment')||o;
p.insertAdjacentHTML('afterend','<div class="ppc-button-wrapper"><div id="ppc-button-ppcp-gateway"><button type="button" class="paypal-buttons" style="width:100%;height:45px">PayPal</button></div></div>');
function show(){var all=document.querySelectorAll('input[type=radio]'),own=!all.length||all[0].checked;o.classList.toggle('ppcp-hidden',own);document.querySelector('.ppc-button-wrapper').style.display=own?'':'none';}
document.addEventListener('change',show);setInterval(show,150);show();})();</script>`;
/** Something a plugin prints right after the order button. */
const atOrderButton = (markup: string) => `<script>document.getElementById('place_order').insertAdjacentHTML('afterend',${JSON.stringify(markup).replace(/</g, '\\u003c')});</script>`;
const CHECKOUT_EXTRAS: Partial<Record<BreakMode, string>> = {
  'email-hidden': HIDE_EMAIL,
  'payment-list-hidden': '<style>#payment ul.payment_methods{display:none!important}</style>',
  'order-button-hidden': '<style>#place_order{display:none!important}</style>',
  'own-pay-button': OWN_PAY_BUTTON,
  'own-pay-button-only': OWN_PAY_BUTTON,
  // A captcha in front of the lost order button, or card logos in a frame below it.
  'order-button-hidden-captcha': `<style>#place_order{display:none!important}</style>${atOrderButton('<div class="cf-turnstile"><iframe title="Widget" width="300" height="65" srcdoc="I am human"></iframe></div>')}`,
  'order-button-hidden-badge': `<style>#place_order{display:none!important}</style>${atOrderButton('<iframe title="secure payment" width="260" height="40" srcdoc="Visa Mastercard"></iframe>')}`,
  // PayPal's "pay in 3 instalments": a frame that names a provider and is no button.
  'order-button-hidden-message': `<style>#place_order{display:none!important}</style>${atOrderButton('<div class="ppcp-messages"><iframe title="PayPal Message 1" width="300" height="40" srcdoc="Pay in 3 instalments"></iframe></div>')}`,
  'order-button-transparent': '<style>#place_order{opacity:0!important;pointer-events:none!important}</style>',
  // A theme that lets every part of the page appear once the visitor has scrolled to it.
  'order-button-fades-in': `<style>#payment{margin-top:1500px;opacity:0;transition:opacity .4s}#payment.seen{opacity:1}</style><script>new IntersectionObserver(function(e){if(e[0].isIntersecting)e[0].target.classList.add('seen');}).observe(document.getElementById('payment'));</script>`,
  // Every method has a button of its own that says nothing about who takes the payment.
  'own-pay-buttons-nameless': `<style>#place_order{display:none!important}</style>${atOrderButton('<button type="button" id="own-btn" style="width:240px;height:45px">Continue with card</button>')}<script>document.addEventListener('change',function(e){document.getElementById('own-btn').textContent=e.target.value==='cod'?'Continue with cash':'Continue with card';});</script>`,
  // Choosing cash on delivery adds its fee to its name.
  'own-pay-button-fee': `${OWN_PAY_BUTTON}<script>document.addEventListener('change',function(e){if(e.target.value==='cod')document.querySelector('label[for=payment_method_cod]').textContent='Cash on delivery (+€2.00)';});</script>`,
};
/** Cash on delivery comes with the way of delivery, and that comes with the postcode. The page asks the shop once more. */
const COD_LATER = `<script>var cod=document.querySelector('input[value=cod]').closest('.wc-block-components-radio-control-accordion-option');cod.remove();
setTimeout(function(){fetch('/wp-json/wc/store/v1/cart').then(function(r){return r.json()}).then(function(c){if(c.shipping_address.postcode)document.getElementById('payment-method').append(cod);});},3000);</script>`;
/** A membership plugin shows its login form in the place of the page, at the same address. */
const MEMBERS_FORM = '<form name="loginform" action="/wp-login.php" method="post"><p><label>Username <input type="text" name="log"></label></p><p><label>Password <input type="password" name="pwd"></label></p><p><input type="submit" value="Log in"></p></form>';
const MEMBERS_ONLY = `<h1>Members only</h1><div class="entry-content"><p>This content is restricted to site members.</p>${MEMBERS_FORM}</div>`;
/** WooCommerce's own "My account" for a guest, printed where the checkout belongs: its notices, then the login form. */
const ACCOUNT_LOGIN = '<h1>Checkout</h1><div class="entry-content"><p>Please log in to order.</p><div class="woocommerce"><div class="woocommerce-notices-wrapper"></div><h2>Login</h2><form class="woocommerce-form woocommerce-form-login login" method="post"><p><label>Username or email <input type="text" name="username"></label></p><p><label>Password <input type="password" name="password"></label></p><button type="submit" name="login" value="Log in">Log in</button></form></div></div>';
/** What WordPress shows in the place of a page that is set to "password protected". */
const PASSWORD_FORM = '<div class="entry-content"><form action="/wp-login.php?action=postpass" class="post-password-form" method="post"><p>Αυτό το περιεχόμενο προστατεύεται με κωδικό.</p><p><label>Κωδικός: <input name="post_password" type="password" size="20"></label> <input type="submit" name="Submit" value="Είσοδος"></p></form></div>';
/** A theme with a cart of its own: the link to the checkout is drawn when its place comes into sight. */
const LINK_ON_SCROLL = `<div style="height:2600px">You may also like</div><div id="pay-place" style="height:40px"></div><script>new IntersectionObserver(function(e,o){if(!e[0].isIntersecting)return;o.disconnect();e[0].target.innerHTML='<a class="button" href="/checkout/">Pay now</a>';}).observe(document.getElementById('pay-place'));</script>`;
/** The block cart below a tall banner: while the place of its button is out of sight, the button is hidden on a wide screen. */
const BLOCK_CART_BELOW = `<style>.is-below{display:none}</style><div style="height:1100px">Free delivery over 40 EUR</div><div class="wp-block-woocommerce-cart wc-block-cart"><table class="wc-block-cart-items"><tbody><tr class="wc-block-cart-items__row"><td>${PRODUCTS[0]!.name}</td></tr></tbody></table>
<div class="wc-block-cart__submit"><div style="height:1px" id="place"></div><div class="wc-block-cart__submit-container is-below"><a class="wc-block-cart__submit-button" href="/checkout/">Proceed to Checkout</a></div></div></div>
<script>new IntersectionObserver(function(e){document.querySelector('.wc-block-cart__submit-container').classList.toggle('is-below',!e[0].isIntersecting);}).observe(document.getElementById('place'));</script>`;
const NO_METHODS_BLOCK = '<div class="wc-block-checkout__no-payment-methods-notice">There are no payment methods available.</div>';
/** The block checkout with its sections as WooCommerce prints them: each is a step of the same kind, and all are shown at once. */
const blockSections = (methods: string, hidden = '') => `${hidden ? `<style>${hidden}{display:none!important}</style>` : ''}<div class="wp-block-woocommerce-checkout wc-block-checkout"><form class="wc-block-components-form wc-block-checkout__form" action="/order/" method="post">
<fieldset id="contact-fields" class="wc-block-checkout__contact-fields wc-block-components-checkout-step"><label for="email">Email address</label><input id="email" type="email" required></fieldset>
<fieldset id="shipping-fields" class="wc-block-checkout__shipping-fields wc-block-components-checkout-step"><label for="shipping-city">City</label><input id="shipping-city" type="text" required></fieldset>
<fieldset id="payment-method" class="wc-block-checkout__payment-method wc-block-components-checkout-step">${methods}</fieldset>
<div class="wc-block-checkout__actions"><div class="wc-block-checkout__actions_row"><a href="/cart/" class="wc-block-components-checkout-return-to-cart-button">Return to Cart</a><button type="submit" class="wc-block-components-checkout-place-order-button">Place Order</button></div></div></form></div>`;
const BLOCK_METHODS = ['stripe|Credit / debit card', 'cod|Cash on delivery']
  .map((m) => m.split('|'))
  .map(([id, name], i) => `<div class="wc-block-components-radio-control-accordion-option"><label><input type="radio" name="radio-control-wc-payment-method-options" value="${id}"${i ? '' : ' checked'}> <span class="wc-block-components-radio-control__label">${name}</span></label></div>`)
  .join('');

/** The checkout as the plugin Multi-Step Checkout prints it: every step is in the page, one is shown. */
const stepsCheckout = (methods: string, loginFirst: boolean) => `<style>.wpmc-step-item{display:none!important}.wpmc-step-item.current{display:block!important}#payment{position:relative}</style><div class="woocommerce"><div class="wpmc-steps-wrapper">
${loginFirst ? `<div class="wpmc-step-item wpmc-step-login current">${LOGIN_FORM.replace('display:none', '')}</div>` : ''}<form name="checkout" method="post" class="checkout woocommerce-checkout" action="/order/">
<div class="wpmc-step-item wpmc-step-billing${loginFirst ? '' : ' current'}"><p class="form-row form-row-first validate-required" id="billing_first_name_field"><label for="billing_first_name">First name</label><input id="billing_first_name" name="billing_first_name"></p>
<p class="form-row form-row-wide validate-required validate-email" id="billing_email_field"><label for="billing_email">Email address</label><input id="billing_email" name="billing_email" type="email"></p></div>
<div class="wpmc-step-item wpmc-step-review"><table><tr class="cart_item"><td>Espresso Blend 250g</td></tr></table></div>
<div class="wpmc-step-item wpmc-step-payment"><div id="payment" class="woocommerce-checkout-payment">${methods}<div class="form-row place-order"><button type="submit" class="button alt" id="place_order" value="Place order">Place order</button></div></div></div></form>
<div class="wpmc-nav-wrapper"><button id="wpmc-next" class="button alt" type="button">Next</button></div></div></div>
<script>document.getElementById('wpmc-next').addEventListener('click',function(){var a=[].slice.call(document.querySelectorAll('.wpmc-step-item')),i=a.findIndex(function(s){return s.classList.contains('current')});if(a[i+1]){a[i].classList.remove('current');a[i+1].classList.add('current');}});</script>`;
const NO_METHODS_GREEK = '<ul class="wc_payment_methods payment_methods methods" aria-label="Μέθοδοι πληρωμής" data-preselected="no"><li><div class="woocommerce-info" role="status">Λυπούμαστε, φαίνεται πως δεν υπάρχει καμία διαθέσιμη εναλλακτική μέθοδος πληρωμής.</div></li></ul>';

function layout(title: string, body: string, bodyClass = 'woocommerce-js'): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} – Aegean Coffee Co.</title><meta name="generator" content="WordPress 6.8">
<link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/woocommerce.css"><style>${STYLE}</style></head>
<body class="${bodyClass}"><header><span class="logo">Aegean Coffee Co.</span><a href="/shop/">Shop</a><a href="/contact/">Contact</a><a class="cart-contents" href="/cart/">Cart</a></header>
<main>${body}</main></body></html>`;
}

function productList(): string {
  return `<ul class="products">${PRODUCTS.map(
    (p) =>
      `<li class="product"><a class="woocommerce-LoopProduct-link" href="/product/${p.slug}/"><div class="thumb"></div><h2>${p.name}</h2><span class="price">${p.price}</span></a></li>`,
  ).join('')}</ul>`;
}

const CRITICAL_ERROR = `<!doctype html><html lang="en-US"><head><meta charset="utf-8"><title>WordPress › Error</title>
<style>body{background:#f1f1f1;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}#error-page{background:#fff;color:#444;margin:2em auto;padding:1em 2em;max-width:700px;box-shadow:0 1px 1px rgba(0,0,0,.04);border:1px solid #ccd0d4}</style></head>
<body id="error-page"><div class="wp-die-message"><p>There has been a critical error on this website.</p><p><a href="https://wordpress.org/documentation/article/faq-troubleshooting/">Learn more about troubleshooting WordPress.</a></p></div></body></html>`;

/** The address this visit's cart has: the shop's own country at first, or none, and then what the customer gave. */
function addressIn(req: http.IncomingMessage): { country?: string } {
  const m = /(?:^|;\s*)demo_address=([^;]+)/.exec(req.headers.cookie ?? '');
  return m ? (JSON.parse(decodeURIComponent(m[1]!)) as { country?: string }) : {};
}

function cartCount(req: http.IncomingMessage): number {
  const m = /(?:^|;\s*)demo_cart=(\d+)/.exec(req.headers.cookie ?? '');
  return m ? Number(m[1]) : 0;
}

/** Anything that can take a raw message into a folder: the place the demo contact form sends its email to. */
export interface DemoMailbox {
  deliver(folder: string, raw: string): unknown;
}
/**
 * What happens to the contact form's email: delivered, delivered after a delay, filed as junk, or silently lost.
 * 'bare': the notification arrives, but its template leaves out the subject and the message text.
 * 'reply-only': only the automatic reply to the visitor's address arrives.
 */
export type MailFate = 'inbox' | 'late' | 'junk' | 'lost' | 'bare' | 'reply-only';

/** Quoted-printable with soft line breaks every 76 characters, as mail software writes long HTML lines. */
function quotedPrintable(text: string): string {
  const lines: string[] = [];
  for (const source of text.split('\n')) {
    let line = '';
    for (const b of Buffer.from(source, 'utf8')) {
      const piece = b === 61 || b > 126 || b < 32 ? `=${b.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(b);
      if (line.length + piece.length > 75) {
        lines.push(`${line}=`);
        line = '';
      }
      line += piece;
    }
    lines.push(line);
  }
  return lines.join('\r\n');
}

/** The notification email a form plugin would send for this submission (HTML, quoted-printable, encoded subject). */
export function contactEmail(fields: URLSearchParams, kind: 'notification' | 'bare' | 'reply' = 'notification'): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
  if (kind === 'bare') {
    fields = new URLSearchParams(fields);
    fields.delete('your-subject');
    fields.set('your-message', '(see the site)');
  }
  const subject = kind === 'reply' ? 'We received your message' : `[Aegean Coffee Co.] ${fields.get('your-subject') || 'New message'}`;
  const body = `<html><body><table><tr><td>Από / From</td><td>${esc(fields.get('your-name') ?? '')} &lt;${esc(fields.get('your-email') ?? '')}&gt;</td></tr><tr><td>Μήνυμα / Message</td><td>${esc(fields.get('your-message') ?? '')}</td></tr></table></body></html>`;
  return [
    'Return-Path: <wordpress@aegean-coffee.test>',
    'From: Aegean Coffee Co. <wordpress@aegean-coffee.test>',
    kind === 'reply' ? `To: ${fields.get('your-email') ?? ''}` : 'To: info@aegean-coffee.test',
    kind === 'reply' ? 'Reply-To: info@aegean-coffee.test' : `Reply-To: ${fields.get('your-email') ?? ''}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    quotedPrintable(body),
    '',
  ].join('\r\n');
}

export interface DemoShop {
  url: string;
  port: number;
  /** Orders received at /order/ — must stay 0 while safe mode is on. */
  orders: () => number;
  setMode: (mode: BreakMode) => void;
  mode: () => BreakMode;
  /** Gives the contact form a mailbox to send to (none by default) and says what happens to its email. */
  setMail: (mailbox: DemoMailbox | undefined, fate?: MailFate, lateMs?: number) => void;
  /** What the checkout offers from now on, and which checkout the shop uses. Without arguments: as it was at the start. */
  setPayments: (methods?: DemoPayment[], checkout?: 'classic' | 'blocks') => void;
  /** Contact messages the form accepted ("sent"), whatever happened to the email afterwards. */
  contactMessages: () => number;
  close: () => Promise<void>;
}

export function startDemoShop(port = 0, initial: BreakMode = 'none', host = '127.0.0.1'): Promise<DemoShop> {
  let mode: BreakMode = initial;
  let checkoutHits = 0;
  let orders = 0;
  let contactMessages = 0;
  let payments = DEMO_PAYMENTS;
  let checkout: 'classic' | 'blocks' = 'classic';
  let mail: { mailbox: DemoMailbox; fate: MailFate; lateMs: number } | undefined;
  const pending = new Set<NodeJS.Timeout>();

  /** The site said "sent"; what the mail system does next is a separate story. */
  const sendContactEmail = (form: string) => {
    contactMessages++;
    if (!mail || mail.fate === 'lost') return;
    const { mailbox, fate, lateMs } = mail;
    const raw = contactEmail(new URLSearchParams(form), fate === 'bare' ? 'bare' : fate === 'reply-only' ? 'reply' : 'notification');
    if (fate !== 'late') return void mailbox.deliver(fate === 'junk' ? 'Junk' : 'INBOX', raw);
    const timer = setTimeout(() => {
      pending.delete(timer);
      mailbox.deliver('INBOX', raw);
    }, lateMs);
    pending.add(timer);
  };

  /** Product options as add-on plugins print them: a text the customer has to write. */
  const customerField = (p: Product): string => {
    const first = p === PRODUCTS[0];
    const browserChecks = mode === 'required-field' && first;
    if (mode.startsWith('optional-field')) return '<p><label>Gift message (optional) <input type="text" name="gift_message" value=""></label></p>';
    if (mode === 'required-field-in-page') {
      return `<div class="wc-pao-addon-container"><label for="addon-label">Name on the label <em class="required">*</em></label> <input type="text" id="addon-label" name="addon-label"><span class="addon-error"></span></div>
<script>addEventListener('submit',function(e){if(!document.getElementById('addon-label').value){e.preventDefault();document.querySelector('.addon-error').textContent='Please fill in this field';}});</script>`;
    }
    if (!browserChecks && mode !== 'required-field-everywhere' && !(mode === 'required-field-by-script' && first)) return '';
    return `<div class="wc-pao-addon-container"><label for="addon-label">Name on the label <em class="required">*</em></label> <input type="text" id="addon-label" name="addon-label"${browserChecks ? ' required' : ''}></div>`;
  };
  /** Methods that are limited to a country, or to a way of delivery that needs one. */
  const paysFrom = (country?: string) => {
    if (mode === 'no-location-no-payment' || mode === 'payment-elsewhere-only') return false;
    return !/payment-after-address|payment-not-abroad/.test(mode) || country === 'CY';
  };
  const productForm = (p: Product) =>
    `<form class="cart" method="post" action="/?add-to-cart=${p.id}"><input type="number" name="quantity" value="1" min="1">${customerField(p)}<button type="submit" name="add-to-cart" value="${p.id}" class="single_add_to_cart_button button alt">Add to cart</button></form>`;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://demo');
    const path = url.pathname;
    const html = (status: number, body: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
      const extra =
        mode === 'cookie-banner' ? CONSENT_BANNER : mode === 'popup' ? popup(1_000, false) : mode === 'popup-closable' ? popup(1_000, true) : mode === 'popup-at-once' ? popup(0, false) : '';
      res.end(extra ? body.replace('</body>', `${extra}</body>`) : body);
    };
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };

    if (path === '/__demo/break') {
      const next = url.searchParams.get('mode') as BreakMode;
      if (BREAK_MODES.includes(next)) mode = next;
      return json(200, { mode });
    }
    if (mode === 'down') return html(503, '<h1>503 Service Unavailable</h1>');
    if (mode === 'firewall' && !path.startsWith('/__')) {
      return html(
        403,
        '<!doctype html><html><head><title>Attention Required! | Cloudflare</title></head><body><h1>Sorry, you have been blocked</h1><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script></body></html>',
        { server: 'cloudflare' },
      );
    }
    if (mode === 'coming-soon' && !path.startsWith('/wp-')) return html(200, COMING_SOON);
    if (mode === 'coming-soon-classic' && !path.startsWith('/wp-')) return html(200, COMING_SOON_CLASSIC);
    const wcAjax = req.method === 'POST' ? url.searchParams.get('wc-ajax') : null;
    if (wcAjax === 'add_to_cart') {
      if (mode === 'optional-field-ajax-crash') return html(500, CRITICAL_ERROR);
      if (mode === 'countdown-notice') return void setTimeout(() => json(200, { fragments: {} }, { 'set-cookie': `demo_cart=${cartCount(req) + 1}; Path=/; SameSite=Lax` }), 1_200);
      return void setTimeout(() => json(200, { fragments: {}, cart_hash: 'x' }, { 'set-cookie': `demo_cart=${cartCount(req) + 1}; Path=/; SameSite=Lax` }), 1_200);
    }
    if (wcAjax === 'update_order_review') {
      if (mode === 'order-review-crash' || mode === 'steps-review-crash') return html(500, CRITICAL_ERROR);
      if (mode === 'order-review-stale') return html(403, '-1');
      if (mode === 'order-review-firewall') return html(403, '<h1>403 Forbidden</h1>');
      return void setTimeout(() => json(200, { result: 'success' }), mode === 'steps-review-slow' ? 10_000 : 5_000);
    }
    if (path !== '/' && !path.startsWith('/wp-content/')) {
      if (mode === 'permalinks') return html(404, APACHE_404);
      if (mode === 'redirect-loop' && !path.startsWith('/wp-json/')) return html(301, '', { location: path });
      // WordPress sends every visitor to the address it has in its settings.
      if (mode === 'wrong-address' && !path.startsWith('/wp-json/')) return html(301, '', { location: `${OLD_ADDRESS}${path}` });
    }
    // A firewall in front of the shop turns the monitor's requests away with a page of its own.
    if (mode === 'rest-firewall' && path === '/wp-json/wc/store/v1/cart') return html(403, '<h1>403 Forbidden</h1>');
    if ((mode === 'rest-closed' || mode === 'to-checkout-rest-closed') && path.startsWith('/wp-json/') && path !== '/wp-json/wc/store/v1/products') {
      return json(401, { code: 'rest_login_required', message: 'REST API restricted to authenticated users.', data: { status: 401 } });
    }
    if (mode === 'sold-out-first' && path.startsWith('/wp-json/')) return json(401, { code: 'rest_login_required', message: 'REST API restricted to authenticated users.', data: { status: 401 } });
    // A block theme with Greek addresses: the English ones do not exist.
    const miniCart = mode.startsWith('mini-cart');
    if (miniCart && (path === '/cart/' || path === '/checkout/')) return html(404, layout('Not found', '<h1>Page not found</h1>'));
    // Shops that lead straight to the checkout; it has a Greek address, and the English one does not exist.
    const toCheckout = mode.startsWith('to-checkout');
    if (path === '/wp-admin/admin-ajax.php') return json(200, { viewers: 12 });
    if (toCheckout && path === '/checkout/') return html(404, layout('Not found', '<h1>Page not found</h1>'));
    if (toCheckout && path === '/cart/') return html(302, '', { location: '/tameio/' });
    if (toCheckout && path === '/tameio/') {
      if (!cartCount(req)) return html(200, layout('Καλάθι', '<h1>Καλάθι</h1><p class="cart-empty woocommerce-info">Το καλάθι σας είναι άδειο.</p>'));
      const review = `<table class="shop_table woocommerce-checkout-review-order-table"><tr class="cart_item"><td>${PRODUCTS[0]!.name}</td></tr></table>`;
      const form = mode === 'to-checkout-blocks' ? LOGIN_CHECKOUTS['offered-blocks']! : LOGIN_CHECKOUTS.offered!.replace('<div id="payment"', `${review}<div id="payment"`);
      return html(200, layout('Ταμείο', `<h1>Ταμείο</h1>${form}`, 'page woocommerce-checkout woocommerce-page'));
    }
    if (path === '/my-account/') return html(200, layout('My account', LOGIN_FORM.replace('display:none', '')));
    if (path === '/privacy-policy/') return html(200, layout('Privacy policy', `<div data-block-name="woocommerce/store-notices" class="wc-block-store-notices woocommerce alignwide wp-block-woocommerce-store-notices">${NOTICES}</div><h1>Privacy policy</h1><p>We only keep what we need to send your order.</p>`));
    if (miniCart && path === '/tameio/') return html(200, layout('Ταμείο', `<h1>Ταμείο</h1>${LOGIN_CHECKOUTS['offered-blocks']}`));
    if (miniCart && path === '/kalathi/') {
      if (mode === 'mini-cart-crash') return html(500, CRITICAL_ERROR);
      const checkout = mode === 'mini-cart-wrong-page' ? '/privacy-policy/' : '/tameio/';
      return html(200, layout('Καλάθι', `<h1>Καλάθι</h1><div class="wp-block-woocommerce-cart"><div class="wc-block-cart"><table class="wc-block-cart-items"><tbody><tr class="wc-block-cart-items__row"><td>${PRODUCTS[0]!.name}</td></tr></tbody></table><div class="wc-block-cart__submit-container"></div></div></div>
<script>setTimeout(function(){document.querySelector('.wc-block-cart__submit-container').innerHTML='<a class="wc-block-cart__submit-button" href="${checkout}">Προχωρήστε στο ταμείο</a>';},400);</script>`));
    }
    if (path.startsWith('/__fixtures/')) return html(200, '<!doctype html><title>fixture</title>');

    if (path === '/wp-content/plugins/woocommerce/assets/css/woocommerce.css') {
      res.writeHead(200, { 'content-type': 'text/css' });
      return res.end('/* demo */');
    }
    if (req.method === 'POST' && url.searchParams.has('add-to-cart')) {
      const p = PRODUCTS.find((x) => String(x.id) === url.searchParams.get('add-to-cart'));
      if (!p) return html(400, 'bad product');
      if (mode === 'optional-field-crash') return html(500, CRITICAL_ERROR);
      // "Redirect to the cart page after successful addition" is a common WooCommerce setting.
      const fieldOf = mode === 'required-field-everywhere' || (mode === 'required-field-by-script' && p === PRODUCTS[0]);
      if (fieldOf || mode === 'cart-refused') return html(200, layout(p.name, `<ul class="woocommerce-error" role="alert"><li>${fieldOf ? '"Name on the label" is a required field.' : 'Sorry, this product cannot be purchased.'}</li></ul>${productForm(p)}`));
      if (mode === 'cart-lost') {
        res.writeHead(302, { location: `/product/${p.slug}/?added=1` });
        return res.end();
      }
      const location = mode === 'to-checkout' || mode === 'to-checkout-rest-closed' ? '/tameio/' : mode === 'redirect-to-cart' ? '/cart/?added=1' : `/product/${p.slug}/?added=1`;
      res.writeHead(302, { location, 'set-cookie': `demo_cart=${cartCount(req) + 1}; Path=/; SameSite=Lax` });
      return res.end();
    }

    if (path === '/product/aegean-tee/') {
      // A variable product whose selects are hidden by a swatch plugin and whose first size is sold out.
      const variations = [
        { attributes: { attribute_size: 'xs' }, is_in_stock: false, is_purchasable: true, variation_is_active: true, variation_is_visible: true },
        { attributes: { attribute_size: 'm' }, is_in_stock: true, is_purchasable: true, variation_is_active: true, variation_is_visible: true },
      ];
      return html(
        200,
        layout(
          'Aegean Tee',
          `<div class="product"><h1 class="product_title">Aegean Tee</h1><p class="price">€19.00</p>
<form class="variations_form cart" method="post" action="/?add-to-cart=11" data-product_variations='${JSON.stringify(variations)}'>
<table class="variations"><tr><td><select name="attribute_size" style="display:none"><option value="">Choose</option><option value="xs">XS</option><option value="m">M</option></select>
<span class="swatch">XS</span> <span class="swatch">M</span></td></tr></table>
<button type="submit" class="single_add_to_cart_button button disabled wc-variation-selection-needed">Add to cart</button></form>
<script>var f=document.querySelector('.variations_form'),b=f.querySelector('button'),v=JSON.parse(f.dataset.product_variations);
f.querySelector('select').addEventListener('change',function(e){var m=v.find(function(x){return x.attributes.attribute_size===e.target.value&&x.is_in_stock});
b.classList.toggle('disabled',!m);b.classList.toggle('wc-variation-selection-needed',!m);});
b.addEventListener('click',function(e){if(b.classList.contains('disabled'))e.preventDefault();});</script></div>`,
        ),
      );
    }

    if (path === '/') {
      if (mode === 'wrong-address') {
        const files = ['themes/storefront/style.css', 'themes/storefront/assets/css/base/icons.css', 'plugins/woocommerce/assets/client/blocks/wc-blocks.css'];
        return html(200, layout('Home', `${files.map((f) => `<link rel="stylesheet" href="${OLD_ADDRESS}/wp-content/${f}">`).join('')}<h1>Freshly roasted in the Aegean</h1>`));
      }
      if (mode === 'partner-widget') return html(200, layout('Home', '<h1>Freshly roasted in the Aegean</h1><script src="http://reviews-partner.invalid/wp-content/plugins/stars/widget.js" async></script>'));
      return html(200, layout('Home', `<div class="hero"><h1>Freshly roasted in the Aegean</h1><p>Small-batch coffee, shipped across Greece and Cyprus.</p><a class="button" href="/shop/">Shop now</a></div>${productList()}`, 'home woocommerce-js'));
    }
    if (path === '/shop/') return html(200, layout('Shop', `<h1>Shop</h1>${productList()}`));
    if (path === '/wp-json/wc/store/v1/products') {
      return json(
        200,
        PRODUCTS.map((p) => ({
          id: p.id,
          name: p.name,
          permalink: `${mode === 'wrong-address' ? OLD_ADDRESS : `http://${req.headers.host}`}/product/${p.slug}/`,
          type: 'simple',
          is_purchasable: mode !== 'catalogue' && mode !== 'no-price' && mode !== 'catalogue-no-price',
          is_in_stock: p.inStock,
          prices: { price: mode === 'free-order' || mode === 'no-price' || mode === 'catalogue-no-price' ? '0' : p.price.replace(/\D/g, '') },
          price_html: mode === 'no-price' ? '' : mode === 'catalogue-no-price' ? '<a href="/my-account/">Log in to see prices</a>' : `<span class="woocommerce-Price-amount amount">${p.price}</span>`,
        })),
      );
    }
    if (path === '/wp-json/wc/store/v1/cart' || path === '/wp-json/wc/store/v1/cart/update-customer') {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      req.on('end', () => {
        const nowhere = mode === 'no-location' || mode === 'no-location-no-payment' || mode === 'payment-elsewhere-only' || mode.endsWith('payment-after-address');
        const address = { country: nowhere ? '' : mode === 'payment-not-abroad' ? 'US' : mode === 'visitor-abroad' ? 'US' : mode === 'delivery-none-abroad' ? 'DE' : mode === 'delivery-cyprus-only' ? 'GR' : 'CY', postcode: '', ...(body ? (JSON.parse(body) as { shipping_address?: object }).shipping_address : mode === 'cod-with-postcode' ? addressIn(req) : {}) };
        if (body && req.headers.nonce !== 'demo-nonce') return json(401, { code: 'woocommerce_rest_missing_nonce', message: 'Missing the Nonce header.' });
        const n = cartCount(req);
        const offered =
          mode === 'no-delivery' || mode === 'delivery-none-abroad' || mode === 'payment-elsewhere-only' ? false : mode === 'no-location' || mode === 'delivery-cyprus-only' || mode === 'visitor-abroad' || mode === 'blocks-payment-after-address' ? address.country === 'CY' : mode === 'delivery-after-address' || mode === 'cod-with-postcode' ? address.postcode !== '' : mode === 'delivery-by-area' ? address.postcode === '3035' : true;
        json(
          200,
          {
            items_count: n,
            items: [],
            needs_payment: mode !== 'free-order',
            needs_shipping: n > 0,
            has_calculated_shipping: n > 0,
            shipping_address: address,
            billing_address: address,
            payment_methods: mode === 'payment' || mode === 'payment-greek' || mode === 'blocks-no-payment' || (mode !== 'blocks-payment-after-address' && !paysFrom(address.country)) ? [] : ['stripe', 'cod'],
            shipping_rates: n > 0 ? [{ package_id: 0, destination: address, shipping_rates: offered ? [{ rate_id: 'flat_rate:1', name: 'Courier delivery' }] : [] }] : [],
            errors: n > 0 && mode === 'min-order' ? [{ code: 'min_order', message: MIN_ORDER }] : n > 0 && mode === 'cart-service-down' ? [{ code: 'error', message: SERVICE_DOWN }] : [],
          },
          { nonce: 'demo-nonce', ...(body ? { 'set-cookie': `demo_address=${encodeURIComponent(JSON.stringify(address))}; Path=/; SameSite=Lax` } : {}) },
        );
      });
      return;
    }

    const productMatch = /^\/product\/([a-z0-9-]+)\/$/.exec(path);
    if (productMatch) {
      const p = PRODUCTS.find((x) => x.slug === productMatch[1]);
      if (!p) return html(404, layout('Not found', '<h1>Page not found</h1>'));
      const notice = url.searchParams.has('added')
        ? `<div class="woocommerce-message" role="alert"><a href="/cart/" class="button wc-forward">View cart</a> “${p.name}” has been added to your cart.</div>`
        : '';
      if (mode === 'catalogue' || mode === 'no-price') return html(200, layout(p.name, `<div class="product"><h1 class="product_title">${p.name}</h1></div>`));
      const page = (inner: string) => html(200, layout(p.name, `<div class="product"><div class="summary entry-summary"><h1 class="product_title">${p.name}</h1>${inner}<div class="product_meta">Category: <a href="/shop/">Coffee</a></div></div></div>`));
      if (mode === 'catalogue-snippet') return page('<a href="/my-account/">Login to see prices</a>');
      // The button is lost; the wish list next to it asks for an account in every shop.
      if (mode === 'button-gone') return page(`<p class="price">${p.price}</p><div class="yith-add-to-wishlist"><a href="/my-account/">Add to wishlist</a></div>`);
      const points = '<p class="acme-points">Earn 14 points: <a href="/my-account/">log in or join the club</a></p>';
      if (mode === 'points-button-gone') return page(`<p class="price">${p.price}</p>${points}`);
      if (mode === 'sold-out-first' && p === PRODUCTS[0]) return page(`<p class="price">${p.price}</p><p class="stock out-of-stock">Out of stock</p>`);
      const brokenButton = mode === 'add-to-cart' || mode.startsWith('optional-field-dead');
      const after = `${mode === 'holiday-notice' || mode === 'countdown-notice' || mode === 'optional-field-ajax-crash' ? AJAX_ADD : ''}${mode === 'optional-field-dead-polling' ? VIEWERS : ''}${mode === 'points-line' ? points : ''}${mode.startsWith('mini-cart') ? `<script>var wc_add_to_cart_params={"cart_url":"/kalathi/"};</script>${notice ? MINI_CART : ''}` : ''}`;
      const form = `<form class="cart" method="post" action="/?add-to-cart=${p.id}"><input type="number" name="quantity" value="1" min="1">${customerField(p)}<label><input type="checkbox" name="gift-wrap" value="1"> Gift wrap</label>
<button type="${brokenButton ? 'button' : 'submit'}" name="add-to-cart" value="${p.id}" class="single_add_to_cart_button button alt">Add to cart</button></form>
${brokenButton ? `<script>document.querySelector('.single_add_to_cart_button').addEventListener('click',function(){ wc_add_to_cart_variation_params.ajax_url; });</script>` : ''}`;
      return html(200, layout(p.name, `${mode === 'holiday-notice' ? HOLIDAY : mode === 'countdown-notice' ? COUNTDOWN : mode === 'floating-bar' ? floatingBar(p) : ''}${notice}<div class="product"><div class="thumb" style="height:240px"></div><h1 class="product_title">${p.name}</h1><p class="price">${p.price}</p>${form}</div>${after}`));
    }

    if (path === '/cart/') {
      // A page cache hands everyone the empty cart of the first visitor.
      const n = mode === 'cart-cached' ? 0 : cartCount(req);
      if (!n) return html(200, layout('Cart', '<h1>Cart</h1><p class="cart-empty woocommerce-info">Your cart is currently empty.</p><a class="button" href="/shop/">Return to shop</a>'));
      const added = url.searchParams.has('added')
        ? '<div class="woocommerce-message" role="alert"><a href="/shop/" class="button wc-forward">Continue shopping</a> Product has been added to your cart.</div>'
        : '';
      if (mode === 'password-cart') return html(200, layout('Cart', `<h1>Cart</h1>${PASSWORD_FORM}`, 'woocommerce-cart woocommerce-page'));
      if (mode === 'login-in-place-cart') return html(200, layout('Cart', MEMBERS_ONLY, 'woocommerce-cart woocommerce-page'));
      if (mode === 'blocks-cart-below') return html(200, layout('Cart', BLOCK_CART_BELOW));
      return html(
        200,
        layout(
          'Cart',
          `${added}<nav><a href="/checkout/">Checkout</a></nav>${mode === 'cart-minimum-no-button' ? `<ul class="woocommerce-error" role="alert"><li>${MIN_ORDER}</li></ul>` : ''}<h1>Cart</h1><form class="woocommerce-cart-form"><table><tr><th>Product</th><th>Qty</th><th>Total</th></tr><tr class="cart_item"><td>${PRODUCTS[0]!.name}</td><td>${n}</td><td>${PRODUCTS[0]!.price}</td></tr></table></form>
${mode === 'cart-own-checkout-link' ? '<p><a href="/checkout/" class="button">Pay for my coffee</a></p>' : mode === 'cart-script-button' ? '<p><button type="button" onclick="location.href=\'/checkout/\'">Checkout now</button></p>' : mode === 'cart-link-on-scroll' ? LINK_ON_SCROLL : ''}<div class="${mode === 'cart-link-on-scroll' ? 'cart-end' : 'wc-proceed-to-checkout'}" style="margin-top:20px">${/no-checkout-button$|^cart-own|^cart-link|^cart-script|no-button$|^no-way/.test(mode) ? '' : '<a href="/checkout/" class="checkout-button button alt wc-forward">Proceed to checkout</a>'}</div>`,
        ),
      );
    }

    // "Log in before checkout": guests who open the page are sent to the login page.
    if (cartCount(req) && ((mode.startsWith('login-redirect') && path === '/checkout/') || (mode === 'login-redirect-cart' && path === '/cart/'))) {
      if (mode === 'login-redirect-script') return html(200, layout('Checkout', '<script>location.replace("/my-account/?redirect_to=checkout");</script>'));
      return html(302, '', { location: mode === 'login-redirect-broken' ? '/privacy-policy/' : '/my-account/?redirect_to=checkout' });
    }
    if (path === '/checkout/') {
      if (mode === 'checkout') return html(500, CRITICAL_ERROR);
      if (mode === 'cart-minimum-no-button' || mode === 'no-way-to-checkout') return html(404, layout('Not found', '<h1>Page not found</h1>'));
      if (mode === 'password-checkout') return html(200, layout('Checkout', `<h1>Checkout</h1>${PASSWORD_FORM}`, 'woocommerce-checkout woocommerce-page'));
      if (mode === 'login-account-form') return html(200, layout('Checkout', ACCOUNT_LOGIN, 'woocommerce-checkout woocommerce-account woocommerce-page'));
      if (mode.startsWith('login-in-place') || mode === 'login-popup-no-checkout') {
        // The body keeps WooCommerce's mark, because the address is still that of the checkout.
        const page = (body: string) => layout('Checkout', body, 'woocommerce-checkout woocommerce-page');
        if (mode === 'login-popup-no-checkout') return html(200, page(`<h1>Checkout</h1><div class="acme-popup" style="position:fixed;bottom:0">${MEMBERS_FORM}</div>`));
        const cutOff = page(`${MEMBERS_ONLY}${DIED_WITH_TEXT}${CUT}`);
        return html(200, mode === 'login-in-place-cut-off' ? cutOff.slice(0, cutOff.indexOf(CUT)) : page(`${mode === 'login-in-place-crash' ? LONG_MENU : ''}${MEMBERS_ONLY}${mode === 'login-in-place-crash' ? PHP_FATAL_PLAIN : ''}`));
      }
      if (mode === 'min-order' || mode === 'cart-service-down') return html(200, layout('Checkout', `<h1>Checkout</h1>${CART_REFUSED}`));
      if (mode === 'checkout-page') return html(200, layout('Privacy policy', `${SEARCH_WIDGET}<h1>Privacy policy</h1><p>We only keep what we need to send your order.</p>`));
      if (mode === 'blocks' || mode === 'blocks-no-payment') {
        const form = LOGIN_CHECKOUTS['offered-blocks']!;
        const body = mode === 'blocks' ? form : form.replace(/(<div class="wc-block-checkout__payment-method">)[\s\S]*?<\/div>/, '$1<div class="wc-block-checkout__no-payment-methods-notice">There are no payment methods available.</div></div>');
        return html(200, layout('Checkout', `<h1>Checkout</h1>${body}${TOTALS_UPDATE}`));
      }
      if (mode.startsWith('blocks-') || mode === 'cod-with-postcode') {
        const hidden = mode === 'blocks-email-hidden' ? '.wc-block-checkout__contact-fields' : mode === 'blocks-payment-hidden' ? '.wc-block-checkout__payment-method' : '';
        return html(200, layout('Checkout', `<h1>Checkout</h1>${blockSections(paysFrom(addressIn(req).country) ? BLOCK_METHODS : NO_METHODS_BLOCK, hidden)}${mode === 'blocks-own-pay-button' ? OWN_PAY_BUTTON : mode === 'cod-with-postcode' ? COD_LATER : ''}`));
      }
      if (mode === 'rest-closed' || mode === 'rest-firewall') return html(200, layout('Checkout', `<h1>Checkout</h1>${LOGIN_CHECKOUTS['offered-blocks']}`));
      // A half-finished update: the block's place on the page is there, the script that fills it is not.
      if (mode === 'checkout-script') {
        return html(200, layout('Checkout', '<h1>Checkout</h1><div data-block-name="woocommerce/checkout" class="wp-block-woocommerce-checkout wc-block-checkout is-loading"></div><script src="/wp-content/plugins/woocommerce/assets/client/blocks/checkout-frontend.js?ver=1"></script>'));
      }
      // Fails every other visit, like an overloaded server.
      if (mode === 'flaky-checkout' && checkoutHits++ % 2 === 0) return html(500, CRITICAL_ERROR);
      if (mode === 'cart-session' || !cartCount(req)) {
        return html(200, layout('Cart', '<h1>Cart</h1><p class="cart-empty woocommerce-info">Your cart is currently empty.</p>'));
      }
      // Wholesale and members-only shops: guests get the login form where the checkout form belongs.
      if (mode === 'login-required') {
        return html(200, layout('Checkout', `${SEARCH_WIDGET}<h1>Checkout</h1><div class="woocommerce">${NOTICES}${LOGIN_FORM}${NOTICES}You must be logged in to checkout.</div>${checkoutParams('no')}`));
      }
      if (checkout === 'blocks' && mode === 'none') return html(200, layout('Checkout', `<h1>Checkout</h1>${blockPayments(payments)}`));
      // WooCommerce leaves out the payment methods when the order total is zero.
      const methods =
        mode === 'free-order'
          ? ''
          : mode === 'own-pay-button-only' || mode === 'steps-own-pay-button-only'
          ? '<ul class="wc_payment_methods payment_methods methods"><li class="wc_payment_method payment_method_ppcp-gateway"><input type="radio" name="payment_method" value="ppcp-gateway" checked style="display:none"> <label>PayPal</label></li></ul>'
          : mode === 'payment' || !paysFrom(addressIn(req).country)
          ? '<ul class="wc_payment_methods payment_methods methods"><li class="woocommerce-notice woocommerce-notice--info woocommerce-info">Sorry, it seems that there are no available payment methods. Please contact us if you require assistance.</li></ul>'
          : mode === 'payment-greek' || mode === 'steps-no-payment'
          ? NO_METHODS_GREEK
          : `<ul class="wc_payment_methods payment_methods methods">${classicPayments(payments)}</ul>`;
      if (mode.startsWith('steps-')) return html(200, layout('Checkout', `<h1>Checkout</h1>${stepsCheckout(methods, mode === 'steps-login-first')}${mode.startsWith('steps-review') ? ORDER_REVIEW : mode === 'steps-email-hidden' ? HIDE_EMAIL : mode === 'steps-own-pay-button-only' ? OWN_PAY_BUTTON : mode === 'steps-order-transparent' ? CHECKOUT_EXTRAS['order-button-transparent'] : mode === 'steps-list-hidden' ? CHECKOUT_EXTRAS['payment-list-hidden'] : mode === 'steps-script-gone' ? '<script src="/wp-content/plugins/wp-multi-step-checkout/assets/js/script-gone.js?ver=2.36"></script>' : mode === 'steps-widget-gone' ? '<script src="http://reviews-partner.invalid/wp-content/plugins/stars/widget.js"></script>' : ''}`, 'woocommerce-js has-coupon-code-fields'));
      return html(
        200,
        layout(
          'Checkout',
          `<h1>Checkout</h1><form name="checkout" method="post" class="checkout woocommerce-checkout" action="/order/">
<p class="form-row form-row-first validate-required" id="billing_first_name_field"><label for="billing_first_name">First name</label><input id="billing_first_name" name="billing_first_name"></p>
<p class="form-row form-row-wide validate-required validate-email" id="billing_email_field"><label for="billing_email">Email address</label><span class="woocommerce-input-wrapper"><input id="billing_email" name="billing_email" type="email">${mode === 'words-over-field' ? '<span class="fl-ph">Your email</span>' : ''}</span></p>
<div id="payment" class="woocommerce-checkout-payment"${mode === 'payment-hidden' ? ' style="display:none"' : ''}>${methods}<button type="submit" class="button alt" name="woocommerce_checkout_place_order" id="place_order" value="Place order">Place order</button></div></form>${
            mode.startsWith('order-review') ? ORDER_REVIEW : mode === 'side-basket' ? SIDE_BASKET : mode === 'label-over-field' || mode === 'words-over-field' ? FLOATING : CHECKOUT_EXTRAS[mode] ?? ''
          }`,
        ),
      );
    }

    const loginCheckout = /^\/login-checkout\/([a-z-]+)\/$/.exec(path)?.[1];
    // "required-script-after-html": a finished "log in first" page with a statistics snippet printed
    // after its closing tag, as an auto-appended file or a shutdown hook does.
    const afterHtml = loginCheckout === 'required-script-after-html';
    const shape = LOGIN_CHECKOUTS[afterHtml ? 'required-bare' : (loginCheckout ?? '')];
    if (shape) {
      const page = layout('Checkout', `${SEARCH_WIDGET}<h1>Checkout</h1>${shape}`);
      if (afterHtml) return html(200, `${page}\n<script>window.shopStats=1;</script>\n`);
      return html(200, page.includes(CUT) ? page.slice(0, page.indexOf(CUT)) : page);
    }

    if (path === '/order/') {
      orders++;
      return html(200, layout('Order received', '<h1>Order received</h1><p>Thank you. Your order has been received.</p>'));
    }
    if (url.searchParams.get('wc-ajax') === 'checkout' && req.method === 'POST') {
      orders++;
      return json(200, { result: 'success', redirect: '/order/' });
    }
    if (path === '/spa-checkout/') {
      // A single-page-app checkout: a React-style div button, a web component with shadow DOM,
      // and a "Pay now" payment-method choice that must stay clickable.
      return html(
        200,
        layout(
          'Checkout',
          `<h1>Checkout</h1>
<label class="method"><input type="radio" name="pm" value="klarna"> Pay now</label>
<div class="pay-div" style="cursor:pointer;background:#8a5a2b;color:#fff;padding:10px;display:inline-block">Pay now</div>
<pay-button></pay-button><p id="result"></p>
<script>
function order(){fetch('/order/',{method:'POST'}).then(function(){document.getElementById('result').textContent='Order placed';});}
document.querySelector('.pay-div').addEventListener('click',order);
customElements.define('pay-button',class extends HTMLElement{connectedCallback(){var r=this.attachShadow({mode:'open'});r.innerHTML='<button style="padding:10px">Complete order</button>';r.querySelector('button').addEventListener('click',order);}});
</script>`,
        ),
      );
    }
    if (path === '/ajax-checkout/') {
      // A theme whose final button has an innocent label and places the order over AJAX.
      return html(
        200,
        layout(
          'Checkout',
          `<h1>Checkout</h1><button type="button" id="go" class="button">Continue</button><p id="result"></p>
<script>document.getElementById('go').addEventListener('click',function(){fetch('/?wc-ajax=checkout',{method:'POST',body:'billing_email=a%40b.c'}).then(function(r){return r.json()}).then(function(){document.getElementById('result').textContent='Order placed';}).catch(function(){document.getElementById('result').textContent='Request failed';});});</script>`,
        ),
      );
    }
    if (path === '/greek-checkout/') {
      // A Greek theme that uppercases its button label and wraps it in a span (safe-mode test page).
      return html(
        200,
        layout(
          'Ταμείο',
          `<h1>Ταμείο</h1><form method="post" action="/order/"><label>Email <input id="email" name="email" type="email"></label>
<button type="submit" class="confirm" style="text-transform:uppercase"><span class="lbl">Ολοκλήρωση παραγγελίας</span></button></form>`,
        ),
      );
    }

    if (path === '/contact/' && mode !== 'page-gone') {
      // A hidden newsletter popup and a visible newsletter bar come before the real form, and an
      // invisible reCAPTCHA v3 badge sits on the page, as on many WordPress sites.
      return html(
        200,
        layout(
          'Contact',
          `<form class="newsletter-popup" style="display:none"><input type="email" name="EMAIL"><button>Subscribe</button></form>
<form class="newsletter-bar"><input type="email" name="EMAIL" placeholder="Newsletter"><button>Subscribe</button></form>
<div class="grecaptcha-badge"><iframe src="/__fixtures/recaptcha/api2/anchor?k=x&size=invisible" width="256" height="60"></iframe></div>
<h1>Contact us</h1><div class="wpcf7"><form class="wpcf7-form init" action="/contact/submit" method="post" novalidate>
<label>Your name <input type="text" name="your-name" required></label>
<label>Your email <input type="email" name="your-email" required></label>
<label>Subject <input type="text" name="your-subject"></label>
<label>Your message <textarea name="your-message" rows="4"></textarea></label>
<label><input type="checkbox" name="acceptance" required> I agree to the privacy policy</label>
<input type="submit" value="Send" class="wpcf7-submit"><div class="wpcf7-response-output" aria-hidden="true"></div></form></div>
<script>document.querySelector('.wpcf7-form').addEventListener('submit',function(e){e.preventDefault();var f=e.target;
fetch('/contact/submit',{method:'POST',body:new URLSearchParams(new FormData(f))}).then(function(r){return r.json()}).then(function(d){
if(d.status==='robot'){f.insertAdjacentHTML('beforeend','<p class="form-alert">'+d.message+'</p>');return;}
f.className='wpcf7-form '+({mail_sent:'sent',spam:'spam',validation_failed:'invalid'}[d.status]||'failed');var o=f.querySelector('.wpcf7-response-output');o.textContent=d.message;o.removeAttribute('aria-hidden');});});</script>`,
        ),
      );
    }
    if (path === '/contact/submit' && req.method === 'POST') {
      if (mode === 'contact') return json(200, { status: 'mail_failed', message: 'There was an error trying to send your message. Please try again later.' });
      // Contact Form 7 uses the same wording for spam as for a mail failure; only the status differs.
      if (mode === 'contact-spam') return json(200, { status: 'spam', message: 'There was an error trying to send your message. Please try again later.' });
      if (mode === 'contact-invalid') return json(200, { status: 'validation_failed', message: 'One or more fields have an error. Please check and try again.' });
      // A hand-built form whose bot check (e.g. reCAPTCHA v3 score) turned the monitor away.
      if (mode === 'contact-robot') return json(200, { status: 'robot', message: 'Επιβεβαιώστε ότι δεν είστε ρομπότ και δοκιμάστε ξανά.' });
      let form = '';
      req.on('data', (chunk: Buffer) => (form += chunk.toString('utf8')));
      req.on('end', () => {
        sendContactEmail(form);
        json(200, { status: 'mail_sent', message: 'Thank you for your message. It has been sent.' });
      });
      return;
    }

    html(404, layout('Not found', '<h1>Page not found</h1>'));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const actual = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        url: `http://${host}:${actual}`,
        port: actual,
        orders: () => orders,
        setMode: (m) => {
          mode = m;
        },
        mode: () => mode,
        setMail: (mailbox, fate = 'inbox', lateMs = 2_000) => {
          mail = mailbox ? { mailbox, fate, lateMs } : undefined;
        },
        setPayments: (methods = DEMO_PAYMENTS, kind = 'classic') => {
          payments = methods;
          checkout = kind;
        },
        contactMessages: () => contactMessages,
        close: () =>
          new Promise<void>((r) => {
            for (const timer of pending) clearTimeout(timer);
            server.closeAllConnections();
            server.close(() => r());
          }),
      });
    });
  });
}
