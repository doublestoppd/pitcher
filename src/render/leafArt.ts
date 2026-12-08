import { DEFAULT_LOOK, facingLight } from './look';
import type { Look } from './look';
import { adjust, darken, depthTint, lighten, mix } from '../engine/color';
import { f1, polyPath, ribbonPath, smoothPath, smoothstep } from '../engine/geometry';
import type { LeafLocalGeom } from '../engine/leafShape';
import type { Genome, Leaf, Vec } from '../engine/types';

/** Renderer-agnostic drawing instructions for one leaf, in the leaf's local frame. */
export interface LeafArt {
  outline: string;
  near: string;
  far: string;
  midrib: string;
  /** Flared base that clasps the stem ('' when no stem radius is given). */
  clasp: string;
  /** Crease where the clasp meets the stem. */
  claspCrease: string;
  veins: string;
  sideVeins: string;
  sheen: string;
  sheenWidth: number;
  colors: { near: string; far: string; stroke: string; midrib: string; vein: string; sheen: string };
}

export function leafColors(genome: Genome, leaf: Leaf, age: number, look: Look = DEFAULT_LOOK, decline = 0): LeafArt['colors'] {
  const youth = 1 - smoothstep(1.2, 6.5, age);
  let base = adjust(genome.leafColor, leaf.hueShift, 0, leaf.lightShift);
  base = mix(base, genome.leafYoungColor, youth * 0.8);
  const underside = leaf.depth < -0.15;
  if (underside) base = adjust(base, 6, -0.07, 0.06);
  if (decline > 0) {
    // dying back: yellow first, then brown
    base = mix(base, '#c9b055', smoothstep(0, 0.5, decline) * 0.85);
    base = mix(base, '#8a6a42', smoothstep(0.35, 1, decline) * 0.9);
  }
  // blades lying square to the light are brighter than those seen along it
  base = adjust(base, 0, 0, (facingLight(look, leaf.angle) - 0.62) * 0.075);
  base = depthTint(base, leaf.depth, look.haze);
  return {
    near: lighten(base, 0.07),
    far: darken(base, 0.16),
    stroke: darken(base, 0.42),
    midrib: depthTint(mix(genome.tendrilColor, lighten(base, 0.5), 0.45), leaf.depth, look.haze),
    vein: darken(base, 0.3),
    sheen: lighten(base, 0.55),
  };
}

