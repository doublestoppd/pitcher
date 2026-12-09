import { describe, expect, it } from 'vitest';
import { cubic } from '../src/engine/geometry';
import { advanceTime, createPlant, growNodes, growPlantTo, updateSupport } from '../src/engine/growth';
import { vineSegments } from '../src/engine/pose';
import { getIndex } from '../src/engine/spatial';
import { DEFAULT_SOLVER } from '../src/engine/types';
import type { GrowthHabit, Plant } from '../src/engine/types';
import { drawOrder, pieceKey } from '../src/render/drawOrder';
import type { PieceKind } from '../src/render/drawOrder';

type Rank = (kind: PieceKind, id: string) => number;

interface Faults {
  /**
   * A pitcher, or a leaf from elsewhere on the plant, painted over a stem but
   * under the leaf that grows from that stem at the same spot, so the leaf
   * seems to sprout from it.
   */
  sprouting: number;
  /** Tendrils painted behind something they cross. */
  cut: number;
  /** Internodes painted over a pitcher, and over the blade of a leaf that is not their own. */
  stemOverPitcher: number;
  stemOverBlade: number;
}

/**
 * Faults in a painting order, found with the engine's own collision circles
 * (not the samples the draw order works from).
 */
function faults(p: Plant, rank: Rank): Faults {
  const index = getIndex(p);
  const of = (o: { kind: string; owner: string }): number => rank(o.kind as PieceKind, o.owner);
  const caught = new Set<string>();
  const joint = (x: number, y: number, r: number, leafId: string): void => {
    const l = p.leaves[leafId];
    const stem = rank('stem', l.nodeId);
    const leaf = rank('leaf', l.id);
    if (leaf < stem) return;
    const at = p.nodes[l.nodeId].index;
    index.query(x, y, r, (o) => {
      if ((o.kind !== 'pitcher' && o.kind !== 'leaf') || o.owner === leafId) return;
      if (o.kind === 'leaf') {
        if (o.u < 0.24) return;
        // neighbours on the same stem are layered like a rosette; that is not this fault
        const other = p.leaves[o.owner];
        if (other.vineId === l.vineId && Math.abs(p.nodes[other.nodeId].index - at) <= 2) return;
      }
      if (Math.hypot(o.x - x, o.y - y) > (o.r + r) * (o.kind === 'pitcher' ? 1.1 : 0.8)) return;
      const d = of(o);
      if (d > stem && d < leaf) caught.add(`${o.owner}|${leafId}`);
    });
  };
  for (const c of index.all) if (c.kind === 'leaf' && c.u <= 0.24) joint(c.x, c.y, c.r, c.owner);
  for (const l of Object.values(p.leaves)) joint(l.base.x, l.base.y, 5 + p.genome.stemThickness * p.vines[l.vineId].thicknessScale * 1.6, l.id);
  const cut = new Set<string>();
  for (const c of index.all) {
    if (c.kind !== 'tendril') continue;
    const t = p.tendrils[c.owner];
    index.query(c.x, c.y, c.r, (o) => {
      if (o.kind === 'tendril' || o.owner === t.pitcherId || o.owner === t.leafId) return;
      if (Math.hypot(c.x - o.x, c.y - o.y) > c.r + o.r) return;
      // the engine's stem circles do not say which internode they are on; stems are checked below
      if (o.kind === 'stem') return;
      if (of(o) > rank('tendril', t.id)) cut.add(t.id);
    });
  }
  const overPitcher = new Set<string>();
  const overBlade = new Set<string>();
  for (const vine of Object.values(p.vines)) {
    const r = p.genome.stemThickness * vine.thicknessScale;
    for (const seg of vineSegments(p, vine)) {
      const z = rank('stem', seg.node.id);
      for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const q = cubic(seg.p0, seg.c1, seg.c2, seg.p3, t);
        index.query(q.x, q.y, r, (o) => {
          if (Math.hypot(o.x - q.x, o.y - q.y) > (o.r + r) * 0.8) return;
          if (o.kind === 'pitcher' && of(o) < z) overPitcher.add(`${seg.node.id}|${o.owner}`);
          if (o.kind === 'leaf' && o.u >= 0.28 && of(o) < z) {
            const l = p.leaves[o.owner];
            const n = p.nodes[l.nodeId];
            const ownJoint = l.vineId === vine.id && (seg.node.index === n.index || seg.node.index === n.index + 1);
            if (!ownJoint) overBlade.add(`${seg.node.id}|${o.owner}`);
          }
        });
      }
    }
  }
  return { sprouting: caught.size, cut: cut.size, stemOverPitcher: overPitcher.size, stemOverBlade: overBlade.size };
}

