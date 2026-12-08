import { add, lerp, lerpAngle, rotate, smoothstep, ease } from './geometry';
import { hashString } from './rng';
import type { Leaf, LeafStage, LeafTemplateId, Vec } from './types';

/**
 * Leaf artwork lives in a normalised asset space: u in [0, 1] runs along the
 * midrib from the stem attachment to the tip, v in [-0.5, 0.5] across the lamina.
 * `leafLocalGeom` is the single transform from that space into the leaf's local
 * frame (base at the origin, base direction along +x). Both the engine (tendril
 * origin, collision) and the renderer use it, so anchors cannot drift apart.
 */

export interface LeafTemplate {
  id: LeafTemplateId;
  label: string;
  /** Exponent pair of the width profile and the residual width at the base. */
  a: number;
  b: number;
  baseWidth: number;
}

export const LEAF_TEMPLATE_DEFS: Record<LeafTemplateId, LeafTemplate> = {
  lanceolate: { id: 'lanceolate', label: 'Lanceolate', a: 0.72, b: 0.85, baseWidth: 0.2 },
  oblong: { id: 'oblong', label: 'Oblong', a: 0.9, b: 0.5, baseWidth: 0.3 },
  spathulate: { id: 'spathulate', label: 'Spathulate', a: 1.45, b: 0.8, baseWidth: 0.16 },
  elliptic: { id: 'elliptic', label: 'Elliptic', a: 1.0, b: 0.72, baseWidth: 0.14 },
};

export const templateIdOf = (assetId: string): LeafTemplateId =>
  (assetId.replace('leaf:', '') as LeafTemplateId) in LEAF_TEMPLATE_DEFS
    ? (assetId.replace('leaf:', '') as LeafTemplateId)
    : 'lanceolate';

/** Half-width profile, 0..1, as a function of position along the midrib. */
export function leafWidthProfile(t: LeafTemplate, u: number): number {
  const s = Math.sin(Math.PI * Math.pow(u, t.a));
  const blade = Math.pow(Math.max(0, s), t.b);
  const base = t.baseWidth * Math.pow(1 - u, 3) * (0.3 + 0.7 * smoothstep(0, 0.09, u));
  // slightly acuminate tip that narrows into the tendril
  const tip = 1 - 0.25 * smoothstep(0.8, 1, u);
  return Math.max(blade * tip, base);
}

export interface LeafPose {
  angle: number;
  scale: number;
  widthMul: number;
  bendMul: number;
}

export function leafStageOf(growth: number): LeafStage {
  if (growth < 0.15) return 'emerging';
  if (growth < 0.5) return 'unfurling';
  if (growth < 1) return 'expanding';
  return 'mature';
}

/** Pose of a leaf at a given growth value (1 = the stored, final geometry). */
export function leafPose(leaf: Leaf, growth: number): LeafPose {
  if (growth >= 1) return { angle: leaf.angle, scale: 1, widthMul: 1, bendMul: 1 };
  const g = Math.max(0, growth);
  return {
    angle: lerpAngle(leaf.emergeAngle, leaf.angle, ease(g * 1.35)),
    scale: lerp(0.1, 1, ease(g)),
    widthMul: lerp(0.22, 1, smoothstep(0.1, 0.85, g)),
    bendMul: lerp(0.15, 1, ease(g)),
  };
}

export interface LeafLocalGeom {
  us: number[];
  mid: Vec[];
  /** Unit normals (already multiplied by the leaf's flip). */
  nrm: Vec[];
  near: Vec[];
  far: Vec[];
  halfW: number[];
  tip: Vec;
  /** Tangent angle at the tip, in the local frame. */
  tipAngle: number;
  length: number;
}

const SAMPLES = 20;

