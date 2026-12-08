import { describe, expect, it } from 'vitest';
import { advanceTime, createPlant } from '../src/engine/growth';
import { chainPose, vineSegmentsAt } from '../src/engine/pose';
import { DEFAULT_SOLVER } from '../src/engine/types';
import type { Plant, Vec } from '../src/engine/types';

/**
 * Continuous development: while the clock advances in small steps (including
 * across growth events) no anchor of any organ may jump, and organs must be
 * small when they first appear.
 */

function anchors(plant: Plant, clock: number): Map<string, Vec> {
  const out = new Map<string, Vec>();
  for (const vid of plant.vineOrder) {
    const vine = plant.vines[vid];
    const segs = vineSegmentsAt(plant, vine, clock);
    if (segs.length) out.set(`${vid}:tip`, segs[segs.length - 1].p3);
  }
  for (const leaf of Object.values(plant.leaves)) {
    if (leaf.bornAt > clock) continue;
    const c = chainPose(plant, leaf, clock);
    out.set(`${leaf.id}:base`, c.base);
    out.set(`${leaf.id}:tip`, c.tip);
    if (c.attach) out.set(`${leaf.id}:attach`, c.attach);
    if (c.tendrilPts) out.set(`${leaf.id}:tendrilEnd`, c.tendrilPts[c.tendrilPts.length - 1]);
  }
  return out;
}

describe('continuous development', () => {
  it('moves every anchor smoothly and starts organs small', () => {
    const dt = 0.05;
    let worst = 0;
    let worstKey = '';
    let worstBirth = 0;
    for (const seed of [3, 11, 42]) {
      const plant = createPlant(seed, undefined, DEFAULT_SOLVER);
      let prev = anchors(plant, plant.clock);
      for (let i = 0; i < 36 / dt; i++) {
        advanceTime(plant, dt, DEFAULT_SOLVER, true);
        const now = anchors(plant, plant.clock);
        for (const [k, p] of now) {
          const q = prev.get(k);
          if (q) {
            const d = Math.hypot(p.x - q.x, p.y - q.y);
            if (d > worst) {
              worst = d;
              worstKey = `${seed} ${k} @${plant.clock.toFixed(2)}`;
            }
          } else if (k.endsWith(':tip') && k.includes('leaf')) {
            const b = now.get(k.replace(':tip', ':base'))!;
            worstBirth = Math.max(worstBirth, Math.hypot(p.x - b.x, p.y - b.y) / plant.genome.leafLength);
          }
        }
        prev = now;
      }
    }
    console.log(`max anchor step ${worst.toFixed(2)} px per ${dt} plastochron (${worstKey}); largest leaf at first appearance ${(worstBirth * 100).toFixed(0)}% of mature length`);
    expect(worst).toBeLessThan(9);
    expect(worstBirth).toBeLessThan(0.2);
  });
});