/** The order this module replaced, in essence: every organ at its one stored depth, a vine at its vine's. */
const storedDepth = (p: Plant): Rank => (kind, id) =>
  kind === 'stem' ? p.vines[p.nodes[id].vineId].depth - 0.002 : kind === 'leaf' ? p.leaves[id].depth : kind === 'pitcher' ? p.pitchers[id].depth : kind === 'tendril' ? p.tendrils[id].depth : p.flowers[id].depth;

function plants(): Plant[] {
  const out: Plant[] = [];
  for (let seed = 1; seed <= 14; seed++) out.push(growPlantTo(seed, 70, DEFAULT_SOLVER, seed % 3 === 0 ? { mutation: 0.8 } : undefined));
  // big plants trained over a tall, wide stand: stems cross the whole plant
  const habits: GrowthHabit[] = ['upright', 'arching', 'climbing', 'spreading', 'trailing'];
  habits.forEach((habit, i) => {
    const p = createPlant(100 + i, { habit }, DEFAULT_SOLVER);
    updateSupport(p, p.scene.supports[0].id, { height: 700, width: 420 });
    growNodes(p, 140, DEFAULT_SOLVER);
    advanceTime(p, 8, DEFAULT_SOLVER, false);
    out.push(p);
  });
  return out;
}

const add = (a: Faults, b: Faults): void => {
  a.sprouting += b.sprouting;
  a.cut += b.cut;
  a.stemOverPitcher += b.stemOverPitcher;
  a.stemOverBlade += b.stemOverBlade;
};

