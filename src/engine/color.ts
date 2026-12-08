/** Small colour helpers. Colours are stored as #rrggbb strings. */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const cache = new Map<string, Rgb>();

export function hexToRgb(hex: string): Rgb {
  const hit = cache.get(hex);
  if (hit) return hit;
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16) || 0;
  const rgb = { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  cache.set(hex, rgb);
  return rgb;
}

const to2 = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
export const rgbToHex = (c: Rgb): string => `#${to2(c.r)}${to2(c.g)}${to2(c.b)}`;

export function mix(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const k = Math.max(0, Math.min(1, t));
  return rgbToHex({ r: ca.r + (cb.r - ca.r) * k, g: ca.g + (cb.g - ca.g) * k, b: ca.b + (cb.b - ca.b) * k });
}

/** h in degrees, s and l in 0..1 */
export function hsl(h: number, s: number, l: number): string {
  const hh = (((h % 360) + 360) % 360) / 360;
  const ss = Math.max(0, Math.min(1, s));
  const ll = Math.max(0, Math.min(1, l));
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  const f = (t: number): number => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return rgbToHex({ r: f(hh + 1 / 3) * 255, g: f(hh) * 255, b: f(hh - 1 / 3) * 255 });
}

export function toHsl(hex: string): { h: number; s: number; l: number } {
  const { r, g, b } = hexToRgb(hex);
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === R) h = (G - B) / d + (G < B ? 6 : 0);
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}

export function adjust(hex: string, dh: number, ds: number, dl: number): string {
  const c = toHsl(hex);
  return hsl(c.h + dh, c.s + ds, c.l + dl);
}

export const darken = (hex: string, amount: number): string => mix(hex, '#1d2118', amount);
export const lighten = (hex: string, amount: number): string => mix(hex, '#fbf7ea', amount);

export const PAPER = '#f3eee2';

/** Depth cue: far organs fade toward the paper and lose a little saturation. */
export function depthTint(hex: string, depth: number, haze = 1): string {
  if (depth < 0) return mix(adjust(hex, 4, -0.04 * -depth * haze, 0), '#dfe2d4', Math.min(0.7, -depth * 0.4 * haze));
  return adjust(hex, 0, 0.04 * depth * haze, -0.012 * depth * haze);
}
