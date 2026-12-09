import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { PAPER } from '../engine/color';
import { matToSvg, smoothstep } from '../engine/geometry';
import { matureLeaf } from '../engine/leafShape';
import { pitcherCollisionWorld } from '../engine/pitcherShape';
import { NO_SWAY, chainPose, leafDecline, pitcherDecline } from '../engine/pose';
import type { ChainPose, Sway } from '../engine/pose';
import type { Mat } from '../engine/geometry';
import type { SolveDebug } from '../engine/solver';
import { getIndex, plantBounds } from '../engine/spatial';
import { LEAF_DURATION, STEM_DURATION } from '../engine/types';
import type { Leaf, Plant, Vec } from '../engine/types';
import { FarBackdrop, ROOM_FLOOR, ROOM_H, ROOM_W, Vignette, WALL, WorldBackdrop, glowStyle, hasWalls, roomAt } from './Backdrop';
import type { Room } from './Backdrop';
import { LAMP_REACH, LampView, lampHeight } from './Lamp';
import { AmbientAudio } from './ambientAudio';
import { Life } from './life';
import { DebugOverlay, NO_DEBUG } from './DebugOverlay';
import type { DebugFlags } from './DebugOverlay';
import { FlowerView } from './FlowerView';
import { swayFor } from './animation';
import { PitcherSwing } from './swing';
import { bendMatrices } from './bend';
import { drawOrder, pieceKey } from './drawOrder';
import { DEFAULT_LOOK, gustAt, hasWindows, lightDir } from './look';
import type { Look } from './look';
import { TILE_WORLD, variationFade, variationReach, variationTile } from './variation';
import { LeafShadeDefs, LeafView, PitcherView, PotView, SETTLED, TendrilView, VineView, leafTransform, tendrilPath } from './views';

export interface SceneHandle {
  fit(): void;
  reset(): void;
  focus(p: Vec, zoom?: number): void;
  /**
   * Centre an organ as it is drawn right now (swayed and bent, not at rest) and zoom until it fills `fill` of
   * the free view. Returns false if the organ is not on screen.
   */
  focusOrgan(id: string, fill?: number): boolean;
  /** Standalone SVG document of the current rendering, framed on the whole plant. */
  /** The whole plant as a standalone SVG; `x`, `y` are the world coordinates of its top left corner. */
  exportSvg(): { svg: string; width: number; height: number; x: number; y: number };
  /** For checks: sway passes written so far, and the frame-rate governor's level (0 = sway may be written on every frame). */
  stats(): { swayWrites: number; governor: number };
}

/**
 * The pedestal stands out in the room, not against the wall: the wall meets the floor this far above
 * the pedestal's foot, so there is floor behind it. Drawing only.
 */
const WALL_BACK = 130;
/** The back wall's layer is never painted larger than this many times its artwork (1600 by 1000); closer in, it is stretched. */
const FAR_MAX_SCALE = 2.2;

interface Props {
  plant: Plant;
  /** Bumped by the owner whenever the plant object was mutated. */
  version: number;
  clock: number;
  uid: string;
  selectedId?: string | null;
  onSelect?: (id: string | null, kind: string | null) => void;
  debug?: DebugFlags;
  lastSolve?: SolveDebug | null;
  animate?: boolean;
  showGrid?: boolean;
  interactive?: boolean;
  autoTrack?: boolean;
  look?: Look;
  /** Called while the player drags a support sideways. */
  onMoveSupport?: (id: string, x: number) => void;
  onFps?: (fps: number) => void;
  /** Screen space covered by controls on each side (px): the plant is framed in what is left. */
  inset?: { top: number; right: number; bottom: number; left: number };
  /** What `fit` frames: the plant with its supports (default), or the plant alone, however tall its stake is. */
  frame?: 'all' | 'plant';
  /**
   * Fingers are blunt and a pitcher on a whole plant is small: when set, a tap
   * that misses every pitcher selects the nearest one within this many pixels.
   */
  pitcherSlop?: number;
  /** Called when the player moves or zooms the camera by hand. */
  onUserCamera?: () => void;
  /** The time of day (lab scene only): the lamp is lit while `lampOn`, and a backdrop with windows shows `light` and `warm`. */
  day?: { light: number; warm: number; lampOn: boolean } | null;
}

interface Camera {
  x: number;
  y: number;
  k: number;
}

const SETTLE_AGE = 7.2;

