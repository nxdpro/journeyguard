/**
 * Pages of real OpenCart shops (4.1.0.4 and 3.0.5.1, default themes, lab/opencart), cut down to what a
 * visitor's journey needs. Ids, classes, field names and addresses are the shops' own. Their scripts
 * use jQuery and Bootstrap; the ones here do the same without them.
 */
export type Version = 3 | 4;

/** What OpenCart 4 puts before the method in a route is a dot, OpenCart 3 a slash. */
export const dot = (v: Version) => (v === 4 ? '.' : '/');

const HEAD: Record<Version, string> = {
  3: `<script src="catalog/view/javascript/jquery/jquery-3.7.1.min.js" type="text/javascript"></script>
<link href="catalog/view/theme/default/stylesheet/stylesheet.css" rel="stylesheet">
<script src="catalog/view/javascript/common.js" type="text/javascript"></script>`,
  4: `<script src="catalog/view/javascript/jquery/jquery-3.7.1.min.js" type="text/javascript"></script>
<link href="catalog/view/stylesheet/stylesheet.css" type="text/css" rel="stylesheet">
<script src="catalog/view/javascript/common.js" type="text/javascript"></script>`,
};

const STYLE = '<style>.collapse{display:none}.collapse.in{display:block}.collapsing{height:20px;overflow:hidden}.d-none{display:none}</style>';

export interface PageOptions {
  v: Version;
  base: string;
  title: string;
  /** Links of the menu. */
  menu?: string[];
}

export function page(o: PageOptions, content: string): string {
  const { v, base } = o;
  const menu = (o.menu ?? []).map((href) => `<li class="dropdown"><a href="${href}" class="dropdown-toggle">Desktops</a></li>`).join('');
  return `<!DOCTYPE html>
<html dir="ltr" lang="en"><head><meta charset="UTF-8" /><title>${o.title}</title><base href="${base}/" />
${HEAD[v]}${STYLE}</head>
<body>
${v === 4 ? '<div id="container"><div id="alert"></div>' : ''}
<nav id="top"><a href="${base}/index.php?route=account/login">Login</a> <a href="${base}/index.php?route=checkout/cart" title="Shopping Cart">Shopping Cart</a> <a href="${base}/index.php?route=checkout/checkout" title="Checkout">Checkout</a></nav>
<header><div id="logo">${v === 3 ? `<h1><a href="${base}/index.php?route=common/home">Your Store</a></h1>` : `<a href="${base}/index.php?route=common/home&amp;language=en-gb">Your Store</a>`}</div>
<div id="search" class="input-group"><input type="text" name="search" value="" placeholder="Search" class="form-control input-lg" /></div>
<div id="cart" class="btn-group"><button type="button" class="dropdown-toggle"><span id="cart-total">0 item(s) - 0.00€</span></button></div></header>
<nav id="menu" class="navbar"><ul class="nav navbar-nav">${menu}</ul></nav>
${content}
<footer><div class="container"><a href="${base}/index.php?route=information/contact${v === 4 ? '&amp;language=en-gb' : ''}">Contact Us</a><p>Powered By <a href="https://www.opencart.com">OpenCart</a></p></div></footer>
${v === 4 ? '</div>' : ''}
</body></html>`;
}

const wrap = (id: string, content: string) => `<div id="${id}" class="container"><div class="row"><div id="content" class="col-sm-12">${content}</div></div></div>`;

export const thumb = (v: Version, p: { id: number; name: string; url: string }) => `<div class="product-thumb">
  <div class="image"><a href="${p.url}"><img src="image/${p.id}.jpg" alt="${p.name}" class="img-responsive" /></a></div>
  <div class="caption"><h4><a href="${p.url}">${p.name}</a></h4></div>
  ${v === 3 ? `<div class="button-group"><button type="button" onclick="cart.add('${p.id}', '1');"><i class="fa fa-shopping-cart"></i></button></div>` : `<form method="post" data-oc-toggle="ajax"><button type="submit" formaction="index.php?route=common/cart.add"><i class="fa-solid fa-shopping-cart"></i></button><input type="hidden" name="product_id" value="${p.id}" /> <input type="hidden" name="quantity" value="1" /></form>`}
</div>`;

