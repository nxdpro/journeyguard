import { contactFormPreset } from './contact-form.js';
import { opencartPreset } from './opencart.js';
import type { PresetBuilder } from './options.js';
import { prestashopPreset } from './prestashop.js';
import { shopifyPreset } from './shopify.js';
import { websitePreset } from './website.js';
import { parseAddress, woocommercePreset } from './woocommerce.js';

export { optInElsewhere, uselessOptions } from './options.js';
export type { PresetBuilder, PresetJourney } from './options.js';

export const PRESETS: Record<string, PresetBuilder> = {
  website: websitePreset,
  woocommerce: woocommercePreset,
  shopify: shopifyPreset,
  prestashop: prestashopPreset,
  opencart: opencartPreset,
  'contact-form': contactFormPreset,
};

/** What can be written under `options:` of each preset; anything else there gets a warning. */
export const PRESET_OPTIONS: Record<string, string[]> = {
  website: ['pages', 'ssl', 'sslMinDays'],
  woocommerce: ['productUrl', 'shopPath', 'cartPath', 'checkoutPath', 'payment', 'expectPayments', 'paymentMemory', 'deliverTo'],
  shopify: ['productHandle', 'payment'],
  prestashop: ['productUrl', 'categoryPath', 'cartPath', 'checkoutPath', 'payment', 'createGuest', 'guest', 'expectPayments'],
  opencart: ['productUrl', 'cartPath', 'checkoutPath', 'payment', 'fillCheckout', 'guest', 'expectPayments'],
  'contact-form': ['path', 'form', 'email', 'phone', 'message', 'fields', 'successText', 'captcha', 'submit'],
};

export const PRESET_NAMES = Object.keys(PRESETS);

/** An address that cannot be read is told when the file is loaded: a number (3035) would otherwise be left out without a word. */
export function addressNotes(preset: string, options: Record<string, unknown>): string[] {
  const value = options.deliverTo;
  if (preset !== 'woocommerce' || value === undefined || value === null || String(value).trim() === '') return [];
  if (typeof value === 'string' && parseAddress(value.trim())) return [];
  return [`deliverTo: ${typeof value === 'object' ? 'this' : `"${String(value)}"`} is not an address JourneyGuard understands. Write the country code and a postcode, e.g. "CY 1065"`];
}
