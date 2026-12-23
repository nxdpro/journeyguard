#!/usr/bin/env bash
# Shared settings and helpers for the OpenCart lab. Sourced by the scripts in this folder.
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
LAB_NAME="${JG_LAB_NAME:-jgoc}"
case "$LAB_NAME" in
  *[!a-z0-9-]*) die "JG_LAB_NAME may only contain lowercase letters, digits and dashes" ;;
  jgoc*) ;;
  *) die "JG_LAB_NAME must start with jgoc (for example jgoc2)" ;;
esac
NET="$LAB_NAME-net"
DB="$LAB_NAME-db"
DB_VOLUME="$LAB_NAME-db-data"
SNAP_VOLUME="$LAB_NAME-snapshot"

# The two shops. Everything that differs between them is looked up by this short name.
SHOPS="v4 v3"
container() { printf '%s-%s\n' "$LAB_NAME" "$1"; }
shop_volume() { printf '%s-%s-data\n' "$LAB_NAME" "$1"; }
database() { printf 'opencart_%s\n' "$1"; }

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

PORT4="$(setting JG_LAB_PORT4 8381)"
PORT3="$(setting JG_LAB_PORT3 8382)"
VERSION4="$(setting JG_LAB_OPENCART4 4.1.0.4)"
VERSION3="$(setting JG_LAB_OPENCART3 3.0.5.1)"
# Only used as Apache with PHP and the extensions OpenCart needs (mysqli, gd, zip): the official
# WordPress image has them all, so nothing has to be compiled. WordPress itself is never started.
PHP_IMAGE="$(setting JG_LAB_PHP_IMAGE wordpress:php8.3-apache)"
DB_IMAGE="$(setting JG_LAB_DB_IMAGE mariadb:latest)"
CACHE="$(setting JG_LAB_CACHE "${XDG_CACHE_HOME:-$HOME/.cache}/journeyguard-lab")"
case "$VERSION4" in 4.*) ;; *) die "JG_LAB_OPENCART4 must be a version 4 (for example 4.1.0.4)" ;; esac
case "$VERSION3" in 3.*) ;; *) die "JG_LAB_OPENCART3 must be a version 3 (for example 3.0.5.1)" ;; esac

version() { case "$1" in v4) printf '%s\n' "$VERSION4" ;; v3) printf '%s\n' "$VERSION3" ;; esac; }
port() { case "$1" in v4) printf '%s\n' "$PORT4" ;; v3) printf '%s\n' "$PORT3" ;; esac; }
site_url() { printf 'http://127.0.0.1:%s\n' "$(port "$1")"; }

# Lab-only accounts. They are public on purpose: nothing here is reachable from outside this machine.
ADMIN_USER='admin'
ADMIN_EMAIL='admin@lab.test'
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
      die "$what did not become ready within $limit seconds (see: docker logs $DB, docker logs $(container v4), docker logs $(container v3))"
    fi
    sleep 0.5
  done
}

# sql SHOP: runs the statements on standard input, prints tab-separated rows.
sql() { docker exec -i "$DB" mariadb -uroot "-p$DB_ROOT_PASSWORD" -N -B "$(database "$1")"; }

db_ready() { docker exec "$DB" mariadb -h127.0.0.1 -uroot "-p$DB_ROOT_PASSWORD" -e 'SELECT 1' </dev/null; }

# installed: true when up.sh finished building this lab (the last thing it does is save the baseline).
installed() { docker exec "$(container v4)" test -f /jg-snapshot/ready 2>/dev/null; }

# have_snapshot: the same question, asked through a throwaway container, so it can also be answered
# while the lab's own containers are stopped, broken or gone.
have_snapshot() {
  docker volume inspect "$SNAP_VOLUME" >/dev/null 2>&1 &&
    docker run --rm --entrypoint test -v "$SNAP_VOLUME:/jg-snapshot:ro" "$PHP_IMAGE" -f /jg-snapshot/ready
}

# Scripts that read or change the shops need the lab to be up.
require_lab() {
  local shop
  for shop in $SHOPS; do
    [ "$(state "$(container "$shop")")" = running ] || die "the lab is not running: run up.sh first"
  done
  if [ "$(state "$DB")" != running ] || ! installed; then
    die "the lab is not running: run up.sh first"
  fi
}