export function buildLeafArt(geom: LeafLocalGeom, leaf: Leaf, colors: LeafArt['colors'], tipHalfWidth = 0.3, stemR = 0): LeafArt {
  const n = geom.mid.length;
  const outlinePts = geom.near.concat(geom.far.slice(0, n - 1).reverse());
  const outline = smoothPath(outlinePts, true, f1);
  const near = smoothPath(geom.near, false, f1) + polyPath(geom.mid.slice().reverse(), false, f1).replace('M', 'L') + 'Z';
  const far = smoothPath(geom.far, false, f1) + polyPath(geom.mid.slice().reverse(), false, f1).replace('M', 'L') + 'Z';

  const maxW = Math.max(...geom.halfW);
  const ribBase = Math.max(tipHalfWidth, maxW * 0.08);
  const ribW = geom.us.map((u) => ribBase + (tipHalfWidth - ribBase) * Math.pow(u, 0.8));
  const midrib = ribbonPath(geom.mid, ribW, f1);

  // Nepenthes leaves clasp the stem: the base swells into a rounded sheath that wraps the node
  // and narrows smoothly into the midrib, instead of meeting the stem at a cut edge.
  let clasp = '';
  let claspCrease = '';
  if (stemR > 0 && n > 4) {
    const total = Math.hypot(geom.mid[n - 1].x - geom.mid[0].x, geom.mid[n - 1].y - geom.mid[0].y) || 1;
    const R = Math.min(stemR * 1.06, total * 0.2);
    const reach = Math.min(0.34, Math.max(0.1, (R * 6.5) / total));
    const up: Vec[] = [];
    const down: Vec[] = [];
    // rounded back, wrapping a little way round the stem
    const t0x = geom.mid[1].x - geom.mid[0].x;
    const t0y = geom.mid[1].y - geom.mid[0].y;
    const tl = Math.hypot(t0x, t0y) || 1;
    const bx = -t0x / tl;
    const by = -t0y / tl;
    for (const deg of [80, 62, 44, 26, 10]) {
      const a = (deg * Math.PI) / 180;
      const c = { x: geom.mid[0].x + bx * R * Math.sin(a), y: geom.mid[0].y + by * R * Math.sin(a) };
      up.push({ x: c.x + geom.nrm[0].x * R * Math.cos(a), y: c.y + geom.nrm[0].y * R * Math.cos(a) });
      down.push({ x: c.x - geom.nrm[0].x * R * Math.cos(a), y: c.y - geom.nrm[0].y * R * Math.cos(a) });
    }
    for (let i = 0; i < n; i++) {
      const u = geom.us[i];
      // one point past the reach, at the midrib's own width, so the sheath runs out without a step
      const k = Math.max(0, 1 - u / reach);
      const w = ribW[i] + (R - ribW[i]) * k * k * (3 - 2 * k);
      up.push({ x: geom.mid[i].x + geom.nrm[i].x * w, y: geom.mid[i].y + geom.nrm[i].y * w });
      down.push({ x: geom.mid[i].x - geom.nrm[i].x * w, y: geom.mid[i].y - geom.nrm[i].y * w });
      if (u > reach) break;
    }
    clasp = smoothPath(up.concat(down.reverse()), true, f1);
    const cx = geom.mid[0].x;
    const cy = geom.mid[0].y;
    claspCrease = `M${f1(cx + geom.nrm[0].x * R * 0.8 + bx * R * 0.2)} ${f1(cy + geom.nrm[0].y * R * 0.8 + by * R * 0.2)}Q${f1(cx - bx * R * 0.55)} ${f1(cy - by * R * 0.55)} ${f1(cx - geom.nrm[0].x * R * 0.8 + bx * R * 0.2)} ${f1(cy - geom.nrm[0].y * R * 0.8 + by * R * 0.2)}`;
  }

  // Nepenthes venation: a few longitudinal veins running parallel to the margin...
  const along = (frac: number, face: number, sign: number): Vec[] => {
    const pts: Vec[] = [];
    for (let i = 1; i < n - 1; i++) {
      const k = geom.halfW[i] * face * frac * sign;
      pts.push({ x: geom.mid[i].x + geom.nrm[i].x * k, y: geom.mid[i].y + geom.nrm[i].y * k });
    }
    return pts;
  };
  let veins = '';
  for (const frac of [0.5, 0.82]) {
    veins += smoothPath(along(frac, leaf.faceNear, 1), false, f1);
    if (leaf.faceFar > 0.4) veins += smoothPath(along(frac, leaf.faceFar, -1), false, f1);
  }
  // ...crossed by fine oblique veins.
  let sideVeins = '';
  for (let i = 2; i < n - 3; i += 2) {
    const m = geom.mid[i];
    const a = geom.near[i + 2];
    sideVeins += `M${f1(m.x)} ${f1(m.y)}L${f1(m.x + (a.x - m.x) * 0.9)} ${f1(m.y + (a.y - m.y) * 0.9)}`;
    if (leaf.faceFar > 0.4) {
      const b = geom.far[i + 2];
      sideVeins += `M${f1(m.x)} ${f1(m.y)}L${f1(m.x + (b.x - m.x) * 0.9)} ${f1(m.y + (b.y - m.y) * 0.9)}`;
    }
  }
  const sheenPts = along(0.5, leaf.faceNear, 1).slice(2, -3);
  return {
    outline,
    near,
    far,
    midrib,
    clasp,
    claspCrease,
    veins,
    sideVeins,
    sheen: sheenPts.length > 2 ? smoothPath(sheenPts, false, f1) : '',
    sheenWidth: maxW * leaf.faceNear * 0.42,
    colors,
  };
}
