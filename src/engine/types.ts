/**
 * Plant data model. Everything in here is plain JSON-serialisable data.
 *
 * Coordinate system: world units, x to the right, y DOWN (so gravity is +y and
 * the plant grows toward negative y). The soil surface in the centre of the pot
 * is the world origin. Angles are radians, measured from +x toward +y.
 * Depth (z) runs from -1 (far background) to +1 (nearest the viewer).
 */

export const DATA_FORMAT_VERSION = 4;
export const GROWTH_ALGORITHM_VERSION = '0.14.0';

/**
 * Game time: how many plastochrons pass in one day. A plant forms about 0.75 pitchers per plastochron while
 * young and about 0.4 once mature (measured over eight seeds to clock 240), so 1.5 gives roughly one pitcher a day.
 */
export const PLASTOCHRONS_PER_DAY = 1.5;

/** Height of the pedestal a pot stands on by default (world units below the pot's base). */
export const PEDESTAL_HEIGHT = 450;

export interface Vec {
  x: number;
  y: number;
}

export type GrowthHabit = 'upright' | 'arching' | 'climbing' | 'spreading' | 'trailing';
export type PitcherFamily = 'cylindrical' | 'bulbous' | 'hourglass' | 'flared' | 'funnel' | 'globose' | 'trumpet' | 'slender' | 'saccate';
export type PitcherMorph = 'lower' | 'upper';
export type PatternType = 'none' | 'speckled' | 'blotched' | 'striped' | 'flushed' | 'tiger' | 'veined' | 'leopard' | 'dipped';
export type LidShape = 'ovate' | 'round' | 'narrow' | 'heart';

/** Ornaments a pitcher can carry on top of its family shape. All amounts are 0..1 (0 = absent). */
export interface PitcherOrnaments {
  /** Spikes along the outer edge of the peristome. */
  teeth: number;
  /** A pair of fangs hanging under the lid. */
  fangs: number;
  /** Bristles along the silhouette. */
  hairs: number;
  /** Ruffling of the peristome edge. */
  rimWave: number;
  /** Extra height of the neck that carries the lid. */
  neck: number;
  lidShape: LidShape;
}
export type LeafTemplateId = 'lanceolate' | 'oblong' | 'spathulate' | 'elliptic';

export type PlantStage = 'seedling' | 'rosette' | 'climbing' | 'mature';
export type LeafStage = 'emerging' | 'unfurling' | 'expanding' | 'mature';
export type PitcherStage =
  | 'tendril'
  | 'bud'
  | 'inflating'
  | 'inflated'
  | 'opening'
  | 'mature'
  | 'senescent';

export interface PitcherAppearance {
  body: string;
  secondary: string;
  rim: string;
  lid: string;
  pattern: PatternType;
  patternDensity: number; // 0..1
}

export interface Genome {
  habit: GrowthHabit;
  /** Mature (climbing) internode length in world units. */
  internodeLength: number;
  /** Relative variation of internode length (0..0.5). */
  internodeVariation: number;
  /** Number of compact rosette nodes before the stem starts elongating. */
  juvenileNodes: number;
  /** Mature stem radius in world units. */
  stemThickness: number;
  /** Amplitude of correlated heading wander (radians per node). */
  stemCurvature: number;
  /** How strongly the stem kinks away from each leaf at its node (radians). */
  stemZigzag: number;
  /** Constant lean of the growth direction (radians, + = to the right). */
  growthLean: number;
  /** Probability per growth event of starting a lateral branch. */
  branchingProbability: number;
  /** Probability per growth event of starting a basal shoot. */
  basalProbability: number;
  /** Nodes the main vine grows before it stops for good (side shoots are shorter). */
  vineLength: number;
  /** Most vines the plant carries at once; pruning frees a slot. */
  maxVines: number;
  leafLength: number;
  /** Leaf width as a fraction of its length. */
  leafWidth: number;
  /** Total droop of the midrib (radians). */
  leafCurvature: number;
  /** Divergence angle between stem and leaf (radians). */
  leafAngle: number;
  leafTemplate: LeafTemplateId;
  /** Angular step around the stem between successive leaves (radians). */
  phyllotaxis: number;
  /** Random angular variation of leaf placement (radians). */
  angularVariation: number;
  /** How strongly organs are spread in depth (0..1). */
  depthVariation: number;
  /** Tendril length as a fraction of leaf length. */
  tendrilLength: number;
  tendrilCurvature: number;
  /** Probability that an upper-pitcher tendril carries a coil. */
  tendrilCoil: number;
  /** Mature pitcher height in world units. */
  pitcherSize: number;
  /** Width multiplier of the pitcher profile (proportions). */
  pitcherGirth: number;
  /** Probability that a leaf attempts to carry a pitcher. */
  pitcherChance: number;
  lowerFamily: PitcherFamily;
  upperFamily: PitcherFamily;
  /** Node index (ontogenetic) at which upper pitchers start. */
  upperTransition: number;
  leafColor: string;
  leafYoungColor: string;
  stemColor: string;
  tendrilColor: string;
  lowerPitcher: PitcherAppearance;
  upperPitcher: PitcherAppearance;
  /** Ornaments typical of this plant's pitchers. */
  ornaments: PitcherOrnaments;
  /** 0..1: how readily individual pitchers depart from the plant's own type (shape, colour, pattern, ornaments). */
  mutation: number;
}

