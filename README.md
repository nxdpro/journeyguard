<div align="center">

<img src="docs/assets/logo.svg" width="64" alt="">

# JourneyGuard

**Your website can be “up” while customers can’t buy, sign up or contact you.**<br>
JourneyGuard walks through your shop and forms like a real customer and tells you what broke, and the likely cause.

<p align="center">
  <picture>
    <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/hero-mobile-dark.svg">
    <source media="(max-width: 600px)" srcset="docs/assets/hero-mobile-light.svg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <img src="docs/assets/hero-light.svg" width="900" alt="Animation: JourneyGuard walks the Aegean Coffee Co. shop like a customer: homepage, product, add to cart, checkout, payment. On the second run checkout fails with HTTP 500, payment is not tested, and an alert names the likely cause: a PHP/WordPress fatal error.">
  </picture>
</p>

[![CI](https://github.com/nxdpro/journeyguard/actions/workflows/ci.yml/badge.svg)](https://github.com/nxdpro/journeyguard/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/nxdpro/journeyguard?include_prereleases&sort=semver&color=1f5eff)](https://github.com/nxdpro/journeyguard/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-1f5eff)](LICENSE)
[![Docker](https://img.shields.io/badge/docker-ghcr.io%2Fnxdpro%2Fjourneyguard-1f5eff?logo=docker&logoColor=white)](https://github.com/nxdpro/journeyguard/pkgs/container/journeyguard)

<sub>Free · Open source (MIT) · Runs on your own server, or on GitHub without one</sub>

[Check your site](#check-your-site-in-one-minute) · [Quick start](#quick-start) · [Without a server](#no-server-let-github-run-it) · [Documentation](#documentation) · [FAQ](#faq) · [Ελληνικά](README.el.md)

</div>

## Check your site in one minute

```bash
docker run --rm ghcr.io/nxdpro/journeyguard \
  check https://your-shop.com
```

No account and no config file. JourneyGuard detects the platform and walks the journeys that fit: homepage and SSL on any site; product → cart → checkout → payment methods on WooCommerce and Shopify; product → cart → checkout form on PrestaShop and OpenCart; and the contact form, if the contact page has one. Nothing is bought and no message is sent: the form is filled in but not submitted. Results are in Greek for `.gr` and `.cy` sites; choose with `--lang en|el|es`.

<details>
<summary>Save an HTML report with screenshots</summary>

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/out" \
  ghcr.io/nxdpro/journeyguard check https://your-shop.com --report /out/report.html
```

`report.html` is saved in the current folder: a self-contained file you can send to a client.

</details>

Only check sites you own or are allowed to test.

**Rather have us do it?** Send your shop's address to [info@nxdpro.com](mailto:info@nxdpro.com?subject=Free%20e-shop%20check) and we check it for free, or set up JourneyGuard and watch it for you.

> [!NOTE]
> **Early release (v0.3.0).** More than 900 automated tests, with dozens of simulated breakages and of healthy situations that only look broken, and checks on our own production sites.
>
> It was also run against real shops that we set up and broke on purpose: WooCommerce 11.3 and 11.4 (free themes, block and classic checkout), PrestaShop 9.2, OpenCart 4.1 and 3.0 (default themes), in English and Greek. No real payment provider was used there, only imitations, cash on delivery and bank transfer.
>
> False alarms are the bugs we care about most: please [report them](https://github.com/nxdpro/journeyguard/issues/new/choose).

## Why uptime is not enough

Most outages that cost small businesses money are not "the server is down".

| What goes wrong | Uptime monitor | Journey&#8203;Guard |
|---|:---:|:---:|
| The server is down | ✅ | ✅ |
| A plugin update crashes **checkout**; the homepage still loads | – | ✅ |
| **Add to cart** stops working after a theme change | – | ✅ |
| A caching rule **empties the cart** on the way to checkout | – | ✅ |
| Expired gateway keys remove the **card payment**; only cash on delivery is left | – | ✅¹ |
| The **contact form** says "error sending your message" | – | ✅ |
| The form says "sent", but **the email never arrives** | – | ✅² |
| Screenshot and likely cause at the moment of failure | – | ✅ |
| Checks checkout without placing a real order | – | ✅ |

<sub>¹ On WooCommerce without any setting: you get a notice when a method disappears, or a failure alert if you name it in `expectPayments`. [PrestaShop](docs/presets.md#prestashop-beta) and [OpenCart](docs/presets.md#opencart-beta) need two options: the one that lets the check go past the form, and `expectPayments` with the name of the method. Not on Shopify. ² When you give JourneyGuard a mailbox to look in ([`inbox`](docs/presets.md#checking-that-the-message-really-arrives-inbox), beta).</sub>

In rows two to seven, an uptime monitor that watches the homepage still sees `200 OK`. JourneyGuard opens a real browser and goes through the journey step by step. Unlike Checkly, Datadog Synthetics or your own Playwright tests, there is no test code to write or maintain: presets find a buyable product through the shop's own data, such as the WooCommerce Store API or Shopify's `products.json`, so little breaks when the theme changes. It complements an uptime monitor such as [Uptime Kuma](https://github.com/louislam/uptime-kuma): point the uptime monitor at JourneyGuard's `/healthz` to watch JourneyGuard too.

## See it in action

```bash
docker run --rm -p 8080:8080 ghcr.io/nxdpro/journeyguard demo --host 0.0.0.0
```

It starts a small demo shop, Aegean Coffee Co., checks it while it is healthy, breaks its checkout, and serves the dashboard on http://localhost:8080: steps, history and evidence for each journey, with a **Run now** button. Add `--break` with `add-to-cart`, `payment`, `cart-session`, `contact`, `down` or `flaky-checkout` to try other failures. Modes such as `firewall`, `cookie-banner`, `login-required`, `free-order` and `contact-spam` look like a fault but are none, and raise no alarm; `journeyguard --help` lists every mode. The image is about 900 MB.

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/demo-mobile.svg">
    <img src="docs/assets/demo.svg" width="900" alt="Terminal: journeyguard demo checks a healthy shop, then catches a broken checkout with a plain-language diagnosis">
  </picture>
</p>

The same failure on the dashboard, with the screenshot taken at the moment of failure:

<p align="center">
  <picture>
    <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/dashboard-mobile-dark.png">
    <source media="(max-width: 600px)" srcset="docs/assets/dashboard-mobile.png">
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dashboard-dark.png">
    <img src="docs/assets/dashboard.png" width="900" alt="JourneyGuard dashboard: the WooCommerce checkout fails with a WordPress critical error, with the failed step, a plain-language diagnosis and a screenshot">
  </picture>
</p>

<details>
<summary>More screenshots: the client report</summary>
<br>

<p align="center">
  <img src="docs/assets/report.png" width="700" alt="Self-contained HTML report for a client: the failed checkout with its steps, likely cause and screenshot">
</p>

</details>

## Quick start

Any always-on machine with Docker (amd64 or arm64). 1 vCPU and 1–2 GB RAM check dozens of journeys. No database: results are JSON and PNG files.

**1. Guided setup.** A few questions in English, Greek or Spanish. It detects your platform and picks the journeys that fit, sets up alerts (for Telegram it finds your chat by itself and sends a test message), and writes `journeyguard.yml` and a private `.env` with a generated dashboard password.

```bash
mkdir journeyguard && cd journeyguard
docker run --rm -it --user "$(id -u):$(id -g)" -v "$PWD:/config" \
  ghcr.io/nxdpro/journeyguard init --config /config/journeyguard.yml
```

**2. Start it.**

```bash
curl -O https://raw.githubusercontent.com/nxdpro/journeyguard/main/docker-compose.yml
docker compose up -d
```

It now checks every 15 minutes, and sends the contact form once a day; `interval` changes that.

**3. Open the dashboard** at `http://your-server:8080`: any username, plus the password the setup printed (it is also in `.env`). Useful one-off commands:

```bash
# Send a test message to your alert channels
docker compose run --rm journeyguard test-alerts

# Run every check once (also sends the contact-form test message)
docker compose run --rm journeyguard run
```

After editing `journeyguard.yml` or `.env`, apply the change with `docker compose up -d --force-recreate`.

> [!IMPORTANT]
> If the dashboard is reachable from the internet, put it behind HTTPS ([Caddy example](docs/deployment.md#docker-compose-recommended)). Otherwise the password travels in clear text.

<details>
<summary>Without Docker (Node.js 22+)</summary>

```bash
git clone https://github.com/nxdpro/journeyguard && cd journeyguard
npm ci && npm run build && npm install -g .
# Chromium plus, on Linux, its system libraries (asks for sudo)
npx playwright install --with-deps chromium
journeyguard demo
```

Then `journeyguard init`, `journeyguard run` and `journeyguard start`.

</details>

<details>
<summary>All commands</summary>

| Command | What it does |
|---|---|
| <code>init&nbsp;[url]</code> | Guided setup: detects the platform, sets up alerts, writes `journeyguard.yml` and `.env` |
| `run` | Runs every journey once; exit code 1 on failure. `--due` runs only journeys whose interval has passed (for cron) |
| `start` | Runs on a schedule and serves the dashboard |
| `serve` | Serves the dashboard only |
| <code>check&nbsp;&lt;url&gt;</code> | Checks any site once, no setup |
| <code>detect&nbsp;&lt;url&gt;</code> | Shows what JourneyGuard detects on a site |
| `validate` | Checks the configuration file |
| `pause`, `resume` | Stops the automatic checks for a while, for example during a deployment (`--for 30m`), and starts them again |
| `test-alerts` | Sends a test message to the global alert channels; with `--site` or `--all` also to those of your sites |
| `demo` | Starts the built-in demo shop |

`journeyguard --help` lists every option.

</details>

Reverse proxy, systemd, cron, backups and troubleshooting: [docs/deployment.md](docs/deployment.md). To [run the same journeys in CI after every deploy](docs/deployment.md#ci-smoke-test-every-deploy), set `submit: false` on contact forms there, or every deploy sends a real message. To keep the checks quiet while you deploy, use [`journeyguard pause`](docs/deployment.md#pausing-the-checks-during-a-deployment): afterwards every journey is checked once, and a contact form sends one test message then.

## No server? Let GitHub run it

With a GitHub account, a few lines in `.github/workflows/journeyguard.yml` check your shop every day:

```yaml
name: Shop check
on:
  schedule:
    - cron: '17 5 * * *'   # every day at 05:17 UTC
  workflow_dispatch:        # adds a "Run workflow" button
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: nxdpro/journeyguard@v0.3.0
        with:
          url: https://your-shop.com
```

When a journey breaks or the site does not answer, the run fails and GitHub notifies you. The HTML report is attached to the run, unless the site did not answer at all. If a firewall or a CAPTCHA stops the check, the result is *not tested* and the run stays green, with a warning. It suits one or a few sites checked a few times a day. Each run starts from nothing, so it does not notice that one of several payment methods has disappeared, and it tells you again on every run while something is broken. For that, for checks every few minutes and for the dashboard, use a server. In a public repository other people can see the results and the report, so prefer a private one. Every option and what to expect: [docs/github-action.md](docs/github-action.md).

## What it checks

| Preset | What it checks |
|---|---|
| `website` | Homepage loads without an error page, scripts and styles load, the pages you list in `pages` open, SSL certificate is not about to expire |
| `woocommerce` | In-stock product → add to cart → cart keeps it → checkout opens → payment methods are offered, optionally the ones you name (order **not** placed). A shop that requires login before checkout is checked up to the login |
| `shopify`&nbsp;(beta) | Store is public → product → add to cart → checkout opens → payment section loads (order **not** placed) |
| `prestashop`&nbsp;(beta) | Product → add to cart → cart → checkout form opens (order **not** placed). Delivery and payment methods only with `createGuest: true`, which leaves a test guest in the shop on every run (once a day by default) |
| `opencart`&nbsp;(beta) | The same, for OpenCart 3.0 and 4. Delivery and payment methods only with `fillCheckout: true`, which types a test guest into the checkout |
| `contact-form` | Fills in the form like a visitor, sends it once a day and waits for the site's confirmation. Contact Form 7, WPForms, Gravity Forms, Elementor Forms, Fluent Forms, Ninja Forms, Divi and generic forms. With an `inbox` (beta) it also checks that the message arrives. `submit: false` checks it without sending |

Presets find products, cart, checkout and form fields on their own, so most sites need no selectors. They close cookie banners like a visitor, always choosing "necessary only", and report CAPTCHAs, recognised firewalls and anti-spam answers as *not tested* with a hint, never as outages.

On WooCommerce they recognise Greek and Cypriot payment providers (Viva, JCC, Everypay, Cardlink, Nexi / Alpha Bank, Piraeus Bank, Eurobank / Worldline, IRIS) as well as Stripe, PayPal, Revolut and Klarna. After a few checks JourneyGuard knows what your checkout offers, and tells you when one of the methods disappears; name the ones you cannot do without in `expectPayments`. Anything else, such as log-in, bookings or a newsletter, is a few lines of YAML with no code.

<details>
<summary>Example <code>journeyguard.yml</code></summary>

```yaml
settings:
  language: en          # en | el | es; an alert channel can have its own

alerts:
  - type: telegram
    botToken: ${TELEGRAM_BOT_TOKEN}
    chatId: ${TELEGRAM_CHAT_ID}

sites:
  - name: My Shop
    url: https://shop.example.com
    journeys:
      - preset: website
      - preset: woocommerce
        options:
          expectPayments: [Viva, Cash on delivery]   # failure alert if either one is missing
      - preset: contact-form
        options: { path: /contact/ }
      - name: Newsletter sign-up          # your own journey, no code needed
        steps:
          - goto: /
          - fill: { selector: '#newsletter-email', value: 'monitor@example.com' }
          - click: { text: Subscribe }
          - expectText: Thanks for subscribing
```

Check it with `journeyguard validate`.

</details>

Every option: [docs/presets.md](docs/presets.md). Settings, steps and selectors: [docs/configuration.md](docs/configuration.md). Ready-made configurations: [examples/](examples).

## When something breaks

- **An alert** on Telegram, Discord, Slack, email or any webhook when a journey breaks and when it recovers (with the downtime), to the people you choose for each site. While it stays broken you get a reminder once a day, and after the first week once a week; [quiet hours](docs/alerts.md#quiet-hours) can hold messages until the morning. Telegram, Discord and email include the screenshot. An alert no channel accepted is sent again on the next run.
- **A notice** when a payment method disappears from a WooCommerce checkout, or when a checkout that guests could use starts asking for a login.
- **The exact step** that failed, the steps never reached, and **evidence**: screenshot, page URL and HTTP status, browser console errors, failed network requests.
- **A likely cause** in plain English, Greek or Spanish, e.g. *"Customers lose their cart at checkout: cart and checkout pages are probably being cached."*
- **A self-contained HTML report** for a client (`--report report.html`), with your brand.
- **It watches itself**: one alert if JourneyGuard cannot run its checks (and `/healthz` answers 503), and one alert if a firewall, a CAPTCHA or a login before checkout keeps a journey *not tested* for a day (three intervals for journeys that run less often).

Channels, timing and the webhook payload: [docs/alerts.md](docs/alerts.md). On a phone, the email alert and the dashboard look like this:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/phones-dark.png">
    <img src="docs/assets/phones.png" width="560" alt="Two phones. Left: the e-mail alert for the failed checkout journey, with the failed step, the likely cause and a screenshot. Right: the dashboard on a phone, with the failed checkout and its likely cause.">
  </picture>
</p>

## Safe by design

- **Safe mode is on by default.** JourneyGuard refuses buttons such as *Place order*, *Pay now* or *Ολοκλήρωση παραγγελίας*, in any case and with or without accents. A guard inside the page also stops Enter in checkout fields and scripts that submit the order form, and order and payment requests are blocked on the network (WooCommerce, Shopify, OpenCart, PrestaShop, Magento, Stripe, PayPal). Shop presets stop once the payment step has loaded; on PrestaShop and OpenCart they stop at the checkout form, unless you let them go on.
- **It identifies itself.** Every request carries `JourneyGuard/<version>` in its user agent, and requests to your site carry `X-JourneyGuard: 1`, so you can spot it in logs and leave it out of analytics. To let it through a firewall, allow-list the server's IP address or a secret header of your own ([how](docs/firewalls.md)). Extra headers are never sent to the third-party scripts, images or payment providers on its pages; only a redirect of your site to another domain [takes them along](docs/firewalls.md).
- **It does not bypass CAPTCHAs or bot protection.** A challenged page is reported as *not tested*, not attacked.

> [!IMPORTANT]
> Monitor only sites you own or are authorised to test. Read [docs/safety.md](docs/safety.md).

## Known limitations

- **Email delivery is checked only when you give JourneyGuard a mailbox** ([`inbox`](docs/presets.md#checking-that-the-message-really-arrives-inbox), beta). Without one, the contact-form check confirms that the site says "sent". It was tested with Dovecot and GreenMail mail servers, not yet with Gmail; Microsoft 365 and Outlook.com mailboxes cannot be used.
- **The presets never log in to your shop.** One that requires login before checkout is checked up to the login; its checkout and payment methods are *not tested*.
- **CAPTCHAs and recognised bot challenges** (Cloudflare, Sucuri, Wordfence, Imunify360, rate limiting) are *not tested* until you allow-list the monitor. A plain "403 Forbidden" from a firewall it does not recognise counts as a failure, because real visitors may be refused too.
- **Payment methods are checked as offered, not paid with.** Without `expectPayments` the check only fails when no method is offered at all; on WooCommerce a method that disappears still sends a notice.
- **A WooCommerce shop that stops offering delivery raises a failure alert only if you name an address you deliver to** ([`deliverTo`](docs/presets.md#delivery)); without it the check is *not tested* or carries a note. In a checkout of several steps, the later steps are read from the page, not opened.
- **PrestaShop and OpenCart show payment methods only to a customer with a name and an address**, so by default they are *not tested* there ([PrestaShop](docs/presets.md#why-the-payment-stage-is-not-tested), [OpenCart](docs/presets.md#why-the-payment-stage-is-not-tested-1)). Both presets are beta: one-page checkout modules have not been tested, nor has PrestaShop before version 9.
- **Our test shops use free themes**, on WooCommerce too. Bought themes have not been tested there.
- **Shopify's checkout changes often**, so the `shopify` preset is beta.

## For agencies

- **Each client gets the alerts of their own site only, in their own language** (English, Greek or Spanish), and you get all of them ([how](docs/alerts.md#who-receives-what)).
- Every client site in one dashboard, each with its own journeys and schedule ([examples/agency.yml](examples/agency.yml)). The dashboard is for you: it has one password and shows all sites.
- [Quiet hours](docs/alerts.md#quiet-hours), if you set them, hold all messages until the morning, or all but new failures. A daily [reminder](docs/alerts.md#reminders-while-something-stays-broken), so that an open problem is not forgotten.
- [Maintenance windows](docs/configuration.md#maintenance) for planned work, and `journeyguard pause` around a deployment, so that your own work alarms no client.
- A white-label HTML report and dashboard: `report.brandName`, `report.brandUrl` and `report.poweredBy: false` under `settings`.
- A free health check for a prospect with `check --report`, with their permission ([how](docs/deployment.md#one-off-checks-and-reports)).

Want to offer monitoring under your own brand without running servers? Ask about our [Resellers & Partners programme](mailto:info@nxdpro.com?subject=JourneyGuard%20for%20agencies).

## Documentation

| Guide | What is inside |
|---|---|
| [Presets](docs/presets.md) | Every stage and option of `website`, `woocommerce`, `prestashop`, `opencart`, `shopify` and `contact-form` |
| [Configuration](docs/configuration.md) | Settings, sites, maintenance windows, custom journeys, steps, selectors, exit codes |
| [Alerts](docs/alerts.md) | Who receives what and when, languages, reminders, quiet hours, every channel, the webhook payload |
| [GitHub Action](docs/github-action.md) | Checks on a schedule without a server: a workflow to copy, every input, what to expect |
| [Deployment](docs/deployment.md) | Docker Compose, HTTPS, systemd, cron, CI, pausing during a deployment, backups, troubleshooting |
| [Firewalls](docs/firewalls.md) | Allow-listing for Cloudflare, Wordfence, Sucuri and Imunify360 |
| [Safety](docs/safety.md) | Safe mode, side effects, analytics, your data |
| [Changelog](CHANGELOG.md) · [Examples](examples) | What changed in each release, and ready-made configurations |

## FAQ

<details>
<summary><b>Will it place orders or send messages?</b></summary>
<br>

No orders or payments: the presets stop once the payment step has loaded, and safe mode blocks order buttons and order requests in your own journeys too. A monitored contact form sends one real test message a day, and one more after each `journeyguard pause` or when quiet hours held back a message about it; `check` (unless you add `--send-test-message`) and `submit: false` never send. On PrestaShop and OpenCart no customer details are typed unless you switch that on.

</details>

<details>
<summary><b>My site uses Cloudflare, Wordfence or another firewall.</b></summary>
<br>

A challenged journey is reported as *not tested* with a hint. Allow-list the server's IP address, or a secret header you set for the site ([step by step](docs/firewalls.md)). Do not allow-list the public `X-JourneyGuard` header on its own: anyone can send it.

</details>

<details>
<summary><b>Will it skew my analytics?</b></summary>
<br>

In Google Tag Manager, add a trigger exception for visits whose user agent contains `JourneyGuard`; in server-side analytics or CDN logs you can also filter on the `X-JourneyGuard` header. Cookie banners are always answered with "necessary only", so tracking that respects consent does not run.

</details>

<details>
<summary><b>Where does my data go? Is it GDPR-friendly?</b></summary>
<br>

It runs on your own server, stores screenshots of your own pages and sends data nowhere except the alert channels you configure. With the GitHub Action the check runs on GitHub's machines and the report is stored with the run, so use a private repository if others should not see it.

</details>

<details>
<summary><b>What do I need to run it?</b></summary>
<br>

For a one-off check, any computer with Docker. For monitoring, one always-on container (amd64 or arm64): 1 vCPU and 1–2 GB RAM handle dozens of journeys, because journeys run one at a time. Without a server, [let GitHub run it](#no-server-let-github-run-it), or [we can run it for you](#professional-help).

</details>

<details>
<summary><b>Which platforms are supported?</b></summary>
<br>

WooCommerce, PrestaShop (beta, 1.7 and newer), OpenCart (beta, 3.0 and 4), Shopify (beta) and any website or contact form. There is no Magento preset yet (under discussion); you can describe the journey in YAML.

</details>

## Roadmap

- **v0.3, More shops, alerts per client:** released, see the [changelog](CHANGELOG.md).
- **v0.4, Explain more:** optional AI diagnosis with your own key, visual change detection, performance budgets, a journey recorder.
- **v0.5, Teams and agencies:** multi-user dashboard, public status page, agency workspaces.

Full list and voting: [ROADMAP.md](ROADMAP.md). Platform requests are welcome.

## Contributing

Bug and false-alarm reports, presets for new platforms (Magento, Wix, Squarespace), diagnosis rules, translations and docs are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); `npm test` builds the project and runs every test, the end-to-end ones against the bundled demo shop and small imitations of PrestaShop and OpenCart. To try a change on a real shop, [`lab/`](lab) builds WooCommerce, PrestaShop and OpenCart on your own machine. The `shopify` preset has no end-to-end test yet, and help is welcome.

## Professional help

JourneyGuard is built and maintained by [NXDPRO Solutions](https://www.nxdpro.com/?utm_source=github&utm_medium=readme&utm_campaign=journeyguard), a web and e-commerce studio in Limassol, Cyprus, building websites, e-shops and custom business systems for clients in Cyprus and Greece since 2003.

**Don't want to run a server?** We can check your shop for free, or set up JourneyGuard and watch it for you. If it finds a problem you would rather not fix yourself, we can help with that too: [info@nxdpro.com](mailto:info@nxdpro.com?subject=Free%20e-shop%20check).

## License

[MIT](LICENSE) © NXDPRO Solutions
