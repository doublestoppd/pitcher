import { forwardRef, useEffect, startTransition, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { PAPER } from '../engine/color';
import { f2, matToSvg, smoothstep } from '../engine/geometry';
import { matureLeaf } from '../engine/leafShape';
import { pitcherCollisionWorld } from '../engine/pitcherShape';
import { NO_SWAY, chainPose, leafDecline, pitcherDecline } from '../engine/pose';
import type { ChainPose, Sway } from '../engine/pose';
import type { Mat } from '../engine/geometry';
import type { SolveDebug } from '../engine/solver';
import { getIndex, plantBounds } from '../engine/spatial';
import { LEAF_DURATION, PITCHER_DURATION, STEM_DURATION } from '../engine/types';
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
import { LeafShadeDefs, LeafView, PitcherView, PotView, SETTLED, TendrilView, TendrilWrapView, VineView, leafTransform, tendrilPath } from './views';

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
  /** For checks: sway passes written so far, the organs those wrote, and the frame-rate governor's level (0 = sway may be written on every frame). */
  stats(): { swayWrites: number; swayParts: number; swayLooks: number; governor: number; room: number; zoom: number; layerPaints: number };
}

/**
 * The pedestal stands out in the room, not against the wall: the wall meets the floor this far above
 * the pedestal's foot, so there is floor behind it. Drawing only.
 */
const WALL_BACK = 130;
/** The lamp's cord meets the ceiling this far above the top of the back wall: out in the room over the stand, as the stand's feet are below the foot of the wall (130 * 0.42 / 0.62, the slopes the ceiling's and the floor's edges are drawn with). */
const CEILING_OUT = 88;
/** The back wall's layer is never painted larger than this many times its artwork (1600 by 1000); closer in, it is stretched. */
const FAR_MAX_SCALE = 2.2;
/** The room's size, as a scale of its artwork (1600 by 1000): the smallest that held the full-grown plants tried on a phone. A larger one made the plant look lost in it. */
const ROOM_SCALE = Math.pow(1.3, 4);
/** How far out the camera may go, as a share of the zoom that frames the whole plant. */
const ZOOM_OUT = 0.9;
/** The nearest the camera goes, in screen pixels per world unit: a pitcher about fills a phone screen. Nearer there is only the inside of one leaf to see. */
const ZOOM_IN = 6;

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
const LOD_STAGES = 3;
/** How far the plant's layer reaches past the view on every side, as a share of the view (see `layPlant`). */
const OVERSCAN = 0.25;
const OVERSCAN_ZOOMING = 0.06;

/**
 * The elements the sway moves, sorted once after each redraw so that the sway, which looks at them on nearly
 * every frame, has no names to put together and nothing to look up: each leaf with its tendril and pitcher,
 * each internode, each flower spike.
 */
interface AnimParts {
  all: Map<string, Element>;
  chains: Array<{ id: string; leafKey: string; leaf: Element; tendrilKey: string; tendril: Element | null; pitcherKey: string; pitcher: Element | null }>;
  segs: Array<{ id: string; key: string; el: Element }>;
  spikes: Array<{ id: string; key: string; el: Element }>;
}

