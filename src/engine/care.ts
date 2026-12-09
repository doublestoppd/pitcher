import { PLASTOCHRONS_PER_DAY } from './types';

/**
 * Care: what the player does for the plant, and how well the plant is doing.
 *
 * It is kept apart from the plant itself. Care only decides how much time the
 * plant is given to grow in; it never reaches into the plant's structure, so
 * nothing that has grown is ever changed by neglect or attention.
 *
 * The plant cannot die. Neglected long enough it rests (no growth), and it
 * picks up again when it is looked after.
 *
 * All rates are per game day and are set for one visit a day.
 */
export interface Care {
  /** Soil moisture, 0 (dust) .. 1 (standing water). */
  water: number;
  /** Air humidity around the plant, 0..1. */
  humidity: number;
  /** Reserve from insects fed to the pitchers, 0..1. */
  food: number;
  /** How well the plant is doing, 0..1. Follows the three above slowly. */
  vigour: number;
  /** Game days this plant has been cared for. */
  day: number;
  /** Day each pitcher last had a meal, by pitcher id. */
  fedAt: Record<string, number>;
  /** What the player did, newest last (capped). */
  log: CareAction[];
}

export interface CareAction {
  day: number;
  type: 'water' | 'mist' | 'feed';
  pitcherId?: string;
}

export const CARE = {
  /** Soil dries by this much a day: a full pot is thirsty after about two days. */
  waterDrain: 0.4,
  /** One watering. */
  waterDose: 0.45,
  /** Comfortable soil moisture. Below is thirst, above is waterlogged. */
  waterLow: 0.25,
  waterHigh: 0.95,
  /** Humidity the room settles at, and the days it takes to fall halfway there. */
  humidityRest: 0.3,
  humidityHalfLife: 0.7,
  mistDose: 0.4,
  humidityGood: 0.5,
  /** The food reserve runs down by this much a day; one insect adds `feedDose`. */
  foodDrain: 0.12,
  feedDose: 0.25,
  /** Days before the same pitcher can take another insect. */
  feedEvery: 3,
  /** Days for vigour to cover most of the way to where conditions put it. */
  recoverDays: 1.5,
  declineDays: 2.5,
  /** Below this the plant rests. */
  dormantBelow: 0.2,
  logLimit: 60,
} as const;

const clamp = (v: number): number => Math.max(0, Math.min(1, v));

export function newCare(): Care {
  return { water: 0.5, humidity: 0.55, food: 0.25, vigour: 0.75, day: 0, fedAt: {}, log: [] };
}

/** Fill in anything missing from a stored record (older saves, hand-edited files). */
export function reviveCare(raw: unknown): Care {
  const base = newCare();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Care>;
  const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return {
    water: clamp(num(r.water, base.water)),
    humidity: clamp(num(r.humidity, base.humidity)),
    food: clamp(num(r.food, base.food)),
    vigour: clamp(num(r.vigour, base.vigour)),
    day: Math.max(0, num(r.day, 0)),
    fedAt: r.fedAt && typeof r.fedAt === 'object' ? { ...r.fedAt } : {},
    log: Array.isArray(r.log) ? r.log.slice(-CARE.logLimit) : [],
  };
}

/** 0..1: how well watered the plant is (1 inside the comfortable band). */
export function waterScore(c: Care): number {
  if (c.water < CARE.waterLow) return clamp(c.water / CARE.waterLow);
  if (c.water > CARE.waterHigh) return clamp(1 - ((c.water - CARE.waterHigh) / (1 - CARE.waterHigh)) * 0.5);
  return 1;
}
export const humidityScore = (c: Care): number => clamp(c.humidity / CARE.humidityGood);

/** Where vigour is heading under the present conditions. */
export function conditions(c: Care): number {
  return clamp(0.55 * waterScore(c) + 0.25 * humidityScore(c) + 0.2 * c.food);
}

export const isDormant = (c: Care): boolean => c.vigour < CARE.dormantBelow;

/** Growth speed as a multiple of the standard pace (about one at good, unfed care; a little more when fed). */
export function growthFactor(c: Care): number {
  return isDormant(c) ? 0 : 0.15 + c.vigour;
}

const STEP = 1 / 24;

/**
 * Let `days` game days pass. Returns the plastochrons of growth the plant earned in that time.
 * Long spans are walked an hour at a time, so a week away comes out the same as a week watched.
 */
export function stepCare(c: Care, days: number): number {
  let earned = 0;
  let left = Math.max(0, days);
  while (left > 1e-9) {
    const dt = Math.min(STEP, left);
    left -= dt;
    c.water = clamp(c.water - CARE.waterDrain * dt);
    c.humidity = CARE.humidityRest + (c.humidity - CARE.humidityRest) * Math.pow(0.5, dt / CARE.humidityHalfLife);
    c.food = clamp(c.food - CARE.foodDrain * dt);
    const target = conditions(c);
    const span = target > c.vigour ? CARE.recoverDays : CARE.declineDays;
    c.vigour = clamp(c.vigour + (target - c.vigour) * (1 - Math.exp(-dt / span)));
    earned += dt * PLASTOCHRONS_PER_DAY * growthFactor(c);
    c.day += dt;
  }
  return earned;
}

function note(c: Care, a: CareAction): void {
  c.log.push(a);
  if (c.log.length > CARE.logLimit) c.log.splice(0, c.log.length - CARE.logLimit);
}

export function water(c: Care): void {
  c.water = clamp(c.water + CARE.waterDose);
  note(c, { day: c.day, type: 'water' });
}

export function mist(c: Care): void {
  c.humidity = clamp(c.humidity + CARE.mistDose);
  note(c, { day: c.day, type: 'mist' });
}

/** Whether this pitcher can take an insect now (the caller checks that it is open and alive). */
export const canFeed = (c: Care, pitcherId: string): boolean => !(pitcherId in c.fedAt) || c.day - c.fedAt[pitcherId] >= CARE.feedEvery - 1e-6;

export function feed(c: Care, pitcherId: string): boolean {
  if (!canFeed(c, pitcherId)) return false;
  c.food = clamp(c.food + CARE.feedDose);
  c.fedAt[pitcherId] = c.day;
  note(c, { day: c.day, type: 'feed', pitcherId });
  return true;
}

/** Drop meal records of pitchers that no longer exist. */
export function forgetPitchers(c: Care, alive: (id: string) => boolean): void {
  for (const id of Object.keys(c.fedAt)) if (!alive(id)) delete c.fedAt[id];
}

export type Mood = 'resting' | 'struggling' | 'content' | 'thriving';

export interface CareStatus {
  mood: Mood;
  /** What the plant wants, most pressing first. */
  needs: Array<'water' | 'drain' | 'mist' | 'feed'>;
}

export function careStatus(c: Care): CareStatus {
  const needs: CareStatus['needs'] = [];
  if (c.water < CARE.waterLow + 0.1) needs.push('water');
  if (c.water > CARE.waterHigh) needs.push('drain');
  if (c.humidity < CARE.humidityGood) needs.push('mist');
  if (c.food < 0.2) needs.push('feed');
  const mood: Mood = isDormant(c) ? 'resting' : c.vigour < 0.4 ? 'struggling' : c.vigour < 0.8 ? 'content' : 'thriving';
  return { mood, needs };
}
