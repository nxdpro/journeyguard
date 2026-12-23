#!/usr/bin/env bash
# Runs PrestaShop's console inside the lab, or a line of SQL on its database.
#
#   console.sh list prestashop
#   console.sh prestashop:module disable ps_wirepayment
#   console.sh prestashop:config get PS_GUEST_CHECKOUT_ENABLED
#   console.sh cache:clear
#   console.sh sql 'SELECT id_cart, id_guest, id_customer FROM ps_cart ORDER BY 1 DESC LIMIT 5'
set -euo pipefail
# shellcheck source=lab/prestashop/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

[ "$(state "$SHOP")" = running ] || die "the lab is not running: run up.sh first"
if [ "${1:-}" = sql ]; then
  [ $# -eq 2 ] || die "usage: console.sh sql 'SELECT ...'"
  exec docker exec "$DB" mariadb -uroot "-p$DB_ROOT_PASSWORD" prestashop -e "$2"
fi
console "$@"