/** What the scene currently draws: a zoom bucket (for level of detail) and the world region kept in the DOM. */
interface ViewState {
  bucket: number;
  /**
   * A new level of detail is brought in over a few frames, a share of the organs at a time (`stage` of
   * `LOD_STAGES` done; the rest are still drawn for the bucket before, `prev`): swapping the drawing of every
   * organ in one frame is the largest single piece of work the page ever hands the browser.
   */
  prev: number;
  stage: number;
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
  const { plant, version, clock, uid, selectedId = null, onSelect, debug = NO_DEBUG, lastSolve = null, animate = false, showGrid = false, interactive = true, autoTrack = false, look = DEFAULT_LOOK, onFps, inset, onUserCamera, frame: framing = 'all', pitcherSlop = 0, day = null } = props;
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
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const farRef = useRef<HTMLDivElement>(null);
  const lifeRef = useRef<SVGGElement>(null);
  const lifeWorldRef = useRef<SVGGElement>(null);
  const lifeSvgRef = useRef<SVGSVGElement>(null);
  /** Height of the lamp's shade, or null when there is no lamp. */
  const lampRef = useRef<number | null>(null);
  /** Where the table top is drawn (see `floorScene`). */
  const floorRef = useRef(plant.scene.groundY);
  const audio = useRef<AmbientAudio | null>(null);
  const cam = useRef<Camera>({ x: 0, y: 0, k: 1 });
  /** The view's size in pixels, read once and again after a resize: asking the browser on every frame makes it lay the page out each time. */
  const vp = useRef({ w: 0, h: 0 });
  const size = (): { w: number; h: number } => {
    if (!vp.current.w && boxRef.current) vp.current = { w: boxRef.current.clientWidth, h: boxRef.current.clientHeight };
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

  const [view, setView] = useState<ViewState>({ bucket: 0, prev: 0, stage: LOD_STAGES, region: null, all: false });
  /** The view last asked for (`viewRef`) and the one on the page (`shownRef`): a redraw for a new view is worked out in the background and lands a few frames later. */
  const viewRef = useRef(view);
  const shownRef = useRef(view);
  useLayoutEffect(() => {
    shownRef.current = view;
  }, [view]);
  // the next share of the organs takes the new level of detail a frame after the last did
  useEffect(() => {
    if (view.stage >= LOD_STAGES) return;
    const id = requestAnimationFrame(() => {
      if (viewRef.current !== view) return; // a newer view has been asked for since, and carries the stage on
      const next = { ...view, stage: view.stage + 1 };
      viewRef.current = next;
      startTransition(() => setView(next));
    });
    return () => cancelAnimationFrame(id);
  }, [view]);
  /** When the plant was last redrawn for growth: while it grows it is redrawn all the time anyway, and a redraw in the background would only be started over by each of those. */
  const grewAt = useRef(0);
  useLayoutEffect(() => {
    grewAt.current = performance.now();
  }, [clock, version]);
  /**
   * Keep the zoom bucket and the drawn region in step with the camera (re-renders only when they change).
   *
   * A new level of detail redraws most organs and a new region adds and removes them; done at once, either stalls
   * the gesture that caused it for a tenth of a second or more. They are handed to React as a transition instead:
   * the new drawing is worked out in slices between frames while the camera keeps moving, and put on the page when
   * it is ready. The region is asked for before the view reaches the edge of what is drawn, so that it is there in
   * time; should the view get there first, the redraw is done on the spot after all.
   */
  const syncView = (): void => {
    const c = cam.current;
    const v = viewRef.current;
    const bucket = Math.round(Math.log2(c.k) * 3);
    let region = v.region;
    let urgent = false;
    if (interactive) {
      const w = size().w / c.k;
      const h = size().h / c.k;
      const x0 = -c.x / c.k;
      const y0 = -c.y / c.k;
      const lead = 0.4;
      // (kept while zooming in until it is twice the size it need be: the organs taken off the page on the way in
      // would only have to be put back on the way out, and putting them there is what costs)
      if (!region || region.x1 - region.x0 > w * 5.4 || region.y1 - region.y0 > h * 5.4 || x0 - w * lead < region.x0 || y0 - h * lead < region.y0 || x0 + w * (1 + lead) > region.x1 || y0 + h * (1 + lead) > region.y1) {
        region = { x0: x0 - w * 0.85, y0: y0 - h * 0.85, x1: x0 + w * 1.85, y1: y0 + h * 1.85 };
      }
      const on = shownRef.current.region;
      urgent = !on || x0 < on.x0 || y0 < on.y0 || x0 + w > on.x1 || y0 + h > on.y1 || performance.now() - grewAt.current < 150;
    } else {
      region = null;
      urgent = true;
    }
    if (bucket !== v.bucket || region !== v.region) {
      const next = bucket === v.bucket ? { ...v, region } : { ...v, bucket, region, prev: v.bucket, stage: urgent ? LOD_STAGES : 1 };
      viewRef.current = next;
      if (urgent) setView(next);
      else startTransition(() => setView(next));
    } else if (urgent && shownRef.current !== v) setView(v);
  };
  /** The size the back wall's layer was last painted at (as a scale of its artwork), and the timer that repaints it once a zoom has settled. */
  const farScale = useRef(0);
  const farSettle = useRef(0);
  useEffect(() => () => window.clearTimeout(farSettle.current), []);
  /** The furthest out the camera may zoom: the view never takes in more than the room. */
  const minZoom = useRef(0.05);
  /**
   * Keep the camera with the plant. It cannot zoom out much past the view that shows the whole plant: further out
   * there is only an empty room to see. Sideways it may go as far as that widest view reaches, which in a walled
   * room takes in the side walls; up and down it stays between the ceiling and the near edge of the floor.
   */
  const confine = (): void => {
    const w = size().w;
    const h = size().h;
    const r = roomRef.current;
    const walled = hasWalls(lookRef.current);
    const ey = walled ? (r.floor - r.y0) * 0.1 : 0;
    const y0 = r.y0 - ey;
    const c = cam.current;
    // (never so far out that the view is taller than the room, or, where the backdrop has no side walls, wider than it)
    const least = Math.max(h / (r.y1 - y0), walled ? 0 : w / (r.x1 - r.x0));
    const fitAll = fitTarget(true);
    minZoom.current = Math.max(least, fitAll.k * ZOOM_OUT);
    const k = Math.min(Math.max(ZOOM_IN, minZoom.current), Math.max(c.k, minZoom.current));
    if (k !== c.k) {
      // zoom about the middle of the view
      c.x = w / 2 - ((w / 2 - c.x) * k) / c.k;
      c.y = h / 2 - ((h / 2 - c.y) * k) / c.k;
      c.k = k;
    }
    // how far past the back wall's corners the widest view reaches (a tenth of the wall at least, so the corners can be seen)
    const ex = walled ? Math.max((r.x1 - r.x0) * 0.1, (w / minZoom.current - (r.x1 - r.x0)) / 2 + (r.x1 - r.x0) * 0.1) : 0;
    c.x = Math.max(w - (r.x1 + ex) * k, Math.min(-(r.x0 - ex) * k, c.x));
    // Downwards the stand's feet set the limit: below them there is only floor, and scrolling down it showed how
    // large and empty the room is. At the widest view the feet stay where the whole-plant view puts them (less a
    // little slack, 6% of the screen); zoomed in to twice that or more they can be brought up to just above the
    // middle of the screen, to look at the stand.
    const foot = floorRef.current;
    const widest = h / 2 + (fitAll.y + foot * fitAll.k - h / 2) * (minZoom.current / fitAll.k) - h * 0.06;
    const near = Math.min(widest, h * 0.45);
    const t = Math.max(0, Math.min(1, k / minZoom.current - 1));
    const least_y = widest + (near - widest) * t - foot * k;
    c.y = Math.max(Math.max(h - r.y1 * k, least_y), Math.min(-y0 * k, c.y));
  };
  /** The camera the plant's layer was last painted for, and the view's size then. */
  const painted = useRef<{ x: number; y: number; k: number; w: number; h: number; mx: number; my: number } | null>(null);
  const plantSettle = useRef(0);
  /** How often the plant's layer has been painted afresh for a new camera (a measure for tests). */
  const layerPaints = useRef(0);
  /**
   * The room, the pot and the lamp have a layer of their own under the plant's (lab scene only), placed with it.
   * They change by themselves (the lamp fades on and off and rises as the plant grows, over a second or two),
   * and in the plant's own drawing every frame of such a change had the whole plant painted again.
   */
  const roomSvgRef = useRef<SVGSVGElement>(null);
  const roomWorldRef = useRef<SVGGElement>(null);
  useEffect(() => () => window.clearTimeout(plantSettle.current), []);
  /**
   * Put the plant where the camera is. Writing the camera into the drawing makes the browser paint the whole plant
   * again, so a moving camera used to cost a full repaint on every frame. The plant's layer is instead painted a
   * little larger than the view and then only moved by the compositor, which costs nothing, until the view nears
   * the layer's edge; then it is painted again around the new place. A zoom is followed the same way for a few
   * per cent (too little a stretch to see), painted afresh beyond that and once more as soon as the zoom rests.
   */
  const layPlant = (fresh = false): void => {
    const svg = svgRef.current;
    const world = worldRef.current;
    if (!svg || !world) return;
    // (the layer of flies, drops and dust lies on the plant's and is placed with it)
    const lifeSvg = lifeSvgRef.current;
    const c = cam.current;
    if (!interactive) {
      world.setAttribute('transform', `translate(${c.x.toFixed(2)} ${c.y.toFixed(2)}) scale(${c.k.toFixed(6)})`);
      return;
    }
    const { w, h } = size();
    const dpr = window.devicePixelRatio || 1;
    const snap = (v: number): number => Math.round(v * dpr) / dpr;
    const p = painted.current;
    window.clearTimeout(plantSettle.current);
    let zooming = false;
    // Zoomed in past the size the back wall's whole picture can be kept at, the wall is painted like the plant's
    // layer instead: only the part in view, at the size it is seen at (stretched, it was blurred beside the plant).
    const far = farRef.current;
    const cropFar = !!far && c.k * roomRef.current.scale > FAR_MAX_SCALE;
    if (!fresh && p && p.w === w && p.h === h && (!cropFar || (farBox.current !== null && farRoom.current === roomRef.current))) {
      const s = c.k / p.k;
      const still = Math.abs(s - 1) < 1e-7;
      zooming = !still;
      // (moved by whole device pixels, so the layer is not resampled)
      const tx = still ? snap(c.x - p.x) : c.x - s * p.x + p.mx * (1 - s);
      const ty = still ? snap(c.y - p.y) : c.y - s * p.y + p.my * (1 - s);
      const covers = tx - p.mx <= 0 && ty - p.my <= 0 && tx - p.mx + s * (w + 2 * p.mx) >= w && ty - p.my + s * (h + 2 * p.my) >= h;
      if (covers && Math.abs(s - 1) <= Math.min(0.15, 0.075 * dpr)) {
        const move = still ? `translate(${tx}px, ${ty}px)` : `translate(${tx.toFixed(3)}px, ${ty.toFixed(3)}px) scale(${s.toFixed(6)})`;
        svg.style.transform = move;
        if (lifeSvg) lifeSvg.style.transform = move;
        if (roomSvgRef.current) roomSvgRef.current.style.transform = move;
        if (cropFar && far) far.style.transform = move;
        if (!still) plantSettle.current = window.setTimeout(() => layPlant(true), 70);
        return;
      }
    }
    // The margin is there for panning. In the middle of a zoom the layer is painted again every few frames
    // whatever its size, and every bit of margin is more to paint each time: it gets a narrow one until the
    // zoom rests.
    layerPaints.current++;
    const over = zooming ? OVERSCAN_ZOOMING : OVERSCAN;
    const mx = Math.round(w * over);
    const my = Math.round(h * over);
    const at = { x: snap(c.x), y: snap(c.y), k: c.k, w, h, mx, my };
    const worldAt = `translate(${(at.x + mx).toFixed(3)} ${(at.y + my).toFixed(3)}) scale(${at.k.toFixed(6)})`;
    if (zooming) plantSettle.current = window.setTimeout(() => layPlant(true), 120);
    for (const [el, g] of [[svg, world], [lifeSvg, lifeWorldRef.current], [roomSvgRef.current, roomWorldRef.current]] as const) {
      if (!el || !g) continue;
      if (!p || p.w !== w || p.h !== h || p.mx !== mx || p.my !== my) {
        el.style.left = `${-mx}px`;
        el.style.top = `${-my}px`;
        el.style.width = `${w + 2 * mx}px`;
        el.style.height = `${h + 2 * my}px`;
      }
      g.setAttribute('transform', worldAt);
      el.style.transform = 'translate(0px, 0px)';
    }
    if (cropFar && far) {
      const r = roomRef.current;
      const per = at.k * r.scale; // screen pixels per unit of the artwork
      far.style.left = `${-mx}px`;
      far.style.top = `${-my}px`;
      far.style.width = `${w + 2 * mx}px`;
      far.style.height = `${h + 2 * my}px`;
      far.style.transform = 'translate(0px, 0px)';
      farBox.current = `${((-mx - at.x) / per + ROOM_W / 2).toFixed(3)} ${((-my - at.y) / at.k - r.y0) / r.scale} ${((w + 2 * mx) / per).toFixed(3)} ${((h + 2 * my) / per).toFixed(3)}`;
      farScale.current = 0;
      farRoom.current = r;
      window.clearTimeout(farSettle.current);
      frameFar();
    }
    painted.current = at;
  };
  /** The part of the back wall's artwork its layer shows while zoomed in (a viewBox), or null while it shows the whole picture. */
  const farBox = useRef<string | null>(null);
  const farRoom = useRef<Room | null>(null);
  /** Give every picture of the back wall the frame it should have (pictures come and go at dawn and dusk). */
  const frameFar = (): void => {
    const box = farBox.current ?? `0 0 ${ROOM_W} ${ROOM_H}`;
    farRef.current?.querySelectorAll(':scope > svg').forEach((el) => {
      if (el.getAttribute('viewBox') !== box) el.setAttribute('viewBox', box);
    });
  };
  useLayoutEffect(frameFar);
  const applyCamera = (): void => {
    confine();
    const c = cam.current;
    layPlant();
    const far = farRef.current;
    if (far && c.k * roomRef.current.scale <= FAR_MAX_SCALE) {
      if (farBox.current !== null) {
        // back from the cropped picture to the whole one
        farBox.current = null;
        far.style.left = '0px';
        far.style.top = '0px';
        frameFar();
      }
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
          far.style.transform = `translate(${(now.x - (ROOM_W / 2) * roomRef.current.scale * now.k).toFixed(2)}px, ${(now.y + roomRef.current.y0 * now.k).toFixed(2)}px) scale(${((now.k * roomRef.current.scale) / want).toFixed(5)})`;
        }, 220);
      // (the artwork's middle stands on the pot's line: in a walled room its middle window is the one between the side walls)
      far.style.transform = `translate(${(c.x - (ROOM_W / 2) * r.scale * c.k).toFixed(2)}px, ${(c.y + r.y0 * c.k).toFixed(2)}px) scale(${(target / farScale.current).toFixed(5)})`;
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
    if (boxRef.current) ro.observe(boxRef.current);
    return () => {
      window.removeEventListener('resize', onResize);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive]);

