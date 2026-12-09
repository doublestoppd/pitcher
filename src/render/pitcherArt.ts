import { darken, depthTint, lighten, mix } from '../engine/color';
import { ellipsePoints, f3, polyPath, rotate, smoothPath } from '../engine/geometry';
import { buildPitcherGeom } from '../engine/pitcherShape';
import type { PitcherGeom } from '../engine/pitcherShape';
import { rngFor } from '../engine/rng';
import type { PatternType, Pitcher, PitcherAppearance, Vec } from '../engine/types';

/**
 * Renderer-agnostic layer geometry for a pitcher, in unit asset space.
 * Layers (back to front): wings, body, [clipped: secondary flush, pattern,
 * shading, highlight], outline, interior, peristome, lid.
 * Shading layers are neutral darks / lights with alpha, so any recolouring
 * keeps the anatomy readable.
 */

export interface PitcherStaticArt {
  outline: string;
  wings: string;
  fringe: string;
  ridges: string;
  /** Highlights for facing = +1 and (mirrored) facing = -1, so light stays upper-left. */
  highlight: [string, string];
  highlightFine: [string, string];
  interior: string;
  backWall: string;
  rim: string;
  ribs: string;
  /** Alternating wedges for a candy-striped peristome ('' when this pitcher's rim is plain). */
  rimStripes: string;
  /** Neck joining the back of the peristome to the lid hinge. */
  neck: string;
  rimShine: string;
  /** Fine longitudinal veins on the body. */
  veins: string;
  /** Crease where the swollen base meets the upper part ('' for funnels). */
  hip: string;
  interiorSpots: string;
  /** Pattern drawn as filled shapes. */
  patternFill: string;
  /** Pattern drawn as strokes (stripes). */
  patternStroke: string;
  patternStrokeWidth: number;
  /** Spikes along the outer edge of the peristome ('' when absent). */
  teeth: string;
  /** Fangs hanging from under the lid ('' when absent). */
  fangs: string;
  /** Bristles along the silhouette ('' when absent). */
  hairs: string;
  /** Core shadow on the side away from the light, indexed like `highlight`. */
  shade: [string, string];
  /** Reflected light just inside the shaded edge, indexed like `highlight`. */
  bounce: [string, string];
  /** Short bright glint, indexed like `highlight`. */
  glint: [string, string];
  /** The fluid seen dimly through the wall, and its surface line. */
  liquid: string;
  liquidLine: string;
  /** Height (y, artwork units) of the fluid's surface on the centreline. */
  liquidTop: number;
  /** Shadow the peristome casts on the body just below it. */
  underRim: string;
  /** x range of the body, for the volume gradient. */
  left: number;
  right: number;
  /** y range of the body, for gradients. */
  top: number;
  bottom: number;
}

const artCache = new Map<string, PitcherStaticArt>();

function bodyPoint(g: PitcherGeom, s: number, f: number): Vec {
  const n = g.s.length - 1;
  const x = Math.max(0, Math.min(1, s)) * n;
  const i = Math.min(n - 1, Math.floor(x));
  const t = x - i;
  const cx = g.center[i].x + (g.center[i + 1].x - g.center[i].x) * t;
  const cy = g.center[i].y + (g.center[i + 1].y - g.center[i].y) * t;
  const ex = g.cross[i].x + (g.cross[i + 1].x - g.cross[i].x) * t;
  const ey = g.cross[i].y + (g.cross[i + 1].y - g.cross[i].y) * t;
  const w = g.half[i] + (g.half[i + 1] - g.half[i]) * t;
  return { x: cx + ex * w * f, y: cy + ey * w * f };
}

function blob(c: Vec, r: number, points: number, rand: () => number, stretch = 1): string {
  const pts: Vec[] = [];
  const rot = rand() * Math.PI;
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2;
    const rr = r * (0.65 + rand() * 0.6);
    const p = rotate({ x: Math.cos(a) * rr, y: Math.sin(a) * rr * stretch }, rot);
    pts.push({ x: c.x + p.x, y: c.y + p.y });
  }
  return smoothPath(pts, true, f3);
}

