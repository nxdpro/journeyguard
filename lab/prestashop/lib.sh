#!/usr/bin/env bash
# Shared settings and helpers for the PrestaShop lab. Sourced by the scripts in this folder.
# Written for bash 3.2 and later, so it also runs with the bash that ships with macOS.
# shellcheck disable=SC2034  # most settings below are read by the scripts that source this file

LAB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { printf '==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

command -v docker >/dev/null 2>&1 || die "docker is not installed (https://docs.docker.com/get-docker/)"
command -v curl >/dev/null 2>&1 || die "curl is not installed"
docker info >/dev/null 2>&1 || die "the Docker daemon is not running, or this user may not use it"

# Optional file with settings (shell syntax, one NAME=value per line), e.g. sandbox.env.
if [ -n "${JG_LAB_ENV:-}" ]; then
  [ -f "$JG_LAB_ENV" ] || die "JG_LAB_ENV points to a file that does not exist: $JG_LAB_ENV"
  # shellcheck source=/dev/null
  . "$JG_LAB_ENV"
fi

# Everything the lab creates in Docker starts with this name, and reset.sh and down.sh remove by
# name. The fixed beginning keeps them away from containers and volumes that are not a lab's.
LAB_NAME="${JG_LAB_NAME:-jgpresta}"
case "$LAB_NAME" in
  *[!a-z0-9-]*) die "JG_LAB_NAME may only contain lowercase letters, digits and dashes" ;;
  jgpresta*) ;;
  *) die "JG_LAB_NAME must start with jgpresta (for example jgpresta2)" ;;
esac
NET="$LAB_NAME-net"
SHOP="$LAB_NAME-shop"
DB="$LAB_NAME-db"
SHOP_VOLUME="$LAB_NAME-shop-data"
DB_VOLUME="$LAB_NAME-db-data"
SNAP_VOLUME="$LAB_NAME-snapshot"

# Settings are fixed when the lab is created and remembered as labels on its snapshot volume.
# Later runs (reset.sh, variant.sh, up.sh after a reboot) then work without repeating the environment.
LABELS="$(docker volume inspect -f '{{range $k, $v := .Labels}}{{$k}}={{$v}}{{"\n"}}{{end}}' "$SNAP_VOLUME" 2>/dev/null || true)"

# setting ENV_NAME DEFAULT: the remembered value, else the environment variable, else the default.
setting() {
  local wanted="${!1:-}" kept
  kept="$(printf '%s\n' "$LABELS" | sed -n "s/^journeyguard\.lab\.$1=//p" | head -n 1)"
  if [ -n "$kept" ]; then
    if [ -n "$wanted" ] && [ "$wanted" != "$kept" ]; then
      warn "this lab was created with $1=$kept; ignoring $1=$wanted (run down.sh first to change it)"
    fi
    printf '%s\n' "$kept"
  else
    printf '%s\n' "${wanted:-$2}"
  fi
}

PORT="$(setting JG_LAB_PORT 8281)"
SHOP_IMAGE="$(setting JG_LAB_SHOP_IMAGE prestashop/prestashop:latest)"
DB_IMAGE="$(setting JG_LAB_DB_IMAGE mariadb:latest)"
CACHE="$(setting JG_LAB_CACHE "${XDG_CACHE_HOME:-$HOME/.cache}/journeyguard-lab")"
SITE_URL="http://127.0.0.1:$PORT"

# Lab-only accounts. They are public on purpose: nothing here is reachable from outside this machine.
ADMIN_FOLDER='admin-lab'
ADMIN_USER='admin@lab.test'
ADMIN_PASSWORD='lab-admin-pass'
CUSTOMER_USER='customer@lab.test'
CUSTOMER_PASSWORD='lab-customer-pass'
DB_ROOT_PASSWORD='lab-root'

# --- small helpers ---------------------------------------------------------------------------------

# state CONTAINER: running, exited, paused... or "missing".
state() {
  local status
  status="$(docker container inspect -f '{{.State.Status}}' "$1" 2>/dev/null)" || status=missing
  printf '%s\n' "${status:-missing}"
}

# http_code URL: the status code, or 000 when nothing answers. Never through a proxy: the lab is local.
http_code() { curl --noproxy '*' -s -o /dev/null -m 60 -w '%{http_code}' "$1" 2>/dev/null || true; }

