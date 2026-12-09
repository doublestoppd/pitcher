import type { SceneConfig, Support, Vec } from './types';

/**
 * The support is the wrought-iron stand the pot sits in: two uprights joined
 * by cross bars and an arched top, with thinner rods standing between them. (A rod up the middle was tried: every stem bunched on it.) Its ironwork
 * above the soil is what a plant can climb. Only FUTURE growth responds to it:
 * a vine tip that comes within reach follows the nearest bar; stored geometry
 * never moves.
 */

/** Distance within which a growing tip takes hold of a support. */
export const SUPPORT_REACH = 85;

/** Default distance between a stand's uprights: nearly three pots wide (at 190 it looked like a ladder). */
export const SHELF_WIDTH = 330;
/** How far every stand rises above the soil line. The stand is one size for every plant. */
export const SHELF_HEIGHT = 420;

/** Where a stand's parts are (the soil line is y = 0, up is negative y): the top of its uprights, where the arch springs, and the heights of its cross bars. */
export function shelfShape(s: Support): { h: number; w: number; spring: number; bars: number[]; rods: Array<{ dx: number; top: number }> } {
  const h = Math.max(60, s.height);
  const w = Math.max(40, s.width);
  // the arch is half an ellipse on top of the uprights, never taller than a third of the stand
  const spring = h - Math.min(w / 2, h / 3);
  // cross bars about every 150 units, the top one where the arch springs
  const n = Math.max(1, Math.round(spring / 150));
  const bars: number[] = [];
  for (let i = 1; i <= n; i++) bars.push((spring * i) / n);
  // upright rods inside the frame, no more than about 120 apart and never one dead centre (every stem bunched on
  // that); each runs up to the arch
  const gaps = Math.max(1, Math.ceil(w / 120));
  const even = gaps % 2 === 0 ? gaps + 1 : gaps;
  const rods: Array<{ dx: number; top: number }> = [];
  for (let i = 1; i < even; i++) {
    const dx = -w / 2 + (w * i) / even;
    rods.push({ dx, top: spring + (h - spring) * Math.sqrt(1 - (dx / (w / 2)) ** 2) });
  }
  return { h, w, spring, bars, rods };
}

/** The bars of a support a plant can hold, as world-space polylines. */
export function supportRails(s: Support): Vec[][] {
  const { h, w, spring, bars, rods } = shelfShape(s);
  const rails: Vec[][] = [];
  for (const r of rods) rails.push([{ x: s.x + r.dx, y: 0 }, { x: s.x + r.dx, y: -r.top }]);
  for (const k of [-0.5, 0.5]) rails.push([{ x: s.x + k * w, y: 0 }, { x: s.x + k * w, y: -spring }]);
  for (const y of bars) rails.push([{ x: s.x - w / 2, y: -y }, { x: s.x + w / 2, y: -y }]);
  const arch: Vec[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI - (i / 16) * Math.PI;
    arch.push({ x: s.x + (w / 2) * Math.cos(a), y: -spring - (h - spring) * Math.sin(a) });
  }
  rails.push(arch);
  return rails;
}

export interface SupportHit {
  support: Support;
  dist: number;
  point: Vec;
  /** Unit tangent of the rail at the nearest point (in rail order). */
  tangent: Vec;
  /** Rail length remaining from the nearest point to the rail's end / start. */
  ahead: number;
  behind: number;
}

/** Nearest rail point of any support within `reach` of `pos`. */
export function nearestSupport(scene: SceneConfig, pos: Vec, reach = SUPPORT_REACH): SupportHit | null {
  let best: SupportHit | null = null;
  for (const s of scene.supports) {
    // cheap reject
    if (Math.abs(pos.x - s.x) > s.width / 2 + reach + 4 || pos.y < -s.height - reach || pos.y > reach) continue;
    for (const rail of supportRails(s)) {
      let total = 0;
      const lens: number[] = [];
      for (let i = 0; i < rail.length - 1; i++) {
        const l = Math.hypot(rail[i + 1].x - rail[i].x, rail[i + 1].y - rail[i].y);
        lens.push(l);
        total += l;
      }
      let run = 0;
      for (let i = 0; i < rail.length - 1; i++) {
        const a = rail[i];
        const b = rail[i + 1];
        const l = lens[i];
        const tx = (b.x - a.x) / l;
        const ty = (b.y - a.y) / l;
        const u = Math.max(0, Math.min(l, (pos.x - a.x) * tx + (pos.y - a.y) * ty));
        const px = a.x + tx * u;
        const py = a.y + ty * u;
        const d = Math.hypot(pos.x - px, pos.y - py);
        if (d <= reach && (!best || d < best.dist)) {
          best = { support: s, dist: d, point: { x: px, y: py }, tangent: { x: tx, y: ty }, ahead: total - run - u, behind: run + u };
        }
        run += l;
      }
    }
  }
  return best;
}
