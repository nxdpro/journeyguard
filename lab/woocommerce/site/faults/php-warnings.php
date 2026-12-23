<?php
/**
 * Plugin Name: JourneyGuard lab: PHP warnings printed on every page
 * Description: Lab only. A host that shows PHP messages to visitors and two old plugins that cause them: every page carries warnings and a deprecation notice, and the shop works all the same.
 *
 * @package JourneyGuard\Lab
 */

/** Prints a real PHP message where the page is at that moment, as a careless plugin does. */
function jg_lab_warn() {
	// phpcs:disable
	$before = array( ini_get( 'display_errors' ), ini_get( 'html_errors' ), error_reporting( E_ALL ) );
	ini_set( 'display_errors', '1' );
	ini_set( 'html_errors', '1' );
	$settings = array();
	echo $settings['colour'];
	array_sum( array( 'a' ) );
	strlen( null );
	ini_set( 'display_errors', $before[0] );
	ini_set( 'html_errors', $before[1] );
	error_reporting( $before[2] );
	// phpcs:enable
}
add_action( 'wp_body_open', 'jg_lab_warn' );
add_action( 'woocommerce_before_main_content', 'jg_lab_warn' );
add_action( 'wp_footer', 'jg_lab_warn' );