export interface Vine {
  id: string;
  kind: 'main' | 'lateral' | 'basal';
  parentVineId: string | null;
  parentNodeId: string | null;
  nodeIds: string[];
  /** Start of the vine (soil for main/basal, the parent node for laterals). */
  origin: Vec;
  /** Initial heading at the origin. */
  heading0: number;
  depth: number;
  /** Correlated-noise state for heading wander (persisted so growth is resumable). */
  wander: number;
  /** Phase of the phyllotactic spiral. */
  phase: number;
  /** Added to the node index to get the ontogenetic age (laterals start older). */
  ontogenyOffset: number;
  thicknessScale: number;
  /** Preferred side (-1 / +1) used by spreading / trailing / arching habits. */
  side: number;
  active: boolean;
  bornAt: number;
  /** Length (in nodes) at which this vine stops growing. Fixed at birth. */
  maxNodes: number;
  /** True once the player has cut this vine; a cut vine never regrows from its end. */
  pruned?: boolean;
}

export interface GrowthNode {
  id: string;
  vineId: string;
  index: number;
  ontogeny: number;
  pos: Vec;
  /** Stem tangent angle at this node. */
  heading: number;
  /** Bézier handle lengths of the stem segment arriving at this node. */
  handleIn: number;
  handleOut: number;
  depth: number;
  bornAt: number;
  leafId: string | null;
  branchVineId: string | null;
}

export interface Leaf {
  id: string;
  nodeId: string;
  vineId: string;
  assetId: string;
  /** Stem attachment point (world). */
  base: Vec;
  /** Mature world rotation of the leaf base direction. */
  angle: number;
  /** Stem heading when the leaf emerged (used for unfurling). */
  emergeAngle: number;
  /** True (unforeshortened) mature length and width. */
  length: number;
  width: number;
  /** Apparent length multiplier due to pointing toward / away from the viewer. */
  lengthFactor: number;
  /** Signed total midrib bend (radians). */
  bend: number;
  wave: number;
  /** Apparent width multipliers of the two lamina halves (perspective). */
  faceNear: number;
  faceFar: number;
  /** Which side of the midrib the "near" half is on (+1 / -1). */
  flip: number;
  /** Azimuth around the stem (radians) from the phyllotactic spiral. */
  azimuth: number;
  depth: number;
  hueShift: number;
  lightShift: number;
  bornAt: number;
  /** Plastochrons this leaf lives before it starts to die back. Fixed at birth. */
  lifespan: number;
  growth: number;
  stage: LeafStage;
  tendrilId: string | null;
}

export interface TendrilCoil {
  t: number;
  radius: number;
  turns: number;
}

