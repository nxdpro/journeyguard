#!/usr/bin/env bash
# Breaks the lab shop the way real shops break, one fault at a time, and repairs it again.
#
#   break.sh FAULT      switch a fault on (an earlier one is repaired first)
#   break.sh heal       repair the shop; theme, language and the other variants stay as they are
#   break.sh list       the names of all faults, one per line
#
# Faults:
#   maintenance      the shop is in maintenance mode (HTTP 503)
#   catalog          catalog mode: nobody can buy
#   stock            every product is sold out
#   scripts          PrestaShop's own script is gone: "Add to cart" does nothing useful
#   add-crash        adding to the cart answers HTTP 500
#   add-refused      the shop refuses to add the product, with HTTP 200
#   cart-lost        the product is added, but the cart page does not know the customer any more
#   checkout-lost    the same on the checkout
#   checkout-crash   the checkout answers HTTP 500
#   checkout-cut     the checkout (or the login page in its place) stops in the middle of the page
#   checkout-empty   the checkout (or the login page in its place) is finished, but has no form
#   no-payment       no payment module is active
#   no-carrier       no delivery is possible
#   database         the database is down
#   down             the web server is down
# Not faults of the shop, but things a monitor meets:
#   prices-hidden    only logged-in customers see prices and can buy
#   minimum          orders below 100 euro are not accepted
#   firewall         a firewall challenges every visitor
#   password         the web server asks for a password
set -euo pipefail

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }
names() { usage | awk '/^  [a-z-]+   / && $1 != "break.sh" { print $1 }'; }
case "${1:-help}" in
  help | -h | --help)
    usage
    exit 0
    ;;
  list)
    names
    exit 0
    ;;
esac
[ "$1" = heal ] || names | grep -qx -- "$1" || {
  echo "unknown fault '$1' (run: break.sh help)" >&2
  exit 1
}

# shellcheck source=lab/prestashop/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

INI=/usr/local/etc/php/conf.d/zz-jg-break.ini
SCRIPT=/var/www/html/themes/core.js
PAYMENTS="ps_wirepayment ps_checkpayment ps_cashondelivery"

in_shop() { docker exec "$SHOP" "$@" </dev/null; }

# page_fault NAME: the pages themselves fail (site/break.php runs before each of them).
page_fault() {
  in_shop mkdir -p /opt/jg-lab
  docker cp -q "$LAB_DIR/site/break.php" "$SHOP:/opt/jg-lab/break.php"
  in_shop sh -c "echo $1 > /opt/jg-lab/fault; echo 'auto_prepend_file=/opt/jg-lab/break.php' > $INI; apache2ctl -k graceful" >/dev/null 2>&1
  sleep 1
}

clear_shop_cache() { site_tool clear >/dev/null; }

heal() {
  [ "$(state "$DB")" = running ] || docker start "$DB" >/dev/null
  wait_for "the database" 60 db_ready
  [ "$(state "$SHOP")" = running ] || docker start "$SHOP" >/dev/null
  wait_for "the web server" 120 web_ready
  in_shop sh -c "if [ -f $INI ]; then rm -f $INI /opt/jg-lab/fault; apache2ctl -k graceful; fi; if [ -f $SCRIPT.off ]; then mv $SCRIPT.off $SCRIPT; fi" >/dev/null 2>&1
  local current
  current="$(site_tool status)"
  for wanted in maintenance=off catalog=off stock=in; do
    printf '%s\n' "$current" | grep -qx "$wanted" || site_tool set "${wanted%%=*}" "${wanted#*=}" >/dev/null
  done
  if [ -n "$(echo "SELECT 1 FROM ps_module m LEFT JOIN ps_module_shop s ON s.id_module = m.id_module WHERE m.name IN ('ps_wirepayment','ps_checkpayment','ps_cashondelivery') AND s.id_module IS NULL LIMIT 1" | sql)" ]; then
    for module in $PAYMENTS; do console prestashop:module enable "$module" >/dev/null; done
  fi
  sql <<'SQL'
UPDATE ps_carrier SET active = 1 WHERE deleted = 0 AND name IN ('Click and collect', 'My carrier');
UPDATE ps_group SET show_prices = 1;
UPDATE ps_stock_available s JOIN ps_product p ON p.id_product = s.id_product SET s.out_of_stock = 1 WHERE p.is_virtual = 1 AND s.id_product_attribute = 0;
UPDATE ps_configuration SET value = '0' WHERE name = 'PS_PURCHASE_MINIMUM';
SQL
  clear_shop_cache
}

# Not require_lab: a fault may have stopped the containers.
docker inspect "$SHOP" "$DB" >/dev/null 2>&1 || die "there is no lab: run up.sh first"
heal
[ "$1" != heal ] || {
  say "Checking the shop"
  check_shop || die "the shop is not healthy (reset.sh restores the baseline)"
  clean_visits
  say "Repaired"
  exit 0
}

case "$1" in
  maintenance | catalog) site_tool set "$1" on >/dev/null ;;
  stock)
    # The demo downloads may be ordered without stock: for this fault nothing may.
    site_tool set stock out >/dev/null
    echo "UPDATE ps_stock_available SET out_of_stock = 0 WHERE out_of_stock = 1" | sql
    ;;
  scripts) in_shop mv "$SCRIPT" "$SCRIPT.off" ;;
  no-payment) for module in $PAYMENTS; do console prestashop:module disable "$module" >/dev/null; done ;;
  no-carrier) echo "UPDATE ps_carrier SET active = 0" | sql ;;
  prices-hidden) echo "UPDATE ps_group SET show_prices = 0 WHERE id_group = 1" | sql ;;
  minimum) echo "UPDATE ps_configuration SET value = '100' WHERE name = 'PS_PURCHASE_MINIMUM'" | sql ;;
  database) docker stop -t 2 "$DB" >/dev/null ;;
  down) docker stop -t 2 "$SHOP" >/dev/null ;;
  *) page_fault "$1" ;;
esac
case "$1" in no-carrier | prices-hidden | minimum) clear_shop_cache ;; esac
say "Broken on purpose: $1 (repair with break.sh heal)"
