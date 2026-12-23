<?php
/**
 * Runs before every page of the shop while break.sh has a fault switched on (auto_prepend_file) and
 * makes that page fail the way real shops do. The name of the fault is in the file next to this one.
 * The faults that are a crash inside OpenCart are not here: break.sh puts those into its controllers.
 */
(static function (): void {
    $fault = trim((string) @file_get_contents(__DIR__ . '/fault'));
    if (PHP_SAPI === 'cli' || $fault === '' || str_contains($_SERVER['SCRIPT_NAME'] ?? '', '/admin/')) {
        return;
    }
    $route = (string) ($_GET['route'] ?? '');
    if ($route === '' && ($_GET['_route_'] ?? '') !== '') {
        // A friendly address: only the shop's own table knows what it is.
        preg_match_all("~define\\('(DB_\\w+)', '([^']*)'\\)~", (string) file_get_contents('/var/www/html/config.php'), $found);
        $db = array_combine($found[1], $found[2]);
        $shop = new mysqli($db['DB_HOSTNAME'], $db['DB_USERNAME'], $db['DB_PASSWORD'], $db['DB_DATABASE']);
        $slug = $shop->real_escape_string(basename(rtrim((string) $_GET['_route_'], '/')));
        $four = $shop->query("SHOW COLUMNS FROM oc_seo_url LIKE 'value'")->num_rows > 0;
        $what = (string) ($shop->query($four ? "SELECT `key` FROM oc_seo_url WHERE keyword = '$slug' OR keyword LIKE '%/$slug'" : "SELECT query FROM oc_seo_url WHERE keyword = '$slug'")->fetch_row()[0] ?? '');
        $shop->close();
        $route = str_starts_with($what, 'product_id') ? 'product/product' : (preg_match('~^(?:path|category_id|manufacturer_id)~', $what) ? 'product/category' : 'other');
    }
    $home = $route === '' || $route === 'common/home';
    // A page cache or a cookie rule that makes the shop forget who is asking.
    $forget = static function (): void {
        unset($_COOKIE['OCSESSID']);
    };
    // What the server sends is changed on the way out, as a cache or a broken template would.
    $rewrite = static function (string|array $pattern, string $with): void {
        ob_start(static fn (string $html): string => preg_replace($pattern, $with, $html) ?? $html);
    };

    if ($fault === 'cart-lost' && $route === 'checkout/cart') {
        $forget();
    }
    if ($fault === 'checkout-lost' && $route === 'checkout/checkout') {
        $forget();
    }
    if ($fault === 'checkout-cut' && $route === 'checkout/checkout') {
        // The server stops where the form begins: nothing after it is sent.
        $rewrite('~(<form id="form-register">|id="collapse-checkout-option">).*~s', '$1');
    }
    if ($fault === 'checkout-short' && ($route === 'checkout/checkout' || $route === 'checkout/guest')) {
        // The form begins and the server stops after its email field: no address, no button, no payment.
        $rewrite('~((?:<form id="form-register">|<fieldset id="account">).*?<input[^>]*name="email"[^>]*>).*~s', '$1');
    }
    if ($fault === 'checkout-empty' && $route === 'checkout/checkout') {
        // A finished page without its content, as a theme leaves it after an update.
        $rewrite('~(<div id="checkout-checkout"[^>]*>).*(<footer)~s', '$1</div>$2');
    }
    if ($fault === 'product-blank' && $route === 'product/product') {
        exit;
    }
    if ($fault === 'product-text' && $route === 'product/product') {
        exit('Site error: the ionCube PHP Loader needs to be installed. This is a widely used PHP extension for running ionCube protected PHP code.');
    }
    if ($fault === 'product-home' && $route === 'product/product') {
        header('Location: /');
        exit;
    }
    if ($fault === 'product-dies' && $route === 'product/product') {
        // The PHP process is gone in the middle of its work: the server closes the connection.
        posix_kill(getmypid(), 9);
    }
    if ($fault === 'product-empty' && $route === 'product/product') {
        // A finished page with its header and its footer, and nothing between them.
        $rewrite('~(</header>).*(<footer)~s', '$1$2');
    }
    if ($fault === 'pages-cut' && !$home) {
        $rewrite('~<div id="content".*~s', '');
    }
    if ($fault === 'all-home' && !$home && $_SERVER['REQUEST_METHOD'] === 'GET') {
        header('Location: /');
        exit;
    }
    if ($fault === 'no-button') {
        $rewrite(['~<button[^>]*id="button-cart".*?</button>~s', '~<input[^>]*name="(?:quantity|product_id)"[^>]*>~'], '');
    }
    if ($fault === 'login-wall' && $route === 'checkout/checkout') {
        // What extensions for members-only shops do.
        header('Location: index.php?route=account/login');
        exit;
    }
    if ($fault === 'firewall') {
        header('HTTP/1.1 403 Forbidden');
        header('cf-mitigated: challenge');
        exit('<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><h1>Checking your browser</h1></body></html>');
    }
    if ($fault === 'password') {
        header('HTTP/1.1 401 Unauthorized');
        header('WWW-Authenticate: Basic realm="Site under construction"');
        exit('Unauthorized');
    }
})();
