<?php
/**
 * Lists the Greek language packs this site can use, one per line for up.sh:
 *   <path on downloads.wordpress.org/translation/> <file name in the cache> <folder under wp-content/languages> <name>
 *
 * @package JourneyGuard\Lab
 */

$version = get_bloginfo( 'version' );
echo "core/$version el-core-$version.zip . WordPress\n";
foreach ( get_plugins() as $file => $plugin ) {
	$slug = dirname( $file );
	echo "plugin/$slug/{$plugin['Version']} el-plugin-$slug-{$plugin['Version']}.zip plugins $slug\n";
}
foreach ( array( 'storefront', WP_DEFAULT_THEME ) as $slug ) {
	$version = wp_get_theme( $slug )->get( 'Version' );
	echo "theme/$slug/$version el-theme-$slug-$version.zip themes $slug\n";
}
