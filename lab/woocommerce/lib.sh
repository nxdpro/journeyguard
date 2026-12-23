#!/usr/bin/env bash
# Shared settings and helpers for the WooCommerce lab. Sourced by the scripts in this folder.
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
LAB_NAME="${JG_LAB_NAME:-jgwoo}"
case "$LAB_NAME" in
  *[!a-z0-9-]*) die "JG_LAB_NAME may only contain lowercase letters, digits and dashes" ;;
  jgwoo*) ;;
  *) die "JG_LAB_NAME must start with jgwoo (for example jgwoo2)" ;;
esac
NET="$LAB_NAME-net"
WP="$LAB_NAME-wp"
DB="$LAB_NAME-db"
MAIL="$LAB_NAME-mail"
WP_VOLUME="$LAB_NAME-wp-data"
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

PORT="$(setting JG_LAB_PORT 8181)"
SMTP_PORT="$(setting JG_LAB_SMTP_PORT 3025)"
IMAP_PORT="$(setting JG_LAB_IMAP_PORT 3143)"
MAIL_API_PORT="$(setting JG_LAB_MAIL_API_PORT 8025)"
WP_IMAGE="$(setting JG_LAB_WP_IMAGE wordpress:latest)"
DB_IMAGE="$(setting JG_LAB_DB_IMAGE mariadb:latest)"
MAIL_IMAGE="$(setting JG_LAB_MAIL_IMAGE greenmail/standalone:latest)"
CACHE="$(setting JG_LAB_CACHE "${XDG_CACHE_HOME:-$HOME/.cache}/journeyguard-lab")"
SITE_URL="http://127.0.0.1:$PORT"
MAIL_API="http://127.0.0.1:$MAIL_API_PORT/api"

# Lab-only accounts. They are public on purpose: nothing here is reachable from outside this machine.
ADMIN_USER='admin'
ADMIN_PASSWORD='lab-admin-pass'
CUSTOMER_USER='customer'
CUSTOMER_PASSWORD='lab-customer-pass'
MAIL_USER='shop@lab.test'
MAIL_PASSWORD='lab-secret'
DB_ROOT_PASSWORD='lab-root'
DB_PASSWORD='lab-wordpress'

# Plugins and the theme the lab installs: "kind slug" lines.
PACKAGES="plugin woocommerce
plugin contact-form-7
plugin cookie-notice
plugin complianz-gdpr
plugin wp-super-cache
theme storefront"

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
      die "$what did not become ready within $limit seconds (see: docker logs $WP, docker logs $DB, docker logs $MAIL)"
    fi
    sleep 0.5
  done
}

# WP-CLI inside the WordPress container, as the web server's user so files it creates stay writable
# for WordPress. The phar lives in the download cache, which is mounted read-only at /jg-cache.
wpcli() {
  docker exec -u www-data -e HOME=/tmp "$WP" \
    php -d memory_limit=512M /jg-cache/wp-cli.phar --path=/var/www/html "$@" </dev/null
}

db_ready() { docker exec "$DB" mariadb -h127.0.0.1 -uroot "-p$DB_ROOT_PASSWORD" -e 'SELECT 1' </dev/null; }
mail_ready() { [ "$(http_code "$MAIL_API/service/readiness")" = 200 ]; }
wp_ready() { [ "$(http_code "$SITE_URL/wp-includes/images/blank.gif")" = 200 ]; }

# The mail server keeps its mailboxes in memory. empty_mailbox throws every message away;
# mailbox_has TEXT is true when a message in the shop's mailbox contains that text.
empty_mailbox() { curl --noproxy '*' -fsS -o /dev/null -X POST "$MAIL_API/mail/purge"; }
mailbox_has() { curl --noproxy '*' -fsS "$MAIL_API/user/$MAIL_USER/messages/INBOX/" | grep -qF -- "$1"; }

# installed: true when up.sh finished building this lab (the last thing it does is save the baseline).
installed() { docker exec "$WP" test -f /jg-snapshot/ready 2>/dev/null; }

# have_snapshot: the same question, asked through a throwaway container, so it can also be answered
# while the lab's own containers are stopped, broken or gone.
have_snapshot() {
  docker volume inspect "$SNAP_VOLUME" >/dev/null 2>&1 &&
    docker run --rm --entrypoint test -v "$SNAP_VOLUME:/jg-snapshot:ro" "$WP_IMAGE" -f /jg-snapshot/ready
}

# Scripts that read or change the site need the lab to be up.
require_lab() {
  local fault
  if [ "$(state "$WP")" != running ] || [ "$(state "$DB")" != running ] || ! installed; then
    fault="$(current_fault)"
    [ "$fault" = healthy ] || die "the shop is broken on purpose ($fault): run break.sh heal first"
    die "the lab is not running: run up.sh first"
  fi
}

# --- containers ------------------------------------------------------------------------------------

