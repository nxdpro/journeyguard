<?php
/**
 * Plugin Name: JourneyGuard lab: a security plugin that closes the REST API
 * Description: Lab only. What "disable the REST API for visitors" does in many security plugins: every /wp-json/ address answers 401 to anyone who is not logged in. The block cart and checkout talk to the shop through exactly that API.
 *
 * @package JourneyGuard\Lab
 */

add_filter(
	'rest_authentication_errors',
	function ( $result ) {
		// WooCommerce answers "true" for its own Store API; plugins of this kind do not care.
		if ( is_wp_error( $result ) || is_user_logged_in() ) {
			return $result;
		}
		return new WP_Error( 'rest_login_required', 'REST API restricted to authenticated users.', array( 'status' => 401 ) );
	},
	99
);
