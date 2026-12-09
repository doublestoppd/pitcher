import { applyMat, clamp, ellipsePoints, lerp, norm, rotate, sampleProfile, smoothstep, trs } from './geometry';
import type { Mat } from './geometry';
import type { Pitcher, PitcherFamily, PitcherShapeParams, PitcherStage, Vec } from './types';

/**
 * Pitcher geometry in asset-local "unit" space.
 *
 * The local origin is the tendril attachment anchor. The pitcher's centreline
 * has length 1: it leaves the anchor sideways (the hooked base that every
 * Nepenthes pitcher has), curves upright and ends at the mouth. +x is the FRONT
 * of the pitcher (low lip of the oblique mouth); the lid hinges at the back.
 * y is down, so the mouth is at roughly y = -0.9.
 *
 * Lower pitchers are attached at the front (they face their tendril), upper
 * pitchers at the back.
 */

type Profile = ReadonlyArray<readonly [number, number]>;

interface FamilyDef {
  label: string;
  profile: Profile;
  rimWidth: number;
  mouthTilt: number;
  mouthOpen: number;
  hookLength: number;
  lidSize: number;
  /** Height / nominal size, so squat families are not as tall as slender ones. */
  stature: number;
}

export const PITCHER_FAMILIES: Record<PitcherFamily, FamilyDef> = {
  cylindrical: {
    label: 'Elongated cylindrical',
    profile: [[0, 0.016], [0.1, 0.05], [0.22, 0.1], [0.36, 0.114], [0.52, 0.092], [0.8, 0.086], [1, 0.1]],
    rimWidth: 0.03,
    mouthTilt: 0.64,
    mouthOpen: 0.4,
    hookLength: 0.2,
    lidSize: 0.92,
    stature: 1.2,
  },
  bulbous: {
    label: 'Bulbous / squat',
    profile: [[0, 0.02], [0.08, 0.09], [0.24, 0.232], [0.44, 0.252], [0.64, 0.2], [0.82, 0.15], [1, 0.152]],
    rimWidth: 0.044,
    mouthTilt: 0.42,
    mouthOpen: 0.46,
    hookLength: 0.17,
    lidSize: 0.95,
    stature: 0.8,
  },
  hourglass: {
    label: 'Hourglass',
    profile: [[0, 0.016], [0.1, 0.07], [0.25, 0.172], [0.4, 0.17], [0.58, 0.084], [0.74, 0.08], [0.9, 0.122], [1, 0.152]],
    rimWidth: 0.036,
    mouthTilt: 0.5,
    mouthOpen: 0.42,
    hookLength: 0.19,
    lidSize: 0.9,
    stature: 1.0,
  },
  flared: {
    label: 'Flared peristome',
    profile: [[0, 0.018], [0.1, 0.075], [0.3, 0.15], [0.55, 0.15], [0.8, 0.134], [1, 0.158]],
    rimWidth: 0.125,
    mouthTilt: 0.3,
    mouthOpen: 0.56,
    hookLength: 0.19,
    lidSize: 0.8,
    stature: 0.9,
  },
  funnel: {
    label: 'Funnel-shaped upper',
    profile: [[0, 0.012], [0.14, 0.028], [0.34, 0.055], [0.58, 0.11], [0.82, 0.166], [1, 0.19]],
    rimWidth: 0.028,
    mouthTilt: 0.3,
    mouthOpen: 0.44,
    hookLength: 0.26,
    lidSize: 0.9,
    stature: 1.0,
  },
  globose: {
    label: 'Globose urn',
    profile: [[0, 0.02], [0.08, 0.11], [0.25, 0.27], [0.5, 0.3], [0.74, 0.24], [0.9, 0.15], [1, 0.13]],
    rimWidth: 0.03,
    mouthTilt: 0.18,
    mouthOpen: 0.5,
    hookLength: 0.15,
    lidSize: 0.55,
    stature: 0.66,
  },
  trumpet: {
    label: 'Trumpet / goblet',
    profile: [[0, 0.012], [0.15, 0.03], [0.4, 0.045], [0.6, 0.07], [0.78, 0.16], [0.92, 0.235], [1, 0.25]],
    rimWidth: 0.024,
    mouthTilt: 0.24,
    mouthOpen: 0.36,
    hookLength: 0.24,
    lidSize: 0.6,
    stature: 0.95,
  },
  slender: {
    label: 'Slender tubular',
    profile: [[0, 0.014], [0.1, 0.04], [0.25, 0.072], [0.45, 0.066], [0.75, 0.06], [1, 0.07]],
    rimWidth: 0.02,
    mouthTilt: 0.7,
    mouthOpen: 0.4,
    hookLength: 0.2,
    lidSize: 0.95,
    stature: 1.3,
  },
  saccate: {
    label: 'Saccate / pouched',
    profile: [[0, 0.03], [0.07, 0.14], [0.2, 0.25], [0.4, 0.235], [0.65, 0.19], [0.85, 0.17], [1, 0.185]],
    rimWidth: 0.07,
    mouthTilt: 0.62,
    mouthOpen: 0.5,
    hookLength: 0.14,
    lidSize: 1.05,
    stature: 0.82,
  },
};

