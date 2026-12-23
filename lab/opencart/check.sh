#!/usr/bin/env bash
# The health check of the OpenCart lab, sourced after lib.sh: walks through each shop like one
# visitor with one cart and compares every page with what it should be in the current variant.

check_shops() {
  local shop bad=0
  for shop in $SHOPS; do check_shop "$shop" || bad=1; done
  return "$bad"
}

check_shop() { # check_shop SHOP
  local shop="$1" base current jar body bad=0 want=200 method="cart/add" product_page="product-product" link words
  base="$(site_url "$shop")"
  current="$(site_tool "$shop" status)" || return 1
  is() { printf '%s\n' "$current" | grep -qx "$1"; }
  jar="$(mktemp)"
  body="$(mktemp)"
  # The two versions name the same things differently.
  if [ "$shop" = v4 ]; then
    method="cart.add"
    product_page="product-info"
  fi
  visit() { # visit NAME URL WANTED_CODE MARKER [curl arguments]
    local what="$1" where="$2" wanted="$3" mark="$4" answer code final
    shift 4
    answer="$(curl --noproxy '*' -s -L -o "$body" -m 90 -w '%{http_code} %{url_effective}' -b "$jar" -c "$jar" "$@" "$where" || true)"
    code="${answer%% *}"
    final="${answer#* }"
    if [ "$code" = "$wanted" ] && grep -qF -- "$mark" "$body"; then
      note "ok    $shop $what  $where$([ "$final" = "$where" ] || printf ' -> %s' "$final")"
    else
      note "FAIL  $shop $what  $where  (HTTP $code, wanted $wanted with $mark)"
      bad=1
    fi
  }

  if is maintenance=on; then
    # Everything is closed, the checkout included.
    want=503
    visit home "$base/" "$want" 'id="common-maintenance"'
    visit checkout "$base/index.php?route=checkout/checkout" "$want" 'id="common-maintenance"'
  else
    words='Shopping Cart'
    if is lang=el; then words='Καλάθι αγορών'; fi
    visit home "$base/" "$want" 'id="common-home"'
    grep -qF "$words" "$body" || {
      note "FAIL  $shop home does not say \"$words\""
      bad=1
    }
    visit category "$base/index.php?route=product/category&path=20" "$want" 'id="product-category"'
    # The first product of the page, at the address the shop itself prints.
    link="$(sed -n 's/.*<div class="image"><a href="\([^"]*\)".*/\1/p' "$body" | head -n 1 | sed 's/&amp;/\&/g')"
    if is urls=friendly; then
      case "$link" in
        '' | *route=*)
          note "FAIL  $shop friendly addresses are on, but the category links to \"$link\""
          bad=1
          ;;
      esac
    fi
    visit product "${link:-$base/no-product-link}" "$want" "id=\"$product_page\""
    visit login "$base/index.php?route=account/login" "$want" 'id="account-login"'
    # Product 40 (iPhone) has no options. OpenCart accepts it in the cart even when it is sold out;
    # the checkout is what then sends the visitor back to the cart.
    visit add-to-cart "$base/index.php?route=checkout/$method" "$want" '"success":' -d product_id=40 -d quantity=1
    visit cart "$base/index.php?route=checkout/cart" "$want" 'iPhone'
    if is stock=out; then
      visit checkout "$base/index.php?route=checkout/checkout" "$want" 'id="checkout-cart"'
    else
      visit checkout "$base/index.php?route=checkout/checkout" "$want" 'id="checkout-checkout"'
      # Where the choice "guest or account" lives: OpenCart 3 loads it into the page afterwards.
      [ "$shop" = v4 ] || visit checkout-options "$base/index.php?route=checkout/login" "$want" 'id="button-account"'
      if grep -qE 'id="input-guest"|name="account" value="guest"' "$body"; then link=on; else link=off; fi
      is "guest=$link" || {
        note "FAIL  $shop the checkout shows guest=$link"
        bad=1
      }
    fi
  fi
  rm -f "$jar" "$body"
  # What the check itself left behind: its cart, its session.
  site_tool "$shop" clean || bad=1
  return "$bad"
}
