import { adjust, hsl, mix } from './color';
import { Rng, rngFor } from './rng';
import type { Genome, GrowthHabit, LeafTemplateId, LidShape, PatternType, PitcherAppearance, PitcherFamily, PitcherOrnaments } from './types';

export const HABITS: GrowthHabit[] = ['upright', 'arching', 'climbing', 'spreading', 'trailing'];
export const FAMILIES: PitcherFamily[] = ['cylindrical', 'bulbous', 'hourglass', 'flared', 'funnel', 'globose', 'trumpet', 'slender', 'saccate'];
export const PATTERNS: PatternType[] = ['none', 'speckled', 'blotched', 'striped', 'flushed', 'tiger', 'veined', 'leopard', 'dipped'];
export const LID_SHAPES: LidShape[] = ['ovate', 'round', 'narrow', 'heart'];
export const LEAF_TEMPLATES: LeafTemplateId[] = ['lanceolate', 'oblong', 'spathulate', 'elliptic'];

const GOLDEN_ANGLE = 2.39996;

/** A fresh natural colour scheme and pattern. */
export function randomAppearance(rng: Rng): PitcherAppearance {
  const scheme = rng.weighted(
    ['green', 'olive', 'rust', 'maroon', 'rose', 'cream', 'black', 'gold', 'peach', 'porcelain', 'lime', 'violet'] as const,
    [3, 2, 3, 2.5, 1.5, 1.2, 1.1, 1.1, 1.2, 0.9, 1.2, 0.8],
  );
  const j = (): number => rng.spread();
  let body: string;
  let secondary: string;
  let rim: string;
  switch (scheme) {
    case 'green':
      body = hsl(82 + j() * 10, 0.36, 0.5);
      secondary = hsl(8 + j() * 10, 0.46, 0.36);
      rim = hsl(48 + j() * 14, 0.5, 0.5);
      break;
    case 'olive':
      body = hsl(62 + j() * 8, 0.4, 0.52);
      secondary = hsl(18 + j() * 8, 0.5, 0.38);
      rim = hsl(24 + j() * 10, 0.55, 0.42);
      break;
    case 'rust':
      body = hsl(22 + j() * 8, 0.46, 0.46);
      secondary = hsl(4 + j() * 8, 0.5, 0.28);
      rim = hsl(36 + j() * 10, 0.55, 0.48);
      break;
    case 'maroon':
      body = hsl(356 + j() * 8, 0.38, 0.34);
      secondary = hsl(340 + j() * 10, 0.4, 0.2);
      rim = hsl(10 + j() * 12, 0.5, 0.4);
      break;
    case 'rose':
      body = hsl(350 + j() * 8, 0.42, 0.6);
      secondary = hsl(340 + j() * 8, 0.5, 0.36);
      rim = hsl(354 + j() * 8, 0.52, 0.44);
      break;
    case 'black':
      body = hsl(335 + j() * 14, 0.3, 0.19);
      secondary = hsl(350 + j() * 10, 0.45, 0.1);
      rim = hsl(346 + j() * 12, 0.42, 0.26);
      break;
    case 'gold':
      body = hsl(47 + j() * 6, 0.62, 0.56);
      secondary = hsl(18 + j() * 10, 0.6, 0.4);
      rim = hsl(30 + j() * 10, 0.66, 0.46);
      break;
    case 'peach':
      body = hsl(24 + j() * 8, 0.6, 0.66);
      secondary = hsl(356 + j() * 10, 0.55, 0.44);
      rim = hsl(6 + j() * 10, 0.6, 0.5);
      break;
    case 'porcelain':
      body = hsl(50 + j() * 16, 0.26, 0.85);
      secondary = hsl(352 + j() * 10, 0.6, 0.44);
      rim = hsl(354 + j() * 8, 0.62, 0.42);
      break;
    case 'lime':
      body = hsl(72 + j() * 8, 0.56, 0.58);
      secondary = hsl(350 + j() * 12, 0.56, 0.36);
      rim = hsl(352 + j() * 10, 0.6, 0.38);
      break;
    case 'violet':
      body = hsl(312 + j() * 14, 0.28, 0.4);
      secondary = hsl(280 + j() * 14, 0.36, 0.2);
      rim = hsl(330 + j() * 12, 0.44, 0.5);
      break;
    default:
      body = hsl(64 + j() * 10, 0.36, 0.72);
      secondary = hsl(352 + j() * 10, 0.46, 0.42);
      rim = hsl(12 + j() * 10, 0.5, 0.46);
  }
  return {
    body,
    secondary,
    rim,
    lid: mix(body, secondary, 0.25 + rng.next() * 0.2),
    pattern: rng.weighted(PATTERNS, [0.6, 3.2, 2.2, 1.4, 1.6, 1.3, 1.1, 1.2, 1.1]),
    patternDensity: rng.range(0.3, 0.8),
  };
}

