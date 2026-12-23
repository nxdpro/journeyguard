<?php
/**
 * Turns a fresh WordPress + WooCommerce into the lab's baseline shop. up.sh runs it once:
 *   wp eval-file seed.php <customer login> <customer password>
 *
 * @package JourneyGuard\Lab
 */

require __DIR__ . '/functions.php';
require_once ABSPATH . 'wp-admin/includes/image.php';

/** Draws a picture for a product (a coffee bag in the product's colour), so the lab needs no image files. */
function jg_lab_product_image( $slug, $colour ) {
	list( $r, $g, $b ) = array_map( 'hexdec', str_split( $colour, 2 ) );
	$image             = imagecreatetruecolor( 800, 800 );
	$main              = imagecolorallocate( $image, $r, $g, $b );
	$dark              = imagecolorallocate( $image, (int) ( $r * 0.7 ), (int) ( $g * 0.7 ), (int) ( $b * 0.7 ) );
	$white             = imagecolorallocate( $image, 255, 255, 255 );
	imagefilledrectangle( $image, 0, 0, 800, 800, imagecolorallocate( $image, 244, 239, 231 ) );
	imagefilledpolygon( $image, array( 250, 230, 550, 230, 590, 680, 210, 680 ), $main );
	imagefilledrectangle( $image, 250, 170, 550, 230, $dark );
	imagefilledrectangle( $image, 290, 390, 510, 550, $white );
	imagefilledellipse( $image, 400, 470, 96, 96, $main );
	ob_start();
	imagepng( $image );
	$file = wp_upload_bits( $slug . '.png', null, ob_get_clean() );
	$id   = wp_insert_attachment(
		array(
			'post_mime_type' => 'image/png',
			'post_title'     => $slug,
			'post_status'    => 'inherit',
		),
		$file['file']
	);
	wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, $file['file'] ) );
	return $id;
}

list( $customer_login, $customer_password ) = $args;
$content                                    = jg_lab_content();

// --- the store: a live shop in Limassol that sells in euro to Cyprus and Greece ---------------------
$options = array(
	'timezone_string'                        => 'Asia/Nicosia',
	'date_format'                            => 'd/m/Y',
	'time_format'                            => 'H:i',
	'start_of_week'                          => 1,
	// New stores start in "coming soon" mode: visitors would only see a placeholder.
	'woocommerce_coming_soon'                => 'no',
	'woocommerce_store_pages_only'           => 'no',
	'woocommerce_store_address'              => '114 Anexartisias Street',
	'woocommerce_store_city'                 => 'Limassol',
	'woocommerce_store_postcode'             => '3040',
	'woocommerce_default_country'            => 'CY',
	'woocommerce_currency'                   => 'EUR',
	// The formats WooCommerce's own setup wizard picks for Cyprus: 8,90 €.
	'woocommerce_currency_pos'               => 'right_space',
	'woocommerce_price_thousand_sep'         => '.',
	'woocommerce_price_decimal_sep'          => ',',
	'woocommerce_weight_unit'                => 'kg',
	'woocommerce_dimension_unit'             => 'cm',
	'woocommerce_allowed_countries'          => 'specific',
	'woocommerce_specific_allowed_countries' => array( 'CY', 'GR' ),
	'woocommerce_ship_to_countries'          => '',
	// Prices include VAT, as shops in the EU show them.
	'woocommerce_calc_taxes'                 => 'yes',
	'woocommerce_prices_include_tax'         => 'yes',
	'woocommerce_tax_display_shop'           => 'incl',
	'woocommerce_tax_display_cart'           => 'incl',
	'woocommerce_email_from_name'            => get_option( 'blogname' ),
	'woocommerce_email_from_address'         => get_option( 'admin_email' ),
	// No setup wizard, no tips, no usage tracking: the lab has no internet anyway.
	'woocommerce_onboarding_profile'         => array( 'skipped' => true ),
	'woocommerce_task_list_hidden'           => 'yes',
	'woocommerce_extended_task_list_hidden'  => 'yes',
	'woocommerce_allow_tracking'             => 'no',
	'woocommerce_show_marketplace_suggestions' => 'no',
	// Cards first, as shops that take cards show them.
	'woocommerce_gateway_order'              => array_flip( array( 'vivawallet_native', 'jccgateway', 'cod', 'bacs', 'cheque' ) ),
	// The example IBAN of the Cyprus IBAN format, not a real account.
	'woocommerce_bacs_accounts'              => array(
		array(
			'account_name'   => 'Aegean Coffee Co. Ltd',
			'account_number' => '',
			'bank_name'      => 'Bank of Limassol',
			'sort_code'      => '',
			'iban'           => 'CY17 0020 0128 0000 0012 0052 7600',
			'bic'            => 'LABOCY2N',
		),
	),
);
foreach ( $options as $name => $value ) {
	update_option( $name, $value );
}
// Texts WooCommerce translates itself as long as nobody saved them.
delete_option( 'woocommerce_checkout_privacy_policy_text' );
delete_option( 'woocommerce_registration_privacy_policy_text' );
delete_option( 'woocommerce_checkout_terms_and_conditions_checkbox_text' );
jg_lab_set_guest( 'on' );
// A shop without a blog has no use for WordPress's starter widgets (search, recent posts,
// archives...). Left in place, they would appear in the sidebar after a switch of theme.
update_option( 'widget_block', array( '_multiwidget' => 1 ) );
update_option(
	'sidebars_widgets',
	array(
		'wp_inactive_widgets' => array(),
		'array_version'       => 3,
	)
);

