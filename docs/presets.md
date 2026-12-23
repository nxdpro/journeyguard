# Presets

Presets are ready-made journeys that discover what they need (products, cart and checkout links, form fields) so most sites need no selectors. Run `journeyguard detect https://your-site.com` to see which presets fit.

## `website`

| Stage | Checks |
|---|---|
| Homepage | Loads with status < 400; no WordPress critical error, database error, maintenance mode, WooCommerce "coming soon" page, PHP fatal error or gateway error page, and no page of the web host in place of the site ("Account suspended", "This domain has expired", the default page of nginx or Apache, "Index of /"), which all answer as if everything were well; records load time; flags scripts/styles of the site that fail to load, also when the page asks for many of them at another address (an old copy after a move). A single lost file of another company, such as a review widget, is left alone |
| Key pages | Each path you list in `pages` opens without an error page (none by default) |
| SSL certificate | Valid for at least `sslMinDays` days; warns under 30 days |

Options: `pages` (paths to check, e.g. `[/about/, /contact/]`; default none), `ssl` (default `true`), `sslMinDays` (default `14`).

## `woocommerce`

| Stage | Checks |
|---|---|
| Website | Homepage loads without an error page |
| Products | Picks an in-stock, purchasable product with a price from the Store API (`/wp-json/wc/store/v1/products`), preferring simple products, falling back to the products on the shop page, where sold-out ones are passed over; the product page shows an add-to-cart button. Products that visitors may not buy (a wholesale catalogue, "log in to see prices") are *not tested*: JourneyGuard recognises them by a price without a way to buy, by the shop's own words in the place of the price, or by a link to the login page in the place of the button. Products that simply have no price are a failure, and so is a product page that has lost its button. When the price is there, the button is not, and the product carries a link to log in, both are possible: that is *not tested*, with the hint *The add-to-cart button is not there: please check now* |
| Add to cart | Chooses product options when needed, clicks add to cart, confirms the cart really contains it (Store API, or the theme's success notice), opens the cart page and sees the item. A shop that leads straight to the checkout, from the button or from the cart page, has no cart page to look at, so that part is passed over. When a product needs a text or a choice from the customer, or the shop refuses it, up to two more products are tried; if they all ask for input, the stage is *not tested* and asks for a `productUrl`. A crash after the click, or a button that does nothing at all, is a failure whatever fields the product has. Requests that the page makes by itself again and again ("12 people are looking at this") do not count as a reaction. A notice that was on the page before the click ("we are on holiday", a countdown) is not taken for a refusal |
| Checkout | Opens checkout and detects the classic "your cart is empty" bounce caused by caching; the checkout form and billing email field are visible and not covered by a pop-up that opened in the meantime; the block checkout can reach the shop's REST API, without which nobody can order; the shop offers a delivery option (see [Delivery](#delivery)) |
| Payment | At least one payment method is offered; records the methods and providers detected (Stripe, PayPal, Viva, JCC, Everypay, Cardlink, Nexi, Piraeus, Eurobank/Worldline, IRIS, Revolut, Klarna…); the place-order button is present but **not clicked**, and the classic checkout does not keep it locked because its request for the total (`wc-ajax=update_order_review`) fails; a slow answer is waited for. In a checkout of several steps (see [below](#checkouts-in-several-steps)) all this is read from the page. A free order (total €0) needs no payment, so this stage is then *not tested* |
| Place order | Always *not tested*: JourneyGuard never submits orders |

Options:

| Option | Default | Use when |
|---|---|---|
| `productUrl` | auto | You want to test a specific, always-available product |
| `shopPath` | `/shop/` | Your shop page has another slug and the Store API is disabled |
| `cartPath` | auto | The cart page is not found by itself (translated addresses such as `/kalathi/` normally are) |
| `checkoutPath` | auto | The same for the checkout, e.g. `/tameio/`. JourneyGuard otherwise follows the button on the cart page, as customers do |
| `deliverTo` | – | An address you deliver to: country code and postcode, e.g. `"CY 3035"`, with the region where WooCommerce uses one, e.g. `"ES:M 28013"`. No delivery option there is then a failure |
| `payment` | `true` | Set `false` to skip the payment stage |
| `expectPayments` | – | Methods that must stay on offer, e.g. `[Viva, Αντικαταβολή]`. Matched against the method names and detected providers, ignoring case and accents. On the classic checkout the labels of the fields inside a method ("Card number") count too, so an entry that is the method's own name is the safest. If one is missing the stage fails and you get a failure alert. Without it, the stage only fails when *no* method is offered, and a method that disappears is told by a notice (`paymentMemory`) |
| `paymentMemory` | `true` | Set `false` if you do not want a notice when a payment method disappears, see [below](#when-a-payment-method-disappears) |

Works with classic and block-based cart/checkout. Products whose options load on demand (very large variable products) cannot reveal which combination is in stock; the journey reports *not tested* and asks for a `productUrl` instead of raising a false alarm.

#### Delivery

When the shop offers no delivery option at all, the checkout looks normal but no order can be completed. JourneyGuard reads the delivery options of its cart from the Store API. If there are none, it asks again with an ordinary address in the country the shop shows (Nicosia, Athens or Madrid), because many shops only quote delivery once they know the postcode. The addresses are used for this one visit's cart only.

- **Without `deliverTo`**, no option in any of these three cities is reported as *not tested*, after everything else including the payment methods was checked, with the hint *The shop offers no delivery: please check now*. It is not reported as a failure, because a shop that delivers to a few postcodes only looks exactly the same from outside. A *not tested* result sends no failure alert, only one reminder after a day.
- **With `deliverTo`**, no option for that address is a failure at Checkout, and you get a failure alert. Set it if you want to hear quickly about a lost shipping zone.
- **The country may be a guess.** Some shops start with no country, or guess it from where the visitor is, and a monitor often runs in another country than the customers. So a shop that delivers to Nicosia, Athens or Madrid, but not in the country it chose for this visit, is not reported, and neither is a shop that chose any other country. The run then passes and carries the note *Delivery not checked: no delivery option for DE …*, in the dashboard, the report and the output of `run`. If that country is your own, look at your shipping zones now, and set `deliverTo` so that a loss of delivery raises an alert. Shops outside Cyprus, Greece and Spain need `deliverTo` for this.
- Shops that hide delivery until the address is complete, and shops whose Store API is closed, are not judged.

#### Checkouts in several steps

Plugins such as Fluid Checkout or Multi-Step Checkout split the classic checkout into steps. All steps are in the page, and one is shown at a time. JourneyGuard recognises this when the hidden part is a section of its own (not a single row of the form), a visible section of the same kind with fields stands next to it, and there is a button that leads on. It then reads the payment methods and the order button from the page. The methods it reads there are [remembered](#when-a-payment-method-disappears) as in any other checkout. It does not fill in the form or press "next", so the run carries the note *Checkout in several steps: the later steps were read from the page, not opened*: a "next" button that does nothing is not noticed. Make a test purchase by hand from time to time.

One cause of a dead "next" button does show: when a script of your shop did not load on such a checkout, the result is *not tested* with the hint *The "next" button of the checkout may not work: please check now*, and the script is named. JourneyGuard cannot know whether that script belongs to the steps.

A field or section that is hidden for any other reason is not taken for a step. A checkout whose email field no visitor can see is a failure. If the payment methods are in the page but hidden, also by a rule of their own inside a later step, the Payment stage is *not tested* with the hint *The payment methods are hidden: please check now*. A payment part that is missing, or hidden and empty, is a failure.

#### Payment methods with a button of their own

PayPal and some others hide the shop's order button while they are chosen, and show their own. When the order button is hidden, JourneyGuard chooses the other methods one after the other (it only selects them, it never pays) and looks for the order button again; with PayPal alone, PayPal's own button in that place is enough. A button counts as a payment method's own when it comes or goes with the method that is chosen, or when its address, class or label names a payment provider or a wallet. If something else is there, such as a frame with card logos, JourneyGuard cannot tell what it is: the Payment stage is *not tested* with the hint *The order button is hidden: please check now*. A provider's advertisement ("pay in 3 instalments") is no button. A captcha or a picture counts for nothing. If no method shows any button, the Payment stage fails. A button that is fully transparent (opacity 0) counts as hidden. In a step that is not open yet nobody can know whether it will still be so when the customer gets there: the Payment stage is then *not tested*, with the hint *The order button may stay hidden: please check now*.

#### Payment methods that depend on the address

Some shops offer payment methods only once they know where the customer lives, for example cash on delivery limited to one delivery method, in a shop with no default customer location. So before an empty list counts as a failure, JourneyGuard gives its cart an ordinary address (Nicosia, Athens or Madrid; first the one in the country the shop shows) and looks again.

- A method appears, and the shop had named no country or the same one: the check goes on as usual.
- A method appears only in another country than the one the shop chose for this visit: *not tested* with the hint *Payment methods depend on the address*, because that country may be a guess.
- No method for any of these addresses: a failure if the shop had named a country or delivers to one of them; otherwise *not tested* with the same hint.

#### Rules of the shop that are not faults

- **A cart the shop does not accept**, such as a minimum order: when the classic checkout shows "there are some issues with the items in your cart" instead of its form, the Checkout stage is *not tested* and quotes the shop's own reason, with a hint of the level *warning*: the same page also appears when something is broken ("the delivery service does not answer"), so read the reason. For a rule of yours, set `productUrl` to a product that can be bought on its own. If the shop gives no reason, it is a failure.
- **No button from the cart to the checkout**: the checkout is then opened at its own address and checked in full, and the Checkout stage carries a warning with the hint *No button to the checkout was found on the cart page*. JourneyGuard scrolls through the whole cart page before it says so. It is not a failure, because some plugins take the button away until a minimum order is reached. A link of the theme's own on the cart page counts as a button, and so does anything to press whose code names the address of the checkout; a link in the menu does not. If the checkout is not at `/checkout/` either, it cannot be found without the button: the stage is then *not tested* with the same hint, and `checkoutPath` tells where it is.
- **Pop-ups**: common ones are closed, and unknown ones by their X or the Escape key. An X that may take a product out of the cart is never clicked, so a basket that slides over the checkout counts as a pop-up. Neither is a button that would send a form, such as a newsletter's. If one stays on top of the add-to-cart button or the checkout form, the stage is *not tested* with the hint *A banner or pop-up is in the way*: JourneyGuard cannot know whether customers can close it, so open the page on a phone and look. A pop-up that opens later than three seconds after the checkout page is not seen. Every preset closes pop-ups in this way when they cover something it has to click; only this one also looks whether the checkout form is covered.

#### Known limits

- **Address fields**: only the email field of the checkout is checked. When a style rule hides another required field, such as the street or the city, nobody can order, and JourneyGuard does not notice: many healthy shops hide fields on purpose.
- **Payment methods by country**: a shop that starts without a customer location, delivers to Cyprus, Greece or Spain but offers payment methods only in another country is reported as failed at Payment, although customers in that other country can pay. Set the default customer location in WooCommerce › Settings › General to the address of the shop.
- **A button to the checkout that works by a script alone**, without the address of the checkout anywhere in its code, is not recognised: you get the warning about the missing button.

#### Shops that require login

Shops that require login before checkout (guest checkout off and no account creation at checkout, or a membership plugin that keeps the cart or the checkout for members; common for wholesale and members-only shops) show a guest a login prompt where the checkout form would be. JourneyGuard visits as a guest and never logs in, so the Checkout and Payment stages are then *not tested*, with a hint that says why. Everything before the login is still checked on every run, and a fault there is alerted and its repair reported as on any other shop. The login requirement itself is never reported as a failure; after a day you get one reminder that the journey is only checked up to the login, so make a test purchase by hand from time to time. If the login page itself breaks (an error page, a page that is cut off), that is a failure alert, and its return is reported as "the cart or the checkout page loads again and asks customers to log in" (not as "working again": JourneyGuard cannot test beyond the login). A slow page is a warning, never a failure, and does not hold that message back. A checkout that only *offers* a login next to its form is checked in full, also on shops that create the account at checkout.

How JourneyGuard tells "log in first" from a broken checkout, in any shop language:

- The shop itself leads the visitor from the cart or the checkout to another page of the same site, and that page shows a complete login form with a password field ("log in before checkout" snippets, membership plugins). A login box in the header, the footer or a side column does not count.
- A membership plugin or a snippet shows a complete login form (user name and password), WooCommerce's own included, in the content of the checkout page or the cart page itself, at the same address, and nothing of a cart or a checkout is left on that page. The server has to have sent the page to its end here too, and a page with a PHP error is a failure. A login form in a pop-up does not count. A page that is set to *Password protected* in WordPress asks for a password alone: no customer has it, so that is a failure, with the hint *A page asks visitors for a password*.
- Block checkout: WooCommerce's own login prompt is shown in place of the form.
- Classic checkout: there is no form, the shop does not say that guests may buy, the checkout area ends with one plain sentence right after its notices, that text carries no PHP error ("Fatal error:", "Warning:", "Stack trace:", "thrown in"), **and the server sent the page to its end**: the answer carries the closing `</html>` tag after the checkout area. A page that was cut off while it was being built has no closing tag and is reported as failed, whatever its last words are: a plugin that stops the page with a message, or a PHP error after the top of the page was sent, is not a login requirement. What comes after the closing tag does not matter (a cache signature, a statistics snippet, a notice printed at the very end).

No rule of this kind can be perfect for the classic checkout. Three faults can still be taken for "log in first". The first two were reproduced on a test shop where guests buy through an account created at checkout:

- A page that died with a plain message where the form belongs, on a site where an HTML optimiser (a minify or cache plugin that rebuilds the page) closes the page afterwards. The answer then has its closing tag although the page was never finished.
- A page the server does finish, where an add-on prints one plain sentence in place of the checkout form.
- A wrong page in *WooCommerce > Settings > Advanced*: the cart or the checkout page chosen there is a page with a login form. From outside this looks exactly like a checkout that a plugin keeps for members, so the hint names this setting too.

What you are told in those cases:

- If an earlier check got through the checkout as a guest, you get the login notice at once, in that same check. It says what was seen (the cart or the checkout page now asks a guest to log in) and gives both possible reasons side by side: you closed that page to guests yourself (in the settings or with a plugin) and nothing is wrong, or you did not and it may be broken and should be looked at now. A day later one reminder follows. See [Alerts](alerts.md#shops-that-require-login-before-checkout).
- If no check ever got through the checkout as a guest (JourneyGuard's very first check meets such a page, or the checkout has only ever failed), there is nothing to compare with. The result is *not tested* with the hint that the shop requires login, nothing is sent on the first day, and then one reminder arrives. The reminder does not say that nothing is broken: it says that the checkout cannot be tested behind the login and that a shop which does not require login should open its cart and its checkout and look at them. If a failure alert was open, it is closed by "the cart or the checkout page loads again and asks customers to log in".
- There is no failure alert in either case. If your shop does not require login and JourneyGuard says that it does, treat that as a fault in the checkout page.

### When a payment method disappears

Most shops keep cash on delivery or a bank transfer on offer, so a card gateway can go missing while the checkout still works. JourneyGuard remembers which methods the checkout offers and tells you when one is no longer there, without any setting. This memory is part of the `woocommerce` preset only; the other shop presets have none.

- A method is **known** after 3 checks that found it, and **missing** when 2 checks in a row did not find it.
- You then get **one notice**: when the method was last offered and in how many checks, what is offered now, and which of those methods are new since then (a method that was renamed shows up here). You removed it yourself: nothing to do. You did not: look at the settings of the payment provider.
- It is a notice, not a failure: the journey stays *passed*, no alert is opened or closed. The dashboard and the report show a note on the journey for 7 days. Without an alert channel, that note is all there is.
- After the notice the method is not mentioned again for 30 days, also if it comes and goes. Nothing is sent when it comes back. Once it has been offered again for 7 days without a gap, it counts as repaired, and its next disappearance is a new notice.

What is compared, and what is not:

- Only checks whose Payment stage worked count. A check that failed, was *not tested* (hidden payment methods, no delivery option, a firewall) or could not read the list teaches JourneyGuard nothing.
- Shops can offer some methods for some products only, so only checks with the same product in the cart are compared. When JourneyGuard picks another product (the usual one is sold out), it starts learning again without a word, and a method that disappears at that very moment is not noticed. A method that was already found missing is not forgotten: if its notice could not be sent yet, it is sent with the next product, unless the method is offered there. Set `productUrl` to keep the product the same.
- The address counts like the product: shops can offer cash on delivery in one country only. When you set or change `deliverTo`, JourneyGuard starts learning again without a word. The same happens when the shop offers payment methods only to customers with an address and JourneyGuard [had to give one](#payment-methods-that-depend-on-the-address).
- What is remembered is the list as a customer first sees it, before JourneyGuard chooses any method.
- A method that returns with another technical id and the same name is the same method: you replaced the gateway plugin, and customers see no difference.
- Express buttons (Apple Pay, Google Pay) above the form are not in the list of methods and are not remembered.
- When all methods disappear at once, the Payment stage fails and you get a failure alert.

There is no setting that turns the notice into a failure alert: that is what `expectPayments` is for. Name the methods your shop cannot do without there. A method named there fails the check when it is missing, so the notice never mentions it as well. If an entry fits several methods (`card` with two card gateways), the check still passes when one of them goes, so you get the notice.

`journeyguard check` starts from nothing each time, so it never compares. Checks with `run --no-alerts` do learn; a notice that is due then is sent by the next check that may send alerts.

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

A payment method that disappears is not noticed here: the payment step of Shopify's checkout cannot be read reliably enough to compare one check with the next.

## `prestashop` (beta)

For PrestaShop 1.7 and newer. It was built and verified against real PrestaShop **9.2.1** shops (see [Verified against](#verified-against)); versions 1.7 and 8 and themes of other makers are expected to work and have not been tested yet, so this preset is marked beta: please report false alarms.

| Stage | Checks |
|---|---|
| Website | Homepage loads without an error page. A shop in maintenance mode is named as such |
| Products | Picks a product a guest can buy now from the shop's own product list (or `productUrl`), and looks at the add-to-cart button of its page. It prefers a product that is delivered to a download, also one with sizes or colours whose button the list does not show. When the preselected size or colour is sold out, it asks the shop for the other combinations, and it looks through the categories before it calls the shop sold out. Catalog mode and a shop where everything is sold out are failures. So are product pages that do not open, see [below](#product-pages-that-do-not-open) |
| Add to cart | Clicks add to cart and reads the shop's answer (PrestaShop refuses with HTTP 200, and some themes then show customers nothing), then opens the cart page and sees the item |
| Checkout | Opens the checkout; the form with its email field and its button to go on is visible, and the server sent the page to its end. Works with the checkout in steps and with the one-page checkout of 9.2 |
| Payment | *Not tested* by default, see [below](#why-the-payment-stage-is-not-tested) |
| Place order | Always *not tested*: JourneyGuard never submits orders |

Options:

| Option | Default | Use when |
|---|---|---|
| `productUrl` | auto | You want to test a specific, always-available product. Recommended for shops where most products are sold out, personalised or below the minimum order amount |
| `categoryPath` | auto | Products should come from this category, e.g. `/3-clothes` |
| `cartPath` | auto | The shop's own address (`/cart`, `/καλάθι`…) is read from the page; set this only if that fails |
| `checkoutPath` | auto | The same for `/order`, `/παραγγελία`… |
| `payment` | `true` | Set `false` to switch the payment stage off for good |
| `createGuest` | `false` | Set `true` to check delivery and payment methods too. **Creates a guest customer in your shop on every run**, see below |
| `guest` | test details | The details typed with `createGuest: true`, by field name, e.g. `{ email: test@my-shop.gr, postcode: "10563", city: Αθήνα }` |
| `expectPayments` | – | With `createGuest: true`: methods that must stay on offer, e.g. `[Viva, Αντικαταβολή]`. Matched against the names customers read and the module names, ignoring case and accents |

What each default run leaves in the shop: one visitor record and one abandoned cart, both without personal data. No customer, no address, no order, and no stock is reserved.

### Product pages that do not open

One product page that opens is enough to go on. When none does, and at least five of them (or all, in a smaller shop) answer with an error (HTTP 404, 410 or 5xx, an error page, a PHP error in place of the product, a connection the server closes, a redirect that goes in circles or to a server that is gone), with an empty page or with the homepage, the Products stage fails and names the first one. The same goes for the categories, when every one JourneyGuard knows answers with an error and nothing could be bought. The browser opens that page once more before it is called broken. A product page that never answers, or that a rule of the server forbids (HTTP 403), is passed over too while others open; when none does, the browser tries one of them, and what it gets is the result. Products whose page is on another host (a partner's) are left out and say nothing about your shop, unless there are no others. Pages that keep the monitor out (a firewall, a rate limit) are not counted, and the stage is *not tested*. So is a shop of which JourneyGuard can read no list and has seen fewer than five products on the homepage: those can be old links in a banner.

When PrestaShop itself counts no product in any of its lists, the stage is *not tested* with the hint *The lists of the shop are empty*. The usual cause is an import or a stock sync that switched every product off. It is not a failure, because a shop can also sell from a page the owner wrote, or products that only its search finds: such a shop needs `productUrl`. If your shop has lost its products, you therefore get [the message about a journey that stays *not tested*](alerts.md) after a day, and not an alert at once.

### Why the payment stage is not tested

PrestaShop shows the delivery and payment methods only after it has received a name, an email and an address, and it stores them as a customer. The one-page checkout even does so while the fields are being filled in, without any click. JourneyGuard creates nothing in your shop unless you ask for it, so by default it types nothing into the checkout.

This means that **a payment method or a carrier that stops working is not noticed** by the default journey. Make a test purchase by hand from time to time, or switch the check on:

```yaml
journeys:
  - preset: prestashop              # every 15 minutes, creates nothing
  - preset: prestashop
    name: Payment methods
    options:
      createGuest: true             # once a day, each run leaves one test guest
      expectPayments: [Viva]
```

With `createGuest: true` the journey goes on through the checkout as a guest called "JourneyGuard Test", reads the payment methods and stops there. Before you switch it on, know what it does:

- **Every run adds one guest customer and one address** to your shop (Customers in the back office), with an abandoned cart that belongs to them. You can delete them at any time. The journey therefore runs every **24 hours** by default and is not retried; `interval` and `retries` change that. The extra check after [quiet hours](alerts.md#quiet-hours) that held a message, and the one after every [`journeyguard pause`](deployment.md#pausing-the-checks-during-a-deployment), add a guest as well, and so does the repeat of a check that was running when a [maintenance window](configuration.md#maintenance) or a pause began.
- **`journeyguard run` does not wait for the 24 hours.** It checks every journey each time you call it, and so do a CI job and the [GitHub Action](github-action.md): each of these runs leaves one more guest. In cron use `run --due`. In CI, use a configuration file without this journey.
- The email address is `journeyguard-test@example.com` unless you set `guest: { email: … }`. If you send reminders for abandoned carts, they will go to that address.
- It accepts the boxes the shop requires (terms, privacy) and leaves newsletters and offers unticked.
- The order button is never pressed, and safe mode blocks it as well.
- `expectPayments` is about a product that is delivered. Shops do not offer cash on delivery for a download, so when JourneyGuard finds nothing else in stock, an expected method that is not there makes the stage *not tested* instead of failed. When you set a download as `productUrl` yourself, it is a failure.
- When the shop asks for something JourneyGuard does not know (a tax number, a state) or refuses the test details, the stage is *not tested* and says which field to add under `guest`, e.g. `vat_number: "123456789"`. This works in the first step (name and email) as well as in the address. For something to choose or to tick, write its text or its value. A password is never typed, and `journeyguard validate` says so when there is one under `guest`. When an account with a password is required it is *not tested* too: JourneyGuard never creates accounts.
- No payment method at all, no carrier for the test address, or a missing `expectPayments` method is a failure. JourneyGuard does not remember by itself which methods were offered before, as it does [for WooCommerce](#when-a-payment-method-disappears): a method that disappears is noticed only when `expectPayments` names it, or when it was the last one.

### Shops where guests cannot buy

- **The one-page checkout without guest orders** sends visitors to the login page. That is how the shop is set up, not a fault: the Checkout stage is *not tested* with a hint, and the messages are the ones described in [Alerts](alerts.md#shops-that-require-login-before-checkout). It counts only when PrestaShop's own login form is on screen, the shop redirected there from its checkout, **and** the server sent the page to its end (unless no page of the shop has a closing `html` tag, because a proxy strips it). A login page that is cut off, emptied or answers with an error is a failure.
- **The checkout in steps without guest orders** still shows its form and creates the account on the spot, so it is checked like any other.
- **Prices for logged-in customers only** (common for wholesale): visitors have no add-to-cart button anywhere. The Products stage is *not tested* with a hint, and only the website is checked. After a day you get one reminder that says so.
- **Catalog mode** for everybody is a failure, because nobody can buy. If your shop only shows its products on purpose, use the `website` preset instead.

Also *not tested*, with a hint that says what to do: a cart below the shop's minimum order amount (JourneyGuard picks a product that is dear enough when there is one), products that must be personalised first, a shop that answers too slowly to search it for a product, a checkout module or a theme's own button in the checkout that JourneyGuard does not know, and shops on PrestaShop 1.6 or older.

### Verified against

PrestaShop 9.2.1 with PHP 8.5: the themes Hummingbird and Classic, friendly and plain addresses, English and Greek (as the only and as the second language), checkout in steps and on one page, guest orders on and off. Every fault in [`lab/prestashop/break.sh`](../lab/prestashop/break.sh) was injected into that shop, caught and repaired; the two about payment and delivery methods are caught only with `createGuest: true`. The lab is in the repository, so you can repeat it.

## `opencart` (beta)

For OpenCart 3.0 and 4. The version is found by itself, there is nothing to set. It was built and verified against real OpenCart **4.1.0.4** and **3.0.5.1** shops with their default themes (see [Verified against](#verified-against-1)). Many OpenCart shops use a bought theme or a one-page checkout, and those have not been tested yet, so this preset is marked beta: please report false alarms.

| Stage | Checks |
|---|---|
| Website | Homepage loads without an error page. Maintenance mode is named as such, and so are PHP warnings that stand where the page should be (OpenCart 3 when its database refuses a query) and OpenCart 4's "Internal Server Error" page, which answers as if all were well |
| Products | Finds a product a guest can order now (or takes `productUrl`) and looks at its add-to-cart button. OpenCart lets visitors put sold-out products into the cart and only marks them there, so the product is tried in the cart first and taken out again. A shop where everything is sold out, or where no product has a button, is a failure. So are product pages that do not open, see [below](#product-pages-that-do-not-open-1) |
| Add to cart | Makes the required choices (size, colour, date), clicks add to cart and reads the shop's answer, then opens the cart page and sees the item |
| Checkout | Opens the checkout. In OpenCart 3 it chooses "Guest Checkout" and waits for the form, in OpenCart 4 the form with its email field is there at once. The button to go on has to be there too, and the server has to send the page to its end |
| Payment | *Not tested* by default, see [below](#why-the-payment-stage-is-not-tested-1) |
| Place order | Always *not tested*: JourneyGuard never submits orders |

Options:

| Option | Default | Use when |
|---|---|---|
| `productUrl` | auto | You want to test a specific, always-available product. Recommended for shops where most products are sold out or need a file from the customer |
| `cartPath` | auto | Your cart has another address than OpenCart's own (`index.php?route=checkout/cart`) and that one does not work |
| `checkoutPath` | auto | The same for the checkout (`index.php?route=checkout/checkout`) |
| `payment` | `true` | Set `false` to switch the payment stage off for good |
| `fillCheckout` | `false` | Set `true` to check delivery and payment methods too. **Types a test guest into your checkout on every run**, see below |
| `guest` | test details | The details typed with `fillCheckout: true`, by field name, e.g. `{ email: test@my-shop.gr, postcode: "10563", city: Αθήνα, country_id: Greece }` |
| `expectPayments` | – | With `fillCheckout: true`: methods that must stay on offer, e.g. `[Viva, Αντικαταβολή]`. Matched against the names customers read and OpenCart's own codes (`cod`, `bank_transfer`), ignoring case and accents |

What each default run leaves in the shop: a visitor's session and an abandoned cart with one line, both without personal data. OpenCart deletes such carts by itself: 3.0 after an hour, 4 when its sessions expire (*Session Lifetime* in its settings, a day in a new shop, so up to about a hundred of these carts at the default interval). It also counts views: every product page JourneyGuard reads adds one view to that product. In the 3.0 shop that was two views per run for the tested product and one for each other product it looked at, so at the default interval the tested product gets about two hundred views a day in the *Products Viewed* report. OpenCart 4 counts them only when *Product Report Status* is on in its settings. With `productUrl` no other product is opened. No customer, no address, no order, and the stock stays as it is.

### Product pages that do not open

One product page that opens is enough to go on. When none does, and at least five of them (or all, in a smaller shop) answer with an error (HTTP 404, 410 or 5xx, an error page, a PHP error in place of the product, a connection the server closes, a redirect that goes in circles or to a server that is gone), with an empty page, with the homepage, or with a page that has nothing between header and footer, the Products stage fails and names the first one. The same goes for the categories, when every one JourneyGuard knows answers with an error and nothing could be bought. The browser opens that page once more before it is called broken. When a rule of the server forbids every one of them (HTTP 403), the browser tries one, and what it gets is the result. Links to another host are left out. Pages that keep the monitor out (a firewall, a rate limit) are not counted, and the stage is *not tested*. So is a shop of which JourneyGuard can read no list and has seen fewer than five products on the homepage: those can be old links in a banner.

When every category the menu, the site map and other categories lead to has OpenCart's own sentence for an empty category, or nothing but links to the categories below it, the stage is *not tested* with the hint *The lists of the shop are empty*. The usual cause is an import or a stock sync that switched every product off. It is not a failure, because a shop can also sell from a homepage the owner wrote, without any category: such a shop needs `productUrl`. If your shop has lost its products, you therefore get [the message about a journey that stays *not tested*](alerts.md) after a day, and not an alert at once.

### Why the payment stage is not tested

OpenCart shows the delivery and payment methods only after it has received a name, an email and an address. By default JourneyGuard types nothing into your checkout, so **a payment method or a delivery method that stops working is not noticed**. Make a test purchase by hand from time to time, or switch the check on:

```yaml
journeys:
  - preset: opencart
    options:
      fillCheckout: true
      expectPayments: [Viva]
```

With `fillCheckout: true` the journey goes on as a guest called "JourneyGuard Test", takes the first delivery method, reads the payment methods and stops there. Before you switch it on, know what it does:

- **The test details are sent to your shop on every run.** OpenCart keeps them in the visitor's session until that expires: it creates no customer, no address and no order. An extension of yours may do more with them. One that sends reminders for abandoned carts, for example, will write to `journeyguard-test@example.com` unless you set `guest: { email: … }`.
- **It never chooses a payment method.** The moment a customer does, OpenCart writes an order into the shop (status 0, "Missing Orders" in the back office), long before "Confirm Order" is pressed. The button for it is never clicked, and [safe mode](safety.md) blocks both the button and the request, also in journeys you write yourself.
- Details that would register a customer (`account`, `password`, `confirm` and the like) are never filled in, and `journeyguard validate` says so.
- When the shop refuses the test details, the stage is *not tested* and says why; change them under `guest`. Extra fields go by their name, e.g. `"custom_field[account][1]": "123456789"`. For something to choose or to tick, write its text or its value: `"custom_field[account][2]": Receipt`, and with commas between them when several boxes are to be ticked. Dates are written as `1990-12-31`.
- `expectPayments` is about a product that is delivered. Shops do not offer cash on delivery for a download, so when JourneyGuard finds nothing else, an expected method that is not there makes the stage *not tested* instead of failed. When you set such a product as `productUrl` yourself, it is a failure.
- No payment method at all, no delivery method for the test address, or a missing `expectPayments` method is a failure. JourneyGuard does not remember by itself which methods were offered before, as it does [for WooCommerce](#when-a-payment-method-disappears): a method that disappears is noticed only when `expectPayments` names it, or when it was the last one.

### Shops where guests cannot buy

When *Guest Checkout* is off, or prices show only after login, whoever buys must have an account. That is how the shop is set up, not a fault: the Checkout stage is *not tested* with a hint, and the messages are the ones described in [Alerts](alerts.md#shops-that-require-login-before-checkout). The same goes for one that sends guests from the checkout to its login page. It counts only when OpenCart's own form is there in full, without the choice "guest", **and** the server sent the page to its end (unless no page of the shop has a closing `html` tag, because a proxy strips it). A checkout that is cut off, emptied or answers with an error is a failure.

OpenCart also asks for an account when the cart holds a download, a product that comes with one, or (in OpenCart 4) a subscription, although guests can buy everything else. So JourneyGuard looks for a delivered product that a guest can buy, and calls it the rule of the shop only when four delivered products, or all it finds, ask for an account. When there are only downloads or only subscriptions, the Checkout stage is *not tested* and says so, without the hint and the messages about login.

One case is left: with `productUrl` set to a delivered product that comes with a download, the checkout looks exactly like that of a shop where guests cannot buy, and you get the messages about login. Set `productUrl` to another product.

Also *not tested*, with a message that says what to do: a site address that is not the shop's own (`shop.gr` when OpenCart is set up as `www.shop.gr`: it keeps the cart there only; when that address does not exist any more, as after a move with the old one still in `config.php`, the Products stage fails), a shop that answers too slowly to search it for a product, products that need a file from the customer, a theme with an add-to-cart button of its own, a one-page checkout or a theme's own button in the checkout that JourneyGuard does not know, and a rule of the shop (a minimum amount, for example) that the product JourneyGuard chose does not meet.

### Verified against

OpenCart 4.1.0.4 and 3.0.5.1 with PHP 8.3 and the default themes: plain addresses and "SEO URLs", English and Greek (as the only and as the second language), guest checkout on and off. Every fault in [`lab/opencart/break.sh`](../lab/opencart/break.sh) was injected into both shops, caught and repaired; the two about payment and delivery methods are caught only with `fillCheckout: true`. After all of it the shops had no new order, customer or address. Not tested: other 3.0 and 4.0 releases, bought themes and one-page checkouts. The lab is in the repository, so you can repeat it.

## `contact-form`

| Stage | Checks |
|---|---|
| Contact page | The page opens and contains a form with an email field or a message box (or the `form` selector you give). Comment, review, search, log-in, cart and newsletter forms are skipped; forms from known plugins are preferred |
| Submit form | No interactive CAPTCHA (reCAPTCHA checkbox, hCaptcha, Turnstile, Divi's maths question); fills every visible field like a visitor (name, email, phone, subject, message, consent box, selects); submits; waits for a success message and fails on error messages |
| Email delivered | *Not tested* unless you add an `inbox` block. With one, JourneyGuard looks in that mailbox for its own test message after sending the form: see [Checking that the message really arrives](#checking-that-the-message-really-arrives-inbox) |

Recognised plugins: Contact Form 7, WPForms, Gravity Forms, Elementor Forms, Fluent Forms, Ninja Forms, Divi, plus generic "thank you / ευχαριστούμε" messages and thank-you page redirects. The Contact Form 7 *"There was an error trying to send your message"* failure, a very common silent problem, is reported as **Messages from customers are being lost**.

What is *not* an outage, and is reported as *not tested* with a hint instead:

- anti-spam or anti-robot answers such as Akismet's spam status, *"reCAPTCHA verification failed"* or *"Επιβεβαιώστε ότι δεν είστε ρομπότ"*: allow-list the monitor's IP address in the anti-spam settings (or use `submit: false`), and send one message by hand to be sure real visitors get through;
- input errors (*"This field is required"*): tell JourneyGuard what to type with `fields`;
- a pop-up on top of the form that JourneyGuard could not close.

Options:

| Option | Default | |
|---|---|---|
| `path` | `/contact` | Page that holds the form |
| `form` | auto | CSS selector of the form |
| `email` | `journeyguard-test@example.com` | The visitor address the test types into the form. With an `inbox` block it must not be an address whose mail is delivered to the checked mailbox |
| `phone` | `2100000000` | |
| `message` | short test text | |
| `fields` | – | Map of `selector: value` to override auto-fill. With an `inbox` block, `{token}` in a value is replaced by the run's code |
| `successText` | auto | Exact confirmation text to wait for |
| `captcha` | `skip` | `ignore` to try submitting anyway (only with a test key) |
| `submit` | `true` | `false` checks that the form is there and can be filled in, without sending a message; the journey then follows the site's normal `interval` and `retries` |

### Checking that the message really arrives (`inbox`)

A form can say *"Thank you, your message has been sent"* while the email never reaches anyone: the site's mail settings broke, the hosting company blocked outgoing mail, or a spam filter swallows everything. With an `inbox` block JourneyGuard signs in to a mailbox (IMAP) after it has sent the form and looks for its own test message.

> **Beta.** Inbox verification is new. It was tested against Dovecot and GreenMail mail servers, and not yet against Gmail or other mail providers (see *Sign-in and providers* below). Tell us how it goes with yours.

Set it up in three steps:

1. **Choose the mailbox to check.** A pass proves that the message reached *the mailbox that is checked*, and nothing beyond it. So check the mailbox where your enquiries arrive (with the safety rules below), or a dedicated mailbox **at the same mail provider**: for example `forms-test@yourdomain.gr` next to `info@yourdomain.gr`, both hosted in the same place. Add the dedicated mailbox as an extra recipient of the form (in Contact Form 7: the *To* field of the *Mail* tab); JourneyGuard then never holds the password of a mailbox that has customers' mail in it. Either way the mailbox must receive **the notification the form sends to you**: the copy or automatic reply that some forms send to the visitor does not count.

   Mind where the mailbox lives. If your enquiries go to Gmail, Microsoft 365 or another outside provider and the checked mailbox sits on the web server itself (the mailbox that comes with the hosting package), the test message never leaves the server: *Email delivered: Passed* then shows that the form hands over its mail, but not that mail reaches your real mailbox. Blocked outgoing mail and the spam filter of your provider, two of the three causes above, stay unseen.
2. **Put the mailbox password in a variable**, never in the file. Add a line such as `JG_INBOX_PASSWORD=...` to the `.env` file next to `journeyguard.yml` (with Docker: an environment variable; with the GitHub Action: a repository secret handed to the step in its `env:` block). If the mail provider asks for two-step sign-in, create an *app password* for JourneyGuard in the provider's security settings and use that.
3. **Add the block to the journey** and run `journeyguard validate`:

```yaml
journeys:
  - preset: contact-form
    options: { path: /contact/ }
    inbox:
      host: imap.yourdomain.gr          # the provider's IMAP server
      user: forms-test@yourdomain.gr
      password: ${JG_INBOX_PASSWORD}    # must be a variable; a password written here is refused
```

| Setting | Default | |
|---|---|---|
| `host` | – | Name of the IMAP server |
| `port` | `993` | `143` when `tls: false`. With `tls: true` on port 143 the connection is encrypted with STARTTLS |
| `user` | – | Usually the full email address |
| `password` | – | Only as a variable, e.g. `${JG_INBOX_PASSWORD}` |
| `folder` | `INBOX` | Folder the form's messages arrive in (a folder a mail rule moves them to works too) |
| `tls` | `true` | `false` is accepted only for `localhost` and private test servers, and `validate`, `run` and `start` print a warning |
| `wait` | `3m` | How long to wait for the message (1s to 15m) |
| `delete` | `true` | Delete the test message once it is found. `false` leaves it in the mailbox |

How it works: every run puts a fresh code such as `Reference: JG7K3QX9M2PD` into the message (and into the subject field when the form has one). Only a message with that code counts, so an old test message or somebody else's mail is never mistaken for it. The code is found whatever the mail system did to the message on the way: quoted-printable or base64 encoding, HTML mail, folded lines, a rewritten subject. A form without a message or subject field can carry the code in a field you choose: put `{token}` in a value of `fields`.

Two things have to be true for the test to be recognised:

- **The email the form sends you contains the message or the subject text**, because that is where the code travels. A notification that only says "somebody wrote, log in to read it" cannot be recognised. When such a message arrives, the stage says *not tested* and tells you so; it does not report lost enquiries.
- **The `email` the test types into the form is not delivered to the checked mailbox.** Many forms send the visitor a copy or an automatic reply that quotes the message, code included. A message addressed only to that visitor address, or one marked as an automatic reply, is never counted as delivery, and `journeyguard validate` refuses an `email` that is the checked mailbox itself. Leave `email` at its default unless the form rejects it.

Your own text in `fields` is kept: when a `fields` value replaces the message, the line with the code is added under it, and a replaced subject is sent exactly as you wrote it. A message box with a length limit gets a shortened text, so that the code is not cut off at the end. If no field is left that can carry the code, the stage says *not tested* and asks for `{token}`.

What the *Email delivered* stage reports:

| What happened | Result |
|---|---|
| The message is in the folder within `wait` | **Passed**: the message reached the checked mailbox (what that says about your own mailbox depends on where the two are hosted, see step 1). *Test email found after* shows when JourneyGuard saw it; the mailbox is looked at every few seconds, so the message may have arrived up to 10 seconds earlier. The check then goes on for about 20 seconds more, to see whether a delivery failure notice follows |
| The message is only in the spam or junk folder (looked at when the server has one) | **Warning**, with the hint *Messages from the form land in spam*. A warning does not send an alert by itself; the dashboard and reports show it. If the journey was failing before, the "working again" message says that the test message arrived in the spam folder |
| The message arrived, and a delivery failure notice that quotes it arrived in the same mailbox too | **Warning**, with the hint *One recipient of the form's mail is probably not receiving it*: the checked mailbox got the message, but a mail server sent it back for another address, usually a second recipient of the form or an address the mailbox forwards to. The notice names that address and the reason; it stays in the mailbox for you to read. JourneyGuard keeps looking for such a notice for 20 seconds after it found the test message; a notice that arrives later than that is not seen by this check. No alert is sent by the warning itself. A notice that names only the test's own visitor address (the form's automatic reply could not be delivered) is expected and gives no warning |
| The form said "sent", but the message did not arrive within `wait` | **Failed**, and the journey fails: *The form says "sent", but the message never arrives*. Look at the mail settings of the site first, then at spam filtering |
| A message arrived that may be the test but cannot be counted: a notification without the code, or a message with the code that is addressed to the visitor address | **Not tested**, with the hint *A message arrived, but it may not be the notification* and what to change |
| The mailbox could not be reached, the password was refused, the folder does not exist, another program emptied the mailbox before JourneyGuard could read it, or no field of the form can carry the code | **Not tested**, with the reason. This is a problem of the monitor's setup, never a failure of your site, and it does not raise a failure alert. It stays silent until it has lasted three check intervals: with the daily default, the check three days after the first *not tested* result sends your alert channels one message saying that the journey has not been fully checked for a while |

Safety rules for the mailbox:

- Folders are opened read-only and messages are read without marking them as read.
- Only messages that arrived after JourneyGuard looked at the mailbox, just before sending the form, are read. Older mail is never opened.
- Only the test message itself is deleted (the form's notification that carries this run's code), and only with `delete: true`. Nothing else is deleted, moved or flagged: a delivery failure notice or an automatic reply that quotes the test stays where it is. On a server that cannot remove a single message without also removing messages somebody else marked for deletion, the test message is only marked as deleted, and the run shows the line *Test email marked as deleted*.
- A test message that arrives after `wait` is over is not looked for again: that run fails, and the late message stays in the mailbox until you delete it. If this happens, raise `wait`.
- The password is never written to reports, logs or alerts.
- Inbox verification never sends anything itself. It follows the one real submission the journey makes (once a day by default) and never causes another: `retries` must stay `0` for a journey with an `inbox`. `submit: false` and `journeyguard check` never touch the mailbox.

Sign-in and providers:

- JourneyGuard signs in with a user name and a password (or an app password). **OAuth sign-in is not supported.**
- **Microsoft 365 and Outlook.com mailboxes cannot be used.** Microsoft 365 (Exchange Online) has not accepted password sign-in for IMAP since 2022, and Outlook.com requires OAuth as well. Delivery into such a mailbox cannot be checked. You can add a mailbox at another provider as an extra recipient of the form and point `inbox` at that one: a mailbox outside your web server shows that the site can send mail out, a mailbox on the web server itself shows only that the form hands its mail over. Neither proves that the message reaches the Microsoft mailbox. When `outlook.office365.com` refuses the password, JourneyGuard reports a refused user name or password and adds a note about OAuth; for any other server, including an Exchange server of your own, it reports only the refusal.
- **A mailbox at your site's hosting provider is the simplest choice**: the mailboxes that come with a hosting package offer IMAP with a user name and a password. Step 1 says what a pass proves there.
- **Gmail needs an app password**, and Google offers app passwords only with 2-Step Verification switched on. Create one for JourneyGuard in the security settings of the Google account and use it as the password, with `host: imap.gmail.com`.
- **What was tested:** Dovecot (a mail server widely used by hosting companies) and GreenMail servers, over encrypted and plain connections. Gmail and other providers have not been tested yet. A provider that offers IMAP with a password or an app password is expected to work, and a report of how it went is welcome.
- The mail server's certificate is always checked. A certificate that has expired or was issued for another name gives *not tested* with the reason; use the server name the certificate was issued for.
- If the mailbox is also emptied by another program (a POP3 download, a rule that deletes or forwards without keeping a copy), JourneyGuard cannot see the message. When it can tell that new mail was taken away before it could read it, it says *not tested*. It cannot always tell: mail servers number their messages in their own way, so a message that was taken away just before another one arrived looks the same as a message that never came, and the run fails. A dedicated mailbox avoids both.
- Use one mailbox per monitor. Two JourneyGuard installations, or two forms of one site checked at the same minute, that share a mailbox never mistake each other's test message for their own (each carries its own code) and each delete only their own. But one deleting its message can make the other say *not tested* at the moment its own message is lost.

A complete file is in [`examples/contact-form-inbox.yml`](../examples/contact-form-inbox.yml).

The preset runs every **24 hours** by default because each run sends a real message, and it is never retried within a run, so a slow confirmation cannot produce two messages. Override with `interval` and `retries`.

## Writing a new preset

Presets live in [`src/presets`](../src/presets). A preset is a function that returns named stages made of steps; steps can be regular YAML steps or `custom` functions with access to the Playwright page. Add a break mode to the demo shop and an end-to-end test for every failure you detect. A Magento preset is especially welcome. [`lab/woocommerce`](../lab/woocommerce), [`lab/prestashop`](../lab/prestashop) and [`lab/opencart`](../lab/opencart) show how to build a real shop to test against.
