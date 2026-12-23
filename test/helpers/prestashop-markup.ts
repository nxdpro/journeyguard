/**
 * Pages of a real PrestaShop 9.2.1 shop (lab/prestashop), captured and cut down to what the preset and
 * its neighbours look at: ids, classes, attributes and endpoints are the shop's own. Theme
 * "hummingbird" unless a name says "classic".
 */

export interface PageOptions {
  /** The address of the contact page, when the shop has no friendly addresses. */
  contact?: string;
  /** <body id>: PrestaShop's name of the page in every theme and language. */
  id: string;
  title: string;
  /** More categories in the menu. */
  categories?: string;
  /** What the server prints as "var prestashop". */
  data?: Record<string, unknown>;
  classes?: string;
  /** Without themes/core.js the add-to-cart button sends the bare form. */
  noScript?: boolean;
}

/** Header, footer and newsletter box as on every page. The newsletter's field is also called "email". */
export function page(o: PageOptions, content: string): string {
  const data = o.data ? `<script type="text/javascript">\n        var prestashop = ${JSON.stringify(o.data)};\n    </script>` : '';
  return `<!doctype html>
<html lang="en-US">
<head>
<meta charset="utf-8"><title>${o.title}</title>
<link rel="icon" type="image/vnd.microsoft.icon" href="/img/favicon.ico">
${data}
</head>
<body id="${o.id}" class="lang-en country-gr currency-eur layout-full-width page-${o.id} tax-display-enabled ${o.classes ?? ''}">
<header id="header" class="header"><nav class="ps-mainmenu"><ul><li class="type-category" data-id="category-3"><a href="/3-clothes" data-depth="1">Clothes</a></li>${o.categories ?? ''}<li><a href="${o.contact ?? '/contact-us'}">Contact us</a></li></ul></nav></header>
<main id="wrapper" class="wrapper"><div id="main-content"></div><div id="notifications"><div class="container"></div></div>
${content}
</main>
<footer id="footer" class="footer"><div class="email_subscription"><form class="col-lg-6" action="/#emailsubscription_anchor_displayFooterBefore" method="post"><div class="d-flex gap-2 align-items-center mb-2"><label for="emailsubscription_input" class="visually-hidden">Your email address</label><input class="form-control flex-grow-1" type="email" name="email" value="" placeholder="Your email address" id="emailsubscription_input" autocomplete="email" required /><input class="btn btn-primary" type="submit" name="submitNewsletter" value="Subscribe" /></div></form></div></footer>
${o.noScript ? '' : ADD_TO_CART_SCRIPT}
</body></html>`;
}

/** What themes/core.js does with the button: the same request, and the answer goes into a modal. */
const ADD_TO_CART_SCRIPT = `<script>document.addEventListener('click',function(e){var b=e.target.closest('[data-button-action="add-to-cart"]');if(!b||!window.prestashop)return;e.preventDefault();
var f=b.form,q=new URLSearchParams(new FormData(f));q.set('add','1');q.set('action','update');
fetch(f.action,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded; charset=UTF-8'},body:q.toString()}).then(function(r){return r.json()}).then(function(d){
if(d.success)document.body.insertAdjacentHTML('beforeend','<div id="blockcart-modal" class="blockcart-modal modal fade show" role="dialog"><p>Product successfully added to your shopping cart</p><a href="/cart?action=show" class="btn btn-primary">Proceed to checkout</a></div>');});});</script>`;

/** One product of a listing, with its own add-to-cart button when it can be bought from there. */
export function miniature(p: { id: number; name: string; url: string; buyable: boolean }): string {
  const button = p.buyable
    ? `<form class="product-miniature__form" action="/cart" method="post"><input type="hidden" value="${p.id}" name="id_product"><button data-button-action="add-to-cart" class="product-miniature__add btn btn-primary" type="submit">Add to cart</button></form>`
    : '';
  return `<article class="product-miniature js-product-miniature" data-id-product="${p.id}" data-id-product-attribute="0"><a class="product-miniature__link" href="${p.url}"><p class="product-miniature__title">${p.name}</p></a>${button}<a class="quick-view js-quick-view" href="#" data-link-action="quickview">Quick view</a><a class="wishlist" href="/index.php?controller=contact">Add to wishlist</a></article>`;
}

