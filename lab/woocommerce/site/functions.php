<?php
/**
 * How the lab shop is put together and switched. Used by seed.php (builds the baseline) and by
 * variant.php (changes one thing at a time). Run through WP-CLI as the shop's administrator.
 *
 * @package JourneyGuard\Lab
 */

require_once ABSPATH . 'wp-admin/includes/plugin.php';
require_once __DIR__ . '/state.php';

/** The plugins a variant switches on and off. */
const JG_LAB_PLUGINS = array(
	'cookie-notice' => 'cookie-notice/cookie-notice.php',
	'complianz'     => 'complianz-gdpr/complianz-gpdr.php',
	'cache'         => 'wp-super-cache/wp-cache.php',
);

/** Every dimension and its values. The first value is the baseline. */
function jg_lab_dimensions() {
	return array(
		'checkout' => array( 'blocks', 'classic' ),
		'theme'    => array( 'storefront', 'block' ),
		'lang'     => array( 'en', 'el' ),
		'slugs'    => array( 'en', 'el' ),
		'banner'   => array( 'none', 'cookie-notice', 'complianz' ),
		'cache'    => array( 'off', 'on' ),
		'guest'    => array( 'on', 'off' ),
		'shape'    => array( 'normal', 'only-variable', 'sold-individually', 'required-addon', 'prices-after-login', 'only-virtual', 'currency-switcher' ),
	);
}

/** The shop's content (see content.php). */
function jg_lab_content() {
	static $content = null;
	if ( null === $content ) {
		$content = require __DIR__ . '/content.php';
	}
	return $content;
}

/** Id of a page: one of the shop's own (home, contact, privacy, terms) or one of WooCommerce's. */
function jg_lab_page_id( $key ) {
	$own = get_option( 'jg_lab_pages', array() );
	return isset( $own[ $key ] ) ? (int) $own[ $key ] : (int) wc_get_page_id( $key );
}

/** Block markup of one paragraph, heading or other simple block. */
function jg_lab_block( $name, $html, $attributes = array() ) {
	return get_comment_delimited_block_content( $name, $attributes, "\n" . $html . "\n" ) . "\n\n";
}

/** Switches a plugin on, or off when it is on. */
function jg_lab_plugin( $name, $on ) {
	$file = JG_LAB_PLUGINS[ $name ];
	if ( $on && ! is_plugin_active( $file ) ) {
		$result = activate_plugin( $file );
		if ( is_wp_error( $result ) ) {
			WP_CLI::error( "Could not activate $file: " . $result->get_error_message() );
		}
	} elseif ( ! $on && is_plugin_active( $file ) ) {
		deactivate_plugins( $file );
	}
}

// --- language ------------------------------------------------------------------------------------

/**
 * 'en' or 'el'. Only the site language changes here: WordPress and the plugins pick their
 * translations when they start, so the texts are written by jg_lab_write_texts() in a new process.
 */
function jg_lab_set_lang( $lang ) {
	update_option( 'WPLANG', 'el' === $lang ? 'el' : '' );
}

/** The language the site runs in right now: 'el' or 'en'. */
function jg_lab_lang() {
	return 0 === strpos( get_locale(), 'el' ) ? 'el' : 'en';
}

/**
 * Writes every stored text of the shop in the site's language: the shop's own pages and products,
 * and the texts WooCommerce, Contact Form 7 and the consent plugins save in the database when a
 * shop is set up (gateway names, the contact form and its answers, the banner). The result is a
 * shop that looks as if it had been set up in that language.
 */
