// Runs once when the server starts. With DRAWINGS_KEEP_DAYS set, drawings older than that are deleted, now and every hour.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { sweep } = await import('./lib/drawings');
  await sweep();
  setInterval(sweep, 3_600_000).unref();
}
