#!/usr/bin/env bash
# Breaks a lab shop the way real shops break, one fault at a time, and repairs it again.
#
#   break.sh v4 FAULT   switch a fault on (an earlier one is repaired first)
#   break.sh v4 heal    repair the shop; addresses, language and guest checkout stay as they are
#   break.sh list       the names of all faults, one per line
#
# Faults:
#   maintenance      the shop is in maintenance mode (HTTP 503)
#   stock            every product is sold out, and ordering without stock is not allowed
#   home-crash       an extension crashes on the homepage
#   no-button        the product pages have no "Add to Cart" button
#   product-crash    an extension crashes on every product page
#   product-gone     every product page answers HTTP 404
#   product-blank    every product page is white (HTTP 200)
#   product-text     every product page is one sentence about a missing PHP extension (HTTP 200)
#   product-home     every product address leads to the homepage
#   product-dies     the PHP process dies on every product page, so the server closes the connection
#   product-empty    every product page has its header and footer, and nothing between them
#   pages-cut        every page behind the homepage stops before its content
#   all-home         every address leads to the homepage
#   old-address      config.php still has the address from before a move, which does not exist any more
#   no-rewrite       .htaccess is lost, as after a move to another server (breaks a shop with urls=friendly)
#   products-off     every product is switched off, as by a stock sync gone wrong
#   scripts          the shop's jQuery is gone: "Add to Cart" does nothing useful
#   add-crash        adding to the cart crashes
#   cart-lost        the product is added, but the cart page does not know the visitor any more
#   checkout-lost    the same on the checkout
#   checkout-500     the checkout answers HTTP 500
#   checkout-crash   an extension crashes on the checkout (OpenCart 4 then shows its error page with HTTP 200)
#   checkout-step    the part of the checkout with the form crashes
#   checkout-cut     the checkout stops in the middle of the page
#   checkout-short   the checkout stops after the email field (in OpenCart 3 the form it fetches does)
#   checkout-empty   the checkout page is finished, but has no form
#   no-payment       no payment method is enabled
#   no-delivery      no delivery method is enabled
#   table-gone       a table of the database is gone (oc_cart): OpenCart 3 then answers with a PHP warning only
#   read-only        the database may only be read, as when a hosting plan is full
#   database         the database is down (for both shops)
#   down             the web server is down
# Not faults of the shop, but things a monitor meets:
#   prices-hidden    prices show only after login, so guests cannot buy
#   login-wall       the checkout sends guests to the login page
#   landing          one product, no category, and a homepage the owner wrote (with urls=friendly it needs productUrl)
#   firewall         a firewall challenges every visitor
#   password         the web server asks for a password
set -euo pipefail

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }
names() { usage | awk '/^  [a-z0-9-]+   / && $1 != "break.sh" { print $1 }'; }
case "${1:-help}" in
  help | -h | --help)
    usage
    exit 0
    ;;
  list)
    names
    exit 0
    ;;
  v3 | v4) ;;
  *)
    echo "say which shop: v3 or v4 (run: break.sh help)" >&2
    exit 1
    ;;
esac
FAULT="${2:-}"
[ "$FAULT" = heal ] || grep -qx -- "$FAULT" <<<"$(names)" || {
  echo "unknown fault '$FAULT' (run: break.sh help)" >&2
  exit 1
}

# shellcheck source=lab/opencart/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
# shellcheck source=lab/opencart/check.sh
. "$LAB_DIR/check.sh"
SHOPS="$1"
SHOP="$(container "$1")"
# Where the special offers are.
OFFERS="$([ "$1" = v4 ] && echo oc_product_discount || echo oc_product_special)"
INI=/usr/local/etc/php/conf.d/zz-jg-break.ini

in_shop() { docker exec "$SHOP" "$@" </dev/null; }
# PHP keeps compiled files for a moment: a restart makes sure that the change is seen.
restart_php() {
  in_shop apache2ctl -k graceful >/dev/null 2>&1
  sleep 1
  wait_for "the web server of $SHOPS" 60 web_up "$SHOPS"
}

# page_fault: the pages themselves fail (site/break.php runs before each of them).
page_fault() {
  in_shop mkdir -p /opt/jg-lab
  docker cp -q "$LAB_DIR/site/break.php" "$SHOP:/opt/jg-lab/break.php"
  in_shop sh -c "echo $FAULT > /opt/jg-lab/fault; echo 'auto_prepend_file=/opt/jg-lab/break.php' > $INI"
  restart_php
}

