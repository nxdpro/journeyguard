<?php
/**
 * Runs before every page of the shop while break.sh has a fault switched on (auto_prepend_file) and
 * makes that page fail the way real shops do. The name of the fault is in the file next to this one.
 */
(static function (): void {
    $fault = trim((string) @file_get_contents(__DIR__ . '/fault'));
    if (PHP_SAPI === 'cli' || $fault === '') {
        return;
    }
    $address = rawurldecode($_SERVER['REQUEST_URI'] ?? '/');
    $is = static fn (string $controller, string $greek): bool => preg_match("~/(?:$controller|$greek)(?:\?|$)|[?&]controller=$controller(?:&|$)~u", $address) === 1;
    $cart = $is('cart', 'καλάθι');
    $checkout = $is('order', 'παραγγελία');
    $login = $is('login', 'σύνδεση') || $is('authentication', 'σύνδεση');
    $product = preg_match('~/\d+(?:-\d+)?-[^/]*\.html(?:\?|$)|[?&]controller=product(?:&|$)~u', $address) === 1;
    $adding = $_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['add']);
    // A page cache or a cookie rule that makes the shop forget who is asking.
    $forget = static function (): void {
        foreach (array_keys($_COOKIE) as $name) {
            if (str_starts_with((string) $name, 'PrestaShop-')) {
                unset($_COOKIE[$name]);
            }
        }
    };

    if ($fault === 'product-crash' && $product) {
        throw new Error('A module crashed on the product page (break.sh)');
    }
    if ($fault === 'product-gone' && $product) {
        http_response_code(404);
        exit('Not Found');
    }
    if ($fault === 'product-blank' && $product) {
        exit;
    }
    if ($fault === 'product-text' && $product) {
        exit('Site error: the ionCube PHP Loader needs to be installed. This is a widely used PHP extension for running ionCube protected PHP code.');
    }
    if ($fault === 'product-home' && $product) {
        header('Location: /');
        exit;
    }
    if ($fault === 'product-dies' && $product) {
        // The PHP process is gone in the middle of its work: the server closes the connection.
        posix_kill(getmypid(), 9);
    }
    if ($fault === 'all-home' && preg_match('~^/(?:index\.php)?(?:\?(?!.*controller=).*)?$~', $address) !== 1 && $_SERVER['REQUEST_METHOD'] === 'GET') {
        header('Location: /');
        exit;
    }
    // One product that has a fault of its own, the first one JourneyGuard would take.
    $mug = preg_match('~/6-[^/]*\.html|[?&]id_product=6(?:&|$)~', $address) === 1;
    if ($fault === 'one-dies' && $mug) {
        posix_kill(getmypid(), 9);
    }
    if ($fault === 'one-hangs' && $mug) {
        sleep(120);
    }
    if ($fault === 'one-forbidden' && $mug) {
        http_response_code(403);
        exit('<h1>Forbidden</h1>');
    }
    if ($fault === 'add-crash' && $adding) {
        throw new Error('A module crashed while the product was added (break.sh)');
    }
    if ($fault === 'add-refused' && $adding) {
        // More than there is: PrestaShop itself refuses, with HTTP 200.
        $_POST['qty'] = $_REQUEST['qty'] = $_GET['qty'] = '100000';
    }
    if ($fault === 'cart-lost' && $cart && !$adding) {
        $forget();
    }
    if ($fault === 'checkout-lost' && $checkout) {
        $forget();
    }
    if ($fault === 'checkout-crash' && $checkout) {
        throw new Error('A module crashed on the checkout (break.sh)');
    }
    if ($fault === 'checkout-cut' && ($checkout || $login)) {
        // The server stops while it builds the page: nothing after the start of the form is sent.
        ob_start(static fn (string $html): string => preg_replace('~(<form\b[^>]*\bid="(?:customer-form|login-form|opc-form)"[^>]*>).*~s', '$1', $html) ?? $html);
    }
    if ($fault === 'checkout-short' && $checkout) {
        // The form begins and the server stops after its email field: no button, no address, no payment.
        ob_start(static fn (string $html): string => preg_replace('~(<form\b[^>]*\bid="(?:customer-form|opc-form)".*?<input\b[^>]*\bname="email"[^>]*>).*~s', '$1', $html) ?? $html);
    }
    if ($fault === 'checkout-empty' && ($checkout || $login)) {
        // A finished page without its content, as a theme or a cache leaves it after an update.
        ob_start(static fn (string $html): string => preg_replace('~(<(?:section|div)\b[^>]*\bid="(?:content-wrapper|main-content|center-column)"[^>]*>).*(</main>)~s', '$1</div>$2', $html) ?? $html);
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