# wait_for "what" SECONDS command...: retry until the command succeeds.
wait_for() {
  local what="$1" limit="$2" start=$SECONDS
  shift 2
  until "$@" >/dev/null 2>&1; do
    if [ $((SECONDS - start)) -ge "$limit" ]; then
      die "$what did not become ready within $limit seconds (see: docker logs $SHOP, docker logs $DB)"
    fi
    sleep 0.5
  done
}

# console ARGS...: PrestaShop's own command line, as the web server's user so that the files it
# creates stay writable for the shop.
console() {
  docker exec -u www-data -e HOME=/tmp "$SHOP" php -d memory_limit=1G bin/console "$@" </dev/null
}

# sql: runs the statements on standard input, prints tab-separated rows.
sql() { docker exec -i "$DB" mariadb -uroot "-p$DB_ROOT_PASSWORD" -N -B prestashop; }

db_ready() { docker exec "$DB" mariadb -h127.0.0.1 -uroot "-p$DB_ROOT_PASSWORD" -e 'SELECT 1' </dev/null; }
# A plain file: it answers as soon as Apache runs, also while the shop itself is broken or closed.
web_ready() { [ "$(http_code "$SITE_URL/js/jquery/jquery-3.7.1.min.js")" = 200 ] || [ "$(http_code "$SITE_URL/img/logo.png")" = 200 ]; }

# installed: true when up.sh finished building this lab (the last thing it does is save the baseline).
installed() { docker exec "$SHOP" test -f /jg-snapshot/ready 2>/dev/null; }

# have_snapshot: the same question, asked through a throwaway container, so it can also be answered
# while the lab's own containers are stopped, broken or gone.
have_snapshot() {
  docker volume inspect "$SNAP_VOLUME" >/dev/null 2>&1 &&
    docker run --rm --entrypoint test -v "$SNAP_VOLUME:/jg-snapshot:ro" "$SHOP_IMAGE" -f /jg-snapshot/ready
}

# Scripts that read or change the site need the lab to be up.
require_lab() {
  if [ "$(state "$SHOP")" != running ] || [ "$(state "$DB")" != running ] || ! installed; then
    die "the lab is not running: run up.sh first"
  fi
}

# --- language packs ---------------------------------------------------------------------------------

# PrestaShop downloads the texts of every language, English included, from its maker's server while
# it installs. The containers have no internet, so this machine fetches the same files from the
# project's public repository and packs them the way PrestaShop's own cache expects them.
PACKS="$CACHE/prestashop-packs"
LOCALES="en-US el-GR"

