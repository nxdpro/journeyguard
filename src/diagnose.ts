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

/** The "not found" page of the web server (Apache, nginx, LiteSpeed): the request never reached the website's software. */
const serverNotFound = (run: RunResult) =>
  /^(?:404 )?Not Found\s+(?:The requested URL was not found on this server|nginx|The resource requested could not be found on this server)|^404 Not Found\s+(?:nginx|openresty)/i.test(
    (run.evidence?.textSample ?? '').trim(),
  );
/** Styles or scripts that failed because their address, another one than the site's, does not open. */
const foreignFiles = (run: RunResult, haystack: string) => {
  const url = /script\/style file\(s\) failed to load, e\.g\. (\S+) \((?:net::)?ERR_(?:NAME_NOT_RESOLVED|CONNECTION|ADDRESS)/.exec(haystack)?.[1];
  return url !== undefined && URL.canParse(url) && URL.canParse(run.siteUrl) && new URL(url).host !== new URL(run.siteUrl).host;
};

const RULES: Rule[] = [
  {
    id: 'wrong-address',
    severity: 'critical',
    test: (run, h) => /sends visitors to another address/.test(h) || foreignFiles(run, h),
    title: { en: 'The site points visitors to another address', el: 'Η ιστοσελίδα στέλνει τους επισκέπτες σε άλλη διεύθυνση', es: 'El sitio envía a los visitantes a otra dirección' },
    detail: {
      en: 'Links, styles or scripts of the site use an address that does not open (it is named in the message above), often the address of an old or test copy after a move. The domain you monitor is not the problem. In WordPress, compare the two addresses under Settings › General with the real address of the site and correct them.',
      el: 'Σύνδεσμοι, στυλ ή scripts της ιστοσελίδας χρησιμοποιούν μια διεύθυνση που δεν ανοίγει (φαίνεται στο μήνυμα παραπάνω), συχνά τη διεύθυνση παλιού ή δοκιμαστικού αντιγράφου μετά από μεταφορά. Το πρόβλημα δεν είναι στο domain που παρακολουθείτε. Στο WordPress, συγκρίνετε τις δύο διευθύνσεις στις Ρυθμίσεις › Γενικά με την πραγματική διεύθυνση της ιστοσελίδας και διορθώστε τις.',
      es: 'Los enlaces, estilos o scripts del sitio usan una dirección que no se abre (aparece en el mensaje de arriba), a menudo la de una copia antigua o de pruebas tras un traslado. El dominio que supervisas no es el problema. En WordPress, compara las dos direcciones de Ajustes › Generales con la dirección real del sitio y corrígelas.',
    },
    platforms: {
      PrestaShop: {
        detail: {
          en: 'Links, styles or scripts of the shop use an address that does not open (it is named in the message above), often the address of an old or test copy after a move. The domain you monitor is not the problem. Correct the domain in the back office, under Shop Parameters › Traffic & SEO › "Set shop URL".',
          el: 'Σύνδεσμοι, στυλ ή scripts του καταστήματος χρησιμοποιούν μια διεύθυνση που δεν ανοίγει (φαίνεται στο μήνυμα παραπάνω), συχνά τη διεύθυνση παλιού ή δοκιμαστικού αντιγράφου μετά από μεταφορά. Το πρόβλημα δεν είναι στο domain που παρακολουθείτε. Διορθώστε το domain στο διαχειριστικό: Παράμετροι Καταστήματος › Κίνηση & SEO, στην ενότητα με τη διεύθυνση URL του καταστήματος.',
          es: 'Los enlaces, estilos o scripts de la tienda usan una dirección que no se abre (aparece en el mensaje de arriba), a menudo la de una copia antigua o de pruebas tras un traslado. El dominio que supervisas no es el problema. Corrige el dominio en el back office: Parámetros de la tienda › Tráfico y SEO, en el apartado con la dirección URL de la tienda.',
        },
      },
      OpenCart: {
        detail: {
          en: 'Links, styles or scripts of the shop use an address that does not open (it is named in the message above), often the address of an old or test copy after a move. The domain you monitor is not the problem. OpenCart keeps its own address in the file config.php (HTTP_SERVER, and HTTPS_SERVER in version 3): ask whoever moved the shop to correct it there, and in config.php of the admin folder.',
          el: 'Σύνδεσμοι, στυλ ή scripts του καταστήματος χρησιμοποιούν μια διεύθυνση που δεν ανοίγει (φαίνεται στο μήνυμα παραπάνω), συχνά τη διεύθυνση παλιού ή δοκιμαστικού αντιγράφου μετά από μεταφορά. Το πρόβλημα δεν είναι στο domain που παρακολουθείτε. Το OpenCart κρατά τη διεύθυνσή του στο αρχείο config.php (HTTP_SERVER, και HTTPS_SERVER στην έκδοση 3): ζητήστε από όποιον έκανε τη μεταφορά να τη διορθώσει εκεί, και στο config.php του φακέλου διαχείρισης.',
          es: 'Los enlaces, estilos o scripts de la tienda usan una dirección que no se abre (aparece en el mensaje de arriba), a menudo la de una copia antigua o de pruebas tras un traslado. El dominio que supervisas no es el problema. OpenCart guarda su propia dirección en el archivo config.php (HTTP_SERVER, y HTTPS_SERVER en la versión 3): pide a quien trasladó la tienda que la corrija ahí y en el config.php de la carpeta de administración.',
        },
      },
      Shopify: {
        detail: {
          en: 'Links, styles or scripts of the shop use an address that does not open (it is named in the message above), often the address of an old or test copy after a move. The domain you monitor is not the problem. In Shopify, look at Settings › Domains: the primary domain must be one that opens.',
          el: 'Σύνδεσμοι, στυλ ή scripts του καταστήματος χρησιμοποιούν μια διεύθυνση που δεν ανοίγει (φαίνεται στο μήνυμα παραπάνω), συχνά τη διεύθυνση παλιού ή δοκιμαστικού αντιγράφου μετά από μεταφορά. Το πρόβλημα δεν είναι στο domain που παρακολουθείτε. Στο Shopify, δείτε Settings › Domains: το κύριο domain (primary) πρέπει να είναι ένα που ανοίγει.',
          es: 'Los enlaces, estilos o scripts de la tienda usan una dirección que no se abre (aparece en el mensaje de arriba), a menudo la de una copia antigua o de pruebas tras un traslado. El dominio que supervisas no es el problema. En Shopify, mira Settings › Domains: el dominio principal (primary) debe ser uno que se abra.',
        },
      },
    },
  },
  {
    id: 'redirect-loop',
    severity: 'critical',
    test: has(/ERR_TOO_MANY_REDIRECTS/),
    title: { en: 'The page redirects in circles', el: 'Η σελίδα ανακατευθύνει σε κύκλο', es: 'La página redirige en círculos' },
    detail: {
      en: 'Every visitor gets a browser error instead of the page. Two rules contradict each other: usually "force HTTPS" set twice (in .htaccess or an add-on of the site, and at the hosting company or Cloudflare), or redirect rules about "www" or the slash at the end of addresses. Undo the last change to .htaccess, the add-on for redirects or the HTTPS setting.',
      el: 'Κάθε επισκέπτης βλέπει σφάλμα του browser αντί για τη σελίδα. Δύο κανόνες συγκρούονται: συνήθως η «υποχρεωτική χρήση HTTPS» έχει οριστεί δύο φορές (στο .htaccess ή σε πρόσθετο της ιστοσελίδας, και στην εταιρεία φιλοξενίας ή στο Cloudflare), ή υπάρχουν κανόνες ανακατεύθυνσης για το «www» ή την κάθετο στο τέλος των διευθύνσεων. Αναιρέστε την τελευταία αλλαγή στο .htaccess, στο πρόσθετο για ανακατευθύνσεις ή στη ρύθμιση HTTPS.',
      es: 'Todos los visitantes ven un error del navegador en lugar de la página. Dos reglas se contradicen: normalmente «forzar HTTPS» está activado dos veces (en .htaccess o un complemento del sitio, y en el alojamiento o Cloudflare), o hay reglas de redirección sobre «www» o la barra final de las direcciones. Deshaz el último cambio en .htaccess, en el complemento de redirecciones o en el ajuste de HTTPS.',
    },
    platforms: {
      PrestaShop: {
        detail: {
          en: 'Every visitor gets a browser error instead of the page. Two rules contradict each other: usually the shop\'s SSL setting (Shop Parameters › General) and "force HTTPS" at the hosting company or Cloudflare, or a shop address with "www" under Traffic & SEO and a rule without it in .htaccess. Undo the last change to one of them or to a redirect module.',
          el: 'Κάθε επισκέπτης βλέπει σφάλμα του browser αντί για τη σελίδα. Δύο κανόνες συγκρούονται: συνήθως η ρύθμιση SSL του καταστήματος (Παράμετροι Καταστήματος › Γενικά) και η «υποχρεωτική χρήση HTTPS» στην εταιρεία φιλοξενίας ή στο Cloudflare, ή μια διεύθυνση καταστήματος με «www» στο Κίνηση & SEO και ένας κανόνας χωρίς αυτό στο .htaccess. Αναιρέστε την τελευταία αλλαγή σε κάποιο από αυτά ή σε πρόσθετο (module) ανακατευθύνσεων.',
          es: 'Todos los visitantes ven un error del navegador en lugar de la página. Dos reglas se contradicen: normalmente el ajuste SSL de la tienda (Parámetros de la tienda › Configuración) y «forzar HTTPS» en el alojamiento o Cloudflare, o una dirección de la tienda con «www» en Tráfico y SEO y una regla sin ella en .htaccess. Deshaz el último cambio en uno de ellos o en un módulo de redirecciones.',
        },
      },
      OpenCart: {
        detail: {
          en: 'Every visitor gets a browser error instead of the page. Two rules contradict each other: usually "force HTTPS" set in .htaccess and again at the hosting company or Cloudflare, or an address with "www" in config.php and a rule without it in .htaccess. Undo the last change to one of them or to an SEO or redirect extension.',
          el: 'Κάθε επισκέπτης βλέπει σφάλμα του browser αντί για τη σελίδα. Δύο κανόνες συγκρούονται: συνήθως η «υποχρεωτική χρήση HTTPS» έχει οριστεί στο .htaccess και ξανά στην εταιρεία φιλοξενίας ή στο Cloudflare, ή υπάρχει διεύθυνση με «www» στο config.php και κανόνας χωρίς αυτό στο .htaccess. Αναιρέστε την τελευταία αλλαγή σε κάποιο από αυτά ή σε επέκταση (extension) για SEO ή ανακατευθύνσεις.',
          es: 'Todos los visitantes ven un error del navegador en lugar de la página. Dos reglas se contradicen: normalmente «forzar HTTPS» está activado en .htaccess y otra vez en el alojamiento o Cloudflare, o hay una dirección con «www» en config.php y una regla sin ella en .htaccess. Deshaz el último cambio en uno de ellos o en una extensión de SEO o de redirecciones.',
        },
      },
      Shopify: {
        detail: {
          en: 'Every visitor gets a browser error instead of the page. Two rules contradict each other: usually a proxy such as Cloudflare in front of the shop and Shopify\'s own domain settings (Settings › Domains), or two redirects that point to each other (Content › Menus › URL redirects). Undo the last change to one of them.',
          el: 'Κάθε επισκέπτης βλέπει σφάλμα του browser αντί για τη σελίδα. Δύο κανόνες συγκρούονται: συνήθως ένας proxy όπως το Cloudflare μπροστά από το κατάστημα και οι ρυθμίσεις domain του Shopify (Settings › Domains), ή δύο ανακατευθύνσεις που δείχνουν η μία στην άλλη (Content › Menus › URL redirects). Αναιρέστε την τελευταία αλλαγή σε κάποιο από αυτά.',
          es: 'Todos los visitantes ven un error del navegador en lugar de la página. Dos reglas se contradicen: normalmente un proxy como Cloudflare delante de la tienda y los ajustes de dominio de Shopify (Settings › Domains), o dos redirecciones que apuntan la una a la otra (Content › Menus › URL redirects). Deshaz el último cambio en uno de ellos.',
        },
      },
    },
  },
  {
    id: 'host-page',
    severity: 'critical',
    test: has(/Page shows an error: (?:Hosting account suspended|Domain expired|Default page of the web server)/),
    title: { en: 'The web host shows a page of its own in place of the site', el: 'Ο πάροχος φιλοξενίας δείχνει δική του σελίδα στη θέση της ιστοσελίδας', es: 'El alojamiento muestra una página suya en lugar del sitio' },
    detail: {
      en: 'Visitors do not see your site at all. Usually the hosting account is suspended (an unpaid invoice, or a limit that was exceeded), the domain has expired, or the server no longer finds the files of the site after a move or an update. Log in to your account at the web host and at the company where the domain is registered, or call them.',
      el: 'Οι επισκέπτες δεν βλέπουν καθόλου την ιστοσελίδα σας. Συνήθως ο λογαριασμός φιλοξενίας είναι σε αναστολή (απλήρωτο τιμολόγιο ή υπέρβαση κάποιου ορίου), το domain έχει λήξει, ή ο server δεν βρίσκει πια τα αρχεία της ιστοσελίδας μετά από μεταφορά ή ενημέρωση. Συνδεθείτε στον λογαριασμό σας στον πάροχο φιλοξενίας και στην εταιρεία όπου είναι κατοχυρωμένο το domain, ή τηλεφωνήστε τους.',
      es: 'Los visitantes no ven tu sitio en absoluto. Lo habitual es que la cuenta de alojamiento esté suspendida (una factura sin pagar o un límite superado), que el dominio haya caducado o que el servidor ya no encuentre los archivos del sitio tras un traslado o una actualización. Entra en tu cuenta del alojamiento y en la de la empresa donde está registrado el dominio, o llámalos.',
    },
  },
  {
    id: 'coming-soon',
    severity: 'critical',
    test: has(/"coming soon" mode/),
    title: { en: 'The shop is in "coming soon" mode', el: 'Το κατάστημα είναι σε λειτουργία «Έρχεται σύντομα»', es: 'La tienda está en modo «Próximamente»' },
    detail: {
      en: 'Visitors see WooCommerce\'s announcement page and cannot buy; you do not notice it while you are logged in. To open the shop: WooCommerce › Settings › Site visibility › Live.',
      el: 'Οι επισκέπτες βλέπουν τη σελίδα αναμονής του WooCommerce και δεν μπορούν να αγοράσουν· όσο είστε συνδεδεμένοι δεν το παρατηρείτε. Για να ανοίξει το κατάστημα: WooCommerce › Ρυθμίσεις › Ορατότητα ιστοτόπου › Live.',
      es: 'Los visitantes ven la página de espera de WooCommerce y no pueden comprar; tú no lo notas mientras tienes la sesión iniciada. Para abrir la tienda: WooCommerce › Ajustes › Visibilidad del sitio › Activo (Live).',
    },
  },
  {
    id: 'permalinks',
    severity: 'critical',
    test: (run, h) => /HTTP 404 on/.test(h) && serverNotFound(run),
    title: { en: 'The web server does not find the pages of the site', el: 'Ο server δεν βρίσκει τις σελίδες της ιστοσελίδας', es: 'El servidor no encuentra las páginas del sitio' },
    detail: {
      en: 'The "not found" answer comes from the web server itself and not from the website, so probably every page except the homepage is missing. In WordPress this happens when the address rules get lost, for example after a move: open Settings › Permalinks and press "Save Changes", which writes them again. If that does not help, ask the hosting company to check the .htaccess file (or the nginx rules).',
      el: 'Την απάντηση «δεν βρέθηκε» τη δίνει ο ίδιος ο server και όχι η ιστοσελίδα, οπότε πιθανότατα λείπουν όλες οι σελίδες εκτός από την αρχική. Στο WordPress αυτό συμβαίνει όταν χαθούν οι κανόνες των διευθύνσεων, π.χ. μετά από μεταφορά: ανοίξτε Ρυθμίσεις › Μόνιμοι σύνδεσμοι και πατήστε «Αποθήκευση αλλαγών» για να γραφτούν ξανά. Αν δεν βοηθήσει, ζητήστε από την εταιρεία φιλοξενίας να ελέγξει το αρχείο .htaccess (ή τους κανόνες του nginx).',
      es: 'La respuesta «no encontrado» la da el propio servidor y no el sitio web, así que probablemente faltan todas las páginas menos la de inicio. En WordPress ocurre cuando se pierden las reglas de las direcciones, por ejemplo tras un traslado: abre Ajustes › Enlaces permanentes y pulsa «Guardar cambios» para escribirlas de nuevo. Si no ayuda, pide al alojamiento que revise el archivo .htaccess (o las reglas de nginx).',
    },
    platforms: {
      PrestaShop: {
        detail: {
          en: 'The "not found" answer comes from the web server itself and not from the shop, so probably every page except the homepage is missing. This happens when the address rules in the .htaccess file get lost, for example after a move: open Shop Parameters › Traffic & SEO and save the friendly URL settings once, which writes the file again. If that does not help, ask the hosting company to check .htaccess (or the nginx rules).',
          el: 'Την απάντηση «δεν βρέθηκε» τη δίνει ο ίδιος ο server και όχι το κατάστημα, οπότε πιθανότατα λείπουν όλες οι σελίδες εκτός από την αρχική. Συμβαίνει όταν χαθούν οι κανόνες των διευθύνσεων στο αρχείο .htaccess, π.χ. μετά από μεταφορά: ανοίξτε Παράμετροι Καταστήματος › Κίνηση & SEO και αποθηκεύστε μία φορά τις ρυθμίσεις για τα φιλικά URL, ώστε να γραφτεί ξανά το αρχείο. Αν δεν βοηθήσει, ζητήστε από την εταιρεία φιλοξενίας να ελέγξει το .htaccess (ή τους κανόνες του nginx).',
          es: 'La respuesta «no encontrado» la da el propio servidor y no la tienda, así que probablemente faltan todas las páginas menos la de inicio. Ocurre cuando se pierden las reglas de las direcciones del archivo .htaccess, por ejemplo tras un traslado: abre Parámetros de la tienda › Tráfico y SEO y guarda una vez los ajustes de URL amigables, lo que vuelve a escribir el archivo. Si no ayuda, pide al alojamiento que revise .htaccess (o las reglas de nginx).',
        },
      },
      OpenCart: {
        detail: {
          en: 'The "not found" answer comes from the web server itself and not from the shop, so probably every page with an "SEO URL" is missing. This happens when the .htaccess file gets lost, for example after a move: OpenCart brings it as .htaccess.txt, and it works once it is renamed to .htaccess (on nginx the host adds the rules). Until then you can switch off System › Settings › Edit › Server › "Use SEO URLs", and the shop opens with plain addresses.',
          el: 'Την απάντηση «δεν βρέθηκε» τη δίνει ο ίδιος ο server και όχι το κατάστημα, οπότε πιθανότατα λείπουν όλες οι σελίδες με «SEO URL». Συμβαίνει όταν χαθεί το αρχείο .htaccess, π.χ. μετά από μεταφορά: το OpenCart το φέρνει ως .htaccess.txt και λειτουργεί αφού μετονομαστεί σε .htaccess (στο nginx τους κανόνες τους βάζει η εταιρεία φιλοξενίας). Μέχρι τότε μπορείτε να κλείσετε το System › Settings › Edit › Server › «Use SEO URLs», ώστε το κατάστημα να ανοίγει με απλές διευθύνσεις.',
          es: 'La respuesta «no encontrado» la da el propio servidor y no la tienda, así que probablemente faltan todas las páginas con «SEO URL». Ocurre cuando se pierde el archivo .htaccess, por ejemplo tras un traslado: OpenCart lo trae como .htaccess.txt y funciona al renombrarlo a .htaccess (en nginx las reglas las añade el alojamiento). Mientras tanto puedes desactivar System › Settings › Edit › Server › «Use SEO URLs», y la tienda se abrirá con direcciones simples.',
        },
      },
      Shopify: {
        detail: {
          en: 'The "not found" answer comes from the web server itself and not from the shop, and Shopify never answers like this. Probably the domain points to another server: look at Settings › Domains in Shopify, and at the DNS records of the domain.',
          el: 'Την απάντηση «δεν βρέθηκε» τη δίνει ο ίδιος ο server και όχι το κατάστημα, και το Shopify δεν απαντά ποτέ έτσι. Πιθανότατα το domain δείχνει σε άλλον server: δείτε Settings › Domains στο Shopify και τις εγγραφές DNS του domain.',
          es: 'La respuesta «no encontrado» la da el propio servidor y no la tienda, y Shopify nunca responde así. Probablemente el dominio apunta a otro servidor: mira Settings › Domains en Shopify y los registros DNS del dominio.',
        },
      },
    },
  },
  {
    id: 'not-found',
    severity: 'critical',
    test: has(/HTTP (?:404|410) on/),
    title: { en: 'A page is missing (HTTP 404)', el: 'Λείπει μια σελίδα (HTTP 404)', es: 'Falta una página (HTTP 404)' },
    detail: {
      en: 'The address in the message above does not exist any more. In WordPress, look in Pages › Trash and restore the page, or check whether its address was changed. If the page moved on purpose, write the new address in journeyguard.yml. If it is the cart or the checkout of a WooCommerce shop, also check WooCommerce › Settings › Advanced › Page setup.',
      el: 'Η διεύθυνση στο μήνυμα παραπάνω δεν υπάρχει πια. Στο WordPress, κοιτάξτε στις Σελίδες › Διεγραμμένα και επαναφέρετε τη σελίδα, ή ελέγξτε μήπως άλλαξε η διεύθυνσή της. Αν η σελίδα μεταφέρθηκε σκόπιμα, γράψτε τη νέα διεύθυνση στο journeyguard.yml. Αν πρόκειται για το καλάθι ή το ταμείο ενός καταστήματος WooCommerce, ελέγξτε και το WooCommerce › Ρυθμίσεις › Για προχωρημένους › Ρύθμιση σελίδας.',
      es: 'La dirección del mensaje de arriba ya no existe. En WordPress, mira en Páginas › Papelera y restaura la página, o comprueba si cambió su dirección. Si la página se movió a propósito, escribe la nueva dirección en journeyguard.yml. Si es el carrito o el pago de una tienda WooCommerce, revisa también WooCommerce › Ajustes › Avanzado › Configuración de páginas.',
    },
    platforms: {
      PrestaShop: {
        detail: {
          en: 'The address in the message above does not exist any more. Look in the back office whether the product or page was deleted or switched off, or whether its friendly URL was changed. For the cart and the checkout, look at Shop Parameters › Traffic & SEO, which has the addresses of these pages. If the page moved on purpose, write the new address in journeyguard.yml. When all pages but the homepage are missing, the friendly addresses have stopped working, usually because the file .htaccess was lost in an update or a move to another server: open Shop Parameters › Traffic & SEO and save the page, which writes the file again.',
          el: 'Η διεύθυνση στο μήνυμα παραπάνω δεν υπάρχει πια. Δείτε στο διαχειριστικό μήπως το προϊόν ή η σελίδα διαγράφηκε ή απενεργοποιήθηκε, ή μήπως άλλαξε το φιλικό URL. Για το καλάθι και το ταμείο, δείτε Παράμετροι Καταστήματος › Κίνηση & SEO, όπου βρίσκονται οι διευθύνσεις αυτών των σελίδων. Αν η σελίδα μεταφέρθηκε σκόπιμα, γράψτε τη νέα διεύθυνση στο journeyguard.yml. Όταν λείπουν όλες οι σελίδες εκτός από την αρχική, έχουν σταματήσει να λειτουργούν οι φιλικές διευθύνσεις, συνήθως επειδή χάθηκε το αρχείο .htaccess σε μια ενημέρωση ή σε μεταφορά σε άλλον server: ανοίξτε Παράμετροι Καταστήματος › Κίνηση & SEO και αποθηκεύστε τη σελίδα, ώστε να γραφτεί ξανά το αρχείο.',
          es: 'La dirección del mensaje de arriba ya no existe. Mira en el back office si el producto o la página se borró o se desactivó, o si cambió su URL amigable. Para el carrito y el proceso de compra, mira Parámetros de la tienda › Tráfico y SEO, donde están las direcciones de esas páginas. Si la página se movió a propósito, escribe la nueva dirección en journeyguard.yml. Si faltan todas las páginas menos la de inicio, las direcciones amigables han dejado de funcionar, normalmente porque el archivo .htaccess se perdió en una actualización o al cambiar de servidor: abre Parámetros de la tienda › Tráfico y SEO y guarda la página, que vuelve a escribir el archivo.',
        },
      },
      OpenCart: {
        detail: {
          en: 'The address in the message above does not exist any more. Look in the back office whether the product, category or page was deleted or switched off, or whether its address was changed (Design › SEO URL). If the page moved on purpose, write the new address in journeyguard.yml. When all pages but the homepage are missing, the "SEO URLs" have stopped working, usually because the file .htaccess was lost in an update or a move to another server: OpenCart ships it as .htaccess.txt, which has to be renamed.',
          el: 'Η διεύθυνση στο μήνυμα παραπάνω δεν υπάρχει πια. Δείτε στο διαχειριστικό μήπως το προϊόν, η κατηγορία ή η σελίδα διαγράφηκε ή απενεργοποιήθηκε, ή μήπως άλλαξε η διεύθυνσή της (Design › SEO URL). Αν η σελίδα μεταφέρθηκε σκόπιμα, γράψτε τη νέα διεύθυνση στο journeyguard.yml. Όταν λείπουν όλες οι σελίδες εκτός από την αρχική, έχουν σταματήσει να λειτουργούν τα «SEO URLs», συνήθως επειδή χάθηκε το αρχείο .htaccess σε μια ενημέρωση ή σε μεταφορά σε άλλον server: το OpenCart το δίνει ως .htaccess.txt και χρειάζεται μετονομασία.',
          es: 'La dirección del mensaje de arriba ya no existe. Mira en el panel de administración si el producto, la categoría o la página se borró o se desactivó, o si cambió su dirección (Design › SEO URL). Si la página se movió a propósito, escribe la nueva dirección en journeyguard.yml. Si faltan todas las páginas menos la de inicio, las «SEO URLs» han dejado de funcionar, normalmente porque el archivo .htaccess se perdió en una actualización o al cambiar de servidor: OpenCart lo incluye como .htaccess.txt, que hay que renombrar.',
        },
      },
      Shopify: {
        detail: {
          en: 'The address in the message above does not exist any more. Look in Shopify whether the product or page was deleted, is a draft, or is no longer available in the sales channel "Online Store". If the page moved on purpose, write the new address in journeyguard.yml.',
          el: 'Η διεύθυνση στο μήνυμα παραπάνω δεν υπάρχει πια. Δείτε στο Shopify μήπως το προϊόν ή η σελίδα διαγράφηκε, είναι πρόχειρο (draft) ή δεν είναι πια διαθέσιμο στο κανάλι πωλήσεων «Online Store». Αν η σελίδα μεταφέρθηκε σκόπιμα, γράψτε τη νέα διεύθυνση στο journeyguard.yml.',
          es: 'La dirección del mensaje de arriba ya no existe. Mira en Shopify si el producto o la página se borró, es un borrador o ya no está disponible en el canal de ventas «Online Store». Si la página se movió a propósito, escribe la nueva dirección en journeyguard.yml.',
        },
      },
    },
  },
  {
    id: 'rest-closed',
    severity: 'critical',
    test: has(/cannot reach the shop: its requests to the REST API/),
    title: { en: 'Customers cannot order: the REST API is closed to visitors', el: 'Οι πελάτες δεν μπορούν να παραγγείλουν: το REST API είναι κλειστό για τους επισκέπτες', es: 'Los clientes no pueden pedir: la API REST está cerrada a los visitantes' },
    detail: {
      en: 'The checkout form shows, but every order needs the REST API of the site (addresses under /wp-json/), and the site refuses it to visitors who are not logged in. Usually a security plugin does this ("disable the REST API", "only for logged-in users"). Switch that option off, or allow /wp-json/wc/store/ for everyone.',
      el: 'Η φόρμα του ταμείου εμφανίζεται, αλλά κάθε παραγγελία χρειάζεται το REST API της ιστοσελίδας (διευθύνσεις κάτω από /wp-json/), και η ιστοσελίδα το αρνείται σε όσους δεν είναι συνδεδεμένοι. Συνήθως το κάνει κάποιο plugin ασφαλείας («απενεργοποίηση REST API», «μόνο για συνδεδεμένους χρήστες»). Κλείστε αυτή την επιλογή ή επιτρέψτε το /wp-json/wc/store/ για όλους.',
      es: 'El formulario de compra se muestra, pero cada pedido necesita la API REST del sitio (direcciones bajo /wp-json/), y el sitio la niega a quien no ha iniciado sesión. Suele hacerlo un plugin de seguridad («desactivar la API REST», «solo para usuarios registrados»). Desactiva esa opción o permite /wp-json/wc/store/ para todos.',
    },
  },
  {
    id: 'no-delivery',
    severity: 'critical',
    test: has(/offers no delivery option to .* customers there cannot complete|offers no way of delivery/),
    title: { en: 'No delivery option for your customers', el: 'Κανένας τρόπος αποστολής για τους πελάτες σας', es: 'Ninguna opción de envío para tus clientes' },
    detail: {
      en: 'The checkout finds no way to deliver to the address set in "deliverTo", so an order cannot be completed. Check WooCommerce › Settings › Shipping: the shipping zone of that area must exist and have at least one method switched on.',
      el: 'Το ταμείο δεν βρίσκει τρόπο αποστολής για τη διεύθυνση που έχει οριστεί στο "deliverTo", οπότε η παραγγελία δεν ολοκληρώνεται. Ελέγξτε WooCommerce › Ρυθμίσεις › Αποστολή: πρέπει να υπάρχει ζώνη αποστολής για την περιοχή, με τουλάχιστον έναν ενεργό τρόπο.',
      es: 'El proceso de compra no encuentra forma de enviar a la dirección indicada en «deliverTo», así que no se puede completar un pedido. Revisa WooCommerce › Ajustes › Envío: debe existir una zona de envío para esa área con al menos un método activo.',
    },
    platforms: {
      PrestaShop: {
        title: { en: 'Customers cannot choose a delivery method', el: 'Οι πελάτες δεν μπορούν να επιλέξουν τρόπο αποστολής', es: 'Los clientes no pueden elegir una forma de envío' },
        detail: {
          en: 'No carrier serves the address of the test guest, so the checkout ends there. Check that a carrier is active and covers the zone, weight and price (Shipping › Carriers). If you do not deliver to that address on purpose, set another one with the "guest" option.',
          el: 'Καμία μεταφορική δεν εξυπηρετεί τη διεύθυνση του δοκιμαστικού πελάτη, οπότε η παραγγελία σταματά εκεί. Ελέγξτε ότι υπάρχει ενεργή μεταφορική που καλύπτει τη ζώνη, το βάρος και την τιμή (Αποστολή › Μεταφορείς). Αν σκόπιμα δεν στέλνετε σε αυτή τη διεύθυνση, ορίστε άλλη με την επιλογή «guest».',
          es: 'Ningún transportista atiende la dirección del invitado de prueba, así que la compra termina ahí. Comprueba que haya un transportista activo que cubra la zona, el peso y el precio (Transporte › Transportistas). Si no envías a esa dirección a propósito, indica otra con la opción «guest».',
        },
      },
      OpenCart: {
        title: { en: 'Customers cannot choose a delivery method', el: 'Οι πελάτες δεν μπορούν να επιλέξουν τρόπο αποστολής', es: 'Los clientes no pueden elegir una forma de envío' },
        detail: {
          en: 'No delivery method serves the address of the test guest, so the checkout ends there. Check that one is enabled and covers the geo zone and the weight (Extensions › Extensions › Shipping). If you do not deliver to that address on purpose, set another one with the "guest" option.',
          el: 'Κανένας τρόπος αποστολής δεν εξυπηρετεί τη διεύθυνση του δοκιμαστικού πελάτη, οπότε το ταμείο σταματά εκεί. Ελέγξτε ότι υπάρχει ένας ενεργός που καλύπτει τη γεωγραφική ζώνη (geo zone) και το βάρος (Extensions › Extensions › Shipping). Αν σκόπιμα δεν στέλνετε σε αυτή τη διεύθυνση, ορίστε άλλη με την επιλογή «guest».',
          es: 'Ningún método de envío cubre la dirección del invitado de prueba, así que el proceso de compra termina ahí. Comprueba que haya uno activo que cubra la zona geográfica (geo zone) y el peso (Extensions › Extensions › Shipping). Si no envías a esa dirección a propósito, indica otra con la opción «guest».',
        },
      },
    },
  },
  {
    id: 'delivery-unsure',
    severity: 'warning',
    test: has(/offers no delivery option to .* could not be completed there/),
    title: { en: 'The shop offers no delivery: please check now', el: 'Το κατάστημα δεν προσφέρει αποστολή: ελέγξτε το τώρα', es: 'La tienda no ofrece envío: compruébalo ahora' },
    detail: {
      en: 'For the address in the message above, the checkout offers neither delivery nor pickup, and then no order can be placed. If you deliver there, this is a fault that stops sales: check WooCommerce › Settings › Shipping, where the zone of your country needs at least one method switched on. If you deliver to certain areas only, nothing is wrong: set deliverTo to an address you do deliver to (e.g. deliverTo: "CY 3035"), and JourneyGuard will check delivery there and raise an alert when it disappears.',
      el: 'Για τη διεύθυνση στο μήνυμα παραπάνω, το ταμείο δεν προσφέρει ούτε αποστολή ούτε παραλαβή, και τότε δεν μπορεί να γίνει παραγγελία. Αν στέλνετε εκεί, πρόκειται για βλάβη που σταματά τις πωλήσεις: ελέγξτε WooCommerce › Ρυθμίσεις › Αποστολή, όπου η ζώνη της χώρας σας χρειάζεται τουλάχιστον έναν ενεργό τρόπο. Αν στέλνετε μόνο σε ορισμένες περιοχές, δεν υπάρχει πρόβλημα: ορίστε στο deliverTo μια διεύθυνση στην οποία στέλνετε (π.χ. deliverTo: "CY 3035"), και το JourneyGuard θα ελέγχει την αποστολή εκεί και θα ειδοποιεί όταν χαθεί.',
      es: 'Para la dirección del mensaje de arriba, el proceso de compra no ofrece ni envío ni recogida, y así no se puede hacer ningún pedido. Si envías allí, es un fallo que detiene las ventas: revisa WooCommerce › Ajustes › Envío, donde la zona de tu país necesita al menos un método activo. Si solo envías a ciertas zonas, no pasa nada: indica en deliverTo una dirección a la que sí envías (p. ej. deliverTo: "CY 3035"), y JourneyGuard comprobará el envío allí y avisará cuando desaparezca.',
    },
  },
  {
    id: 'checkout-page',
    severity: 'critical',
    test: has(/there is no checkout on that page/),
    title: { en: 'The checkout button leads to a page without a checkout', el: 'Το κουμπί για το ταμείο οδηγεί σε σελίδα χωρίς ταμείο', es: 'El botón de compra lleva a una página sin proceso de compra' },
    detail: {
      en: 'Customers cannot finish an order. Check WooCommerce › Settings › Advanced › Page setup: "Checkout page" must be your checkout page. If it is the right page, its content was removed: edit the page and add the Checkout block (or the shortcode [woocommerce_checkout]) again.',
      el: 'Οι πελάτες δεν μπορούν να ολοκληρώσουν παραγγελία. Ελέγξτε WooCommerce › Ρυθμίσεις › Για προχωρημένους › Ρύθμιση σελίδας: η «Σελίδα ταμείου» πρέπει να είναι η σελίδα του ταμείου σας. Αν είναι η σωστή σελίδα, χάθηκε το περιεχόμενό της: επεξεργαστείτε τη σελίδα και προσθέστε ξανά το μπλοκ «Ταμείο» (ή το shortcode [woocommerce_checkout]).',
      es: 'Los clientes no pueden terminar un pedido. Revisa WooCommerce › Ajustes › Avanzado › Configuración de páginas: «Página de finalizar compra» debe ser tu página de compra. Si es la página correcta, se borró su contenido: edítala y añade de nuevo el bloque Finalizar compra (o el shortcode [woocommerce_checkout]).',
    },
  },
  {
    id: 'checkout-script',
    severity: 'critical',
    test: has(/a script it needs did not load/),
    title: { en: 'The checkout stays empty: one of its files is missing', el: 'Το ταμείο μένει άδειο: λείπει ένα αρχείο του', es: 'La página de compra queda vacía: falta uno de sus archivos' },
    detail: {
      en: 'Customers see an empty checkout page, because the file named in the message above could not be loaded. Usually a plugin update stopped half-way or a cache still points to an old file. Clear the cache of the site and the CDN; if that does not help, install WooCommerce (or the plugin in the file\'s address) again in the same version.',
      el: 'Οι πελάτες βλέπουν άδεια σελίδα ταμείου, γιατί δεν φορτώθηκε το αρχείο που αναφέρει το μήνυμα παραπάνω. Συνήθως μια ενημέρωση plugin σταμάτησε στη μέση ή κάποιο cache δείχνει ακόμη σε παλιό αρχείο. Καθαρίστε το cache της ιστοσελίδας και του CDN· αν δεν βοηθήσει, εγκαταστήστε ξανά το WooCommerce (ή το plugin που φαίνεται στη διεύθυνση του αρχείου) στην ίδια έκδοση.',
      es: 'Los clientes ven una página de compra vacía, porque no se pudo cargar el archivo que nombra el mensaje de arriba. Normalmente una actualización de un plugin se quedó a medias o una caché sigue apuntando a un archivo antiguo. Vacía la caché del sitio y del CDN; si no ayuda, reinstala WooCommerce (o el plugin que aparece en la dirección del archivo) en la misma versión.',
    },
  },
  {
    id: 'order-locked',
    severity: 'critical',
    test: has(/The order button stays locked/),
    title: { en: 'Customers cannot press the order button', el: 'Οι πελάτες δεν μπορούν να πατήσουν το κουμπί της παραγγελίας', es: 'Los clientes no pueden pulsar el botón de pedido' },
    detail: {
      en: 'The checkout asks the shop for the total and the payment methods, and keeps the order button under a grey sheet until it gets a good answer. That answer does not come, so nobody can order. Usual causes: a plugin that crashes at that moment (delivery, payment or invoice plugins first), a firewall or security plugin that blocks "wc-ajax", or a checkout page kept in the page cache. Ask your developer or host to look at the PHP error log for the time of this check.',
      el: 'Το ταμείο ρωτά το κατάστημα για το σύνολο και τους τρόπους πληρωμής, και κρατά το κουμπί της παραγγελίας κλειδωμένο μέχρι να πάρει σωστή απάντηση. Η απάντηση δεν έρχεται, οπότε κανείς δεν μπορεί να παραγγείλει. Συνηθισμένες αιτίες: ένα plugin που κρασάρει εκείνη τη στιγμή (πρώτα δείτε τα plugins αποστολής, πληρωμής και τιμολόγησης), ένα firewall ή plugin ασφαλείας που μπλοκάρει το «wc-ajax», ή μια σελίδα ταμείου αποθηκευμένη στο page cache. Ζητήστε από τον προγραμματιστή ή την εταιρεία φιλοξενίας να δει το αρχείο σφαλμάτων PHP για την ώρα αυτού του ελέγχου.',
      es: 'La página de pago pide a la tienda el total y los métodos de pago, y mantiene bloqueado el botón de pedido hasta recibir una respuesta correcta. Esa respuesta no llega, así que nadie puede hacer un pedido. Causas habituales: un plugin que falla en ese momento (primero los de envío, pago o facturación), un cortafuegos o plugin de seguridad que bloquea «wc-ajax», o una página de pago guardada en la caché. Pide a tu desarrollador o a tu alojamiento que mire el registro de errores de PHP a la hora de esta comprobación.',
    },
  },
  {
    id: 'cart-storage',
    severity: 'critical',
    test: has(/the shop does not keep the cart/),
    title: { en: 'The shop cannot keep carts', el: 'Το κατάστημα δεν μπορεί να κρατήσει τα καλάθια', es: 'La tienda no puede guardar los carritos' },
    detail: {
      en: 'The button works and the shop confirms the product, but a moment later the cart is empty: the place where WooCommerce stores carts does not work. Ask your developer or hosting company to check the database (the table that ends in "woocommerce_sessions", free disk space) and an object cache such as Redis. WooCommerce › Status shows missing tables, and its tool "Verify base database tables" creates them again.',
      el: 'Το κουμπί λειτουργεί και το κατάστημα επιβεβαιώνει το προϊόν, αλλά αμέσως μετά το καλάθι είναι άδειο: δεν λειτουργεί ο χώρος όπου το WooCommerce αποθηκεύει τα καλάθια. Ζητήστε από τον τεχνικό ή την εταιρεία φιλοξενίας να ελέγξει τη βάση δεδομένων (τον πίνακα που τελειώνει σε «woocommerce_sessions», τον ελεύθερο χώρο στον δίσκο) και το object cache, π.χ. Redis. Το WooCommerce › Κατάσταση δείχνει πίνακες που λείπουν, και το εργαλείο του για επαλήθευση των πινάκων της βάσης τους δημιουργεί ξανά.',
      es: 'El botón funciona y la tienda confirma el producto, pero un momento después el carrito está vacío: no funciona el lugar donde WooCommerce guarda los carritos. Pide a tu desarrollador o al alojamiento que revise la base de datos (la tabla que termina en «woocommerce_sessions», el espacio libre en disco) y la caché de objetos, como Redis. WooCommerce › Estado muestra las tablas que faltan, y su herramienta para verificar las tablas de la base de datos las crea de nuevo.',
    },
  },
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
    test: has(/ERR_CONNECTION_REFUSED|ERR_CONNECTION_TIMED_OUT|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|ECONNREFUSED|Page did not load within/),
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
    test: has(/WordPress critical error|PHP fatal error|PHP warnings instead of the page|critical error on (this|your) website|κρίσιμο σφάλμα|^\s*(fatal|parse) error:/im),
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
    id: 'database-query',
    severity: 'critical',
    test: has(/Database query error/),
    title: { en: 'The database refuses what the site asks', el: 'Η βάση δεδομένων αρνείται όσα της ζητά η ιστοσελίδα', es: 'La base de datos rechaza lo que pide el sitio' },
    detail: {
      en: 'The site reaches its database, but one of its queries fails on every page, so customers see a PHP warning and nothing else. Usually a table is missing or damaged, or the space of your hosting plan is used up and the host only lets the database be read. Ask your hosting provider, or repair the tables (e.g. in phpMyAdmin).',
      el: 'Η ιστοσελίδα συνδέεται με τη βάση δεδομένων, αλλά κάποιο ερώτημά της αποτυγχάνει σε κάθε σελίδα, οπότε οι πελάτες βλέπουν μόνο μια προειδοποίηση της PHP. Συνήθως λείπει ή έχει χαλάσει κάποιος πίνακας, ή έχει γεμίσει ο χώρος του πακέτου φιλοξενίας και ο πάροχος επιτρέπει μόνο την ανάγνωση της βάσης. Ρωτήστε την εταιρεία φιλοξενίας ή επιδιορθώστε τους πίνακες (π.χ. από το phpMyAdmin).',
      es: 'El sitio llega a su base de datos, pero una de sus consultas falla en cada página, así que los clientes solo ven una advertencia de PHP. Lo habitual es que falte una tabla o esté dañada, o que se haya agotado el espacio de tu plan de alojamiento y el proveedor solo permita leer la base de datos. Pregunta a tu proveedor de alojamiento o repara las tablas (por ejemplo, en phpMyAdmin).',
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
    test: (run, h) => /HTTP 5\d\d|Server gateway error|Internal server error|with its error page|^The page is empty \(|The page shows nothing but|^The page opens without its content/m.test(h) || (run.evidence?.httpStatus ?? 0) >= 500,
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
    title: { en: 'Customers lose their cart', el: 'Οι πελάτες χάνουν το καλάθι τους', es: 'Los clientes pierden el carrito' },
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
          en: 'A guest with the test address gets no payment method. Check in the back office (Extensions › Extensions › Payments) that one is enabled, and its limits: the geo zone, the minimum total and the currency. An expired API key of the payment provider does the same.',
          el: 'Ένας επισκέπτης με τη δοκιμαστική διεύθυνση δεν βλέπει κανέναν τρόπο πληρωμής. Ελέγξτε στο διαχειριστικό (Extensions › Extensions › Payments) ότι υπάρχει ένας ενεργός, και τους περιορισμούς του: γεωγραφική ζώνη (geo zone), ελάχιστο ποσό και νόμισμα. Το ίδιο συμβαίνει όταν λήξει το API key του παρόχου πληρωμών.',
          es: 'Un invitado con la dirección de prueba no recibe ningún método de pago. Comprueba en el panel de administración (Extensions › Extensions › Payments) que haya uno activo, y sus límites: la zona geográfica (geo zone), el importe mínimo y la moneda. Una clave API caducada del proveedor de pagos tiene el mismo efecto.',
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
    id: 'cart-refused',
    severity: 'warning',
    test: has(/does not accept this cart at checkout/),
    title: { en: 'The checkout turns the cart away: please check why', el: 'Το ταμείο δεν δέχεται το καλάθι: ελέγξτε γιατί', es: 'El proceso de compra rechaza el carrito: comprueba por qué' },
    detail: {
      en: 'The message above is in the shop\'s own words, and only you can tell what it means. If it speaks of a problem (a service that does not answer, something to try again later), customers cannot buy: look at it now. If it is a rule of yours, for example a minimum order, all is well: JourneyGuard puts one piece of one product in the cart. Then set productUrl to a product that can be bought on its own (for a minimum order, a more expensive one), and the checkout and the payment methods are checked again.',
      el: 'Το μήνυμα παραπάνω είναι με τα λόγια του καταστήματος και μόνο εσείς ξέρετε τι σημαίνει. Αν μιλά για πρόβλημα (μια υπηρεσία που δεν απαντά, κάτι που πρέπει να δοκιμαστεί ξανά αργότερα), οι πελάτες δεν μπορούν να αγοράσουν: δείτε το τώρα. Αν είναι δικός σας κανόνας, π.χ. ελάχιστη παραγγελία, όλα είναι εντάξει: το JourneyGuard βάζει στο καλάθι ένα τεμάχιο από ένα προϊόν. Τότε ορίστε στο productUrl ένα προϊόν που αγοράζεται μόνο του (για ελάχιστη παραγγελία, ένα ακριβότερο) και θα ελέγχονται ξανά το ταμείο και οι τρόποι πληρωμής.',
      es: 'El mensaje de arriba son las palabras de la propia tienda, y solo tú sabes qué significa. Si habla de un problema (un servicio que no responde, algo que hay que intentar más tarde), los clientes no pueden comprar: míralo ahora. Si es una regla tuya, por ejemplo un pedido mínimo, todo está bien: JourneyGuard pone en el carrito una unidad de un producto. Entonces indica en productUrl un producto que se pueda comprar solo (para un pedido mínimo, uno más caro) y se volverán a comprobar el proceso de compra y los métodos de pago.',
    },
  },
  {
    id: 'catalogue',
    severity: 'info',
    test: has(/does not sell them to visitors/),
    title: { en: 'Visitors cannot buy here without an account', el: 'Οι επισκέπτες δεν μπορούν να αγοράσουν χωρίς λογαριασμό', es: 'Los visitantes no pueden comprar aquí sin una cuenta' },
    detail: {
      en: 'The products are there, but the shop does not let visitors buy them. For a wholesale shop or a catalogue this is normal, and JourneyGuard then checks the website and the products only: make a test purchase by hand from time to time. If everyone should be able to buy, a catalogue or "prices after login" plugin is switched on by mistake: check it now.',
      el: 'Τα προϊόντα υπάρχουν, αλλά το κατάστημα δεν αφήνει τους επισκέπτες να τα αγοράσουν. Για κατάστημα χονδρικής ή κατάλογο αυτό είναι φυσιολογικό, και το JourneyGuard ελέγχει τότε μόνο την ιστοσελίδα και τα προϊόντα: κάντε κατά διαστήματα μια δοκιμαστική αγορά με το χέρι. Αν πρέπει να μπορούν να αγοράζουν όλοι, έχει ενεργοποιηθεί κατά λάθος plugin καταλόγου ή «τιμές μετά τη σύνδεση»: ελέγξτε το τώρα.',
      es: 'Los productos están ahí, pero la tienda no deja que los visitantes los compren. En una tienda mayorista o un catálogo es normal, y entonces JourneyGuard solo comprueba el sitio y los productos: haz una compra de prueba manualmente de vez en cuando. Si todos deberían poder comprar, hay un plugin de catálogo o de «precios tras iniciar sesión» activado por error: compruébalo ahora.',
    },
  },
  {
    id: 'button-missing',
    severity: 'warning',
    test: has(/shows its price but no add-to-cart button/),
    title: { en: 'The add-to-cart button is not there: please check now', el: 'Δεν υπάρχει κουμπί «Προσθήκη στο καλάθι»: ελέγξτε το τώρα', es: 'No está el botón de añadir al carrito: compruébalo ahora' },
    detail: {
      en: 'Open the product in a private window. If you sell to everyone, the button is missing and nobody can buy: undo the last change to the theme or the plugins. If customers here need an account to buy, nothing is wrong, and JourneyGuard checks the website and the products only: make a test purchase by hand from time to time.',
      el: 'Ανοίξτε το προϊόν σε ιδιωτικό παράθυρο. Αν πουλάτε σε όλους, το κουμπί λείπει και κανείς δεν μπορεί να αγοράσει: αναιρέστε την τελευταία αλλαγή στο θέμα ή στα plugins. Αν οι πελάτες σας χρειάζονται λογαριασμό για να αγοράσουν, δεν υπάρχει πρόβλημα, και το JourneyGuard ελέγχει μόνο την ιστοσελίδα και τα προϊόντα: κάντε κατά διαστήματα μια δοκιμαστική αγορά με το χέρι.',
      es: 'Abre el producto en una ventana privada. Si vendes a todo el mundo, falta el botón y nadie puede comprar: deshaz el último cambio en el tema o los plugins. Si tus clientes necesitan una cuenta para comprar, no pasa nada, y JourneyGuard solo comprueba el sitio y los productos: haz una compra de prueba manualmente de vez en cuando.',
    },
  },
  {
    id: 'payment-hidden',
    severity: 'warning',
    test: has(/payment methods are on the checkout page, but a visitor does not see them/),
    title: { en: 'The payment methods are hidden: please check now', el: 'Οι τρόποι πληρωμής είναι κρυμμένοι: ελέγξτε το τώρα', es: 'Los métodos de pago están ocultos: compruébalo ahora' },
    detail: {
      en: 'Put a product in the cart and go through the checkout up to the payment. If the payment methods appear after you fill in the form or press "next", nothing is wrong: JourneyGuard does not know this kind of checkout yet, so please report it. If they never appear, nobody can pay: undo the last change to the theme or to the checkout plugin.',
      el: 'Βάλτε ένα προϊόν στο καλάθι και προχωρήστε στο ταμείο μέχρι την πληρωμή. Αν οι τρόποι πληρωμής εμφανίζονται αφού συμπληρώσετε τη φόρμα ή πατήσετε «Επόμενο», δεν υπάρχει πρόβλημα: το JourneyGuard δεν γνωρίζει ακόμη αυτό το είδος ταμείου, οπότε αναφέρετέ το. Αν δεν εμφανίζονται ποτέ, κανείς δεν μπορεί να πληρώσει: αναιρέστε την τελευταία αλλαγή στο θέμα ή στο plugin του ταμείου.',
      es: 'Pon un producto en el carrito y avanza en el proceso de compra hasta el pago. Si los métodos de pago aparecen al rellenar el formulario o pulsar «siguiente», no pasa nada: JourneyGuard aún no conoce este tipo de proceso de compra, así que infórmanos. Si no aparecen nunca, nadie puede pagar: deshaz el último cambio en el tema o en el plugin de pago.',
    },
  },
  {
    id: 'order-button-missing',
    severity: 'critical',
    test: has(/no button to place the order, so nobody can order/),
    title: { en: 'Nobody can place an order', el: 'Κανείς δεν μπορεί να ολοκληρώσει παραγγελία', es: 'Nadie puede realizar un pedido' },
    detail: {
      en: 'The checkout opens and shows the payment methods, but the button that places the order is not there, or customers cannot see it. Usually a change to the theme, to its CSS or to a checkout plugin removes or hides it. Put a product in the cart, open the checkout in a private window and look below the payment methods. Then undo the last change to the theme or the plugins.',
      el: 'Το ταμείο ανοίγει και δείχνει τους τρόπους πληρωμής, αλλά το κουμπί που ολοκληρώνει την παραγγελία λείπει ή οι πελάτες δεν το βλέπουν. Συνήθως το αφαιρεί ή το κρύβει μια αλλαγή στο θέμα, στο CSS του ή σε κάποιο plugin του ταμείου. Βάλτε ένα προϊόν στο καλάθι, ανοίξτε το ταμείο σε παράθυρο ανώνυμης περιήγησης και κοιτάξτε κάτω από τους τρόπους πληρωμής. Μετά αναιρέστε την τελευταία αλλαγή στο θέμα ή στα plugins.',
      es: 'El proceso de compra se abre y muestra los métodos de pago, pero el botón que realiza el pedido no está, o los clientes no lo ven. Lo habitual es que lo quite o lo oculte un cambio en el tema, en su CSS o en un plugin del proceso de compra. Pon un producto en el carrito, abre el proceso de compra en una ventana privada y mira debajo de los métodos de pago. Después deshaz el último cambio en el tema o los plugins.',
    },
  },
  {
    id: 'order-button-hidden',
    severity: 'warning',
    test: has(/button that sends the order is hidden, and something else stands in its place/),
    title: { en: 'The order button is hidden: please check now', el: 'Το κουμπί ολοκλήρωσης της παραγγελίας είναι κρυμμένο: ελέγξτε το τώρα', es: 'El botón de realizar el pedido está oculto: compruébalo ahora' },
    detail: {
      en: 'Put a product in the cart, open the checkout and look below the payment methods. If there is a button to order or to pay, for example one that belongs to the payment method, nothing is wrong: JourneyGuard does not recognise it, so please report it. If there is none, nobody can order: undo the last change to the theme or the plugins.',
      el: 'Βάλτε ένα προϊόν στο καλάθι, ανοίξτε το ταμείο και κοιτάξτε κάτω από τους τρόπους πληρωμής. Αν υπάρχει κουμπί για παραγγελία ή πληρωμή, π.χ. ένα που ανήκει στον τρόπο πληρωμής, δεν υπάρχει πρόβλημα: το JourneyGuard δεν το αναγνωρίζει, οπότε αναφέρετέ το. Αν δεν υπάρχει κανένα, κανείς δεν μπορεί να παραγγείλει: αναιρέστε την τελευταία αλλαγή στο θέμα ή στα plugins.',
      es: 'Pon un producto en el carrito, abre el proceso de compra y mira debajo de los métodos de pago. Si hay un botón para pedir o pagar, por ejemplo uno propio del método de pago, no pasa nada: JourneyGuard no lo reconoce, así que infórmanos. Si no hay ninguno, nadie puede hacer pedidos: deshaz el último cambio en el tema o los plugins.',
    },
  },
  {
    id: 'order-button-step',
    severity: 'warning',
    test: has(/button that sends the order is hidden by itself in a step/),
    title: { en: 'The order button may stay hidden: please check now', el: 'Το κουμπί ολοκλήρωσης της παραγγελίας ίσως μένει κρυμμένο: ελέγξτε το τώρα', es: 'Puede que el botón de realizar el pedido siga oculto: compruébalo ahora' },
    detail: {
      en: 'Put a product in the cart and go through the steps of the checkout up to the last one. If the button to order appears there, nothing is wrong. If it does not, nobody can order: undo the last change to the theme or the plugins.',
      el: 'Βάλτε ένα προϊόν στο καλάθι και προχωρήστε στα βήματα του ταμείου μέχρι το τελευταίο. Αν εκεί εμφανίζεται το κουμπί της παραγγελίας, δεν υπάρχει πρόβλημα. Αν δεν εμφανίζεται, κανείς δεν μπορεί να παραγγείλει: αναιρέστε την τελευταία αλλαγή στο θέμα ή στα plugins.',
      es: 'Pon un producto en el carrito y avanza por los pasos del proceso de compra hasta el último. Si ahí aparece el botón para hacer el pedido, no pasa nada. Si no aparece, nadie puede hacer pedidos: deshaz el último cambio en el tema o los plugins.',
    },
  },
  {
    id: 'order-steps',
    severity: 'warning',
    test: has(/checkout comes in several steps, and a script of the page did not load/),
    title: { en: 'The "next" button of the checkout may not work: please check now', el: 'Το κουμπί «Επόμενο» στο ταμείο ίσως δεν λειτουργεί: ελέγξτε το τώρα', es: 'Puede que el botón «siguiente» del proceso de compra no funcione: compruébalo ahora' },
    detail: {
      en: 'A file that the checkout page asks for is missing (it is named in the message above), often after an update that stopped halfway. Put a product in the cart, open the checkout and press "next". If nothing happens, nobody can buy: clear the cache of the site, and if that does not help, install the plugin in the file\'s address again. If you get as far as the payment, that file belongs to something else on the page.',
      el: 'Λείπει ένα αρχείο που ζητά η σελίδα του ταμείου (φαίνεται στο μήνυμα παραπάνω), συχνά μετά από ενημέρωση που έμεινε στη μέση. Βάλτε ένα προϊόν στο καλάθι, ανοίξτε το ταμείο και πατήστε «Επόμενο». Αν δεν γίνει τίποτα, κανείς δεν μπορεί να αγοράσει: καθαρίστε το cache της ιστοσελίδας και, αν δεν βοηθήσει, εγκαταστήστε ξανά το plugin που φαίνεται στη διεύθυνση του αρχείου. Αν φτάσετε μέχρι την πληρωμή, το αρχείο ανήκει σε κάτι άλλο στη σελίδα.',
      es: 'Falta un archivo que pide la página del proceso de compra (aparece en el mensaje de arriba), a menudo tras una actualización que quedó a medias. Pon un producto en el carrito, abre el proceso de compra y pulsa «siguiente». Si no ocurre nada, nadie puede comprar: vacía la caché del sitio y, si no basta, reinstala el plugin que aparece en la dirección del archivo. Si llegas hasta el pago, ese archivo pertenece a otra cosa de la página.',
    },
  },
  {
    id: 'payment-address',
    severity: 'warning',
    test: has(/offers no payment method while the customer has given no address|offers no payment method to a customer in/),
    title: { en: 'Payment methods depend on the address: please check yours', el: 'Οι τρόποι πληρωμής εξαρτώνται από τη διεύθυνση: ελέγξτε τη δική σας', es: 'Los métodos de pago dependen de la dirección: comprueba la tuya' },
    detail: {
      en: 'Put a product in the cart and fill in the checkout with an address you deliver to. If payment methods appear, nothing is wrong. If none appear, nobody there can pay: look at WooCommerce › Settings › Payments, and at the countries and delivery methods each payment method is limited to. To have this checked on every run, set the default customer location in WooCommerce › Settings › General to the address of the shop.',
      el: 'Βάλτε ένα προϊόν στο καλάθι και συμπληρώστε το ταμείο με μια διεύθυνση στην οποία στέλνετε. Αν εμφανιστούν τρόποι πληρωμής, δεν υπάρχει πρόβλημα. Αν δεν εμφανιστεί κανένας, οι πελάτες εκεί δεν μπορούν να πληρώσουν: δείτε στο WooCommerce › Ρυθμίσεις › Πληρωμές και σε ποιες χώρες και τρόπους αποστολής περιορίζεται κάθε τρόπος πληρωμής. Για να ελέγχεται σε κάθε έλεγχο, βάλτε τη διεύθυνση του καταστήματος στην «Προκαθορισμένη τοποθεσία πελάτη» (WooCommerce › Ρυθμίσεις › Γενικά).',
      es: 'Pon un producto en el carrito y rellena el proceso de compra con una dirección a la que envías. Si aparecen métodos de pago, no pasa nada. Si no aparece ninguno, los clientes de allí no pueden pagar: mira WooCommerce › Ajustes › Pagos y a qué países y métodos de envío está limitado cada método de pago. Para que se compruebe siempre, pon la dirección de la tienda como ubicación del cliente por defecto en WooCommerce › Ajustes › General.',
    },
  },
  {
    id: 'product-input',
    severity: 'info',
    test: has(/asks the customer to fill in a field before/),
    title: { en: 'The product needs something only a customer can fill in', el: 'Το προϊόν ζητά κάτι που μόνο ο πελάτης μπορεί να συμπληρώσει', es: 'El producto pide algo que solo el cliente puede rellenar' },
    detail: {
      en: 'Most likely this is not a fault. The products JourneyGuard tried have a field of their own (a name for the label, an extra to choose). Set productUrl to a product that goes into the cart without one, so that the cart, the checkout and the payment methods are checked.',
      el: 'Πιθανότατα δεν είναι βλάβη. Τα προϊόντα που δοκίμασε το JourneyGuard έχουν δικό τους πεδίο (ένα όνομα για την ετικέτα, μια επιλογή). Ορίστε στο productUrl ένα προϊόν που μπαίνει στο καλάθι χωρίς τέτοιο πεδίο, ώστε να ελέγχονται το καλάθι, το ταμείο και οι τρόποι πληρωμής.',
      es: 'Lo más probable es que no sea un fallo. Los productos que probó JourneyGuard tienen un campo propio (un nombre para la etiqueta, un extra que elegir). Indica en productUrl un producto que se añada al carrito sin ese campo, para que se comprueben el carrito, el proceso de compra y los métodos de pago.',
    },
  },
  {
    id: 'missing-files',
    severity: 'warning',
    test: has(/script\/style file\(s\) failed to load/),
    title: { en: 'The page has lost some of its styles or scripts', el: 'Η σελίδα έχει χάσει μέρος από τα στυλ ή τα scripts της', es: 'La página ha perdido algunos de sus estilos o scripts' },
    detail: {
      en: 'Files that give the page its look and its buttons could not be loaded, so parts of it may look wrong or not react. Clear the cache of the site and the CDN, and open the page in a private window. If it still looks wrong, install the plugin, module or theme named in the file\'s address again.',
      el: 'Δεν φορτώθηκαν αρχεία που δίνουν στη σελίδα την εμφάνιση και τα κουμπιά της, οπότε κάποια σημεία μπορεί να φαίνονται λάθος ή να μην αντιδρούν. Καθαρίστε το cache της ιστοσελίδας και του CDN και ανοίξτε τη σελίδα σε ιδιωτικό παράθυρο. Αν εξακολουθεί να φαίνεται λάθος, εγκαταστήστε ξανά το plugin, το πρόσθετο ή το θέμα που φαίνεται στη διεύθυνση του αρχείου.',
      es: 'No se pudieron cargar archivos que dan a la página su aspecto y sus botones, así que algunas partes pueden verse mal o no reaccionar. Vacía la caché del sitio y del CDN y abre la página en una ventana privada. Si sigue viéndose mal, reinstala el plugin, el módulo o el tema que aparece en la dirección del archivo.',
    },
  },
  {
    id: 'delivery-option',
    severity: 'info',
    test: has(/option deliverTo \(/),
    title: { en: 'The option "deliverTo" needs a correction', el: 'Η επιλογή "deliverTo" χρειάζεται διόρθωση', es: 'La opción «deliverTo» necesita una corrección' },
    detail: {
      en: 'The shop is not at fault. Write the country code and a postcode you deliver to, e.g. deliverTo: "CY 1065", and add the region where WooCommerce uses one, e.g. "ES:M 28013". Or remove the option.',
      el: 'Δεν φταίει το κατάστημα. Γράψτε τον κωδικό της χώρας και έναν ταχυδρομικό κώδικα στον οποίο στέλνετε, π.χ. deliverTo: "CY 1065", και προσθέστε την περιφέρεια όπου τη χρησιμοποιεί το WooCommerce, π.χ. "ES:M 28013". Ή αφαιρέστε την επιλογή.',
      es: 'La tienda no tiene la culpa. Escribe el código del país y un código postal al que envíes, p. ej. deliverTo: "CY 1065", y añade la provincia donde WooCommerce la usa, p. ej. "ES:M 28013". O elimina la opción.',
    },
  },
  {
    id: 'overlay',
    severity: 'warning',
    test: has(/covers the .* so it could not be clicked/),
    title: { en: 'A banner or pop-up is in the way', el: 'Ένα banner ή pop-up εμποδίζει τον έλεγχο', es: 'Un banner o una ventana emergente bloquea el paso' },
    detail: {
      en: 'JourneyGuard closes common cookie banners and pop-ups (always choosing "necessary only"), but this one stayed on top of the page. Open the page on a phone now: if customers cannot close it either, they cannot buy or write to you. If they can, report it as a false alarm so it can be recognised, or add a click step that closes it.',
      el: 'Το JourneyGuard κλείνει τα συνηθισμένα cookie banners και pop-ups (πάντα με «Μόνο τα απαραίτητα»), αλλά αυτό έμεινε πάνω από τη σελίδα. Ανοίξτε τώρα τη σελίδα από κινητό: αν δεν μπορούν να το κλείσουν ούτε οι πελάτες, δεν μπορούν να αγοράσουν ή να σας γράψουν. Αν μπορούν, αναφέρετέ το ως ψευδή συναγερμό ώστε να αναγνωρίζεται, ή προσθέστε ένα βήμα click που το κλείνει.',
      es: 'JourneyGuard cierra los banners de cookies y ventanas emergentes habituales (siempre eligiendo «solo lo necesario»), pero este se quedó sobre la página. Abre la página ahora desde un móvil: si los clientes tampoco pueden cerrarlo, no pueden comprar ni escribirte. Si pueden, repórtalo como una falsa alarma para reconocerlo, o añade un paso de clic que lo cierre.',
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
    test: has(/No product is (in stock|available)|no published products|set in productUrl is sold out|on the shop page are sold out/),
    title: { en: 'No product can be bought', el: 'Κανένα προϊόν δεν μπορεί να αγοραστεί', es: 'No se puede comprar ningún producto' },
    detail: {
      en: 'Every product looks out of stock or unavailable. If that is unexpected, check the stock sync, and whether the products still have a price: an import can empty either. Otherwise set "productUrl" for the monitor.',
      el: 'Όλα τα προϊόντα φαίνονται εξαντλημένα ή μη διαθέσιμα. Αν δεν είναι αναμενόμενο, ελέγξτε τον συγχρονισμό αποθήκης και αν τα προϊόντα έχουν ακόμη τιμή: μια εισαγωγή αρχείου μπορεί να αδειάσει και τα δύο. Αλλιώς ορίστε "productUrl" για τον έλεγχο.',
      es: 'Todos los productos parecen agotados o no disponibles. Si no es lo esperado, revisa la sincronización del inventario y si los productos conservan su precio: una importación puede vaciar ambos. Si no, define «productUrl» para el monitor.',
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
    id: 'no-products',
    severity: 'warning',
    test: has(/No list of this shop shows a product/),
    title: { en: 'The lists of the shop are empty', el: 'Οι λίστες του καταστήματος είναι άδειες', es: 'Las listas de la tienda están vacías' },
    detail: {
      en: 'The shop itself says in every list JourneyGuard opened that there is nothing in it. If your products should be there, an import or a stock sync has probably switched them off, or taken them out of their categories, all at once: look at the product list in the back office and at the last import. If the shop sells in another way, for example from a page of your own, set productUrl to a product customers buy there.',
      el: 'Το ίδιο το κατάστημα γράφει σε κάθε λίστα που άνοιξε το JourneyGuard ότι δεν υπάρχει τίποτα μέσα. Αν τα προϊόντα σας έπρεπε να είναι εκεί, πιθανότατα μια εισαγωγή ή ένας συγχρονισμός αποθέματος τα απενεργοποίησε ή τα έβγαλε από τις κατηγορίες τους όλα μαζί: δείτε τη λίστα προϊόντων στη διαχείριση και την τελευταία εισαγωγή. Αν το κατάστημα πουλά με άλλον τρόπο, για παράδειγμα από δική σας σελίδα, ορίστε στο productUrl ένα προϊόν που αγοράζουν εκεί οι πελάτες.',
      es: 'La propia tienda dice en cada lista que abrió JourneyGuard que no hay nada en ella. Si tus productos deberían estar ahí, lo más probable es que una importación o una sincronización de existencias los haya desactivado o sacado de sus categorías todos a la vez: revisa la lista de productos en la administración y la última importación. Si la tienda vende de otra forma, por ejemplo desde una página tuya, pon en productUrl un producto que los clientes compren ahí.',
    },
  },
  {
    id: 'home-instead',
    severity: 'critical',
    test: has(/^The homepage opens in place of /m),
    title: { en: 'The pages of the shop lead to the homepage', el: 'Οι σελίδες του καταστήματος οδηγούν στην αρχική', es: 'Las páginas de la tienda llevan a la página de inicio' },
    detail: {
      en: 'Customers who click a category see the homepage again. Usually the friendly addresses have stopped working (the file .htaccess was lost) and a rule sends unknown addresses to the homepage, or a cache keeps one page for all addresses. Look at redirect rules, at .htaccess and at the cache.',
      el: 'Οι πελάτες που ανοίγουν μια κατηγορία βλέπουν ξανά την αρχική σελίδα. Συνήθως έχουν σταματήσει να λειτουργούν οι φιλικές διευθύνσεις (χάθηκε το αρχείο .htaccess) και ένας κανόνας στέλνει τις άγνωστες διευθύνσεις στην αρχική, ή μια cache κρατά την ίδια σελίδα για όλες. Δείτε τους κανόνες ανακατεύθυνσης, το .htaccess και την cache.',
      es: 'Los clientes que abren una categoría vuelven a ver la página de inicio. Lo habitual es que las direcciones amigables hayan dejado de funcionar (se perdió el archivo .htaccess) y una regla envíe las direcciones desconocidas al inicio, o que una caché guarde la misma página para todas. Revisa las reglas de redirección, el .htaccess y la caché.',
    },
  },
  {
    id: 'old-address',
    severity: 'critical',
    test: has(/^The shop's own address .* does not open/m),
    title: { en: 'The shop still uses an address that does not exist', el: 'Το κατάστημα χρησιμοποιεί ακόμη μια διεύθυνση που δεν υπάρχει', es: 'La tienda sigue usando una dirección que no existe' },
    detail: {
      en: 'Every link and button of the shop leads to that address, so customers cannot get past the homepage. This happens after a move to another domain: open config.php and admin/config.php in the folder of the shop and put the new address into HTTP_SERVER and HTTPS_SERVER. If the address is right, check that its domain has not expired.',
      el: 'Κάθε σύνδεσμος και κουμπί του καταστήματος οδηγεί σε αυτή τη διεύθυνση, οπότε οι πελάτες δεν προχωρούν πέρα από την αρχική σελίδα. Συμβαίνει μετά από μεταφορά σε άλλο domain: ανοίξτε τα config.php και admin/config.php στον φάκελο του καταστήματος και βάλτε τη νέα διεύθυνση στα HTTP_SERVER και HTTPS_SERVER. Αν η διεύθυνση είναι σωστή, ελέγξτε ότι δεν έχει λήξει το domain της.',
      es: 'Todos los enlaces y botones de la tienda llevan a esa dirección, así que los clientes no pasan de la página de inicio. Ocurre al cambiar de dominio: abre config.php y admin/config.php en la carpeta de la tienda y pon la dirección nueva en HTTP_SERVER y HTTPS_SERVER. Si la dirección es correcta, comprueba que su dominio no haya caducado.',
    },
  },
  {
    id: 'password',
    severity: 'critical',
    test: has(/password-protected/),
    title: { en: 'A page asks visitors for a password', el: 'Μια σελίδα ζητά κωδικό από τους επισκέπτες', es: 'Una página pide una contraseña a los visitantes' },
    detail: {
      en: 'Visitors see a password form in place of the page. In WordPress, open Pages, edit that page and change its visibility from "Password protected" to public. If the shop runs on Shopify, remove the storefront password (Online Store › Preferences).',
      el: 'Οι επισκέπτες βλέπουν μια φόρμα για κωδικό στη θέση της σελίδας. Στο WordPress ανοίξτε τις Σελίδες, επεξεργαστείτε αυτή τη σελίδα και αλλάξτε την ορατότητά της από «προστατευμένη με κωδικό» σε δημόσια. Αν το κατάστημα είναι στο Shopify, αφαιρέστε τον κωδικό του καταστήματος (Online Store › Preferences).',
      es: 'Los visitantes ven un formulario de contraseña en lugar de la página. En WordPress, abre Páginas, edita esa página y cambia su visibilidad de «Protegida con contraseña» a pública. Si la tienda está en Shopify, elimina la contraseña de escaparate (Online Store › Preferences).',
    },
    platforms: {
      Shopify: {
        title: { en: 'The store is closed to the public', el: 'Το κατάστημα είναι κλειστό για το κοινό', es: 'La tienda está cerrada al público' },
        detail: {
          en: 'Remove the storefront password in Shopify (Online Store › Preferences) if the store should be open.',
          el: 'Αφαιρέστε τον κωδικό του καταστήματος στο Shopify (Online Store › Preferences) αν το κατάστημα πρέπει να είναι ανοιχτό.',
          es: 'Elimina la contraseña de escaparate en Shopify (Online Store › Preferences) si la tienda debe estar abierta.',
        },
      },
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
      en: 'The shop hides its prices from visitors (Shop Parameters › Customer Settings › Groups › Visitor › "Show prices"), so there is no "Add to cart" button for them. This is common for wholesale shops and not a fault. JourneyGuard never logs in, so it checks only that the website opens: make a test purchase by hand from time to time. If guests should be able to buy, let the group Visitor see the prices.',
      el: 'Το κατάστημα κρύβει τις τιμές από τους επισκέπτες (Παράμετροι Καταστήματος › Ρυθμίσεις πελάτη › Ομάδες › Επισκέπτης, η πρώτη στη λίστα › «Εμφάνιση τιμών»), οπότε δεν υπάρχει γι\' αυτούς κουμπί «Προσθήκη στο καλάθι». Είναι συνηθισμένο σε καταστήματα χονδρικής και δεν είναι βλάβη. Το JourneyGuard δεν συνδέεται ποτέ, οπότε ελέγχει μόνο ότι ανοίγει η ιστοσελίδα: κάντε κατά διαστήματα μια δοκιμαστική αγορά με το χέρι. Αν οι επισκέπτες πρέπει να μπορούν να αγοράζουν, επιτρέψτε στην ομάδα «Επισκέπτης» να βλέπει τις τιμές.',
      es: 'La tienda oculta sus precios a los visitantes (Parámetros de la tienda › Configuración de Clientes › Grupos › Visitante › «Mostrar precios»), así que para ellos no hay botón «Añadir al carrito». Es habitual en tiendas mayoristas y no es una avería. JourneyGuard nunca inicia sesión, así que solo comprueba que la web se abre: haz una compra de prueba manualmente de vez en cuando. Si los invitados deben poder comprar, permite que el grupo Visitante vea los precios.',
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
    // Seen from outside, a rule of the shop, a plugin that closes the page and a wrong page in the settings look alike.
    title: { en: 'The checkout asks visitors to log in', el: 'Το ταμείο ζητά από τους επισκέπτες να συνδεθούν', es: 'El proceso de compra pide a los visitantes que inicien sesión' },
    detail: {
      en: 'The cart or the checkout page asks a guest to log in. If only customers with an account may buy in your shop, this is right: either guest checkout is off and accounts cannot be created at checkout (WooCommerce › Settings › Accounts & Privacy), or a membership plugin or a snippet keeps the cart or the checkout page for members. JourneyGuard visits as a guest, so it checks everything up to the login and stops there. Make a test purchase by hand from time to time. If guests should be able to buy, look at those settings, at the plugins that restrict pages, and at WooCommerce › Settings › Advanced: the cart and the checkout page chosen there must be the right ones.',
      el: 'Το καλάθι ή η σελίδα του ταμείου ζητά από τον επισκέπτη να συνδεθεί. Αν στο κατάστημά σας αγοράζουν μόνο πελάτες με λογαριασμό, αυτό είναι σωστό: είτε η αγορά ως επισκέπτης είναι απενεργοποιημένη και δεν δημιουργείται λογαριασμός στο ταμείο (WooCommerce › Ρυθμίσεις › Απόρρητο & Λογαριασμοί), είτε κάποιο plugin για μέλη ή ένα snippet κρατά το καλάθι ή το ταμείο μόνο για μέλη. Το JourneyGuard μπαίνει ως επισκέπτης, οπότε ελέγχει τα πάντα μέχρι τη σύνδεση και σταματά εκεί. Κάντε κατά διαστήματα μια δοκιμαστική αγορά με το χέρι. Αν οι επισκέπτες πρέπει να μπορούν να αγοράζουν, δείτε αυτές τις ρυθμίσεις, τα plugins που περιορίζουν σελίδες και το WooCommerce › Ρυθμίσεις › Για προχωρημένους: εκεί πρέπει να έχουν επιλεγεί οι σωστές σελίδες για το καλάθι και το ταμείο.',
      es: 'El carrito o la página del proceso de compra pide a un invitado que inicie sesión. Si en tu tienda solo pueden comprar los clientes con cuenta, es correcto: o la compra como invitado está desactivada y no se pueden crear cuentas durante el proceso de compra (WooCommerce › Ajustes › Cuentas y privacidad), o un plugin de membresía o un fragmento de código reserva la página del carrito o la del proceso de compra a los miembros. JourneyGuard entra como invitado, así que comprueba todo hasta el inicio de sesión y ahí se detiene. Haz una compra de prueba manualmente de vez en cuando. Si los invitados deben poder comprar, revisa esos ajustes, los plugins que restringen páginas y WooCommerce › Ajustes › Avanzado: ahí deben estar elegidas las páginas correctas del carrito y del proceso de compra.',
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
          el: 'Έτσι είναι ρυθμισμένο το κατάστημα, δεν είναι βλάβη: οι επισκέπτες δεν μπορούν να αγοράσουν επειδή το Guest Checkout είναι κλειστό ή οι τιμές φαίνονται μόνο μετά τη σύνδεση (System › Settings › Edit › Option). Το JourneyGuard μπαίνει ως επισκέπτης, οπότε ελέγχει την ιστοσελίδα, τα προϊόντα και το καλάθι και σταματά εκεί. Δοκιμάζετε το ταμείο με το χέρι μετά από ενημερώσεις.',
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
    id: 'checkout-button',
    severity: 'warning',
    test: has(/found no button on the cart page that leads to the checkout/),
    title: { en: 'No button to the checkout was found on the cart page', el: 'Δεν βρέθηκε κουμπί για το ταμείο στη σελίδα του καλαθιού', es: 'No se encontró un botón para finalizar la compra en la página del carrito' },
    detail: {
      en: 'Put a product in the cart and look for the button that leads to the checkout. If it is there, nothing is wrong: JourneyGuard does not recognise it, so please report it. If it is missing, undo the last change to the theme or the plugins. If a plugin of yours takes it away on purpose, for example until a minimum order is reached, set productUrl to a product that reaches the minimum.',
      el: 'Βάλτε ένα προϊόν στο καλάθι και ψάξτε το κουμπί που οδηγεί στο ταμείο. Αν υπάρχει, δεν υπάρχει πρόβλημα: το JourneyGuard δεν το αναγνωρίζει, οπότε αναφέρετέ το. Αν λείπει, αναιρέστε την τελευταία αλλαγή στο θέμα ή στα plugins. Αν το κρύβει επίτηδες κάποιο plugin σας, π.χ. μέχρι να συμπληρωθεί η ελάχιστη παραγγελία, ορίστε στο productUrl ένα προϊόν που τη φτάνει.',
      es: 'Pon un producto en el carrito y busca el botón que lleva a finalizar la compra. Si está, no pasa nada: JourneyGuard no lo reconoce, así que infórmanos. Si falta, deshaz el último cambio en el tema o los plugins. Si un plugin tuyo lo quita a propósito, por ejemplo hasta llegar al pedido mínimo, indica en productUrl un producto que alcance ese mínimo.',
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
    if ((h.id === 'dns' || h.id === 'unreachable' || h.id === 'missing-files') && (ids.has('wrong-address') || ids.has('old-address'))) return false;
    if (h.id === 'wrong-address' && ids.has('old-address')) return false;
    if (h.id === 'not-found' && ids.has('permalinks')) return false;
    if (h.id === 'ajax' && (ids.has('permalinks') || ids.has('rest-closed') || ids.has('wrong-address'))) return false;
    if ((h.id === 'server-error' || h.id === 'ajax' || h.id === 'forbidden') && ids.has('order-locked')) return false;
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