export interface MouthGeom {
  c: Vec;
  /** Unit vector along the major axis (back -> front). */
  e: Vec;
  /** Unit vector toward the viewer-side (near) rim. */
  p: Vec;
  a: number;
  b: number;
  rim: number;
}

export interface PitcherGeom {
  s: number[];
  center: Vec[];
  cross: Vec[];
  half: number[];
  front: Vec[];
  back: Vec[];
  /** Closed body silhouette. */
  outline: Vec[];
  mouth: MouthGeom;
  hinge: Vec;
  /** Unit direction of travel into the pitcher at the attachment anchor. */
  attachDir: Vec;
  bbox: { x: number; y: number; w: number; h: number };
  /** Collision circles in unit space. */
  collision: Array<{ x: number; y: number; r: number }>;
}

const N = 44;
const geomCache = new Map<string, PitcherGeom>();

/**
 * The geometry last built for a shape object, with the values it was built from. This is asked for on every
 * animation frame for every pitcher in view, and making the cache key below (ten numbers formatted into a
 * string) each time cost more than everything else the pose of a pitcher takes. The values are compared, not
 * assumed: a shape that was changed in place is built again.
 */
const geomOf = new WeakMap<PitcherShapeParams, { geom: PitcherGeom; v: [string, string, number, number, number, number, number, number, number, number] }>();

export function buildPitcherGeom(p: PitcherShapeParams): PitcherGeom {
  const had = geomOf.get(p);
  if (had) {
    const v = had.v;
    if (v[0] === p.family && v[1] === p.morph && v[2] === p.widthScale && v[3] === p.bellyShift && v[4] === p.mouthTilt && v[5] === p.mouthOpen && v[6] === p.hookAngle && v[7] === p.hookLength && v[8] === p.rimWidth && v[9] === (p.neck ?? 0)) return had.geom;
  }
  const geom = buildPitcherGeomByValue(p);
  geomOf.set(p, { geom, v: [p.family, p.morph, p.widthScale, p.bellyShift, p.mouthTilt, p.mouthOpen, p.hookAngle, p.hookLength, p.rimWidth, p.neck ?? 0] });
  return geom;
}

