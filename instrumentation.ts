// Runs once when the server starts. With DRAWINGS_KEEP_DAYS set, drawings older than that are deleted, now and every hour.
// Drawings that wait their turn are started when there is room, also those that waited when the server last stopped.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { advance, sweep } = await import('./lib/drawings');
  await sweep();
  setInterval(sweep, 3_600_000).unref();
  setInterval(advance, 2000).unref();
}
