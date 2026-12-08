import { cubic, smoothstep } from '../engine/geometry';
import { vineSegments } from '../engine/pose';
import { SpatialIndex, leafCircles, pitcherCircles, tendrilCircles } from '../engine/spatial';
import type { Circle } from '../engine/spatial';
import type { Plant } from '../engine/types';
import { flowerSpine } from './FlowerView';

/**
 * Draw order.
 *
 * The picture is painted back to front, one whole piece at a time: an
 * internode of stem, a leaf, a tendril, a pitcher, a flower spike. Which of
 * two pieces is in front is decided only for pieces that actually overlap on
 * screen, and it is decided where they overlap. Those pairwise decisions form
 * a graph, and the painting order is a walk through that graph that honours
 * every decision it can.
 *
 * This replaces sorting on one depth number per organ. One number per organ
 * cannot say "this leaf is in front of that stem here, and that stem is in
 * front of this other leaf there" without also ordering every unrelated pair
 * in the plant, which is how a stem ended up drawn across everything behind
 * its vine.
 *
 * Five classes of decision, strongest first:
 *
 * 1. Attachment. A leaf on the near side of its stem is in front of the
 *    internodes it grows from; a side shoot is ordered against its parent
 *    stem at the junction; a leaf is behind its own tendril and its own
 *    pitcher.
 * 2. Reading. Stems are the armature, not the subject: a pitcher is in front
 *    of every stem and every leaf base it overlaps, a leaf blade is in front
 *    of every stem that is not its own joint, and a tendril is in front of
 *    whatever it crosses except its own pitcher, so it is never shown cut in
 *    two.
 * 3. Tidiness. A leaf blade is in front of another leaf's base, so no leaf
 *    appears to sprout from a blade; a pitcher is in front of its own
 *    tendril.
 * 4. Side. A leaf on the far side of its stem is behind the internodes it
 *    grows from. This is weaker than the three above on purpose: where the
 *    stem must go behind the foliage, a far-side leaf goes in front of its
 *    stem rather than the stem being painted across other leaves.
 * 5. Depth. Everything else goes by stored depth at the place of overlap. A
 *    leaf's depth runs from its stem's (at the base) to its own (from mid
 *    blade on), so what crosses a leaf near its base is ordered against the
 *    leaf much as it is against the stem.
 *
 * For one pair of pieces, the strongest class with anything to say decides.
 * Decisions can contradict each other in a ring (A over B over C over A).
 * Then the weakest link in the ring is the one given up; a class is never
 * given up to keep a weaker one.
 *
 * Nothing here changes the plant. Stored depths are read, never written.
 */

export type PieceKind = 'stem' | 'leaf' | 'tendril' | 'pitcher' | 'flower';

export interface Piece {
  key: string;
  kind: PieceKind;
  /** Organ id. A stem piece is one internode, named by the node it ends at. */
  id: string;
  vine: string;
  /** Index along the vine of the node this piece belongs to (-1 if none). */
  node: number;
  /** Stored depth, used only to choose among orders that satisfy every decision equally. */
  z: number;
}

export type DecisionClass = 'depth' | 'tidiness' | 'side' | 'reading' | 'attachment';

export interface Decision {
  behind: number;
  front: number;
  cls: DecisionClass;
  weight: number;
}

export interface DrawOrder {
  /** Position of each piece in the painting order, by key (`stem:<nodeId>`, `leaf:<id>`, `tendril:<id>`, `pitcher:<id>`, `flower:<id>`). */
  rank: Map<string, number>;
  pieces: Piece[];
  decisions: Decision[];
  /** Decisions the final order goes against, by class (rings that had to be broken). */
  given: Record<DecisionClass, number>;
}

export const pieceKey = (kind: PieceKind, id: string): string => `${kind}:${id}`;

interface Sample extends Circle {
  piece: number;
  /** Depth of the organ at this point. */
  z: number;
  /** Part of the armature: stem, or the base of a leaf where it clasps the stem. */
  base: boolean;
}

