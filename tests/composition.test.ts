import { describe, expect, it } from 'vitest';
import { growPlantTo, plantStats } from '../src/engine/growth';
import { countCollisions } from '../src/engine/spatial';
import { DEFAULT_SOLVER } from '../src/engine/types';

/** Composition quality over a spread of seeds, so solver changes can be compared. */
describe('composition quality', () => {
  it('keeps pitchers visible and separate across seeds', () => {
    let pitchers = 0;
    let pairs = 0;
    let covered = 0;
    let deferred = 0;
    for (let seed = 300; seed < 312; seed++) {
      const p = growPlantTo(seed, 70, DEFAULT_SOLVER);
      const s = plantStats(p);
      const c = countCollisions(p);
      pitchers += s.pitchers;
      pairs += c.pitcherPairs;
      covered += c.coveredPitchers;
      deferred += s.deferred;
    }
    console.log(`12 seeds x 70 events: pitchers ${pitchers}, overlapping pairs ${pairs}, covered ${covered}, deferred ${deferred}`);
    expect(pairs).toBeLessThan(pitchers * 0.01);
    expect(covered).toBeLessThan(pitchers * 0.02);
    // (under a tenth before the iron stand: stems gather on its rods and more pitchers wait for room, 63 of 606)
    expect(deferred).toBeLessThan(pitchers * 0.12);
  });
});
