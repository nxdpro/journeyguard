#!/usr/bin/env bash
# Runs WP-CLI inside the lab's WordPress container, as the web server's user.
#
#   wp.sh plugin list
#   wp.sh option get woocommerce_currency
#   wp.sh plugin deactivate contact-form-7
#   wp.sh wc payment_gateway update vivawallet_native --enabled=false --user=admin
#   wp.sh shell                       an interactive PHP prompt inside WordPress
#
# The WordPress image has no database client, so "wp db ..." does not work here. For SQL:
#   docker exec -i jgwoo-db mariadb -uroot -plab-root wordpress -e 'SHOW TABLES'
set -euo pipefail
# shellcheck source=lab/woocommerce/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

[ "$(state "$WP")" = running ] || die "the lab is not running: run up.sh first"

# -i hands this script's input to WP-CLI (wp.sh eval-file - <script.php). In a "while read" loop,
# call it with </dev/null or it eats the loop's input.
flags=(-i)
if [ -t 0 ] && [ -t 1 ]; then
  flags=(-it)
fi
exec docker exec "${flags[@]}" -u www-data -e HOME=/tmp "$WP" \
  php -d memory_limit=512M /jg-cache/wp-cli.phar --path=/var/www/html "$@"
