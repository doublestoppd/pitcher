import { clamp } from './geometry';
import { createGenome } from './genome';
import { leafStageOf } from './leafShape';
import { pitcherStageOf } from './pitcherShape';
import { leafGrowthAt, pitcherDevAt, tendrilExtAt, vineSegments } from './pose';
import { rngFor } from './rng';
import { HABIT_TRAITS, solveExtension } from './solver';
import type { SolveDebug } from './solver';
import { getIndex, stemCircles } from './spatial';
import { DATA_FORMAT_VERSION, GROWTH_ALGORITHM_VERSION, PITCHER_LIFESPAN } from './types';
import type { Genome, GrowthEvent, Plant, PlantStage, SolverConfig, Vine } from './types';

/**
 * Growth simulation. Works without any renderer.
 *
 * Growth is strictly additive: a growth event appends new organs (with their
 * final geometry) and never edits the stored geometry of existing ones.
 * Development is a pure function of the plant's clock, so "advance time" only
 * moves the clock and refreshes the derived stage fields.
 */

const UP = -Math.PI / 2;

function sceneFor(genome: Genome): Plant['scene'] {
  const potHeight = 88;
  return {
    potWidth: 118,
    potHeight,
    // trailing plants are displayed on a tall stand so vines have room to hang
    groundY: genome.habit === 'trailing' ? potHeight + 560 : potHeight,
    trellisX: genome.habit === 'climbing' ? 0 : null,
  };
}

export function createPlant(seed: number, genomePatch?: Partial<Genome>, solver?: SolverConfig): Plant {
  const genome = { ...createGenome(seed), ...genomePatch };
  const r = rngFor(seed, 'plant');
  const side = genome.growthLean >= 0 ? 1 : -1;
  const main: Vine = {
    id: 'v0',
    kind: 'main',
    parentVineId: null,
    parentNodeId: null,
    nodeIds: [],
    origin: { x: r.spread() * 6, y: 0 },
    heading0: UP + genome.growthLean * 0.5,
    depth: 0,
    wander: 0,
    phase: r.range(0, Math.PI * 2),
    ontogenyOffset: 0,
    thicknessScale: 1,
    side,
    active: true,
    bornAt: 0,
  };
  const plant: Plant = {
    formatVersion: DATA_FORMAT_VERSION,
    algorithmVersion: GROWTH_ALGORITHM_VERSION,
    id: `nep-${seed.toString(36)}-${(rngFor(seed, 'id').next() * 0xffffff) | 0}`,
    seed,
    genome,
    clock: 0,
    stage: 'seedling',
    scene: sceneFor(genome),
    vineOrder: ['v0'],
    vines: { v0: main },
    nodes: {},
    leaves: {},
    tendrils: {},
    pitchers: {},
    history: [],
    eventCounter: 0,
    nextGrowthAt: 0,
  };
  if (solver) {
    growNodes(plant, 2, solver);
  }
  return plant;
}

/* ----------------------------------------------------------- development */

function plantStage(plant: Plant): PlantStage {
  const main = plant.vines.v0;
  const n = main.nodeIds.length;
  const g = plant.genome;
  if (n < 3) return 'seedling';
  if (n <= g.juvenileNodes + 1) return 'rosette';
  if (n < g.upperTransition + 2) return 'climbing';
  return 'mature';
}

/** Refresh the stored developmental state of every organ from the clock. */
export function refreshDevelopment(plant: Plant, senescence = false): void {
  const c = plant.clock;
  for (const leaf of Object.values(plant.leaves)) {
    if (leaf.stage === 'mature') continue;
    leaf.growth = leafGrowthAt(leaf, c);
    leaf.stage = leafStageOf(leaf.growth);
  }
  for (const t of Object.values(plant.tendrils)) {
    if (t.extension < 1) t.extension = tendrilExtAt(t, c);
  }
  for (const p of Object.values(plant.pitchers)) {
    p.dev = pitcherDevAt(p, c);
    p.stage = senescence && c - p.bornAt > PITCHER_LIFESPAN ? 'senescent' : pitcherStageOf(p.dev);
  }
  plant.stage = plantStage(plant);
}

/* ---------------------------------------------------------------- events */

function record(plant: Plant, e: Omit<GrowthEvent, 'index' | 'clock'>): GrowthEvent {
  const event: GrowthEvent = { index: plant.eventCounter++, clock: plant.clock, ...e };
  plant.history.push(event);
  return event;
}

