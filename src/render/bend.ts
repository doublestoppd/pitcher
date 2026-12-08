import type { Mat } from '../engine/geometry';
import { leafDecline, leafGrowthAt, pitcherDecline, pitcherDevAt, stemRadius } from '../engine/pose';
import { hashString } from '../engine/rng';
import { nearestSupport } from '../engine/supports';
import type { Plant } from '../engine/types';
import { gustAt } from './look';

/**
 * Stem bending. Render-only, like all ambient motion: the stored geometry and
 * the solver's collision shapes are the rest pose.
 *
 * Every internode turns a little about the joint it starts from — pushed by the
 * wind and pulled down by whatever it carries beyond that joint (leaves,
 * pitchers, side shoots). Turns accumulate along the vine, so the base stays
 * put and the tip moves most, and each joint stays exactly connected because a
 * segment is moved rigidly about its own start. Thick, woody and supported
 * stems are stiff; thin young ones whip.
 */

interface NodeBend {
  id: string;
  /** Rest position of the joint this internode starts from. */
  sx: number;
  sy: number;
  /** Turn from carried weight (radians, constant until the plant changes). */
  sag: number;
  /** Turn per unit of wind. */
  flex: number;
  index: number;
  /** Slow searching sweep of a growing tip (radians), independent of the wind. */
  sweep: number;
}

interface VineBend {
  id: string;
  parentNodeId: string | null;
  phase: number;
  x: number;
  nodes: NodeBend[];
}

let cacheKey = '';
let cache: VineBend[] = [];

function build(plant: Plant, clock: number): VineBend[] {
  // weight carried at each node: its leaf and pitcher, plus any shoot that starts there
  const own = new Map<string, number>();
  for (const leaf of Object.values(plant.leaves)) {
    if (leaf.bornAt > clock) continue;
    let w = Math.pow(leaf.length / 110, 2) * leafGrowthAt(leaf, clock) * (1 - 0.6 * leafDecline(plant, leaf, clock));
    const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
    const p = t?.pitcherId ? plant.pitchers[t.pitcherId] : null;
    // a pitcher is mostly fluid: by far the heaviest thing on the plant
    if (p && p.bornAt <= clock) w += Math.pow(p.size / 55, 2) * 2.6 * Math.pow(pitcherDevAt(p, clock), 2) * (1 - 0.8 * pitcherDecline(plant, p, clock));
    own.set(leaf.nodeId, (own.get(leaf.nodeId) ?? 0) + w);
  }
  // a tendril wound round a support holds its node almost as firmly as a tie
  const gripped = new Set<string>();
  for (const t of Object.values(plant.tendrils)) {
    if (t.grip && t.bornAt + 2.2 < clock && plant.leaves[t.leafId]) gripped.add(plant.leaves[t.leafId].nodeId);
  }
  const beyond = new Map<string, number>();
  for (let v = plant.vineOrder.length - 1; v >= 0; v--) {
    const vine = plant.vines[plant.vineOrder[v]];
    let run = 0;
    for (let i = vine.nodeIds.length - 1; i >= 0; i--) {
      const id = vine.nodeIds[i];
      if (plant.nodes[id].bornAt > clock) continue;
      run += (own.get(id) ?? 0) + 0.25;
      beyond.set(id, run);
    }
    if (vine.parentNodeId) own.set(vine.parentNodeId, (own.get(vine.parentNodeId) ?? 0) + run);
  }
  const out: VineBend[] = [];
  for (const vid of plant.vineOrder) {
    const vine = plant.vines[vid];
    const nodes: NodeBend[] = [];
    let px = vine.origin.x;
    let py = vine.origin.y;
    let sagTotal = 0;
    vine.nodeIds.forEach((id, index) => {
      const n = plant.nodes[id];
      if (n.bornAt > clock) return;
      const dx = n.pos.x - px;
      const dy = n.pos.y - py;
      const len = Math.hypot(dx, dy) || 1;
      const r = stemRadius(plant, vine, n.bornAt, clock);
      const held = nearestSupport(plant.scene, n.pos, 26) ? 7 : gripped.has(id) ? 5 : 1;
      const stiff = Math.pow(Math.max(0.8, r), 3) * held;
      // gravity turns a segment toward straight down: nothing for a vertical one, most for a level one
      let sag = (0.011 * (beyond.get(id) ?? 0) * (len / 40) * (dx / len)) / stiff;
      sag = Math.max(-0.03, Math.min(0.03, sag));
      if (Math.abs(sagTotal + sag) > 0.34) sag = 0;
      sagTotal += sag;
      // wind pushes sideways: most on upright (or hanging) stems, nothing on level ones
      const flex = (0.0026 * (len / 40) * (-dy / len) * Math.pow(3 / Math.max(1, r), 2)) / held;
      // the last few internodes of a growing shoot circle slowly, the way a climber feels for a hold
      const fromTip = vine.nodeIds.length - 1 - index;
      const sweep = vine.active && fromTip < 3 && held === 1 && vine.nodeIds.length > 4 ? 0.022 * (3 - fromTip) / 3 : 0;
      nodes.push({ id, sx: px, sy: py, sag, flex: Math.max(-0.012, Math.min(0.012, flex)), index, sweep });
      px = n.pos.x;
      py = n.pos.y;
    });
    out.push({ id: vid, parentNodeId: vine.parentNodeId, phase: (hashString(vid) % 6283) / 1000, x: vine.origin.x, nodes });
  }
  return out;
}

