import { describe, expect, it } from 'vitest';
import { advanceTime, createPlant, growNodes, nodeBudget } from '../src/engine/growth';
import { countCollisions, plantBounds } from '../src/engine/spatial';
import { DEFAULT_SOLVER } from '../src/engine/types';
import type { Plant } from '../src/engine/types';

function integrity(p: Plant): void {
  for (const l of Object.values(p.leaves)) expect(p.nodes[l.nodeId]?.leafId).toBe(l.id);
  for (const t of Object.values(p.tendrils)) {
    expect(p.leaves[t.leafId]?.tendrilId).toBe(t.id);
    if (t.pitcherId) expect(p.pitchers[t.pitcherId]).toBeDefined();
  }
  for (const q of Object.values(p.pitchers)) expect(p.tendrils[q.tendrilId]?.pitcherId).toBe(q.id);
  for (const n of Object.values(p.nodes)) {
    expect(p.vines[n.vineId]).toBeDefined();
    if (n.leafId) expect(p.leaves[n.leafId]).toBeDefined();
    if (n.branchVineId) expect(p.vines[n.branchVineId]).toBeDefined();
  }
  for (const id of p.vineOrder) {
    const v = p.vines[id];
    for (const nid of v.nodeIds) expect(p.nodes[nid]).toBeDefined();
    if (v.parentNodeId) expect(p.nodes[v.parentNodeId]).toBeDefined();
  }
  expect(Object.keys(p.vines).length).toBe(p.vineOrder.length);
}

describe('ageing and renewal', () => {
  it('a plant left alone for a long time keeps renewing itself within its limits', () => {
    const rows: string[] = [];
    const checks: Array<() => void> = [];
    for (const seed of [2, 4, 6, 7, 10]) {
      const p = createPlant(seed, undefined, DEFAULT_SOLVER);
      const budget = nodeBudget(p);
      let minLeaves = Infinity;
      let minPitchers = Infinity;
      let maxNodes = 0;
      let maxLeaves = 0;
      let born = 0;
      let lastIds = new Set(Object.keys(p.pitchers));
      for (let t = 0; t < 1500; t += 10) {
        advanceTime(p, 10, DEFAULT_SOLVER, true);
        const ids = Object.keys(p.pitchers);
        for (const id of ids) if (!lastIds.has(id)) born++;
        lastIds = new Set(ids);
        if (t >= 200) {
          minLeaves = Math.min(minLeaves, Object.keys(p.leaves).length);
          minPitchers = Math.min(minPitchers, ids.length);
        }
        maxLeaves = Math.max(maxLeaves, Object.keys(p.leaves).length);
        maxNodes = Math.max(maxNodes, Object.keys(p.nodes).length);
      }
      integrity(p);
      const b = plantBounds(p);
      const c = countCollisions(p);
      const shed = p.history.filter((e) => e.type === 'shed').reduce((a, e) => a + (e.removed?.vines ?? 0), 0);
      rows.push(`${seed}:${p.genome.habit} allowance ${budget}: leaves ${minLeaves}–${maxLeaves}, fewest pitchers ${minPitchers}, pitchers born ${born}, most nodes ${maxNodes}, vines now ${p.vineOrder.length} (${shed} died back), size ${(b.maxX - b.minX).toFixed(0)}x${(b.maxY - b.minY).toFixed(0)}, pairs ${c.pitcherPairs}`);
      checks.push(() => {
        expect(maxLeaves).toBeLessThanOrEqual(budget);
        expect(minLeaves).toBeGreaterThan(budget * 0.3);
        expect(minPitchers).toBeGreaterThan(8);
        expect(maxNodes).toBeLessThan(budget * 3);
        expect(born).toBeGreaterThan(300);
      });
    }
    console.log('1,500 plastochrons unattended:\n  ' + rows.join('\n  '));
    for (const c of checks) c();
  }, 300000);

  it('does not depend on how time is stepped', () => {
    const a = createPlant(13, undefined, DEFAULT_SOLVER);
    const b = createPlant(13, undefined, DEFAULT_SOLVER);
    advanceTime(a, 400, DEFAULT_SOLVER, true);
    for (let i = 0; i < 4000; i++) advanceTime(b, 0.1, DEFAULT_SOLVER, true);
    expect(Object.keys(b.nodes).sort()).toEqual(Object.keys(a.nodes).sort());
    expect(Object.keys(b.pitchers).sort()).toEqual(Object.keys(a.pitchers).sort());
    const pos = (p: Plant): string => JSON.stringify(Object.values(p.nodes).map((n) => [n.id, n.pos]));
    expect(pos(b)).toBe(pos(a));
  }, 120000);

  it('a kept pitcher and its leaf outlive everything else', () => {
    const p = createPlant(5, undefined, DEFAULT_SOLVER);
    growNodes(p, 30, DEFAULT_SOLVER);
    const kept = Object.values(p.pitchers)[3];
    kept.kept = true;
    const other = Object.values(p.pitchers)[4];
    advanceTime(p, 500, DEFAULT_SOLVER, true);
    expect(p.pitchers[kept.id]).toBe(kept);
    expect(p.leaves[kept.leafId]).toBeDefined();
    expect(p.pitchers[other.id]).toBeUndefined();
    integrity(p);
  }, 60000);

  it('nothing dies when ageing is off', () => {
    const p = createPlant(5, undefined, DEFAULT_SOLVER);
    p.ageing = false;
    growNodes(p, 40, DEFAULT_SOLVER);
    const n = [Object.keys(p.leaves).length, Object.keys(p.pitchers).length];
    advanceTime(p, 1000, DEFAULT_SOLVER, false);
    expect([Object.keys(p.leaves).length, Object.keys(p.pitchers).length]).toEqual(n);
  });
});