# crash CONTROLLER METHOD [CODE]: that method of OpenCart throws an error, or runs the code instead.
crash() {
  local file="/var/www/html/catalog/controller/$1.php" code="${3:-throw new \\\\Exception('An extension crashed (break.sh)');}"
  in_shop cp -p "$file" "$file.jg-off"
  in_shop sed -i -E "s/(function $2\(\)[^{]*\{)/\1 $code/" "$file"
  in_shop grep -q 'break.sh' "$file" || die "could not change $file"
  restart_php
}

sql_setting() { # sql_setting KEY VALUE
  printf "UPDATE oc_setting SET value = '%s' WHERE store_id = 0 AND \`key\` = '%s';\n" "$2" "$1" | sql "$SHOPS"
}
delivery() { # delivery 0|1
  sql_setting shipping_flat_status "$1"
  sql_setting shipping_pickup_status "$1"
}
forget_cache() { in_shop sh -c 'rm -f /var/www/html/system/storage/cache/cache.*'; }

heal() {
  [ "$(state "$DB")" = running ] || docker start "$DB" >/dev/null
  wait_for "the database" 60 db_ready
  [ "$(state "$SHOP")" = running ] || docker start "$SHOP" >/dev/null
  wait_for "the web server of $SHOPS" 60 web_up "$SHOPS"
  if [ -n "$(echo "SHOW TABLES LIKE 'jg_lab_cart'" | sql "$SHOPS")" ]; then echo 'RENAME TABLE jg_lab_cart TO oc_cart;' | sql "$SHOPS"; fi
  # The changed files first: everything else needs a shop that runs.
  if in_shop test -f /var/www/html/config.php.jg-off; then
    in_shop mv /var/www/html/config.php.jg-off /var/www/html/config.php
    echo "DROP USER IF EXISTS 'jg_reader'@'%';" | sql "$SHOPS"
    restart_php
  fi
  if in_shop sh -c "[ -f $INI ] || find /var/www/html/catalog -name '*.jg-off' | grep -q ."; then
    in_shop sh -c "rm -f $INI /opt/jg-lab/fault; find /var/www/html/catalog -name '*.jg-off' | while read -r f; do mv \"\$f\" \"\${f%.jg-off}\"; done"
    restart_php
  fi
  local current wanted
  current="$(site_tool "$SHOPS" status)"
  for wanted in maintenance=off stock=in payments=on; do
    grep -qx "$wanted" <<<"$current" || site_tool "$SHOPS" set "${wanted%%=*}" "${wanted#*=}" >/dev/null
  done
  if in_shop test -f /var/www/html/.htaccess.jg-off; then in_shop mv /var/www/html/.htaccess.jg-off /var/www/html/.htaccess; fi
  if [ -n "$(echo "SHOW TABLES LIKE 'jg_lab_switched_off'" | sql "$SHOPS")" ]; then
    echo 'UPDATE oc_product p JOIN jg_lab_switched_off o ON o.product_id = p.product_id SET p.status = 1; DROP TABLE jg_lab_switched_off;' | sql "$SHOPS"
  fi
  if [ -n "$(echo "SHOW TABLES LIKE 'jg_lab_layout_module'" | sql "$SHOPS")" ]; then
    sql "$SHOPS" <<SQL
UPDATE oc_product p JOIN jg_lab_product o ON o.product_id = p.product_id SET p.status = o.status;
UPDATE oc_category c JOIN jg_lab_category o ON o.category_id = c.category_id SET c.status = o.status;
DELETE FROM oc_layout_module WHERE layout_id = 1;
INSERT INTO oc_layout_module SELECT * FROM jg_lab_layout_module;
DELETE FROM $OFFERS;
INSERT INTO $OFFERS SELECT * FROM jg_lab_offers;
DELETE FROM oc_module WHERE name = 'JourneyGuard landing page';
DROP TABLE jg_lab_product, jg_lab_category, jg_lab_offers, jg_lab_layout_module;
SQL
  fi
  delivery 1
  sql_setting config_customer_price 0
  forget_cache
}

# Not require_lab: a fault may have stopped the containers.
docker inspect "$SHOP" "$DB" >/dev/null 2>&1 || die "there is no lab: run up.sh first"
heal
[ "$FAULT" != heal ] || {
  say "Checking the shop"
  check_shops || die "the shop is not healthy (reset.sh restores the baseline)"
  say "Repaired"
  exit 0
}