/**
 * Matrix for every internode (keyed by the id of the node it ends at). Leaves,
 * tendrils and pitchers of that node are drawn under the same matrix.
 * `t` null = no wind, only the pull of the weight.
 */
export function bendMatrices(plant: Plant, clock: number, t: number | null, wind: number): Map<string, Mat> {
  const key = `${plant.id}|${plant.eventCounter}|${Math.round(clock * 4)}|${plant.scene.supports.map((s) => `${Math.round(s.x)}:${s.height}`).join()}`;
  if (key !== cacheKey) {
    cache = build(plant, clock);
    cacheKey = key;
  }
  const out = new Map<string, Mat>();
  const angle = new Map<string, number>();
  for (const v of cache) {
    let theta = 0;
    // displaced position of the joint the next segment starts from
    let jx = 0;
    let jy = 0;
    let first = true;
    const parent = v.parentNodeId ? out.get(v.parentNodeId) : undefined;
    if (parent && v.parentNodeId) theta = angle.get(v.parentNodeId) ?? 0;
    const k = t === null || wind <= 0 ? 0 : wind * (0.35 + gustAt(t, v.x));
    for (const n of v.nodes) {
      if (first) {
        // a side shoot starts wherever its parent node has been carried to
        jx = parent ? parent[0] * n.sx + parent[2] * n.sy + parent[4] : n.sx;
        jy = parent ? parent[1] * n.sx + parent[3] * n.sy + parent[5] : n.sy;
        first = false;
      }
      // a travelling wave, so the motion runs up the vine instead of the whole thing nodding at once
      const osc = k === 0 ? 0 : Math.sin(t! * 0.47 + v.phase - n.index * 0.13) * 0.65 + Math.sin(t! * 0.83 + v.phase * 1.9 - n.index * 0.21) * 0.35;
      theta += n.sag + n.flex * k * osc + (t === null || n.sweep === 0 ? 0 : n.sweep * Math.sin(t * 0.33 + v.phase * 2.3));
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const m: Mat = [c, s, -s, c, jx - (c * n.sx - s * n.sy), jy - (s * n.sx + c * n.sy)];
      out.set(n.id, m);
      angle.set(n.id, theta);
      const node = plant.nodes[n.id];
      jx = m[0] * node.pos.x + m[2] * node.pos.y + m[4];
      jy = m[1] * node.pos.x + m[3] * node.pos.y + m[5];
    }
  }
  return out;
}
