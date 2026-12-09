import { add, clamp, cubic, cubicTangent, dist, fromAngle, lerp, mul, norm, smoothstep } from './geometry';
import type { Mat } from './geometry';
import { leafLocalGeom, leafPose, leafTipWorld, matureLeaf } from './leafShape';
import type { LeafLocalGeom, LeafPose } from './leafShape';
import { buildPitcherGeom, pitcherAttachDir, pitcherDevPose, pitcherMatrix } from './pitcherShape';
import type { PitcherDevPose, PitcherGeom } from './pitcherShape';
import { LEAF_DURATION, LEAF_FADE, PITCHER_DURATION, PITCHER_FADE, STEM_DURATION } from './types';
import type { GrowthNode, Leaf, Pitcher, Plant, Tendril, Vec, Vine } from './types';

/**
 * Current pose of organs at a given developmental clock (and optional ambient
 * sway). Everything is derived top-down — leaf, then its tendril origin, then
 * the pitcher — so attached organs can never visibly separate.
 */

export const leafGrowthAt = (leaf: Leaf, clock: number): number => clamp((clock - leaf.bornAt) / LEAF_DURATION);
export const pitcherDevAt = (p: Pitcher, clock: number): number => clamp((clock - p.bornAt) / PITCHER_DURATION);
export const tendrilExtAt = (t: Tendril, clock: number): number =>
  lerp(0.25, 1, smoothstep(0, 2.2, clock - t.bornAt));

/* ------------------------------------------------------------------ life */

/** How far a pitcher is through dying: 0 = alive, 1 = dropped. A pure function of the clock. */
export function pitcherDecline(plant: Plant, p: Pitcher, clock: number): number {
  if (!plant.ageing || p.kept) return 0;
  return clamp((clock - p.bornAt - p.lifespan) / PITCHER_FADE);
}

/** How far a leaf is through dying: 0 = alive, 1 = dropped. A leaf carrying a kept pitcher never ages. */
export function leafDecline(plant: Plant, leaf: Leaf, clock: number): number {
  if (!plant.ageing) return 0;
  const age = clock - leaf.bornAt - leaf.lifespan;
  if (age <= 0) return 0;
  const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
  const p = t?.pitcherId ? plant.pitchers[t.pitcherId] : null;
  if (p?.kept) return 0;
  return clamp(age / LEAF_FADE);
}

export interface Sway {
  leafRot: number;
  pitcherDx: number;
  pitcherRot: number;
  /** Vertical part of the pitcher's swing (the frame it is drawn in may itself be turned). */
  pitcherDy?: number;
  /** Turns the tendril's rest offset, so a pitcher keeps hanging straight down when its stem leans. */
  hangRot?: number;
  /** Fixed end for a pitcherless tendril (one that holds a support), in the frame it is drawn in. */
  tendrilEnd?: Vec;
}

export const NO_SWAY: Sway = { leafRot: 0, pitcherDx: 0, pitcherRot: 0 };

export interface ChainPose {
  growth: number;
  leafPose: LeafPose;
  leafGeom: LeafLocalGeom;
  /** Dying back: 0 = alive .. 1 = dropped, for the leaf and for its pitcher. */
  leafDecline: number;
  pitcherDecline: number;
  /** World rotation of the leaf's local frame. */
  leafRot: number;
  /** Current world position of the leaf base (rides the elongating internode). */
  base: Vec;
  tip: Vec;
  tipAngle: number;
  tendril: Tendril | null;
  tendrilPts: Vec[] | null;
  tendrilWidths: number[] | null;
  pitcher: Pitcher | null;
  pitcherGeom: PitcherGeom | null;
  dev: PitcherDevPose | null;
  attach: Vec | null;
  tilt: number;
  matrix: Mat | null;
}

const TENDRIL_SAMPLES = 32;

/** The cubic a tendril follows between its two anchors (the renderer draws from the same curve). */
export function tendrilCurve(t: Tendril, p0: Vec, tipAngle: number, p3: Vec, endDir: Vec): { c1: Vec; c2: Vec; chord: number } {
  const chord = dist(p0, p3);
  const d0 = fromAngle(tipAngle); // leaves the leaf tip along the midrib, then gravity takes over
  const c1 = add(add(p0, mul(d0, t.h0 * chord)), { x: 0, y: t.sag * chord });
  const c2 = add(p3, mul(endDir, -t.h1 * chord));
  return { c1, c2, chord };
}

