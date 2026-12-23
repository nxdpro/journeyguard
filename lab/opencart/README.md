# OpenCart lab

Two real OpenCart shops on your own machine, to develop and test the `opencart` preset against: the current OpenCart 4
and OpenCart 3, which many shops still run. The two versions have different pages, addresses and checkouts, so test
both. They have OpenCart's own demo products, two offline payment methods, two delivery methods and a customer account.
Nothing in them is reachable from outside your computer, and no order, payment or email ever leaves it.

You need Docker and `curl`. The first run downloads the two OpenCart releases from GitHub (about 55 MB) and takes about
half a minute once the images are there; after that the lab works offline.

```bash
lab/opencart/up.sh        # build the lab, or start it again after a reboot
lab/opencart/variant.sh   # switch addresses, language, guest checkout... (prints the list)
lab/opencart/break.sh     # break a shop the way real ones break, and repair it (prints the list)
lab/opencart/reset.sh     # back to the state up.sh built, in about 15 seconds
lab/opencart/down.sh      # remove everything
```

| What | OpenCart 4 | OpenCart 3 |
|---|---|---|
| Shop | http://127.0.0.1:8381/ | http://127.0.0.1:8382/ |
| Back office | http://127.0.0.1:8381/admin/ | http://127.0.0.1:8382/admin/ |
| Database | `lab/opencart/console.sh v4 sql 'SELECT ...'` | `lab/opencart/console.sh v3 sql 'SELECT ...'` |
| Error log | `lab/opencart/console.sh v4 log` | `lab/opencart/console.sh v3 log` |

Back office: `admin` / `lab-admin-pass`. Customer account in both shops: `customer@lab.test` / `lab-customer-pass`.
The passwords are public on purpose: the shops only listen on 127.0.0.1.

## What up.sh builds

- OpenCart 4.1.0.4 and 3.0.5.1, installed with OpenCart's own command line installer, on PHP 8.3 and MariaDB. The PHP
  comes from the official WordPress image, because it already has every extension OpenCart needs. WordPress itself is
  never started.
- The default theme, English, prices in euro, Greece as the country, guest checkout allowed.
- Payment by bank transfer and cash on delivery. Delivery for a flat 5 euro, or pick-up in the shop for free.
- 1000 pieces of every product, except product 49 (Samsung Galaxy Tab), which is always sold out.
- Greek is installed but switched off. OpenCart's own translation is only offered on its marketplace, so the lab brings
  a small one (`site/greek.php`): the pages between the home page and the checkout are Greek, product names are not.
- No mails. The containers cannot look up any address on the internet.

Useful products: 40 (iPhone, nothing to choose), 42 (Apple Cinema, every kind of required option), 30 (Canon, one
required option), 49 (sold out).

## Variants

`variant.sh` switches one thing at a time, visits the main pages and says whether each is what it should be. The first
value is what `up.sh` builds. Without `v3` or `v4` in front, both shops are switched.

| Dimension | Values | What it changes |
|---|---|---|
| `urls` | `plain`, `friendly` | `index.php?route=product/product&product_id=40`, or OpenCart's "SEO URLs". Cart and checkout keep `route=` either way. |
| `lang` | `en`, `el`, `both` | English, Greek, or both. |
| `guest` | `on`, `off` | With `off`, customers must create an account or log in to buy. |
| `stock` | `in`, `out` | With `out`, everything is sold out. OpenCart still lets visitors fill the cart, but not check out. |
| `payments` | `on`, `off` | With `off`, the checkout says that no payment method is available. |
| `maintenance` | `off`, `on` | Every page answers with HTTP 503. |

```bash
lab/opencart/variant.sh v3 urls=friendly lang=el
lab/opencart/variant.sh status
```

## Faults

`break.sh` breaks one shop at a time the way real shops break, for example:

```bash
lab/opencart/break.sh v4 checkout-crash
node dist/src/bin.js check http://127.0.0.1:8381/
lab/opencart/break.sh v4 heal
```

`break.sh help` explains all faults. OpenCart 4 and 3 fail differently: after a crash, version 4 sends the visitor to
an "Internal Server Error" page that answers HTTP 200, version 3 answers HTTP 500 with an empty page.

To break something else, use the back office or the database:

```bash
lab/opencart/console.sh v4 sql "UPDATE oc_setting SET value = 0 WHERE \`key\` = 'payment_cod_status'"
```

`reset.sh` repairs all of it.

## Good to know when you test

- Choosing a payment method already creates an order. It has the status 0, which the back office lists as "Missing
  Orders". `console.sh v4 sql 'SELECT order_id, order_status_id, email FROM oc_order'` shows whether a test went too far.
- The request that places the order for good is a GET request in both versions
  (`route=extension/opencart/payment/cod.confirm`, `route=extension/payment/cod/confirm`).

## Settings

Set these before the first `up.sh`; the lab remembers them until `down.sh`. They can also live in a file that
`JG_LAB_ENV` points to, one `NAME=value` per line.

| Variable | Default |
|---|---|
| `JG_LAB_PORT4`, `JG_LAB_PORT3` | `8381`, `8382` |
| `JG_LAB_OPENCART4`, `JG_LAB_OPENCART3` | `4.1.0.4`, `3.0.5.1` (any release on GitHub that PHP 8.3 can run) |
| `JG_LAB_PHP_IMAGE` | `wordpress:php8.3-apache` |
| `JG_LAB_DB_IMAGE` | `mariadb:latest` |
| `JG_LAB_CACHE` | `~/.cache/journeyguard-lab` (the OpenCart releases) |
| `JG_LAB_NAME` | `jgoc` (the prefix of the containers and volumes; set it on every command to run a second lab) |

`sandbox.env` holds the same images through Google's public mirror, for machines that cannot pull from Docker Hub:
`JG_LAB_ENV=lab/opencart/sandbox.env lab/opencart/up.sh`.

## If something goes wrong

- `docker logs jgoc-v4` and `docker logs jgoc-v3` show what the web servers said, `console.sh v4 log` what OpenCart said.
- `up.sh` starts over by itself when an earlier run was interrupted. `up.sh --rebuild` starts over in any case.
- The lab does not touch any other container, volume or network on your machine.
