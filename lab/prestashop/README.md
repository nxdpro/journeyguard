# PrestaShop lab

A real PrestaShop shop on your own machine, to develop and test the `prestashop` preset against. It has PrestaShop's
own demo products, three offline payment methods, two carriers and a customer account. Nothing in it is reachable from
outside your computer, and no order, payment or email ever leaves it.

You need Docker, `curl` and, for the first run only, `git`. The first run needs the internet and takes a few minutes;
after that the lab works offline.

```bash
lab/prestashop/up.sh        # build the lab, or start it again after a reboot
lab/prestashop/variant.sh   # switch theme, checkout, addresses, language... (prints the list)
lab/prestashop/break.sh     # break the shop on purpose, and repair it (prints the list)
lab/prestashop/reset.sh     # back to the state up.sh built, in about half a minute
lab/prestashop/down.sh      # remove everything
```

| What | Where |
|---|---|
| Shop | http://127.0.0.1:8281/ |
| Back office | http://127.0.0.1:8281/admin-lab/ with `admin@lab.test` / `lab-admin-pass` |
| Customer account | `customer@lab.test` / `lab-customer-pass` |
| Database | `lab/prestashop/console.sh sql 'SELECT ...'` |
| PrestaShop's console | `lab/prestashop/console.sh list prestashop` |

The passwords are public on purpose: the shop only listens on 127.0.0.1.

## What up.sh builds

- The current official PrestaShop image with MariaDB. The lab was written with PrestaShop 9.2.1.
- The theme `hummingbird` (what a new shop gets today), friendly URLs, English, prices in euro, Greece as the country.
- Guest checkout allowed, the checkout in steps, 300 pieces of every product in stock.
- Payment by bank wire, check and cash on delivery. Pick-up in the shop for free, delivery for 7 euro.
- Greek is installed but switched off. The menus, buttons and addresses are translated; the demo products are not.
- Emails are switched off. The modules that only talk to their maker's servers (marketplace, account, statistics,
  hosted payments) are disabled, and the container cannot look up any address on the internet.

## Variants

Real shops differ. `variant.sh` switches one thing at a time, visits the main pages and says whether each is what it
should be. The first value is what `up.sh` builds.

| Dimension | Values | What it changes |
|---|---|---|
| `theme` | `hummingbird`, `classic` | The two themes that ship with PrestaShop 9. Shops that came from 1.7 or 8 mostly run `classic` or a theme made from it. |
| `checkout` | `steps`, `onepage` | The checkout in four steps, or the one-page checkout that is new in 9.2. |
| `urls` | `friendly`, `plain` | `/cart` and `/order`, or `index.php?controller=cart` and `index.php?controller=order`. |
| `lang` | `en`, `el`, `both` | English, Greek (the cart is then at `/καλάθι`), or both (the Greek pages start with `/el/`). |
| `guest` | `on`, `off` | With `off`, customers must create an account or log in to buy. |
| `stock` | `in`, `out` | With `out`, nothing is left in stock. The three demo downloads can still be ordered, as PrestaShop sets them up; `break.sh stock` stops those too. |
| `catalog` | `off`, `on` | Catalog mode: no prices and no cart. Cart and checkout send visitors to the home page. |
| `maintenance` | `off`, `on` | The shop answers "We'll be back soon" with HTTP 503. |

```bash
lab/prestashop/variant.sh theme=classic urls=plain
lab/prestashop/variant.sh status
```

`theme=classic checkout=onepage` is worth a visit: PrestaShop allows it, but the checkout page then has no form at all,
while the server still answers HTTP 200. It is a real way for a shop to lose every order without noticing.

## Break it on purpose

`break.sh` makes the shop fail the way real shops do, one fault at a time, and repairs it again. The theme, the language
and the other variants stay as they are, so a fault can be tried in each of them.

```bash
lab/prestashop/break.sh help             # the list of faults
lab/prestashop/break.sh checkout-crash   # the checkout answers HTTP 500
node dist/src/bin.js check http://127.0.0.1:8281
lab/prestashop/break.sh heal
```

To break something else, use the back office or the console, for example:

```bash
lab/prestashop/console.sh prestashop:module disable ps_wirepayment      # a payment method disappears
lab/prestashop/console.sh sql 'UPDATE ps_carrier SET active = 0'        # no delivery is possible
```

`reset.sh` repairs all of it.

## Settings

Set these before the first `up.sh`; the lab remembers them until `down.sh`. They can also live in a file that
`JG_LAB_ENV` points to, one `NAME=value` per line.

| Variable | Default |
|---|---|
| `JG_LAB_PORT` | `8281` |
| `JG_LAB_SHOP_IMAGE` | `prestashop/prestashop:latest` |
| `JG_LAB_DB_IMAGE` | `mariadb:latest` |
| `JG_LAB_CACHE` | `~/.cache/journeyguard-lab` (the language packs) |
| `JG_LAB_NAME` | `jgpresta` (the prefix of the containers and volumes; set it on every command to run a second lab) |

`sandbox.env` holds the same images through Google's public mirror, for machines that cannot pull from Docker Hub:
`JG_LAB_ENV=lab/prestashop/sandbox.env lab/prestashop/up.sh`.

## If something goes wrong

- `docker logs jgpresta-shop` shows what the installer and the web server said.
- `up.sh` starts over by itself when an earlier run was interrupted. `up.sh --rebuild` starts over in any case.
- The lab does not touch any other container, volume or network on your machine.
