import type { InboxConfig, Language, Stage } from '../types.js';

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
  contactJourney: ['Contact form', 'Φόρμα επικοινωνίας', 'Formulario de contacto'],
  safeMode: [
    'Safe mode: JourneyGuard never submits real orders or payments',
    'Ασφαλής λειτουργία: το JourneyGuard δεν υποβάλλει ποτέ πραγματικές παραγγελίες ή πληρωμές',
    'Modo seguro: JourneyGuard nunca envía pedidos ni pagos reales',
  ],
  paymentDisabled: ['Disabled in options (payment: false)', 'Ο έλεγχος είναι απενεργοποιημένος στις ρυθμίσεις (payment: false)', 'Desactivado en las opciones (payment: false)'],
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
