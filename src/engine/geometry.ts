import type { Vec } from './types';

export const TAU = Math.PI * 2;

export const v = (x: number, y: number): Vec => ({ x, y });
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec, s: number): Vec => ({ x: a.x * s, y: a.y * s });
export const len = (a: Vec): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
export const fromAngle = (a: number, l = 1): Vec => ({ x: Math.cos(a) * l, y: Math.sin(a) * l });
export const angleOf = (a: Vec): number => Math.atan2(a.y, a.x);
export const norm = (a: Vec): Vec => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};
export const rotate = (a: Vec, ang: number): Vec => {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerpVec = (a: Vec, b: Vec, t: number): Vec => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
export const clamp = (x: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, x));
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
export const ease = (t: number): number => {
  const c = clamp(t);
  return c * c * (3 - 2 * c);
};

/** Wrap to (-PI, PI]. */
export function wrapAngle(a: number): number {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  if (r <= -Math.PI) r += TAU;
  return r;
}
export const angleDiff = (to: number, from: number): number => wrapAngle(to - from);
export const lerpAngle = (a: number, b: number, t: number): number => a + angleDiff(b, a) * t;

/* ---------------------------------------------------------------- curves */

export function cubic(p0: Vec, p1: Vec, p2: Vec, p3: Vec, t: number): Vec {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

export function cubicTangent(p0: Vec, p1: Vec, p2: Vec, p3: Vec, t: number): Vec {
  const u = 1 - t;
  return {
    x: 3 * u * u * (p1.x - p0.x) + 6 * u * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
    y: 3 * u * u * (p1.y - p0.y) + 6 * u * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y),
  };
}

/** Smooth interpolation through (x, y) control points (Catmull-Rom on y). */
export function sampleProfile(points: ReadonlyArray<readonly [number, number]>, x: number): number {
  const n = points.length;
  if (x <= points[0][0]) return points[0][1];
  if (x >= points[n - 1][0]) return points[n - 1][1];
  let i = 0;
  while (i < n - 2 && x > points[i + 1][0]) i++;
  const p1 = points[i];
  const p2 = points[i + 1];
  const p0 = points[Math.max(0, i - 1)];
  const p3 = points[Math.min(n - 1, i + 2)];
  const t = (x - p1[0]) / (p2[0] - p1[0]);
  const m1 = ((p2[1] - p0[1]) / (p2[0] - p0[0] || 1)) * (p2[0] - p1[0]);
  const m2 = ((p3[1] - p1[1]) / (p3[0] - p1[0] || 1)) * (p2[0] - p1[0]);
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
}

/* ---------------------------------------------------------------- matrices */

/** Affine matrix [a, b, c, d, e, f] as in SVG: x' = a x + c y + e, y' = b x + d y + f. */
export type Mat = [number, number, number, number, number, number];

export const applyMat = (m: Mat, p: Vec): Vec => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
});

/** Translate * Rotate * Scale(sx, sy). */
export function trs(pos: Vec, angle: number, sx: number, sy: number): Mat {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c * sx, s * sx, -s * sy, c * sy, pos.x, pos.y];
}

export const matToSvg = (m: Mat): string =>
  `matrix(${m.map((n) => (Math.abs(n) < 1e-6 ? 0 : +n.toFixed(4))).join(' ')})`;

/* ---------------------------------------------------------------- svg paths */

/**
 * A number with at most one, two or three decimals, as short as it can be written ("12", "-0.5", "3.25").
 *
 * These write every coordinate of every path, some hundreds of thousands of times while a plant grows, and
 * turning a fraction into text the general way is slow (the shortest text that reads back as the same number
 * has to be searched for). Whole numbers are quick, so the value is split into whole parts and put together
 * here. The text is the same, character for character, as `(Math.round(n * 10) / 10).toString()` and its
 * like: tests/format.test.ts holds them to it.
 */
export const f1 = (n: number): string => {
  const v = Math.round(n * 10);
  if (!(v > -1e15 && v < 1e15)) return (v / 10).toString();
  const q = Math.trunc(v / 10);
  const r = v - q * 10;
  return r === 0 ? '' + q : (v < 0 && q === 0 ? '-0.' : q + '.') + (r < 0 ? -r : r);
};
const fixedTo = (scale: number, digits: number) => (n: number): string => {
  const v = Math.round(n * scale);
  if (!(v > -1e15 && v < 1e15)) return (v / scale).toString();
  const q = Math.trunc(v / scale);
  const r = v - q * scale;
  if (r === 0) return '' + q;
  let frac = '' + (r < 0 ? -r : r);
  while (frac.length < digits) frac = '0' + frac;
  let end = frac.length;
  while (frac.charCodeAt(end - 1) === 48) end--;
  if (end !== frac.length) frac = frac.slice(0, end);
  return (v < 0 && q === 0 ? '-0.' : q + '.') + frac;
};
export const f2 = fixedTo(100, 2);
export const f3 = fixedTo(1000, 3);

type Fmt = (n: number) => string;

export function polyPath(pts: Vec[], closed = false, fmt: Fmt = f1): string {
  if (!pts.length) return '';
  let d = `M${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 1; i < pts.length; i++) d += `L${fmt(pts[i].x)} ${fmt(pts[i].y)}`;
  return closed ? d + 'Z' : d;
}

/** Smooth path through points using Catmull-Rom converted to cubic Béziers. */
export function smoothPath(pts: Vec[], closed = false, fmt: Fmt = f1): string {
  const n = pts.length;
  if (n < 3) return polyPath(pts, closed, fmt);
  const get = (i: number): Vec => (closed ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)]);
  let d = `M${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += `C${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(p2.x)} ${fmt(p2.y)}`;
  }
  return closed ? d + 'Z' : d;
}

/** Outline of a variable-width ribbon following a polyline. */
export function ribbonOutline(pts: Vec[], halfWidths: number[]): Vec[] {
  const left: Vec[] = [];
  const right: Vec[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const t = norm(sub(b, a));
    const nx = -t.y;
    const ny = t.x;
    const w = halfWidths[i];
    left.push({ x: pts[i].x + nx * w, y: pts[i].y + ny * w });
    right.push({ x: pts[i].x - nx * w, y: pts[i].y - ny * w });
  }
  return left.concat(right.reverse());
}

export function ribbonPath(pts: Vec[], halfWidths: number[], fmt: Fmt = f1): string {
  return polyPath(ribbonOutline(pts, halfWidths), true, fmt);
}

export function ellipsePoints(c: Vec, ex: Vec, ey: Vec, a: number, b: number, from: number, to: number, steps: number): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i <= steps; i++) {
    const th = lerp(from, to, i / steps);
    const ca = Math.cos(th) * a;
    const sb = Math.sin(th) * b;
    out.push({ x: c.x + ex.x * ca + ey.x * sb, y: c.y + ex.y * ca + ey.y * sb });
  }
  return out;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const emptyBounds = (): Bounds => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
export function growBounds(b: Bounds, x: number, y: number, r = 0): void {
  if (x - r < b.minX) b.minX = x - r;
  if (y - r < b.minY) b.minY = y - r;
  if (x + r > b.maxX) b.maxX = x + r;
  if (y + r > b.maxY) b.maxY = y + r;
}
