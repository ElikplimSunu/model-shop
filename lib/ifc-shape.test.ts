import { expect, test } from 'vitest';
import { MOST_FACES, readShapes } from './ifc-shape';

const tent = { points: [[-0.5, 0, 0], [0.5, 0, 0], [0, 0, 1], [0, 0.2, 0]], faces: [[0, 1, 2], [1, 3, 2]], colour: [0.8, 0.5, 0.1] };

test('shapes that a request brings are read, or refused when they are anything else', () => {
  expect(readShapes(undefined)).toEqual({});
  expect(readShapes({ a: tent })).toEqual({ a: tent });
  for (const wrong of ['a', [tent], { a: null }, { a: { ...tent, faces: [] } }, { a: { ...tent, faces: [[0, 1, 4]] } }, { a: { ...tent, faces: [[0, 1, 1]] } }, { a: { ...tent, faces: [[0, 1, 1.5]] } }, { a: { ...tent, points: [[0, 0, '0']] } }, { a: { ...tent, points: [[0, 0, 1e9]] } },
    { a: { ...tent, colour: [2, 0, 0] } }, { a: { ...tent, colour: undefined } }, { a: { ...tent, faces: Array(MOST_FACES + 1).fill([0, 1, 2]) } }]) expect(readShapes(wrong), JSON.stringify(wrong).slice(0, 90)).toBeNull();
});
