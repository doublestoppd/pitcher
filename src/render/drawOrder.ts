import { getIndex } from '../engine/spatial';
import type { Circle } from '../engine/spatial';
import type { Plant } from '../engine/types';

/**
 * Draw order. Every organ is drawn whole at one depth, and the stored depths
 * are the starting point. Two things cannot be right however the depths fell,
 * so they are put right here, at draw time, without touching the plant:
 *
 * 1. Nothing can be between a leaf and the stem it grows from, or between a
 *    side shoot and its parent stem, at the place where they join. An organ
 *    whose depth falls between the two there is moved clear of the pair: a
 *    pitcher always to the front (it is what the player looks at), a leaf to
 *    whichever side is nearer at first, and forward if that lands it in another joint.
 *    Pitchers always end up clear. A few leaves cannot (see below) and are left.
 * 2. A tendril is drawn in front of anything it crosses, so it is never shown
 *    cut in two.
 *
 * An organ's own chain stays in order: leaf, then its tendril, then its pitcher.
 */

export interface DrawDepths {
  leaf: Map<string, number>;
  tendril: Map<string, number>;
  pitcher: Map<string, number>;
  /** How many organs were moved out of a joint (for the debug read-out and tests). */
  moved: number;
}

const VINE_BIAS = -0.002;
const EPS = 0.003;

export function drawDepths(plant: Plant): DrawDepths {
  const index = getIndex(plant);
  const leaf = new Map<string, number>();
  const pitcher = new Map<string, number>();
  const tendril = new Map<string, number>();
  for (const l of Object.values(plant.leaves)) leaf.set(l.id, l.depth);
  for (const p of Object.values(plant.pitchers)) pitcher.set(p.id, p.depth);
  const vineZ = (id: string): number => (plant.vines[id]?.depth ?? 0) + VINE_BIAS;
  const zOf = (c: Circle): number => (c.kind === 'leaf' ? (leaf.get(c.owner) ?? c.depth) : c.kind === 'pitcher' ? (pitcher.get(c.owner) ?? c.depth) : c.kind === 'stem' ? vineZ(c.owner) : c.depth);

  // --- joints: the base of every leaf against its stem, the foot of every side shoot against its parent
  interface Joint {
    x: number;
    y: number;
    r: number;
    /** Depths of the two organs that meet here. */
    a: () => number;
    b: () => number;
    skipLeaf: string | null;
  }
  const joints: Joint[] = [];
  // The collision circles of a leaf start a little way along the blade, so the sheath that clasps the
  // stem is covered separately: one circle on the node and one halfway to the first blade circle.
  const first = new Map<string, Circle>();
  for (const c of index.all) {
    if (c.kind !== 'leaf' || c.u > 0.24) continue;
    const l = plant.leaves[c.owner];
    if (!l) continue;
    joints.push({ x: c.x, y: c.y, r: c.r, a: () => vineZ(l.vineId), b: () => leaf.get(l.id) ?? l.depth, skipLeaf: l.id });
    const f = first.get(l.id);
    if (!f || c.u < f.u) first.set(l.id, c);
  }
  for (const l of Object.values(plant.leaves)) {
    const clasp = 5 + plant.genome.stemThickness * (plant.vines[l.vineId]?.thicknessScale ?? 1) * 1.6;
    const a = (): number => vineZ(l.vineId);
    const b = (): number => leaf.get(l.id) ?? l.depth;
    joints.push({ x: l.base.x, y: l.base.y, r: clasp, a, b, skipLeaf: l.id });
    const f = first.get(l.id);
    if (f) joints.push({ x: (l.base.x + f.x) / 2, y: (l.base.y + f.y) / 2, r: Math.max(clasp, f.r), a, b, skipLeaf: l.id });
  }
  for (const v of Object.values(plant.vines)) {
    if (!v.parentNodeId || !plant.vines[v.parentVineId ?? '']) continue;
    const parent = v.parentVineId!;
    joints.push({ x: v.origin.x, y: v.origin.y, r: 7 + plant.genome.stemThickness * 2, a: () => vineZ(parent), b: () => vineZ(v.id), skipLeaf: null });
  }
  let moved = 0;
  const seen = new Set<string>();
  const leafMoves = new Map<string, number>();
  // Moving one organ can land it in another joint, so the joints are gone over until nothing moves.
  for (let pass = 0; pass < 40; pass++) {
    let changed = false;
    for (const j of joints) {
      const lo = Math.min(j.a(), j.b());
      const hi = Math.max(j.a(), j.b());
      if (hi - lo < 1e-6) continue;
      index.query(j.x, j.y, j.r * 1.2, (o) => {
        if (o.kind !== 'pitcher' && o.kind !== 'leaf') return;
        if (o.owner === j.skipLeaf) return;
        // a pitcher's circles stop short of its rim, lid and spur, so it counts from a little further off
        if (Math.hypot(o.x - j.x, o.y - j.y) > (o.r + j.r) * (o.kind === 'pitcher' ? 1.1 : 0.8)) return;
        // another leaf's own base at the same node is a joint of its own, not something caught in this one
        if (o.kind === 'leaf' && o.u < 0.24) return;
        const z = zOf(o);
        if (z <= lo || z >= hi) return;
        if (o.kind === 'pitcher') pitcher.set(o.owner, hi + EPS);
        else {
          // Two leaves at neighbouring nodes can each lie across the other's base; no single depth
          // satisfies both, so a leaf is only moved twice and then left where it is.
          const n = leafMoves.get(o.owner) ?? 0;
          if (n >= 2) return;
          leafMoves.set(o.owner, n + 1);
          leaf.set(o.owner, n === 0 && z - lo < hi - z ? lo - EPS : hi + EPS);
        }
        if (!seen.has(o.owner)) {
          seen.add(o.owner);
          moved++;
        }
        changed = true;
      });
    }
    // an organ's own chain keeps its order: leaf behind its tendril behind its pitcher
    for (const p of Object.values(plant.pitchers)) {
      const lz = leaf.get(p.leafId);
      if (lz !== undefined && (pitcher.get(p.id) ?? p.depth) < lz + 0.02) {
        pitcher.set(p.id, lz + 0.02);
        changed = true;
      }
    }
    if (!changed) break;
  }

  // --- tendrils: just behind their own pitcher, but in front of everything they cross
  for (const t of Object.values(plant.tendrils)) {
    const own = t.pitcherId ? pitcher.get(t.pitcherId) : undefined;
    const lz = leaf.get(t.leafId) ?? -Infinity;
    tendril.set(t.id, Math.max(own !== undefined ? own - 0.01 : t.depth, lz + 0.005));
  }
  for (const c of index.all) {
    if (c.kind !== 'tendril') continue;
    const self = plant.tendrils[c.owner];
    if (!self) continue;
    index.query(c.x, c.y, c.r, (o) => {
      if (o.kind === 'tendril' || o.owner === self.pitcherId || o.owner === self.leafId || Math.hypot(c.x - o.x, c.y - o.y) > c.r + o.r) return;
      const z = zOf(o) + 0.004;
      if (z > (tendril.get(c.owner) ?? -Infinity)) tendril.set(c.owner, z);
    });
  }
  return { leaf, tendril, pitcher, moved };
}