function buildPattern(g: PitcherGeom, seed: number, id: string, pattern: PatternType, density: number): { fill: string; stroke: string; width: number } {
  const r = rngFor(seed, id, 'pattern', pattern);
  const rand = (): number => r.next();
  let fill = '';
  let stroke = '';
  let width = 0.014;
  if (pattern === 'speckled' || pattern === 'flushed') {
    const count = Math.round((pattern === 'flushed' ? 14 : 22) + density * (pattern === 'flushed' ? 40 : 105));
    for (let i = 0; i < count; i++) {
      const s = 1 - Math.pow(rand(), 1.6) * 0.86;
      const p = bodyPoint(g, s, r.spread() * 0.98);
      fill += blob(p, 0.006 + rand() * rand() * 0.02 * (0.6 + s * 0.6), 5, rand, 1.5);
    }
  } else if (pattern === 'blotched') {
    const count = Math.round(7 + density * 24);
    for (let i = 0; i < count; i++) {
      const s = 0.14 + rand() * 0.84;
      const p = bodyPoint(g, s, r.spread() * 1.0);
      fill += blob(p, 0.022 + rand() * 0.05, 8, rand, 1.5);
    }
    for (let i = 0; i < count; i++) {
      const p = bodyPoint(g, 0.14 + rand() * 0.84, r.spread());
      fill += blob(p, 0.006 + rand() * 0.01, 5, rand);
    }
  } else if (pattern === 'striped') {
    const count = Math.round(5 + density * 9);
    width = 0.2 / count + 0.004;
    for (let i = 0; i < count; i++) {
      const f0 = -0.92 + (1.84 * (i + 0.5 + r.spread() * 0.25)) / count;
      const s0 = 0.1 + rand() * 0.15;
      const s1 = 0.85 + rand() * 0.14;
      const pts: Vec[] = [];
      const wob = rand() * 6;
      for (let k = 0; k <= 12; k++) {
        const s = s0 + ((s1 - s0) * k) / 12;
        pts.push(bodyPoint(g, s, f0 + Math.sin(s * 9 + wob) * 0.03));
      }
      // broken streaks rather than ruler-straight bars
      const cut = 3 + Math.floor(rand() * 7);
      stroke += smoothPath(pts.slice(0, cut), false, f3) + smoothPath(pts.slice(cut + 1), false, f3);
    }
  }
  else if (pattern === 'tiger') {
    // irregular bands running round the body
    const count = Math.round(5 + density * 8);
    width = 0.46 / count + 0.006;
    for (let i = 0; i < count; i++) {
      const s0 = 0.13 + (0.83 * (i + 0.5 + r.spread() * 0.3)) / count;
      const wob = rand() * 6;
      const amp = 0.012 + rand() * 0.02;
      const pts: Vec[] = [];
      for (let k = 0; k <= 12; k++) {
        const f = -1.04 + (2.08 * k) / 12;
        // bands sag toward the viewer, like rings seen from slightly above
        pts.push(bodyPoint(g, s0 - 0.035 * (1 - f * f) + Math.sin(f * 5 + wob) * amp, f));
      }
      const cut = 2 + Math.floor(rand() * 9);
      stroke += rand() < 0.55 ? smoothPath(pts, false, f3) : smoothPath(pts.slice(0, cut + 1), false, f3) + (cut < 10 ? smoothPath(pts.slice(cut + 2), false, f3) : '');
    }
  } else if (pattern === 'veined') {
    // a net of dark veins: longitudinal strands joined by short cross-links
    const count = Math.round(6 + density * 6);
    width = 0.0065;
    const fAt = (i: number, s: number, ph: number): number => -0.96 + (1.92 * i) / (count - 1) + Math.sin(s * 11 + ph) * 0.05;
    const phases: number[] = [];
    for (let i = 0; i < count; i++) phases.push(rand() * 6);
    for (let i = 0; i < count; i++) {
      const pts: Vec[] = [];
      for (let k = 0; k <= 12; k++) {
        const s = 0.1 + (0.87 * k) / 12;
        pts.push(bodyPoint(g, s, fAt(i, s, phases[i])));
      }
      stroke += smoothPath(pts, false, f3);
    }
    const links = Math.round(count * (3 + density * 5));
    for (let i = 0; i < links; i++) {
      const a = Math.floor(rand() * (count - 1));
      const s = 0.14 + rand() * 0.8;
      const p0 = bodyPoint(g, s, fAt(a, s, phases[a]));
      const s2 = s + r.spread() * 0.05;
      const p1 = bodyPoint(g, s2, fAt(a + 1, s2, phases[a + 1]));
      stroke += `M${f3(p0.x)} ${f3(p0.y)}L${f3(p1.x)} ${f3(p1.y)}`;
    }
  } else if (pattern === 'leopard') {
    // open rosettes with a few solid dots between them
    const count = Math.round(9 + density * 20);
    width = 0.011;
    for (let i = 0; i < count; i++) {
      const p = bodyPoint(g, 0.14 + rand() * 0.82, r.spread() * 0.95);
      stroke += blob(p, 0.02 + rand() * 0.022, 7, rand, 1.3);
    }
    for (let i = 0; i < count; i++) {
      const p = bodyPoint(g, 0.12 + rand() * 0.84, r.spread());
      fill += blob(p, 0.005 + rand() * 0.008, 5, rand);
    }
  } else if (pattern === 'dipped') {
    // the lower part looks dipped in pigment, with an uneven tide line and a few splashes
    const line = 0.3 + density * 0.32;
    const wob = rand() * 6;
    const edge = (f: number): number => line + Math.sin(f * 4 + wob) * 0.035 + Math.sin(f * 9 + wob * 2) * 0.018;
    const pts: Vec[] = [];
    for (let k = 0; k <= 10; k++) pts.push(bodyPoint(g, (edge(1.1) * k) / 10, 1.1));
    for (let k = 1; k <= 14; k++) {
      const f = 1.1 - (2.2 * k) / 14;
      pts.push(bodyPoint(g, edge(f), f));
    }
    for (let k = 9; k >= 0; k--) pts.push(bodyPoint(g, (edge(-1.1) * k) / 10, -1.1));
    fill += polyPath(pts, true, f3);
    for (let i = 0; i < 16; i++) {
      const f = r.spread();
      fill += blob(bodyPoint(g, edge(f) + 0.02 + rand() * rand() * 0.22, f), 0.006 + rand() * 0.014, 5, rand, 1.6);
    }
  }
  return { fill, stroke, width };
}

