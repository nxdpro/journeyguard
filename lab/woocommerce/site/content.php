<?php
/**
 * What the lab shop contains: a small coffee roaster in Limassol that sells to Cyprus and Greece.
 *
 * Every text is given in English and in Greek. seed.php creates the shop in English; "variant.sh
 * lang=el" rewrites the same pages and products in Greek, like a shop that was set up in Greek.
 * Texts that belong to WooCommerce or Contact Form 7 (button labels, "Cash on delivery", the form's
 * answers) are not listed here: they come from those plugins' own translations.
 *
 * @package JourneyGuard\Lab
 */

return array(
	'tagline'    => array(
		'en' => 'Small-batch coffee, roasted in Limassol',
		'el' => 'Καφές μικρής παραγωγής, καβουρδισμένος στη Λεμεσό',
	),

	// Pages the shop owner wrote. WooCommerce creates Shop, Cart, Checkout and My account itself.
	'pages'      => array(
		'home'    => array(
			'slug'  => 'home',
			'title' => array(
				'en' => 'Home',
				'el' => 'Αρχική',
			),
			'text'  => array(
				'en' => array(
					'heading'    => 'Freshly roasted in Limassol',
					'intro'      => 'Small-batch coffee, roasted every Monday and sent to Cyprus and Greece within 48 hours.',
					'button'     => 'Visit the shop',
					'favourites' => 'Our favourites',
				),
				'el' => array(
					'heading'    => 'Φρεσκοκαβουρδισμένος στη Λεμεσό',
					'intro'      => 'Καφές μικρής παραγωγής, που καβουρδίζεται κάθε Δευτέρα και φτάνει σε Κύπρο και Ελλάδα μέσα σε 48 ώρες.',
					'button'     => 'Δείτε το κατάστημα',
					'favourites' => 'Οι αγαπημένοι μας',
				),
			),
		),
		'contact' => array(
			'slug'  => 'contact',
			'title' => array(
				'en' => 'Contact',
				'el' => 'Επικοινωνία',
			),
			'text'  => array(
				'en' => array(
					'intro'      => 'Questions about an order or about our coffee? Write to us and we will answer within one working day.',
					'address'    => 'Aegean Coffee Co., 114 Anexartisias Street, 3040 Limassol, Cyprus',
					'hours'      => 'Tel. +357 25 000000 · Monday to Friday, 9:00 to 17:00',
					'acceptance' => 'I agree that my details are used to answer my message, as described in the privacy policy.',
				),
				'el' => array(
					'intro'      => 'Έχετε απορίες για μια παραγγελία ή για τον καφέ μας; Γράψτε μας και θα σας απαντήσουμε μέσα σε μία εργάσιμη ημέρα.',
					'address'    => 'Aegean Coffee Co., Ανεξαρτησίας 114, 3040 Λεμεσός, Κύπρος',
					'hours'      => 'Τηλ. +357 25 000000 · Δευτέρα έως Παρασκευή, 9:00 με 17:00',
					'acceptance' => 'Συμφωνώ να χρησιμοποιηθούν τα στοιχεία μου για την απάντηση στο μήνυμά μου, όπως περιγράφεται στην πολιτική απορρήτου.',
				),
			),
		),
		'privacy' => array(
			'slug'  => 'privacy-policy',
			'title' => array(
				'en' => 'Privacy Policy',
				'el' => 'Πολιτική απορρήτου',
			),
			'text'  => array(
				'en' => array(
					'We keep the details you give us at checkout (name, address, email and phone) to deliver your order and to answer your messages. We never sell them.',
					'Card payments are handled by our payment providers; we never see or store your card number.',
					'You can ask for a copy of your data, or for its deletion, at any time through the contact form.',
				),
				'el' => array(
					'Κρατάμε τα στοιχεία που μας δίνετε στο ταμείο (όνομα, διεύθυνση, email και τηλέφωνο) για να παραδώσουμε την παραγγελία σας και να απαντάμε στα μηνύματά σας. Δεν τα πουλάμε ποτέ.',
					'Οι πληρωμές με κάρτα γίνονται από τους παρόχους πληρωμών μας· εμείς δεν βλέπουμε και δεν αποθηκεύουμε ποτέ τον αριθμό της κάρτας σας.',
					'Μπορείτε να ζητήσετε αντίγραφο ή διαγραφή των στοιχείων σας οποιαδήποτε στιγμή, από τη φόρμα επικοινωνίας.',
				),
			),
		),
		'terms'   => array(
			'slug'  => 'terms-and-conditions',
			'title' => array(
				'en' => 'Terms and Conditions',
				'el' => 'Όροι και προϋποθέσεις',
			),
			'text'  => array(
				'en' => array(
					'Orders are roasted and sent within two working days. Delivery in Cyprus and Greece takes one to three working days.',
					'Prices include VAT. You can return unopened products within 14 days for a full refund.',
					'If something arrives damaged, write to us within 48 hours and we will replace it.',
				),
				'el' => array(
					'Οι παραγγελίες καβουρδίζονται και αποστέλλονται μέσα σε δύο εργάσιμες ημέρες. Η παράδοση σε Κύπρο και Ελλάδα διαρκεί μία έως τρεις εργάσιμες ημέρες.',
					'Οι τιμές περιλαμβάνουν ΦΠΑ. Μπορείτε να επιστρέψετε κλειστά προϊόντα μέσα σε 14 ημέρες και να πάρετε πίσω ολόκληρο το ποσό.',
					'Αν κάτι φτάσει χαλασμένο, γράψτε μας μέσα σε 48 ώρες και θα το αντικαταστήσουμε.',
				),
			),
		),
	),

	'categories' => array(
		'coffee'      => array(
			'en' => 'Coffee',
			'el' => 'Καφές',
		),
		'accessories' => array(
			'en' => 'Accessories',
			'el' => 'Αξεσουάρ',
		),
		'gifts'       => array(
			'en' => 'Gifts',
			'el' => 'Δώρα',
		),
	),

	// The two options of the variable product. Keys are the attribute and term slugs.
	'attributes' => array(
		'pack-size' => array(
			'label' => array(
				'en' => 'Pack size',
				'el' => 'Συσκευασία',
			),
			'terms' => array(
				'250g' => array(
					'en' => '250g',
					'el' => '250γρ',
				),
				'1kg'  => array(
					'en' => '1kg',
					'el' => '1 κιλό',
				),
			),
		),
		'grind'     => array(
			'label' => array(
				'en' => 'Grind',
				'el' => 'Άλεσμα',
			),
			'terms' => array(
				'whole-bean' => array(
					'en' => 'Whole bean',
					'el' => 'Σε κόκκους',
				),
				'ground'     => array(
					'en' => 'Ground',
					'el' => 'Αλεσμένος',
				),
			),
		),
	),

	/*
	 * Products, oldest first: the last ones are the newest and head the shop page and the Store API,
	 * so an ordinary paid, in-stock, shippable product is what a visitor (or a monitor) meets first.
	 * 'colour' paints the product picture (seed.php draws one, so the lab needs no image files).
	 */
	'products'   => array(
		'brewing-guide'        => array(
			'kind'     => 'free',
			'price'    => '0.00',
			'category' => 'gifts',
			'colour'   => '7a8c6e',
			'name'     => array(
				'en' => 'Home Brewing Guide (e-book)',
				'el' => 'Οδηγός για καφέ στο σπίτι (e-book)',
			),
			'summary'  => array(
				'en' => 'Twenty pages on grind, water and timing. Free, sent by email.',
				'el' => 'Είκοσι σελίδες για το άλεσμα, το νερό και τους χρόνους. Δωρεάν, με email.',
			),
		),
		'gift-card-25'         => array(
			'kind'     => 'virtual',
			'price'    => '25.00',
			'category' => 'gifts',
			'colour'   => 'b5533c',
			'name'     => array(
				'en' => 'Gift Card €25',
				'el' => 'Δωροκάρτα 25€',
			),
			'summary'  => array(
				'en' => 'Sent by email within minutes. Valid for one year on everything in the shop.',
				'el' => 'Έρχεται με email μέσα σε λίγα λεπτά. Ισχύει για έναν χρόνο, για όλα τα προϊόντα του καταστήματος.',
			),
		),
		'limited-geisha'       => array(
			'kind'     => 'sold-out',
			'price'    => '18.00',
			'category' => 'coffee',
			'colour'   => '5e4b8b',
			'name'     => array(
				'en' => 'Limited Harvest Geisha 100g',
				'el' => 'Geisha περιορισμένης σοδειάς 100γρ',
			),
			'summary'  => array(
				'en' => 'Jasmine and bergamot. Only forty bags each spring.',
				'el' => 'Γιασεμί και περγαμόντο. Μόνο σαράντα σακουλάκια κάθε άνοιξη.',
			),
		),
		'single-origin-filter' => array(
			'kind'       => 'variable',
			// One price per pack size; "250g, whole bean" comes first in the menus and is sold out.
			'prices'     => array(
				'250g' => '11.50',
				'1kg'  => '38.00',
			),
			'sold_out'   => array( '250g', 'whole-bean' ),
			'category'   => 'coffee',
			'colour'     => '2f6f73',
			'name'       => array(
				'en' => 'Single Origin Filter Coffee',
				'el' => 'Μονοποικιλιακός καφές φίλτρου',
			),
			'summary'    => array(
				'en' => 'This season: Ethiopia Guji, with notes of peach and black tea. Choose the pack and the grind.',
				'el' => 'Αυτή την εποχή: Αιθιοπία Guji, με νότες ροδάκινου και μαύρου τσαγιού. Διαλέξτε συσκευασία και άλεσμα.',
			),
		),
		'gift-box'             => array(
			'kind'     => 'simple',
			'price'    => '29.00',
			'category' => 'gifts',
			'colour'   => '9c2f4b',
			'name'     => array(
				'en' => 'Coffee Lover’s Gift Box',
				'el' => 'Κουτί δώρου για λάτρεις του καφέ',
			),
			'summary'  => array(
				'en' => 'Two 250g bags of your choice, a ceramic mug and a handwritten card.',
				'el' => 'Δύο σακουλάκια 250γρ της επιλογής σας, μια κεραμική κούπα και μια χειρόγραφη κάρτα.',
			),
		),
		'espresso-capsules'    => array(
			'kind'     => 'simple',
			'price'    => '4.90',
			'category' => 'coffee',
			'colour'   => '3d3d3d',
			'name'     => array(
				'en' => 'Espresso Capsules (10 pack)',
				'el' => 'Κάψουλες espresso (10 τεμάχια)',
			),
			'summary'  => array(
				'en' => 'Our espresso blend in compostable capsules.',
				'el' => 'Το χαρμάνι espresso μας σε κομποστοποιήσιμες κάψουλες.',
			),
		),
		'copper-briki'         => array(
			'kind'     => 'simple',
			'price'    => '14.00',
			'category' => 'accessories',
			'colour'   => 'c0703a',
			'name'     => array(
				'en' => 'Copper Briki (coffee pot)',
				'el' => 'Χάλκινο μπρίκι',
			),
			'summary'  => array(
				'en' => 'Hand-hammered copper pot for two cups of Greek coffee.',
				'el' => 'Σφυρήλατο χάλκινο μπρίκι για δύο φλιτζάνια ελληνικό καφέ.',
			),
		),
		'decaf-house-blend'    => array(
			'kind'       => 'simple',
			'price'      => '9.50',
			'sale_price' => '7.90',
			'category'   => 'coffee',
			'colour'     => '8a6d3b',
			'name'       => array(
				'en' => 'Decaf House Blend 250g',
				'el' => 'Χαρμάνι decaf 250γρ',
			),
			'summary'    => array(
				'en' => 'All the chocolate and hazelnut, none of the caffeine.',
				'el' => 'Όλη η σοκολάτα και το φουντούκι, χωρίς καθόλου καφεΐνη.',
			),
		),
		'ceramic-mug'          => array(
			'kind'     => 'simple',
			'price'    => '12.00',
			'category' => 'accessories',
			'colour'   => '4f7ca8',
			'name'     => array(
				'en' => 'Ceramic Mug',
				'el' => 'Κεραμική κούπα',
			),
			'summary'  => array(
				'en' => 'Handmade stoneware mug, 300 ml, glazed in Aegean blue.',
				'el' => 'Χειροποίητη κεραμική κούπα, 300 ml, με γαλάζιο του Αιγαίου.',
			),
		),
		'greek-coffee'         => array(
			'kind'     => 'simple',
			'price'    => '5.40',
			'category' => 'coffee',
			'colour'   => '6f4a2c',
			'name'     => array(
				'en' => 'Greek Coffee 200g',
				'el' => 'Ελληνικός καφές 200γρ',
			),
			'summary'  => array(
				'en' => 'Ground as fine as flour for the briki, the traditional way.',
				'el' => 'Αλεσμένος ψιλός σαν αλεύρι για το μπρίκι, με τον παραδοσιακό τρόπο.',
			),
		),
		'espresso-blend'       => array(
			'kind'     => 'simple',
			'price'    => '8.90',
			'category' => 'coffee',
			'colour'   => 'c89f6d',
			'name'     => array(
				'en' => 'Espresso Blend 250g',
				'el' => 'Χαρμάνι espresso 250γρ',
			),
			'summary'  => array(
				'en' => 'A dark, syrupy blend of Brazilian and Ethiopian beans. Roasted every Monday.',
				'el' => 'Σκούρο, πλούσιο χαρμάνι από κόκκους Βραζιλίας και Αιθιοπίας. Καβουρδίζεται κάθε Δευτέρα.',
			),
		),
	),

	// Names the shop owner gave to the tax, the delivery options and the card gateways.
	'tax'        => array(
		'en' => 'VAT',
		'el' => 'ΦΠΑ',
	),
	'shipping'   => array(
		'flat_rate'    => array(
			'en' => 'Courier delivery',
			'el' => 'Αποστολή με courier',
		),
		'local_pickup' => array(
			'en' => 'Pickup from our shop in Limassol',
			'el' => 'Παραλαβή από το κατάστημά μας στη Λεμεσό',
		),
	),
	'gateways'   => array(
		'vivawallet_native' => array(
			'title'       => array(
				'en' => 'Viva.com | Pay by card',
				'el' => 'Viva.com | Πληρωμή με κάρτα',
			),
			'description' => array(
				'en' => 'Pay safely with your credit or debit card. You will be taken to Viva.com to complete the payment.',
				'el' => 'Πληρώστε με ασφάλεια με την πιστωτική ή χρεωστική σας κάρτα. Θα μεταφερθείτε στη Viva.com για να ολοκληρώσετε την πληρωμή.',
			),
		),
		'jccgateway'        => array(
			'title'       => array(
				'en' => 'JCC',
				'el' => 'JCC',
			),
			'description' => array(
				'en' => 'Pay by card (Visa, Mastercard) through the secure JCC payment page.',
				'el' => 'Πληρωμή με κάρτα (Visa, Mastercard) μέσω της ασφαλούς σελίδας πληρωμών της JCC.',
			),
		),
	),
	'menu'       => array( 'home', 'shop', 'contact', 'myaccount' ),
);