export const home = (v: Version, thumbs: string) => wrap('common-home', `<h3>Featured</h3><div class="row">${thumbs}</div>`);
export const category = (thumbs: string, more = false) =>
  wrap('product-category', `<h2>Desktops</h2><div class="row">${thumbs}</div>${more ? '<ul class="pagination"><li class="active"><span>1</span></li><li><a href="index.php?route=product/category&amp;path=20&amp;page=2">2</a></li></ul>' : ''}`);
/** A category (or the special offers) in which nothing is for sale: OpenCart's own sentence and the way on. */
export const emptyCategory = (v: Version) =>
  wrap('product-category', `<h2>Desktops</h2><p>There are no products to list in this category.</p>${v === 3 ? '<div class="buttons"><div class="pull-right"><a href="index.php?route=common/home" class="btn btn-primary">Continue</a></div></div>' : '<div class="text-end"><a href="index.php?route=common/home" class="btn btn-primary">Continue</a></div>'}`);
/** One with nothing but the categories below it. */
export const folder = (...below: string[]) =>
  wrap('product-category', `<h2>Desktops</h2><h3>Refine Search</h3><div class="row"><div class="col-sm-3"><ul>${below.map((href) => `<li><a href="${href}">PC (0)</a></li>`).join('')}</ul></div></div>`);
/** What OpenCart 3 answers to every address, with HTTP 200, when its database refuses a query. */
export const QUERY_FAILED = `<b>Warning</b>: mysqli::query(): (42000/1142): DELETE command denied to user 'shop'@'172.20.0.4' for table \`shop\`.\`oc_cart\` in <b>/var/www/html/system/library/db/mysqli.php</b> on line <b>25</b><b>Warning</b>: mysqli::query(): (42000/1142): INSERT, DELETE command denied to user 'shop'@'172.20.0.4' for table \`shop\`.\`oc_session\` in <b>/var/www/html/system/library/db/mysqli.php</b> on line <b>25</b>`;
/** What an encoded extension prints in place of a page when its loader is missing. */
export const NO_LOADER = 'Site error: the ionCube PHP Loader needs to be installed.';
/** The products of a theme of its own: none of OpenCart's names is left. */
export const ownGrid = wrap('product-category', '<h2>Desktops</h2><div class="theme-grid"><a class="theme-card" href="/iphone-page"><img src="image/40.jpg" alt=""/>iPhone</a></div>');
export const CUT = '<!-- the content -->';
/** The side column of a category page: it comes before the content. */
export const column = '<div id="product-category" class="container"><ul class="breadcrumb"><li><a href="/">Home</a></li></ul><div class="row"><aside id="column-left"><a href="index.php?route=product/manufacturer.info&amp;manufacturer_id=7"><img src="image/hp.jpg" alt="HP"/></a></aside>';
/** A homepage the owner wrote: a picture and a link in the owner's words. */
export const landing = (href: string) => `<div><h1>The phone</h1><p><a href="${href}"><img src="image/40.jpg" alt=""/></a></p><p><a class="btn btn-primary" href="${href}">Buy now</a></p></div>`;
/** The special offers when there are none. */
export const noOffers = wrap('product-special', '<h2>Special Offers</h2><p>There are no special offer products to list.</p><div class="buttons"><div class="pull-right"><a href="index.php?route=common/home" class="btn btn-primary">Continue</a></div></div>');
/** The picture in the slideshow of a new shop links to a product that is gone. */
export const banner = (id: number) => `<div class="swiper-viewport"><a href="index.php?route=product/product&amp;path=57&amp;product_id=${id}"><img src="image/banner.jpg" alt="" /></a></div>`;
export const maintenance = wrap('common-maintenance', '<h1 style="text-align:center;">We are currently performing some scheduled maintenance. <br/>We will be back as soon as possible. Please check back soon.</h1>');
export const notFound = (text: string) => wrap('error-not-found', `<h1>${text}</h1><p>${text}</p><div class="pull-right"><a href="index.php?route=common/home" class="btn btn-primary">Continue</a></div>`);

