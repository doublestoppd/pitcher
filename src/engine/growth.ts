import { clamp } from './geometry';
import { createGenome } from './genome';
import { leafStageOf } from './leafShape';
import { pitcherStageOf } from './pitcherShape';
import { leafDecline, leafGrowthAt, pitcherDecline, pitcherDevAt, tendrilExtAt, vineSegments } from './pose';
import { rngFor } from './rng';
import { HABIT_TRAITS, refreshGrips, solveExtension } from './solver';
import type { SolveDebug } from './solver';
import { getIndex, invalidateIndex, stemCircles } from './spatial';
import { DATA_FORMAT_VERSION, GROWTH_ALGORITHM_VERSION, PEDESTAL_HEIGHT } from './types';
import { SHELF_WIDTH } from './supports';
import type { Genome, GrowthEvent, Plant, PlantStage, SolverConfig, Support, SupportKind, Vine } from './types';

/**
 * Growth simulation. Works without any renderer.
 *
 * Growth is strictly additive: a growth event appends new organs (with their
 * final geometry) and never edits the stored geometry of existing ones.
 * Development is a pure function of the plant's clock, so "advance time" only
 * moves the clock and refreshes the derived stage fields.
 */

const UP = -Math.PI / 2;

const stand = (height: number): Support => ({ id: 's0', kind: 'shelf', x: 0, height, width: Math.max(SHELF_WIDTH, Math.round(height * 0.05) * 10) });

function sceneFor(genome: Genome): Plant['scene'] {
  const potHeight = 88;
  return {
    potWidth: 118,
    potHeight,
    // every pot stands on a pedestal; trailing plants on a tall one so vines have room to hang
    groundY: genome.habit === 'trailing' ? potHeight + 560 : potHeight + PEDESTAL_HEIGHT,
    // every pot sits in a wrought-iron stand: a low one, or for a climber one about three quarters as tall as
    // the main vine will get
    // (a tall stand is wider too, or it is a tower)
    supports: [stand(genome.habit === 'climbing' ? Math.round(genome.vineLength * genome.internodeLength * HABIT_TRAITS.climbing.internode * 0.72) : 240)],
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
    maxNodes: genome.vineLength,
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
    flowers: {},
    history: [],
    eventCounter: 0,
    growthCounter: 0,
    ageing: true,
    vineCounter: 1,
    pendingShoots: 0,
    regrowVineId: null,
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
export function refreshDevelopment(plant: Plant): void {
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
    p.stage = pitcherDecline(plant, p, c) > 0 ? 'senescent' : pitcherStageOf(p.dev);
  }
  // the life stage never goes backwards (pruning the main vine does not make the plant a seedling again)
  const order: PlantStage[] = ['seedling', 'rosette', 'climbing', 'mature'];
  const now = plantStage(plant);
  if (order.indexOf(now) > order.indexOf(plant.stage)) plant.stage = now;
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
  if (vine.nodeIds.length >= vine.maxNodes) vine.active = false; // full length: this vine is finished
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

function startLateral(plant: Plant, preferVineId: string | null = null): Vine | null {
  const g = plant.genome;
  const r = rngFor(plant.seed, 'lateral', plant.growthCounter);
  const eligible: string[] = [];
  let preferred: string | null = null;
  for (const vid of plant.vineOrder) {
    const vine = plant.vines[vid];
    const ids = vine.nodeIds;
    // a finished or cut vine can sprout right up to its last node; a growing one keeps its tip clear
    const upto = vine.active ? ids.length - 2 : ids.length;
    for (let i = 0; i < upto; i++) {
      const n = plant.nodes[ids[i]];
      if (n.branchVineId !== null) continue;
      if (vid === preferVineId && i >= 1) preferred = n.id; // the highest free node below the cut
      if (n.ontogeny >= g.juvenileNodes + 1) eligible.push(n.id);
    }
  }
  if (!eligible.length && !preferred) return null;
  const node = plant.nodes[preferred ?? r.pick(eligible)];
  const parent = plant.vines[node.vineId];
  const leaf = node.leafId ? plant.leaves[node.leafId] : null;
  // a lateral shoot arises in the leaf axil, so it starts on the leaf's side
  const side = leaf ? (Math.sin(leaf.angle - node.heading) >= 0 ? 1 : -1) : r.chance(0.5) ? 1 : -1;
  const id = `v${plant.vineCounter++}`;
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
    maxNodes: Math.max(MIN_SHOOT, Math.min(shootRoom(plant), Math.round(g.vineLength * r.range(0.4, 0.65)))),
  };
  node.branchVineId = id; // records the relationship; the node's geometry is untouched
  plant.vines[id] = vine;
  plant.vineOrder.push(id);
  record(plant, { type: 'branch', vineId: id, nodeId: node.id });
  return vine;
}

function startBasal(plant: Plant): Vine {
  const g = plant.genome;
  const r = rngFor(plant.seed, 'basal', plant.growthCounter);
  const existing = countKind(plant, 'basal');
  const side = existing % 2 === 0 ? -plant.vines.v0.side : plant.vines.v0.side;
  const id = `v${plant.vineCounter++}`;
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
    maxNodes: Math.max(MIN_SHOOT, Math.min(shootRoom(plant), Math.round(g.vineLength * r.range(0.6, 0.9)))),
  };
  plant.vines[id] = vine;
  plant.vineOrder.push(id);
  record(plant, { type: 'basal', vineId: id });
  return vine;
}

