<?php
/**
 * Plugin Name: JourneyGuard lab: a plugin that crashes the product page
 * Description: Lab only. After an update this "size guide" plugin calls a function that no longer exists, in the middle of every product page.
 *
 * @package JourneyGuard\Lab
 */

add_action(
	'woocommerce_before_single_product_summary',
	function () {
		acme_size_guide_v3_render();
	}
);
