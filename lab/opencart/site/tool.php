<?php
// Changes the lab shop from the inside: run by the scripts in this folder, in the shop's container.
//   php tool.php version | seed EMAIL PASSWORD | greek | set DIMENSION VALUE | status | clean
// It writes what OpenCart's back office would write (settings, extensions, languages) straight to the
// database, because OpenCart has no command line of its own after the installation.

const SHOP = '/var/www/html';
const GREEK = 'el-gr';

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
set_error_handler(function ($level, $message, $file, $line) {
	throw new ErrorException($message, 0, $level, $file, $line);
});
require SHOP . '/config.php';
$db = new mysqli(DB_HOSTNAME, DB_USERNAME, DB_PASSWORD, DB_DATABASE, (int)DB_PORT);
$db->set_charset('utf8mb4');

/** Runs one statement; {name} is a table with the shop's prefix. */
function query(string $sql, array $values = []): array {
	global $db;
	$result = $db->execute_query(preg_replace('/\{(\w+)\}/', '`' . DB_PREFIX . '$1`', $sql), $values);
	return $result instanceof mysqli_result ? $result->fetch_all(MYSQLI_ASSOC) : [];
}

function value(string $sql, array $values = []) {
	$rows = query($sql, $values);
	return $rows ? reset($rows[0]) : null;
}

function version(): string {
	preg_match("/define\('VERSION', '([^']+)'\)/", file_get_contents(SHOP . '/index.php'), $match);
	return $match[1];
}

function isFour(): bool {
	return version_compare(version(), '4.0', '>=');
}

function setting(string $key): string {
	return (string)value('SELECT `value` FROM {setting} WHERE store_id = 0 AND `key` = ?', [$key]);
}

/** Like model_setting_setting: "code" is the group (config, payment_cod...), arrays are stored as JSON. */
function saveSetting(string $code, string $key, string|array $value): void {
	query('DELETE FROM {setting} WHERE store_id = 0 AND `key` = ?', [$key]);
	query('INSERT INTO {setting} SET store_id = 0, `code` = ?, `key` = ?, `value` = ?, serialized = ?',
		[$code, $key, is_array($value) ? json_encode($value) : $value, is_array($value) ? 1 : 0]);
}

/** What "Install" and "Save" in the back office's extension list do. */
function enableExtension(string $type, string $name, array $settings): void {
	$code = $type . '_' . $name;
	if (!value('SELECT COUNT(*) FROM {extension} WHERE `type` = ? AND `code` = ?', [$type, $name])) {
		query('INSERT INTO {extension} SET `type` = ?, `code` = ?' . (isFour() ? ", `extension` = 'opencart'" : ''), [$type, $name]);
	}
	foreach ($settings + ['status' => '1'] as $key => $value) {
		saveSetting($code, $code . '_' . $key, $value);
	}
	$route = 'extension/' . (isFour() ? 'opencart/' : '') . $type . '/' . $name;
	$permission = json_decode(value('SELECT permission FROM {user_group} WHERE user_group_id = 1'), true);
	foreach (['access', 'modify'] as $kind) {
		$permission[$kind] = array_values(array_unique(array_merge($permission[$kind], [$route])));
	}
	query('UPDATE {user_group} SET permission = ? WHERE user_group_id = 1', [json_encode($permission)]);
}

/** OpenCart keeps languages, settings of extensions and product lists in files for an hour. */
function clearCache(): void {
	foreach (glob(DIR_CACHE . 'cache.*') as $file) {
		@unlink($file);
	}
}

/** Forgets visitors: carts, sessions, and the counters of the back office. Orders stay. */
function clean(): void {
	foreach (['cart', 'session', 'customer_online'] as $table) {
		query('DELETE FROM {' . $table . '}');
	}
}

