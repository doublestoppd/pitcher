import { describe, expect, it } from 'vitest';
import { growPlantTo } from '../src/engine/growth';
import { getIndex } from '../src/engine/spatial';
import { DEFAULT_SOLVER } from '../src/engine/types';
import type { Plant } from '../src/engine/types';
import { drawDepths } from '../src/render/drawOrder';

interface Z {
  leaf: (id: string) => number;
  pitcher: (id: string) => number;
  tendril: (id: string) => number;
}

/** Organs drawn between a leaf base (or a side shoot's foot) and the stem it joins, and tendrils drawn behind something they cross. */
function faults(p: Plant, z: Z): { caught: number; caughtPitchers: number; cut: number } {
  const index = getIndex(p);
  const vineZ = (id: string): number => p.vines[id].depth - 0.002;
  const caught = new Set<string>();
  const check = (x: number, y: number, r: number, a: number, b: number, skip: string | null): void => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    index.query(x, y, r, (o) => {
      if ((o.kind !== 'pitcher' && o.kind !== 'leaf') || o.owner === skip) return;
      if (o.kind === 'leaf' && o.u < 0.24) return;
      if (Math.hypot(o.x - x, o.y - y) > (o.r + r) * (o.kind === 'pitcher' ? 1.1 : 0.8)) return;
      const d = o.kind === 'pitcher' ? z.pitcher(o.owner) : z.leaf(o.owner);
      if (d > lo && d < hi) caught.add(`${o.owner}|${skip ?? 'shoot'}`);
    });
  };
  for (const c of index.all) {
    if (c.kind !== 'leaf' || c.u > 0.24) continue;
    const l = p.leaves[c.owner];
    check(c.x, c.y, c.r, vineZ(l.vineId), z.leaf(l.id), l.id);
  }
  // the sheath on the node itself, which the leaf's collision circles do not reach
  for (const l of Object.values(p.leaves)) check(l.base.x, l.base.y, 5 + p.genome.stemThickness * p.vines[l.vineId].thicknessScale * 1.6, vineZ(l.vineId), z.leaf(l.id), l.id);
  for (const v of Object.values(p.vines)) {
    if (!v.parentNodeId || !v.parentVineId) continue;
    check(v.origin.x, v.origin.y, 7 + p.genome.stemThickness * 2, vineZ(v.parentVineId), vineZ(v.id), null);
  }
  const cut = new Set<string>();
  for (const c of index.all) {
    if (c.kind !== 'tendril') continue;
    const t = p.tendrils[c.owner];
    index.query(c.x, c.y, c.r, (o) => {
      if (o.kind === 'tendril' || o.owner === t.pitcherId || o.owner === t.leafId) return;
      if (Math.hypot(c.x - o.x, c.y - o.y) > c.r + o.r) return;
      const d = o.kind === 'pitcher' ? z.pitcher(o.owner) : o.kind === 'leaf' ? z.leaf(o.owner) : vineZ(o.owner);
      if (d > z.tendril(t.id)) cut.add(t.id);
    });
  }
  return { caught: caught.size, caughtPitchers: [...caught].filter((k) => p.pitchers[k.split('|')[0]]).length, cut: cut.size };
}

describe('draw order', () => {
  it('no pitcher is drawn inside a joint, no tendril is cut, and each chain stays in order', () => {
    const before = { caught: 0, caughtPitchers: 0, cut: 0 };
    const after = { caught: 0, caughtPitchers: 0, cut: 0 };
    let moved = 0;
    let organs = 0;
    for (let seed = 1; seed <= 14; seed++) {
      const p = growPlantTo(seed, 70, DEFAULT_SOLVER, seed % 3 === 0 ? { mutation: 0.8 } : undefined);
      const raw = faults(p, { leaf: (id) => p.leaves[id].depth, pitcher: (id) => p.pitchers[id].depth, tendril: (id) => p.tendrils[id].depth });
      const d = drawDepths(p);
      const fixed = faults(p, { leaf: (id) => d.leaf.get(id)!, pitcher: (id) => d.pitcher.get(id)!, tendril: (id) => d.tendril.get(id)! });
      before.caught += raw.caught;
      before.cut += raw.cut;
      before.caughtPitchers += raw.caughtPitchers;
      after.caughtPitchers += fixed.caughtPitchers;
      after.caught += fixed.caught;
      after.cut += fixed.cut;
      moved += d.moved;
      organs += Object.keys(p.leaves).length + Object.keys(p.pitchers).length;
      for (const q of Object.values(p.pitchers)) {
        expect(d.pitcher.get(q.id)!).toBeGreaterThan(d.leaf.get(q.leafId)!);
        expect(d.tendril.get(q.tendrilId)!).toBeGreaterThan(d.leaf.get(q.leafId)!);
      }
    }
    console.log(`draw order over 14 plants (${organs} leaves and pitchers): pitchers caught in a joint ${before.caughtPitchers} -> ${after.caughtPitchers}, leaves caught ${before.caught - before.caughtPitchers} -> ${after.caught - after.caughtPitchers}, tendrils cut ${before.cut} -> ${after.cut}; ${moved} organs moved`);
    expect(after.cut).toBe(0);
    expect(after.caughtPitchers).toBe(0);
    // leaves lying across each other's bases cannot all be cleared with one depth each
    expect(after.caught).toBeLessThan(before.caught / 3);
  });
});