function buildPitcherGeomByValue(p: PitcherShapeParams): PitcherGeom {
  const key = `${p.family}|${p.morph}|${p.widthScale.toFixed(3)}|${p.bellyShift.toFixed(3)}|${p.mouthTilt.toFixed(3)}|${p.mouthOpen.toFixed(3)}|${p.hookAngle.toFixed(3)}|${p.hookLength.toFixed(3)}|${p.rimWidth.toFixed(3)}|${(p.neck ?? 0).toFixed(2)}`;
  const hit = geomCache.get(key);
  if (hit) return hit;

  const fam = PITCHER_FAMILIES[p.family];
  const hs = p.morph === 'lower' ? 1 : -1;
  const profile: Profile = fam.profile.map(([s, w], i, arr) =>
    i === 0 || i === arr.length - 1 ? [s, w] : [clamp(s + p.bellyShift * Math.sin(Math.PI * s), 0.02, 0.98), w],
  );

  const s: number[] = [];
  const center: Vec[] = [];
  const cross: Vec[] = [];
  const half: number[] = [];
  const front: Vec[] = [];
  const back: Vec[] = [];
  let x = 0;
  let y = 0;
  const ds = 1 / N;
  const phiAt = (t: number): number => p.hookAngle * Math.pow(1 - smoothstep(0, p.hookLength, t), 1.15);
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    if (i > 0) {
      const pm = phiAt(t - ds / 2);
      x += -Math.sin(pm) * hs * ds;
      y += -Math.cos(pm) * ds;
    }
    const phi = phiAt(t);
    let e: Vec = { x: Math.cos(phi), y: -Math.sin(phi) * hs };
    e = rotate(e, p.mouthTilt * smoothstep(0.66, 1, t));
    const w = sampleProfile(profile, t) * p.widthScale;
    s.push(t);
    center.push({ x, y });
    cross.push(e);
    half.push(w);
    front.push({ x: x + e.x * w, y: y + e.y * w });
    back.push({ x: x - e.x * w, y: y - e.y * w });
  }

  const eTop = cross[N];
  const mouth: MouthGeom = {
    c: center[N],
    e: eTop,
    p: { x: -eTop.y, y: eTop.x },
    a: half[N],
    b: half[N] * p.mouthOpen,
    rim: p.rimWidth,
  };
  const nearArc = ellipsePoints(mouth.c, mouth.e, mouth.p, mouth.a, mouth.b, 0, Math.PI, 14);
  const outline = front.concat(nearArc.slice(1, -1), back.slice().reverse());
  // the peristome rises into a short neck at the back; the lid hinges on top of it
  const neck = mouth.rim * 0.8 + 0.014 + (p.neck ?? 0) * 0.1;
  const hinge = { x: mouth.c.x - eTop.x * (mouth.a + mouth.rim * 0.55), y: mouth.c.y - eTop.y * (mouth.a + mouth.rim * 0.55) - neck };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const lidReach = (mouth.a * 2 + mouth.rim) * 1.0;
  const extra: Vec[] = [
    ...ellipsePoints(mouth.c, mouth.e, mouth.p, mouth.a + mouth.rim, mouth.b + mouth.rim * 0.8, 0, Math.PI * 2, 16),
    { x: hinge.x, y: hinge.y - lidReach },
    { x: hinge.x + lidReach * 0.6, y: hinge.y - lidReach * 0.7 },
  ];
  for (const q of outline.concat(extra)) {
    if (q.x < minX) minX = q.x;
    if (q.y < minY) minY = q.y;
    if (q.x > maxX) maxX = q.x;
    if (q.y > maxY) maxY = q.y;
  }

  const collision = [0.22, 0.4, 0.58, 0.76, 0.94].map((t) => {
    const i = Math.round(t * N);
    return { x: center[i].x, y: center[i].y, r: half[i] + (t > 0.9 ? p.rimWidth * 0.6 : 0) };
  });
  // the open lid stands above the mouth and needs room too
  collision.push({ x: mouth.c.x, y: mouth.c.y - mouth.a * 0.95, r: mouth.a * 0.72 });

  const geom: PitcherGeom = {
    s,
    center,
    cross,
    half,
    front,
    back,
    outline,
    mouth,
    hinge,
    attachDir: norm({ x: -Math.sin(p.hookAngle) * hs, y: -Math.cos(p.hookAngle) }),
    bbox: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    collision,
  };
  geomCache.set(key, geom);
  return geom;
}

/* ------------------------------------------------------------ development */

export interface PitcherDevPose {
  stage: PitcherStage;
  /** Tendril extension 0..1. */
  extension: number;
  /** Overall scale 0..1 of the mature size. */
  scale: number;
  /** Width relative to the mature proportions (buds are slender). */
  widthMul: number;
  /** Lid opening 0..1. */
  lid: number;
  /** 1 = freshly formed (pale), 0 = fully coloured. */
  youth: number;
}

export function pitcherStageOf(dev: number): PitcherStage {
  if (dev < 0.16) return 'tendril';
  if (dev < 0.32) return 'bud';
  if (dev < 0.56) return 'inflating';
  if (dev < 0.76) return 'inflated';
  if (dev < 0.92) return 'opening';
  return 'mature';
}

export function pitcherDevPose(dev: number): PitcherDevPose {
  const d = clamp(dev);
  const pts: Profile = [[0, 0.03], [0.16, 0.08], [0.32, 0.3], [0.56, 0.74], [0.76, 1], [1, 1]];
  const wid: Profile = [[0, 0.5], [0.3, 0.46], [0.56, 0.84], [0.76, 1], [1, 1]];
  return {
    stage: pitcherStageOf(d),
    extension: lerp(0.3, 1, smoothstep(0, 0.34, d)),
    scale: clamp(sampleProfile(pts, d), 0.02, 1),
    widthMul: clamp(sampleProfile(wid, d), 0.4, 1),
    lid: smoothstep(0.76, 0.92, d),
    youth: 1 - smoothstep(0.3, 0.95, d),
  };
}

/** World matrix of a pitcher's unit-space artwork. */
export function pitcherMatrix(p: Pitcher, attach: Vec, tilt: number, scale = 1, widthMul = 1): Mat {
  const k = p.size * scale;
  return trs(attach, tilt, p.facing * k * widthMul, k);
}

/** World direction in which the tendril must arrive at the attachment anchor. */
export function pitcherAttachDir(p: Pitcher, geom: PitcherGeom, tilt: number): Vec {
  return norm(rotate({ x: geom.attachDir.x * p.facing, y: geom.attachDir.y }, tilt));
}

export function pitcherCollisionWorld(p: Pitcher): Array<{ x: number; y: number; r: number }> {
  const geom = buildPitcherGeom(p.shape);
  const m = pitcherMatrix(p, p.attach, p.tilt);
  return geom.collision.map((c) => {
    const w = applyMat(m, c);
    return { x: w.x, y: w.y, r: c.r * p.size };
  });
}
