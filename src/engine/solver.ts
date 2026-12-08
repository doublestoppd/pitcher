import { adjust, mix } from './color';
import { FAMILIES, PATTERNS, randomAppearance, randomOrnaments } from './genome';
import { add, angleDiff, clamp, fromAngle, lerp, lerpAngle, smoothstep, wrapAngle } from './geometry';
import { matureLeaf } from './leafShape';
import { PITCHER_FAMILIES } from './pitcherShape';
import { stemRadius, vineTip } from './pose';
import type { StemSegment } from './pose';
import { Rng, rngFor } from './rng';
import { getIndex, invalidateIndex, leafCircles, pitcherCircles, stemCircles, tendrilCircles } from './spatial';
import type { Circle, SpatialIndex } from './spatial';
import { nearestSupport } from './supports';
import { LEAF_LIFESPAN, PITCHER_DELAY, PITCHER_LIFESPAN } from './types';
import type { GrowthNode, Leaf, Pitcher, PitcherAppearance, PitcherShapeParams, Plant, SolverConfig, Tendril, Vec, Vine } from './types';

/**
 * Candidate generation and composition scoring.
 *
 * For every new node the solver proposes N deterministic arrangements of
 * (stem segment, leaf, tendril, pitcher), measures each against the existing
 * plant through the spatial index, and keeps the best valid one. Existing
 * organs are never moved. If no arrangement can hold a pitcher cleanly, the
 * pitcher is adjusted (smaller, nearer the viewer, different tendril) and, as a
 * last resort, deferred: the leaf keeps a bare tendril.
 */

export interface ScoreTerms {
  pitcherOverlap: number;
  occluded: number;
  covering: number;
  leafOverlap: number;
  tangle: number;
  ground: number;
  pot: number;
  tendril: number;
  curvature: number;
  crowding: number;
  genome: number;
  direction: number;
  space: number;
  balance: number;
}

export interface CandidateDebug {
  index: number;
  score: number;
  valid: boolean;
  chosen: boolean;
  terms: ScoreTerms;
  nodePos: Vec;
  leafMid: Vec[];
  pitcherCircles: Array<{ x: number; y: number; r: number }>;
}

export interface SolveDebug {
  eventIndex: number;
  vineId: string;
  from: Vec;
  candidates: CandidateDebug[];
  chosen: number;
  outcome: 'placed' | 'adjusted' | 'deferred' | 'none';
  ms: number;
}

