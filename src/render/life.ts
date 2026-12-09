import { applyMat } from '../engine/geometry';
import { buildPitcherGeom } from '../engine/pitcherShape';
import { chainPose, pitcherDecline, pitcherDevAt } from '../engine/pose';
import { Rng } from '../engine/rng';
import { plantBounds } from '../engine/spatial';
import type { Plant, Vec } from '../engine/types';

/**
 * Small life around the plant: flies that visit pitcher mouths, drops that
 * gather and fall, dust drifting in the light. Purely decorative and
 * render-only — nothing is caught, nothing feeds the plant, and none of it is
 * saved. The elements are created and moved imperatively inside one group, so
 * React never re-renders for them.
 */

const NS = 'http://www.w3.org/2000/svg';
const FLIES = 2;
const DROPS = 3;
const MOTES = 7;

interface Fly {
  g: SVGGElement;
  wings: SVGEllipseElement[];
  from: Vec;
  to: Vec;
  /** Time the current visit started and when the next one is due. */
  t0: number;
  next: number;
  phase: number;
  speed: number;
  radius: number;
  x: number;
  y: number;
}

interface Drop {
  bead: SVGEllipseElement;
  ring: SVGEllipseElement;
  src: Vec;
  floor: number;
  /** Start of the current cycle (bead forming), or the time to start the next. */
  t0: number;
  quiet: boolean;
  landed: boolean;
  /** Pause before this drop forms again. */
  wait: number;
}

interface Mote {
  el: SVGCircleElement;
  x: number;
  y: number;
  phase: number;
  r: number;
}

export interface LifeEvents {
  /** A drop landed at world x with strength 0..1. */
  onDrip?: (x: number, strength: number) => void;
}

export class Life {
  private flies: Fly[] = [];
  private drops: Drop[] = [];
  private motes: Mote[] = [];
  private rng = new Rng(Math.floor(Math.random() * 1e9));
  private mouths: Vec[] = [];
  private tips: Vec[] = [];
  private mouthsAt = -1;
  private plantKey = '';
  private motesAt = -1;
  private written = new Map<Element, Record<string, string>>();

  /**
   * Write an attribute, but only when its value has changed. Most of what is here moves too slowly to change
   * on every frame, and a frame in which nothing is written costs the browser nothing: any write at all has
   * it go over the layer again.
   */
  private put(el: Element, name: string, value: string): void {
    let was = this.written.get(el);
    if (!was) this.written.set(el, (was = {}));
    if (was[name] === value) return;
    was[name] = value;
    el.setAttribute(name, value);
  }

