import { normalizeConfig } from '../../src/config.js';

/** What the owner is told about the options of a journey when the configuration file is read. */
export const optionWarnings = (preset: string, options: Record<string, unknown>): string[] =>
  normalizeConfig({ sites: [{ name: 'S', url: 'https://s.example', journeys: [{ preset, options }] }] }, {}).warnings?.filter((w) => w.includes('.options')) ?? [];
