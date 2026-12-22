# Presets

Presets are ready-made journeys that discover what they need (products, cart and checkout links, form fields) so most sites need no selectors. Run `journeyguard detect https://your-site.com` to see which presets fit.

## `website`

| Stage | Checks |
|---|---|
| Homepage | Loads with status < 400; no WordPress critical error, database error, maintenance mode, PHP fatal error or gateway error page; records load time; flags first-party scripts/styles that fail to load |
| Key pages | Each path you list in `pages` opens without an error page (none by default) |
| SSL certificate | Valid for at least `sslMinDays` days; warns under 30 days |

Options: `pages` (paths to check, e.g. `[/about/, /contact/]`; default none), `ssl` (default `true`), `sslMinDays` (default `14`).

## `woocommerce`

| Stage | Checks |
|---|---|
| Website | Homepage loads without an error page |
| Products | Picks an in-stock, purchasable product with a price from the Store API (`/wp-json/wc/store/v1/products`), preferring simple products, falling back to the first product on the shop page; the product page shows an add-to-cart button |
| Add to cart | Chooses product options when needed, clicks add to cart, confirms the cart really contains it (Store API, or the theme's success notice), opens the cart page and sees the item |
| Checkout | Opens checkout and detects the classic "your cart is empty" bounce caused by caching; the checkout form and billing email field are visible |
| Payment | At least one payment method is offered; records the methods and providers detected (Stripe, PayPal, Viva, JCC, Everypay, Cardlink, Nexi, Piraeus, Eurobank/Worldline, IRIS, Revolut, Klarna…); the place-order button is present but **not clicked**. A free order (total €0) needs no payment, so this stage is then *not tested* |
| Place order | Always *not tested*: JourneyGuard never submits orders |

Options:

| Option | Default | Use when |
|---|---|---|
| `productUrl` | auto | You want to test a specific, always-available product |
| `shopPath` | `/shop/` | Your shop page has another slug and the Store API is disabled |
| `cartPath` | auto (`/cart/`) | Your cart page has a translated slug, e.g. `/kalathi/` |
| `checkoutPath` | auto (`/checkout/`) | e.g. `/tameio/` |
| `payment` | `true` | Set `false` to skip the payment stage |
| `expectPayments` | – | Methods that must stay on offer, e.g. `[Viva, Αντικαταβολή]`. Matched against the method names and detected providers, ignoring case and accents. Without it, the stage only checks that *some* method is offered, so a dead card gateway goes unnoticed while cash on delivery still works |

Works with classic and block-based cart/checkout. Products whose options load on demand (very large variable products) cannot reveal which combination is in stock; the journey reports *not tested* and asks for a `productUrl` instead of raising a false alarm.

Shops that require login before checkout (guest checkout off and no account creation at checkout, common for wholesale and members-only shops) show a guest a login prompt where the checkout form would be. JourneyGuard visits as a guest and never logs in, so the Checkout and Payment stages are then *not tested*, with a hint that says why. The website, the products and the cart are still checked on every run, and a fault there is alerted and its repair reported as on any other shop. The login requirement itself is never reported as a failure; after a day you get one reminder that the journey is only checked up to the login, so make a test purchase by hand from time to time. If the login page itself breaks (an error page, a page that is cut off), that is a failure alert, and its return is reported as "the checkout page loads again and asks customers to log in" (not as "working again": JourneyGuard cannot test beyond the login). A slow page is a warning, never a failure, and does not hold that message back. A checkout that only *offers* a login next to its form is checked in full, also on shops that create the account at checkout.

How JourneyGuard tells "log in first" from a broken checkout, in any shop language:

- Block checkout: WooCommerce's own login prompt is shown in place of the form.
- Classic checkout: there is no form, the shop does not say that guests may buy, the checkout area ends with one plain sentence right after its notices, that text carries no PHP error ("Fatal error:", "Warning:", "Stack trace:", "thrown in"), **and the server sent the page to its end**: the answer carries the closing `</html>` tag after the checkout area. A page that was cut off while it was being built has no closing tag and is reported as failed, whatever its last words are: a plugin that stops the page with a message, or a PHP error after the top of the page was sent, is not a login requirement. What comes after the closing tag does not matter (a cache signature, a statistics snippet, a notice printed at the very end).

No rule of this kind can be perfect for the classic checkout. Two broken pages can still be taken for "log in first". Both were reproduced on a test shop where guests buy through an account created at checkout:

- A page that died with a plain message where the form belongs, on a site where an HTML optimiser (a minify or cache plugin that rebuilds the page) closes the page afterwards. The answer then has its closing tag although the page was never finished.
- A page the server does finish, where an add-on prints one plain sentence in place of the checkout form.

What you are told in those cases:

- If an earlier check got through the checkout as a guest, you get the login notice at once, in that same check. It says what was seen (the checkout page now shows a login requirement in place of the checkout form) and gives both possible reasons side by side: you switched guest checkout off yourself and nothing is wrong, or you did not and the checkout page may be broken and should be looked at now. A day later one reminder follows. See [Alerts](alerts.md#shops-that-require-login-before-checkout).
- If no check ever got through the checkout as a guest (JourneyGuard's very first check meets such a page, or the checkout has only ever failed), there is nothing to compare with. The result is *not tested* with the hint that the shop requires login, nothing is sent on the first day, and then one reminder arrives. The reminder does not say that nothing is broken: it says that the checkout cannot be tested behind the login and that a shop which does not require login should open its checkout page and look at it. If a failure alert was open, it is closed by "the checkout page loads again and asks customers to log in".
- There is no failure alert in either case. If your shop does not require login and JourneyGuard says that it does, treat that as a fault in the checkout page.

## `shopify` (beta)

Shopify changes its checkout often, so this preset is marked beta: please report false alarms.

| Stage | Checks |
|---|---|
| Website | Storefront loads and is not password-protected |
| Products | Picks an available product from `/products.json` (or `productHandle`); the product form is visible |
| Add to cart | Clicks add to cart and confirms via `/cart.js` |
| Checkout | Opens `/checkout`, lands on Shopify checkout, contact email field visible. A bot challenge is reported as *not tested*, not as an outage |
| Payment | Payment section visible (a miss is a warning, because Shopify's checkout markup changes often) |
| Place order | Always *not tested* |

Options: `productHandle`, `payment`.

## `contact-form`

| Stage | Checks |
|---|---|
| Contact page | The page opens and contains a form with an email field or a message box (or the `form` selector you give). Comment, review, search, log-in, cart and newsletter forms are skipped; forms from known plugins are preferred |
| Submit form | No interactive CAPTCHA (reCAPTCHA checkbox, hCaptcha, Turnstile, Divi's maths question); fills every visible field like a visitor (name, email, phone, subject, message, consent box, selects); submits; waits for a success message and fails on error messages |
| Email delivered | *Not tested yet* (IMAP inbox verification is planned for v0.2) |

Recognised plugins: Contact Form 7, WPForms, Gravity Forms, Elementor Forms, Fluent Forms, Ninja Forms, Divi, plus generic "thank you / ευχαριστούμε" messages and thank-you page redirects. The Contact Form 7 *"There was an error trying to send your message"* failure, a very common silent problem, is reported as **Messages from customers are being lost**.

What is *not* an outage, and is reported as *not tested* with a hint instead:

- anti-spam or anti-robot answers such as Akismet's spam status, *"reCAPTCHA verification failed"* or *"Επιβεβαιώστε ότι δεν είστε ρομπότ"*: allow-list the monitor's IP address in the anti-spam settings (or use `submit: false`), and send one message by hand to be sure real visitors get through;
- input errors (*"This field is required"*): tell JourneyGuard what to type with `fields`.

Options:

| Option | Default | |
|---|---|---|
| `path` | `/contact` | Page that holds the form |
| `form` | auto | CSS selector of the form |
| `email` | `journeyguard-test@example.com` | Use an address you can filter in your inbox |
| `phone` | `2100000000` | |
| `message` | short test text | |
| `fields` | – | Map of `selector: value` to override auto-fill |
| `successText` | auto | Exact confirmation text to wait for |
| `captcha` | `skip` | `ignore` to try submitting anyway (only with a test key) |
| `submit` | `true` | `false` checks that the form is there and can be filled in, without sending a message; the journey then follows the site's normal `interval` and `retries` |

The preset runs every **24 hours** by default because each run sends a real message, and it is never retried within a run, so a slow confirmation cannot produce two messages. Override with `interval` and `retries`.

## Writing a new preset

Presets live in [`src/presets`](../src/presets). A preset is a function that returns named stages made of steps; steps can be regular YAML steps or `custom` functions with access to the Playwright page. Add a break mode to the demo shop and an end-to-end test for every failure you detect. PrestaShop, OpenCart and Magento presets are especially welcome.
