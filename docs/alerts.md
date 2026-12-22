# Alerts

JourneyGuard sends an alert when a journey **breaks** (passing → failing) and when it **recovers** (failing → passing, including how long it was down). Repeated failures do not re-alert, and warnings (slow pages, intermittent failures) do not alert: they appear on the dashboard and in reports, and a "working again" message says so when one is left, for example when the test message of a contact form landed in spam. A stage with a warning ran and did not fail, so for alerts it counts as passed. With `retries: 1` (the default) a single network blip never wakes anyone up (contact forms are never retried, so a check never sends two messages).

- If no channel accepted an alert (for example Telegram was briefly down), it is sent again on the next run, so an outage is never silently missed.
- If a firewall or bot-protection challenge appears, see [Allow-listing JourneyGuard](firewalls.md) for Cloudflare, Wordfence, Sucuri and Imunify360 guidance.
- When the monitor itself fails (the browser crashed, the server ran out of memory) no outage alert is sent; the dashboard shows a *Monitor* warning. After 3 checks in a row cannot run, you get a single "JourneyGuard cannot run checks" alert, and a "checking again" alert once it works. This needs the long-running `journeyguard start` (Docker, systemd); with cron, watch the exit code instead (2 = could not check).
- A journey that stays *not tested* (a firewall, CAPTCHA or banner stops every check) never alerts on each run, but after a day (or three intervals, whichever is longer) you get one "could not be tested for a while" reminder with the reason, once for each such stretch of checks. A shop that requires login before checkout is told once that its checks stop at the login (see [below](#shops-that-require-login-before-checkout)); if a firewall or CAPTCHA later stops its checks before they reach the login, that is a stretch of its own and gets this reminder too. So a journey never stays *not tested* for longer than that without you having been told. The reminder never closes or changes a failure alert.
- Which message is sent when is one short table: see [What you are sent, and when](#what-you-are-sent-and-when).
- Every alert goes to every channel listed; alerts per site are planned for v0.3. An optional `name:` labels a channel in logs and in `test-alerts`.
- `journeyguard run --no-alerts` ignores the `alerts` section completely, so CI runs do not need the alert secrets.

Test every configured channel with:

```bash
journeyguard test-alerts
```

## What you are sent, and when

A check of a journey ends in one of three ways: it **passed** (every stage it can test passed), it **failed** at a stage, or a stage **could not be tested** (the shop asks for a login, a firewall or a CAPTCHA stood in the way, the mailbox of a contact form could not be read). From a failure alert that was delivered until the message that closes it, the alert is *open*.

A stage that ran and did not fail **passed**, also when it carries a warning such as a slow page. Wherever this page says "passed", a stage with a warning is included: a slow homepage never keeps an alert open and never holds back the message that closes it.

| The check | You are sent |
|---|---|
| failed, and no alert is open | The failure alert. It is now open. |
| failed, and an alert is open | Nothing: it is the same outage, also when the fault has moved to another stage. JourneyGuard remembers the furthest stage that failed; that is the one it must see working. |
| passed, and an alert is open | "Working again", once. The alert is closed. |
| could not be tested, an alert is open, and the stage that failed passed in this check | "Working again", once: the fault was seen fixed, although a later stage could not be tested. |
| stopped at the checkout login, an alert is open, everything before the checkout passed, and the shop is known to require login or no check has ever seen a guest get through its checkout | "The checkout page loads again and asks customers to log in", once. The alert is closed. The message does not say "working again": JourneyGuard cannot test beyond the login, and it says so. |
| stopped at the checkout login of a shop where an earlier check got through the checkout as a guest | The login notice, once (see below). If an alert is open and its fault could not be seen fixed in this check, the notice closes it and says so. If the stage that failed is before the checkout and passed in this check, you get two messages in the same check: "working again", which closes the alert, and the notice without the closing sentence. |
| could not be tested for any other reason, and an alert is open | Nothing. The alert stays open, exactly as it was, until one of the rows above closes it. The "could not be tested for a while" reminder may still arrive. |
| passed the payment stage, and a payment method that JourneyGuard knows was missing in two such checks in a row | One notice (see [below](#when-a-payment-method-disappears)), next to whatever the rows above send. It opens no alert and closes none. |

What follows from the table:

- Every failure alert is closed by exactly one message: "working again", "the checkout page loads again and asks customers to log in", or the login notice. After that, the next failure is a new alert.
- A failure is never announced twice without a closing message in between. While an alert is open nothing more is sent about failures, also when another stage or the whole site fails in the meantime.
- "Working again" is never sent while the stage that failed has not been seen working. A check that got past the homepage and was stopped by a firewall before the payment says nothing about a payment that was broken. The shop that requires login gets its own closing message, which says only what was seen: the checkout page loads and asks for a login, and what lies behind it was not tested.
- A message that no channel accepted is sent by the next check that still calls for it.
- To a webhook, "the checkout page loads again and asks customers to log in" is a `recovery` event, like "working again": it is the event that closes the `failure`.

### When a payment method disappears

On a WooCommerce shop, a payment method that was there in at least 3 checks and is then missing in 2 checks in a row is told once: "«Credit card» is no longer offered at checkout". The notice says when it was last offered, in how many checks, and what is offered now. Then it gives the two possible reasons side by side: you made this change yourself, and there is nothing to do; or you did not, and the settings of the payment provider should be looked at now.

- It is not a failure alert. The other methods are still offered, so the journey stays *passed*.
- Several methods that go together are one notice. After it, they are not mentioned again for 30 days, also if they come and go, and nothing is sent when they come back. A method that was offered again for 7 days without a gap counts as repaired: if it disappears after that, you get a new notice.
- The dashboard and the report show a note for 7 days, also when no alert channel is configured.
- To get a failure alert whenever a method is missing, name it in `expectPayments`. To switch the notice off, set `paymentMemory: false`. Both are options of the preset: see [Presets](presets.md#when-a-payment-method-disappears), also for what is compared and what is not.

### Shops that require login before checkout

JourneyGuard visits as a guest and never logs in, so on such a WooCommerce shop every check stops at the login (see [Presets](presets.md)). That is *not tested*, never a failure.

- **No check has ever got through the checkout as a guest** (the shop has asked for a login since its first check). No alert and no notice: JourneyGuard takes it for a shop that requires login. After a day you get one reminder. It says what was checked (the website, the products and the cart), that the checkout form and the payment methods cannot be tested behind the login, and that a shop which does *not* require login should open its checkout page and look at it. It is sent once for as long as the shop requires login, not again after an outage and its end.
- **An earlier check got through the checkout as a guest, and now the checkout asks for a login.** You get one notice in that same check. It first says what was seen: the checkout page now shows a login requirement in place of the checkout form. Then it gives the two possible reasons side by side: you switched guest checkout off yourself, and nothing is wrong; or you did not, and the checkout page may be broken and should be looked at now. If a failure alert was open and its fault can no longer be seen, the notice adds that the earlier problem can no longer be confirmed as fixed. The notice closes that alert: no "working again" follows for it. A day later the reminder described above follows, once.
- From then on JourneyGuard knows the shop as one that requires login. Only a check that gets through the checkout as a guest changes that. A checkout page that fails does not: for this shop, the page that failed is the login page.
- **The checkout page of such a shop breaks** (an error page, a page that is cut off): you get a failure alert. When the page loads again and shows its login prompt, with everything before the checkout working, you get "the checkout page loads again and asks customers to log in. JourneyGuard cannot test beyond the login." It is not called "working again", because nobody looked behind the login. The next time the page breaks you are alerted again.
- **The checkout has only ever failed, and then shows a login** (for example JourneyGuard was installed while the login page was broken): no guest was ever seen to buy, so this is handled like the case above. The alert is closed by "the checkout page loads again and asks customers to log in", there is no notice, and the shop is known as one that requires login from then on.
- A fault in the website, the products or the cart is alerted and its repair reported with "working again", as on any other shop.
- **A firewall or CAPTCHA stops the checks before they reach the login.** Then not even the website, the products and the cart are checked. After a day (or three intervals, whichever is longer) you get the ordinary "could not be tested for a while" reminder with the reason, once for that stretch, whether or not you already have the login reminder. When a check reaches the login again the stretch is over; if the checks are stopped again later, you are told again.

### After an upgrade from 0.1.1, or after you change `language`

- JourneyGuard 0.1.1 did not write down which stage had failed. An alert that was open when you upgraded is closed by a check that passes in full, or by the login of a shop that requires login. A check that was stopped half way never closes it, and a stage that fails later is not taken for the one that was alerted.
- A journey whose last check under 0.1.1 passed, with or without a warning, counts as one where a guest got through the checkout. If it stops at a login after the upgrade, you get the login notice.
- Stage names are stored in the report language. When you change `language`, JourneyGuard does not compare the old names with the new ones: it forgets which stage had failed, whether the shop is known to require login, and whether a guest got through the checkout, and learns them again from the next checks. An open alert stays open and is closed as described for 0.1.1 above.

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

## Webhook

POSTs JSON to any URL, for n8n, Make, Zapier, PagerDuty bridges or your own systems:

```json
{
  "event": "failure",
  "title": "❌ My Shop: Shop checkout (WooCommerce) journey failed",
  "site": { "id": "my-shop", "name": "My Shop", "url": "https://shop.example.com" },
  "journey": { "id": "woocommerce", "name": "Shop checkout (WooCommerce)" },
  "status": "failed",
  "failedStage": "Checkout",
  "stages": [{ "name": "Website", "status": "passed" }, { "name": "Checkout", "status": "failed", "error": "HTTP 500 on …" }],
  "hints": [{ "id": "wp-critical", "severity": "critical", "title": "PHP/WordPress fatal error", "detail": "…" }],
  "link": "https://monitor.example.com/#my-shop%2Fwoocommerce"
}
```

```yaml
- type: webhook
  url: https://hooks.example.com/journeyguard
```

`event` is `failure`, `recovery` ("working again", or the checkout page of a shop that requires login loading again and asking for the login), `test`, `untested` (a journey has been *not tested* for a day, or three intervals if that is longer), `login-started` (a checkout that a guest got through before now asks customers to log in first), `payment-change` (a payment method is no longer offered at checkout; `status` is that of the check, normally `passed`), `monitor` (JourneyGuard itself cannot run checks) or `monitor-recovered`. Webhooks are not signed: put a secret in the URL (`url: https://hooks.example.com/journeyguard?token=${WEBHOOK_TOKEN}`) and check it on the receiving side.

Set `language: el` for Greek or `language: es` for Spanish alerts, and `dashboard.publicUrl` to include a link to the dashboard.
