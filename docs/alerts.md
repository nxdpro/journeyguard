# Alerts

JourneyGuard sends an alert when a journey **breaks** (passing → failing) and when it **recovers** (failing → passing, including how long it was down). While it stays broken you get [a reminder a day](#reminders-while-something-stays-broken), not an alert for every failed check. Warnings (slow pages, intermittent failures) do not alert: they appear on the dashboard and in reports, and a "working again" message says so when one is left, for example when the test message of a contact form landed in spam. A stage with a warning ran and did not fail, so for alerts it counts as passed. With `retries: 1` (the default) a single network blip never wakes anyone up (contact forms are never retried, so a check never sends two messages).

- If no channel accepted an alert (for example Telegram was briefly down), it is sent again on the next run, so an outage is never silently missed. When one of several channels refused it, see [When a channel refuses a message](#when-a-channel-refuses-a-message).
- If a firewall or bot-protection challenge appears, see [Allow-listing JourneyGuard](firewalls.md) for Cloudflare, Wordfence, Sucuri and Imunify360 guidance.
- When the monitor itself fails (the browser crashed, the server ran out of memory) no outage alert is sent; the dashboard shows a *Monitor* warning. After 3 checks in a row cannot run, you get a single "JourneyGuard cannot run checks" alert, and a "checking again" alert once it works. This needs the long-running `journeyguard start` (Docker, systemd); with cron, watch the exit code instead (2 = could not check).
- A journey that stays *not tested* (a firewall, CAPTCHA or banner stops every check) never alerts on each run, but after a day (or three intervals, whichever is longer) you get one "could not be tested for a while" reminder with the reason, once for each such stretch of checks. A shop that requires login before checkout is told once that its checks stop at the login (see [below](#shops-that-require-login-before-checkout)); if a firewall or CAPTCHA later stops its checks before they reach the login, that is a stretch of its own and gets this reminder too. A PrestaShop shop that shows its prices only to logged-in customers gets the reminder in words of its own: it cannot be checked without a login. So a journey never stays *not tested* for longer than that without you having been told. The reminder never closes or changes a failure alert.
- Nobody has to be woken up: see [Quiet hours](#quiet-hours).
- Which message is sent when is one short table: see [What you are sent, and when](#what-you-are-sent-and-when).
- Alerts can go to different people for each site and each journey: see [Who receives what](#who-receives-what). Each of them can read the messages in their own language: see [Language of the messages](#language-of-the-messages).
- `journeyguard run --no-alerts` ignores every `alerts` list in the file, also those of sites and journeys, so CI runs do not need the alert secrets.

Test the channels with:

```bash
journeyguard test-alerts                     # the global channels
journeyguard test-alerts --site "Client A"   # every channel that this site's alerts reach
journeyguard test-alerts --all               # every channel in use, once
```

Without an option, `test-alerts` does not write to the channels of your sites, because those may belong to clients; it lists the ones it left out. A test message names a site, and a channel gets the name of a site that sends to it. The one exception is a global channel that no site uses: it gets the name of the first site in the file.

## Who receives what

The `alerts:` list at the top level of the file holds the **global** channels. They receive the alerts of every site. A site can have an `alerts:` list of its own, and so can a journey:

```yaml
alerts:                               # global: every site
  - type: discord
    name: Agency Discord
    webhookUrl: ${DISCORD_WEBHOOK_URL}

sites:
  - name: Client A shop
    url: https://client-a.example
    alerts:                           # this site: Client A hears about it too
      - type: email
        name: Client A
        smtp: ${SMTP_URL}
        from: monitor@your-agency.example
        to: [owner@client-a.example]
    journeys:
      - preset: website
      - preset: woocommerce
        alerts:                       # this journey: the shop manager too
          - type: telegram
            name: Shop manager
            botToken: ${TELEGRAM_BOT_TOKEN}
            chatId: ${SHOP_MANAGER_CHAT_ID}

  - name: Client A blog
    url: https://blog.client-a.example
    alerts: [Client A]                # a channel defined anywhere in the file, by its name
    globalAlerts: false               # this site: Client A only, not the agency
    journeys:
      - preset: website
```

- Every message about a journey goes to the journey's own channels, those of its site and the global ones. Client A never hears about the sites of Client B.
- `globalAlerts: false` on a site leaves the global channels out for that site. A journey can only add channels.
- An entry is either a full channel with `type:`, or the `name` of a channel that is defined in another place in the file (capital letters make no difference). A name must mean one channel: two different channels with the same name are refused. When one destination is defined more than once under the same name, for example in two languages, the name stands for the first definition in the file, normally the global one.
- The same destination gets each message once, also when it is listed at several levels. For email the destination is the mail server, the sender and the whole list of recipients together: an address that is in two email channels which differ in any of these gets the message from both.
- To keep a site silent on purpose, write both `globalAlerts: false` and `alerts: []`. `journeyguard validate` and the dashboard then say that its alerts are switched off.
- Messages about JourneyGuard itself ("JourneyGuard cannot run checks") go to the global channels only: they are about your server, and a client cannot repair it. Without a global channel nobody gets them, and `validate`, `start` and `test-alerts` warn about that.

`journeyguard validate` prints, for every site, where its alerts go. A complete example is in [`examples/agency.yml`](../examples/agency.yml).

### Language of the messages

Messages are in English, Greek or Spanish. Without anything else they are in the report language, `settings.language`. A channel can have its own:

```yaml
settings:
  language: el                        # the dashboard, the reports, and channels without a language

alerts:
  - type: discord
    name: Agency Discord              # Greek
    webhookUrl: ${DISCORD_WEBHOOK_URL}

sites:
  - name: Client B
    url: https://client-b.example
    alerts:
      - type: email
        name: Client B
        language: en                  # this client reads English
        smtp: ${SMTP_URL}
        from: monitor@your-agency.example
        to: [owner@client-b.example]
    journeys:
      - preset: woocommerce
```

- The language belongs to the reader, so it is set on the channel, at any level, and not on a site: the agency and the client read about the same site. `language: en`, `el` or `es`; leave it out, or empty, for the report language. Any other value gets a warning, and the channel the report language.
- What JourneyGuard says is in that language: the title, the names of the journeys and stages of the presets, the likely cause, the times, and also reminders, "working again", notices and test messages.
- What others wrote stays as it is: the names you gave to sites, journeys and stages, the names of the payment methods, and any text quoted from the website. A name that is exactly one of JourneyGuard's own, such as "Checkout", is translated. A few texts are in English for every reader: the stage names of a journey written with plain `steps` ("Open /", "Click #buy"; write it with [`stages`](configuration.md#journeys) to give them names of your own), technical details about JourneyGuard itself, and any error for which there is no translation.
- The dashboard, the reports, the log and the history stay in the report language. Changing the language of a channel changes nothing else: an open alert stays open and is not sent again.
- A destination that is listed at several levels gets each message once, in the language of the most specific entry: journey, then site, then global.
- `journeyguard validate` shows the language of a channel in brackets when it is not the report language: `Alerts go to: Client B (en), Agency Discord`. When a journey lists a channel of its site again in another language, `validate` still shows that of the site; the messages follow the rule above. `journeyguard test-alerts` writes to every channel in its own language.

### When a channel refuses a message

Every channel is tried twice, and a webhook has 30 seconds to answer each request, so that one that hangs does not hold up the checks of the other sites for long. (An alert with a screenshot to Discord can take two requests per try: when the picture is not accepted, the text is sent without it.) When at least one of the journey's channels accepted the message, it counts as delivered and is not repeated. The log names the channel that refused, and the dashboard shows it at the journey ("The last alert did not reach: Client A") until a later message about that journey reaches all its channels. The note is not in the reports you download, because those may go to a client.

A channel is shown by its `name:`. Without one you see its type and, where that is no secret, its destination, such as `email owner@client-a.example`, `telegram 4242` or `webhook hooks.example.com`. Tokens, passwords and full webhook addresses are never shown.

## What you are sent, and when

A check of a journey ends in one of three ways: it **passed** (every stage it can test passed), it **failed** at a stage, or a stage **could not be tested** (the shop asks for a login, a firewall or a CAPTCHA stood in the way, the mailbox of a contact form could not be read). From a failure alert that was delivered until the message that closes it, the alert is *open*.

A stage that ran and did not fail **passed**, also when it carries a warning such as a slow page. Wherever this page says "passed", a stage with a warning is included: a slow homepage never keeps an alert open and never holds back the message that closes it.

| The check | You are sent |
|---|---|
| failed, and no alert is open | The failure alert. It is now open. |
| failed, and an alert is open | Nothing, except for the next three rows: it is the same outage, also when the fault has moved to another stage. JourneyGuard remembers the furthest stage that failed; that is the one it must see working. |
| failed, an alert is open, and the last message about this outage is a day old (`remindEvery`; a week once the outage has lasted a week) | [A reminder](#reminders-while-something-stays-broken). The alert stays open. |
| failed, an alert is open, and it failed at an earlier stage than any you were told about in this outage | ["It got worse"](#when-an-outage-gets-worse), once per stage and outage, in place of a reminder. The alert stays open, and the time to the next reminder starts again. |
| failed, an alert is open, and its "working again" still waits for the end of [quiet hours](#quiet-hours) | A new failure alert: the journey was seen working in between, so this is a new outage. It also names the earlier one, for which no "working again" follows. It waits like every other message; with `failures: send` it comes at once. |
| passed, and an alert is open | "Working again", once. The alert is closed. |
| could not be tested, an alert is open, and the stage that failed passed in this check | "Working again", once: the fault was seen fixed, although a later stage could not be tested. |
| stopped at the checkout login, an alert is open, everything before the checkout passed, and the shop is known to require login or no check has ever seen a guest get through its checkout | "The cart or the checkout page loads again and asks customers to log in", once. The alert is closed. The message does not say "working again": JourneyGuard cannot test beyond the login, and it says so. |
| stopped at the checkout login of a shop where an earlier check got through the checkout as a guest | The login notice, once (see below). If an alert is open and its fault could not be seen fixed in this check, the notice closes it and says so. If the stage that failed is before the checkout and passed in this check, you get two messages in the same check: "working again", which closes the alert, and the notice without the closing sentence. |
| could not be tested for any other reason, and an alert is open | Nothing. The alert stays open, exactly as it was, until one of the rows above closes it. The "could not be tested for a while" reminder may still arrive. |
| saw the journey working after [quiet hours](#quiet-hours), which had held the alert of an outage that is over by now | One message about it: *“Shop checkout” did not work from 02:00 to 03:10, during your quiet hours. It works now.* It opens nothing and closes nothing. |
| passed the payment stage, and a payment method that JourneyGuard knows was missing in two such checks in a row | One notice (see [below](#when-a-payment-method-disappears)), next to whatever the rows above send. It opens no alert and closes none. |

Every message in this table goes to [the journey's channels](#who-receives-what), and "sent" means that at least one of them accepted it. Quiet hours hold every message in this table until they are over.

What follows from the table:

- Every failure alert is closed by exactly one message (in quiet hours, the alert about a second outage in the same night can take its place): "working again", "the cart or the checkout page loads again and asks customers to log in", or the login notice. After that, the next failure is a new alert.
- Apart from that case, a failure is never announced as new twice without a closing message in between. While an alert is open, what follows about the same outage is a reminder or "it got worse", and says so.
- "Working again" is never sent while the stage that failed has not been seen working. A check that got past the homepage and was stopped by a firewall before the payment says nothing about a payment that was broken. The shop that requires login gets its own closing message, which says only what was seen: the checkout page loads and asks for a login, and what lies behind it was not tested.
- A message that none of the journey's channels accepted is sent by the next check that still calls for it.
- To a webhook, "the cart or the checkout page loads again and asks customers to log in" is a `recovery` event, like "working again": it is the event that closes the `failure`.

### Reminders while something stays broken

One alert is easy to miss between two customers. While a journey stays broken, JourneyGuard reminds you once a day, for as long as its checks keep failing. After the first week it reminds you once a week, so that a fault you have decided to live with does not fill the channel.

```yaml
settings:
  remindEvery: 24h        # the default; "off" for one alert per outage
sites:
  - name: My Shop
    url: https://shop.example.com
    remindEvery: 12h      # optional, for this site
    journeys:
      - preset: contact-form
        remindEvery: off  # optional, for this journey
```

- A reminder is only sent right after a check that failed again, so it never repeats old news. It says how long the journey has been broken and shows the fault that this check saw, with a new screenshot.
- `remindEvery` takes hours or days (`6h`, `2d`), at least `1h`. There is at most one reminder per check: a journey that runs once a day reminds you once a day at most.
- Reminders stop when the alert is closed. A check that is *not tested* does not remind: it proves nothing about the fault.
- `remindEvery: off` switches off the reminders only. You are still told when an outage gets worse.

### When an outage gets worse

You know that the payment is broken, and now the product pages do not open either. That is worth a second message: "Now also failing: Products. Reported earlier: Payment.", with the likely cause and a screenshot. It is sent when a check fails at an earlier stage than any you were told about in this outage, once per stage.

There is no message for the way back. When the products open again and the payment is still broken, the next reminder names the payment. The alert is closed only when the furthest stage that failed is seen working.

### Quiet hours

```yaml
settings:
  timezone: Europe/Athens
  quietHours: 23:00-08:00

  # The long form: a new problem is sent at night too, to every channel of the site, a client's as well.
  # quietHours: { from: "23:00", to: "08:00", failures: send }

sites:
  - name: Hotel booking site
    url: https://hotel.example.com
    quietHours: off       # this site alerts at any hour
```

The checks go on as usual. Only the messages wait:

- **Still broken when quiet hours end:** you get the failure alert then, and it says since when the journey has not been working.
- **Broken and repaired in the meantime:** you get one message afterwards: *“Shop checkout” did not work from 02:00 to 03:10, during your quiet hours. It works now.* Several outages in one night are one message, with the first start, the last end and how many there were. The times are those of the checks that saw it, in your time zone. If the journey is broken again before that message could be sent, you get the failure alert only, and it also names the earlier outage.
- **Alerted in the evening, repaired at night:** "working again" comes when quiet hours end, with the time the outage really lasted. If it broke again in the same night and is still broken, you get a new failure alert in its place, which names both outages. If it was repaired once more, one "working again" closes both; its downtime runs from the first failure to the last repair.
- Reminders, "it got worse", the login notice, the notice about a payment method and the "not tested" reminder wait as well, and are sent only if they are still true.

When a message was held, the journey is checked once more as soon as quiet hours end, whatever its interval, and that check decides what you are sent. For a contact form this means one more test message on such a day, for a `prestashop` journey with `createGuest: true` one more test guest. If that check cannot test the journey (a firewall stands in the way), it can say neither that the fault is still there nor that it is gone, and the next check that can will tell you. If that check cannot run at all (the browser does not start), it is tried again: with `run --due` at the next call, with `start` after ten minutes and then after growing pauses.

- While a message waits, `run`, the log of `start` and the dashboard say so, and until when.
- With `failures: send` two messages do not wait: the alert about a new problem and "it got worse". The rest does. A shop that was repaired at night and then breaks again is a new problem: you are alerted again, at once.
- `timezone` is required, because the clock of a server is often on UTC and a wrong guess would silence the wrong hours. A site can have its own `timezone` and its own `quietHours`.
- Quiet hours can cross midnight and cover up to 16 hours. They are set for everything or per site, not per journey or channel.
- **To be woken yourself while the client sleeps,** list the shop twice, under two names: once with your channel and `failures: send`, once with the client's channel, `globalAlerts: false` and the ordinary quiet hours. Everything is then checked twice, so leave a contact form that submits out of one of the two. Keep the old name for your own entry: history and an open alert stay with the name. For a deployment, [pause both](deployment.md#pausing-the-checks-during-a-deployment).
- A message never waits through a second night: if a journey only runs at night (a cron job at 03:00), a message held in the first night is sent in the second. If the second night cannot tell or cannot send it (a firewall stops the check, the channel is down), it is sent by the first check after that which can, at any hour.
- Messages about JourneyGuard itself follow the quiet hours under `settings`; with `failures: send`, "JourneyGuard cannot run checks" is sent at once. `test-alerts` always sends.

### Maintenance windows and pauses

During a [maintenance window](configuration.md#maintenance), or after [`journeyguard pause`](deployment.md#pausing-the-checks-during-a-deployment), a site is not checked, so none of the messages above is sent, and nothing is sent when it begins or ends. After a pause every journey of the site is checked once right away; after a window only what became due during it. The state of the alerts waits as it is: an outage you know about stays open and is not reported again afterwards, and the first check after the pause tells what changed. The downtime in "working again" includes the pause, because nobody could see the repair before that check. When quiet hours end inside a pause, the check that was due then follows after the pause.

### When a payment method disappears

On a WooCommerce shop, a payment method that was there in at least 3 checks and is then missing in 2 checks in a row is told once: *“Credit card” is no longer offered at checkout*. The notice says when it was last offered, in how many checks, and what is offered now. Then it gives the two possible reasons side by side: you made this change yourself, and there is nothing to do; or you did not, and the settings of the payment provider should be looked at now.

- It is not a failure alert. The other methods are still offered, so the journey stays *passed*.
- Several methods that go together are one notice. After it, they are not mentioned again for 30 days, also if they come and go, and nothing is sent when they come back. A method that was offered again for 7 days without a gap counts as repaired: if it disappears after that, you get a new notice.
- The dashboard and the report show a note for 7 days, also when no alert channel is configured.
- To get a failure alert whenever a method is missing, name it in `expectPayments`. To switch the notice off, set `paymentMemory: false`. Both are options of the preset: see [Presets](presets.md#when-a-payment-method-disappears), also for what is compared and what is not.
- The other shop presets have no such memory. On PrestaShop and OpenCart, `expectPayments` works once you let the check go on to the payment step (`createGuest: true` or `fillCheckout: true`).

### Shops that require login before checkout

JourneyGuard visits as a guest and never logs in, so on such a WooCommerce or OpenCart shop, or a PrestaShop shop with the one-page checkout, every check stops at the login (see [Presets](presets.md)). That is *not tested*, never a failure.

- **No check has ever got through the checkout as a guest** (the shop has asked for a login since its first check). No alert and no notice: JourneyGuard takes it for a shop that requires login. After a day you get one reminder. It says what was checked (the website, the products and adding to the cart), that the checkout form and the payment methods were not, and that a shop which does *not* require login should open its cart and its checkout and look at them. It is sent once for as long as the shop requires login, not again after an outage and its end.
- **An earlier check got through the checkout as a guest, and now the cart or the checkout asks for a login.** You get one notice in that same check. It first says what was seen: the cart or the checkout page now asks a guest to log in. Then it gives the two possible reasons side by side: you closed that page to guests yourself, in the settings of the shop or with a plugin, and nothing is wrong; or you did not, and it may be broken and should be looked at now. If a failure alert was open and its fault can no longer be seen, the notice adds that the earlier problem can no longer be confirmed as fixed. The notice closes that alert: no "working again" follows for it. A day later the reminder described above follows, once.
- From then on JourneyGuard knows the shop as one that requires login. Only a check that gets through the checkout as a guest changes that. A checkout page that fails does not: for this shop, the page that failed is the login page.
- **The checkout page of such a shop breaks** (an error page, a page that is cut off): you get a failure alert. When the page loads again and shows its login prompt, with everything before the checkout working, you get "the cart or the checkout page loads again and asks customers to log in. JourneyGuard cannot test beyond the login." It is not called "working again", because nobody looked behind the login. The next time the page breaks you are alerted again.
- **The checkout has only ever failed, and then shows a login** (for example JourneyGuard was installed while the login page was broken): no guest was ever seen to buy, so this is handled like the case above. The alert is closed by "the cart or the checkout page loads again and asks customers to log in", there is no notice, and the shop is known as one that requires login from then on.
- A fault in the website, the products or the cart is alerted and its repair reported with "working again", as on any other shop.
- **A firewall or CAPTCHA stops the checks before they reach the login.** Then not even the website, the products and the cart are checked. After a day (or three intervals, whichever is longer) you get the ordinary "could not be tested for a while" reminder with the reason, once for that stretch, whether or not you already have the login reminder. When a check reaches the login again the stretch is over; if the checks are stopped again later, you are told again.

### After an upgrade, or after you change `settings.language`

- An alert that was open when you upgraded from 0.2.0 or older gets no burst of reminders: the first one comes a day after the first check of the new version, or a week after it if the outage is that old already. That check also becomes the comparison for "it got worse", because older versions did not write down which stage you were told about. After a change of `settings.language` that comparison starts again too.
- JourneyGuard 0.1.1 did not write down which stage had failed. An alert that was open when you upgraded is closed by a check that passes in full, or by the login of a shop that requires login. A check that was stopped half way never closes it, and a stage that fails later is not taken for the one that was alerted.
- A journey whose last check under 0.1.1 passed, with or without a warning, counts as one where a guest got through the checkout. If it stops at a login after the upgrade, you get the login notice.
- Stage names are stored in the report language. When you change `settings.language`, JourneyGuard does not compare the old names with the new ones: it forgets which stage had failed, whether the shop is known to require login, and whether a guest got through the checkout, and learns them again from the next checks. An open alert stays open and is closed as described for 0.1.1 above.

## Telegram

The guided setup does this for you: run `journeyguard init`, choose Telegram, paste the bot token and send any message to the bot; it finds the chat, sends a test message and saves both values in `.env`.

By hand:

1. Talk to [@BotFather](https://t.me/BotFather), create a bot, copy the token.
2. Send any message to your bot (or add it to a group), then open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `chat.id`.

```yaml
- type: telegram
  botToken: ${TELEGRAM_BOT_TOKEN}
  chatId: ${TELEGRAM_CHAT_ID}
```

The failure screenshot is sent as a photo after the message.

## Discord

Channel settings → Integrations → Webhooks → New webhook → copy URL.

```yaml
- type: discord
  webhookUrl: ${DISCORD_WEBHOOK_URL}
```

The failure screenshot is attached to the message.

## Slack

Create an [incoming webhook](https://api.slack.com/messaging/webhooks).

```yaml
- type: slack
  webhookUrl: ${SLACK_WEBHOOK_URL}
```

## Email

Any SMTP server. The screenshot is embedded in the email.

```yaml
- type: email
  smtp: ${SMTP_URL}            # smtp://user:pass@smtp.example.com:587  or  smtps://...:465
  from: "JourneyGuard <monitor@example.com>"
  to: [owner@example.com, developer@example.com]
```

A recipient that comes from a variable has to be set, or the file does not load. One that may be missing is written with an empty default: `to: [owner@example.com, "${SECOND_RECIPIENT:-}"]`.

Write each address alone or as `Name <address>`, in a list as above or with a comma between two of them. An entry that is not one address as it is written, such as two addresses without a comma (also on two lines without a dash) or words after an address, still gets its message at every address in it. `journeyguard validate`, `run` and `start` name the entry in a warning and say how to write it.

## Webhook

POSTs JSON to any URL, for n8n, Make, Zapier, PagerDuty bridges or your own systems:

```json
{
  "event": "failure",
  "title": "❌ My Shop: Shop checkout (WooCommerce) journey failed",
  "text": "❌ My Shop: Shop checkout (WooCommerce) journey failed\nhttps://shop.example.com\n\n…",
  "site": { "id": "my-shop", "name": "My Shop", "url": "https://shop.example.com" },
  "journey": { "id": "woocommerce", "name": "Shop checkout (WooCommerce)" },
  "status": "failed",
  "failedStage": "Checkout",
  "stages": [{ "name": "Website", "status": "passed" }, { "name": "Checkout", "status": "failed", "error": "HTTP 500 on …" }],
  "hints": [{ "id": "wp-critical", "severity": "critical", "title": "PHP/WordPress fatal error", "detail": "…" }],
  "link": "https://monitor.example.com/#my-shop%2Fwoocommerce",
  "startedAt": "2027-01-20T09:15:00.000Z",
  "runId": "…"
}
```

```yaml
- type: webhook
  url: https://hooks.example.com/journeyguard
```

`event` is `failure`, `recovery` ("working again", or the cart or the checkout page of a shop that requires login loading again and asking for the login), `test`, `untested` (a journey has been *not tested* for a day, or three intervals if that is longer), `login-started` (a guest got through the checkout before, and now the cart or the checkout page asks for a login), `payment-change` (a payment method is no longer offered at checkout; `status` is that of the check, normally `passed`), `reminder` (an outage that you were alerted to goes on), `worse` (it now fails at an earlier stage), `monitor` (JourneyGuard itself cannot run checks) or `monitor-recovered`.

A `recovery` with `"quietOutage": true` is about an outage whose alert was held by [quiet hours](#quiet-hours) and that was over before the alert could be sent: no `failure` came before it, so there is nothing to close. The field is absent from every other message. With quiet hours, a second `failure` can arrive before any `recovery`: it is about a new outage in the same night, and the one `recovery` that follows closes both.

The names of the journey and its stages, `failedStage`, `title`, `text` and the texts of the hints are in the [language of the channel](#language-of-the-messages). The ids, `event`, `status` and the `id` of a hint are the same in every language: build automations on those, or give the webhook its own `language` so that its names stay the same when you change `settings.language`.

`stages[].error` is always in English. `stages[].reason` can be in either: why a stage was not reached is in the language of the channel, while warnings and the reasons of a firewall or a login are in English. To show something to a client, use `title` and `text`.

Webhooks are not signed: put a secret in the URL (`url: https://hooks.example.com/journeyguard?token=${WEBHOOK_TOKEN}`) and check it on the receiving side.

Set `dashboard.publicUrl` under `settings` to include a link to the dashboard in the alerts. The link goes to every channel, also to those of clients. The dashboard has one password and shows all sites: do not give that password to a client, or leave `publicUrl` out.