const MIN_SHOOT = 5;

/** Total living leaves the plant may carry: the main vine plus its allowance of side shoots. */
export function nodeBudget(plant: Plant): number {
  const g = plant.genome;
  return Math.round(g.vineLength * (1 + Math.max(0, g.maxVines - 1) * 0.7));
}

/**
 * How many nodes a NEW shoot could have right now (0 = none may start).
 * Two limits apply: the number of uncut vines, and the plant's node budget.
 * A cut vine no longer counts as a vine, and the length it lost returns to the
 * budget — so pruning is what makes room for new growth.
 */
export function shootRoom(plant: Plant): number {
  // Vines that count against the limit: growing ones, and finished ones that still carry most of their leaves.
  // A cut vine, or one that has gone mostly bare with age, no longer holds a slot.
  let live = 0;
  let committed = 0;
  for (const id of plant.vineOrder) {
    const v = plant.vines[id];
    let leafy = 0;
    for (const nid of v.nodeIds) if (plant.nodes[nid].leafId) leafy++;
    // the allowance is spent by living leaves, plus the room promised to vines that are still growing
    committed += leafy + (v.active ? Math.max(0, v.maxNodes - v.nodeIds.length) : 0);
    if (v.active || (!v.pruned && leafy * 2 >= v.nodeIds.length)) live++;
  }
  if (live >= plant.genome.maxVines) return 0;
  const room = nodeBudget(plant) - committed;
  return room >= MIN_SHOOT ? room : 0;
}

/** True when every vine has reached its length and there is no room for a new shoot. */
export function isFullGrown(plant: Plant): boolean {
  return shootRoom(plant) === 0 && plant.vineOrder.every((id) => !plant.vines[id].active);
}

/**
 * One growth event: usually extends an existing vine by a node, occasionally
 * starts a lateral branch or a basal shoot (which immediately gets its first
 * node). Returns null when the plant is full grown: every vine has reached its
 * length and the vine limit is reached, so nothing can grow until one is pruned.
 */
