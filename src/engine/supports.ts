import type { SceneConfig, Support, Vec } from './types';

/**
 * Supports are scene objects the player places: stakes, trellis panels and
 * arches. Only FUTURE growth responds to them — a vine tip that comes within
 * reach follows the nearest rail; stored geometry never moves.
 */

/** Distance within which a growing tip takes hold of a support. */
export const SUPPORT_REACH = 85;

/** The rails of a support as world-space polylines (the soil line is y = 0, up is negative y). */
export function supportRails(s: Support): Vec[][] {
  const h = Math.max(20, s.height);
  const w = Math.max(20, s.width);
  if (s.kind === 'stake') return [[{ x: s.x, y: 0 }, { x: s.x, y: -h }]];
  if (s.kind === 'arch') {
    const pts: Vec[] = [];
    for (let i = 0; i <= 24; i++) {
      const a = Math.PI - (i / 24) * Math.PI;
      pts.push({ x: s.x + (w / 2) * Math.cos(a), y: -h * Math.sin(a) });
    }
    return [pts];
  }
  const rails: Vec[][] = [];
  for (const k of [-0.5, 0, 0.5]) rails.push([{ x: s.x + k * w, y: 0 }, { x: s.x + k * w, y: -h }]);
  for (const k of [1 / 3, 2 / 3, 1]) rails.push([{ x: s.x - w / 2, y: -h * k }, { x: s.x + w / 2, y: -h * k }]);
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
