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
  rimShine: string;
  /** Pattern drawn as filled shapes. */
  patternFill: string;
  /** Pattern drawn as strokes (stripes). */
  patternStroke: string;
  patternStrokeWidth: number;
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
  return { fill, stroke, width };
}

export function pitcherStaticArt(p: Pitcher, seed: number): PitcherStaticArt {
  const key = `${seed}|${p.id}|${p.appearance.pattern}|${p.appearance.patternDensity.toFixed(2)}`;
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
  const outerPts: Vec[] = [];
  for (let i = 0; i <= 40; i++) {
    const th = (i / 40) * Math.PI * 2;
    const wave = flared ? 1 + 0.05 * Math.sin(th * 7 + 1) : 1;
    // the rim is seen widest at the sides and the near edge
    const ra = m.a + m.rim * wave;
    const rb = m.b + m.rim * (Math.sin(th) > 0 ? 0.95 : 0.6) * wave;
    outerPts.push({
      x: m.c.x + m.e.x * Math.cos(th) * ra + m.p.x * Math.sin(th) * rb,
      y: m.c.y + m.e.y * Math.cos(th) * ra + m.p.y * Math.sin(th) * rb,
    });
  }
  let ribs = '';
  const ribCount = flared ? 46 : 34;
  for (let i = 0; i < ribCount; i++) {
    const th = (i / ribCount) * Math.PI * 2;
    const a = { x: m.c.x + m.e.x * Math.cos(th) * m.a + m.p.x * Math.sin(th) * m.b, y: m.c.y + m.e.y * Math.cos(th) * m.a + m.p.y * Math.sin(th) * m.b };
    const o = outerPts[Math.round((i / ribCount) * 40)];
    ribs += `M${f3(a.x)} ${f3(a.y)}L${f3(o.x)} ${f3(o.y)}`;
  }
  const shine = ellipsePoints(m.c, m.e, m.p, m.a + m.rim * 0.5, m.b + m.rim * 0.5, Math.PI * 0.55, Math.PI * 0.95, 8);
  const backWall = ellipsePoints({ x: m.c.x - m.p.x * m.b * 0.12, y: m.c.y - m.p.y * m.b * 0.12 }, m.e, m.p, m.a * 0.9, m.b * 0.8, Math.PI, Math.PI * 2, 14);

  const pat = buildPattern(g, seed, p.id, p.appearance.pattern, p.appearance.patternDensity);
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
    rimShine: smoothPath(shine, false, f3),
    patternFill: pat.fill,
    patternStroke: pat.stroke,
    patternStrokeWidth: pat.width,
    top,
    bottom,
  };
  if (artCache.size > 4000) artCache.clear();
  artCache.set(key, art);
  return art;
}

export interface LidArt {
  path: string;
  keel: string;
  spur: string;
}

/** The lid depends on how far it has opened (0 = sealed over the mouth). */
export function lidArt(p: Pitcher, open: number): LidArt {
  const g = buildPitcherGeom(p.shape);
  const m = g.mouth;
  const angle = p.shape.lidOpenAngle * open;
  const dir = rotate(m.e, -angle);
  const q = { x: -dir.y, y: dir.x };
  const length = (m.a * 2 + m.rim) * p.shape.lidSize;
  const minor = (m.b * 1.08 + m.rim * 0.4) * (1 - open) + length * 0.3 * open;
  const c = { x: g.hinge.x + dir.x * length * 0.5, y: g.hinge.y + dir.y * length * 0.5 };
  const pts: Vec[] = [];
  for (let i = 0; i < 24; i++) {
    const th = (i / 24) * Math.PI * 2;
    // slightly ovate: broader toward the hinge
    const k = 1 + 0.16 * Math.cos(th + Math.PI);
    pts.push({
      x: c.x + dir.x * Math.cos(th) * length * 0.5 + q.x * Math.sin(th) * minor * k,
      y: c.y + dir.y * Math.cos(th) * length * 0.5 + q.y * Math.sin(th) * minor * k,
    });
  }
  const tip = { x: g.hinge.x + dir.x * length * 0.92, y: g.hinge.y + dir.y * length * 0.92 };
  const spurDir = rotate(m.e, Math.PI + 0.9);
  return {
    path: smoothPath(pts, true, f3),
    keel: `M${f3(g.hinge.x)} ${f3(g.hinge.y)}L${f3(tip.x)} ${f3(tip.y)}`,
    spur: `M${f3(g.hinge.x)} ${f3(g.hinge.y)}l${f3(spurDir.x * 0.05)} ${f3(spurDir.y * 0.05)}`,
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
  interior: string;
  backWall: string;
  stroke: string;
  wing: string;
}

/** Effective colours after youth, senescence and depth are taken into account. */
export function pitcherPalette(a: PitcherAppearance, tendrilColor: string, youth: number, senescence: number, depth: number): PitcherPalette {
  const fresh = lighten(mix(tendrilColor, '#b9c58a', 0.5), 0.1);
  const brown = '#7a6444';
  const tone = (hex: string, y = 1): string => depthTint(mix(mix(hex, fresh, youth * 0.6 * y), brown, senescence * 0.75), depth);
  const body = tone(a.body);
  return {
    body,
    bodyLow: depthTint(mix(mix(a.body, tendrilColor, 0.45 + youth * 0.3), brown, senescence * 0.6), depth),
    bodyHigh: tone(mix(a.body, a.secondary, 0.22)),
    secondary: tone(a.secondary, 0.8),
    rim: tone(a.rim),
    rimDark: darken(tone(a.rim), 0.4),
    lid: tone(a.lid),
    interior: depthTint(mix(darken(a.body, 0.72), '#2a1818', 0.35), depth * 0.5),
    backWall: lighten(tone(a.body), 0.25),
    stroke: darken(body, 0.5),
    wing: darken(tone(a.body), 0.12),
  };
}
