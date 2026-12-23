import { contactFormPreset } from './contact-form.js';
import type { PresetBuilder } from './options.js';
import { shopifyPreset } from './shopify.js';
import { websitePreset } from './website.js';
import { woocommercePreset } from './woocommerce.js';

export type { PresetBuilder, PresetJourney } from './options.js';

export const PRESETS: Record<string, PresetBuilder> = {
  website: websitePreset,
  woocommerce: woocommercePreset,
  shopify: shopifyPreset,
  'contact-form': contactFormPreset,
};

/** What can be written under `options:` of each preset; anything else there gets a warning. */
export const PRESET_OPTIONS: Record<string, string[]> = {
  website: ['pages', 'ssl', 'sslMinDays'],
  woocommerce: ['productUrl', 'shopPath', 'cartPath', 'checkoutPath', 'payment', 'expectPayments', 'paymentMemory'],
  shopify: ['productHandle', 'payment'],
  'contact-form': ['path', 'form', 'email', 'phone', 'message', 'fields', 'successText', 'captcha', 'submit'],
};

export const PRESET_NAMES = Object.keys(PRESETS);
