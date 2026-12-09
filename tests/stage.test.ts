import { describe, expect, it } from 'vitest';
import { parseTransform } from '../src/render/stage';

const near = (a: number[], b: number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));

describe('parseTransform', () => {
  it('reads nothing as the identity', () => {
    near(parseTransform(null), [1, 0, 0, 1, 0, 0]);
  });
  it('reads a matrix', () => {
    near(parseTransform('matrix(1 0.5 -0.5 1 10 20)'), [1, 0.5, -0.5, 1, 10, 20]);
  });
  it('applies a list left to right, as SVG does', () => {
    // translate then rotate 90: the x axis points down, and the origin is at (5, 7)
    near(parseTransform('translate(5 7) rotate(90)'), [0, 1, -1, 0, 5, 7]);
    near(parseTransform('matrix(2 0 0 2 0 0) translate(3 4)'), [2, 0, 0, 2, 6, 8]);
  });
  it('rotates about a point', () => {
    const m = parseTransform('rotate(180 10 0)');
    // the point itself stays where it is
    expect(m[0] * 10 + m[4]).toBeCloseTo(10, 6);
    expect(m[1] * 10 + m[5]).toBeCloseTo(0, 6);
  });
});