/** The part PrestaShop sends again when a customer changes an option (product_add_to_cart). */
export function addToCartPart(enabled: boolean, note = ''): string {
  return `<div class="product__add-to-cart-container product-add-to-cart js-product-add-to-cart">
 <div id="product-availability" class="product__availability js-product-availability"${note ? '' : ' hidden=""'}>${note ? `<div class="product__availability-status text-danger"><span>Out-of-Stock</span> <small class="d-block">${note}</small></div>` : ''}</div>
 <div class="product__actions-qty-add product-quantity">
 <input id="quantity_wanted" class="form-control js-quantity-wanted" value="1" min="1" name="qty" type="text" inputmode="numeric" pattern="[0-9]+">
 <div class="product__add-to-cart add"><button class="product__add-to-cart-button btn btn-primary" data-button-action="add-to-cart" type="submit"${enabled ? '' : ' aria-disabled="true" disabled'} data-ps-ref="add-to-cart" aria-label="Add to cart" title="Add to cart"><i class="material-icons" aria-hidden="true"></i>
 Add to cart
 </button></div></div></div>`;
}

export const variants = (size: string) => `<div class="product__variants js-product-variants"><fieldset class="product-variant"><legend class="form-label product-variant__legend" id="legend_1_1">Size</legend><div class="product-variant__attributes">
<select class="form-select" id="input_1_1" aria-labelledby="legend_1_1" data-product-attribute="1" name="group[1]">${[['1', 'S'], ['2', 'M'], ['3', 'L']].map(([v, t]) => `<option value="${v}"${v === size ? ' selected="selected"' : ''}>${t}</option>`).join('')}</select></div></fieldset>
<fieldset class="product-variant"><legend class="form-label product-variant__legend" id="legend_2_1">Color</legend><div id="group_2_1" class="product-variant__colors" role="radiogroup"><input class="input-color__input" type="radio" id="input_2_8_1" data-product-attribute="2" name="group[2]" value="8" checked="checked"><input class="input-color__input" type="radio" id="input_2_11_1" data-product-attribute="2" name="group[2]" value="11"></div></fieldset></div>`;

