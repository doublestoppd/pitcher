import { describe, expect, it } from 'vitest';
import { f1, f2, f3 } from '../src/engine/geometry';
import { Rng } from '../src/engine/rng';

/** The plain way to write a rounded number, which the quick formatters must match character for character. */
const plain = (n: number, scale: number): string => (Math.round(n * scale) / scale).toString();

describe('number formatting for paths', () => {
  it('writes the same text as rounding and toString', () => {
    const r = new Rng(7);
    const xs: number[] = [0, -0, 0.05, -0.05, 0.04, -0.04, 1e-9, -1e-9, 5, -5, 0.95, -0.95, 99.95, 1234567.85, NaN, Infinity, -Infinity, 1e17, -1e17, 0.005, -0.005, 0.0005, 1.005, 2.675, 1.0049999, 10, 100, -100.5, 0.1, 0.01, 0.001];
    for (let i = 0; i < 60000; i++) xs.push((r.next() - 0.5) * Math.pow(10, Math.floor(r.next() * 8) - 3));
    for (const x of xs) {
      expect(f1(x)).toBe(plain(x, 10));
      expect(f2(x)).toBe(plain(x, 100));
      expect(f3(x)).toBe(plain(x, 1000));
    }
  });
});