/** error.html of OpenCart 4: where a visitor is sent when something crashes. It answers HTTP 200. */
export const ERROR_HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"/><title>500 - INTERNAL ERROR</title><base href="{{ base }}"/></head>
<body class="bg-light"><div class="container-fluid"><h5>Internal Server Error!</h5>
<p class="text-black-50">There has been a problem loading the page you are looking for. We are working hard to resolve the issue and the page should return shortly.</p>
<p>If the problem persists please use the <a href="index.php?route=information/contact">contact us form</a> for help.</p></div></body></html>`;

/** What OpenCart 4 prints instead of a page, with HTTP 200, when its database is away. */
export const NO_DATABASE = `<b>Warning</b>: mysqli::real_connect(): (HY000/2002): Connection refused in <b>/var/www/html/system/library/db/mysqli.php</b> on line <b>75</b>Error: Error: Could not make a database link using root@db!<br/>Message: Connection refused
File: /var/www/html/system/library/db/mysqli.php
Line: 86

Backtrace: 0
File: /var/www/html/system/library/db.php
Line: 40
Class: Opencart\\System\\Library\\DB\\MySQLi
Function: __construct
`;

export type Options = 'none' | 'subscription' | 'size' | 'date-and-colour' | 'sold-out-sizes' | 'sold-out-colours' | 'file';
/** Where a theme puts the word "required": OpenCart's own on the row of the option. */
export type Mark = 'row' | 'label' | 'asterisk';

function options(v: Version, kind: Options, mark: Mark = 'row'): string {
  const group = (inner: string) => {
    const marked = mark === 'label' ? inner.replace('class="control-label"', 'class="control-label required"') : mark === 'asterisk' ? inner.replace('</label>', ' <span class="required">*</span></label>') : inner;
    return `<div class="${v === 4 ? 'mb-3' : 'form-group'}${mark === 'row' ? ' required' : ''}">${marked}</div>`;
  };
  const id = v === 4 ? 'input-option-' : 'input-option';
  const select = (values: string) => group(`<label class="control-label" for="${id}226">Select</label><select name="option[226]" id="${id}226" class="form-control"><option value=""> --- Please Select --- </option>${values}</select>`);
  switch (kind) {
    case 'none':
      return '';
    case 'subscription':
      return group('<label class="form-label" for="input-subscription">Subscription</label><select name="subscription_plan_id" id="input-subscription" class="form-select"><option value=""> --- Please Select --- </option><option value="900">Monthly</option></select>');
    case 'size':
      return select('<option value="15">Red</option><option value="16">Blue</option>');
    case 'sold-out-sizes':
      return select('');
    case 'sold-out-colours':
      return group(`<label class="control-label">Radio</label><div id="${id}218"> </div>`);
    case 'date-and-colour':
      return (
        group(`<label class="control-label">Radio</label><div id="${id}218"><div class="radio"><label><input type="radio" name="option[218]" value="5" /> Small</label></div><div class="radio"><label><input type="radio" name="option[218]" value="6" /> Medium</label></div></div>`) +
        group(`<label class="control-label">Checkbox</label><div id="${id}223"><div class="checkbox"><label><input type="checkbox" name="option[223][]" value="8" /> Checkbox 1</label></div></div>`) +
        group(`<label class="control-label">Date</label><input type="${v === 4 ? 'date' : 'text'}" name="option[219]" value="" data-date-format="YYYY-MM-DD" id="${id}219" class="form-control" />`)
      );
    case 'file':
      return group(`<label class="control-label">File</label><button type="button" id="button-upload222" class="btn btn-default btn-block">Upload File</button><input type="hidden" name="option[222]" value="" id="${id}222" />`);
  }
}

export interface ProductOptions {
  id: number;
  name: string;
  options?: Options;
  mark?: Mark;
  /** "none": as an extension for catalogues leaves it. "own": a theme with a button of its own. */
  button?: 'own' | 'none';
  script?: boolean;
}

export function product(v: Version, o: ProductOptions): string {
  const fields = `<input type="text" name="quantity" value="1" size="2" id="input-quantity" class="form-control" /><input type="hidden" name="product_id" value="${o.id}" />`;
  const button = o.button === 'own' ? '<a class="theme-buy">Add to Cart</a>' : `<button type="${v === 4 ? 'submit' : 'button'}" id="button-cart" class="btn btn-primary btn-lg btn-block">Add to Cart</button>`;
  const inner = `${options(v, o.options ?? 'none', o.mark)}${o.button === 'none' ? '' : fields + button}`;
  const route = `checkout/cart${dot(v)}add`;
  // As product.twig does it: OpenCart 4 sends the form, OpenCart 3 the fields in #product.
  const script = `<script type="text/javascript"><!--
