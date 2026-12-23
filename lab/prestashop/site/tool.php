<?php
/**
 * Sets up the lab's shop and switches its variants, from inside PrestaShop. The scripts of this
 * folder run it as the web server's user (site_tool in lib.sh):
 *   php tool.php seed <email> <password>     the baseline: payments, carriers, a customer
 *   php tool.php greek                       add Greek (inactive until lang=el or lang=both)
 *   php tool.php status                      one "dimension=value" line per dimension
 *   php tool.php urls                        "name url" lines, the pages a visitor walks through
 *   php tool.php set <dimension> <value>     switch one dimension
 *   php tool.php clear                       empty the template caches
 */

error_reporting(E_ERROR | E_PARSE);
set_time_limit(0);
$_SERVER['REMOTE_ADDR'] = '127.0.0.1';
$_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = '127.0.0.1:' . getenv('JG_LAB_PORT');

require '/var/www/html/config/config.inc.php';

// Language packs and currencies are services of PrestaShop's Symfony half: it needs a kernel.
global $kernel;
$kernel = new AdminKernel('prod', false);
$kernel->boot();

$context = Context::getContext();
$context->employee = new Employee(1);
$context->currency = Currency::getDefaultCurrency();
$kernel->getContainer()->get(PrestaShop\PrestaShop\Core\Context\ContextBuilderPreparer::class)->prepareFromLegacyContext($context);

const DIMENSIONS = [
    'theme' => ['hummingbird', 'classic'],
    'checkout' => ['steps', 'onepage'],
    'urls' => ['friendly', 'plain'],
    'lang' => ['en', 'el', 'both'],
    'guest' => ['on', 'off'],
    'stock' => ['in', 'out'],
    'catalog' => ['off', 'on'],
    'maintenance' => ['off', 'on'],
];

function fail(string $message): void
{
    fwrite(STDERR, "tool.php: $message\n");
    exit(1);
}

/** Settings of the whole shop, however the installation scoped them. */
function setting(string $name, $value): void
{
    Configuration::updateGlobalValue($name, $value);
    Configuration::updateValue($name, $value);
}

/** Every product and combination: 300 pieces, or none. */
function stock(int $quantity): void
{
    foreach (Db::getInstance()->executeS('SELECT id_product, id_product_attribute FROM ' . _DB_PREFIX_ . 'stock_available WHERE id_product_attribute > 0 OR id_product NOT IN (SELECT id_product FROM ' . _DB_PREFIX_ . 'product_attribute)') as $row) {
        StockAvailable::setQuantity((int) $row['id_product'], (int) $row['id_product_attribute'], $quantity);
    }
}

function clearCaches(): void
{
    // Compiled templates and scripts are kept per theme.
    Tools::clearSmartyCache();
    Tools::clearXMLCache();
    Media::clearCache();
    // The main menu keeps its links, addresses included, in files of its own.
    foreach (glob(_PS_CACHE_DIR_ . 'ps_mainmenu/*') ?: [] as $file) {
        unlink($file);
    }
}

/** @return array<string, string> */
function status(): array
{
    $active = array_map(static fn ($l) => $l['iso_code'], Language::getLanguages(true));

    return [
        'theme' => (string) Db::getInstance()->getValue('SELECT theme_name FROM ' . _DB_PREFIX_ . 'shop WHERE id_shop = 1'),
        'checkout' => Configuration::get('PS_ONE_PAGE_CHECKOUT_ENABLED') ? 'onepage' : 'steps',
        'urls' => Configuration::get('PS_REWRITING_SETTINGS') ? 'friendly' : 'plain',
        'lang' => count($active) > 1 ? 'both' : (string) reset($active),
        'guest' => Configuration::get('PS_GUEST_CHECKOUT_ENABLED') ? 'on' : 'off',
        'stock' => (int) Db::getInstance()->getValue('SELECT SUM(quantity) FROM ' . _DB_PREFIX_ . 'stock_available') > 0 ? 'in' : 'out',
        'catalog' => Configuration::get('PS_CATALOG_MODE') ? 'on' : 'off',
        'maintenance' => Configuration::get('PS_SHOP_ENABLE') ? 'off' : 'on',
    ];
}

/** @return array<string, string> */
function urls(): array
{
    $link = Context::getContext()->link;
    // 6: a product without combinations; 1: the t-shirt, with sizes and colours; 3: Clothes.
    return [
        'home' => $link->getPageLink('index'),
        'category' => $link->getCategoryLink(3),
        'product' => $link->getProductLink(6),
        'product-combinations' => $link->getProductLink(1),
        'cart' => $link->getPageLink('cart', null, null, ['action' => 'show']),
        'checkout' => $link->getPageLink('order'),
        'login' => $link->getPageLink('authentication'),
    ];
}