describe('draw order', () => {
  const all = plants();

  it('keeps stems behind pitchers and blades, tendrils whole, and nothing between a leaf and its stem', () => {
    const before: Faults = { sprouting: 0, cut: 0, stemOverPitcher: 0, stemOverBlade: 0 };
    const after: Faults = { sprouting: 0, cut: 0, stemOverPitcher: 0, stemOverBlade: 0 };
    const given = { depth: 0, side: 0, tidiness: 0, reading: 0, attachment: 0 };
    let decisions = 0;
    let pieces = 0;
    let slowest = 0;
    for (const p of all) {
      add(before, faults(p, storedDepth(p)));
      const t0 = performance.now();
      const o = drawOrder(p);
      slowest = Math.max(slowest, performance.now() - t0);
      const rank: Rank = (kind, id) => o.rank.get(pieceKey(kind, id))!;
      add(after, faults(p, rank));
      for (const k of Object.keys(given) as Array<keyof typeof given>) given[k] += o.given[k];
      decisions += o.decisions.length;
      pieces += o.pieces.length;
      // every piece has a place, and each is used once
      expect(o.rank.size).toBe(o.pieces.length);
      expect(new Set(o.rank.values()).size).toBe(o.pieces.length);
      for (const n of Object.values(p.nodes)) expect(o.rank.has(pieceKey('stem', n.id))).toBe(true);
      // a leaf is behind its own tendril and its own pitcher
      for (const q of Object.values(p.pitchers)) {
        expect(rank('pitcher', q.id)).toBeGreaterThan(rank('leaf', q.leafId));
        expect(rank('tendril', q.tendrilId)).toBeGreaterThan(rank('leaf', q.leafId));
      }
    }
    console.log(
      `draw order over ${all.length} plants, ${pieces} pieces, ${decisions} overlapping pairs (one stored depth per organ -> pairwise order): ` +
        `stems over pitchers ${before.stemOverPitcher} -> ${after.stemOverPitcher}, stems over foreign blades ${before.stemOverBlade} -> ${after.stemOverBlade}, ` +
        `tendrils cut ${before.cut} -> ${after.cut}, leaves sprouting from another organ ${before.sprouting} -> ${after.sprouting}. ` +
        `Decisions given up to break rings: ${JSON.stringify(given)}. Slowest plant ${slowest.toFixed(0)} ms.`,
    );
    expect(after.stemOverPitcher).toBe(0);
    expect(after.stemOverBlade).toBeLessThan(before.stemOverBlade * 0.02);
    expect(after.cut).toBeLessThan(before.cut * 0.02);
    // (a quarter before the iron stand replaced the stake and trellis; these plants now leave 38 of 141)
    expect(after.sprouting).toBeLessThan(before.sprouting * 0.3);
    // the strong decisions are never given up
    expect(given.attachment).toBe(0);
    expect(given.reading).toBe(0);
  });

  it('is the same every time, and does not touch the plant', () => {
    const p = all[all.length - 1];
    const snapshot = JSON.stringify(p);
    const a = drawOrder(p);
    const b = drawOrder(p);
    expect([...a.rank]).toEqual([...b.rank]);
    expect(JSON.stringify(p)).toBe(snapshot);
  });

  it('given the order it last painted, returns the same order', () => {
    for (const p of [all[0], all[all.length - 2]]) {
      const a = drawOrder(p);
      const b = drawOrder(p, a);
      expect([...b.rank]).toEqual([...a.rank]);
    }
  });

  it('keeps pieces that are already there in the order they had as the plant grows', () => {
    const habits: GrowthHabit[] = ['upright', 'climbing', 'arching'];
    const total = { fresh: 0, kept: 0, pairs: 0, steps: 0 };
    const grown: Faults = { sprouting: 0, cut: 0, stemOverPitcher: 0, stemOverBlade: 0 };
    const scratch: Faults = { sprouting: 0, cut: 0, stemOverPitcher: 0, stemOverBlade: 0 };
    const given = { depth: 0, side: 0, tidiness: 0, reading: 0, attachment: 0 };
    habits.forEach((habit, i) => {
      const p = createPlant(100 + i, { habit }, DEFAULT_SOLVER);
      updateSupport(p, p.scene.supports[0].id, { height: 700, width: 420 });
      growNodes(p, 12, DEFAULT_SOLVER);
      let fresh = drawOrder(p);
      let kept = fresh;
      /** Pairs that overlapped in `a` and are painted the other way round in `b`. */
      const flips = (a: typeof fresh, b: typeof fresh, count: boolean): number => {
        let n = 0;
        for (const d of a.decisions) {
          const x = a.pieces[d.behind].key;
          const y = a.pieces[d.front].key;
          if (!b.rank.has(x) || !b.rank.has(y)) continue;
          if (count) total.pairs++;
          if (a.rank.get(x)! < a.rank.get(y)! !== b.rank.get(x)! < b.rank.get(y)!) n++;
        }
        return n;
      };
      // the way the lab grows a plant: time passes, organs age and die, nodes are added one at a time
      for (let k = 0; k < 110; k++) {
        if (k % 2) advanceTime(p, 1.3, DEFAULT_SOLVER, true);
        else growNodes(p, 1, DEFAULT_SOLVER);
        const f = drawOrder(p);
        const o = drawOrder(p, kept);
        total.fresh += flips(fresh, f, false);
        total.kept += flips(kept, o, true);
        total.steps++;
        fresh = f;
        kept = o;
      }
      add(grown, faults(p, (kind, id) => kept.rank.get(pieceKey(kind, id))!));
      add(scratch, faults(p, (kind, id) => fresh.rank.get(pieceKey(kind, id))!));
      for (const k of Object.keys(given) as Array<keyof typeof given>) given[k] += kept.given[k];
      for (const q of Object.values(p.pitchers)) {
        expect(kept.rank.get(pieceKey('pitcher', q.id))!).toBeGreaterThan(kept.rank.get(pieceKey('leaf', q.leafId))!);
        expect(kept.rank.get(pieceKey('tendril', q.tendrilId))!).toBeGreaterThan(kept.rank.get(pieceKey('leaf', q.leafId))!);
      }
    });
    console.log(
      `growth over ${total.steps} steps: overlapping pairs that changed order, worked out from nothing each time ${total.fresh} (${(total.fresh / total.steps).toFixed(2)} per step), ` +
        `remembering the last order ${total.kept} (${(total.kept / total.steps).toFixed(2)} per step, ${((100 * total.kept) / total.pairs).toFixed(3)}% of pairs). ` +
        `Faults at the end, from nothing: ${JSON.stringify(scratch)}; remembered: ${JSON.stringify(grown)}; given up: ${JSON.stringify(given)}`,
    );
    // far fewer changes than working the order out afresh, and under one pair per growth step
    expect(total.kept).toBeLessThan(total.fresh * 0.4);
    expect(total.kept / total.steps).toBeLessThan(1);
    // and the picture it arrives at is about as good as one worked out from nothing
    expect(grown.stemOverPitcher).toBe(0);
    expect(grown.cut).toBeLessThanOrEqual(scratch.cut + 1);
    expect(grown.stemOverBlade).toBeLessThanOrEqual(scratch.stemOverBlade + 2);
    expect(grown.sprouting).toBeLessThanOrEqual(scratch.sprouting * 1.5 + 3);
    expect(given.attachment).toBe(0);
    expect(given.reading).toBe(0);
  });
});