foreach ( array( 'CY' => '19.0000', 'GR' => '24.0000' ) as $country => $rate ) {
	WC_Tax::_insert_tax_rate(
		array(
			'tax_rate_country'  => $country,
			'tax_rate'          => $rate,
			'tax_rate_name'     => $content['tax']['en'],
			'tax_rate_priority' => 1,
			'tax_rate_shipping' => 1,
			'tax_rate_class'    => '',
		)
	);
}

$zone = new WC_Shipping_Zone();
$zone->set_zone_name( 'Cyprus and Greece' );
$zone->add_location( 'CY', 'country' );
$zone->add_location( 'GR', 'country' );
$zone->save();
$shipping = array();
// WooCommerce adds VAT to a delivery charge: 2.94 is what a shop enters to charge 3,50 € in Cyprus.
foreach ( array( 'flat_rate' => '2.94', 'local_pickup' => '' ) as $method => $cost ) {
	$shipping[ $method ] = $zone->add_shipping_method( $method );
	update_option(
		"woocommerce_{$method}_{$shipping[ $method ]}_settings",
		array(
			'title'      => '',
			'tax_status' => 'flat_rate' === $method ? 'taxable' : 'none',
			'cost'       => $cost,
		)
	);
}
update_option( 'jg_lab_shipping', $shipping, false );

// --- the catalogue --------------------------------------------------------------------------------
$categories = array();
foreach ( $content['categories'] as $slug => $name ) {
	$term                = wp_insert_term( $name['en'], 'product_cat', array( 'slug' => $slug ) );
	$categories[ $slug ] = $term['term_id'];
}

$options_of = array();
foreach ( $content['attributes'] as $slug => $attribute ) {
	$taxonomy = 'pa_' . $slug;
	wc_create_attribute(
		array(
			'name'     => $attribute['label']['en'],
			'slug'     => $slug,
			'order_by' => 'menu_order',
		)
	);
	// WooCommerce registers the taxonomy of a new attribute on the next page load only.
	register_taxonomy( $taxonomy, array( 'product' ) );
	$order                = 0;
	$options_of[ $slug ] = new WC_Product_Attribute();
	$term_ids             = array();
	foreach ( $attribute['terms'] as $term_slug => $name ) {
		$term       = wp_insert_term( $name['en'], $taxonomy, array( 'slug' => $term_slug ) );
		$term_ids[] = $term['term_id'];
		wc_set_term_order( $term['term_id'], $order++, $taxonomy );
	}
	$options_of[ $slug ]->set_id( wc_attribute_taxonomy_id_by_name( $slug ) );
	$options_of[ $slug ]->set_name( $taxonomy );
	$options_of[ $slug ]->set_options( $term_ids );
	$options_of[ $slug ]->set_position( count( $options_of ) - 1 );
	$options_of[ $slug ]->set_visible( true );
	$options_of[ $slug ]->set_variation( true );
}

$age = count( $content['products'] );
foreach ( $content['products'] as $slug => $item ) {
	$product = 'variable' === $item['kind'] ? new WC_Product_Variable() : new WC_Product_Simple();
	$product->set_name( $item['name']['en'] );
	$product->set_slug( $slug );
	$product->set_status( 'publish' );
	$product->set_sku( 'ACC-' . ( 100 + $age ) );
	$product->set_category_ids( array( $categories[ $item['category'] ] ) );
	$product->set_image_id( jg_lab_product_image( $slug, $item['colour'] ) );
	// One day apart, oldest first (see content.php).
	$product->set_date_created( time() - $age * DAY_IN_SECONDS );
	--$age;

	if ( 'variable' === $item['kind'] ) {
		$product->set_attributes( array_values( $options_of ) );
		$product->set_weight( '0.25' );
		$product->save();
		$order = 0;
		foreach ( array_keys( $content['attributes']['pack-size']['terms'] ) as $pack ) {
			foreach ( array_keys( $content['attributes']['grind']['terms'] ) as $grind ) {
				$variation = new WC_Product_Variation();
				$variation->set_parent_id( $product->get_id() );
				$variation->set_attributes(
					array(
						'pa_pack-size' => $pack,
						'pa_grind'     => $grind,
					)
				);
				$variation->set_regular_price( $item['prices'][ $pack ] );
				$variation->set_stock_status( array( $pack, $grind ) === $item['sold_out'] ? 'outofstock' : 'instock' );
				$variation->set_menu_order( $order++ );
				$variation->save();
			}
		}
		WC_Product_Variable::sync( $product->get_id() );
		continue;
	}

	$product->set_regular_price( $item['price'] );
	if ( isset( $item['sale_price'] ) ) {
		$product->set_sale_price( $item['sale_price'] );
	}
	if ( in_array( $item['kind'], array( 'virtual', 'free' ), true ) ) {
		$product->set_virtual( true );
	} else {
		$product->set_weight( '0.25' );
	}
	$product->set_stock_status( 'sold-out' === $item['kind'] ? 'outofstock' : 'instock' );
	$product->save();
}

