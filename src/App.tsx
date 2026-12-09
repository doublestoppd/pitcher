import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GENOME_CONTROLS, HABITS, mutationFor } from './engine/genome';
import { DAZZLE_MUTATION, applyTheme, dazzleTheme } from './engine/themes';
import { addSupport, advanceTime, createPlant, growNodes, growPlantTo, isFullGrown, nodeBudget, plantStats, pruneImpact, pruneVine, removeSupport, updateSupport } from './engine/growth';
import { deserializePlant, loadFromStorage, saveToStorage, serializePlant } from './engine/persistence';
import { chainPose } from './engine/pose';
import { randomSeed } from './engine/rng';
import type { SolveDebug } from './engine/solver';
import { countCollisions } from './engine/spatial';
import { DEFAULT_SOLVER, GROWTH_ALGORITHM_VERSION } from './engine/types';
import type { Genome, GrowthHabit, Pitcher, Plant, SolverConfig } from './engine/types';
import { NO_DEBUG } from './render/DebugOverlay';
import type { DebugFlags } from './render/DebugOverlay';
import { DEFAULT_LOOK } from './render/look';
import type { BackdropStyle, Look } from './render/look';
import { BACKDROP_STYLES } from './render/Backdrop';
import { PlantScene } from './render/PlantScene';
import type { SceneHandle } from './render/PlantScene';
import { download, shareOrDownload, svgToPng } from './render/exporters';
import { paintVariation, variationReach } from './render/variation';
import { Gallery } from './ui/Gallery';
import { Inspector } from './ui/Inspector';
import { Specimens } from './ui/Specimens';
import { PITCHER_FAMILIES } from './engine/pitcherShape';
import { Dock, Icon, Intro, SPEEDS } from './ui/Simple';
import { Note, Row, Section, Slider, Toggle } from './ui/controls';

const DEBUG_LABELS: Array<[keyof DebugFlags, string]> = [
  ['skeleton', 'Skeleton'],
  ['nodeIds', 'Node IDs'],
  ['anchors', 'Attachment anchors'],
  ['bounds', 'Bounding boxes'],
  ['collision', 'Collision shapes'],
  ['candidates', 'Candidate placements'],
  ['selectedCandidate', 'Selected candidate'],
  ['scores', 'Candidate scores'],
  ['depth', 'Depth values'],
  ['tips', 'Growth tips'],
];

/** How much of a plant a first-time visitor is shown before they press Grow. */
const STARTER_NODES = 9;
const INTRO_KEY = 'nepenthes.intro.v1';
const DAZZLE_KEY = 'nepenthes.dazzle.v1';
const stored = (key: string): boolean => {
  try {
    return !!localStorage.getItem(key);
  } catch {
    return false;
  }
};
const sameLook = (a: object, b: object): boolean => JSON.stringify(a) === JSON.stringify(b);
const STAGE_LABEL: Record<Plant['stage'], string> = {
  seedling: 'Seedling',
  rosette: 'Young rosette',
  climbing: 'Climbing vine',
  mature: 'Mature plant',
};

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const f = (): void => setOn(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [query]);
  return on;
}

/** Height and width of an element, kept up to date (0 while it is not mounted). */
function useBox(active: boolean): [(el: HTMLElement | null) => void, { w: number; h: number }] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    if (!el || !active) return setBox({ w: 0, h: 0 });
    const read = (): void => setBox((b) => (b.w === el.offsetWidth && b.h === el.offsetHeight ? b : { w: el.offsetWidth, h: el.offsetHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, active]);
  return [setEl, box];
}

