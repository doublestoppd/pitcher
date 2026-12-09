import { hexToRgb, rgbToHex } from '../engine/color';
import { hashString, rngFor } from '../engine/rng';
import type { Look } from './look';

/**
 * Colour variation: one soft field of warm, cool, light and dark patches.
 * Every organ takes the field's colour at the place it grows from and has it
 * mixed into its own colours with a soft-light blend, so organs that would
 * otherwise be exactly the same green drift a little apart depending on where
 * they are, which is most of what makes a drawn plant look grown rather than
 * stamped.
 *
 * The field is a single small bitmap, drawn once and only ever read. Nothing
 * is laid over the picture: the variation is in the plant's own colours, so
 * the room, the pot and the stand are untouched, a saved picture carries it
 * without any extra step, and it costs nothing while the plant moves.
 */

/** Side of the tile in pixels, and the world units one tile covers. */
export const TILE_PX = 384;
export const TILE_WORLD = 860;

/** Mid-value, fairly saturated colours: in soft light these shift hue far more than brightness. */
// Kept to the warm and cool sides of leaf green (amber to teal): pinks, blues and violets showed as stains
// on the pale wall behind the plant.
const HUES = ['#e39a2f', '#d9772f', '#c4cf2e', '#e6c22a', '#2a93a3', '#2f8f8a', '#2fa36a', '#9fbf3a', '#3f86a8'];

let tile: Uint8ClampedArray | null | undefined;

/** The tile's pixels, made on first use (null where there is no canvas, as in the tests). */
function variationTile(): Uint8ClampedArray | null {
  if (tile !== undefined) return tile;
  tile = null;
  if (typeof document === 'undefined') return tile;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TILE_PX;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return tile;
  // mid grey leaves what is beneath unchanged
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);
  const r = rngFor(7, 'variation');
  const blob = (x: number, y: number, rad: number, color: string, alpha: number): void => {
    // drawn nine times, once per neighbouring tile, so the field has no seam
    for (const ox of [-TILE_PX, 0, TILE_PX]) {
      for (const oy of [-TILE_PX, 0, TILE_PX]) {
        if (x + ox + rad < 0 || x + ox - rad > TILE_PX || y + oy + rad < 0 || y + oy - rad > TILE_PX) continue;
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
        g.addColorStop(0, color);
        g.addColorStop(1, color.length === 7 ? `${color}00` : color);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
      }
    }
  };
  // broad drifts across the plant, then leaf-sized patches, then smaller light and dark ones
  for (let i = 0; i < 9; i++) blob(r.next() * TILE_PX, r.next() * TILE_PX, 110 + r.next() * 90, HUES[i % HUES.length], 0.26);
  for (let i = 0; i < 46; i++) blob(r.next() * TILE_PX, r.next() * TILE_PX, 26 + r.next() * 44, HUES[Math.floor(r.next() * HUES.length)], 0.3 + r.next() * 0.25);
  for (let i = 0; i < 34; i++) blob(r.next() * TILE_PX, r.next() * TILE_PX, 14 + r.next() * 30, r.next() < 0.5 ? '#ffffff' : '#000000', 0.1 + r.next() * 0.1);
  ctx.globalAlpha = 1;
  try {
    tile = ctx.getImageData(0, 0, TILE_PX, TILE_PX).data;
  } catch {
    tile = null;
  }
  return tile;
}

/** One channel of the soft-light blend (both 0..1), as CSS and canvas define it. */
function softLight(b: number, s: number): number {
  if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
  const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
  return b + (2 * s - 1) * (d - b);
}

/** Changes a colour as the field does at one place. */
export type Vary = (hex: string) => string;

const same: Vary = (hex) => hex;

/** The field at a world position, as a function to pass each of an organ's colours through. */
export function varyAt(look: Look, x: number, y: number): Vary {
  const t = look.variation > 0 ? variationTile() : null;
  if (!t) return same;
  const wrap = (v: number): number => (((Math.floor((v / TILE_WORLD) * TILE_PX) % TILE_PX) + TILE_PX) % TILE_PX);
  const i = (wrap(y) * TILE_PX + wrap(x)) * 4;
  const r = t[i] / 255;
  const g = t[i + 1] / 255;
  const b = t[i + 2] / 255;
  const k = Math.min(1, look.variation);
  return (hex) => {
    const c = hexToRgb(hex);
    const ch = (v: number, s: number): number => {
      const u = v / 255;
      return (u + (softLight(u, s) - u) * k) * 255;
    };
    return rgbToHex({ r: ch(c.r, r), g: ch(c.g, g), b: ch(c.b, b) });
  };
}

/**
 * The field for something that has no one place (a whole stem): a spot chosen by its name, so it keeps
 * its tint however it grows.
 */
export const varyFor = (look: Look, id: string): Vary => varyAt(look, hashString(id, 11) % 4096, hashString(id, 23) % 4096);
