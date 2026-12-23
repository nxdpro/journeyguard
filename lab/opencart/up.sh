#!/usr/bin/env bash
# Builds the lab on the first run (about half a minute) and brings it back on later runs (seconds):
# two real OpenCart shops with their demo products, OpenCart 4 on http://127.0.0.1:8381 and
# OpenCart 3 on http://127.0.0.1:8382, sharing one database server.
# Safe to run again at any time: an installed lab is started and checked, never rebuilt or reset.
#
#   up.sh             build or start the lab
#   up.sh --rebuild   throw the lab away and build it again from scratch (same settings)
#
# Settings come from the environment (or from the file JG_LAB_ENV points to), see README.md.
set -euo pipefail
# shellcheck source=lab/opencart/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
# shellcheck source=lab/opencart/check.sh
. "$LAB_DIR/check.sh"

case "${1:-}" in
  '') ;;
  --rebuild)
    # down.sh forgets the settings with the volumes, so hand the current ones to the new run.
    export JG_LAB_PORT4="$PORT4" JG_LAB_PORT3="$PORT3" JG_LAB_OPENCART4="$VERSION4" JG_LAB_OPENCART3="$VERSION3"
    export JG_LAB_PHP_IMAGE="$PHP_IMAGE" JG_LAB_DB_IMAGE="$DB_IMAGE" JG_LAB_CACHE="$CACHE"
    "$LAB_DIR/down.sh"
    exec "$LAB_DIR/up.sh"
    ;;
  *)
    sed -n '2,10s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"
    exit 2
    ;;
esac

# unpack SHOP: the "upload" folder of the release becomes the web folder, as OpenCart's own
# instructions say.
unpack() {
  docker run --rm --user root --entrypoint sh -v "$(shop_volume "$1"):/shop" -v "$ZIPS:/zips:ro" "$PHP_IMAGE" -c "
    set -e
    mkdir /tmp/release
    php -r '\$zip = new ZipArchive(); exit(\$zip->open(\$argv[1]) === true && \$zip->extractTo(\"/tmp/release\") ? 0 : 1);' \
      /zips/opencart-$(version "$1").zip
    cp -a /tmp/release/upload/. /shop/
    cp /shop/.htaccess.txt /shop/.htaccess
    touch /shop/config.php /shop/admin/config.php
    chown -R www-data:www-data /shop"
}

install_shop() { # install_shop SHOP
  local shop="$1" name log
  name="$(container "$shop")"
  log="$(mktemp "${TMPDIR:-/tmp}/jg-lab-install.XXXXXX")"
  say "Installing OpenCart $(version "$shop") and its demo products"
  echo "CREATE DATABASE $(database "$shop") CHARACTER SET utf8mb4" | docker exec -i "$DB" mariadb -uroot "-p$DB_ROOT_PASSWORD"
  docker exec -u www-data -w /var/www/html/install "$name" php cli_install.php install \
    --db_driver mysqli --db_hostname db --db_port 3306 --db_prefix oc_ \
    --db_username root --db_password "$DB_ROOT_PASSWORD" --db_database "$(database "$shop")" \
    --username "$ADMIN_USER" --password "$ADMIN_PASSWORD" --email "$ADMIN_EMAIL" \
    --http_server "$(site_url "$shop")/" >"$log" 2>&1 </dev/null || true
  # The installer says how it went in words; its exit code is 0 either way.
  grep -q '^SUCCESS' "$log" || {
    cat "$log" >&2
    die "the installer of OpenCart $(version "$shop") failed (output above)"
  }
  docker exec "$name" rm -rf /var/www/html/install
  { site_tool "$shop" seed "$CUSTOMER_USER" "$CUSTOMER_PASSWORD" && site_tool "$shop" greek; } >"$log" 2>&1 || {
    cat "$log" >&2
    die "setting up the shop failed (output above)"
  }
  rm -f "$log"
}

say "Lab \"$LAB_NAME\": OpenCart $VERSION4 on $(site_url v4), OpenCart $VERSION3 on $(site_url v3)"
# True when an earlier run stopped half-way: there is a shop folder, but no baseline.
if docker volume inspect "$(shop_volume v4)" >/dev/null 2>&1 && ! have_snapshot; then
  say "Found an unfinished installation: starting again from scratch"
  remove_containers
  drop_shop_data
fi
if have_snapshot; then
  say "Starting the lab"
  start_containers
  say "Checking the shops"
  check_shops || die "the lab is running but a shop is not healthy; reset.sh restores the baseline"
else
  fetch_releases
  create_network_and_volumes
  for shop in $SHOPS; do unpack "$shop"; done
  start_containers
  for shop in $SHOPS; do install_shop "$shop"; done
  say "Checking the shops"
  check_shops || die "the installation finished but a shop is not healthy (see: docker logs $(container v4), docker logs $(container v3))"
  say "Saving the baseline snapshot"
  take_snapshot
fi

say "The lab is up"
for shop in $SHOPS; do
  note "$shop shop      $(site_url "$shop")/   (OpenCart $(site_tool "$shop" version), PHP $(docker exec "$(container "$shop")" php -r 'echo PHP_VERSION;'))"
  note "$shop variants  $(site_tool "$shop" status | tr '\n' ' ')"
done
note "back office  /admin/ on each shop  ($ADMIN_USER / $ADMIN_PASSWORD)"
note "customer     $CUSTOMER_USER / $CUSTOMER_PASSWORD"
note "next         variant.sh help, reset.sh, down.sh (README.md)"