function seed(string $email, string $password): void
{
    // Lab mail goes nowhere: PrestaShop would otherwise look for a mail server at every order.
    setting('PS_MAIL_METHOD', 3);
    setting('PS_GUEST_CHECKOUT_ENABLED', 1);
    setting('PS_ONE_PAGE_CHECKOUT_ENABLED', 0);
    setting('PS_SHOP_ENABLE', 1);
    setting('PS_CATALOG_MODE', 0);
    // The two payment modules warn in the back office, and tell customers "please contact us", until these are set.
    setting('BANK_WIRE_OWNER', 'JourneyGuard Lab');
    setting('BANK_WIRE_DETAILS', 'IBAN GR00 0000 0000 0000 0000 0000 000');
    setting('BANK_WIRE_ADDRESS', 'Lab Bank');
    setting('CHEQUE_NAME', 'JourneyGuard Lab');
    setting('CHEQUE_ADDRESS', '1 Lab Street, Athens');

    foreach (['ps_wirepayment', 'ps_checkpayment', 'ps_cashondelivery'] as $name) {
        $module = Module::getInstanceByName($name);
        if (!$module || !$module->active) {
            fail("the payment module $name is not active");
        }
    }
    if (!Db::getInstance()->getValue('SELECT COUNT(*) FROM ' . _DB_PREFIX_ . 'carrier WHERE active = 1 AND deleted = 0')) {
        fail('the shop has no active carrier');
    }

    if (!Customer::customerExists($email)) {
        $customer = new Customer();
        $customer->firstname = 'Lab';
        $customer->lastname = 'Customer';
        $customer->email = $email;
        $customer->setWsPasswd($password);
        $customer->add() || fail('could not create the customer');
        $address = new Address();
        $address->id_customer = $customer->id;
        $address->alias = 'Home';
        $address->firstname = 'Lab';
        $address->lastname = 'Customer';
        $address->address1 = 'Ermou 1';
        $address->postcode = '10563';
        $address->city = 'Athens';
        $address->id_country = (int) Country::getByIso('GR');
        $address->phone = '2100000000';
        $address->add() || fail('could not create the address of the customer');
    }
}

function greek(): void
{
    if (!Language::translationPackIsInCache('el-GR')) {
        echo "no Greek language pack: lang=el and lang=both are not available\n";

        return;
    }
    $errors = [];
    if (!Language::getIdByIso('el')) {
        Language::installLanguagePack('el', ['active' => 0], $errors);
    }
    // The packs are only needed for the installation.
    if (!Language::getIdByIso('el', true)) {
        fail('Greek was not installed: ' . implode(' ', $errors));
    }
    setLang('en');
}

function setLang(string $value): void
{
    $el = (int) Language::getIdByIso('el', true);
    $en = (int) Language::getIdByIso('en', true);
    if ($value !== 'en' && !$el) {
        fail('Greek is not installed in this lab');
    }
    foreach ([$en => $value !== 'el', $el => $value !== 'en'] as $id => $active) {
        if ($id) {
            Db::getInstance()->execute('UPDATE ' . _DB_PREFIX_ . 'lang SET active = ' . (int) $active . ' WHERE id_lang = ' . (int) $id);
        }
    }
    setting('PS_LANG_DEFAULT', $value === 'el' ? $el : $en);
    Language::loadLanguages();
    // With two languages the addresses of the second one start with /el/: .htaccess knows about it.
    Tools::generateHtaccess();
}

/**
 * The theme brings its own settings, modules, hooks and image sizes: PrestaShop's theme manager
 * moves them all. Built the way the installer builds it: "bin/console prestashop:theme:enable"
 * does not work in 9.2.1 (it has no language to work in).
 */
function setTheme(string $name): void
{
    $manager = (new PrestaShop\PrestaShop\Core\Addon\Theme\ThemeManagerBuilder(Context::getContext(), Db::getInstance()))->build();
    if (!$manager->enable($name, true)) {
        fail("PrestaShop refused the theme $name: " . implode(' ', (array) $manager->getErrors($name)));
    }
}

function set(string $dimension, string $value): void
{
    switch ($dimension) {
        case 'theme':
            setTheme($value);
            break;
        case 'checkout':
            setting('PS_ONE_PAGE_CHECKOUT_ENABLED', (int) ($value === 'onepage'));
            break;
        case 'urls':
            setting('PS_REWRITING_SETTINGS', (int) ($value === 'friendly'));
            Tools::generateHtaccess();
            break;
        case 'lang':
            setLang($value);
            break;
        case 'guest':
            setting('PS_GUEST_CHECKOUT_ENABLED', (int) ($value === 'on'));
            break;
        case 'stock':
            stock($value === 'in' ? 300 : 0);
            break;
        case 'catalog':
            setting('PS_CATALOG_MODE', (int) ($value === 'on'));
            break;
        case 'maintenance':
            setting('PS_SHOP_ENABLE', (int) ($value === 'off'));
            break;
        default:
            fail("$dimension is not switched here");
    }
}

$command = $argv[1] ?? '';
switch ($command) {
    case 'seed':
        seed($argv[2], $argv[3]);
        clearCaches();
        break;
    case 'greek':
        greek();
        clearCaches();
        break;
    case 'clear':
        clearCaches();
        break;
    case 'status':
    case 'urls':
        foreach ($command() as $name => $value) {
            echo "$name" . ($command === 'urls' ? ' ' : '=') . "$value\n";
        }
        break;
    case 'set':
        if (!in_array($argv[3] ?? '', DIMENSIONS[$argv[2] ?? ''] ?? [], true)) {
            fail('usage: tool.php set <dimension> <value>');
        }
        set($argv[2], $argv[3]);
        clearCaches();
        break;
    default:
        fail("unknown command: $command");
}
