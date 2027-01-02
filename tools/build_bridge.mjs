// Puts what other websites' assistants can have drawn (lib/bridge.ts) into one file beside the static copy:  node tools/build_bridge.mjs   (pnpm run build:static does)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), file = path.join(ROOT, 'out/bridge/drawn.js');
const { output } = await build({ input: path.join(ROOT, 'lib/bridge.ts'), platform: 'browser', output: { file, format: 'esm', minify: true, codeSplitting: false } });
console.log(`The bridge: ${Math.round(output[0].code.length / 1024)} KB.`);
