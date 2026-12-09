import { useEffect, useState } from 'react';
import { CARE, careStatus } from '../engine/care';
import type { Care, Mood } from '../engine/care';
import { Icon } from './Simple';

/** Re-read something that changes on its own (the care record drifts with time) a couple of times a second. */
function usePolled<T>(read: () => T, same: (a: T, b: T) => boolean): T {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const check = (): void =>
      setValue((old) => {
        const now = read();
        return same(old, now) ? old : now;
      });
    check();
    const id = window.setInterval(check, 400);
    return () => window.clearInterval(id);
  }, [read, same]);
  return value;
}

interface Snapshot {
  water: number;
  humidity: number;
  food: number;
  day: number;
  mood: Mood;
  need: string;
  on: boolean;
}

const MOOD: Record<Mood, string> = { resting: 'Resting', struggling: 'Struggling', content: 'Content', thriving: 'Thriving' };
const NEED = { water: 'thirsty', drain: 'too wet', mist: 'air is dry', feed: 'hungry' } as const;

const snap = (c: Care, on: boolean): Snapshot => {
  const s = careStatus(c);
  return { water: Math.round(c.water * 50) / 50, humidity: Math.round(c.humidity * 50) / 50, food: Math.round(c.food * 50) / 50, day: Math.floor(c.day), mood: s.mood, need: s.needs.map((n) => NEED[n]).join(', '), on };
};
const sameSnap = (a: Snapshot, b: Snapshot): boolean => a.water === b.water && a.humidity === b.humidity && a.food === b.food && a.day === b.day && a.mood === b.mood && a.need === b.need && a.on === b.on;

function useCare(care: () => Care, on: () => boolean): Snapshot {
  const [read] = useState(() => () => snap(care(), on()));
  return usePolled(read, sameSnap);
}

/** The line under the title: how the plant is and what it wants. */
export function CareLine({ base, care, on }: { base: string; care: () => Care; on: () => boolean }) {
  const s = useCare(care, on);
  if (!s.on) return <span>{base}</span>;
  return (
    <span>
      {base}
      <br />
      Day {s.day + 1} · {MOOD[s.mood]}
      {s.need ? ` · ${s.need}` : ''}
    </span>
  );
}

function Meter({ value, low, high }: { value: number; low: number; high?: number }) {
  const state = value < low ? 'low' : high !== undefined && value > high ? 'over' : 'ok';
  return (
    <i className={`meter ${state}`} aria-hidden="true">
      <i style={{ width: `${Math.round(value * 100)}%` }} />
    </i>
  );
}

/** Water, mist and feed, each with a gauge of how the plant stands. */
export function CareRow({ care, on, onWater, onMist, onFeed }: { care: () => Care; on: () => boolean; onWater: () => void; onMist: () => void; onFeed: () => void }) {
  const s = useCare(care, on);
  if (!s.on) return null;
  const pct = (v: number): string => `${Math.round(v * 100)} percent`;
  return (
    <div className="dock-care">
      <button onClick={onWater} aria-label={`Water the plant. Soil moisture ${pct(s.water)}.`}>
        <span>
          <Icon name="drop" size={18} />
          Water
        </span>
        <Meter value={s.water} low={CARE.waterLow + 0.1} high={CARE.waterHigh} />
      </button>
      <button onClick={onMist} aria-label={`Mist the plant. Humidity ${pct(s.humidity)}.`}>
        <span>
          <Icon name="mist" size={18} />
          Mist
        </span>
        <Meter value={s.humidity} low={CARE.humidityGood} />
      </button>
      <button onClick={onFeed} aria-label={`Feed a pitcher. Food reserve ${pct(s.food)}.`}>
        <span>
          <Icon name="fly" size={18} />
          Feed
        </span>
        <Meter value={s.food} low={0.2} />
      </button>
    </div>
  );
}
