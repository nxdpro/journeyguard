import type { Engine } from '../../src/engine.js';

/** Waits until something is true, however slow the machine is; after 20 seconds it fails the test. */
export async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (const end = Date.now() + 20_000; !(await condition()); ) {
    if (Date.now() > end) throw new Error(`waited 20 seconds for: ${condition.toString()}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** For a scheduler that is started afterwards: waits until it has looked at its journeys at least twice more, from beginning to end. */
export function ticksOf(engine: Engine): () => Promise<void> {
  let begun = 0;
  const paused = engine.paused.bind(engine);
  engine.paused = (now) => (begun++, paused(now));
  return () => {
    const enough = begun + 3;
    return until(() => begun >= enough);
  };
}
