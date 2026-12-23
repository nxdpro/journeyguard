# WooCommerce lab

A real WordPress + WooCommerce shop on your own machine, to find out what JourneyGuard says about it. The demo shop in
`src/demo/shop.ts` is a small imitation for fast tests; this is the real thing, with a real theme, real plugins, a real
database and a mail server. You can switch it between the forms real shops come in, break it in the ways real shops
break, and put it back in a few seconds.

The shop is an invented coffee roaster in Limassol: 11 products in euro, the block checkout, two imitation card gateways
(Viva.com and JCC, no money moves), cash on delivery and bank transfer, a Contact Form 7 form, English and Greek. The
containers never use the internet, nothing listens outside `127.0.0.1`, and mail stays in the lab's own mailbox.

You need Docker, bash and curl, about 3 GB of disk space, and internet access for the first run.

## Start, reset, stop

```bash
lab/woocommerce/up.sh       # the first run downloads and builds the shop (minutes), later runs start it (seconds)
lab/woocommerce/reset.sh    # back to the baseline in about 15 seconds, whatever happened to the shop
lab/woocommerce/down.sh     # removes the containers, the data and the network; downloads and images stay
```

| What | Where |
|---|---|
| Shop | http://127.0.0.1:8181/ |
| Admin | http://127.0.0.1:8181/wp-admin/ (`admin` / `lab-admin-pass`) |
| Customer account | `customer` / `lab-customer-pass` |
| Mailbox | `shop@lab.test` / `lab-secret`, IMAP on 3143, SMTP on 3025, or `mail.sh` |
| WP-CLI | `lab/woocommerce/wp.sh plugin list` |

`up.sh` saves a copy of the finished shop (the baseline) as its last step, and `reset.sh` builds the shop again from that
copy. To keep the lab for tomorrow without using memory: `docker stop jgwoo-wp jgwoo-db jgwoo-mail`, then `up.sh`.

If you change the files in `site/`, build the shop again with `up.sh --rebuild`: the baseline is made from them.

## Run JourneyGuard against it

```bash
npm run build
node dist/src/bin.js check http://127.0.0.1:8181
```

Or with a configuration file, which also sends the contact form:

```yaml
sites:
  - name: Lab Shop
    url: http://127.0.0.1:8181
    journeys:
      - preset: website
      - preset: woocommerce
      - preset: contact-form
        options:
          path: /contact/
```

```bash
node dist/src/bin.js run -c lab.yml --no-alerts
```

## Variants: the forms real shops come in

`variant.sh` switches one thing at a time. Every variant is a healthy shop, so JourneyGuard must not report an outage.

```bash
lab/woocommerce/variant.sh checkout=classic lang=el slugs=el
lab/woocommerce/variant.sh status
```

| Switch | Values (the first is the baseline) |
|---|---|
| `checkout` | `blocks`, `classic` (the older shortcodes) |
| `theme` | `storefront`, `block` (the block theme that ships with WordPress) |
| `lang` | `en`, `el` |
| `slugs` | `en`, `el` (`/kalathi/` and `/tameio/`) |
| `banner` | `none`, `cookie-notice`, `complianz` |
| `cache` | `off`, `on` (WP Super Cache) |
| `guest` | `on`, `off` (an account is required) |
| `shape` | `normal`, `only-variable`, `sold-individually`, `required-addon`, `prices-after-login`, `only-virtual`, `currency-switcher` |

`variant.sh help` explains each of them.

## Break modes: the ways real shops break

`break.sh` breaks the shop with a plugin, a setting, a file or the database, never with a made-up page. One fault at a
time; the variants stay as they are, so a fault can be tried on both checkouts.

```bash
lab/woocommerce/break.sh checkout-fatal
lab/woocommerce/break.sh heal            # undoes any fault completely; safe to repeat
```

| Where | Modes |
|---|---|
| A plugin crashes | `checkout-fatal`, `product-fatal`, `cart-fatal`, `add-to-cart-ajax` |
| Scripts and requests | `add-to-cart-js`, `rest-blocked`, `checkout-assets`, `cart-cached`, `session-lost`, `overlay` |
| Products and settings | `all-out-of-stock`, `no-price`, `checkout-page-deleted`, `checkout-wrong-page`, `no-gateway`, `card-gateway-gone`, `no-shipping`, `min-order`, `coming-soon`, `coming-soon-store` |
| The whole site | `maintenance`, `db-down`, `redirect-loop`, `redirect-loop-pages`, `permalinks-lost`, `wrong-site-url`, `slow`, `php-warnings` |
| The contact form | `contact-smtp`, `contact-rest`, `contact-page-gone` |

`break.sh help` says what each mode does. Not all of them are outages: with `php-warnings` and `slow` customers can still
buy, and with `min-order` they can buy with a larger cart. Before you call a result right or wrong, look at the shop in a
browser and try to buy something: orders in the lab cost nothing.

To add a mode, put a small plugin in `site/faults/` (its file name is the name of the mode) or a case in `site/break.php`
or `break.sh`, and describe it in the header of `break.sh`: the list of modes is read from there. Whatever it changes,
`break.sh heal` has to undo.

## Settings

Set them in the environment before the first `up.sh`; the lab remembers them until `down.sh`.

| Name | Default | |
|---|---|---|
| `JG_LAB_PORT` | `8181` | the shop |
| `JG_LAB_SMTP_PORT`, `JG_LAB_IMAP_PORT`, `JG_LAB_MAIL_API_PORT` | `3025`, `3143`, `8025` | the mail server |
| `JG_LAB_NAME` | `jgwoo` | beginning of all container and volume names; must start with `jgwoo` |
| `JG_LAB_WP_IMAGE` | `wordpress:latest` | |
| `JG_LAB_DB_IMAGE` | `mariadb:latest` | |
| `JG_LAB_MAIL_IMAGE` | `greenmail/standalone:latest` | |
| `JG_LAB_CACHE` | `~/.cache/journeyguard-lab` | downloaded plugins, theme and translations |
| `JG_LAB_ENV` | none | a file with any of these settings |

`up.sh` downloads the current version of every plugin, so a lab built next month may be a newer shop than yours. Tested
with WordPress 7.2, Storefront 4.6.2 and WooCommerce 11.3.2 and 11.4.1. To build an older shop, put its zip in the cache folder
under the plain name (`woocommerce.zip`) before the first `up.sh`: what is there is not downloaded again.

The images come from Docker Hub. Where Docker Hub cannot be reached, `sandbox.env` names the same images on a public
mirror: `JG_LAB_ENV=lab/woocommerce/sandbox.env lab/woocommerce/up.sh`.

A second lab next to the first needs its own name and ports, for example
`JG_LAB_NAME=jgwoo2 JG_LAB_PORT=8182 JG_LAB_SMTP_PORT=3125 JG_LAB_IMAP_PORT=3243 JG_LAB_MAIL_API_PORT=8125`. The name is not
remembered: give it to every script.

## Reading the mailbox like a mail program

```bash
lab/woocommerce/mail.sh            # list
lab/woocommerce/mail.sh show 1     # one message
curl --url 'imap://127.0.0.1:3143/INBOX' --user 'shop@lab.test:lab-secret' -X 'SEARCH ALL'
```

The mailbox lives in memory: `reset.sh` or a restart of the mail server empties it.