/** How far along a leaf its base (the part that reads as belonging to the stem) extends. */
const LEAF_BASE = 0.2;
const LEAF_US = [0.05, 0.12, 0.2, 0.28, 0.36, 0.44, 0.52, 0.6, 0.68, 0.76, 0.84, 0.92, 0.98];
const SIDE = 0.004;
/** Leaves this many nodes apart on one stem are layered by depth alone, as a rosette or a tight spiral is. */
const NEAR_NODES = 2;
const CLS: DecisionClass[] = ['depth', 'side', 'tidiness', 'reading', 'attachment'];
const BASE_WEIGHT = [0, 1e4, 1e8, 1e12, 1e16];
const DEPTH = 0;
const SIDE_OF_STEM = 1;
const TIDY = 2;
const READ = 3;
const ATTACH = 4;
const KIND_ORDER: Record<PieceKind, number> = { stem: 0, flower: 1, leaf: 2, tendril: 3, pitcher: 4 };

/**
 * How readily a request is given up in a ring, by class, for a new decision
 * and for the way two pieces were already painted. Depth and side between
 * pieces already painted outlast any new depth or side decision, but not
 * tidiness, reading or attachment.
 */
/** How near two painted pieces have to come, without touching, for their order to be kept (world units). */
const NEAR = 8;
const NEW_RANK = [0, 1, 4, 6, 7];
const SETTLED_RANK = [2, 3, 5, 6, 7];

/**
 * `previous` is the order this plant was last painted in. Given it, the new
 * order is the old one with the new pieces worked in: pieces that were already
 * there keep their order among themselves unless a stronger class of decision
 * about a new piece requires otherwise, and what was given up before stays
 * given up. Without it the order is worked out from nothing.
 */