export function extendVine(plant: Plant, vine: Vine, solver: SolverConfig): SolveDebug {
  const result = solveExtension(plant, vine, solver);
  const { node, leaf, tendril, pitcher } = result;
  plant.nodes[node.id] = node;
  plant.leaves[leaf.id] = leaf;
  if (tendril) plant.tendrils[tendril.id] = tendril;
  if (pitcher) plant.pitchers[pitcher.id] = pitcher;
  vine.nodeIds.push(node.id);
  vine.wander = result.wander;
  getIndex(plant).insertAll(result.circles);
  record(plant, {
    type: 'extend',
    vineId: vine.id,
    nodeId: node.id,
    candidates: result.debug.candidates.length,
    chosen: result.debug.chosen,
    score: result.score,
    pitcher: result.debug.outcome,
    dt: result.debug.ms,
  });
  return result.debug;
}

function countKind(plant: Plant, kind: Vine['kind']): number {
  return plant.vineOrder.filter((id) => plant.vines[id].kind === kind).length;
}

function startLateral(plant: Plant): Vine | null {
  const g = plant.genome;
  const r = rngFor(plant.seed, 'lateral', plant.eventCounter);
  const eligible: string[] = [];
  for (const vid of plant.vineOrder) {
    const vine = plant.vines[vid];
    const ids = vine.nodeIds;
    for (let i = 0; i < ids.length - 2; i++) {
      const n = plant.nodes[ids[i]];
      if (n.branchVineId === null && n.ontogeny >= g.juvenileNodes + 1) eligible.push(n.id);
    }
  }
  if (!eligible.length) return null;
  const node = plant.nodes[r.pick(eligible)];
  const parent = plant.vines[node.vineId];
  const leaf = node.leafId ? plant.leaves[node.leafId] : null;
  // a lateral shoot arises in the leaf axil, so it starts on the leaf's side
  const side = leaf ? (Math.sin(leaf.angle - node.heading) >= 0 ? 1 : -1) : r.chance(0.5) ? 1 : -1;
  const id = `v${plant.vineOrder.length}`;
  const vine: Vine = {
    id,
    kind: 'lateral',
    parentVineId: parent.id,
    parentNodeId: node.id,
    nodeIds: [],
    origin: { ...node.pos },
    heading0: node.heading + side * r.range(0.45, 0.85),
    depth: clamp(parent.depth + (r.chance(0.5) ? 1 : -1) * r.range(0.18, 0.4) * (0.4 + g.depthVariation), -0.8, 0.8),
    wander: 0,
    phase: r.range(0, Math.PI * 2),
    ontogenyOffset: Math.max(g.juvenileNodes, node.ontogeny - 3),
    thicknessScale: parent.thicknessScale * 0.78,
    side,
    active: true,
    bornAt: plant.clock,
  };
  node.branchVineId = id; // records the relationship; the node's geometry is untouched
  plant.vines[id] = vine;
  plant.vineOrder.push(id);
  record(plant, { type: 'branch', vineId: id, nodeId: node.id });
  return vine;
}

function startBasal(plant: Plant): Vine {
  const g = plant.genome;
  const r = rngFor(plant.seed, 'basal', plant.eventCounter);
  const existing = countKind(plant, 'basal');
  const side = existing % 2 === 0 ? -plant.vines.v0.side : plant.vines.v0.side;
  const id = `v${plant.vineOrder.length}`;
  const vine: Vine = {
    id,
    kind: 'basal',
    parentVineId: 'v0',
    parentNodeId: null,
    nodeIds: [],
    origin: { x: plant.vines.v0.origin.x + side * r.range(0.1, 0.27) * plant.scene.potWidth, y: 0 },
    heading0: UP + side * r.range(0.15, 0.5),
    depth: clamp((r.chance(0.5) ? 1 : -1) * r.range(0.15, 0.4) * (0.4 + g.depthVariation), -0.8, 0.8),
    wander: 0,
    phase: r.range(0, Math.PI * 2),
    ontogenyOffset: 1,
    thicknessScale: 0.88,
    side,
    active: true,
    bornAt: plant.clock,
  };
  plant.vines[id] = vine;
  plant.vineOrder.push(id);
  record(plant, { type: 'basal', vineId: id });
  return vine;
}

/**
 * One growth event: usually extends an existing vine by a node, occasionally
 * starts a lateral branch or a basal shoot (which immediately gets its first node).
 */
