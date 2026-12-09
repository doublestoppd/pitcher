import { rngFor } from './rng';
import type { Pitcher, PitcherAppearance } from './types';

/** Preset pitcher themes. They only recolour; geometry and shading are untouched. */
export const PITCHER_THEMES: Record<string, PitcherAppearance> = {
  Strawberry: { body: '#c8414b', secondary: '#f3e3c4', rim: '#5e8a45', lid: '#4f7d3c', pattern: 'speckled', patternDensity: 0.55 },
  Albino: { body: '#ece8d6', secondary: '#d9cfae', rim: '#f4efdf', lid: '#e2dcc4', pattern: 'flushed', patternDensity: 0.25 },
  Galaxy: { body: '#2c2552', secondary: '#c7b6f2', rim: '#6d4fa3', lid: '#3a2f6b', pattern: 'speckled', patternDensity: 0.9 },
  Golden: { body: '#cfa23a', secondary: '#8a5a17', rim: '#e6c35c', lid: '#b98a2a', pattern: 'striped', patternDensity: 0.45 },
  Toxic: { body: '#9bc53d', secondary: '#4a2b6b', rim: '#5b2f86', lid: '#7fae2e', pattern: 'blotched', patternDensity: 0.6 },
  Ghost: { body: '#cfd6d4', secondary: '#8fa3a6', rim: '#b4c0c0', lid: '#dfe5e3', pattern: 'flushed', patternDensity: 0.5 },
  'Blue porcelain': { body: '#eef1f2', secondary: '#2f5f9e', rim: '#284f86', lid: '#e3e9ee', pattern: 'blotched', patternDensity: 0.5 },
  Watermelon: { body: '#4f9a4a', secondary: '#1f5a2c', rim: '#e8556a', lid: '#3d8440', pattern: 'striped', patternDensity: 0.7 },
  Lava: { body: '#2a1a18', secondary: '#ff6a1f', rim: '#ffb02e', lid: '#3a2220', pattern: 'veined', patternDensity: 0.8 },
  Sunset: { body: '#f2a13c', secondary: '#c0306a', rim: '#7a2a7e', lid: '#f6c15a', pattern: 'dipped', patternDensity: 0.7 },
  Ocean: { body: '#1f7f93', secondary: '#bfeee6', rim: '#0f4f6b', lid: '#2a93a3', pattern: 'tiger', patternDensity: 0.5 },
  Peacock: { body: '#127a6e', secondary: '#2b3fa0', rim: '#d1a53a', lid: '#0f6a7c', pattern: 'leopard', patternDensity: 0.65 },
  Candy: { body: '#f7c6d8', secondary: '#e2457e', rim: '#fff3f7', lid: '#f29abb', pattern: 'striped', patternDensity: 0.6 },
  Midnight: { body: '#141a2e', secondary: '#4a5f9a', rim: '#c9d2e8', lid: '#1c2440', pattern: 'veined', patternDensity: 0.5 },
  Autumn: { body: '#c9742b', secondary: '#7a2f1c', rim: '#e3b04a', lid: '#a85a25', pattern: 'blotched', patternDensity: 0.55 },
  Jade: { body: '#7fc4a0', secondary: '#3f8f6f', rim: '#e9f5ee', lid: '#6ab590', pattern: 'flushed', patternDensity: 0.4 },
  Bumblebee: { body: '#f1c62d', secondary: '#231d14', rim: '#231d14', lid: '#e0b420', pattern: 'tiger', patternDensity: 0.8 },
  'Blood moon': { body: '#5a0f1a', secondary: '#d93a2e', rim: '#1e080c', lid: '#70141f', pattern: 'leopard', patternDensity: 0.55 },
  Orchid: { body: '#b784d6', secondary: '#f4e3f7', rim: '#6c3a94', lid: '#a06cc4', pattern: 'speckled', patternDensity: 0.5 },
  Copper: { body: '#b5673a', secondary: '#4fa594', rim: '#d99a6c', lid: '#9c5630', pattern: 'blotched', patternDensity: 0.4 },
  Frost: { body: '#d9ecf5', secondary: '#7fb4d6', rim: '#ffffff', lid: '#c5e0ee', pattern: 'veined', patternDensity: 0.45 },
  Mint: { body: '#bfe8cf', secondary: '#5a3a2a', rim: '#5a3a2a', lid: '#a8dcbc', pattern: 'speckled', patternDensity: 0.45 },
  Ember: { body: '#3a3432', secondary: '#e8502a', rim: '#f0883a', lid: '#2c2826', pattern: 'dipped', patternDensity: 0.6 },
  Obsidian: { body: '#17171b', secondary: '#3a3a44', rim: '#8d8fa0', lid: '#202026', pattern: 'none', patternDensity: 0 },
};

export const THEME_NAMES = ['Natural', ...Object.keys(PITCHER_THEMES)];

/** Apply a theme to one pitcher. Returns a new appearance object (the pitcher's geometry is never touched). */
export function applyTheme(p: Pitcher, theme: string): void {
  if (theme === 'Natural' || !PITCHER_THEMES[theme]) {
    p.appearance = { ...p.natural };
    p.theme = null;
  } else {
    p.appearance = { ...PITCHER_THEMES[theme] };
    p.theme = theme;
  }
}

/** The mutation value "dazzle" grows a plant at: nearly every new pitcher departs from the plant's type. */
export const DAZZLE_MUTATION = 0.85;

/** Pale and near-black themes. Lovely one at a time; a plant dressed mostly in them looks washed out. */
const QUIET = new Set(['Albino', 'Ghost', 'Frost', 'Obsidian', 'Midnight']);

/** The five themes a plant's pitchers are mostly dressed in by "dazzle": drawn from its seed, at most one of them quiet. */
export function dazzlePalette(seed: number): string[] {
  const names = Object.keys(PITCHER_THEMES);
  const r = rngFor(seed, 'dazzle-palette');
  const palette: string[] = [];
  while (palette.length < 5) {
    const name = names[Math.floor(r.next() * names.length)];
    if (palette.includes(name) || (QUIET.has(name) && palette.some((n) => QUIET.has(n)))) continue;
    palette.push(name);
  }
  return palette;
}

/**
 * The theme "dazzle" dresses a pitcher in. Each plant has five themes of its own
 * (`dazzlePalette`), so no two plants are dressed alike, and one pitcher in four
 * ignores them and takes any theme at all. A pure function of the plant's seed
 * and the pitcher's id: the same pitcher always gets the same theme.
 */
export function dazzleTheme(seed: number, pitcherId: string): string {
  const r = rngFor(seed, 'dazzle', pitcherId);
  const from = r.next() < 0.25 ? Object.keys(PITCHER_THEMES) : dazzlePalette(seed);
  return from[Math.floor(r.next() * from.length)];
}