function seed(string $email, string $password): void {
	$country = value("SELECT c.country_id FROM {country} c WHERE c.iso_code_2 = 'GR'");
	$zone = value("SELECT zone_id FROM {zone} WHERE country_id = ? AND `code` = 'AT'", [$country])
		?? value('SELECT MIN(zone_id) FROM {zone} WHERE country_id = ?', [$country]);
	$config = [
		'config_name' => 'JourneyGuard lab', 'config_owner' => 'JourneyGuard lab', 'config_country_id' => (string)$country, 'config_zone_id' => (string)$zone,
		'config_currency' => 'EUR',
		// Exchange rates come from a server the lab cannot reach.
		'config_currency_auto' => '0',
		'config_checkout_guest' => '1', 'config_maintenance' => '0', 'config_seo_url' => '0',
		// Errors go to the log, not into the page, as on a live shop.
		'config_error_display' => '0', 'config_error_log' => '1',
	];
	if (isFour()) {
		// No mails. OpenCart 3 has no such switch, but the container has no mail program either.
		$config['config_mail_engine'] = '';
	}
	foreach ($config as $key => $value) {
		saveSetting('config', $key, $value);
	}
	query("UPDATE {currency} SET `value` = CASE `code` WHEN 'EUR' THEN 1 WHEN 'USD' THEN 1.15 WHEN 'GBP' THEN 0.86 ELSE `value` END, date_modified = NOW()");

	$bank = "Lab Bank\nIBAN: GR00 0000 0000 0000 0000 0000 000";
	enableExtension('payment', 'cod', ['total' => '0.01', 'order_status_id' => '1', 'geo_zone_id' => '0', 'sort_order' => '5']);
	enableExtension('payment', 'bank_transfer', [
		(isFour() ? 'bank_' : 'bank') . '1' => $bank, 'order_status_id' => '1', 'geo_zone_id' => '0', 'sort_order' => '1',
	] + (isFour() ? [] : ['total' => '0.01']));
	enableExtension('shipping', 'flat', ['cost' => '5.00', 'tax_class_id' => '0', 'geo_zone_id' => '0', 'sort_order' => '1']);
	enableExtension('shipping', 'pickup', ['geo_zone_id' => '0', 'sort_order' => '2']);

	// Plenty of everything, except one product that is always sold out.
	query('UPDATE {product} SET quantity = 1000');
	query('UPDATE {product} SET quantity = 0 WHERE product_id = 49');
	query('CREATE TABLE IF NOT EXISTS {jg_lab_stock} AS SELECT product_id, quantity FROM {product}');
	query('UPDATE {product_option_value} SET quantity = 1000');

	$person = 'customer_group_id = 1, store_id = 0, language_id = 1, firstname = ?, lastname = ?, email = ?, telephone = ?, `password` = ?, custom_field = ?, ip = ?, status = 1, safe = 0, token = ?, `code` = ?, date_added = NOW()';
	$values = ['Lab', 'Customer', $email, '2100000000'];
	if (isFour()) {
		query("INSERT INTO {customer} SET $person", [...$values, password_hash($password, PASSWORD_DEFAULT), '[]', '127.0.0.1', '', '']);
	} else {
		$salt = 'labsalt00';
		query("INSERT INTO {customer} SET $person, salt = ?, fax = ''", [...$values, sha1($salt . sha1($salt . sha1($password))), '[]', '127.0.0.1', '', '', $salt]);
	}
	$customer = value('SELECT customer_id FROM {customer} WHERE email = ?', [$email]);
	query('INSERT INTO {address} SET customer_id = ?, firstname = ?, lastname = ?, company = ?, address_1 = ?, address_2 = ?, city = ?, postcode = ?, country_id = ?, zone_id = ?, custom_field = ?' . (isFour() ? ', `default` = 1' : ''),
		[$customer, 'Lab', 'Customer', '', 'Ermou 1', '', 'Athens', '10563', $country, $zone, '[]']);
	if (!isFour()) {
		query('UPDATE {customer} SET address_id = (SELECT MAX(address_id) FROM {address}) WHERE customer_id = ?', [$customer]);
	}
}

