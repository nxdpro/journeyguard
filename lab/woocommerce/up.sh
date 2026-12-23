#!/usr/bin/env bash
# Builds the lab on the first run (a few minutes) and brings it back on later runs (seconds):
# a real WordPress + WooCommerce shop on http://127.0.0.1:8181 with its own database and mail server.
# Safe to run again at any time: an installed lab is started and checked, never rebuilt or reset.
#
#   up.sh             build or start the lab
#   up.sh --rebuild   throw the lab away and build it again from scratch (same settings)
#
# Settings come from the environment (or from the file JG_LAB_ENV points to), see README.md.
set -euo pipefail
# shellcheck source=lab/woocommerce/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

case "${1:-}" in
  '') ;;
  --rebuild)
    # down.sh forgets the settings with the volumes, so hand the current ones to the new run.
    export JG_LAB_PORT="$PORT" JG_LAB_SMTP_PORT="$SMTP_PORT" JG_LAB_IMAP_PORT="$IMAP_PORT" JG_LAB_MAIL_API_PORT="$MAIL_API_PORT"
    export JG_LAB_WP_IMAGE="$WP_IMAGE" JG_LAB_DB_IMAGE="$DB_IMAGE" JG_LAB_MAIL_IMAGE="$MAIL_IMAGE" JG_LAB_CACHE="$CACHE"
    "$LAB_DIR/down.sh"
    exec "$LAB_DIR/up.sh"
    ;;
  *)
    sed -n '2,9s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"
    exit 2
    ;;
esac

# fetch URL NAME: download into the cache folder, unless the file is already there.
fetch() {
  [ -s "$CACHE/$2" ] && return 0
  note "downloading $2"
  curl -fsSL --retry 2 -o "$CACHE/$2.part" "$1" && mv "$CACHE/$2.part" "$CACHE/$2"
}

# Everything is downloaded on this machine and handed to the containers read-only:
# the containers themselves never need the internet.
download_packages() {
  local kind slug
  mkdir -p "$CACHE"
  fetch https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar wp-cli.phar ||
    die "could not download WP-CLI into $CACHE"
  while read -r kind slug; do
    fetch "https://downloads.wordpress.org/$kind/$slug.latest-stable.zip" "$slug.zip" ||
      die "could not download the $kind $slug into $CACHE"
  done <<EOF
$PACKAGES
EOF
}

# Greek language packs are published per version, so the site says which ones it needs (versions.php).
install_greek() {
  local path file folder name missing=""
  docker exec -u www-data "$WP" mkdir -p /var/www/html/wp-content/languages/plugins /var/www/html/wp-content/languages/themes
  while read -r path file folder name; do
    if fetch "https://downloads.wordpress.org/translation/$path/el.zip" "$file" 2>/dev/null; then
      docker exec -u www-data "$WP" php -r '
        $zip = new ZipArchive();
        if ( true !== $zip->open( $argv[1] ) || ! $zip->extractTo( $argv[2] ) ) {
          fwrite( STDERR, "cannot unpack $argv[1]\n" );
          exit( 1 );
        }' "/jg-cache/$file" "/var/www/html/wp-content/languages/$folder" </dev/null
    else
      missing="$missing $name"
    fi
  done <<EOF
$(site_tool versions.php)
EOF
  [ -z "$missing" ] || note "no Greek translation is published for:$missing (their own texts stay in English)"
}

# The shop must really deliver mail before the baseline is saved: WordPress sends one message and
# it has to turn up in the mailbox. Leaves the mailbox empty; WooCommerce filled it with notices
# ("payment gateway enabled") while the shop was being set up.
check_mail() {
  empty_mailbox
  wpcli eval 'exit( wp_mail( get_option( "admin_email" ), "Lab mail check", "Sent by up.sh." ) ? 0 : 1 );' ||
    die "WordPress could not hand a message to the mail server (see: docker logs $MAIL)"
  wait_for "the test message in the mailbox" 30 mailbox_has "Lab mail check"
  empty_mailbox
}

install_site() {
  local log
  log="$(mktemp "${TMPDIR:-/tmp}/jg-lab-install.XXXXXX")"
  say "Installing WordPress, Storefront, WooCommerce and the other plugins"
  docker exec -i -u www-data -e HOME=/tmp -e JG_LAB_URL="$SITE_URL" -e JG_LAB_ADMIN_USER="$ADMIN_USER" \
    -e JG_LAB_ADMIN_PASSWORD="$ADMIN_PASSWORD" -e JG_LAB_MAIL_USER="$MAIL_USER" \
    "$WP" bash -s <"$LAB_DIR/site/install.sh" >"$log" 2>&1 || {
    cat "$log" >&2
    die "the installation failed (output above)"
  }
  docker exec -u www-data "$WP" mkdir -p /var/www/html/wp-content/mu-plugins
  docker cp -q "$LAB_DIR/site/mu-plugins/." "$WP:/var/www/html/wp-content/mu-plugins/"
  docker exec "$WP" chown -R www-data:www-data /var/www/html/wp-content/mu-plugins

  say "Installing the Greek translations"
  install_greek

  say "Creating the shop: products, pages, contact form, payments, shipping"
  site_tool seed.php "$CUSTOMER_USER" "$CUSTOMER_PASSWORD" >>"$log" 2>&1 || {
    cat "$log" >&2
    die "creating the shop failed (output above)"
  }
  # Let WordPress and WooCommerce finish the background jobs a new install queues, so they do not
  # run in the middle of a test later.
  wpcli cron event run --due-now >>"$log" 2>&1 || true
  wpcli action-scheduler run >>"$log" 2>&1 || true

  say "Sending a test email through the shop"
  check_mail

  say "Saving the baseline snapshot"
  take_snapshot
  rm -f "$log"
}

# True when an earlier run stopped half-way: WordPress or WooCommerce is there, the snapshot is not.
unfinished() {
  wpcli core is-installed >/dev/null 2>&1 ||
    docker exec "$WP" test -d /var/www/html/wp-content/plugins/woocommerce 2>/dev/null
}

summary() {
  say "The lab is up"
  note "shop      $SITE_URL/"
  note "admin     $SITE_URL/wp-admin/  ($ADMIN_USER / $ADMIN_PASSWORD)"
  note "customer  $SITE_URL/my-account/  ($CUSTOMER_USER / $CUSTOMER_PASSWORD)"
  note "mailbox   $MAIL_USER / $MAIL_PASSWORD  (IMAP 127.0.0.1:$IMAP_PORT, SMTP 127.0.0.1:$SMTP_PORT, or mail.sh)"
  note "variants  $(site_tool variant.php status | tr '\n' ' ')"
  note "next      variant.sh help, break.sh help, reset.sh, down.sh (README.md)"
}

say "Lab \"$LAB_NAME\" on $SITE_URL (downloads in $CACHE)"
download_packages
say "Starting MariaDB, GreenMail and WordPress"
start_containers
if ! installed; then
  if unfinished; then
    say "Found an unfinished installation: starting again from scratch"
    remove_containers
    drop_volume "$WP_VOLUME"
    drop_volume "$DB_VOLUME"
    start_containers
  fi
  install_site
fi

fault="$(current_fault)"
if [ "$fault" != healthy ]; then
  say "The lab is running, and broken on purpose: $fault (break.sh heal repairs it)"
  exit 0
fi
say "Checking the shop"
urls="$(page_urls)" || die "WordPress does not answer (see: docker logs $WP); reset.sh restores the baseline"
check_shop "$urls" || die "the lab is running but the shop is not healthy; reset.sh restores the baseline"
summary
