// What a game controller says, in the layout browsers call "standard" (an Xbox, PlayStation or Switch Pro controller and most others).
import type { Point } from './building.ts';

export const BUTTON = { back: 1, picture: 2, look: 3, last: 4, next: 5, fast: 7, stick: 10, up: 12, down: 13, left: 14, right: 15 }; // B or circle, X or square, Y or triangle, the shoulders, the right trigger, the left stick pressed, and the cross

const SLACK = 0.15; // a stick at rest is seldom quite in the middle

/** How far a stick is pushed, from 0 to 1 each way: nothing inside its slack, and slowly out of it, so that a small push is a small move. */
export function stick(x = 0, y = 0): Point {
  const far = Math.hypot(x, y);
  if (!(far > SLACK)) return [0, 0];
  const k = Math.min(1, (far - SLACK) / (1 - SLACK)) / far;
  return [x * k, y * k];
}

/** The first controller that is connected. Pedals, wheels and what else calls itself one have another layout, and are left alone. */
export const controller = (all: ArrayLike<Gamepad | null> = navigator.getGamepads?.() ?? []) => Array.from(all).find((p) => p?.connected && p.mapping === 'standard') ?? null;
