<?php
/**
 * Plugin Name: JourneyGuard lab: a plugin that waits for a dead server
 * Description: Lab only. On every request this plugin asks a licence server that no longer answers and gives up after 12 seconds, so every page needs 12 seconds to its first byte.
 *
 * @package JourneyGuard\Lab
 */

add_action(
	'init',
	function () {
		if ( 'cli' !== PHP_SAPI && ! wp_doing_cron() ) {
			sleep( 12 );
		}
	}
);
