import { cloneElement, forwardRef, memo, useMemo } from 'react';
import { f1, f2, smoothPath } from '../engine/geometry';
import { mix } from '../engine/color';
import { rngFor } from '../engine/rng';
import type { Rng } from '../engine/rng';
import type { Vec } from '../engine/types';
import { lightDir } from './look';
import type { BackdropStyle, Look } from './look';

/**
 * Scene dressing behind the plant. Render-only: nothing here is plant data and
 * the solver never sees it.
 *
 * The far backdrop is its own SVG element behind the plant's SVG, drawn once
 * per plant and style and then only moved (a small parallax shift), so it adds
 * no paint work while the plant sways. The tabletop is in world space because
 * the pot stands on it.
 */

export const BACKDROP_STYLES: Array<[BackdropStyle, string]> = [
  ['conservatory', 'Conservatory windows'],
  ['mist', 'Rainforest mist'],
  ['wallpaper', 'Botanical wallpaper'],
  ['wall', 'Plain lit wall'],
  ['paper', 'Paper (no backdrop)'],
];

const W = 1600;
const H = 1000;
/** Width of the back wall's artwork, and the height in it at which the wall meets the floor. */
export const ROOM_W = W;
export const ROOM_H = H;
export const ROOM_FLOOR = 842;

/**
 * The room, in world units. The back wall is the far backdrop's artwork scaled by `scale`,
 * standing on the floor and centred on the pot. The camera is kept inside (see PlantScene).
 */
export interface Room {
  scale: number;
  x0: number;
  x1: number;
  /** Top of the back wall (the ceiling). */
  y0: number;
  floor: number;
  /** How far the floor comes forward, as a y below the foot of the wall. */
  y1: number;
}
/**
 * Half the width of a walled room's back wall, in the artwork's units: the middle window and the pier on either
 * side of it, and no more. The artwork is three windows wide, and a room that wide round one plant looked empty;
 * the side walls now stand at the edges of the middle bay and hide the rest.
 */
export const ROOM_BAY = 276; // (the neighbouring windows' sills end 278 from the middle)
export const roomAt = (scale: number, floor: number, walled = false): Room => {
  const half = (walled ? ROOM_BAY : W / 2) * scale;
  return { scale, x0: -half, x1: half, y0: floor - ROOM_FLOOR * scale, floor, y1: floor + ROOM_FLOOR * scale };
};
/** Indoor backdrops have side walls and a ceiling; the forest and the bare sheet of paper do not. */
export const hasWalls = (look: Look): boolean => look.backdrop === 'conservatory' || look.backdrop === 'wallpaper' || look.backdrop === 'wall';

/** Soft wash of light and a vignette, drawn over the far backdrop. */
export function glowStyle(look: Look): { background: string; boxShadow: string } {
  const x = lightDir(look).x >= 0 ? '20%' : '80%';
  return {
    background: `radial-gradient(ellipse 75% 75% at ${x} 10%, rgba(255,251,234,0.75), rgba(255,248,224,0.22) 45%, rgba(255,248,224,0) 100%)`,
    boxShadow: 'inset 0 0 170px rgba(88, 78, 52, 0.3)',
  };
}

export const WALL = 'linear-gradient(#f4efe2, #e6dcc6)';

export function Vignette({ uid }: { uid: string }) {
  return <rect data-role="screen" width="100%" height="100%" fill={`url(#${uid}-vig)`} pointerEvents="none" />;
}

/* ------------------------------------------------------------ conservatory */

/**
 * `light` (0 night .. 1 day) and `warm` (the hour round sunrise and sunset) set what is seen through
 * the glass; the room itself is dimmed by the scene (see PlantScene).
 */
