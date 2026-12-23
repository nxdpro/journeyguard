import type { Language, StageStatus } from './types.js';

const STRINGS = {
  en: {
    passed: 'Passed',
    failed: 'Failed',
    warning: 'Warning',
    not_tested: 'Not tested',
    journeyFailed: '{journey} journey failed',
    journeyRecovered: '{journey} is working again',
    stillFailing: '{journey} is still not working',
    gotWorse: '{journey} got worse: it now fails at an earlier step',
    reminderIntro: 'Reminder: this problem has not been fixed yet.',
    notWorkingFor: 'Not working for {time}.',
    notWorkingSince: 'Not working since {date}.',
    reminderStops: 'Reminders stop by themselves as soon as it works again.',
    nowAlsoFailing: 'Now also failing',
    reportedEarlier: 'Reported earlier',
    quietOutage: '“{journey}” did not work from {from} to {to}',
    quietOutageDates: '“{journey}” did not work from {from} to {to}',
    quietOutages: '“{journey}” stopped working {count} times between {from} and {to}',
    quietOutagesDates: '“{journey}” stopped working {count} times between {from} and {to}',
    duringQuietHours: ', during your quiet hours',
    quietOutageOver: 'It works now.',
    quietOutageBefore: 'That was over before this new problem began.',
    quietOutageLoginBack: 'The cart or the checkout page now loads again and asks customers to log in.',
    quietOutageDetail: 'You were not told at the time because of your quiet hours. The times come from the checks: the first one that found the fault, and the first one that no longer found it.',
    failedAt: 'Failed at',
    error: 'Error',
    likelyCause: 'Likely cause',
    checkedAt: 'Checked at',
    report: 'Health report',
    site: 'Site',
    journey: 'Journey',
    duration: 'Duration',
    details: 'Details',
    evidence: 'Evidence',
    screenshot: 'Screenshot at the moment of failure',
    consoleErrors: 'Browser errors',
    failedRequests: 'Failed requests',
    noProblems: 'All journeys are working.',
    problemFound: 'problem needs attention.',
    problemsFound: 'problems need attention.',
    noFailure: 'No fault was found.',
    openPoint: '1 journey was not checked in full or carries a warning: see below.',
    openPoints: '{n} journeys were not checked in full or carry a warning: see below.',
    generated: 'Generated',
    poweredBy: 'Monitored with JourneyGuard',
    discovered: 'Observations',
    lastRun: 'Last check',
    history: 'History',
    noRuns: 'No checks yet. Run "journeyguard run" or wait for the scheduler.',
    runNow: 'Run now',
    monitorDown: 'JourneyGuard cannot run checks',
    monitorDownDetail: 'The last checks could not run, so problems on your sites would go unnoticed. Check the server: the browser may fail to start, the disk may be full, or memory may be too low.',
    monitorUp: 'JourneyGuard is checking again',
    monitorUpDetail: 'Checks are running normally again.',
    running: 'Running…',
    queued: 'Already queued…',
    downloadReport: 'Download report',
    downtime: 'Downtime',
    openDashboard: 'Open dashboard',
    dashboard: 'Dashboard',
    testAlert: 'Test message: you will get an alert here when a journey breaks or recovers',
    alertTest: 'Alert test',
    alertChannel: 'Alert channel',
    undelivered: 'The last alert did not reach',
    messageWaiting: 'A message about this waits for the end of quiet hours ({date}).',
    siteSilent: 'Alerts are switched off for this site: problems only show here.',
    paused: 'Paused',
    pausedByCommand: 'Checks are paused until {date}.',
    pausedByWindow: 'Planned maintenance{name} until {date}: no automatic checks.',
    pausedRunNow: '"Run now" still checks, and sends no alert.',
    journeySilent: 'Alerts are switched off for this journey: problems only show here.',
    justNow: 'just now',
    untested: '“{journey}” could not be tested for a while',
    untestedDetail: 'Every check of this journey since then was stopped before it could finish, so a real problem here would go unnoticed. Let the monitor through, or adjust the journey, and it will be checked again.',
    untestedLogin: '“{journey}” is only checked up to the checkout login',
    untestedLoginDetail: 'This shop asks customers to log in before checkout and JourneyGuard never logs in, so every check stops there. Checked on every run: the website, the products and adding to the cart. Not checked: the checkout form and the payment methods. A problem there would go unnoticed, so make a test purchase by hand from time to time. If your shop does not require a login before checkout, put a product in the cart in a private window, open the cart and the checkout, and look at them: a guest should get as far as the checkout form. This is a reminder, not an alarm.',
    untestedPrices: '“{journey}” cannot be checked without a login',
    untestedPricesDetail: 'This shop shows its prices only to customers who are logged in and JourneyGuard never logs in, so every check stops before the cart. Checked on every run: that the website opens. Not checked: the cart, the checkout and the payment methods. A problem there would go unnoticed, so make a test purchase by hand from time to time. If guests should be able to buy here, let the group Visitor see the prices (Shop Parameters › Customer Settings › Groups › Visitor › "Show prices"). This is a reminder, not an alarm.',
    untestedEmpty: '“{journey}”: the lists of the shop are empty, please look now',
    untestedEmptyDetail: 'In every list JourneyGuard opens, the shop itself says that there is no product in it, and it has done so for a while. If your products should be there, nobody can buy: an import or a stock sync has probably switched them off, or taken them out of their categories, all at once. Look at the product list in the back office and at the last import. If the shop sells in another way, for example from a page of your own, set productUrl to a product customers buy there, so that the purchase can be checked.',
    safeModeOff: 'Safe mode is OFF: journeys may place real orders and payments.',
    noAnswer: 'This page no longer gets new results, so what you see here is not up to date. Reload it. If it does not open, JourneyGuard cannot be reached.',
    loginStarted: '“{journey}”: the checkout can no longer be tested',
    loginStartedDetail: 'The cart or the checkout page now asks a guest to log in. JourneyGuard never logs in, so from now on every check stops at that login. There are two possible reasons. Either you closed that page to guests yourself, in the settings of the shop or with a plugin: then nothing is wrong, and everything before the login is still checked on every run. Or you did not: then that page may be broken, so put a product in the cart in a private window, open the cart and the checkout, and look at them now.',
    loginStartedClosesAlert: 'The problem reported earlier can no longer be confirmed as fixed, because the checks no longer get that far. No "working again" message will follow for it.',
    loginBack: '“{journey}”: the cart or the checkout page loads again and asks customers to log in',
    loginBackDetail: 'JourneyGuard cannot test beyond the login.',
    paymentGone: '{methods} is no longer offered at checkout',
    paymentsGone: '{methods} are no longer offered at checkout',
    paymentBack: '{methods} was missing from checkout for a while and is offered again',
    paymentNoticed: 'Noticed on {date}.',
    paymentLastSeen: '“{method}” was offered in {runs} checks, the last time on {date}. The last {missing} checks that read the payment methods did not find it.',
    paymentsOffered: 'Offered now',
    paymentNew: 'new',
    paymentReadings: 'There are two possible reasons. Either you made this change yourself: then there is nothing to do. Or you did not: then look at the settings of the payment provider now. The usual causes are expired keys and a plugin update.',
    paymentNotice: 'This is a notice, not a failure: other payment methods are still on offer. It is sent once. To get a failure alert whenever a method you depend on is missing, ask the person who looks after JourneyGuard to add it to the setting expectPayments.',
  },
  el: {
    passed: 'Επιτυχία',
    failed: 'Αποτυχία',
    warning: 'Προειδοποίηση',
    not_tested: 'Δεν ελέγχθηκε',
    journeyFailed: 'Πρόβλημα στη διαδρομή «{journey}»',
    journeyRecovered: 'Η διαδρομή «{journey}» λειτουργεί ξανά',
    stillFailing: 'Η διαδρομή «{journey}» εξακολουθεί να μη λειτουργεί',
    gotWorse: 'Το πρόβλημα στη διαδρομή «{journey}» χειροτέρεψε: τώρα σταματά σε προηγούμενο βήμα',
    reminderIntro: 'Υπενθύμιση: το πρόβλημα δεν έχει διορθωθεί ακόμη.',
    notWorkingFor: 'Δεν λειτουργεί εδώ και {time}.',
    notWorkingSince: 'Δεν λειτουργεί από τις {date}.',
    reminderStops: 'Οι υπενθυμίσεις σταματούν μόνες τους μόλις λειτουργήσει ξανά.',
    nowAlsoFailing: 'Τώρα αποτυγχάνει και',
    reportedEarlier: 'Είχε ήδη αναφερθεί',
    quietOutage: 'Η διαδρομή «{journey}» δεν λειτουργούσε από {from} έως {to}',
    quietOutageDates: 'Η διαδρομή «{journey}» δεν λειτουργούσε από τις {from} έως τις {to}',
    quietOutages: 'Η διαδρομή «{journey}» σταμάτησε να λειτουργεί {count} φορές από {from} έως {to}',
    quietOutagesDates: 'Η διαδρομή «{journey}» σταμάτησε να λειτουργεί {count} φορές από τις {from} έως τις {to}',
    duringQuietHours: ', μέσα στις ώρες ησυχίας σας',
    quietOutageOver: 'Τώρα λειτουργεί.',
    quietOutageBefore: 'Αυτό είχε περάσει πριν αρχίσει το νέο πρόβλημα.',
    quietOutageLoginBack: 'Τώρα το καλάθι ή το ταμείο φορτώνει ξανά και ζητά από τους πελάτες να συνδεθούν.',
    quietOutageDetail: 'Δεν ειδοποιηθήκατε εκείνη την ώρα λόγω των ωρών ησυχίας σας. Οι ώρες προκύπτουν από τους ελέγχους: τον πρώτο που βρήκε τη βλάβη και τον πρώτο που δεν τη βρήκε πια.',
    failedAt: 'Αποτυχία στο βήμα',
    error: 'Σφάλμα',
    likelyCause: 'Πιθανή αιτία',
    checkedAt: 'Έλεγχος',
    report: 'Αναφορά λειτουργίας',
    site: 'Ιστοσελίδα',
    journey: 'Διαδρομή',
    duration: 'Διάρκεια',
    details: 'Λεπτομέρειες',
    evidence: 'Τεχνικά στοιχεία',
    screenshot: 'Στιγμιότυπο οθόνης κατά την αποτυχία',
    consoleErrors: 'Σφάλματα browser',
    failedRequests: 'Αποτυχημένα αιτήματα',
    noProblems: 'Όλες οι διαδρομές λειτουργούν.',
    problemFound: 'πρόβλημα χρειάζεται προσοχή.',
    problemsFound: 'προβλήματα χρειάζονται προσοχή.',
    noFailure: 'Δεν βρέθηκε βλάβη.',
    openPoint: '1 διαδρομή δεν ελέγχθηκε πλήρως ή έχει προειδοποίηση: δείτε παρακάτω.',
    openPoints: '{n} διαδρομές δεν ελέγχθηκαν πλήρως ή έχουν προειδοποίηση: δείτε παρακάτω.',
    generated: 'Δημιουργήθηκε',
    poweredBy: 'Παρακολούθηση με JourneyGuard',
    discovered: 'Παρατηρήσεις',
    lastRun: 'Τελευταίος έλεγχος',
    history: 'Ιστορικό',
    noRuns: 'Δεν υπάρχουν έλεγχοι ακόμη. Τρέξτε «journeyguard run» ή περιμένετε τον επόμενο προγραμματισμένο έλεγχο.',
    runNow: 'Έλεγχος τώρα',
    monitorDown: 'Το JourneyGuard δεν μπορεί να κάνει ελέγχους',
    monitorDownDetail: 'Οι τελευταίοι έλεγχοι δεν εκτελέστηκαν, οπότε προβλήματα στις ιστοσελίδες σας θα περνούσαν απαρατήρητα. Ελέγξτε τον server: μπορεί να μην ξεκινά ο browser, να γέμισε ο δίσκος ή να μην επαρκεί η μνήμη.',
    monitorUp: 'Το JourneyGuard ελέγχει ξανά',
    monitorUpDetail: 'Οι έλεγχοι εκτελούνται ξανά κανονικά.',
    running: 'Σε εξέλιξη…',
    queued: 'Ήδη σε αναμονή…',
    downloadReport: 'Λήψη αναφοράς',
    downtime: 'Διάρκεια βλάβης',
    openDashboard: 'Άνοιγμα πίνακα ελέγχου',
    dashboard: 'Πίνακας ελέγχου',
    testAlert: 'Δοκιμαστικό μήνυμα: εδώ θα λαμβάνετε ειδοποίηση όταν μια διαδρομή χαλάσει ή διορθωθεί',
    alertTest: 'Δοκιμή ειδοποιήσεων',
    alertChannel: 'Κανάλι ειδοποιήσεων',
    undelivered: 'Η τελευταία ειδοποίηση δεν έφτασε σε',
    messageWaiting: 'Ένα μήνυμα για αυτή τη διαδρομή περιμένει να τελειώσουν οι ώρες ησυχίας ({date}).',
    siteSilent: 'Οι ειδοποιήσεις είναι απενεργοποιημένες για αυτή την ιστοσελίδα: τα προβλήματα φαίνονται μόνο εδώ.',
    paused: 'Σε παύση',
    pausedByCommand: 'Οι έλεγχοι είναι σε παύση έως {date}.',
    pausedByWindow: 'Προγραμματισμένη συντήρηση{name} έως {date}: δεν γίνονται αυτόματοι έλεγχοι.',
    pausedRunNow: 'Το «Έλεγχος τώρα» λειτουργεί κανονικά, αλλά δεν στέλνει ειδοποίηση.',
    journeySilent: 'Οι ειδοποιήσεις είναι απενεργοποιημένες για αυτή τη διαδρομή: τα προβλήματα φαίνονται μόνο εδώ.',
    justNow: 'μόλις τώρα',
    untested: 'Η διαδρομή «{journey}» δεν ελέγχεται εδώ και καιρό',
    untestedDetail: 'Κάθε έλεγχος αυτής της διαδρομής σταματά πριν ολοκληρωθεί, οπότε ένα πραγματικό πρόβλημα εδώ θα περνούσε απαρατήρητο. Επιτρέψτε στον έλεγχο να περάσει ή προσαρμόστε τη διαδρομή, και θα ελέγχεται ξανά κανονικά.',
    untestedLogin: 'Η διαδρομή «{journey}» ελέγχεται μόνο μέχρι τη σύνδεση στο ταμείο',
    untestedLoginDetail: 'Το κατάστημα ζητά από τους πελάτες να συνδεθούν πριν από το ταμείο και το JourneyGuard δεν συνδέεται ποτέ, οπότε κάθε έλεγχος σταματά εκεί. Ελέγχονται σε κάθε εκτέλεση: η ιστοσελίδα, τα προϊόντα και η προσθήκη στο καλάθι. Δεν ελέγχονται: η φόρμα του ταμείου και οι τρόποι πληρωμής. Ένα πρόβλημα εκεί θα περνούσε απαρατήρητο, οπότε κάντε κατά διαστήματα μια δοκιμαστική αγορά με το χέρι. Αν το κατάστημά σας δεν απαιτεί σύνδεση πριν από το ταμείο, βάλτε ένα προϊόν στο καλάθι σε παράθυρο ανώνυμης περιήγησης, ανοίξτε το καλάθι και το ταμείο και ελέγξτε τα: ο επισκέπτης πρέπει να φτάνει μέχρι τη φόρμα του ταμείου. Αυτό είναι υπενθύμιση, όχι συναγερμός.',
    untestedPrices: 'Η διαδρομή «{journey}» δεν μπορεί να ελεγχθεί χωρίς σύνδεση',
    untestedPricesDetail: 'Το κατάστημα δείχνει τις τιμές του μόνο σε συνδεδεμένους πελάτες και το JourneyGuard δεν συνδέεται ποτέ, οπότε κάθε έλεγχος σταματά πριν από το καλάθι. Ελέγχεται σε κάθε εκτέλεση: ότι ανοίγει η ιστοσελίδα. Δεν ελέγχονται: το καλάθι, το ταμείο και οι τρόποι πληρωμής. Ένα πρόβλημα εκεί θα περνούσε απαρατήρητο, οπότε κάντε κατά διαστήματα μια δοκιμαστική αγορά με το χέρι. Αν οι επισκέπτες πρέπει να μπορούν να αγοράζουν, επιτρέψτε στην ομάδα «Επισκέπτης» να βλέπει τις τιμές (Παράμετροι Καταστήματος › Ρυθμίσεις πελάτη › Ομάδες › Επισκέπτης, η πρώτη στη λίστα › «Εμφάνιση τιμών»). Αυτό είναι υπενθύμιση, όχι συναγερμός.',
    untestedEmpty: 'Διαδρομή «{journey}»: οι λίστες του καταστήματος είναι άδειες, δείτε το τώρα',
    untestedEmptyDetail: 'Σε κάθε λίστα που ανοίγει το JourneyGuard, το ίδιο το κατάστημα γράφει ότι δεν υπάρχει κανένα προϊόν, και αυτό συμβαίνει εδώ και αρκετή ώρα. Αν τα προϊόντα σας έπρεπε να είναι εκεί, κανείς δεν μπορεί να αγοράσει: πιθανότατα μια εισαγωγή ή ένας συγχρονισμός αποθέματος τα απενεργοποίησε ή τα έβγαλε από τις κατηγορίες τους όλα μαζί. Δείτε τη λίστα προϊόντων στη διαχείριση και την τελευταία εισαγωγή. Αν το κατάστημα πουλά με άλλον τρόπο, για παράδειγμα από δική σας σελίδα, ορίστε στο productUrl ένα προϊόν που αγοράζουν εκεί οι πελάτες, ώστε να ελέγχεται η αγορά.',
    safeModeOff: 'Η ασφαλής λειτουργία είναι ΑΠΕΝΕΡΓΟΠΟΙΗΜΕΝΗ: οι διαδρομές μπορεί να κάνουν πραγματικές παραγγελίες και πληρωμές.',
    noAnswer: 'Η σελίδα δεν παίρνει πια νέα αποτελέσματα, οπότε όσα βλέπετε εδώ δεν είναι ενημερωμένα. Φορτώστε την ξανά. Αν δεν ανοίξει, δεν υπάρχει σύνδεση με το JourneyGuard.',
    loginStarted: 'Διαδρομή «{journey}»: το ταμείο δεν μπορεί πλέον να ελεγχθεί',
    loginStartedDetail: 'Το καλάθι ή η σελίδα του ταμείου ζητά τώρα από τον επισκέπτη να συνδεθεί. Το JourneyGuard δεν συνδέεται ποτέ, οπότε από εδώ και πέρα κάθε έλεγχος σταματά σε αυτή τη σύνδεση. Υπάρχουν δύο πιθανές εξηγήσεις. Είτε κλείσατε εσείς αυτή τη σελίδα για τους επισκέπτες, από τις ρυθμίσεις του καταστήματος ή με κάποιο plugin: τότε δεν υπάρχει πρόβλημα, και όλα όσα προηγούνται της σύνδεσης συνεχίζουν να ελέγχονται σε κάθε εκτέλεση. Είτε δεν την κλείσατε: τότε αυτή η σελίδα μπορεί να έχει βλάβη, οπότε βάλτε ένα προϊόν στο καλάθι σε παράθυρο ανώνυμης περιήγησης, ανοίξτε το καλάθι και το ταμείο και ελέγξτε τα τώρα.',
    loginStartedClosesAlert: 'Δεν μπορεί πλέον να επιβεβαιωθεί ότι διορθώθηκε το πρόβλημα για το οποίο ειδοποιηθήκατε νωρίτερα, επειδή οι έλεγχοι δεν φτάνουν πια μέχρι εκεί. Δεν θα ακολουθήσει μήνυμα «λειτουργεί ξανά» για αυτό.',
    loginBack: 'Διαδρομή «{journey}»: το καλάθι ή το ταμείο φορτώνει ξανά και ζητά από τους πελάτες να συνδεθούν',
    loginBackDetail: 'Το JourneyGuard δεν μπορεί να ελέγξει πέρα από τη σύνδεση.',
    paymentGone: 'Ο τρόπος πληρωμής {methods} δεν προσφέρεται πλέον στο ταμείο',
    paymentsGone: 'Οι τρόποι πληρωμής {methods} δεν προσφέρονται πλέον στο ταμείο',
    paymentBack: 'Ο τρόπος πληρωμής {methods} έλειπε για ένα διάστημα από το ταμείο και προσφέρεται ξανά',
    paymentNoticed: 'Διαπιστώθηκε στις {date}.',
    paymentLastSeen: 'Ο τρόπος πληρωμής «{method}» προσφερόταν σε {runs} ελέγχους, τελευταία φορά στις {date}. Οι τελευταίοι {missing} έλεγχοι που διάβασαν τους τρόπους πληρωμής δεν τον βρήκαν.',
    paymentsOffered: 'Προσφέρονται τώρα',
    paymentNew: 'νέος',
    paymentReadings: 'Υπάρχουν δύο πιθανές εξηγήσεις. Είτε κάνατε εσείς αυτή την αλλαγή: τότε δεν χρειάζεται καμία ενέργεια. Είτε δεν την κάνατε: τότε ελέγξτε τώρα τις ρυθμίσεις του παρόχου πληρωμών. Οι συνηθισμένες αιτίες είναι κλειδιά που έληξαν και η ενημέρωση ενός προσθέτου.',
    paymentNotice: 'Αυτό είναι ενημέρωση, όχι βλάβη: προσφέρονται ακόμη άλλοι τρόποι πληρωμής. Στέλνεται μία φορά. Για να λαμβάνετε ειδοποίηση βλάβης κάθε φορά που λείπει ένας τρόπος πληρωμής στον οποίο βασίζεστε, ζητήστε από όποιον διαχειρίζεται το JourneyGuard να τον προσθέσει στη ρύθμιση expectPayments.',
  },
  es: {
    passed: 'Correcto',
    failed: 'Fallido',
    warning: 'Advertencia',
    not_tested: 'No comprobado',
    journeyFailed: 'El recorrido de {journey} ha fallado',
    journeyRecovered: '{journey} vuelve a funcionar',
    stillFailing: '«{journey}» sigue sin funcionar',
    gotWorse: '«{journey}» ha empeorado: ahora falla en un paso anterior',
    reminderIntro: 'Recordatorio: este problema aún no se ha solucionado.',
    notWorkingFor: 'Lleva {time} sin funcionar.',
    notWorkingSince: 'No funciona desde el {date}.',
    reminderStops: 'Los recordatorios se detienen solos en cuanto vuelva a funcionar.',
    nowAlsoFailing: 'Ahora también falla',
    reportedEarlier: 'Ya se había avisado de',
    quietOutage: '«{journey}» no funcionó de {from} a {to}',
    quietOutageDates: '«{journey}» no funcionó del {from} al {to}',
    quietOutages: '«{journey}» dejó de funcionar {count} veces entre {from} y {to}',
    quietOutagesDates: '«{journey}» dejó de funcionar {count} veces entre el {from} y el {to}',
    duringQuietHours: ', durante tus horas de silencio',
    quietOutageOver: 'Ahora funciona.',
    quietOutageBefore: 'Eso ya se había resuelto cuando empezó este nuevo problema.',
    quietOutageLoginBack: 'Ahora el carrito o el proceso de compra vuelve a cargarse y pide a los clientes que inicien sesión.',
    quietOutageDetail: 'No se te avisó en ese momento por tus horas de silencio. Las horas son las de las comprobaciones: la primera que encontró el fallo y la primera que ya no lo encontró.',
    failedAt: 'Falló en',
    error: 'Error',
    likelyCause: 'Causa probable',
    checkedAt: 'Comprobado el',
    report: 'Informe de estado',
    site: 'Sitio',
    journey: 'Recorrido',
    duration: 'Duración',
    details: 'Detalles',
    evidence: 'Pruebas',
    screenshot: 'Captura en el momento del fallo',
    consoleErrors: 'Errores del navegador',
    failedRequests: 'Solicitudes fallidas',
    noProblems: 'Todos los recorridos funcionan.',
    problemFound: 'problema necesita atención.',
    problemsFound: 'problemas necesitan atención.',
    noFailure: 'No se encontró ninguna avería.',
    openPoint: '1 recorrido no se comprobó por completo o tiene una advertencia: míralo más abajo.',
    openPoints: '{n} recorridos no se comprobaron por completo o tienen una advertencia: míralos más abajo.',
    generated: 'Generado',
    poweredBy: 'Monitorizado con JourneyGuard',
    discovered: 'Observaciones',
    lastRun: 'Última comprobación',
    history: 'Historial',
    noRuns: 'Aún no hay comprobaciones. Ejecuta "journeyguard run" o espera al programador.',
    runNow: 'Comprobar ahora',
    monitorDown: 'JourneyGuard no puede realizar comprobaciones',
    monitorDownDetail: 'Las últimas comprobaciones no se pudieron ejecutar, así que los problemas de tus sitios pasarían desapercibidos. Revisa el servidor: el navegador podría no iniciar, el disco estar lleno o no haber suficiente memoria.',
    monitorUp: 'JourneyGuard vuelve a comprobar',
    monitorUpDetail: 'Las comprobaciones vuelven a ejecutarse con normalidad.',
    running: 'Ejecutando…',
    queued: 'Ya está en cola…',
    downloadReport: 'Descargar informe',
    downtime: 'Tiempo sin funcionar',
    openDashboard: 'Abrir el panel',
    dashboard: 'Panel',
    testAlert: 'Mensaje de prueba: aquí recibirás un aviso cuando un recorrido falle o se recupere',
    alertTest: 'Prueba de alertas',
    alertChannel: 'Canal de alertas',
    undelivered: 'La última alerta no llegó a',
    messageWaiting: 'Un mensaje sobre este recorrido espera a que terminen las horas de silencio ({date}).',
    siteSilent: 'Las alertas están desactivadas para este sitio: los problemas solo se ven aquí.',
    paused: 'En pausa',
    pausedByCommand: 'Las comprobaciones están en pausa hasta el {date}.',
    pausedByWindow: 'Mantenimiento programado{name} hasta el {date}: no hay comprobaciones automáticas.',
    pausedRunNow: '«Comprobar ahora» sigue comprobando, pero no envía alertas.',
    journeySilent: 'Las alertas están desactivadas para este recorrido: los problemas solo se ven aquí.',
    justNow: 'ahora mismo',
    untested: '«{journey}» lleva tiempo sin poder comprobarse',
    untestedDetail: 'Desde entonces, cada comprobación de este recorrido se detiene antes de terminar, así que un problema real aquí pasaría desapercibido. Deja pasar la comprobación o ajusta el recorrido, y volverá a comprobarse con normalidad.',
    untestedLogin: '«{journey}» solo se comprueba hasta el inicio de sesión del proceso de compra',
    untestedLoginDetail: 'Esta tienda pide a los clientes que inicien sesión antes del proceso de compra y JourneyGuard nunca inicia sesión, así que cada comprobación se detiene ahí. Se comprueban en cada ejecución: la web, los productos y la adición al carrito. No se comprueban: el formulario del proceso de compra y los métodos de pago. Un problema ahí pasaría desapercibido, así que haz una compra de prueba manualmente de vez en cuando. Si tu tienda no exige iniciar sesión antes del proceso de compra, añade un producto al carrito en una ventana privada, abre el carrito y el proceso de compra y revísalos: un invitado debería llegar hasta el formulario. Esto es un recordatorio, no una alarma.',
    untestedPrices: '«{journey}» no se puede comprobar sin iniciar sesión',
    untestedPricesDetail: 'Esta tienda muestra sus precios solo a los clientes con sesión iniciada y JourneyGuard nunca inicia sesión, así que cada comprobación se detiene antes del carrito. Se comprueba en cada ejecución: que la web se abre. No se comprueban: el carrito, el proceso de compra y los métodos de pago. Un problema ahí pasaría desapercibido, así que haz una compra de prueba manualmente de vez en cuando. Si los invitados deben poder comprar, permite que el grupo Visitante vea los precios (Parámetros de la tienda › Configuración de Clientes › Grupos › Visitante › «Mostrar precios»). Esto es un recordatorio, no una alarma.',
    untestedEmpty: '«{journey}»: las listas de la tienda están vacías, mírala ahora',
    untestedEmptyDetail: 'En cada lista que abre JourneyGuard, la propia tienda dice que no hay ningún producto, y así lleva un tiempo. Si tus productos deberían estar ahí, nadie puede comprar: lo más probable es que una importación o una sincronización de existencias los haya desactivado o sacado de sus categorías todos a la vez. Revisa la lista de productos en la administración y la última importación. Si la tienda vende de otra forma, por ejemplo desde una página tuya, pon en productUrl un producto que los clientes compren ahí, para que se pueda comprobar la compra.',
    safeModeOff: 'El modo seguro está DESACTIVADO: los recorridos pueden realizar pedidos y pagos reales.',
    noAnswer: 'Esta página ya no recibe resultados nuevos, así que lo que ves aquí no está al día. Vuelve a cargarla. Si no se abre, no hay conexión con JourneyGuard.',
    loginStarted: '«{journey}»: el proceso de compra ya no se puede comprobar',
    loginStartedDetail: 'El carrito o la página del proceso de compra pide ahora a un invitado que inicie sesión. JourneyGuard nunca inicia sesión, así que a partir de ahora cada comprobación se detiene en ese inicio de sesión. Hay dos explicaciones posibles. O has cerrado tú esa página a los invitados, en los ajustes de la tienda o con un plugin: entonces no pasa nada, y todo lo anterior al inicio de sesión se sigue comprobando en cada ejecución. O no la has cerrado: entonces puede que esa página esté averiada, así que añade un producto al carrito en una ventana privada, abre el carrito y el proceso de compra y revísalos ahora.',
    loginStartedClosesAlert: 'El problema del que se avisó antes ya no se puede confirmar como resuelto, porque las comprobaciones ya no llegan hasta ahí. No habrá un mensaje de «vuelve a funcionar» para él.',
    loginBack: '«{journey}»: el carrito o el proceso de compra vuelve a cargarse y pide a los clientes que inicien sesión',
    loginBackDetail: 'JourneyGuard no puede comprobar más allá del inicio de sesión.',
    paymentGone: '{methods} ya no se ofrece en el proceso de compra',
    paymentsGone: '{methods} ya no se ofrecen en el proceso de compra',
    paymentBack: '{methods} faltó durante un tiempo en el proceso de compra y se ofrece de nuevo',
    paymentNoticed: 'Detectado el {date}.',
    paymentLastSeen: '«{method}» se ofreció en {runs} comprobaciones, la última vez el {date}. Las últimas {missing} comprobaciones que leyeron los métodos de pago no lo encontraron.',
    paymentsOffered: 'Se ofrecen ahora',
    paymentNew: 'nuevo',
    paymentReadings: 'Hay dos explicaciones posibles. O has hecho tú este cambio: entonces no hay nada que hacer. O no lo has hecho: entonces revisa ahora la configuración del proveedor de pago. Las causas habituales son claves caducadas y la actualización de un plugin.',
    paymentNotice: 'Esto es un aviso, no un fallo: se siguen ofreciendo otros métodos de pago. Se envía una sola vez. Para recibir una alerta de fallo cada vez que falte un método del que dependes, pide a quien gestiona JourneyGuard que lo añada al ajuste expectPayments.',
  },
} as const;

