<?php
/**
 * Plugin Name: JourneyGuard lab: a firewall rule against the contact form
 * Description: Lab only. A security plugin refuses the address Contact Form 7 sends its messages to. The rest of the REST API works.
 *
 * @package JourneyGuard\Lab
 */

add_filter(
	'rest_pre_dispatch',
	function ( $result, $server, $request ) {
		if ( 0 === strpos( $request->get_route(), '/contact-form-7/' ) && ! is_user_logged_in() ) {
			return new WP_Error( 'rest_forbidden', 'Sorry, you are not allowed to do that.', array( 'status' => 403 ) );
		}
		return $result;
	},
	10,
	3
);
