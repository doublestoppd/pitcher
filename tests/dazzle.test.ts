import { describe, expect, it } from 'vitest';
import { PITCHER_THEMES, dazzlePalette, dazzleTheme } from '../src/engine/themes';

const ids = Array.from({ length: 200 }, (_, i) => `v${i % 4}.n${i}.pitcher`);

describe('dazzle themes', () => {
  it('gives a pitcher the same real theme every time', () => {
    for (const id of ids.slice(0, 30)) {
      const theme = dazzleTheme(42, id);
      expect(PITCHER_THEMES[theme]).toBeDefined();
      expect(dazzleTheme(42, id)).toBe(theme);
    }
  });

  it('dresses a plant mostly in a few themes of its own, and different plants differently', () => {
    const count = (seed: number): Map<string, number> => {
      const m = new Map<string, number>();
      for (const id of ids) m.set(dazzleTheme(seed, id), (m.get(dazzleTheme(seed, id)) ?? 0) + 1);
      return m;
    };
    const top = (m: Map<string, number>): string[] => [...m].sort((a, b) => b[1] - a[1]).slice(0, 5).map((e) => e[0]).sort();
    const a = count(42);
    // five themes carry about four pitchers in five; the rest are spread over all of them
    const inTop = [...a.values()].sort((x, y) => y - x).slice(0, 5).reduce((s, n) => s + n, 0);
    expect(inTop).toBeGreaterThan(ids.length * 0.65);
    expect(a.size).toBeGreaterThan(8);
    const quiet = ['Albino', 'Ghost', 'Frost', 'Obsidian', 'Midnight'];
    for (let seed = 0; seed < 300; seed++) {
      const palette = dazzlePalette(seed);
      expect(new Set(palette).size).toBe(5);
      expect(palette.filter((n) => quiet.includes(n)).length).toBeLessThanOrEqual(1);
    }
    const palettes = new Set([42, 43, 44, 45, 46, 47].map((seed) => top(count(seed)).join('|')));
    expect(palettes.size).toBeGreaterThan(3);
  });
});
