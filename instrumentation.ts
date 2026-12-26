// Runs once when the server starts. With DRAWINGS_KEEP_DAYS set, drawings older than that are deleted, now and every hour.
// Drawings that wait their turn are started when there is room, also those that waited when the server last stopped.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { advance, sweep } = await import('./lib/drawings');
  const { note } = await import('./lib/log'), { projectOf } = await import('./lib/projects');
  const { note: count } = await import('./lib/keys');
  const old = () => { count(); return sweep((id) => note({ id: 'this app', name: 'This app' }, 'deleted', { drawing: id, project: projectOf(id) })); }; // its time was up
  await old();
  setInterval(old, 3_600_000).unref();
  setInterval(advance, 2000).unref();
}
