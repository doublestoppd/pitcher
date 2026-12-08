import type { Mat } from '../engine/geometry';
import { hashString } from '../engine/rng';
import type { Plant, Vec } from '../engine/types';

/**
 * Render-only look settings: lighting, depth haze and wind. None of this is
 * plant data — the stored geometry is identical under any look.
 */
export interface Look {
  /** Light direction in degrees from vertical: negative = light from the left. */
  lightAngle: number;
  /** Cast-shadow strength (0 = none). */
  shadow: number;
  /** Atmospheric fade of far layers (0 = none). */
  haze: number;
  /** Ambient movement strength (0 = still). */
  wind: number;
  /** Draw the lit wall, tabletop and out-of-focus greenery (false = plain paper, as on a botanical plate). */
  backdrop: boolean;
  /** 0.3..1: below 1, organs switch to their simplified drawings sooner and sway updates at half rate (faster, plainer). */
  detail: number;
}

export const DEFAULT_LOOK: Look = { lightAngle: -33, shadow: 1, haze: 1, wind: 1, backdrop: true, detail: 1 };

/** Unit direction the light travels (y down). */
export function lightDir(look: Look): Vec {
  const a = (look.lightAngle * Math.PI) / 180;
  return { x: -Math.sin(a), y: Math.cos(a) };
}

/** How squarely a surface running along `angle` faces the light: 0 edge-on .. 1 square-on. */
export function facingLight(look: Look, angle: number): number {
  const d = lightDir(look);
  return Math.abs(Math.cos(angle) * d.y - Math.sin(angle) * d.x);
}

/* ------------------------------------------------------------------ wind */

const mulMat = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/** Shared slow gusts that travel across the scene. */
export const gustAt = (t: number, x: number): number => 0.5 + 0.5 * Math.sin(t * 0.23 - x * 0.004);

/**
 * Whole-vine sway: each vine leans (a shear about its origin) and child vines
 * inherit their parent's motion, so every attachment stays exact — a leaf, its
 * tendril and its pitcher are all drawn under the same vine matrix.
 */
export function vineSwayMatrices(plant: Plant, t: number, wind: number): Map<string, Mat> {
  const out = new Map<string, Mat>();
  for (const id of plant.vineOrder) {
    const v = plant.vines[id];
    const ph = (hashString(id) % 6283) / 1000;
    const flex = v.kind === 'main' ? 0.8 : 1.15;
    const k = wind * flex * 0.011 * (0.35 + gustAt(t, v.origin.x)) * (Math.sin(t * 0.47 + ph) * 0.65 + Math.sin(t * 0.81 + ph * 1.9) * 0.35);
    const own: Mat = [1, 0, -k, 1, k * v.origin.y, 0];
    const parent = v.parentVineId ? out.get(v.parentVineId) : undefined;
    out.set(id, parent ? mulMat(parent, own) : own);
  }
  return out;
}
