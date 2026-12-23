<?php
/**
 * Reads or changes the lab's variants. variant.sh runs it through WP-CLI:
 *   wp eval-file variant.php status                    one "dimension=value" line per dimension
 *   wp eval-file variant.php urls                      the addresses a visitor walks through
 *   wp eval-file variant.php set <dimension> <value>   switch one dimension
 *   wp eval-file variant.php finish <dimension>        the part of a switch that needs a new process
 *
 * @package JourneyGuard\Lab
 */

require __DIR__ . '/functions.php';

$command = isset( $args[0] ) ? $args[0] : 'status';
// A new site language, or a plugin that was just switched on, only takes full effect in the next
// PHP process. These switches are finished there.
$finish = array(
	'lang'   => 'jg_lab_write_texts',
	'banner' => 'jg_lab_setup_banner',
	'cache'  => 'jg_lab_setup_cache',
);

switch ( $command ) {
	case 'status':
		foreach ( jg_lab_status() as $name => $value ) {
			echo "$name=$value\n";
		}
		break;

	case 'urls':
		foreach ( jg_lab_urls() as $name => $value ) {
			echo "$name $value\n";
		}
		break;

	case 'set':
		$dimensions = jg_lab_dimensions();
		if ( 3 !== count( $args ) || ! isset( $dimensions[ $args[1] ] ) || ! in_array( $args[2], $dimensions[ $args[1] ], true ) ) {
			WP_CLI::error( 'Usage: variant.php set <dimension> <value>' );
		}
		call_user_func( 'jg_lab_set_' . $args[1], $args[2] );
		jg_lab_clear_page_cache();
		break;

	case 'finish':
		if ( isset( $args[1], $finish[ $args[1] ] ) ) {
			call_user_func( $finish[ $args[1] ] );
			jg_lab_clear_page_cache();
		}
		break;

	default:
		WP_CLI::error( "Unknown command: $command" );
}
