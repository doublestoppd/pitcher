import { memo } from 'react';
import { depthTint, mix } from '../engine/color';
import { varyAt } from './variation';
import { f1, f2, fromAngle, ribbonOutline, smoothPath, smoothstep } from '../engine/geometry';
import { nodePoseAt } from '../engine/pose';
import type { Flower, Plant, Vec } from '../engine/types';
import { DEFAULT_LOOK } from './look';
import type { Look } from './look';

/**
 * A flower spike: a stalk that rises beside a node, with small four-tepalled
 * flowers along its upper part that open from the bottom up. Drawn from the
 * stored Flower and the clock; it takes no part in placement or collision.
 */

const UP = -Math.PI / 2;

/** Centreline of the spike at its current length (world coordinates). */
export function flowerSpine(plant: Plant, f: Flower, clock: number): Vec[] | null {
  const node = plant.nodes[f.nodeId];
  if (!node) return null;
  const age = clock - f.bornAt;
  if (age <= 0) return null;
  const base = nodePoseAt(plant, node, clock).pos;
  const len = f.length * smoothstep(0, 7, age) * (0.15 + 0.85 * smoothstep(0, 7, age));
  const droop = smoothstep(f.lifespan - 7, f.lifespan, age);
  const a0 = f.angle;
  // leaves the stem at an angle, straightens toward upright, and bows over at the end of its life
  const a1 = UP + (a0 - UP) * 0.25 + (a0 >= UP ? 1 : -1) * droop * 1.1;
  const p1 = fromAngle(a0, len * 0.45);
  const p2 = fromAngle(a1, len * 0.55);
  const c = { x: base.x + p1.x, y: base.y + p1.y };
  const end = { x: c.x + p2.x + f.curve * len * 1.6, y: c.y + p2.y };
  const pts: Vec[] = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const u = 1 - t;
    pts.push({ x: u * u * base.x + 2 * u * t * c.x + t * t * end.x, y: u * u * base.y + 2 * u * t * c.y + t * t * end.y });
  }
  return pts;
}

interface Props {
  plant: Plant;
  flower: Flower;
  clockKey: number;
  selected?: boolean;
  look?: Look;
}