function conservatory(r: Rng, id: string, light: number, warm: number, rs: Rng): JSX.Element {
  const dark = 1 - light;
  const sky = (night: string, day: string, glow: string, much: number): string => mix(mix(night, day, light), glow, Math.min(1, warm * much * 1.25) * (0.35 + 0.65 * light));
  const arches: JSX.Element[] = [];
  const count = 3;
  const span = 400;
  const gap = (W - count * span) / (count + 1);
  for (let i = 0; i < count; i++) {
    const x0 = gap + i * (span + gap);
    const x1 = x0 + span;
    const cx = (x0 + x1) / 2;
    const spring = 300;
    const base = 800;
    const arch = `M${x0} ${base}V${spring}A${span / 2} ${span / 2} 0 0 1 ${x1} ${spring}V${base}Z`;
    // garden beyond the glass: soft mounds of foliage, a few upright trunks, all washed out
    const garden: JSX.Element[] = [];
    for (let k = 0; k < 9; k++) {
      const gx = x0 + r.next() * span;
      const gy = 430 + r.next() * 380;
      const gr = 70 + r.next() * 130;
      garden.push(<ellipse key={`g${k}`} cx={f1(gx)} cy={f1(gy)} rx={f1(gr)} ry={f1(gr * (0.55 + r.next() * 0.4))} fill={`url(#${id}-leaf${k % 3})`} />);
    }
    for (let k = 0; k < 2; k++) {
      const tx = x0 + 40 + r.next() * (span - 80);
      const lean = r.spread() * 40;
      garden.push(<path key={`t${k}`} d={`M${f1(tx)} ${base}Q${f1(tx + lean)} 520 ${f1(tx + lean * 1.6)} ${f1(250 + r.next() * 120)}`} fill="none" stroke="#9aa88c" strokeOpacity={0.28} strokeWidth={f1(7 + r.next() * 7)} strokeLinecap="round" />);
    }
    let bars = '';
    for (let k = 1; k < 4; k++) bars += `M${f1(x0 + (span * k) / 4)} ${base}V${k === 2 ? spring - span / 2 : spring - span * 0.43}`;
    for (let y = spring; y < base; y += 125) bars += `M${x0} ${y}H${x1}`;
    for (const a of [0.52, 1.05, 2.09, 2.62]) bars += `M${cx} ${spring}L${f1(cx - Math.cos(a) * span * 0.5)} ${f1(spring - Math.sin(a) * span * 0.5)}`;
    bars += `M${f1(cx - span * 0.2)} ${spring}A${f1(span * 0.2)} ${f1(span * 0.2)} 0 0 1 ${f1(cx + span * 0.2)} ${spring}`;
    arches.push(
      <g key={i}>
        <clipPath id={`${id}-a${i}`}>
          <path d={arch} />
        </clipPath>
        <path d={arch} fill={`url(#${id}-sky)`} />
        <g clipPath={`url(#${id}-a${i})`}>
          {garden}
          {dark > 0.02 && <path d={arch} fill="#101a30" opacity={f1(dark * 0.74)} />}
          {dark > 0.3 &&
            Array.from({ length: 9 }, (_, k) => (
              <circle key={`s${k}`} cx={f1(x0 + rs.next() * span)} cy={f1(110 + rs.next() * 330)} r={f1(1.1 + rs.next() * 1.4)} fill="#fdf8e4" opacity={f1(((dark - 0.3) / 0.7) * (0.45 + rs.next() * 0.5))} />
            ))}
        </g>
        <path d={arch} fill={`url(#${id}-glass)`} opacity={f1(0.3 + 0.7 * light)} />
        <path d={bars} fill="none" stroke="#b9ad90" strokeOpacity={0.5} strokeWidth={7} transform="translate(2 3)" />
        <path d={bars} fill="none" stroke="#f1eadb" strokeWidth={6} />
        <path d={arch} fill="none" stroke="#b9ad90" strokeOpacity={0.55} strokeWidth={16} transform="translate(2 3)" />
        <path d={arch} fill="none" stroke="#efe7d6" strokeWidth={14} />
        <rect x={x0 - 22} y={base - 4} width={span + 44} height={16} rx={3} fill="#eee6d4" stroke="#b9ad90" strokeOpacity={0.5} />
        {/* light the window throws on the floor */}
        <path d={`M${x0} ${base + 40}L${x1} ${base + 40}L${x1 + 170} ${H}L${x0 + 110} ${H}Z`} fill={mix('#c9d4f0', '#fff9e2', light)} opacity={f1(0.05 + 0.15 * light)} />
      </g>,
    );
  }
  return (
    <>
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={sky('#18213a', '#e3eef0', '#b9c4dc', 0.5)} />
          <stop offset="0.55" stopColor={sky('#232d47', '#eef3e6', '#f4cfa0', 0.75)} />
          <stop offset="1" stopColor={sky('#2b3347', '#e2ead2', '#f2b27c', 0.9)} />
        </linearGradient>
        <linearGradient id={`${id}-glass`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.5" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.16" />
          <stop offset="1" stopColor="#f4efe0" stopOpacity="0.42" />
        </linearGradient>
        {['#8fae7c', '#a9bf8a', '#7d9f7a'].map((c, i) => (
          <radialGradient key={i} id={`${id}-leaf${i}`}>
            <stop offset="0" stopColor={c} stopOpacity="0.42" />
            <stop offset="0.7" stopColor={c} stopOpacity="0.16" />
            <stop offset="1" stopColor={c} stopOpacity="0" />
          </radialGradient>
        ))}
        <linearGradient id={`${id}-wall`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f3eee1" />
          <stop offset="1" stopColor="#e4dac3" />
        </linearGradient>
      </defs>
      <rect width={W} height={H} fill={`url(#${id}-wall)`} />
      {arches}
      {/* a dado line and skirting keep the wall from floating */}
      <path d={`M0 842H${W}`} stroke="#cfc4a8" strokeOpacity={0.7} strokeWidth={2} />
      <rect y={842} width={W} height={H - 842} fill="#ddd2b9" opacity={0.55} />
    </>
  );
}

/* -------------------------------------------------------------------- mist */

function ridge(r: Rng, y: number, rough: number): string {
  const pts: Vec[] = [];
  let h = y;
  for (let x = -40; x <= W + 40; x += 80) {
    h += r.spread() * rough;
    h = y + (h - y) * 0.8;
    pts.push({ x, y: h });
  }
  return smoothPath(pts, false, f1) + `L${W + 40} ${H}L-40 ${H}Z`;
}

function frond(r: Rng, x: number, y: number, len: number, angle: number): string {
  // one broad, arching leaf blade seen out of focus
  const dir = Math.cos(angle) >= 0 ? 1 : -1;
  const up: Vec[] = [];
  const down: Vec[] = [];
  const wide = len * (0.13 + r.next() * 0.07);
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const mx = x + Math.cos(angle) * len * t;
    const my = y + Math.sin(angle) * len * t + t * t * len * 0.42;
    const w = wide * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.7)), 0.8);
    const slope = Math.sin(angle) + 2 * t * 0.42;
    const nx = (-slope * dir) / Math.hypot(1, slope);
    const ny = dir / Math.hypot(1, slope);
    up.push({ x: mx + nx * w, y: my - Math.abs(ny) * w });
    down.push({ x: mx - nx * w, y: my + Math.abs(ny) * w });
  }
  return smoothPath(up.concat(down.reverse()), true, f1);
}