(function () {
  var area = document.querySelector('#product'), button = document.querySelector('#button-cart');
  if (!button) return;
  var send = function (e) {
    e.preventDefault();
    var data = new URLSearchParams();
    area.querySelectorAll('input[type=text], input[type=date], input[type=hidden], input[type=radio]:checked, input[type=checkbox]:checked, select, textarea').forEach(function (f) { data.append(f.name, f.value); });
    fetch('index.php?route=${route}${v === 4 ? '&language=en-gb' : ''}', { method: 'POST', body: data }).then(function (r) { return r.json(); }).then(function (json) {
      if (json['success']) document.querySelector('${v === 4 ? '#alert' : '#content'}').insertAdjacentHTML('afterbegin', '<div class="alert alert-success alert-dismissible">' + json['success'] + '</div>');
    }).catch(function () {});
  };
  ${v === 4 ? "document.querySelector('#form-product').addEventListener('submit', send);" : "button.addEventListener('click', send);"}
})();
//--></script>`;
  return (
    wrap(
      v === 4 ? 'product-info' : 'product-product',
      `<h1>${o.name}</h1><ul class="list-unstyled"><li>Availability: In Stock</li></ul><div id="product">${v === 4 ? `<form id="form-product">${inner}</form>` : inner}</div><div class="related">${thumb(v, { id: 40, name: 'iPhone', url: 'index.php?route=product/product&product_id=40' })}</div>`,
    ) + (o.script === false ? '' : script)
  );
}

export interface CartLine {
  key: number;
  id: number;
  name: string;
  missing: boolean;
}

export function cart(v: Version, lines: CartLine[], warning = ''): string {
  if (!lines.length) {
    const text = '<h1>Shopping Cart</h1><p>Your shopping cart is empty!</p>';
    // OpenCart 3 shows its "not found" page for an empty cart, with HTTP 200.
    return v === 3 ? wrap('error-not-found', text) : wrap('checkout-cart', `<div id="shopping-cart">${text}<div class="text-end"><a href="index.php?route=common/home" class="btn btn-primary">Continue</a></div></div>`);
  }
  const said = warning || (lines.some((l) => l.missing) ? 'Products marked with *** are not available in the desired quantity or not in stock!' : '');
  const alert = said ? `<div class="alert alert-danger alert-dismissible"><i class="fa fa-exclamation-circle"></i> ${said} <button type="button" class="close" data-dismiss="alert">&times;</button></div>` : '';
  const row = (l: CartLine) => `<tr><td class="text-left"><a href="index.php?route=product/product&amp;product_id=${l.id}">${l.name}</a>${l.missing ? ' <span class="text-danger">***</span>' : ''}</td><td>${
    v === 3
      ? `<input type="text" name="quantity[${l.key}]" value="1" size="1" class="form-control" /><button type="button" class="btn btn-danger" onclick="cart.remove('${l.key}');"></button>`
      : `<form method="post" data-oc-target="#shopping-cart"><input type="text" name="quantity" value="1" size="1" class="form-control"/><input type="hidden" name="key" value="${l.key}"/></form>`
  }</td></tr>`;
  const table = `<h1>Shopping Cart</h1><table class="table table-bordered"><tbody>${lines.map(row).join('')}</tbody></table>`;
  const next = `<div class="buttons clearfix"><div class="pull-left"><a href="index.php?route=common/home" class="btn btn-default">Continue Shopping</a></div><div class="pull-right"><a href="index.php?route=checkout/checkout" class="btn btn-primary">Checkout</a></div></div>`;
  return v === 3 ? `<div id="checkout-cart" class="container">${alert}<div id="content"><form action="index.php?route=checkout/cart/edit" method="post">${table}</form>${next}</div></div>` : wrap('checkout-cart', `<div id="shopping-cart">${alert}<div id="output-cart">${table}</div>${next}</div>`);
}