export function growStep(plant: Plant, solver: SolverConfig): SolveDebug {
  const g = plant.genome;
  const r = rngFor(plant.seed, 'event', plant.eventCounter);
  const main = plant.vines.v0;
  const mainLen = main.nodeIds.length;
  const laterals = countKind(plant, 'lateral');
  const basals = countKind(plant, 'basal');
  let vine: Vine | null = null;

  const traits = HABIT_TRAITS[g.habit];
  if (mainLen >= g.juvenileNodes + 4 && r.chance((g.branchingProbability * traits.branch) / (1 + laterals * 0.35))) {
    vine = startLateral(plant);
  }
  if (!vine && mainLen >= g.juvenileNodes + traits.basalFrom && basals < 4 && r.chance((g.basalProbability * traits.basal) / (1 + basals * 0.6))) {
    vine = startBasal(plant);
  }
  if (!vine) {
    const active = plant.vineOrder.map((id) => plant.vines[id]).filter((v) => v.active);
    // younger shoots catch up; the main vine keeps a mild priority
    const weights = active.map((v) => (v.kind === 'main' ? 1.15 : 0.85) * (v.nodeIds.length < 3 ? 1.6 : 1));
    vine = r.weighted(active, weights);
  }
  const debug = extendVine(plant, vine, solver);
  refreshDevelopment(plant);
  return debug;
}

/** Manually triggered growth: one event per plastochron. */
export function growNodes(plant: Plant, count: number, solver: SolverConfig): SolveDebug | null {
  let last: SolveDebug | null = null;
  for (let i = 0; i < count; i++) {
    last = growStep(plant, solver);
    plant.clock += 1;
    plant.nextGrowthAt = plant.clock;
  }
  refreshDevelopment(plant);
  return last;
}

/**
 * Advance the developmental clock. With `grow`, growth events fire whenever the
 * clock passes `nextGrowthAt` — the same entry point real-time growth would use
 * (feed it elapsed wall-clock time converted to plastochrons).
 */
export function advanceTime(plant: Plant, dt: number, solver: SolverConfig, grow: boolean): SolveDebug | null {
  let last: SolveDebug | null = null;
  const end = plant.clock + dt;
  if (grow) {
    let guard = 0;
    while (plant.nextGrowthAt <= end && guard++ < 500) {
      plant.clock = Math.max(plant.clock, plant.nextGrowthAt);
      last = growStep(plant, solver);
      plant.nextGrowthAt += 1;
    }
  } else {
    plant.nextGrowthAt += dt;
  }
  plant.clock = end;
  refreshDevelopment(plant);
  record(plant, { type: 'develop', dt });
  // keep the log compact: merge consecutive development ticks
  const h = plant.history;
  if (h.length > 1 && h[h.length - 2].type === 'develop') {
    h[h.length - 2].dt = (h[h.length - 2].dt ?? 0) + dt;
    h[h.length - 2].clock = plant.clock;
    h.pop();
    plant.eventCounter--;
  }
  return last;
}

/** Grow a plant headlessly to a given number of growth events (used by the gallery and tests). */
export function growPlantTo(seed: number, events: number, solver: SolverConfig, genomePatch?: Partial<Genome>, settle = 8): Plant {
  const plant = createPlant(seed, genomePatch);
  growNodes(plant, events, solver);
  if (settle > 0) advanceTime(plant, settle, solver, false);
  return plant;
}

/* ------------------------------------------------------------------ stats */

export interface PlantStats {
  vines: number;
  nodes: number;
  leaves: number;
  pitchers: number;
  deferred: number;
  avgScore: number;
  avgSolveMs: number;
  lastSolveMs: number;
}

export function plantStats(plant: Plant): PlantStats {
  let score = 0;
  let ms = 0;
  let n = 0;
  let deferred = 0;
  let lastMs = 0;
  for (const e of plant.history) {
    if (e.type !== 'extend') continue;
    score += e.score ?? 0;
    ms += e.dt ?? 0;
    lastMs = e.dt ?? 0;
    n++;
    if (e.pitcher === 'deferred') deferred++;
  }
  return {
    vines: plant.vineOrder.length,
    nodes: Object.keys(plant.nodes).length,
    leaves: Object.keys(plant.leaves).length,
    pitchers: Object.keys(plant.pitchers).length,
    deferred,
    avgScore: n ? score / n : 0,
    avgSolveMs: n ? ms / n : 0,
    lastSolveMs: lastMs,
  };
}

// re-exported for convenience of headless users
export { vineSegments, stemCircles };