fetch_language_packs() {
  local major locale source missing=""
  mkdir -p "$PACKS"
  major="$(docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$SHOP_IMAGE" | sed -n 's/^PS_VERSION=\([0-9]*\).*/\1/p')"
  [ -n "$major" ] || die "cannot tell the PrestaShop version of the image $SHOP_IMAGE"
  for locale in $LOCALES; do
    [ -s "$PACKS/$major/sf-$locale.zip" ] || missing="$missing $major/$locale"
  done
  PACKS="$PACKS/$major"
  [ -n "$missing" ] || return 0
  command -v git >/dev/null 2>&1 || die "git is needed once, to download the language packs"
  note "downloading the language packs:$missing"
  source="$(mktemp -d "${TMPDIR:-/tmp}/jg-lab-lang.XXXXXX")"
  # Only the folders that are needed: the whole repository holds a hundred languages.
  # shellcheck disable=SC2086  # $missing is a list of folders
  git clone -q --depth 1 --filter=blob:none --sparse https://github.com/PrestaShop/TranslationFiles.git "$source/files" &&
    git -C "$source/files" sparse-checkout set $missing ||
    die "could not download the language packs from github.com/PrestaShop/TranslationFiles"
  mkdir -p "$PACKS"
  for locale in $LOCALES; do
    [ -d "$source/files/$major/$locale" ] || continue
    tar -C "$source/files/$major" -cf - "$locale" |
      docker run --rm -i --entrypoint sh "$SHOP_IMAGE" -c '
        mkdir /tmp/pack && tar -C /tmp/pack -xf - && php -r "
          \$zip = new ZipArchive();
          \$zip->open(\"/tmp/pack.zip\", ZipArchive::CREATE);
          foreach (glob(\"/tmp/pack/*/*.xlf\") as \$file) { \$zip->addFile(\$file, substr(\$file, 10)); }
          exit(\$zip->close() ? 0 : 1);" && cat /tmp/pack.zip' >"$PACKS/sf-$locale.zip.part"
    mv "$PACKS/sf-$locale.zip.part" "$PACKS/sf-$locale.zip"
  done
  rm -rf "$source"
  [ -s "$PACKS/sf-en-US.zip" ] || die "the English language pack is missing: PrestaShop cannot be installed without it"
}

# --- containers ------------------------------------------------------------------------------------

create_network_and_volumes() {
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
  docker volume inspect "$SNAP_VOLUME" >/dev/null 2>&1 || docker volume create \
    --label "journeyguard.lab.JG_LAB_PORT=$PORT" \
    --label "journeyguard.lab.JG_LAB_SHOP_IMAGE=$SHOP_IMAGE" \
    --label "journeyguard.lab.JG_LAB_DB_IMAGE=$DB_IMAGE" \
    --label "journeyguard.lab.JG_LAB_CACHE=$CACHE" \
    "$SNAP_VOLUME" >/dev/null
  docker volume inspect "$SHOP_VOLUME" >/dev/null 2>&1 || docker volume create "$SHOP_VOLUME" >/dev/null
  docker volume inspect "$DB_VOLUME" >/dev/null 2>&1 || docker volume create "$DB_VOLUME" >/dev/null
}

# The long-running containers only read the snapshot: nothing that goes wrong inside the shop can
# damage the baseline that reset.sh restores.

run_db() {
  # A lab database may lose its last second of writes in a crash: it is restored from the snapshot anyway.
  docker run -d --name "$DB" --network "$NET" --network-alias db \
    -v "$DB_VOLUME:/var/lib/mysql" -v "$SNAP_VOLUME:/jg-snapshot:ro" \
    -e MARIADB_ROOT_PASSWORD="$DB_ROOT_PASSWORD" -e MARIADB_DATABASE=prestashop \
    "$DB_IMAGE" --innodb-flush-log-at-trx-commit=0 >/dev/null
}

run_shop() {
  # --dns 127.0.0.1: nothing outside the lab can be looked up. PrestaShop's modules call their
  # maker's servers during the installation and from the back office; this way each of those calls
  # fails at once, on every machine alike, instead of waiting for an answer.
  # PS_INSTALL_AUTO: the image's own start script installs the shop when its folder is still new.
  # PS_FOLDER_INSTALL: that script removes the installer's folder and stops when it is not there,
  # and PrestaShop 9.2 has already removed it itself, unless it has another name.
  # The extra "Listen" lets the shop reach itself on its public address: inside the container it
  # would otherwise only answer on port 80.
  docker run -d --name "$SHOP" --network "$NET" --network-alias shop --dns 127.0.0.1 \
    -p "127.0.0.1:$PORT:80" \
    -v "$SHOP_VOLUME:/var/www/html" -v "$SNAP_VOLUME:/jg-snapshot:ro" -v "$PACKS:/jg-packs:ro" \
    -e PS_INSTALL_AUTO=1 -e PS_DOMAIN="127.0.0.1:$PORT" -e PS_FOLDER_INSTALL=install-lab \
    -e PS_LANGUAGE=en -e PS_COUNTRY=GR \
    -e DB_SERVER=db -e DB_NAME=prestashop -e DB_USER=root -e DB_PASSWD="$DB_ROOT_PASSWORD" \
    -e ADMIN_MAIL="$ADMIN_USER" -e ADMIN_PASSWD="$ADMIN_PASSWORD" \
    -e JG_LAB_PORT="$PORT" \
    "$SHOP_IMAGE" sh -c '
      if [ "$JG_LAB_PORT" != 80 ]; then
        printf "Listen %s\n<VirtualHost *:%s>\n\tDocumentRoot /var/www/html\n</VirtualHost>\n" "$JG_LAB_PORT" "$JG_LAB_PORT" \
          > /etc/apache2/conf-enabled/jg-lab-loopback.conf
      fi
      # Run by the image before it installs the shop. An "en.gzip" next to the packs tells the
      # installer that the English texts are here already.
      mkdir -p /tmp/pre-install-scripts
      printf "#!/bin/sh\ncp /jg-packs/*.zip /var/www/html/translations/\ntouch /var/www/html/translations/en.gzip\nchown www-data:www-data /var/www/html/translations/*.*zip\n" \
        > /tmp/pre-install-scripts/language-packs.sh
      chmod +x /tmp/pre-install-scripts/language-packs.sh
      exec /tmp/docker_run.sh' >/dev/null
}

# start NAME run_function: create the container, or start it again if it is stopped or paused.
start() {
  case "$(state "$1")" in
    running) ;;
    paused) docker unpause "$1" >/dev/null ;;
    missing) "$2" ;;
    *) docker start "$1" >/dev/null ;;
  esac
}