# --- downloads --------------------------------------------------------------------------------------

# The containers have no internet, so this machine fetches OpenCart's own release files, once.
ZIPS="$CACHE/opencart"

fetch_releases() {
  local shop release
  mkdir -p "$ZIPS"
  for shop in $SHOPS; do
    release="$(version "$shop")"
    [ -s "$ZIPS/opencart-$release.zip" ] && continue
    note "downloading OpenCart $release"
    curl -fsSL --retry 3 -o "$ZIPS/opencart-$release.zip.part" \
      "https://github.com/opencart/opencart/releases/download/$release/opencart-$release.zip" ||
      die "could not download OpenCart $release from github.com"
    mv "$ZIPS/opencart-$release.zip.part" "$ZIPS/opencart-$release.zip"
  done
}

# --- containers ------------------------------------------------------------------------------------

create_network_and_volumes() {
  local shop
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
  docker volume inspect "$SNAP_VOLUME" >/dev/null 2>&1 || docker volume create \
    --label "journeyguard.lab.JG_LAB_PORT4=$PORT4" \
    --label "journeyguard.lab.JG_LAB_PORT3=$PORT3" \
    --label "journeyguard.lab.JG_LAB_OPENCART4=$VERSION4" \
    --label "journeyguard.lab.JG_LAB_OPENCART3=$VERSION3" \
    --label "journeyguard.lab.JG_LAB_PHP_IMAGE=$PHP_IMAGE" \
    --label "journeyguard.lab.JG_LAB_DB_IMAGE=$DB_IMAGE" \
    --label "journeyguard.lab.JG_LAB_CACHE=$CACHE" \
    "$SNAP_VOLUME" >/dev/null
  docker volume inspect "$DB_VOLUME" >/dev/null 2>&1 || docker volume create "$DB_VOLUME" >/dev/null
  for shop in $SHOPS; do
    docker volume inspect "$(shop_volume "$shop")" >/dev/null 2>&1 || docker volume create "$(shop_volume "$shop")" >/dev/null
  done
}

# The long-running containers only read the snapshot: nothing that goes wrong inside a shop can
# damage the baseline that reset.sh restores.

run_db() {
  # A lab database may lose its last second of writes in a crash: it is restored from the snapshot anyway.
  docker run -d --name "$DB" --network "$NET" --network-alias db \
    -v "$DB_VOLUME:/var/lib/mysql" -v "$SNAP_VOLUME:/jg-snapshot:ro" \
    -e MARIADB_ROOT_PASSWORD="$DB_ROOT_PASSWORD" \
    "$DB_IMAGE" --innodb-flush-log-at-trx-commit=0 >/dev/null
}

run_shop() { # run_shop SHOP
  # --dns 127.0.0.1: nothing outside the lab can be looked up, so a call to somebody else's server
  # (currency rates, the marketplace) fails at once instead of waiting for an answer.
  # The extra "Listen" lets the shop reach itself on its public address, which the back office does.
  # /server-ok is a plain file outside the shop: it answers as soon as Apache runs, whatever the
  # state of the shop.
  docker run -d --name "$(container "$1")" --network "$NET" --dns 127.0.0.1 \
    -p "127.0.0.1:$(port "$1"):80" \
    -v "$(shop_volume "$1"):/var/www/html" -v "$SNAP_VOLUME:/jg-snapshot:ro" \
    -e JG_LAB_PORT="$(port "$1")" \
    --entrypoint sh "$PHP_IMAGE" -c '
      if [ "$JG_LAB_PORT" != 80 ]; then echo "Listen $JG_LAB_PORT"; fi > /etc/apache2/conf-enabled/jg-lab.conf
      echo ok > /var/www/server-ok
      echo "Alias /server-ok /var/www/server-ok" >> /etc/apache2/conf-enabled/jg-lab.conf
      a2enmod -q rewrite headers
      exec apache2-foreground' >/dev/null
}

# start NAME command...: create the container with the command, or start it again if it is stopped or paused.
start() {
  local name="$1"
  shift
  case "$(state "$name")" in
    running) ;;
    paused) docker unpause "$name" >/dev/null ;;
    missing) "$@" ;;
    *) docker start "$name" >/dev/null ;;
  esac
}

