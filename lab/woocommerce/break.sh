#!/usr/bin/env bash
# Breaks the lab shop the way real shops break: a plugin, a setting, a file or the database, never a
# made-up page. One fault at a time: the previous one is healed first. The variants (variant.sh)
# stay as they are, so every fault can be tried on the block and on the classic checkout.
#
#   break.sh <mode>       break the shop
#   break.sh heal         undo any fault, completely, and check the shop (safe to repeat)
#   break.sh status       the current fault, or "healthy"
#   break.sh list         only the names of the modes
#
# A plugin crashes (HTTP 500, "There has been a critical error on this website"):
#   checkout-fatal          only on the checkout page
#   product-fatal           in the middle of every product page
#   cart-fatal              only on the cart page
#   add-to-cart-ajax        whenever a product is put in the cart: the button, wc-ajax and the Store API
#
# Scripts and requests:
#   add-to-cart-js          the button waits for a script that is gone (cleared cache folder): no reaction
#   rest-blocked            a security plugin closes the REST API for visitors; the block checkout needs it
#   checkout-assets         a half-finished update: the script of the block checkout is missing, the page
#                           stays an empty skeleton (the classic checkout does not use it and keeps working)
#   cart-cached             a page cache hands everyone the empty cart and checkout of the first visitor
#   session-lost            the table WooCommerce keeps carts in is gone from the database
#   overlay                 a pop-up covers the page and its X does nothing
#
# Products and settings:
#   all-out-of-stock        a stock sync set every product to "out of stock"
#   no-price                an import emptied every price: products are shown, none can be bought
#   checkout-page-deleted   the checkout page is in the trash
#   checkout-wrong-page     WooCommerce's "Checkout page" setting points to the privacy policy
#   no-gateway              every payment method is switched off
#   card-gateway-gone       both card gateways are switched off; cash on delivery and bank transfer stay
#   no-shipping             no delivery option is switched on for the countries the shop sells to
#   min-order               a plugin refuses orders below 50 EUR (a larger cart can be bought)
#   coming-soon             WooCommerce's own "coming soon" page for the whole site
#   coming-soon-store       the same for the shop pages only: the home page looks normal
#
# The whole site:
#   maintenance             WordPress left its .maintenance file behind after an interrupted update
#   db-down                 the database server is stopped
#   redirect-loop           "force HTTPS" in .htaccess behind a proxy that already does HTTPS: every page
#                           redirects to itself
#   redirect-loop-pages     "no slash at the end" in .htaccess against WordPress, which adds it: the home
#                           page works, every other page loops
#   permalinks-lost         .htaccess is gone after a move: the home page works, every other page is a 404
#   wrong-site-url          the database still carries the address of the test copy, which is gone
#   slow                    a plugin waits 12 seconds on every request
#   php-warnings            PHP warnings printed on every page; the shop works (not an outage)
#
# The contact form:
#   contact-smtp            WordPress cannot reach the mail server; the form says it could not send
#   contact-rest            a firewall rule refuses the address the form is sent to (HTTP 403)
#   contact-page-gone       the contact page is in the trash
set -euo pipefail

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }
modes() { usage | sed -n 's/^  \([a-z][a-z-]*\)   *[^ ].*/\1/p'; }
case "${1:-help}" in
  help | -h | --help)
    usage
    exit 0
    ;;
  list)
    modes
    exit 0
    ;;
esac

# shellcheck source=lab/woocommerce/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

mode="$1"
[ "$mode" = heal ] || [ "$mode" = status ] || grep -qx -- "$mode" <<<"$(modes)" || die "unknown mode '$mode' (run: break.sh help)"
have_snapshot || die "the lab is not installed: run up.sh first"
if [ "$mode" = status ]; then
  current_fault
  exit 0
fi