function jg_lab_write_texts() {
	$lang    = jg_lab_lang();
	$content = jg_lab_content();
	update_option( 'blogdescription', $content['tagline'][ $lang ] );

	// Pages. WooCommerce names its own pages when it creates them, so take its translations.
	$titles = array(
		'shop'      => _x( 'Shop', 'Page title', 'woocommerce' ),
		'cart'      => _x( 'Cart', 'Page title', 'woocommerce' ),
		'checkout'  => _x( 'Checkout', 'Page title', 'woocommerce' ),
		'myaccount' => _x( 'My account', 'Page title', 'woocommerce' ),
	);
	foreach ( $titles as $key => $title ) {
		wp_update_post(
			wp_slash(
				array(
					'ID'         => jg_lab_page_id( $key ),
					'post_title' => $title,
				)
			)
		);
	}
	$form = jg_lab_contact_form( $lang );
	foreach ( $content['pages'] as $key => $page ) {
		$text = $page['text'][ $lang ];
		if ( 'home' === $key ) {
			$html = jg_lab_home_markup( $text );
		} elseif ( 'contact' === $key ) {
			$html = jg_lab_block( 'core/paragraph', '<p>' . esc_html( $text['intro'] ) . '</p>' )
				. jg_lab_block( 'core/shortcode', $form->shortcode() )
				. jg_lab_block( 'core/paragraph', '<p>' . esc_html( $text['address'] ) . '<br>' . esc_html( $text['hours'] ) . '</p>' );
		} else {
			$html = '';
			foreach ( $text as $paragraph ) {
				$html .= jg_lab_block( 'core/paragraph', '<p>' . esc_html( $paragraph ) . '</p>' );
			}
		}
		wp_update_post(
			wp_slash(
				array(
					'ID'           => jg_lab_page_id( $key ),
					'post_title'   => $page['title'][ $lang ],
					'post_content' => trim( $html ),
				)
			)
		);
	}

	// The menu of block themes names its links itself (the classic menu follows the page titles).
	$links = '';
	foreach ( $content['menu'] as $key ) {
		$id     = jg_lab_page_id( $key );
		$links .= get_comment_delimited_block_content(
			'core/navigation-link',
			array(
				'label' => get_the_title( $id ),
				'type'  => 'page',
				'id'    => $id,
				'url'   => get_permalink( $id ),
				'kind'  => 'post-type',
			),
			''
		) . "\n";
	}
	wp_update_post(
		wp_slash(
			array(
				'ID'           => (int) get_option( 'jg_lab_navigation' ),
				'post_content' => trim( $links ),
			)
		)
	);

	// Catalogue.
	foreach ( $content['categories'] as $slug => $name ) {
		$term = get_term_by( 'slug', $slug, 'product_cat' );
		wp_update_term( $term->term_id, 'product_cat', array( 'name' => $name[ $lang ] ) );
	}
	foreach ( $content['attributes'] as $slug => $attribute ) {
		wc_update_attribute(
			wc_attribute_taxonomy_id_by_name( $slug ),
			array(
				'name' => $attribute['label'][ $lang ],
				'slug' => $slug,
			)
		);
		foreach ( $attribute['terms'] as $term_slug => $name ) {
			$term = get_term_by( 'slug', $term_slug, 'pa_' . $slug );
			wp_update_term( $term->term_id, 'pa_' . $slug, array( 'name' => $name[ $lang ] ) );
		}
	}
	foreach ( $content['products'] as $slug => $item ) {
		$product = wc_get_product( get_page_by_path( $slug, OBJECT, 'product' ) );
		$product->set_name( $item['name'][ $lang ] );
		$product->set_short_description( $item['summary'][ $lang ] );
		$product->set_description( $item['summary'][ $lang ] );
		$product->save();
		// A variation is named after its product and options: saving it renews that name.
		foreach ( $product->get_children() as $child ) {
			wc_get_product( $child )->save();
		}
	}

	// Tax, delivery options and payment methods.
	global $wpdb;
	$wpdb->update( $wpdb->prefix . 'woocommerce_tax_rates', array( 'tax_rate_name' => $content['tax'][ $lang ] ), array( 'tax_rate_class' => '' ) );
	WC_Cache_Helper::invalidate_cache_group( 'taxes' );
	foreach ( (array) get_option( 'jg_lab_shipping', array() ) as $method => $instance ) {
		$option = "woocommerce_{$method}_{$instance}_settings";
		update_option( $option, array_merge( (array) get_option( $option, array() ), array( 'title' => $content['shipping'][ $method ][ $lang ] ) ) );
	}
	WC_Cache_Helper::get_transient_version( 'shipping', true );
	$gateways = WC()->payment_gateways()->payment_gateways();
	foreach ( array( 'bacs', 'cheque', 'cod' ) as $id ) {
		// WooCommerce saves its own names for these in the language the shop is set up in.
		$gateways[ $id ]->init_form_fields();
		$settings = array( 'enabled' => 'yes' );
		foreach ( array( 'title', 'description', 'instructions' ) as $field ) {
			$settings[ $field ] = $gateways[ $id ]->form_fields[ $field ]['default'];
		}
		update_option( "woocommerce_{$id}_settings", $settings );
	}
	foreach ( $content['gateways'] as $id => $texts ) {
		$option = "woocommerce_{$id}_settings";
		update_option(
			$option,
			array_merge(
				array( 'enabled' => 'yes' ),
				(array) get_option( $option, array() ),
				array(
					'title'       => $texts['title'][ $lang ],
					'description' => $texts['description'][ $lang ],
				)
			)
		);
	}

	jg_lab_setup_banner();
}