export interface Arrangement {
  node: GrowthNode;
  leaf: Leaf;
  tendril: Tendril | null;
  pitcher: Pitcher | null;
  circles: Circle[];
  score: number;
  wander: number;
  debug: SolveDebug;
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/* ---------------------------------------------------------------- habits */

const UP = -Math.PI / 2;
/** How far away a growing tip notices a support and starts to lean toward it. */
const SEEK_REACH = 240;
/** Nodes either side of the lower-to-upper change that bear intermediate pitchers. */
const TRANSITION_SPAN = 2;
/** Light direction used when the scene does not say (matches the renderer's default). */
export const DEFAULT_LIGHT = -33;
export const lightAngleOf = (scene: Plant['scene']): number => scene.light ?? DEFAULT_LIGHT;

/**
 * What a growth habit means mechanically. `support` is how many nodes of stem
 * hold themselves up before the vine's own weight starts to bend it over;
 * `sag` is how far (radians) it eventually leans from its preferred heading.
 */
export interface HabitTraits {
  internode: number;
  support: number;
  sag: number;
  basal: number;
  branch: number;
  /** Earliest main-vine length (beyond the rosette) at which basal shoots may start. */
  basalFrom: number;
}

export const HABIT_TRAITS: Record<Plant['genome']['habit'], HabitTraits> = {
  upright: { internode: 0.78, support: 15, sag: 1.2, basal: 0.8, branch: 1, basalFrom: 5 },
  arching: { internode: 1.0, support: 99, sag: 0, basal: 1, branch: 1.2, basalFrom: 5 },
  climbing: { internode: 1.22, support: 8, sag: 1.75, basal: 0.7, branch: 0.9, basalFrom: 6 },
  spreading: { internode: 0.92, support: 6, sag: 0.85, basal: 2.8, branch: 1.3, basalFrom: 1 },
  trailing: { internode: 1.05, support: 99, sag: 0, basal: 1.2, branch: 1.1, basalFrom: 4 },
};

/** Heading the vine would like to take at this point, given the plant's growth habit. */
/** Nodes at the end of a vine that are out of reach of every support (0 if the tip is supported). */
function freeRun(plant: Plant, vine: Vine): number {
  let n = 0;
  for (let i = vine.nodeIds.length - 1; i >= 0 && n < 80; i--) {
    if (nearestSupport(plant.scene, plant.nodes[vine.nodeIds[i]].pos)) break;
    n++;
  }
  return n;
}

export function targetHeading(plant: Plant, vine: Vine, pos: Vec, ontogeny: number, heading: number = UP): number {
  const g = plant.genome;
  const e = Math.max(0, ontogeny - g.juvenileNodes);
  const side = vine.side;
  // stems lean a little toward the light
  let target = UP + g.growthLean + 0.1 * Math.sin((lightAngleOf(plant.scene) * Math.PI) / 180);
  switch (g.habit) {
    case 'upright':
      target += side * 0.06;
      break;
    case 'arching':
      target += side * smoothstep(3, 18, e) * 2.05;
      break;
    case 'climbing':
      break;
    case 'spreading':
      target += side * (0.55 + 0.4 * smoothstep(0, 10, e));
      break;
    case 'trailing':
      target += side * smoothstep(0, 10, e) * 2.85;
      break;
  }
  if (vine.kind !== 'main' && g.habit !== 'trailing' && g.habit !== 'arching') target += side * 0.28;
  const hit = e > 0 && plant.scene.supports.length ? nearestSupport(plant.scene, pos) : null;
  let supported = false;
  let seeking = 0;
  if (hit) {
    // follow the rail in whichever direction suits the way the vine is already going (with a bias upward)
    const pref = { x: Math.cos(heading) * 0.6, y: Math.sin(heading) * 0.6 - 0.5 };
    const fwd = hit.tangent.x * pref.x + hit.tangent.y * pref.y >= 0;
    const tx = fwd ? hit.tangent.x : -hit.tangent.x;
    const ty = fwd ? hit.tangent.y : -hit.tangent.y;
    const room = fwd ? hit.ahead : hit.behind;
    if (room > 24) {
      // aim at a point a little further along the rail: pulls the vine in, then keeps it alongside
      const look = Math.min(room, 55);
      target = Math.atan2(hit.point.y + ty * look - pos.y, hit.point.x + tx * look - pos.x);
      supported = true;
    }
  }
  if (!supported && e > 0 && plant.scene.supports.length) {
    // A tip out of reach of a support but within sight of one sweeps toward it (climbers most of all).
    const far = nearestSupport(plant.scene, pos, SEEK_REACH);
    if (far && far.point.y < -20) {
      const up = far.tangent.y <= 0 ? 1 : -1;
      const aim = Math.atan2(far.point.y + far.tangent.y * up * 40 - pos.y, far.point.x + far.tangent.x * up * 40 - pos.x);
      const pull = smoothstep(SEEK_REACH, 85, far.dist) * (g.habit === 'climbing' ? 0.7 : 0.35);
      target = wrapAngle(target + angleDiff(aim, target) * pull);
      seeking = pull;
    }
  }
  if (!supported) {
    // an unsupported vine bends over under its own weight once it outgrows its stiffness
    const traits = HABIT_TRAITS[g.habit];
    const own = vine.kind === 'main' ? e : vine.nodeIds.length;
    const free = plant.scene.supports.length ? Math.min(own, freeRun(plant, vine)) : own;
    const stiff = traits.support * Math.sqrt(vine.thicknessScale);
    target += side * smoothstep(stiff, stiff + 16, free) * traits.sag * (1 - seeking);
  }
  // keep clear of the ground: level out instead of diving into it
  const clearance = plant.scene.groundY - pos.y;
  if (clearance < 90 && Math.sin(target) > 0) {
    const flat = Math.cos(target) >= 0 ? -0.12 : Math.PI + 0.12;
    target = wrapAngle(target + angleDiff(flat, target) * smoothstep(90, 30, clearance));
  }
  return wrapAngle(target);
}

/* -------------------------------------------------- per-organ identities */

interface PitcherIdentity {
  morph: 'lower' | 'upper';
  assetId: string;
  shape: PitcherShapeParams;
  appearance: PitcherAppearance;
  size: number;
  coil: boolean;
}

/** Properties that belong to the pitcher itself, drawn from its own id-keyed stream. */
function pitcherIdentity(plant: Plant, pitcherId: string, ontogeny: number): PitcherIdentity {
  const g = plant.genome;
  const r = rngFor(plant.seed, pitcherId, 'identity');
  // Mutation has its own stream, so a plant with mutation 0 is exactly the plant it always was.
  const mu = clamp(g.mutation ?? 0);
  const m = rngFor(plant.seed, pitcherId, 'mutation');
  const hit = (weight = 1): boolean => mu > 0 && m.chance(mu * weight);
  // Around the change from lower to upper pitchers a few intermediates appear, mixing both forms.
  const zone = ontogeny - g.upperTransition;
  const mixing = zone >= -TRANSITION_SPAN && zone < TRANSITION_SPAN;
  const x = rngFor(plant.seed, pitcherId, 'transition');
  const upperness = mixing ? clamp((zone + TRANSITION_SPAN + 0.5) / (TRANSITION_SPAN * 2)) : zone >= 0 ? 1 : 0;
  const morph = (mixing ? x.chance(upperness) : zone >= 0) ? 'upper' : 'lower';
  let family = (mixing ? x.chance(upperness) : morph === 'upper') ? g.upperFamily : g.lowerFamily;
  if (hit(0.85)) family = m.pick(FAMILIES);
  const fam = PITCHER_FAMILIES[family];
  let base = morph === 'lower' ? g.lowerPitcher : g.upperPitcher;
  if (mixing) {
    const lo = g.lowerPitcher;
    const up = g.upperPitcher;
    base = {
      body: mix(lo.body, up.body, upperness),
      secondary: mix(lo.secondary, up.secondary, upperness),
      rim: mix(lo.rim, up.rim, upperness),
      lid: mix(lo.lid, up.lid, upperness),
      pattern: base.pattern,
      patternDensity: lerp(lo.patternDensity, up.patternDensity, upperness),
    };
  }
  if (hit()) {
    // a sport: anything from a tinted version of the plant's own colours to an unrelated scheme
    const other = randomAppearance(m);
    const t = clamp(m.range(0.25, 0.7) + mu * 0.5);
    base = {
      body: mix(base.body, other.body, t),
      secondary: mix(base.secondary, other.secondary, t),
      rim: mix(base.rim, other.rim, t),
      lid: mix(base.lid, other.lid, t),
      pattern: base.pattern,
      patternDensity: base.patternDensity,
    };
  }
  if (hit()) base = { ...base, pattern: m.pick(PATTERNS), patternDensity: m.range(0.25, 0.95) };
  const orn = { ...g.ornaments };
  if (hit(0.7)) {
    const o = randomOrnaments(m, 1.6 + mu * 2);
    if (m.chance(0.5)) orn.teeth = o.teeth;
    if (m.chance(0.5)) orn.fangs = o.fangs;
    if (m.chance(0.5)) orn.hairs = o.hairs;
    if (m.chance(0.5)) orn.rimWave = o.rimWave;
    if (m.chance(0.5)) orn.neck = o.neck;
    orn.lidShape = o.lidShape;
  }
  // proportions drift further from type as mutation rises
  const wild = 1 + mu * 3.2;
  const shape: PitcherShapeParams = {
    family,
    morph,
    widthScale: g.pitcherGirth * clamp(1 + 0.09 * wild * r.spread(), 0.62, 1.5),
    bellyShift: clamp(0.05 * wild * r.spread(), -0.16, 0.16),
    mouthTilt: fam.mouthTilt * (1 + 0.2 * r.spread()),
    mouthOpen: fam.mouthOpen * (1 + 0.12 * r.spread()),
    hookAngle: (mixing ? lerp(1.3, 1.55, upperness) : morph === 'lower' ? 1.3 : 1.55) + r.next() * 0.45,
    hookLength: fam.hookLength * (1 + 0.15 * r.spread()),
    rimWidth: fam.rimWidth * clamp(1 + 0.22 * r.spread() + (hit(0.6) ? m.range(-0.3, 1.1) : 0), 0.5, 2.4),
    lidSize: fam.lidSize * clamp(1 + 0.08 * wild * r.spread(), 0.6, 1.35),
    lidOpenAngle: r.range(0.6, 1.0),
    // wings shrink through the transition; an intermediate upper pitcher may keep a trace of them
    wingWidth: (morph === 'lower' ? r.range(0.022, 0.042) * (hit(0.5) ? m.range(0.3, 2) : 1) : mixing ? 0.03 : 0) * (mixing ? 1 - upperness * 0.8 : 1),
    teeth: orn.teeth,
    fangs: orn.fangs,
    hairs: orn.hairs,
    rimWave: Math.max(orn.rimWave, family === 'flared' ? 0.5 : 0),
    neck: orn.neck,
    lidShape: orn.lidShape,
  };
  const appearance: PitcherAppearance = {
    body: adjust(base.body, r.spread() * 6, r.spread() * 0.04, r.spread() * 0.045),
    secondary: adjust(base.secondary, r.spread() * 6, r.spread() * 0.04, r.spread() * 0.04),
    rim: adjust(base.rim, r.spread() * 6, r.spread() * 0.04, r.spread() * 0.04),
    lid: adjust(base.lid, r.spread() * 6, r.spread() * 0.04, r.spread() * 0.04),
    pattern: base.pattern,
    patternDensity: clamp(base.patternDensity + r.spread() * 0.15, 0.05, 1),
  };
  const size =
    g.pitcherSize *
    fam.stature *
    lerp(0.42, 1, smoothstep(1, g.juvenileNodes + 4, ontogeny)) *
    (1 + 0.1 * r.spread()) *
    (hit(0.8) ? m.range(0.68, 1.3) : 1);
  return { morph, assetId: `pitcher:${family}:${morph}`, shape, appearance, size, coil: morph === 'upper' && r.chance(g.tendrilCoil) };
}

/* -------------------------------------------------------- construction */

interface Ctx {
  plant: Plant;
  vine: Vine;
  solver: SolverConfig;
  index: SpatialIndex;
  eventIndex: number;
  nodeIndex: number;
  ontogeny: number;
  nodeId: string;
  tip: { pos: Vec; heading: number };
  target: number;
  wander: number;
  wantsPitcher: boolean;
  identity: PitcherIdentity | null;
  centroidX: number;
}

interface Built {
  node: GrowthNode;
  seg: StemSegment;
  leaf: Leaf;
  /** Mean squared normalised deviation from the genome's nominal values. */
  deviation: number;
  turn: number;
}

function buildNodeAndLeaf(ctx: Ctx, r: Rng, nominal: boolean): Built {
  const { plant, vine } = ctx;
  const g = plant.genome;
  const o = ctx.ontogeny;
  const sp = (): number => (nominal ? 0 : r.spread());
  const maturity = smoothstep(g.juvenileNodes - 1.5, g.juvenileNodes + 4, o);

  // --- leaf position around the stem (needed first: the stem kinks away from its leaf)
  const dPsi = sp();
  const psi = vine.phase + o * g.phyllotaxis + dPsi * g.angularVariation;
  const lateral = Math.abs(Math.cos(psi));
  const side = Math.cos(psi) >= 0 ? 1 : -1;
  const toward = Math.sin(psi);

  // --- stem segment
  const dTurn = sp();
  const dLen = sp();
  const baseTurn = clamp(angleDiff(ctx.target, ctx.tip.heading) * 0.34, -0.42, 0.42) + ctx.wander;
  const turn = (baseTurn + dTurn * (0.16 + g.stemCurvature * 0.5)) * lerp(0.5, 1, maturity);
  const zig = -side * g.stemZigzag * lateral * maturity;
  const heading = wrapAngle(ctx.tip.heading + turn + zig);
  const nominalLen =
    lerp(4.2 + g.internodeLength * 0.04, g.internodeLength * HABIT_TRAITS[g.habit].internode, maturity) * vine.thicknessScale ** 0.3;
  const length = nominalLen * clamp(1 + dLen * (g.internodeVariation + 0.12), 0.55, 1.6);
  // advance along the average of the two tangents so the Bézier stays gentle
  const midHeading = ctx.tip.heading + (turn + zig) * 0.5;
  const pos = add(ctx.tip.pos, fromAngle(midHeading, length));
  const node: GrowthNode = {
    id: ctx.nodeId,
    vineId: vine.id,
    index: ctx.nodeIndex,
    ontogeny: o,
    pos,
    heading,
    handleIn: length * 0.36,
    handleOut: length * 0.36,
    depth: vine.depth,
    bornAt: plant.clock,
    leafId: `${ctx.nodeId}.leaf`,
    branchVineId: null,
  };
  const seg: StemSegment = {
    node,
    p0: ctx.tip.pos,
    c1: add(ctx.tip.pos, fromAngle(ctx.tip.heading, node.handleOut)),
    c2: add(pos, fromAngle(heading, -node.handleIn)),
    p3: pos,
    heading,
    ext: 1,
  };

  // --- leaf
  const dDiv = sp();
  const dBend = sp();
  const dSize = sp();
  const dDepth = sp();
  // rosette leaves spread wider than those on a climbing stem
  const divergence = clamp(g.leafAngle * (0.5 + 0.5 * lateral) * (1 + 0.22 * dDiv) * lerp(1.2, 1, maturity), 0.5, 1.8);
  let angle = wrapAngle(heading + side * divergence);
  // leaves turn toward the light: those on the lit side reach for it, those on the far side lift round to it
  const lightFrom = (lightAngleOf(plant.scene) * Math.PI) / 180 - Math.PI / 2;
  angle = wrapAngle(angle + 0.17 * Math.sin(angleDiff(lightFrom, angle)) * lerp(0.5, 1, maturity));
  // Leaves pointing at the viewer are seen end-on: short, broad and hanging.
  // Leaves pointing away are seen from behind, lying closer to the stem.
  const endOn = 1 - lateral;
  if (toward > 0) angle = lerpAngle(angle, Math.PI / 2, 0.5 * endOn * toward * lerp(0.3, 1, maturity));
  else angle = lerpAngle(angle, heading, 0.3 * endOn);
  angle = wrapAngle(angle);
  const hangs = Math.sin(angle) > 0.25;
  const bendSign = Math.cos(angle) >= 0 ? 1 : -1;
  const bendMag =
    g.leafCurvature * (0.75 + 0.35 * dBend) * (1 + 0.35 * (1 - lateral)) * (hangs ? 0.45 : 1) * lerp(0.75, 1, maturity);
  const depth = clamp(vine.depth + toward * g.depthVariation * 0.55 + dDepth * 0.12, -1, 1);
  const onto = lerp(0.56, 1, smoothstep(0, g.juvenileNodes + 2, o));
  const length0 = g.leafLength * onto * (1 + 0.11 * dSize) * (1 + 0.05 * depth);
  const idr = rngFor(plant.seed, node.leafId!, 'look');
  const open = clamp((1 - lateral) * 0.75 + idr.next() * 0.4, 0, 1);
  const faceNear = lerp(0.74, 1, open);
  const faceFar = lerp(0.36, 0.94, open * open);
  const leaf: Leaf = {
    id: node.leafId!,
    nodeId: node.id,
    vineId: vine.id,
    assetId: `leaf:${g.leafTemplate}`,
    base: pos,
    angle,
    emergeAngle: heading,
    length: length0,
    width: length0 * g.leafWidth * (1 + 0.1 * idr.spread()),
    lengthFactor: lerp(1, 0.46, Math.pow(1 - lateral, 1.4)),
    bend: bendSign * bendMag,
    wave: idr.spread() * 0.07,
    faceNear,
    faceFar,
    flip: (Math.cos(angle) >= 0 ? 1 : -1) * (depth < -0.15 ? -1 : 1),
    azimuth: wrapAngle(psi),
    depth,
    hueShift: idr.spread() * 5,
    lightShift: idr.spread() * 0.03,
    bornAt: plant.clock,
    lifespan: LEAF_LIFESPAN * rngFor(plant.seed, node.leafId!, 'life').range(0.75, 1.3),
    growth: 0,
    stage: 'emerging',
    tendrilId: null,
  };
  const deviation = (dTurn * dTurn + dLen * dLen * 0.5 + dPsi * dPsi + dDiv * dDiv * 0.5 + dBend * dBend * 0.3 + dSize * dSize * 0.3) / 3.6;
  return { node, seg, leaf, deviation, turn };
}

interface PitcherTweak {
  sizeMul: number;
  front: boolean;
  lengthMul: number;
}

function buildTendrilAndPitcher(ctx: Ctx, leaf: Leaf, r: Rng, tweak: PitcherTweak): { tendril: Tendril; pitcher: Pitcher; lengthRatio: number } {
  const { plant } = ctx;
  const g = plant.genome;
  const id = ctx.identity!;
  const scene = plant.scene;
  const m = matureLeaf(leaf);
  const nominal = g.tendrilLength * leaf.length * (id.morph === 'upper' ? 1.15 : 0.9);
  const ratio = r.range(0.55, 1.6) * tweak.lengthMul;
  const tl = nominal * ratio;
  const hWorld = r.chance(0.5) ? 1 : -1;
  const u = r.range(0.04, 0.5);
  const vv = r.range(0.3, 1.15);
  const size = id.size * tweak.sizeMul * (1 + 0.05 * leaf.depth);
  // a pitcher hangs from its tendril: its mouth stays at or below the leaf tip
  const attach = { x: m.tip.x - hWorld * u * tl, y: m.tip.y + Math.max(vv * tl, size * r.range(0.72, 0.95)) };
  // rest on the soil / standing surface rather than sinking into it
  const overPot = Math.abs(attach.x) < scene.potWidth / 2 + size * 0.15;
  const floor = overPot ? -size * 0.03 : scene.groundY - size * 0.05;
  // rosette pitchers usually sit on the soil or the surface beside the pot
  const rests = id.morph === 'lower' && ctx.ontogeny < g.juvenileNodes + 2 && r.chance(0.6);
  if (rests && floor > m.tip.y + size * 0.1 && floor - m.tip.y < nominal * 1.35) attach.y = floor;
  if (attach.y > floor) attach.y = Math.max(m.tip.y + size * 0.08, floor);
  // long chords get proportionally shorter handles, so the curve stays a tendril and not a lasso
  const slack = clamp(nominal / Math.hypot(attach.x - m.tip.x, attach.y - m.tip.y), 0.45, 1);
  const pitcherDepth = clamp(leaf.depth + 0.06 + (tweak.front ? 0.35 : r.range(0, 0.22)), -1, 1);
  const tendrilId = `${leaf.nodeId}.tendril`;
  const pitcherId = `${leaf.nodeId}.pitcher`;
  const tendril: Tendril = {
    id: tendrilId,
    leafId: leaf.id,
    pitcherId,
    depth: pitcherDepth - 0.01,
    restOffset: { x: attach.x - m.tip.x, y: attach.y - m.tip.y },
    h0: r.range(0.3, 0.6) * slack,
    h1: r.range(0.3, 0.55) * slack,
    sag: r.range(0.08, 0.42) * (0.4 + g.tendrilCurvature),
    coil: id.coil ? { t: r.range(0.36, 0.6), radius: r.range(4, 8), turns: 1 } : null,
    freeEndAngle: Math.PI / 2,
    widthBase: clamp(leaf.width * 0.017, 0.55, 1.15),
    widthEnd: 0.6,
    bornAt: plant.clock + 0.3,
    extension: 0,
  };
  const pitcher: Pitcher = {
    id: pitcherId,
    tendrilId,
    leafId: leaf.id,
    assetId: id.assetId,
    morph: id.morph,
    attach,
    tilt: r.spread() * 0.11 - hWorld * 0.03,
    size,
    facing: id.morph === 'lower' ? hWorld : -hWorld,
    depth: pitcherDepth,
    shape: id.shape,
    natural: { ...id.appearance },
    appearance: { ...id.appearance },
    theme: null,
    bornAt: plant.clock + PITCHER_DELAY,
    lifespan: PITCHER_LIFESPAN * rngFor(plant.seed, pitcherId, 'life').range(0.65, 1.3),
    dev: 0,
    stage: 'tendril',
  };
  return { tendril, pitcher, lengthRatio: ratio };
}

/** A tendril that carries no pitcher: short, drooping, with a curled tip. */
/**
 * Nepenthes climb with their tendrils, not by twining stems: a tendril with no
 * pitcher that can reach a support rail curls round it instead of dangling.
 */
function gripSupport(plant: Plant, leaf: Leaf, tendril: Tendril): boolean {
  const tip = matureLeaf(leaf).tip;
  const reach = plant.genome.tendrilLength * leaf.length * 1.15;
  const hit = nearestSupport(plant.scene, tip, reach);
  if (!hit || hit.dist < 6 || hit.point.y > -12) return false;
  tendril.restOffset = { x: hit.point.x - tip.x, y: hit.point.y - tip.y };
  // arrive along the rail, heading upward, as if already winding round it
  const up = hit.tangent.y <= 0 ? 1 : -1;
  tendril.freeEndAngle = Math.atan2(hit.tangent.y * up, hit.tangent.x * up);
  tendril.coil = null;
  tendril.sag = Math.min(tendril.sag, 0.08);
  tendril.grip = { x: hit.point.x, y: hit.point.y };
  return true;
}

/**
 * Supports have been moved, added or removed: every pitcherless tendril is
 * looked at again. One whose rail has gone lets go and hangs free (or takes
 * hold of another rail in reach); a free one takes hold of a rail that has come
 * within reach. Only tendrils change; leaves, stems and pitchers stay put.
 * Returns how many tendrils changed.
 */
export function refreshGrips(plant: Plant): number {
  let changed = 0;
  for (const t of Object.values(plant.tendrils)) {
    // only tendrils that never carried a pitcher (a spent pitcher's tendril keeps its shape)
    if (t.pitcherId || t.widthEnd > 0.3) continue;
    const leaf = plant.leaves[t.leafId];
    if (!leaf) continue;
    if (t.grip && nearestSupport(plant.scene, t.grip, 1.5)) continue;
    const had = t.grip;
    const free = bareTendril(plant, leaf, t.bornAt);
    const took = gripSupport(plant, leaf, free);
    if (!had && !took) continue;
    plant.tendrils[t.id] = free;
    changed++;
  }
  if (changed) invalidateIndex(plant);
  return changed;
}

function buildBareTendril(ctx: Ctx, leaf: Leaf): Tendril {
  return bareTendril(ctx.plant, leaf, ctx.plant.clock + 0.3);
}

function bareTendril(plant: Plant, leaf: Leaf, bornAt: number): Tendril {
  const g = plant.genome;
  const r = rngFor(plant.seed, leaf.id, 'bare-tendril');
  const tl = g.tendrilLength * leaf.length * r.range(0.3, 0.5);
  const dir = Math.cos(leaf.angle) >= 0 ? 1 : -1;
  return {
    id: `${leaf.nodeId}.tendril`,
    leafId: leaf.id,
    pitcherId: null,
    depth: leaf.depth + 0.01,
    restOffset: { x: dir * tl * r.range(0.1, 0.4), y: tl * r.range(0.6, 0.9) },
    h0: r.range(0.35, 0.6),
    h1: r.range(0.25, 0.4),
    sag: r.range(0, 0.2),
    coil: { t: 0.8, radius: r.range(2.5, 4.5), turns: 1 },
    freeEndAngle: Math.PI / 2 - dir * r.range(0.2, 0.9),
    widthBase: clamp(leaf.width * 0.016, 0.5, 1.05),
    widthEnd: 0.3,
    bornAt,
    extension: 0,
  };
}

/* ------------------------------------------------------ depth resolution */

/**
 * Depth is a free choice at the moment an organ is placed. A new pitcher is
 * lifted just in front of any existing leaf or stem it overlaps, so it is not
 * born hidden. Returns how far it was lifted.
 */
function liftPitcher(ctx: Ctx, tendril: Tendril, pitcher: Pitcher, pCs: Circle[], tCs: Circle[]): number {
  let top = -Infinity;
  for (const c of pCs) {
    ctx.index.query(c.x, c.y, c.r, (o) => {
      if (o.depth <= top) return;
      if (o.kind === 'stem' || (o.kind === 'leaf' && o.u >= 0.2)) {
        if (overlapFrac(c, o) > 0.12) top = o.depth;
      }
    });
  }
  if (top < pitcher.depth) return 0;
  const depth = Math.min(1, top + 0.04);
  const lift = depth - pitcher.depth;
  pitcher.depth = depth;
  tendril.depth = depth - 0.01;
  for (const c of pCs) c.depth = depth;
  for (const c of tCs) c.depth = depth - 0.01;
  return lift;
}

/**
 * A new leaf that would cross in front of an existing pitcher is tucked just
 * behind it instead (within limits), so growth does not bury collectibles.
 */
function sinkLeaf(ctx: Ctx, built: Built, leafCs: Circle[]): Circle[] {
  const leaf = built.leaf;
  let floor = Infinity;
  for (const c of leafCs) {
    if (c.u < 0.25) continue;
    ctx.index.query(c.x, c.y, c.r, (o) => {
      if (o.kind === 'pitcher' && o.depth < leaf.depth && o.depth < floor && overlapFrac(c, o) > 0.15) floor = o.depth;
    });
  }
  if (floor === Infinity) return leafCs;
  const depth = floor - 0.04;
  const shift = leaf.depth - depth;
  if (shift > 0.75 || depth < -1) return leafCs;
  const wasUnder = leaf.depth < -0.15;
  const isUnder = depth < -0.15;
  built.leaf = { ...leaf, depth, flip: wasUnder === isUnder ? leaf.flip : -leaf.flip };
  built.deviation += shift * 0.4;
  return leafCircles(built.leaf);
}

/* ---------------------------------------------------------------- scoring */

const zeroTerms = (): ScoreTerms => ({
  pitcherOverlap: 0,
  occluded: 0,
  covering: 0,
  leafOverlap: 0,
  tangle: 0,
  ground: 0,
  pot: 0,
  tendril: 0,
  curvature: 0,
  crowding: 0,
  genome: 0,
  direction: 0,
  space: 0,
  balance: 0,
});

function overlapFrac(c: Circle, o: Circle): number {
  const d = Math.hypot(c.x - o.x, c.y - o.y);
  const pen = c.r + o.r - d;
  if (pen <= 0) return 0;
  return Math.min(1, pen / (2 * Math.min(c.r, o.r)));
}

function groundAndPot(ctx: Ctx, c: Circle, terms: ScoreTerms, weight: number): void {
  const s = ctx.plant.scene;
  const under = c.y + c.r - s.groundY;
  if (under > 0) terms.ground += Math.min(1.5, under / c.r) * weight;
  if (c.y + c.r > 8 && c.y - c.r < s.potHeight) {
    const half = s.potWidth / 2;
    const inside = half + c.r * 0.6 - Math.abs(c.x);
    const below = c.y + c.r - 8;
    if (inside > 0 && below > 0) terms.pot += Math.min(1, Math.min(inside, below) / (2 * c.r)) * weight;
  }
}

function scoreBase(ctx: Ctx, b: Built, stem: Circle[], leafCs: Circle[], terms: ScoreTerms): void {
  const { index, solver } = ctx;
  const vine = ctx.vine;
  for (const c of stem) {
    index.query(c.x, c.y, c.r, (o) => {
      if (o.owner === vine.id) return;
      const f = overlapFrac(c, o);
      if (!f) return;
      if (o.kind === 'pitcher') terms.covering += (f * (c.depth > o.depth ? 0.6 : 0.2)) / 3;
      else if (o.kind === 'stem') terms.tangle += f * (o.owner === vine.parentVineId && ctx.nodeIndex < 2 ? 0 : 0.5);
      else if (o.kind === 'leaf' && o.u > 0.3) terms.tangle += f * 0.08;
    });
    groundAndPot(ctx, c, terms, 1.5);
  }
  let overlap = 0;
  for (const c of leafCs) {
    index.query(c.x, c.y, c.r, (o) => {
      const f = overlapFrac(c, o);
      if (!f) return;
      if (o.kind === 'pitcher') {
        terms.covering += (f * (c.depth > o.depth ? 1 : 0.2)) / 3;
      } else if (o.kind === 'leaf') {
        if (c.u < 0.25 || o.u < 0.25) return;
        const dz = Math.abs(c.depth - o.depth);
        overlap += f * (1 + solver.depthSeparation * (1 - Math.min(1, dz / 0.3)));
      } else if (o.kind === 'stem' && c.u > 0.3) {
        terms.tangle += f * 0.12;
      }
    });
    groundAndPot(ctx, c, terms, 0.5);
  }
  terms.leafOverlap = Math.max(0, overlap / leafCs.length - solver.leafOverlapTolerance);

  // local density around the middle of the new leaf
  const mid = leafCs[3];
  const R = b.leaf.length * 0.75;
  let weight = 0;
  index.query(mid.x, mid.y, R, (o) => {
    if (Math.hypot(o.x - mid.x, o.y - mid.y) > R) return;
    weight += o.kind === 'pitcher' ? 2 : o.kind === 'leaf' ? 1 : 0.25;
  });
  terms.crowding = Math.min(2.5, weight / 34);

  terms.curvature = (b.turn * b.turn) / 0.16;
  terms.genome = b.deviation;
  const err = angleDiff(ctx.target, b.node.heading);
  terms.direction = Math.min(4, err * err);
  const reach = clamp((mid.x - b.node.pos.x) / (b.leaf.length * 0.5), -1, 1);
  terms.balance = -Math.sign(ctx.centroidX) * reach * Math.min(1, Math.abs(ctx.centroidX) / 70);
}

function scorePitcherPart(ctx: Ctx, leaf: Leaf, tendril: Tendril, pitcher: Pitcher, tCs: Circle[], pCs: Circle[], ratio: number, terms: ScoreTerms): void {
  const { index } = ctx;
  let minClear = Infinity;
  const reach = pitcher.size * 0.55;
  for (const c of pCs) {
    index.query(c.x, c.y, c.r + reach, (o) => {
      const d = Math.hypot(c.x - o.x, c.y - o.y);
      const clear = d - c.r - o.r;
      if (o.kind !== 'tendril' && clear < minClear) minClear = clear;
      const f = overlapFrac(c, o);
      if (!f) return;
      if (o.kind === 'pitcher') terms.pitcherOverlap += f / pCs.length;
      else if (o.kind === 'leaf') {
        if (o.u < 0.2) return;
        terms.occluded += (f * (o.depth > c.depth ? 1 : 0.3)) / pCs.length;
      } else if (o.kind === 'stem') terms.tangle += (f * (o.depth > c.depth ? 0.9 : 0.3)) / pCs.length;
      else terms.tangle += (f * 0.15) / pCs.length;
    });
    groundAndPot(ctx, c, terms, 1);
  }
  // the new leaf itself should not hide its own pitcher
  const own = leafCircles(leaf);
  for (const c of pCs) {
    for (const o of own) {
      if (o.u < 0.3) continue;
      const f = overlapFrac(c, o);
      if (f) terms.occluded += (f * 0.7) / pCs.length;
      const clear = Math.hypot(c.x - o.x, c.y - o.y) - c.r - o.r;
      if (clear < minClear) minClear = clear;
    }
  }
  for (const c of tCs) {
    index.query(c.x, c.y, c.r, (o) => {
      const f = overlapFrac(c, o);
      if (!f) return;
      if (o.kind === 'pitcher') terms.covering += (f * 0.35) / 3;
      else if (o.kind === 'stem') terms.tangle += f * 0.2;
      else if (o.kind === 'tendril') terms.tangle += f * 0.15;
    });
  }
  terms.tendril = Math.abs(ratio - 1) * 0.3 + Math.max(0, ratio - 1.5) * 2;
  terms.space = clamp(Math.max(0, minClear) / reach);
}

function total(terms: ScoreTerms, s: SolverConfig): number {
  return (
    -16 * s.pitcherOverlapPenalty * terms.pitcherOverlap -
    6 * s.visibilityPriority * terms.occluded -
    8 * s.visibilityPriority * terms.covering -
    4 * s.leafOverlapPenalty * terms.leafOverlap -
    1.6 * terms.tangle -
    7 * terms.ground -
    3 * terms.pot -
    1.2 * terms.tendril -
    1.4 * s.curvaturePenalty * terms.curvature -
    1.3 * s.crowdingPenalty * terms.crowding -
    0.9 * terms.genome -
    1.6 * s.directionPreference * terms.direction +
    1.3 * s.visibilityPriority * terms.space +
    0.5 * terms.balance
  );
}

const isValid = (t: ScoreTerms, s: SolverConfig): boolean =>
  t.pitcherOverlap <= s.pitcherOverlapTolerance && t.ground < 0.25 && t.covering < 0.45 && t.occluded < 0.6;

/* ------------------------------------------------------------------ solve */

interface Scored {
  index: number;
  built: Built;
  stem: Circle[];
  leafCs: Circle[];
  baseTerms: ScoreTerms;
  tendril: Tendril | null;
  pitcher: Pitcher | null;
  tCs: Circle[];
  pCs: Circle[];
  terms: ScoreTerms;
  score: number;
  valid: boolean;
}

export function solveExtension(plant: Plant, vine: Vine, solver: SolverConfig): Arrangement {
  const t0 = now();
  const g = plant.genome;
  const index = getIndex(plant);
  const nodeIndex = vine.nodeIds.length;
  const ontogeny = vine.ontogenyOffset + nodeIndex;
  const nodeId = `${vine.id}.n${nodeIndex}`;
  const tip = vineTip(plant, vine);
  const wander = vine.wander * 0.72 + rngFor(plant.seed, nodeId, 'wander').spread() * g.stemCurvature * 1.05;
  const wantsPitcher = ontogeny >= 2 && rngFor(plant.seed, nodeId, 'pitcher?').chance(ontogeny < g.juvenileNodes + 2 ? Math.max(g.pitcherChance, 0.85) : g.pitcherChance);
  let cx = 0;
  let cn = 0;
  for (const c of index.all) {
    if (c.kind === 'leaf') {
      cx += c.x;
      cn++;
    }
  }
  const ctx: Ctx = {
    plant,
    vine,
    solver,
    index,
    eventIndex: plant.growthCounter,
    nodeIndex,
    ontogeny,
    nodeId,
    tip,
    target: targetHeading(plant, vine, tip.pos, ontogeny, tip.heading),
    wander,
    wantsPitcher,
    identity: wantsPitcher ? pitcherIdentity(plant, `${nodeId}.pitcher`, ontogeny) : null,
    centroidX: cn ? cx / cn : 0,
  };
  const radius = stemRadius(plant, vine, plant.clock - 20, plant.clock);
  const count = Math.max(1, Math.round(solver.candidateCount));
  const scored: Scored[] = [];

  for (let i = 0; i < count; i++) {
    const r = rngFor(plant.seed, 'candidate', ctx.eventIndex, i);
    const built = buildNodeAndLeaf(ctx, r, i === 0);
    const stem = stemCircles(built.seg, radius, vine.id, vine.depth);
    const leafCs = sinkLeaf(ctx, built, leafCircles(built.leaf));
    const baseTerms = zeroTerms();
    scoreBase(ctx, built, stem, leafCs, baseTerms);
    const item: Scored = { index: i, built, stem, leafCs, baseTerms, tendril: null, pitcher: null, tCs: [], pCs: [], terms: baseTerms, score: 0, valid: true };
    if (wantsPitcher) {
      const tp = buildTendrilAndPitcher(ctx, built.leaf, r, { sizeMul: 1, front: false, lengthMul: 1 });
      item.tendril = tp.tendril;
      item.pitcher = tp.pitcher;
      item.tCs = tendrilCircles(tp.tendril, built.leaf, tp.pitcher);
      item.pCs = pitcherCircles(tp.pitcher);
      item.terms = { ...baseTerms };
      item.terms.genome += liftPitcher(ctx, tp.tendril, tp.pitcher, item.pCs, item.tCs) * 0.3;
      scorePitcherPart(ctx, built.leaf, tp.tendril, tp.pitcher, item.tCs, item.pCs, tp.lengthRatio, item.terms);
    }
    item.score = total(item.terms, solver) + r.spread() * 0.12;
    item.valid = isValid(item.terms, solver);
    scored.push(item);
  }

  let outcome: SolveDebug['outcome'] = wantsPitcher ? 'placed' : 'none';
  let best: Scored | null = null;
  for (const s of scored) if (s.valid && (!best || s.score > best.score)) best = s;

  if (!best && wantsPitcher) {
    // Adjustment pass: keep the best node+leaf arrangements, retry the pitcher
    // smaller, nearer the viewer and with other tendrils.
    const byBase = scored
      .map((s) => ({ s, base: total(s.baseTerms, solver) }))
      .filter((x) => x.s.baseTerms.covering < 0.45 && x.s.baseTerms.ground < 0.25)
      .sort((a, b) => b.base - a.base)
      .slice(0, 6);
    let bestAdj: Scored | null = null;
    byBase.forEach(({ s }, k) => {
      for (let j = 0; j < 10; j++) {
        const r = rngFor(plant.seed, 'adjust', ctx.eventIndex, k, j);
        const tweak: PitcherTweak = { sizeMul: j < 4 ? 0.85 : 0.72, front: j % 2 === 1, lengthMul: [0.75, 1, 1.3][j % 3] };
        const tp = buildTendrilAndPitcher(ctx, s.built.leaf, r, tweak);
        const tCs = tendrilCircles(tp.tendril, s.built.leaf, tp.pitcher);
        const pCs = pitcherCircles(tp.pitcher);
        const terms = { ...s.baseTerms };
        terms.genome += liftPitcher(ctx, tp.tendril, tp.pitcher, pCs, tCs) * 0.3;
        scorePitcherPart(ctx, s.built.leaf, tp.tendril, tp.pitcher, tCs, pCs, tp.lengthRatio, terms);
        if (!isValid(terms, solver)) continue;
        const score = total(terms, solver) - 0.6;
        if (!bestAdj || score > bestAdj.score) {
          bestAdj = { ...s, tendril: tp.tendril, pitcher: tp.pitcher, tCs, pCs, terms, score, valid: true };
        }
      }
    });
    if (bestAdj) {
      best = bestAdj;
      outcome = 'adjusted';
    }
  }

  if (!best) {
    // Defer the pitcher: choose the best node + leaf on its own merits.
    let top: Scored | null = null;
    let topScore = -Infinity;
    for (const s of scored) {
      const base = total(s.baseTerms, solver);
      if (base > topScore) {
        topScore = base;
        top = s;
      }
    }
    best = { ...top!, tendril: null, pitcher: null, tCs: [], pCs: [], terms: top!.baseTerms, score: topScore, valid: true };
    outcome = wantsPitcher ? 'deferred' : 'none';
  }

  const leaf = best.built.leaf;
  let tendril = best.tendril;
  let tCs = best.tCs;
  if (!tendril && ontogeny >= 1) {
    tendril = buildBareTendril(ctx, leaf);
    gripSupport(ctx.plant, leaf, tendril);
    tCs = tendrilCircles(tendril, leaf, null);
  }
  leaf.tendrilId = tendril ? tendril.id : null;

  const debug: SolveDebug = {
    eventIndex: ctx.eventIndex,
    vineId: vine.id,
    from: tip.pos,
    chosen: best.index,
    outcome,
    ms: 0,
    candidates: scored.map((s) => ({
      index: s.index,
      score: s.score,
      valid: s.valid,
      chosen: s.index === best!.index,
      terms: s.terms,
      nodePos: s.built.node.pos,
      leafMid: s.leafCs.map((c) => ({ x: c.x, y: c.y })),
      pitcherCircles: s.pCs.map((c) => ({ x: c.x, y: c.y, r: c.r })),
    })),
  };
  debug.ms = now() - t0;
  return {
    node: best.built.node,
    leaf,
    tendril,
    pitcher: best.pitcher,
    circles: best.stem.concat(best.leafCs, tCs, best.pCs),
    score: best.score,
    wander,
    debug,
  };
}