case "$FAULT" in
  maintenance) site_tool "$SHOPS" set maintenance on >/dev/null ;;
  stock)
    site_tool "$SHOPS" set stock out >/dev/null
    sql_setting config_stock_checkout 0
    ;;
  no-payment) site_tool "$SHOPS" set payments off >/dev/null ;;
  no-delivery) delivery 0 ;;
  prices-hidden) sql_setting config_customer_price 1 ;;
  scripts)
    in_shop sh -c 'for f in $(find /var/www/html/catalog/view/javascript/jquery -maxdepth 1 -name "jquery-*.min.js"); do mv "$f" "$f.jg-off"; done'
    ;;
  home-crash) crash common/home index ;;
  product-crash) crash product/product index ;;
  product-gone) crash product/product index "http_response_code(404); exit('Not Found'); \/\/ break.sh" ;;
  no-rewrite) in_shop mv /var/www/html/.htaccess /var/www/html/.htaccess.jg-off ;;
  products-off) echo 'CREATE TABLE jg_lab_switched_off AS SELECT product_id FROM oc_product WHERE status = 1; UPDATE oc_product SET status = 0;' | sql "$SHOPS" ;;
  table-gone) echo 'RENAME TABLE oc_cart TO jg_lab_cart;' | sql "$SHOPS" ;;
  read-only)
    echo "CREATE USER 'jg_reader'@'%' IDENTIFIED BY 'jg-reader'; GRANT SELECT ON $(database "$SHOPS").* TO 'jg_reader'@'%';" | sql "$SHOPS"
    in_shop cp -p /var/www/html/config.php /var/www/html/config.php.jg-off
    in_shop sed -i -E "s/('DB_USERNAME', ')[^']*/\\1jg_reader/; s/('DB_PASSWORD', ')[^']*/\\1jg-reader/" /var/www/html/config.php
    restart_php
    ;;
  old-address)
    in_shop cp -p /var/www/html/config.php /var/www/html/config.php.jg-off
    in_shop sed -i -E "s#('HTTPS?_SERVER', ')[^']*#\\1http://old-shop.example/#" /var/www/html/config.php
    restart_php
    ;;
  landing)
    # Works with friendly addresses and with plain ones.
    landing_module="$([ "$SHOPS" = v4 ] && echo opencart.html || echo html)"
    landing_link="$(docker exec "$SHOP" php -r '$_ = file_get_contents("http://127.0.0.1/"); preg_match_all("~href=\"([^\"]*(?:product_id=40|/iphone))\"~", $_, $m); echo str_replace("&amp;", "&amp;amp;", $m[1][0] ?? "");')"
    [ -n "$landing_link" ] || die "the homepage has no link to the iPhone"
    landing_text="JSON_OBJECT('title', '', 'description', '&lt;h1&gt;The phone&lt;/h1&gt;&lt;p&gt;&lt;a href=&quot;$landing_link&quot;&gt;&lt;img src=&quot;image/catalog/demo/iphone_1.jpg&quot;&gt;&lt;/a&gt; &lt;a href=&quot;$landing_link&quot;&gt;Buy now&lt;/a&gt;&lt;/p&gt;')"
    sql "$SHOPS" <<SQL
CREATE TABLE jg_lab_product AS SELECT product_id, status FROM oc_product;
CREATE TABLE jg_lab_category AS SELECT category_id, status FROM oc_category;
CREATE TABLE jg_lab_offers AS SELECT * FROM $OFFERS;
CREATE TABLE jg_lab_layout_module AS SELECT * FROM oc_layout_module WHERE layout_id = 1;
UPDATE oc_product SET status = (product_id = 40);
UPDATE oc_category SET status = 0;
DELETE FROM $OFFERS;
DELETE FROM oc_layout_module WHERE layout_id = 1;
INSERT INTO oc_module SET name = 'JourneyGuard landing page', code = '$landing_module',
  setting = JSON_OBJECT('name', 'JourneyGuard landing page', 'status', '1', 'module_description', JSON_OBJECT('1', $landing_text, '2', $landing_text, '3', $landing_text));
INSERT INTO oc_layout_module SET layout_id = 1, code = CONCAT('$landing_module.', LAST_INSERT_ID()), position = 'content_top', sort_order = 0;
SQL
    ;;
  add-crash) crash checkout/cart add ;;
  checkout-500) crash checkout/checkout index "http_response_code(500); exit; \/\/ break.sh" ;;
  checkout-crash) crash checkout/checkout index ;;
  checkout-step) if [ "$SHOPS" = v4 ]; then crash checkout/register index "return ''; \/\/ break.sh"; else crash checkout/login index; fi ;;
  database) docker stop -t 2 "$DB" >/dev/null ;;
  down) docker stop -t 2 "$SHOP" >/dev/null ;;
  *) page_fault ;;
esac
case "$FAULT" in stock | products-off | no-delivery | prices-hidden | landing) forget_cache ;; esac
say "$SHOPS is broken on purpose: $FAULT (repair with break.sh $SHOPS heal)"
