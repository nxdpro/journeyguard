<?php
// The Greek texts of the lab shops: what a visitor sees between the home page and the checkout.
// OpenCart's own Greek translation is only offered on its marketplace, so the lab brings a small one
// of its own. tool.php writes a complete language folder: every English file, plus these texts on top.
// Everything that is not listed here (back office mails, account pages, gift certificates) stays English.

$common = [
	'code' => 'el', 'decimal_point' => ',', 'thousand_point' => '.',
	'text_yes' => 'Ναι', 'text_no' => 'Όχι', 'text_none' => ' --- Κανένα --- ', 'text_select' => ' --- Επιλέξτε --- ',
	'text_pagination' => 'Εμφάνιση %d έως %d από %d (%d σελίδες)', 'text_loading' => 'Φόρτωση...', 'text_no_results' => 'Δεν βρέθηκαν αποτελέσματα!',
	'button_back' => 'Πίσω', 'button_continue' => 'Συνέχεια', 'button_cart' => 'Προσθήκη στο καλάθι', 'button_cancel' => 'Ακύρωση',
	'button_compare' => 'Σύγκριση προϊόντος', 'button_wishlist' => 'Προσθήκη στα αγαπημένα', 'button_checkout' => 'Ολοκλήρωση αγοράς',
	'button_confirm' => 'Επιβεβαίωση παραγγελίας', 'button_coupon' => 'Εφαρμογή κουπονιού', 'button_login' => 'Σύνδεση',
	'button_update' => 'Ενημέρωση', 'button_remove' => 'Αφαίρεση', 'button_shopping' => 'Συνέχεια αγορών', 'button_search' => 'Αναζήτηση',
	'button_guest' => 'Αγορά ως επισκέπτης', 'button_upload' => 'Αποστολή αρχείου', 'button_choose' => 'Επιλογή', 'button_list' => 'Λίστα', 'button_grid' => 'Πλέγμα',
];

$person = [
	'entry_firstname' => 'Όνομα', 'entry_lastname' => 'Επώνυμο', 'entry_email' => 'E-Mail', 'entry_telephone' => 'Τηλέφωνο', 'entry_password' => 'Κωδικός',
	'entry_company' => 'Εταιρεία', 'entry_address_1' => 'Διεύθυνση 1', 'entry_address_2' => 'Διεύθυνση 2', 'entry_postcode' => 'Ταχ. κώδικας',
	'entry_city' => 'Πόλη', 'entry_country' => 'Χώρα', 'entry_zone' => 'Νομός', 'entry_newsletter' => 'Θέλω να λαμβάνω το ενημερωτικό δελτίο του %s.',
	'text_register' => 'Δημιουργία λογαριασμού', 'text_guest' => 'Αγορά ως επισκέπτης', 'text_your_password' => 'Ο κωδικός σας',
	'error_firstname' => 'Το όνομα πρέπει να έχει από 1 έως 32 χαρακτήρες!', 'error_lastname' => 'Το επώνυμο πρέπει να έχει από 1 έως 32 χαρακτήρες!',
	'error_email' => 'Η διεύθυνση e-mail δεν φαίνεται σωστή!', 'error_telephone' => 'Το τηλέφωνο πρέπει να έχει από 3 έως 32 χαρακτήρες!',
	'error_address_1' => 'Η διεύθυνση πρέπει να έχει από 3 έως 128 χαρακτήρες!', 'error_city' => 'Η πόλη πρέπει να έχει από 2 έως 128 χαρακτήρες!',
	'error_postcode' => 'Ο ταχ. κώδικας πρέπει να έχει από 2 έως 10 χαρακτήρες!', 'error_country' => 'Επιλέξτε χώρα!', 'error_zone' => 'Επιλέξτε νομό!',
	'error_exists' => 'Προσοχή: το e-mail είναι ήδη καταχωρημένο!', 'error_agree' => 'Προσοχή: πρέπει να αποδεχτείτε τους όρους: %s!',
];

