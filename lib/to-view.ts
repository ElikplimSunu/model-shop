/** On a screen up to `narrow` pixels wide the view is not beside what was pressed: this brings it up, once the page has settled. It jumps there for those who ask for less motion. */
export const toView = (narrow = 899) => {
  if (matchMedia(`(max-width: ${narrow}px)`).matches) setTimeout(() => document.querySelector('.view')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }), 150);
};