const escaped = (o: unknown) => JSON.stringify(o).replace(/"/g, '&quot;');

export function product(p: { id: number; name: string; addToCart: string; variants?: string; details: Record<string, unknown> }): string {
  return `<div class="product row js-product-container"><h1 class="product__name">${p.name}</h1>
<div class="product__actions js-product-actions"><form action="/cart" method="post" id="add-to-cart-or-refresh">
 <input type="hidden" name="token" value="b742f20fa9b11d3cb23fb220daf696eb">
 <input type="hidden" name="id_product" value="${p.id}" id="product_page_product_id">
 <input type="hidden" name="id_customization" value="0" id="product_customization_id" class="js-product-customization-id">
 ${p.variants ?? ''}${p.addToCart}</form></div>
<div class="js-product-details" id="product-details" data-product="${escaped({ id_product: p.id, reference: 'demo_1', customizable: 0, ...p.details })}"></div></div>
<section class="featured-products"><h2>Related</h2>${miniature({ id: 7, name: 'Mug The adventure begins', url: '/7-mug-the-adventure-begins.html', buyable: true })}</section>`;
}

/** The same part of the product page in the theme "classic". */
export const CLASSIC_PRODUCT = `<div class="product-actions js-product-actions"><form action="http://127.0.0.1:8281/cart" method="post" id="add-to-cart-or-refresh">
<input type="hidden" name="token" value="b742f20fa9b11d3cb23fb220daf696eb"><input type="hidden" name="id_product" value="1" id="product_page_product_id">
<div class="product-variants js-product-variants"><div class="clearfix product-variants-item"><span class="control-label">Size: S</span>
<select class="form-control form-control-select" id="group_1" aria-label="Size" data-product-attribute="1" name="group[1]"><option value="1" title="S" selected="selected">S</option><option value="2" title="M">M</option></select></div>
<div class="clearfix product-variants-item"><ul id="group_2"><li class="float-xs-left input-container"><label aria-label="White"><input class="input-color" type="radio" data-product-attribute="2" name="group[2]" value="8" title="White" checked="checked"></label></li></ul></div></div>
<div class="product-add-to-cart js-product-add-to-cart"><div class="add"><button class="btn btn-primary add-to-cart" data-button-action="add-to-cart" type="submit" disabled>
 <i class="material-icons shopping-cart"></i> Add to cart </button></div></div></form></div>`;

export function cart(o: { empty?: boolean; minimum?: string }): string {
  if (o.empty) return `<div class="cart-grid"><h1 class="page-title-section">Shopping Cart</h1><div class="cart__empty"><p>There are no more items in your cart</p><a class="btn btn-primary" href="/2-home">Continue shopping</a></div></div>`;
  const go = o.minimum
    ? `<div class="alert alert-warning" role="alert"> ${o.minimum} </div><div class="d-grid"><button type="button" class="btn btn-primary disabled" disabled="">Proceed to checkout</button></div>`
    : `<div class="d-grid"><a href="/order" class="btn btn-primary btn-lg">Proceed to checkout</a></div>`;
  return `<div class="cart-grid"><h1 class="page-title-section">Shopping Cart</h1><div class="cart-overview js-cart" data-refresh-url="//127.0.0.1/cart?ajax=1&amp;action=refresh"><ul><li class="cart__item"><div class="product-line"><a class="product-line__title" href="/6-mug-the-best-is-yet-to-come.html">Mug The best is yet to come</a>
<input class="js-cart-line-product-quantity form-control mw-100" name="product-quantity-spin" data-product-id="6" value="1" min="1" type="text" inputmode="numeric" pattern="[0-9]+"></div></li></ul></div>
<div class="cart-summary__actions checkout js-cart-detailed-actions">${go}</div></div>`;
}

const field = (name: string, type = 'text', required = true, value = '') =>
  `<div class="mb-3"><label class="form-label" for="field-${name}">${name}</label><input class="form-control" name="${name}" id="field-${name}" type="${type}" value="${value}"${required ? ' required' : ''}></div>`;
const box = (name: string, required: boolean) => `<input class="form-check-input" name="${name}" type="checkbox" value="1" id="field-${name}"${required ? ' required' : ''}>`;

export type Step = 'personal-information' | 'addresses' | 'delivery' | 'payment';
const METHOD = (n: number, module: string, name: string) =>
  `<div class="payment-option"><input class="payment-option__input form-check-input ps-shown-by-js" id="payment-option-${n}" data-module-name="${module}" name="payment-option" type="radio" value=""><label class="payment-option__label form-check-label" for="payment-option-${n}"> ${name} </label></div>`;
/** What is offered for a cart with nothing but downloads in it. */
export const METHODS_VIRTUAL = METHOD(1, 'ps_wirepayment', 'Pay by bank wire');
export const METHODS = METHODS_VIRTUAL + METHOD(2, 'ps_cashondelivery', 'Pay by Cash on Delivery');

/** What a module for invoices adds to the details of a guest: a number, and radio buttons whose own circle the theme hides. */
export const INVOICE = `${field('vat_number')}<div><input type="radio" name="document" value="1" id="document-1" required style="display:none"><label for="document-1">Receipt</label><input type="radio" name="document" value="2" id="document-2" required style="display:none"><label for="document-2">Invoice</label></div>`;

/** The address of a guest. The United States have a list of states that Greece does not. */
export function addressForm(country = '9'): string {
  const option = (id: string, name: string) => `<option value="${id}"${id === country ? ' selected' : ''}>${name}</option>`;
  const state = country === '21' ? '<select class="form-select" name="id_state" required><option value="" disabled selected>Please choose</option><option value="35">New York</option></select>' : '';
  return `<div class="js-address-form"><div class="alert alert-danger" style="display:none">Your address is incomplete, please update it.</div><form method="post" action="/order" data-refresh-url="/order?ajax=1&action=addressForm">${field('address1')}${field('postcode')}${field('city')}${state}
<select class="form-select js-country" name="id_country" required>${option('9', 'Greece')}${option('21', 'United States')}</select>${field('phone', 'tel', false)}<button type="submit" class="continue btn btn-primary" name="confirm-addresses" value="1">Continue to Shipping method</button></form></div>`;
}

/** What themes/core.js does when another country is chosen: a new form from the shop, with the typed values put back. */
const COUNTRY_SCRIPT = `<script>document.addEventListener('change',function(e){if(!e.target.matches('.js-country'))return;
var old=e.target.closest('.js-address-form'),inputs=function(){return document.querySelectorAll('.js-address-form input')};old.querySelector('[type=submit]').disabled=true;
fetch(old.querySelector('form').dataset.refreshUrl,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded; charset=UTF-8'},body:'id_country='+e.target.value+'&id_address=0'}).then(function(r){return r.json()}).then(function(d){
var typed={};inputs().forEach(function(i){typed[i.name]=i.value});old.outerHTML=d.address_form;inputs().forEach(function(i){i.value=typed[i.name]||''});});});</script>`;

/** The checkout in steps. Only the open one shows; the payment methods come into the page with the last one. */
export function checkoutInSteps(o: { step: Step; password?: boolean; extra?: string; delivered?: boolean; carriers?: boolean; methods?: string; refused?: string }): string {
  const section = (name: Step, title: string, body: string) =>
    `<section id="checkout-${name}-step" class="step tab-pane collapse ${name === o.step ? 'show active js-current-step step--current' : ''}"${name === o.step ? '' : ' style="display:none"'}><p class="page-title-section">${title}</p><div class="step__content">${body}</div></section>`;
  const personal = `<div id="checkout-guest-form"><form action="/order" class="js-customer-form" id="customer-form" method="post" data-ps-action="form-validation">
${o.refused ? `<div class="alert alert-danger">${o.refused}</div>` : ''}${field('firstname')}${field('lastname')}${field('email', 'email')}${o.password ? field('password', 'password') : ''}${o.extra ?? ''}
${box('optin', false)}${box('psgdpr', true)}${box('newsletter', false)}${box('customer_privacy', true)}<input type="hidden" name="submitCreate" value="1">
<button class="continue btn btn-primary" name="continue" data-link-action="register-new-customer" type="submit" value="1">Continue to Addresses</button></form></div>
<div id="checkout-login-form" style="display:none"><form id="login-form" action="/order" method="post">${field('email', 'email')}${field('password', 'password')}</form></div>`;
  const addresses = addressForm() + COUNTRY_SCRIPT;
  const delivery =
    o.carriers === false
      ? '<p class="alert alert-danger">Unfortunately, there are no carriers available for your delivery address.</p>'
      : `<form class="js-delivery-form" id="js-delivery" method="post" action="/order"><input type="radio" class="form-check-input" name="delivery_option[9]" id="delivery_option_1" value="1," checked><label for="delivery_option_1">Click and collect</label>
<button type="submit" class="continue btn btn-primary" name="confirmDeliveryOption" value="1"> Continue to Payment </button></form>`;
  const payment = `<div class="payment-options">${o.methods || '<p class="alert alert-danger">Unfortunately, there are no payment method available.</p>'}</div>
<form id="conditions-to-approve" method="GET"><input id="conditions_to_approve[terms-and-conditions]" name="conditions_to_approve[terms-and-conditions]" required type="checkbox" value="1"></form>
<div id="payment-confirmation" class="js-payment-confirmation"><button type="submit" class="btn btn-primary btn-lg disabled" disabled> Place order </button></div>`;
  return `<div class="checkout-grid row"><div class="tab-content">${section('personal-information', 'Personal Information', personal)}${section('addresses', 'Addresses', o.step === 'personal-information' ? '' : addresses)}${o.delivered === false ? '' : section('delivery', 'Shipping Method', o.step === 'delivery' ? delivery : '')}${section('payment', 'Payment', o.step === 'payment' ? payment : '')}</div></div>`;
}

/** The one-page checkout of 9.2. It stores the guest and the address by itself, while the fields are filled in. */
export const onePageCheckout = (extra = '') => `<form id="opc-form" class="one-page-checkout" method="POST" action="/order" data-ps-action="form-validation"><div class="js-opc-contact-section"><section class="one-page-checkout__section">${field('email', 'email')}${extra}${box('psgdpr', true)}${box('customer_privacy', true)}</section></div>
<div id="opc-delivery-address-fields">${field('firstname')}${field('lastname')}${field('address1')}${field('postcode')}${field('city')}<select class="form-select" name="id_country" id="field-id_country" required><option value="9" selected>Greece</option></select>${field('phone', 'tel', false)}</div>
<div class="one-page-checkout__placeholder" id="opc-delivery-methods" data-opc-carriers-state="awaiting-address"></div></form>
<div class="one-page-checkout__placeholder" id="opc-payment-methods" data-opc-payment-methods-state="awaiting-address"><div class="alert alert-info mb-0 js-opc-awaiting-address" role="status">Enter your delivery address</div></div>
<button class="one-page-checkout__submit btn btn-primary btn-lg w-100 disabled" type="button" id="opc-pay-button" disabled>Pay €11.90</button>
<script>(function(){var f=document.getElementById('opc-form'),guest=false,q=function(s){return f.querySelector(s)};
function send(name){return fetch('/module/ps_onepagecheckout/'+name+'?ajax=1',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(new FormData(f)).toString()}).then(function(r){return r.json()})}
f.addEventListener('change',function(){
if(!guest&&q('[name=email]').value&&q('[name=psgdpr]').checked&&q('[name=customer_privacy]').checked){send('guestinit').then(function(){guest=true});return;}
if(guest&&['firstname','lastname','address1','postcode','city'].every(function(n){return q('#opc-delivery-address-fields [name='+n+']').value}))send('savedraft').then(function(d){
var c=document.getElementById('opc-delivery-methods'),p=document.getElementById('opc-payment-methods');c.dataset.opcCarriersState='available';p.innerHTML=d.methods||'<p class="alert alert-danger">Unfortunately, there are no payment method available.</p>';p.dataset.opcPaymentMethodsState=d.methods?'available':'empty';});});})();</script>`;

/** "classic" with the one-page checkout: HTTP 200, header and footer, and this in the place of the form. */
export const CLASSIC_ONE_PAGE = '<div id="content-wrapper" class="js-content-wrapper col-xs-12"><p>Hello world! This is HTML5 Boilerplate.</p></div>';

export function login(back: string): string {
  const to = encodeURIComponent(back);
  return `<section id="content" class="page-content page-content--general"><div class="login"><h1 class="page-title-section"> Sign in </h1><form id="login-form" action="/login?back=${to}" method="post" data-ps-action="form-validation"><input type="hidden" name="back" value="${back}">
${field('email', 'email')}${field('password', 'password')}<input type="hidden" name="submitLogin" value="1"><button id="submit-login" class="btn btn-primary" data-link-action="sign-in" type="submit"> Sign in </button></form>
<a href="/registration?back=${to}" class="btn btn-outline-primary" data-link-action="display-register-form"> Create your account </a></div></section>`;
}

/** Maintenance mode, both themes: HTTP 503 and a page without any script. */
/** The page "Sitemap": every category of the shop. */
export const sitemap = (categories: [number, string][]) =>
  `<div class="sitemap row"><ul class="sitemap__tree">${categories.map(([id, name]) => `<li><a id="category-page-${id}" href="/${id}-${name.toLowerCase()}" title="${name}">${name}</a></li>`).join('')}</ul></div>`;

export const MAINTENANCE = {
  hummingbird: `<!doctype html><html lang=""><head><meta charset="utf-8"><title></title><link rel="stylesheet" href="/themes/hummingbird/assets/cache/theme-61f5fc39.css" type="text/css" media="all"></head><body>
<div id="layout-error" class="layout-error"><header class="page-header"><h1 class="error__title">We'll be back soon.</h1></header><section id="content" class="page-content page-content--maintenance"><div class="error__text">We are currently updating our shop and will be back really soon.</div></section></div></body></html>`,
  classic: `<!doctype html><html lang=""><head><meta charset="utf-8"><title></title><link rel="stylesheet" href="/themes/classic/assets/cache/theme-4b41a155.css" type="text/css" media="all"></head><body>
<div id="layout-error"><section id="main"><header class="page-header"><h1>We'll be back soon.</h1></header><section id="content" class="page-content page-maintenance">We are currently updating our shop and will be back really soon.</section></section></div></body></html>`,
};

/** The contactform module: after sending, the answer stands inside the form. */
export function contact(state: 'form' | 'sent' | 'failed', action = '/contact-us'): string {
  const answer = state === 'sent' ? '<div class="alert alert-success" role="alert" tabindex="0"><ul class="mb-0"><li>Your message has been successfully sent to our team.</li></ul></div>' : state === 'failed' ? '<div class="alert alert-danger" role="alert"><ul class="mb-0"><li>An error occurred while sending the message.</li></ul></div>' : '';
  return `<section class="contact-form"><form class="form-validation" action="${action}" method="post" data-ps-action="form-validation">${answer}${
    state === 'sent' ? '' : `<select name="id_contact"><option value="2">Customer service</option></select><input type="email" name="from" required><textarea name="message" rows="3" required></textarea><input class="btn btn-primary" type="submit" name="submitMessage" value="Send">`
  }</form></section>`;
}