export function App() {
  const [mode, setMode] = useState<'lab' | 'gallery' | 'pitchers'>('lab');
  const [solver, setSolver] = useState<SolverConfig>(DEFAULT_SOLVER);
  const solverRef = useRef(solver);
  solverRef.current = solver;
  /** Dazzle: pitchers are dressed in the colour themes and new ones mutate freely. */
  const [dazzle, setDazzle] = useState(() => stored(DAZZLE_KEY));
  const [plant, setPlant] = useState<Plant>(() => growPlantTo(randomSeed(), STARTER_NODES, DEFAULT_SOLVER, dazzle ? { mutation: DAZZLE_MUTATION } : undefined, 0));
  const plantRef = useRef(plant);
  plantRef.current = plant;
  const [version, setVersion] = useState(0);
  const [clock, setClock] = useState(plant.clock);
  const [seedText, setSeedText] = useState(String(plant.seed));
  const [auto, setAuto] = useState(false);
  const [speed, setSpeed] = useState(SPEEDS[0].value);
  const [batch, setBatch] = useState(10);
  const [debug, setDebug] = useState<DebugFlags>(NO_DEBUG);
  const [animate, setAnimate] = useState(true);
  const [grid, setGrid] = useState(false);
  // the camera keeps the whole plant in view until the player moves it themselves
  const [track, setTrack] = useState(true);
  /** The full set of controls. Closed, the lab shows only the everyday dock. */
  const [advanced, setAdvanced] = useState(false);
  const [tall, setTall] = useState(false);
  const [intro, setIntro] = useState(() => {
    try {
      return !localStorage.getItem(INTRO_KEY);
    } catch {
      return true;
    }
  });
  /** The plant that "New plant" replaced, kept for a few seconds so a slip of the thumb can be undone. */
  const [undo, setUndo] = useState<Plant | null>(null);
  /** The pitcher the camera was last sent to (its card then offers no second "Look closer"). */
  const [looking, setLooking] = useState<string | null>(null);
  const small = useMedia('(max-width: 700px)');
  /** A phone on its side: the dock sits in the corner instead of across the bottom. */
  const sideways = useMedia('(max-height: 520px) and (orientation: landscape)');
  const [dockRef, dockBox] = useBox(!advanced);
  const [introRef, introBox] = useBox(intro && !advanced);
  const [selection, setSelection] = useState<{
    id: string;
    kind: string;
  } | null>(null);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const [lastSolve, setLastSolve] = useState<SolveDebug | null>(null);
  const [fps, setFps] = useState(0);
  const [message, setMessage] = useState('');
  const [look, setLook] = useState<Look>(DEFAULT_LOOK);
  /** Timeline: null = live, otherwise the past clock being viewed. */
  const [view, setView] = useState<number | null>(null);
  const [replay, setReplay] = useState(false);
  const sceneRef = useRef<SceneHandle>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // the plant grows toward the light the scene is lit by
  useEffect(() => {
    plant.scene.light = look.lightAngle;
  }, [plant, look.lightAngle]);

  const touch = useCallback(() => {
    setVersion((v) => v + 1);
    setClock(plantRef.current.clock);
  }, []);

  const replacePlant = useCallback((p: Plant) => {
    plantRef.current = p;
    setPlant(p);
    setClock(p.clock);
    setVersion((v) => v + 1);
    setSelection(null);
    setLastSolve(null);
    setSeedText(String(p.seed));
  }, []);

  // a handle for scripted checks in the browser (dev builds only)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __lab: unknown }).__lab = {
      plant: () => plantRef.current,
      touch,
      replace: replacePlant,
      scene: () => sceneRef.current,
      engine: {
        createPlant,
        growNodes,
        advanceTime,
        addSupport,
        updateSupport,
        pruneVine,
      },
      solver: () => solverRef.current,
      selection: () => selectionRef.current,
    };
  }, [touch, replacePlant]);

  const flash = (text: string): void => {
    setMessage(text);
    window.setTimeout(() => setMessage((m) => (m === text ? '' : m)), 3500);
  };

  /**
   * What dazzle has done to each plant, so that switching it off undoes exactly that
   * and nothing else: the theme it gave each pitcher, and the mutation value it replaced.
   * A pitcher the player has themed or recoloured themselves is never touched, either way.
   */
  const dazzled = useRef(new WeakMap<Plant, { themes: Map<string, string>; mutation: number }>());
  useLayoutEffect(() => {
    const p = plantRef.current;
    let rec = dazzled.current.get(p);
    let changed = false;
    if (dazzle) {
      if (!rec) {
        // a plant born in dazzle already carries the raised value; what it replaced is the seed's own
        rec = { themes: new Map(), mutation: p.genome.mutation >= DAZZLE_MUTATION ? mutationFor(p.seed) : p.genome.mutation };
        dazzled.current.set(p, rec);
        if (p.genome.mutation < DAZZLE_MUTATION) {
          p.genome = { ...p.genome, mutation: DAZZLE_MUTATION };
          changed = true;
        }
      }
      for (const pit of Object.values(p.pitchers)) {
        if (rec.themes.has(pit.id) || pit.theme !== null || !sameLook(pit.appearance, pit.natural)) continue;
        const theme = dazzleTheme(p.seed, pit.id);
        applyTheme(pit, theme);
        rec.themes.set(pit.id, theme);
        changed = true;
      }
    } else if (rec) {
      for (const [id, theme] of rec.themes) {
        const pit = p.pitchers[id];
        if (pit && pit.theme === theme) applyTheme(pit, 'Natural');
      }
      if (p.genome.mutation === DAZZLE_MUTATION) p.genome = { ...p.genome, mutation: rec.mutation };
      dazzled.current.delete(p);
      changed = true;
    }
    if (changed) touch();
  }, [dazzle, plant, version, touch]);
  const toggleDazzle = (): void => {
    const on = !dazzle;
    setDazzle(on);
    try {
      if (on) localStorage.setItem(DAZZLE_KEY, '1');
      else localStorage.removeItem(DAZZLE_KEY);
    } catch {
      /* private browsing: the choice just lasts for this visit */
    }
    flash(on ? 'Dazzle on: wild colours now, wilder shapes as it grows.' : 'Dazzle off: back to natural colours.');
  };

  // phones paint the plant with the lighter detail setting unless the player has chosen otherwise
  const detailTouched = useRef(false);
  useEffect(() => {
    if (!detailTouched.current) setLook((l) => ({ ...l, detail: small ? 0.75 : 1 }));
  }, [small]);

  /* ---------------------------------------------------------- growth */
  const seedValue = (): number => {
    const n = parseInt(seedText, 10);
    return Number.isFinite(n) ? Math.abs(n) : 0;
  };
  /** When set, new plants use this mutation rate instead of the one their seed gives them. */
  const [mutLock, setMutLock] = useState<number | null>(null);
  const newPlant = (seed: number): void => replacePlant(createPlant(seed, mutLock === null ? undefined : { mutation: mutLock }, solver));
  const grow = (n: number): void => {
    const dbg = growNodes(plantRef.current, n, solverRef.current);
    if (dbg) setLastSolve(dbg);
    if (isFullGrown(plantRef.current)) flash('Full grown: every vine has reached its length. Prune a vine to make room for a new shoot.');
    touch();
  };
  const develop = (dt: number): void => {
    advanceTime(plantRef.current, dt, solverRef.current, false);
    touch();
  };

  // accelerated automatic growth: wall-clock time is converted to plastochrons
  useEffect(() => {
    if (!auto) return;
    let raf = 0;
    let last = performance.now();
    const tick = (ms: number): void => {
      const dt = Math.min(0.1, (ms - last) / 1000) * speed;
      last = ms;
      const dbg = advanceTime(plantRef.current, dt, solverRef.current, true);
      if (dbg) {
        setLastSolve(dbg);
        setVersion((v) => v + 1);
      }
      setClock(plantRef.current.clock);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [auto, speed]);

  // any change to the plant returns the view to the present
  useEffect(() => {
    setView(null);
    setReplay(false);
  }, [version, auto]);

  // replay: sweep the view clock from the start to the present (a time-lapse of the stored history)
  useEffect(() => {
    if (!replay) return;
    let raf = 0;
    let last = performance.now();
    const end = plantRef.current.clock;
    const rate = Math.max(1.5, end / 14);
    let t = 0;
    const tick = (ms: number): void => {
      t += Math.min(0.1, (ms - last) / 1000) * rate;
      last = ms;
      if (t >= end) {
        setView(null);
        setReplay(false);
        return;
      }
      setView(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [replay]);

  /* -------------------------------------------------- everyday controls */
  const closeIntro = (): void => {
    setIntro(false);
    try {
      localStorage.setItem(INTRO_KEY, '1');
    } catch {
      // private browsing: the welcome simply shows again next time
    }
  };
  const toggleGrow = (): void => {
    setReplay(false);
    setView(null);
    setAuto((a) => !a);
  };
  const cycleSpeed = (): void => {
    const i = SPEEDS.findIndex((x) => Math.abs(x.value - speed) < 0.01);
    setSpeed(SPEEDS[(i + 1) % SPEEDS.length].value);
  };
  const freshPlant = (): void => {
    const old = plantRef.current;
    const mutation = dazzle ? Math.max(DAZZLE_MUTATION, mutLock ?? 0) : mutLock;
    const p = growPlantTo(randomSeed(), STARTER_NODES, solverRef.current, mutation === null ? undefined : { mutation }, 0);
    replacePlant(p);
    setTrack(true);
    setUndo(old);
    window.setTimeout(() => setUndo((u) => (u === old ? null : u)), 9000);
  };
  const undoNew = (): void => {
    if (!undo) return;
    replacePlant(undo);
    setTrack(true);
    setUndo(null);
  };
  const toggleReplay = (): void => {
    if (!replay && plantRef.current.clock < 3) return flash('Let it grow a little first, then replay it.');
    setAuto(false);
    setReplay(!replay);
    if (!advanced) setSelection(null);
  };
  const recenter = (): void => {
    setLooking(null);
    setSelection(null);
    setTrack(true);
    sceneRef.current?.fit();
  };

  /* ---------------------------------------------------------- genome */
  const setGene = <K extends keyof Genome>(key: K, value: Genome[K]): void => {
    plantRef.current.genome = { ...plantRef.current.genome, [key]: value };
    touch();
  };
  const setHabit = (habit: GrowthHabit): void => {
    const p = plantRef.current;
    p.genome = { ...p.genome, habit };
    touch();
  };
  const regenerate = (): void => {
    const p = plantRef.current;
    const events = p.history.filter((e) => e.type !== 'develop').length;
    const patch: Partial<Genome> = {};
    for (const c of GENOME_CONTROLS) (patch as Record<string, unknown>)[c.key] = p.genome[c.key];
    patch.habit = p.genome.habit;
    replacePlant(growPlantTo(p.seed, Math.max(2, events), solver, patch, 0));
  };

  /* ----------------------------------------------------- persistence */
  const exportJson = (): void => download(`nepenthes-${plant.seed}.json`, serializePlant(plantRef.current, solver), 'application/json');
  const importJson = async (file: File): Promise<void> => {
    try {
      const { plant: p, solver: s } = deserializePlant(await file.text());
      setSolver(s);
      replacePlant(p);
      flash(`Imported plant ${p.id}${p.algorithmVersion !== GROWTH_ALGORITHM_VERSION ? ` (grown with algorithm ${p.algorithmVersion})` : ''}`);
    } catch (err) {
      flash(`Import failed: ${(err as Error).message}`);
    }
  };
  const exportSvg = (): void => {
    const out = sceneRef.current?.exportSvg();
    if (out) download(`nepenthes-${plant.seed}.svg`, out.svg, 'image/svg+xml');
  };
  const exportPng = async (): Promise<void> => {
    const out = sceneRef.current?.exportSvg();
    if (!out) return;
    try {
      // phones refuse very large canvases: keep the picture under about eight million pixels
      const scale = Math.min(2, Math.sqrt(8e6 / Math.max(1, out.width * out.height)));
      // the same colour-variation field as on screen, fading out around the plant (the picture has 30 units of margin)
      const paint = (ctx: CanvasRenderingContext2D, w: number, h: number, k: number): void =>
        paintVariation(ctx, w, h, out.x, out.y, k, look.variation, { cx: w / 2, cy: h / 2, rx: variationReach(out.width / 2 - 30) * k, ry: variationReach(out.height / 2 - 30) * k });
      const how = await shareOrDownload(`nepenthes-${plant.seed}.png`, await svgToPng(out.svg, out.width, out.height, scale, paint), 'My Nepenthes');
      if (how === 'downloaded') flash('Picture saved to your downloads.');
    } catch (err) {
      flash(`PNG export failed: ${(err as Error).message}`);
    }
  };

  /* -------------------------------------------------------- selection */
  const advancedRef = useRef(advanced);
  advancedRef.current = advanced;
  const onSelect = useCallback((id: string | null, kind: string | null) => {
    // with the everyday controls only pitchers respond to a tap; the inspector handles everything else
    setSelection(id && kind && (advancedRef.current || kind === 'pitcher') ? { id, kind } : null);
  }, []);
  const onUserCamera = useCallback(() => {
    setTrack(false);
    setLooking(null);
  }, []);
  const onMoveSupport = useCallback((id: string, x: number) => {
    updateSupport(plantRef.current, id, { x: Math.round(x) });
    setVersion((v) => v + 1);
  }, []);

  /* --------------------------------------------------------- pruning */
  // The cut is derived from the selection: a leaf (or its tendril / pitcher) cuts its vine just above that leaf;
  // a selected side shoot or basal shoot is removed whole.
  const cut = useMemo(() => {
    if (!selection) return null;
    const p = plant;
    let leafId: string | null = null;
    if (selection.kind === 'leaf') leafId = selection.id;
    else if (selection.kind === 'tendril') leafId = p.tendrils[selection.id]?.leafId ?? null;
    else if (selection.kind === 'pitcher') leafId = p.pitchers[selection.id]?.leafId ?? null;
    if (leafId && p.leaves[leafId]) {
      const node = p.nodes[p.leaves[leafId].nodeId];
      const impact = pruneImpact(p, node.vineId, node.index + 1);
      return impact ? { impact, label: 'Prune this vine above the selected leaf' } : null;
    }
    if (selection.kind === 'vine' && p.vines[selection.id] && p.vines[selection.id].kind !== 'main') {
      const impact = pruneImpact(p, selection.id, 0);
      return impact ? { impact, label: 'Remove this whole shoot' } : null;
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, plant, version]);
  const doPrune = (): void => {
    if (!cut) return;
    const i = cut.impact;
    const side = i.vineIds.length - (i.keep === 0 ? 1 : 0);
    const ok = window.confirm(
      `Prune ${i.vineId}?\n\nThis permanently destroys ${i.leaves} ${i.leaves === 1 ? 'leaf' : 'leaves'} and ${i.pitchers} ${i.pitchers === 1 ? 'pitcher' : 'pitchers'}${side > 0 ? `, including ${side} side ${side === 1 ? 'shoot' : 'shoots'}` : ''}. They cannot be recovered.\n\nThe cut vine will not regrow from its end; the plant will start a new shoot instead.`,
    );
    if (!ok) return;
    pruneVine(plantRef.current, i.vineId, i.keep);
    setSelection(null);
    setLastSolve(null);
    touch();
    flash(`Pruned ${i.vineId}: ${i.leaves} leaves and ${i.pitchers} pitchers removed. A new shoot will start at the next growth event.`);
  };

  const focusPitcher = (p: Pitcher): void => {
    const leaf = plantRef.current.leaves[p.leafId];
    const c = chainPose(plantRef.current, leaf, plantRef.current.clock);
    const at = c.attach ?? p.attach;
    setTrack(false);
    setLooking(p.id);
    // the pitcher as it hangs now; the rest pose is only a fallback for one that is not drawn
    if (!sceneRef.current?.focusOrgan(p.id, 0.55)) sceneRef.current?.focus({ x: at.x, y: at.y - p.size * 0.45 }, Math.min(8, 320 / p.size));
  };

  const stats = useMemo(() => {
    const s = plantStats(plant);
    return { ...s, ...countCollisions(plant) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plant, version]);
  const g = plant.genome;
  const setS = (patch: Partial<SolverConfig>): void => setSolver((s) => ({ ...s, ...patch }));

  // what the controls cover, so the camera frames the plant in the space that is left
  const inset = useMemo(
    () =>
      advanced
        ? { top: 44, right: 0, bottom: 0, left: 0 } // the sheet or side panel takes its own room beside the scene
        : sideways
          ? { top: 8, right: 350, bottom: 8, left: 0 }
          : {
              top: 52,
              right: 0,
              bottom: (intro ? Math.max(introBox.h + 14, dockBox.h) : dockBox.h) + 14,
              left: 0,
            },
    [advanced, sideways, dockBox.h, intro, introBox.h],
  );
  const picked = !advanced && selection?.kind === 'pitcher' ? plant.pitchers[selection.id] : undefined;
  const status = `${isFullGrown(plant) ? 'Full grown' : STAGE_LABEL[plant.stage]} · ${stats.pitchers} ${stats.pitchers === 1 ? 'pitcher' : 'pitchers'}`;

  if (mode !== 'lab') {
    return (
      <div className="app">
        <header className="subbar">
          <button className="chip" onClick={() => setMode('lab')}>
            <Icon name="back" size={18} />
            Back to plant
          </button>
          <h1>{mode === 'gallery' ? 'Compare seeds' : 'Pitcher catalogue'}</h1>
        </header>
        {mode === 'pitchers' ? (
          <Specimens />
        ) : (
          <Gallery
            solver={solver}
            onOpen={(p) => {
              replacePlant(p);
              setTrack(true);
              setMode('lab');
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className={`app${advanced ? ' is-advanced' : ''}`}>
      <div className="viewport">
        <PlantScene
          ref={sceneRef}
          plant={plant}
          version={version}
          clock={view ?? clock}
          uid="lab"
          selectedId={selection?.id ?? null}
          onSelect={onSelect}
          debug={debug}
          lastSolve={lastSolve}
          animate={animate}
          showGrid={grid}
          autoTrack={track}
          look={look}
          onMoveSupport={advanced ? onMoveSupport : undefined}
          onFps={setFps}
          inset={inset}
          frame={advanced ? 'all' : 'plant'}
          pitcherSlop={advanced ? 0 : 22}
          onUserCamera={onUserCamera}
        />

        <div className="title">
          <h1>Nepenthes</h1>
          <span>{advanced ? `seed ${plant.seed} · ${g.habit}` : status}</span>
        </div>
        {!advanced && (
          <button className="chip corner" onClick={() => setAdvanced(true)}>
            <Icon name="sliders" size={18} />
            Advanced
          </button>
        )}

        {!advanced && (
          <div className="lower">
            <div className="floats">
              {message && <div className="toast">{message}</div>}
              {undo && (
                <div className="toast">
                  New plant started.
                  <button onClick={undoNew}>Undo</button>
                </div>
              )}
              {picked && (
                <div className="toast pick">
                  <span>
                    <b>{picked.morph === 'upper' ? 'Upper pitcher' : 'Lower pitcher'}</b> · {PITCHER_FAMILIES[picked.shape.family].label.toLowerCase()}
                  </span>
                  {looking !== picked.id && (
                    <button onClick={() => focusPitcher(picked)}>
                      <Icon name="zoom" size={16} />
                      Look closer
                    </button>
                  )}
                  <button className="bare" aria-label="Close" onClick={() => setSelection(null)}>
                    <Icon name="close" size={16} />
                  </button>
                </div>
              )}
              {!track && !intro && (
                <button className="chip" onClick={recenter}>
                  <Icon name="target" size={18} />
                  Whole plant
                </button>
              )}
            </div>
            {/* measured on its own: a toast coming or going must not reframe the plant */}
            <div className="dock-wrap" ref={dockRef}>
              <Dock
                growing={auto}
                replaying={replay}
                speed={speed}
                sound={look.sound}
                onGrow={toggleGrow}
                onSpeed={cycleSpeed}
                onNew={freshPlant}
                onReplay={toggleReplay}
                onPhoto={() => void exportPng()}
                onSound={() => setLook((l) => ({ ...l, sound: !l.sound }))}
                dazzle={dazzle}
                onDazzle={toggleDazzle}
              />
            </div>
          </div>
        )}

        {intro && !advanced && (
          <Intro
            cardRef={introRef}
            onStart={() => {
              closeIntro();
              setAuto(true);
            }}
            onLook={closeIntro}
          />
        )}
      </div>

      {advanced && (
        <aside className={`sheet${tall ? ' tall' : ''}`} aria-label="Advanced controls">
          <div className="sheet-head">
            <button className="sheet-grip" onClick={() => setTall(!tall)} aria-label={tall ? 'Make the panel shorter' : 'Make the panel taller'} />
            <div className="sheet-title">
              <strong>Advanced</strong>
              <span className="muted">
                {plant.stage} · {stats.nodes} nodes · {stats.leaves}/{nodeBudget(plant)} leaves · {stats.pitchers} pitchers
                {animate ? ` · ${fps.toFixed(0)} fps` : ''}
              </span>
              <button
                className="chip"
                onClick={() => {
                  setAdvanced(false);
                  setSelection(null);
                }}
              >
                <Icon name="close" size={16} />
                Done
              </button>
            </div>
            <div className="transport">
              <button className={auto ? 'active' : 'primary'} onClick={toggleGrow}>
                {auto ? 'Pause' : 'Grow'}
              </button>
              <button onClick={() => grow(1)}>+1 node</button>
              <button onClick={recenter}>Fit</button>
              <button
                onClick={() => {
                  setTrack(false);
                  sceneRef.current?.reset();
                }}
              >
                Reset view
              </button>
              {selection?.kind === 'pitcher' && plant.pitchers[selection.id] && <button onClick={() => focusPitcher(plant.pitchers[selection.id])}>Focus pitcher</button>}
            </div>
            <div className="timeline">
              <button className={replay ? 'active' : ''} onClick={toggleReplay}>
                {replay ? 'Stop' : 'Replay'}
              </button>
              <input
                type="range"
                aria-label="Timeline"
                min={0}
                max={Math.max(0.01, clock)}
                step={0.01}
                value={view ?? clock}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  setReplay(false);
                  setAuto(false);
                  setView(v >= clock - 0.005 ? null : v);
                }}
              />
              <span className="muted">{view === null ? `now · ${clock.toFixed(1)}` : `${view.toFixed(1)} / ${clock.toFixed(1)}`}</span>
            </div>
            {message && <Note kind="info">{message}</Note>}
          </div>
          <div className="sheet-body">
            <Section title="Plant generation" open>
              <Row>
                <input type="number" value={seedText} onChange={(e) => setSeedText(e.target.value)} style={{ flex: 1 }} aria-label="Seed" />
                <button
                  onClick={() => {
                    const s = randomSeed();
                    setSeedText(String(s));
                    newPlant(s);
                  }}
                >
                  Randomise
                </button>
              </Row>
              <Row>
                <button className="primary" onClick={() => newPlant(seedValue())}>
                  Generate new plant
                </button>
                <button onClick={() => newPlant(plant.seed)}>Reset to seedling</button>
              </Row>
              <Slider
                label="Mutation"
                min={0}
                max={1}
                step={0.01}
                value={g.mutation}
                onChange={(v) => {
                  setMutLock(v);
                  setGene('mutation', v);
                }}
                format={(v) => (v < 0.005 ? 'true to type' : v < 0.25 ? `${v.toFixed(2)} · sports` : v < 0.6 ? `${v.toFixed(2)} · mixed` : `${v.toFixed(2)} · wild`)}
              />
              <Row>
                <button onClick={regenerate}>Regrow with this mutation</button>
                <button disabled={mutLock === null} onClick={() => setMutLock(null)} title="New plants go back to the mutation rate their seed gives them">
                  {mutLock === null ? 'Seed decides' : 'Unpin for new plants'}
                </button>
              </Row>
              <Note kind="future">
                Mutation is how readily a pitcher departs from the plant's own type: family, colours, pattern, ornaments and proportions. It applies to pitchers formed from now on; once you move the slider, new plants keep that value.
              </Note>
              <Row>
                <button onClick={() => grow(1)}>Grow one node</button>
                <button onClick={() => grow(batch)}>Grow {batch} nodes</button>
              </Row>
              <Slider label="Batch size" min={2} max={60} step={1} value={batch} onChange={setBatch} />
              <Row>
                <button onClick={() => develop(1)}>Advance time +1</button>
                <button onClick={() => develop(8)}>+8 (mature all)</button>
              </Row>
              <Row>
                <button className={auto ? 'active' : ''} onClick={() => setAuto(!auto)}>
                  {auto ? 'Stop automatic growth' : 'Start automatic growth'}
                </button>
              </Row>
              <Slider label="Growth speed (plastochrons a second)" min={0.05} max={12} step={0.05} value={speed} onChange={setSpeed} format={(v) => v.toFixed(2)} />
              <Toggle
                label="Ageing (leaves and pitchers die and are replaced)"
                checked={plant.ageing}
                onChange={(on) => {
                  plantRef.current.ageing = on;
                  touch();
                }}
              />
              <Toggle label="Camera follows growth" checked={track} onChange={setTrack} />
              <Toggle label="Dazzle (colour themes on every pitcher, mutation at 0.85)" checked={dazzle} onChange={toggleDazzle} />
              <Note kind="info">Time is measured in plastochrons (one node per unit). Speed is plastochrons per second.</Note>
            </Section>

            <Section title="Genome" hint="future growth">
              <Note kind="future">Sliders change the genome for growth from now on. Existing organs keep their stored geometry.</Note>
              <label className="slider">
                <span className="slider-label">Growth habit</span>
                <select value={g.habit} onChange={(e) => setHabit(e.target.value as GrowthHabit)}>
                  {HABITS.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
              </label>
              {GENOME_CONTROLS.map((c) => (
                <Slider key={c.key} label={c.label} min={c.min} max={c.max} step={c.step} value={g[c.key] as number} onChange={(v) => setGene(c.key, v as never)} />
              ))}
              <Note kind="regen">Regenerating discards this plant and regrows seed {plant.seed} from a seedling with the values above.</Note>
              <button className="warn" onClick={regenerate}>
                Regenerate entire plant with these genes
              </button>
            </Section>

            <Section title="Spatial solver" hint="future growth">
              <Slider label="Candidates" min={1} max={96} step={1} value={solver.candidateCount} onChange={(v) => setS({ candidateCount: v })} />
              <Slider label="Leaf overlap tol." min={0} max={1} step={0.01} value={solver.leafOverlapTolerance} onChange={(v) => setS({ leafOverlapTolerance: v })} />
              <Slider label="Pitcher overlap tol." min={0} max={0.6} step={0.01} value={solver.pitcherOverlapTolerance} onChange={(v) => setS({ pitcherOverlapTolerance: v })} />
              <Slider label="Leaf overlap wt." min={0} max={4} step={0.05} value={solver.leafOverlapPenalty} onChange={(v) => setS({ leafOverlapPenalty: v })} />
              <Slider label="Pitcher overlap wt." min={0} max={4} step={0.05} value={solver.pitcherOverlapPenalty} onChange={(v) => setS({ pitcherOverlapPenalty: v })} />
              <Slider label="Visibility priority" min={0} max={4} step={0.05} value={solver.visibilityPriority} onChange={(v) => setS({ visibilityPriority: v })} />
              <Slider label="Curvature penalty" min={0} max={4} step={0.05} value={solver.curvaturePenalty} onChange={(v) => setS({ curvaturePenalty: v })} />
              <Slider label="Direction pref." min={0} max={4} step={0.05} value={solver.directionPreference} onChange={(v) => setS({ directionPreference: v })} />
              <Slider label="Depth separation" min={0} max={4} step={0.05} value={solver.depthSeparation} onChange={(v) => setS({ depthSeparation: v })} />
              <Slider label="Crowding penalty" min={0} max={4} step={0.05} value={solver.crowdingPenalty} onChange={(v) => setS({ crowdingPenalty: v })} />
              <button onClick={() => setSolver(DEFAULT_SOLVER)}>Reset solver defaults</button>
              {lastSolve && (
                <Note kind="info">
                  Last event #{lastSolve.eventIndex} on {lastSolve.vineId}: {lastSolve.candidates.length} candidates, {lastSolve.candidates.filter((c) => c.valid).length} valid, pitcher {lastSolve.outcome}, {lastSolve.ms.toFixed(1)} ms.
                </Note>
              )}
            </Section>

            <Section title="View & debug">
              <div className="toggles">
                {DEBUG_LABELS.map(([key, label]) => (
                  <Toggle key={key} label={label} checked={debug[key]} onChange={(v) => setDebug((d) => ({ ...d, [key]: v }))} />
                ))}
                <Toggle label="Grid" checked={grid} onChange={setGrid} />
                <Toggle label="Ambient animation" checked={animate} onChange={setAnimate} />
                <Toggle label="Flies, drips and dust" checked={look.life} onChange={(v) => setLook((l) => ({ ...l, life: v }))} />
                <Toggle label="Sound" checked={look.sound} onChange={(v) => setLook((l) => ({ ...l, sound: v }))} />
              </div>
              <label className="slider">
                <span className="slider-label">Backdrop</span>
                <select
                  value={look.backdrop}
                  onChange={(e) =>
                    setLook((l) => ({
                      ...l,
                      backdrop: e.target.value as BackdropStyle,
                    }))
                  }
                >
                  {BACKDROP_STYLES.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="toggles"></div>
              <Slider
                label="Light direction"
                min={-70}
                max={70}
                step={1}
                value={look.lightAngle}
                onChange={(v) => setLook((l) => ({ ...l, lightAngle: v }))}
                format={(v) => (v < -2 ? `${(-v).toFixed(0)}° left` : v > 2 ? `${v.toFixed(0)}° right` : 'overhead')}
              />
              <Slider label="Shadows" min={0} max={2.5} step={0.05} value={look.shadow} onChange={(v) => setLook((l) => ({ ...l, shadow: v }))} />
              <Slider label="Colour variation" min={0} max={1} step={0.05} value={look.variation} onChange={(v) => setLook((l) => ({ ...l, variation: v }))} />
                <Slider label="Line work" min={0} max={1} step={0.05} value={look.lines} onChange={(v) => setLook((l) => ({ ...l, lines: v }))} />
              <Slider label="Depth haze" min={0} max={2} step={0.05} value={look.haze} onChange={(v) => setLook((l) => ({ ...l, haze: v }))} />
              <Slider
                label="Detail"
                min={0.3}
                max={1}
                step={0.05}
                value={look.detail}
                onChange={(v) => {
                  detailTouched.current = true;
                  setLook((l) => ({ ...l, detail: v }));
                }}
                format={(v) => (v >= 0.995 ? 'full' : v >= 0.6 ? `${v.toFixed(2)} · balanced` : `${v.toFixed(2)} · fast`)}
              />
              <Slider label="Wind" min={0} max={3} step={0.05} value={look.wind} onChange={(v) => setLook((l) => ({ ...l, wind: v }))} />
              <Note kind="info">Candidate overlays show the most recent growth event. Debug overlays are drawn at rest pose.</Note>
            </Section>

            <Section title="Supports" hint="future growth">
              <Row>
                {(['stake', 'trellis', 'arch'] as const).map((kind) => (
                  <button
                    key={kind}
                    onClick={() => {
                      const n = plantRef.current.scene.supports.length;
                      addSupport(plantRef.current, kind, (n % 2 === 0 ? 1 : -1) * (90 + 60 * Math.floor(n / 2)));
                      touch();
                    }}
                  >
                    Add {kind}
                  </button>
                ))}
              </Row>
              {plant.scene.supports.map((s) => (
                <div key={s.id} className="support">
                  <Row>
                    <b style={{ flex: 1 }}>
                      {s.kind} {s.id}
                    </b>
                    <button
                      onClick={() => {
                        removeSupport(plantRef.current, s.id);
                        touch();
                      }}
                    >
                      Remove
                    </button>
                  </Row>
                  <Slider
                    label="Position"
                    min={-900}
                    max={900}
                    step={5}
                    value={s.x}
                    onChange={(v) => {
                      updateSupport(plantRef.current, s.id, { x: v });
                      touch();
                    }}
                  />
                  <Slider
                    label="Height"
                    min={60}
                    max={2600}
                    step={10}
                    value={s.height}
                    onChange={(v) => {
                      updateSupport(plantRef.current, s.id, { height: v });
                      touch();
                    }}
                  />
                  {s.kind !== 'stake' && (
                    <Slider
                      label="Width"
                      min={80}
                      max={1200}
                      step={10}
                      value={s.width}
                      onChange={(v) => {
                        updateSupport(plantRef.current, s.id, { width: v });
                        touch();
                      }}
                    />
                  )}
                </div>
              ))}
              <Note kind="future">A growing tip that comes within reach of a support follows it. Stems that already exist never move. Drag a support in the scene to slide it sideways.</Note>
            </Section>

            <Section title="Inspector" open>
              {cut && (
                <div className="prune">
                  <button className="warn" onClick={doPrune}>
                    {cut.label}
                  </button>
                  <Note kind="regen">
                    Destroys {cut.impact.leaves} {cut.impact.leaves === 1 ? 'leaf' : 'leaves'} and {cut.impact.pitchers} {cut.impact.pitchers === 1 ? 'pitcher' : 'pitchers'} for good. The plant then starts a new shoot.
                  </Note>
                </div>
              )}
              {isFullGrown(plant) && (
                <Note kind="info">
                  This plant is full grown: every vine has reached its length and its allowance of {nodeBudget(plant)} leaves is used.{' '}
                  {plant.ageing ? 'New shoots will start as old leaves die; pruning makes room sooner.' : 'Select a leaf and prune to let a new shoot grow.'}
                </Note>
              )}
              <Inspector plant={plant} selectedId={selection?.id ?? null} kind={selection?.kind ?? null} onChange={touch} onFocus={focusPitcher} />
            </Section>

            <Section title="Statistics">
              <div className="statgrid">
                <span>Vines</span>
                <span>{stats.vines}</span>
                <span>Growth nodes</span>
                <span>{stats.nodes}</span>
                <span>Leaves</span>
                <span>{stats.leaves}</span>
                <span>Pitchers</span>
                <span>{stats.pitchers}</span>
                <span>Deferred pitchers</span>
                <span>{stats.deferred}</span>
                <span>Overlapping pitcher pairs</span>
                <span>{stats.pitcherPairs}</span>
                <span>Pitchers behind foliage</span>
                <span>{stats.coveredPitchers}</span>
                <span>Average candidate score</span>
                <span>{stats.avgScore.toFixed(2)}</span>
                <span>Solve time (avg / last)</span>
                <span>
                  {stats.avgSolveMs.toFixed(1)} / {stats.lastSolveMs.toFixed(1)} ms
                </span>
                <span>Frame rate</span>
                <span>{animate ? `${fps.toFixed(0)} fps` : 'animation off'}</span>
                <span>Algorithm</span>
                <span>v{plant.algorithmVersion}</span>
              </div>
            </Section>

            <Section title="Persistence">
              <Row>
                <button onClick={() => flash(saveToStorage(plantRef.current, solver) ? 'Saved to this browser.' : 'Saving failed: browser storage is unavailable or the plant is too large for it. Use Export JSON instead.')}>
                  Save plant
                </button>
                <button
                  onClick={() => {
                    const loaded = loadFromStorage();
                    if (!loaded) return flash('No saved plant found.');
                    setSolver(loaded.solver);
                    replacePlant(loaded.plant);
                    flash('Loaded saved plant.');
                  }}
                >
                  Load saved
                </button>
              </Row>
              <Row>
                <button onClick={exportJson}>Export JSON</button>
                <button onClick={() => fileRef.current?.click()}>Import JSON</button>
              </Row>
              <Row>
                <button onClick={exportSvg}>Export SVG</button>
                <button onClick={exportPng}>Export PNG</button>
              </Row>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importJson(f);
                  e.target.value = '';
                }}
              />
            </Section>
            <Section title="More views">
              <Row>
                <button
                  onClick={() => {
                    setAuto(false);
                    setMode('gallery');
                  }}
                >
                  Compare seeds
                </button>
                <button
                  onClick={() => {
                    setAuto(false);
                    setMode('pitchers');
                  }}
                >
                  Pitcher catalogue
                </button>
              </Row>
              <Row>
                <button
                  onClick={() => {
                    setAdvanced(false);
                    setIntro(true);
                  }}
                >
                  Show the welcome again
                </button>
              </Row>
            </Section>
          </div>
        </aside>
      )}
    </div>
  );
}