  constructor(private root: SVGGElement) {
    const make = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: Element = root): SVGElementTagNameMap[K] => {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      parent.appendChild(el);
      return el;
    };
    for (let i = 0; i < MOTES; i++) {
      this.motes.push({ el: make('circle', { r: 1, fill: '#fff8dc', opacity: 0 }), x: 0, y: 0, phase: this.rng.next() * 6.28, r: 0.7 + this.rng.next() * 1.1 });
    }
    for (let i = 0; i < DROPS; i++) {
      const ring = make('ellipse', { fill: 'none', stroke: '#f4f8f4', 'stroke-width': 0.6, opacity: 0 });
      const bead = make('ellipse', { fill: '#e8f3f1', stroke: '#8fa9a6', 'stroke-width': 0.25, opacity: 0 });
      this.drops.push({ bead, ring, src: { x: 0, y: 0 }, floor: 0, t0: -1, quiet: true, landed: true, wait: 0 });
    }
    for (let i = 0; i < FLIES; i++) {
      const g = make('g', { opacity: 0 });
      const wings = [make('ellipse', { cx: -0.4, cy: -1, rx: 1.5, ry: 0.8, fill: '#e9f0ee', opacity: 0.55 }, g), make('ellipse', { cx: -0.4, cy: 1, rx: 1.5, ry: 0.8, fill: '#e9f0ee', opacity: 0.55 }, g)];
      make('ellipse', { rx: 1.5, ry: 0.85, fill: '#26221c' }, g);
      make('circle', { cx: 1.3, r: 0.6, fill: '#5b2a22' }, g);
      this.flies.push({ g, wings, from: { x: 0, y: 0 }, to: { x: 0, y: 0 }, t0: 0, next: 0, phase: this.rng.next() * 6.28, speed: 2.2 + this.rng.next() * 1.6, radius: 10 + this.rng.next() * 12, x: 0, y: 0 });
    }
  }

  dispose(): void {
    while (this.root.firstChild) this.root.removeChild(this.root.firstChild);
    this.written.clear();
  }

  /** Mouths of open, living pitchers and the low points drops fall from. Refreshed every few seconds. */
  private survey(plant: Plant, clock: number, t: number): void {
    const key = `${plant.id}|${plant.eventCounter}`;
    if (key === this.plantKey && t - this.mouthsAt < 4) return;
    const fresh = key !== this.plantKey;
    this.plantKey = key;
    this.mouthsAt = t;
    this.mouths = [];
    this.tips = [];
    for (const leaf of Object.values(plant.leaves)) {
      if (leaf.bornAt > clock - 2) continue;
      const c = chainPose(plant, leaf, clock);
      const tendril = c.tendrilPts;
      if (tendril && tendril.length) this.tips.push(tendril.reduce((a, b) => (b.y > a.y ? b : a)));
      const pid = c.tendril?.pitcherId;
      const p = pid ? plant.pitchers[pid] : null;
      if (!p || !c.matrix || pitcherDevAt(p, clock) < 0.93 || pitcherDecline(plant, p, clock) > 0.4) continue;
      this.mouths.push(applyMat(c.matrix, buildPitcherGeom(p.shape).mouth.c));
    }
    if (fresh) {
      const b = plantBounds(plant);
      for (const m of this.motes) {
        m.x = b.minX - 80 + this.rng.next() * (b.maxX - b.minX + 160);
        m.y = b.minY - 60 + this.rng.next() * (b.maxY - b.minY);
      }
      for (const f of this.flies) f.next = 0;
      for (const d of this.drops) {
        d.landed = true;
        d.t0 = t + this.rng.next() * 6;
      }
    }
  }

  /** `t` seconds. `view` is the visible world rectangle and zoom, used only to judge how loud a fly is. */
  step(t: number, plant: Plant, clock: number, wind: number, view: { cx: number; cy: number; k: number }, events: LifeEvents, ground = plant.scene.groundY): number {
    this.survey(plant, clock, t);

    // dust: slow drift, a slow twinkle. A mote crosses at most some seven units a second, which from far away is
    // a fraction of a pixel a frame: the motes are moved together, as often as it takes for the fastest to have
    // gone about a third of a pixel (every frame close up, ten times a second with the whole plant in view).
    const every = Math.min(0.1, 0.3 / (7 * Math.max(0.01, view.k)));
    if (t - this.motesAt >= every - 0.004 || t < this.motesAt) {
      this.motesAt = t;
      for (const m of this.motes) {
        const x = m.x + Math.sin(t * 0.11 + m.phase) * 40 + t * 2 * wind;
        const span = 1400;
        const wx = ((((x - m.x + span / 2) % span) + span) % span) - span / 2 + m.x;
        this.put(m.el, 'cx', wx.toFixed(1));
        this.put(m.el, 'cy', (m.y + Math.sin(t * 0.17 + m.phase * 2) * 26).toFixed(1));
        this.put(m.el, 'r', m.r.toFixed(2));
        this.put(m.el, 'opacity', (0.22 + 0.22 * Math.sin(t * 0.5 + m.phase * 3)).toFixed(2));
      }
    }

    // flies: loiter round one mouth, then cross to another
    let loud = 0;
    const want = Math.min(FLIES, Math.ceil(this.mouths.length / 10));
    // a fly is three units long: from far away it is a black speck in mid-air, like dirt on the screen
    const seen = Math.max(0, Math.min(1, (view.k - 0.9) / 0.6));
    this.flies.forEach((f, i) => {
      if (i >= want) {
        this.put(f.g, 'opacity', '0');
        return;
      }
      if (t >= f.next) {
        f.from = f.next === 0 ? this.rng.pick(this.mouths) : { x: f.x, y: f.y };
        f.to = this.rng.pick(this.mouths);
        f.t0 = t;
        f.next = t + 7 + this.rng.next() * 12;
      }
      const u = Math.min(1, (t - f.t0) / 2.6);
      const e = u * u * (3 - 2 * u);
      // now and then it settles on the rim for a moment
      const settle = Math.max(0, Math.sin(t * 0.21 + f.phase * 5) - 0.86) * 7;
      const rad = f.radius * (1 - Math.min(1, settle)) * (1 + 1.2 * Math.sin(Math.PI * e));
      const a = t * f.speed + f.phase;
      const x = f.from.x + (f.to.x - f.from.x) * e + Math.cos(a) * rad + Math.cos(a * 2.7) * rad * 0.3;
      const y = f.from.y + (f.to.y - f.from.y) * e - 7 * (1 - Math.min(1, settle)) + Math.sin(a * 1.3) * rad * 0.55 + Math.sin(a * 3.1) * rad * 0.2;
      const heading = Math.atan2(y - f.y, x - f.x);
      f.x = x;
      f.y = y;
      this.put(f.g, 'opacity', (0.9 * seen).toFixed(2));
      // (a fly too far away to be drawn is still flown, for its sound, but nothing of it is written)
      if (seen > 0) {
        this.put(f.g, 'transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${((heading * 180) / Math.PI).toFixed(0)})`);
        const beat = settle >= 1 ? 0.5 : 0.35 + 0.65 * Math.abs(Math.sin(t * 60 + i));
        for (const w of f.wings) this.put(w, 'ry', (0.9 * beat).toFixed(2));
      }
      if (settle < 1) {
        const d = Math.hypot(x - view.cx, y - view.cy) * view.k;
        loud = Math.max(loud, Math.max(0, 1 - d / 420) * Math.min(1, view.k / 3));
      }
    });

    // drops: gather, fall, land (a bead swells by a unit over a second and a half: from far away its size is written in coarser steps)
    const fine = view.k > 2 ? 2 : 1;
    for (const d of this.drops) {
      if (d.landed && t >= d.t0) {
        if (!this.tips.length) {
          d.t0 = t + 3;
          continue;
        }
        const src = this.rng.pick(this.tips);
        d.src = { x: src.x, y: src.y + 1 };
        // over the pot it lands on the moss, quietly; otherwise on the table
        const overPot = Math.abs(src.x) < plant.scene.potWidth / 2 - 6 && src.y < 0;
        d.floor = overPot ? -2 : ground;
        d.quiet = overPot;
        d.landed = d.src.y > d.floor - 12;
        d.t0 = d.landed ? t + 2 : t;
        if (d.landed) continue;
      }
      if (d.landed) {
        // the ring left by the last drop fades out
        const since = t - (d.t0 - d.wait);
        if (since >= 0 && since < 0.45 && !d.quiet) {
          this.put(d.ring, 'rx', (2 + since * 26).toFixed(1));
          this.put(d.ring, 'ry', (0.6 + since * 6).toFixed(1));
          this.put(d.ring, 'opacity', (0.6 * (1 - since / 0.45)).toFixed(2));
        } else this.put(d.ring, 'opacity', '0');
        continue;
      }
      const age = t - d.t0;
      const form = 1.6;
      if (age < form) {
        const s = age / form;
        this.put(d.bead, 'cx', d.src.x.toFixed(1));
        this.put(d.bead, 'cy', (d.src.y + s * 1.2).toFixed(1));
        this.put(d.bead, 'rx', (0.4 + s * 0.9).toFixed(fine));
        this.put(d.bead, 'ry', (0.4 + s * 1.4).toFixed(fine));
        this.put(d.bead, 'opacity', '0.85');
        continue;
      }
      const fall = age - form;
      const y = d.src.y + 1.2 + 0.5 * 620 * fall * fall;
      if (y < d.floor) {
        this.put(d.bead, 'cy', y.toFixed(1));
        this.put(d.bead, 'ry', (1.8 + Math.min(2.2, fall * 5)).toFixed(2));
        this.put(d.bead, 'rx', '1.1');
        continue;
      }
      this.put(d.bead, 'opacity', '0');
      this.put(d.ring, 'cx', d.src.x.toFixed(1));
      this.put(d.ring, 'cy', (d.floor + 1).toFixed(1));
      d.landed = true;
      d.wait = 4 + this.rng.next() * 9;
      d.t0 = t + d.wait;
      events.onDrip?.(d.src.x, d.quiet ? 0.3 : Math.min(1, 0.5 + (d.floor - d.src.y) / 900));
    }
    return loud;
  }
}
