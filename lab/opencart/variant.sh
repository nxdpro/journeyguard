#!/usr/bin/env bash
# Switches the lab shops between the forms real shops come in, one dimension at a time, checks that
# they still answer as they should and prints the resulting state.
#
#   variant.sh status                   the current value of every dimension, for both shops
#   variant.sh urls=friendly            switch both shops
#   variant.sh v3 urls=friendly lang=el switch only OpenCart 3 (or v4), several one after the other
#
# Dimensions (the first value is the baseline: what up.sh builds and reset.sh restores):
#   urls=plain|friendly        index.php?route=product/product&product_id=40, or /iphone ("SEO URLs")
#   lang=en|el|both            English, Greek, or both
#   guest=on|off               anyone can buy, or an account is required
#   stock=in|out               in stock (except product 49, always sold out), or everything sold out
#   payments=on|off            bank transfer and cash on delivery, or no payment method at all
#   maintenance=off|on         the shop is closed for everybody (HTTP 503)
set -euo pipefail

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }
case "${1:-help}" in
  help | -h | --help)
    usage
    exit 0
    ;;
esac

# shellcheck source=lab/opencart/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
# shellcheck source=lab/opencart/check.sh
. "$LAB_DIR/check.sh"
require_lab

case "$1" in
  v3 | v4)
    SHOPS="$1"
    shift
    [ $# -gt 0 ] || set -- status
    ;;
esac

print_status() {
  local shop
  for shop in $SHOPS; do note "$shop  $(site_tool "$shop" status | tr '\n' ' ')"; done
}

if [ "$1" = status ]; then
  print_status
  exit 0
fi

for pair in "$@"; do
  case "$pair" in
    urls=plain | urls=friendly | lang=en | lang=el | lang=both | guest=on | guest=off) ;;
    stock=in | stock=out | payments=on | payments=off | maintenance=off | maintenance=on) ;;
    *) die "unknown variant '$pair' (run: variant.sh help)" ;;
  esac
done

for shop in $SHOPS; do
  for pair in "$@"; do
    say "$shop $pair"
    site_tool "$shop" set "${pair%%=*}" "${pair#*=}"
  done
done

say "Checking"
check_shops || die "a shop is not healthy after this switch (reset.sh restores the baseline)"
say "The lab is now"
print_status