export const login = wrap(
  'account-login',
  `<h2>Returning Customer</h2><form id="form-login" action="index.php?route=account/login" method="post"><input type="text" name="email" value="" id="input-email" class="form-control" /><input type="password" name="password" value="" id="input-password" class="form-control" /><button type="submit" class="btn btn-primary">Login</button></form>`,
);

/** A one-page checkout of another maker. */
export const OTHER_CHECKOUT = '<div id="quick-checkout"><div id="content"><label>E-Mail <input type="text" name="order_email" class="form-control" /></label><button id="quick-checkout-button-confirm">Confirm Order</button></div></div>';

// --- the checkout of OpenCart 4: one page -------------------------------------------------------------

export interface CheckoutOptions {
  guest: boolean;
  delivered: boolean;
  /** The part with the form is missing. */
  noForm?: boolean;
  /** A custom field of the shop. */
  extra?: string;
  /** Saves a payment method as soon as it opens, as some one-page checkouts do. */
  autosave?: boolean;
}

const COUNTRY = '<option value=""> --- Please Select --- </option><option value="55">Cyprus</option><option value="84" selected="selected">Greece</option>';

export function checkoutFour(o: CheckoutOptions): string {
  const field = (name: string, type = 'text') => `<div class="col mb-3 required"><label for="input-${name.replace(/_/g, '-')}" class="form-label">${name}</label> <input type="${type}" name="${name}" value="" id="input-${name.replace(/_/g, '-')}" class="form-control"/></div>`;
  const form = `<form id="form-register"><fieldset>
    ${o.guest ? '<div class="col mb-3 required"><input type="radio" name="account" value="1" id="input-register" class="form-check-input" checked/> <label for="input-register">Register Account</label> <input type="radio" name="account" value="0" id="input-guest" class="form-check-input"/> <label for="input-guest">Guest Checkout</label></div>' : ''}
    ${field('firstname')}${field('lastname')}${field('email')}${o.extra ?? ''}</fieldset>
    ${o.delivered ? `<fieldset id="shipping-address">${['shipping_company', 'shipping_address_1', 'shipping_address_2', 'shipping_city', 'shipping_postcode'].map((n) => field(n)).join('')}<select name="shipping_country_id" id="input-shipping-country" class="form-select">${COUNTRY}</select><select name="shipping_zone_id" id="input-shipping-zone" class="form-select"><option value=""> --- Please Select --- </option></select></fieldset>` : ''}
    <div id="password">${field('password', 'password')}</div>
    <button type="submit" id="button-register" class="btn btn-primary mt-2">Continue</button></form>`;
  const method = (kind: string) => `<div id="checkout-${kind}-method" class="mb-3"><fieldset><input type="text" name="${kind}_method" value="" id="input-${kind}-method" class="form-control" readonly/><button type="button" id="button-${kind}-methods" class="btn btn-primary">Choose</button></fieldset></div>`;
  return `<div id="checkout-checkout" class="container"><div class="row"><div id="content" class="col"><h1>Checkout</h1>
  <div class="col-md-7 mb-3">${o.noForm ? '' : `<div id="checkout-register">${form}</div>`}</div>
  <div class="col">${o.delivered ? method('shipping') : ''}${method('payment')}<div id="checkout-confirm"><div class="text-end"><button type="button" class="btn btn-primary" disabled>Confirm Order</button></div></div></div></div></div></div>
<script type="text/javascript"><!--
(function () {
  var $ = function (s) { return document.querySelector(s); };
  var post = function (route, data) { return fetch('index.php?route=' + route + '&language=en-gb', { method: 'POST', body: new URLSearchParams(data) }).then(function (r) { return r.json(); }); };
  var get = function (route) { return fetch('index.php?route=' + route + '&language=en-gb').then(function (r) { return r.json(); }); };
  var totals = function () { return fetch('index.php?route=checkout/confirm.confirm&language=en-gb').then(function (r) { return r.text(); }); };
  document.querySelectorAll('input[name=account]').forEach(function (r) { r.addEventListener('click', function () { $('#password').classList.toggle('d-none', r.value === '0'); }); });
  var country = $('#input-shipping-country');
  var zones = function () { country.disabled = true; get('localisation/country&country_id=' + country.value).then(function (j) { country.disabled = false; $('#input-shipping-zone').innerHTML = '<option value=""> --- Please Select --- </option>' + j.zone.map(function (z) { return '<option value="' + z.zone_id + '">' + z.name + '</option>'; }).join(''); }); };
  if (country) { country.addEventListener('change', zones); zones(); }
  if ($('#form-register')) $('#form-register').addEventListener('submit', function (e) { e.preventDefault(); post('checkout/register.save', new FormData(this)).then(function (j) { if (j.success) totals(); }); });
  var choose = function (kind, list, options) {
    $('#button-' + kind + '-methods').addEventListener('click', function () {
      get(list).then(function (j) {
        var all = j[kind + '_methods'];
        if (!all) return;
        var html = '<div id="modal-' + kind + '" class="modal"><form id="form-' + kind + '-method">', first = true;
        for (var i in all) for (var k in all[i][options]) { html += '<input type="radio" name="' + kind + '_method" value="' + all[i][options][k].code + '" id="m-' + i + '"' + (first ? ' checked' : '') + '/> <label for="m-' + i + '">' + all[i][options][k].name + '</label>'; first = false; }
        document.body.insertAdjacentHTML('beforeend', html + '<button type="submit" id="button-' + kind + '-method" class="btn btn-primary">Continue</button></form></div>');
        $('#form-' + kind + '-method').addEventListener('submit', function (e) { e.preventDefault(); post('checkout/' + kind + '_method.save', new FormData(this)).then(function (r) { if (r.success) { $('#modal-' + kind).remove(); totals(); } }); });
      });
    });
  };
  if ($('#button-shipping-methods')) choose('shipping', 'checkout/shipping_method.quote', 'quote');
  choose('payment', 'checkout/payment_method.getMethods', 'option');
  ${o.autosave ? "post('checkout/payment_method.save', { payment_method: 'cod.cod' }).then(totals).catch(function () {});" : ''}
})();
//--></script>`;
}