/** Sampled centreline of a tendril between its two anchors. */
export function tendrilPoints(t: Tendril, p0: Vec, tipAngle: number, p3: Vec, endDir: Vec, samples = TENDRIL_SAMPLES): Vec[] {
  const { c1, c2, chord } = tendrilCurve(t, p0, tipAngle, p3, endDir);
  const pts: Vec[] = [];
  let coilT: Vec | null = null;
  let coilN: Vec | null = null;
  let r = 0;
  const window = 0.17;
  if (t.coil) {
    coilT = norm(cubicTangent(p0, c1, c2, p3, t.coil.t));
    coilN = { x: -coilT.y, y: coilT.x };
    if (coilN.y < 0) coilN = { x: -coilN.x, y: -coilN.y }; // loops hang downward
    r = Math.min(t.coil.radius, chord * 0.16);
  }
  for (let i = 0; i <= samples; i++) {
    const tt = i / samples;
    let p = cubic(p0, c1, c2, p3, tt);
    if (t.coil && coilT && coilN) {
      const k = (tt - (t.coil.t - window)) / (2 * window);
      if (k > 0 && k < 1) {
        const phi = k * Math.PI * 2 * t.coil.turns;
        p = {
          x: p.x + r * ((1 - Math.cos(phi)) * coilN.x + Math.sin(phi) * coilT.x),
          y: p.y + r * ((1 - Math.cos(phi)) * coilN.y + Math.sin(phi) * coilT.y),
        };
      }
    }
    pts.push(p);
  }
  return pts;
}

export function tendrilHalfWidths(t: Tendril, endWidth: number, samples = TENDRIL_SAMPLES): number[] {
  const out: number[] = [];
  for (let i = 0; i <= samples; i++) {
    const k = i / samples;
    const thin = Math.min(t.widthBase, Math.max(t.widthEnd, 0.5)) * 0.7;
    const w = k < 0.5 ? lerp(t.widthBase, thin, smoothstep(0, 0.5, k)) : lerp(thin, endWidth, smoothstep(0.62, 1, k));
    // a tendril is not a wire: it thickens a little again where it turns into the pitcher's stalk
    out.push(Math.max(0.3, w) * (1 + 0.22 * Math.sin(Math.PI * smoothstep(0.55, 0.98, k))));
  }
  return out;
}

/**
 * Pose of a leaf and everything hanging from it. `withTendril` false leaves out the tendril's sampled curve and
 * widths (`tendrilPts`, `tendrilWidths`), for a caller that only needs to know where things are: everything else
 * is the same.
 */
