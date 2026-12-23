<?php
/**
 * Plugin Name: JourneyGuard lab: two currency switchers in the header
 * Description: Lab only. A list and a drop-down form, as currency plugins print them, above every page. Prices follow the choice.
 *
 * @package JourneyGuard\Lab
 */

/** Currency => units per euro. */
function jg_lab_rates() {
	return array(
		'EUR' => 1,
		'USD' => 1.1,
		'GBP' => 0.85,
	);
}
/** The visitor's currency, from the address or the cookie. */
function jg_lab_currency() {
	// phpcs:ignore WordPress.Security
	$wanted = isset( $_REQUEST['currency'] ) ? $_REQUEST['currency'] : ( isset( $_COOKIE['jg_lab_currency'] ) ? $_COOKIE['jg_lab_currency'] : 'EUR' );
	return is_string( $wanted ) && isset( jg_lab_rates()[ $wanted ] ) ? $wanted : 'EUR';
}
add_action(
	'init',
	function () {
		if ( isset( $_REQUEST['currency'] ) && ! headers_sent() ) { // phpcs:ignore WordPress.Security.NonceVerification
			setcookie( 'jg_lab_currency', jg_lab_currency(), time() + DAY_IN_SECONDS, '/' );
		}
	}
);
add_filter( 'woocommerce_currency', 'jg_lab_currency' );
foreach ( array( 'woocommerce_product_get_price', 'woocommerce_product_get_regular_price', 'woocommerce_product_get_sale_price', 'woocommerce_product_variation_get_price' ) as $filter ) {
	add_filter(
		$filter,
		function ( $price ) {
			return '' === $price || null === $price ? $price : (string) round( (float) $price * jg_lab_rates()[ jg_lab_currency() ], 2 );
		}
	);
}
add_action(
	'wp_body_open',
	function () {
		$now = jg_lab_currency();
		echo '<div class="currency-bar" style="padding:.5em 1em;background:#eee"><ul class="currency-list" style="display:inline;list-style:none;margin:0">';
		foreach ( array_keys( jg_lab_rates() ) as $code ) {
			printf( '<li style="display:inline;margin-right:.6em"><a href="%s">%s</a></li>', esc_url( add_query_arg( 'currency', $code ) ), esc_html( $code ) );
		}
		echo '</ul><form method="post" class="woocommerce-currency-switcher-form" style="display:inline"><select name="currency">';
		foreach ( array_keys( jg_lab_rates() ) as $code ) {
			printf( '<option%s>%s</option>', selected( $now, $code, false ), esc_html( $code ) );
		}
		echo '</select> <button type="submit" class="button">Change currency</button></form></div>';
	}
);