create_network_and_volumes() {
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
  docker volume inspect "$SNAP_VOLUME" >/dev/null 2>&1 || docker volume create \
    --label "journeyguard.lab.JG_LAB_PORT=$PORT" \
    --label "journeyguard.lab.JG_LAB_SMTP_PORT=$SMTP_PORT" \
    --label "journeyguard.lab.JG_LAB_IMAP_PORT=$IMAP_PORT" \
    --label "journeyguard.lab.JG_LAB_MAIL_API_PORT=$MAIL_API_PORT" \
    --label "journeyguard.lab.JG_LAB_WP_IMAGE=$WP_IMAGE" \
    --label "journeyguard.lab.JG_LAB_DB_IMAGE=$DB_IMAGE" \
    --label "journeyguard.lab.JG_LAB_MAIL_IMAGE=$MAIL_IMAGE" \
    --label "journeyguard.lab.JG_LAB_CACHE=$CACHE" \
    "$SNAP_VOLUME" >/dev/null
  docker volume inspect "$WP_VOLUME" >/dev/null 2>&1 || docker volume create "$WP_VOLUME" >/dev/null
  docker volume inspect "$DB_VOLUME" >/dev/null 2>&1 || docker volume create "$DB_VOLUME" >/dev/null
}

# The long-running containers only read the snapshot: nothing that goes wrong inside the shop can
# damage the baseline that reset.sh restores.

run_db() {
  # A lab database may lose its last second of writes in a crash: it is restored from the snapshot anyway.
  docker run -d --name "$DB" --network "$NET" --network-alias db \
    -v "$DB_VOLUME:/var/lib/mysql" -v "$SNAP_VOLUME:/jg-snapshot:ro" \
    -e MARIADB_ROOT_PASSWORD="$DB_ROOT_PASSWORD" -e MARIADB_DATABASE=wordpress \
    -e MARIADB_USER=wordpress -e MARIADB_PASSWORD="$DB_PASSWORD" \
    "$DB_IMAGE" --innodb-flush-log-at-trx-commit=0 >/dev/null
}

run_mail() {
  # GreenMail: SMTP on 3025 and IMAP on 3143, one known mailbox; mail to any other address gets a
  # mailbox of its own (login and password are that address). "verbose" puts every SMTP and IMAP
  # conversation in "docker logs".
  docker run -d --name "$MAIL" --network "$NET" --network-alias mail \
    -p "127.0.0.1:$SMTP_PORT:3025" -p "127.0.0.1:$IMAP_PORT:3143" -p "127.0.0.1:$MAIL_API_PORT:8080" \
    -e GREENMAIL_OPTS="-Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=${MAIL_USER%@*}:$MAIL_PASSWORD@${MAIL_USER#*@} -Dgreenmail.users.login=email -Dgreenmail.verbose" \
    "$MAIL_IMAGE" >/dev/null
}