export type MessageKey = keyof (typeof STRINGS)['en'];

export function t(lang: Language, key: MessageKey): string {
  return STRINGS[lang][key] ?? STRINGS.en[key];
}

/** A name in the quotation marks of the language. */
export const inQuotes = (lang: Language, name: string): string => (lang === 'en' ? `“${name}”` : `«${name}»`);

const LOCALES: Record<Language, string> = { en: 'en-GB', el: 'el-GR', es: 'es-ES' };

/** A date and time as people in that language write it, with the time zone: the monitor may run in another one than its reader. */
export function dateTime(iso: string, lang: Language, timeZone?: string): string {
  const at = new Date(iso);
  const time = at.toLocaleString(LOCALES[lang], { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  // On its own: next to a 24-hour clock, Greek would write the whole name of the time zone in brackets.
  const zone = new Intl.DateTimeFormat(LOCALES[lang], { timeZone, timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')!.value;
  return `${time} ${zone}`;
}

/** Only the time, for something that happened last night: "02:00". */
export function clockTime(iso: string, lang: Language, timeZone?: string): string {
  return new Date(iso).toLocaleTimeString(LOCALES[lang], { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

type Counted = readonly [one: string, many: string];
const DURATION_WORDS: Record<Language, { m: Counted; h: Counted; d: Counted; and: string; less: string }> = {
  en: { m: ['minute', 'minutes'], h: ['hour', 'hours'], d: ['day', 'days'], and: ' ', less: 'less than a minute' },
  el: { m: ['λεπτό', 'λεπτά'], h: ['ώρα', 'ώρες'], d: ['ημέρα', 'ημέρες'], and: ' και ', less: 'λιγότερο από ένα λεπτό' },
  es: { m: ['minuto', 'minutos'], h: ['hora', 'horas'], d: ['día', 'días'], and: ' y ', less: 'menos de un minuto' },
};

/** How long an outage has lasted, in words: "2 days 3 hours". No minutes from 6 hours on, no hours from 7 days on. */
export function humanDuration(ms: number, lang: Language): string {
  const words = DURATION_WORDS[lang];
  const total = Math.floor(Math.max(0, ms) / 60_000);
  const [d, h, m] = [Math.floor(total / 1440), Math.floor((total % 1440) / 60), total % 60];
  const parts: string[] = [];
  const add = (n: number, [one, many]: Counted) => n && parts.push(`${n} ${n === 1 ? one : many}`);
  add(d, words.d);
  if (d < 7) add(h, words.h);
  if (!d && h < 6) add(m, words.m);
  return parts.join(words.and) || words.less;
}

/** Why a stage did not run, naming the stage that stopped the check. Stored with the run, so an alert in another language has to recognise it. */
export const NOT_REACHED: Record<'failed' | 'untested', Record<Language, (stage: string) => string>> = {
  failed: {
    en: (stage) => `Not reached: "${stage}" failed`,
    el: (stage) => `Δεν εκτελέστηκε, γιατί απέτυχε το βήμα «${stage}»`,
    es: (stage) => `No se ejecutó porque falló el paso «${stage}»`,
  },
  untested: {
    en: (stage) => `Not reached: "${stage}" could not be tested`,
    el: (stage) => `Δεν εκτελέστηκε, γιατί δεν ελέγχθηκε το βήμα «${stage}»`,
    es: (stage) => `No se ejecutó porque no se pudo comprobar el paso «${stage}»`,
  },
};

export function statusLabel(lang: Language, status: StageStatus): string {
  return t(lang, status);
}

export const STATUS_ICON: Record<StageStatus, string> = {
  passed: '✅',
  failed: '❌',
  warning: '⚠️',
  not_tested: '⏸️',
};

/**
 * Step errors are written in English because the diagnosis rules read them. For Greek and Spanish
 * reports and alerts the most common ones are translated when shown; anything else stays as written.
 */
type Replacement = string | ((...groups: string[]) => string);

/** English names of controls that appear inside step errors. */
const GREEK_LABELS: Record<string, string> = {
  'add to cart button': 'κουμπί «Προσθήκη στο καλάθι»',
  'submit button': 'κουμπί αποστολής της φόρμας',
  'email field of the checkout': 'πεδίο email του ταμείου',
  'checkbox of the form': 'πλαίσιο επιλογής της φόρμας',
  'choice in the form': 'πεδίο επιλογής της φόρμας',
};
const SPANISH_LABELS: Record<string, string> = {
  'add to cart button': 'el botón «añadir al carrito»',
  'submit button': 'el botón de envío del formulario',
  'email field of the checkout': 'el campo de correo del proceso de compra',
  'checkbox of the form': 'la casilla del formulario',
  'choice in the form': 'la opción del formulario',
};
/** The kinds of error page that src/presets/common.ts tells apart, in Greek and Spanish. */
const ERROR_PAGES: Record<string, [string, string]> = {
  'WordPress critical error': ['κρίσιμο σφάλμα του WordPress', 'error crítico de WordPress'],
  'WordPress error page': ['σελίδα σφάλματος του WordPress', 'página de error de WordPress'],
  'Database connection error': ['δεν υπάρχει σύνδεση με τη βάση δεδομένων', 'no hay conexión con la base de datos'],
  'Stuck in WordPress maintenance mode': ['το WordPress έμεινε σε λειτουργία συντήρησης', 'WordPress se quedó en modo de mantenimiento'],
  'Server gateway error': ['ο διακομιστής δεν απαντά (σφάλμα 502, 503 ή 504)', 'el servidor no responde (error 502, 503 o 504)'],
  'Store unavailable': ['το κατάστημα δεν είναι διαθέσιμο', 'la tienda no está disponible'],
  'Internal server error': ['εσωτερικό σφάλμα του διακομιστή', 'error interno del servidor'],
  'PHP fatal error': ['κρίσιμο σφάλμα PHP', 'error fatal de PHP'],
  'PHP warnings instead of the page': ['προειδοποιήσεις της PHP αντί για τη σελίδα', 'advertencias de PHP en lugar de la página'],
  'Database query error': ['η βάση δεδομένων απέρριψε ένα ερώτημα', 'la base de datos rechazó una consulta'],
  'Hosting account suspended': ['ο λογαριασμός φιλοξενίας είναι σε αναστολή', 'la cuenta de alojamiento está suspendida'],
  'Domain expired': ['το domain έχει λήξει', 'el dominio ha caducado'],
  'Default page of the web server': ['η προεπιλεγμένη σελίδα του server', 'la página predeterminada del servidor'],
};
const label = (name: string) => GREEK_LABELS[name] ?? `στοιχείο «${name}»`;
const days = (d: string) => (d === '1' ? '1 ημέρα' : `${d} ημέρες`);

const SERVER_EL = 'ο διακομιστής email';
const SERVER_ES = 'el servidor de correo';
const CERT_EL = 'το πιστοποιητικό ασφαλείας του $1 δεν έγινε δεκτό';
const CERT_ES = 'no se aceptó el certificado de seguridad de $1';
const OAUTH_NOTE = / \(Microsoft 365 and Outlook\.com mailboxes accept only OAuth sign-in for IMAP, which JourneyGuard does not support, so they cannot be used\)$/.source;
/**
 * Why a mailbox could not be used: every reason written in src/imap.ts, src/inbox.ts and the
 * contact-form preset, as [English pattern, Greek, Spanish]. A specific pattern comes before the
 * general one it would also match. test/inbox.test.ts fails when a reason has no line here.
 */
const MAILBOX_REASONS: [RegExp, string, string][] = [
  [/^(\S+) refused the connection on port (\d+)$/, 'ο διακομιστής $1 αρνήθηκε τη σύνδεση στη θύρα $2', 'el servidor $1 rechazó la conexión en el puerto $2'],
  [/^(\S+) did not answer on port (\d+)$/, 'ο διακομιστής $1 δεν απάντησε στη θύρα $2', 'el servidor $1 no respondió en el puerto $2'],
  [/^the mail server name (\S+) could not be found$/, 'δεν βρέθηκε ο διακομιστής email $1', 'no se encontró el servidor de correo $1'],
  [
    new RegExp(`^(\\S+) refused the user name or password(.*)${OAUTH_NOTE}`),
    'ο διακομιστής $1 δεν δέχτηκε το όνομα χρήστη ή τον κωδικό$2 (τα γραμματοκιβώτια του Microsoft 365 και του Outlook.com δέχονται μόνο σύνδεση OAuth για IMAP, την οποία το JourneyGuard δεν υποστηρίζει, οπότε δεν μπορούν να χρησιμοποιηθούν)',
    'el servidor $1 rechazó el usuario o la contraseña$2 (los buzones de Microsoft 365 y Outlook.com solo aceptan el inicio de sesión OAuth para IMAP, que JourneyGuard no admite, así que no se pueden usar)',
  ],
  [/^(\S+) refused the user name or password(.*)$/, 'ο διακομιστής $1 δεν δέχτηκε το όνομα χρήστη ή τον κωδικό$2', 'el servidor $1 rechazó el usuario o la contraseña$2'],
  [/^the security certificate of (\S+) was not accepted: it has expired$/, `${CERT_EL}: έχει λήξει`, `${CERT_ES}: ha caducado`],
  [/^the security certificate of (\S+) was not accepted: it is self-signed$/, `${CERT_EL}: είναι αυτο-υπογεγραμμένο`, `${CERT_ES}: es autofirmado`],
  [/^the security certificate of (\S+) was not accepted: it was issued for another name, not for (\S+)$/, `${CERT_EL}: εκδόθηκε για άλλο όνομα και όχι για το $2`, `${CERT_ES}: se emitió para otro nombre y no para $2`],
  [/^the security certificate of (\S+) was not accepted: it was issued for (.*), not for (\S+)$/, `${CERT_EL}: εκδόθηκε για $2 και όχι για το $3`, `${CERT_ES}: se emitió para $2 y no para $3`],
  [/^the security certificate of (\S+) was not accepted: it could not be verified$/, `${CERT_EL}: δεν ήταν δυνατή η επαλήθευσή του`, `${CERT_ES}: no se pudo verificar`],
  [/^the security certificate of (\S+) was not accepted: (.*)$/, `${CERT_EL}: $2`, `${CERT_ES}: $2`],
  [
    /^(\S+) did not start an encrypted connection \(check the port: the encrypted port is usually 993\)$/,
    'ο διακομιστής $1 δεν ξεκίνησε κρυπτογραφημένη σύνδεση (ελέγξτε τη θύρα: η κρυπτογραφημένη θύρα είναι συνήθως η 993)',
    'el servidor $1 no inició una conexión cifrada (revisa el puerto: el puerto cifrado suele ser el 993)',
  ],
  [/^the connection to (\S+) failed \((.*)\)$/, 'η σύνδεση με τον διακομιστή $1 απέτυχε ($2)', 'la conexión con el servidor $1 falló ($2)'],
  [
    /^(\S+) did not greet \(if this is the encrypted port, usually 993, set tls: true\)$/,
    'ο διακομιστής $1 δεν έστειλε χαιρετισμό (αν αυτή είναι η κρυπτογραφημένη θύρα, συνήθως η 993, ορίστε tls: true)',
    'el servidor $1 no saludó (si este es el puerto cifrado, normalmente el 993, pon tls: true)',
  ],
  [/^the mail server refused the connection: (.*)$/, `${SERVER_EL} αρνήθηκε τη σύνδεση: $1`, `${SERVER_ES} rechazó la conexión: $1`],
  [/^(\S+) does not look like an IMAP mail server$/, 'το $1 δεν μοιάζει με διακομιστή email IMAP', '$1 no parece un servidor de correo IMAP'],
  [/^(\S+) does not offer an encrypted connection on port (\d+) \(try port 993\)$/, 'ο διακομιστής $1 δεν προσφέρει κρυπτογραφημένη σύνδεση στη θύρα $2 (δοκιμάστε τη θύρα 993)', 'el servidor $1 no ofrece conexión cifrada en el puerto $2 (prueba el puerto 993)'],
  [/^(\S+) could not start encryption: (.*)$/, 'ο διακομιστής $1 δεν μπόρεσε να ξεκινήσει την κρυπτογράφηση: $2', 'el servidor $1 no pudo iniciar el cifrado: $2'],
  [/^(\S+) did not finish starting encryption$/, 'ο διακομιστής $1 δεν ολοκλήρωσε την έναρξη της κρυπτογράφησης', 'el servidor $1 no terminó de iniciar el cifrado'],
  [/^(\S+) stopped answering$/, 'ο διακομιστής $1 σταμάτησε να απαντά', 'el servidor $1 dejó de responder'],
  [/^the mail server closed the connection$/, `${SERVER_EL} έκλεισε τη σύνδεση`, `${SERVER_ES} cerró la conexión`],
  [/^the mail server ended the session: (.*)$/, `${SERVER_EL} τερμάτισε τη συνεδρία: $1`, `${SERVER_ES} terminó la sesión: $1`],
  [/^the mail server sent more data than expected$/, `${SERVER_EL} έστειλε περισσότερα δεδομένα από τα αναμενόμενα`, `${SERVER_ES} envió más datos de los esperados`],
  [/^the mail server sent an answer JourneyGuard does not understand$/, `${SERVER_EL} έστειλε απάντηση που το JourneyGuard δεν καταλαβαίνει`, `${SERVER_ES} envió una respuesta que JourneyGuard no entiende`],
  [/^the mail server did not list what it supports$/, `${SERVER_EL} δεν ανέφερε τι υποστηρίζει`, `${SERVER_ES} no indicó qué admite`],
  [/^the mail server sent unexpected data before encryption started$/, `${SERVER_EL} έστειλε απρόσμενα δεδομένα πριν ξεκινήσει η κρυπτογράφηση`, `${SERVER_ES} envió datos inesperados antes de iniciar el cifrado`],
  [
    /^(\S+) does not accept a password sign-in \(it asks for a method such as OAuth, which JourneyGuard does not support\)$/,
    'ο διακομιστής $1 δεν δέχεται σύνδεση με κωδικό (ζητά μέθοδο όπως το OAuth, την οποία το JourneyGuard δεν υποστηρίζει)',
    'el servidor $1 no acepta el inicio de sesión con contraseña (pide un método como OAuth, que JourneyGuard no admite)',
  ],
  [
    /^(\S+) only accepts a password over an encrypted connection \(set tls: true and the encrypted port, usually 993\)$/,
    'ο διακομιστής $1 δέχεται κωδικό μόνο μέσω κρυπτογραφημένης σύνδεσης (ορίστε tls: true και την κρυπτογραφημένη θύρα, συνήθως την 993)',
    'el servidor $1 solo acepta la contraseña por una conexión cifrada (pon tls: true y el puerto cifrado, normalmente el 993)',
  ],
  [/^the mail server could not list its folders: (.*)$/, `${SERVER_EL} δεν μπόρεσε να εμφανίσει τους φακέλους του: $1`, `${SERVER_ES} no pudo mostrar sus carpetas: $1`],
  [/^the mail server could not search the folder: (.*)$/, `${SERVER_EL} δεν μπόρεσε να αναζητήσει στον φάκελο: $1`, `${SERVER_ES} no pudo buscar en la carpeta: $1`],
  [/^the folder "(.*)" could not be opened: (.*)$/, 'ο φάκελος «$1» δεν άνοιξε: $2', 'no se pudo abrir la carpeta «$1»: $2'],
  [/^the folder "(.*)" does not exist in this mailbox \(folders: (.*)\)$/, 'ο φάκελος «$1» δεν υπάρχει σε αυτό το γραμματοκιβώτιο (φάκελοι: $2)', 'la carpeta «$1» no existe en este buzón (carpetas: $2)'],
  [/^the spam folder "(.*)" does not exist in this mailbox \(folders: (.*)\)$/, 'ο φάκελος ανεπιθύμητων «$1» δεν υπάρχει σε αυτό το γραμματοκιβώτιο (φάκελοι: $2)', 'la carpeta de spam «$1» no existe en este buzón (carpetas: $2)'],
  [/^the folder "(.*)" was rebuilt on the mail server during the check$/, 'ο φάκελος «$1» δημιουργήθηκε ξανά στον διακομιστή email κατά τη διάρκεια του ελέγχου', 'la carpeta «$1» se reconstruyó en el servidor de correo durante la comprobación'],
  [/^more than (\d+) new messages arrived in this mailbox during the check$/, 'έφτασαν περισσότερα από $1 νέα μηνύματα σε αυτό το γραμματοκιβώτιο κατά τη διάρκεια του ελέγχου', 'llegaron más de $1 mensajes nuevos a este buzón durante la comprobación'],
  [/^the folder "(.*)" is read-only for this user$/, 'ο φάκελος «$1» είναι μόνο για ανάγνωση για αυτόν τον χρήστη', 'la carpeta «$1» es de solo lectura para este usuario'],
  [/^the test message could not be deleted: (.*)$/, 'το δοκιμαστικό μήνυμα δεν διαγράφηκε: $1', 'no se pudo borrar el mensaje de prueba: $1'],
  [/^the mail server refused$/, `${SERVER_EL} αρνήθηκε`, `${SERVER_ES} se negó`],
  [/^it was not looked at before sending$/, 'δεν ελέγχθηκε πριν από την αποστολή', 'no se consultó antes del envío'],
  [/^unexpected error \((.*)\)$/, 'απρόσμενο σφάλμα ($1)', 'error inesperado ($1)'],
];
/** A mailbox reason in the reader's language; a reason nobody translated stays as written. */
export function localizeMailboxReason(reason: string, lang: Language): string {
  if (lang === 'en') return reason;
  for (const [pattern, el, es] of MAILBOX_REASONS) if (pattern.test(reason)) return reason.replace(pattern, lang === 'el' ? el : es);
  return reason;
}
const INBOX_MISSING =
  /^The form said the message was sent, but it did not reach the mailbox (\S+) within ([^.]+(?:\.\d+)?[a-z]+)\.(?: (\d+) other new messages? arrived in that time\.)?( A delivery failure notice that mentions the test did arrive\.)?( An automatic reply that quotes the test did arrive, but not the notification itself\.)?$/;
const INBOX_SPAM = /^The test message arrived in the spam folder "(.*)" of (\S+), not in "(.*)"\. Messages from real customers probably end up there too\.$/;
const INBOX_NOTICE = /^The test message arrived, but a delivery failure notice that quotes it arrived in the mailbox (\S+) too\. Another recipient of the form's mail is probably not receiving it\. The notice was left in the mailbox\.$/;
const INBOX_PROBLEM = /^The mailbox (\S+) could not be checked: (.*)\. This is a problem with the monitor's mailbox settings, not with the website\.$/;
const INBOX_VANISHED = /^Another program removed new mail from the mailbox (\S+) before JourneyGuard could read it.*$/;
const INBOX_NO_FIELD = /^No field of the form carries the test code.*$/;
const INBOX_TO_VISITOR = /^A message with the test code arrived in the mailbox (\S+), but it is addressed to (\S+), the visitor address.*$/;
const INBOX_UNCODED = /^A new message that mentions the test's visitor address (\S+) arrived in the mailbox (\S+), but it does not contain the test code.*$/;

const GREEK_ERRORS: [RegExp, Replacement][] = [
  [/^The page redirects in an endless loop \(ERR_TOO_MANY_REDIRECTS\): (\S+)$/, 'Η σελίδα ανακατευθύνει ασταμάτητα και δεν ανοίγει (ERR_TOO_MANY_REDIRECTS): $1'],
  [/^The site sends visitors to another address, which does not open: (\S+) \((\S+)\)$/, 'Η ιστοσελίδα στέλνει τους επισκέπτες σε άλλη διεύθυνση, που δεν ανοίγει: $1 ($2)'],
  [/^The shop is in "coming soon" mode.*$/, 'Το κατάστημα είναι σε λειτουργία «Έρχεται σύντομα»: οι επισκέπτες βλέπουν μια ανακοίνωση αντί για τη σελίδα'],
  [/^Element not visible after (.+?): checkout form$/, 'Η φόρμα του ταμείου δεν εμφανίστηκε μέσα σε $1'],
  [/^Element not visible after (.+?): email field of the checkout$/, 'Το πεδίο email του ταμείου δεν εμφανίστηκε μέσα σε $1'],
  [/^Element not visible after (.+?): product in the cart$/, 'Το προϊόν δεν εμφανίστηκε στη σελίδα του καλαθιού μέσα σε $1'],
  [/^The cart page is empty although the product was added.*$/, 'Η σελίδα του καλαθιού είναι άδεια, παρότι το προϊόν προστέθηκε: το καλάθι χάθηκε (συνήθως λόγω caching στις σελίδες καλαθιού/ταμείου ή προβλήματος με cookies)'],
  [/^The shop said that the product was added, but the cart is empty.*$/, 'Το κατάστημα είπε ότι το προϊόν προστέθηκε, αλλά το καλάθι είναι άδειο: το κατάστημα δεν κρατά το καλάθι'],
  [/^Clicked "add to cart" but the cart is still empty: the shop answered with an error \(HTTP (\d+)\)$/, 'Πατήθηκε η «Προσθήκη στο καλάθι», αλλά το καλάθι έμεινε άδειο: το κατάστημα απάντησε με σφάλμα (HTTP $1)'],
  [/^The order button stays locked: the checkout asks the shop for the total and gets an error \(HTTP (\d+) on (\S+)\)$/, 'Το κουμπί της παραγγελίας μένει κλειδωμένο: το ταμείο ζητά το σύνολο από το κατάστημα και παίρνει σφάλμα (HTTP $1 στο $2)'],
  [/^The order button stays locked: the checkout was still loading after (.+)$/, 'Το κουμπί της παραγγελίας μένει κλειδωμένο: το ταμείο φόρτωνε ακόμη μετά από $1'],
  [/^The first products on the shop page are sold out, .*$/, 'Τα πρώτα προϊόντα στη σελίδα του καταστήματος είναι εξαντλημένα και το JourneyGuard δεν βρήκε κάποιο που να μπαίνει στο καλάθι. Ορίστε στο productUrl ένα διαθέσιμο προϊόν.'],
  [/^No product is in stock and purchasable \(the product is sold out\)$/, 'Το προϊόν του ελέγχου είναι εξαντλημένο'],
  [/^Clicked "add to cart" but the cart is still empty: the shop says "(.*)"$/, 'Πατήθηκε η «Προσθήκη στο καλάθι», αλλά το καλάθι έμεινε άδειο: το κατάστημα λέει «$1»'],
  [/^The product asks the customer to fill in a field.*$/, 'Το προϊόν ζητά από τον πελάτη να συμπληρώσει ένα πεδίο πριν μπει στο καλάθι, και το JourneyGuard δεν μπορεί να ξέρει τι να γράψει. Ορίστε στο productUrl ένα προϊόν χωρίς τέτοιο πεδίο.'],
  [/^The shop shows its products but does not sell them to visitors.*$/, 'Το κατάστημα δείχνει τα προϊόντα του, αλλά δεν τα πουλά σε επισκέπτες (π.χ. «συνδεθείτε για να δείτε τιμές» ή λειτουργία καταλόγου), οπότε ο έλεγχος ως επισκέπτης σταματά εδώ. Το JourneyGuard δεν συνδέεται ποτέ σε λογαριασμό.'],
  [/^The product shows its price but no add-to-cart button, .*$/, 'Το προϊόν δείχνει την τιμή του αλλά όχι κουμπί «Προσθήκη στο καλάθι», και δίπλα του υπάρχει σύνδεσμος για σύνδεση στον λογαριασμό. Είτε το κατάστημα πουλά μόνο σε πελάτες με λογαριασμό, είτε λείπει το κουμπί.'],
  [/^The checkout comes in several steps, and a script of the page did not load: (\S+) \((.*?)\)\. .*$/, 'Το ταμείο έχει πολλά βήματα και ένα script της σελίδας δεν φορτώθηκε: $1 ($2). Το JourneyGuard δεν πατά «Επόμενο», οπότε δεν μπορεί να πει αν οι πελάτες προχωρούν από το πρώτο βήμα.'],
  [/^The checkout shows no button to place the order.*$/, 'Το ταμείο δεν δείχνει κουμπί για την ολοκλήρωση της παραγγελίας, οπότε κανείς δεν μπορεί να παραγγείλει'],
  [/^The button that sends the order is hidden, and something else stands in its place\..*$/, 'Το κουμπί που στέλνει την παραγγελία είναι κρυμμένο και στη θέση του υπάρχει κάτι άλλο. Το JourneyGuard δεν μπορεί να πει αν είναι κουμπί κάποιου τρόπου πληρωμής, οπότε δεν ξέρει αν οι πελάτες μπορούν να παραγγείλουν.'],
  [/^The button that sends the order is hidden by itself in a step of the checkout that is not open yet\..*$/, 'Το κουμπί που στέλνει την παραγγελία είναι κρυμμένο με δικό του κανόνα, σε βήμα του ταμείου που δεν έχει ανοίξει ακόμη. Το JourneyGuard δεν μπορεί να πει αν εμφανίζεται όταν ο πελάτης φτάσει σε εκείνο το βήμα.'],
  [/^The shop offers no payment method while the customer has given no address.*$/, 'Το κατάστημα δεν προσφέρει τρόπο πληρωμής όσο ο πελάτης δεν έχει δώσει διεύθυνση, ούτε για μια συνηθισμένη διεύθυνση στη Λευκωσία, την Αθήνα ή τη Μαδρίτη, οπότε το JourneyGuard δεν μπορεί να πει αν οι πελάτες μπορούν να πληρώσουν.'],
  [/^The shop offers no payment method to a customer in (\S+), the country it chose for this visit, but it does in (.+), so JourneyGuard.*$/, 'Το κατάστημα δεν προσφέρει τρόπο πληρωμής σε πελάτη στη χώρα $1, που διάλεξε το ίδιο για αυτή την επίσκεψη, αλλά προσφέρει σε άλλη διεύθυνση: $2. Το JourneyGuard δεν μπορεί να πει αν οι δικοί σας πελάτες μπορούν να πληρώσουν.'],
  [/^JourneyGuard found no button on the cart page that leads to the checkout, and there is no page.*$/, 'Το JourneyGuard δεν βρήκε στη σελίδα του καλαθιού κουμπί που οδηγεί στο ταμείο, και δεν υπάρχει σελίδα στη συνηθισμένη διεύθυνση /checkout/, οπότε το ταμείο δεν ελέγχθηκε. Αν το κουμπί λείπει επίτηδες, ορίστε στο checkoutPath τη διεύθυνση του ταμείου.'],
  [/^JourneyGuard found no button on the cart page that leads to the checkout\..*$/, 'Το JourneyGuard δεν βρήκε στη σελίδα του καλαθιού κουμπί που οδηγεί στο ταμείο. Το ταμείο ανοίχτηκε απευθείας από τη δική του διεύθυνση.'],
  [/^The payment methods are on the checkout page, but a visitor does not see them.*$/, 'Οι τρόποι πληρωμής υπάρχουν στη σελίδα του ταμείου, αλλά ο επισκέπτης δεν τους βλέπει, οπότε το JourneyGuard δεν μπορεί να ξέρει αν οι πελάτες μπορούν να πληρώσουν.'],
  [/^No product is in stock and purchasable: the products have no price$/, 'Κανένα προϊόν δεν είναι διαθέσιμο για αγορά: τα προϊόντα δεν έχουν τιμή'],
  [/^The checkout cannot reach the shop: .*\(HTTP (\d+)\)$/, 'Το ταμείο δεν επικοινωνεί με το κατάστημα: τα αιτήματά του στο REST API (/wp-json/) απορρίπτονται (HTTP $1)'],
  [/^The shop offers no delivery option to (.+), so customers there cannot complete an order$/, 'Το κατάστημα δεν προσφέρει τρόπο αποστολής για $1, οπότε οι πελάτες εκεί δεν μπορούν να ολοκληρώσουν παραγγελία'],
  [/^The shop offers no delivery option to (.+), so this order could not be completed there\..*$/, 'Το κατάστημα δεν προσφέρει τρόπο αποστολής για $1, οπότε αυτή η παραγγελία δεν θα μπορούσε να ολοκληρωθεί εκεί. Αν στέλνετε μόνο σε ορισμένες περιοχές, ορίστε στο deliverTo μια διεύθυνση στην οποία στέλνετε.'],
  [/^The option deliverTo \("(.*)"\) is not an address.*$/, 'Η επιλογή deliverTo («$1») δεν είναι διεύθυνση που καταλαβαίνει το JourneyGuard. Γράψτε τον κωδικό της χώρας και έναν ταχυδρομικό κώδικα, π.χ. «CY 1065».'],
  [/^The shop did not accept the address of the option deliverTo \("(.*)"\).*$/, 'Το κατάστημα δεν δέχτηκε τη διεύθυνση της επιλογής deliverTo («$1»), οπότε η αποστολή δεν ελέγχθηκε.'],
  [/^The shop does not accept this cart at checkout: "(.*)"\..*$/, 'Το κατάστημα δεν δέχεται αυτό το καλάθι στο ταμείο: «$1». Ορίστε στο productUrl ένα προϊόν που αγοράζεται μόνο του, π.χ. ένα ακριβότερο.'],
  [/^Checkout refuses the cart: .*$/, 'Το ταμείο απορρίπτει το καλάθι: λέει ότι υπάρχουν προβλήματα με τα προϊόντα του'],
  [/^The checkout button opens (\S+), and there is no checkout on that page$/, 'Το κουμπί για το ταμείο ανοίγει τη σελίδα $1, και εκεί δεν υπάρχει ταμείο'],
  [/^The checkout form did not appear, because a script it needs did not load: (\S+) \((.*)\)$/, 'Η φόρμα του ταμείου δεν εμφανίστηκε, γιατί δεν φορτώθηκε ένα script που χρειάζεται: $1 ($2)'],
  [INBOX_MISSING, (_m, user, wait, seen, bounce, reply) =>
    `Η φόρμα είπε ότι το μήνυμα στάλθηκε, αλλά δεν έφτασε στο γραμματοκιβώτιο ${user} μέσα σε ${wait}.${!seen ? '' : seen === '1' ? ' Στο ίδιο διάστημα έφτασε 1 άλλο νέο μήνυμα.' : ` Στο ίδιο διάστημα έφτασαν ${seen} άλλα νέα μηνύματα.`}${bounce ? ' Έφτασε όμως ειδοποίηση αποτυχίας παράδοσης που αναφέρει τη δοκιμή.' : ''}${reply ? ' Έφτασε αυτόματη απάντηση που παραθέτει τη δοκιμή, όχι όμως η ίδια η ειδοποίηση.' : ''}`],
  [INBOX_SPAM, 'Το δοκιμαστικό μήνυμα έφτασε στον φάκελο ανεπιθύμητων «$1» του $2 και όχι στον φάκελο «$3». Εκεί καταλήγουν πιθανότατα και τα μηνύματα των πραγματικών πελατών.'],
  [INBOX_NOTICE, 'Το δοκιμαστικό μήνυμα έφτασε, αλλά στο γραμματοκιβώτιο $1 έφτασε και μια ειδοποίηση αποτυχίας παράδοσης που το παραθέτει. Κάποιος άλλος παραλήπτης των email της φόρμας πιθανότατα δεν τα λαμβάνει. Η ειδοποίηση έμεινε στο γραμματοκιβώτιο.'],
  [INBOX_PROBLEM, (_m, user, reason) => `Δεν ήταν δυνατός ο έλεγχος του γραμματοκιβωτίου ${user}: ${localizeMailboxReason(reason, 'el')}. Το πρόβλημα βρίσκεται στις ρυθμίσεις γραμματοκιβωτίου του ελέγχου, όχι στην ιστοσελίδα.`],
  [INBOX_VANISHED, 'Άλλο πρόγραμμα αφαίρεσε νέα μηνύματα από το γραμματοκιβώτιο $1 πριν προλάβει να τα διαβάσει το JourneyGuard, οπότε δεν είναι γνωστό αν έφτασε το δοκιμαστικό μήνυμα. Χρησιμοποιήστε γραμματοκιβώτιο που δεν το αδειάζει άλλο πρόγραμμα.'],
  [INBOX_TO_VISITOR, 'Ένα μήνυμα με τον δοκιμαστικό κωδικό έφτασε στο γραμματοκιβώτιο $1, αλλά απευθύνεται στο $2, τη διεύθυνση επισκέπτη που έγραψε η δοκιμή στη φόρμα· μπορεί λοιπόν να είναι η αυτόματη απάντηση της φόρμας και όχι η ειδοποίηση προς τον ιδιοκτήτη. Ορίστε στην επιλογή «email» μια διεύθυνση που δεν παραδίδεται σε αυτό το γραμματοκιβώτιο.'],
  [INBOX_UNCODED, 'Στο γραμματοκιβώτιο $2 έφτασε νέο μήνυμα που αναφέρει τη διεύθυνση επισκέπτη της δοκιμής ($1), αλλά δεν περιέχει τον δοκιμαστικό κωδικό, οπότε το JourneyGuard δεν μπορεί να ξέρει αν είναι η ειδοποίηση της φόρμας. Φροντίστε το email που στέλνει η φόρμα να περιλαμβάνει το κείμενο του μηνύματος ή το θέμα, ή βάλτε {token} σε ένα πεδίο που περιλαμβάνεται σε αυτό.'],
  [INBOX_NO_FIELD, 'Κανένα πεδίο της φόρμας δεν μεταφέρει τον δοκιμαστικό κωδικό (η φόρμα δεν έχει πεδίο μηνύματος ή θέματος, η επιλογή «fields» αντικατέστησε το κείμενό τους, ή το πεδίο είναι πολύ μικρό για τον κωδικό), οπότε το γραμματοκιβώτιο δεν ελέγχθηκε. Βάλτε {token} σε μια τιμή της επιλογής «fields».'],
  [/^HTTP (\d+) on (\S+)$/, 'HTTP $1 στη σελίδα $2'],
  [/^The page is empty \(HTTP 200 on (\S+)\)$/, 'Η σελίδα είναι κενή (HTTP 200 στη σελίδα $1)'],
  [/^The page opens without its content: (\S+)$/, 'Η σελίδα ανοίγει χωρίς το περιεχόμενό της: $1'],
  [/^The homepage opens in place of (\S+)$/, 'Στη θέση της σελίδας $1 ανοίγει η αρχική σελίδα'],
  [/^The shop's own address (\S+) does not open \((.*)\), and all its links and buttons lead there\. JourneyGuard was given (\S+)$/, 'Η διεύθυνση $1 που χρησιμοποιεί το κατάστημα δεν ανοίγει ($2), και εκεί οδηγούν όλοι οι σύνδεσμοι και τα κουμπιά του. Στο JourneyGuard δόθηκε η $3'],
  [/^The page shows nothing but "(.*)" \(HTTP 200 on (\S+)\)$/, 'Η σελίδα δείχνει μόνο «$1» (HTTP 200 στη σελίδα $2)'],
  [/^Page did not load within (.+?): (\S+)$/, 'Η σελίδα δεν φόρτωσε μέσα σε $1: $2'],
  [/^Could not open (\S+): (.*)$/, 'Δεν ήταν δυνατό να ανοίξει η σελίδα $1: $2'],
  [/^Element not visible after (.+?): (.+)$/, 'Το στοιχείο δεν εμφανίστηκε μέσα σε $1: $2'],
  [/^Element is still visible: (.+)$/, 'Το στοιχείο εμφανίζεται ακόμη: $1'],
  [/^Text "(.*)" did not appear within (.+)$/, 'Το κείμενο «$1» δεν εμφανίστηκε μέσα σε $2'],
  [/^Text "(.*)" did not appear in (.+)$/, 'Το κείμενο «$1» δεν εμφανίστηκε στο $2'],
  [/^Unexpected text on page: "(.*)"$/, 'Εμφανίστηκε κείμενο που δεν έπρεπε: «$1»'],
  [/^URL (\S+) does not match (.+)$/, 'Η διεύθυνση $1 δεν ταιριάζει με το $2'],
  [/^The page stopped responding during this step \(no result after (\d+)s\)$/, 'Η σελίδα σταμάτησε να αποκρίνεται σε αυτό το βήμα (κανένα αποτέλεσμα μετά από $1 δευτερόλεπτα)'],
  [/^Page shows an error: (.+)$/, (_m, what) => `Η σελίδα εμφανίζει σφάλμα: ${ERROR_PAGES[what!]?.[0] ?? what}`],
  [/^(\d+) script\/style file\(s\) failed to load, e\.g\. (\S+) \((.*)\)$/, (_m, n, url, why) => `Δεν φόρτωσ${n === '1' ? 'ε 1 αρχείο' : `αν ${n} αρχεία`} script/style, π.χ. ${url} (${why})`],
  [/^Clicked "add to cart" but the cart is still empty$/, 'Πατήθηκε η «Προσθήκη στο καλάθι», αλλά το καλάθι έμεινε άδειο'],
  [/^No confirmation that the product was added to the cart$/, 'Δεν εμφανίστηκε επιβεβαίωση ότι το προϊόν μπήκε στο καλάθι'],
  [/^The product options could not be selected.*$/, 'Δεν ήταν δυνατό να επιλεγούν οι επιλογές του προϊόντος: το κουμπί «Προσθήκη στο καλάθι» έμεινε ανενεργό'],
  [/^The checkout page is cut off where the checkout form belongs.*$/, 'Η σελίδα του ταμείου κόβεται εκεί που θα έπρεπε να είναι η φόρμα: ο server σταμάτησε πριν ολοκληρώσει τη σελίδα (συνήθως ένα πρόσθετο που τερματίζει τη σελίδα πρόωρα ή σφάλμα PHP)'],
  [/^Checkout sent us back to an empty cart.*$/, 'Το ταμείο οδήγησε πίσω σε άδειο καλάθι: το καλάθι χάθηκε (συνήθως λόγω caching στις σελίδες καλαθιού/ταμείου ή προβλήματος με τα cookies)'],
  [/^Checkout says there are no available payment methods$/, 'Το ταμείο λέει ότι δεν υπάρχουν διαθέσιμοι τρόποι πληρωμής'],
  [/^Checkout shows no payment method to choose$/, 'Το ταμείο δεν εμφανίζει κανέναν τρόπο πληρωμής'],
  [/^Payment methods section did not appear on checkout$/, 'Η ενότητα πληρωμής δεν εμφανίστηκε στο ταμείο'],
  [/^Expected payment method is missing: (.+) \(offered: (.*)\)$/, 'Λείπει ο τρόπος πληρωμής: $1 (διαθέσιμοι: $2)'],
  [/^No product is (?:in stock and purchasable|available for sale).*$/, 'Κανένα προϊόν δεν είναι διαθέσιμο για αγορά'],
  [/^No products found on (\S+)$/, 'Δεν βρέθηκαν προϊόντα στη σελίδα $1'],
  [/^The store has no published products$/, 'Το κατάστημα δεν έχει δημοσιευμένα προϊόντα'],
  [/^The page (\S+) is password-protected in WordPress.*$/, 'Η σελίδα $1 είναι προστατευμένη με κωδικό στο WordPress, οπότε οι πελάτες δεν μπορούν να προχωρήσουν'],
  [/^The store is password-protected.*$/, 'Το κατάστημα προστατεύεται με κωδικό, οπότε οι πελάτες δεν μπορούν να το δουν'],
  [/^Could not list products \(\/products\.json did not answer\)$/, 'Δεν ήταν δυνατή η λίστα προϊόντων (το /products.json δεν απάντησε)'],
  [/^Could not list products \(\/products\.json returned HTTP (\d+)\)$/, 'Δεν ήταν δυνατή η λίστα προϊόντων (το /products.json απάντησε HTTP $1)'],
  [/^Shopify showed a bot challenge on checkout.*$/, 'Το Shopify εμφάνισε έλεγχο κατά των ρομπότ στο ταμείο, οπότε ο έλεγχος δεν μπόρεσε να συνεχίσει'],
  [/^Expected the checkout, but landed on (\S+)$/, 'Αναμενόταν το ταμείο, αλλά άνοιξε η σελίδα $1'],
  [/^Payment section not detected.*$/, 'Δεν εντοπίστηκε η ενότητα πληρωμής· ελέγξτε τη με το χέρι'],
  [/^No product can be added to the cart directly.*$/, 'Κανένα προϊόν δεν μπαίνει απευθείας στο καλάθι (μόνο εξωτερικά ή ομαδοποιημένα προϊόντα). Ορίστε στο productUrl ένα προϊόν που αγοράζουν οι πελάτες από εδώ.'],
  [/^The form could not send the message: (.+)$/, 'Η φόρμα δεν μπόρεσε να στείλει το μήνυμα: $1'],
  [/^No confirmation message appeared after sending the form$/, 'Δεν εμφανίστηκε μήνυμα επιβεβαίωσης μετά την αποστολή της φόρμας'],
  [/^Confirmation text "(.*)" did not appear$/, 'Δεν εμφανίστηκε το κείμενο επιβεβαίωσης «$1»'],
  [/^No contact form found on (\S+)$/, 'Δεν βρέθηκε φόρμα επικοινωνίας στη σελίδα $1'],
  [/^No form matching (.+) on (\S+)$/, 'Δεν βρέθηκε φόρμα $1 στη σελίδα $2'],
  [/^SSL certificate expires in (\d+) day\(s\)$/, (_m, d) => `Το πιστοποιητικό SSL λήγει ${d === '0' ? 'σήμερα' : d === '1' ? 'αύριο' : `σε ${d} ημέρες`}`],
  [/^SSL certificate expired (\d+) day\(s\) ago$/, (_m, d) => `Το πιστοποιητικό SSL έληξε πριν από ${days(d)}`],
  [/^Site is not served over HTTPS$/, 'Η ιστοσελίδα δεν χρησιμοποιεί HTTPS'],
  [/^The form has a CAPTCHA.*$/, 'Η φόρμα έχει CAPTCHA, οπότε κανένα ρομπότ (ούτε το JourneyGuard) δεν μπορεί να την υποβάλει. Ορίστε submit: false για έλεγχο χωρίς αποστολή, ή χρησιμοποιήστε test key του CAPTCHA σε δοκιμαστικό αντίγραφο του site.'],
  [/^The form's anti-spam or anti-robot check rejected the test \("(.*)"\).*$/, 'Ο έλεγχος anti-spam/anti-robot της φόρμας απέρριψε τη δοκιμή («$1»), οπότε δεν στάλθηκε τίποτα. Επιτρέψτε τη διεύθυνση IP του JourneyGuard στις ρυθμίσεις anti-spam ή ορίστε submit: false, και στείλτε ένα μήνυμα με το χέρι για να βεβαιωθείτε ότι οι πραγματικοί επισκέπτες δεν μπλοκάρονται.'],
  [/^The form treated the test message as spam.*$/, 'Η φόρμα θεώρησε το δοκιμαστικό μήνυμα spam (το μπλόκαρε plugin anti-spam). Επιτρέψτε τη διεύθυνση IP του JourneyGuard στο plugin και βεβαιωθείτε ότι δεν απορρίπτονται πραγματικά μηνύματα.'],
  [/^The form rejected the test input(?:: "(.*)")?\..*$/, (_m, msg) => `Η φόρμα απέρριψε τα δοκιμαστικά στοιχεία${msg ? ` («${msg}»)` : ''}. Ορίστε τι να συμπληρώνεται με την επιλογή «fields».`],
  [/^(.+) blocked the monitor \(HTTP (\d+)\) on (\S+)\..*$/, (_m, who, status, url) =>
    `${who === 'Rate limiting' ? 'Ο περιορισμός αιτημάτων (rate limiting) του server' : who === 'A firewall' ? 'Κάποιο firewall' : `Το ${who}`} μπλόκαρε τον έλεγχο (HTTP ${status}) στη σελίδα ${url}. Επιτρέψτε τη διεύθυνση IP του server όπου τρέχει το JourneyGuard, ή ένα μυστικό header που ορίζετε για το site στο «headers».`],
  [/^Something on the page covers the (.+), so it could not be clicked \((.*)\)\..*$/, (_m, name, el) => `Κάτι στη σελίδα καλύπτει το ${label(name)} και δεν μπορεί να πατηθεί (${el}). Συνήθως είναι cookie banner ή pop-up που δεν έκλεισε.`],
  [/^The cart total is zero.*$/, 'Το σύνολο του καλαθιού είναι μηδέν, οπότε το ταμείο δεν ζητά πληρωμή. Ορίστε productUrl σε προϊόν με τιμή για να ελέγχονται οι τρόποι πληρωμής.'],
  [/^This product loads its options on demand.*$/, 'Το προϊόν φορτώνει τις επιλογές του δυναμικά, οπότε δεν φαίνεται ποιος συνδυασμός είναι διαθέσιμος. Ορίστε productUrl σε απλό προϊόν.'],
  [/^The shop requires customers to log in before checkout.*$/, 'Το κατάστημα ζητά από τους πελάτες να συνδεθούν πριν από το ταμείο, οπότε ο έλεγχος ως επισκέπτης σταματά εδώ. Η φόρμα του ταμείου και οι τρόποι πληρωμής δεν ελέγχθηκαν: το JourneyGuard δεν συνδέεται ποτέ.'],
  [/^The shop is in maintenance mode, so visitors only see a \"back soon\" page \(HTTP 503 on (\S+)\)$/, 'Το κατάστημα είναι σε λειτουργία συντήρησης, οπότε οι επισκέπτες βλέπουν μόνο μια σελίδα «επιστρέφουμε σύντομα» (HTTP 503 στη σελίδα $1)'],
  [/^The shop is in catalog mode.*$/, 'Το κατάστημα είναι σε λειτουργία καταλόγου: τα προϊόντα εμφανίζονται, αλλά κανείς δεν μπορεί να τα αγοράσει'],
  [/^The shop shows its prices only to customers who are logged in.*$/, 'Το κατάστημα δείχνει τις τιμές του μόνο σε συνδεδεμένους πελάτες, οπότε ένας επισκέπτης δεν μπορεί να αγοράσει τίποτα και ο έλεγχος σταματά εδώ. Το καλάθι, το ταμείο και οι τρόποι πληρωμής δεν ελέγχθηκαν: το JourneyGuard δεν συνδέεται ποτέ.'],
  [/^This shop runs PrestaShop 1\.6 or older.*$/, 'Το κατάστημα έχει PrestaShop 1.6 ή παλαιότερο. Ο έλεγχος prestashop χρειάζεται έκδοση 1.7 ή νεότερη, οπότε η αγορά δεν ελέγχθηκε.'],
  [/^The product set in productUrl is sold out$/, 'Το προϊόν που έχει οριστεί στο productUrl έχει εξαντληθεί'],
  [/^This product has to be personalised.*$/, 'Το προϊόν πρέπει να εξατομικευτεί πριν αγοραστεί, και το JourneyGuard δεν συμπληρώνει τέτοια πεδία. Ορίστε στο productUrl ένα προϊόν χωρίς εξατομίκευση.'],
  [/^JourneyGuard could not find a product in this shop.*$/, 'Το JourneyGuard δεν μπόρεσε να βρει μόνο του προϊόν σε αυτό το κατάστημα. Ορίστε στο productUrl ένα προϊόν που αγοράζουν οι πελάτες από εδώ.'],
  [/^None of the (\d+) products JourneyGuard looked at.*$/, 'Κανένα από τα $1 προϊόντα που εξέτασε το JourneyGuard δεν μπορεί να αγοραστεί αυτή τη στιγμή, αλλά ίσως υπάρχουν άλλα. Ορίστε στο productUrl ένα προϊόν που είναι πάντα διαθέσιμο.'],
  [/^JourneyGuard could not tell which combination.*$/, 'Το JourneyGuard δεν μπόρεσε να καταλάβει ποιος συνδυασμός επιλογών του προϊόντος είναι διαθέσιμος. Ορίστε στο productUrl ένα προϊόν με λιγότερες επιλογές.'],
  [/^The product page has no add-to-cart button$/, 'Η σελίδα του προϊόντος δεν έχει κουμπί «Προσθήκη στο καλάθι»'],
  [/^The address in productUrl does not open a product page.*$/, 'Η διεύθυνση στο productUrl δεν ανοίγει σελίδα προϊόντος (το προϊόν ίσως αφαιρέθηκε ή απενεργοποιήθηκε)'],
  [/^The add-to-cart request failed \(HTTP (\d+)\)$/, 'Το αίτημα προσθήκης στο καλάθι απέτυχε (HTTP $1)'],
  [/^The shop refused to add the product to the cart: \"(.*)\"$/, 'Το κατάστημα αρνήθηκε να προσθέσει το προϊόν στο καλάθι: «$1»'],
  [/^The product was added, but the cart page is empty.*$/, 'Το προϊόν προστέθηκε, αλλά η σελίδα του καλαθιού είναι άδεια: το καλάθι χάθηκε (συνήθως λόγω caching στη σελίδα του καλαθιού ή προβλήματος με τα cookies)'],
  [/^The cart is below the minimum order amount.*$/, 'Το καλάθι είναι κάτω από το ελάχιστο ποσό παραγγελίας του καταστήματος, οπότε το ταμείο δεν ανοίγει με αυτό το προϊόν. Ορίστε στο productUrl ένα ακριβότερο προϊόν.'],
  [/^The checkout page opens without the checkout form.*$/, 'Η σελίδα του ταμείου ανοίγει χωρίς τη φόρμα του ταμείου, οπότε κανείς δεν μπορεί να παραγγείλει'],
  [/^No list of this shop shows a product.*$/, 'Καμία λίστα του καταστήματος δεν δείχνει προϊόν, οπότε η αγορά δεν ελέγχθηκε. Αν τα προϊόντα σας εξαφανίστηκαν, δείτε το κατάστημα τώρα. Αν πουλά με άλλον τρόπο, ορίστε στο productUrl ένα προϊόν που αγοράζουν οι πελάτες από εδώ.'],
  [/^The checkout form has no button to go on.*$/, 'Η φόρμα του ταμείου δεν έχει κουμπί συνέχειας που να γνωρίζει το JourneyGuard (ίσως το θέμα εμφάνισης έχει δικό του), οπότε το ταμείο δεν ελέγχθηκε. Αναφέρετέ το, ώστε να αναγνωρίζεται.'],
  [/^The checkout page has a form JourneyGuard does not know.*$/, 'Η σελίδα του ταμείου έχει φόρμα που το JourneyGuard δεν γνωρίζει (πιθανότατα από πρόσθετο ταμείου), οπότε δεν ελέγχθηκε. Αναφέρετέ το, ώστε να αναγνωρίζεται.'],
  [/^The checkout sends customers back to the cart(?:: \"(.*)\")?$/, (_m, said) => `Το ταμείο στέλνει τους πελάτες πίσω στο καλάθι${said ? `: «${said}»` : ''}`],
  [/^The checkout did not accept the test guest: \"(.*)\"\. .*$/, 'Το ταμείο δεν δέχτηκε τον δοκιμαστικό πελάτη: «$1». Αλλάξτε τα στοιχεία του με την επιλογή «guest».'],
  [/^Buying in this shop needs an account with a password.*$/, 'Η αγορά σε αυτό το κατάστημα χρειάζεται λογαριασμό με κωδικό, και το JourneyGuard δεν δημιουργεί ποτέ λογαριασμούς, οπότε οι τρόποι πληρωμής δεν ελέγχθηκαν.'],
  [/^The checkout asks for details JourneyGuard does not have: (.+)\. Add them.*$/, 'Το ταμείο ζητά στοιχεία που δεν έχει το JourneyGuard: $1. Προσθέστε τα με την επιλογή «guest».'],
  [/^The checkout does not go on after \"Continue\"$/, 'Το ταμείο δεν προχωρά μετά το «Συνέχεια»'],
  [/^Checkout offers no way of delivery for the test address$/, 'Το ταμείο δεν προσφέρει κανέναν τρόπο αποστολής για τη δοκιμαστική διεύθυνση'],
  [/^The checkout shows payment methods but no order button$/, 'Το ταμείο δείχνει τρόπους πληρωμής αλλά όχι κουμπί παραγγελίας'],
  [/^The product page has no add-to-cart button JourneyGuard knows.*$/, 'Η σελίδα του προϊόντος δεν έχει κουμπί «Προσθήκη στο καλάθι» που να γνωρίζει το JourneyGuard (ίσως το θέμα έχει δικό του, ή το κρύβει κάποια επέκταση καταλόγου), οπότε η αγορά δεν ελέγχθηκε. Αναφέρετέ το, ώστε να αναγνωρίζεται.'],
  [/^The shop asks for a choice JourneyGuard could not make.*$/, 'Το κατάστημα ζητά μια επιλογή που το JourneyGuard δεν μπόρεσε να κάνει σε αυτό το προϊόν. Ορίστε στο productUrl ένα προϊόν χωρίς υποχρεωτικές επιλογές.'],
  [/^The add-to-cart request failed: the shop answered with its error page$/, 'Το αίτημα προσθήκης στο καλάθι απέτυχε: το κατάστημα απάντησε με τη σελίδα σφάλματός του'],
  [/^None of the (\d+) product pages JourneyGuard looked at has an add-to-cart button.*$/, 'Καμία από τις $1 σελίδες προϊόντων που εξέτασε το JourneyGuard δεν έχει κουμπί «Προσθήκη στο καλάθι», οπότε κανείς δεν μπορεί να αγοράσει'],
  [/^The shop does not open the checkout for the product JourneyGuard chose: "(.*)"\. Set.*$/, 'Το κατάστημα δεν ανοίγει το ταμείο για το προϊόν που διάλεξε το JourneyGuard: «$1». Ορίστε στο productUrl ένα προϊόν που μπορεί να παραγγελθεί μόνο του.'],
  [/^The product tested is a subscription.*$/, 'Το προϊόν που ελέγχθηκε είναι συνδρομή, και το κατάστημα ζητά λογαριασμό για να αγοραστεί, οπότε ο έλεγχος ως επισκέπτης σταματά εδώ. Ορίστε στο productUrl ένα προϊόν χωρίς συνδρομή.'],
  [/^Not offered for the product tested, which is not shipped \(a download or a service\): (.+) \(offered: (.*)\)\. Shops offer.*$/, 'Δεν προσφέρεται για το προϊόν που ελέγχθηκε, το οποίο δεν αποστέλλεται (είναι αρχείο για λήψη ή υπηρεσία): $1 (διαθέσιμοι τρόποι πληρωμής: $2). Ορισμένοι τρόποι πληρωμής, όπως η αντικαταβολή, προσφέρονται μόνο για προϊόντα που αποστέλλονται. Ορίστε στο productUrl ένα τέτοιο προϊόν.'],
  [/^The product tested is not shipped.*$/, 'Το προϊόν που ελέγχθηκε δεν αποστέλλεται (είναι αρχείο για λήψη ή υπηρεσία), και το κατάστημα ζητά λογαριασμό για να αγοραστεί, οπότε ο έλεγχος ως επισκέπτης σταματά εδώ. Ορίστε στο productUrl ένα προϊόν που αποστέλλεται.'],
  [/^The shop's own address is (\S+), but JourneyGuard was given (\S+)\. OpenCart.*$/, 'Η διεύθυνση του καταστήματος είναι $1, αλλά στο JourneyGuard δόθηκε η $2. Το OpenCart κρατά το καλάθι μόνο στη δική του διεύθυνση, οπότε η αγορά δεν ελέγχθηκε. Βάλτε την $1 ως διεύθυνση του site.'],
  [/^The shop answers so slowly.*$/, 'Το κατάστημα απαντά τόσο αργά που το JourneyGuard δεν πρόλαβε να βρει προϊόν για αγορά. Ορίστε στο productUrl ένα προϊόν που είναι πάντα διαθέσιμο, ώστε να μη χρειάζεται αναζήτηση.'],
];

const SPANISH_ERRORS: [RegExp, Replacement][] = [
  [/^The page redirects in an endless loop \(ERR_TOO_MANY_REDIRECTS\): (\S+)$/, 'La página redirige sin fin y no se abre (ERR_TOO_MANY_REDIRECTS): $1'],
  [/^The site sends visitors to another address, which does not open: (\S+) \((\S+)\)$/, 'El sitio envía a los visitantes a otra dirección, que no se abre: $1 ($2)'],
  [/^The shop is in "coming soon" mode.*$/, 'La tienda está en modo «Próximamente»: los visitantes ven un anuncio en lugar de la página'],
  [/^Element not visible after (.+?): checkout form$/, 'El formulario de compra no apareció en $1'],
  [/^Element not visible after (.+?): email field of the checkout$/, 'El campo de correo del formulario de compra no apareció en $1'],
  [/^Element not visible after (.+?): product in the cart$/, 'El producto no apareció en la página del carrito en $1'],
  [/^The cart page is empty although the product was added.*$/, 'La página del carrito está vacía aunque el producto se añadió: se perdió el carrito (normalmente por la caché de las páginas de carrito y pago o por las cookies)'],
  [/^The shop said that the product was added, but the cart is empty.*$/, 'La tienda dijo que el producto se había añadido, pero el carrito está vacío: la tienda no guarda el carrito'],
  [/^Clicked "add to cart" but the cart is still empty: the shop answered with an error \(HTTP (\d+)\)$/, 'Se pulsó «añadir al carrito», pero el carrito sigue vacío: la tienda respondió con un error (HTTP $1)'],
  [/^The order button stays locked: the checkout asks the shop for the total and gets an error \(HTTP (\d+) on (\S+)\)$/, 'El botón de pedido sigue bloqueado: la página de pago pide el total a la tienda y recibe un error (HTTP $1 en $2)'],
  [/^The order button stays locked: the checkout was still loading after (.+)$/, 'El botón de pedido sigue bloqueado: la página de pago seguía cargando después de $1'],
  [/^The first products on the shop page are sold out, .*$/, 'Los primeros productos de la página de la tienda están agotados y JourneyGuard no encontró ninguno que pudiera añadir al carrito. Indica en productUrl un producto en existencias.'],
  [/^No product is in stock and purchasable \(the product is sold out\)$/, 'El producto de la comprobación está agotado'],
  [/^Clicked "add to cart" but the cart is still empty: the shop says "(.*)"$/, 'Se pulsó «añadir al carrito», pero el carrito sigue vacío: la tienda dice «$1»'],
  [/^The product asks the customer to fill in a field.*$/, 'El producto pide al cliente que rellene un campo antes de añadirlo al carrito, y JourneyGuard no puede saber qué escribir. Indica en productUrl un producto sin ese campo.'],
  [/^The shop shows its products but does not sell them to visitors.*$/, 'La tienda muestra sus productos, pero no los vende a visitantes (por ejemplo, «inicia sesión para ver los precios» o modo catálogo), así que la comprobación como invitado se detiene aquí. JourneyGuard nunca inicia sesión.'],
  [/^The product shows its price but no add-to-cart button, .*$/, 'El producto muestra su precio pero no el botón de añadir al carrito, y junto a él hay un enlace para iniciar sesión. O la tienda solo vende a clientes con cuenta, o falta el botón.'],
  [/^The checkout comes in several steps, and a script of the page did not load: (\S+) \((.*?)\)\. .*$/, 'El proceso de compra tiene varios pasos y no se cargó un script de la página: $1 ($2). JourneyGuard no pulsa «siguiente», así que no puede saber si los clientes pasan del primer paso.'],
  [/^The checkout shows no button to place the order.*$/, 'El proceso de compra no muestra ningún botón para realizar el pedido, así que nadie puede comprar'],
  [/^The button that sends the order is hidden, and something else stands in its place\..*$/, 'El botón que envía el pedido está oculto y en su lugar hay otra cosa. JourneyGuard no puede saber si es un botón de un método de pago, así que no sabe si los clientes pueden hacer pedidos.'],
  [/^The button that sends the order is hidden by itself in a step of the checkout that is not open yet\..*$/, 'El botón que envía el pedido está oculto por sí mismo en un paso del proceso de compra que aún no está abierto. JourneyGuard no puede saber si aparece cuando el cliente llega a ese paso.'],
  [/^The shop offers no payment method while the customer has given no address.*$/, 'La tienda no ofrece ningún método de pago mientras el cliente no haya dado una dirección, ni para una dirección normal de Nicosia, Atenas o Madrid, así que JourneyGuard no puede saber si los clientes pueden pagar.'],
  [/^The shop offers no payment method to a customer in (\S+), the country it chose for this visit, but it does in (.+), so JourneyGuard.*$/, 'La tienda no ofrece ningún método de pago a un cliente de $1, el país que ella misma eligió para esta visita, pero sí en otra dirección: $2. JourneyGuard no puede saber si tus clientes pueden pagar.'],
  [/^JourneyGuard found no button on the cart page that leads to the checkout, and there is no page.*$/, 'JourneyGuard no encontró en la página del carrito ningún botón que lleve a finalizar la compra y no hay ninguna página en la dirección habitual /checkout/, así que el proceso de compra no se comprobó. Si el botón falta a propósito, indica en checkoutPath la dirección del proceso de compra.'],
  [/^JourneyGuard found no button on the cart page that leads to the checkout\..*$/, 'JourneyGuard no encontró en la página del carrito ningún botón que lleve a finalizar la compra. El proceso de compra se abrió directamente en su propia dirección.'],
  [/^The payment methods are on the checkout page, but a visitor does not see them.*$/, 'Los métodos de pago están en la página de pago, pero un visitante no los ve, así que JourneyGuard no puede saber si los clientes pueden pagar.'],
  [/^No product is in stock and purchasable: the products have no price$/, 'No hay ningún producto disponible para comprar: los productos no tienen precio'],
  [/^The checkout cannot reach the shop: .*\(HTTP (\d+)\)$/, 'El proceso de compra no puede comunicarse con la tienda: sus solicitudes a la API REST (/wp-json/) son rechazadas (HTTP $1)'],
  [/^The shop offers no delivery option to (.+), so customers there cannot complete an order$/, 'La tienda no ofrece ninguna opción de envío a $1, así que los clientes de allí no pueden completar un pedido'],
  [/^The shop offers no delivery option to (.+), so this order could not be completed there\..*$/, 'La tienda no ofrece ninguna opción de envío a $1, así que este pedido no podría completarse allí. Si solo envías a ciertas zonas, indica en deliverTo una dirección a la que envíes.'],
  [/^The option deliverTo \("(.*)"\) is not an address.*$/, 'La opción deliverTo («$1») no es una dirección que JourneyGuard entienda. Escribe el código del país y un código postal, por ejemplo «CY 1065».'],
  [/^The shop did not accept the address of the option deliverTo \("(.*)"\).*$/, 'La tienda no aceptó la dirección de la opción deliverTo («$1»), así que no se pudo comprobar el envío.'],
  [/^The shop does not accept this cart at checkout: "(.*)"\..*$/, 'La tienda no acepta este carrito en el proceso de compra: «$1». Indica en productUrl un producto que se pueda comprar solo, por ejemplo uno más caro.'],
  [/^Checkout refuses the cart: .*$/, 'El proceso de compra rechaza el carrito: dice que hay problemas con sus productos'],
  [/^The checkout button opens (\S+), and there is no checkout on that page$/, 'El botón de compra abre $1, y en esa página no hay proceso de compra'],
  [/^The checkout form did not appear, because a script it needs did not load: (\S+) \((.*)\)$/, 'El formulario de compra no apareció, porque no se cargó un script que necesita: $1 ($2)'],
  [INBOX_MISSING, (_m, user, wait, seen, bounce, reply) =>
    `El formulario dijo que el mensaje se había enviado, pero no llegó al buzón ${user} en ${wait}.${!seen ? '' : seen === '1' ? ' En ese tiempo llegó otro mensaje nuevo.' : ` En ese tiempo llegaron otros ${seen} mensajes nuevos.`}${bounce ? ' Sí llegó un aviso de entrega fallida que menciona la prueba.' : ''}${reply ? ' Sí llegó una respuesta automática que cita la prueba, pero no la notificación.' : ''}`],
  [INBOX_SPAM, 'El mensaje de prueba llegó a la carpeta de spam «$1» de $2 y no a «$3». Es probable que los mensajes de los clientes reales también acaben allí.'],
  [INBOX_NOTICE, 'El mensaje de prueba llegó, pero al buzón $1 llegó también un aviso de entrega fallida que lo cita. Es probable que otro destinatario del correo del formulario no lo esté recibiendo. El aviso se dejó en el buzón.'],
  [INBOX_PROBLEM, (_m, user, reason) => `No se pudo comprobar el buzón ${user}: ${localizeMailboxReason(reason, 'es')}. Es un problema de los ajustes de buzón del monitor, no del sitio web.`],
  [INBOX_VANISHED, 'Otro programa retiró correo nuevo del buzón $1 antes de que JourneyGuard pudiera leerlo, así que no se sabe si llegó el mensaje de prueba. Usa un buzón que ningún otro programa vacíe.'],
  [INBOX_TO_VISITOR, 'Un mensaje con el código de prueba llegó al buzón $1, pero va dirigido a $2, la dirección de visitante que la prueba escribió en el formulario, así que puede ser la respuesta automática del formulario y no la notificación al propietario. Pon en la opción «email» una dirección que no se entregue en este buzón.'],
  [INBOX_UNCODED, 'Al buzón $2 llegó un mensaje nuevo que menciona la dirección de visitante de la prueba ($1), pero no contiene el código de prueba, así que JourneyGuard no puede saber si es la notificación del formulario. Haz que el correo que envía el formulario incluya el texto del mensaje o el asunto, o pon {token} en un campo que sí incluya.'],
  [INBOX_NO_FIELD, 'Ningún campo del formulario lleva el código de prueba (el formulario no tiene campo de mensaje ni de asunto, la opción «fields» sustituyó su texto, o el campo es demasiado corto para el código), así que no se comprobó el buzón. Pon {token} en un valor de la opción «fields».'],
  [/^HTTP (\d+) on (\S+)$/, 'HTTP $1 en la página $2'],
  [/^The page is empty \(HTTP 200 on (\S+)\)$/, 'La página está vacía (HTTP 200 en la página $1)'],
  [/^The page opens without its content: (\S+)$/, 'La página se abre sin su contenido: $1'],
  [/^The homepage opens in place of (\S+)$/, 'En lugar de $1 se abre la página de inicio'],
  [/^The shop's own address (\S+) does not open \((.*)\), and all its links and buttons lead there\. JourneyGuard was given (\S+)$/, 'La dirección propia de la tienda $1 no se abre ($2), y todos sus enlaces y botones llevan allí. A JourneyGuard se le dio $3'],
  [/^The page shows nothing but "(.*)" \(HTTP 200 on (\S+)\)$/, 'La página solo muestra «$1» (HTTP 200 en la página $2)'],
  [/^Page did not load within (.+?): (\S+)$/, 'La página no cargó en $1: $2'],
  [/^Could not open (\S+): (.*)$/, 'No se pudo abrir la página $1: $2'],
  [/^Element not visible after (.+?): (.+)$/, 'El elemento no apareció en $1: $2'],
  [/^Element is still visible: (.+)$/, 'El elemento sigue visible: $1'],
  [/^Text "(.*)" did not appear within (.+)$/, 'El texto «$1» no apareció en $2'],
  [/^Text "(.*)" did not appear in (.+)$/, 'El texto «$1» no apareció en $2'],
  [/^Unexpected text on page: "(.*)"$/, 'Apareció un texto que no debía: «$1»'],
  [/^URL (\S+) does not match (.+)$/, 'La dirección $1 no coincide con $2'],
  [/^The page stopped responding during this step \(no result after (\d+)s\)$/, 'La página dejó de responder en este paso (sin resultado tras $1 segundos)'],
  [/^Page shows an error: (.+)$/, (_m, what) => `La página muestra un error: ${ERROR_PAGES[what!]?.[1] ?? what}`],
  [/^(\d+) script\/style file\(s\) failed to load, e\.g\. (\S+) \((.*)\)$/, (_m, n, url, why) => `No ${n === '1' ? 'cargó 1 archivo' : `cargaron ${n} archivos`} de script/estilo, por ejemplo ${url} (${why})`],
  [/^Clicked "add to cart" but the cart is still empty$/, 'Se pulsó «añadir al carrito», pero el carrito sigue vacío'],
  [/^No confirmation that the product was added to the cart$/, 'No apareció confirmación de que el producto se añadiera al carrito'],
  [/^The product options could not be selected.*$/, 'No se pudieron elegir las opciones del producto: el botón «añadir al carrito» siguió desactivado'],
  [/^The checkout page is cut off where the checkout form belongs.*$/, 'La página del proceso de compra se corta donde debería estar el formulario: el servidor se detuvo antes de terminar la página (normalmente un complemento que cierra la página antes de tiempo o un error de PHP)'],
  [/^Checkout sent us back to an empty cart.*$/, 'El proceso de compra volvió a un carrito vacío: se perdió el carrito (normalmente por la caché de las páginas de carrito y pago o por las cookies)'],
  [/^Checkout says there are no available payment methods$/, 'El proceso de compra indica que no hay métodos de pago disponibles'],
  [/^Checkout shows no payment method to choose$/, 'El proceso de compra no muestra ningún método de pago'],
  [/^Payment methods section did not appear on checkout$/, 'La sección de métodos de pago no apareció en el proceso de compra'],
  [/^Expected payment method is missing: (.+) \(offered: (.*)\)$/, 'Falta el método de pago: $1 (disponibles: $2)'],
  [/^No product is (?:in stock and purchasable|available for sale).*$/, 'No hay ningún producto disponible para comprar'],
  [/^No products found on (\S+)$/, 'No se encontraron productos en $1'],
  [/^The store has no published products$/, 'La tienda no tiene productos publicados'],
  [/^The page (\S+) is password-protected in WordPress.*$/, 'La página $1 está protegida con contraseña en WordPress, así que los clientes no pueden continuar'],
  [/^The store is password-protected.*$/, 'La tienda está protegida con contraseña, así que los clientes no pueden verla'],
  [/^Shopify showed a bot challenge on checkout.*$/, 'Shopify mostró una comprobación contra robots en el pago, así que la comprobación no pudo continuar'],
  [/^Expected the checkout, but landed on (\S+)$/, 'Se esperaba el proceso de compra, pero se abrió $1'],
  [/^The form could not send the message: (.+)$/, 'El formulario no pudo enviar el mensaje: $1'],
  [/^No confirmation message appeared after sending the form$/, 'No apareció un mensaje de confirmación después de enviar el formulario'],
  [/^Confirmation text "(.*)" did not appear$/, 'No apareció el texto de confirmación «$1»'],
  [/^No contact form found on (\S+)$/, 'No se encontró ningún formulario de contacto en $1'],
  [/^No form matching (.+) on (\S+)$/, 'No se encontró el formulario $1 en $2'],
  [/^SSL certificate expires in (\d+) day\(s\)$/, (_m, d) => `El certificado SSL caduca ${d === '0' ? 'hoy' : d === '1' ? 'mañana' : `en ${d} días`}`],
  [/^SSL certificate expired (\d+) day\(s\) ago$/, (_m, d) => `El certificado SSL caducó hace ${d === '1' ? '1 día' : `${d} días`}`],
  [/^Site is not served over HTTPS$/, 'El sitio no se sirve mediante HTTPS'],
  [/^The form has a CAPTCHA.*$/, 'El formulario tiene un CAPTCHA, así que ningún robot (tampoco JourneyGuard) puede enviarlo. Usa submit: false para comprobarlo sin enviar, o una clave de prueba del CAPTCHA en una copia de pruebas del sitio.'],
  [/^The form's anti-spam or anti-robot check rejected the test \("(.*)"\).*$/, 'La protección antispam o antirrobots del formulario rechazó la prueba («$1»), así que no se envió nada. Permite la dirección IP de JourneyGuard en los ajustes antispam o usa submit: false, y envía un mensaje manualmente para comprobar que no se bloquea a los visitantes reales.'],
  [/^The form treated the test message as spam.*$/, 'El formulario consideró spam el mensaje de prueba (lo bloqueó un plugin antispam). Permite la dirección IP de JourneyGuard en el plugin y comprueba que no se rechacen mensajes reales.'],
  [/^The form rejected the test input(?:: "(.*)")?\..*$/, (_m, msg) => `El formulario rechazó los datos de prueba${msg ? ` («${msg}»)` : ''}. Indica qué rellenar con la opción «fields».`],
  [/^(.+) blocked the monitor \(HTTP (\d+)\) on (\S+)\..*$/, (_m, who, status, url) =>
    `${who === 'Rate limiting' ? 'La limitación de solicitudes (rate limiting) del servidor' : who === 'A firewall' ? 'Un cortafuegos' : who} bloqueó la comprobación (HTTP ${status}) en ${url}. Permite la dirección IP del servidor donde funciona JourneyGuard, o un encabezado secreto que configures para el sitio en «headers».`],
  [/^Something on the page covers the (.+), so it could not be clicked \((.*)\)\..*$/, (_m, name, el) => `Algo en la página cubre ${SPANISH_LABELS[name] ?? `«${name}»`} y no se puede pulsar (${el}). Normalmente es un banner de cookies o una ventana emergente que no se cerró.`],
  [/^The cart total is zero.*$/, 'El total del carrito es cero, así que el proceso de compra no solicita el pago. Indica productUrl con un producto que tenga precio para comprobar los métodos de pago.'],
  [/^This product loads its options on demand.*$/, 'El producto carga sus opciones dinámicamente, así que no se puede saber qué combinación está disponible. Indica productUrl con un producto sencillo.'],
  [/^The shop requires customers to log in before checkout.*$/, 'La tienda exige a los clientes iniciar sesión antes del proceso de compra, así que la comprobación como invitado se detiene aquí. El formulario del proceso de compra y los métodos de pago no se comprobaron: JourneyGuard nunca inicia sesión.'],
  [/^Could not list products \(\/products\.json did not answer\)$/, 'No se pudo obtener la lista de productos (/products.json no respondió)'],
  [/^Could not list products \(\/products\.json returned HTTP (\d+)\)$/, 'No se pudo obtener la lista de productos (/products.json respondió HTTP $1)'],
  [/^Payment section not detected.*$/, 'No se detectó la sección de pago; compruébala manualmente'],
  [/^No product can be added to the cart directly.*$/, 'Ningún producto se puede añadir directamente al carrito (solo productos externos o agrupados). Indica productUrl con un producto que se compre aquí.'],
  [/^The shop is in maintenance mode, so visitors only see a \"back soon\" page \(HTTP 503 on (\S+)\)$/, 'La tienda está en modo de mantenimiento, así que los visitantes solo ven una página de «volvemos pronto» (HTTP 503 en $1)'],
  [/^The shop is in catalog mode.*$/, 'La tienda está en modo catálogo: los productos se muestran, pero nadie puede comprarlos'],
  [/^The shop shows its prices only to customers who are logged in.*$/, 'La tienda muestra sus precios solo a los clientes con sesión iniciada, así que un invitado no puede comprar nada y la comprobación se detiene aquí. El carrito, el proceso de compra y los métodos de pago no se comprobaron: JourneyGuard nunca inicia sesión.'],
  [/^This shop runs PrestaShop 1\.6 or older.*$/, 'Esta tienda usa PrestaShop 1.6 o anterior. La comprobación prestashop necesita la versión 1.7 o posterior, así que la compra no se comprobó.'],
  [/^The product set in productUrl is sold out$/, 'El producto indicado en productUrl está agotado'],
  [/^This product has to be personalised.*$/, 'Este producto debe personalizarse antes de comprarlo y JourneyGuard no rellena esos campos. Indica en productUrl un producto sin personalización.'],
  [/^JourneyGuard could not find a product in this shop.*$/, 'JourneyGuard no pudo encontrar por sí mismo un producto en esta tienda. Indica en productUrl un producto que se compre aquí.'],
  [/^None of the (\d+) products JourneyGuard looked at.*$/, 'Ninguno de los $1 productos que miró JourneyGuard se puede comprar ahora, pero puede haber otros. Indica en productUrl un producto que siempre esté disponible.'],
  [/^JourneyGuard could not tell which combination.*$/, 'JourneyGuard no pudo saber qué combinación de opciones de este producto está disponible. Indica en productUrl un producto con menos opciones.'],
  [/^The product page has no add-to-cart button$/, 'La página del producto no tiene botón «añadir al carrito»'],
  [/^The address in productUrl does not open a product page.*$/, 'La dirección de productUrl no abre una página de producto (puede que el producto se haya eliminado o desactivado)'],
  [/^The add-to-cart request failed \(HTTP (\d+)\)$/, 'La solicitud para añadir al carrito falló (HTTP $1)'],
  [/^The shop refused to add the product to the cart: \"(.*)\"$/, 'La tienda se negó a añadir el producto al carrito: «$1»'],
  [/^The product was added, but the cart page is empty.*$/, 'El producto se añadió, pero la página del carrito está vacía: se perdió el carrito (normalmente por la caché de la página del carrito o por las cookies)'],
  [/^The cart is below the minimum order amount.*$/, 'El carrito no llega al importe mínimo de pedido de esta tienda, así que el proceso de compra no se abre con este producto. Indica en productUrl un producto más caro.'],
  [/^The checkout page opens without the checkout form.*$/, 'La página del proceso de compra se abre sin su formulario, así que nadie puede hacer un pedido'],
  [/^No list of this shop shows a product.*$/, 'Ninguna lista de esta tienda muestra un producto, así que la compra no se comprobó. Si tus productos han desaparecido, mira la tienda ahora. Si vende de otra forma, pon en productUrl un producto que los clientes compren aquí.'],
  [/^The checkout form has no button to go on.*$/, 'El formulario del proceso de compra no tiene un botón para continuar que JourneyGuard conozca (puede que el tema use el suyo), así que no se comprobó. Avísanos para que podamos reconocerlo.'],
  [/^The checkout page has a form JourneyGuard does not know.*$/, 'La página del proceso de compra tiene un formulario que JourneyGuard no conoce (probablemente de un módulo), así que no se comprobó. Infórmanos para que se pueda reconocer.'],
  [/^The checkout sends customers back to the cart(?:: \"(.*)\")?$/, (_m, said) => `El proceso de compra devuelve a los clientes al carrito${said ? `: «${said}»` : ''}`],
  [/^The checkout did not accept the test guest: \"(.*)\"\. .*$/, 'El proceso de compra no aceptó al invitado de prueba: «$1». Cambia sus datos con la opción «guest».'],
  [/^Buying in this shop needs an account with a password.*$/, 'Para comprar en esta tienda hace falta una cuenta con contraseña y JourneyGuard nunca crea cuentas, así que los métodos de pago no se comprobaron.'],
  [/^The checkout asks for details JourneyGuard does not have: (.+)\. Add them.*$/, 'El proceso de compra pide datos que JourneyGuard no tiene: $1. Añádelos con la opción «guest».'],
  [/^The checkout does not go on after \"Continue\"$/, 'El proceso de compra no avanza después de «Continuar»'],
  [/^Checkout offers no way of delivery for the test address$/, 'El proceso de compra no ofrece ninguna forma de envío para la dirección de prueba'],
  [/^The checkout shows payment methods but no order button$/, 'El proceso de compra muestra métodos de pago pero ningún botón de pedido'],
  [/^The product page has no add-to-cart button JourneyGuard knows.*$/, 'La página del producto no tiene un botón «añadir al carrito» que JourneyGuard conozca (puede que el tema use uno propio o que lo oculte una extensión de catálogo), así que la compra no se comprobó. Infórmanos para que se pueda reconocer.'],
  [/^The shop asks for a choice JourneyGuard could not make.*$/, 'La tienda pide una elección que JourneyGuard no pudo hacer en este producto. Indica en productUrl un producto sin opciones obligatorias.'],
  [/^The add-to-cart request failed: the shop answered with its error page$/, 'La solicitud para añadir al carrito falló: la tienda respondió con su página de error'],
  [/^None of the (\d+) product pages JourneyGuard looked at has an add-to-cart button.*$/, 'Ninguna de las $1 páginas de producto que miró JourneyGuard tiene botón «añadir al carrito», así que nadie puede comprar'],
  [/^The shop does not open the checkout for the product JourneyGuard chose: "(.*)"\. Set.*$/, 'La tienda no abre el proceso de compra con el producto que eligió JourneyGuard: «$1». Indica en productUrl un producto que se pueda pedir por sí solo.'],
  [/^The product tested is a subscription.*$/, 'El producto probado es una suscripción y la tienda pide una cuenta para comprarlo, así que la comprobación como invitado termina aquí. Indica en productUrl un producto sin suscripción.'],
  [/^Not offered for the product tested, which is not shipped \(a download or a service\): (.+) \(offered: (.*)\)\. Shops offer.*$/, 'No se ofrece para el producto probado, que no se envía (es una descarga o un servicio): $1 (métodos de pago disponibles: $2). Algunos métodos de pago, como el pago contra reembolso, solo se ofrecen para productos que se envían. Indica en productUrl uno de esos.'],
  [/^The product tested is not shipped.*$/, 'El producto probado no se envía (es una descarga o un servicio) y la tienda pide una cuenta para comprarlo, así que la comprobación como invitado termina aquí. Indica en productUrl un producto que se envíe.'],
  [/^The shop's own address is (\S+), but JourneyGuard was given (\S+)\. OpenCart.*$/, 'La dirección propia de la tienda es $1, pero a JourneyGuard se le dio $2. OpenCart solo guarda el carrito en su propia dirección, así que la compra no se comprobó. Usa $1 como dirección del sitio.'],
  [/^The shop answers so slowly.*$/, 'La tienda responde tan despacio que JourneyGuard no llegó a encontrar un producto que comprar. Indica en productUrl un producto que siempre esté disponible, para que no tenga que buscar.'],
];

export function localizeError(text: string, lang: Language): string {
  if (!text || lang === 'en') return text;
  const whole = translated(text, lang);
  if (whole !== undefined) return whole;
  // A stage with several warnings joins them with "; ": each one is translated by itself.
  const parts = text.split('; ');
  return parts.length > 1 ? parts.map((p) => translated(p, lang) ?? p).join('; ') : text;
}

/** The places JourneyGuard asks a delivery for, as their neighbours call them. */
const PLACES: Record<string, [string, string]> = { Nicosia: ['Λευκωσία', 'Nicosia'], Athens: ['Αθήνα', 'Atenas'], Madrid: ['Μαδρίτη', 'Madrid'] };

/** The Greek or Spanish text of one message, undefined when nobody translated it. */
function translated(text: string, lang: Language): string | undefined {
  for (const [pattern, translation] of lang === 'el' ? GREEK_ERRORS : SPANISH_ERRORS) {
    if (!pattern.test(text)) continue;
    const said = typeof translation === 'string' ? text.replace(pattern, translation) : text.replace(pattern, translation as (...a: string[]) => string);
    return said.replace(/\b(?:Nicosia|Athens|Madrid)(?=(?: \d+)? \([A-Z]{2}\))/g, (name) => PLACES[name]![lang === 'el' ? 0 : 1]);
  }
  return undefined;
}

/**
 * A stage's warnings for an alert: in the reader's language, or undefined when one of them has
 * no text in that language (an alert never mixes two languages in one sentence).
 */
export function localizeWarnings(text: string, lang: Language): string | undefined {
  if (!text || lang === 'en') return text || undefined;
  const whole = translated(text, lang);
  if (whole !== undefined) return whole;
  const parts = text.split('; ').map((p) => translated(p, lang));
  return parts.every((p) => p !== undefined) ? parts.join('; ') : undefined;
}

const GREEK_REASONS: Record<string, string> = {
  'no answer within 20 seconds': 'δεν απάντησε μέσα σε 20 δευτερόλεπτα',
  'the address was not found (DNS)': 'η διεύθυνση δεν βρέθηκε (DNS)',
  'the server refused the connection': 'ο server αρνήθηκε τη σύνδεση',
  'the connection was reset': 'η σύνδεση διακόπηκε',
  'this is not a valid web address': 'δεν είναι έγκυρη διεύθυνση ιστοσελίδας',
  'no answer': 'καμία απάντηση',
};

const SPANISH_REASONS: Record<string, string> = {
  'no answer within 20 seconds': 'no respondió en 20 segundos',
  'the address was not found (DNS)': 'no se encontró la dirección (DNS)',
  'the server refused the connection': 'el servidor rechazó la conexión',
  'the connection was reset': 'se cortó la conexión',
  'this is not a valid web address': 'no es una dirección web válida',
  'no answer': 'sin respuesta',
};

/** Why a site could not be reached, in the reader's language. */
export function localizeReason(text: string, lang: Language): string {
  if (lang === 'es') return /^SSL certificate problem/.test(text) ? text.replace('SSL certificate problem', 'problema con el certificado SSL') : (SPANISH_REASONS[text] ?? text);
  if (lang !== 'el') return text;
  if (/^SSL certificate problem/.test(text)) return text.replace('SSL certificate problem', 'πρόβλημα με το πιστοποιητικό SSL');
  return GREEK_REASONS[text] ?? text;
}
