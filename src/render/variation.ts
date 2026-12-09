import { rngFor } from '../engine/rng';

/**
 * Colour variation: one soft field of warm, cool, light and dark patches laid
 * over the whole picture with a soft-light blend. Organs that would otherwise
 * be exactly the same green drift a little apart depending on where they are,
 * which is most of what makes a drawn plant look grown rather than stamped.
 *
 * It is a single small bitmap, drawn once and tiled. It is anchored to the
 * world (it pans and zooms with the plant, so it never reads as dirt on the
 * glass) and the browser blends it on the compositor: the plant's own drawing
 * is not touched and costs nothing extra to repaint.
 */

/** Side of the tile in pixels, and the world units one tile covers. */
export const TILE_PX = 384;
export const TILE_WORLD = 860;

/** Mid-value, fairly saturated colours: in soft light these shift hue far more than brightness. */
// Kept to the warm and cool sides of leaf green (amber to teal): pinks, blues and violets showed as stains
// on the pale wall behind the plant.
const HUES = ['#e39a2f', '#d9772f', '#c4cf2e', '#e6c22a', '#2a93a3', '#2f8f8a', '#2fa36a', '#9fbf3a', '#3f86a8'];

/** How far along the fade ellipse's radius the field is still at full strength. */
const FADE_FROM = 0.55;

let tile: { canvas: HTMLCanvasElement; url: string } | null | undefined;

/**
 * A CSS background layer that covers the field with neutral grey away from the plant, so the
 * empty wall and table keep their plain colour: clear inside the ellipse, grey beyond it.
 * Centre and radii are in screen pixels.
 */
export const variationFade = (cx: number, cy: number, rx: number, ry: number): string =>
  `radial-gradient(ellipse ${rx.toFixed(0)}px ${ry.toFixed(0)}px at ${cx.toFixed(0)}px ${cy.toFixed(0)}px, rgba(128,128,128,0) ${Math.round(FADE_FROM * 100)}%, rgb(128,128,128) 100%)`;

/** Radius of that ellipse along one axis, from half the plant's extent on it (world units in, world units out). */
export const variationReach = (half: number): number => (half + 40) * 1.3;

/** The tile, made on first use (null where there is no canvas, as in the tests). */
export function variationTile(): { canvas: HTMLCanvasElement; url: string } | null {
  if (tile !== undefined) return tile;
  tile = null;
  if (typeof document === 'undefined') return tile;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TILE_PX;
  const ctx = canvas.getContext('2d');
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
  tile = { canvas, url: canvas.toDataURL('image/png') };
  return tile;
}

/**
 * Lay the same field over a finished picture (the photo export), so a saved
 * picture matches the screen. `x`, `y` are the world coordinates of the
 * picture's top left corner, `k` its pixels per world unit, and `fade` the
 * same ellipse the screen uses (centre and radii in picture pixels).
 */
export function paintVariation(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  x: number,
  y: number,
  k: number,
  strength: number,
  fade?: { cx: number; cy: number; rx: number; ry: number },
): void {
  const t = variationTile();
  if (!t || strength <= 0) return;
  // the field is all soft shapes, so it is built small and stretched: a second full-size canvas could cost a phone 30 MB
  const q = Math.min(1, 1024 / Math.max(width, height));
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(width * q));
  small.height = Math.max(1, Math.round(height * q));
  const sc = small.getContext('2d');
  if (!sc) return;
  const pattern = sc.createPattern(t.canvas, 'repeat');
  if (!pattern) return;
  const s = (TILE_WORLD * k * q) / TILE_PX;
  pattern.setTransform(new DOMMatrix([s, 0, 0, s, -x * k * q, -y * k * q]));
  sc.fillStyle = pattern;
  sc.fillRect(0, 0, small.width, small.height);
  if (fade) {
    sc.save();
    sc.translate(fade.cx * q, fade.cy * q);
    sc.scale(fade.rx * q, fade.ry * q);
    const g = sc.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(FADE_FROM, 'rgba(128,128,128,0)');
    g.addColorStop(1, 'rgb(128,128,128)');
    sc.fillStyle = g;
    // far larger than the picture in these units: beyond the last stop the gradient stays grey
    sc.fillRect(-1e4, -1e4, 2e4, 2e4);
    sc.restore();
  }
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = Math.min(1, strength);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(small, 0, 0, width, height);
  ctx.restore();
}