/** The home page: a short welcome and four products, in blocks that classic and block themes both show. */
function jg_lab_home_markup( $text ) {
	$collection = array(
		'queryId'              => 1,
		'query'                => array(
			'perPage'                       => 4,
			'pages'                         => 1,
			'offset'                        => 0,
			'postType'                      => 'product',
			'order'                         => 'desc',
			'orderBy'                       => 'date',
			'search'                        => '',
			'exclude'                       => array(),
			'inherit'                       => false,
			'taxQuery'                      => (object) array(),
			'isProductCollectionBlock'      => true,
			'featured'                      => false,
			'woocommerceOnSale'             => false,
			'woocommerceStockStatus'        => array( 'instock', 'onbackorder' ),
			'woocommerceAttributes'         => array(),
			'woocommerceHandPickedProducts' => array(),
			'filterable'                    => false,
		),
		'tagName'              => 'div',
		'displayLayout'        => array(
			'type'          => 'flex',
			'columns'       => 4,
			'shrinkColumns' => true,
		),
		'dimensions'           => array( 'widthType' => 'fill' ),
		'queryContextIncludes' => array( 'collection' ),
	);
	$template   = '<!-- wp:woocommerce/product-template -->' . "\n"
		. '<!-- wp:woocommerce/product-image {"showSaleBadge":false,"imageSizing":"thumbnail"} -->' . "\n"
		. '<!-- wp:woocommerce/product-sale-badge {"align":"right"} /-->' . "\n"
		. '<!-- /wp:woocommerce/product-image -->' . "\n"
		. '<!-- wp:post-title {"textAlign":"center","level":3,"isLink":true,"fontSize":"medium","__woocommerceNamespace":"woocommerce/product-collection/product-title"} /-->' . "\n"
		. '<!-- wp:woocommerce/product-price {"textAlign":"center","fontSize":"small"} /-->' . "\n"
		. '<!-- wp:woocommerce/product-button {"textAlign":"center","fontSize":"small"} /-->' . "\n"
		. '<!-- /wp:woocommerce/product-template -->';

	return jg_lab_block( 'core/heading', '<h2 class="wp-block-heading">' . esc_html( $text['heading'] ) . '</h2>' )
		. jg_lab_block( 'core/paragraph', '<p>' . esc_html( $text['intro'] ) . '</p>' )
		. jg_lab_block(
			'core/buttons',
			'<div class="wp-block-buttons"><!-- wp:button -->' . "\n"
			. '<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="' . esc_url( get_permalink( wc_get_page_id( 'shop' ) ) ) . '">' . esc_html( $text['button'] ) . '</a></div>' . "\n"
			. '<!-- /wp:button --></div>'
		)
		. jg_lab_block( 'core/heading', '<h3 class="wp-block-heading">' . esc_html( $text['favourites'] ) . '</h3>', array( 'level' => 3 ) )
		. jg_lab_block( 'woocommerce/product-collection', '<div class="wp-block-woocommerce-product-collection">' . $template . '</div>', $collection );
}

/**
 * The contact form, as Contact Form 7 creates its first form in the site's language (labels, mail
 * and answers such as "Thank you for your message"), plus the consent checkbox most EU sites add.
 */
function jg_lab_contact_form( $lang ) {
	$template   = WPCF7_ContactForm::get_template(
		array(
			'locale' => get_locale(),
			'title'  => 'Contact form',
		)
	);
	$properties = $template->get_properties();
	$consent    = jg_lab_content()['pages']['contact']['text'][ $lang ]['acceptance'];

	$properties['form'] = str_replace( '[submit', "[acceptance your-consent] $consent [/acceptance]\n\n[submit", $properties['form'] );

	$existing = WPCF7_ContactForm::find( array( 'posts_per_page' => 1 ) );
	$form     = $existing ? $existing[0] : $template;
	$form->set_title( 'Contact form' );
	$form->set_locale( get_locale() );
	$form->set_properties( $properties );
	$form->save();
	return $form;
}

// --- checkout, theme, addresses, guests ------------------------------------------------------------

