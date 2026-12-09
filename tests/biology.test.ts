import { describe, expect, it } from 'vitest';
import { addSupport, createPlant, growNodes, pruneVine, removeSupport, updateSupport } from '../src/engine/growth';
import { deserializePlant, serializePlant } from '../src/engine/persistence';
import { nearestSupport } from '../src/engine/supports';
import { DEFAULT_SOLVER } from '../src/engine/types';
import type { Plant } from '../src/engine/types';

const grow = (seed: number, events: number, patch: Parameters<typeof createPlant>[1], prep?: (p: Plant) => void): Plant => {
  const p = createPlant(seed, patch, DEFAULT_SOLVER);
  prep?.(p);
  growNodes(p, events, DEFAULT_SOLVER);
  return p;
};

describe('light', () => {
  it('leaves and stems lean toward the side the light comes from', () => {
    let leftX = 0;
    let rightX = 0;
    let leftLeaf = 0;
    let rightLeaf = 0;
    for (const seed of [2, 5, 9, 12, 17, 23]) {
      // without the stand: a stem that takes hold of one of its rods follows the rod, not the light
      const bare = (p: Plant, light: number): void => {
        for (const s of [...p.scene.supports]) removeSupport(p, s.id);
        p.scene.light = light;
      };
      const a = grow(seed, 40, { habit: 'upright' }, (p) => bare(p, -60));
      const b = grow(seed, 40, { habit: 'upright' }, (p) => bare(p, 60));
      const top = (p: Plant): number => p.nodes[p.vines.v0.nodeIds[p.vines.v0.nodeIds.length - 1]].pos.x;
      const lean = (p: Plant): number => Object.values(p.leaves).reduce((s, l) => s + Math.cos(l.angle), 0) / Object.keys(p.leaves).length;
      leftX += top(a);
      rightX += top(b);
      leftLeaf += lean(a);
      rightLeaf += lean(b);
    }
    console.log(`light: mean tip x ${(leftX / 6).toFixed(0)} lit from the left, ${(rightX / 6).toFixed(0)} from the right; mean leaf direction ${(leftLeaf / 6).toFixed(3)} vs ${(rightLeaf / 6).toFixed(3)}`);
    expect(leftX).toBeLessThan(rightX);
    expect(leftLeaf).toBeLessThan(rightLeaf);
  });
});

describe('seeking supports', () => {
  it('a climber reaches a stake that stands out of its normal reach', () => {
    let found = 0;
    const seeds = [3, 8, 14, 21, 30, 41];
    for (const seed of seeds) {
      const p = grow(seed, 45, { habit: 'climbing', vineLength: 40 }, (q) => {
        for (const s of q.scene.supports) removeSupport(q, s.id);
        addSupport(q, 'shelf', 150);
      });
      const main = p.vines.v0.nodeIds.map((id) => p.nodes[id]);
      if (main.filter((n) => nearestSupport(p.scene, n.pos, 30)).length >= 5) found++;
    }
    console.log(`seeking: ${found} of ${seeds.length} climbers found a stake 150 units to the side`);
    expect(found).toBeGreaterThanOrEqual(4);
  });
});

describe('transition pitchers', () => {
  it('pitchers near the change from lower to upper mix the two forms', () => {
    let mixed = 0;
    let zone = 0;
    for (const seed of [1, 4, 6, 10, 13, 19, 22, 27]) {
      const p = grow(seed, 40, { mutation: 0 });
      const g = p.genome;
      for (const q of Object.values(p.pitchers)) {
        const o = p.nodes[p.leaves[q.leafId].nodeId].ontogeny;
        const d = o - g.upperTransition;
        const pure = (q.morph === 'lower' && q.shape.family === g.lowerFamily) || (q.morph === 'upper' && q.shape.family === g.upperFamily);
        if (d >= -2 && d < 2) {
          zone++;
          // an upper pitcher that still has wings, or one form's shape on the other's body
          if (!pure || (q.morph === 'upper' && q.shape.wingWidth > 0)) mixed++;
        } else {
          expect(q.morph).toBe(d >= 0 ? 'upper' : 'lower');
          expect(q.shape.family).toBe(d >= 0 ? g.upperFamily : g.lowerFamily);
        }
      }
    }
    console.log(`transition: ${mixed} of ${zone} pitchers in the zone show both forms`);
    expect(mixed).toBeGreaterThan(0);
  });
});

