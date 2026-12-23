<?php
/**
 * Plugin Name: JourneyGuard lab: a plugin that crashes the checkout
 * Description: Lab only. After an update this "order gifts" plugin calls a function that no longer exists, but only on the checkout page.
 *
 * @package JourneyGuard\Lab
 */

add_action(
	'template_redirect',
	function () {
		if ( function_exists( 'is_checkout' ) && is_checkout() ) {
			acme_order_gifts_v3_boot();
		}
	}
);
