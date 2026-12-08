import type { Mat } from '../engine/geometry';
import type { Sway } from '../engine/pose';
import type { Leaf, Pitcher, Tendril } from '../engine/types';
import { hashString } from '../engine/rng';

/**
 * Pitchers as pendulums. Render-only and, unlike the rest of the ambient
 * motion, not a pure function of time: each pitcher keeps an angle and an
 * angular velocity, so it lags when the stem moves, overshoots and settles.
 *
 * A pitcher hangs from the leaf tip by its tendril. It is pushed by the wind
 * (a slow gust plus turbulence near its own frequency), dragged by the
 * sideways acceleration of the leaf tip it hangs from, and nudged away from a
 * neighbour it would swing into. Heavy pitchers on long tendrils swing slowly,
 * small ones quickly. A pitcher resting on the soil barely moves.
 */

interface State {
  phi: number;
  om: number;
  /** World x of the hang point last frame, and its velocity. */
  tx: number;
  tv: number;
  t: number;
  kick: number;
  phase: number;
  /** World centre and radius this frame (for neighbours). */
  cx: number;
  cy: number;
  r: number;
  /** Centre in the stored rest pose: two pitchers placed close together are not pushed apart for that. */
  rx: number;
  ry: number;
  arm: number;
  seen: number;
}

export class PitcherSwing {
  private states = new Map<string, State>();
  private frame = 0;

  /** Sway to pose this pitcher with, from its current state. `theta` is the turn of the stem frame it is drawn in. */
  sway(leaf: Leaf, tendril: Tendril, pitcher: Pitcher, leafRot: number, theta: number): Sway {
    const s = this.states.get(leaf.id);
    const phi = s?.phi ?? 0;
    const len = Math.hypot(tendril.restOffset.x, tendril.restOffset.y);
    const resting = pitcher.attach.y > -4;
    const dx = len * Math.sin(phi);
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    return {
      leafRot,
      // world-sideways swing, expressed in the (turned) stem frame
      pitcherDx: dx * c,
      pitcherDy: -dx * sn,
      // the pitcher turns with its tendril as it swings, but otherwise stays upright however the stem leans
      pitcherRot: -phi * 0.6 - (resting ? 0 : theta),
      hangRot: resting ? 0 : -theta,
    };
  }

  /** Advance one pitcher. `tip` and `attach` are in the stem frame `m` (null = world). */
  step(leaf: Leaf, tendril: Tendril, pitcher: Pitcher, t: number, wind: number, gust: number, tip: { x: number; y: number }, attach: { x: number; y: number }, m: Mat | undefined): void {
    const wx = m ? m[0] * tip.x + m[2] * tip.y + m[4] : tip.x;
    const ax = m ? m[0] * attach.x + m[2] * attach.y + m[4] : attach.x;
    const ay = m ? m[1] * attach.x + m[3] * attach.y + m[5] : attach.y;
    let s = this.states.get(leaf.id);
    if (!s) {
      s = { phi: 0, om: 0, tx: wx, tv: 0, t, kick: 0, phase: (hashString(leaf.id) % 6283) / 1000, cx: 0, cy: 0, r: 0, rx: 0, ry: 0, arm: 60, seen: 0 };
      this.states.set(leaf.id, s);
    }
    let dt = t - s.t;
    s.t = t;
    s.seen = this.frame;
    s.cx = ax;
    s.cy = ay - pitcher.size * 0.45; // the body stands above the point its tendril joins it
    s.r = pitcher.size * 0.27;
    s.rx = pitcher.attach.x;
    s.ry = pitcher.attach.y - pitcher.size * 0.45;
    if (dt <= 0) return;
    if (dt > 0.2) {
      // back on screen after a gap: no history to differentiate
      s.tx = wx;
      s.tv = 0;
      dt = 0.016;
    }
    // the hang point's velocity is smoothed before it is differentiated again: frame times are uneven
    const v = s.tv + ((wx - s.tx) / dt - s.tv) * Math.min(1, dt * 8);
    const acc = Math.max(-40, Math.min(40, (v - s.tv) / dt));
    s.tx = wx;
    s.tv = v;
    const resting = pitcher.attach.y > -4;
    const arm = Math.hypot(tendril.restOffset.x, tendril.restOffset.y) + pitcher.size * 0.5;
    s.arm = arm;
    const w0 = Math.max(1.3, Math.min(4.2, 2.5 * Math.sqrt(70 / arm)));
    const zeta = resting ? 0.9 : 0.11;
    // wind: a steady lean with the gust, plus turbulence around the pendulum's own frequency
    const push = resting
      ? 0
      : wind * ((gust - 0.5) * 0.035 + 0.0045 * Math.sin(t * w0 * 0.93 + s.phase) + 0.003 * Math.sin(t * w0 * 1.21 + s.phase * 1.7) + 0.008 * Math.sin(t * 0.61 + s.phase * 0.4));
    const steps = dt > 0.03 ? 2 : 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const alpha = -w0 * w0 * (s.phi - push) - 2 * zeta * w0 * s.om - (resting ? 0 : acc / arm) + s.kick;
      s.om += alpha * h;
      s.phi += s.om * h;
    }
    s.kick = 0;
    if (s.phi > 0.45 || s.phi < -0.45) {
      s.phi = Math.max(-0.45, Math.min(0.45, s.phi));
      s.om *= -0.3;
    }
  }

  /** After all pitchers have stepped: push apart any two that have swung into each other. */
  separate(): void {
    const live: State[] = [];
    for (const [id, s] of this.states) {
      if (s.seen === this.frame) live.push(s);
      else if (this.frame - s.seen > 600) this.states.delete(id);
    }
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      for (let j = i + 1; j < live.length; j++) {
        const b = live[j];
        const dx = b.cx - a.cx;
        if (Math.abs(dx) > a.r + b.r) continue;
        const dy = b.cy - a.cy;
        const d = Math.hypot(dx, dy);
        // only the part of the overlap that the motion added counts
        const over = Math.min(a.r + b.r, Math.hypot(b.rx - a.rx, b.ry - a.ry)) - d;
        if (over <= 0) continue;
        const dir = dx >= 0 ? 1 : -1;
        // A soft buffer, scaled by each pendulum's length so it is no stiffer than gravity
        // (a hard one, answered a frame late, would pump the swing up instead of stopping it),
        // and the touch itself takes some of the motion away.
        a.kick -= dir * Math.min(2.5, (over / a.arm) * 10);
        b.kick += dir * Math.min(2.5, (over / b.arm) * 10);
        a.om *= 0.92;
        b.om *= 0.92;
      }
    }
    this.frame++;
  }

  reset(): void {
    this.states.clear();
  }
}
