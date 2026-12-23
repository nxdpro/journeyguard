<?php
/**
 * Plugin Name: JourneyGuard lab: a mail server that cannot be reached
 * Description: Lab only. The host closed the port of the mail server (or the password of the mailbox changed): WordPress cannot hand over a single message and the contact form says so.
 *
 * @package JourneyGuard\Lab
 */

add_action(
	'phpmailer_init',
	function ( $phpmailer ) {
		$phpmailer->Port    = 2525;
		$phpmailer->Timeout = 5;
	},
	99
);
