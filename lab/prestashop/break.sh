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
#   product-crash    a module crashes on every product page (HTTP 500)
#   product-gone     every product page answers HTTP 404
#   product-blank    every product page is white (HTTP 200)
#   product-text     every product page is one sentence about a missing PHP extension (HTTP 200)
#   product-home     every product address leads to the homepage
#   product-dies     the PHP process dies on every product page, so the server closes the connection
#   all-home         every address leads to the homepage
#   no-rewrite       .htaccess is lost, as after a move to another server (breaks a shop with urls=friendly)
#   products-off     every product is switched off, as by a stock sync gone wrong
#   scripts          PrestaShop's own script is gone: "Add to cart" does nothing useful
#   add-crash        adding to the cart answers HTTP 500
#   add-refused      the shop refuses to add the product, with HTTP 200
#   cart-lost        the product is added, but the cart page does not know the customer any more
#   checkout-lost    the same on the checkout
#   checkout-crash   the checkout answers HTTP 500
#   checkout-cut     the checkout (or the login page in its place) stops in the middle of the page
#   checkout-short   the checkout stops after its email field
#   checkout-empty   the checkout (or the login page in its place) is finished, but has no form
#   no-payment       no payment module is active
#   no-carrier       no delivery is possible
#   database         the database is down
#   down             the web server is down
# Not faults of the shop, but things a monitor meets:
#   one-dies         one product page dies like that, the others open
#   one-hangs        one product page never answers, the others open
#   one-forbidden    one product page answers HTTP 403, the others open
#   prices-hidden    only logged-in customers see prices and can buy
#   members-only     only logged-in customers see the categories, and nothing is in the root category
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
  if in_shop test -f /var/www/html/.htaccess.jg-off; then in_shop mv /var/www/html/.htaccess.jg-off /var/www/html/.htaccess; fi
  if [ -n "$(echo "SHOW TABLES LIKE 'jg_lab_switched_off'" | sql)" ]; then
    sql <<'SQL'
UPDATE ps_product p JOIN jg_lab_switched_off o ON o.id_product = p.id_product SET p.active = 1;
UPDATE ps_product_shop p JOIN jg_lab_switched_off o ON o.id_product = p.id_product SET p.active = 1;
DROP TABLE jg_lab_switched_off;
SQL
  fi
  if [ -n "$(echo "SHOW TABLES LIKE 'jg_lab_category_group'" | sql)" ]; then
    sql <<'SQL'
INSERT IGNORE INTO ps_category_group SELECT * FROM jg_lab_category_group;
INSERT IGNORE INTO ps_category_product SELECT * FROM jg_lab_category_product;
DROP TABLE jg_lab_category_group, jg_lab_category_product;
SQL
  fi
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
  no-rewrite) in_shop mv /var/www/html/.htaccess /var/www/html/.htaccess.jg-off ;;
  products-off)
    sql <<'SQL'
CREATE TABLE jg_lab_switched_off AS SELECT id_product FROM ps_product_shop WHERE active = 1;
UPDATE ps_product SET active = 0;
UPDATE ps_product_shop SET active = 0;
SQL
    ;;
  scripts) in_shop mv "$SCRIPT" "$SCRIPT.off" ;;
  no-payment) for module in $PAYMENTS; do console prestashop:module disable "$module" >/dev/null; done ;;
  no-carrier) echo "UPDATE ps_carrier SET active = 0" | sql ;;
  prices-hidden) echo "UPDATE ps_group SET show_prices = 0 WHERE id_group = 1" | sql ;;
  members-only)
    # Groups 1 and 2 are visitors and guests, category 2 is "Home".
    sql <<'SQL'
CREATE TABLE jg_lab_category_group AS SELECT * FROM ps_category_group;
CREATE TABLE jg_lab_category_product AS SELECT * FROM ps_category_product WHERE id_category = 2;
DELETE FROM ps_category_group WHERE id_group IN (1, 2) AND id_category > 2;
DELETE FROM ps_category_product WHERE id_category = 2;
SQL
    ;;
  minimum) echo "UPDATE ps_configuration SET value = '100' WHERE name = 'PS_PURCHASE_MINIMUM'" | sql ;;
  database) docker stop -t 2 "$DB" >/dev/null ;;
  down) docker stop -t 2 "$SHOP" >/dev/null ;;
  *) page_fault "$1" ;;
esac
case "$1" in products-off | no-carrier | prices-hidden | members-only | minimum) clear_shop_cache ;; esac
say "Broken on purpose: $1 (repair with break.sh heal)"