/** What the scene currently draws: a zoom bucket (for level of detail) and the world region kept in the DOM. */
interface ViewState {
  bucket: number;
  region: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Draw everything at full detail (used while exporting). */
  all: boolean;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const boxCache = new WeakMap<Leaf, Box>();
/** World bounds of a leaf with its tendril and pitcher (stored, mature geometry; padded for sway and shadows). */
function chainBox(plant: Plant, leaf: Leaf): Box {
  let b = boxCache.get(leaf);
  if (b) return b;
  const tip = matureLeaf(leaf).tip;
  const pad = leaf.width * 0.7 + 14;
  b = { x0: Math.min(leaf.base.x, tip.x) - pad, y0: Math.min(leaf.base.y, tip.y) - pad, x1: Math.max(leaf.base.x, tip.x) + pad, y1: Math.max(leaf.base.y, tip.y) + pad };
  const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
  if (t) {
    const p = t.pitcherId ? plant.pitchers[t.pitcherId] : null;
    const r = (p ? p.size * 1.5 : 10) + 12 + Math.hypot(t.restOffset.x, t.restOffset.y) * 0.35;
    const ex = tip.x + t.restOffset.x;
    const ey = tip.y + t.restOffset.y;
    b = { x0: Math.min(b.x0, ex - r), y0: Math.min(b.y0, ey - r), x1: Math.max(b.x1, ex + r), y1: Math.max(b.y1, ey + r) };
  }
  // a leaf without its tendril yet is not cached: the tendril arrives with the same growth event, but stay safe
  if (t) boxCache.set(leaf, b);
  return b;
}
const lodFor = (screenSize: number, simple: number, minimal: number): number => (screenSize < minimal ? 2 : screenSize < simple ? 1 : 0);

export const PlantScene = forwardRef<SceneHandle, Props>(function PlantScene(props, ref) {
  const { plant, version, clock, uid, selectedId = null, onSelect, debug = NO_DEBUG, lastSolve = null, animate = false, showGrid = false, interactive = true, autoTrack = false, look = DEFAULT_LOOK, onMoveSupport, onFps, inset, onUserCamera, frame: framing = 'all', pitcherSlop = 0, day = null } = props;
  const slopRef = useRef(pitcherSlop);
  slopRef.current = pitcherSlop;
  const framingRef = useRef(framing);
  framingRef.current = framing;
  const insetRef = useRef(inset);
  insetRef.current = inset;
  const userCamera = useRef(onUserCamera);
  userCamera.current = onUserCamera;
  const lookRef = useRef(look);
  lookRef.current = look;
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const farRef = useRef<SVGSVGElement>(null);
  const tintRef = useRef<HTMLDivElement>(null);
  /** The plant's own bounds (no supports), for the colour-variation field. */
  const tintBox = useRef(plantBounds(plant, false));
  const lifeRef = useRef<SVGGElement>(null);
  const lifeWorldRef = useRef<SVGGElement>(null);
  /** Height of the lamp's shade, or null when there is no lamp. */
  const lampRef = useRef<number | null>(null);
  /** Where the table top is drawn (see `floorScene`). */
  const floorRef = useRef(plant.scene.groundY);
  const audio = useRef<AmbientAudio | null>(null);
  const cam = useRef<Camera>({ x: 0, y: 0, k: 1 });
  /** The view's size in pixels, read once and again after a resize: asking the browser on every frame makes it lay the page out each time. */
  const vp = useRef({ w: 0, h: 0 });
  const size = (): { w: number; h: number } => {
    if (!vp.current.w && svgRef.current) vp.current = { w: svgRef.current.clientWidth, h: svgRef.current.clientHeight };
    return vp.current.w ? vp.current : { w: 800, h: 600 };
  };
  /** The room the plant stands in (world units), and the plant it was sized for. */
  const roomRef = useRef<Room>(roomAt(1, plant.scene.groundY));
  const roomOf = useRef<{ plant: Plant | null; scale: number }>({ plant: null, scale: 0 });
  const [room, setRoom] = useState<Room>(roomRef.current);
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const plantRef = useRef(plant);
  plantRef.current = plant;

  const [view, setView] = useState<ViewState>({ bucket: 0, region: null, all: false });
  const viewRef = useRef(view);
  viewRef.current = view;
  /** While the camera is being moved by hand: the time until which a change of detail level is held back. */
  const gestureUntil = useRef(0);
  const lodTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(lodTimer.current), []);
  /** Keep the zoom bucket and the drawn region in step with the camera (re-renders only when they change). */
  const syncView = (): void => {
    const c = cam.current;
    const v = viewRef.current;
    // A new level of detail redraws every organ, which stalls a pinch for a moment: it waits until the fingers pause.
    let bucket = Math.round(Math.log2(c.k) * 3);
    if (bucket !== v.bucket && performance.now() < gestureUntil.current) {
      bucket = v.bucket;
      window.clearTimeout(lodTimer.current);
      lodTimer.current = window.setTimeout(syncView, gestureUntil.current - performance.now() + 30);
    }
    let region = v.region;
    if (interactive) {
      const svg = svgRef.current;
      const w = size().w / c.k;
      const h = size().h / c.k;
      const x0 = -c.x / c.k;
      const y0 = -c.y / c.k;
      if (!region || bucket !== v.bucket || x0 < region.x0 || y0 < region.y0 || x0 + w > region.x1 || y0 + h > region.y1) {
        region = { x0: x0 - w * 0.7, y0: y0 - h * 0.7, x1: x0 + w * 1.7, y1: y0 + h * 1.7 };
      }
    } else region = null;
    if (bucket !== v.bucket || region !== v.region) {
      const next = { ...v, bucket, region };
      viewRef.current = next;
      setView(next);
    }
  };
  /** The size the back wall's layer was last painted at (as a scale of its artwork), and the timer that repaints it once a zoom has settled. */
  const farScale = useRef(0);
  const farSettle = useRef(0);
  useEffect(() => () => window.clearTimeout(farSettle.current), []);
  /** Where the colour-variation layer lies: its top left corner in the world, and the world units one of its pixels covers. */
  const tintAt = useRef({ x: 0, y: 0, f: 1 });
  /**
   * Paint the colour-variation layer for the plant as it now stands: a box round an ellipse about the plant
   * (with room to spare), the field tiled in it from the world's origin and fading to nothing at the
   * ellipse's edge. The field is all soft shapes, so the layer is kept small and stretched.
   */
  const layTint = (): void => {
    const tint = tintRef.current;
    if (!tint) return;
    const b = tintBox.current;
    const rx = variationReach((b.maxX - b.minX) / 2);
    const ry = variationReach((b.maxY - b.minY) / 2);
    const x = (b.minX + b.maxX) / 2 - rx;
    const y = (b.minY + b.maxY) / 2 - ry;
    const f = Math.max(1, (Math.max(rx, ry) * 2) / 900);
    tintAt.current = { x, y, f };
    tint.style.width = `${((rx * 2) / f).toFixed(1)}px`;
    tint.style.height = `${((ry * 2) / f).toFixed(1)}px`;
    tint.style.backgroundImage = `${variationFade()}, url(${tint.dataset.tile})`;
    tint.style.backgroundSize = `auto, ${(TILE_WORLD / f).toFixed(2)}px`;
    tint.style.backgroundPosition = `0 0, ${(-x / f).toFixed(2)}px ${(-y / f).toFixed(2)}px`;
  };
  /** The furthest out the camera may zoom: the view never takes in more than the room. */
  const minZoom = useRef(0.05);
  /** Keep the camera inside the room: no zooming out past its walls, no panning beyond them. */
  const confine = (): void => {
    const svg = svgRef.current;
    const w = size().w;
    const h = size().h;
    const r = roomRef.current;
    // a room with walls lets the eye go a little past its corners, to the side walls and the ceiling
    const walled = hasWalls(lookRef.current);
    const ex = walled ? (r.x1 - r.x0) * 0.1 : 0;
    const ey = walled ? (r.floor - r.y0) * 0.1 : 0;
    const x0 = r.x0 - ex;
    const x1 = r.x1 + ex;
    const y0 = r.y0 - ey;
    const c = cam.current;
    minZoom.current = Math.max(w / (x1 - x0), h / (r.y1 - y0));
    const k = Math.max(c.k, minZoom.current);
    if (k !== c.k) {
      // zoom about the middle of the view
      c.x = w / 2 - ((w / 2 - c.x) * k) / c.k;
      c.y = h / 2 - ((h / 2 - c.y) * k) / c.k;
      c.k = k;
    }
    c.x = Math.max(w - x1 * k, Math.min(-x0 * k, c.x));
    c.y = Math.max(h - r.y1 * k, Math.min(-y0 * k, c.y));
  };
  const applyCamera = (): void => {
    confine();
    const c = cam.current;
    const worldAt = `translate(${c.x.toFixed(2)} ${c.y.toFixed(2)}) scale(${c.k.toFixed(4)})`;
    worldRef.current?.setAttribute('transform', worldAt);
    lifeWorldRef.current?.setAttribute('transform', worldAt);
    const far = farRef.current;
    if (far) {
      // the back wall is part of the room: it moves and scales with everything else (on a layer of its own, so the swaying plant does not repaint it)
      const r = roomRef.current;
      // The layer is painted once at a size close to the one it is shown at, then only moved and stretched by the
      // compositor. When the zoom has changed enough for that to show, it is painted again at the new size.
      const target = c.k * r.scale;
      const want = Math.min(target, FAR_MAX_SCALE);
      const commit = (v: number): void => {
        farScale.current = v;
        far.style.width = `${(ROOM_W * v).toFixed(1)}px`;
        far.style.height = `${(ROOM_H * v).toFixed(1)}px`;
      };
      window.clearTimeout(farSettle.current);
      const ratio = farScale.current ? want / farScale.current : 0;
      if (ratio > 1.3 || ratio < 0.6) commit(want);
      else if (Math.abs(ratio - 1) > 0.02)
        farSettle.current = window.setTimeout(() => {
          commit(want);
          const now = cam.current;
          far.style.transform = `translate(${(now.x + roomRef.current.x0 * now.k).toFixed(2)}px, ${(now.y + roomRef.current.y0 * now.k).toFixed(2)}px) scale(${((now.k * roomRef.current.scale) / want).toFixed(5)})`;
        }, 220);
      far.style.transform = `translate(${(c.x + r.x0 * c.k).toFixed(2)}px, ${(c.y + r.y0 * c.k).toFixed(2)}px) scale(${(target / farScale.current).toFixed(5)})`;
    }
    // the colour-variation field is fixed to the world: it moves and scales with the plant
    const tint = tintRef.current;
    if (tint) {
      // the layer is painted once (see `layTint`); the camera only moves and stretches it, which the compositor does without repainting
      const t = tintAt.current;
      tint.style.transform = `translate(${(c.x + t.x * c.k).toFixed(2)}px, ${(c.y + t.y * c.k).toFixed(2)}px) scale(${(c.k * t.f).toFixed(5)})`;
    }
    syncView();
  };
  useEffect(() => {
    if (!interactive) return;
    const onResize = (): void => {
      vp.current = { w: 0, h: 0 };
      viewRef.current = { ...viewRef.current, region: null };
      applyCamera();
    };
    window.addEventListener('resize', onResize);
    // the view also changes size without the window doing so (the advanced panel opening beside it)
    const ro = new ResizeObserver(onResize);
    if (svgRef.current) ro.observe(svgRef.current);
    return () => {
      window.removeEventListener('resize', onResize);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

  /** A camera move in progress (see `fit`). */
  const glide = useRef(0);
  /** The camera that frames the plant (with its supports when `all`) in the space the controls leave free. */
  const fitTarget = (all: boolean): Camera & { w: number; h: number } => {
    const svg = svgRef.current;
    const w = size().w;
    const h = size().h;
    const b = plantBounds(plantRef.current, all);
    if (lampRef.current !== null) b.minY = Math.min(b.minY, lampRef.current - LAMP_REACH);
    const pad = interactive ? Math.min(46, w * 0.06) : 10;
    const ins = insetRef.current ?? { top: 0, right: 0, bottom: 0, left: 0 };
    // the free area is never taken to be less than a third of the view, however much the controls cover
    const fw = Math.max(w / 3, w - ins.left - ins.right);
    const fh = Math.max(h / 3, h - ins.top - ins.bottom);
    const bw = Math.max(60, b.maxX - b.minX);
    const bh = Math.max(60, b.maxY - b.minY);
    const k = Math.min((fw - pad * 2) / bw, (fh - pad * 2) / bh, 4);
    return { k, x: ins.left + fw / 2 - ((b.minX + b.maxX) / 2) * k, y: ins.top + fh / 2 - ((b.minY + b.maxY) / 2) * k, w, h };
  };
  /**
   * The room is as big as the plant needs: the whole plant, framed, must fit in front of the back wall.
   * It grows in steps as the plant does (so the wall does not creep) and never shrinks under the same plant.
   */
  const updateRoom = (): void => {
    const t = fitTarget(true);
    const left = -t.x / t.k;
    const right = (t.w - t.x) / t.k;
    const top = -t.y / t.k;
    const need = Math.max(0.5, (Math.max(-left, right) / (ROOM_W / 2)) * 1.04, ((floorRef.current - WALL_BACK - top) / ROOM_FLOOR) * 1.04);
    const held = roomOf.current.plant === plantRef.current ? roomOf.current.scale : 0;
    const scale = need <= held ? held : Math.pow(1.3, Math.ceil(Math.log(need) / Math.log(1.3) - 1e-9));
    const floor = floorRef.current - WALL_BACK;
    if (roomOf.current.plant !== plantRef.current || scale !== roomRef.current.scale || floor !== roomRef.current.floor) {
      roomOf.current = { plant: plantRef.current, scale };
      roomRef.current = roomAt(scale, floor);
      setRoom(roomRef.current);
    }
  };
  const fit = (smooth = false): void => {
    const svg = svgRef.current;
    if (!svg) return;
    cancelAnimationFrame(glide.current);
    updateRoom();
    const { w, h, ...to } = fitTarget(framingRef.current === 'all');
    const from = { ...cam.current };
    if (!smooth || Math.abs(Math.log(to.k / from.k)) + Math.abs(to.x - from.x) / w + Math.abs(to.y - from.y) / h < 0.004) {
      cam.current = to;
      applyCamera();
      return;
    }
    // while the plant is followed as it grows, the camera eases to each new framing instead of jumping
    const t0 = performance.now();
    const step = (now: number): void => {
      const u = Math.min(1, (now - t0) / 700);
      const e = 1 - Math.pow(1 - u, 3);
      cam.current = { k: from.k * Math.pow(to.k / from.k, e), x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
      applyCamera();
      if (u < 1) glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  };

  useImperativeHandle(ref, () => ({
    fit: () => fit(true),
    reset() {
      const svg = svgRef.current;
      if (!svg) return;
      cancelAnimationFrame(glide.current);
      cam.current = { k: 1.6, x: size().w / 2, y: size().h * 0.72 };
      applyCamera();
    },
    focus(p, zoom) {
      const svg = svgRef.current;
      if (!svg) return;
      cancelAnimationFrame(glide.current);
      const k = zoom ?? Math.max(cam.current.k, 3);
      const ins = insetRef.current ?? { top: 0, right: 0, bottom: 0, left: 0 };
      cam.current = { k, x: (ins.left + size().w - ins.right) / 2 - p.x * k, y: (ins.top + size().h - ins.bottom) / 2 - p.y * k };
      applyCamera();
    },
    focusOrgan(id, fill = 0.5) {
      const svg = svgRef.current;
      const find = (): Element | null => svg?.querySelector(`[data-oid="${CSS.escape(id)}"]`) ?? null;
      const first = find();
      if (!svg || !first) return false;
      cancelAnimationFrame(glide.current);
      const ins = insetRef.current ?? { top: 0, right: 0, bottom: 0, left: 0 };
      const fw = Math.max(size().w / 3, size().w - ins.left - ins.right);
      const fh = Math.max(size().h / 3, size().h - ins.top - ins.bottom);
      const goal = { x: ins.left + fw / 2, y: ins.top + fh / 2 };
      /** Where the organ is right now: on screen, and in world units under the current camera. */
      const where = (el: Element): { sx: number; sy: number; wx: number; wy: number; w: number; h: number } => {
        const r = el.getBoundingClientRect();
        const s = svg.getBoundingClientRect();
        const c = cam.current;
        const sx = r.left + r.width / 2 - s.left;
        const sy = r.top + r.height / 2 - s.top;
        return { sx, sy, wx: (sx - c.x) / c.k, wy: (sy - c.y) / c.k, w: r.width / c.k, h: r.height / c.k };
      };
      const start = where(first);
      const from = cam.current.k;
      const to = Math.min(10, Math.max(0.2, Math.min((fw * fill) / Math.max(0.5, start.w), (fh * fill) / Math.max(0.5, start.h))));
      // The organ is followed while the camera closes in, not aimed at once: a pitcher that was drawn
      // at rest from far away starts to swing as soon as it is large enough to see, and is redrawn in
      // more detail on the way, so the place it was measured at is not where it ends up.
      let at = start;
      const t0 = performance.now();
      const step = (now: number): void => {
        const u = Math.min(1, (now - t0) / 650);
        const e = 1 - Math.pow(1 - u, 3);
        const el = find();
        if (el) at = where(el);
        const k = from * Math.pow(to / from, e);
        cam.current = { k, x: start.sx + (goal.x - start.sx) * e - at.wx * k, y: start.sy + (goal.y - start.sy) * e - at.wy * k };
        applyCamera();
        // a little longer than the move itself, so the swing has settled before the camera lets go
        if (now - t0 < 1000) glide.current = requestAnimationFrame(step);
      };
      glide.current = requestAnimationFrame(step);
      return true;
    },
    stats: () => ({ swayWrites: swayWrites.current, governor: governor.current }),
    exportSvg() {
      // the export needs every organ at full detail, not just what the camera currently shows
      const before = viewRef.current;
      flushSync(() => setView({ ...before, all: true }));
      try {
        return snapshot();
      } finally {
        flushSync(() => setView(viewRef.current === before ? before : { ...viewRef.current, all: false }));
      }
    },
  }));
  const snapshot = (): { svg: string; width: number; height: number; x: number; y: number } => {
    {
      const svg = svgRef.current!;
      const b = plantBounds(plantRef.current);
      const pad = 30;
      const x = b.minX - pad;
      const y = b.minY - pad;
      const w = b.maxX - b.minX + pad * 2;
      const h = b.maxY - b.minY + pad * 2;
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.querySelector('[data-role="world"]')?.removeAttribute('transform');
      clone.querySelectorAll('[data-role="screen"]').forEach((n) => n.remove());
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('viewBox', `${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`);
      clone.setAttribute('width', w.toFixed(0));
      clone.setAttribute('height', h.toFixed(0));
      clone.removeAttribute('class');
      clone.removeAttribute('style');
      const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      bg.setAttribute('x', x.toFixed(1));
      bg.setAttribute('y', y.toFixed(1));
      bg.setAttribute('width', w.toFixed(1));
      bg.setAttribute('height', h.toFixed(1));
      bg.setAttribute('fill', PAPER);
      clone.insertBefore(bg, clone.firstChild);
      return { svg: new XMLSerializer().serializeToString(clone), width: w, height: h, x, y };
    }
  };

  // frame the plant when a new plant object arrives (and after growth if tracking)
  useLayoutEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plant]);
  useEffect(() => {
    if (autoTrack) fit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, autoTrack, framing, inset?.top, inset?.right, inset?.bottom, inset?.left]);
  useEffect(() => () => cancelAnimationFrame(glide.current), []);
  useEffect(() => {
    if (interactive) return;
    const ro = new ResizeObserver(() => {
      vp.current = { w: 0, h: 0 };
      fit();
    });
    // (cards in the gallery: refit when the card changes size)
    if (svgRef.current) ro.observe(svgRef.current);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

  /* ------------------------------------------------------------ pointer */
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !interactive) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let downTarget: Element | null = null;
    let pinch = 0;
    let dragSupport: string | null = null;
    const local = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
      const r = svg.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const zoomAt = (p: { x: number; y: number }, factor: number): void => {
      const c = cam.current;
      const k = Math.min(40, Math.max(0.05, minZoom.current, c.k * factor));
      gestureUntil.current = performance.now() + 180;
      const f = k / c.k;
      cam.current = { k, x: p.x - (p.x - c.x) * f, y: p.y - (p.y - c.y) * f };
      applyCamera();
      userCamera.current?.();
    };
    const down = (e: PointerEvent): void => {
      cancelAnimationFrame(glide.current);
      svg.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) {
        moved = 0;
        downTarget = e.target as Element;
        dragSupport = onMoveSupport ? (downTarget.closest?.('[data-support]')?.getAttribute('data-support') ?? null) : null;
      }
      if (pointers.size === 2) {
        const [a, b] = Array.from(pointers.values());
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const move = (e: PointerEvent): void => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const p = local(e);
      pointers.set(e.pointerId, p);
      if (pointers.size === 1 && dragSupport && onMoveSupport) {
        moved += Math.abs(p.x - prev.x);
        onMoveSupport(dragSupport, (p.x - cam.current.x) / cam.current.k);
      } else if (pointers.size === 1) {
        cam.current.x += p.x - prev.x;
        cam.current.y += p.y - prev.y;
        moved += Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
        applyCamera();
        if (moved >= 5) userCamera.current?.();
      } else if (pointers.size === 2) {
        const [a, b] = Array.from(pointers.values());
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0) zoomAt({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d / pinch);
        pinch = d;
        moved += 10;
      }
    };
    const up = (e: PointerEvent): void => {
      const had = pointers.delete(e.pointerId);
      const dragged = dragSupport !== null;
      if (pointers.size === 0) dragSupport = null;
      if (had && pointers.size === 0 && moved < 5 && onSelect && !dragged) {
        let hit = downTarget?.closest?.('[data-oid]') ?? null;
        if (slopRef.current > 0 && hit?.getAttribute('data-kind') !== 'pitcher') {
          let best = slopRef.current;
          svg.querySelectorAll('[data-kind="pitcher"]').forEach((el) => {
            const r = el.getBoundingClientRect();
            const d = Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom));
            if (d < best) {
              best = d;
              hit = el;
            }
          });
        }
        onSelect(hit ? hit.getAttribute('data-oid') : null, hit ? hit.getAttribute('data-kind') : null);
      }
    };
    const wheel = (e: WheelEvent): void => {
      e.preventDefault();
      zoomAt(local(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)));
    };
    svg.addEventListener('pointerdown', down);
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
    svg.addEventListener('wheel', wheel, { passive: false });
    return () => {
      svg.removeEventListener('pointerdown', down);
      svg.removeEventListener('pointermove', move);
      svg.removeEventListener('pointerup', up);
      svg.removeEventListener('pointercancel', up);
      svg.removeEventListener('wheel', wheel);
    };
  }, [interactive, onSelect, onMoveSupport]);

