/**
 * The experimental canvas renderer (View & debug → "Canvas renderer").
 *
 * The plant is still drawn by React as SVG, exactly as before, but that SVG is
 * not what is shown: it is kept on the page invisible, as the source of every
 * picture and for taps. Each organ's drawing is turned into a bitmap once (the
 * browser rasterises the organ's own SVG, so it looks as it did), and a canvas
 * puts those bitmaps where the organs are on every frame. Swaying, panning and
 * zooming then move pictures instead of drawing shapes, which is work a
 * graphics chip does well; only an organ whose drawing has changed (growth, a
 * new level of detail, a zoom that needs a sharper picture) is drawn again,
 * in the background, its old picture standing in until the new one is ready.
 *
 * Tendrils change shape as they sway, so they are not pictures: their few
 * paths are drawn straight onto the canvas.
 *
 * Nothing here knows about plants. It mirrors what is in the SVG: which
 * organs there are, in what order, where the sway has put them.
 */

type M = [number, number, number, number, number, number];
const ID: M = [1, 0, 0, 1, 0, 0];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/** An SVG transform attribute as one matrix (matrix, translate, rotate and scale: all this app writes). */
export function parseTransform(s: string | null): M {
  if (!s) return ID;
  let m = ID;
  const re = /(matrix|translate|rotate|scale)\(([^)]*)\)/g;
  let x: RegExpExecArray | null;
  while ((x = re.exec(s))) {
    const a = x[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let n: M;
    if (x[1] === 'matrix') n = [a[0], a[1], a[2], a[3], a[4], a[5]];
    else if (x[1] === 'translate') n = [1, 0, 0, 1, a[0], a[1] ?? 0];
    else if (x[1] === 'scale') n = [a[0], 0, 0, a[1] ?? a[0], 0, 0];
    else {
      const r = (a[0] * Math.PI) / 180;
      const c = Math.cos(r);
      const sn = Math.sin(r);
      n = [c, sn, -sn, c, 0, 0];
      if (a.length >= 3) n = mul(mul([1, 0, 0, 1, a[1], a[2]], n), [1, 0, 0, 1, -a[1], -a[2]]);
    }
    m = mul(m, n);
  }
  return m;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Sprite extends Box {
  bmp: ImageBitmap | HTMLCanvasElement;
  /** Bitmap pixels per unit of the organ's own space. */
  scale: number;
}

/** One path drawn straight onto the canvas. */
interface Op {
  path: Path2D;
  m: M;
  fill: string | CanvasGradient | null;
  fillAlpha: number;
  stroke: string | CanvasGradient | null;
  strokeAlpha: number;
  width: number;
  cap: CanvasLineCap;
  join: CanvasLineJoin;
}

interface Unit {
  el: SVGGraphicsElement;
  /** Drawn as paths on every frame (a tendril), not kept as a picture. */
  direct: boolean;
  m: M;
  mDirty: boolean;
  /** The drawing has changed since its picture was last started. */
  dirty: boolean;
  box: Box | null;
  boxDirty: boolean;
  /** Nothing to show (an organ with no extent yet). */
  empty: boolean;
  sprite: Sprite | null;
  busy: boolean;
  ops: Op[] | null;
  seen: number;
  inView: boolean;
  /** Canvas pixels per unit of the organ's own space that the view asks for now. */
  need: number;
}

export interface StageView {
  x: number;
  y: number;
  k: number;
  w: number;
  h: number;
}

export interface StageStats {
  /** Organs mirrored, and how many of those are pictures. */
  units: number;
  sprites: number;
  /** Pictures made so far, and how many are being made now. */
  rasters: number;
  inflight: number;
  /** Megapixels of pictures held. */
  megapixels: number;
  /** Frames the canvas was drawn. */
  draws: number;
  /** Whether the canvas is what is shown (false: the SVG is, until the pictures are ready). */
  live: boolean;
  /** Share of full sharpness the pictures are made at (below 1 when they would not fit in memory). */
  quality: number;
}

const MAX_SIDE = 2048;
const MAX_AREA = 3e6;
const MAX_INFLIGHT = 6;
const NUM = (v: string | null, d: number): number => (v === null || v === '' ? d : Number(v));

export class Stage {
  private ctx: CanvasRenderingContext2D;
  private units = new Map<Element, Unit>();
  private list: Unit[] = [];
  private listDirty = true;
  private changed = true;
  private stamp = 0;
  private raf = 0;
  private inflight = 0;
  private live = false;
  private quality = 1;
  private last: StageView & { dpr: number } = { x: NaN, y: NaN, k: NaN, w: 0, h: 0, dpr: 0 };
  private observer: MutationObserver;
  private xs = new XMLSerializer();
  private defCache = new Map<string, string>();
  private noBitmap = typeof createImageBitmap !== 'function';
  private budget: number;
  private counts = { rasters: 0, draws: 0 };
  private dead = false;

  /**
   * `canvas` covers the view; `world` is the group holding the organs, in the invisible `svg`; `view` gives the
   * camera (screen = world * k + x, y) and the view's size in CSS pixels.
   */
  constructor(
    private canvas: HTMLCanvasElement,
    private svg: SVGSVGElement,
    private world: SVGGElement,
    private view: () => StageView,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d canvas');
    this.ctx = ctx;
    // a phone has less memory to spare for pictures than a desk machine
    this.budget = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 20e6 : 64e6;
    this.observer = new MutationObserver((r) => this.note(r));
    this.observer.observe(world, { subtree: true, childList: true, attributes: true, characterData: true });
    this.show(false);
    this.raf = requestAnimationFrame(this.frame);
  }

  dispose(): void {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    for (const u of this.units.values()) this.drop(u);
    this.units.clear();
    this.list = [];
    this.svg.style.opacity = '';
  }

  stats(): StageStats {
    let sprites = 0;
    let px = 0;
    for (const u of this.list) {
      if (!u.sprite) continue;
      sprites++;
      px += u.sprite.bmp.width * u.sprite.bmp.height;
    }
    return { units: this.list.length, sprites, rasters: this.counts.rasters, inflight: this.inflight, megapixels: px / 1e6, draws: this.counts.draws, live: this.live, quality: this.quality };
  }

  /** Which of the two is shown: the canvas, or the SVG it mirrors (until the pictures are there). */
  private show(live: boolean): void {
    this.live = live;
    this.canvas.style.visibility = live ? 'visible' : 'hidden';
    // (invisible, not hidden: an invisible drawing is not painted but can still be tapped)
    this.svg.style.opacity = live ? '0' : '';
  }

  private drop(u: Unit): void {
    const b = u.sprite?.bmp;
    if (b && 'close' in b) b.close();
    u.sprite = null;
  }

  /** What changed in the SVG since the last frame. */
  private note(records: MutationRecord[]): void {
    for (const r of records) {
      let n: Node | null = r.target;
      let u: Unit | undefined;
      while (n && n !== this.world) {
        u = this.units.get(n as Element);
        if (u) break;
        n = n.parentNode;
      }
      if (!u) {
        // organs added, removed or put in a new order
        if (r.type === 'childList') this.listDirty = true;
        continue;
      }
      this.changed = true;
      if (u.direct) u.ops = null;
      else if (r.type === 'attributes' && n === r.target && r.attributeName === 'transform') u.mDirty = true;
      else if (r.type === 'attributes' && r.attributeName !== null && r.attributeName.startsWith('data-')) continue;
      else {
        u.dirty = true;
        u.boxDirty = true;
      }
    }
  }

  /** Read the list of organs off the SVG, in painting order. */
  private sync(): void {
    this.listDirty = false;
    this.changed = true;
    this.defCache.clear();
    const stamp = ++this.stamp;
    const list: Unit[] = [];
    const add = (el: Element, direct: boolean): void => {
      let u = this.units.get(el);
      if (!u) {
        u = { el: el as SVGGraphicsElement, direct, m: ID, mDirty: true, dirty: true, box: null, boxDirty: true, empty: false, sprite: null, busy: false, ops: null, seen: 0, inView: false, need: 1 };
        this.units.set(el, u);
      }
      u.seen = stamp;
      list.push(u);
    };
    for (const child of Array.from(this.world.children)) {
      const kind = child.getAttribute('data-kind');
      if (kind === 'vine') for (const seg of Array.from(child.children)) add(seg, false);
      else if (kind === 'tendril') add(child, true);
      else if (kind === 'leaf' || kind === 'pitcher' || kind === 'flower') add(child, false);
    }
    for (const [el, u] of this.units) {
      if (u.seen === stamp) continue;
      this.drop(u);
      this.units.delete(el);
    }
    this.list = list;
  }

  private frame = (): void => {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.frame);
    this.note(this.observer.takeRecords());
    if (this.listDirty) this.sync();
    const v = this.view();
    const dpr = window.devicePixelRatio || 1;
    const l = this.last;
    const moved = v.x !== l.x || v.y !== l.y || v.k !== l.k || v.w !== l.w || v.h !== l.h || dpr !== l.dpr;
    if (!moved && !this.changed) return;
    this.changed = false;
    this.last = { ...v, dpr };
    this.plan(v, dpr);
    if (this.live) this.draw(v, dpr);
    this.work();
  };

  /** Where each organ is, whether it is in view, and how sharp its picture has to be. */
  private plan(v: StageView, dpr: number): void {
    const mx = (v.w / v.k) * 0.12;
    const my = (v.h / v.k) * 0.12;
    const x0 = -v.x / v.k - mx;
    const y0 = -v.y / v.k - my;
    const x1 = (v.w - v.x) / v.k + mx;
    const y1 = (v.h - v.y) / v.k + my;
    let sum = 0;
    let shown = 0;
    let missing = 0;
    for (const u of this.list) {
      if (u.direct) continue;
      if (u.mDirty) {
        u.m = parseTransform(u.el.getAttribute('transform'));
        u.mDirty = false;
      }
      if (u.boxDirty) {
        u.boxDirty = false;
        let b: DOMRect | null = null;
        try {
          b = u.el.getBBox();
        } catch {
          b = null;
        }
        if (!b || !(b.width > 0) || !(b.height > 0)) {
          u.empty = true;
          u.box = null;
        } else {
          // room for the outlines, which the box does not count
          const ms = Math.sqrt(Math.abs(u.m[0] * u.m[3] - u.m[1] * u.m[2])) || 1;
          const pad = Math.max(b.width, b.height) * 0.03 + 1.5 / ms;
          u.empty = false;
          u.box = { x: b.x - pad, y: b.y - pad, w: b.width + 2 * pad, h: b.height + 2 * pad };
        }
      }
      const b = u.box ?? u.sprite;
      if (!b) {
        u.inView = false;
        continue;
      }
      const m = u.m;
      let ax = Infinity;
      let ay = Infinity;
      let bx = -Infinity;
      let by = -Infinity;
      for (let i = 0; i < 4; i++) {
        const px = i & 1 ? b.x + b.w : b.x;
        const py = i & 2 ? b.y + b.h : b.y;
        const wx = m[0] * px + m[2] * py + m[4];
        const wy = m[1] * px + m[3] * py + m[5];
        if (wx < ax) ax = wx;
        if (wx > bx) bx = wx;
        if (wy < ay) ay = wy;
        if (wy > by) by = wy;
      }
      u.inView = bx >= x0 && ax <= x1 && by >= y0 && ay <= y1;
      const ms = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
      u.need = v.k * dpr * ms * (u.inView ? 1 : 0.5);
      sum += b.w * b.h * u.need * u.need * 1.4;
      if (u.inView && !u.empty) {
        shown++;
        if (!u.sprite) missing++;
      }
    }
    // if the pictures would not fit in memory at full sharpness, all are made a step coarser
    const q = sum > this.budget ? Math.sqrt(this.budget / sum) : 1;
    this.quality = Math.min(1, Math.pow(2, Math.floor(Math.log2(q) * 2) / 2));
    // the canvas takes over once every organ in view has its picture, and hands back if most are missing (a new plant)
    if (!this.live && missing === 0) {
      this.show(true);
      this.changed = true;
    } else if (this.live && missing > Math.max(8, shown * 0.25)) this.show(false);
  }

  /** The scale a unit's picture should be made at now. */
  private target(u: Unit): number {
    const b = u.box!;
    const want = Math.pow(2, Math.ceil(Math.log2(u.need * this.quality) * 2 - 1e-6) / 2);
    return Math.min(want, MAX_SIDE / Math.max(b.w, b.h), Math.sqrt(MAX_AREA / (b.w * b.h)));
  }

  /** Start making the pictures that are missing, out of date or not sharp enough, the ones in view first. */
  private work(): void {
    if (this.inflight >= MAX_INFLIGHT) return;
    const tiers: Unit[][] = [[], [], [], [], []];
    for (const u of this.list) {
      if (u.direct || u.busy || u.empty || !u.box) continue;
      const t = this.target(u);
      const s = u.sprite;
      if (!s) tiers[u.inView ? 0 : 3].push(u);
      else if (u.dirty) tiers[u.inView ? 1 : 3].push(u);
      else if (s.scale < t * 0.84) tiers[u.inView ? 2 : 3].push(u);
      else if (s.scale > t * 2.3) tiers[4].push(u);
    }
    const t0 = performance.now();
    let coarser = 0;
    for (let i = 0; i < tiers.length; i++) {
      for (const u of tiers[i]) {
        if (this.inflight >= MAX_INFLIGHT || performance.now() - t0 > 5) return;
        // (making a picture smaller only saves memory: a few at a time)
        if (i === 4 && ++coarser > 2) return;
        this.raster(u, this.target(u));
      }
    }
  }

  /** Other parts of the page an organ's drawing points at (gradients, clips), as markup. */
  private defsFor(body: string): string {
    const out: string[] = [];
    const seen = new Set<string>();
    const scan = (s: string): void => {
      const re = /url\(#([^)]+)\)|href="#([^"]+)"/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s))) {
        const id = m[1] ?? m[2];
        if (seen.has(id)) continue;
        seen.add(id);
        if (body.includes(`id="${id}"`)) continue;
        let d = this.defCache.get(id);
        if (d === undefined) {
          const el = document.getElementById(id);
          d = el ? this.xs.serializeToString(el) : '';
          this.defCache.set(id, d);
        }
        if (d) {
          out.push(d);
          scan(d);
        }
      }
    };
    scan(body);
    return out.join('');
  }

  /** Make a unit's picture: its own SVG, handed to the browser as an image and kept as a bitmap. */
  private raster(u: Unit, scale: number): void {
    const b = u.box!;
    const pw = Math.max(1, Math.ceil(b.w * scale));
    const ph = Math.max(1, Math.ceil(b.h * scale));
    const clone = u.el.cloneNode(true) as Element;
    clone.removeAttribute('transform');
    const body = this.xs.serializeToString(clone);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" preserveAspectRatio="none"><defs>${this.defsFor(body)}</defs>${body}</svg>`;
    u.busy = true;
    u.dirty = false;
    this.inflight++;
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    const bake = async (): Promise<ImageBitmap | HTMLCanvasElement> => {
      await img.decode();
      if (!this.noBitmap) {
        try {
          return await createImageBitmap(img);
        } catch {
          this.noBitmap = true;
        }
      }
      const c = document.createElement('canvas');
      c.width = pw;
      c.height = ph;
      c.getContext('2d')?.drawImage(img, 0, 0, pw, ph);
      return c;
    };
    bake()
      .then((bmp) => {
        if (this.dead || this.units.get(u.el) !== u) {
          if ('close' in bmp) bmp.close();
          return;
        }
        this.drop(u);
        u.sprite = { bmp, x: b.x, y: b.y, w: b.w, h: b.h, scale };
        this.counts.rasters++;
      })
      .catch(() => {
        // a drawing the browser would not take as an image: left without a picture rather than tried forever
        u.empty = true;
      })
      .finally(() => {
        URL.revokeObjectURL(url);
        u.busy = false;
        this.inflight--;
        this.changed = true;
      });
  }

  /** A fill or stroke attribute as something a canvas can paint with. */
  private paint(v: string): string | CanvasGradient {
    const m = /^url\(#([^)]+)\)$/.exec(v);
    if (!m) return v;
    const g = document.getElementById(m[1]);
    if (!g || g.tagName !== 'linearGradient') return 'rgba(0,0,0,0)';
    const grad = this.ctx.createLinearGradient(NUM(g.getAttribute('x1'), 0), NUM(g.getAttribute('y1'), 0), NUM(g.getAttribute('x2'), 1), NUM(g.getAttribute('y2'), 0));
    for (const s of Array.from(g.children)) {
      const c = s.getAttribute('stop-color') ?? '#000';
      const o = NUM(s.getAttribute('stop-opacity'), 1);
      const hex = /^#([0-9a-f]{6})$/i.exec(c);
      const n = hex ? parseInt(hex[1], 16) : 0;
      grad.addColorStop(Math.max(0, Math.min(1, NUM(s.getAttribute('offset'), 0))), hex ? `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${o})` : c);
    }
    return grad;
  }

  /** The paths of a unit that is drawn directly, read off its SVG. */
  private compile(root: Element): Op[] {
    const ops: Op[] = [];
    const walk = (n: Element, m: M, alpha: number): void => {
      const t = n.getAttribute('transform');
      const mm = t ? mul(m, parseTransform(t)) : m;
      const a = alpha * NUM(n.getAttribute('opacity'), 1);
      if (n.tagName === 'g') {
        for (const c of Array.from(n.children)) walk(c, mm, a);
        return;
      }
      if (n.tagName !== 'path') return;
      const d = n.getAttribute('d');
      if (!d) return;
      const fill = n.getAttribute('fill') ?? '#000';
      const stroke = n.getAttribute('stroke');
      ops.push({
        path: new Path2D(d),
        m: mm,
        fill: fill === 'none' ? null : this.paint(fill),
        fillAlpha: a * NUM(n.getAttribute('fill-opacity'), 1),
        stroke: stroke && stroke !== 'none' ? this.paint(stroke) : null,
        strokeAlpha: a * NUM(n.getAttribute('stroke-opacity'), 1),
        width: NUM(n.getAttribute('stroke-width'), 1),
        cap: (n.getAttribute('stroke-linecap') as CanvasLineCap | null) ?? 'butt',
        join: (n.getAttribute('stroke-linejoin') as CanvasLineJoin | null) ?? 'miter',
      });
    };
    walk(root, ID, 1);
    return ops;
  }

  private draw(v: StageView, dpr: number): void {
    const c = this.canvas;
    const W = Math.max(1, Math.round(v.w * dpr));
    const H = Math.max(1, Math.round(v.h * dpr));
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const s = v.k * dpr;
    // (whole device pixels, as the rest of the scene is placed: the pictures are not resampled differently at each step of a pan)
    const tx = Math.round(v.x * dpr);
    const ty = Math.round(v.y * dpr);
    this.counts.draws++;
    for (const u of this.list) {
      if (u.direct) {
        const ops = (u.ops ??= this.compile(u.el));
        for (const op of ops) {
          const m = op.m;
          ctx.setTransform(s * m[0], s * m[1], s * m[2], s * m[3], s * m[4] + tx, s * m[5] + ty);
          if (op.fill && op.fillAlpha > 0) {
            ctx.globalAlpha = op.fillAlpha;
            ctx.fillStyle = op.fill;
            ctx.fill(op.path);
          }
          if (op.stroke && op.strokeAlpha > 0 && op.width > 0) {
            ctx.globalAlpha = op.strokeAlpha;
            ctx.strokeStyle = op.stroke;
            ctx.lineWidth = op.width;
            ctx.lineCap = op.cap;
            ctx.lineJoin = op.join;
            ctx.stroke(op.path);
          }
        }
        continue;
      }
      const sp = u.sprite;
      if (!sp || !u.inView) continue;
      const m = u.m;
      ctx.globalAlpha = 1;
      ctx.setTransform(s * m[0], s * m[1], s * m[2], s * m[3], s * m[4] + tx, s * m[5] + ty);
      ctx.drawImage(sp.bmp, sp.x, sp.y, sp.w, sp.h);
    }
  }
}
