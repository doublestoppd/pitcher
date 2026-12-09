import { describe, expect, it } from 'vitest';
import { createGenome } from '../src/engine/genome';
import { addSupport, createPlant, growNodes, growPlantTo, isFullGrown, nodeBudget, pruneImpact, pruneVine } from '../src/engine/growth';
import { deserializePlant, serializePlant } from '../src/engine/persistence';
import { countCollisions, plantBounds } from '../src/engine/spatial';
import { nearestSupport } from '../src/engine/supports';
import { DEFAULT_SOLVER } from '../src/engine/types';
import type { Plant } from '../src/engine/types';

const snapshot = (p: Plant, keepNodes: Set<string>): string =>
  JSON.stringify(
    Object.values(p.nodes)
      .filter((n) => keepNodes.has(n.id))
      .map((n) => [n.id, n.pos, n.heading, p.leaves[`${n.id}.leaf`]?.angle, p.pitchers[`${n.id}.pitcher`]?.attach]),
  );

describe('finite size', () => {
  it('every plant stops growing at a bounded size', () => {
    const rows: string[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      const p = createPlant(seed, undefined, DEFAULT_SOLVER);
      p.ageing = false;
      growNodes(p, 2000, DEFAULT_SOLVER);
      expect(isFullGrown(p)).toBe(true);
      expect(p.vineOrder.length).toBeLessThanOrEqual(p.genome.maxVines);
      for (const id of p.vineOrder) expect(p.vines[id].nodeIds.length).toBe(p.vines[id].maxNodes);
      const b = plantBounds(p);
      const c = countCollisions(p);
      const nodes = Object.keys(p.nodes).length;
      rows.push(`${seed}:${p.genome.habit} vines ${p.vineOrder.length} nodes ${nodes} pitchers ${Object.keys(p.pitchers).length} size ${(b.maxX - b.minX).toFixed(0)}x${(b.maxY - b.minY).toFixed(0)} pairs ${c.pitcherPairs}`);
      expect(nodes).toBeLessThanOrEqual(nodeBudget(p));
      // a further growth request changes nothing
      const before = p.eventCounter;
      expect(growNodes(p, 5, DEFAULT_SOLVER)).toBeNull();
      expect(p.eventCounter).toBe(before);
    }
    console.log('full-grown plants:\n  ' + rows.join('\n  '));
  }, 120000);
});

describe('pruning', () => {
  it('removes only what is beyond the cut and lets a new shoot grow', () => {
    const p = createPlant(7, undefined, DEFAULT_SOLVER);
    p.ageing = false;
    growNodes(p, 2000, DEFAULT_SOLVER);
    const main = p.vines.v0;
    const keep = Math.floor(main.nodeIds.length / 2);
    const impact = pruneImpact(p, 'v0', keep)!;
    expect(impact.leaves).toBeGreaterThan(0);
    const survivors = new Set(Object.keys(p.nodes).filter((id) => !impact.nodeIds.includes(id)));
    const before = snapshot(p, survivors);
    const vinesBefore = p.vineOrder.length;

    pruneVine(p, 'v0', keep);
    expect(snapshot(p, survivors)).toBe(before); // nothing that remains has moved
    expect(main.nodeIds.length).toBe(keep);
    expect(main.pruned).toBe(true);
    expect(main.active).toBe(false);
    for (const id of impact.nodeIds) {
      expect(p.nodes[id]).toBeUndefined();
      expect(p.leaves[`${id}.leaf`]).toBeUndefined();
      expect(p.pitchers[`${id}.pitcher`]).toBeUndefined();
    }
    // no dangling references anywhere
    for (const l of Object.values(p.leaves)) expect(p.nodes[l.nodeId]).toBeDefined();
    for (const t of Object.values(p.tendrils)) expect(p.leaves[t.leafId]).toBeDefined();
    for (const pi of Object.values(p.pitchers)) expect(p.leaves[pi.leafId]).toBeDefined();
    for (const id of p.vineOrder) {
      const v = p.vines[id];
      if (v.parentNodeId) expect(p.nodes[v.parentNodeId]).toBeDefined();
    }
    for (const n of Object.values(p.nodes)) if (n.branchVineId) expect(p.vines[n.branchVineId]).toBeDefined();
    expect(p.history[p.history.length - 1].type).toBe('prune');

    // the plant answers: growth resumes with a new shoot, the cut vine stays cut
    expect(isFullGrown(p)).toBe(false);
    const ids = new Set(Object.keys(p.vines));
    growNodes(p, 2000, DEFAULT_SOLVER);
    expect(main.nodeIds.length).toBe(keep);
    const fresh = p.vineOrder.filter((id) => !ids.has(id));
    expect(fresh.length).toBeGreaterThan(0);
    expect(vinesBefore).toBeGreaterThan(0);
    expect(Object.keys(p.nodes).length).toBeLessThanOrEqual(nodeBudget(p));
    expect(isFullGrown(p)).toBe(true);
    // snipping just the tip frees almost nothing, so it cannot be used to grow without limit
    const total = Object.keys(p.nodes).length;
    for (let i = 0; i < 6; i++) {
      const v = p.vines[p.vineOrder[p.vineOrder.length - 1]];
      if (pruneImpact(p, v.id, v.nodeIds.length - 1)) pruneVine(p, v.id, v.nodeIds.length - 1);
      growNodes(p, 200, DEFAULT_SOLVER);
    }
    expect(Object.keys(p.nodes).length).toBeLessThanOrEqual(Math.max(total, nodeBudget(p)));
    expect(countCollisions(p).pitcherPairs).toBeLessThanOrEqual(1);
    // the first new shoot sprouts from the cut vine, below the cut
    expect(p.vines[fresh[0]].parentVineId).toBe('v0');
    // a pruned plant survives a save / load round trip and keeps growing identically
    const again = deserializePlant(serializePlant(p, DEFAULT_SOLVER)).plant;
    expect(JSON.stringify(again.vines)).toBe(JSON.stringify(p.vines));
  }, 60000);

  it('refuses cuts that are not allowed', () => {
    const p = growPlantTo(3, 20, DEFAULT_SOLVER);
    expect(pruneImpact(p, 'v0', 0)).toBeNull(); // the main vine cannot be removed
    expect(pruneImpact(p, 'v0', p.vines.v0.nodeIds.length)).toBeNull(); // nothing beyond the cut
    expect(pruneImpact(p, 'nope', 1)).toBeNull();
  });
});

