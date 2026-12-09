import { f1 } from '../engine/geometry';
import { hashString } from '../engine/rng';
import type { Vec } from '../engine/types';

/**
 * Small irregularities that keep drawn organs from looking ruled. Everything
 * here is drawing only: the values come from an organ's id, so they never
 * change once the organ exists, and the shapes are zero at an organ's anchors,
 * so leaves, tendrils and pitchers still meet exactly where the engine put them.
 */

/** A fixed number in [-1, 1) for an id and a purpose. */
export const signed = (id: string, salt: string): number => (hashString(`${id}|${salt}`) % 2000) / 1000 - 1;

/** A fixed number in [0, 1) for an id and a purpose. */
export const unit = (id: string, salt: string): number => (hashString(`${id}|${salt}`) % 1000) / 1000;

/** 0 at both ends, with zero slope there, and 1 in the middle: a bow that leaves both ends and their directions alone. */
export const bow = (t: number): number => {
  const s = Math.sin(Math.PI * t);
  return s * s;
};

/** A small oval as a path: centre, radius along `rot` and across it. */
export function ovalPath(c: Vec, rx: number, ry: number, rot: number): string {
  const ax = Math.cos(rot) * rx;
  const ay = Math.sin(rot) * rx;
  const deg = f1((rot * 180) / Math.PI);
  return `M${f1(c.x - ax)} ${f1(c.y - ay)}a${f1(rx)} ${f1(ry)} ${deg} 1 0 ${f1(ax * 2)} ${f1(ay * 2)}a${f1(rx)} ${f1(ry)} ${deg} 1 0 ${f1(-ax * 2)} ${f1(-ay * 2)}Z`;
}