// --- the checkout of OpenCart 3: panels that fetch their content --------------------------------------

export function checkoutThree(o: CheckoutOptions): string {
  const panel = (id: string, title: string) => `<div class="panel panel-default"><div class="panel-heading"><h4 class="panel-title"><a href="#${id}">${title}</a></h4></div><div class="panel-collapse collapse" id="${id}"><div class="panel-body"></div></div></div>`;
  return `<div id="checkout-checkout" class="container"><div class="row"><div id="content" class="col-sm-12"><h1>Checkout</h1><div class="panel-group" id="accordion">
${panel('collapse-checkout-option', 'Step 1: Checkout Options')}${panel('collapse-payment-address', 'Step 2: Billing Details')}${o.delivered ? panel('collapse-shipping-address', 'Step 3: Delivery Details') + panel('collapse-shipping-method', 'Step 4: Delivery Method') : ''}${panel('collapse-payment-method', 'Step 5: Payment Method')}${panel('collapse-checkout-confirm', 'Step 6: Confirm Order')}
</div></div></div></div>
<script type="text/javascript"><!--
(function () {
  var $ = function (s) { return document.querySelector(s); };
  // Bootstrap 3: a panel that is told to open while another is still moving stays shut.
  var open = function (id) {
    if ($('.collapsing')) return;
    var now = $('.collapse.in'), next = $(id);
    if (now === next) return;
    if (now) now.classList.remove('in');
    next.classList.remove('collapse'); next.classList.add('collapsing');
    setTimeout(function () { next.classList.remove('collapsing'); next.classList.add('collapse', 'in'); }, 350);
  };
  document.querySelectorAll('.panel-title a').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); if ($(a.getAttribute('href') + ' .panel-body').innerHTML) open(a.getAttribute('href')); }); });
  var load = function (route, id) {
    return fetch('index.php?route=' + route).then(function (r) { if (!r.ok) throw new Error(r.statusText); return r.text(); })
      .then(function (html) { $(id + ' .panel-body').innerHTML = html; open(id); if (route === 'checkout/guest') zones(); }).catch(function (e) { alert(e.message); });
  };
  var zones = function () {
    var c = $('#input-payment-country'); c.disabled = true;
    fetch('index.php?route=checkout/checkout/country&country_id=' + c.value).then(function (r) { return r.json(); }).then(function (j) {
      c.disabled = false; $('#input-payment-zone').innerHTML = '<option value=""> --- Please Select --- </option>' + j.zone.map(function (z) { return '<option value="' + z.zone_id + '">' + z.name + '</option>'; }).join('');
    });
  };
  document.addEventListener('change', function (e) { if (e.target.id === 'input-payment-country') zones(); });
  var save = function (area, route, next, id) {
    var data = new URLSearchParams();
    document.querySelectorAll(area + ' :is(input[type=text], input[type=hidden], input[type=radio]:checked, input[type=checkbox]:checked, select, textarea)').forEach(function (f) { data.append(f.name, f.value); });
    fetch('index.php?route=' + route, { method: 'POST', body: data }).then(function (r) { return r.json(); }).then(function (j) { if (!j.error) load(next, id); });
  };
  document.addEventListener('click', function (e) {
    if (e.target.id === 'button-account') load('checkout/' + $('input[name=account]:checked').value, '#collapse-payment-address');
    if (e.target.id === 'button-guest') save('#collapse-payment-address', 'checkout/guest/save', ${o.delivered ? "'checkout/shipping_method', '#collapse-shipping-method'" : "'checkout/payment_method', '#collapse-payment-method'"});
    if (e.target.id === 'button-shipping-method') save('#collapse-shipping-method', 'checkout/shipping_method/save', 'checkout/payment_method', '#collapse-payment-method');
    if (e.target.id === 'button-payment-method') save('#collapse-payment-method', 'checkout/payment_method/save', 'checkout/confirm', '#collapse-checkout-confirm');
  });
  load('checkout/login', '#collapse-checkout-option');
  ${o.autosave ? "fetch('index.php?route=checkout/payment_method/save', { method: 'POST', body: new URLSearchParams({ payment_method: 'cod' }) }).then(function () { return fetch('index.php?route=checkout/confirm'); }).catch(function () {});" : ''}
})();
//--></script>`;
}

