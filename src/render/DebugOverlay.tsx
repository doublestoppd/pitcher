import { memo } from 'react';
import { anchorWorld, resolvePitcherAsset } from '../engine/assets';
import { cubic, f1 } from '../engine/geometry';
import { chainPose, vineSegments, vineTip } from '../engine/pose';
import type { SolveDebug } from '../engine/solver';
import { getIndex } from '../engine/spatial';
import type { Circle } from '../engine/spatial';
import type { Plant } from '../engine/types';

export interface DebugFlags {
  skeleton: boolean;
  nodeIds: boolean;
  anchors: boolean;
  bounds: boolean;
  collision: boolean;
  candidates: boolean;
  selectedCandidate: boolean;
  scores: boolean;
  depth: boolean;
  tips: boolean;
}

export const NO_DEBUG: DebugFlags = {
  skeleton: false,
  nodeIds: false,
  anchors: false,
  bounds: false,
  collision: false,
  candidates: false,
  selectedCandidate: false,
  scores: false,
  depth: false,
  tips: false,
};

const KIND_COLOR: Record<Circle['kind'], string> = { leaf: '#2e8b57', pitcher: '#c0392b', stem: '#7f6a3a', tendril: '#2f6fb5' };
const font = { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 5.5 } as const;

interface Props {
  plant: Plant;
  flags: DebugFlags;
  lastSolve: SolveDebug | null;
  clock: number;
  version: number;
}