/** 'blocks': the cart and checkout pages WooCommerce creates today. 'classic': the shortcodes older shops still use. */
function jg_lab_set_checkout( $mode ) {
	$blocks = (array) get_option( 'jg_lab_block_pages', array() );
	foreach ( array( 'cart', 'checkout' ) as $page ) {
		wp_update_post(
			wp_slash(
				array(
					'ID'           => wc_get_page_id( $page ),
					'post_content' => 'blocks' === $mode ? $blocks[ $page ] : "<!-- wp:shortcode -->[woocommerce_$page]<!-- /wp:shortcode -->",
				)
			)
		);
	}
}

/** 'storefront', or 'block' for the block theme that ships with this WordPress. */
function jg_lab_set_theme( $theme ) {
	switch_theme( 'block' === $theme ? WP_DEFAULT_THEME : 'storefront' );
}

/** 'el' gives the cart and checkout pages the addresses many Greek shops use. */
function jg_lab_set_slugs( $which ) {
	$slugs = 'el' === $which
		? array(
			'cart'     => 'kalathi',
			'checkout' => 'tameio',
		)
		: array(
			'cart'     => 'cart',
			'checkout' => 'checkout',
		);
	foreach ( $slugs as $page => $slug ) {
		wp_update_post(
			array(
				'ID'        => wc_get_page_id( $page ),
				'post_name' => $slug,
			)
		);
	}
	flush_rewrite_rules( false );
}

/** 'on': anyone can buy. 'off': an account is needed, and checkout offers to log in or creates one. */
function jg_lab_set_guest( $guest ) {
	update_option( 'woocommerce_enable_guest_checkout', 'on' === $guest ? 'yes' : 'no' );
	update_option( 'woocommerce_enable_signup_and_login_from_checkout', 'on' === $guest ? 'no' : 'yes' );
	update_option( 'woocommerce_enable_checkout_login_reminder', 'on' === $guest ? 'no' : 'yes' );
}

// --- unusual shops -------------------------------------------------------------------------------

/** Shops that are healthy although a monitor may not expect them (see variant.sh). */
function jg_lab_set_shape( $shape ) {
	array_map( 'unlink', glob( WPMU_PLUGIN_DIR . '/jg-shape-*.php' ) );
	jg_lab_restore( 'jg_lab_before_shape' );
	$list = 'jg_lab_before_shape';
	switch ( $shape ) {
		case 'normal':
			break;

		case 'only-variable':
		case 'only-virtual':
			// The other products are not published (yet).
			foreach ( wc_get_products( array( 'limit' => -1 ) ) as $product ) {
				$stays = 'only-variable' === $shape ? $product->is_type( 'variable' ) : $product->is_virtual() && (float) $product->get_price() > 0;
				if ( ! $stays ) {
					jg_lab_change_status( $list, $product->get_id(), 'draft' );
				}
			}
			break;

		case 'sold-individually':
			foreach ( wc_get_products( array( 'limit' => -1 ) ) as $product ) {
				jg_lab_change_product( $list, $product, array( 'sold_individually' => true ) );
			}
			break;

		case 'required-addon':
			jg_lab_change_option( $list, 'jg_lab_addon_product', get_page_by_path( 'espresso-blend', OBJECT, 'product' )->ID );
			jg_lab_add_plugin( 'shapes', $shape );
			break;

		default:
			jg_lab_add_plugin( 'shapes', $shape );
	}
	update_option( 'jg_lab_shape', $shape, false );
}

// --- cookie banner -------------------------------------------------------------------------------

/** 'none', 'cookie-notice' or 'complianz'. The plugin is set up by jg_lab_setup_banner(), in a new process. */
function jg_lab_set_banner( $which ) {
	// Off before on: two consent plugins must never run side by side.
	foreach ( array( 'cookie-notice', 'complianz' ) as $name ) {
		if ( $name !== $which ) {
			jg_lab_plugin( $name, false );
		}
	}
	if ( 'none' !== $which ) {
		jg_lab_plugin( $which, true );
	}
}

/**
 * Sets up the consent plugin that is switched on, the way a careful shop owner would, so that a
 * new visitor really gets a banner. Its texts come out in the site's language.
 */
