import { applyMat } from './geometry';
import type { Mat } from './geometry';
import { FAMILIES, LEAF_TEMPLATES } from './genome';
import { LEAF_TEMPLATE_DEFS } from './leafShape';
import { PITCHER_FAMILIES, buildPitcherGeom } from './pitcherShape';
import type { AssetDefinition, Pitcher, PitcherFamily, PitcherMorph, PitcherShapeParams, Vec } from './types';

/**
 * Asset registry.
 *
 * Every drawable organ references an AssetDefinition by id. Anchors are stored
 * in normalised asset space (0..1 across the bounding box) and are converted to
 * world space through the organ's transform by `anchorWorld` — renderers and
 * the growth engine never hard-code attachment positions.
 *
 * To swap in hand-drawn art, register a definition with the same id whose
 * `source` is `{ kind: 'image', href }`, with anchors measured on the drawing.
 * The SVG renderer already draws image-sourced pitcher assets (see
 * render/PitcherView.tsx); leaf images would need a mesh warp for bending.
 */

export function defaultShapeParams(family: PitcherFamily, morph: PitcherMorph): PitcherShapeParams {
  const f = PITCHER_FAMILIES[family];
  return {
    family,
    morph,
    widthScale: 1,
    bellyShift: 0,
    mouthTilt: f.mouthTilt,
    mouthOpen: f.mouthOpen,
    hookAngle: morph === 'lower' ? 1.5 : 1.75,
    hookLength: f.hookLength,
    rimWidth: f.rimWidth,
    lidSize: f.lidSize,
    lidOpenAngle: 1.0,
    wingWidth: morph === 'lower' ? 0.03 : 0,
    teeth: 0,
    fangs: 0,
    hairs: 0,
    rimWave: family === 'flared' ? 0.5 : 0,
    neck: 0,
    lidShape: family === 'globose' || family === 'trumpet' ? 'round' : 'ovate',
  };
}

function pitcherAssetFromShape(id: string, label: string, shape: PitcherShapeParams): AssetDefinition {
  const g = buildPitcherGeom(shape);
  const nx = (x: number): number => (x - g.bbox.x) / g.bbox.w;
  const ny = (y: number): number => (y - g.bbox.y) / g.bbox.h;
  return {
    id,
    type: 'pitcher',
    label,
    source: { kind: 'procedural', generator: `pitcher:${shape.family}:${shape.morph}` },
    nativeWidth: g.bbox.w,
    nativeHeight: g.bbox.h,
    bbox: g.bbox,
    origin: { x: nx(0), y: ny(0) },
    anchors: {
      attach: { x: nx(0), y: ny(0), angle: Math.atan2(-g.attachDir.y, -g.attachDir.x) },
      mouth: { x: nx(g.mouth.c.x), y: ny(g.mouth.c.y) },
      lidHinge: { x: nx(g.hinge.x), y: ny(g.hinge.y) },
      centre: { x: nx(g.center[22].x), y: ny(g.center[22].y) },
    },
    collision: g.collision.map((c) => ({ x: nx(c.x), y: ny(c.y), r: c.r / g.bbox.h })),
    customizationMasks: ['body', 'secondary', 'rim', 'lid', 'pattern'],
    supportedTransforms: ['translate', 'rotate', 'scale', 'mirror'],
    developmentalStage: 'any',
  };
}

const registry = new Map<string, AssetDefinition>();

for (const id of LEAF_TEMPLATES) {
  registry.set(`leaf:${id}`, {
    id: `leaf:${id}`,
    type: 'leaf',
    label: `${LEAF_TEMPLATE_DEFS[id].label} leaf`,
    source: { kind: 'procedural', generator: `leaf:${id}` },
    nativeWidth: 1,
    nativeHeight: 1,
    bbox: { x: 0, y: -0.5, w: 1, h: 1 },
    origin: { x: 0, y: 0.5 },
    anchors: { base: { x: 0, y: 0.5, angle: Math.PI }, tip: { x: 1, y: 0.5, angle: 0 } },
    collision: [0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((u) => ({ x: u, y: 0.5, r: 0.3 })),
    customizationMasks: ['lamina'],
    supportedTransforms: ['translate', 'rotate', 'scale', 'mirror', 'bend'],
    developmentalStage: 'any',
  });
}
for (const family of FAMILIES) {
  for (const morph of ['lower', 'upper'] as const) {
    const id = `pitcher:${family}:${morph}`;
    registry.set(id, pitcherAssetFromShape(id, `${PITCHER_FAMILIES[family].label} (${morph})`, defaultShapeParams(family, morph)));
  }
}

export const getAsset = (id: string): AssetDefinition | undefined => registry.get(id);
export const listAssets = (): AssetDefinition[] => Array.from(registry.values());
export function registerAsset(def: AssetDefinition): void {
  registry.set(def.id, def);
}

const resolved = new WeakMap<Pitcher, AssetDefinition>();

/**
 * The asset definition as instantiated for one pitcher. Procedural pitchers
 * vary their proportions individually, so their anchors are recomputed from
 * that pitcher's own geometry; image assets are returned as registered.
 */
export function resolvePitcherAsset(p: Pitcher): AssetDefinition {
  const base = registry.get(p.assetId);
  if (base && base.source.kind === 'image') return base;
  let hit = resolved.get(p);
  if (!hit) {
    hit = pitcherAssetFromShape(p.assetId, base?.label ?? p.assetId, p.shape);
    resolved.set(p, hit);
  }
  return hit;
}

/** Normalised asset coordinates -> asset-local units. */
export function assetLocal(asset: AssetDefinition, nx: number, ny: number): Vec {
  return { x: asset.bbox.x + nx * asset.bbox.w, y: asset.bbox.y + ny * asset.bbox.h };
}

/** World position of a named anchor under the organ's affine transform. */
export function anchorWorld(asset: AssetDefinition, name: string, m: Mat): Vec | null {
  const a = asset.anchors[name];
  if (!a) return null;
  return applyMat(m, assetLocal(asset, a.x, a.y));
}