export function growStep(plant: Plant, solver: SolverConfig): SolveDebug | null {
  shedDead(plant);
  const g = plant.genome;
  const r = rngFor(plant.seed, 'event', plant.growthCounter);
  const main = plant.vines.v0;
  const mainLen = main.nodeIds.length;
  const laterals = countKind(plant, 'lateral');
  const basals = countKind(plant, 'basal');
  const canStart = shootRoom(plant) > 0;
  let vine: Vine | null = null;

  const traits = HABIT_TRAITS[g.habit];
  if (canStart && plant.pendingShoots > 0) {
    // the plant answers a pruning cut: a shoot from just below the cut, else from the base
    vine = startLateral(plant, plant.regrowVineId && plant.vines[plant.regrowVineId] ? plant.regrowVineId : null) ?? startBasal(plant);
    plant.pendingShoots--;
    plant.regrowVineId = null;
  }
  if (!vine && canStart && mainLen >= g.juvenileNodes + 4 && r.chance((g.branchingProbability * traits.branch) / (1 + laterals * 0.35))) {
    vine = startLateral(plant);
  }
  if (!vine && canStart && mainLen >= g.juvenileNodes + traits.basalFrom && basals < 4 && r.chance((g.basalProbability * traits.basal) / (1 + basals * 0.6))) {
    vine = startBasal(plant);
  }
  if (!vine) {
    const active = plant.vineOrder.map((id) => plant.vines[id]).filter((v) => v.active);
    if (active.length) {
      // younger shoots catch up; the main vine keeps a mild priority
      const weights = active.map((v) => (v.kind === 'main' ? 1.15 : 0.85) * (v.nodeIds.length < 3 ? 1.6 : 1));
      vine = r.weighted(active, weights);
    } else if (canStart) {
      // every vine is finished but there is room: growth continues from a new shoot
      vine = startLateral(plant) ?? startBasal(plant);
    } else {
      return null;
    }
  }
  const debug = extendVine(plant, vine, solver);
  maybeFlower(plant, vine);
  plant.growthCounter++;
  refreshDevelopment(plant);
  return debug;
}

/** Plastochrons a flower spike lasts, from first showing to falling. */
export const FLOWER_LIFESPAN = 24;

/**
 * A mature climbing stem now and then sends up a flower spike beside its
 * newest node. One spike per vine at a time, and never from the rosette.
 */
function maybeFlower(plant: Plant, vine: Vine): void {
  const g = plant.genome;
  const node = plant.nodes[vine.nodeIds[vine.nodeIds.length - 1]];
  if (!node || node.ontogeny < g.upperTransition + 2 || vine.nodeIds.length < 6) return;
  const r = rngFor(plant.seed, 'flower', plant.growthCounter);
  if (!r.chance(0.09)) return;
  for (const f of Object.values(plant.flowers)) if (f.vineId === vine.id) return;
  const leaf = node.leafId ? plant.leaves[node.leafId] : null;
  // the spike stands on the side away from the leaf and rises steeply
  const side = leaf ? (Math.sin(leaf.angle - node.heading) >= 0 ? -1 : 1) : r.chance(0.5) ? 1 : -1;
  const id = `${node.id}.flower`;
  const sex = rngFor(plant.seed, 'flower-sex', 0).chance(0.5) ? 'male' : 'female'; // a Nepenthes plant is one sex for life
  plant.flowers[id] = {
    id,
    nodeId: node.id,
    vineId: vine.id,
    angle: UP + side * r.range(0.25, 0.6),
    length: g.leafLength * r.range(0.95, 1.45),
    curve: -side * r.range(0.04, 0.16),
    count: Math.round(r.range(16, 30)),
    sex,
    color: sex === 'male' ? r.pick(['#b4513f', '#a8433a', '#c07a3e']) : r.pick(['#93a552', '#a9a04e', '#7f9a58']),
    depth: clamp(vine.depth + 0.03, -1, 1),
    bornAt: plant.clock + 0.5,
    lifespan: FLOWER_LIFESPAN * r.range(0.85, 1.2),
  };
  record(plant, { type: 'flower', vineId: vine.id, nodeId: node.id });
}

/** Manually triggered growth: one event per plastochron. Stops early if the plant is full grown. */
export function growNodes(plant: Plant, count: number, solver: SolverConfig): SolveDebug | null {
  let last: SolveDebug | null = null;
  for (let i = 0; i < count; i++) {
    const dbg = growStep(plant, solver);
    // a full-grown plant that ages still lives through the plastochron; one that does not age has nothing left to do
    if (!dbg && !plant.ageing) break;
    last = dbg ?? last;
    plant.clock += 1;
    plant.nextGrowthAt = plant.clock;
  }
  refreshDevelopment(plant);
  return last;
}

/* ------------------------------------------------------------------ ageing */