  /* ---------------------------------------------------------- animation */
  const lifeOn = look.life && interactive;
  // sound starts only from the player's own toggle, and stops with the animation
  useEffect(() => {
    if (!look.sound || !animate || !interactive) return;
    const a = new AmbientAudio();
    a.start();
    audio.current = a;
    return () => {
      a.stop();
      audio.current = null;
    };
  }, [look.sound, animate, interactive]);
  // Ambient sway is applied imperatively (no React re-render per frame): each
  // chain is re-posed top-down and written straight to the three DOM nodes.
  const anim = useRef(new Map<string, Element>());
  const swing = useRef(new PitcherSwing());
  /**
   * What the sway last wrote to each organ. React writes an organ's rest pose
   * whenever it re-renders it (a growing or dying organ, every frame) and a
   * re-created element starts with none, so after every render the swayed pose
   * is put back before the browser paints. Without this an organ shows its
   * rest pose until the next sway pass, which on a large plant is two frames away.
   */
  const posed = useRef(new Map<string, { pass: number; transform: string | null; d: string | null }>());
  /** Set when React has redrawn organs since the sway was last written: the next sway pass then writes whatever has moved. */
  const renderedSinceSway = useRef(false);
  /** For checks: how many sway passes have been written, and the governor's level (0 = every frame). */
  const swayWrites = useRef(0);
  const governor = useRef(0);
  /** Frame counter, the frame of the last sway pass, and that pass's number. */
  const frame = useRef({ now: 0, posedAt: -10, pass: 0 });
  useLayoutEffect(() => {
    const map = new Map<string, Element>();
    svgRef.current?.querySelectorAll('[data-anim]').forEach((el) => map.set(el.getAttribute('data-anim')!, el));
    anim.current = map;
    const f = frame.current;
    renderedSinceSway.current = true;
    if (f.posedAt < 0) return; // no sway: the rest pose React wrote is the right one
    for (const [key, el] of map) {
      const w = posed.current.get(key);
      if (!w || w.pass !== f.pass) continue;
      if (w.transform === null) {
        if (el.hasAttribute('transform')) el.removeAttribute('transform');
      } else if (el.getAttribute('transform') !== w.transform) el.setAttribute('transform', w.transform);
      if (w.d !== null && el.getAttribute('d') !== w.d) el.setAttribute('d', w.d);
    }
  });
  useEffect(() => {
    /** Where each leaf's tip and pitcher were when the sway was last written, to tell how far they have moved since. */
    const shownAt = new Map<string, [number, number, number, number]>();
    /**
     * Pose every organ for time `t` (null = the rest pose). The poses are worked out on every frame, but they are
     * only written to the page, which makes the browser repaint the plant, when something has moved far enough on
     * screen to be seen (`minMove`, in world units) or when `force` is set. Returns 1 when it wrote, otherwise
     * how far along toward `minMove` the largest movement was (0..1).
     */
    const pose = (t: number | null, minMove = 0, force = true): number => {
      const p = plantRef.current;
      const c = clockRef.current;
      const els = anim.current;
      // cull: only organs inside the viewport are re-posed
      const k = cam.current.k;
      const x0 = -cam.current.x / k;
      const y0 = -cam.current.y / k;
      const x1 = x0 + size().w / k;
      const y1 = y0 + size().h / k;
      const wind = lookRef.current.wind;
      // stems bend joint by joint; everything at a node is drawn under that node's matrix
      const sway = t === null ? null : bendMatrices(p, c, t, wind);
      const work: Array<{ leaf: Leaf; lg: Element; ch: ChainPose; nm: Mat | undefined }> = [];
      let moved = force ? Infinity : 0;
      for (const leaf of Object.values(p.leaves)) {
        if (t !== null) {
          const m = leaf.length * 2;
          if (leaf.base.x < x0 - m || leaf.base.x > x1 + m || leaf.base.y < y0 - m || leaf.base.y > y1 + m) continue;
        }
        if (leaf.bornAt > c) continue;
        const lg = els.get(`leaf:${leaf.id}`);
        if (!lg) continue;
        const gust = t === null ? 0 : gustAt(t, leaf.base.x);
        const amount = Math.min(1, (c - leaf.bornAt) / 3) * wind * (0.6 + 0.8 * gust);
        const nm = sway?.get(leaf.nodeId);
        let sw: Sway = t === null || wind <= 0 ? NO_SWAY : swayFor(leaf.id, t, leaf.length, amount);
        const td = leaf.tendrilId ? p.tendrils[leaf.tendrilId] : null;
        const pit = td?.pitcherId ? p.pitchers[td.pitcherId] : null;
        if (t !== null && td && pit) {
          // a pitcher is a pendulum with a memory (see render/swing)
          sw = swing.current.sway(leaf, td, pit, sw.leafRot, nm ? Math.atan2(nm[1], nm[0]) : 0);
        } else if (t !== null && td?.grip && nm && c - td.bornAt > 2.2 && c - leaf.bornAt > 9) {
          // a tendril holding a support stays on it while the stem moves
          const gx = td.grip.x - nm[4];
          const gy = td.grip.y - nm[5];
          sw = { ...sw, tendrilEnd: { x: nm[0] * gx + nm[1] * gy, y: nm[2] * gx + nm[3] * gy } };
        }
        const ch = chainPose(p, leaf, c, sw);
        if (t !== null && td && pit && ch.attach) swing.current.step(leaf, td, pit, t, wind, gust, ch.tip, ch.attach, nm);
        work.push({ leaf, lg, ch, nm });
        if (t !== null && moved < minMove) {
          // how far the leaf's tip and what hangs from it have travelled since they were last drawn
          const end = ch.attach ?? ch.tip;
          const tx = nm ? nm[0] * ch.tip.x + nm[2] * ch.tip.y + nm[4] : ch.tip.x;
          const ty = nm ? nm[1] * ch.tip.x + nm[3] * ch.tip.y + nm[5] : ch.tip.y;
          const ex = nm ? nm[0] * end.x + nm[2] * end.y + nm[4] : end.x;
          const ey = nm ? nm[1] * end.x + nm[3] * end.y + nm[5] : end.y;
          const was = shownAt.get(leaf.id);
          moved = was ? Math.max(moved, Math.hypot(tx - was[0], ty - was[1]), Math.hypot(ex - was[2], ey - was[3])) : Infinity;
        }
      }
      if (t !== null) swing.current.separate();
      if (t !== null && moved < minMove) return moved / minMove;

      const pass = ++frame.current.pass;
      frame.current.posedAt = t === null ? -10 : frame.current.now;
      if (t === null) {
        posed.current.clear();
        shownAt.clear();
      }
      /** Write a pose to an element and remember it (see `posed`). */
      const write = (key: string, el: Element, transform: string | null, d: string | null = null): void => {
        if (transform === null) el.removeAttribute('transform');
        else el.setAttribute('transform', transform);
        if (d !== null) el.setAttribute('d', d);
        if (t !== null) posed.current.set(key, { pass, transform, d });
      };
      for (const id of Object.keys(p.nodes)) {
        const el = els.get(`seg:${id}`);
        if (!el) continue;
        const m = sway?.get(id);
        write(`seg:${id}`, el, m ? matToSvg(m) : null);
      }
      for (const { leaf, lg, ch, nm } of work) {
        const vm = nm ? matToSvg(nm) : null;
        write(`leaf:${leaf.id}`, lg, (vm ? vm + ' ' : '') + leafTransform(ch.base, ch.leafRot));
        if (ch.tendril) {
          const te = els.get(`tendril:${leaf.id}`);
          if (te) write(`tendril:${leaf.id}`, te, vm, tendrilPath(ch));
        }
        const pe = ch.matrix ? els.get(`pitcher:${leaf.id}`) : null;
        if (pe && ch.matrix) write(`pitcher:${leaf.id}`, pe, (vm ? vm + ' ' : '') + matToSvg(ch.matrix));
        if (t !== null) {
          const end = ch.attach ?? ch.tip;
          shownAt.set(leaf.id, nm ? [nm[0] * ch.tip.x + nm[2] * ch.tip.y + nm[4], nm[1] * ch.tip.x + nm[3] * ch.tip.y + nm[5], nm[0] * end.x + nm[2] * end.y + nm[4], nm[1] * end.x + nm[3] * end.y + nm[5]] : [ch.tip.x, ch.tip.y, end.x, end.y]);
        }
      }
      for (const f of Object.values(p.flowers)) {
        const el = els.get(`flower:${f.id}`);
        if (!el) continue;
        const nm = sway?.get(f.nodeId);
        if (!nm || t === null) {
          write(`flower:${f.id}`, el, null);
          continue;
        }
        // a spike is a springy stalk: it nods about its foot
        const n = p.nodes[f.nodeId];
        const nod = n ? Math.sin(t * 1.1 + f.length) * 0.02 * wind * (0.5 + gustAt(t, n.pos.x)) : 0;
        write(`flower:${f.id}`, el, matToSvg(nm) + (n ? ` rotate(${((nod * 180) / Math.PI).toFixed(2)} ${n.pos.x.toFixed(1)} ${n.pos.y.toFixed(1)})` : ''));
      }
      return 1;
    };
    if (!animate) return;
    const life = lifeOn && lifeRef.current ? new Life(lifeRef.current) : null;
    let raf = 0;
    let frames = 0;
    let last = performance.now();
    // The smallest movement worth a repaint, in CSS pixels: about three quarters of a device pixel on a phone,
    // a little under half a pixel on an ordinary screen. Smaller steps than that cannot be told from this one.
    const seen = 0.2 + 0.2 / (window.devicePixelRatio || 1);
    // The governor: when the page cannot keep up (under 45 frames a second) the sway is eased off a step at a time,
    // so that panning and everything else stay smooth: written less often and in larger steps, and at the last
    // step rested altogether (the plant stands still). It steps back when there is time to spare.
    const COARSER = [1, 1.6, 2.5];
    const REST = COARSER.length;
    let level = 0;
    let since = 0;
    let calm = 0;
    let hold = 5;
    let lastView = '';
    let wait = 0;
    const tick = (ms: number): void => {
      frame.current.now++;
      since++;
      // after the plant was redrawn (growth) or the zoom changed, the sway is written whatever has moved
      // (a pan alone does not: an organ coming into view takes up its sway at the next write, a moment later)
      const viewNow = `${cam.current.k}`;
      const force = renderedSinceSway.current || viewNow !== lastView;
      if (level < REST && since > level && (force || --wait <= 0)) {
        const far = pose(ms / 1000, (seen * COARSER[level]) / cam.current.k, force);
        if (far >= 1) {
          // seen from afar the plant moves slowly on screen: the next look is put off for about half as long as this write took to come due
          wait = Math.min(4, Math.floor(since * 0.5));
          since = 0;
          renderedSinceSway.current = false;
          lastView = viewNow;
          swayWrites.current++;
        } else {
          // not yet: look again when, at this rate, the movement would be nearly enough (never more than four frames on: the pitchers' swing is stepped by these looks)
          wait = far > 0 ? Math.max(1, Math.min(4, Math.floor(since * (1 / far - 1) * 0.7))) : 4;
        }
      }
      const lk = lookRef.current;
      if (life && frame.current.now % (Math.min(level, 2) + 1) === 0) {
        const k = cam.current.k;
        const view = { cx: (size().w / 2 - cam.current.x) / k, cy: (size().h / 2 - cam.current.y) / k, k };
        const loud = life.step(ms / 1000, plantRef.current, clockRef.current, lk.wind, view, {
          onDrip: (x, strength) => audio.current?.drip(((x - view.cx) * k) / Math.max(200, size().w) * 2, strength),
        }, floorRef.current);
        audio.current?.setBuzz(loud);
      }
      audio.current?.setWind(gustAt(ms / 1000, 0), lk.wind);
      frames++;
      if (ms - last >= 1000) {
        const fps = (frames * 1000) / (ms - last);
        onFps?.(fps);
        // (a gap of more than a second and a half is the page having been in the background, not slowness)
        if (ms - last < 1500) {
          if (fps < 45) {
            if (level < REST && ++level === REST) pose(null); // resting: back to the pose the plant was drawn in
            calm = 0;
          } else if (fps > 57 && level > 0 && ++calm >= hold) {
            level--;
            calm = 0;
            hold = Math.min(60, hold * 2); // each return to full rate that did not last is tried less soon
          }
        }
        governor.current = level;
        frames = 0;
        last = ms;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      pose(null); // return every organ to its rest pose
      life?.dispose();
    };
  }, [animate, onFps, lifeOn]);

  /* -------------------------------------------------------------- scene */
  const bounds = useMemo(() => plantBounds(plant), [plant, version]); // eslint-disable-line react-hooks/exhaustive-deps
  // A plant that hangs lower than the surface its pot stands on is stood higher: the table is drawn further
  // down and the pot gets a stand, so nothing trails through the table top. The engine keeps its own geometry
  // off its ground, but the drawn stems also sag under what they carry (render/bend), and that knows no floor.
  // Drawing only: the engine's ground is unchanged. The stand grows in steps so it does not creep.
  const floorScene = useMemo(() => {
    const g = plant.scene.groundY;
    const sag = bendMatrices(plant, clock, null, 0);
    let low = -Infinity;
    const drop = (nodeId: string, x: number, y: number, r: number): void => {
      const m = sag.get(nodeId);
      const yy = (m ? m[1] * x + m[3] * y + m[5] : y) + r;
      if (yy > low) low = yy;
    };
    for (const leaf of Object.values(plant.leaves)) {
      if (leafDecline(plant, leaf, clock) >= 1) continue;
      const tip = matureLeaf(leaf).tip;
      drop(leaf.nodeId, tip.x, tip.y, 2);
      const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
      const p = t?.pitcherId ? plant.pitchers[t.pitcherId] : null;
      if (p) for (const c of pitcherCollisionWorld(p)) drop(leaf.nodeId, c.x, c.y, c.r);
    }
    return low + 22 > g ? { ...plant.scene, groundY: g + Math.ceil((low + 22 - g) / 36) * 36 } : plant.scene;
  }, [plant, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const floorY = floorScene.groundY;
  floorRef.current = floorY;
  // the lamp hangs clear of everything under it: the plant, its supports and its flower spikes
  const lampY = useMemo(() => {
    if (!day || !look.lamp) return null;
    let top = bounds.minY;
    for (const f of Object.values(plant.flowers)) {
      const n = plant.nodes[f.nodeId];
      if (n) top = Math.min(top, n.pos.y - f.length);
    }
    return lampHeight(top);
  }, [bounds, plant, version, !!day, look.lamp]); // eslint-disable-line react-hooks/exhaustive-deps
  const lampMoved = lampRef.current !== lampY;
  lampRef.current = lampY;
  // the room follows the plant, the floor and the space the controls leave
  useLayoutEffect(() => {
    updateRoom();
    applyCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plant, version, floorY, lampY, look.backdrop, inset?.top, inset?.right, inset?.bottom, inset?.left]);
  useEffect(() => {
    if (lampMoved && autoTrack) fit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lampY]);
  const windows = !!day && hasWindows(look);
  const skyLight = windows ? day!.light : 1;
  const skyWarm = windows ? day!.warm : 0;

  // Painting order of every piece (see render/drawOrder). A vine is painted internode by internode.
  // The order is carried from one growth event to the next, so pieces already on screen keep their places.
  const lastOrder = useRef<{ plant: Plant; order: ReturnType<typeof drawOrder> } | null>(null);
  const order = useMemo(() => {
    const o = drawOrder(plant, lastOrder.current?.plant === plant ? lastOrder.current.order : undefined);
    lastOrder.current = { plant, order: o };
    return o;
  }, [plant, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const rankOf = (kind: Parameters<typeof pieceKey>[0], id: string): number => order.rank.get(pieceKey(kind, id)) ?? -1;
  // The list of organs is rebuilt only when something it depends on has changed. A redraw for any other reason
  // (the sky through the windows, the room, the space the controls leave) hands React the same elements back,
  // and React then has nothing to compare.
  const { drawn, culled } = useMemo(() => {
    const items: Array<{ z: number; el?: JSX.Element; stem?: { vid: string; si: number } }> = [];
    // the finest marks are only drawn once they are big enough on screen to be seen
    const fineVines = view.all || Math.pow(2, view.bucket / 3) * look.detail >= 0.9;
    for (const vid of plant.vineOrder) {
      const vine = plant.vines[vid];
      if (vine.bornAt > clock) continue;
      for (let si = 0; si < vine.nodeIds.length; si++) {
        if (plant.nodes[vine.nodeIds[si]].bornAt > clock) break;
        items.push({ z: rankOf('stem', vine.nodeIds[si]), stem: { vid, si } });
      }
    }
    for (const f of Object.values(plant.flowers)) {
      if (f.bornAt > clock) continue;
      items.push({ z: rankOf('flower', f.id), el: <FlowerView key={f.id} look={look} plant={plant} flower={f} clockKey={Math.round(clock * 8) / 8} /> });
    }
    const lodK = Math.pow(2, view.bucket / 3) * look.detail;
    const region = view.all ? null : view.region;
    let culled = 0;
    for (const leaf of Object.values(plant.leaves)) {
      if (leaf.bornAt > clock) continue;
      if (region) {
        const b = chainBox(plant, leaf);
        if (b.x1 < region.x0 || b.x0 > region.x1 || b.y1 < region.y0 || b.y0 > region.y1) {
          culled++;
          continue;
        }
      }
      const leafLod = view.all ? 0 : lodFor(leaf.length * leaf.lengthFactor * lodK, 34, 12);
      const lt = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
      const lp = lt?.pitcherId ? plant.pitchers[lt.pitcherId] : null;
      const leafGone = leafDecline(plant, leaf, clock);
      if (leafGone >= 1) continue; // dropped, waiting to be shed
      const pitcherGone = lp ? pitcherDecline(plant, lp, clock) : 0;
      // growing organs follow the exact clock, dying ones a coarser one, everything else is settled and never re-rendered
      const key = clock - leaf.bornAt <= SETTLE_AGE ? clock : leafGone > 0 || pitcherGone > 0 ? Math.round(clock * 8) / 8 : SETTLED;
      // A leaf is full size long before its pitcher is: from then until the pitcher has opened it changes only in
      // colour and in the thickness of the stem it clasps, slowly, and a coarser clock redraws it eight times less often.
      const leafKey = key === clock && clock - leaf.bornAt > LEAF_DURATION + 0.2 ? Math.round(clock * 8) / 8 : key;
      items.push({ z: rankOf('leaf', leaf.id), el: <LeafView key={leaf.id} fine={view.all || leaf.length * leaf.lengthFactor * lodK >= 90} wear={Math.min(3, Math.floor(Math.max(0, clock - leaf.bornAt) / 26))} shadeId={`${uid}-ls`} look={look} lod={leafLod} plant={plant} leaf={leaf} clockKey={leafKey} selected={selectedId === leaf.id} /> });
      const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
      if (!t || t.bornAt > clock) continue;
      items.push({ z: rankOf('tendril', t.id), el: <TendrilView key={t.grip ? `${t.id}@${Math.round(t.grip.x)},${Math.round(t.grip.y)}` : t.id} look={look} plant={plant} leaf={leaf} clockKey={key} selected={selectedId === t.id} /> });
      const p = t.pitcherId ? plant.pitchers[t.pitcherId] : null;
      if (!p || pitcherGone >= 1) continue;
      items.push({
        z: rankOf('pitcher', p.id),
        el: <PitcherView key={p.id} look={look} lod={view.all ? 0 : lodFor(p.size * lodK, 30, 10)} plant={plant} leaf={leaf} pitcher={p} appearance={p.appearance} clockKey={key} selected={selectedId === p.id} uid={uid} />,
      });
    }
    items.sort((a, b) => a.z - b.z);
    // internodes of one vine that are neighbours in the order are painted as one run
    const drawn: JSX.Element[] = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.stem) {
        drawn.push(it.el!);
        continue;
      }
      const { vid, si } = it.stem;
      let to = si + 1;
      while (i + 1 < items.length && items[i + 1].stem?.vid === vid && items[i + 1].stem?.si === to) {
        to++;
        i++;
      }
      const vine = plant.vines[vid];
      // a vine with an elongating internode follows the exact clock; older ones only thicken slowly
      const lastNode = vine.nodeIds.length ? plant.nodes[vine.nodeIds[vine.nodeIds.length - 1]] : null;
      const growing = clock < plant.clock || (lastNode !== null && clock - lastNode.bornAt < STEM_DURATION + 0.2);
      drawn.push(
        <VineView key={`${vid}:${si}`} from={si} to={to} soilClip={`${uid}-soil`} fine={fineVines} look={look} plant={plant} vine={vine} nodeCount={vine.nodeIds.length} clock={growing ? clock : Math.round(clock * 8) / 8} selected={selectedId === vine.id} />,
      );
    }
    return { drawn, culled };
  }, [plant, version, clock, view, look, selectedId, order, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  let grid: JSX.Element | null = null;
  if (showGrid) {
    const step = 50;
    const x0 = Math.floor((bounds.minX - 400) / step) * step;
    const x1 = Math.ceil((bounds.maxX + 400) / step) * step;
    const y0 = Math.floor((bounds.minY - 400) / step) * step;
    const y1 = Math.ceil((bounds.maxY + 300) / step) * step;
    let minor = '';
    let major = '';
    for (let x = x0; x <= x1; x += step) (x % 250 === 0 ? (major += `M${x} ${y0}V${y1}`) : (minor += `M${x} ${y0}V${y1}`));
    for (let y = y0; y <= y1; y += step) (y % 250 === 0 ? (major += `M${x0} ${y}H${x1}`) : (minor += `M${x0} ${y}H${x1}`));
    grid = (
      <g data-role="screen" fill="none" pointerEvents="none">
        <path d={minor} stroke="#8a8468" strokeOpacity={0.16} strokeWidth={0.5} />
        <path d={major} stroke="#8a8468" strokeOpacity={0.32} strokeWidth={0.7} />
        <path d={`M${x0} 0H${x1}M0 ${y0}V${y1}`} stroke="#b0563a" strokeOpacity={0.35} strokeWidth={0.8} />
      </g>
    );
  }

  const plain = look.backdrop === 'paper';
  // only the lab's own scene gets the field: a dozen gallery cards would each pay for a blend
  const tintUrl = interactive && look.variation > 0 ? (variationTile()?.url ?? null) : null;
  useLayoutEffect(() => {
    tintBox.current = plantBounds(plant, false);
    layTint();
    if (tintUrl) applyCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tintUrl, plant, version]);
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', isolation: 'isolate', background: plain ? PAPER : WALL }}>
      {!plain && <FarBackdrop ref={farRef} style={look.backdrop} seed={plant.seed} uid={uid} fromLeft={lightDir(look).x >= 0} light={skyLight} warm={skyWarm} />}
      {/* a layer of its own (the transform): its wide blurred edge is costly to paint and must not be repainted under the swaying plant */}
      {!plain && <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', opacity: 0.12 + 0.88 * skyLight, transform: 'translateZ(0)', willChange: 'transform', ...glowStyle(look) }} />}
      <svg ref={svgRef} className="scene" data-culled={culled} style={{ touchAction: 'none', cursor: interactive ? 'grab' : 'default' }} width="100%" height="100%">
        {plain && (
          <defs>
            <radialGradient id={`${uid}-vig`} cx="0.5" cy="0.45" r="0.75">
              <stop offset="0.55" stopColor="#f7f3e9" stopOpacity="0" />
              <stop offset="1" stopColor="#d8cfba" stopOpacity="0.55" />
            </radialGradient>
          </defs>
        )}
        {plain && <Vignette uid={uid} />}
        <g ref={worldRef} data-role="world">
          <LeafShadeDefs id={`${uid}-ls`} />
          <clipPath id={`${uid}-soil`}>
            <rect x={-20000} y={-40000} width={40000} height={40000.4} />
          </clipPath>
          {!plain && <WorldBackdrop uid={uid} look={look} groundY={floorY - WALL_BACK} footY={floorY} room={hasWalls(look) ? room : null} />}
          {grid}
          {lampY !== null && <LampView uid={uid} y={lampY} on={day!.lampOn} ceiling={hasWalls(look) ? room.y0 : null} />}
          <PotView plant={plant} uid={uid} scene={floorScene} look={look} mossy={Math.min(3, Math.floor(clock / 45))} />
          {drawn}
          <DebugOverlay plant={plant} flags={debug} lastSolve={lastSolve} clock={clock} version={version} />
        </g>
      </svg>
      {/* Flies, drops and dust have a layer to themselves: they move on every frame, and in the plant's own SVG each mote would have the plant under it repainted. */}
      {interactive && (
        <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', willChange: 'transform' }}>
          <g ref={lifeWorldRef}>
            <g ref={lifeRef} />
          </g>
        </svg>
      )}
      {tintUrl && (
        <div
          ref={tintRef}
          data-tile={tintUrl}
          style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', willChange: 'transform', pointerEvents: 'none', mixBlendMode: 'soft-light', opacity: Math.min(1, look.variation) * (0.3 + 0.7 * skyLight), backgroundRepeat: 'no-repeat, repeat' }}
        />
      )}
      {/* night in a room with windows: the whole picture dims and cools; dawn and dusk warm it a little */}
      {windows && (skyLight < 0.99 || skyWarm > 0.02) && (
        <div
          data-role="night"
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: `linear-gradient(rgba(14,20,44,${((1 - skyLight) * 0.42).toFixed(3)}), rgba(14,20,44,${((1 - skyLight) * 0.34).toFixed(3)})), rgba(255,150,70,${(skyWarm * 0.1).toFixed(3)})` }}
        />
      )}
    </div>
  );
});