// --- pages, menus, accounts -----------------------------------------------------------------------
$pages = array();
foreach ( $content['pages'] as $key => $page ) {
	$fields = array(
		'post_type'   => 'page',
		'post_status' => 'publish',
		'post_name'   => $page['slug'],
		'post_title'  => $page['title']['en'],
	);
	// WordPress already made a draft privacy page: publish that one instead of adding a second.
	$draft = 'privacy' === $key ? get_post( (int) get_option( 'wp_page_for_privacy_policy' ) ) : null;
	if ( $draft ) {
		$fields['ID'] = $draft->ID;
	}
	$pages[ $key ] = wp_insert_post( $fields );
}
update_option( 'jg_lab_pages', $pages, false );
update_option( 'wp_page_for_privacy_policy', $pages['privacy'] );
update_option( 'woocommerce_terms_page_id', $pages['terms'] );
update_option( 'show_on_front', 'page' );
update_option( 'page_on_front', $pages['home'] );

// Keep the cart and checkout pages WooCommerce created, with one change: a terms checkbox the
// customer has to tick (the block checkout shows a sentence without a checkbox by default).
$block_pages = array();
foreach ( array( 'cart', 'checkout' ) as $page ) {
	$block_pages[ $page ] = get_post_field( 'post_content', wc_get_page_id( $page ), 'raw' );
}
$block_pages['checkout'] = str_replace(
	'<!-- wp:woocommerce/checkout-terms-block -->',
	'<!-- wp:woocommerce/checkout-terms-block {"checkbox":true} -->',
	$block_pages['checkout']
);
update_option( 'jg_lab_block_pages', $block_pages, false );
jg_lab_set_checkout( 'blocks' );

$menus = array(
	'primary'   => array( 'Main menu', $content['menu'] ),
	'secondary' => array( 'Legal', array( 'terms', 'privacy' ) ),
);
$spots = array();
foreach ( $menus as $location => $menu ) {
	$spots[ $location ] = wp_create_nav_menu( $menu[0] );
	foreach ( $menu[1] as $key ) {
		// No title of its own: the link shows the page's title, in whatever language that is.
		wp_update_nav_menu_item(
			$spots[ $location ],
			0,
			array(
				'menu-item-object-id' => jg_lab_page_id( $key ),
				'menu-item-object'    => 'page',
				'menu-item-type'      => 'post_type',
				'menu-item-status'    => 'publish',
			)
		);
	}
}
set_theme_mod( 'nav_menu_locations', $spots );
// Block themes build their menu from a "navigation" post; without one WordPress invents it on the first visit.
update_option(
	'jg_lab_navigation',
	wp_insert_post(
		array(
			'post_type'   => 'wp_navigation',
			'post_status' => 'publish',
			'post_title'  => 'Navigation',
		)
	),
	false
);

$customer = wp_insert_user(
	array(
		'user_login' => $customer_login,
		'user_pass'  => $customer_password,
		'user_email' => 'customer@lab.test',
		'role'       => 'customer',
		'first_name' => 'Maria',
		'last_name'  => 'Georgiou',
	)
);
$address  = array(
	'first_name' => 'Maria',
	'last_name'  => 'Georgiou',
	'address_1'  => '12 Makariou Avenue',
	'city'       => 'Nicosia',
	'postcode'   => '1065',
	'country'    => 'CY',
);
foreach ( $address as $field => $value ) {
	update_user_meta( $customer, 'billing_' . $field, $value );
	update_user_meta( $customer, 'shipping_' . $field, $value );
}
update_user_meta( $customer, 'billing_email', 'customer@lab.test' );
update_user_meta( $customer, 'billing_phone', '+357 22 000000' );

jg_lab_write_texts();
flush_rewrite_rules();
WP_CLI::success( 'The lab shop is ready.' );
