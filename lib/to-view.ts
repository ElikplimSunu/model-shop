/**
 * Brings the view up when it is not beside what was pressed, once the page has settled. On a screen up to `narrow` pixels wide it never is.
 * On a laptop's the page is one long sheet, so there it is brought up only when less than half of it can be seen. It jumps there for those who ask for less motion.
 * Who presses something else before that keeps the page where it is: it would move under the finger.
 */
export const toView = (narrow = 899) => {
  if (!matchMedia('(max-width: 1199px)').matches) return;
  const coming = setTimeout(() => {
    const view = document.querySelector('.view'), { top = 0, bottom = 0, height = 0 } = view?.getBoundingClientRect() ?? {};
    if (!matchMedia(`(max-width: ${narrow}px)`).matches && Math.min(bottom, innerHeight) - Math.max(top, 0) > height / 2) return;
    view?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, 150);
  addEventListener('pointerdown', () => clearTimeout(coming), { once: true, capture: true });
};
