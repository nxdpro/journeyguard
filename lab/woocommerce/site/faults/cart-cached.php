<?php
/**
 * Plugin Name: JourneyGuard lab: a page cache that also caches cart and checkout
 * Description: Lab only. Stands in for a cache at the host or the CDN set to "cache everything": the cart and checkout pages are saved once, as the first visitor got them, and handed to everyone, whatever is in their cart.
 *
 * @package JourneyGuard\Lab
 */

( function () {
	$path = (string) wp_parse_url( isset( $_SERVER['REQUEST_URI'] ) ? $_SERVER['REQUEST_URI'] : '', PHP_URL_PATH ); // phpcs:ignore
	if ( 'cli' === PHP_SAPI || 'GET' !== $_SERVER['REQUEST_METHOD'] || ! preg_match( '#^/(cart|checkout|kalathi|tameio)/$#', $path ) ) {
		return;
	}
	$folder = WP_CONTENT_DIR . '/cache/jg-page-cache';
	$file   = $folder . '/' . md5( $path ) . '.json';
	if ( is_file( $file ) ) {
		$saved = json_decode( file_get_contents( $file ), true );
		http_response_code( $saved['status'] );
		header( 'Content-Type: text/html; charset=UTF-8' );
		header( 'X-Cache: HIT' );
		if ( $saved['location'] ) {
			header( 'Location: ' . $saved['location'] );
		}
		echo base64_decode( $saved['body'] ); // phpcs:ignore
		exit;
	}
	wp_mkdir_p( $folder );
	ob_start(
		function ( $body ) use ( $file ) {
			$location = '';
			foreach ( headers_list() as $header ) {
				if ( 0 === stripos( $header, 'Location:' ) ) {
					$location = trim( substr( $header, 9 ) );
				}
			}
			$saved = array(
				'status'   => http_response_code(),
				'location' => $location,
				'body'     => base64_encode( $body ),
			);
			file_put_contents( $file, wp_json_encode( $saved ) );
			return $body;
		}
	);
} )();
