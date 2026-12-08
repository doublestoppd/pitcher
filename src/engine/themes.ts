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
