import { useMemo, useState } from 'react';
import { defaultShapeParams } from '../engine/assets';
import { PAPER } from '../engine/color';
import { FAMILIES, createGenome } from '../engine/genome';
import { PITCHER_FAMILIES, pitcherDevPose } from '../engine/pitcherShape';
import { PITCHER_THEMES } from '../engine/themes';
import type { PatternType, Pitcher, PitcherAppearance, PitcherFamily, PitcherMorph } from '../engine/types';
import { PitcherArtwork } from '../render/views';

/**
 * Specimen sheet: every pitcher family, both morphologies, several palettes
 * and patterns, the developmental sequence and the themes — drawn large with
 * the same artwork component the plant scene uses.
 */

function specimen(id: string, family: PitcherFamily, morph: PitcherMorph, appearance: PitcherAppearance): Pitcher {
  return {
    id,
    tendrilId: '',
    leafId: '',
    assetId: `pitcher:${family}:${morph}`,
    morph,
    attach: { x: 0, y: 0 },
    tilt: 0,
    size: 1,
    facing: 1,
    depth: 0.2,
    shape: defaultShapeParams(family, morph),
    natural: appearance,
    appearance,
    theme: null,
    bornAt: 0,
    lifespan: 60,
    dev: 1,
    stage: 'mature',
  };
}

const CELL_W = 190;
const CELL_H = 262;
const SCALE = 150;
const LOWER: PatternType[] = ['speckled', 'blotched', 'striped', 'tiger', 'leopard', 'dipped', 'veined', 'flushed', 'none'];
const UPPER: PatternType[] = ['flushed', 'none', 'speckled', 'veined', 'tiger', 'dipped', 'striped', 'leopard', 'blotched'];

interface Cell {
  key: string;
  col: number;
  row: number;
  pitcher: Pitcher;
  label: string;
  dev: number;
}

export function Specimens() {
  const [seed, setSeed] = useState(7);
  const cells = useMemo(() => {
    const out: Cell[] = [];
    FAMILIES.forEach((family, row) => {
      for (let i = 0; i < 6; i++) {
        const morph: PitcherMorph = i < 3 ? 'lower' : 'upper';
        const genome = createGenome(seed * 31 + row * 7 + i);
        const base = morph === 'lower' ? genome.lowerPitcher : genome.upperPitcher;
        const pattern = morph === 'lower' ? LOWER[(i + row * 3) % LOWER.length] : UPPER[(i - 3 + row * 3) % UPPER.length];
        out.push({ key: `${family}-${i}`, col: i, row, dev: 1, label: `${morph} · ${pattern}`, pitcher: specimen(`spec.${seed}.${family}.${i}`, family, morph, { ...base, pattern }) });
      }
    });
    const g = createGenome(seed);
    const R = FAMILIES.length;
    const ORN: Array<[string, PitcherFamily, Partial<Pitcher['shape']>]> = [
      ['toothed', 'saccate', { teeth: 1 }],
      ['fanged', 'bulbous', { fangs: 1, lidShape: 'round' }],
      ['bristly', 'cylindrical', { hairs: 1 }],
      ['ruffled rim', 'hourglass', { rimWave: 1, rimWidth: 0.09 }],
      ['long neck · heart lid', 'flared', { neck: 1, lidShape: 'heart' }],
      ['strap lid · toothed', 'slender', { lidShape: 'narrow', teeth: 0.7, hairs: 0.5 }],
    ];
    ORN.forEach(([label, family, patch], i) => {
      const base = createGenome(seed * 17 + i).lowerPitcher;
      const sp = specimen(`spec.${seed}.orn.${i}`, family, 'lower', base);
      sp.shape = { ...sp.shape, ...patch };
      out.push({ key: `orn-${i}`, col: i, row: R, dev: 1, label, pitcher: sp });
    });
    [0.2, 0.36, 0.5, 0.66, 0.82, 1].forEach((dev, i) => {
      out.push({ key: `dev-${i}`, col: i, row: R + 1, dev, label: `${pitcherDevPose(dev).stage} · ${(dev * 100).toFixed(0)}%`, pitcher: specimen(`spec.${seed}.dev`, g.lowerFamily, 'lower', g.lowerPitcher) });
    });
    Object.entries(PITCHER_THEMES).forEach(([name, look], i) => {
      const family = FAMILIES[i % FAMILIES.length];
      out.push({ key: `theme-${name}`, col: i % 6, row: R + 2 + Math.floor(i / 6), dev: 1, label: `${name} · ${family}`, pitcher: specimen(`spec.${seed}.theme.${i}`, family, family === 'funnel' ? 'upper' : 'lower', look) });
    });
    return out;
  }, [seed]);

  const themeRows = Math.ceil(Object.keys(PITCHER_THEMES).length / 6);
  const rows = FAMILIES.length + 2 + themeRows;
  const rowLabels = [...FAMILIES.map((f) => PITCHER_FAMILIES[f].label), 'Ornaments', 'Development', 'Themes', ...Array<string>(themeRows - 1).fill('')];
  const width = CELL_W * 6 + 150;
  const height = CELL_H * rows + 20;
  const tendril = createGenome(seed).tendrilColor;
  return (
    <div className="gallery">
      <div className="gallery-bar">
        <label>
          Palette seed
          <input type="number" value={seed} onChange={(e) => setSeed(parseInt(e.target.value, 10) || 0)} />
        </label>
        <button onClick={() => setSeed(seed + 1)}>Next palettes</button>
        <span className="muted">Columns 1–3 are lower pitchers, 4–6 upper pitchers. All drawn by the scene's own artwork component.</span>
      </div>
      <div className="gallery-grid" style={{ display: 'block', padding: 0 }}>
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ background: PAPER, display: 'block', maxWidth: 1500, margin: '0 auto' }}>
          {rowLabels.map((label, r) => (
            <text key={r} x={12} y={r * CELL_H + 40} fontFamily="Georgia, serif" fontSize={13} fill="#4a463b">
              {label}
            </text>
          ))}
          {cells.map((c) => {
            const pose = pitcherDevPose(c.dev);
            const k = SCALE * PITCHER_FAMILIES[c.pitcher.shape.family].stature * pose.scale;
            const x = 150 + c.col * CELL_W + CELL_W / 2 + (c.pitcher.morph === 'lower' ? 22 : -22);
            const y = c.row * CELL_H + CELL_H - 34;
            return (
              <g key={c.key}>
                <g transform={`translate(${x} ${y}) scale(${(k * pose.widthMul).toFixed(2)} ${k.toFixed(2)})`}>
                  <PitcherArtwork pitcher={c.pitcher} appearance={c.pitcher.appearance} seed={seed} tendrilColor={tendril} youth={pose.youth} lidOpen={pose.lid} senescence={0} selected={false} gid={`sp-${c.key.replace(/[^a-zA-Z0-9-]/g, '_')}`} />
                </g>
                <text x={150 + c.col * CELL_W + CELL_W / 2} y={c.row * CELL_H + CELL_H - 10} textAnchor="middle" fontSize={10} fill="#7b7667" fontFamily="ui-sans-serif, system-ui">
                  {c.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