function mist(r: Rng, id: string): JSX.Element {
  const trunks: JSX.Element[] = [];
  for (let i = 0; i < 7; i++) {
    const x = (W * (i + 0.5 + r.spread() * 0.35)) / 7;
    const w = 14 + r.next() * 34;
    const lean = r.spread() * 60;
    const far = r.next();
    trunks.push(
      <g key={i} opacity={f1(0.28 + far * 0.3)}>
        <path d={`M${f1(x - w)} ${H}Q${f1(x - w * 0.5 + lean * 0.5)} 500 ${f1(x - w * 0.3 + lean)} -20L${f1(x + w * 0.3 + lean)} -20Q${f1(x + w * 0.5 + lean * 0.5)} 500 ${f1(x + w)} ${H}Z`} fill={far > 0.5 ? '#a9b9a2' : '#bccab4'} />
        {/* lianas looping down from the canopy */}
        <path
          d={`M${f1(x + lean)} 0C${f1(x + lean + 60 + r.next() * 90)} ${f1(260 + r.next() * 200)} ${f1(x + 150 + r.spread() * 80)} ${f1(120 + r.next() * 260)} ${f1(x + 200 + r.spread() * 100)} -10`}
          fill="none"
          stroke="#9db097"
          strokeWidth={f1(2 + r.next() * 3)}
        />
      </g>,
    );
  }
  let fronds = '';
  for (let i = 0; i < 7; i++) {
    const left = i % 2 === 0;
    fronds += frond(r, left ? -30 + r.next() * 90 : W + 30 - r.next() * 90, 60 + r.next() * 520, 260 + r.next() * 200, left ? -0.1 + r.spread() * 0.4 : Math.PI + 0.1 + r.spread() * 0.4);
  }
  const shafts: JSX.Element[] = [];
  for (let i = 0; i < 4; i++) {
    const x = 120 + r.next() * 760;
    const w = 50 + r.next() * 110;
    shafts.push(<path key={i} d={`M${f1(x)} -10L${f1(x + w)} -10L${f1(x + w + 520)} ${H}L${f1(x + 380)} ${H}Z`} fill={`url(#${id}-shaft)`} />);
  }
  return (
    <>
      <defs>
        <linearGradient id={`${id}-sky`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e9f0e3" />
          <stop offset="0.6" stopColor="#eef0e2" />
          <stop offset="1" stopColor="#e4dfc8" />
        </linearGradient>
        <linearGradient id={`${id}-shaft`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffbe6" stopOpacity="0.5" />
          <stop offset="1" stopColor="#fffbe6" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-fog`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f2f1e4" stopOpacity="0" />
          <stop offset="0.5" stopColor="#f2f1e4" stopOpacity="0.75" />
          <stop offset="1" stopColor="#efe9d6" stopOpacity="0.95" />
        </linearGradient>
      </defs>
      <rect width={W} height={H} fill={`url(#${id}-sky)`} />
      <path d={ridge(r, 330, 70)} fill="#dbe5d6" />
      <path d={ridge(r, 450, 60)} fill="#ccdac8" />
      {trunks}
      <path d={ridge(r, 600, 50)} fill="#bdceb8" opacity={0.8} />
      <path d={fronds} fill="#9db59a" fillOpacity={0.38} />
      {shafts}
      <rect y={380} width={W} height={H - 380} fill={`url(#${id}-fog)`} />
    </>
  );
}

/* --------------------------------------------------------------- wallpaper */

function wallpaper(r: Rng, id: string): JSX.Element {
  const hue = ['#b7b08a', '#a9b494', '#bfa98e'][Math.floor(r.next() * 3)];
  // one sprig: a curved stem, three leaves and a small pitcher on a tendril
  const sprig =
    'M20 150C30 110 40 80 70 50' +
    'M38 104C20 96 10 82 8 66C24 70 36 84 38 104Z' +
    'M50 78C62 84 78 82 90 72C76 64 60 66 50 78Z' +
    'M70 50C66 34 72 20 84 10C90 26 84 42 70 50Z' +
    'M90 72C104 76 110 90 106 104' +
    'M100 104C98 118 102 132 110 136C118 132 120 118 116 104ZM99 104C104 100 112 100 117 104';
  return (
    <>
      <defs>
        <pattern id={`${id}-tile`} width={150} height={190} patternUnits="userSpaceOnUse" patternTransform="rotate(-4)">
          <path d={sprig} fill="none" stroke={hue} strokeOpacity={0.55} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
          <path d={sprig} fill="none" stroke={hue} strokeOpacity={0.4} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" transform="translate(150 95) scale(-1 1)" />
          <path d={sprig} fill="none" stroke={hue} strokeOpacity={0.4} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" transform="translate(150 -95) scale(-1 1)" />
          <circle cx={128} cy={30} r={2} fill={hue} opacity={0.4} />
          <circle cx={12} cy={178} r={2} fill={hue} opacity={0.4} />
        </pattern>
        <linearGradient id={`${id}-wall`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f3eee1" />
          <stop offset="1" stopColor="#e7ddc7" />
        </linearGradient>
      </defs>
      <rect width={W} height={H} fill={`url(#${id}-wall)`} />
      <rect width={W} height={H} fill={`url(#${id}-tile)`} />
      <path d={`M0 842H${W}`} stroke="#cfc4a8" strokeOpacity={0.8} strokeWidth={3} />
      <rect y={845} width={W} height={H - 845} fill="#e2d8c0" />
    </>
  );
}

interface FarProps {
  style: BackdropStyle;
  seed: number;
  uid: string;
  /** Light from the left (the artwork is mirrored otherwise). */
  fromLeft: boolean;
  /** Time of day seen through the windows: brightness of the sky and the warmth of dawn and dusk. */
  light?: number;
  warm?: number;
}

/**
 * The far backdrop: static artwork on a layer of its own. The scene moves it through the forwarded ref.
 *
 * The view through the conservatory's windows changes with the hour. It is not redrawn as it does: it is up to
 * three fixed pictures laid on one another, the room at night, by day and at the height of dawn or dusk, and
 * the hour only sets how much of each shows, which the compositor does without painting anything. By day and
 * at night there is one picture, as before; the others are there only while the light is changing.
 */
export const FarBackdrop = memo(
  forwardRef<HTMLDivElement, FarProps>(function FarBackdrop({ style, seed, uid, fromLeft, light = 1, warm = 0 }, ref) {
    const id = `${uid}-bd`;
    const flip = fromLeft ? undefined : `translate(${W} 0) scale(-1 1)`;
    const picture = (key: string, art: JSX.Element): JSX.Element => (
      <svg key={key} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', willChange: 'opacity' }}>
        <g transform={flip}>{art}</g>
      </svg>
    );
    // (each made once: the same seed gives each the same garden and glazing, and its own names for its gradients)
    const pictures = useMemo(() => {
      const r = (): Rng => rngFor(seed, 'backdrop', style);
      if (style === 'conservatory') {
        const at = (key: string, l: number, w: number): JSX.Element => picture(key, conservatory(r(), `${id}${key}`, l, w, rngFor(seed, 'stars')));
        return { night: at('n', 0, 0), day: at('d', 1, 0), glow: at('w', 0.5, 1) };
      }
      const art = style === 'mist' ? mist(r(), id) : style === 'wallpaper' ? wallpaper(r(), id) : null;
      return art ? { only: picture('o', art) } : null;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [style, seed, id, flip]);
    if (!pictures) return null;
    const fade = (el: JSX.Element, opacity: number): JSX.Element => cloneElement(el, { style: { ...el.props.style, opacity: f2(opacity) } });
    return (
      <div ref={ref} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, pointerEvents: 'none', transformOrigin: '0 0', willChange: 'transform' }}>
        {'only' in pictures ? (
          pictures.only
        ) : (
          <>
            {light < 1 && pictures.night}
            {light > 0 && fade(pictures.day!, light)}
            {warm > 0 && fade(pictures.glow!, warm)}
          </>
        )}
      </div>
    );
  }),
);

/* ----------------------------------------------------------------- tabletop */

/**
 * The rest of the room round the back wall: two side walls and a ceiling, coming toward the viewer
 * in simple perspective. With the plain wall backdrop the back wall itself is drawn here too.
 */
function Walls({ uid, room, lit }: { uid: string; room: Room; lit: 'left' | 'right' }) {
  const { x0, x1, y0, floor } = room;
  const D = (x1 - x0) * 3; // how far the side walls are followed toward the viewer
  const up = 0.42; // the ceiling's edge rises this much per unit sideways; the floor's edge falls by `down`
  const down = 0.62;
  const side = (x: number, dir: number, id: string): JSX.Element => (
    <g>
      <path d={`M${f1(x)} ${f1(y0)}L${f1(x + dir * D)} ${f1(y0 - D * up)}L${f1(x + dir * D)} ${f1(floor + D * down)}L${f1(x)} ${f1(floor)}Z`} fill={`url(#${uid}-${id})`} />
      <path d={`M${f1(x)} ${f1(y0)}V${f1(floor)}`} stroke="#b3a789" strokeOpacity={0.7} strokeWidth={room.scale * 2.2} />
      {/* skirting along the foot of the side wall */}
      <path d={`M${f1(x)} ${f1(floor)}L${f1(x + dir * D)} ${f1(floor + D * down)}L${f1(x + dir * D)} ${f1(floor + D * down - 30 * room.scale * 4)}L${f1(x)} ${f1(floor - 10 * room.scale)}Z`} fill="#cdc2a6" opacity={0.55} />
    </g>
  );
  const wallTone = (id: string, dir: number, shade: string): JSX.Element => (
    <linearGradient id={`${uid}-${id}`} gradientUnits="userSpaceOnUse" x1={dir < 0 ? x0 : x1} x2={(dir < 0 ? x0 : x1) + dir * (x1 - x0) * 0.6} y1="0" y2="0">
      <stop offset="0" stopColor={shade} />
      <stop offset="1" stopColor={mix(shade, '#8f8468', 0.45)} />
    </linearGradient>
  );
  return (
    <g data-kind="walls">
      <defs>
        {wallTone('wl', -1, lit === 'left' ? '#e9e1cd' : '#d6ccb3')}
        {wallTone('wr', 1, lit === 'left' ? '#d6ccb3' : '#e9e1cd')}
        <linearGradient id={`${uid}-ceil`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={y0} y2={y0 - (x1 - x0) * 0.5}>
          <stop offset="0" stopColor="#efe9da" />
          <stop offset="1" stopColor="#cfc6ae" />
        </linearGradient>
      </defs>
      <path d={`M${f1(x0)} ${f1(y0)}H${f1(x1)}L${f1(x1 + D)} ${f1(y0 - D * up)}H${f1(x0 - D)}Z`} fill={`url(#${uid}-ceil)`} />
      {side(x0, -1, 'wl')}
      {side(x1, 1, 'wr')}
      {/* cornice where the back wall meets the ceiling */}
      <rect x={f1(x0)} y={f1(y0)} width={f1(x1 - x0)} height={f1(9 * room.scale)} fill="#e2d9c3" stroke="#b3a789" strokeOpacity={0.6} strokeWidth={room.scale * 1.2} />
    </g>
  );
}

interface WorldProps {
  uid: string;
  look: Look;
  groundY: number;
  /** Where the pedestal's foot stands on the floor (the plant's shadow falls there). Defaults to the foot of the wall. */
  footY?: number;
  /** The room, when the backdrop has walls: side walls and a ceiling are drawn round the back wall. */
  room?: Room | null;
}

/** The surface the pot stands on, in world space so it pans and zooms with the plant. */
export const WorldBackdrop = memo(function WorldBackdrop({ uid, look, groundY, footY = groundY + 20, room = null }: WorldProps) {
  const ld = lightDir(look);
  // light pooling on the table, and the long soft shadow the plant throws across it
  const reach = Math.max(-1, Math.min(1, ld.x / Math.max(0.35, ld.y)));
  return (
    <g data-kind="backdrop" pointerEvents="none">
      <defs>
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
      {/* the wall darkens a little where it meets the table */}
      <rect x={room ? room.x0 : -30000} y={groundY - 60} width={room ? room.x1 - room.x0 : 60000} height={60} fill={`url(#${uid}-edge)`} />
      <rect x={-30000} y={groundY} width={60000} height={30000} fill={`url(#${uid}-table)`} />
      <path d={`M-30000 ${groundY}H30000`} stroke="#fff7df" strokeOpacity={0.55} strokeWidth={1.2} />
      <ellipse cx={-reach * 240} cy={footY + 100} rx={620} ry={130} fill={`url(#${uid}-pool)`} />
      <ellipse cx={reach * 150} cy={footY + 6} rx={250 + Math.abs(reach) * 120} ry={34} fill={`url(#${uid}-cast)`} />
      {room && <Walls uid={uid} room={room} lit={ld.x >= 0 ? 'left' : 'right'} />}
    </g>
  );
});
