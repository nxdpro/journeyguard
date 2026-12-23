#!/usr/bin/env bash
# Runs a line of SQL on a lab shop's database, or a command inside its container.
#
#   console.sh v4 sql 'SELECT order_id, order_status_id, email FROM oc_order'
#   console.sh v3 sql "UPDATE oc_setting SET value = 0 WHERE \`key\` = 'payment_cod_status'"
#   console.sh v3 log                 the shop's own error log
#   console.sh v4 run ls -la system/storage
set -euo pipefail
# shellcheck source=lab/opencart/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

usage() {
  sed -n '2,7s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"
  exit 2
}
shop="${1:-}"
case "$shop" in v3 | v4) ;; *) usage ;; esac
[ "$(state "$(container "$shop")")" = running ] || die "the lab is not running: run up.sh first"
case "${2:-}" in
  sql)
    [ $# -eq 3 ] || usage
    # OpenCart keeps some settings in files for an hour: without them the next visit sees the change.
    docker exec "$DB" mariadb -uroot "-p$DB_ROOT_PASSWORD" "$(database "$shop")" -e "$3"
    docker exec "$(container "$shop")" sh -c 'rm -f /var/www/html/system/storage/cache/cache.*'
    ;;
  log) docker exec "$(container "$shop")" sh -c 'cat /var/www/html/system/storage/logs/*.log 2>/dev/null' || true ;;
  run)
    shift 2
    [ $# -gt 0 ] || usage
    docker exec -u www-data "$(container "$shop")" "$@"
    ;;
  *) usage ;;
esac
