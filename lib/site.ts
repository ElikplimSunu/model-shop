// The site runs two ways: the full app on this computer (`pnpm dev`, with the GPU, Claude and IFC servers behind
// /api), and a plain-files copy for static hosting (`pnpm build:static`), which has no server at all.
export const STATIC = process.env.NEXT_PUBLIC_STATIC === '1';
export const OBJECTS = process.env.NEXT_PUBLIC_OBJECTS !== 'off'; // the GPU side; the container leaves it out unless it is built with it
export const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? ''; // the folder the static copy is served from, such as /model-shop
export const PUBLIC = 'https://elikplimsunu.github.io/model-shop/'; // the public copy, where a link from somebody's own computer can be opened
/** The address that a link to a building starts with. Nobody else can open one on this computer's own address. */
export const home = () => (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && !STATIC ? PUBLIC : `${location.origin}${BASE}/`);
export const OFFLINE = 'This runs on the Model Shop server, which this public copy of the site does not have. Run Model Shop on your own computer to use it (see the README).';