/** The parts OpenCart 3 fetches into its panels. */
export const loginStep = (guest: boolean) => `<div class="row"><div class="col-sm-6"><h2>New Customer</h2><p>Checkout Options:</p>
<div class="radio"><label><input type="radio" name="account" value="register" checked="checked" /> Register Account</label></div>
${guest ? '<div class="radio"><label><input type="radio" name="account" value="guest" /> Guest Checkout</label></div>' : ''}
<input type="button" value="Continue" id="button-account" data-loading-text="Loading..." class="btn btn-primary" /></div>
<div class="col-sm-6"><h2>Returning Customer</h2><input type="text" name="email" value="" id="input-email" class="form-control" /><input type="password" name="password" value="" id="input-password" class="form-control" />
<input type="button" value="Login" id="button-login" data-loading-text="Loading..." class="btn btn-primary" /></div></div>`;

/** A custom field of the shop's own (Customers > Custom Fields), as both versions print it. */
export const customField = (type: 'radio' | 'checkbox' | 'date') =>
  type === 'date'
    ? '<div class="form-group custom-field required"><label class="control-label">Birthday</label><input type="date" name="custom_field[account][900]" value="" /></div>'
    : `<div class="form-group custom-field required"><label class="control-label">Document</label>${[['901', 'Receipt'], ['902', 'Invoice']].map(([value, text]) => `<div class="${type}"><label><input type="${type}" name="custom_field[account][900]${type === 'checkbox' ? '[]' : ''}" value="${value}" /> ${text}</label></div>`).join('')}</div>`;