/**
 * Remove everything that has finished dying at the current clock: dropped
 * pitchers, dropped leaves (with their tendril and pitcher) and side shoots
 * that have lost every leaf and carry no shoots of their own. The stems of
 * living vines stay, bare. Nothing that remains is altered.
 *
 * Called at the start of every growth event and after time advances, so the
 * plant's state at each growth event depends only on the clock, not on how
 * time was stepped.
 */
export function shedDead(plant: Plant): { leaves: number; pitchers: number; vines: number } {
  const out = { leaves: 0, pitchers: 0, vines: 0 };
  if (!plant.ageing) return out;
  const c = plant.clock;
  for (const leaf of Object.values(plant.leaves)) {
    if (leafDecline(plant, leaf, c) < 1) continue;
    const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
    if (t) {
      if (t.pitcherId && plant.pitchers[t.pitcherId]) {
        delete plant.pitchers[t.pitcherId];
        out.pitchers++;
      }
      delete plant.tendrils[t.id];
    }
    const node = plant.nodes[leaf.nodeId];
    if (node) node.leafId = null; // the node and its stem stay
    delete plant.leaves[leaf.id];
    out.leaves++;
  }
  for (const p of Object.values(plant.pitchers)) {
    if (pitcherDecline(plant, p, c) < 1) continue;
    const t = plant.tendrils[p.tendrilId];
    if (t) t.pitcherId = null; // the tendril stays on its leaf, bare
    delete plant.pitchers[p.id];
    out.pitchers++;
  }
  for (const f of Object.values(plant.flowers ?? {})) {
    if (c - f.bornAt >= f.lifespan || !plant.nodes[f.nodeId]) delete plant.flowers[f.id];
  }
  // die-back: a finished side shoot with no leaves and no shoots of its own is dropped whole
  let again = true;
  while (again) {
    again = false;
    for (const id of plant.vineOrder) {
      const v = plant.vines[id];
      if (v.kind === 'main' || v.active || !v.nodeIds.length) continue;
      if (v.nodeIds.some((nid) => plant.nodes[nid].leafId || plant.nodes[nid].branchVineId)) continue;
      for (const nid of v.nodeIds) delete plant.nodes[nid];
      if (v.parentNodeId && plant.nodes[v.parentNodeId]) plant.nodes[v.parentNodeId].branchVineId = null;
      delete plant.vines[id];
      out.vines++;
      again = true;
    }
    if (again) plant.vineOrder = plant.vineOrder.filter((id) => plant.vines[id]);
  }
  for (const f of Object.values(plant.flowers ?? {})) if (!plant.nodes[f.nodeId]) delete plant.flowers[f.id];
  if (out.leaves || out.pitchers || out.vines) {
    invalidateIndex(plant);
    record(plant, { type: 'shed', removed: { vines: out.vines, leaves: out.leaves, pitchers: out.pitchers } });
  }
  return out;
}

/* ---------------------------------------------------------------- pruning */

export interface PruneImpact {
  vineId: string;
  /** Nodes the cut vine keeps (0 = the whole vine goes). */
  keep: number;
  /** Vines removed entirely (side shoots of the removed part, and the vine itself when keep is 0). */
  vineIds: string[];
  nodeIds: string[];
  leaves: number;
  pitchers: number;
}

/**
 * What cutting `vineId` back to `keep` nodes would destroy, or null if the cut
 * is not allowed (nothing beyond it, or it would remove the main vine's base).
 */
export function pruneImpact(plant: Plant, vineId: string, keep: number): PruneImpact | null {
  const vine = plant.vines[vineId];
  if (!vine) return null;
  const min = vine.kind === 'main' ? 2 : 0;
  if (keep < min || keep >= vine.nodeIds.length) return null;
  const nodeIds = vine.nodeIds.slice(keep);
  const vineIds: string[] = keep === 0 ? [vineId] : [];
  for (let i = 0; i < nodeIds.length; i++) {
    const child = plant.nodes[nodeIds[i]].branchVineId;
    if (child && plant.vines[child]) {
      vineIds.push(child);
      nodeIds.push(...plant.vines[child].nodeIds);
    }
  }
  let leaves = 0;
  let pitchers = 0;
  for (const id of nodeIds) {
    const leaf = plant.leaves[`${id}.leaf`];
    if (!leaf) continue;
    leaves++;
    const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
    if (t?.pitcherId && plant.pitchers[t.pitcherId]) pitchers++;
  }
  return { vineId, keep, vineIds, nodeIds, leaves, pitchers };
}

