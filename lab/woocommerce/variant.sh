#!/usr/bin/env bash
# Switches the lab shop between the forms real shops come in, one dimension at a time, checks that
# the shop still answers and prints the resulting state.
#
#   variant.sh status                   the current value of every dimension
#   variant.sh urls                     the shop's addresses as they are right now
#   variant.sh checkout=classic         switch one dimension
#   variant.sh theme=block lang=el      or several, one after the other
#
# Dimensions (the first value is the baseline: what up.sh builds and reset.sh restores):
#   checkout=blocks|classic               cart and checkout built with blocks, or with the older shortcodes
#   theme=storefront|block                Storefront, or the block theme that ships with WordPress
#   lang=en|el                            the whole shop in English, or in Greek
#   slugs=en|el                           /cart/ and /checkout/, or /kalathi/ and /tameio/
#   banner=none|cookie-notice|complianz   a cookie banner that a new visitor really gets
#   cache=off|on                          WP Super Cache with page caching switched on
#   guest=on|off                          anyone can buy, or an account is required
#   shape=normal|...                      an unusual shop that is healthy all the same:
#         only-variable                     every product has options to choose (size, grind)
#         sold-individually                 one piece per order, no quantity box
#         required-addon                    the first product needs a text before it can be bought
#         prices-after-login                a catalogue: visitors see no prices and cannot buy
#         only-virtual                      nothing to deliver, so the checkout has no shipping step
#         currency-switcher                 two currency switchers above every page
#
# break.sh breaks the shop on purpose, in any of these variants.
set -euo pipefail

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }
case "${1:-help}" in
  help | -h | --help)
    usage
    exit 0
    ;;
esac

# shellcheck source=lab/woocommerce/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_lab

case "$1" in
  status)
    site_tool variant.php status
    exit 0
    ;;
  urls)
    page_urls
    exit 0
    ;;
esac

for pair in "$@"; do
  case "$pair" in
    checkout=blocks | checkout=classic | theme=storefront | theme=block | lang=en | lang=el) ;;
    slugs=en | slugs=el | banner=none | banner=cookie-notice | banner=complianz) ;;
    cache=off | cache=on | guest=on | guest=off) ;;
    shape=normal | shape=only-variable | shape=sold-individually | shape=required-addon) ;;
    shape=prices-after-login | shape=only-virtual | shape=currency-switcher) ;;
    *) die "unknown variant '$pair' (run: variant.sh help)" ;;
  esac
done

require_healthy
for pair in "$@"; do
  dimension="${pair%%=*}"
  say "$pair"
  site_tool variant.php set "$dimension" "${pair#*=}"
  # A new site language, or a plugin that was just switched on, only takes full effect in the next
  # PHP process: the second half of these switches runs there.
  case "$dimension" in
    lang | banner | cache) site_tool variant.php finish "$dimension" ;;
  esac
done

say "Checking the shop"
check_shop "$(page_urls)" || die "the shop is not healthy after this switch (reset.sh restores the baseline)"
say "The lab is now"
site_tool variant.php status
