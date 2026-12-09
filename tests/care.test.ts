import { describe, expect, it } from 'vitest';
import { CARE, canFeed, careStatus, feed, growthFactor, isDormant, mist, newCare, reviveCare, stepCare, water } from '../src/engine/care';
import { PLASTOCHRONS_PER_DAY } from '../src/engine/types';
import { daylightAt, sunTimes, zoneLatitude } from '../src/render/daylight';

describe('care', () => {
  it('a plant visited once a day stays well and grows at about the standard pace', () => {
    const c = newCare();
    let grown = 0;
    for (let d = 0; d < 30; d++) {
      if (careStatus(c).needs.includes('water') || c.water < 0.55) water(c);
      mist(c);
      grown += stepCare(c, 1);
    }
    expect(c.vigour).toBeGreaterThan(0.7);
    expect(grown / 30 / PLASTOCHRONS_PER_DAY).toBeGreaterThan(0.85);
    expect(grown / 30 / PLASTOCHRONS_PER_DAY).toBeLessThan(1.2);
  });

  it('a neglected plant rests instead of dying, and recovers when watered', () => {
    const c = newCare();
    stepCare(c, 3);
    expect(careStatus(c).needs).toContain('water');
    stepCare(c, 40);
    expect(isDormant(c)).toBe(true);
    expect(growthFactor(c)).toBe(0);
    expect(c.vigour).toBeGreaterThanOrEqual(0);
    expect(stepCare(c, 5)).toBe(0);
    for (let d = 0; d < 4; d++) {
      water(c);
      mist(c);
      stepCare(c, 1);
    }
    expect(isDormant(c)).toBe(false);
    expect(c.vigour).toBeGreaterThan(0.5);
  });

  it('time away comes out the same however it is cut up', () => {
    const a = newCare();
    const b = newCare();
    const ga = stepCare(a, 6);
    let gb = 0;
    for (let i = 0; i < 6 * 24 * 4; i++) gb += stepCare(b, 1 / 96);
    expect(gb).toBeCloseTo(ga, 1);
    expect(b.vigour).toBeCloseTo(a.vigour, 2);
    expect(b.water).toBeCloseTo(a.water, 5);
  });

  it('too much water is worse than enough', () => {
    const c = newCare();
    water(c);
    water(c);
    water(c);
    expect(c.water).toBe(1);
    expect(careStatus(c).needs).toContain('drain');
  });

  it('a pitcher takes one insect every few days, and the log stays short', () => {
    const c = newCare();
    expect(feed(c, 'p1')).toBe(true);
    expect(feed(c, 'p1')).toBe(false);
    expect(canFeed(c, 'p2')).toBe(true);
    stepCare(c, CARE.feedEvery);
    expect(feed(c, 'p1')).toBe(true);
    for (let i = 0; i < 200; i++) mist(c);
    expect(c.log.length).toBe(CARE.logLimit);
    expect(reviveCare(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(reviveCare(null)).toEqual(newCare());
  });
});

describe('daylight', () => {
  it('central time: long days in June, short in December', () => {
    const june = sunTimes(new Date('2026-06-21T18:00:00Z'), 'America/Chicago');
    expect(june.hour).toBeCloseTo(13, 5);
    expect(june.sunrise).toBeGreaterThan(5);
    expect(june.sunrise).toBeLessThan(6.5);
    expect(june.sunset).toBeGreaterThan(19.5);
    expect(june.sunset).toBeLessThan(21);
    const dec = sunTimes(new Date('2026-12-21T18:00:00Z'), 'America/Chicago');
    expect(dec.hour).toBeCloseTo(12, 5);
    expect(dec.sunrise).toBeGreaterThan(6.5);
    expect(dec.sunrise).toBeLessThan(8);
    expect(dec.sunset).toBeGreaterThan(16);
    expect(dec.sunset).toBeLessThan(17.6);
  });

  it('the southern hemisphere has its long days in December', () => {
    expect(zoneLatitude('Australia/Sydney')).toBeLessThan(0);
    const dec = sunTimes(new Date('2026-12-21T02:00:00Z'), 'Australia/Sydney');
    const jun = sunTimes(new Date('2026-06-21T02:00:00Z'), 'Australia/Sydney');
    expect(dec.sunset - dec.sunrise).toBeGreaterThan(13.5);
    expect(jun.sunset - jun.sunrise).toBeLessThan(10.5);
  });

  it('the sky is dark at night, bright at noon and warm at the ends of the day', () => {
    expect(daylightAt(2, 6, 18).light).toBe(0);
    expect(daylightAt(12, 6, 18)).toMatchObject({ day: true, light: 1 });
    expect(daylightAt(6, 6, 18).warm).toBeCloseTo(1, 5);
    expect(daylightAt(12, 6, 18).warm).toBeLessThan(0.01);
    expect(daylightAt(18.01, 6, 18).day).toBe(false);
    expect(daylightAt(5.99, 6, 18).day).toBe(false);
    expect(daylightAt(6.01, 6, 18).day).toBe(true);
  });
});

describe('the growth log', () => {
  it('can be cut short without changing what grows', async () => {
    const { createPlant, growNodes, advanceTime, trimHistory } = await import('../src/engine/growth');
    const { DEFAULT_SOLVER } = await import('../src/engine/types');
    const strip = (p: object): string => JSON.stringify({ ...p, history: [], eventCounter: 0 }).replace(/"dt":[0-9.e-]+,?/g, '');
    const a = createPlant(77);
    const b = createPlant(77);
    for (const p of [a, b]) growNodes(p, 25, DEFAULT_SOLVER);
    trimHistory(b, 5);
    expect(b.history.length).toBe(5);
    for (const p of [a, b]) {
      for (let i = 0; i < 80; i++) advanceTime(p, 0.25, DEFAULT_SOLVER, true);
    }
    expect(strip(b)).toBe(strip(a));
  });
});