export interface Tendril {
  id: string;
  leafId: string;
  pitcherId: string | null;
  depth: number;
  /** Mature end point relative to the mature leaf tip (world orientation). */
  restOffset: Vec;
  /** Bézier handle lengths as a fraction of the chord. */
  h0: number;
  h1: number;
  sag: number;
  coil: TendrilCoil | null;
  /** Direction (angle) the free end points in when there is no pitcher. */
  freeEndAngle: number;
  widthBase: number;
  widthEnd: number;
  bornAt: number;
  extension: number;
  /** Point on a support rail that this (pitcherless) tendril has coiled round, if any. */
  grip?: Vec;
}

export interface PitcherShapeParams {
  family: PitcherFamily;
  morph: PitcherMorph;
  widthScale: number;
  bellyShift: number;
  mouthTilt: number;
  mouthOpen: number;
  hookAngle: number;
  hookLength: number;
  rimWidth: number;
  lidSize: number;
  lidOpenAngle: number;
  wingWidth: number;
  teeth: number;
  fangs: number;
  hairs: number;
  rimWave: number;
  neck: number;
  lidShape: LidShape;
}

export interface Pitcher {
  id: string;
  tendrilId: string;
  leafId: string;
  assetId: string;
  morph: PitcherMorph;
  /** Mature world position of the tendril attachment anchor. */
  attach: Vec;
  /** Residual tilt from vertical (radians). Independent of leaf rotation. */
  tilt: number;
  /** Mature height in world units. */
  size: number;
  /** +1 / -1 horizontal mirroring. */
  facing: number;
  depth: number;
  shape: PitcherShapeParams;
  /** Genome-derived colours, kept so customisation can be reverted. */
  natural: PitcherAppearance;
  appearance: PitcherAppearance;
  theme: string | null;
  bornAt: number;
  /** Plastochrons this pitcher lives before it starts to brown. Fixed at birth. */
  lifespan: number;
  /** Set by the player: a kept pitcher (and the leaf that carries it) never ages. */
  kept?: boolean;
  dev: number;
  stage: PitcherStage;
}

export type GrowthEventType = 'extend' | 'branch' | 'basal' | 'develop' | 'prune' | 'support' | 'shed' | 'flower';

export interface GrowthEvent {
  index: number;
  type: GrowthEventType;
  clock: number;
  vineId?: string;
  nodeId?: string;
  candidates?: number;
  chosen?: number;
  score?: number;
  pitcher?: 'placed' | 'adjusted' | 'deferred' | 'none';
  dt?: number;
  /** Prune events: how many nodes the cut vine kept and what was destroyed. */
  kept?: number;
  removed?: { vines: number; leaves: number; pitchers: number };
  /** Support events: what changed. */
  note?: string;
}

export interface SceneConfig {
  potWidth: number;
  potHeight: number;
  /** y of the surface the pot stands on. */
  groundY: number;
  /** Supports the player has placed. Only future growth responds to them. */
  supports: Support[];
  /** Where the light comes from, in degrees from vertical (negative = from the left). New growth leans toward it. Absent = the default light. */
  light?: number;
}

/** The one support there is: the wrought-iron stand the pot sits in (see engine/supports). */
export type SupportKind = 'shelf';

export interface Support {
  id: string;
  kind: SupportKind;
  /** Centre x on the soil line. */
  x: number;
  /** How far the stand rises above the soil line, to the top of its arch. */
  height: number;
  /** Distance between its two uprights. */
  width: number;
}

export interface Plant {
  formatVersion: number;
  algorithmVersion: string;
  id: string;
  seed: number;
  genome: Genome;
  /** Developmental clock. One unit = one plastochron (time between nodes). */
  clock: number;
  stage: PlantStage;
  scene: SceneConfig;
  vineOrder: string[];
  vines: Record<string, Vine>;
  nodes: Record<string, GrowthNode>;
  leaves: Record<string, Leaf>;
  tendrils: Record<string, Tendril>;
  pitchers: Record<string, Pitcher>;
  /** Flower spikes, keyed by id. */
  flowers: Record<string, Flower>;
  history: GrowthEvent[];
  eventCounter: number;
  /** Number of growth events so far. Seeds the random streams, so bookkeeping entries in the log cannot change how the plant grows. */
  growthCounter: number;
  /** When true, leaves and pitchers age, die and are shed, and bare side shoots die back. */
  ageing: boolean;
  /** Next vine id number (ids are never reused, even after pruning). */
  vineCounter: number;
  /** New shoots the plant owes after pruning, and the cut vine they should prefer to sprout from. */
  pendingShoots: number;
  regrowVineId: string | null;
  /** Clock value at which the next time-driven growth event is due. */
  nextGrowthAt: number;
}

