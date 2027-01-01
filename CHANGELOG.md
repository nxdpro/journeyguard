# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.1] - 2027-01-02

Email alerts reach every address you wrote, also when the comma between two of them is missing, and the checks run in a newer Chromium. Upgrading from 0.3.0 needs no changes to your `journeyguard.yml`. With the Compose file of 0.3, `docker compose pull && docker compose up -d` brings this version.

### Fixed
- Email alerts: two addresses under `to:` with no comma between them, also on two lines without a dash, reached only the first one, and nobody was told. Every address in such an entry gets the message now, and `validate`, `run` and `start` name the entry in a warning and say how to write it. The same for words after an address, an address in quotation marks, and a `from:` written like that: the mail library that comes with this version refuses such entries, and JourneyGuard keeps sending to the addresses in them.
- Email alerts: a mail server address that starts with `smtp://` and names port 465 is connected to with TLS, as that port expects. Until now such a channel timed out.

### Changed
- Updated dependencies: nodemailer 11.4.1 and Playwright 1.66.1, which brings a newer Chromium. With a Node.js install, run the `playwright install` line again after the upgrade.

## [0.3.0] - 2026-12-23

PrestaShop and OpenCart shops can be checked too, each client of an agency can get the alerts of their own site only, and you are told when a payment method disappears from a WooCommerce checkout. A `journeyguard.yml` from 0.2.0 keeps working; the few cases in which it needs a look come first.