export function chainPose(plant: Plant, leaf: Leaf, clock: number, sway: Sway = NO_SWAY, withTendril = true): ChainPose {
  const growth = leafGrowthAt(leaf, clock);
  let pose = leafPose(leaf, growth);
  let base = leaf.base;
  if (clock - leaf.bornAt < STEM_DURATION) {
    // the internode below is still elongating: the leaf rides its tip
    const node = plant.nodes[leaf.nodeId];
    const np = nodePoseAt(plant, node, clock);
    if (np.ext < 1) {
      base = { x: leaf.base.x + np.pos.x - node.pos.x, y: leaf.base.y + np.pos.y - node.pos.y };
      pose = { ...pose, angle: pose.angle + wrapAngle(np.heading - node.heading) };
    }
  }
  const dying = leafDecline(plant, leaf, clock);
  if (dying > 0) {
    // a dying leaf sags toward the ground, curls and narrows
    const sag = smoothstep(0, 1, dying);
    const down = Math.cos(pose.angle) >= 0 ? 1 : -1;
    pose = { angle: pose.angle + down * 0.85 * sag, scale: pose.scale * (1 - 0.08 * sag), widthMul: pose.widthMul * (1 - 0.45 * sag), bendMul: pose.bendMul * (1 + 0.7 * sag) };
  }
  let geom: LeafLocalGeom;
  let tip: Vec;
  let tipAngle: number;
  if (growth >= 1 && sway.leafRot === 0 && dying === 0) {
    const m = matureLeaf(leaf);
    geom = m.geom;
    tip = m.tip;
    tipAngle = m.tipAngle;
  } else {
    geom = growth >= 1 && dying === 0 ? matureLeaf(leaf).geom : leafLocalGeom(leaf, pose);
    const w = leafTipWorld(leaf, pose, geom, sway.leafRot);
    tip = base === leaf.base ? w.tip : { x: w.tip.x + base.x - leaf.base.x, y: w.tip.y + base.y - leaf.base.y };
    tipAngle = w.tipAngle;
  }
  const out: ChainPose = {
    growth,
    leafDecline: dying,
    pitcherDecline: 0,
    leafPose: pose,
    leafGeom: geom,
    leafRot: pose.angle + sway.leafRot,
    base,
    tip,
    tipAngle,
    tendril: null,
    tendrilPts: null,
    tendrilWidths: null,
    pitcher: null,
    pitcherGeom: null,
    dev: null,
    attach: null,
    tilt: 0,
    matrix: null,
  };
  const tendril = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
  if (!tendril) return out;
  out.tendril = tendril;
  const leafScale = pose.scale;
  const pitcher = tendril.pitcherId ? plant.pitchers[tendril.pitcherId] : null;
  if (!pitcher) {
    const ext = tendrilExtAt(tendril, clock) * leafScale;
    const end = sway.tendrilEnd ?? { x: tip.x + tendril.restOffset.x * ext + sway.pitcherDx * 0.5, y: tip.y + tendril.restOffset.y * ext };
    if (!withTendril) return out;
    out.tendrilPts = tendrilPoints(tendril, tip, tipAngle, end, fromAngle(tendril.freeEndAngle));
    out.tendrilWidths = tendrilHalfWidths(tendril, tendril.widthEnd).map((w) => w * lerp(0.5, 1, leafScale));
    return out;
  }
  const dev = pitcherDevPose(pitcherDevAt(pitcher, clock));
  // a pitcher dies with its leaf if it has not already gone
  const gone = Math.max(pitcherDecline(plant, pitcher, clock), dying);
  out.pitcherDecline = gone;
  if (gone > 0) {
    const wither = smoothstep(0.4, 1, gone);
    dev.widthMul *= 1 - 0.42 * wither;
    dev.scale *= 1 - 0.1 * wither;
    dev.lid *= 1 - 0.9 * wither; // the lid collapses over the mouth
  }
  const ext = dev.extension * lerp(0.3, 1, leafScale);
  let ox = tendril.restOffset.x * ext;
  let oy = tendril.restOffset.y * ext;
  if (sway.hangRot) {
    const hc = Math.cos(sway.hangRot);
    const hs = Math.sin(sway.hangRot);
    [ox, oy] = [ox * hc - oy * hs, ox * hs + oy * hc];
  }
  const attach = {
    x: tip.x + ox + sway.pitcherDx,
    y: tip.y + oy + (sway.pitcherDy ?? 0),
  };
  const tilt = pitcher.tilt + sway.pitcherRot;
  const pg = buildPitcherGeom(pitcher.shape);
  out.pitcher = pitcher;
  out.pitcherGeom = pg;
  out.dev = dev;
  out.attach = attach;
  out.tilt = tilt;
  out.matrix = pitcherMatrix(pitcher, attach, tilt, dev.scale, dev.widthMul);
  if (!withTendril) return out;
  out.tendrilPts = tendrilPoints(tendril, tip, tipAngle, attach, pitcherAttachDir(pitcher, pg, tilt));
  const endWidth = Math.max(tendril.widthEnd, pg.half[0] * pitcher.size * dev.scale * 0.95);
  out.tendrilWidths = tendrilHalfWidths(tendril, endWidth).map((w) => w * lerp(0.55, 1, leafScale));
  return out;
}

/* ------------------------------------------------------------------ stems */