run_wp() {
  # WP_HTTP_BLOCK_EXTERNAL: the lab must not depend on the internet, and WordPress would otherwise
  # wait for update servers on every admin and WP-CLI call.
  # The extra "Listen" lets WordPress reach itself on the public address (WP-Cron, loopback checks):
  # inside the container the site would otherwise only answer on port 80.
  docker run -d --name "$WP" --network "$NET" --network-alias wp \
    -p "127.0.0.1:$PORT:80" \
    -v "$WP_VOLUME:/var/www/html" -v "$SNAP_VOLUME:/jg-snapshot:ro" -v "$CACHE:/jg-cache:ro" \
    -e WORDPRESS_DB_HOST=db -e WORDPRESS_DB_NAME=wordpress \
    -e WORDPRESS_DB_USER=wordpress -e WORDPRESS_DB_PASSWORD="$DB_PASSWORD" \
    -e WORDPRESS_CONFIG_EXTRA="define( 'WP_HTTP_BLOCK_EXTERNAL', true ); define( 'AUTOMATIC_UPDATER_DISABLED', true );" \
    -e JG_LAB_PORT="$PORT" \
    "$WP_IMAGE" sh -c '
      if [ "$JG_LAB_PORT" != 80 ]; then
        printf "Listen %s\n<VirtualHost *:%s>\n\tDocumentRoot /var/www/html\n</VirtualHost>\n" "$JG_LAB_PORT" "$JG_LAB_PORT" \
          > /etc/apache2/conf-enabled/jg-lab-loopback.conf
      fi
      exec docker-entrypoint.sh apache2-foreground' >/dev/null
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

start_containers() {
  create_network_and_volumes
  start "$DB" run_db
  start "$MAIL" run_mail
  wait_for "the database" 120 db_ready
  start "$WP" run_wp
  wait_for "the mail server" 60 mail_ready
  wait_for "WordPress" 120 wp_ready
}

remove_containers() {
  local name
  for name in "$WP" "$DB" "$MAIL"; do
    [ "$(state "$name")" = missing ] || docker rm -f -v "$name" >/dev/null
  done
}

# drop_volume NAME: removes one of the lab's volumes, if it is there.
drop_volume() {
  docker volume inspect "$1" >/dev/null 2>&1 || return 0
  docker volume rm "$1" >/dev/null || die "could not remove the volume $1"
}

# --- snapshot --------------------------------------------------------------------------------------

# The pristine baseline: a dump of the database and a tarball of the whole WordPress folder (core,
# wp-config.php, .htaccess and wp-content), kept in a volume of their own. Written by a throwaway
# container; "ready" is written last and only after a complete dump.
take_snapshot() {
  docker exec "$DB" mariadb-dump -uroot "-p$DB_ROOT_PASSWORD" --databases wordpress --add-drop-database </dev/null |
    docker run --rm -i --entrypoint sh -v "$WP_VOLUME:/var/www/html:ro" -v "$SNAP_VOLUME:/jg-snapshot" "$WP_IMAGE" -c '
      cat > /jg-snapshot/db.sql &&
        tail -n 3 /jg-snapshot/db.sql | grep -q "Dump completed" &&
        tar -C /var/www/html -cf /jg-snapshot/html.tar . &&
        date -u +%Y-%m-%dT%H:%M:%SZ > /jg-snapshot/ready'
}

# Starts again from nothing but the snapshot: new containers, a new database server and a new
# WordPress folder. Nothing changed inside the lab survives that: no setting, no file, no table,
# no database account, no stopped or paused container, no message in the mailbox.
restore_snapshot() {
  have_snapshot || die "there is no baseline to restore: run up.sh"
  remove_containers
  drop_volume "$WP_VOLUME"
  drop_volume "$DB_VOLUME"
  create_network_and_volumes
  run_db
  run_mail
  # While the new database server starts: unpack the saved WordPress folder.
  docker run --rm --entrypoint tar -v "$WP_VOLUME:/var/www/html" -v "$SNAP_VOLUME:/jg-snapshot:ro" "$WP_IMAGE" \
    -C /var/www/html -xpf /jg-snapshot/html.tar
  wait_for "the database" 120 db_ready
  docker exec "$DB" sh -c "mariadb -uroot -p$DB_ROOT_PASSWORD < /jg-snapshot/db.sql"
  run_wp
  wait_for "the mail server" 60 mail_ready
  wait_for "WordPress" 120 wp_ready
}

# --- site state ------------------------------------------------------------------------------------

# break.sh leaves the name of its fault in this file (a file, because the database may be the fault).
FAULT_MARK=/var/www/html/wp-content/jg-lab-fault

# current_fault: the mode break.sh put the shop in, or "healthy". Works while the lab is stopped.
current_fault() {
  docker run --rm --entrypoint cat -v "$WP_VOLUME:/var/www/html:ro" "$WP_IMAGE" "$FAULT_MARK" 2>/dev/null || echo healthy
}

# Switching a variant of a broken shop would mix the two up.
require_healthy() {
  local fault
  fault="$(current_fault)"
  [ "$fault" = healthy ] || die "the shop is broken on purpose ($fault): run break.sh heal first"
}

# site_tool FILE [args]: run one of the PHP tools in site/ through WP-CLI, as the shop's administrator.
site_tool() {
  local file="$1"
  shift
  docker exec "$WP" rm -rf /tmp/jg-lab
  docker cp -q "$LAB_DIR/site" "$WP:/tmp/jg-lab"
  wpcli --user="$ADMIN_USER" eval-file "/tmp/jg-lab/$file" "$@"
}

# page_urls: "name url" lines, the pages a visitor walks through (jg_lab_urls in site/functions.php).
page_urls() { site_tool variant.php urls; }

# check_shop "URLS": visits those pages in order, like one visitor with one cart. Every page must
# answer 200 and be the page it should be; cart and checkout are visited with a product in the cart,
# because WooCommerce sends an empty checkout back to the cart. Prints one line per page.
check_shop() {
  local jar body name url code marker bad=0
  jar="$(mktemp)"
  body="$(mktemp)"
  while read -r name url; do
    [ -n "$name" ] || continue
    case "$name" in
      add-to-cart)
        # The "Add to cart" button of the product page: a POST, which no page cache answers.
        code="$(curl --noproxy '*' -s -o "$body" -m 60 -w '%{http_code}' -b "$jar" -c "$jar" \
          -d "${url#*\?}" -d quantity=1 "${url%%\?*}" || true)"
        ;;
      *)
        code="$(curl --noproxy '*' -s -o "$body" -m 60 -w '%{http_code}' -b "$jar" -c "$jar" "$url" || true)"
        ;;
    esac
    # What only the right page contains: WooCommerce's mark on the <body> of its pages, the form
    # of Contact Form 7, a price in the Store API's answer.
    case "$name" in
      cart) marker='woocommerce-cart' ;;
      checkout) marker='woocommerce-checkout' ;;
      contact) marker='wpcf7-form' ;;
      store-api) marker='"prices"' ;;
      *) marker='</html>' ;;
    esac
    if [ "$code" = 200 ] && grep -q -- "$marker" "$body"; then
      note "ok    $name  $url"
    else
      note "FAIL  $name  $url  (HTTP $code)"
      bad=1
    fi
  done <<URLS
$1
URLS
  rm -f "$jar" "$body"
  if mail_ready; then
    note "ok    mail  SMTP 127.0.0.1:$SMTP_PORT, IMAP 127.0.0.1:$IMAP_PORT"
  else
    note "FAIL  mail  the mail server does not answer"
    bad=1
  fi
  return "$bad"
}