# web_up: true when the web server answers; gives up at once when the shop's container has stopped.
web_up() {
  [ "$(state "$SHOP")" = running ] || {
    docker logs --tail 30 "$SHOP" >&2 || true
    die "the shop's container stopped (its last messages are above)"
  }
  web_ready
}

start_containers() {
  fetch_language_packs
  create_network_and_volumes
  start "$DB" run_db
  wait_for "the database" 120 db_ready
  start "$SHOP" run_shop
  # On the first run the image installs PrestaShop before it starts the web server.
  wait_for "PrestaShop" 900 web_up
}

remove_containers() {
  local name
  for name in "$SHOP" "$DB"; do
    [ "$(state "$name")" = missing ] || docker rm -f -v "$name" >/dev/null
  done
}

# drop_volume NAME: removes one of the lab's volumes, if it is there.
drop_volume() {
  docker volume inspect "$1" >/dev/null 2>&1 || return 0
  docker volume rm "$1" >/dev/null || die "could not remove the volume $1"
}

# --- snapshot --------------------------------------------------------------------------------------

# The pristine baseline: a dump of the database and a tarball of the whole PrestaShop folder,
# kept in a volume of their own. Written by a throwaway container; "ready" is written last and
# only after a complete dump.
take_snapshot() {
  docker exec "$DB" mariadb-dump -uroot "-p$DB_ROOT_PASSWORD" --databases prestashop --add-drop-database </dev/null |
    docker run --rm -i --entrypoint sh -v "$SHOP_VOLUME:/shop:ro" -v "$SNAP_VOLUME:/jg-snapshot" "$SHOP_IMAGE" -c '
      cat > /jg-snapshot/db.sql &&
        tail -n 3 /jg-snapshot/db.sql | grep -q "Dump completed" &&
        tar -C /shop -cf /jg-snapshot/shop.tar . &&
        date -u +%Y-%m-%dT%H:%M:%SZ > /jg-snapshot/ready'
}

# Starts again from nothing but the snapshot: new containers, a new database server and a new
# PrestaShop folder. Nothing changed inside the lab survives that: no setting, no file, no cart,
# no order, no stopped or paused container.
restore_snapshot() {
  have_snapshot || die "there is no baseline to restore: run up.sh"
  remove_containers
  drop_volume "$SHOP_VOLUME"
  drop_volume "$DB_VOLUME"
  fetch_language_packs
  create_network_and_volumes
  run_db
  # While the new database server starts: unpack the saved folder. Not at /var/www/html, where
  # Docker would first fill the empty volume with the image's own, not yet installed, copy.
  docker run --rm --entrypoint tar -v "$SHOP_VOLUME:/shop" -v "$SNAP_VOLUME:/jg-snapshot:ro" "$SHOP_IMAGE" \
    --warning=no-timestamp -C /shop -xpf /jg-snapshot/shop.tar
  wait_for "the database" 120 db_ready
  docker exec "$DB" sh -c "mariadb -uroot -p$DB_ROOT_PASSWORD < /jg-snapshot/db.sql"
  run_shop
  wait_for "PrestaShop" 120 web_up
}

# --- shop state ------------------------------------------------------------------------------------

