import { PEDESTAL_HEIGHT } from './types';
import { cubic, emptyBounds, growBounds } from './geometry';
import type { Bounds } from './geometry';
import { matureLeaf } from './leafShape';
import { pitcherCollisionWorld } from './pitcherShape';
import { tendrilPoints, vineSegments } from './pose';
import type { StemSegment } from './pose';
import { buildPitcherGeom, pitcherAttachDir } from './pitcherShape';
import { fromAngle } from './geometry';
import type { Leaf, Pitcher, Plant, Tendril } from './types';

/**
 * Collision geometry is a set of circles per organ (cheap, rotation-free and
 * good enough for composition scoring), kept in a uniform hash grid.
 * Circles always describe the organ's MATURE geometry, so young organs reserve
 * the space they will eventually occupy.
 */

const LEAF_US = [0.14, 0.28, 0.42, 0.56, 0.7, 0.84, 0.95];

export type ShapeKind = 'leaf' | 'pitcher' | 'stem' | 'tendril';

export interface Circle {
  x: number;
  y: number;
  r: number;
  kind: ShapeKind;
  owner: string;
  depth: number;
  /** Position along the organ (0..1), used to ignore unavoidable overlaps at attachments. */
  u: number;
  stamp?: number;
}

const CELL = 56;

export class SpatialIndex {
  private cells = new Map<number, Circle[]>();
  private stamp = 0;
  all: Circle[] = [];

  /** `cell` is the grid pitch; a finer grid suits many small circles. */
  constructor(private cell = CELL) {}

  private key(cx: number, cy: number): number {
    return (cx + 4096) * 8192 + (cy + 4096);
  }

  insert(c: Circle): void {
    this.all.push(c);
    const x0 = Math.floor((c.x - c.r) / this.cell);
    const x1 = Math.floor((c.x + c.r) / this.cell);
    const y0 = Math.floor((c.y - c.r) / this.cell);
    const y1 = Math.floor((c.y + c.r) / this.cell);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const k = this.key(cx, cy);
        const list = this.cells.get(k);
        if (list) list.push(c);
        else this.cells.set(k, [c]);
      }
    }
  }

  insertAll(cs: Circle[]): void {
    for (const c of cs) this.insert(c);
  }

  /** Visit every circle whose bounding square intersects the query square. Each is visited once. */
  query(x: number, y: number, r: number, visit: (c: Circle) => void): void {
    const stamp = ++this.stamp;
    const x0 = Math.floor((x - r) / this.cell);
    const x1 = Math.floor((x + r) / this.cell);
    const y0 = Math.floor((y - r) / this.cell);
    const y1 = Math.floor((y + r) / this.cell);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const list = this.cells.get(this.key(cx, cy));
        if (!list) continue;
        for (const c of list) {
          if (c.stamp === stamp) continue;
          c.stamp = stamp;
          visit(c);
        }
      }
    }
  }
}

/* ------------------------------------------------- organ collision shapes */

/** Circles along the blade. `us` chooses where (the default set is the solver's and starts clear of the stem). */
export function leafCircles(leaf: Leaf, us: number[] = LEAF_US): Circle[] {
  const { geom } = matureLeaf(leaf);
  const out: Circle[] = [];
  const c = Math.cos(leaf.angle);
  const s = Math.sin(leaf.angle);
  const n = geom.mid.length - 1;
  for (const u of us) {
    const i = Math.round(u * n);
    const m = geom.mid[i];
    const off = (leaf.faceNear - leaf.faceFar) * 0.5 * geom.halfW[i];
    const lx = m.x + geom.nrm[i].x * off;
    const ly = m.y + geom.nrm[i].y * off;
    out.push({
      x: leaf.base.x + lx * c - ly * s,
      y: leaf.base.y + lx * s + ly * c,
      r: Math.max(2.5, geom.halfW[i] * (leaf.faceNear + leaf.faceFar) * 0.5 * 0.92),
      kind: 'leaf',
      owner: leaf.id,
      depth: leaf.depth,
      u,
    });
  }
  return out;
}

export function pitcherCircles(p: Pitcher): Circle[] {
  return pitcherCollisionWorld(p).map((c, i, arr) => ({
    ...c,
    kind: 'pitcher' as const,
    owner: p.id,
    depth: p.depth,
    u: i / (arr.length - 1),
  }));
}

