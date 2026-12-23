<?php
/**
 * Plugin Name: JourneyGuard lab: a minimum order amount
 * Description: Lab only. Many wholesale and delivery shops do not accept orders below an amount, here 50 EUR of goods: the checkout refuses a smaller cart with a message.
 *
 * @package JourneyGuard\Lab
 */

/** The message for a cart that is too small, or an empty text. */
function jg_lab_min_order_message() {
	$total = WC()->cart ? (float) WC()->cart->get_subtotal() + (float) WC()->cart->get_subtotal_tax() : 0;
	return $total > 0 && $total < 50 ? sprintf( 'The minimum order is 50,00 €. Your cart is at %s €: please add more products.', number_format( $total, 2, ',', '.' ) ) : '';
}
// The classic cart and checkout.
add_action(
	'woocommerce_check_cart_items',
	function () {
		$message = jg_lab_min_order_message();
		if ( $message ) {
			wc_add_notice( $message, 'error' );
		}
	}
);
// The block cart and checkout.
add_action(
	'woocommerce_store_api_cart_errors',
	function ( $errors ) {
		$message = jg_lab_min_order_message();
		if ( $message ) {
			$errors->add( 'jg_lab_min_order', $message );
		}
	}
);
