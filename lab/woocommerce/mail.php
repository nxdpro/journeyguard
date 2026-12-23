<?php
/**
 * Prints the lab's mailbox. mail.sh runs it in a throwaway PHP container:
 *   php -- <address of the mailbox on the mail server> list
 *   php -- <address of the mailbox on the mail server> show <number>
 *
 * @package JourneyGuard\Lab
 */

list( , $address, $command, $number ) = $argv;

$messages = json_decode( (string) @file_get_contents( $address ), true );
if ( ! is_array( $messages ) ) {
	fwrite( STDERR, "error: the mail server gave no list of messages\n" );
	exit( 1 );
}

if ( 'show' === $command ) {
	if ( ! isset( $messages[ $number - 1 ] ) ) {
		fwrite( STDERR, "error: there is no message $number (the mailbox holds " . count( $messages ) . ")\n" );
		exit( 1 );
	}
	echo rtrim( str_replace( "\r\n", "\n", $messages[ $number - 1 ]['mimeMessage'] ) ), "\n";
	exit( 0 );
}

foreach ( $messages as $index => $message ) {
	// Subjects and names in Greek travel encoded (=?UTF-8?...?=): show them as a mail program would.
	$headers = iconv_mime_decode_headers( $message['mimeMessage'], ICONV_MIME_DECODE_CONTINUE_ON_ERROR, 'UTF-8' );
	$header  = function ( $name ) use ( $headers ) {
		$value = isset( $headers[ $name ] ) ? $headers[ $name ] : '';
		return is_array( $value ) ? end( $value ) : $value;
	};
	printf( "%3d  %s\n", $index + 1, $header( 'Subject' ) );
	printf( "     from %s to %s, %s\n", $header( 'From' ), $header( 'To' ), $header( 'Date' ) );
	if ( '' !== $header( 'Reply-To' ) ) {
		printf( "     reply to %s\n", $header( 'Reply-To' ) );
	}
}
echo count( $messages ), 1 === count( $messages ) ? " message\n" : " messages\n";
