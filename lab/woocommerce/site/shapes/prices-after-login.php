<?php
/**
 * Plugin Name: JourneyGuard lab: prices only after login
 * Description: Lab only. A wholesale catalogue: visitors see the products and "Log in to see prices"; only customers with an account get prices and the cart.
 *
 * @package JourneyGuard\Lab
 */

add_filter(
	'woocommerce_get_price_html',
	function ( $html ) {
		return is_user_logged_in() ? $html : '<a href="' . esc_url( wc_get_page_permalink( 'myaccount' ) ) . '">Log in to see prices</a>';
	}
);
foreach ( array( 'woocommerce_is_purchasable', 'woocommerce_variation_is_purchasable' ) as $filter ) {
	add_filter(
		$filter,
		function ( $purchasable ) {
			return is_user_logged_in() ? $purchasable : false;
		}
	);
}