# web_up SHOP: true when the web server answers; gives up at once when the container has stopped.
web_up() {
  [ "$(state "$(container "$1")")" = running ] || {
    docker logs --tail 30 "$(container "$1")" >&2 || true
    die "the container $(container "$1") stopped (its last messages are above)"
  }
  [ "$(http_code "$(site_url "$1")/server-ok")" = 200 ]
}

start_containers() {
  local shop
  create_network_and_volumes
  start "$DB" run_db
  for shop in $SHOPS; do start "$(container "$shop")" run_shop "$shop"; done
  wait_for "the database" 120 db_ready
  for shop in $SHOPS; do wait_for "the web server of $shop" 60 web_up "$shop"; done
}

remove_containers() {
  local name
  for name in "$(container v4)" "$(container v3)" "$DB"; do
    [ "$(state "$name")" = missing ] || docker rm -f -v "$name" >/dev/null
  done
}

# drop_volume NAME: removes one of the lab's volumes, if it is there.
drop_volume() {
  docker volume inspect "$1" >/dev/null 2>&1 || return 0
  docker volume rm "$1" >/dev/null || die "could not remove the volume $1"
}

drop_shop_data() {
  local shop
  for shop in $SHOPS; do drop_volume "$(shop_volume "$shop")"; done
  drop_volume "$DB_VOLUME"
}

# --- snapshot --------------------------------------------------------------------------------------

# The pristine baseline: a dump of both databases and a tarball of each shop's folder, kept in a
# volume of their own. Written by throwaway containers; "ready" is written last.
take_snapshot() {
  local shop
  docker exec "$DB" mariadb-dump -uroot "-p$DB_ROOT_PASSWORD" --add-drop-database \
    --databases "$(database v4)" "$(database v3)" </dev/null |
    docker run --rm -i --entrypoint sh -v "$SNAP_VOLUME:/jg-snapshot" "$PHP_IMAGE" -c '
      cat > /jg-snapshot/db.sql && tail -n 3 /jg-snapshot/db.sql | grep -q "Dump completed"'
  for shop in $SHOPS; do
    docker run --rm --entrypoint tar -v "$(shop_volume "$shop"):/shop:ro" -v "$SNAP_VOLUME:/jg-snapshot" \
      "$PHP_IMAGE" -C /shop -cf "/jg-snapshot/$shop.tar" .
  done
  docker run --rm --entrypoint sh -v "$SNAP_VOLUME:/jg-snapshot" "$PHP_IMAGE" -c 'date -u +%Y-%m-%dT%H:%M:%SZ > /jg-snapshot/ready'
}

# Starts again from nothing but the snapshot: new containers, a new database server and new shop
# folders. Nothing changed inside the lab survives that: no setting, no file, no cart, no order,
# no stopped or paused container.
restore_snapshot() {
  local shop
  have_snapshot || die "there is no baseline to restore: run up.sh"
  remove_containers
  drop_shop_data
  create_network_and_volumes
  run_db
  # While the new database server starts: unpack the saved folders.
  for shop in $SHOPS; do
    docker run --rm --entrypoint tar -v "$(shop_volume "$shop"):/shop" -v "$SNAP_VOLUME:/jg-snapshot:ro" \
      "$PHP_IMAGE" -C /shop -xpf "/jg-snapshot/$shop.tar"
  done
  wait_for "the database" 120 db_ready
  docker exec "$DB" sh -c "mariadb -uroot -p$DB_ROOT_PASSWORD < /jg-snapshot/db.sql"
  start_containers
}

# --- shop state ------------------------------------------------------------------------------------

# site_tool SHOP ARGS...: site/tool.php inside that shop's container.
site_tool() {
  local name
  name="$(container "$1")"
  shift
  docker exec "$name" mkdir -p /opt/jg-lab
  docker cp -q "$LAB_DIR/site/tool.php" "$name:/opt/jg-lab/tool.php"
  docker cp -q "$LAB_DIR/site/greek.php" "$name:/opt/jg-lab/greek.php"
  docker exec -u www-data "$name" php /opt/jg-lab/tool.php "$@" </dev/null
}
