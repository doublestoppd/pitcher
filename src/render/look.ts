import type { Vec } from '../engine/types';

/**
 * Render-only look settings: lighting, depth haze and wind. None of this is
 * plant data — the stored geometry is identical under any look.
 */
export type BackdropStyle = 'conservatory' | 'mist' | 'wallpaper' | 'wall' | 'paper';

export interface Look {
  /** Light direction in degrees from vertical: negative = light from the left. */
  lightAngle: number;
  /** Cast-shadow strength (0 = none). */
  shadow: number;
  /** Atmospheric fade of far layers (0 = none). */
  haze: number;
  /** Ambient movement strength (0 = still). */
  wind: number;
  /** What stands behind the plant ('paper' = nothing, as on a botanical plate). */
  backdrop: BackdropStyle;
  /** Small life around the plant: flies at the pitchers, falling drops, dust in the light. */
  life: boolean;
  /** Generated ambient sound (air, drips, a fly close up). Off until the player turns it on. */
  sound: boolean;
  /** Strength of drawn lines: veins, ribs, bark and (less steeply) outlines. 1 = the full pen-and-ink look, 0 = almost none. */
  lines: number;
  /** Colour variation between the plant's organs (0 = none, 1 = the default; see render/variation). */
  variation: number;
  /** 0.3..1: below 1, organs switch to their simplified drawings sooner (faster, plainer). */
  detail: number;
  /** The lamp hanging over the plant (lab scene only). */
  lamp: boolean;
  /** Clock hour to show (0..24) in place of the real time of day; negative = the real time. */
  hour: number;
  /** Experimental: show the plant through the canvas renderer (see render/stage) instead of as SVG. Lab scene only. */
  canvas: boolean;
}

export const DEFAULT_LOOK: Look = { lightAngle: -33, shadow: 1, haze: 1, wind: 1, backdrop: 'conservatory', life: true, sound: false, variation: 1, lines: 0.5, detail: 1, lamp: true, hour: -1, canvas: false };

/** Unit direction the light travels (y down). */
export function lightDir(look: Look): Vec {
  const a = (look.lightAngle * Math.PI) / 180;
  return { x: -Math.sin(a), y: Math.cos(a) };
}

/**
 * Strength of the shadow an organ throws behind itself. It is drawn as an offset copy of the organ, which is
 * right over a wall or a sheet of paper; in front of a window or open forest there is nothing to catch it,
 * so there it is kept faint (it still falls on the plant's own leaves).
 */
export const castShadow = (look: Look): number => look.shadow * (look.backdrop === 'conservatory' || look.backdrop === 'mist' ? 0.38 : 1);

/** Opacity factor for lines inside a shape (veins, ribs, bark). */
export const inkOf = (look: Look): number => Math.max(0, Math.min(1, look.lines));
/** Opacity factor for outlines: they hold the shapes together, so they fade less. */
export const outlineOf = (look: Look): number => 0.45 + 0.55 * inkOf(look);

/** How squarely a surface running along `angle` faces the light: 0 edge-on .. 1 square-on. */
export function facingLight(look: Look, angle: number): number {
  const d = lightDir(look);
  return Math.abs(Math.cos(angle) * d.y - Math.sin(angle) * d.x);
}

/* ------------------------------------------------------------------ wind */

/** Shared slow gusts that travel across the scene. */
export const gustAt = (t: number, x: number): number => 0.5 + 0.5 * Math.sin(t * 0.23 - x * 0.004);

/** Only a backdrop with windows shows the time of day. */
export const hasWindows = (look: Look): boolean => look.backdrop === 'conservatory';