export interface StemSegment {
  node: GrowthNode;
  p0: Vec;
  c1: Vec;
  c2: Vec;
  p3: Vec;
  /** Stem tangent angle at p3. */
  heading: number;
  /** Elongation 0..1 (1 = the stored, final internode). */
  ext: number;
}

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Elongation 0..1 of the internode that ends at `node`. Complete once a later node exists. */
export function nodeExtAt(plant: Plant, node: GrowthNode, clock: number): number {
  const age = clock - node.bornAt;
  if (age >= STEM_DURATION) return 1;
  if (age <= 0) return 0;
  const vine = plant.vines[node.vineId];
  const nextId = vine.nodeIds[node.index + 1];
  if (nextId && plant.nodes[nextId].bornAt <= clock) return 1;
  const t = age / STEM_DURATION;
  return t * (2 - t) * 0.6 + t * 0.4; // quick emergence, gentle arrival
}

/** The stored (final) Bézier of the internode arriving at `node`. */
export function nodeSegment(plant: Plant, node: GrowthNode): StemSegment {
  const vine = plant.vines[node.vineId];
  const prev = node.index > 0 ? plant.nodes[vine.nodeIds[node.index - 1]] : null;
  const p0 = prev ? prev.pos : vine.origin;
  const h0 = prev ? prev.heading : vine.heading0;
  return { node, p0, c1: add(p0, fromAngle(h0, node.handleOut)), c2: add(node.pos, fromAngle(node.heading, -node.handleIn)), p3: node.pos, heading: node.heading, ext: 1 };
}

/** The part [0, e] of a segment, as its own Bézier (de Casteljau). */
function trimSegment(s: StemSegment, e: number): StemSegment {
  const l = (a: Vec, b: Vec): Vec => ({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e });
  const a = l(s.p0, s.c1);
  const b = l(s.c1, s.c2);
  const c = l(s.c2, s.p3);
  const ab = l(a, b);
  const bc = l(b, c);
  const p = l(ab, bc);
  const tan = e > 0.02 ? { x: p.x - ab.x, y: p.y - ab.y } : { x: s.c1.x - s.p0.x, y: s.c1.y - s.p0.y };
  return { node: s.node, p0: s.p0, c1: a, c2: ab, p3: p, heading: Math.atan2(tan.y, tan.x), ext: e };
}

/** Current position and heading of a node while its internode elongates. */
export function nodePoseAt(plant: Plant, node: GrowthNode, clock: number): { pos: Vec; heading: number; ext: number } {
  const ext = nodeExtAt(plant, node, clock);
  if (ext >= 1) return { pos: node.pos, heading: node.heading, ext: 1 };
  const s = trimSegment(nodeSegment(plant, node), ext);
  return { pos: s.p3, heading: s.heading, ext };
}

/** Stem segments as they are at `clock`: unborn nodes are left out, the growing internode is partial. */
export function vineSegmentsAt(plant: Plant, vine: Vine, clock: number): StemSegment[] {
  const out: StemSegment[] = [];
  for (const s of vineSegments(plant, vine)) {
    if (s.node.bornAt > clock) break;
    const ext = nodeExtAt(plant, s.node, clock);
    out.push(ext >= 1 ? s : trimSegment(s, ext));
  }
  return out;
}

export function vineSegments(plant: Plant, vine: Vine): StemSegment[] {
  const out: StemSegment[] = [];
  let prevPos = vine.origin;
  let prevHeading = vine.heading0;
  for (const id of vine.nodeIds) {
    const node = plant.nodes[id];
    out.push({
      node,
      p0: prevPos,
      c1: add(prevPos, fromAngle(prevHeading, node.handleOut)),
      c2: add(node.pos, fromAngle(node.heading, -node.handleIn)),
      p3: node.pos,
      heading: node.heading,
      ext: 1,
    });
    prevPos = node.pos;
    prevHeading = node.heading;
  }
  return out;
}

/** Stem radius at a node; thickens gradually with age, within limits. */
export function stemRadius(plant: Plant, vine: Vine, bornAt: number, clock: number): number {
  const age = Math.max(0, clock - bornAt);
  const base = plant.genome.stemThickness * vine.thicknessScale;
  return base * (0.3 + 0.7 * smoothstep(0, 9, age)) * (1 + 0.3 * smoothstep(10, 70, age));
}

export function vineTip(plant: Plant, vine: Vine): { pos: Vec; heading: number } {
  if (!vine.nodeIds.length) return { pos: vine.origin, heading: vine.heading0 };
  const n = plant.nodes[vine.nodeIds[vine.nodeIds.length - 1]];
  return { pos: n.pos, heading: n.heading };
}