### Before you upgrade
- **Change the version.** With Docker Compose, set `image:` in `docker-compose.yml` to `ghcr.io/nxdpro/journeyguard:0.3`; a file that says `0.2` stays on 0.2. Check your settings with `docker compose run --rm journeyguard validate`, which shows mistakes and who is told about each site. Run every check once with `docker compose run --rm journeyguard run --no-alerts` and look at what is new (contact forms send their test message then). Then start with `docker compose up -d`. If you use `docker run` without a version, run `docker pull ghcr.io/nxdpro/journeyguard` first. With the GitHub Action, write `@v0.3.0`. For an installation with systemd or cron, the commands are in the [deployment guide](https://github.com/nxdpro/journeyguard/blob/main/docs/deployment.md#nodejs-with-systemd).
- **Some mistakes now stop the file from loading**: an email channel with a list of recipients in which a variable is not set (that recipient used to be left out without a word; write `${NAME:-}` if it may be missing), and wrong values in the new settings.
- **An `alerts` list under a site or a journey, and a `language` on an alert channel, were ignored until now and are used from this version on.** A mistake in such a list stops the file from loading. Remove them if you do not want them.
- **Reminders are on.** An outage that lasts longer than a day sends a reminder once a day, and from the second week on once a week. `remindEvery: off` under `settings` switches them off.
- **WooCommerce: a payment method that disappears sends a notice**, without any setting. `paymentMemory: false` in the options of the journey switches it off.
- **Webhooks receive new `event` values**: `reminder`, `worse` and `payment-change`. If an automation of yours treats every message as a new outage, let it look at `event`.
- **Safe mode refuses more order buttons**, among them Spanish ones such as "Realizar pedido" and, in OpenCart, the "Continue" after the payment method, because OpenCart writes an order at that moment. A journey of your own that clicked one now fails with a message that says so: end it before that button, or use the new preset.
- **A site that passed can fail after the upgrade, and the other way round**, because more faults are recognised and fewer healthy shops are reported. A site in "coming soon" mode, for example, now fails.

### Added
- **PrestaShop preset (beta)** for version 1.7 and newer: product, cart and checkout form, with nothing to configure. PrestaShop shows its payment methods only after it has stored a customer, so they are *not tested* unless you set `createGuest: true`, which leaves one test guest in the shop on every run (once a day by default). Tested on PrestaShop 9.2.1 with its own themes, not yet on older versions. See [Presets](https://github.com/nxdpro/journeyguard/blob/main/docs/presets.md#prestashop-beta) ([#2](https://github.com/nxdpro/journeyguard/issues/2)).
- **OpenCart preset (beta)** for versions 3.0 and 4: the same journey, up to the checkout form. `fillCheckout: true` types a test guest into the checkout and checks the delivery and payment methods too; OpenCart stores no customer and no order for it. Tested on OpenCart 4.1.0.4 and 3.0.5.1 with the default themes. See [Presets](https://github.com/nxdpro/journeyguard/blob/main/docs/presets.md#opencart-beta) ([#3](https://github.com/nxdpro/journeyguard/issues/3)).
- **Alerts per site and per journey**: a client hears about their own site only, while your global channels hear about all of them, or not, with `globalAlerts: false`. `validate` shows who is told about each site, and `test-alerts --site "Client A"` tries it out. See [Who receives what](https://github.com/nxdpro/journeyguard/blob/main/docs/alerts.md#who-receives-what) ([#5](https://github.com/nxdpro/journeyguard/issues/5)).
- **Alerts in the reader's language**: set `language: en`, `el` or `es` on a channel. You can read Greek and your client English about the same check.
- **A notice when a payment method disappears** from a WooCommerce checkout, for example the card while cash on delivery is still offered. JourneyGuard learns the methods by itself and says what is offered now. See [Presets](https://github.com/nxdpro/journeyguard/blob/main/docs/presets.md#when-a-payment-method-disappears) ([#6](https://github.com/nxdpro/journeyguard/issues/6)).
- **Reminders** while a journey stays broken (`remindEvery`), and one message when an outage gets worse, for example when the product pages fail too.
- **Quiet hours**: `quietHours: 23:00-08:00`, with your `timezone`, holds the messages until the morning, when the journey is checked again. `failures: send` lets new problems through at night. See [Alerts](https://github.com/nxdpro/journeyguard/blob/main/docs/alerts.md#quiet-hours).
- **Maintenance windows** for planned work, and **`journeyguard pause` and `resume`** around a deployment. Nothing is checked or sent in the meantime, a pause always ends by itself, and after it every journey is checked once (a contact form sends its test message then). See [Maintenance](https://github.com/nxdpro/journeyguard/blob/main/docs/configuration.md#maintenance) and [Pausing the checks](https://github.com/nxdpro/journeyguard/blob/main/docs/deployment.md#pausing-the-checks-during-a-deployment).
- **WooCommerce: more faults are found**: a checkout that looks fine but cannot send the order to the shop, an order button that stays locked, and a checkout that offers no way of delivery. For a missing delivery you get an alert at once only if you name an address you deliver to, with `deliverTo: "CY 3035"`. Without it the check says *not tested*, or passes with a note on the dashboard, because JourneyGuard cannot know where you deliver.
- **More likely causes in plain words**: "coming soon" mode, a deleted page, a page that asks for a password, a redirect loop, lost permalinks or a lost `.htaccess` file, a wrong site address, a database that refuses to answer, carts that are not kept.
- **Real shops to test against**, for developers: [`lab/`](https://github.com/nxdpro/journeyguard/tree/main/lab) builds WooCommerce, PrestaShop and OpenCart shops on your own machine and breaks them in the ways real shops break. No real payment provider is involved.

### Changed
- `validate`, `run` and `start` print a warning about settings they do not know, such as `quitHours`, and name the one you probably meant. Until now they were ignored in silence. An unknown option of a command gives one plain sentence and exit code 2 in place of a technical error.
- The dashboard names a channel that refused the last alert, and shows pauses and messages that wait for the end of quiet hours. The counts of faults and warnings at the top lead to the first journey they count.
- The headline of the HTML report counts only failures as problems. Until now it also counted a shop that sells to logged-in customers only, or a check that a firewall stopped; those are counted in a line of their own.
- The same destination listed twice gets each message once.
- `--site` takes the name of the site as it is in the file (capitals, accents, spacing and punctuation make no difference) or its id, and can be repeated.
- "Working again" gives the downtime in words, and an alert that arrives late says since when the journey has not been working. Greek times use the 24-hour clock, and the dashboard and the report give their times in your `timezone`, with its name.
- Safe mode also knows the order buttons and order addresses of PrestaShop and OpenCart, including those that place an order when a link is merely opened.
- When JourneyGuard cannot tell a fault from a rule of the shop, it says *not tested* and names both: an order button that is hidden while something unknown stands in its place, or payment methods that depend on the customer's address. A cart page without a button to the checkout brings a warning.

### Fixed
- WooCommerce, fewer false alarms: a checkout that is still updating its total, products that need a text from the customer, shops that show their prices or their checkout only after login, minimum orders, checkouts in several steps (Fluid Checkout, Multi-Step Checkout), payment methods with a button of their own such as PayPal, shops without a cart page, and themes with a second, hidden add-to-cart button.
- WooCommerce, faults that were missed: a cart page that is broken while the theme's slide-in cart still works, and an order button that is there but fully transparent. And when "add to cart" fails because the shop crashes, or the order button is gone, the alert now says so in plain words.
- The site is replaced by a page of the web host ("Account suspended", "This domain has expired", the default page of nginx or Apache): such a server answers as if everything were well, and the `website` check passed. It fails now, with a hint that says what to do.
- The counts at the top of the dashboard did not change while the page stayed open, so it could go on saying that everything passed. They refresh with the rest now, and the page says so when it gets no new results.
- Pop-ups that cover the contact form or the checkout, also those that open up to three seconds after the checkout page, are closed by their X or reported as *not tested*. An X that could remove a product from the cart or send a form is never clicked.
- WooCommerce: labels of fields inside a payment method, such as "3 instalments", are no longer listed as payment methods.
- One webhook or mail server that does not answer no longer holds up the checks of all sites for long: every attempt to send now has a time limit.
- `docker stop` also works during the first round of checks after a start; until now it ended in a forced stop.
- Telegram refused an alert with a very long error text, so it never arrived. Long texts are shortened now, and a message that Telegram refuses is sent once more as plain text.
- `validate` names an interval of a site that it cannot read, instead of ending with a stack trace.

### Security
- **Secret headers and redirects.** The guides said that a redirect to another domain leaves your `headers` behind. That was wrong, in every version: when your own site redirects to another domain, the browser takes them along. Use a secret that is made for JourneyGuard only. What JourneyGuard asks for outside the page, such as the product list or the cart, never carries them to another host.
- Mail server logins and lines of the configuration file, which could hold a password, no longer appear in the log or in error messages.
- A damaged or hostile page can no longer hold up the checks of the other sites.
- Texts of a shop cannot mention a Slack channel or place links in a message, and invisible control characters are removed.
- Safe mode also recognises order addresses that are written in an unusual way (`%6F` for an `o`), WooCommerce orders inside a batch request, and a REST API that has another name than `/wp-json/`.

## [0.2.0] - 2026-12-22

Checks without a server, proof that the contact form's email arrives, and fewer false alarms. Upgrading from 0.1.1 needs no changes to your `journeyguard.yml`. With Docker Compose, change the `image:` line in your `docker-compose.yml` to `ghcr.io/nxdpro/journeyguard:0.2`: the `0.1` line does not move to 0.2 by itself.

### Added
- **GitHub Action**: check a shop on a schedule from a GitHub repository, with a few lines of workflow and no server. The step fails when a journey breaks or the site does not answer, the HTML report is attached to the run, and a result table appears on the run page in English, Greek or Spanish. A check that a firewall or a CAPTCHA kept out is reported as *not tested*, never as working. See the [GitHub Action guide](https://github.com/nxdpro/journeyguard/blob/main/docs/github-action.md) ([#9](https://github.com/nxdpro/journeyguard/issues/9)).
- **Inbox verification for contact forms (beta)**: with an `inbox` block JourneyGuard looks in a mailbox (IMAP) for its own test message after sending the form. A message that never arrives is a failure, one that lands in spam is a warning, and a mailbox that cannot be read is *not tested*. Only the test message is ever deleted, and the password can only come from a variable. Tested with Dovecot and GreenMail servers, not yet with Gmail; Microsoft 365 and Outlook.com mailboxes cannot be used. See [Presets](https://github.com/nxdpro/journeyguard/blob/main/docs/presets.md#checking-that-the-message-really-arrives-inbox) ([#4](https://github.com/nxdpro/journeyguard/issues/4)).

### Changed
- `check --json` and `run --json` print exactly one JSON document on standard output; the "report written" note now goes to standard error.
- `check --json` answers with a document when the address cannot be opened (`unreachable`) or is not a web address (`invalid`), so a program can tell an outage from a mistake.
- **What you are sent, and when** is now one short table ([Alerts](https://github.com/nxdpro/journeyguard/blob/main/docs/alerts.md#what-you-are-sent-and-when)): every failure alert is closed by exactly one message, and "working again" is sent only when the stage that failed was seen working. State files from 0.1.1 keep working.
- A checkout that a guest could use and that now asks for a login is reported at once: either you changed the setting, or the page is broken. Webhooks receive it as the new event `login-started`.
- The [firewall guide](https://github.com/nxdpro/journeyguard/blob/main/docs/firewalls.md) now uses a separate secret header for each site, instead of a secret value in `X-JourneyGuard`.
- Updated dependencies: nodemailer 10.6.1 and Playwright 1.65.1.

### Fixed
- WooCommerce shops that require customers to log in before checkout were reported as broken. The checkout is now *not tested*, with a hint that says why, and the website, products and cart are still checked on every run. A checkout page that is cut off, emptied or shows an error is still a failure.

## [0.1.1] - 2026-11-08

Fewer false alarms, a Spanish translation and clearer firewall advice. Upgrading from 0.1.0 needs no changes to your configuration.

### Added
- **Spanish** for the guided setup, dashboard, reports, alerts and diagnosis (`language: es`, `--lang es`). Thanks to @masyarakatai ([#11](https://github.com/nxdpro/journeyguard/pull/11)).
- **[Allow-listing guide](https://github.com/nxdpro/journeyguard/blob/main/docs/firewalls.md)** with steps for Cloudflare, Wordfence, Sucuri and Imunify360. Thanks to @masyarakatai ([#10](https://github.com/nxdpro/journeyguard/pull/10)).
- `run --due` for running from cron; a `.env` file next to the config is read automatically; `--lang` for `demo` and `init`.
- A journey that stays *not tested* for a day sends one alert, so a firewall or CAPTCHA cannot hide a real problem for long.

### Fixed
- Contact forms: newsletter boxes are skipped; Ninja Forms are submitted; time, date-time and other input types are filled; the browser's own validation messages and anti-robot answers count as *not tested*; Greek messages written in capitals are recognised; multi-line messages stay whole.
- WooCommerce: `expectPayments` counts only methods a customer can choose; shops selling subscriptions, bundles or bookings are checked; shops in a folder (`example.gr/eshop/`) are checked inside that folder.
- Cloudflare bot detection on ordinary pages is no longer reported as a firewall block; platforms are detected from technical traces only; a stray `%` in a link no longer stops detection; cookie banners inside shadow DOM and Greek "Άρνηση" buttons are closed.
- Safe mode recognises more final buttons ("Proceed to PayPal", "Παραγγελία τώρα", "Συνέχεια στην πληρωμή").
- `check` never mixes its results with a monitor's history, explains why a site could not be reached and writes reports safely; values taken from variables keep their YAML type; a warning appears when safe mode is off.
- Greek: formal register in the setup wizard, natural alert titles, correct plurals and more translated messages.

### Changed
- Firewall advice everywhere now says to allow-list the server's IP address or a secret header, never the public `X-JourneyGuard` header on its own.
- The Docker image runs on Node 24 and is smoke-tested before it is published; the Compose file follows the `0.1` line; releasing the same version twice is refused.
- Updated dependencies: nodemailer 10.3.1 and Playwright 1.65.0, which brings a newer Chromium.

## [0.1.0] - 2026-10-20

First public release.

### Added
- **Journeys in a real browser** (Playwright/Chromium) with per-stage results, retries and evidence: screenshot, page HTML, console errors, failed requests.
- **Presets** that need no selectors: `website` (error pages, broken scripts and styles, key pages, SSL expiry), `woocommerce` (in-stock product → cart → checkout → payment methods, classic and block checkout), `shopify` (beta) and `contact-form` (Contact Form 7, WPForms, Gravity Forms, Elementor, Fluent Forms, Ninja Forms, Divi and generic forms).
- **`expectPayments`** for WooCommerce: an alert when a named method (for example the card gateway) disappears while others such as cash on delivery remain. Detects Stripe, PayPal, Viva, JCC, Everypay, Cardlink, Nexi, Piraeus, Eurobank/Worldline, IRIS, Revolut, Klarna and more.
- **Custom journeys in YAML**: `goto`, `click`, `fill`, `select`, `check`, `press`, `expectVisible`, `expectHidden`, `expectText`, `expectNoText`, `expectUrl`, `waitFor`, `screenshot`, with fallback selectors.
- **Plain-language diagnosis in English and Greek**: WordPress and PHP fatal errors, lost carts, missing payment methods, failing mail, firewalls, banners in the way, expiring SSL and more. Greek reports and alerts translate the common technical messages too.
- **Alerts on change** via Telegram, Discord, Slack, email and webhooks, with screenshots, retried until delivered. The monitor also watches itself: one alert when it cannot run checks, one when it recovers, and `/healthz` answers 503 meanwhile.
- **Dashboard** with history, "run now", password protection and `/healthz`; **self-contained, white-label HTML reports**.
- **`journeyguard check <url>`**: checks any site once with no setup, never sends a message, results in Greek for `.gr`/`.cy` sites.
- **Guided setup** (`init`) in English or Greek: detects WooCommerce, Shopify and WordPress from the site's code, checks that the contact page really has a form, finds your Telegram chat by itself, sends a test alert and writes `journeyguard.yml` plus a private `.env` with a generated dashboard password.
- `validate`, `test-alerts`, `detect`, and `demo` with a built-in shop that can be broken in 14 different ways.
- **Docker image** (Debian slim with the headless Chromium shell, about 900 MB, amd64 and arm64), Compose file, CI and release workflows.

### Safety and false alarms
- **Safe mode on by default**: an in-page guard refuses order and payment clicks, Enter in checkout fields and scripted order submissions, including custom buttons, web components and shadow DOM, in English and Greek with or without accents. A network backstop blocks order and payment requests (WooCommerce, Shopify, OpenCart, PrestaShop, Magento, Stripe, PayPal) even if a click slips through. Never blocks choosing a payment method; fails closed.
- **Not tested, not broken**: firewall block pages, CAPTCHAs (including Divi's maths question), anti-spam and anti-robot answers ("Επιβεβαιώστε ότι δεν είστε ρομπότ"), free orders and products whose options load on demand are reported as *not tested* with a hint, never as outages, and never count as recoveries.
- **Cookie banners and pop-ups** are closed like a visitor would, always choosing "necessary only".
- Error text only counts on real error pages; PHP errors are found anywhere on the page; sites that merely mention WooCommerce are not mistaken for shops; the right contact form is picked and a sent contact form is never retried.
- Watchdog for frozen pages and frames and a deadline per step; the scheduler survives errors and storage failures; `run` and `check` exit with 1 when a journey fails and 2 when nothing could be checked.
- The dashboard refuses to run on a public address without a strong password; "run now" is protected against cross-site requests; strict Content Security Policy. Extra headers are only sent to the monitored site.

[Unreleased]: https://github.com/nxdpro/journeyguard/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/nxdpro/journeyguard/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/nxdpro/journeyguard/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/nxdpro/journeyguard/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/nxdpro/journeyguard/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/nxdpro/journeyguard/releases/tag/v0.1.0