export const guestStep = (extra = '') => `<div class="row"><fieldset id="account">${['firstname', 'lastname', 'email', 'telephone'].map((n) => `<div class="form-group required"><label class="control-label" for="input-payment-${n}">${n}</label><input type="text" name="${n}" value="" id="input-payment-${n}" class="form-control" /></div>`).join('')}${extra}</fieldset>
<fieldset id="address">${['company', 'address_1', 'address_2', 'city', 'postcode'].map((n) => `<div class="form-group"><input type="text" name="${n}" value="" id="input-payment-${n.replace('_', '-')}" class="form-control" /></div>`).join('')}
<select name="country_id" id="input-payment-country" class="form-control">${COUNTRY}</select><select name="zone_id" id="input-payment-zone" class="form-control"></select></fieldset></div>
<div class="checkbox"><label><input type="checkbox" name="shipping_address" value="1" checked="checked" /> My delivery and billing addresses are the same.</label></div>
<div class="buttons"><input type="button" value="Continue" id="button-guest" data-loading-text="Loading..." class="btn btn-primary" /></div>`;

const warningStep = (text: string) => `<div class="alert alert-warning alert-dismissible"><i class="fa fa-exclamation-circle"></i> ${text}</div>`;
export const shippingStep = (offered: boolean) =>
  `${offered ? '<p><strong>Flat Rate</strong></p><div class="radio"><label><input type="radio" name="shipping_method" value="flat.flat" checked="checked" /> Flat Shipping Rate - 5.00€</label></div>' : warningStep('Warning: No Shipping options are available. Please contact us for assistance!')}<textarea name="comment" rows="8" class="form-control"></textarea><input type="button" value="Continue" id="button-shipping-method" class="btn btn-primary" />`;
export const paymentStep = (offered: boolean) =>
  `${offered ? '<div class="radio"><label><input type="radio" name="payment_method" value="bank_transfer" checked="checked" /> Bank Transfer </label></div><div class="radio"><label><input type="radio" name="payment_method" value="cod" /> Cash On Delivery </label></div>' : warningStep('Warning: No Payment options are available. Please contact us for assistance!')}<textarea name="comment" rows="8" class="form-control"></textarea><div class="buttons"><div class="pull-right">I have read and agree to the Terms &amp; Conditions <input type="checkbox" name="agree" value="1" /> <input type="button" value="Continue" id="button-payment-method" class="btn btn-primary" /></div></div>`;

export const contact = (sent: boolean, action: string) =>
  wrap(
    'information-contact',
    sent
      ? '<h1>Contact Us</h1><p>Your enquiry has been successfully sent to the store owner!</p><p>Thank you.</p>'
      : `<h1>Contact Us</h1><form action="${action}" method="post" class="form-horizontal"><fieldset><legend>Contact Form</legend><label for="input-name">Your Name</label><input type="text" name="name" value="" id="input-name" class="form-control" /><label for="input-email">E-Mail Address</label><input type="text" name="email" value="" id="input-email" class="form-control" /><label for="input-enquiry">Enquiry</label><textarea name="enquiry" rows="10" id="input-enquiry" class="form-control"></textarea></fieldset><input class="btn btn-primary" type="submit" value="Submit" /></form>`,
  );