/** Writes DIRECTORY/el-gr: one file for every English one, which adds the Greek texts to the English. */
function writeGreekFolder(string $directory, string $prefix, array $texts): void {
	$english = $directory . 'en-gb/';
	$files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($english, FilesystemIterator::SKIP_DOTS));
	foreach ($files as $file) {
		if ($file->getExtension() !== 'php') {
			continue;
		}
		$name = substr($file->getPathname(), strlen($english), -4);
		$target = $directory . GREEK . '/' . ($name === 'en-gb' ? GREEK : $name) . '.php';
		$key = $name === 'en-gb' ? GREEK : preg_replace('#^' . $prefix . '#', '', $name);
		is_dir(dirname($target)) || mkdir(dirname($target), 0755, true);
		$greek = isset($texts[$key]) ? "\n\$_ = array_merge(\$_, " . var_export($texts[$key], true) . ");\n" : '';
		file_put_contents($target, "<?php\nrequire " . var_export($file->getPathname(), true) . ";\n" . $greek);
	}
	// The flag for the language menu.
	$flag = imagecreatetruecolor(16, 11);
	$blue = imagecolorallocate($flag, 13, 94, 175);
	$white = imagecolorallocate($flag, 255, 255, 255);
	for ($row = 0; $row < 11; $row++) {
		imageline($flag, 0, $row, 15, $row, $row % 2 ? $white : $blue);
	}
	imagefilledrectangle($flag, 0, 0, 4, 4, $blue);
	imageline($flag, 2, 0, 2, 4, $white);
	imageline($flag, 0, 2, 4, 2, $white);
	imagepng($flag, $directory . GREEK . '/' . GREEK . '.png');
}

function greek(): void {
	$texts = require __DIR__ . '/greek.php';
	writeGreekFolder(DIR_LANGUAGE, 'extension/', $texts);
	if (isFour()) {
		writeGreekFolder(DIR_EXTENSION . 'opencart/catalog/language/', '', $texts);
	}
	if (value('SELECT COUNT(*) FROM {language} WHERE `code` = ?', [GREEK])) {
		return;
	}
	if (isFour()) {
		query("INSERT INTO {language} SET `name` = 'Ελληνικά', `code` = ?, locale = 'el-gr,el', extension = '', sort_order = 2, status = 0", [GREEK]);
	} else {
		query("INSERT INTO {language} SET `name` = 'Ελληνικά', `code` = ?, locale = 'el_GR.UTF-8,el_GR,el-gr,greek', image = '', directory = '', sort_order = 2, status = 0", [GREEK]);
	}
	$greek = value('SELECT language_id FROM {language} WHERE `code` = ?', [GREEK]);

	// As the back office does for a new language: every text of the first language is copied, so that
	// products, categories and statuses have a name. They stay English until somebody translates them.
	$private = ['language', 'customer', 'order', 'customer_search', 'translation', 'subscription', 'gdpr'];
	$tables = query("SELECT TABLE_NAME name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = 'language_id'", [DB_DATABASE]);
	foreach ($tables as $table) {
		$short = substr($table['name'], strlen(DB_PREFIX));
		if (in_array($short, $private, true)) {
			continue;
		}
		$columns = query('SHOW COLUMNS FROM {' . $short . '}');
		$keys = array_filter($columns, fn($column) => $column['Key'] === 'PRI');
		$copied = [];
		foreach ($columns as $column) {
			// A row number of its own is given anew; a number shared between languages is kept.
			if (!($column['Extra'] === 'auto_increment' && count($keys) === 1)) {
				$copied[] = $column['Field'];
			}
		}
		$from = array_map(fn($name) => $name === 'language_id' ? (string)(int)$greek : "`$name`", $copied);
		query('INSERT INTO {' . $short . '} (`' . implode('`, `', $copied) . '`) SELECT ' . implode(', ', $from) . ' FROM {' . $short . '} WHERE language_id = 1');
	}
	query("UPDATE {category_description} SET `name` = CASE `name` WHEN 'Desktops' THEN 'Υπολογιστές' WHEN 'Laptops &amp; Notebooks' THEN 'Φορητοί' WHEN 'Components' THEN 'Εξαρτήματα' WHEN 'Phones &amp; PDAs' THEN 'Τηλέφωνα' WHEN 'Cameras' THEN 'Κάμερες' ELSE `name` END WHERE language_id = ?", [$greek]);
	$bank = isFour() ? 'payment_bank_transfer_bank_' : 'payment_bank_transfer_bank';
	saveSetting('payment_bank_transfer', $bank . $greek, setting($bank . '1'));
	if (isFour()) {
		query("INSERT INTO {seo_url} SET store_id = 0, language_id = ?, `key` = 'language', `value` = ?, keyword = ?, sort_order = -2", [$greek, GREEK, 'el']);
		foreach (query("SELECT `key`, `value` FROM {setting} WHERE store_id = 0 AND serialized = 1 AND `key` = 'config_description'") as $row) {
			$texts = json_decode($row['value'], true);
			saveSetting('config', $row['key'], $texts + [$greek => $texts[1] ?? reset($texts)]);
		}
	}
}