export const FlowerView = memo(function FlowerView({ plant, flower: f, clockKey, look = DEFAULT_LOOK }: Props) {
  const clock = clockKey;
  const pts = flowerSpine(plant, f, clock);
  if (!pts) return null;
  const age = clock - f.bornAt;
  const wither = smoothstep(f.lifespan - 9, f.lifespan - 3, age);
  const fade = age > f.lifespan - 1.5 ? Math.max(0, (f.lifespan - age) / 1.5) : 1;
  const vary = varyAt(look, pts[0].x, pts[0].y);
  const stalkCol = vary(depthTint(mix(mix(plant.genome.stemColor, plant.genome.leafYoungColor, 0.5), '#7a5f3c', wither * 0.85), f.depth, look.haze));
  const tepal = vary(depthTint(mix(f.color, '#5b4630', wither * 0.8), f.depth, look.haze));
  const heart = vary(depthTint(mix(f.sex === 'male' ? '#e6c84c' : '#9bb05a', '#6b5636', wither), f.depth, look.haze));
  const n = pts.length;
  const widths = pts.map((_, i) => 2.1 - 1.5 * (i / (n - 1)));
  // the stalk grows out of the stem: a rounded foot instead of a cut end, and smooth sides
  const fdx = pts[0].x - pts[1].x;
  const fdy = pts[0].y - pts[1].y;
  const fl = Math.hypot(fdx, fdy) || 1;
  const foot = [75, 50, 25].map((deg) => (deg * Math.PI) / 180);
  const stalkPts = foot.map((h) => ({ x: pts[0].x + (fdx / fl) * widths[0] * Math.sin(h), y: pts[0].y + (fdy / fl) * widths[0] * Math.sin(h) })).concat(pts);
  const stalkW = foot.map((h) => widths[0] * Math.cos(h)).concat(widths);
  const stalk = smoothPath(ribbonOutline(stalkPts, stalkW), true, f1);
  let stems = '';
  let tepals = '';
  let hearts = '';
  let buds = '';
  const blob = (x: number, y: number, rx: number, ry: number, rot: number): string => {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    // a small ellipse as four quadratic arcs would be exact enough; two arcs are cheaper and read the same at this size
    const ax = c * rx;
    const ay = s * rx;
    return `M${f1(x - ax)} ${f1(y - ay)}a${f1(rx)} ${f1(ry)} ${f1((rot * 180) / Math.PI)} 1 0 ${f1(ax * 2)} ${f1(ay * 2)}a${f1(rx)} ${f1(ry)} ${f1((rot * 180) / Math.PI)} 1 0 ${f1(-ax * 2)} ${f1(-ay * 2)}Z`;
  };
  const grown = smoothstep(0, 7, age);
  for (let i = 0; i < f.count; i++) {
    const frac = f.count > 1 ? i / (f.count - 1) : 0;
    const t = 0.34 + 0.64 * frac;
    const k = Math.min(n - 2, Math.floor(t * (n - 1)));
    const u = t * (n - 1) - k;
    const p = { x: pts[k].x + (pts[k + 1].x - pts[k].x) * u, y: pts[k].y + (pts[k + 1].y - pts[k].y) * u };
    const dir = Math.atan2(pts[k + 1].y - pts[k].y, pts[k + 1].x - pts[k].x);
    const side = i % 2 === 0 ? 1 : -1;
    // flowers lower on the spike are bigger and stand further out
    const size = 1.55 * (1 - 0.45 * frac) * (0.6 + 0.4 * grown);
    const jitter = Math.sin(i * 12.9898 + f.length) * 0.25;
    const out = dir + side * (1.15 + jitter);
    const ped = (5.2 - 2 * frac) * size;
    const q = { x: p.x + Math.cos(out) * ped, y: p.y + Math.sin(out) * ped };
    // each little stalk curves up and out from the spike
    const pc = { x: p.x + Math.cos(dir + side * 0.5) * ped * 0.55, y: p.y + Math.sin(dir + side * 0.5) * ped * 0.55 };
    stems += `M${f1(p.x)} ${f1(p.y)}Q${f1(pc.x)} ${f1(pc.y)} ${f1(q.x)} ${f1(q.y)}`;
    // opening runs up the spike over about eight plastochrons
    const open = smoothstep(0, 1.6, age - 5 - frac * 8) * (1 - 0.55 * wither);
    if (open < 0.08) {
      buds += blob(q.x, q.y, 1.25 * size, 1.0 * size, out);
      continue;
    }
    const r = 2.5 * size * open;
    for (let j = 0; j < 4; j++) {
      const a = out + Math.PI / 4 + (j * Math.PI) / 2;
      tepals += blob(q.x + Math.cos(a) * r * 0.62, q.y + Math.sin(a) * r * 0.62, r * 0.62, r * 0.36, a);
    }
    hearts += blob(q.x, q.y, 0.95 * size, 0.95 * size, 0);
  }
  return (
    <g data-oid={f.id} data-kind="flower" data-anim={`flower:${f.id}`} opacity={fade < 1 ? f2(fade) : undefined}>
      <path d={stems} fill="none" stroke={stalkCol} strokeWidth={0.55} strokeLinecap="round" />
      <path d={stalk} fill={stalkCol} stroke={mix(stalkCol, '#1f2616', 0.45)} strokeWidth={0.3} strokeLinejoin="round" />
      {buds && <path d={buds} fill={mix(tepal, stalkCol, 0.45)} stroke={mix(tepal, '#1f1a14', 0.4)} strokeWidth={0.2} />}
      {tepals && <path d={tepals} fill={tepal} stroke={mix(tepal, '#1f1a14', 0.45)} strokeWidth={0.2} />}
      {hearts && <path d={hearts} fill={heart} />}
    </g>
  );
});
