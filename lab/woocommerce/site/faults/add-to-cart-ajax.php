<?php
/**
 * Plugin Name: JourneyGuard lab: a plugin that crashes adding to the cart
 * Description: Lab only. This "stock sync" plugin crashes whenever something is put in the cart, so every way of adding a product (the button, wc-ajax, the Store API) answers with HTTP 500.
 *
 * @package JourneyGuard\Lab
 */

add_action(
	'woocommerce_add_to_cart',
	function () {
		acme_stock_sync_v3_reserve();
	}
);