/** The setting that holds the shop's language has another name in OpenCart 4. */
function languageKey(): string {
	return isFour() ? 'config_language_catalog' : 'config_language';
}

function change(string $dimension, string $value): void {
	switch ("$dimension=$value") {
		case 'urls=plain':
		case 'urls=friendly':
			saveSetting('config', 'config_seo_url', $value === 'friendly' ? '1' : '0');
			break;
		case 'guest=on':
		case 'guest=off':
			saveSetting('config', 'config_checkout_guest', $value === 'on' ? '1' : '0');
			break;
		case 'maintenance=on':
		case 'maintenance=off':
			saveSetting('config', 'config_maintenance', $value === 'on' ? '1' : '0');
			break;
		case 'lang=en':
		case 'lang=el':
		case 'lang=both':
			query("UPDATE {language} SET status = ? WHERE `code` = 'en-gb'", [$value === 'el' ? 0 : 1]);
			query('UPDATE {language} SET status = ? WHERE `code` = ?', [$value === 'en' ? 0 : 1, GREEK]);
			saveSetting('config', languageKey(), $value === 'el' ? GREEK : 'en-gb');
			break;
		case 'stock=in':
			query('UPDATE {product} p JOIN {jg_lab_stock} s ON s.product_id = p.product_id SET p.quantity = s.quantity');
			break;
		case 'stock=out':
			query('UPDATE {product} SET quantity = 0');
			break;
		case 'payments=on':
		case 'payments=off':
			foreach (['cod', 'bank_transfer'] as $method) {
				saveSetting('payment_' . $method, 'payment_' . $method . '_status', $value === 'on' ? '1' : '0');
			}
			break;
		default:
			throw new InvalidArgumentException("unknown variant $dimension=$value");
	}
}

function status(): array {
	$languages = array_column(query('SELECT `code` FROM {language} WHERE status = 1'), 'code');
	return [
		'urls' => setting('config_seo_url') === '1' ? 'friendly' : 'plain',
		'lang' => count($languages) > 1 ? 'both' : ($languages[0] === GREEK ? 'el' : 'en'),
		'guest' => setting('config_checkout_guest') === '1' ? 'on' : 'off',
		'stock' => value('SELECT SUM(quantity) FROM {product}') > 0 ? 'in' : 'out',
		'payments' => setting('payment_cod_status') === '1' || setting('payment_bank_transfer_status') === '1' ? 'on' : 'off',
		'maintenance' => setting('config_maintenance') === '1' ? 'on' : 'off',
	];
}

$arguments = array_slice($argv, 2);
switch ($argv[1] ?? '') {
	case 'version':
		echo version(), "\n";
		break;
	case 'seed':
		seed(...$arguments);
		clearCache();
		break;
	case 'greek':
		greek();
		clearCache();
		break;
	case 'set':
		change(...$arguments);
		clearCache();
		break;
	case 'status':
		foreach (status() as $name => $value) {
			echo "$name=$value\n";
		}
		break;
	case 'clean':
		clean();
		break;
	default:
		fwrite(STDERR, "usage: tool.php version|seed|greek|set|status|clean\n");
		exit(2);
}
