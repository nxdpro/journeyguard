#!/usr/bin/env bash
# Builds the lab on the first run (a few minutes) and brings it back on later runs (seconds):
# a real PrestaShop shop with its demo products on http://127.0.0.1:8281, with its own database.
# Safe to run again at any time: an installed lab is started and checked, never rebuilt or reset.
#
#   up.sh             build or start the lab
#   up.sh --rebuild   throw the lab away and build it again from scratch (same settings)
#
# Settings come from the environment (or from the file JG_LAB_ENV points to), see README.md.
set -euo pipefail
# shellcheck source=lab/prestashop/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

case "${1:-}" in
  '') ;;
  --rebuild)
    # down.sh forgets the settings with the volumes, so hand the current ones to the new run.
    export JG_LAB_PORT="$PORT" JG_LAB_SHOP_IMAGE="$SHOP_IMAGE" JG_LAB_DB_IMAGE="$DB_IMAGE" JG_LAB_CACHE="$CACHE"
    "$LAB_DIR/down.sh"
    exec "$LAB_DIR/up.sh"
    ;;
  *)
    sed -n '2,9s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"
    exit 2
    ;;
esac

# Modules that exist to talk to their maker's cloud (marketplace, account, statistics, assistants,
# hosted payments and shipping). Without the internet they can only slow the shop down or complain.
CLOUD_MODULES="ps_mbo ps_accounts ps_eventbus ps_checkout ps_facebook psxmarketingwithgoogle
ps_googleanalytics psshipping klaviyopsautomation ps_ask_ai ps_mcp_server ps_mcp_tools
ps_distributionapiclient ps_classic_edition"

configure_shop() {
  local log module folder
  log="$(mktemp "${TMPDIR:-/tmp}/jg-lab-install.XXXXXX")"
  # The installer gives the back office a random name: a lab wants one that can be written down.
  folder="$(docker exec "$SHOP" sh -c 'cd /var/www/html && ls -d admin[0-9]*' 2>/dev/null | head -n 1)"
  if [ -n "$folder" ]; then
    docker exec "$SHOP" mv "/var/www/html/$folder" "/var/www/html/$ADMIN_FOLDER"
  fi

  say "Switching off the modules that need the internet"
  for module in $CLOUD_MODULES; do
    # Not every version of PrestaShop ships all of them.
    docker exec "$SHOP" test -d "/var/www/html/modules/$module" || continue
    console prestashop:module disable "$module" >>"$log" 2>&1 || warn "could not disable the module $module"
  done

  say "Setting up payments, delivery, a customer account and Greek"
  { site_tool seed "$CUSTOMER_USER" "$CUSTOMER_PASSWORD" && site_tool greek; } >>"$log" 2>&1 || {
    cat "$log" >&2
    die "setting up the shop failed (output above)"
  }
  console cache:clear --env=prod --no-warmup >>"$log" 2>&1 || true
  rm -f "$log"
}

say "Lab \"$LAB_NAME\" on $SITE_URL (downloads in $CACHE)"
if [ "$(state "$SHOP")" = missing ] && ! docker volume inspect "$SHOP_VOLUME" >/dev/null 2>&1; then
  say "Installing PrestaShop and its demo products (about two minutes)"
else
  say "Starting MariaDB and PrestaShop"
fi
# True when an earlier run stopped half-way: there is a shop folder, but no baseline.
if docker volume inspect "$SHOP_VOLUME" >/dev/null 2>&1 && ! have_snapshot; then
  say "Found an unfinished installation: starting again from scratch"
  remove_containers
  drop_volume "$SHOP_VOLUME"
  drop_volume "$DB_VOLUME"
fi
start_containers
if ! installed; then
  configure_shop
  say "Checking the shop"
  check_shop || die "the installation finished but the shop is not healthy (see: docker logs $SHOP)"
  # What the check itself left behind: its cart, its visitor.
  clean_visits
  say "Saving the baseline snapshot"
  take_snapshot
else
  say "Checking the shop"
  check_shop || die "the lab is running but the shop is not healthy; reset.sh restores the baseline"
fi

say "The lab is up"
note "shop         $SITE_URL/   (PrestaShop $(docker exec "$SHOP" sed -n "s/.*const VERSION = '\(.*\)';.*/\1/p" /var/www/html/src/Core/Version.php))"
note "back office  $SITE_URL/$ADMIN_FOLDER/  ($ADMIN_USER / $ADMIN_PASSWORD)"
note "customer     $CUSTOMER_USER / $CUSTOMER_PASSWORD"
note "variants     $(site_tool status | tr '\n' ' ')"
note "next         variant.sh help, reset.sh, down.sh (README.md)"
