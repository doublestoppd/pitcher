import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GENOME_CONTROLS, HABITS } from './engine/genome';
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
import { download, svgToPng } from './render/exporters';
import { Gallery } from './ui/Gallery';
import { Inspector } from './ui/Inspector';
import { Specimens } from './ui/Specimens';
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

const INITIAL_SEED = 2718;

export function App() {
  const [mode, setMode] = useState<'lab' | 'gallery' | 'pitchers'>('lab');
  const [solver, setSolver] = useState<SolverConfig>(DEFAULT_SOLVER);
  const solverRef = useRef(solver);
  solverRef.current = solver;
  const [plant, setPlant] = useState<Plant>(() => growPlantTo(INITIAL_SEED, 16, DEFAULT_SOLVER, undefined, 0));
  const plantRef = useRef(plant);
  plantRef.current = plant;
  const [version, setVersion] = useState(0);
  const [clock, setClock] = useState(plant.clock);
  const [seedText, setSeedText] = useState(String(INITIAL_SEED));
  const [auto, setAuto] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const [batch, setBatch] = useState(10);
  const [debug, setDebug] = useState<DebugFlags>(NO_DEBUG);
  const [animate, setAnimate] = useState(true);
  const [grid, setGrid] = useState(false);
  const [track, setTrack] = useState(false);
  const [panel, setPanel] = useState(true);
  const [selection, setSelection] = useState<{ id: string; kind: string } | null>(null);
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
      engine: { createPlant, growNodes, advanceTime, addSupport, updateSupport, pruneVine },
      solver: () => solverRef.current,
    };
  }, [touch, replacePlant]);

  const flash = (text: string): void => {
    setMessage(text);
    window.setTimeout(() => setMessage((m) => (m === text ? '' : m)), 3500);
  };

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
      download(`nepenthes-${plant.seed}.png`, await svgToPng(out.svg, out.width, out.height, 2));
    } catch (err) {
      flash(`PNG export failed: ${(err as Error).message}`);
    }
  };

  /* -------------------------------------------------------- selection */
  const onSelect = useCallback((id: string | null, kind: string | null) => {
    setSelection(id && kind ? { id, kind } : null);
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
    sceneRef.current?.focus({ x: at.x, y: at.y - p.size * 0.45 }, Math.min(8, 320 / p.size));
  };

  const stats = useMemo(() => {
    const s = plantStats(plant);
    return { ...s, ...countCollisions(plant) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plant, version]);
  const g = plant.genome;
  const setS = (patch: Partial<SolverConfig>): void => setSolver((s) => ({ ...s, ...patch }));

  return (
    <div className="app">
      <header className="topbar">
        <h1>
          Nepenthes Lab <small>procedural pitcher-plant renderer</small>
        </h1>
        <div className="tabs">
          <button className={mode === 'lab' ? 'active' : ''} onClick={() => setMode('lab')}>
            Lab
          </button>
          <button
            className={mode === 'gallery' ? 'active' : ''}
            onClick={() => {
              setAuto(false);
              setMode('gallery');
            }}
          >
            Gallery
          </button>
          <button
            className={mode === 'pitchers' ? 'active' : ''}
            onClick={() => {
              setAuto(false);
              setMode('pitchers');
            }}
          >
            Pitchers
          </button>
        </div>
        {mode === 'lab' && (
          <div className="stats">
            <span>
              stage <b>{plant.stage}</b>
            </span>
            <span>
              vines <b>{stats.vines}</b>
            </span>
            <span>
              nodes <b>{stats.nodes}</b>
            </span>
            <span>
              leaves <b>{stats.leaves}/{nodeBudget(plant)}</b>
            </span>
            <span>
              pitchers <b>{stats.pitchers}</b>
            </span>
            <span>
              clock <b>{clock.toFixed(1)}</b>
            </span>
            {animate && (
              <span>
                <b>{fps.toFixed(0)}</b> fps
              </span>
            )}
          </div>
        )}
      </header>

      {mode === 'pitchers' ? (
        <Specimens />
      ) : mode === 'gallery' ? (
        <Gallery
          solver={solver}
          onOpen={(p) => {
            replacePlant(p);
            setMode('lab');
          }}
        />
      ) : (
        <div className="main">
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
              onMoveSupport={onMoveSupport}
              onFps={setFps}
            />
            <div className="badge">
              <b>seed {plant.seed}</b> · {g.habit} · lower: {g.lowerFamily} · upper: {g.upperFamily}
              {message && <div>{message}</div>}
            </div>
            <div className="hud">
              <button className="primary" onClick={() => grow(1)}>
                Grow node
              </button>
              <button className={auto ? 'active' : ''} onClick={() => setAuto(!auto)}>
                {auto ? 'Pause growth' : 'Auto grow'}
              </button>
              <button onClick={() => sceneRef.current?.fit()}>Fit plant</button>
              <button onClick={() => sceneRef.current?.reset()}>Reset camera</button>
              {selection?.kind === 'pitcher' && plant.pitchers[selection.id] && <button onClick={() => focusPitcher(plant.pitchers[selection.id])}>Focus pitcher</button>}
            </div>
            <div className="timeline">
              <button
                className={replay ? 'active' : ''}
                onClick={() => {
                  setAuto(false);
                  setReplay(!replay);
                }}
              >
                {replay ? 'Stop' : 'Replay growth'}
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
              {view !== null && !replay && <button onClick={() => setView(null)}>Back to now</button>}
            </div>
            <button className="panel-toggle" onClick={() => setPanel(!panel)}>
              {panel ? 'Hide panel ›' : '‹ Controls'}
            </button>
          </div>

          {panel && (
            <aside className="panel">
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
                <Slider label="Growth speed" min={0.1} max={12} step={0.1} value={speed} onChange={setSpeed} format={(v) => `${v.toFixed(1)}×`} />
                <Toggle
                  label="Ageing (leaves and pitchers die and are replaced)"
                  checked={plant.ageing}
                  onChange={(on) => {
                    plantRef.current.ageing = on;
                    touch();
                  }}
                />
                <Toggle label="Camera follows growth" checked={track} onChange={setTrack} />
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
                  <select value={look.backdrop} onChange={(e) => setLook((l) => ({ ...l, backdrop: e.target.value as BackdropStyle }))}>
                    {BACKDROP_STYLES.map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="toggles">
                </div>
                <Slider label="Light direction" min={-70} max={70} step={1} value={look.lightAngle} onChange={(v) => setLook((l) => ({ ...l, lightAngle: v }))} format={(v) => (v < -2 ? `${(-v).toFixed(0)}° left` : v > 2 ? `${v.toFixed(0)}° right` : 'overhead')} />
                <Slider label="Shadows" min={0} max={2.5} step={0.05} value={look.shadow} onChange={(v) => setLook((l) => ({ ...l, shadow: v }))} />
                <Slider label="Depth haze" min={0} max={2} step={0.05} value={look.haze} onChange={(v) => setLook((l) => ({ ...l, haze: v }))} />
                <Slider label="Detail" min={0.3} max={1} step={0.05} value={look.detail} onChange={(v) => setLook((l) => ({ ...l, detail: v }))} format={(v) => (v >= 0.995 ? 'full' : v >= 0.6 ? `${v.toFixed(2)} · balanced` : `${v.toFixed(2)} · fast`)} />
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
                    <Slider label="Position" min={-900} max={900} step={5} value={s.x} onChange={(v) => { updateSupport(plantRef.current, s.id, { x: v }); touch(); }} />
                    <Slider label="Height" min={60} max={2600} step={10} value={s.height} onChange={(v) => { updateSupport(plantRef.current, s.id, { height: v }); touch(); }} />
                    {s.kind !== 'stake' && <Slider label="Width" min={80} max={1200} step={10} value={s.width} onChange={(v) => { updateSupport(plantRef.current, s.id, { width: v }); touch(); }} />}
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
                {isFullGrown(plant) && <Note kind="info">This plant is full grown: every vine has reached its length and its allowance of {nodeBudget(plant)} leaves is used. {plant.ageing ? 'New shoots will start as old leaves die; pruning makes room sooner.' : 'Select a leaf and prune to let a new shoot grow.'}</Note>}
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
                  <button onClick={() => flash(saveToStorage(plantRef.current, solver) ? 'Saved to this browser.' : 'Saving failed: browser storage is unavailable or the plant is too large for it. Use Export JSON instead.')}>Save plant</button>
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
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
