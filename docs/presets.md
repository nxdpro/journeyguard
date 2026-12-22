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
| `expectPayments` | – | Methods that must stay on offer, e.g. `[Viva, Αντικαταβολή]`. Matched against the method names and detected providers, ignoring case and accents. On the classic checkout the labels of the fields inside a method ("Card number") count too, so an entry that is the method's own name is the safest. If one is missing the stage fails and you get a failure alert. Without it, the stage only fails when *no* method is offered, and a method that disappears is told by a notice (`paymentMemory`) |
| `paymentMemory` | `true` | Set `false` if you do not want a notice when a payment method disappears, see [below](#when-a-payment-method-disappears) |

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

### When a payment method disappears

Most shops keep cash on delivery or a bank transfer on offer, so a card gateway can go missing while the checkout still works. JourneyGuard remembers which methods the checkout offers and tells you when one is no longer there, without any setting:

- A method is **known** after 3 checks that found it, and **missing** when 2 checks in a row did not find it.
- You then get **one notice**: when the method was last offered and in how many checks, what is offered now, and which of those methods are new since then (a method that was renamed shows up here). You removed it yourself: nothing to do. You did not: look at the settings of the payment provider.
- It is a notice, not a failure: the journey stays *passed*, no alert is opened or closed. The dashboard and the report show a note on the journey for 7 days. Without an alert channel, that note is all there is.
- After the notice the method is not mentioned again for 30 days, also if it comes and goes. Nothing is sent when it comes back. Once it has been offered again for 7 days without a gap, it counts as repaired, and its next disappearance is a new notice.

What is compared, and what is not:

- Only checks whose Payment stage worked count. A check that failed, was *not tested* or could not read the list teaches JourneyGuard nothing.
- Shops can offer some methods for some products only, so only checks with the same product in the cart are compared. When JourneyGuard picks another product (the usual one is sold out), it starts learning again without a word, and a method that disappears at that very moment is not noticed. A method that was already found missing is not forgotten: if its notice could not be sent yet, it is sent with the next product, unless the method is offered there. Set `productUrl` to keep the product the same.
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

## `contact-form`

| Stage | Checks |
|---|---|
| Contact page | The page opens and contains a form with an email field or a message box (or the `form` selector you give). Comment, review, search, log-in, cart and newsletter forms are skipped; forms from known plugins are preferred |
| Submit form | No interactive CAPTCHA (reCAPTCHA checkbox, hCaptcha, Turnstile, Divi's maths question); fills every visible field like a visitor (name, email, phone, subject, message, consent box, selects); submits; waits for a success message and fails on error messages |
| Email delivered | *Not tested* unless you add an `inbox` block. With one, JourneyGuard looks in that mailbox for its own test message after sending the form: see [Checking that the message really arrives](#checking-that-the-message-really-arrives-inbox) |

Recognised plugins: Contact Form 7, WPForms, Gravity Forms, Elementor Forms, Fluent Forms, Ninja Forms, Divi, plus generic "thank you / ευχαριστούμε" messages and thank-you page redirects. The Contact Form 7 *"There was an error trying to send your message"* failure, a very common silent problem, is reported as **Messages from customers are being lost**.

What is *not* an outage, and is reported as *not tested* with a hint instead:

- anti-spam or anti-robot answers such as Akismet's spam status, *"reCAPTCHA verification failed"* or *"Επιβεβαιώστε ότι δεν είστε ρομπότ"*: allow-list the monitor's IP address in the anti-spam settings (or use `submit: false`), and send one message by hand to be sure real visitors get through;
- input errors (*"This field is required"*): tell JourneyGuard what to type with `fields`.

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

Presets live in [`src/presets`](../src/presets). A preset is a function that returns named stages made of steps; steps can be regular YAML steps or `custom` functions with access to the Playwright page. Add a break mode to the demo shop and an end-to-end test for every failure you detect. PrestaShop, OpenCart and Magento presets are especially welcome.