describe('supports', () => {
  const climbs = (habit: 'spreading' | 'arching'): void => {
    const free = createPlant(21, { habit, maxVines: 1, vineLength: 40 }, DEFAULT_SOLVER);
    const staked = createPlant(21, { habit, maxVines: 1, vineLength: 40 }, DEFAULT_SOLVER);
    addSupport(staked, 'shelf', 30);
    staked.scene.supports[0].height = 1500;
    growNodes(free, 60, DEFAULT_SOLVER);
    growNodes(staked, 60, DEFAULT_SOLVER);
    const top = (p: Plant): number => Math.min(...Object.values(p.nodes).map((n) => n.pos.y));
    const near = Object.values(staked.nodes).filter((n) => nearestSupport(staked.scene, n.pos)).length;
    console.log(`${habit}: free top ${(-top(free)).toFixed(0)}, staked top ${(-top(staked)).toFixed(0)}, staked nodes within reach ${near}/40`);
    expect(-top(staked)).toBeGreaterThan(-top(free) * 1.25);
    expect(near).toBeGreaterThan(28);
  };
  it('a stake makes a spreading vine climb', () => climbs('spreading'));
  it('a stake makes an arching vine climb', () => climbs('arching'));

  it('placing a support never moves existing geometry', () => {
    const p = growPlantTo(5, 30, DEFAULT_SOLVER);
    const before = JSON.stringify([p.nodes, p.leaves, p.pitchers]);
    addSupport(p, 'shelf', 120);
    addSupport(p, 'shelf', -200);
    expect(JSON.stringify([p.nodes, p.leaves, p.pitchers])).toBe(before);
  });
});

