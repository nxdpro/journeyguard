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
    if ($fault === 'checkout-empty' && $route === 'checkout/checkout') {
        // A finished page without its content, as a theme leaves it after an update.
        $rewrite('~(<div id="checkout-checkout"[^>]*>).*(<footer)~s', '$1</div>$2');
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