export function drawOrder(plant: Plant, previous?: DrawOrder): DrawOrder {
  const pieces: Piece[] = [];
  const samples: Sample[] = [];
  const add = (kind: PieceKind, id: string, vine: string, node: number, z: number): number => {
    pieces.push({ key: pieceKey(kind, id), kind, id, vine, node, z });
    return pieces.length - 1;
  };
  const put = (piece: number, c: { x: number; y: number; r: number; u: number }, z: number, base: boolean): void => {
    const p = pieces[piece];
    samples.push({ x: c.x, y: c.y, r: c.r, u: c.u, kind: p.kind === 'flower' ? 'stem' : p.kind, owner: p.id, depth: z, piece, z, base });
  };

  // --- pieces and where they are
  const vineIndex = new Map<string, number>();
  /** For a side shoot: the vine and node index it springs from. */
  const foot = new Map<string, { vine: string; node: number }>();
  plant.vineOrder.forEach((vid, vi) => {
    vineIndex.set(vid, vi);
    const vine = plant.vines[vid];
    const parentNode = vine.parentNodeId ? plant.nodes[vine.parentNodeId] : null;
    if (parentNode) foot.set(vid, { vine: parentNode.vineId, node: parentNode.index });
    const radius = plant.genome.stemThickness * vine.thicknessScale * 1.3 + 1.5;
    for (const seg of vineSegments(plant, vine)) {
      const z = seg.node.depth - 0.002;
      const i = add('stem', seg.node.id, vid, seg.node.index, z);
      for (const t of [0.04, 0.2, 0.36, 0.52, 0.68, 0.84, 1]) {
        const q = cubic(seg.p0, seg.c1, seg.c2, seg.p3, t);
        put(i, { x: q.x, y: q.y, r: radius, u: t }, z, true);
      }
    }
  });
  const leafPiece = new Map<string, number>();
  const pitcherOf = new Map<number, { leaf: number; tendril: number }>();
  const tendrilOf = new Map<number, number>();
  /** +1 if the leaf stands in front of its stem, -1 if behind. */
  const side = new Map<number, number>();
  for (const leaf of Object.values(plant.leaves)) {
    const node = plant.nodes[leaf.nodeId];
    const vine = plant.vines[leaf.vineId];
    const vz = (node?.depth ?? vine?.depth ?? 0) - 0.002;
    const sd = leaf.depth >= vz ? 1 : -1;
    const li = add('leaf', leaf.id, leaf.vineId, node?.index ?? -1, leaf.depth);
    leafPiece.set(leaf.id, li);
    side.set(li, sd);
    const zAt = (u: number): number => vz + sd * SIDE + (leaf.depth - vz) * smoothstep(0.08, 0.55, u);
    // the sheath that clasps the stem, which the blade circles do not reach
    const clasp = 5 + plant.genome.stemThickness * (vine?.thicknessScale ?? 1) * 1.6;
    put(li, { x: leaf.base.x, y: leaf.base.y, r: clasp, u: 0 }, zAt(0), true);
    for (const c of leafCircles(leaf, LEAF_US)) put(li, c, zAt(c.u), c.u < LEAF_BASE);
    const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
    if (!t) continue;
    const p = t.pitcherId ? plant.pitchers[t.pitcherId] : null;
    const tz = p ? p.depth - 0.01 : t.depth;
    const ti = add('tendril', t.id, leaf.vineId, -1, tz);
    tendrilOf.set(ti, li);
    const tipZ = zAt(1);
    for (const c of tendrilCircles(t, leaf, p ?? null, 18, 2.6)) put(ti, c, tipZ + (tz - tipZ) * c.u, false);
    if (!p) continue;
    const pi = add('pitcher', p.id, leaf.vineId, -1, p.depth);
    pitcherOf.set(pi, { leaf: li, tendril: ti });
    for (const c of pitcherCircles(p)) put(pi, { ...c, r: c.r * 1.12 }, p.depth, false);
  }
  for (const f of Object.values(plant.flowers)) {
    const spine = flowerSpine(plant, f, f.bornAt + 9);
    if (!spine) continue;
    const fi = add('flower', f.id, f.vineId, plant.nodes[f.nodeId]?.index ?? -1, f.depth);
    for (let k = 0; k < spine.length; k += 3) put(fi, { x: spine[k].x, y: spine[k].y, r: k < spine.length * 0.4 ? 3 : 7, u: k / (spine.length - 1) }, f.depth, false);
  }

  // --- which of two overlapping pieces is in front, judged sample by sample
  const index = new SpatialIndex(22);
  for (const s of samples) index.insert(s);
  /** The class of the rule that puts X in front of Y at these samples, or -1 if none does. */
  const rule = (X: number, Y: number, sx: Sample, sy: Sample): number => {
    const x = pieces[X];
    const y = pieces[Y];
    if (x.kind === 'pitcher') {
      const own = pitcherOf.get(X)!;
      if (Y === own.leaf) return ATTACH;
      if (Y === own.tendril) return TIDY;
      if (y.kind === 'stem') return READ;
      if (y.kind === 'leaf' && sy.base) return READ;
      return -1;
    }
    if (x.kind === 'tendril') {
      if (Y === tendrilOf.get(X)) return ATTACH;
      if (y.kind === 'pitcher') return pitcherOf.get(Y)!.tendril === X ? -1 : READ;
      return y.kind === 'tendril' ? -1 : READ;
    }
    if (x.kind === 'leaf') {
      if (y.kind === 'stem') {
        const ownJoint = y.vine === x.vine && (y.node === x.node || y.node === x.node + 1);
        if (ownJoint) return side.get(X)! > 0 ? ATTACH : -1;
        // Along the same stretch of its own stem the inner half of a leaf is layered by depth (its side of the stem)
        const close = y.vine === x.vine && Math.abs(y.node - x.node) <= NEAR_NODES && sx.u < 0.5;
        return sx.base || close ? -1 : READ;
      }
      if (y.kind === 'leaf' && sy.base && !sx.base) {
        const close = y.vine === x.vine && Math.abs(y.node - x.node) <= NEAR_NODES && sx.u < 0.5;
        return close ? -1 : TIDY;
      }
      return -1;
    }
    if (x.kind === 'stem' && y.kind === 'leaf') {
      // the stem is in front of a leaf that stands behind it, at that leaf's own joint
      const ownJoint = y.vine === x.vine && (x.node === y.node || x.node === y.node + 1);
      return ownJoint && side.get(Y)! < 0 ? SIDE_OF_STEM : -1;
    }
    if (x.kind === 'stem' && y.kind === 'stem' && x.vine !== y.vine && x.z !== y.z) {
      // a side shoot against the stem it springs from
      const fx = foot.get(x.vine);
      const fy = foot.get(y.vine);
      const joined = (fx && fx.vine === y.vine && x.node <= 1 && Math.abs(fx.node - y.node) <= 1) || (fy && fy.vine === x.vine && y.node <= 1 && Math.abs(fy.node - x.node) <= 1);
      return joined && x.z > y.z ? ATTACH : -1;
    }
    return -1;
  };
  const N = pieces.length;
  /** Where each piece stood in the previous order (-1 if it is new). */
  const was = new Int32Array(N).fill(-1);
  if (previous) for (let i = 0; i < N; i++) was[i] = previous.rank.get(pieces[i].key) ?? -1;
  const votes = new Map<number, Float64Array>();
  /** Pairs of already painted pieces that come within NEAR of each other: close enough for a swap to show. */
  const near = new Set<number>();
  const reach = previous ? NEAR : 0;
  for (const a of samples) {
    index.query(a.x, a.y, a.r + reach, (o) => {
      const b = o as Sample;
      if (b.piece <= a.piece) return;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const w = Math.min(a.r, b.r, a.r + b.r - d);
      if (w <= 0) {
        if (d < a.r + b.r + reach && was[a.piece] >= 0 && was[b.piece] >= 0) near.add(a.piece * N + b.piece);
        return;
      }
      let cls = rule(a.piece, b.piece, a, b);
      let dir = 1;
      if (cls < 0) {
        cls = rule(b.piece, a.piece, b, a);
        dir = -1;
      }
      let amount = w;
      if (cls < 0) {
        const dz = a.z - b.z;
        if (dz === 0) return;
        cls = DEPTH;
        dir = dz > 0 ? 1 : -1;
        amount = w * Math.max(0.25, Math.min(1, Math.abs(dz) * 4));
      }
      const k = a.piece * N + b.piece;
      let v = votes.get(k);
      if (!v) votes.set(k, (v = new Float64Array(5)));
      v[cls] += dir * amount;
    });
  }

  // an organ's own chain is ordered whether or not its samples happen to touch: leaf, then tendril, then pitcher
  const chain = (behind: number, front: number): void => {
    const lo = Math.min(behind, front);
    const hi = Math.max(behind, front);
    let v = votes.get(lo * N + hi);
    if (!v) votes.set(lo * N + hi, (v = new Float64Array(5)));
    v[ATTACH] = (front === lo ? 1 : -1) * 1000;
  };
  for (const [ti, li] of tendrilOf) chain(li, ti);
  for (const [pi, own] of pitcherOf) chain(own.leaf, pi);
  // A pitcher is in front of its own tendril, but this is the first thing given up in a ring: a tendril's last
  // stretch showing over its own pitcher is a smaller fault than the tendril being cut in two by another organ.
  for (const [pi, own] of pitcherOf) {
    const lo = Math.min(own.tendril, pi);
    const hi = Math.max(own.tendril, pi);
    let v = votes.get(lo * N + hi);
    if (!v) votes.set(lo * N + hi, (v = new Float64Array(5)));
    v[TIDY] = (pi === lo ? 1 : -1) * 0.5;
  }

  // --- the graph of decisions
  const decisions: Decision[] = [];
  // What the order is asked to do about each decision. Usually that is the decision itself. Between two pieces
  // that were already painted, it is the way they were painted, unless a strong decision now says otherwise.
  const eBehind: number[] = [];
  const eFront: number[] = [];
  /** How readily it is given up in a ring: by rank first, then by amount. */
  const eRank: number[] = [];
  const eAmt: number[] = [];
  const out: number[][] = Array.from({ length: N }, () => []);
  const waiting = new Int32Array(N);
  for (const [k, v] of votes) {
    const a = Math.floor(k / N);
    const b = k - a * N;
    for (let c = 4; c >= 0; c--) {
      if (Math.abs(v[c]) < 1e-9) continue;
      let behind = v[c] > 0 ? b : a;
      let front = v[c] > 0 ? a : b;
      const amount = Math.min(9000, Math.abs(v[c]));
      decisions.push({ behind, front, cls: CLS[c], weight: BASE_WEIGHT[c] + amount });
      let rank = NEW_RANK[c];
      if (c < READ && was[behind] >= 0 && was[front] >= 0) {
        // already painted, and nothing strong to say about it: it stays as it was painted
        rank = SETTLED_RANK[was[behind] < was[front] ? c : DEPTH];
      }
      const conceded = was[behind] >= 0 && was[front] >= 0 && c < READ && was[behind] > was[front];
      if (conceded) [behind, front] = [front, behind];
      const e = eBehind.length;
      eBehind.push(behind);
      eFront.push(front);
      eRank.push(rank);
      eAmt.push(conceded ? 0 : amount);
      out[behind].push(e);
      waiting[front]++;
      break;
    }
  }
  // two painted pieces that nearly touch (a shadow, an edge) also stay as they were painted, as far as that goes
  for (const k of near) {
    const v = votes.get(k);
    if (v && v.some((x) => Math.abs(x) >= 1e-9)) continue;
    const a = Math.floor(k / N);
    const b = k - a * N;
    const behind = was[a] < was[b] ? a : b;
    const front = behind === a ? b : a;
    out[behind].push(eBehind.length);
    waiting[front]++;
    eBehind.push(behind);
    eFront.push(front);
    eRank.push(SETTLED_RANK[DEPTH]);
    eAmt.push(0);
  }

  // --- paint whatever has nothing left to go behind it, farthest first
  const byDepth = (i: number, j: number): number => {
    const p = pieces[i];
    const q = pieces[j];
    return p.z - q.z || KIND_ORDER[p.kind] - KIND_ORDER[q.kind] || (vineIndex.get(p.vine) ?? 0) - (vineIndex.get(q.vine) ?? 0) || p.node - q.node || i - j;
  };
  // With a previous order, pieces free to go in any order keep the one they had. A new piece is slotted in just
  // behind the first old piece that has to be in front of it (so that piece is not held back), else just in
  // front of the last old piece that has to be behind it, else next to the old piece nearest behind it in depth.
  let place: Float64Array | null = null;
  if (previous) {
    place = new Float64Array(N);
    const hi = new Float64Array(N).fill(Infinity);
    const lo = new Float64Array(N).fill(-Infinity);
    for (let e = 0; e < eBehind.length; e++) {
      const x = eBehind[e];
      const y = eFront[e];
      if (was[x] < 0 && was[y] >= 0) hi[x] = Math.min(hi[x], was[y]);
      if (was[y] < 0 && was[x] >= 0) lo[y] = Math.max(lo[y], was[x]);
    }
    // new pieces pass these on to the new pieces they are tied to (a leaf to its tendril and pitcher, and so on)
    for (let round = 0; round < 4; round++) {
      for (let e = 0; e < eBehind.length; e++) {
        const x = eBehind[e];
        const y = eFront[e];
        if (was[x] >= 0 || was[y] >= 0) continue;
        hi[x] = Math.min(hi[x], hi[y]);
        lo[y] = Math.max(lo[y], lo[x]);
      }
    }
    let last = -1;
    for (const i of Array.from({ length: N }, (_, n) => n).sort(byDepth)) {
      if (was[i] >= 0) last = was[i];
      place[i] = was[i] >= 0 ? was[i] : hi[i] < Infinity ? hi[i] - 0.5 : lo[i] > -Infinity ? lo[i] + 0.5 : last + 0.5;
    }
  }
  const tie = (i: number, j: number): number => (place ? place[i] - place[j] : 0) || byDepth(i, j);
  const heap: number[] = [];
  const push = (i: number): void => {
    heap.push(i);
    let k = heap.length - 1;
    while (k > 0) {
      const up = (k - 1) >> 1;
      if (tie(heap[k], heap[up]) >= 0) break;
      [heap[k], heap[up]] = [heap[up], heap[k]];
      k = up;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = k * 2 + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && tie(heap[l], heap[m]) < 0) m = l;
        if (r < heap.length && tie(heap[r], heap[m]) < 0) m = r;
        if (m === k) break;
        [heap[k], heap[m]] = [heap[m], heap[k]];
        k = m;
      }
    }
    return top;
  };
  const done = new Uint8Array(N);
  const queued = new Uint8Array(N);
  for (let i = 0; i < N; i++)
    if (!waiting[i]) {
      queued[i] = 1;
      push(i);
    }
  const rank = new Map<string, number>();
  const pos = new Int32Array(N);
  let painted = 0;
  const dropped = new Uint8Array(eBehind.length);
  const into: number[][] = Array.from({ length: N }, () => []);
  eFront.forEach((f, e) => into[f].push(e));
  /**
   * Nothing can be painted: every piece left is waiting on another, so some
   * of them wait on each other in a ring. In each group of pieces that wait
   * on one another (a strongly connected group) the one request that is
   * easiest to give up is given up: a new weak decision before the way two
   * pieces were already painted, that before a reading decision, and that
   * before attachment; within those, depth before side before tidiness, and
   * the smaller overlap first. This is repeated until something can be painted.
   */
  const breakRings = (): void => {
    const left = (i: number): boolean => !done[i] && !queued[i];
    const idx = new Int32Array(N).fill(-1);
    const low = new Int32Array(N);
    const comp = new Int32Array(N).fill(-1);
    const onStack = new Uint8Array(N);
    const stack: number[] = [];
    const groups: number[][] = [];
    let counter = 0;
    for (let root = 0; root < N; root++) {
      if (!left(root) || idx[root] >= 0) continue;
      // Tarjan, without recursion
      const work: Array<[number, number]> = [[root, 0]];
      idx[root] = low[root] = counter++;
      stack.push(root);
      onStack[root] = 1;
      while (work.length) {
        const top = work[work.length - 1];
        const v = top[0];
        const edges = out[v];
        if (top[1] < edges.length) {
          const e = edges[top[1]++];
          const w = eFront[e];
          if (dropped[e] || !left(w)) continue;
          if (idx[w] < 0) {
            idx[w] = low[w] = counter++;
            stack.push(w);
            onStack[w] = 1;
            work.push([w, 0]);
          } else if (onStack[w]) low[v] = Math.min(low[v], idx[w]);
          continue;
        }
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1][0];
          low[parent] = Math.min(low[parent], low[v]);
        }
        if (low[v] === idx[v]) {
          const g: number[] = [];
          for (;;) {
            const w = stack.pop()!;
            onStack[w] = 0;
            comp[w] = groups.length;
            g.push(w);
            if (w === v) break;
          }
          groups.push(g);
        }
      }
    }
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      if (g.length < 2) continue;
      let best = -1;
      for (const v of g) {
        for (const e of into[v]) {
          if (dropped[e] || comp[eBehind[e]] !== gi || !left(eBehind[e])) continue;
          if (best < 0) {
            best = e;
            continue;
          }
          const cmp = eRank[e] - eRank[best] || eAmt[e] - eAmt[best] || tie(eFront[e], eFront[best]) || tie(eBehind[e], eBehind[best]);
          if (cmp < 0) best = e;
        }
      }
      dropped[best] = 1;
      const f = eFront[best];
      if (--waiting[f] === 0) {
        queued[f] = 1;
        push(f);
      }
    }
  };
  while (painted < N) {
    while (!heap.length) breakRings();
    const i = pop();
    done[i] = 1;
    pos[i] = painted;
    rank.set(pieces[i].key, painted++);
    for (const e of out[i]) {
      const f = eFront[e];
      if (dropped[e] || done[f] || queued[f]) continue;
      if (--waiting[f] === 0) {
        queued[f] = 1;
        push(f);
      }
    }
  }
  const given: Record<DecisionClass, number> = { depth: 0, tidiness: 0, side: 0, reading: 0, attachment: 0 };
  for (const d of decisions) if (pos[d.behind] > pos[d.front]) given[d.cls]++;
  return { rank, pieces, decisions, given };
}
