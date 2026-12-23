<?php
/**
 * Plugin Name: JourneyGuard lab: a field the customer has to fill in
 * Description: Lab only. Product options as add-on plugins print them: the first product of the shop cannot be put in the cart without a text for the label.
 *
 * @package JourneyGuard\Lab
 */

/** The newest simple product: the one a monitor finds first. */
function jg_lab_addon_product() {
	return (int) get_option( 'jg_lab_addon_product' );
}
add_action(
	'woocommerce_before_add_to_cart_button',
	function () {
		if ( get_the_ID() === jg_lab_addon_product() ) {
			echo '<div class="wc-pao-addon-container"><label for="addon-label">Name on the label <em class="required">*</em></label> <input type="text" class="input-text wc-pao-addon-custom-text" id="addon-label" name="addon-label" required></div>';
		}
	}
);
add_filter(
	'woocommerce_add_to_cart_validation',
	function ( $ok, $product_id ) {
		if ( (int) $product_id === jg_lab_addon_product() && empty( $_POST['addon-label'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			wc_add_notice( '"Name on the label" is a required field.', 'error' );
			return false;
		}
		return $ok;
	},
	10,
	2
);
// Lists send the customer to the product page, where the field is.
add_filter(
	'woocommerce_product_supports',
	function ( $supports, $feature, $product ) {
		return 'ajax_add_to_cart' === $feature && $product->get_id() === jg_lab_addon_product() ? false : $supports;
	},
	10,
	3
);