HTML=/var/www/html
in_wp() { docker exec "$WP" sh -c "$1" </dev/null; }
sql() { docker exec "$DB" mariadb -uroot "-p$DB_ROOT_PASSWORD" -N wordpress -e "$1" </dev/null; }
# Where a file or table waits while it is "missing".
AWAY=jg-lab-away
CHECKOUT_SCRIPT="$HTML/wp-content/plugins/woocommerce/assets/client/blocks/checkout-frontend.js"
SESSIONS=wp_woocommerce_sessions

heal() {
  # Files before anything that needs a working WordPress: a page that loops or crashes would block the rest.
  start "$WP" run_wp
  in_wp "
    rm -f $HTML/.maintenance $HTML/wp-content/mu-plugins/jg-fault-*.php
    rm -rf $HTML/wp-content/cache/jg-page-cache
    for file in $HTML/.htaccess $CHECKOUT_SCRIPT; do
      if [ -f \"\$file.$AWAY\" ]; then mv -f \"\$file.$AWAY\" \"\$file\"; fi
    done"
  start_containers
  # WooCommerce may have made itself a new, empty table: the old one with the carts wins.
  if [ -n "$(sql "SHOW TABLES LIKE '${SESSIONS}_away'")" ]; then
    sql "DROP TABLE IF EXISTS $SESSIONS; RENAME TABLE ${SESSIONS}_away TO $SESSIONS"
  fi
  site_tool break.php heal
  in_wp "rm -f $FAULT_MARK"
}

break_shop() {
  # The mark first: whatever happens from here on, the shop counts as broken until it is healed.
  in_wp "printf '%s\n' $1 > $FAULT_MARK"
  case "$1" in
    maintenance)
      # The file WordPress writes while it updates. It ignores a file older than ten minutes, so this
      # one always says "just now" and the fault lasts until it is healed.
      in_wp "printf '<?php \$upgrading = time();' > $HTML/.maintenance"
      ;;
    db-down) docker stop "$DB" >/dev/null ;;
    checkout-assets) in_wp "mv $CHECKOUT_SCRIPT $CHECKOUT_SCRIPT.$AWAY" ;;
    permalinks-lost) in_wp "mv $HTML/.htaccess $HTML/.htaccess.$AWAY" ;;
    redirect-loop)
      # shellcheck disable=SC2016  # Apache fills these in, not the shell
      add_rewrite 'RewriteCond %{HTTPS} !=on
RewriteRule ^ http://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]'
      ;;
    redirect-loop-pages)
      # shellcheck disable=SC2016
      add_rewrite 'RewriteCond %{REQUEST_METHOD} =GET
RewriteCond %{REQUEST_URI} !^/wp-(json|admin)
RewriteRule ^(.+)/$ /$1 [R=301,L]'
      ;;
    session-lost) sql "RENAME TABLE $SESSIONS TO ${SESSIONS}_away" ;;
    cart-cached)
      site_tool break.php "$1"
      # The first visitor, with nothing in the cart, fills the cache.
      printf '%s\n' "$urls" | while read -r name url; do
        case "$name" in cart | checkout) http_code "$url" >/dev/null ;; esac
      done
      ;;
    *) site_tool break.php "$1" ;;
  esac
}

# add_rewrite RULES: puts the rules above WordPress's own, where security and SEO guides say to paste them.
add_rewrite() {
  in_wp "cp -p $HTML/.htaccess $HTML/.htaccess.$AWAY"
  { printf 'RewriteEngine On\n%s\n' "$1" && in_wp "cat $HTML/.htaccess.$AWAY"; } |
    docker exec -i "$WP" sh -c "cat > $HTML/.htaccess"
}

was="$(current_fault)"
if [ "$mode" = heal ]; then
  say "Healing the shop (it was: $was)"
  heal
  say "Checking the shop"
  check_shop "$(page_urls)" || die "the shop is still not healthy (reset.sh restores the baseline)"
  exit 0
fi

if [ "$was" != healthy ]; then
  say "Healing the previous fault ($was)"
  heal
fi
require_lab
urls="$(page_urls)"
break_shop "$mode"
say "The shop is broken: $mode"
note "undo with: break.sh heal"
