#!/usr/bin/env bash
# Runs INSIDE the WordPress container as www-data (up.sh feeds it on stdin): installs WordPress, the
# theme and the plugins from the zips in /jg-cache. No step here needs the internet.
set -euo pipefail

# Some WP-CLI commands (wp rewrite) start a second PHP, which does not get the options of the first
# one. A folder with an extra php.ini reaches both: WooCommerce alone fills PHP's usual 128 MB.
mkdir -p /tmp/jg-php
echo 'memory_limit = 512M' >/tmp/jg-php/memory.ini
export PHP_INI_SCAN_DIR=":/tmp/jg-php"

# </dev/null: WP-CLI must not read the rest of this script, which arrives on stdin.
wp() { php /jg-cache/wp-cli.phar --path=/var/www/html "$@" </dev/null; }

wp core install --url="$JG_LAB_URL" --title="Aegean Coffee Co." --skip-email \
  --admin_user="$JG_LAB_ADMIN_USER" --admin_password="$JG_LAB_ADMIN_PASSWORD" --admin_email="$JG_LAB_MAIL_USER"

# What a fresh WordPress brings along and no real shop keeps.
wp post delete 1 2 --force
wp plugin delete hello

wp theme install /jg-cache/storefront.zip --activate
# Installed but switched off: variant.sh turns them on (banner=..., cache=on). Before WooCommerce:
# the first WP-CLI command after WooCommerce was activated may end early, without a word.
wp plugin install /jg-cache/cookie-notice.zip /jg-cache/complianz-gdpr.zip /jg-cache/wp-super-cache.zip
wp plugin install /jg-cache/woocommerce.zip /jg-cache/contact-form-7.zip --activate

wp rewrite structure '/%postname%/'
wp rewrite flush

# WP-CLI can report success and install nothing, and the snapshot would keep that gap for good.
for plugin in cookie-notice complianz-gdpr wp-super-cache woocommerce contact-form-7; do
  wp plugin is-installed "$plugin" || {
    echo "the plugin $plugin was not installed" >&2
    exit 1
  }
done
