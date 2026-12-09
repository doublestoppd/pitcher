import { DATA_FORMAT_VERSION, DEFAULT_SOLVER } from './types';
import { sizeLimitsFor } from './genome';
import { rngFor } from './rng';
import { LEAF_LIFESPAN, PEDESTAL_HEIGHT, PITCHER_LIFESPAN } from './types';
import type { Plant, SolverConfig } from './types';
import { reviveCare } from './care';
import type { Care } from './care';
import { trimHistory } from './growth';
import { refreshGrips } from './solver';
import { SHELF_HEIGHT, SHELF_WIDTH } from './supports';

/** Versioned save file. The plant itself is plain JSON. */
export interface SaveFile {
  kind: 'nepenthes-lab-plant';
  formatVersion: number;
  savedAt: string;
  solver: SolverConfig;
  plant: Plant;
}

const STORAGE_KEY = 'nepenthes-lab:plant';

export function serializePlant(plant: Plant, solver: SolverConfig): string {
  const file: SaveFile = {
    kind: 'nepenthes-lab-plant',
    formatVersion: DATA_FORMAT_VERSION,
    savedAt: new Date().toISOString(),
    solver,
    plant,
  };
  return JSON.stringify(file);
}

/**
 * Stakes, trellis panels and arches are gone: the pot now sits in one wrought-iron stand, which is the support.
 * The stand is one size, so a plant saved with any of the old ones, or with a stand of another size, gets that one. Its stems stay where they
 * grew; a tendril that held a rail that is no longer there lets go.
 */
function toShelf(p: Plant): void {
  // an older plant stood on a shorter pedestal or straight on the table: the stand needs its legs (the floor only moves away)
  p.scene.groundY = Math.max(p.scene.groundY, p.scene.potHeight + PEDESTAL_HEIGHT);
  const s = p.scene.supports;
  if (s.length === 1 && s[0].kind === 'shelf' && s[0].x === 0 && s[0].height === SHELF_HEIGHT && s[0].width === SHELF_WIDTH) return;
  p.scene.supports = [{ id: 's0', kind: 'shelf', x: 0, height: SHELF_HEIGHT, width: SHELF_WIDTH }];
  refreshGrips(p);
}

/** Version 1 -> 2: vine length limits, vine ids that survive pruning, and supports instead of the single trellis line. */
function upgradeToV2(p: Plant): void {
  const limits = sizeLimitsFor(p.genome.habit, p.seed);
  if (typeof p.genome.vineLength !== 'number') p.genome.vineLength = limits.vineLength;
  // an old plant is never forced to shed vines: its limit is at least what it already carries
  if (typeof p.genome.maxVines !== 'number') p.genome.maxVines = Math.max(limits.maxVines, p.vineOrder.length);
  for (const id of p.vineOrder) {
    const v = p.vines[id];
    if (typeof v.maxNodes !== 'number') {
      v.maxNodes = Math.max(v.nodeIds.length, Math.round(p.genome.vineLength * (v.kind === 'main' ? 1 : v.kind === 'basal' ? 0.75 : 0.55)));
      if (v.nodeIds.length >= v.maxNodes) v.active = false;
    }
  }
  if (typeof p.vineCounter !== 'number') p.vineCounter = p.vineOrder.reduce((m, id) => Math.max(m, parseInt(id.slice(1), 10) + 1), 1);
  if (typeof p.pendingShoots !== 'number') p.pendingShoots = 0;
  if (p.regrowVineId === undefined) p.regrowVineId = null;
  const scene = p.scene as Plant['scene'] & { trellisX?: number | null };
  if (!Array.isArray(scene.supports)) {
    const tall = Math.round(p.genome.vineLength * p.genome.internodeLength * 0.9);
    scene.supports = typeof scene.trellisX === 'number' ? [{ id: 's0', kind: 'shelf', x: 0, height: tall, width: SHELF_WIDTH }] : [];
  }
  delete scene.trellisX;
  p.formatVersion = 2;
}

/** Version 2 -> 3: lifespans for leaves and pitchers. An older plant keeps what it has: ageing starts switched off. */
function upgradeToV3(p: Plant): void {
  if (typeof p.ageing !== 'boolean') p.ageing = false;
  if (typeof p.growthCounter !== 'number') p.growthCounter = p.eventCounter;
  for (const l of Object.values(p.leaves)) if (typeof l.lifespan !== 'number') l.lifespan = LEAF_LIFESPAN * rngFor(p.seed, l.id, 'life').range(0.75, 1.3);
  for (const q of Object.values(p.pitchers)) if (typeof q.lifespan !== 'number') q.lifespan = PITCHER_LIFESPAN * rngFor(p.seed, q.id, 'life').range(0.65, 1.3);
  p.formatVersion = 3;
}