/** A fresh set of ornaments; most pitchers carry none or one. `rate` scales how often each appears. */
export function randomOrnaments(rng: Rng, rate = 1): PitcherOrnaments {
  return {
    teeth: rng.chance(0.14 * rate) ? rng.range(0.45, 1) : 0,
    fangs: rng.chance(0.1 * rate) ? rng.range(0.5, 1) : 0,
    hairs: rng.chance(0.22 * rate) ? rng.range(0.35, 1) : 0,
    rimWave: rng.chance(0.25 * rate) ? rng.range(0.3, 1) : 0,
    neck: rng.chance(0.2 * rate) ? rng.range(0.3, 1) : 0,
    lidShape: rng.weighted(LID_SHAPES, [5, 1.6, 1.6, 1.4]),
  };
}

/** Upper pitchers are typically paler and greener than the lowers of the same plant. */
function upperFrom(lower: PitcherAppearance, rng: Rng): PitcherAppearance {
  const green = hsl(76 + rng.spread() * 10, 0.36, 0.58);
  return {
    body: mix(lower.body, green, rng.range(0.45, 0.75)),
    secondary: adjust(lower.secondary, 0, -0.04, 0.05),
    rim: mix(lower.rim, green, 0.25),
    lid: mix(lower.lid, green, 0.5),
    pattern: rng.chance(0.6) ? lower.pattern : rng.pick(['none', 'striped', 'flushed', 'speckled'] as PatternType[]),
    patternDensity: lower.patternDensity * rng.range(0.4, 0.8),
  };
}

export function createGenome(seed: number): Genome {
  const r = rngFor(seed, 'genome');
  const habit = r.weighted(HABITS, [2.2, 2.6, 2.6, 1.6, 1.4]);
  const leafHue = r.range(84, 128);
  const leafColor = hsl(leafHue, r.range(0.24, 0.36), r.range(0.33, 0.41));
  const bronze = r.chance(0.45);
  const leafYoungColor = bronze
    ? hsl(r.range(22, 48), r.range(0.36, 0.48), r.range(0.44, 0.52))
    : hsl(leafHue - r.range(18, 30), r.range(0.38, 0.5), r.range(0.52, 0.6));
  const lowerPitcher = randomAppearance(r);
  const alternate = r.chance(0.35);
  const lowerFamily = r.weighted<PitcherFamily>(['cylindrical', 'bulbous', 'hourglass', 'flared', 'globose', 'saccate', 'slender'], [2, 3, 2.5, 2, 1.3, 1.5, 1]);
  const upperFamily = r.weighted<PitcherFamily>(['funnel', 'cylindrical', 'hourglass', 'trumpet', 'slender'], [5, 1.5, 1.5, 1.6, 1.4]);
  const leafLength = r.range(96, 150);

  const limits = sizeLimitsFor(habit, seed);
  return {
    habit,
    vineLength: limits.vineLength,
    maxVines: limits.maxVines,
    internodeLength: r.range(30, 54),
    internodeVariation: r.range(0.1, 0.28),
    juvenileNodes: r.int(6, 9),
    stemThickness: r.range(2.6, 4.2),
    stemCurvature: r.range(0.14, 0.4),
    stemZigzag: r.range(0.04, 0.17),
    growthLean: r.spread() * 0.22,
    branchingProbability: r.range(0.04, 0.14),
    basalProbability: r.range(0.02, 0.07),
    leafLength,
    leafWidth: r.range(0.25, 0.38),
    leafCurvature: r.range(0.35, 0.95),
    leafAngle: r.range(0.85, 1.25),
    leafTemplate: r.weighted(LEAF_TEMPLATES, [3, 2, 1.6, 2]),
    phyllotaxis: alternate ? Math.PI + r.spread() * 0.25 : GOLDEN_ANGLE + r.spread() * 0.18,
    angularVariation: r.range(0.2, 0.5),
    depthVariation: r.range(0.5, 0.95),
    tendrilLength: r.range(0.5, 0.85),
    tendrilCurvature: r.range(0.3, 0.9),
    tendrilCoil: r.range(0.35, 0.8),
    pitcherSize: leafLength * r.range(0.52, 0.72),
    pitcherGirth: r.range(0.88, 1.16),
    pitcherChance: r.range(0.72, 0.92),
    lowerFamily,
    upperFamily,
    upperTransition: r.int(10, 14),
    leafColor,
    leafYoungColor,
    stemColor: mix(leafColor, hsl(leafHue - 25, 0.3, 0.45), 0.5),
    tendrilColor: mix(leafYoungColor, hsl(leafHue - 20, 0.4, 0.55), 0.5),
    lowerPitcher,
    upperPitcher: upperFrom(lowerPitcher, r),
    ornaments: randomOrnaments(rngFor(seed, 'ornaments')),
    mutation: mutationFor(seed),
  };
}

