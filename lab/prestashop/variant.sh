#!/usr/bin/env bash
# Switches the lab shop between the forms real shops come in, one dimension at a time, checks that
# the shop still answers as it should and prints the resulting state.
#
#   variant.sh status                   the current value of every dimension
#   variant.sh urls                     the shop's addresses as they are right now
#   variant.sh theme=classic            switch one dimension
#   variant.sh urls=plain lang=el       or several, one after the other
#
# Dimensions (the first value is the baseline: what up.sh builds and reset.sh restores):
#   theme=hummingbird|classic      the two themes PrestaShop 9 ships; "classic" is what most shops of 1.7 and 8 use
#   checkout=steps|onepage         the checkout in steps, or the one-page checkout that came with 9.2
#                                  (theme=classic with checkout=onepage is a shop that is really broken:
#                                  PrestaShop allows it, and the checkout page has no form)
#   urls=friendly|plain            /cart and /order, or index.php?controller=cart and ...=order
#   lang=en|el|both                English, Greek, or both (the Greek addresses then start with /el/)
#   guest=on|off                   anyone can buy, or an account is required
#   stock=in|out                   everything in stock, or everything sold out
#   catalog=off|on                 catalog mode: products without a price and without a cart
#   maintenance=off|on             the shop is closed for everybody (HTTP 503)
set -euo pipefail

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }
case "${1:-help}" in
  help | -h | --help)
    usage
    exit 0
    ;;
esac

# shellcheck source=lab/prestashop/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
require_lab

case "$1" in
  status)
    site_tool status
    exit 0
    ;;
  urls)
    page_urls
    exit 0
    ;;
esac

for pair in "$@"; do
  case "$pair" in
    theme=hummingbird | theme=classic | checkout=steps | checkout=onepage | urls=friendly | urls=plain) ;;
    lang=en | lang=el | lang=both | guest=on | guest=off | stock=in | stock=out) ;;
    catalog=off | catalog=on | maintenance=off | maintenance=on) ;;
    *) die "unknown variant '$pair' (run: variant.sh help)" ;;
  esac
done

for pair in "$@"; do
  say "$pair"
  site_tool set "${pair%%=*}" "${pair#*=}"
done

say "Checking the shop"
check_shop || die "the shop is not healthy after this switch (reset.sh restores the baseline)"
clean_visits
say "The lab is now"
site_tool status