function jg_lab_setup_banner() {
	global $wpdb;

	// Complianz writes the cookie policy page; without the plugin it would be an empty page.
	$page = (int) get_option( 'jg_lab_cookie_page' );
	if ( $page ) {
		wp_delete_post( $page, true );
		delete_option( 'jg_lab_cookie_page' );
	}

	if ( is_plugin_active( JG_LAB_PLUGINS['cookie-notice'] ) ) {
		$options = (array) get_option( 'cookie_notice_options', array() );
		$link    = isset( $options['see_more_opt'] ) ? (array) $options['see_more_opt'] : array();
		// A "No" button next to "Ok", and a link to the privacy policy.
		$options['refuse_opt']   = true;
		$options['see_more']     = true;
		$options['see_more_opt'] = array_merge(
			$link,
			array(
				'link_type' => 'page',
				'id'        => jg_lab_page_id( 'privacy' ),
			)
		);
		// The plugin hides its banner from visitors it takes for robots, and the user agent
		// JourneyGuard honestly sends is one of them. The lab lets the monitor meet what a
		// customer meets.
		$options['bot_detection'] = false;
		// Makes the plugin write its own texts again, in the site's language, when it next starts.
		$options['translate'] = true;
		update_option( 'cookie_notice_options', $options );
	}

	if ( is_plugin_active( JG_LAB_PLUGINS['complianz'] ) ) {
		// Start without a banner, and without the copy of it the plugin keeps in memory: the new
		// banner below gets its texts in the site's language.
		$wpdb->query( "TRUNCATE TABLE {$wpdb->prefix}cmplz_cookiebanners" );
		$GLOBALS['cmplz_banner'] = array();
		cmplz_delete_transient( 'cmplz_default_banner_id' );
		wp_cache_flush();

		// The answers of a small shop in the plugin's setup wizard. "We compile statistics" is what
		// makes a banner necessary; no statistics script is added, the lab loads nothing from
		// other sites.
		$answers = array(
			'regions'                  => 'eu',
			'eu_consent_regions'       => 'no',
			'organisation_name'        => get_option( 'blogname' ),
			'address_company'          => get_option( 'woocommerce_store_address' ) . "\n" . get_option( 'woocommerce_store_postcode' ) . ' ' . get_option( 'woocommerce_store_city' ),
			'country_company'          => 'CY',
			'email_company'            => get_option( 'admin_email' ),
			'privacy-statement'        => 'custom',
			'compile_statistics'       => 'yes',
			'uses_thirdparty_services' => 'no',
			'uses_social_media'        => 'no',
			'uses_ad_cookies'          => 'no',
			'enable_cookie_banner'     => 'yes',
			'enable_cookie_blocker'    => 'yes',
		);
		foreach ( $answers as $name => $value ) {
			cmplz_update_option( $name, $value );
		}
		update_option( 'cmplz_privacy-statement_custom_page', jg_lab_page_id( 'privacy' ) );
		update_option( 'jg_lab_cookie_page', COMPLIANZ::$documents_admin->create_page( 'cookie-statement', 'eu', '' ), false );

		// The plugin creates this first banner when its settings are opened.
		$banner        = new CMPLZ_COOKIEBANNER();
		$banner->title = 'Banner A';
		$banner->save();
		$banner->enable_default();
		// What the last button of the wizard does: from here on the banner is shown.
		do_action( 'cmplz_finish_wizard' );
	}
}

// --- page cache ----------------------------------------------------------------------------------

/** 'on' or 'off'. Caching itself is switched on by jg_lab_setup_cache(), in a new process. */
function jg_lab_set_cache( $state ) {
	// Activating writes wp-content/advanced-cache.php and WP_CACHE in wp-config.php, like on a real
	// site; deactivating removes them again.
	jg_lab_plugin( 'cache', 'on' === $state );
}

/** What "Caching On (Recommended)" on the first tab of WP Super Cache's settings switches on. */
function jg_lab_setup_cache() {
	if ( ! is_plugin_active( JG_LAB_PLUGINS['cache'] ) ) {
		return;
	}
	wp_cache_enable();
	wp_super_cache_enable();
	// Visitors get cached pages; someone who is logged in never does.
	wp_cache_setting( 'wp_cache_not_logged_in', 2 );
	wpsc_set_default_gc();
	if ( ! wp_cache_is_enabled() ) {
		WP_CLI::error( 'WP Super Cache did not switch caching on (is wp-content writable?).' );
	}
}

/** Empties the page cache, so that no visitor gets a page from before a switch. */
function jg_lab_clear_page_cache() {
	if ( is_plugin_active( JG_LAB_PLUGINS['cache'] ) && function_exists( 'wp_cache_clear_cache' ) ) {
		wp_cache_clear_cache();
	}
}

