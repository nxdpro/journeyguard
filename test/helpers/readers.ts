import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../../src/config.js';
import { Engine } from '../../src/engine.js';
import { resolveSites } from '../../src/resolve.js';
import { listen } from '../../src/server.js';
import type { JourneyConfig, Language, RunResult } from '../../src/types.js';

export const LANGS: Language[] = ['en', 'el', 'es'];
/** The owner's own name for the site: it stays as it is in every language. */
export const SITE_NAME = 'Κατάστημα Q';

export interface Message {
  event: string;
  title: string;
  text: string;
  journey: { name: string };
  failedStage?: string;
}

const GREEK = /[\u0370-\u03ff\u1f00-\u1fff]/;
const ENGLISH = /\b(the|was|is|you|your|this|of|were|not|with|and|reached|failed|passed)\b/i;
const SPANISH = /\b(el|la|los|las|que|una|del|está|en|por|sin)\b/i;
const WORDS: Record<Language, RegExp> = { en: ENGLISH, el: GREEK, es: SPANISH };

/** Every word a reader sees is in the reader's language, apart from addresses and the name the owner gave the site. */
export function assertReads(what: string, lang: Language, where: string): void {
  const words = what.replaceAll(SITE_NAME, '').replace(/https?:\/\/[^\s"]+/g, '');
  assert.match(words, WORDS[lang], `${where}: nothing in ${lang}`);
  for (const other of LANGS) if (other !== lang) assert.doesNotMatch(words, WORDS[other], `${where}: ${other} words for a reader of ${lang}`);
}

export interface Readers {
  /** One check of the journey; what each reader was sent for it. */
  run: () => Promise<{ run: RunResult; events: string[]; sent: Record<Language, Message[]> }>;
  /** Lets the untested stretch look two days old. */
  aDayLater: () => Promise<void>;
}

/** One journey in an installation of this language, with one alert channel for a reader of each language. */
export async function withReaders(url: string, journey: JourneyConfig, language: Language, body: (r: Readers) => Promise<void>): Promise<void> {
  const received: Record<Language, Message[]> = { en: [], el: [], es: [] };
  const hook = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      received[req.url!.slice(1) as Language].push(JSON.parse(data) as Message);
      res.end('ok');
    });
  });
  const port = await listen(hook, '127.0.0.1', 0);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jg-readers-'));
  try {
    const config = normalizeConfig({
      settings: { dataDir: dir, timeout: '3s', retries: 0, language },
      alerts: LANGS.map((lang) => ({ type: 'webhook', name: lang, url: `http://127.0.0.1:${port}/${lang}`, language: lang })),
      sites: [{ name: SITE_NAME, url, journeys: [journey] }],
    });
    const engine = new Engine(config, resolveSites(config));
    await body({
      run: async () => {
        for (const lang of LANGS) received[lang] = [];
        const [run] = await engine.runAll();
        const events = received[language].map((m) => m.event);
        for (const lang of LANGS) {
          assert.deepEqual(received[lang].map((m) => m.event), events, 'every reader hears the same');
          for (const m of received[lang]) assertReads(`${m.title}\n${m.text}\n${m.journey.name}\n${m.failedStage ?? ''}`, lang, `${language} -> ${lang}: ${m.event}\n${m.text}`);
        }
        return { run: run!, events, sent: { ...received } };
      },
      aDayLater: async () => {
        const state = await engine.store.readState();
        for (const s of Object.values(state)) s.untestedSince = new Date(Date.now() - 2 * 86_400_000).toISOString();
        await engine.store.writeState(state);
      },
    });
  } finally {
    hook.close();
    await rm(dir, { recursive: true, force: true });
  }
}
