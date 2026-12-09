import { DEFAULT_LOOK, facingLight } from './look';
import type { Look } from './look';
import { adjust, darken, depthTint, lighten, mix } from '../engine/color';
import { f1, polyPath, ribbonPath, smoothPath, smoothstep } from '../engine/geometry';
import type { LeafLocalGeom } from '../engine/leafShape';
import { hashString, rngFor } from '../engine/rng';
import type { Genome, Leaf, Vec } from '../engine/types';
import { bow, signed, unit } from './organic';

/** Renderer-agnostic drawing instructions for one leaf, in the leaf's local frame. */
export interface LeafArt {
  outline: string;
  near: string;
  far: string;
  midrib: string;
  /** Flared base that clasps the stem ('' when no stem radius is given). */
  clasp: string;
  /**
   * Where the clasp comes out of the stem, as a line along which its colour changes
   * (x1 y1 x2 y2, in the leaf's own space): the stem's colour at the first point, its own at the second.
   */
  claspFade: [number, number, number, number] | null;
  veins: string;
  sideVeins: string;
  sheen: string;
  sheenWidth: number;
  /** Open margin lines, so the lit edge can be drawn lighter than the shaded one. */
  edgeNear: string;
  edgeFar: string;
  /** Shadow in the crease beside the midrib. */
  fold: string;
  foldWidth: number;
  /** Large soft patches of slightly different green. */
  mottle: string;
  /** Wear that comes with age ('' on young leaves): dried tip, spots. */
  /** Ends of a gradient along the midrib over which the tip yellows then browns; null on a sound leaf. */
  dryTip: [number, number, number, number] | null;
  spots: string;
  colors: { near: string; far: string; stroke: string; midrib: string; vein: string; sheen: string };
}

export function leafColors(genome: Genome, leaf: Leaf, age: number, look: Look = DEFAULT_LOOK, decline = 0, vary?: (hex: string) => string): LeafArt['colors'] {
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
  // the colour-variation field where this leaf grows (see ./variation)
  if (vary) base = vary(base);
  const v = vary ?? ((hex: string) => hex);
  return {
    near: lighten(base, 0.07),
    far: darken(base, 0.16),
    stroke: darken(base, 0.42),
    // new growth is flushed red, and on some plants midribs and tendrils stay reddish for life
    midrib: v(depthTint(mix(mix(genome.tendrilColor, lighten(base, 0.5), 0.45), '#b4554a', (hashString(genome.leafColor) % 3 === 0 ? 0.3 : 0.04) + youth * 0.3) , leaf.depth, look.haze)),
    vein: darken(base, 0.3),
    sheen: lighten(base, 0.55),
  };
}