export function pitcherStaticArt(p: Pitcher, seed: number): PitcherStaticArt {
  const sh = p.shape;
  const key = `${seed}|${p.id}|${p.appearance.pattern}|${p.appearance.patternDensity.toFixed(2)}|${sh.family}|${sh.teeth}|${sh.fangs}|${sh.hairs}|${sh.rimWave}|${sh.neck}`;
  const hit = artCache.get(key);
  if (hit) return hit;
  const g = buildPitcherGeom(p.shape);
  const m = g.mouth;
  const n = g.s.length - 1;
  const flared = p.shape.family === 'flared';

  // wings (lower pitchers): a fringed strip down the front
  let wings = '';
  let fringe = '';
  if (p.shape.wingWidth > 0) {
    const i0 = Math.round(n * 0.3);
    const i1 = Math.round(n * 0.93);
    const outer: Vec[] = [];
    const inner: Vec[] = [];
    for (let i = i0; i <= i1; i++) {
      const t = (i - i0) / (i1 - i0);
      const w = p.shape.wingWidth * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.6);
      const f = g.front[i];
      const e = g.cross[i];
      inner.push({ x: f.x - e.x * 0.01, y: f.y - e.y * 0.01 });
      outer.push({ x: f.x + e.x * w, y: f.y + e.y * w });
      if (i % 2 === 0 && t > 0.05 && t < 0.97) {
        fringe += `M${f3(f.x + e.x * w)} ${f3(f.y + e.y * w)}l${f3(e.x * 0.02 + 0.004)} ${f3(e.y * 0.02 - 0.008)}`;
      }
    }
    wings = smoothPath(outer, false, f3) + polyPath(inner.reverse(), false, f3).replace('M', 'L') + 'Z';
  }
  // ridges (upper pitchers): two faint ribs in place of wings
  let ridges = '';
  if (p.shape.morph === 'upper') {
    for (const f of [0.5, 0.78]) {
      const pts: Vec[] = [];
      for (let k = 0; k <= 10; k++) pts.push(bodyPoint(g, 0.3 + 0.64 * (k / 10), f));
      ridges += smoothPath(pts, false, f3);
    }
  }

  const band = (f: number, s0: number, s1: number, steps: number): string => {
    const pts: Vec[] = [];
    for (let k = 0; k <= steps; k++) pts.push(bodyPoint(g, s0 + (s1 - s0) * (k / steps), f));
    return smoothPath(pts, false, f3);
  };

  const inner = ellipsePoints(m.c, m.e, m.p, m.a, m.b, 0, Math.PI * 2, 28);
  const outerAt = (th: number): Vec => {
    const wave = 1 + 0.09 * (sh.rimWave ?? 0) * Math.sin(th * 6 + 1);
    // the rim is seen widest at the sides and the near edge; a flared rim also droops outward
    const ra = m.a + m.rim * wave;
    const near = Math.sin(th) > 0;
    const rb = m.b + m.rim * (near ? (flared ? 1.15 : 0.95) : 0.6) * wave;
    return {
      x: m.c.x + m.e.x * Math.cos(th) * ra + m.p.x * Math.sin(th) * rb,
      y: m.c.y + m.e.y * Math.cos(th) * ra + m.p.y * Math.sin(th) * rb,
    };
  };
  const outerPts: Vec[] = [];
  for (let i = 0; i <= 40; i++) outerPts.push(outerAt((i / 40) * Math.PI * 2));
  let ribs = '';
  let rimStripes = '';
  const ribCount = flared ? 48 : 36;
  const look = rngFor(seed, p.id, 'rim');
  const striped = flared || look.chance(0.5);
  const ribIn: Vec[] = [];
  const ribOut: Vec[] = [];
  for (let i = 0; i <= ribCount; i++) {
    const th = (i / ribCount) * Math.PI * 2;
    ribIn.push({ x: m.c.x + m.e.x * Math.cos(th) * m.a + m.p.x * Math.sin(th) * m.b, y: m.c.y + m.e.y * Math.cos(th) * m.a + m.p.y * Math.sin(th) * m.b });
    ribOut.push(outerAt(th));
  }
  for (let i = 0; i < ribCount; i++) {
    ribs += `M${f3(ribIn[i].x)} ${f3(ribIn[i].y)}L${f3(ribOut[i].x)} ${f3(ribOut[i].y)}`;
    if (striped && i % 3 === 0) {
      rimStripes += `M${f3(ribIn[i].x)} ${f3(ribIn[i].y)}L${f3(ribOut[i].x)} ${f3(ribOut[i].y)}L${f3(ribOut[i + 1].x)} ${f3(ribOut[i + 1].y)}L${f3(ribIn[i + 1].x)} ${f3(ribIn[i + 1].y)}Z`;
    }
  }
  const neck = smoothPath(
    [outerAt(Math.PI * 0.84), { x: g.hinge.x - m.e.x * 0.014, y: g.hinge.y }, { x: g.hinge.x + m.e.x * 0.016, y: g.hinge.y }, outerAt(Math.PI * 1.2), { x: m.c.x - m.e.x * m.a, y: m.c.y - m.e.y * m.a }],
    true,
    f3,
  );
  let veins = '';
  for (const f of [-0.74, -0.42, -0.12, 0.18, 0.48, 0.78]) veins += band(f + look.spread() * 0.06, 0.16, 0.95, 10);
  const hipAt: Record<string, number> = { cylindrical: 0.47, bulbous: 0.66, hourglass: 0.56, flared: 0.62, funnel: 0, globose: 0.8, trumpet: 0, slender: 0.36, saccate: 0.56 };
  let hip = '';
  if (hipAt[p.shape.family]) {
    const s = hipAt[p.shape.family];
    const c0 = bodyPoint(g, s, 0);
    const c1 = bodyPoint(g, s, 1);
    const ex = c1.x - c0.x;
    const ey = c1.y - c0.y;
    hip = smoothPath(ellipsePoints(c0, { x: ex, y: ey }, { x: -ey, y: ex }, 1, 0.16, 0.08, Math.PI - 0.08, 12), false, f3);
  }
  let interiorSpots = '';
  for (let i = 0; i < 9; i++) {
    const x = look.spread() * 0.72;
    const y = -0.15 - look.next() * 0.6;
    interiorSpots += blob({ x: m.c.x + m.e.x * m.a * x + m.p.x * m.b * y, y: m.c.y + m.e.y * m.a * x + m.p.y * m.b * y }, 0.006 + look.next() * 0.009, 5, () => look.next());
  }
  const shine = ellipsePoints(m.c, m.e, m.p, m.a + m.rim * 0.5, m.b + m.rim * 0.5, Math.PI * 0.55, Math.PI * 0.95, 8);
  const backWall = ellipsePoints({ x: m.c.x - m.p.x * m.b * 0.12, y: m.c.y - m.p.y * m.b * 0.12 }, m.e, m.p, m.a * 0.9, m.b * 0.8, Math.PI, Math.PI * 2, 14);

  // ornaments
  let teeth = '';
  if (sh.teeth > 0) {
    const count = 30;
    for (let i = 0; i < count; i++) {
      const th = ((i + 0.5) / count) * Math.PI * 2;
      const near = Math.sin(th);
      // longest at the sides and toward the back, where the rim climbs to the lid
      const reach = sh.teeth * (0.022 + 0.034 * (0.5 - 0.5 * near)) * (0.8 + look.next() * 0.4);
      const a = outerAt(th - 0.05);
      const b = outerAt(th + 0.05);
      const o = outerAt(th);
      const dx = o.x - m.c.x;
      const dy = o.y - m.c.y;
      const dl = Math.hypot(dx, dy) || 1;
      teeth += `M${f3(a.x)} ${f3(a.y)}L${f3(o.x + (dx / dl) * reach)} ${f3(o.y + (dy / dl) * reach + reach * 0.35)}L${f3(b.x)} ${f3(b.y)}Z`;
    }
  }
  let fangs = '';
  if (sh.fangs > 0) {
    const reach = sh.fangs * (0.1 + m.a * 0.55);
    for (const side of [-1, 1]) {
      const root = { x: g.hinge.x + m.e.x * (0.02 + 0.012 * side) + m.p.x * 0.012 * side, y: g.hinge.y + m.e.y * (0.02 + 0.012 * side) + 0.012 };
      const tip = { x: root.x + m.e.x * reach * 0.45 + side * 0.006, y: root.y + reach };
      fangs += `M${f3(root.x - 0.014)} ${f3(root.y)}Q${f3(root.x + m.e.x * reach * 0.1 - 0.004)} ${f3(root.y + reach * 0.6)} ${f3(tip.x)} ${f3(tip.y)}Q${f3(root.x + m.e.x * reach * 0.3 + 0.008)} ${f3(root.y + reach * 0.5)} ${f3(root.x + 0.016)} ${f3(root.y)}Z`;
    }
  }
  let hairs = '';
  if (sh.hairs > 0) {
    for (let i = 3; i < n - 1; i += 1) {
      for (const side of [1, -1]) {
        if (look.next() > 0.45 + sh.hairs * 0.5) continue;
        const q = side > 0 ? g.front[i] : g.back[i];
        const e = g.cross[i];
        const l = (0.012 + 0.022 * sh.hairs) * (0.5 + look.next());
        hairs += `M${f3(q.x)} ${f3(q.y)}l${f3(e.x * l * side + 0.003)} ${f3(e.y * l * side - l * 0.45)}`;
      }
    }
  }
  // fluid: the lower third, seen dimly through the wall
  const li = Math.round(n * 0.36);
  const sag = ellipsePoints(g.center[li], { x: g.front[li].x - g.center[li].x, y: g.front[li].y - g.center[li].y }, { x: -(g.front[li].y - g.center[li].y), y: g.front[li].x - g.center[li].x }, 1, 0.14, 0, Math.PI, 10);
  const liquid = polyPath(g.front.slice(0, li + 1).concat(sag.slice(1, -1), g.back.slice(0, li + 1).reverse()), true, f3);
  const liquidLine = smoothPath(sag, false, f3);
  const ur0 = bodyPoint(g, 0.93, 0);
  const ur1 = bodyPoint(g, 0.93, 1);
  const underRim = smoothPath(ellipsePoints(ur0, { x: ur1.x - ur0.x, y: ur1.y - ur0.y }, { x: -(ur1.y - ur0.y), y: ur1.x - ur0.x }, 1.05, p.shape.mouthOpen * 0.9, 0, Math.PI, 12), false, f3);

  const pat = buildPattern(g, seed, p.id, p.appearance.pattern, p.appearance.patternDensity);
  let left = Infinity;
  let right = -Infinity;
  for (const q of g.outline) {
    if (q.x < left) left = q.x;
    if (q.x > right) right = q.x;
  }
  let top = Infinity;
  let bottom = -Infinity;
  for (const q of g.outline) {
    if (q.y < top) top = q.y;
    if (q.y > bottom) bottom = q.y;
  }
  const art: PitcherStaticArt = {
    outline: smoothPath(g.outline, true, f3),
    wings,
    fringe,
    ridges,
    highlight: [band(-0.42, 0.24, 0.86, 10), band(0.42, 0.24, 0.86, 10)],
    highlightFine: [band(-0.5, 0.34, 0.78, 8), band(0.5, 0.34, 0.78, 8)],
    interior: smoothPath(inner.slice(0, -1), true, f3),
    backWall: smoothPath(backWall, false, f3) + 'Z',
    rim: smoothPath(outerPts.slice(0, -1), true, f3) + smoothPath(inner.slice(0, -1), true, f3),
    ribs,
    rimStripes,
    neck,
    veins,
    hip,
    interiorSpots,
    rimShine: smoothPath(shine, false, f3),
    patternFill: pat.fill,
    patternStroke: pat.stroke,
    patternStrokeWidth: pat.width,
    teeth,
    fangs,
    hairs,
    shade: [band(0.6, 0.06, 0.97, 12), band(-0.6, 0.06, 0.97, 12)],
    bounce: [band(0.9, 0.12, 0.9, 12), band(-0.9, 0.12, 0.9, 12)],
    glint: [band(-0.46, 0.56, 0.72, 5), band(0.46, 0.56, 0.72, 5)],
    liquid,
    liquidLine,
    liquidTop: g.center[li].y,
    underRim,
    left,
    right,
    top,
    bottom,
  };
  if (artCache.size > 4000) artCache.clear();
  artCache.set(key, art);
  return art;
}

