# Configuration

JourneyGuard reads one YAML file, `journeyguard.yml` by default (override with `--config` or `JOURNEYGUARD_CONFIG`). Create a starter file with `journeyguard init https://your-site.com` and check it with `journeyguard validate`.

Commands are written as `journeyguard <command>`. With Docker Compose run `docker compose run --rm journeyguard <command>`; with a Node.js install from the repository run `npm install -g .` once in the clone, or call `node dist/src/bin.js <command>`. `journeyguard --help` lists every command and option.

Values can reference an environment variable: `${NAME}` or `${NAME:-default}`. Keep tokens and passwords out of the file this way. JourneyGuard reads the `.env` file next to `journeyguard.yml` (the one `init` writes) by itself; variables set in the real environment win. A value that is only a variable keeps its type, so `enabled: ${SHOP_CHECK:-false}` is a real `false` and `retries: ${RETRIES:-1}` a number.

A setting or a preset option that JourneyGuard does not know, such as `quitHours`, is ignored. `validate`, `run` and `start` print a warning about it, so look for lines that begin with `!`.

## `settings`

| Key | Default | Meaning |
|---|---|---|
| `interval` | `15m` | How often each journey runs. Units: `ms`, `s`, `m`, `h`, `d`. |
| `timeout` | `30s` | Maximum wait for each step. |
| `retries` | `1` | Re-runs a failed journey before reporting it. A journey that passes on retry is marked as a warning (*intermittent problem*). |
| `safeMode` | `true` | Refuses order/payment actions. Only an explicit `false` turns it off; an empty or unset `${VARIABLE}` keeps it on. See [safety](safety.md). |
| `language` | `en` | `en`, `el` or `es`: the report language. Stage names, diagnosis, dashboard, reports and alerts. An alert channel can have [its own](alerts.md#language-of-the-messages). |
| `remindEvery` | `24h` | How often the alert is repeated while a journey stays broken: hours or days, at least `1h`, or `off`. At most once a week after the first week. A site and a journey can have their own. See [reminders](alerts.md#reminders-while-something-stays-broken). |
| `quietHours` | – | Hours in which messages wait, e.g. `23:00-08:00`, or `{ from: "23:00", to: "08:00", failures: send }` to let new problems through. A site can have its own, or `off`. Needs `timezone`. See [quiet hours](alerts.md#quiet-hours). |
| `timezone` | – | The time zone of `quietHours`, of [`maintenance`](#maintenance) and of the times in messages, on the dashboard and in the report, as an IANA name: `Europe/Athens`, `Europe/Nicosia`, `Europe/Madrid`, `UTC`. Required when `quietHours` or `maintenance` is used. A site can have its own. |
| `dataDir` | `./journeyguard-data` | Where runs and screenshots are stored, relative to the config file. `JOURNEYGUARD_DATA_DIR` overrides it. |
| `keepRuns` | `200` | Runs kept per journey; older ones are deleted. |
| `headers` | `{ X-JourneyGuard: "1" }` | Extra headers on requests to the monitored site (never to third-party scripts, images or payment providers; a redirect of the site itself to another domain [takes them along](firewalls.md)). |
| `userAgentSuffix` | `JourneyGuard/<version> (+repo URL)` | Appended to a regular Chrome user agent. |
| `viewport` | `{ width: 1366, height: 900 }` | Browser window size. |
| `browser.headless` | `true` | Set `false` (or pass `--headed`) to watch the browser. |
| `browser.executablePath` | – | Use a system Chromium instead of Playwright's. `JOURNEYGUARD_CHROMIUM_PATH` also works. |
| `report.brandName` / `report.brandUrl` | – | Your brand on reports and the dashboard (agencies). |
| `report.poweredBy` | `true` | Show the small "Monitored with JourneyGuard" footer. |
| `dashboard.host` | `127.0.0.1` | Use `0.0.0.0` to expose it (Docker does this for you). |
| `dashboard.port` | `8080` | |
| `dashboard.password` | `JOURNEYGUARD_PASSWORD` | Enables HTTP basic auth (any username). Falls back to the `JOURNEYGUARD_PASSWORD` environment variable. On any address other than 127.0.0.1 it is required and must be at least 10 characters. |
| `dashboard.publicUrl` | – | Used to link alerts to the dashboard, for every channel. The dashboard shows all sites, so keep its password from clients. |

## `alerts`

A list of channels at the top level of the file: the global channels. See [alerts](alerts.md) for each type. Alerts fire when a journey **breaks** and when it **recovers**, with a reminder a day in between.

An `alerts` list can also stand under a site or under a journey, to tell more people about just that site or journey. An entry there is a full channel, or the `name` of a channel that is defined in another place in the file. See [who receives what](alerts.md#who-receives-what).

| Key | Where | Default | Meaning |
|---|---|---|---|
| `alerts` | top level | – | Global channels: the alerts of every site, and messages about JourneyGuard itself. |
| `alerts` | site, journey | – | Channels added for this site or journey. |
| `globalAlerts` | site | `true` | `false`: the alerts of this site do not go to the global channels. The site then needs its own `alerts`, or `alerts: []` to stay silent on purpose. |
| `name` | channel | – | How the channel is shown, and the name that other `alerts` lists can use for it. |
| `language` | channel | `settings.language` | `en`, `el` or `es`: the language of the messages to this channel. See [language of the messages](alerts.md#language-of-the-messages). |

## `sites`

```yaml
sites:
  - name: My Shop                     # shown everywhere; also used to build stable IDs
    url: https://shop.example.com     # relative step URLs resolve against this
    interval: 30m                     # optional: overrides settings.interval for this site
    headers:                          # optional: extra headers for this site only
      X-Monitor-Token: ${SHOP_MONITOR_TOKEN}   # sent to this site (and its www. variant), not to third-party scripts
    alerts: [Client A]                # optional: more channels for this site's alerts (names, or full channels)
    globalAlerts: true                # optional: false leaves the global channels out for this site
    remindEvery: 12h                  # optional: overrides settings.remindEvery for this site
    quietHours: off                   # optional: this site's own quiet hours, or off
    timezone: Europe/Nicosia          # optional: overrides settings.timezone for this site
    maintenance: [...]                # optional: hours in which this site is not checked (see below)
    journeys: [...]
```

## `maintenance`

Hours of planned work, such as a weekly backup or a move to another server. In a window the site is **not checked**: nothing is added to its history, nothing is sent, and no test message goes through its contact form. For work that is not planned ahead, such as a deployment, use [`journeyguard pause`](deployment.md#pausing-the-checks-during-a-deployment).

```yaml
settings:
  timezone: Europe/Athens             # required: the clock the windows are written in

maintenance:                          # top level: for every site
  - every: sunday
    from: "03:00"
    to: "05:00"
    name: Weekly backup               # optional: shown on the dashboard and in the log

sites:
  - name: My Shop
    url: https://shop.example.com
    maintenance:                      # for this site, in addition
      - from: 2027-01-20 22:00        # once: date and time
        to: 2027-01-21 02:00
        name: Server move
      - every: [tuesday, thursday]
        from: "23:30"
        to: "00:30"                   # crosses midnight: it ends on Wednesday and on Friday
    journeys: [...]
```

- **Every week:** `every` is a day in English (`sunday` or `sun`), a list of days, or `day` for every day. A window that crosses midnight belongs to the day it starts on. For a whole day write from `"00:00"` to `"24:00"`.
- **Time for checks has to remain.** Windows that together cover the whole week are refused. `validate` and `start` warn when they leave less than 56 hours a week (8 hours a day), and when a window across midnight is longer than 16 hours, because then `from` and `to` are probably the wrong way round.
- **Once:** `from` and `to` as `YYYY-MM-DD HH:MM`, at most 7 days apart. A window that is over can stay in the file; `journeyguard validate` marks it.
- The times are in the `timezone` of the site, or the one under `settings`. On the night the clocks go back, a time in the repeated hour comes twice: a window then lasts from the first time the clock shows its beginning until the last time it shows its end. Windows are set for everything or per site. To switch a journey off for longer, set `enabled: false` on it.

What happens around a window, or a pause:

- Nothing is sent when it begins or ends. The dashboard shows it, and `start` writes a line to its log.
- After a **window**, only what became due during it is checked, as soon as it ends; the rest is checked at its normal time. A contact form that is tested once a week stays a weekly test, also with a window every night.
- After a **pause** made with `journeyguard pause`, every journey of the site is checked once right away, whatever its interval, when you `resume` or when the time runs out: somebody has just deployed and wants to know. Then it goes on with its normal interval. A contact form that submits therefore sends one test message after each such pause, and a `prestashop` journey with `createGuest: true` leaves one test guest.
- If the work left the shop broken, the first check afterwards sends the alert.
- A site that was already broken before it gets no second alert. If the work repaired it, you get "working again" from the first check after it.
- A check that was running when it began does not count, and is repeated afterwards. For a contact form, that can mean a second test message; for a `prestashop` journey with `createGuest: true`, a second test guest.
- A check you start by hand (`journeyguard run`, or **Run now** on the dashboard) still runs, because "does the checkout work now?" deserves a real answer. Its result is saved and nothing is sent. It does not replace the check after a pause. After a window, the journey is checked again if there was something to tell, and that check tells it, also when a later check by hand was stopped (by a firewall, for example) and could not see it.

## Journeys

A journey is either a **preset** or your own list of steps.

```yaml
journeys:
  - preset: woocommerce              # see presets.md for options
    options: { productUrl: /product/test-item/ }
    interval: 10m                    # optional per-journey interval
    alerts: [Shop manager]           # optional: more channels for this journey only
    remindEvery: 6h                  # optional: reminders for this journey (or off)
  - preset: contact-form
    enabled: false                   # temporarily switch a journey off
  - preset: contact-form
    options: { path: /contact-us/ }
    inbox:                           # optional, contact-form only: look for the test message in a mailbox
      host: imap.example.com
      user: forms-test@example.com
      password: ${JG_INBOX_PASSWORD} # must be a variable
  - name: Newsletter sign-up         # custom journeys need a name
    steps:                           # each step becomes its own stage on the dashboard
      - goto: /
      - fill: { selector: '#newsletter-email', value: monitor@example.com }
      - click: { text: Subscribe }
      - expectText: Thanks for subscribing
  - name: Customer login
    stages:                          # or group steps into named stages
      - name: Sign in
        steps:
          - goto: /my-account/
          - fill: { selector: '#username', value: '${SHOP_TEST_USER}' }
          - fill: { selector: '#password', value: '${SHOP_TEST_PASSWORD}' }
          - click: 'button[name=login]'
      - name: Orders page
        steps:
          - click: { text: Orders }
          - expectVisible: .woocommerce-orders-table, .woocommerce-info
```

### Inbox verification (`inbox`)

Beta: tested against Dovecot and GreenMail mail servers, not yet against Gmail or other providers.

Only on a `contact-form` journey. After the form was sent, JourneyGuard signs in to this mailbox over IMAP and looks for its own test message, so the *Email delivered* stage becomes a real result. Without the block nothing changes. A pass proves delivery to this mailbox only, so it should be the mailbox where enquiries arrive or one at the same mail provider. Setup, outcomes and safety rules are in [presets.md](presets.md#checking-that-the-message-really-arrives-inbox).

| Key | Default | |
|---|---|---|
| `host` | – | IMAP server name |
| `port` | `993` (`143` with `tls: false`) | |
| `user` | – | |
| `password` | – | Must be written as one variable, e.g. `${JG_INBOX_PASSWORD}`. A password written into the file, or a variable with a default (`${VAR:-secret}`), is refused by `journeyguard validate` |
| `folder` | `INBOX` | |
| `tls` | `true` | `false` only for `localhost` and private test servers (a warning is printed) |
| `wait` | `3m` | Between `1s` and `15m` |
| `delete` | `true` | Delete the test message after it was found |

A journey with an `inbox` must not set `retries` above `0`: a retry would send the form a second time. The `email` option of the preset must not be the checked mailbox itself: the form's automatic reply to the visitor would arrive there. Sign-in is by user name and password (or app password); OAuth is not supported, so a mailbox that only offers OAuth sign-in cannot be used: Microsoft 365 and Outlook.com mailboxes are of that kind (see the provider notes in [presets.md](presets.md#checking-that-the-message-really-arrives-inbox)).

### Journey identity

History and alert state are stored per journey under a stable id: the journey's `name`, or for presets without a name the preset plus its `path`, `productUrl` or `productHandle` (e.g. `contact-form-contact`). Disabling or reordering journeys never changes another journey's id. If two journeys would end up with the same id, JourneyGuard asks you to give one of them a `name`.

## Steps

Every step has exactly one action. Optional on every step: `name` (label in reports), `timeout` (e.g. `10s`), `optional: true` (a failure becomes a warning).

Selectors are [Playwright selectors](https://playwright.dev/docs/other-locators): CSS, `text=...`, `role=button[name="Buy"]`, etc. Wherever a selector is accepted you may give a **list of alternatives**. JourneyGuard uses the first visible element on the page that matches any of them (page order, not list order), so list alternatives for the same element, for example the classic and the block-theme version of a button. This keeps journeys working across theme changes.

| Step | Example | Passes when |
|---|---|---|
| `goto` | `goto: /checkout/` | The page loads with HTTP status < 400 |
| `click` | `click: '#buy'` · `click: { text: Add to cart }` | The element is visible and clicked (safe mode applies) |
| `fill` | `fill: { selector: '#email', value: a@b.c }` | The field is visible and filled |
| `select` | `select: { selector: '#size', value: M }` | The option is selected |
| `check` | `check: '#terms'` | The checkbox is ticked |
| `press` | `press: { selector: '#search', key: Enter }` | The key is pressed |
| `expectVisible` | `expectVisible: [.cart_item, .wc-block-cart-item]` | The element becomes visible |
| `expectHidden` | `expectHidden: .loading` | The element disappears |
| `expectText` | `expectText: Order summary` · `expectText: { selector: h1, text: Cart }` | The text appears |
| `expectNoText` | `expectNoText: Internal Server Error` | The text is **not** on the page |
| `expectUrl` | `expectUrl: /thank-you` · `expectUrl: /\/order\/\d+/` | The URL contains the text or matches the `/regex/` |
| `waitFor` | `waitFor: '#map'` · `waitFor: 2000` | The element appears, or the time passes |
| `screenshot` | `screenshot: cart` | Saves an extra screenshot as evidence |

## Exit codes

`journeyguard run` and `journeyguard check` exit with `0` when every journey was checked and none failed (warnings and *not tested* stages count as checked), `1` when at least one journey failed, and `2` when the configuration is invalid or a journey could not be checked at all (for example Chromium is missing), so they fit CI pipelines and cron jobs. `run --due` only runs journeys whose `interval` has passed since their last run, which is what a cron job wants. It leaves out sites that are paused; if there is nothing else to check, it exits with `0`. `journeyguard pause` and `journeyguard resume` exit with `0`, or with `2` when nothing was changed because the command or the configuration has a mistake.