export function buildLeafArt(geom: LeafLocalGeom, leaf: Leaf, colors: LeafArt['colors'], tipHalfWidth = 0.3, stemR = 0, wear = 0): LeafArt {
  const n = geom.mid.length;
  // No real midrib is ruled either: the whole blade is carried a little to one side and back along its length.
  // The shift is zero at the base and at the tip, with zero slope at both, so the leaf still leaves the stem
  // where it did and the tendril still starts at the same point, heading the same way.
  {
    const len = Math.hypot(geom.mid[n - 1].x - geom.mid[0].x, geom.mid[n - 1].y - geom.mid[0].y);
    const a1 = len * 0.022 * signed(leaf.id, 'bow');
    const a2 = len * 0.02 * signed(leaf.id, 'ess');
    const shift = (pts: Vec[]): Vec[] =>
      pts.map((p, i) => {
        const u = geom.us[i];
        const o = bow(u) * (a1 + a2 * Math.sin(2 * Math.PI * u));
        return { x: p.x + geom.nrm[i].x * o, y: p.y + geom.nrm[i].y * o };
      });
    geom = { ...geom, mid: shift(geom.mid), near: shift(geom.near), far: shift(geom.far) };
  }
  // No real leaf has a ruled edge: each margin undulates a little in its own way, more so with age,
  // and now and then something has taken a bite out of it.
  const r = rngFor(0, leaf.id, 'art');
  const amp = 0.04 + 0.02 * Math.min(2, wear);
  const wavy = (side: Vec[], ph: number): Vec[] =>
    side.map((p, i) => {
      if (i === 0 || i >= n - 1) return p;
      const u = geom.us[i];
      const k = 1 + amp * (Math.sin(u * 13 + ph) * 0.6 + Math.sin(u * 29 + ph * 2.3) * 0.4) * Math.min(1, u * 6);
      return { x: geom.mid[i].x + (p.x - geom.mid[i].x) * k, y: geom.mid[i].y + (p.y - geom.mid[i].y) * k };
    });
  const nearPts = wavy(geom.near, r.next() * 6.28);
  const farPts = wavy(geom.far, r.next() * 6.28);
  const bitten = r.next() < 0.1 + 0.1 * wear;
  const biteAt = 5 + Math.floor(r.next() * Math.max(1, n - 10));
  const biteSide = r.next() < 0.5 ? nearPts : farPts;
  if (bitten && wear > 0 && biteAt + 1 < n - 2) {
    for (const [j, pull] of [[biteAt, 0.4], [biteAt + 1, 0.22]] as const) {
      biteSide[j] = { x: geom.mid[j].x + (biteSide[j].x - geom.mid[j].x) * (1 - pull), y: geom.mid[j].y + (biteSide[j].y - geom.mid[j].y) * (1 - pull) };
    }
  }
  geom = { ...geom, near: nearPts, far: farPts };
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
  let claspFade: LeafArt['claspFade'] = null;
  if (stemR > 0 && n > 4) {
    const total = Math.hypot(geom.mid[n - 1].x - geom.mid[0].x, geom.mid[n - 1].y - geom.mid[0].y) || 1;
    const R = Math.min(stemR * 1.06, total * 0.2);
    // short: a flare where the leaf leaves the stem, not a second stem lying along the midrib
    const reach = Math.min(0.2, Math.max(0.07, (R * 3.4) / total));
    const up: Vec[] = [];
    const down: Vec[] = [];
    // a shallow rounded back, reaching only a little past the stem's middle (the simplified drawing,
    // which has no fade, would otherwise put a disc of sheath colour over the whole stem)
    const t0x = geom.mid[1].x - geom.mid[0].x;
    const t0y = geom.mid[1].y - geom.mid[0].y;
    const tl = Math.hypot(t0x, t0y) || 1;
    const bx = -t0x / tl;
    const by = -t0y / tl;
    for (const deg of [80, 62, 44, 26, 10]) {
      const a = (deg * Math.PI) / 180;
      const c = { x: geom.mid[0].x + bx * R * 0.3 * Math.sin(a), y: geom.mid[0].y + by * R * 0.3 * Math.sin(a) };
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
// The sheath is not given an end of its own. Drawn as a capped shape with a crease it read as
    // the open end of a tube turned to the viewer; instead it runs from the stem's own colour into
    // the midrib's, stem-coloured over the middle of the stem and its own colour by the stem's outline.
    claspFade = [cx + bx * R * 0.3, cy + by * R * 0.3, cx - bx * R * 1.25, cy - by * R * 1.25];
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
  // (one each side, near the margin: more than that, with the side veins, drew a rib cage on every leaf)
  veins += smoothPath(along(0.8, leaf.faceNear, 1), false, f1);
  if (leaf.faceFar > 0.4) veins += smoothPath(along(0.8, leaf.faceFar, -1), false, f1);
  // ...and a few fine side veins that leave the midrib at a slant and sweep forward toward the margin.
  // Only some of the possible places carry one, chosen separately for each half, and they stop at different
  // distances: a regular, mirrored set down the whole blade reads as ribs.
  let sideVeins = '';
  const sweep = (side: Vec[], i: number, reach: number): string => {
    const j = Math.min(n - 2, i + 3);
    const m = geom.mid[i];
    const c = { x: geom.mid[i + 1].x + (side[i + 1].x - geom.mid[i + 1].x) * reach * 0.72, y: geom.mid[i + 1].y + (side[i + 1].y - geom.mid[i + 1].y) * reach * 0.72 };
    const e = { x: geom.mid[j].x + (side[j].x - geom.mid[j].x) * reach, y: geom.mid[j].y + (side[j].y - geom.mid[j].y) * reach };
    return `M${f1(m.x)} ${f1(m.y)}Q${f1(c.x)} ${f1(c.y)} ${f1(e.x)} ${f1(e.y)}`;
  };
  for (let i = 2; i < n - 4; i++) {
    if (unit(leaf.id, `svn${i}`) < 0.2) sideVeins += sweep(geom.near, i, 0.45 + 0.35 * unit(leaf.id, `srn${i}`));
    if (leaf.faceFar > 0.4 && unit(leaf.id, `svf${i}`) < 0.2) sideVeins += sweep(geom.far, i, 0.45 + 0.35 * unit(leaf.id, `srf${i}`));
  }
  const blob = (c: Vec, rx: number, ry: number): string => `M${f1(c.x - rx)} ${f1(c.y)}a${f1(rx)} ${f1(ry)} 0 1 0 ${f1(rx * 2)} 0a${f1(rx)} ${f1(ry)} 0 1 0 ${f1(-rx * 2)} 0Z`;
  const onBlade = (u: number, v: number): Vec => {
    const i = Math.max(1, Math.min(n - 2, Math.round(u * (n - 1))));
    const k = geom.halfW[i] * (v >= 0 ? leaf.faceNear : leaf.faceFar) * v;
    return { x: geom.mid[i].x + geom.nrm[i].x * k, y: geom.mid[i].y + geom.nrm[i].y * k };
  };
  let mottle = '';
  for (let i = 0; i < 3; i++) mottle += blob(onBlade(0.2 + r.next() * 0.6, r.spread() * 0.6), maxW * (0.5 + r.next() * 0.9), maxW * (0.18 + r.next() * 0.2));
  let dryTip: [number, number, number, number] | null = null;
  let spots = '';
  if (wear > 0) {
    if (r.next() < 0.25 + 0.2 * wear) {
      const from = Math.max(2, Math.round((n - 1) * (1 - 0.04 - 0.03 * wear - r.next() * 0.04)));
      const a = geom.mid[Math.max(1, from - 2)];
      const b = geom.mid[n - 1];
      dryTip = [a.x, a.y, b.x, b.y];
    }
    const count = Math.floor(r.next() * (1.5 + 2 * wear));
    for (let i = 0; i < count; i++) spots += blob(onBlade(0.15 + r.next() * 0.75, r.spread() * 0.85), 0.6 + r.next() * 1.6, 0.5 + r.next() * 1.2);
  }
  const sheenPts = along(0.5, leaf.faceNear, 1).slice(2, -3);
  return {
    outline,
    near,
    far,
    midrib,
    clasp,
    claspFade,
    veins,
    sideVeins,
    sheen: sheenPts.length > 2 ? smoothPath(sheenPts, false, f1) : '',
    sheenWidth: maxW * leaf.faceNear * 0.42,
    edgeNear: smoothPath(geom.near, false, f1),
    edgeFar: smoothPath(geom.far, false, f1),
    fold: leaf.faceFar > 0.4 ? smoothPath(along(0.1, leaf.faceFar, -1), false, f1) : '',
    foldWidth: maxW * 0.14,
    mottle,
    dryTip,
    spots,
    colors,
  };
}
