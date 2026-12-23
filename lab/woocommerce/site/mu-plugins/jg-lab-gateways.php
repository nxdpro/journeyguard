<?php
/**
 * Plugin Name: JourneyGuard lab: card gateways
 * Description: Lab only. Two imitation card gateways of the "redirect" kind that most Greek and Cypriot shops use, with the ids and titles of the real plugins (Viva.com and JCC). No money moves: "paying" leads to a page of this lab.
 *
 * They exist so the payment step of a monitor can be tried against a checkout that offers cards next
 * to cash on delivery, and so a missing card gateway can be simulated:
 *   wp.sh wc payment_gateway update vivawallet_native --enabled=false --user=admin
 *
 * @package JourneyGuard\Lab
 */

/** Id => name in the admin, title and description the customer sees. */
function jg_lab_gateways() {
	return array(
		'vivawallet_native' => array(
			'Viva.com Smart Checkout (lab imitation)',
			'Viva.com | Pay by card',
			'Pay safely with your credit or debit card. You will be taken to Viva.com to complete the payment.',
		),
		'jccgateway'        => array(
			'JCC Payment Gateway (lab imitation)',
			'JCC',
			'Pay by card (Visa, Mastercard) through the secure JCC payment page.',
		),
	);
}

add_action(
	'plugins_loaded',
	function () {
		if ( ! class_exists( 'WC_Payment_Gateway' ) ) {
			return;
		}

		/** A gateway that sends the customer away to pay, like the hosted pages of banks. */
		class JG_Lab_Redirect_Gateway extends WC_Payment_Gateway {
			public function __construct( $id, $method_title, $title, $description ) {
				$this->id                 = $id;
				$this->method_title       = $method_title;
				$this->method_description = 'Imitation gateway of the JourneyGuard lab. No money moves.';
				$this->has_fields         = false;
				$this->supports           = array( 'products' );
				$this->form_fields        = array(
					'enabled'     => array(
						'title'   => 'Enable',
						'type'    => 'checkbox',
						'label'   => 'Offer this payment method',
						'default' => 'yes',
					),
					'title'       => array(
						'title'   => 'Title',
						'type'    => 'text',
						'default' => $title,
					),
					'description' => array(
						'title'   => 'Description',
						'type'    => 'textarea',
						'default' => $description,
					),
				);
				$this->init_settings();
				$this->enabled     = $this->get_option( 'enabled' );
				$this->title       = $this->get_option( 'title' );
				$this->description = $this->get_option( 'description' );
				add_action( 'woocommerce_update_options_payment_gateways_' . $id, array( $this, 'process_admin_options' ) );
			}

			/** The order waits for payment and the customer leaves for the (imitation) payment page. */
			public function process_payment( $order_id ) {
				$order = wc_get_order( $order_id );
				$order->update_status( 'pending', 'Customer sent to the imitation payment page of the lab.' );
				return array(
					'result'   => 'success',
					'redirect' => add_query_arg(
						array(
							'jg-lab-pay' => $this->id,
							'order'      => $order_id,
							'key'        => $order->get_order_key(),
						),
						home_url( '/' )
					),
				);
			}
		}

		add_filter(
			'woocommerce_payment_gateways',
			function ( $gateways ) {
				foreach ( jg_lab_gateways() as $id => $texts ) {
					$gateways[] = new JG_Lab_Redirect_Gateway( $id, $texts[0], $texts[1], $texts[2] );
				}
				return $gateways;
			}
		);
	}
);

// The block checkout only lists gateways that register a script for it.
add_action(
	'woocommerce_blocks_loaded',
	function () {
		if ( ! class_exists( 'Automattic\WooCommerce\Blocks\Payments\Integrations\AbstractPaymentMethodType' ) ) {
			return;
		}

		/** Tells the block checkout about one imitation gateway. */
		class JG_Lab_Blocks_Gateway extends Automattic\WooCommerce\Blocks\Payments\Integrations\AbstractPaymentMethodType {
			public function __construct( $id ) {
				$this->name = $id;
			}

			public function initialize() {
				$texts          = jg_lab_gateways()[ $this->name ];
				$this->settings = wp_parse_args(
					get_option( 'woocommerce_' . $this->name . '_settings', array() ),
					array(
						'enabled'     => 'yes',
						'title'       => $texts[1],
						'description' => $texts[2],
					)
				);
			}

			public function is_active() {
				return 'yes' === $this->get_setting( 'enabled' );
			}

			public function get_payment_method_script_handles() {
				wp_register_script(
					'jg-lab-gateways',
					plugins_url( 'jg-lab-gateways.js', __FILE__ ),
					array( 'wc-blocks-registry', 'wc-settings', 'wp-element', 'wp-html-entities' ),
					'1',
					true
				);
				return array( 'jg-lab-gateways' );
			}

			public function get_payment_method_data() {
				return array(
					'title'       => $this->get_setting( 'title' ),
					'description' => $this->get_setting( 'description' ),
					'supports'    => array( 'products' ),
				);
			}
		}

		add_action(
			'woocommerce_blocks_payment_method_type_registration',
			function ( $registry ) {
				foreach ( array_keys( jg_lab_gateways() ) as $id ) {
					$registry->register( new JG_Lab_Blocks_Gateway( $id ) );
				}
			}
		);
	}
);

// The imitation payment page: "pay" completes the order, "cancel" returns to the cart.
add_action(
	'template_redirect',
	function () {
		// phpcs:disable WordPress.Security.NonceVerification -- the order key is the secret, as with real gateways.
		if ( empty( $_GET['jg-lab-pay'] ) || ! function_exists( 'wc_get_order' ) ) {
			return;
		}
		$order = wc_get_order( absint( $_GET['order'] ?? 0 ) );
		if ( ! $order || ! hash_equals( $order->get_order_key(), (string) wp_unslash( $_GET['key'] ?? '' ) ) ) {
			wp_die( 'Unknown order.', 'Payment', 404 );
		}
		$result = sanitize_key( $_GET['result'] ?? '' );
		// phpcs:enable
		if ( 'paid' === $result ) {
			$order->payment_complete( 'LAB-' . $order->get_id() );
			wp_safe_redirect( $order->get_checkout_order_received_url() );
			exit;
		}
		if ( 'cancelled' === $result ) {
			wp_safe_redirect( $order->get_cancel_order_url_raw() );
			exit;
		}
		$here = remove_query_arg( 'result' );
		nocache_headers();
		printf(
			'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Payment page (lab imitation)</title></head>'
			. '<body style="font:16px/1.5 sans-serif;max-width:32em;margin:4em auto;padding:0 1em"><h1>Payment page (lab imitation)</h1>'
			. '<p>Order %1$s, total %2$s. This page stands in for the hosted payment page of a bank. No money moves.</p>'
			. '<p><a id="jg-lab-pay" href="%3$s">Pay</a> &nbsp; <a id="jg-lab-cancel" href="%4$s">Cancel and return to the shop</a></p></body></html>',
			esc_html( $order->get_order_number() ),
			wp_kses_post( $order->get_formatted_order_total() ),
			esc_url( add_query_arg( 'result', 'paid', $here ) ),
			esc_url( add_query_arg( 'result', 'cancelled', $here ) )
		);
		exit;
	}
);