export interface LidArt {
  path: string;
  /** Veins fanning out from the hinge. */
  veins: string;
  keel: string;
  spur: string;
  specks: string;
}

/** The lid depends on how far it has opened (0 = sealed over the mouth). */
export function lidArt(p: Pitcher, open: number, seed: number): LidArt {
  const g = buildPitcherGeom(p.shape);
  const m = g.mouth;
  const angle = p.shape.lidOpenAngle * open;
  const dir = rotate(m.e, -angle);
  const q = { x: -dir.y, y: dir.x };
  const kind = p.shape.lidShape ?? 'ovate';
  const length = (m.a * 2 + m.rim) * p.shape.lidSize * (kind === 'round' ? 0.9 : kind === 'narrow' ? 1.08 : 1);
  const broad = kind === 'round' ? 0.47 : kind === 'narrow' ? 0.17 : kind === 'heart' ? 0.4 : 0.33;
  const minor = (m.b * 1.1 + m.rim * 0.4) * (kind === 'narrow' ? 0.6 : 1) * (1 - open) + length * broad * open;
  // ovate: broadest a third of the way from the hinge; round: near-circular; narrow: a strap; heart: deeply lobed at the hinge
  const bias = kind === 'round' ? 0.95 : kind === 'heart' ? 0.5 : 0.62;
  const lobes = kind === 'heart' ? 0.36 : kind === 'round' ? 0.1 : 0.2;
  const width = (t: number): number => minor * (Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, bias))), kind === 'round' ? 0.55 : 0.7) + lobes * (1 - t) * (1 - t) * Math.min(1, t * 14));
  const at = (t: number, vv: number): Vec => {
    const w = width(t) * vv;
    return { x: g.hinge.x + dir.x * length * t + q.x * w, y: g.hinge.y + dir.y * length * t + q.y * w };
  };
  const upper: Vec[] = [];
  const lower: Vec[] = [];
  for (let i = 0; i <= 14; i++) {
    upper.push(at(i / 14, 1));
    if (i > 0 && i < 14) lower.push(at(i / 14, -1));
  }
  const r = rngFor(seed, p.id, 'lid');
  let specks = '';
  for (let i = 0; i < 14; i++) {
    specks += blob(at(0.14 + r.next() * 0.74, r.spread() * 0.78), 0.005 + r.next() * 0.009, 5, () => r.next());
  }
  const tip = at(0.93, 0);
  const spurDir = rotate(m.e, Math.PI + 0.9);
  let veins = '';
  for (const vv of [-0.62, -0.3, 0.3, 0.62]) {
    const pts: Vec[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = 0.04 + 0.8 * (i / 6);
      pts.push(at(t, vv * Math.min(1, t * 3.2)));
    }
    veins += smoothPath(pts, false, f3);
  }
  return {
    path: smoothPath(upper.concat(lower.reverse()), true, f3),
    veins,
    keel: `M${f3(g.hinge.x)} ${f3(g.hinge.y)}L${f3(tip.x)} ${f3(tip.y)}`,
    spur: `M${f3(g.hinge.x)} ${f3(g.hinge.y)}l${f3(spurDir.x * 0.05)} ${f3(spurDir.y * 0.05)}`,
    specks,
  };
}

