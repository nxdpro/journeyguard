/**
 * Shows the lab's imitation card gateways in the block checkout (see jg-lab-gateways.php).
 * Plain JavaScript on purpose: the lab has no build step.
 */
( function () {
	var registry = window.wc.wcBlocksRegistry;
	var settings = window.wc.wcSettings;
	var el = window.wp.element.createElement;
	var decode = window.wp.htmlEntities.decodeEntities;

	[ 'vivawallet_native', 'jccgateway' ].forEach( function ( id ) {
		// No data means the gateway is switched off in WooCommerce.
		var data = settings.getPaymentMethodData( id, null );
		if ( ! data ) {
			return;
		}
		var title = decode( data.title || '' );
		var Label = function ( props ) {
			return el( props.components.PaymentMethodLabel, { text: title } );
		};
		var Content = function () {
			return el( 'p', null, decode( data.description || '' ) );
		};
		registry.registerPaymentMethod( {
			name: id,
			label: el( Label ),
			content: el( Content ),
			edit: el( Content ),
			canMakePayment: function () {
				return true;
			},
			ariaLabel: title,
			supports: { features: data.supports || [ 'products' ] },
		} );
	} );
} )();
