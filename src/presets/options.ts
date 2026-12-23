import type { InboxConfig, Language, Stage } from '../types.js';
import { closest } from '../util.js';

export interface PresetJourney {
  name: string;
  stages: Stage[];
  /** Suggested check interval when the user does not set one (e.g. forms send real emails). */
  defaultInterval?: string;
  /** Suggested retries; journeys that send real messages use 0 so a failure never sends twice. */
  defaultRetries?: number;
}

export type PresetBuilder = (options: Record<string, unknown>, site: { name: string; url: string; lang: Language; inbox?: InboxConfig }) => PresetJourney;

export function optStr(o: Record<string, unknown>, key: string): string | undefined {
  const v = o[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export function optBool(o: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = o[key];
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return fallback;
}

export function optNum(o: Record<string, unknown>, key: string, fallback: number): number {
  const v = Number(o[key]);
  return Number.isFinite(v) && o[key] !== undefined ? v : fallback;
}

export function optStrings(o: Record<string, unknown>, key: string): string[] {
  const v = o[key];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  if (typeof v === 'string') return [v];
  return [];
}

export function optRecord(o: Record<string, unknown>, key: string): Record<string, string> {
  const v = o[key];
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, String(val)]));
}

/** The presets whose Payment stage needs a "yes" from the owner: the option that gives it, and the details of the test guest that would make an account. */
const OPT_IN: Record<string, { option: string; account: RegExp }> = {
  prestashop: { option: 'createGuest', account: /^password$/ },
  opencart: { option: 'fillCheckout', account: /passw(?:or)?d|^(?:account|register|create[-_]?account|confirm)$/i },
};

/** What this preset calls an option that says "yes" in another preset: two shops of one agency are easily mixed up. */
export function optInElsewhere(preset: string, key: string): string | undefined {
  return Object.values(OPT_IN).some((r) => r.option === key) ? OPT_IN[preset]?.option : undefined;
}

/** Leaves out the details of the test guest that would make an account: JourneyGuard never creates one. */
export function withoutAccount(preset: string, guest: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(guest).filter(([field]) => !OPT_IN[preset]!.account.test(field)));
}

/**
 * Options that do nothing the way they are written. Unsaid, the owner believes that a payment method is watched.
 * An option that the preset does not know at all is named with the other unknown settings, in src/config.ts.
 * `known` is the list of what the preset reads.
 */
export function uselessOptions(preset: string, options: Record<string, unknown>, known: string[]): string[] {
  const rule = OPT_IN[preset];
  if (!rule) return [];
  const guest = Object.keys(optRecord(options, 'guest'));
  const off = !optBool(options, 'payment', true) ? 'while payment is false' : !optBool(options, rule.option, false) ? `without ${rule.option}: true` : '';
  if (!off) {
    const ignored = guest.filter((field) => rule.account.test(field));
    return ignored.length ? [`guest: ${ignored.join(', ')} would create an account, and JourneyGuard never does that, so it is ignored`] : [];
  }
  // The "yes" is there under a wrong name. The unknown settings name it already, and with the right name the rest works.
  const misnamed = (key: string) => !known.includes(key) && optBool(options, key, false) && (optInElsewhere(preset, key) ?? closest(key, known)) === rule.option;
  if (optBool(options, 'payment', true) && Object.keys(options).some(misnamed)) return [];
  const notes: string[] = [];
  if (optStrings(options, 'expectPayments').length) notes.push(`expectPayments: has no effect ${off}, so these payment methods are not watched`);
  if (guest.length) notes.push(`guest: has no effect ${off}`);
  return notes;
}

