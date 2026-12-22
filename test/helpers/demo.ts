import { after, before } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeConfig } from '../../src/config.js';
import { resolveSites } from '../../src/resolve.js';
import { Engine } from '../../src/engine.js';
import { startDemoShop, type BreakMode, type DemoShop } from '../../src/demo/shop.js';
import type { Config, JourneyConfig, RunResult } from '../../src/types.js';

// Every end-to-end file has its own demo shop and its own data folder, so the files can run at the same time.
export let shop: DemoShop;
export let dataDir: string;

/** Call once at the top of an end-to-end file. */
export function useDemoShop(): void {
  before(async () => {
    shop = await startDemoShop();
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'jg-test-'));
  });

  after(async () => {
    await shop.close();
    await rm(dataDir, { recursive: true, force: true });
  });
}

export function makeConfig(journeys: JourneyConfig[], extra: Record<string, unknown> = {}): Config {
  return normalizeConfig({
    settings: { dataDir, timeout: '4s', retries: 0, ...extra },
    sites: [{ name: 'Demo', url: shop.url, journeys }],
  });
}

export async function runWith(mode: BreakMode, journeys: JourneyConfig[], extra: Record<string, unknown> = {}): Promise<RunResult[]> {
  shop.setMode(mode);
  const config = makeConfig(journeys, extra);
  const engine = new Engine(config, resolveSites(config), {}, { save: true, alert: false });
  return engine.runAll();
}

export const stageStatus = (run: RunResult) => Object.fromEntries(run.stages.map((s) => [s.name, s.status]));
export const stageReason = (run: RunResult, name: string) => run.stages.find((s) => s.name === name)?.reason ?? '';
