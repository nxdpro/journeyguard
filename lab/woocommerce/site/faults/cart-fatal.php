<?php
/**
 * Plugin Name: JourneyGuard lab: a plugin that crashes the cart
 * Description: Lab only. After an update this "abandoned cart" plugin calls a function that no longer exists, but only on the cart page.
 *
 * @package JourneyGuard\Lab
 */

add_action(
	'template_redirect',
	function () {
		if ( function_exists( 'is_cart' ) && is_cart() ) {
			acme_abandoned_cart_v3_track();
		}
	}
);
