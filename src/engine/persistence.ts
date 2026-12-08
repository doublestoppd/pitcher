import { DATA_FORMAT_VERSION, DEFAULT_SOLVER } from './types';
import type { Plant, SolverConfig } from './types';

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

/** Upgrade hook for older save formats. Only version 1 exists so far. */
function migrate(file: SaveFile): SaveFile {
  if (file.formatVersion > DATA_FORMAT_VERSION) {
    throw new Error(`Save file is from a newer format (v${file.formatVersion}); this build reads up to v${DATA_FORMAT_VERSION}.`);
  }
  return file;
}

export function deserializePlant(json: string): { plant: Plant; solver: SolverConfig } {
  const raw = JSON.parse(json) as Partial<SaveFile>;
  if (!raw || raw.kind !== 'nepenthes-lab-plant' || !raw.plant) throw new Error('Not a Nepenthes Lab plant file.');
  const file = migrate(raw as SaveFile);
  const p = file.plant;
  for (const key of ['vines', 'nodes', 'leaves', 'tendrils', 'pitchers'] as const) {
    if (typeof p[key] !== 'object' || p[key] === null) throw new Error(`Plant file is missing "${key}".`);
  }
  if (typeof p.genome.stemZigzag !== 'number') p.genome.stemZigzag = 0; // added in algorithm 0.2.0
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
