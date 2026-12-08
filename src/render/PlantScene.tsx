import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react';
import { PAPER } from '../engine/color';
import { matToSvg, smoothstep } from '../engine/geometry';
import { NO_SWAY, chainPose } from '../engine/pose';
import type { SolveDebug } from '../engine/solver';
import { plantBounds } from '../engine/spatial';
import { PITCHER_LIFESPAN, STEM_DURATION } from '../engine/types';
import type { Plant, Vec } from '../engine/types';
import { DebugOverlay, NO_DEBUG } from './DebugOverlay';
import type { DebugFlags } from './DebugOverlay';
import { swayFor } from './animation';
import { DEFAULT_LOOK, gustAt, vineSwayMatrices } from './look';
import type { Look } from './look';
import { LeafView, PitcherView, PotView, SETTLED, TendrilView, VineView, leafTransform, tendrilPath } from './views';

export interface SceneHandle {
  fit(): void;
  reset(): void;
  focus(p: Vec, zoom?: number): void;
  /** Standalone SVG document of the current rendering, framed on the whole plant. */
  exportSvg(): { svg: string; width: number; height: number };
}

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
  senescence?: boolean;
  autoTrack?: boolean;
  look?: Look;
  onFps?: (fps: number) => void;
}

interface Camera {
  x: number;
  y: number;
  k: number;
}

const SETTLE_AGE = 7.2;

