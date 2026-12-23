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
#   scripts          the shop's jQuery is gone: "Add to Cart" does nothing useful
#   add-crash        adding to the cart crashes
#   cart-lost        the product is added, but the cart page does not know the visitor any more
#   checkout-lost    the same on the checkout
#   checkout-500     the checkout answers HTTP 500
#   checkout-crash   an extension crashes on the checkout (OpenCart 4 then shows its error page with HTTP 200)
#   checkout-step    the part of the checkout with the form crashes
#   checkout-cut     the checkout stops in the middle of the page
#   checkout-empty   the checkout page is finished, but has no form
#   no-payment       no payment method is enabled
#   no-delivery      no delivery method is enabled
#   database         the database is down (for both shops)
#   down             the web server is down
# Not faults of the shop, but things a monitor meets:
#   prices-hidden    prices show only after login, so guests cannot buy
#   login-wall       the checkout sends guests to the login page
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
  # The changed files first: everything else needs a shop that runs.
  if in_shop sh -c "[ -f $INI ] || find /var/www/html/catalog -name '*.jg-off' | grep -q ."; then
    in_shop sh -c "rm -f $INI /opt/jg-lab/fault; find /var/www/html/catalog -name '*.jg-off' | while read -r f; do mv \"\$f\" \"\${f%.jg-off}\"; done"
    restart_php
  fi
  local current wanted
  current="$(site_tool "$SHOPS" status)"
  for wanted in maintenance=off stock=in payments=on; do
    grep -qx "$wanted" <<<"$current" || site_tool "$SHOPS" set "${wanted%%=*}" "${wanted#*=}" >/dev/null
  done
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
  add-crash) crash checkout/cart add ;;
  checkout-500) crash checkout/checkout index "http_response_code(500); exit; \/\/ break.sh" ;;
  checkout-crash) crash checkout/checkout index ;;
  checkout-step) if [ "$SHOPS" = v4 ]; then crash checkout/register index "return ''; \/\/ break.sh"; else crash checkout/login index; fi ;;
  database) docker stop -t 2 "$DB" >/dev/null ;;
  down) docker stop -t 2 "$SHOP" >/dev/null ;;
  *) page_fault ;;
esac
case "$FAULT" in stock | no-delivery | prices-hidden) forget_cache ;; esac
say "$SHOPS is broken on purpose: $FAULT (repair with break.sh $SHOPS heal)"
