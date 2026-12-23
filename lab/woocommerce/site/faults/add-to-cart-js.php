<?php
/**
 * Plugin Name: JourneyGuard lab: an add-to-cart button that needs a missing script
 * Description: Lab only. Many themes add to the cart with a script of their own instead of sending the form. Here the script was merged into a file of the cache plugin, and that file is gone: the button is there and does nothing.
 *
 * @package JourneyGuard\Lab
 */

add_action(
	'woocommerce_before_add_to_cart_form',
	function () {
		ob_start();
	}
);
add_action(
	'woocommerce_after_add_to_cart_form',
	function () {
		// What such themes print: a plain button that waits for their script.
		echo str_replace( '<button type="submit"', '<button type="button"', ob_get_clean() ); // phpcs:ignore WordPress.Security.EscapeOutput
	}
);
add_action(
	'wp_enqueue_scripts',
	function () {
		wp_enqueue_script( 'acme-ajax-add-to-cart', content_url( 'cache/min/1/ajax-add-to-cart.js' ), array( 'jquery' ), '1', true );
	}
);
