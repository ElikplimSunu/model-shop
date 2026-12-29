// Works beside the page: what lib/coat.ts works out before the painted pictures of a room can go on its walls.
import { work, type Work } from '@/lib/coat';

const page = self as unknown as Worker;
page.onmessage = ({ data: { id, job } }: MessageEvent<{ id: number; job: Work }>) => {
  try { const { answer, hand } = work(job); page.postMessage({ id, answer }, hand); } catch (e) { page.postMessage({ id, wrong: String(e) }); }
};
page.postMessage({ ready: true });