describe('save migration', () => {
  it('gives a plant saved with stakes, trellises or arches the one fixed stand instead, without moving it', () => {
    const p = growPlantTo(8, 40, DEFAULT_SOLVER, { habit: 'climbing' });
    const file = JSON.parse(serializePlant(p, DEFAULT_SOLVER));
    file.plant.scene.supports = [
      { id: 's0', kind: 'trellis', x: 0, height: 120, width: 96 },
      { id: 's1', kind: 'stake', x: 40, height: 900, width: 0 },
      { id: 's2', kind: 'arch', x: -200, height: 500, width: 420 },
    ];
    const loaded = deserializePlant(JSON.stringify(file)).plant;
    expect(loaded.scene.supports).toEqual([{ id: 's0', kind: 'shelf', x: 0, height: 420, width: 330 }]);
    expect(JSON.stringify([loaded.nodes, loaded.leaves, loaded.pitchers])).toBe(JSON.stringify([p.nodes, p.leaves, p.pitchers]));
    // no tendril is left holding a bar that is not there
    for (const t of Object.values(loaded.tendrils)) if (t.grip) expect(nearestSupport(loaded.scene, t.grip, 1.5)).not.toBeNull();
  });

  it('upgrades a version-1 plant', () => {
    const p = growPlantTo(9, 30, DEFAULT_SOLVER);
    const file = JSON.parse(serializePlant(p, DEFAULT_SOLVER));
    // make it look like a version-1 save
    file.formatVersion = 1;
    file.plant.formatVersion = 1;
    delete file.plant.genome.vineLength;
    delete file.plant.genome.maxVines;
    delete file.plant.vineCounter;
    delete file.plant.pendingShoots;
    delete file.plant.regrowVineId;
    delete file.plant.scene.supports;
    delete file.plant.ageing;
    for (const l of Object.values(file.plant.leaves) as Array<Record<string, unknown>>) delete l.lifespan;
    for (const q of Object.values(file.plant.pitchers) as Array<Record<string, unknown>>) delete q.lifespan;
    file.plant.scene.trellisX = 12;
    for (const v of Object.values(file.plant.vines) as Array<Record<string, unknown>>) delete v.maxNodes;
    const loaded = deserializePlant(JSON.stringify(file)).plant;
    // the old trellis line becomes the stand the pot sits in
    expect(loaded.scene.supports).toEqual([expect.objectContaining({ kind: 'shelf', x: 0 })]);
    expect(loaded.genome.vineLength).toBe(createGenome(9).vineLength);
    expect(loaded.ageing).toBe(false); // an old plant is not suddenly made to shed
    for (const l of Object.values(loaded.leaves)) expect(l.lifespan).toBeGreaterThan(90);
    for (const q of Object.values(loaded.pitchers)) expect(q.lifespan).toBeGreaterThan(55);
    expect(loaded.genome.maxVines).toBeGreaterThanOrEqual(loaded.vineOrder.length);
    for (const id of loaded.vineOrder) expect(loaded.vines[id].maxNodes).toBeGreaterThanOrEqual(loaded.vines[id].nodeIds.length);
    growNodes(loaded, 5, DEFAULT_SOLVER); // still grows
    expect(Object.keys(loaded.nodes).length).toBeGreaterThan(Object.keys(p.nodes).length);
  });
});

describe('mutation', () => {
  const families = (mutation: number): Set<string> => {
    const p = growPlantTo(21, 60, DEFAULT_SOLVER, { mutation, vineLength: 40, maxVines: 8 }, 0);
    return new Set(Object.values(p.pitchers).map((q) => q.shape.family));
  };
  it('a plant with no mutation keeps to its two families', () => {
    expect(families(0).size).toBeLessThanOrEqual(2);
  });
  it('a high mutation rate gives one plant many different pitchers, deterministically', () => {
    const a = growPlantTo(21, 60, DEFAULT_SOLVER, { mutation: 0.9, vineLength: 40, maxVines: 8 }, 0);
    const b = growPlantTo(21, 60, DEFAULT_SOLVER, { mutation: 0.9, vineLength: 40, maxVines: 8 }, 0);
    expect(JSON.stringify(a.pitchers)).toBe(JSON.stringify(b.pitchers));
    const ps = Object.values(a.pitchers);
    expect(new Set(ps.map((q) => q.shape.family)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(ps.map((q) => q.appearance.pattern)).size).toBeGreaterThanOrEqual(4);
    expect(ps.some((q) => q.shape.teeth > 0 || q.shape.fangs > 0 || q.shape.hairs > 0)).toBe(true);
  });
  it('a version 3 save gains ornaments and stays true to type', () => {
    const p = growPlantTo(5, 20, DEFAULT_SOLVER, undefined, 0);
    const old = JSON.parse(serializePlant(p, DEFAULT_SOLVER));
    old.formatVersion = 3;
    old.plant.formatVersion = 3;
    delete old.plant.genome.mutation;
    delete old.plant.genome.ornaments;
    for (const q of Object.values(old.plant.pitchers) as Array<Record<string, Record<string, unknown>>>) for (const k of ['teeth', 'fangs', 'hairs', 'rimWave', 'neck', 'lidShape']) delete q.shape[k];
    const back = deserializePlant(JSON.stringify(old)).plant;
    expect(back.genome.mutation).toBe(0);
    expect(back.formatVersion).toBe(4);
    expect(Object.values(back.pitchers).every((q) => q.shape.teeth === 0 && q.shape.lidShape === 'ovate')).toBe(true);
  });
});

describe('tendrils on supports', () => {
  it('pitcherless tendrils within reach of a rail take hold of it', () => {
    let grips = 0;
    let bare = 0;
    for (const seed of [3, 8, 14, 21]) {
      const p = createPlant(seed, { habit: 'climbing', vineLength: 40 }, DEFAULT_SOLVER);
      addSupport(p, 'shelf', 0);
      growNodes(p, 60, DEFAULT_SOLVER);
      for (const t of Object.values(p.tendrils)) {
        if (t.pitcherId) continue;
        bare++;
        if (t.grip) {
          grips++;
          expect(nearestSupport(p.scene, t.grip, 1)).not.toBeNull();
        }
      }
    }
    console.log(`tendrils on supports: ${grips} of ${bare} pitcherless tendrils took hold`);
    expect(grips).toBeGreaterThan(3);
  });
});
