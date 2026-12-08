import { describe, expect, it } from 'vitest';
import { anchorWorld, resolvePitcherAsset } from '../src/engine/assets';
import { dist } from '../src/engine/geometry';
import { advanceTime, createPlant, growNodes, growPlantTo, plantStats } from '../src/engine/growth';
import { deserializePlant, serializePlant } from '../src/engine/persistence';
import { chainPose } from '../src/engine/pose';
import { countCollisions } from '../src/engine/spatial';
import { applyTheme } from '../src/engine/themes';
import { DEFAULT_SOLVER } from '../src/engine/types';
import type { Plant } from '../src/engine/types';

/** Geometry-only snapshot (drops wall-clock timings from the history). */
const snapshot = (p: Plant): string =>
  JSON.stringify({ vines: p.vines, nodes: p.nodes, leaves: p.leaves, tendrils: p.tendrils, pitchers: p.pitchers });

describe('growth engine', () => {
  it('is deterministic for a seed and growth sequence', () => {
    const a = growPlantTo(4242, 30, DEFAULT_SOLVER);
    const b = growPlantTo(4242, 30, DEFAULT_SOLVER);
    expect(snapshot(a)).toEqual(snapshot(b));
  });

  it('produces different plants for different seeds', () => {
    const a = growPlantTo(1, 20, DEFAULT_SOLVER);
    const b = growPlantTo(2, 20, DEFAULT_SOLVER);
    expect(snapshot(a)).not.toEqual(snapshot(b));
  });

  it('never changes the stored geometry of existing organs when growing', () => {
    const p = growPlantTo(77, 20, DEFAULT_SOLVER);
    const pick = (o: Record<string, object>): string =>
      JSON.stringify(Object.values(o).map((x) => ({ ...x, growth: 0, stage: 0, dev: 0, extension: 0, branchVineId: 0 })));
    const before = { n: pick(p.nodes), l: pick(p.leaves), t: pick(p.tendrils), p: pick(p.pitchers) };
    const ids = { n: Object.keys(p.nodes), l: Object.keys(p.leaves), p: Object.keys(p.pitchers), t: Object.keys(p.tendrils) };
    growNodes(p, 25, DEFAULT_SOLVER);
    const sub = (o: Record<string, object>, keys: string[]): Record<string, object> =>
      Object.fromEntries(keys.map((k) => [k, o[k]]));
    expect(pick(sub(p.nodes, ids.n))).toEqual(before.n);
    expect(pick(sub(p.leaves, ids.l))).toEqual(before.l);
    expect(pick(sub(p.tendrils, ids.t))).toEqual(before.t);
    expect(pick(sub(p.pitchers, ids.p))).toEqual(before.p);
  });

  it('keeps leaf, tendril and pitcher attached at every developmental time', () => {
    const p = growPlantTo(9, 26, DEFAULT_SOLVER, undefined, 0);
    for (const clock of [p.clock - 6, p.clock - 2.3, p.clock, p.clock + 3, p.clock + 30]) {
      for (const sway of [undefined, { leafRot: 0.03, pitcherDx: 2, pitcherRot: 0.04 }]) {
        for (const leaf of Object.values(p.leaves)) {
          if (leaf.bornAt > clock) continue;
          const c = chainPose(p, leaf, clock, sway);
          if (!c.tendrilPts) continue;
          expect(dist(c.tendrilPts[0], c.tip)).toBeLessThan(1e-6);
          if (c.pitcher && c.matrix && c.attach) {
            const end = c.tendrilPts[c.tendrilPts.length - 1];
            const anchor = anchorWorld(resolvePitcherAsset(c.pitcher), 'attach', c.matrix)!;
            expect(dist(end, anchor)).toBeLessThan(1e-6);
          }
        }
      }
    }
  });

  it('settles every mature pitcher exactly on its stored attachment point', () => {
    const p = growPlantTo(31, 24, DEFAULT_SOLVER, undefined, 40);
    for (const leaf of Object.values(p.leaves)) {
      const c = chainPose(p, leaf, p.clock);
      if (c.pitcher && c.attach) expect(dist(c.attach, c.pitcher.attach)).toBeLessThan(1e-6);
    }
  });

  it('hangs pitchers upright regardless of leaf rotation', () => {
    const p = growPlantTo(5, 40, DEFAULT_SOLVER);
    const tilts = Object.values(p.pitchers).map((x) => Math.abs(x.tilt));
    expect(tilts.length).toBeGreaterThan(8);
    expect(Math.max(...tilts)).toBeLessThan(0.2);
  });

  it('round-trips through JSON without changing anything', () => {
    const p = growPlantTo(123, 28, DEFAULT_SOLVER);
    const json = serializePlant(p, DEFAULT_SOLVER);
    const loaded = deserializePlant(json).plant;
    expect(snapshot(loaded)).toEqual(snapshot(p));
    // and growth continues identically from a loaded plant
    growNodes(p, 6, DEFAULT_SOLVER);
    growNodes(loaded, 6, DEFAULT_SOLVER);
    expect(snapshot(loaded)).toEqual(snapshot(p));
  });

  it('keeps customisation on the individual pitcher through later growth', () => {
    const p = growPlantTo(8, 18, DEFAULT_SOLVER);
    const [first, second] = Object.values(p.pitchers);
    const otherBefore = JSON.stringify(second.appearance);
    const geometry = JSON.stringify({ a: first.attach, s: first.size, t: first.tilt, sh: first.shape });
    applyTheme(first, 'Galaxy');
    growNodes(p, 10, DEFAULT_SOLVER);
    expect(p.pitchers[first.id].theme).toBe('Galaxy');
    expect(JSON.stringify(p.pitchers[second.id].appearance)).toEqual(otherBefore);
    expect(JSON.stringify({ a: first.attach, s: first.size, t: first.tilt, sh: first.shape })).toEqual(geometry);
  });

  it('develops multiple vines and both pitcher morphologies', () => {
    const p = growPlantTo(2024, 70, DEFAULT_SOLVER, { branchingProbability: 0.2, basalProbability: 0.1 });
    expect(p.vineOrder.length).toBeGreaterThan(2);
    const morphs = new Set(Object.values(p.pitchers).map((x) => x.morph));
    expect(morphs.has('lower') && morphs.has('upper')).toBe(true);
  });

  it('develops organs with time and can run time-driven growth', () => {
    const p = createPlant(3, undefined, DEFAULT_SOLVER);
    const before = Object.keys(p.nodes).length;
    advanceTime(p, 5.5, DEFAULT_SOLVER, true);
    expect(Object.keys(p.nodes).length).toBeGreaterThan(before + 3);
    advanceTime(p, 30, DEFAULT_SOLVER, false);
    expect(Object.values(p.leaves).every((l) => l.stage === 'mature')).toBe(true);
    expect(Object.values(p.pitchers).every((x) => x.stage === 'mature')).toBe(true);
  });

  it('stays fast and mostly collision-free with 100+ pitchers', () => {
    const t0 = performance.now();
    // ageing off: this measures a plant holding 100+ pitchers at once
    const p = createPlant(555, { pitcherChance: 0.95, branchingProbability: 0.15, vineLength: 60, maxVines: 12 }, DEFAULT_SOLVER);
    p.ageing = false;
    growNodes(p, 148, DEFAULT_SOLVER);
    advanceTime(p, 8, DEFAULT_SOLVER, false);
    const ms = performance.now() - t0;
    const stats = plantStats(p);
    const col = countCollisions(p);
    console.log(`150 events: ${ms.toFixed(0)} ms, pitchers ${stats.pitchers}, deferred ${stats.deferred}, vines ${stats.vines}, pairs ${col.pitcherPairs}, covered ${col.coveredPitchers}`);
    expect(stats.pitchers).toBeGreaterThanOrEqual(100);
    expect(col.pitcherPairs).toBeLessThan(stats.pitchers * 0.08);
    expect(ms).toBeLessThan(8000);
  });
});