export function tendrilCircles(t: Tendril, leaf: Leaf, pitcher: Pitcher | null, steps = 8, r = 1.8): Circle[] {
  const m = matureLeaf(leaf);
  let pts;
  if (pitcher) {
    pts = tendrilPoints(t, m.tip, m.tipAngle, pitcher.attach, pitcherAttachDir(pitcher, buildPitcherGeom(pitcher.shape), pitcher.tilt), steps);
  } else {
    const end = { x: m.tip.x + t.restOffset.x, y: m.tip.y + t.restOffset.y };
    pts = tendrilPoints(t, m.tip, m.tipAngle, end, fromAngle(t.freeEndAngle), steps);
  }
  return pts.slice(1, -1).map((p, i, arr) => ({
    x: p.x,
    y: p.y,
    r,
    kind: 'tendril' as const,
    owner: t.id,
    depth: t.depth,
    u: (i + 1) / (arr.length + 1),
  }));
}

export function stemCircles(seg: StemSegment, radius: number, owner: string, depth: number): Circle[] {
  const out: Circle[] = [];
  for (const t of [0.2, 0.45, 0.7, 0.95]) {
    const p = cubic(seg.p0, seg.c1, seg.c2, seg.p3, t);
    out.push({ x: p.x, y: p.y, r: radius + 1.5, kind: 'stem', owner, depth, u: t });
  }
  return out;
}

/* ------------------------------------------------------------ plant index */

const indexCache = new WeakMap<Plant, SpatialIndex>();

export function buildIndex(plant: Plant): SpatialIndex {
  const idx = new SpatialIndex();
  for (const vid of plant.vineOrder) {
    const vine = plant.vines[vid];
    for (const seg of vineSegments(plant, vine)) {
      idx.insertAll(stemCircles(seg, plant.genome.stemThickness * vine.thicknessScale, vine.id, vine.depth));
    }
  }
  for (const leaf of Object.values(plant.leaves)) {
    idx.insertAll(leafCircles(leaf));
    const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
    if (t) {
      const p = t.pitcherId ? plant.pitchers[t.pitcherId] : null;
      idx.insertAll(tendrilCircles(t, leaf, p));
      if (p) idx.insertAll(pitcherCircles(p));
    }
  }
  return idx;
}

/** Spatial index of a plant; rebuilt lazily (e.g. after loading from JSON). */
/** Drop the cached index (after organs were removed); it is rebuilt on next use. */
export function invalidateIndex(plant: Plant): void {
  indexCache.delete(plant);
}

export function getIndex(plant: Plant): SpatialIndex {
  let idx = indexCache.get(plant);
  if (!idx) {
    idx = buildIndex(plant);
    indexCache.set(plant, idx);
  }
  return idx;
}

/** World bounds of the plant and its pot; `supports` adds the stand's ironwork above the pot. */
export function plantBounds(plant: Plant, supports = true): Bounds {
  const b = emptyBounds();
  const s = plant.scene;
  growBounds(b, -s.potWidth / 2 - 10, 0);
  // the pedestal belongs in the picture (a trailing plant's tall stand is not followed all the way down)
  growBounds(b, s.potWidth / 2 + 10, Math.min(s.groundY, s.potHeight + PEDESTAL_HEIGHT + 20) + 6);
  for (const c of getIndex(plant).all) growBounds(b, c.x, c.y, c.r + 4);
  for (const sup of supports ? s.supports : []) {
    growBounds(b, sup.x - sup.width / 2 - 8, -sup.height - 8);
    growBounds(b, sup.x + sup.width / 2 + 8, 0);
  }
  return b;
}

/** Number of overlapping pitcher pairs plus pitchers covered by nearer foliage. */
export function countCollisions(plant: Plant): { pitcherPairs: number; coveredPitchers: number } {
  const idx = getIndex(plant);
  const pairs = new Set<string>();
  const covered = new Set<string>();
  for (const c of idx.all) {
    if (c.kind !== 'pitcher') continue;
    idx.query(c.x, c.y, c.r, (o) => {
      if (o.owner === c.owner) return;
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      const pen = c.r + o.r - d;
      if (pen < Math.min(c.r, o.r) * 0.5) return;
      if (o.kind === 'pitcher') pairs.add(c.owner < o.owner ? `${c.owner}|${o.owner}` : `${o.owner}|${c.owner}`);
      else if (o.kind === 'leaf' && o.depth > c.depth && o.u > 0.3 && pen > Math.min(c.r, o.r) * 1.1) covered.add(c.owner);
    });
  }
  return { pitcherPairs: pairs.size, coveredPitchers: covered.size };
}