/**
 * A flower spike (raceme). It rises from a node near a vine's tip, lengthens,
 * opens its flowers from the bottom up, then browns and is shed.
 */
export interface Flower {
  id: string;
  nodeId: string;
  vineId: string;
  /** World angle the spike leaves the stem at; it curves upward from there. */
  angle: number;
  /** Full length of the spike. */
  length: number;
  /** Signed sideways curve (fraction of length). */
  curve: number;
  /** Number of flowers on the upper part. */
  count: number;
  /** Male spikes carry yellow anther heads, female ones green ovaries. */
  sex: 'male' | 'female';
  color: string;
  depth: number;
  bornAt: number;
  lifespan: number;
}

/* ------------------------------------------------------------------ assets */

export type AssetType = 'leaf' | 'pitcher' | 'pot';

export interface AssetAnchor {
  /** Position in normalised asset space (0..1 across the bounding box). */
  x: number;
  y: number;
  /** Optional outward direction of the anchor in asset space (radians). */
  angle?: number;
}

export interface CollisionCircle {
  /** Normalised asset space; r is a fraction of the bounding-box height. */
  x: number;
  y: number;
  r: number;
}

export type AssetSource =
  | { kind: 'procedural'; generator: string }
  | { kind: 'image'; href: string };

export interface AssetDefinition {
  id: string;
  type: AssetType;
  label: string;
  source: AssetSource;
  /** Native size of the artwork in its own units. */
  nativeWidth: number;
  nativeHeight: number;
  /** Bounding box of the artwork in asset-local units. */
  bbox: { x: number; y: number; w: number; h: number };
  /** Normalised position of the local origin (the primary attachment). */
  origin: { x: number; y: number };
  anchors: Record<string, AssetAnchor>;
  collision: CollisionCircle[];
  /** Named regions that customisation colours apply to. */
  customizationMasks?: string[];
  supportedTransforms: Array<'translate' | 'rotate' | 'scale' | 'mirror' | 'bend'>;
  developmentalStage: 'any' | PitcherStage | LeafStage;
}

/* ------------------------------------------------------------------ solver */

export interface SolverConfig {
  candidateCount: number;
  /** Fraction of leaf overlap tolerated before it is penalised. */
  leafOverlapTolerance: number;
  /** Maximum pitcher overlap for a candidate to count as valid. */
  pitcherOverlapTolerance: number;
  visibilityPriority: number;
  curvaturePenalty: number;
  directionPreference: number;
  depthSeparation: number;
  crowdingPenalty: number;
  leafOverlapPenalty: number;
  pitcherOverlapPenalty: number;
}

export const DEFAULT_SOLVER: SolverConfig = {
  candidateCount: 48,
  leafOverlapTolerance: 0.25,
  pitcherOverlapTolerance: 0.035,
  visibilityPriority: 1,
  curvaturePenalty: 1,
  directionPreference: 1,
  depthSeparation: 1,
  crowdingPenalty: 1,
  leafOverlapPenalty: 1,
  pitcherOverlapPenalty: 1,
};

/** Timing constants, in plastochrons. */
/** Plastochrons an internode takes to elongate to its stored length. */
export const STEM_DURATION = 1;
export const LEAF_DURATION = 2.6;
export const PITCHER_DELAY = 1.1;
export const PITCHER_DURATION = 5.5;
/** Mean plastochrons a pitcher lives after it forms, and how long it takes to brown, wither and drop. */
export const PITCHER_LIFESPAN = 92;
export const PITCHER_FADE = 12;
/** Mean plastochrons a leaf lives, and how long it takes to yellow, curl and drop. */
export const LEAF_LIFESPAN = 128;
export const LEAF_FADE = 10;