export const PlantScene = forwardRef<SceneHandle, Props>(function PlantScene(props, ref) {
  const { plant, version, clock, uid, selectedId = null, onSelect, debug = NO_DEBUG, lastSolve = null, animate = false, showGrid = false, interactive = true, senescence = false, autoTrack = false, look = DEFAULT_LOOK, onFps } = props;
  const lookRef = useRef(look);
  lookRef.current = look;
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const cam = useRef<Camera>({ x: 0, y: 0, k: 1 });
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const plantRef = useRef(plant);
  plantRef.current = plant;

  const applyCamera = (): void => {
    const c = cam.current;
    worldRef.current?.setAttribute('transform', `translate(${c.x.toFixed(2)} ${c.y.toFixed(2)}) scale(${c.k.toFixed(4)})`);
  };

  const fit = (): void => {
    const svg = svgRef.current;
    if (!svg) return;
    const w = svg.clientWidth || 800;
    const h = svg.clientHeight || 600;
    const b = plantBounds(plantRef.current);
    const pad = interactive ? 46 : 10;
    const bw = Math.max(60, b.maxX - b.minX);
    const bh = Math.max(60, b.maxY - b.minY);
    const k = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh, 4);
    cam.current = { k, x: w / 2 - ((b.minX + b.maxX) / 2) * k, y: h / 2 - ((b.minY + b.maxY) / 2) * k };
    applyCamera();
  };

  useImperativeHandle(ref, () => ({
    fit,
    reset() {
      const svg = svgRef.current;
      if (!svg) return;
      cam.current = { k: 1.6, x: svg.clientWidth / 2, y: svg.clientHeight * 0.72 };
      applyCamera();
    },
    focus(p, zoom) {
      const svg = svgRef.current;
      if (!svg) return;
      const k = zoom ?? Math.max(cam.current.k, 3);
      cam.current = { k, x: svg.clientWidth / 2 - p.x * k, y: svg.clientHeight / 2 - p.y * k };
      applyCamera();
    },
    exportSvg() {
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
      return { svg: new XMLSerializer().serializeToString(clone), width: w, height: h };
    },
  }));

  // frame the plant when a new plant object arrives (and after growth if tracking)
  useLayoutEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plant]);
  useEffect(() => {
    if (autoTrack) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, autoTrack]);
  useEffect(() => {
    if (interactive) return;
    const ro = new ResizeObserver(() => fit());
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
    const local = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
      const r = svg.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const zoomAt = (p: { x: number; y: number }, factor: number): void => {
      const c = cam.current;
      const k = Math.min(40, Math.max(0.05, c.k * factor));
      const f = k / c.k;
      cam.current = { k, x: p.x - (p.x - c.x) * f, y: p.y - (p.y - c.y) * f };
      applyCamera();
    };
    const down = (e: PointerEvent): void => {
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
        const hit = downTarget?.closest?.('[data-oid]') ?? null;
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
  }, [interactive, onSelect]);

  /* ---------------------------------------------------------- animation */
  // Ambient sway is applied imperatively (no React re-render per frame): each
  // chain is re-posed top-down and written straight to the three DOM nodes.
  const anim = useRef(new Map<string, Element>());
  useLayoutEffect(() => {
    const map = new Map<string, Element>();
    svgRef.current?.querySelectorAll('[data-anim]').forEach((el) => map.set(el.getAttribute('data-anim')!, el));
    anim.current = map;
  });
  useEffect(() => {
    const pose = (t: number | null): void => {
      const p = plantRef.current;
      const c = clockRef.current;
      const els = anim.current;
      // cull: only organs inside the viewport are re-posed
      const k = cam.current.k;
      const svg = svgRef.current;
      const x0 = -cam.current.x / k;
      const y0 = -cam.current.y / k;
      const x1 = x0 + (svg?.clientWidth ?? 0) / k;
      const y1 = y0 + (svg?.clientHeight ?? 0) / k;
      const wind = lookRef.current.wind;
      // whole vines lean in the wind; everything on a vine is drawn under that vine's matrix
      const sway = t === null || wind <= 0 ? null : vineSwayMatrices(p, t, wind);
      for (const id of p.vineOrder) {
        const el = els.get(`vine:${id}`);
        if (!el) continue;
        if (sway) el.setAttribute('transform', matToSvg(sway.get(id)!));
        else el.removeAttribute('transform');
      }
      for (const leaf of Object.values(p.leaves)) {
        if (t !== null) {
          const m = leaf.length * 2;
          if (leaf.base.x < x0 - m || leaf.base.x > x1 + m || leaf.base.y < y0 - m || leaf.base.y > y1 + m) continue;
        }
        if (leaf.bornAt > c) continue;
        const lg = els.get(`leaf:${leaf.id}`);
        if (!lg) continue;
        const amount = Math.min(1, (c - leaf.bornAt) / 3) * wind * (0.6 + 0.8 * (t === null ? 0 : gustAt(t, leaf.base.x)));
        const ch = chainPose(p, leaf, c, t === null || wind <= 0 ? NO_SWAY : swayFor(leaf.id, t, leaf.length, amount));
        const vm = sway ? matToSvg(sway.get(leaf.vineId)!) : null;
        lg.setAttribute('transform', (vm ? vm + ' ' : '') + leafTransform(ch.base, ch.leafRot));
        if (ch.tendril) {
          const te = els.get(`tendril:${leaf.id}`);
          if (te) {
            te.setAttribute('d', tendrilPath(ch));
            if (vm) te.setAttribute('transform', vm);
            else te.removeAttribute('transform');
          }
        }
        if (ch.matrix) els.get(`pitcher:${leaf.id}`)?.setAttribute('transform', (vm ? vm + ' ' : '') + matToSvg(ch.matrix));
      }
    };
    if (!animate) return;
    let raf = 0;
    let frames = 0;
    let last = performance.now();
    let skip = false;
    const tick = (ms: number): void => {
      // Sway of about half a pixel is invisible: skip the work when zoomed far out.
      // Large plants are re-posed on alternate frames (30 Hz is plenty for slow sway).
      const visible = cam.current.k * 1.4 > 0.6;
      skip = !skip && Object.keys(plantRef.current.leaves).length > 90;
      if (visible && !skip) pose(ms / 1000);
      frames++;
      if (ms - last >= 1000) {
        onFps?.((frames * 1000) / (ms - last));
        frames = 0;
        last = ms;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      pose(null); // return every organ to its rest pose
    };
  }, [animate, onFps]);

  /* -------------------------------------------------------------- scene */
  const bounds = useMemo(() => plantBounds(plant), [plant, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const items: Array<{ z: number; el: JSX.Element }> = [];
  for (const vid of plant.vineOrder) {
    const vine = plant.vines[vid];
    if (vine.bornAt > clock) continue;
    // a vine with an elongating internode follows the exact clock; older ones only thicken slowly
    const lastNode = vine.nodeIds.length ? plant.nodes[vine.nodeIds[vine.nodeIds.length - 1]] : null;
    const growing = clock < plant.clock || (lastNode !== null && clock - lastNode.bornAt < STEM_DURATION + 0.2);
    items.push({
      z: vine.depth - 0.002,
      el: <VineView key={vine.id} look={look} plant={plant} vine={vine} nodeCount={vine.nodeIds.length} clock={growing ? clock : Math.round(clock * 8) / 8} selected={selectedId === vine.id} />,
    });
  }
  for (const leaf of Object.values(plant.leaves)) {
    if (leaf.bornAt > clock) continue;
    const key = clock - leaf.bornAt > SETTLE_AGE ? SETTLED : clock;
    items.push({ z: leaf.depth, el: <LeafView key={leaf.id} look={look} plant={plant} leaf={leaf} clockKey={key} selected={selectedId === leaf.id} /> });
    const t = leaf.tendrilId ? plant.tendrils[leaf.tendrilId] : null;
    if (!t || t.bornAt > clock) continue;
    items.push({ z: t.depth, el: <TendrilView key={t.id} look={look} plant={plant} leaf={leaf} clockKey={key} selected={selectedId === t.id} /> });
    const p = t.pitcherId ? plant.pitchers[t.pitcherId] : null;
    if (!p) continue;
    const sen = senescence ? Math.round(smoothstep(PITCHER_LIFESPAN, PITCHER_LIFESPAN + 10, clock - p.bornAt) * 20) / 20 : 0;
    items.push({
      z: p.depth,
      el: <PitcherView key={p.id} look={look} plant={plant} leaf={leaf} pitcher={p} appearance={p.appearance} clockKey={key} senescence={sen} selected={selectedId === p.id} uid={uid} />,
    });
  }
  items.sort((a, b) => a.z - b.z);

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

  return (
    <svg ref={svgRef} className="scene" style={{ touchAction: 'none', background: PAPER, cursor: interactive ? 'grab' : 'default' }} width="100%" height="100%">
      <defs>
        <radialGradient id={`${uid}-vig`} cx="0.5" cy="0.45" r="0.75">
          <stop offset="0.55" stopColor="#f7f3e9" stopOpacity="0" />
          <stop offset="1" stopColor="#d8cfba" stopOpacity="0.55" />
        </radialGradient>
      </defs>
      <rect data-role="screen" width="100%" height="100%" fill={`url(#${uid}-vig)`} pointerEvents="none" />
      <g ref={worldRef} data-role="world">
        {grid}
        <PotView plant={plant} uid={uid} top={bounds.minY} />
        {items.map((i) => i.el)}
        <DebugOverlay plant={plant} flags={debug} lastSolve={lastSolve} clock={clock} version={version} />
      </g>
    </svg>
  );
});
