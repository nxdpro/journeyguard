<?php
/**
 * The part of break.sh that happens inside WordPress. break.sh runs it through WP-CLI:
 *   wp eval-file break.php <mode>   break the shop's data or install a faulty plugin
 *   wp eval-file break.php heal     put the data back
 *
 * @package JourneyGuard\Lab
 */

require __DIR__ . '/functions.php';

$list = 'jg_lab_before_break';
$mode = isset( $args[0] ) ? $args[0] : '';

switch ( $mode ) {
	case 'heal':
		jg_lab_restore( $list );
		jg_lab_clear_page_cache();
		break;

	case 'all-out-of-stock':
		// What a stock sync that lost its connection writes.
		foreach ( jg_lab_all_products() as $product ) {
			jg_lab_change_product( $list, $product, array( 'stock_status' => 'outofstock' ) );
		}
		break;

	case 'no-price':
		// What an import with an empty price column writes.
		foreach ( jg_lab_all_products() as $product ) {
			if ( ! $product->is_type( 'variable' ) ) {
				jg_lab_change_product( $list, $product, array( 'sale_price' => '', 'regular_price' => '', 'price' => '' ) );
			}
		}
		break;

	case 'checkout-page-deleted':
		jg_lab_change_status( $list, wc_get_page_id( 'checkout' ), 'trash' );
		break;

	case 'checkout-wrong-page':
		jg_lab_change_option( $list, 'woocommerce_checkout_page_id', jg_lab_page_id( 'privacy' ) );
		break;

	case 'contact-page-gone':
		jg_lab_change_status( $list, jg_lab_page_id( 'contact' ), 'trash' );
		break;

	case 'no-gateway':
	case 'card-gateway-gone':
		foreach ( WC()->payment_gateways()->payment_gateways() as $id => $gateway ) {
			$cards = in_array( $id, array( 'vivawallet_native', 'jccgateway' ), true );
			if ( 'yes' === $gateway->enabled && ( $cards || 'no-gateway' === $mode ) ) {
				$option = "woocommerce_{$id}_settings";
				jg_lab_change_option( $list, $option, array_merge( (array) get_option( $option, array() ), array( 'enabled' => 'no' ) ) );
			}
		}
		break;

	case 'no-shipping':
		jg_lab_change_shipping( $list );
		break;

	case 'coming-soon':
	case 'coming-soon-store':
		jg_lab_change_option( $list, 'woocommerce_coming_soon', 'yes' );
		jg_lab_change_option( $list, 'woocommerce_store_pages_only', 'coming-soon' === $mode ? 'no' : 'yes' );
		break;

	case 'wrong-site-url':
		// ".invalid" can never be a real address.
		jg_lab_change_option( $list, 'siteurl', 'http://staging.aegean-coffee.invalid' );
		jg_lab_change_option( $list, 'home', 'http://staging.aegean-coffee.invalid' );
		break;

	default:
		if ( ! preg_match( '/^[a-z-]+$/', $mode ) || ! is_file( __DIR__ . "/faults/$mode.php" ) ) {
			WP_CLI::error( "Unknown mode: $mode" );
		}
		jg_lab_add_plugin( 'faults', $mode );
}
if ( 'heal' !== $mode ) {
	jg_lab_clear_page_cache();
}