/** Version 3 -> 4: pitcher ornaments and the mutation gene. Existing pitchers keep their look: no ornaments, and no mutation unless asked for. */
function upgradeToV4(p: Plant): void {
  if (typeof p.genome.mutation !== 'number') p.genome.mutation = 0;
  if (!p.flowers) p.flowers = {};
  if (!p.genome.ornaments) p.genome.ornaments = { teeth: 0, fangs: 0, hairs: 0, rimWave: 0, neck: 0, lidShape: 'ovate' };
  for (const q of Object.values(p.pitchers)) {
    const s = q.shape;
    if (typeof s.teeth !== 'number') s.teeth = 0;
    if (typeof s.fangs !== 'number') s.fangs = 0;
    if (typeof s.hairs !== 'number') s.hairs = 0;
    if (typeof s.rimWave !== 'number') s.rimWave = s.family === 'flared' ? 0.5 : 0;
    if (typeof s.neck !== 'number') s.neck = 0;
    if (!s.lidShape) s.lidShape = 'ovate';
  }
  p.formatVersion = 4;
}

/** Upgrade hook for older save formats. */
function migrate(file: SaveFile): SaveFile {
  if (file.formatVersion > DATA_FORMAT_VERSION) {
    throw new Error(`Save file is from a newer format (v${file.formatVersion}); this build reads up to v${DATA_FORMAT_VERSION}.`);
  }
  return file;
}

export function deserializePlant(json: string): { plant: Plant; solver: SolverConfig } {
  return revive(JSON.parse(json) as Partial<SaveFile>);
}

function revive(raw: Partial<SaveFile>): { plant: Plant; solver: SolverConfig } {
  if (!raw || raw.kind !== 'nepenthes-lab-plant' || !raw.plant) throw new Error('Not a Nepenthes Lab plant file.');
  const file = migrate(raw as SaveFile);
  const p = file.plant;
  for (const key of ['vines', 'nodes', 'leaves', 'tendrils', 'pitchers'] as const) {
    if (typeof p[key] !== 'object' || p[key] === null) throw new Error(`Plant file is missing "${key}".`);
  }
  if (typeof p.genome.stemZigzag !== 'number') p.genome.stemZigzag = 0; // added in algorithm 0.2.0
  upgradeToV2(p);
  upgradeToV3(p);
  upgradeToV4(p);
  toShelf(p);
  return { plant: p, solver: { ...DEFAULT_SOLVER, ...file.solver } };
}

export function saveToStorage(plant: Plant, solver: SolverConfig): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, serializePlant(plant, solver));
    return true;
  } catch {
    return false;
  }
}

export function loadFromStorage(): { plant: Plant; solver: SolverConfig } | null {
  try {
    const json = localStorage.getItem(STORAGE_KEY);
    return json ? deserializePlant(json) : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------- the game's own save */

const GAME_KEY = 'nepenthes-lab:game';

export interface Game {
  plant: Plant;
  solver: SolverConfig;
  care: Care;
  /** When it was saved (ms since 1970): the plant is owed the time since. */
  savedAt: number;
}

/** Save the plant being looked after, with its care record. Old log entries are dropped first so the save stays small. */
export function saveGame(plant: Plant, solver: SolverConfig, care: Care, now = Date.now()): boolean {
  try {
    trimHistory(plant);
    localStorage.setItem(GAME_KEY, JSON.stringify({ kind: 'nepenthes-lab-plant', formatVersion: DATA_FORMAT_VERSION, savedAt: new Date(now).toISOString(), solver, plant, care }));
    return true;
  } catch {
    return false;
  }
}

export function loadGame(): Game | null {
  try {
    const json = localStorage.getItem(GAME_KEY);
    if (!json) return null;
    const raw = JSON.parse(json) as Partial<SaveFile> & { care?: unknown };
    const { plant, solver } = revive(raw);
    const at = Date.parse(raw.savedAt ?? '');
    return { plant, solver, care: reviveCare(raw.care), savedAt: Number.isFinite(at) ? at : Date.now() };
  } catch {
    return null;
  }
}