return [
	// OpenCart 3 keeps the common texts in el-gr.php, OpenCart 4 in default.php.
	'el-gr' => $common + ['text_home' => '<i class="fa fa-home"></i>'],
	'default' => $common,
	'common/header' => [
		'text_home' => 'Αρχική', 'text_wishlist' => 'Αγαπημένα (%s)', 'text_shopping_cart' => 'Καλάθι αγορών', 'text_category' => 'Κατηγορίες',
		'text_account' => 'Ο λογαριασμός μου', 'text_register' => 'Εγγραφή', 'text_login' => 'Σύνδεση', 'text_logout' => 'Αποσύνδεση',
		'text_checkout' => 'Ολοκλήρωση αγοράς', 'text_search' => 'Αναζήτηση', 'text_all' => 'Εμφάνιση όλων',
	],
	'common/menu' => ['text_category' => 'Κατηγορίες', 'text_all' => 'Εμφάνιση όλων'],
	'common/search' => ['text_search' => 'Αναζήτηση'],
	'common/cart' => [
		'text_items' => '%s προϊόν(τα) - %s', 'text_empty' => 'Το καλάθι σας είναι άδειο!', 'text_no_results' => 'Το καλάθι σας είναι άδειο!',
		'text_cart' => 'Προβολή καλαθιού', 'text_checkout' => 'Ολοκλήρωση αγοράς', 'text_model' => 'Μοντέλο',
	],
	'common/footer' => [
		'text_information' => 'Πληροφορίες', 'text_service' => 'Εξυπηρέτηση πελατών', 'text_extra' => 'Περισσότερα', 'text_contact' => 'Επικοινωνία',
		'text_return' => 'Επιστροφές', 'text_sitemap' => 'Χάρτης ιστότοπου', 'text_manufacturer' => 'Κατασκευαστές', 'text_special' => 'Προσφορές',
		'text_account' => 'Ο λογαριασμός μου', 'text_order' => 'Ιστορικό παραγγελιών', 'text_wishlist' => 'Αγαπημένα', 'text_newsletter' => 'Ενημερωτικό δελτίο',
	],
	'common/maintenance' => [
		'heading_title' => 'Συντήρηση', 'text_maintenance' => 'Συντήρηση',
		'text_message' => '<h1 style="text-align:center;">Αυτή τη στιγμή γίνονται προγραμματισμένες εργασίες συντήρησης. <br/>Θα είμαστε πάλι κοντά σας το συντομότερο δυνατό.</h1>',
	],
	'product/category' => [
		'text_refine' => 'Φίλτρα', 'text_error' => 'Η κατηγορία δεν βρέθηκε!', 'text_empty' => 'Δεν υπάρχουν προϊόντα σε αυτή την κατηγορία.',
		'text_no_results' => 'Δεν υπάρχουν προϊόντα σε αυτή την κατηγορία.', 'text_compare' => 'Σύγκριση προϊόντων (%s)', 'text_sort' => 'Ταξινόμηση:',
		'text_default' => 'Προεπιλογή', 'text_limit' => 'Εμφάνιση:', 'text_tax' => 'Χωρίς ΦΠΑ:',
	],
	'product/thumb' => ['text_tax' => 'Χωρίς ΦΠΑ:'],
	'product/product' => [
		'text_search' => 'Αναζήτηση', 'text_manufacturer' => 'Κατασκευαστής:', 'text_model' => 'Κωδικός προϊόντος:', 'text_stock' => 'Διαθεσιμότητα:',
		'text_reward' => 'Πόντοι:', 'text_points' => 'Τιμή σε πόντους:', 'text_instock' => 'Σε απόθεμα', 'text_tax' => 'Χωρίς ΦΠΑ:',
		'text_option' => 'Διαθέσιμες επιλογές', 'text_minimum' => 'Ελάχιστη ποσότητα παραγγελίας: %s', 'text_error' => 'Το προϊόν δεν βρέθηκε!',
		'text_related' => 'Σχετικά προϊόντα', 'text_tags' => 'Ετικέτες:', 'entry_qty' => 'Ποσότητα', 'tab_description' => 'Περιγραφή',
		'tab_attribute' => 'Χαρακτηριστικά', 'tab_review' => 'Κριτικές (%s)', 'text_reviews' => '%s κριτικές', 'text_write' => 'Γράψτε μια κριτική',
	],
	'checkout/cart' => [
		'heading_title' => 'Καλάθι αγορών',
		'text_success' => 'Επιτυχία: προσθέσατε το προϊόν <a href="%s">%s</a> στο <a href="%s">καλάθι αγορών</a>!',
		'text_remove' => 'Επιτυχία: το καλάθι αγορών άλλαξε!', 'text_edit' => 'Επιτυχία: το καλάθι αγορών άλλαξε!', 'text_items' => '%s προϊόν(τα) - %s',
		'text_empty' => 'Το καλάθι σας είναι άδειο!', 'text_no_results' => 'Το καλάθι σας είναι άδειο!', 'text_model' => 'Μοντέλο',
		'text_next' => 'Τι θα θέλατε να κάνετε στη συνέχεια;',
		'text_next_choice' => 'Επιλέξτε αν έχετε κουπόνι έκπτωσης ή αν θέλετε να υπολογίσετε το κόστος αποστολής.',
		'column_image' => 'Εικόνα', 'column_name' => 'Προϊόν', 'column_model' => 'Μοντέλο', 'column_quantity' => 'Ποσότητα', 'column_price' => 'Τιμή μονάδας', 'column_total' => 'Σύνολο',
		'error_stock' => 'Τα προϊόντα με την ένδειξη *** δεν είναι διαθέσιμα στην ποσότητα που ζητήσατε ή δεν υπάρχουν σε απόθεμα!',
		'error_required' => 'Απαιτείται: %s!',
	],
	'checkout/checkout' => $person + [
		'heading_title' => 'Ολοκλήρωση αγοράς', 'text_cart' => 'Καλάθι αγορών',
		'text_checkout_option' => 'Βήμα %s: Τρόπος αγοράς', 'text_checkout_account' => 'Βήμα %s: Λογαριασμός και στοιχεία χρέωσης',
		'text_checkout_payment_address' => 'Βήμα %s: Στοιχεία χρέωσης', 'text_checkout_shipping_address' => 'Βήμα %s: Στοιχεία αποστολής',
		'text_checkout_shipping_method' => 'Βήμα %s: Τρόπος αποστολής', 'text_checkout_payment_method' => 'Βήμα %s: Τρόπος πληρωμής',
		'text_checkout_confirm' => 'Βήμα %s: Επιβεβαίωση παραγγελίας', 'text_modify' => 'Αλλαγή &raquo;',
		'text_new_customer' => 'Νέος πελάτης', 'text_returning_customer' => 'Εγγεγραμμένος πελάτης', 'text_checkout' => 'Τρόπος αγοράς:',
		'text_i_am_returning_customer' => 'Έχω ήδη λογαριασμό', 'text_register_account' => 'Με λογαριασμό θα αγοράζετε πιο γρήγορα και θα βλέπετε τις παραγγελίες σας.',
		'text_forgotten' => 'Ξέχασα τον κωδικό μου', 'text_your_details' => 'Τα στοιχεία σας', 'text_your_address' => 'Η διεύθυνσή σας',
		'text_agree' => 'Διάβασα και αποδέχομαι: <a href="%s" class="agree"><b>%s</b></a>',
		'text_shipping_method' => 'Επιλέξτε τρόπο αποστολής για την παραγγελία σας.', 'text_payment_method' => 'Επιλέξτε τρόπο πληρωμής για την παραγγελία σας.',
		'text_comments' => 'Σχόλια για την παραγγελία σας', 'column_name' => 'Προϊόν', 'column_model' => 'Μοντέλο', 'column_quantity' => 'Ποσότητα',
		'column_price' => 'Τιμή μονάδας', 'column_total' => 'Σύνολο', 'entry_confirm' => 'Επιβεβαίωση κωδικού',
		'entry_shipping' => 'Η διεύθυνση αποστολής είναι ίδια με τη διεύθυνση χρέωσης.',
		'error_shipping' => 'Προσοχή: επιλέξτε τρόπο αποστολής!', 'error_no_shipping' => 'Προσοχή: δεν υπάρχει διαθέσιμος τρόπος αποστολής. <a href="%s">Επικοινωνήστε μαζί μας</a>!',
		'error_payment' => 'Προσοχή: επιλέξτε τρόπο πληρωμής!', 'error_no_payment' => 'Προσοχή: δεν υπάρχει διαθέσιμος τρόπος πληρωμής. <a href="%s">Επικοινωνήστε μαζί μας</a>!',
	],
	'checkout/register' => $person + [
		'heading_title' => 'Τα στοιχεία σας', 'text_login' => 'Αν έχετε ήδη λογαριασμό, συνδεθείτε στη <a href="%s"><strong>σελίδα σύνδεσης</strong></a>.',
		'text_payment_address' => 'Διεύθυνση χρέωσης', 'text_shipping_address' => 'Διεύθυνση αποστολής', 'entry_match' => 'Η διεύθυνση αποστολής είναι ίδια με τη διεύθυνση χρέωσης.',
		'text_success_guest' => 'Επιτυχία: τα στοιχεία σας αποθηκεύτηκαν!', 'error_guest' => 'Προσοχή: για τα προϊόντα του καλαθιού σας χρειάζεται λογαριασμός!',
	],
	'checkout/shipping_method' => [
		'heading_title' => 'Τρόπος αποστολής', 'text_shipping_method' => 'Τρόποι αποστολής', 'text_shipping' => 'Επιλέξτε τρόπο αποστολής για την παραγγελία σας.',
		'text_success' => 'Επιτυχία: ο τρόπος αποστολής άλλαξε!', 'entry_shipping_method' => 'Επιλέξτε τρόπο αποστολής...', 'error_customer' => 'Συμπληρώστε τα στοιχεία σας!',
		'error_shipping_address' => 'Συμπληρώστε τη διεύθυνση αποστολής!', 'error_shipping_method' => 'Επιλέξτε τρόπο αποστολής!',
		'error_no_shipping' => 'Δεν υπάρχει διαθέσιμος τρόπος αποστολής. <a href="%s">Επικοινωνήστε μαζί μας</a>!',
	],
	'checkout/payment_method' => [
		'heading_title' => 'Τρόπος πληρωμής', 'text_payment_method' => 'Τρόποι πληρωμής', 'text_payment' => 'Επιλέξτε τρόπο πληρωμής για την παραγγελία σας.',
		'text_comments' => 'Σχόλια για την παραγγελία σας', 'text_success' => 'Επιτυχία: ο τρόπος πληρωμής άλλαξε!', 'entry_payment_method' => 'Επιλέξτε τρόπο πληρωμής...',
		'text_agree' => 'Διάβασα και αποδέχομαι: <a href="%s" class="modal-link"><b>%s</b></a>',
		'error_customer' => 'Συμπληρώστε τα στοιχεία σας!', 'error_shipping_address' => 'Συμπληρώστε τη διεύθυνση αποστολής!', 'error_shipping_method' => 'Επιλέξτε τρόπο αποστολής!',
		'error_payment_method' => 'Επιλέξτε τρόπο πληρωμής!', 'error_no_payment' => 'Δεν υπάρχει διαθέσιμος τρόπος πληρωμής. <a href="%s">Επικοινωνήστε μαζί μας</a>!',
	],
	'checkout/confirm' => ['text_model' => 'Μοντέλο', 'column_product' => 'Προϊόν', 'column_quantity' => 'Ποσότητα', 'column_price' => 'Τιμή μονάδας', 'column_total' => 'Σύνολο'],
	'error/not_found' => ['heading_title' => 'Η σελίδα που ζητήσατε δεν βρέθηκε!', 'text_error' => 'Η σελίδα που ζητήσατε δεν βρέθηκε.'],

	// Payment, delivery and totals. OpenCart 3 uses text_title and text_*, OpenCart 4 heading_title.
	'payment/cod' => ['text_title' => 'Αντικαταβολή', 'heading_title' => 'Αντικαταβολή'],
	'payment/bank_transfer' => [
		'text_title' => 'Τραπεζική κατάθεση', 'heading_title' => 'Τραπεζική κατάθεση', 'text_instruction' => 'Οδηγίες κατάθεσης',
		'text_description' => 'Καταθέστε το συνολικό ποσό στον παρακάτω λογαριασμό.', 'text_payment' => 'Η παραγγελία σας θα αποσταλεί μόλις λάβουμε την πληρωμή.',
	],
	'shipping/flat' => ['text_title' => 'Σταθερή χρέωση', 'heading_title' => 'Σταθερή χρέωση', 'text_description' => 'Αποστολή με σταθερή χρέωση'],
	'shipping/pickup' => ['text_title' => 'Παραλαβή', 'heading_title' => 'Παραλαβή', 'text_description' => 'Παραλαβή από το κατάστημα'],
	'total/sub_total' => ['text_sub_total' => 'Μερικό σύνολο'],
	'total/total' => ['text_total' => 'Σύνολο'],
];