describe('flowering', () => {
  it('mature vines flower, one spike per vine, and spikes are shed and survive a save', () => {
    let born = 0;
    let most = 0;
    for (const seed of [2, 7, 11, 16]) {
      const p = createPlant(seed, { habit: 'upright' }, DEFAULT_SOLVER);
      p.ageing = true;
      for (let i = 0; i < 150; i++) {
        growNodes(p, 1, DEFAULT_SOLVER);
        const perVine = new Map<string, number>();
        for (const f of Object.values(p.flowers)) {
          perVine.set(f.vineId, (perVine.get(f.vineId) ?? 0) + 1);
          expect(p.nodes[f.nodeId]).toBeDefined();
          expect(p.clock - f.bornAt).toBeLessThan(f.lifespan + 1.01);
          expect(p.nodes[f.nodeId].ontogeny).toBeGreaterThanOrEqual(p.genome.upperTransition + 2);
        }
        for (const n of perVine.values()) expect(n).toBe(1);
        most = Math.max(most, Object.keys(p.flowers).length);
      }
      born += p.history.filter((e) => e.type === 'flower').length;
      const sexes = new Set(Object.values(p.flowers).map((f) => f.sex));
      expect(sexes.size).toBeLessThanOrEqual(1);
      const back = deserializePlant(serializePlant(p, DEFAULT_SOLVER)).plant;
      expect(back.flowers).toEqual(p.flowers);
    }
    console.log(`flowering: ${born} spikes over 4 plants in 150 plastochrons, at most ${most} at once`);
    expect(born).toBeGreaterThan(3);
  });

  it('a spike goes with the stem it stands on when that is pruned', () => {
    for (const seed of [2, 7, 11, 16, 20, 25]) {
      const p = createPlant(seed, { habit: 'upright' }, DEFAULT_SOLVER);
      for (let i = 0; i < 80 && !Object.keys(p.flowers).length; i++) growNodes(p, 1, DEFAULT_SOLVER);
      const f = Object.values(p.flowers)[0];
      if (!f) continue;
      const vine = p.vines[f.vineId];
      const at = vine.nodeIds.indexOf(f.nodeId);
      if (at < 1) continue;
      pruneVine(p, vine.id, at);
      expect(p.flowers[f.id]).toBeUndefined();
      return;
    }
    throw new Error('no plant flowered');
  });
});

describe('tendril grips follow the supports', () => {
  it('lets go when the rail is taken away and takes hold when one arrives', () => {
    const p = createPlant(8, { habit: 'climbing', vineLength: 40 }, DEFAULT_SOLVER);
    const trellis = addSupport(p, 'shelf', 0);
    growNodes(p, 60, DEFAULT_SOLVER);
    const held = Object.values(p.tendrils).filter((t) => t.grip);
    expect(held.length).toBeGreaterThan(0);
    const stems = JSON.stringify(Object.values(p.nodes).map((n) => [n.pos, n.heading]));
    const leaves = JSON.stringify(Object.values(p.leaves).map((l) => [l.base, l.angle]));
    const pitchers = JSON.stringify(Object.values(p.pitchers).map((q) => [q.attach, q.tilt]));
    updateSupport(p, trellis.id, { x: 2000 });
    for (const s of [...p.scene.supports]) if (s.id !== trellis.id) removeSupport(p, s.id);
    const after = Object.values(p.tendrils).filter((t) => t.grip);
    for (const t of after) expect(nearestSupport(p.scene, t.grip!, 1.5)).not.toBeNull();
    expect(after.length).toBe(0);
    // a released tendril hangs with a curl again
    for (const t of held) expect(p.tendrils[t.id].coil).not.toBeNull();
    updateSupport(p, trellis.id, { x: 0 });
    const again = Object.values(p.tendrils).filter((t) => t.grip);
    console.log(`grips: ${held.length} held, 0 after the supports left, ${again.length} after the trellis came back`);
    expect(again.length).toBeGreaterThan(0);
    // nothing but tendrils changed
    expect(JSON.stringify(Object.values(p.nodes).map((n) => [n.pos, n.heading]))).toBe(stems);
    expect(JSON.stringify(Object.values(p.leaves).map((l) => [l.base, l.angle]))).toBe(leaves);
    expect(JSON.stringify(Object.values(p.pitchers).map((q) => [q.attach, q.tilt]))).toBe(pitchers);
  });
});