export const LABELS = {
  website: ['Website', 'Ιστοσελίδα', 'Sitio web'],
  homepage: ['Homepage', 'Αρχική σελίδα', 'Página de inicio'],
  keyPages: ['Key pages', 'Βασικές σελίδες', 'Páginas principales'],
  ssl: ['SSL certificate', 'Πιστοποιητικό SSL', 'Certificado SSL'],
  products: ['Products', 'Προϊόντα', 'Productos'],
  addToCart: ['Add to cart', 'Καλάθι', 'Añadir al carrito'],
  checkout: ['Checkout', 'Ταμείο', 'Proceso de compra'],
  payment: ['Payment', 'Πληρωμή', 'Pago'],
  placeOrder: ['Place order', 'Υποβολή παραγγελίας', 'Realizar pedido'],
  contactPage: ['Contact page', 'Σελίδα επικοινωνίας', 'Página de contacto'],
  submitForm: ['Submit form', 'Αποστολή φόρμας', 'Enviar formulario'],
  fillForm: ['Fill in form (not sent)', 'Συμπλήρωση φόρμας (χωρίς αποστολή)', 'Rellenar formulario (sin enviar)'],
  emailDelivered: ['Email delivered', 'Παράδοση email', 'Correo entregado'],
  websiteJourney: ['Website health', 'Υγεία ιστοσελίδας', 'Estado del sitio web'],
  wooJourney: ['Shop checkout (WooCommerce)', 'Αγορά από το eShop (WooCommerce)', 'Compra en la tienda (WooCommerce)'],
  shopifyJourney: ['Shop checkout (Shopify)', 'Αγορά από το eShop (Shopify)', 'Compra en la tienda (Shopify)'],
  prestashopJourney: ['Shop checkout (PrestaShop)', 'Αγορά από το eShop (PrestaShop)', 'Compra en la tienda (PrestaShop)'],
  opencartJourney: ['Shop checkout (OpenCart)', 'Αγορά από το eShop (OpenCart)', 'Compra en la tienda (OpenCart)'],
  contactJourney: ['Contact form', 'Φόρμα επικοινωνίας', 'Formulario de contacto'],
  safeMode: [
    'Safe mode: JourneyGuard never submits real orders or payments',
    'Ασφαλής λειτουργία: το JourneyGuard δεν υποβάλλει ποτέ πραγματικές παραγγελίες ή πληρωμές',
    'Modo seguro: JourneyGuard nunca envía pedidos ni pagos reales',
  ],
  paymentDisabled: ['Disabled in options (payment: false)', 'Ο έλεγχος είναι απενεργοποιημένος στις ρυθμίσεις (payment: false)', 'Desactivado en las opciones (payment: false)'],
  paymentNeedsGuest: [
    'PrestaShop shows the payment methods only after a name, an email and an address, and stores them as a customer. JourneyGuard creates nothing in your shop unless you ask for it (option createGuest: true)',
    'Το PrestaShop εμφανίζει τους τρόπους πληρωμής μόνο αφού δοθούν όνομα, email και διεύθυνση, και τα αποθηκεύει ως πελάτη. Το JourneyGuard δεν δημιουργεί τίποτα στο κατάστημά σας αν δεν το ζητήσετε (επιλογή createGuest: true)',
    'PrestaShop muestra los métodos de pago solo después de indicar nombre, email y dirección, y los guarda como cliente. JourneyGuard no crea nada en tu tienda si no lo pides (opción createGuest: true)',
  ],
  paymentNeedsDetails: [
    'OpenCart shows the payment methods only after a name, an email and an address. JourneyGuard types nothing into your checkout unless you ask for it (option fillCheckout: true)',
    'Το OpenCart εμφανίζει τους τρόπους πληρωμής μόνο αφού δοθούν όνομα, email και διεύθυνση. Το JourneyGuard δεν συμπληρώνει τίποτα στο ταμείο σας αν δεν το ζητήσετε (επιλογή fillCheckout: true)',
    'OpenCart muestra los métodos de pago solo después de indicar nombre, email y dirección. JourneyGuard no escribe nada en tu proceso de compra si no lo pides (opción fillCheckout: true)',
  ],
  inboxOff: [
    'No mailbox is configured, so delivery is not checked (add an "inbox" block to this journey)',
    'Δεν έχει οριστεί γραμματοκιβώτιο, οπότε η παράδοση δεν ελέγχεται (προσθέστε ενότητα "inbox" σε αυτή τη διαδρομή)',
    'No hay ningún buzón configurado, así que la entrega no se comprueba (añade un bloque "inbox" a este recorrido)',
  ],
  submitDisabled: ['The form is filled in but not sent (submit: false)', 'Η φόρμα συμπληρώνεται αλλά δεν στέλνεται (submit: false)', 'El formulario se rellena pero no se envía (submit: false)'],
} as const;

const COLUMN = { en: 0, el: 1, es: 2 } as const satisfies Record<Language, number>;

/** Stage and journey names in the configured language, so reports read naturally. */
export function label(lang: Language, key: keyof typeof LABELS): string {
  return LABELS[key][COLUMN[lang]];
}

/** One of the texts above in another language. Anything else, such as a name the owner wrote, stays as it is. */
export function relabel(text: string, from: Language, to: Language): string {
  return Object.values(LABELS).find((row) => row[COLUMN[from]] === text)?.[COLUMN[to]] ?? text;
}
