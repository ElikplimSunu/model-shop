import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { toView } from './to-view';

const up = vi.fn();
beforeEach(() => {
  vi.useFakeTimers(); up.mockClear();
  document.body.innerHTML = '<div class="view"></div>';
  document.querySelector('.view')!.scrollIntoView = up;
  vi.stubGlobal('matchMedia', () => ({ matches: true })); // a phone
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test('on a phone the view is brought up once the page has settled', () => {
  toView(); expect(up).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200); expect(up).toHaveBeenCalledOnce();
});

test('who presses something else meanwhile keeps the page where it is', () => {
  toView(); dispatchEvent(new Event('pointerdown'));
  vi.advanceTimersByTime(200); expect(up).not.toHaveBeenCalled();
  toView(); vi.advanceTimersByTime(200); expect(up).toHaveBeenCalledOnce(); // the next time it comes as always
});
