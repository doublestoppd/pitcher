import { hashString } from '../engine/rng';
import type { Sway } from '../engine/pose';

/**
 * Ambient motion. Pure functions of time and organ id: a leaf rotates very
 * slightly about its stem attachment, and its pitcher swings like a slow
 * pendulum below the (moving) leaf tip. Poses are recomputed top-down each
 * frame through engine/pose.chainPose, so attachments cannot separate.
 */

const phaseCache = new Map<string, number>();
function phase(id: string): number {
  let p = phaseCache.get(id);
  if (p === undefined) {
    p = (hashString(id) % 6283) / 1000;
    phaseCache.set(id, p);
  }
  return p;
}

export function swayFor(leafId: string, t: number, leafLength: number, amount = 1): Sway {
  const p = phase(leafId);
  const breeze = Math.sin(t * 0.23 + p * 0.3) * 0.5 + 0.5; // slow shared gusts
  const leafRot = (Math.sin(t * 0.62 + p) * 0.6 + Math.sin(t * 1.17 + p * 1.7) * 0.4) * 0.011 * (0.5 + breeze) * amount;
  const swing = Math.sin(t * 0.85 + p * 1.3 + 0.8);
  return {
    leafRot,
    pitcherDx: swing * leafLength * 0.012 * (0.5 + breeze) * amount,
    pitcherRot: Math.sin(t * 0.85 + p * 1.3) * 0.022 * (0.5 + breeze) * amount,
  };
}
