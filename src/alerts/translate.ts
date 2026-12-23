import type { Language, RunResult } from '../types.js';
import { rewordHints } from '../diagnose.js';
import { NOT_REACHED } from '../i18n.js';
import { relabel } from '../presets/options.js';

/** Why a stage was not tested: "not reached" with the name of the stage that stopped the check, or a fixed text of a preset. */
function translateReason(reason: string, from: Language, to: Language): string {
  for (const sentence of Object.values(NOT_REACHED)) {
    const [head, tail] = sentence[from]('\n').split('\n') as [string, string];
    if (reason.length > head.length + tail.length && reason.startsWith(head) && reason.endsWith(tail)) {
      return sentence[to](relabel(reason.slice(head.length, reason.length - tail.length), from, to));
    }
  }
  return relabel(reason, from, to);
}

/**
 * The same run, worded for a reader in another language: nothing but wording changes. Runs are stored
 * once, in the report language (`from`), and the state is compared with the names in them, so every
 * decision is made on the stored run and only the message is built from this one. Errors and warnings
 * are stored in English in every installation; buildMessage() translates them.
 */
export function translateRun(run: RunResult, from: Language, to: Language): RunResult {
  if (from === to) return run;
  return {
    ...run,
    journeyName: relabel(run.journeyName, from, to),
    failedStage: run.failedStage && relabel(run.failedStage, from, to),
    stages: run.stages.map((s) => ({ ...s, name: relabel(s.name, from, to), reason: s.reason && translateReason(s.reason, from, to) })),
    hints: rewordHints(run.hints, to),
  };
}