# site_tool ARGS...: site/tool.php inside the shop's container.
site_tool() {
  docker exec "$SHOP" mkdir -p /opt/jg-lab
  docker cp -q "$LAB_DIR/site/tool.php" "$SHOP:/opt/jg-lab/tool.php"
  docker exec -u www-data -e HOME=/tmp "$SHOP" php -d memory_limit=1G /opt/jg-lab/tool.php "$@" </dev/null
}

# page_urls: "name url" lines, the pages a visitor walks through (urls() in site/tool.php).
page_urls() { site_tool urls; }

# clean_visits: forgets the carts and guests that nobody bought with, so that every row a test
# finds afterwards is its own.
clean_visits() {
  sql <<'SQL'
DELETE FROM ps_cart_product WHERE id_cart NOT IN (SELECT id_cart FROM ps_orders);
DELETE FROM ps_cart WHERE id_cart NOT IN (SELECT id_cart FROM ps_orders);
DELETE FROM ps_guest WHERE id_customer IS NULL OR id_customer = 0;
DELETE FROM ps_connections WHERE id_guest NOT IN (SELECT id_guest FROM ps_guest);
SQL
}

# check_shop: visits those pages in order, like one visitor with one cart, and compares each with
# what it should be in the current variant. Prints one line per page.
check_shop() {
  local urls current jar body name url code final bad=0 want marker product_id
  current="$(site_tool status)" && urls="$(page_urls)" || return 1
  is() { printf '%s\n' "$current" | grep -qx "$1"; }
  jar="$(mktemp)"
  body="$(mktemp)"
  visit() { # visit NAME URL WANTED_CODE MARKER [curl arguments]
    local what="$1" where="$2" wanted="$3" mark="$4" answer
    shift 4
    answer="$(curl --noproxy '*' -s -L -o "$body" -m 90 -w '%{http_code} %{url_effective}' -b "$jar" -c "$jar" "$@" "$where" || true)"
    code="${answer%% *}"
    final="${answer#* }"
    if [ "$code" = "$wanted" ] && grep -q -- "$mark" "$body"; then
      note "ok    $what  $where$([ "$final" = "$where" ] || printf ' -> %s' "$final")"
    else
      note "FAIL  $what  $where  (HTTP $code, wanted $wanted with \"$mark\")"
      bad=1
    fi
  }
  want=200
  is maintenance=on && want=503
  while read -r name url; do
    [ -n "$name" ] || continue
    marker="</html>"
    if [ "$want" = 200 ]; then
      case "$name" in
        # Every page of PrestaShop's themes has its own id on the <body>.
        home) marker='id="index"' ;;
        category) marker='id="category"' ;;
        product | product-combinations) marker='id="product"' ;;
        login) marker='id="authentication"' ;;
        cart | checkout)
          # A shop without prices sends both back to the home page; an empty cart never reaches the checkout.
          if is catalog=on; then
            marker='id="index"'
          elif [ "$name" = cart ] || is stock=out; then
            marker='id="cart"'
          elif is checkout=onepage && is guest=off; then
            marker='id="authentication"'
          elif is checkout=onepage && is theme=classic; then
            # A broken shop on purpose: "classic" cannot show the one-page checkout, and customers
            # get this leftover text, with HTTP 200, where the form belongs.
            marker='This is HTML5 Boilerplate'
          elif is checkout=onepage; then
            marker='id="opc-form"'
          else
            marker='id="customer-form"'
          fi
          ;;
      esac
    fi
    visit "$name" "$url" "$want" "$marker"
    if [ "$name" = product ] && [ "$want" = 200 ] && is catalog=off && is stock=in; then
      # The "Add to cart" button of the page: the same request, with the token the page carries.
      token="$(sed -n 's/.*name="token" value="\([0-9a-f]*\)".*/\1/p' "$body" | head -n 1)"
      product_id="$(sed -n 's/.*name="id_product" value="\([0-9]*\)".*/\1/p' "$body" | head -n 1)"
      visit add-to-cart "$SITE_URL/index.php?controller=cart" 200 '"success":true' \
        -d "token=$token" -d "id_product=$product_id" -d qty=1 -d add=1 -d action=update -d ajax=1
    fi
  done <<URLS
$urls
URLS
  rm -f "$jar" "$body"
  return "$bad"
}