export function leafLocalGeom(leaf: Leaf, pose: LeafPose, samples = SAMPLES): LeafLocalGeom {
  const tpl = LEAF_TEMPLATE_DEFS[templateIdOf(leaf.assetId)];
  const L = leaf.length * leaf.lengthFactor * pose.scale;
  const W = leaf.width * pose.scale * pose.widthMul;
  const bend = leaf.bend * pose.bendMul;
  const marginPhase = (hashString(leaf.id) % 628) / 100;
  const us: number[] = [];
  const mid: Vec[] = [];
  const nrm: Vec[] = [];
  const near: Vec[] = [];
  const far: Vec[] = [];
  const halfW: number[] = [];
  let x = 0;
  let y = 0;
  let theta = 0;
  const ds = L / samples;
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    theta = bend * Math.pow(u, 1.4) + leaf.wave * Math.sin(u * Math.PI * 2) * pose.bendMul;
    if (i > 0) {
      const um = (i - 0.5) / samples;
      const tm = bend * Math.pow(um, 1.4) + leaf.wave * Math.sin(um * Math.PI * 2) * pose.bendMul;
      x += Math.cos(tm) * ds;
      y += Math.sin(tm) * ds;
    }
    const n = { x: -Math.sin(theta) * leaf.flip, y: Math.cos(theta) * leaf.flip };
    const undulation = 1 + 0.035 * Math.sin(u * 17 + marginPhase) + 0.02 * Math.sin(u * 31 + marginPhase * 2);
    const hw = leafWidthProfile(tpl, u) * W * 0.5 * undulation;
    us.push(u);
    mid.push({ x, y });
    nrm.push(n);
    halfW.push(hw);
    near.push({ x: x + n.x * hw * leaf.faceNear, y: y + n.y * hw * leaf.faceNear });
    far.push({ x: x - n.x * hw * leaf.faceFar, y: y - n.y * hw * leaf.faceFar });
  }
  return { us, mid, nrm, near, far, halfW, tip: mid[samples], tipAngle: theta, length: L };
}

/** Map a normalised asset-space point (u, v) into the leaf's local frame. */
export function leafLocalPoint(geom: LeafLocalGeom, leaf: Leaf, u: number, vv: number): Vec {
  const f = Math.max(0, Math.min(1, u)) * (geom.mid.length - 1);
  const i = Math.min(geom.mid.length - 2, Math.floor(f));
  const t = f - i;
  const m = { x: lerp(geom.mid[i].x, geom.mid[i + 1].x, t), y: lerp(geom.mid[i].y, geom.mid[i + 1].y, t) };
  const n = geom.nrm[i];
  const hw = lerp(geom.halfW[i], geom.halfW[i + 1], t);
  const side = vv >= 0 ? leaf.faceNear : leaf.faceFar;
  return { x: m.x + n.x * hw * 2 * vv * side, y: m.y + n.y * hw * 2 * vv * side };
}

export interface LeafWorld {
  tip: Vec;
  tipAngle: number;
}

/** World position and tangent of the tendril anchor (leaf tip). */
export function leafTipWorld(leaf: Leaf, pose: LeafPose, geom: LeafLocalGeom, extraRotation = 0): LeafWorld {
  const a = pose.angle + extraRotation;
  return { tip: add(leaf.base, rotate(geom.tip, a)), tipAngle: a + geom.tipAngle };
}

const matureCache = new WeakMap<Leaf, { geom: LeafLocalGeom; tip: Vec; tipAngle: number }>();

/** Cached mature geometry (the stored, final shape of the leaf). */
export function matureLeaf(leaf: Leaf): { geom: LeafLocalGeom; tip: Vec; tipAngle: number } {
  let hit = matureCache.get(leaf);
  if (!hit) {
    const pose = leafPose(leaf, 1);
    const geom = leafLocalGeom(leaf, pose);
    const w = leafTipWorld(leaf, pose, geom);
    hit = { geom, tip: w.tip, tipAngle: w.tipAngle };
    matureCache.set(leaf, hit);
  }
  return hit;
}
