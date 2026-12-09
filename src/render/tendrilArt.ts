import { cubic, cubicTangent, fromAngle, ribbonPath, f2, smoothstep } from '../engine/geometry';
import { pitcherAttachDir } from '../engine/pitcherShape';
import { tendrilCurve } from '../engine/pose';
import type { ChainPose } from '../engine/pose';
import type { Tendril, Vec } from '../engine/types';
import { signed, unit } from './organic';

/**
 * The tendril as it is drawn. It follows the engine's curve between the same
 * two anchors (leaf tip and pitcher, or free end), with three differences that
 * are drawing only:
 *  - a slow waver, zero at both ends, so a long hanging tendril is not a ruled line;
 *  - a coil that always closes into a loop (the engine's coil is spread over a fixed share of
 *    the tendril, which on a long one flattens it into a kink);
 *  - a tendril with no pitcher runs out to a point instead of ending in a cut.
 * Placement and collision keep using the engine's own samples.
 */

interface Waver {
  amp: number;
  waves: number;
  phase: number;
}
const wavers = new WeakMap<Tendril, Waver>();
const waverOf = (t: Tendril): Waver => {
  let w = wavers.get(t);
  if (!w) {
    w = { amp: 0.55 + 0.45 * unit(t.id, 'amp'), waves: 1.1 + 1.4 * unit(t.id, 'waves'), phase: signed(t.id, 'phase') * Math.PI };
    wavers.set(t, w);
  }
  return w;
};

const BASE = 26;
const LOOP = 16;

export function tendrilArt(c: ChainPose): { pts: Vec[]; widths: number[] } | null {
  const t = c.tendril;
  const src = c.tendrilPts;
  const sw = c.tendrilWidths;
  if (!t || !src || !sw) return null;
  const p0 = c.tip;
  const p3 = c.attach ?? src[src.length - 1];
  const endDir = c.pitcher && c.pitcherGeom ? pitcherAttachDir(c.pitcher, c.pitcherGeom, c.tilt) : fromAngle(t.freeEndAngle);
  const { c1, c2, chord } = tendrilCurve(t, p0, c.tipAngle, p3, endDir);

  // the loop: where it sits, how big it is, and the stretch of the tendril it takes up
  let coilT: Vec | null = null;
  let coilN: Vec | null = null;
  let r = 0;
  let win = 0;
  if (t.coil) {
    const tan = cubicTangent(p0, c1, c2, p3, t.coil.t);
    const speed = Math.hypot(tan.x, tan.y) || 1;
    coilT = { x: tan.x / speed, y: tan.y / speed };
    coilN = { x: -coilT.y, y: coilT.x };
    if (coilN.y < 0) coilN = { x: -coilN.x, y: -coilN.y }; // loops hang downward
    r = Math.min(t.coil.radius, chord * 0.16);
    // it closes only if the point goes round faster than the tendril carries it forward
    win = Math.max(0.02, Math.min(0.17, (Math.PI * t.coil.turns * r) / (2.5 * speed)));
  }
  const ks: number[] = [];
  for (let i = 0; i <= BASE; i++) ks.push(i / BASE);
  if (t.coil && win > 0) {
    const n = Math.round(LOOP * t.coil.turns);
    for (let i = 1; i < n; i++) ks.push(t.coil.t - win + (2 * win * i) / n);
    ks.sort((a, b) => a - b);
  }
  const wv = waverOf(t);
  const amp = Math.min(3.4, chord * 0.035) * wv.amp;
  const pts: Vec[] = [];
  const widths: number[] = [];
  const last = sw.length - 1;
  let prev = -1;
  for (const k of ks) {
    if (k < 0 || k > 1 || k - prev < 0.004) continue;
    prev = k;
    let p = cubic(p0, c1, c2, p3, k);
    if (amp > 0.05) {
      const tan = cubicTangent(p0, c1, c2, p3, k);
      const tl = Math.hypot(tan.x, tan.y) || 1;
      const env = Math.pow(Math.sin(Math.PI * k), 1.5);
      const o = amp * env * Math.sin(wv.waves * 2 * Math.PI * k + wv.phase);
      p = { x: p.x - (tan.y / tl) * o, y: p.y + (tan.x / tl) * o };
    }
    if (t.coil && coilT && coilN) {
      const q = (k - (t.coil.t - win)) / (2 * win);
      if (q > 0 && q < 1) {
        const phi = q * Math.PI * 2 * t.coil.turns;
        p = { x: p.x + r * ((1 - Math.cos(phi)) * coilN.x + Math.sin(phi) * coilT.x), y: p.y + r * ((1 - Math.cos(phi)) * coilN.y + Math.sin(phi) * coilT.y) };
      }
    }
    const f = k * last;
    const i = Math.min(last - 1, Math.floor(f));
    let w = sw[i] + (sw[i + 1] - sw[i]) * (f - i);
    // nothing hangs from it: the end thins to a point
    if (!c.pitcher) w = Math.max(0.12, w * (1 - 0.9 * smoothstep(0.84, 1, k)));
    pts.push(p);
    widths.push(w);
  }
  return { pts, widths };
}

export const tendrilArtPath = (c: ChainPose): string => {
  const a = tendrilArt(c);
  return a ? ribbonPath(a.pts, a.widths, f2) : '';
};
