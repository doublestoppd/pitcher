import { memo } from 'react';

/**
 * A pendant lamp hanging over the plant. Drawing only: the plant does not know it is there.
 *
 * `y` is the height of the shade's lower edge. The scene keeps it clear of the plant's top
 * (see `lampHeight`), and the lamp glides to each new height.
 */
/** The fitting is drawn this many times its artwork: at 1 the shade was narrower than the pot and the lamp read as far away. */
const LAMP_SIZE = 2.2;
export const LAMP_REACH = 62 * LAMP_SIZE; // from the shade's lower edge up to the top of its fitting

export const LampView = memo(function LampView({ uid, y, on, ceiling = null }: { uid: string; y: number; on: boolean; ceiling?: number | null }) {
  return (
    <g data-kind="lamp" data-role="screen" data-on={on ? '1' : '0'} pointerEvents="none" style={{ transform: `translateY(${y}px)`, transition: 'transform 1.6s ease' }}>
      <defs>
        <linearGradient id={`${uid}-lamp`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#5d6a58" />
          <stop offset="0.35" stopColor="#7d8a74" />
          <stop offset="1" stopColor="#39453a" />
        </linearGradient>
        <radialGradient id={`${uid}-glow`}>
          <stop offset="0" stopColor="#fff3c0" stopOpacity="0.62" />
          <stop offset="0.35" stopColor="#ffeeb0" stopOpacity="0.22" />
          <stop offset="1" stopColor="#ffeeb0" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-beam`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#fff3c0" stopOpacity="0.2" />
          <stop offset="1" stopColor="#fff3c0" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* the light it throws: a soft cone down over the plant and a glow round the bulb */}
      <g style={{ opacity: on ? 1 : 0, transition: 'opacity 2.5s ease' }}>
        <path d="M-90 2L90 2L380 620L-380 620Z" fill={`url(#${uid}-beam)`} />
        <ellipse cx={0} cy={18} rx={210} ry={150} fill={`url(#${uid}-glow)`} />
      </g>
      {/* the cord runs up to the ceiling, where there is one */}
      {ceiling !== null && (
        <g transform={`translate(0 ${(ceiling - y).toFixed(1)})`}>
          {/* the ceiling rose, seen from below */}
          <ellipse cx={0} cy={0} rx={26} ry={7} fill="#3b3a30" />
          <path d="M-12 2h24l-5 13h-14z" fill="#4b4638" />
        </g>
      )}
      {/* cord and fitting swing a little from where the cord is fixed (the light on the plant does not move) */}
      <g className="lamp-sway" style={{ ['--pivot' as string]: `${(ceiling === null ? -2400 : ceiling - y).toFixed(1)}px` }}>
      <path d={`M0 ${-58 * LAMP_SIZE}V${ceiling === null ? -30000 : (ceiling - y + 10).toFixed(1)}`} stroke="#4b4638" strokeWidth={3} />
      <g transform={`scale(${LAMP_SIZE})`}>
      <path d="M-5 -46Q-5 -60 0 -60Q5 -60 5 -46Z" fill="#3b3a30" />
      <path d="M-46 0C-45 -24 -30 -42 -8 -46L8 -46C30 -42 45 -24 46 0Z" fill={`url(#${uid}-lamp)`} stroke="#2c3329" strokeOpacity={0.6} strokeWidth={0.8} />
      <ellipse cx={0} cy={0} rx={46} ry={6.5} fill={on ? '#fff1b8' : '#6f6c5c'} stroke="#2c3329" strokeOpacity={0.5} strokeWidth={0.8} style={{ transition: 'fill 2.5s ease' }} />
      <circle cx={0} cy={3} r={8.5} fill={on ? '#fffbe6' : '#d9d3bd'} stroke={on ? '#f3d98a' : '#8d8873'} strokeWidth={0.8} style={{ transition: 'fill 2.5s ease' }} />
      </g>
      </g>
    </g>
  );
});

/**
 * Where the lamp hangs: a fixed gap above the highest thing under it, and never lower than a
 * small plant's lamp would be. Rounded to steps so that it does not creep with every new leaf.
 */
export function lampHeight(top: number): number {
  const GAP = 95;
  return Math.min(-250, Math.floor((top - GAP) / 20) * 20);
}
