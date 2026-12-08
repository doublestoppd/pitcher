import { useEffect, useState } from 'react';
import { growPlantTo, plantStats } from '../engine/growth';
import { PITCHER_FAMILIES } from '../engine/pitcherShape';
import type { Plant, SolverConfig } from '../engine/types';
import { PlantScene } from '../render/PlantScene';
import { Slider } from './controls';

interface Props {
  solver: SolverConfig;
  onOpen: (plant: Plant) => void;
}

/** Side-by-side comparison of plants from different seeds at the same developmental stage. */
export function Gallery({ solver, onOpen }: Props) {
  const [baseSeed, setBaseSeed] = useState(100);
  const [nodes, setNodes] = useState(26);
  const [count, setCount] = useState(12);
  const [plants, setPlants] = useState<Plant[]>([]);
  const [busy, setBusy] = useState(false);
  const [ms, setMs] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setPlants([]);
    setBusy(true);
    const t0 = performance.now();
    let i = 0;
    const acc: Plant[] = [];
    // one plant per task so the page stays responsive while the set generates
    const step = (): void => {
      if (cancelled) return;
      if (i >= count) {
        setBusy(false);
        setMs(performance.now() - t0);
        return;
      }
      acc.push(growPlantTo(baseSeed + i, nodes, solver, undefined, 9));
      i++;
      setPlants(acc.slice());
      setTimeout(step, 0);
    };
    const id = setTimeout(step, 30);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [baseSeed, nodes, count, solver]);

  return (
    <div className="gallery">
      <div className="gallery-bar">
        <label>
          First seed
          <input type="number" value={baseSeed} onChange={(e) => setBaseSeed(parseInt(e.target.value, 10) || 0)} />
        </label>
        <button onClick={() => setBaseSeed(Math.floor(Math.random() * 100000))}>Shuffle</button>
        <button onClick={() => setBaseSeed(baseSeed + count)}>Next set</button>
        <div className="gallery-slider">
          <Slider label="Growth events" min={6} max={70} step={1} value={nodes} onChange={setNodes} />
        </div>
        <div className="gallery-slider">
          <Slider label="Plants" min={4} max={24} step={1} value={count} onChange={setCount} />
        </div>
        <span className="muted">{busy ? `generating ${plants.length}/${count}…` : `${count} plants in ${ms.toFixed(0)} ms`}</span>
      </div>
      <div className="gallery-grid">
        {plants.map((p) => {
          const s = plantStats(p);
          return (
            <button key={p.seed} className="card" onClick={() => onOpen(p)} title="Open in the lab">
              <div className="card-scene">
                <PlantScene plant={p} version={0} clock={p.clock} uid={`g${p.seed}`} interactive={false} />
              </div>
              <div className="card-meta">
                <strong>seed {p.seed}</strong>
                <span>
                  {p.genome.habit} · {PITCHER_FAMILIES[p.genome.lowerFamily].label.toLowerCase()}
                </span>
                <span>
                  {s.vines} vines · {s.leaves} leaves · {s.pitchers} pitchers
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