  /** A camera move in progress (see `fit`). */
  const glide = useRef(0);
  /** A wheel zoom in progress: the zoom asked for (0 when there is none), the point it is about and the time of its last step. */
  const wheelRef = useRef({ to: 0, at: { x: 0, y: 0 }, t: 0, raf: 0 });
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
    // The room is one size: large enough for a full-grown plant from the start, so that it does not swell as the
    // plant grows (a seedling stands in a large room, and the camera is simply nearer to it). Only a plant that
    // outgrows even that gets a larger one.
    const walled = hasWalls(lookRef.current);
    // (a walled room is as wide as its middle bay whatever the view: only where the backdrop is the whole picture must the view fit inside it)
    const need = Math.max(ROOM_SCALE, walled ? 0 : (Math.max(-left, right) / (ROOM_W / 2)) * 1.04, ((floorRef.current - WALL_BACK - top) / ROOM_FLOOR) * 1.04);
    const held = roomOf.current.plant === plantRef.current ? roomOf.current.scale : 0;
    const scale = need <= held ? held : Math.pow(1.3, Math.ceil(Math.log(need) / Math.log(1.3) - 1e-9));
    const floor = floorRef.current - WALL_BACK;
    const next = roomAt(scale, floor, walled);
    if (roomOf.current.plant !== plantRef.current || scale !== roomRef.current.scale || floor !== roomRef.current.floor || next.x1 !== roomRef.current.x1) {
      roomOf.current = { plant: plantRef.current, scale };
      roomRef.current = next;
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
        const s = boxRef.current!.getBoundingClientRect();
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
    stats: () => ({ swayWrites: swayWrites.current, swayParts: swayParts.current, swayLooks: swayLooks.current, governor: governor.current, room: roomRef.current.scale, zoom: cam.current.k, layerPaints: layerPaints.current }),
    exportSvg() {
      // the export needs every organ at full detail, not just what the camera currently shows
      flushSync(() => setView({ ...viewRef.current, all: true }));
      try {
        return snapshot();
      } finally {
        flushSync(() => setView(viewRef.current));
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
      const cw = clone.querySelector('[data-role="world"]');
      cw?.removeAttribute('transform');
      // (the room and the pot are drawn in a layer of their own: in the picture they go back under the plant)
      if (cw && roomWorldRef.current) {
        const first = cw.firstChild;
        for (const n of Array.from(roomWorldRef.current.children)) cw.insertBefore(n.cloneNode(true), first);
      }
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
    if (boxRef.current) ro.observe(boxRef.current);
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
    // (measured from the view, not from the plant's layer, which is larger than the view and moves about)
    const local = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
      const r = boxRef.current!.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const zoomAt = (p: { x: number; y: number }, factor: number): void => {
      const c = cam.current;
      const k = Math.min(Math.max(ZOOM_IN, minZoom.current), Math.max(0.05, minZoom.current, c.k * factor));
      const f = k / c.k;
      cam.current = { k, x: p.x - (p.x - c.x) * f, y: p.y - (p.y - c.y) * f };
      applyCamera();
      userCamera.current?.();
    };
    const down = (e: PointerEvent): void => {
      cancelAnimationFrame(glide.current);
      wheelRef.current.to = 0;
      svg.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) {
        moved = 0;
        downTarget = e.target as Element;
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
      if (pointers.size === 1) {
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
      if (had && pointers.size === 0 && moved < 5 && onSelect) {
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
    // A wheel notch asks for a zoom some 17% in or out. Taken at once that is a jump; the camera is eased toward
    // the zoom asked for instead, covering most of what is left every 80 ms, about the point under the pointer.
    // (kept outside this effect, which is set up again whenever the scene is drawn with a new handler)
    const wh = wheelRef.current;
    const ease = (now: number): void => {
      const c = cam.current;
      const dt = Math.min(64, now - wh.t);
      wh.t = now;
      const left = Math.log(wh.to / c.k);
      if (Math.abs(left) < 0.002) {
        zoomAt(wh.at, wh.to / c.k);
        wh.to = 0;
        return;
      }
      zoomAt(wh.at, Math.exp(left * (1 - Math.exp(-dt / 80))));
      // (stopped by a limit: nothing more to do)
      if (cam.current.k === c.k) wh.to = 0;
      else glide.current = wh.raf = requestAnimationFrame(ease);
    };
    const wheel = (e: WheelEvent): void => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016));
      // (a trackpad pinch comes as many small steps and is smooth already: it is followed as it comes)
      if (e.ctrlKey || Math.abs(e.deltaY) < 20) {
        wh.to = 0;
        cancelAnimationFrame(glide.current);
        zoomAt(local(e), factor);
        return;
      }
      // (something else may have taken the camera and stopped the easing: then this notch starts it afresh)
      const going = wh.to > 0 && glide.current === wh.raf && performance.now() - wh.t < 1500;
      wh.to = Math.min(Math.max(ZOOM_IN, minZoom.current), Math.max(0.05, minZoom.current, (going ? wh.to : cam.current.k) * factor));
      wh.at = local(e);
      if (!going) {
        cancelAnimationFrame(glide.current);
        wh.t = performance.now() - 16;
        glide.current = wh.raf = requestAnimationFrame(ease);
      }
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
  }, [interactive, onSelect]);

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
  const anim = useRef<AnimParts>({ all: new Map(), chains: [], segs: [], spikes: [] });
  const swing = useRef(new PitcherSwing());
  /**
   * What the sway last wrote to each organ. React writes an organ's rest pose
   * whenever it re-renders it (a growing or dying organ, every frame) and a
   * re-created element starts with none, so after every render the swayed pose
   * is put back before the browser paints. Without this an organ shows its
   * rest pose until the next sway pass, which on a large plant is two frames away.
   */
  const posed = useRef(new Map<string, { transform: string | null; d: string | null }>());
  /**
   * The organs React has redrawn since the sway last wrote them: their pose on the page is an old one (put back
   * above), so the next sway pass writes them whether they have moved or not. Only these: a growing plant redraws
   * a handful of organs at a time, and writing all the others again with them was most of what growing cost.
   */
  const stale = useRef(new Set<string>());
  /** Set when React has redrawn organs since the sway last looked: the next frame looks again without waiting. */
  const renderedSinceSway = useRef(false);
  /** For checks: how many sway passes have been written, how many organs those wrote, and the governor's level (0 = every frame). */
  const swayWrites = useRef(0);
  const swayParts = useRef(0);
  const swayLooks = useRef(0);
  const governor = useRef(0);
  /** Frame counter and the frame of the last sway pass. */
  const frame = useRef({ now: 0, posedAt: -10 });
  useLayoutEffect(() => {
    const map = new Map<string, Element>();
    const parts: AnimParts = { all: map, chains: [], segs: [], spikes: [] };
    svgRef.current?.querySelectorAll('[data-anim]').forEach((el) => {
      const key = el.getAttribute('data-anim')!;
      map.set(key, el);
      const cut = key.indexOf(':');
      const kind = key.slice(0, cut);
      const id = key.slice(cut + 1);
      if (kind === 'seg') parts.segs.push({ id, key, el });
      else if (kind === 'flower') parts.spikes.push({ id, key, el });
      else if (kind === 'leaf') parts.chains.push({ id, leafKey: key, leaf: el, tendrilKey: `tendril:${id}`, tendril: null, pitcherKey: `pitcher:${id}`, pitcher: null });
    });
    for (const ch of parts.chains) {
      ch.tendril = map.get(ch.tendrilKey) ?? null;
      ch.pitcher = map.get(ch.pitcherKey) ?? null;
    }
    anim.current = parts;
    const f = frame.current;
    if (f.posedAt < 0) return; // no sway: the rest pose React wrote is the right one
    for (const [key, el] of map) {
      const w = posed.current.get(key);
      let redrawn = !w;
      if (w) {
        if (w.transform === null) {
          if (el.hasAttribute('transform')) {
            el.removeAttribute('transform');
            redrawn = true;
          }
        } else if (el.getAttribute('transform') !== w.transform) {
          el.setAttribute('transform', w.transform);
          redrawn = true;
        }
        if (w.d !== null && el.getAttribute('d') !== w.d) {
          el.setAttribute('d', w.d);
          redrawn = true;
        }
      }
      if (redrawn && !stale.current.has(key)) {
        stale.current.add(key);
        renderedSinceSway.current = true;
      }
    }
  });
  useEffect(() => {
    /** Where two points of each piece were when the sway last wrote it (world units), to tell how far it has moved since. */
    const shownAt = new Map<string, [number, number, number, number]>();
    type Spot = [number, number, number, number];
    /** How far a piece has moved since it was last written; no limit if it never was, or React has redrawn it since. */
    const gone = (key: string, at: Spot): number => {
      const was = shownAt.get(key);
      if (!was || stale.current.has(key)) return Infinity;
      return Math.max(Math.hypot(at[0] - was[0], at[1] - was[1]), Math.hypot(at[2] - was[2], at[3] - was[3]));
    };
    /**
     * Pose every organ for time `t` (null = the rest pose). The poses are worked out at every look, but they are
     * only written to the page, which makes the browser repaint the plant, when something has moved far enough on
     * screen to be seen (`minMove`, in world units), or has to be written anyway. A pass then writes the pieces
     * that have moved at least half that far and leaves the rest as they are: in a light wind most of a plant is
     * nearly still while a few pitchers swing, and writing the still part as well is what made a pass slow.
     * `all` writes everything. Returns 1 when it wrote, otherwise how far along toward `minMove` the largest
     * movement was (0..1).
     */
    const pose = (t: number | null, minMove = 0, all = true): number => {
      const p = plantRef.current;
      const c = clockRef.current;
      const parts = anim.current;
      swayLooks.current++;
      // cull: only organs inside the viewport are re-posed
      const k = cam.current.k;
      const x0 = -cam.current.x / k;
      const y0 = -cam.current.y / k;
      const x1 = x0 + size().w / k;
      const y1 = y0 + size().h / k;
      const wind = lookRef.current.wind;
      // stems bend joint by joint; everything at a node is drawn under that node's matrix
      const sway = t === null ? null : bendMatrices(p, c, t, wind);
      const work: Array<{ leaf: Leaf; part: AnimParts['chains'][number]; sw: Sway; nm: Mat | undefined; at: Spot; far: number }> = [];
      const segs: Array<{ key: string; el: Element; m: Mat | undefined; at: Spot; far: number }> = [];
      const spikes: Array<{ key: string; el: Element; transform: string | null; at: Spot; far: number }> = [];
      let most = 0;
      let must = all || t === null;
      const note = (far: number): void => {
        if (far === Infinity) must = true;
        else if (far > most) most = far;
      };
      for (const part of parts.chains) {
        const leaf = p.leaves[part.id];
        if (!leaf) continue;
        if (t !== null) {
          const m = leaf.length * 2;
          if (leaf.base.x < x0 - m || leaf.base.x > x1 + m || leaf.base.y < y0 - m || leaf.base.y > y1 + m) continue;
        }
        if (leaf.bornAt > c) continue;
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
        // (only where things are: the tendril's curve is worked out when the chain is written, below)
        const ch = chainPose(p, leaf, c, sw, false);
        if (t !== null && td && pit && ch.attach) swing.current.step(leaf, td, pit, t, wind, gust, ch.tip, ch.attach, nm);
        // the leaf's tip and what hangs from it: where they are, and how far that is from where they were last drawn
        const end = ch.attach ?? ch.tip;
        const at: Spot = nm
          ? [nm[0] * ch.tip.x + nm[2] * ch.tip.y + nm[4], nm[1] * ch.tip.x + nm[3] * ch.tip.y + nm[5], nm[0] * end.x + nm[2] * end.y + nm[4], nm[1] * end.x + nm[3] * end.y + nm[5]]
          : [ch.tip.x, ch.tip.y, end.x, end.y];
        const far = t === null || (stale.current.size > 0 && (stale.current.has(part.tendrilKey) || stale.current.has(part.pitcherKey))) ? Infinity : gone(part.leafKey, at);
        note(far);
        work.push({ leaf, part, sw, nm, at, far });
      }
      if (t !== null) swing.current.separate();
      for (const { id, key, el } of parts.segs) {
        const node = p.nodes[id];
        if (!node) continue;
        const m = sway?.get(id);
        // an internode is moved as a whole: two points of it, its far end and one a little way off, tell how far
        const n = node.pos;
        const at: Spot = m ? [m[0] * n.x + m[2] * n.y + m[4], m[1] * n.x + m[3] * n.y + m[5], m[0] * n.x + m[2] * (n.y + 40) + m[4], m[1] * n.x + m[3] * (n.y + 40) + m[5]] : [n.x, n.y, n.x, n.y + 40];
        const far = t === null ? Infinity : gone(key, at);
        note(far);
        segs.push({ key, el, m, at, far });
      }
      for (const { id, key, el } of parts.spikes) {
        const f = p.flowers[id];
        if (!f) continue;
        const nm = sway?.get(f.nodeId);
        const n = p.nodes[f.nodeId];
        if (!nm || t === null || !n) {
          const at: Spot = [0, 0, 0, 0];
          const far = t === null ? Infinity : gone(key, at);
          note(far);
          spikes.push({ key, el, transform: null, at, far });
          continue;
        }
        // a spike is a springy stalk: it nods about its foot
        const nod = Math.sin(t * 1.1 + f.length) * 0.02 * wind * (0.5 + gustAt(t, n.pos.x));
        const fx = nm[0] * n.pos.x + nm[2] * n.pos.y + nm[4];
        const fy = nm[1] * n.pos.x + nm[3] * n.pos.y + nm[5];
        const at: Spot = [fx, fy, fx + nod * f.length, fy];
        const far = gone(key, at);
        note(far);
        spikes.push({ key, el, transform: matToSvg(nm) + ` rotate(${((nod * 180) / Math.PI).toFixed(2)} ${n.pos.x.toFixed(1)} ${n.pos.y.toFixed(1)})`, at, far });
      }
      if (!must && most < minMove) return most / minMove;

      frame.current.posedAt = t === null ? -10 : frame.current.now;
      if (t === null) {
        posed.current.clear();
        shownAt.clear();
        stale.current.clear();
      }
      const least = all || t === null ? -1 : minMove * 0.5;
      /** Write a pose to an element and remember it (see `posed`). */
      const write = (key: string, el: Element, transform: string | null, d: string | null = null): void => {
        if (transform === null) el.removeAttribute('transform');
        else el.setAttribute('transform', transform);
        if (d !== null) el.setAttribute('d', d);
        if (t !== null) posed.current.set(key, { transform, d });
        stale.current.delete(key);
        swayParts.current++;
      };
      for (const { key, el, m, at, far } of segs) {
        if (far < least) continue;
        write(key, el, m ? matToSvg(m) : null);
        if (t !== null) shownAt.set(key, at);
      }
      for (const { leaf, part, sw, nm, at, far } of work) {
        if (far < least) continue;
        const ch = chainPose(p, leaf, c, sw);
        const vm = nm ? matToSvg(nm) : null;
        write(part.leafKey, part.leaf, (vm ? vm + ' ' : '') + leafTransform(ch.base, ch.leafRot));
        if (ch.tendril && part.tendril) write(part.tendrilKey, part.tendril, vm, tendrilPath(ch));
        if (part.pitcher && ch.matrix) write(part.pitcherKey, part.pitcher, (vm ? vm + ' ' : '') + matToSvg(ch.matrix));
        // (a tendril or pitcher the chain no longer draws is no longer waiting to be written)
        stale.current.delete(part.tendrilKey);
        stale.current.delete(part.pitcherKey);
        if (t !== null) shownAt.set(part.leafKey, at);
      }
      for (const { key, el, transform, at, far } of spikes) {
        if (far < least) continue;
        write(key, el, transform);
        if (t !== null) shownAt.set(key, at);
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
    // so that panning and everything else stay smooth: written less often and in larger steps. It is never
    // stopped: a plant standing still looks dead. It steps back when there is time to spare.
    const COARSER = [1, 1.6, 2.5];
    const TOP = COARSER.length - 1;
    // The plant's own movement (sway, flies, drops) is stepped thirty times a second at most, whatever the screen's
    // rate: a steady thirty reads as smoother than a rate that wanders between forty and sixty. The camera is not
    // held to it: a pan or a zoom follows the finger at the screen's rate.
    const STEP_MS = 1000 / 30;
    let stepped = -Infinity;
    let steps = 0;
    let level = 0;
    let since = 0;
    let calm = 0;
    let hold = 5;
    let wait = 0;
    const tick = (ms: number): void => {
      frames++;
      // (a few milliseconds of slack: frames do not arrive exactly on time, and a frame just short of due must not wait for the next)
      if (ms - stepped < STEP_MS - 4) {
        raf = requestAnimationFrame(tick);
        return;
      }
      stepped = ms - stepped > STEP_MS * 2 ? ms : stepped + STEP_MS;
      steps++;
      frame.current.now++;
      since++;
      // after React has redrawn organs (growth, a new level of detail) the sway looks again at once and writes those
      // (a pan or a zoom alone does not hurry it: an organ coming into view takes up its sway at the next write, a
      // moment later, and the nearer the camera, the smaller the movement that counts as seen)
      const hurry = renderedSinceSway.current;
      renderedSinceSway.current = false;
      if (since > level && (hurry || --wait <= 0)) {
        const far = pose(ms / 1000, (seen * COARSER[level]) / cam.current.k, false);
        if (far >= 1) {
          // seen from afar the plant moves slowly on screen: the next look is put off for about half as long as this write took to come due
          wait = Math.min(4, Math.floor(since * 0.5));
          since = 0;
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
      if (ms - last >= 1000) {
        // (the screen's rate decides whether the page is keeping up; what is reported is the rate the plant moves at)
        const fps = (frames * 1000) / (ms - last);
        onFps?.((steps * 1000) / (ms - last));
        steps = 0;
        // (a gap of more than a second and a half is the page having been in the background, not slowness)
        if (ms - last < 1500) {
          if (fps < 45) {
            if (level < TOP) level++;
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
  // What the organs are drawn with: the look without the settings no organ's drawing depends on. The hour of day,
  // the wind, the lamp, the sound and the flies change nothing about a leaf, and with them left in, every step of the
  // time-of-day slider redrew every organ.
  const organLook = useMemo(
    () => ({ ...look, hour: -1, lamp: true, sound: false, life: true, wind: 1 }),
    [look.lightAngle, look.shadow, look.haze, look.backdrop, look.variation, look.lines, look.detail], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const { drawn, culled, wraps } = useMemo(() => {
    const items: Array<{ z: number; el?: JSX.Element; stem?: { vid: string; si: number } }> = [];
    /** The coils of tendrils that hold the stand: drawn together, behind the whole plant. */
    const wraps: JSX.Element[] = [];
    // the finest marks are only drawn once they are big enough on screen to be seen
    const fineVines = true;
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
      items.push({ z: rankOf('flower', f.id), el: <FlowerView key={f.id} look={organLook} plant={plant} flower={f} clockKey={Math.round(clock * 8) / 8} /> });
    }
    const region = view.all ? null : view.region;
    let culled = 0;
    let nth = -1;
    for (const leaf of Object.values(plant.leaves)) {
      nth++;
      if (leaf.bornAt > clock) continue;
      if (region) {
        const b = chainBox(plant, leaf);
        if (b.x1 < region.x0 || b.x0 > region.x1 || b.y1 < region.y0 || b.y0 > region.y1) {
          culled++;
          continue;
        }
      }
      // (while a new level of detail is being brought in, this organ may still be on the one before)
      const zoom = Math.pow(2, (view.stage >= LOD_STAGES || nth % LOD_STAGES < view.stage ? view.bucket : view.prev) / 3);
      const lodK = zoom * organLook.detail;
      const leafLod = 0; // (nothing is simplified when it is small on screen: it showed when zooming out)
      const lt = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
      const lp = lt?.pitcherId ? plant.pitchers[lt.pitcherId] : null;
      const leafGone = leafDecline(plant, leaf, clock);
      if (leafGone >= 1) continue; // dropped, waiting to be shed
      const pitcherGone = lp ? pitcherDecline(plant, lp, clock) : 0;
      // growing organs follow the exact clock, dying ones a coarser one, everything else is settled and never re-rendered
      let key = clock - leaf.bornAt <= SETTLE_AGE ? clock : leafGone > 0 || pitcherGone > 0 ? Math.round(clock * 8) / 8 : SETTLED;
      if (key === clock && clock - leaf.bornAt > LEAF_DURATION + 0.2 && !view.all) {
        // The leaf is full size and the tendril out: what is left is the pitcher filling out, over five
        // plastochrons and more. Redrawn at every step of the clock it changes by a small fraction of a pixel
        // each time, so it follows a clock stepped just finely enough for a step to stay under about a third
        // of a pixel at this zoom (seen whole, an eighth of a plastochron; close up, the exact clock as before).
        const px = Math.max(leaf.length * leaf.lengthFactor, lp ? lp.size * 2 : 0) * zoom;
        const steps = Math.pow(2, Math.ceil(Math.log2(Math.max(8, px / (0.35 * PITCHER_DURATION)))));
        if (steps <= 64) key = Math.round(clock * steps) / steps;
      }
      // A leaf is full size long before its pitcher is: from then until the pitcher has opened it changes only in
      // colour and in the thickness of the stem it clasps, slowly, and a coarser clock redraws it eight times less often.
      const leafKey = key === clock && clock - leaf.bornAt > LEAF_DURATION + 0.2 ? Math.round(clock * 8) / 8 : key;
      items.push({ z: rankOf('leaf', leaf.id), el: <LeafView key={leaf.id} fine wear={Math.min(3, Math.floor(Math.max(0, clock - leaf.bornAt) / 26))} shadeId={`${uid}-ls`} look={organLook} lod={leafLod} plant={plant} leaf={leaf} clockKey={leafKey} selected={selectedId === leaf.id} /> });
      const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
      if (!t || t.bornAt > clock) continue;
      items.push({ z: rankOf('tendril', t.id), el: <TendrilView key={t.grip ? `${t.id}@${Math.round(t.grip.x)},${Math.round(t.grip.y)}` : t.id} look={organLook} plant={plant} leaf={leaf} clockKey={key} selected={selectedId === t.id} /> });
      if (t.grip) wraps.push(<TendrilWrapView key={`${t.id}@${Math.round(t.grip.x)},${Math.round(t.grip.y)}`} look={organLook} plant={plant} leaf={leaf} clockKey={key} selected={false} />);
      const p = t.pitcherId ? plant.pitchers[t.pitcherId] : null;
      if (!p || pitcherGone >= 1) continue;
      items.push({
        z: rankOf('pitcher', p.id),
        el: <PitcherView key={p.id} look={organLook} lod={0} plant={plant} leaf={leaf} pitcher={p} appearance={p.appearance} clockKey={key} selected={selectedId === p.id} uid={uid} />,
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
      const run = (a: number, b: number, at: number): void => {
        drawn.push(<VineView key={`${vid}:${a}`} from={a} to={b} soilClip={`${uid}-soil`} fine={fineVines} look={organLook} plant={plant} vine={vine} nodeCount={vine.nodeIds.length} clock={at} selected={selectedId === vine.id} />);
      };
      const coarse = Math.round(clock * 8) / 8;
      if (!growing) run(si, to, coarse);
      else {
        // Of a growing vine only the tip changes from one moment to the next: the last internode lengthens and
        // the one before has just stopped being the tip. Those two follow the exact clock; the rest of the vine,
        // however long, is drawn like a finished one and not redrawn at every step.
        let born = 0;
        while (born < vine.nodeIds.length && plant.nodes[vine.nodeIds[born]].bornAt <= clock) born++;
        const cut = Math.max(si, Math.min(to, born - 2));
        if (cut > si) run(si, cut, coarse);
        if (to > cut) run(cut, to, clock);
      }
    }
    return { drawn, culled, wraps };
  }, [plant, version, clock, view, organLook, selectedId, order, uid]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const scenery = (
    <>
      {!plain && <WorldBackdrop uid={uid} look={look} groundY={floorY - WALL_BACK} footY={floorY} room={hasWalls(look) ? room : null} />}
      {grid}
      {lampY !== null && <LampView uid={uid} y={lampY} on={day!.lampOn} ceiling={hasWalls(look) ? room.y0 - CEILING_OUT : null} />}
    </>
  );
  // The pot and its stand are drawn in the plant's own layer, under the plant: in the room's layer they looked
  // softer than the pitchers when zoomed in.
  const pot = <PotView plant={plant} uid={uid} scene={floorScene} look={organLook} mossy={Math.min(3, Math.floor(clock / 45))} />;
  return (
    <div ref={boxRef} style={{ position: 'absolute', inset: 0, overflow: 'hidden', isolation: 'isolate', background: plain ? PAPER : WALL }}>
      {!plain && <FarBackdrop ref={farRef} style={look.backdrop} seed={plant.seed} uid={uid} fromLeft={lightDir(look).x >= 0} light={skyLight} warm={skyWarm} />}
      {/* a layer of its own (the transform): its wide blurred edge is costly to paint and must not be repainted under the swaying plant */}
      {!plain && <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', opacity: 0.12 + 0.88 * skyLight, transform: 'translateZ(0)', willChange: 'transform', ...glowStyle(look) }} />}
      {/* (fixed to the view, so not in the plant's layer, which moves) */}
      {plain && (
        <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          <defs>
            <radialGradient id={`${uid}-vig`} cx="0.5" cy="0.45" r="0.75">
              <stop offset="0.55" stopColor="#f7f3e9" stopOpacity="0" />
              <stop offset="1" stopColor="#d8cfba" stopOpacity="0.55" />
            </radialGradient>
          </defs>
          <Vignette uid={uid} />
        </svg>
      )}
      {/* The lab's plant is a layer larger than the view, placed and sized by `layPlant`; a card's simply fills it. */}
      {interactive && (
        <svg ref={roomSvgRef} className="scene" style={{ pointerEvents: 'none', right: 'auto', bottom: 'auto', transformOrigin: '0 0', willChange: 'transform' }}>
          <g ref={roomWorldRef}>{scenery}</g>
        </svg>
      )}
      <svg
        ref={svgRef}
        className="scene"
        data-culled={culled}
        style={interactive ? { touchAction: 'none', cursor: 'grab', right: 'auto', bottom: 'auto', transformOrigin: '0 0', willChange: 'transform' } : { touchAction: 'none', cursor: 'default' }}
        {...(interactive ? {} : { width: '100%', height: '100%' })}
      >
        <g ref={worldRef} data-role="world">
          <LeafShadeDefs id={`${uid}-ls`} />
          <clipPath id={`${uid}-soil`}>
            <rect x={-20000} y={-40000} width={40000} height={40000.4} />
          </clipPath>
          {!interactive && scenery}
          {pot}
          {wraps}
          {drawn}
          <DebugOverlay plant={plant} flags={debug} lastSolve={lastSolve} clock={clock} version={version} />
        </g>
      </svg>
      {/* Flies, drops and dust have a layer to themselves: they move on every frame, and in the plant's own SVG each mote would have the plant under it repainted. */}
      {interactive && (
        <svg ref={lifeSvgRef} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none', transformOrigin: '0 0', willChange: 'transform' }}>
          <g ref={lifeWorldRef}>
            <g ref={lifeRef} />
          </g>
        </svg>
      )}
      {/* night in a room with windows: the whole picture dims and cools; dawn and dusk warm it a little */}
      {windows && (
        <>
          {/* (each a fixed picture faded by the compositor: as one picture redrawn at every step of dusk, the whole view was painted again each time) */}
          <div data-role="night" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', willChange: 'opacity', opacity: f2(1 - skyLight), background: 'linear-gradient(rgba(14,20,44,0.42), rgba(14,20,44,0.34))' }} />
          <div data-role="night" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', willChange: 'opacity', opacity: f2(skyWarm), background: 'rgba(255,150,70,0.1)' }} />
        </>
      )}
    </div>
  );
});
