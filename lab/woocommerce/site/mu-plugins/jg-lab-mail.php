<?php
/**
 * Plugin Name: JourneyGuard lab: mail
 * Description: Lab only. Hands every email of this shop to the lab's own mail server (GreenMail), so a sent contact form or an order email can be read back over IMAP and nothing leaves the machine.
 *
 * Remove this file and the shop cannot send mail at all (the container has no sendmail), which is
 * how a host with broken mail behaves.
 *
 * @package JourneyGuard\Lab
 */

add_action(
	'phpmailer_init',
	function ( $phpmailer ) {
		$phpmailer->isSMTP();
		$phpmailer->Host     = 'mail';
		$phpmailer->Port     = 3025;
		$phpmailer->SMTPAuth = false;
		// GreenMail offers STARTTLS with a self-signed certificate, which PHPMailer would refuse.
		$phpmailer->SMTPAutoTLS = false;
	}
);

// WordPress would send as wordpress@127.0.0.1, an address its own mailer rejects as invalid.
add_filter(
	'wp_mail_from',
	function ( $from ) {
		return preg_match( '/@(localhost|[\d.]+)$/', $from ) ? get_option( 'admin_email' ) : $from;
	}
);