/** Developer visualisation of the engine state. Drawn at rest pose (no ambient sway). */
export const DebugOverlay = memo(function DebugOverlay({ plant, flags, lastSolve, clock }: Props) {
  const out: JSX.Element[] = [];
  const vines = plant.vineOrder.map((id) => plant.vines[id]);

  if (flags.collision || flags.bounds) {
    const idx = getIndex(plant);
    if (flags.collision) {
      out.push(
        <g key="col" fill="none" strokeWidth={0.5}>
          {idx.all.map((c, i) => (
            <circle key={i} cx={f1(c.x)} cy={f1(c.y)} r={f1(c.r)} stroke={KIND_COLOR[c.kind]} strokeOpacity={0.75} fill={KIND_COLOR[c.kind]} fillOpacity={0.06} />
          ))}
        </g>,
      );
    }
    if (flags.bounds) {
      const boxes = new Map<string, { x0: number; y0: number; x1: number; y1: number; kind: Circle['kind'] }>();
      for (const c of idx.all) {
        if (c.kind === 'stem' || c.kind === 'tendril') continue;
        const b = boxes.get(c.owner) ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, kind: c.kind };
        b.x0 = Math.min(b.x0, c.x - c.r);
        b.y0 = Math.min(b.y0, c.y - c.r);
        b.x1 = Math.max(b.x1, c.x + c.r);
        b.y1 = Math.max(b.y1, c.y + c.r);
        boxes.set(c.owner, b);
      }
      out.push(
        <g key="bb" fill="none" strokeWidth={0.5} strokeDasharray="3 2">
          {Array.from(boxes.entries()).map(([id, b]) => (
            <rect key={id} x={f1(b.x0)} y={f1(b.y0)} width={f1(b.x1 - b.x0)} height={f1(b.y1 - b.y0)} stroke={KIND_COLOR[b.kind]} strokeOpacity={0.8} />
          ))}
        </g>,
      );
    }
  }

  if (flags.skeleton) {
    let d = '';
    for (const vine of vines) {
      for (const s of vineSegments(plant, vine)) {
        d += `M${f1(s.p0.x)} ${f1(s.p0.y)}`;
        for (let i = 1; i <= 6; i++) {
          const p = cubic(s.p0, s.c1, s.c2, s.p3, i / 6);
          d += `L${f1(p.x)} ${f1(p.y)}`;
        }
      }
    }
    let chains = '';
    for (const leaf of Object.values(plant.leaves)) {
      const c = chainPose(plant, leaf, clock);
      chains += `M${f1(leaf.base.x)} ${f1(leaf.base.y)}L${f1(c.tip.x)} ${f1(c.tip.y)}`;
      if (c.attach) chains += `L${f1(c.attach.x)} ${f1(c.attach.y)}`;
    }
    out.push(
      <g key="sk" fill="none">
        <path d={chains} stroke="#1f6f8b" strokeWidth={0.6} strokeOpacity={0.8} strokeDasharray="2 2" />
        <path d={d} stroke="#111" strokeWidth={1} />
        {Object.values(plant.nodes).map((n) => (
          <circle key={n.id} cx={f1(n.pos.x)} cy={f1(n.pos.y)} r={1.8} fill="#fff" stroke="#111" strokeWidth={0.6} />
        ))}
      </g>,
    );
  }

  if (flags.nodeIds) {
    out.push(
      <g key="ids" {...font} fill="#111" stroke="#fff" strokeWidth={1.6} paintOrder="stroke">
        {Object.values(plant.nodes).map((n) => (
          <text key={n.id} x={f1(n.pos.x + 4)} y={f1(n.pos.y - 3)}>
            {n.id}
          </text>
        ))}
      </g>,
    );
  }

  if (flags.anchors) {
    const marks: JSX.Element[] = [];
    for (const leaf of Object.values(plant.leaves)) {
      const c = chainPose(plant, leaf, clock);
      marks.push(<circle key={leaf.id + 'b'} cx={f1(leaf.base.x)} cy={f1(leaf.base.y)} r={1.6} fill="#1b9e4b" />);
      marks.push(<circle key={leaf.id + 't'} cx={f1(c.tip.x)} cy={f1(c.tip.y)} r={1.8} fill="#fff" stroke="#1b9e4b" strokeWidth={0.8} />);
      if (c.pitcher && c.matrix) {
        const asset = resolvePitcherAsset(c.pitcher);
        for (const [name, color] of [['attach', '#d0021b'], ['mouth', '#f5a623'], ['lidHinge', '#9013fe'], ['centre', '#4a4a4a']] as const) {
          const p = anchorWorld(asset, name, c.matrix);
          if (!p) continue;
          marks.push(
            <g key={c.pitcher.id + name} stroke={color} strokeWidth={0.7}>
              <line x1={f1(p.x - 2.6)} y1={f1(p.y)} x2={f1(p.x + 2.6)} y2={f1(p.y)} />
              <line x1={f1(p.x)} y1={f1(p.y - 2.6)} x2={f1(p.x)} y2={f1(p.y + 2.6)} />
            </g>,
          );
        }
      }
    }
    out.push(<g key="an">{marks}</g>);
  }

  if (flags.depth) {
    out.push(
      <g key="dz" {...font} stroke="#fff" strokeWidth={1.6} paintOrder="stroke">
        {Object.values(plant.leaves).map((l) => {
          const c = chainPose(plant, l, clock);
          return (
            <text key={l.id} x={f1((l.base.x + c.tip.x) / 2)} y={f1((l.base.y + c.tip.y) / 2)} fill={l.depth >= 0 ? '#0b5d2a' : '#5b6b8c'}>
              z{l.depth >= 0 ? '+' : ''}
              {l.depth.toFixed(2)}
            </text>
          );
        })}
        {Object.values(plant.pitchers).map((p) => (
          <text key={p.id} x={f1(p.attach.x + 3)} y={f1(p.attach.y - p.size * 0.5)} fill="#8b1a1a">
            z{p.depth >= 0 ? '+' : ''}
            {p.depth.toFixed(2)}
          </text>
        ))}
      </g>,
    );
  }

  if (flags.tips) {
    out.push(
      <g key="tips">
        {vines
          .filter((v) => v.active)
          .map((v) => {
            const t = vineTip(plant, v);
            return (
              <g key={v.id} stroke="#e6007e" strokeWidth={1} fill="none">
                <circle cx={f1(t.pos.x)} cy={f1(t.pos.y)} r={4.5} />
                <line x1={f1(t.pos.x)} y1={f1(t.pos.y)} x2={f1(t.pos.x + Math.cos(t.heading) * 16)} y2={f1(t.pos.y + Math.sin(t.heading) * 16)} />
                <text x={f1(t.pos.x + 7)} y={f1(t.pos.y + 3)} {...font} fill="#e6007e" stroke="none">
                  {v.id}
                </text>
              </g>
            );
          })}
      </g>,
    );
  }

  if (lastSolve && (flags.candidates || flags.selectedCandidate || flags.scores)) {
    const cands = lastSolve.candidates;
    const scores = cands.map((c) => c.score);
    const lo = Math.min(...scores);
    const hi = Math.max(...scores);
    const items: JSX.Element[] = [];
    for (const c of cands) {
      if (c.chosen ? !(flags.selectedCandidate || flags.candidates) : !flags.candidates) continue;
      const k = hi > lo ? (c.score - lo) / (hi - lo) : 1;
      const color = c.chosen ? '#0057ff' : c.valid ? `hsl(${Math.round(k * 110)} 75% 40%)` : '#999';
      const pts = [c.nodePos, ...c.leafMid];
      items.push(
        <g key={c.index} stroke={color} fill="none" strokeWidth={c.chosen ? 1.6 : 0.6} opacity={c.chosen ? 1 : 0.55}>
          <path d={`M${f1(lastSolve.from.x)} ${f1(lastSolve.from.y)}` + pts.map((p) => `L${f1(p.x)} ${f1(p.y)}`).join('')} strokeDasharray={c.valid ? undefined : '2 2'} />
          {c.pitcherCircles.slice(1, 4).map((pc, i) => (
            <circle key={i} cx={f1(pc.x)} cy={f1(pc.y)} r={f1(pc.r)} />
          ))}
          {flags.scores && c.leafMid.length > 0 && (
            <text x={f1(c.leafMid[c.leafMid.length - 1].x + 2)} y={f1(c.leafMid[c.leafMid.length - 1].y)} {...font} fontSize={c.chosen ? 7 : 4.5} fill={color} stroke="#fff" strokeWidth={1.4} paintOrder="stroke">
              {c.score.toFixed(1)}
            </text>
          )}
        </g>,
      );
    }
    out.push(<g key="cand">{items}</g>);
  }

  return <g pointerEvents="none">{out}</g>;
});
