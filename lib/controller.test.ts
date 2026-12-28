import { expect, test } from 'vitest';
import { controller, stick } from './controller';

test('a stick says nothing inside its slack, little just out of it, and never more than one', () => {
  expect(stick(0.1, -0.1)).toEqual([0, 0]);
  expect(stick()).toEqual([0, 0]);
  expect(Math.hypot(...stick(0.2, 0))).toBeLessThan(0.1);
  expect(stick(0, -1)).toEqual([0, -1]);
  expect(Math.hypot(...stick(1, 1))).toBeCloseTo(1, 9); // square sticks reach past the circle
});

test('only a controller with the standard layout walks: pedals and wheels have another', () => {
  const pad = (o: Partial<Gamepad>) => ({ connected: true, mapping: 'standard', ...o }) as Gamepad;
  expect(controller([null, pad({ mapping: '' }), pad({ id: 'mine' })])?.id).toBe('mine');
  expect(controller([pad({ connected: false })])).toBeNull();
  expect(controller([])).toBeNull();
});