/** Most plants are fairly true to type; about one in eight is a sport-prone plant. */
export function mutationFor(seed: number): number {
  const r = rngFor(seed, 'mutation');
  return Math.round((r.chance(0.12) ? r.range(0.35, 0.7) : r.range(0, 0.16)) * 100) / 100;
}

/** Size limits by habit: how long the main vine gets and how many vines the plant carries. */
export function sizeLimitsFor(habit: GrowthHabit, seed: number): { vineLength: number; maxVines: number } {
  const r = rngFor(seed, 'limits');
  const base: Record<GrowthHabit, [number, number, number, number]> = {
    upright: [26, 34, 4, 6],
    arching: [30, 40, 4, 6],
    climbing: [38, 50, 4, 6],
    spreading: [22, 30, 6, 8],
    trailing: [30, 42, 5, 7],
  };
  const [a, b, c, d] = base[habit];
  return { vineLength: r.int(a, b), maxVines: r.int(c, d) };
}

/** Genome fields the UI exposes as sliders. All of them only affect FUTURE growth. */
export interface GenomeControl {
  key: keyof Genome;
  label: string;
  min: number;
  max: number;
  step: number;
}

export const GENOME_CONTROLS: GenomeControl[] = [
  { key: 'internodeLength', label: 'Internode length', min: 14, max: 80, step: 1 },
  { key: 'stemCurvature', label: 'Vine curvature', min: 0, max: 0.6, step: 0.01 },
  { key: 'stemZigzag', label: 'Stem zig-zag', min: 0, max: 0.3, step: 0.01 },
  { key: 'leafLength', label: 'Leaf size', min: 60, max: 190, step: 1 },
  { key: 'leafWidth', label: 'Leaf width', min: 0.14, max: 0.42, step: 0.01 },
  { key: 'angularVariation', label: 'Leaf angle variation', min: 0, max: 0.9, step: 0.01 },
  { key: 'leafCurvature', label: 'Leaf droop', min: 0, max: 1.4, step: 0.01 },
  { key: 'tendrilLength', label: 'Tendril length', min: 0.3, max: 1.3, step: 0.01 },
  { key: 'pitcherSize', label: 'Pitcher size', min: 30, max: 120, step: 1 },
  { key: 'pitcherGirth', label: 'Pitcher girth', min: 0.7, max: 1.4, step: 0.01 },
  { key: 'pitcherChance', label: 'Pitcher frequency', min: 0, max: 1, step: 0.01 },
  { key: 'mutation', label: 'Mutation (pitcher variety)', min: 0, max: 1, step: 0.01 },
  { key: 'branchingProbability', label: 'Branching frequency', min: 0, max: 0.4, step: 0.01 },
  { key: 'basalProbability', label: 'Basal shoot frequency', min: 0, max: 0.25, step: 0.01 },
  { key: 'vineLength', label: 'Vine length (new vines)', min: 8, max: 90, step: 1 },
  { key: 'maxVines', label: 'Vine limit', min: 1, max: 14, step: 1 },
  { key: 'depthVariation', label: 'Depth variation', min: 0, max: 1, step: 0.01 },
];