// --- status --------------------------------------------------------------------------------------

/** The current value of every dimension, read from the site itself (not from what was last asked for). */
function jg_lab_status() {
	$kind = function ( $page ) {
		$post = get_post( wc_get_page_id( $page ) );
		if ( ! $post || 'publish' !== $post->post_status ) {
			return 'missing';
		}
		if ( has_block( "woocommerce/$page", $post ) ) {
			return 'blocks';
		}
		return has_shortcode( $post->post_content, "woocommerce_$page" ) ? 'classic' : 'other';
	};
	$cart     = $kind( 'cart' );
	$checkout = $kind( 'checkout' );

	$stylesheet = get_stylesheet();
	if ( 'storefront' === $stylesheet ) {
		$theme = 'storefront';
	} else {
		$theme = WP_DEFAULT_THEME === $stylesheet ? 'block' : $stylesheet;
	}

	$slugs = array( get_post_field( 'post_name', wc_get_page_id( 'cart' ) ), get_post_field( 'post_name', wc_get_page_id( 'checkout' ) ) );
	if ( array( 'cart', 'checkout' ) === $slugs ) {
		$slug = 'en';
	} else {
		$slug = array( 'kalathi', 'tameio' ) === $slugs ? 'el' : implode( '+', $slugs );
	}

	$banners = array();
	foreach ( array( 'cookie-notice', 'complianz' ) as $name ) {
		if ( is_plugin_active( JG_LAB_PLUGINS[ $name ] ) ) {
			$banners[] = $name;
		}
	}

	$caching = is_plugin_active( JG_LAB_PLUGINS['cache'] ) && defined( 'WP_CACHE' ) && WP_CACHE && ! empty( $GLOBALS['cache_enabled'] );
	$locale  = (string) get_option( 'WPLANG' );
	return array(
		'checkout' => $cart === $checkout ? $checkout : "cart:$cart+checkout:$checkout",
		'theme'    => $theme,
		'lang'     => '' === $locale || 'en_US' === $locale ? 'en' : $locale,
		'slugs'    => $slug,
		'banner'   => $banners ? implode( '+', $banners ) : 'none',
		'cache'    => $caching ? 'on' : 'off',
		'guest'    => 'yes' === get_option( 'woocommerce_enable_guest_checkout' ) ? 'on' : 'off',
		'shape'    => get_option( 'jg_lab_shape', 'normal' ),
	);
}

/**
 * The addresses a visitor walks through, in that order. "add-to-cart" is the product page with what
 * the "Add to cart" button of that product sends.
 */
function jg_lab_urls() {
	$shape   = get_option( 'jg_lab_shape', 'normal' );
	$product = null;
	foreach ( wc_get_products( array( 'limit' => -1, 'status' => 'publish', 'orderby' => 'date' ) ) as $candidate ) {
		if ( ! $product && (float) $candidate->get_price() > 0 && $candidate->is_in_stock() ) {
			$product = $candidate;
		}
	}
	$link = $product ? $product->get_permalink() : '';
	$sent = array( 'add-to-cart' => $product ? $product->get_id() : 0 );
	if ( $product && $product->is_type( 'variable' ) ) {
		foreach ( array_map( 'wc_get_product', $product->get_children() ) as $variation ) {
			if ( $variation->is_in_stock() ) {
				$sent += array( 'variation_id' => $variation->get_id() ) + $variation->get_variation_attributes();
				break;
			}
		}
	}
	if ( 'required-addon' === $shape ) {
		$sent['addon-label'] = 'Maria';
	}
	$urls = array(
		'home'        => home_url( '/' ),
		'shop'        => get_permalink( wc_get_page_id( 'shop' ) ),
		'product'     => $link,
		'add-to-cart' => $link . '?' . http_build_query( $sent ),
		'cart'        => wc_get_cart_url(),
		'checkout'    => wc_get_checkout_url(),
		'contact'     => get_permalink( jg_lab_page_id( 'contact' ) ),
		'store-api'   => rest_url( 'wc/store/v1/products' ),
	);
	if ( 'prices-after-login' === $shape ) {
		// Visitors cannot fill a cart here, and an empty checkout leads back to the cart.
		unset( $urls['add-to-cart'], $urls['checkout'] );
	}
	return $urls;
}
