import { describe, expect, it } from 'vitest';
import { advanceTime, createPlant, growNodes, plantStats } from '../src/engine/growth';
import { serializePlant } from '../src/engine/persistence';
import { chainPose } from '../src/engine/pose';
import { countCollisions, plantBounds } from '../src/engine/spatial';
import { DEFAULT_SOLVER } from '../src/engine/types';

// Slow (about a minute): run with `npm run stress`.
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
describe.skipIf(!env.STRESS)('stress', () => {
  it('scales', () => {
    for (const seed of [4, 17]) {
      // size limits lifted far beyond any real plant, to measure how the engine scales
      const plant = createPlant(seed, { vineLength: 400, maxVines: 40 }, DEFAULT_SOLVER);
      plant.ageing = false;
      let done = 0;
      for (const target of [100, 250, 500, 1000, 2000]) {
        const t0 = performance.now();
        growNodes(plant, target - done, DEFAULT_SOLVER);
        const ms = performance.now() - t0;
        const per = ms / (target - done);
        done = target;
        const s = { ...plantStats(plant), ...countCollisions(plant) };
        const b = plantBounds(plant);
        const t1 = performance.now();
        for (const leaf of Object.values(plant.leaves)) chainPose(plant, leaf, plant.clock);
        const pose = performance.now() - t1;
        const t2 = performance.now();
        const json = serializePlant(plant, DEFAULT_SOLVER);
        const ser = performance.now() - t2;
        expect(s.pitcherPairs).toBe(0);
        expect(per).toBeLessThan(80);
        console.log(`seed ${seed} events ${target}: ${per.toFixed(1)} ms/event, vines ${s.vines}, pitchers ${s.pitchers}, deferred ${s.deferred}, pairs ${s.pitcherPairs}, covered ${s.coveredPitchers}, size ${(b.maxX - b.minX).toFixed(0)}x${(b.maxY - b.minY).toFixed(0)}, pose-all ${pose.toFixed(1)} ms, json ${(json.length / 1024).toFixed(0)} kB in ${ser.toFixed(0)} ms`);
      }
      const t3 = performance.now();
      advanceTime(plant, 1, DEFAULT_SOLVER, false);
      console.log(`  advanceTime(1) ${(performance.now() - t3).toFixed(1)} ms`);
    }
  }, 600000);
});