/**
 * Cut a vine back to `keep` nodes. Everything beyond the cut — nodes, leaves,
 * tendrils, pitchers and any side shoots growing from them — is destroyed for
 * good. Nothing that remains is altered. The cut vine never grows again; the
 * freed slot lets the plant start a new shoot at its next growth event.
 */
export function pruneVine(plant: Plant, vineId: string, keep: number): PruneImpact | null {
  const impact = pruneImpact(plant, vineId, keep);
  if (!impact) return null;
  const vine = plant.vines[vineId];
  for (const id of impact.nodeIds) {
    const node = plant.nodes[id];
    const leaf = node.leafId ? plant.leaves[node.leafId] : null;
    if (leaf) {
      const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
      if (t) {
        if (t.pitcherId) delete plant.pitchers[t.pitcherId];
        delete plant.tendrils[t.id];
      }
      delete plant.leaves[leaf.id];
    }
    delete plant.nodes[id];
  }
  for (const id of impact.vineIds) {
    const v = plant.vines[id];
    // a surviving parent node forgets the shoot it carried (its geometry is untouched)
    if (v.parentNodeId && plant.nodes[v.parentNodeId]) plant.nodes[v.parentNodeId].branchVineId = null;
    delete plant.vines[id];
  }
  plant.vineOrder = plant.vineOrder.filter((id) => plant.vines[id]);
  if (keep > 0) {
    vine.nodeIds = vine.nodeIds.slice(0, keep);
    vine.active = false;
    vine.pruned = true;
  }
  for (const f of Object.values(plant.flowers ?? {})) if (!plant.nodes[f.nodeId]) delete plant.flowers[f.id];
  // a light trim wakes one bud; a hard cut wakes two (room permitting)
  plant.pendingShoots += impact.nodeIds.length >= 6 ? 2 : 1;
  plant.regrowVineId = keep > 0 ? vineId : null;
  invalidateIndex(plant);
  record(plant, { type: 'prune', vineId, kept: keep, removed: { vines: impact.vineIds.length, leaves: impact.leaves, pitchers: impact.pitchers } });
  refreshDevelopment(plant);
  return impact;
}

/* --------------------------------------------------------------- supports */

export function addSupport(plant: Plant, kind: SupportKind, x: number): Support {
  const g = plant.genome;
  const tall = Math.round(g.vineLength * g.internodeLength * 0.7);
  const n = plant.scene.supports.reduce((m, s) => Math.max(m, parseInt(s.id.slice(1), 10) + 1), 0);
  const support: Support = { id: `s${n}`, kind, x, height: tall, width: SHELF_WIDTH };
  plant.scene = { ...plant.scene, supports: [...plant.scene.supports, support] };
  refreshGrips(plant);
  record(plant, { type: 'support', note: `add ${kind} ${support.id}` });
  return support;
}

export function updateSupport(plant: Plant, id: string, patch: Partial<Pick<Support, 'x' | 'height' | 'width'>>): void {
  plant.scene = { ...plant.scene, supports: plant.scene.supports.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
  refreshGrips(plant);
}

export function removeSupport(plant: Plant, id: string): void {
  plant.scene = { ...plant.scene, supports: plant.scene.supports.filter((s) => s.id !== id) };
  refreshGrips(plant);
  record(plant, { type: 'support', note: `remove ${id}` });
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
      last = growStep(plant, solver) ?? last;
      plant.nextGrowthAt += 1;
    }
  } else {
    plant.nextGrowthAt += dt;
  }
  plant.clock = end;
  shedDead(plant);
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

/**
 * Keep only the most recent entries of the growth log. The log is a record for the player and the
 * statistics panel; the plant itself never reads it, so forgetting old entries changes nothing that grows.
 */
export function trimHistory(plant: Plant, keep = 400): void {
  if (plant.history.length > keep) plant.history = plant.history.slice(-keep);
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
