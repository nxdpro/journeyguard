import assert from 'node:assert/strict';
import { runWith, stageReason, stageStatus } from './demo.js';
import { diagnose } from '../../src/diagnose.js';
import { localizeError } from '../../src/i18n.js';
import { relabel } from '../../src/presets/options.js';
import type { BreakMode } from '../../src/demo/shop.js';
import type { RunResult } from '../../src/types.js';

// Shared by the end-to-end files about broken and unusual shops.
export const woo = async (mode: BreakMode, options: Record<string, unknown> = {}, extra = {}) => (await runWith(mode, [{ preset: 'woocommerce', options }], extra))[0]!;
export const contact = async (mode: BreakMode) => (await runWith(mode, [{ preset: 'contact-form', options: { path: '/contact/' } }]))[0]!;
export const website = async (mode: BreakMode) => (await runWith(mode, [{ preset: 'website', options: { ssl: false } }]))[0]!;
export const errorOf = (run: RunResult) => run.stages.find((s) => s.status === 'failed')?.error ?? '';

/** The first hint is the one an alert shows. Every text of the result must exist in Greek and Spanish. */
export function hinted(run: RunResult, id: string) {
  assert.equal(run.hints[0]?.id, id, JSON.stringify([run.hints.map((h) => h.id), run.stages], null, 2));
  for (const lang of ['el', 'es'] as const) {
    assert.equal(diagnose(run, lang)[0]!.id, id);
    for (const s of run.stages) for (const text of [s.error, s.status === 'not_tested' && !/^Not reached/.test(s.reason ?? '') ? s.reason : undefined]) {
      // Fixed texts of a preset are stored in the report language and reworded for another reader.
      if (text) assert.notEqual(localizeError(relabel(text, 'en', lang), lang), text, `${lang}: ${text}`);
    }
  }
}
export function failsAt(run: RunResult, stage: string, error: RegExp, hint: string) {
  assert.equal(run.status, 'failed', JSON.stringify(run.stages, null, 2));
  assert.equal(run.failedStage, stage);
  assert.match(errorOf(run), error);
  hinted(run, hint);
}
export function notTested(run: RunResult, stage: string, reason: RegExp, hint: string) {
  assert.equal(run.status, 'warning', JSON.stringify(run.stages, null, 2));
  assert.equal(run.inconclusive, true);
  assert.equal(stageStatus(run)[stage], 'not_tested');
  assert.match(stageReason(run, stage), reason);
  hinted(run, hint);
}
export const passes = (run: RunResult) => assert.equal(run.status, 'passed', JSON.stringify(run.stages, null, 2));
