import type { Hint, Language, RunResult } from './types.js';

/**
 * Rule-based diagnosis: turns raw evidence into a plain-language explanation a shop owner
 * can act on (or forward to their developer). No AI or network calls involved.
 */

type Text = { en: string; el: string; es: string };
interface Rule {
  id: string;
  severity: Hint['severity'];
  title: Text;
  detail: Text;
  /** Other words for the shops of one platform (info.platform), where the usual ones name WooCommerce's plugins or menus. */
  platforms?: Record<string, { title?: Text; detail: Text }>;
  test: (run: RunResult, haystack: string) => boolean;
}

const has = (re: RegExp) => (_run: RunResult, haystack: string) => re.test(haystack);
const failedReq = (run: RunResult, re: RegExp) => (run.evidence?.failedRequests ?? []).some((r) => re.test(r.url));

const RULES: Rule[] = [
  {
    id: 'dns',
    severity: 'critical',
    test: has(/ERR_NAME_NOT_RESOLVED|ENOTFOUND/),
    title: { en: 'The domain does not resolve', el: 'Το domain δεν βρίσκεται', es: 'El dominio no se resuelve' },
    detail: {
      en: 'The domain name does not point to any server. Check that the domain has not expired and that its DNS records are correct.',
      el: 'Το όνομα του domain δεν οδηγεί σε κανέναν server. Ελέγξτε ότι το domain δεν έχει λήξει και ότι οι εγγραφές DNS είναι σωστές.',
      es: 'El nombre de dominio no apunta a ningún servidor. Comprueba que no haya caducado y que sus registros DNS sean correctos.',
    },
  },
  {
    id: 'ssl',
    severity: 'critical',
    test: has(/ERR_CERT_|SSL certificate expired|ERR_SSL_/),
    title: { en: 'SSL certificate problem', el: 'Πρόβλημα με το πιστοποιητικό SSL', es: 'Problema con el certificado SSL' },
    detail: {
      en: 'Browsers show a security warning, so most visitors leave. Renew or reinstall the SSL certificate.',
      el: 'Οι browsers εμφανίζουν προειδοποίηση ασφαλείας και οι περισσότεροι επισκέπτες φεύγουν. Ανανεώστε ή εγκαταστήστε ξανά το πιστοποιητικό SSL.',
      es: 'Los navegadores muestran una advertencia de seguridad y la mayoría de visitantes se va. Renueva o reinstala el certificado SSL.',
    },
  },
  {
    id: 'ssl-expiring',
    severity: 'warning',
    test: has(/SSL certificate expires in/),
    title: { en: 'SSL certificate is about to expire', el: 'Το πιστοποιητικό SSL λήγει σύντομα', es: 'El certificado SSL está a punto de caducar' },
    detail: {
      en: 'Renew it now. If auto-renewal is configured, check why it has not run.',
      el: 'Ανανεώστε το τώρα. Αν υπάρχει αυτόματη ανανέωση, ελέγξτε γιατί δεν έχει εκτελεστεί.',
      es: 'Renuévalo ahora. Si la renovación automática está configurada, comprueba por qué no se ha ejecutado.',
    },
  },
  {
    id: 'unreachable',
    severity: 'critical',
    test: has(/ERR_CONNECTION_REFUSED|ERR_CONNECTION_TIMED_OUT|ERR_CONNECTION_RESET|ECONNREFUSED|Page did not load within/),
    title: { en: 'The server is not responding', el: 'Ο server δεν απαντά', es: 'El servidor no responde' },
    detail: {
      en: 'The website did not answer in time. The server may be down or overloaded; contact your hosting provider.',
      el: 'Η ιστοσελίδα δεν απάντησε εγκαίρως. Ο server μπορεί να είναι εκτός λειτουργίας ή υπερφορτωμένος· επικοινωνήστε με την εταιρεία φιλοξενίας.',
      es: 'El sitio web no respondió a tiempo. El servidor puede estar caído o sobrecargado; contacta con tu proveedor de alojamiento.',
    },
  },
  {
    id: 'bot-protection',
    severity: 'warning',
    test: has(/blocked the monitor|bot challenge|verify (that )?you are (a )?human/i),
    title: { en: 'A firewall is blocking the monitor', el: 'Κάποιο firewall μπλοκάρει τον έλεγχο', es: 'Un cortafuegos bloquea el monitor' },
    detail: {
      en: 'Bot protection (e.g. Cloudflare or a security plugin) stopped JourneyGuard. Allow-list the IP address of the server JourneyGuard runs on, or a secret header you add for this site under "headers" in journeyguard.yml. Never allow-list the public X-JourneyGuard header or the user agent alone: anyone can send them. If the rules are this strict, check that real customers are not blocked too.',
      el: 'Η προστασία από bots (π.χ. Cloudflare ή plugin ασφαλείας) σταμάτησε το JourneyGuard. Επιτρέψτε τη διεύθυνση IP του server όπου τρέχει το JourneyGuard, ή ένα μυστικό header που ορίζετε για το site στο «headers» του journeyguard.yml. Μην επιτρέπετε μόνο το δημόσιο header X-JourneyGuard ή το user agent: μπορεί να τα στείλει οποιοσδήποτε. Αφού οι κανόνες είναι τόσο αυστηροί, ελέγξτε ότι δεν μπλοκάρονται και πραγματικοί πελάτες.',
      es: 'La protección contra bots (por ejemplo, Cloudflare o un plugin de seguridad) detuvo JourneyGuard. Permite la dirección IP del servidor donde funciona JourneyGuard, o un encabezado secreto que añadas para este sitio en «headers» dentro de journeyguard.yml. Nunca permitas solo el encabezado público X-JourneyGuard o el agente de usuario: cualquiera puede enviarlos. Si las reglas son tan estrictas, comprueba que no se bloquee también a clientes reales.',
    },
  },
  {
    id: 'forbidden',
    severity: 'critical',
    test: has(/HTTP 403 on/),
    title: { en: 'The server refuses access (HTTP 403)', el: 'Ο server αρνείται την πρόσβαση (HTTP 403)', es: 'El servidor rechaza el acceso (HTTP 403)' },
    detail: {
      en: 'The page answered "403 Forbidden" without any firewall signature, so real visitors are probably refused too. Check file permissions, .htaccess rules and security plugins, especially after a migration or update.',
      el: 'Η σελίδα απάντησε «403 Forbidden» χωρίς ένδειξη firewall, οπότε πιθανότατα απορρίπτονται και οι πραγματικοί επισκέπτες. Ελέγξτε δικαιώματα αρχείων, κανόνες .htaccess και plugins ασφαλείας, ειδικά μετά από μεταφορά ή ενημέρωση.',
      es: 'La página respondió «403 Forbidden» sin señales de un cortafuegos, así que probablemente también rechaza a los visitantes reales. Revisa los permisos de archivos, las reglas de .htaccess y los plugins de seguridad, especialmente después de una migración o actualización.',
    },
  },
  {
    id: 'wp-critical',
    severity: 'critical',
    test: has(/WordPress critical error|PHP fatal error|critical error on (this|your) website|κρίσιμο σφάλμα|^\s*(fatal|parse) error:/im),
    title: { en: 'PHP/WordPress fatal error', el: 'Κρίσιμο σφάλμα PHP/WordPress', es: 'Error fatal de PHP/WordPress' },
    detail: {
      en: 'Usually caused by a plugin or theme update, or a PHP version change. Check the PHP error log and recently updated plugins.',
      el: 'Συνήθως οφείλεται σε ενημέρωση plugin ή θέματος, ή σε αλλαγή έκδοσης PHP. Ελέγξτε το PHP error log και τα πρόσφατα ενημερωμένα plugins.',
      es: 'Suele deberse a una actualización de un plugin o tema, o a un cambio de versión de PHP. Revisa el registro de errores de PHP y los plugins actualizados recientemente.',
    },
    platforms: {
      PrestaShop: {
        title: { en: 'PHP fatal error', el: 'Κρίσιμο σφάλμα PHP', es: 'Error fatal de PHP' },
        detail: {
          en: 'Usually caused by a module or theme update, or a PHP version change. Check the PHP error log and the modules you updated recently.',
          el: 'Συνήθως οφείλεται σε ενημέρωση πρόσθετου (module) ή θέματος, ή σε αλλαγή έκδοσης PHP. Ελέγξτε το PHP error log και τα πρόσθετα που ενημερώσατε πρόσφατα.',
          es: 'Suele deberse a una actualización de un módulo o tema, o a un cambio de versión de PHP. Revisa el registro de errores de PHP y los módulos actualizados recientemente.',
        },
      },
      OpenCart: {
        title: { en: 'PHP fatal error', el: 'Κρίσιμο σφάλμα PHP', es: 'Error fatal de PHP' },
        detail: {
          en: 'Usually caused by an extension, modification or theme update, or a PHP version change. Look at the error log (System › Maintenance › Error Logs) and at the extensions you updated recently.',
          el: 'Συνήθως οφείλεται σε ενημέρωση επέκτασης (extension), τροποποίησης (modification) ή θέματος, ή σε αλλαγή έκδοσης PHP. Δείτε το αρχείο σφαλμάτων (System › Maintenance › Error Logs) και τις επεκτάσεις που ενημερώσατε πρόσφατα.',
          es: 'Suele deberse a la actualización de una extensión, modificación o tema, o a un cambio de versión de PHP. Mira el registro de errores (System › Maintenance › Error Logs) y las extensiones que actualizaste recientemente.',
        },
      },
    },
  },
  {
    id: 'database',
    severity: 'critical',
    test: has(/Database connection error|error establishing a database connection/i),
    title: { en: 'The database is unreachable', el: 'Η βάση δεδομένων δεν είναι διαθέσιμη', es: 'No se puede acceder a la base de datos' },
    detail: {
      en: 'The site cannot reach its database. The database server may be down, full, or its credentials changed.',
      el: 'Η ιστοσελίδα δεν συνδέεται με τη βάση δεδομένων. Ο database server μπορεί να έχει πέσει, να είναι γεμάτος ή να άλλαξαν τα στοιχεία σύνδεσης.',
      es: 'El sitio no puede acceder a su base de datos. El servidor de la base de datos puede estar caído, lleno o tener credenciales distintas.',
    },
  },
  {
    id: 'maintenance',
    severity: 'critical',
    test: has(/maintenance mode|briefly unavailable for scheduled maintenance/i),
    title: { en: 'Stuck in maintenance mode', el: 'Η ιστοσελίδα κόλλησε σε κατάσταση συντήρησης', es: 'Atascado en modo de mantenimiento' },
    detail: {
      en: 'An interrupted update left WordPress in maintenance mode. Delete the ".maintenance" file in the site root and re-run the update.',
      el: 'Μια ενημέρωση που διακόπηκε άφησε το WordPress σε κατάσταση συντήρησης. Διαγράψτε το αρχείο .maintenance από τον κεντρικό φάκελο της ιστοσελίδας και επαναλάβετε την ενημέρωση.',
      es: 'Una actualización interrumpida dejó WordPress en modo de mantenimiento. Elimina el archivo «.maintenance» de la raíz del sitio y repite la actualización.',
    },
    platforms: {
      PrestaShop: {
        title: { en: 'The shop is closed for maintenance', el: 'Το κατάστημα είναι κλειστό για συντήρηση', es: 'La tienda está cerrada por mantenimiento' },
        detail: {
          en: 'PrestaShop is switched to maintenance mode, so nobody can buy. If you are not working on the shop, switch it back on in the back office: Shop Parameters › General › Maintenance › "Enable store". Modules and updates sometimes leave it off.',
          el: 'Το PrestaShop βρίσκεται σε λειτουργία συντήρησης, οπότε κανείς δεν μπορεί να αγοράσει. Αν δεν κάνετε εργασίες στο κατάστημα, ενεργοποιήστε το ξανά από το διαχειριστικό: Παράμετροι Καταστήματος › Γενικά › Συντήρηση › «Ενεργοποίηση καταστήματος». Κάποιες φορές το αφήνουν κλειστό πρόσθετα ή ενημερώσεις.',
          es: 'PrestaShop está en modo de mantenimiento, así que nadie puede comprar. Si no estás trabajando en la tienda, vuelve a activarla en el back office: Parámetros de la tienda › Configuración › Mantenimiento › «Habilitar tienda». A veces la dejan apagada los módulos o las actualizaciones.',
        },
      },
      OpenCart: {
        title: { en: 'The shop is closed for maintenance', el: 'Το κατάστημα είναι κλειστό για συντήρηση', es: 'La tienda está cerrada por mantenimiento' },
        detail: {
          en: 'OpenCart is switched to maintenance mode, so nobody can buy. If you are not working on the shop, switch it off in the back office: System › Settings › Edit › Server › Maintenance Mode. While you are logged in to the back office you see the normal shop, so look at it in a private window.',
          el: 'Το OpenCart βρίσκεται σε λειτουργία συντήρησης, οπότε κανείς δεν μπορεί να αγοράσει. Αν δεν κάνετε εργασίες στο κατάστημα, απενεργοποιήστε την από το διαχειριστικό: System › Settings › Edit › Server › Maintenance Mode. Όσο είστε συνδεδεμένοι στο διαχειριστικό βλέπετε το κατάστημα κανονικά, γι’ αυτό ελέγξτε το σε ανώνυμο παράθυρο.',
          es: 'OpenCart está en modo de mantenimiento, así que nadie puede comprar. Si no estás trabajando en la tienda, desactívalo en el panel de administración: System › Settings › Edit › Server › Maintenance Mode. Mientras tengas la sesión del panel iniciada verás la tienda normal, así que mírala en una ventana privada.',
        },
      },
    },
  },
  {
    id: 'server-error',
    severity: 'critical',
    test: (run, h) => /HTTP 5\d\d|Server gateway error|Internal server error|with its error page/.test(h) || (run.evidence?.httpStatus ?? 0) >= 500,
    title: { en: 'Server error (5xx)', el: 'Σφάλμα server (5xx)', es: 'Error del servidor (5xx)' },
    detail: {
      en: 'The server failed while building the page. Check the server and PHP error logs around the time of this check.',
      el: 'Ο server απέτυχε να δημιουργήσει τη σελίδα. Ελέγξτε τα logs του server και της PHP για την ώρα του ελέγχου.',
      es: 'El servidor falló al generar la página. Revisa los registros de errores del servidor y de PHP alrededor de la hora de esta comprobación.',
    },
    platforms: {
      PrestaShop: {
        detail: {
          en: 'The server failed while building the page, so customers see an error or an empty page. It often starts with a module or theme update. Look at the PHP error log around the time of this check, and at the modules you changed last.',
          el: 'Ο server απέτυχε να δημιουργήσει τη σελίδα, οπότε οι πελάτες βλέπουν σφάλμα ή κενή σελίδα. Συχνά ξεκινά από ενημέρωση πρόσθετου (module) ή θέματος. Δείτε το PHP error log για την ώρα του ελέγχου και τα πρόσθετα που αλλάξατε τελευταία.',
          es: 'El servidor falló al generar la página, así que los clientes ven un error o una página vacía. A menudo empieza con la actualización de un módulo o tema. Mira el registro de errores de PHP a la hora de esta comprobación y los últimos módulos que cambiaste.',
        },
      },
      OpenCart: {
        detail: {
          en: 'The server failed while building the page, so customers see an error or an empty page. It often starts with an extension, modification or theme update. Look at the error log around the time of this check (System › Maintenance › Error Logs), and at what you changed last.',
          el: 'Ο server απέτυχε να δημιουργήσει τη σελίδα, οπότε οι πελάτες βλέπουν σφάλμα ή κενή σελίδα. Συχνά ξεκινά από ενημέρωση επέκτασης (extension), τροποποίησης (modification) ή θέματος. Δείτε το αρχείο σφαλμάτων για την ώρα του ελέγχου (System › Maintenance › Error Logs) και ό,τι αλλάξατε τελευταία.',
          es: 'El servidor falló al generar la página, así que los clientes ven un error o una página vacía. A menudo empieza con la actualización de una extensión, modificación o tema. Mira el registro de errores a la hora de esta comprobación (System › Maintenance › Error Logs) y lo último que cambiaste.',
        },
      },
    },
  },
  {
    id: 'cart-session',
    severity: 'critical',
    test: has(/cart session was lost/),
    title: { en: 'Customers lose their cart at checkout', el: 'Οι πελάτες χάνουν το καλάθι τους στο ταμείο', es: 'Los clientes pierden el carrito al comprar' },
    detail: {
      en: 'Cart and checkout pages are probably being cached. Exclude /cart, /checkout and /my-account from page caching and the CDN.',
      el: 'Πιθανότατα γίνεται caching στις σελίδες καλαθιού και ταμείου. Εξαιρέστε τα /cart, /checkout και /my-account από το page cache και το CDN.',
      es: 'Probablemente se están guardando en caché las páginas del carrito y de compra. Excluye /cart, /checkout y /my-account de la caché de páginas y del CDN.',
    },
    platforms: {
      PrestaShop: {
        detail: {
          en: 'The cart and checkout pages are probably being cached. Exclude them (/cart and /order, or their translated addresses) and the customer account from the page cache module and the CDN.',
          el: 'Πιθανότατα γίνεται caching στις σελίδες καλαθιού και ταμείου. Εξαιρέστε τις (/cart και /order ή τις μεταφρασμένες διευθύνσεις τους, π.χ. /καλάθι και /παραγγελία) και τον λογαριασμό πελάτη από το πρόσθετο page cache και το CDN.',
          es: 'Probablemente se están guardando en caché las páginas del carrito y del proceso de compra. Exclúyelas (/cart y /order, o sus direcciones traducidas) y también la cuenta de cliente del módulo de caché de páginas y del CDN.',
        },
      },
      OpenCart: {
        detail: {
          en: 'The cart and checkout pages are probably being cached. Exclude every address with route=checkout/ (and /cart and /checkout, if your shop has them) and the customer account from the page cache extension and the CDN. A cookie rule that drops the cookie OCSESSID has the same effect.',
          el: 'Πιθανότατα γίνεται caching στις σελίδες καλαθιού και ταμείου. Εξαιρέστε κάθε διεύθυνση με route=checkout/ (και τα /cart και /checkout, αν τα έχει το κατάστημά σας) και τον λογαριασμό πελάτη από την επέκταση page cache και το CDN. Το ίδιο συμβαίνει όταν κάποιος κανόνας κόβει το cookie OCSESSID.',
          es: 'Probablemente se están guardando en caché las páginas del carrito y del proceso de compra. Excluye todas las direcciones con route=checkout/ (y /cart y /checkout, si tu tienda las tiene) y la cuenta de cliente de la extensión de caché de páginas y del CDN. Una regla que elimine la cookie OCSESSID tiene el mismo efecto.',
        },
      },
    },
  },
  {
    id: 'add-to-cart',
    severity: 'critical',
    test: has(/cart is still empty|No confirmation that the product was added|refused to add the product to the cart|add-to-cart request failed|page has no add-to-cart button$/m),
    title: { en: '"Add to cart" does not work', el: 'Το κουμπί «Προσθήκη στο καλάθι» δεν λειτουργεί', es: '«Añadir al carrito» no funciona' },
    detail: {
      en: 'Often a JavaScript conflict after a plugin/theme update, a blocked AJAX request, or a stock/price problem with the product.',
      el: 'Συχνά οφείλεται σε σύγκρουση JavaScript μετά από ενημέρωση plugin/θέματος, σε μπλοκαρισμένο AJAX αίτημα ή σε πρόβλημα αποθέματος/τιμής του προϊόντος.',
      es: 'A menudo se debe a un conflicto de JavaScript después de actualizar un plugin o tema, una solicitud AJAX bloqueada o un problema de existencias o precio del producto.',
    },
    platforms: {
      PrestaShop: {
        detail: {
          en: 'Often a module or theme update that broke a script or the cart itself, or a stock or price problem with the product. Try it in a private window: open the product and press "Add to cart".',
          el: 'Συχνά οφείλεται σε ενημέρωση πρόσθετου (module) ή θέματος που χάλασε κάποιο script ή το ίδιο το καλάθι, ή σε πρόβλημα αποθέματος ή τιμής του προϊόντος. Δοκιμάστε το σε ανώνυμο παράθυρο: ανοίξτε το προϊόν και πατήστε «Προσθήκη στο καλάθι».',
          es: 'A menudo se debe a una actualización de un módulo o tema que rompió un script o el propio carrito, o a un problema de existencias o precio del producto. Pruébalo en una ventana privada: abre el producto y pulsa «Añadir al carrito».',
        },
      },
      OpenCart: {
        detail: {
          en: 'Often an extension, modification or theme update that broke a script or the cart itself. Try it in a private window: open the product, press "Add to Cart" and see whether the cart at the top changes. Then look at the error log (System › Maintenance › Error Logs).',
          el: 'Συχνά οφείλεται σε ενημέρωση επέκτασης (extension), τροποποίησης (modification) ή θέματος που χάλασε κάποιο script ή το ίδιο το καλάθι. Δοκιμάστε το σε ανώνυμο παράθυρο: ανοίξτε το προϊόν, πατήστε «Προσθήκη στο καλάθι» και δείτε αν αλλάζει το καλάθι στο πάνω μέρος. Μετά δείτε το αρχείο σφαλμάτων (System › Maintenance › Error Logs).',
          es: 'A menudo se debe a la actualización de una extensión, modificación o tema que rompió un script o el propio carrito. Pruébalo en una ventana privada: abre el producto, pulsa «Añadir al carrito» y mira si cambia el carrito de la parte superior. Después mira el registro de errores (System › Maintenance › Error Logs).',
        },
      },
    },
  },
  {
    id: 'ajax',
    severity: 'warning',
    test: (run) => failedReq(run, /admin-ajax\.php|[?&]wc-ajax=|\/wp-json\/|\/cart[./|]add/),
    title: { en: 'Background requests are failing', el: 'Αποτυγχάνουν τα αιτήματα στο παρασκήνιο', es: 'Fallan las solicitudes en segundo plano' },
    detail: {
      en: 'Requests that power the cart and forms (AJAX/REST) returned errors. A security plugin, firewall rule or server error may be blocking them.',
      el: 'Τα αιτήματα που τροφοδοτούν το καλάθι και τις φόρμες (AJAX/REST) επέστρεψαν σφάλμα. Μπορεί να τα μπλοκάρει plugin ασφαλείας, κανόνας firewall ή σφάλμα server.',
      es: 'Las solicitudes que hacen funcionar el carrito y los formularios (AJAX/REST) devolvieron errores. Puede que las bloquee un plugin de seguridad, una regla del cortafuegos o un error del servidor.',
    },
  },
  {
    id: 'no-payment-methods',
    severity: 'critical',
    test: has(/no available payment methods|Payment methods section did not appear|no payment method to choose/),
    title: { en: 'Customers cannot choose a payment method', el: 'Οι πελάτες δεν μπορούν να επιλέξουν τρόπο πληρωμής', es: 'Los clientes no pueden elegir un método de pago' },
    detail: {
      en: 'The payment gateway is disabled, its API keys expired, or it is restricted for this country/currency. Check the payment settings.',
      el: 'Ο πάροχος πληρωμών είναι απενεργοποιημένος, έληξαν τα API keys ή υπάρχει περιορισμός χώρας/νομίσματος. Ελέγξτε τις ρυθμίσεις πληρωμών.',
      es: 'La pasarela de pago está desactivada, sus claves API han caducado o tiene restricciones para este país o moneda. Revisa la configuración de pagos.',
    },
    platforms: {
      OpenCart: {
        detail: {
          en: 'A guest with the test address gets no payment method. Check in the back office (Extensions › Payments) that one is enabled, and its limits: the geo zone, the minimum total and the currency. An expired API key of the payment provider does the same.',
          el: 'Ένας επισκέπτης με τη δοκιμαστική διεύθυνση δεν βλέπει κανέναν τρόπο πληρωμής. Ελέγξτε στο διαχειριστικό (Extensions › Payments) ότι υπάρχει ένας ενεργός, και τους περιορισμούς του: γεωγραφική ζώνη (geo zone), ελάχιστο ποσό και νόμισμα. Το ίδιο συμβαίνει όταν λήξει το API key του παρόχου πληρωμών.',
          es: 'Un invitado con la dirección de prueba no recibe ningún método de pago. Comprueba en el panel de administración (Extensions › Payments) que haya uno activo, y sus límites: la zona geográfica (geo zone), el importe mínimo y la moneda. Una clave API caducada del proveedor de pagos tiene el mismo efecto.',
        },
      },
    },
  },
  {
    id: 'payment-missing',
    severity: 'critical',
    test: has(/Expected payment method is missing/),
    title: { en: 'A payment method has disappeared', el: 'Χάθηκε ένας τρόπος πληρωμής', es: 'Ha desaparecido un método de pago' },
    detail: {
      en: 'Checkout still works with the other methods, but customers who pay this way cannot. The gateway was probably switched off, its keys expired, or an update broke it. Check its settings and the gateway account.',
      el: 'Το ταμείο λειτουργεί με τους άλλους τρόπους, αλλά όσοι πληρώνουν έτσι δεν μπορούν. Πιθανότατα ο πάροχος απενεργοποιήθηκε, έληξαν τα κλειδιά του ή τον χάλασε κάποια ενημέρωση. Ελέγξτε τις ρυθμίσεις του και τον λογαριασμό στον πάροχο.',
      es: 'El proceso de compra sigue funcionando con los demás métodos, pero los clientes que pagan así no pueden hacerlo. Probablemente se desactivó la pasarela, caducaron sus claves o una actualización la rompió. Revisa su configuración y la cuenta de la pasarela.',
    },
  },
  {
    id: 'payment-script',
    severity: 'critical',
    test: (run) =>
      failedReq(run, /stripe\.com|paypal\.com|paypalobjects|vivapayments|viva\.com|jccsecure|braintreegateway|klarna/i) ||
      (run.evidence?.consoleErrors ?? []).some((e) => /stripe|paypal|viva|jcc|braintree/i.test(e)),
    title: { en: 'The payment provider failed to load', el: 'Ο πάροχος πληρωμών δεν φορτώθηκε', es: 'El proveedor de pagos no se cargó' },
    detail: {
      en: 'A script from the payment provider failed. Card fields or payment buttons may be missing for customers.',
      el: 'Απέτυχε script του παρόχου πληρωμών. Τα πεδία κάρτας ή τα κουμπιά πληρωμής μπορεί να λείπουν για τους πελάτες.',
      es: 'Falló un script del proveedor de pagos. Puede que falten los campos de tarjeta o los botones de pago para los clientes.',
    },
  },
  {
    id: 'mail',
    severity: 'critical',
    test: has(/could not send the message|error (occurred )?(while )?trying to send your message/i),
    title: { en: 'Messages from customers are being lost', el: 'Χάνονται τα μηνύματα των πελατών', es: 'Se pierden los mensajes de los clientes' },
    detail: {
      en: 'The form could not send its email. Most often the site cannot send mail at all: configure SMTP with a real mail provider and test delivery.',
      el: 'Η φόρμα δεν μπόρεσε να στείλει email. Συνήθως η ιστοσελίδα δεν μπορεί να στείλει καθόλου email: ρυθμίστε SMTP με κανονικό πάροχο email και δοκιμάστε την αποστολή.',
      es: 'El formulario no pudo enviar su correo. Lo más habitual es que el sitio no pueda enviar correos: configura SMTP con un proveedor real y prueba la entrega.',
    },
  },
  {
    id: 'inbox-missing',
    severity: 'critical',
    test: has(/did not reach the mailbox/),
    title: { en: 'The form says "sent", but the message never arrives', el: 'Η φόρμα λέει «στάλθηκε», αλλά το μήνυμα δεν φτάνει ποτέ', es: 'El formulario dice «enviado», pero el mensaje no llega' },
    detail: {
      en: 'Customers see a thank-you message while their enquiries are lost. Look at the mail settings of the site first (send through SMTP with a real mail provider, and check the address the form sends to), then at spam filtering: the quarantine of the mail provider and the sender address the site uses. If the notification did arrive in the mailbox, make sure it contains the message or the subject text: JourneyGuard recognises its test by the code it writes there.',
      el: 'Οι πελάτες βλέπουν μήνυμα επιβεβαίωσης, ενώ τα μηνύματά τους χάνονται. Ελέγξτε πρώτα τις ρυθμίσεις email της ιστοσελίδας (αποστολή μέσω SMTP με κανονικό πάροχο email και τη διεύθυνση στην οποία στέλνει η φόρμα) και μετά το φιλτράρισμα spam: την καραντίνα του παρόχου email και τη διεύθυνση αποστολέα που χρησιμοποιεί η ιστοσελίδα. Αν η ειδοποίηση έφτασε στο γραμματοκιβώτιο, βεβαιωθείτε ότι περιέχει το κείμενο του μηνύματος ή το θέμα: το JourneyGuard αναγνωρίζει τη δοκιμή του από τον κωδικό που γράφει εκεί.',
      es: 'Los clientes ven un mensaje de agradecimiento mientras sus consultas se pierden. Revisa primero los ajustes de correo del sitio (envío por SMTP con un proveedor real y la dirección a la que escribe el formulario) y después el filtrado de spam: la cuarentena del proveedor de correo y la dirección de remitente que usa el sitio. Si la notificación sí llegó al buzón, comprueba que contiene el texto del mensaje o el asunto: JourneyGuard reconoce su prueba por el código que escribe ahí.',
    },
  },
  {
    id: 'inbox-junk',
    severity: 'warning',
    test: has(/arrived in the spam folder/),
    title: { en: 'Messages from the form land in spam', el: 'Τα μηνύματα της φόρμας καταλήγουν στα ανεπιθύμητα', es: 'Los mensajes del formulario acaban en spam' },
    detail: {
      en: 'The message was delivered, but into the spam folder, where enquiries are easily missed. Send the site\'s mail through SMTP with a sender address of your own domain (with SPF and DKIM set up), and mark the test message as "not spam" in the mailbox.',
      el: 'Το μήνυμα παραδόθηκε, αλλά στον φάκελο ανεπιθύμητων, όπου τα μηνύματα των πελατών χάνονται εύκολα. Στέλνετε τα email της ιστοσελίδας μέσω SMTP με διεύθυνση αποστολέα από το δικό σας domain (με ρυθμισμένα SPF και DKIM) και σημειώστε το δοκιμαστικό μήνυμα ως «όχι ανεπιθύμητο» στο γραμματοκιβώτιο.',
      es: 'El mensaje se entregó, pero en la carpeta de spam, donde las consultas pasan desapercibidas. Envía el correo del sitio por SMTP con una dirección de remitente de tu propio dominio (con SPF y DKIM configurados) y marca el mensaje de prueba como «no es spam» en el buzón.',
    },
  },
  {
    id: 'inbox-notice',
    severity: 'warning',
    test: has(/a delivery failure notice that quotes it arrived/),
    title: { en: "One recipient of the form's mail is probably not receiving it", el: 'Ένας παραλήπτης των email της φόρμας πιθανότατα δεν τα λαμβάνει', es: 'Es probable que un destinatario del correo del formulario no lo reciba' },
    detail: {
      en: "The form's notification reached the checked mailbox, but a mail server sent back a delivery failure notice for the same message. Open the notice in the mailbox: it names the address that did not accept the mail and gives the reason. Most often it is a second recipient set in the form, or an address the mailbox forwards to (for example a Gmail address that rejects the site's mail). Correct that address or the sender settings of the site (SPF and DKIM), then delete the notice.",
      el: 'Η ειδοποίηση της φόρμας έφτασε στο γραμματοκιβώτιο που ελέγχεται, αλλά ένας διακομιστής email επέστρεψε ειδοποίηση αποτυχίας παράδοσης για το ίδιο μήνυμα. Ανοίξτε την ειδοποίηση στο γραμματοκιβώτιο: αναφέρει τη διεύθυνση που δεν δέχτηκε το email και τον λόγο. Συνήθως πρόκειται για δεύτερο παραλήπτη που έχει οριστεί στη φόρμα, ή για διεύθυνση στην οποία προωθεί το γραμματοκιβώτιο (για παράδειγμα μια διεύθυνση Gmail που απορρίπτει τα email της ιστοσελίδας). Διορθώστε αυτή τη διεύθυνση ή τις ρυθμίσεις αποστολέα της ιστοσελίδας (SPF και DKIM) και μετά διαγράψτε την ειδοποίηση.',
      es: 'La notificación del formulario llegó al buzón comprobado, pero un servidor de correo devolvió un aviso de entrega fallida para el mismo mensaje. Abre el aviso en el buzón: indica la dirección que no aceptó el correo y el motivo. Lo más habitual es un segundo destinatario configurado en el formulario, o una dirección a la que el buzón reenvía (por ejemplo, una dirección de Gmail que rechaza el correo del sitio). Corrige esa dirección o los ajustes de remitente del sitio (SPF y DKIM) y después borra el aviso.',
    },
  },
  {
    id: 'inbox-setup',
    severity: 'info',
    test: has(/could not be checked: /),
    title: { en: 'The mailbox could not be checked', el: 'Δεν ήταν δυνατός ο έλεγχος του γραμματοκιβωτίου', es: 'No se pudo comprobar el buzón' },
    detail: {
      en: 'JourneyGuard could not look for its test message, so delivery was not checked this time. The website is not at fault. Check the "inbox" settings (mail server, port, user, app password) and that the mailbox is reachable from the machine JourneyGuard runs on.',
      el: 'Το JourneyGuard δεν μπόρεσε να αναζητήσει το δοκιμαστικό του μήνυμα, οπότε η παράδοση δεν ελέγχθηκε αυτή τη φορά. Δεν φταίει η ιστοσελίδα. Ελέγξτε τις ρυθμίσεις "inbox" (διακομιστής email, θύρα, χρήστης, κωδικός εφαρμογής) και ότι το γραμματοκιβώτιο είναι προσβάσιμο από το μηχάνημα όπου τρέχει το JourneyGuard.',
      es: 'JourneyGuard no pudo buscar su mensaje de prueba, así que esta vez no se comprobó la entrega. El sitio web no tiene la culpa. Revisa los ajustes de "inbox" (servidor de correo, puerto, usuario, contraseña de aplicación) y que el buzón sea accesible desde la máquina donde funciona JourneyGuard.',
    },
  },
  {
    id: 'inbox-shared',
    severity: 'info',
    test: has(/removed new mail from the mailbox/),
    title: { en: 'Another program empties this mailbox', el: 'Άλλο πρόγραμμα αδειάζει αυτό το γραμματοκιβώτιο', es: 'Otro programa vacía este buzón' },
    detail: {
      en: 'New mail was taken out of the mailbox before JourneyGuard could read it (a POP3 download, a rule that moves or deletes, another mail program), so it cannot tell whether the test message arrived. The website is not at fault, and the "inbox" settings work. Use a mailbox only for this test, or stop the other program from removing new mail from the folder.',
      el: 'Νέα μηνύματα αφαιρέθηκαν από το γραμματοκιβώτιο πριν προλάβει να τα διαβάσει το JourneyGuard (λήψη μέσω POP3, κανόνας που μετακινεί ή διαγράφει, άλλο πρόγραμμα email), οπότε δεν είναι γνωστό αν έφτασε το δοκιμαστικό μήνυμα. Δεν φταίει η ιστοσελίδα, και οι ρυθμίσεις "inbox" λειτουργούν. Χρησιμοποιήστε ένα γραμματοκιβώτιο μόνο για αυτή τη δοκιμή, ή ρυθμίστε το άλλο πρόγραμμα να μην αφαιρεί τα νέα μηνύματα από τον φάκελο.',
      es: 'Se retiró correo nuevo del buzón antes de que JourneyGuard pudiera leerlo (una descarga por POP3, una regla que mueve o borra, otro programa de correo), así que no se sabe si llegó el mensaje de prueba. El sitio web no tiene la culpa, y los ajustes de "inbox" funcionan. Usa un buzón solo para esta prueba, o haz que el otro programa no retire el correo nuevo de la carpeta.',
    },
  },
  {
    id: 'inbox-code',
    severity: 'info',
    test: has(/carries the test code/),
    title: { en: 'The test could not put its code into the form', el: 'Η δοκιμή δεν μπόρεσε να βάλει τον κωδικό της στη φόρμα', es: 'La prueba no pudo poner su código en el formulario' },
    detail: {
      en: 'JourneyGuard recognises its test message by a code that it writes into the message or the subject of the form. This form has no field that can hold the code, so the form was sent but the mailbox was not looked at. The website is not at fault. Choose a text field of the form whose content is included in the email, and put {token} into its value under "fields".',
      el: 'Το JourneyGuard αναγνωρίζει το δοκιμαστικό του μήνυμα από έναν κωδικό που γράφει στο μήνυμα ή στο θέμα της φόρμας. Αυτή η φόρμα δεν έχει πεδίο που να χωρά τον κωδικό, οπότε η φόρμα στάλθηκε αλλά το γραμματοκιβώτιο δεν ελέγχθηκε. Δεν φταίει η ιστοσελίδα. Διαλέξτε ένα πεδίο κειμένου της φόρμας του οποίου το περιεχόμενο περιλαμβάνεται στο email και βάλτε {token} στην τιμή του, στην επιλογή "fields".',
      es: 'JourneyGuard reconoce su mensaje de prueba por un código que escribe en el mensaje o en el asunto del formulario. Este formulario no tiene ningún campo donde quepa el código, así que el formulario se envió pero no se consultó el buzón. El sitio web no tiene la culpa. Elige un campo de texto del formulario cuyo contenido se incluya en el correo y pon {token} en su valor, en la opción "fields".',
    },
  },
  {
    id: 'inbox-unsure',
    severity: 'info',
    test: has(/does not contain the test code|may be the form's automatic reply/),
    title: { en: 'A message arrived, but it may not be the notification', el: 'Έφτασε μήνυμα, αλλά ίσως δεν είναι η ειδοποίηση', es: 'Llegó un mensaje, pero puede no ser la notificación' },
    detail: {
      en: 'JourneyGuard recognises its test by a code it writes into the message and the subject of the form, and it only counts the email that the form sends to the site owner. This time it could not be sure, so delivery was not judged; nothing says that enquiries are lost. The email the form sends must include the message or the subject text, and the "email" the test types into the form must not be an address that is delivered to the checked mailbox.',
      el: 'Το JourneyGuard αναγνωρίζει τη δοκιμή του από έναν κωδικό που γράφει στο μήνυμα και στο θέμα της φόρμας, και μετρά μόνο το email που στέλνει η φόρμα στον ιδιοκτήτη. Αυτή τη φορά δεν μπόρεσε να είναι βέβαιο, οπότε η παράδοση δεν κρίθηκε· τίποτα δεν δείχνει ότι χάνονται μηνύματα πελατών. Το email που στέλνει η φόρμα πρέπει να περιλαμβάνει το κείμενο του μηνύματος ή το θέμα, και το «email» που γράφει η δοκιμή στη φόρμα δεν πρέπει να είναι διεύθυνση που παραδίδεται στο γραμματοκιβώτιο που ελέγχεται.',
      es: 'JourneyGuard reconoce su prueba por un código que escribe en el mensaje y en el asunto del formulario, y solo cuenta el correo que el formulario envía al propietario. Esta vez no pudo estar seguro, así que no se valoró la entrega; nada indica que se pierdan consultas. El correo que envía el formulario debe incluir el texto del mensaje o el asunto, y el «email» que la prueba escribe en el formulario no debe ser una dirección que se entregue en el buzón comprobado.',
    },
  },
  {
    id: 'overlay',
    severity: 'warning',
    test: has(/covers the .* so it could not be clicked/),
    title: { en: 'A banner or pop-up is in the way', el: 'Ένα banner ή pop-up εμποδίζει τον έλεγχο', es: 'Un banner o una ventana emergente bloquea el paso' },
    detail: {
      en: 'JourneyGuard closes common cookie banners and pop-ups (always choosing "necessary only"), but this one stayed on top of the button. Check on a phone that customers can close it, then report it as a false alarm so it can be recognised, or add a click step that closes it.',
      el: 'Το JourneyGuard κλείνει τα συνηθισμένα cookie banners και pop-ups (πάντα με «Μόνο τα απαραίτητα»), αλλά αυτό έμεινε πάνω από το κουμπί. Ελέγξτε από κινητό ότι οι πελάτες μπορούν να το κλείσουν και αναφέρετέ το ως ψευδή συναγερμό ώστε να αναγνωρίζεται, ή προσθέστε ένα βήμα click που το κλείνει.',
      es: 'JourneyGuard cierra los banners de cookies y ventanas emergentes habituales (siempre eligiendo «solo lo necesario»), pero este se quedó sobre el botón. Comprueba desde un móvil que los clientes puedan cerrarlo y repórtalo como una falsa alarma para reconocerlo, o añade un paso de clic que lo cierre.',
    },
  },
  {
    id: 'spam',
    severity: 'warning',
    test: has(/treated the test (message )?as spam|anti-spam or anti-robot check rejected/),
    title: { en: 'Anti-spam blocked the test', el: 'Το anti-spam μπλόκαρε τη δοκιμή', es: 'El antispam bloqueó la prueba' },
    detail: {
      en: 'Allow-list the IP address of the JourneyGuard server in the anti-spam plugin so the check is meaningful (or use submit: false), and send one message by hand to confirm real messages are not rejected.',
      el: 'Επιτρέψτε τη διεύθυνση IP του server του JourneyGuard στο plugin anti-spam ώστε ο έλεγχος να έχει νόημα (ή ορίστε submit: false), και στείλτε ένα μήνυμα με το χέρι για να βεβαιωθείτε ότι δεν απορρίπτονται πραγματικά μηνύματα.',
      es: 'Permite la dirección IP del servidor de JourneyGuard en el plugin antispam para que la comprobación sea útil (o usa submit: false), y envía un mensaje manualmente para confirmar que no se rechazan mensajes reales.',
    },
  },
  {
    id: 'captcha',
    severity: 'info',
    test: has(/has a CAPTCHA/),
    title: { en: 'Form protected by CAPTCHA', el: 'Η φόρμα προστατεύεται με CAPTCHA', es: 'Formulario protegido por CAPTCHA' },
    detail: {
      en: 'JourneyGuard does not bypass CAPTCHAs. Check this form by hand from time to time, use a CAPTCHA test key on a staging copy, or set submit: false to check that the form loads and can be filled in.',
      el: 'Το JourneyGuard δεν παρακάμπτει CAPTCHA. Ελέγχετε αυτή τη φόρμα με το χέρι κατά διαστήματα, χρησιμοποιήστε test key του CAPTCHA σε δοκιμαστικό αντίγραφο του site, ή ορίστε submit: false για να ελέγχεται ότι η φόρμα φορτώνει και συμπληρώνεται.',
      es: 'JourneyGuard no evita los CAPTCHA. Comprueba este formulario manualmente de vez en cuando, usa una clave de prueba del CAPTCHA en una copia de pruebas del sitio, o usa submit: false para comprobar que el formulario carga y se puede rellenar.',
    },
  },
  {
    id: 'out-of-stock',
    severity: 'warning',
    test: has(/No product is (in stock|available)|no published products|set in productUrl is sold out/),
    title: { en: 'No product can be bought', el: 'Κανένα προϊόν δεν μπορεί να αγοραστεί', es: 'No se puede comprar ningún producto' },
    detail: {
      en: 'Every product looks out of stock or unavailable. If that is unexpected, check stock sync; otherwise set "productUrl" for the monitor.',
      el: 'Όλα τα προϊόντα φαίνονται εξαντλημένα ή μη διαθέσιμα. Αν δεν είναι αναμενόμενο, ελέγξτε τον συγχρονισμό αποθήκης· αλλιώς ορίστε "productUrl" για τον έλεγχο.',
      es: 'Todos los productos parecen agotados o no disponibles. Si no es lo esperado, revisa la sincronización del inventario; si no, define «productUrl» para el monitor.',
    },
    platforms: {
      OpenCart: {
        detail: {
          en: 'The products can be put into the cart, but the shop marks them as not in stock and does not open the checkout. If that is unexpected, check the quantities and the stock sync. If you sell without stock on purpose, switch on System › Settings › Edit › Option › Stock Checkout. If only some products are sold out, set "productUrl" to one that is always available.',
          el: 'Τα προϊόντα μπαίνουν στο καλάθι, αλλά το κατάστημα τα σημειώνει ως μη διαθέσιμα και δεν ανοίγει το ταμείο. Αν δεν το περιμένατε, ελέγξτε τις ποσότητες και τον συγχρονισμό αποθέματος. Αν πουλάτε σκόπιμα χωρίς απόθεμα, ενεργοποιήστε το System › Settings › Edit › Option › Stock Checkout. Αν έχουν εξαντληθεί μόνο κάποια προϊόντα, ορίστε στο «productUrl» ένα που είναι πάντα διαθέσιμο.',
          es: 'Los productos se pueden añadir al carrito, pero la tienda los marca como agotados y no abre el proceso de compra. Si no lo esperabas, revisa las cantidades y la sincronización de existencias. Si vendes sin existencias a propósito, activa System › Settings › Edit › Option › Stock Checkout. Si solo están agotados algunos productos, indica en «productUrl» uno que siempre esté disponible.',
        },
      },
    },
  },
  {
    id: 'password',
    severity: 'critical',
    test: has(/password-protected/),
    title: { en: 'The store is closed to the public', el: 'Το κατάστημα είναι κλειστό για το κοινό', es: 'La tienda está cerrada al público' },
    detail: {
      en: 'Remove the storefront password in Shopify (Online Store › Preferences) if the store should be open.',
      el: 'Αφαιρέστε τον κωδικό του καταστήματος στο Shopify (Online Store › Preferences) αν το κατάστημα πρέπει να είναι ανοιχτό.',
      es: 'Elimina la contraseña de escaparate en Shopify (Online Store › Preferences) si la tienda debe estar abierta.',
    },
  },
  {
    id: 'catalog-mode',
    severity: 'critical',
    test: has(/shop is in catalog mode/),
    title: { en: 'Buying is switched off in the whole shop', el: 'Οι αγορές είναι απενεργοποιημένες σε όλο το κατάστημα', es: 'La compra está desactivada en toda la tienda' },
    detail: {
      en: 'Catalog mode hides the cart and the "Add to cart" buttons from everybody. If the shop should sell, switch it off in the back office: Shop Parameters › Product Settings › Catalog mode. If the shop only shows its products on purpose, use the "website" preset for it instead of "prestashop".',
      el: 'Η λειτουργία καταλόγου κρύβει από όλους το καλάθι και τα κουμπιά «Προσθήκη στο καλάθι». Αν το κατάστημα πρέπει να πουλά, απενεργοποιήστε την από το διαχειριστικό: Παράμετροι Καταστήματος › Ρυθμίσεις Προϊόντων › Λειτουργία καταλόγου. Αν το κατάστημα δείχνει απλώς τα προϊόντα του σκόπιμα, χρησιμοποιήστε τον έλεγχο «website» αντί για «prestashop».',
      es: 'El modo catálogo oculta a todos el carrito y los botones «Añadir al carrito». Si la tienda debe vender, desactívalo en el back office: Parámetros de la tienda › Configuración de Productos › Modo catálogo. Si la tienda solo muestra sus productos a propósito, usa la comprobación «website» en lugar de «prestashop».',
    },
  },
  {
    id: 'no-buy-buttons',
    severity: 'critical',
    test: has(/has an add-to-cart button, so nobody can buy/),
    title: { en: 'No product can be added to the cart', el: 'Κανένα προϊόν δεν μπορεί να μπει στο καλάθι', es: 'Ningún producto se puede añadir al carrito' },
    detail: {
      en: 'The product pages open, but the "Add to cart" button is missing from all of them. Either a theme or extension update removed it, or an extension that turns the shop into a catalogue is switched on. If the shop only shows its products on purpose, use the "website" preset instead of this one.',
      el: 'Οι σελίδες των προϊόντων ανοίγουν, αλλά από όλες λείπει το κουμπί «Προσθήκη στο καλάθι». Είτε το αφαίρεσε κάποια ενημέρωση θέματος ή επέκτασης, είτε είναι ενεργή μια επέκταση που κάνει το κατάστημα απλό κατάλογο. Αν το κατάστημα σκόπιμα δείχνει μόνο τα προϊόντα, χρησιμοποιήστε το preset «website» αντί για αυτό.',
      es: 'Las páginas de producto se abren, pero en todas falta el botón «Añadir al carrito». O lo eliminó la actualización de un tema o una extensión, o está activa una extensión que convierte la tienda en un catálogo. Si la tienda solo muestra sus productos a propósito, usa el preset «website» en lugar de este.',
    },
  },
  {
    id: 'prices-hidden',
    severity: 'info',
    test: has(/shows its prices only to customers who are logged in/),
    title: { en: 'Only logged-in customers can buy here', el: 'Μόνο συνδεδεμένοι πελάτες μπορούν να αγοράσουν εδώ', es: 'Aquí solo pueden comprar los clientes con sesión iniciada' },
    detail: {
      en: 'The shop hides its prices from visitors (Customers › Groups › Visitor › "Show prices"), so there is no "Add to cart" button for them. This is common for wholesale shops and not a fault. JourneyGuard never logs in, so it checks only that the website opens: make a test purchase by hand from time to time. If guests should be able to buy, let the group Visitor see the prices.',
      el: 'Το κατάστημα κρύβει τις τιμές από τους επισκέπτες (Πελάτες › Ομάδες › Επισκέπτης › «Εμφάνιση τιμών»), οπότε δεν υπάρχει γι\' αυτούς κουμπί «Προσθήκη στο καλάθι». Είναι συνηθισμένο σε καταστήματα χονδρικής και δεν είναι βλάβη. Το JourneyGuard δεν συνδέεται ποτέ, οπότε ελέγχει μόνο ότι ανοίγει η ιστοσελίδα: κάντε κατά διαστήματα μια δοκιμαστική αγορά με το χέρι. Αν οι επισκέπτες πρέπει να μπορούν να αγοράζουν, επιτρέψτε στην ομάδα «Επισκέπτης» να βλέπει τις τιμές.',
      es: 'La tienda oculta sus precios a los visitantes (Clientes › Grupos › Visitante › «Mostrar precios»), así que para ellos no hay botón «Añadir al carrito». Es habitual en tiendas mayoristas y no es una avería. JourneyGuard nunca inicia sesión, así que solo comprueba que la web se abre: haz una compra de prueba manualmente de vez en cuando. Si los invitados deben poder comprar, permite que el grupo Visitante vea los precios.',
    },
  },
  {
    id: 'checkout-form-missing',
    severity: 'critical',
    test: has(/opens without the checkout form/),
    title: { en: 'The checkout has no form', el: 'Το ταμείο δεν έχει φόρμα', es: 'El proceso de compra no tiene formulario' },
    detail: {
      en: 'Customers reach the checkout and find nothing to fill in. In PrestaShop 9.2 this happens when the one-page checkout is switched on with a theme that does not support it (for example Classic): switch back to the checkout in steps, or use a theme that supports it. Otherwise look at the theme or checkout module you changed last.',
      el: 'Οι πελάτες φτάνουν στο ταμείο και δεν βρίσκουν τίποτα να συμπληρώσουν. Στο PrestaShop 9.2 συμβαίνει όταν ενεργοποιηθεί το ταμείο μίας σελίδας με θέμα που δεν το υποστηρίζει (π.χ. το Classic): επιστρέψτε στο ταμείο με βήματα ή χρησιμοποιήστε θέμα που το υποστηρίζει. Αλλιώς ελέγξτε το θέμα ή το πρόσθετο ταμείου που αλλάξατε τελευταία.',
      es: 'Los clientes llegan al proceso de compra y no encuentran nada que rellenar. En PrestaShop 9.2 ocurre cuando se activa el proceso de compra en una página con un tema que no lo admite (por ejemplo, Classic): vuelve al proceso por pasos o usa un tema que lo admita. Si no, revisa el tema o el módulo de compra que cambiaste por última vez.',
    },
    platforms: {
      OpenCart: {
        detail: {
          en: 'Customers reach the checkout and find nothing to fill in. In OpenCart the parts of the checkout come from the server one by one, and one of them failed. It often starts with a checkout or payment extension, a modification or a theme update: look at the error log (System › Maintenance › Error Logs) and at what you changed last.',
          el: 'Οι πελάτες φτάνουν στο ταμείο και δεν βρίσκουν τίποτα να συμπληρώσουν. Στο OpenCart τα μέρη του ταμείου έρχονται ένα ένα από τον server, και κάποιο απέτυχε. Συχνά ξεκινά από επέκταση ταμείου ή πληρωμών, τροποποίηση (modification) ή ενημέρωση θέματος: δείτε το αρχείο σφαλμάτων (System › Maintenance › Error Logs) και ό,τι αλλάξατε τελευταία.',
          es: 'Los clientes llegan al proceso de compra y no encuentran nada que rellenar. En OpenCart las partes del proceso de compra llegan del servidor una a una, y alguna falló. A menudo empieza con una extensión de compra o de pago, una modificación o la actualización del tema: mira el registro de errores (System › Maintenance › Error Logs) y lo último que cambiaste.',
        },
      },
    },
  },
  {
    id: 'checkout-cut-off',
    severity: 'critical',
    test: has(/checkout page is cut off/),
    title: { en: 'The checkout page stops halfway', el: 'Η σελίδα του ταμείου σταματά στη μέση', es: 'La página del proceso de compra se corta a la mitad' },
    detail: {
      en: 'Customers see the top of the checkout and nothing after it. A PHP error or an add-on ended the page early: look at the PHP error log around the time of this check, and at the add-on or theme you changed last.',
      el: 'Οι πελάτες βλέπουν το πάνω μέρος του ταμείου και τίποτα μετά. Κάποιο σφάλμα PHP ή πρόσθετο σταμάτησε τη σελίδα νωρίτερα: δείτε το PHP error log για την ώρα του ελέγχου και το πρόσθετο ή το θέμα που αλλάξατε τελευταία.',
      es: 'Los clientes ven la parte superior del proceso de compra y nada más. Un error de PHP o un complemento terminó la página antes de tiempo: mira el registro de errores de PHP a la hora de esta comprobación y el último complemento o tema que cambiaste.',
    },
  },
  {
    id: 'no-delivery',
    severity: 'critical',
    test: has(/offers no way of delivery/),
    title: { en: 'Customers cannot choose a delivery method', el: 'Οι πελάτες δεν μπορούν να επιλέξουν τρόπο αποστολής', es: 'Los clientes no pueden elegir una forma de envío' },
    detail: {
      en: 'No carrier serves the address of the test guest, so the checkout ends there. Check that a carrier is active and covers the zone, weight and price (Shipping › Carriers). If you do not deliver to that address on purpose, set another one with the "guest" option.',
      el: 'Καμία μεταφορική δεν εξυπηρετεί τη διεύθυνση του δοκιμαστικού πελάτη, οπότε η παραγγελία σταματά εκεί. Ελέγξτε ότι υπάρχει ενεργή μεταφορική που καλύπτει τη ζώνη, το βάρος και την τιμή (Αποστολή › Μεταφορείς). Αν σκόπιμα δεν στέλνετε σε αυτή τη διεύθυνση, ορίστε άλλη με την επιλογή «guest».',
      es: 'Ningún transportista atiende la dirección del invitado de prueba, así que la compra termina ahí. Comprueba que haya un transportista activo que cubra la zona, el peso y el precio (Transporte › Transportistas). Si no envías a esa dirección a propósito, indica otra con la opción «guest».',
    },
    platforms: {
      OpenCart: {
        detail: {
          en: 'No delivery method serves the address of the test guest, so the checkout ends there. Check that one is enabled and covers the geo zone and the weight (Extensions › Shipping). If you do not deliver to that address on purpose, set another one with the "guest" option.',
          el: 'Κανένας τρόπος αποστολής δεν εξυπηρετεί τη διεύθυνση του δοκιμαστικού πελάτη, οπότε το ταμείο σταματά εκεί. Ελέγξτε ότι υπάρχει ένας ενεργός που καλύπτει τη γεωγραφική ζώνη (geo zone) και το βάρος (Extensions › Shipping). Αν σκόπιμα δεν στέλνετε σε αυτή τη διεύθυνση, ορίστε άλλη με την επιλογή «guest».',
          es: 'Ningún método de envío cubre la dirección del invitado de prueba, así que el proceso de compra termina ahí. Comprueba que haya uno activo que cubra la zona geográfica (geo zone) y el peso (Extensions › Shipping). Si no envías a esa dirección a propósito, indica otra con la opción «guest».',
        },
      },
    },
  },
  {
    id: 'site-password',
    severity: 'critical',
    test: has(/HTTP 401 on|ERR_INVALID_AUTH_CREDENTIALS/),
    title: { en: 'The site asks visitors for a password', el: 'Η ιστοσελίδα ζητά κωδικό από τους επισκέπτες', es: 'El sitio pide una contraseña a los visitantes' },
    detail: {
      en: 'The web server wants a user name and a password before it shows anything (often left over from the time the site was being built). Remove the password protection in your hosting panel or the .htaccess file if the site should be open to the public.',
      el: 'Ο web server ζητά όνομα χρήστη και κωδικό πριν δείξει οτιδήποτε (συχνά έχει μείνει από την περίοδο κατασκευής της ιστοσελίδας). Αφαιρέστε την προστασία με κωδικό από τον πίνακα φιλοξενίας ή το αρχείο .htaccess, αν η ιστοσελίδα πρέπει να είναι ανοιχτή στο κοινό.',
      es: 'El servidor web pide un usuario y una contraseña antes de mostrar nada (a menudo es un resto de cuando se construía el sitio). Quita la protección con contraseña en el panel de tu alojamiento o en el archivo .htaccess si el sitio debe estar abierto al público.',
    },
  },
  {
    id: 'login-required',
    severity: 'info',
    test: has(/requires customers to log in before checkout/),
    title: { en: 'Checkout is for logged-in customers only', el: 'Το ταμείο είναι μόνο για συνδεδεμένους πελάτες', es: 'El proceso de compra es solo para clientes con sesión iniciada' },
    detail: {
      en: 'This is how the shop is set up, not a fault: guest checkout is off and accounts cannot be created at checkout (WooCommerce › Settings › Accounts & Privacy). JourneyGuard visits as a guest, so it checks the website, the products and the cart and stops at the login. Make a test purchase by hand from time to time. If guests should be able to buy, switch guest checkout back on.',
      el: 'Έτσι είναι ρυθμισμένο το κατάστημα, δεν είναι βλάβη: η αγορά ως επισκέπτης είναι απενεργοποιημένη και δεν δημιουργείται λογαριασμός στο ταμείο (WooCommerce › Ρυθμίσεις › Απόρρητο & Λογαριασμοί). Το JourneyGuard μπαίνει ως επισκέπτης, οπότε ελέγχει την ιστοσελίδα, τα προϊόντα και το καλάθι και σταματά στη σύνδεση. Κάντε κατά διαστήματα μια δοκιμαστική αγορά με το χέρι. Αν οι επισκέπτες πρέπει να μπορούν να αγοράζουν, ενεργοποιήστε ξανά την αγορά ως επισκέπτης.',
      es: 'Así está configurada la tienda, no es una avería: la compra como invitado está desactivada y no se pueden crear cuentas durante el proceso de compra (WooCommerce › Ajustes › Cuentas y privacidad). JourneyGuard entra como invitado, así que comprueba la web, los productos y el carrito y se detiene en el inicio de sesión. Haz una compra de prueba manualmente de vez en cuando. Si los invitados deben poder comprar, vuelve a activar la compra como invitado.',
    },
    platforms: {
      PrestaShop: {
        detail: {
          en: 'This is how the shop is set up, not a fault: guest checkout is off (Shop Parameters › Order Settings) and the checkout sends guests to the login page. JourneyGuard visits as a guest, so it checks the website, the products and the cart and stops at the login. Make a test purchase by hand from time to time. If guests should be able to buy, switch guest checkout back on.',
          el: 'Έτσι είναι ρυθμισμένο το κατάστημα, δεν είναι βλάβη: η παραγγελία ως επισκέπτης είναι απενεργοποιημένη (Παράμετροι Καταστήματος › Ρυθμίσεις Παραγγελιών) και το ταμείο στέλνει τους επισκέπτες στη σελίδα σύνδεσης. Το JourneyGuard μπαίνει ως επισκέπτης, οπότε ελέγχει την ιστοσελίδα, τα προϊόντα και το καλάθι και σταματά στη σύνδεση. Κάντε κατά διαστήματα μια δοκιμαστική αγορά με το χέρι. Αν οι επισκέπτες πρέπει να μπορούν να αγοράζουν, ενεργοποιήστε ξανά την παραγγελία ως επισκέπτης.',
          es: 'Así está configurada la tienda, no es una avería: el pedido como invitado está desactivado (Parámetros de la tienda › Configuración de Pedidos) y el proceso de compra envía a los invitados a la página de inicio de sesión. JourneyGuard entra como invitado, así que comprueba la web, los productos y el carrito y se detiene en el inicio de sesión. Haz una compra de prueba manualmente de vez en cuando. Si los invitados deben poder comprar, vuelve a activar el pedido como invitado.',
        },
      },
      OpenCart: {
        detail: {
          en: 'This is how the shop is set up, not a fault: guests cannot buy because Guest Checkout is off or prices show only after login (System › Settings › Edit › Option). JourneyGuard visits as a guest, so it checks the website, the products and the cart and stops there. Test the checkout by hand after updates.',
          el: 'Έτσι είναι ρυθμισμένο το κατάστημα, δεν είναι βλάβη: οι επισκέπτες δεν μπορούν να αγοράσουν επειδή το Guest Checkout είναι κλειστό ή οι τιμές φαίνονται μόνο μετά τη σύνδεση (System › Settings › Edit › Option). Το JourneyGuard επισκέπτεται ως επισκέπτης, οπότε ελέγχει την ιστοσελίδα, τα προϊόντα και το καλάθι και σταματά εκεί. Δοκιμάζετε το ταμείο με το χέρι μετά από ενημερώσεις.',
          es: 'Así está configurada la tienda, no es un fallo: los invitados no pueden comprar porque Guest Checkout está desactivado o los precios solo se muestran tras iniciar sesión (System › Settings › Edit › Option). JourneyGuard visita como invitado, así que comprueba el sitio, los productos y el carrito y se detiene ahí. Prueba el proceso de compra a mano después de las actualizaciones.',
        },
      },
    },
  },
  {
    id: 'safe-mode',
    severity: 'info',
    test: has(/Safe mode blocked/),
    title: { en: 'Safe mode stopped a real purchase', el: 'Η ασφαλής λειτουργία σταμάτησε πραγματική αγορά', es: 'El modo seguro detuvo una compra real' },
    detail: {
      en: 'A step tried to press a "place order / pay" button. Remove that step, or run against a store in payment test mode with safeMode: false.',
      el: 'Ένα βήμα προσπάθησε να πατήσει κουμπί «Ολοκλήρωση παραγγελίας» ή «Πληρωμή». Αφαιρέστε το βήμα ή τρέξτε τον έλεγχο σε κατάστημα με πληρωμές σε test mode και safeMode: false.',
      es: 'Un paso intentó pulsar un botón de «realizar pedido / pagar». Elimina ese paso o ejecuta la comprobación en una tienda con el modo de prueba de pagos y safeMode: false.',
    },
  },
  {
    id: 'js-error',
    severity: 'warning',
    test: (run) => run.status === 'failed' && (run.evidence?.consoleErrors ?? []).some((e) => /^Uncaught /.test(e)),
    title: { en: 'JavaScript errors on the page', el: 'Σφάλματα JavaScript στη σελίδα', es: 'Errores de JavaScript en la página' },
    detail: {
      en: 'A script crashed on the page. Crashed scripts often stop buttons and forms from working.',
      el: 'Ένα script κατέρρευσε στη σελίδα. Τα σφάλματα JavaScript συχνά σταματούν κουμπιά και φόρμες.',
      es: 'Un script falló en la página. Los scripts fallidos suelen impedir que funcionen los botones y formularios.',
    },
  },
  {
    id: 'layout-changed',
    severity: 'warning',
    test: has(/Element not visible after/),
    title: { en: 'Something expected is missing from the page', el: 'Λείπει κάτι αναμενόμενο από τη σελίδα', es: 'Falta algo que debería estar en la página' },
    detail: {
      en: 'A button, field or section did not appear. Either the page is broken, or its design changed (e.g. after a theme update) and the journey needs updating.',
      el: 'Ένα κουμπί, πεδίο ή ενότητα δεν εμφανίστηκε. Είτε η σελίδα έχει πρόβλημα, είτε άλλαξε ο σχεδιασμός (π.χ. μετά από ενημέρωση θέματος) και πρέπει να ενημερωθεί η διαδρομή.',
      es: 'No apareció un botón, campo o sección. La página puede estar rota o su diseño puede haber cambiado (por ejemplo, tras actualizar el tema) y el recorrido necesita actualizarse.',
    },
  },
  {
    id: 'flaky',
    severity: 'warning',
    test: (run) => run.info.flaky === true,
    title: { en: 'Intermittent problem', el: 'Διακοπτόμενο πρόβλημα', es: 'Problema intermitente' },
    detail: {
      en: 'The journey failed once and passed on retry. Some customers are probably hitting the same failure.',
      el: 'Η διαδρομή απέτυχε μία φορά και πέρασε στη δεύτερη προσπάθεια. Πιθανότατα κάποιοι πελάτες συναντούν το ίδιο πρόβλημα.',
      es: 'El recorrido falló una vez y pasó al reintentarlo. Probablemente algunos clientes encuentran el mismo fallo.',
    },
  },
  {
    id: 'slow',
    severity: 'warning',
    test: (run) => Number(run.info.homepageLoadMs ?? 0) > 5_000,
    title: { en: 'The homepage is slow', el: 'Η αρχική σελίδα είναι αργή', es: 'La página de inicio es lenta' },
    detail: {
      en: 'Pages that take more than a few seconds lose visitors and rank lower on Google. Consider caching, image optimisation and better hosting.',
      el: 'Σελίδες που αργούν πάνω από λίγα δευτερόλεπτα χάνουν επισκέπτες και πέφτουν στο Google. Εξετάστε caching, βελτιστοποίηση εικόνων και καλύτερο hosting.',
      es: 'Las páginas que tardan más de unos segundos pierden visitantes y posiciones en Google. Considera usar caché, optimizar imágenes y contratar un mejor alojamiento.',
    },
  },
];

/** What a rule says on this platform: menus and add-ons have other names in each. */
function wording(rule: Rule, platform: unknown, language: Language): Pick<Hint, 'title' | 'detail'> {
  const own = rule.platforms?.[String(platform)];
  return { title: (own?.title ?? rule.title)[language], detail: (own ?? rule).detail[language] };
}

export function diagnose(run: RunResult, language: Language = 'en'): Hint[] {
  if (run.status === 'passed') return [];
  const failed = run.stages.find((s) => s.status === 'failed');
  const parts = [
    failed?.error ?? '',
    ...run.stages.map((s) => s.reason ?? ''),
    ...run.stages.flatMap((s) => s.steps.map((st) => st.error ?? '')),
    // Page text only counts when the page is short, i.e. an error page rather than an article.
    (run.evidence?.textSample ?? '').length < 1_500 ? (run.evidence?.textSample ?? '') : '',
    run.evidence?.title ?? '',
  ];
  const haystack = parts.join('\n');
  const hints: Hint[] = [];
  for (const rule of RULES) {
    if (rule.test(run, haystack)) {
      hints.push({ id: rule.id, severity: rule.severity, ...wording(rule, run.info.platform, language) });
    }
  }
  // Specific causes make the generic hints redundant.
  const ids = new Set(hints.map((h) => h.id));
  return hints.filter((h) => {
    if (h.id === 'layout-changed' && hints.some((o) => o.severity === 'critical')) return false;
    if (h.id === 'server-error' && (ids.has('wp-critical') || ids.has('database') || ids.has('maintenance'))) return false;
    return true;
  });
}

/** The hints of a run in another language. */
export function rewordHints(run: RunResult, language: Language): Hint[] {
  return run.hints.map((h) => {
    const rule = RULES.find((r) => r.id === h.id);
    return rule ? { ...h, ...wording(rule, run.info.platform, language) } : h;
  });
}

export const RULE_IDS = RULES.map((r) => r.id);