export interface PitcherPalette {
  body: string;
  bodyLow: string;
  bodyHigh: string;
  secondary: string;
  rim: string;
  rimDark: string;
  lid: string;
  /** Paler underside of the lid, seen once it has opened. */
  lidUnder: string;
  interior: string;
  backWall: string;
  stroke: string;
  wing: string;
}

/** Effective colours after youth, senescence and depth are taken into account. */
export function pitcherPalette(a: PitcherAppearance, tendrilColor: string, youth: number, senescence: number, depth: number, haze = 1, vary: (hex: string) => string = (hex) => hex): PitcherPalette {
  const fresh = lighten(mix(tendrilColor, '#b9c58a', 0.5), 0.1);
  const brown = '#7a6444';
  const tone = (hex: string, y = 1): string => vary(depthTint(mix(mix(hex, fresh, youth * 0.6 * y), brown, senescence * 0.75), depth, haze));
  const body = tone(a.body);
  return {
    body,
    bodyLow: vary(depthTint(mix(mix(a.body, tendrilColor, 0.45 + youth * 0.3), brown, senescence * 0.6), depth, haze)),
    bodyHigh: tone(mix(a.body, a.secondary, 0.22)),
    secondary: tone(a.secondary, 0.8),
    rim: tone(a.rim),
    rimDark: darken(tone(a.rim), 0.4),
    lid: tone(a.lid),
    lidUnder: lighten(tone(mix(a.lid, a.body, 0.35)), 0.28),
    interior: vary(depthTint(mix(darken(a.body, 0.72), '#2a1818', 0.35), depth * 0.5, haze)),
    backWall: lighten(tone(a.body), 0.25),
    stroke: darken(body, 0.5),
    wing: darken(tone(a.body), 0.12),
  };
}
