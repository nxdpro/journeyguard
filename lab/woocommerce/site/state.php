<?php
/**
 * Changes the shop's data in a way that can be undone exactly. The first time something is changed,
 * its value is written down in an option; jg_lab_restore() puts everything back and forgets it.
 * break.php and the "shape" variant each keep a list of their own, so a broken shop returns to the
 * shape it had, and a shape to the baseline.
 *
 * @package JourneyGuard\Lab
 */

/** Notes the current value of one thing, unless it is noted already. */
function jg_lab_remember( $list, $kind, $id, $value ) {
	$saved = (array) get_option( $list, array() );
	if ( ! isset( $saved[ $kind ][ $id ] ) ) {
		$saved[ $kind ][ $id ] = $value;
		update_option( $list, $saved, false );
	}
}

/** Changes an option. */
function jg_lab_change_option( $list, $name, $value ) {
	$old = get_option( $name, null );
	// "exists" tells an option that was missing from one that was empty.
	jg_lab_remember(
		$list,
		'options',
		$name,
		array(
			'exists' => null !== $old,
			'value'  => $old,
		)
	);
	update_option( $name, $value );
}

/** Changes the status of a page or a product ("trash" is what the Delete link of the admin does). */
function jg_lab_change_status( $list, $id, $status ) {
	$post = get_post( $id );
	jg_lab_remember(
		$list,
		'posts',
		$id,
		array(
			'post_status' => $post->post_status,
			'post_name'   => $post->post_name,
		)
	);
	if ( 'trash' === $status ) {
		wp_trash_post( $id );
	} else {
		wp_update_post(
			array(
				'ID'          => $id,
				'post_status' => $status,
			)
		);
	}
}

/** Changes properties of a product or variation, e.g. array( 'stock_status' => 'outofstock' ). */
function jg_lab_change_product( $list, $product, $properties ) {
	$old = array();
	foreach ( $properties as $name => $value ) {
		$old[ $name ] = $product->{"get_$name"}( 'edit' );
	}
	jg_lab_remember( $list, 'products', $product->get_id(), $old );
	$product->set_props( $properties );
	$product->save();
}

/** Every product of the shop with its variations; variations first, because their product follows them. */
function jg_lab_all_products() {
	$all = array();
	foreach ( wc_get_products( array( 'limit' => -1, 'status' => array( 'publish', 'draft' ) ) ) as $product ) {
		foreach ( $product->get_children() as $child ) {
			$all[] = wc_get_product( $child );
		}
		$all[] = $product;
	}
	return $all;
}

/** Switches the delivery options of every zone on or off. */
function jg_lab_change_shipping( $list ) {
	global $wpdb;
	$on = $wpdb->get_col( "SELECT instance_id FROM {$wpdb->prefix}woocommerce_shipping_zone_methods WHERE is_enabled = 1" );
	jg_lab_remember( $list, 'shipping', 'on', $on );
	$wpdb->query( "UPDATE {$wpdb->prefix}woocommerce_shipping_zone_methods SET is_enabled = 0" );
	WC_Cache_Helper::get_transient_version( 'shipping', true );
}

/** Puts back everything on the list. Does nothing when there is no list. */
function jg_lab_restore( $list ) {
	global $wpdb;
	$saved = (array) get_option( $list, array() );
	foreach ( isset( $saved['options'] ) ? $saved['options'] : array() as $name => $old ) {
		if ( $old['exists'] ) {
			update_option( $name, $old['value'] );
		} else {
			delete_option( $name );
		}
	}
	foreach ( isset( $saved['posts'] ) ? $saved['posts'] : array() as $id => $old ) {
		if ( 'trash' === get_post_status( $id ) ) {
			wp_untrash_post( $id );
		}
		wp_update_post( array( 'ID' => $id ) + $old );
	}
	foreach ( isset( $saved['products'] ) ? $saved['products'] : array() as $id => $old ) {
		$product = wc_get_product( $id );
		$product->set_props( $old );
		$product->save();
		// WooCommerce leaves an empty row behind where a product never had a sale price.
		if ( '' === $product->get_sale_price( 'edit' ) ) {
			delete_post_meta( $id, '_sale_price' );
		}
	}
	foreach ( isset( $saved['shipping']['on'] ) ? $saved['shipping']['on'] : array() as $instance ) {
		$wpdb->update( $wpdb->prefix . 'woocommerce_shipping_zone_methods', array( 'is_enabled' => 1 ), array( 'instance_id' => $instance ) );
		WC_Cache_Helper::get_transient_version( 'shipping', true );
	}
	delete_option( $list );
	wc_delete_product_transients();
	wp_cache_flush();
}

/** Copies one of the lab's small plugins into WordPress, where it runs at once. */
function jg_lab_add_plugin( $folder, $name ) {
	$prefix = 'faults' === $folder ? 'jg-fault-' : 'jg-shape-';
	if ( ! copy( __DIR__ . "/$folder/$name.php", WPMU_PLUGIN_DIR . "/$prefix$name.php" ) ) {
		WP_CLI::error( "Could not install $name." );
	}
}
