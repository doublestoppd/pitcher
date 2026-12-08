import { memo } from 'react';
import { f1 } from '../engine/geometry';
import { rngFor } from '../engine/rng';
import type { Plant } from '../engine/types';
import { lightDir } from './look';
import type { Look } from './look';

/**
 * Scene dressing behind the plant: a softly lit wall (screen space) and, in
 * world space, out-of-focus greenery and the surface the pot stands on.
 * Render-only — nothing here is plant data, and the solver never sees it.
 */

/**
 * The wall is plain CSS on the scene element (a lit gradient and a soft inner
 * vignette), so it costs nothing to repaint while the plant moves.
 */
export function wallStyle(look: Look): { background: string; boxShadow: string } {
  const x = lightDir(look).x >= 0 ? '20%' : '80%';
  return {
    background: `radial-gradient(ellipse 75% 75% at ${x} 10%, rgba(255,251,234,0.9), rgba(255,248,224,0.3) 45%, rgba(255,248,224,0) 100%), linear-gradient(#f4efe2, #e6dcc6)`,
    boxShadow: 'inset 0 0 170px rgba(88, 78, 52, 0.3)',
  };
}

export function Vignette({ uid }: { uid: string }) {
  return <rect data-role="screen" width="100%" height="100%" fill={`url(#${uid}-vig)`} pointerEvents="none" />;
}

interface WorldProps {
  plant: Plant;
  uid: string;
  look: Look;
  groundY: number;
}

/** Out-of-focus foliage and the tabletop, in world space so they pan and zoom with the plant. */
export const WorldBackdrop = memo(function WorldBackdrop({ plant, uid, look, groundY }: WorldProps) {
  const r = rngFor(plant.seed, 'backdrop');
  const ld = lightDir(look);
  const blobs: JSX.Element[] = [];
  const tones = ['#7f9a63', '#9aae72', '#6d8a5e', '#b7b77c', '#88a37a'];
  for (let i = 0; i < 9; i++) {
    const x = r.spread() * 1500 + (i % 2 ? 260 : -260);
    const y = groundY - 150 - r.next() * 1500;
    const rad = 170 + r.next() * 330;
    blobs.push(<ellipse key={i} cx={f1(x)} cy={f1(y)} rx={f1(rad)} ry={f1(rad * (0.6 + r.next() * 0.5))} fill={`url(#${uid}-bk${i % tones.length})`} transform={`rotate(${f1(r.spread() * 50)} ${f1(x)} ${f1(y)})`} />);
  }
  // light pooling on the table, and the long soft shadow the plant throws across it
  const reach = Math.max(-1, Math.min(1, ld.x / Math.max(0.35, ld.y)));
  return (
    <g data-kind="backdrop" pointerEvents="none">
      <defs>
        {tones.map((c, i) => (
          <radialGradient key={i} id={`${uid}-bk${i}`}>
            <stop offset="0" stopColor={c} stopOpacity="0.2" />
            <stop offset="0.6" stopColor={c} stopOpacity="0.09" />
            <stop offset="1" stopColor={c} stopOpacity="0" />
          </radialGradient>
        ))}
        <linearGradient id={`${uid}-table`} gradientUnits="userSpaceOnUse" x1="0" y1={groundY} x2="0" y2={groundY + 520}>
          <stop offset="0" stopColor="#cdbf9f" />
          <stop offset="0.05" stopColor="#d9ccae" />
          <stop offset="1" stopColor="#bfae8a" />
        </linearGradient>
        <linearGradient id={`${uid}-edge`} gradientUnits="userSpaceOnUse" x1="0" y1={groundY - 60} x2="0" y2={groundY}>
          <stop offset="0" stopColor="#5a5038" stopOpacity="0" />
          <stop offset="1" stopColor="#5a5038" stopOpacity="0.16" />
        </linearGradient>
        <radialGradient id={`${uid}-pool`}>
          <stop offset="0" stopColor="#fff6d8" stopOpacity="0.5" />
          <stop offset="1" stopColor="#fff6d8" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-cast`}>
          <stop offset="0" stopColor="#2f2a1c" stopOpacity="0.34" />
          <stop offset="0.6" stopColor="#2f2a1c" stopOpacity="0.14" />
          <stop offset="1" stopColor="#2f2a1c" stopOpacity="0" />
        </radialGradient>
      </defs>
      {blobs}
      {/* the wall darkens a little where it meets the table */}
      <rect x={-30000} y={groundY - 60} width={60000} height={60} fill={`url(#${uid}-edge)`} />
      <rect x={-30000} y={groundY} width={60000} height={30000} fill={`url(#${uid}-table)`} />
      <path d={`M-30000 ${groundY}H30000`} stroke="#fff7df" strokeOpacity={0.55} strokeWidth={1.2} />
      <ellipse cx={-reach * 240} cy={groundY + 120} rx={620} ry={130} fill={`url(#${uid}-pool)`} />
      <ellipse cx={reach * 150} cy={groundY + 26} rx={250 + Math.abs(reach) * 120} ry={34} fill={`url(#${uid}-cast)`} />
    </g>
  );
});
