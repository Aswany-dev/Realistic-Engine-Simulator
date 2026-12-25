import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(__dirname, '..');
const entry = resolve(root, 'src/audio/worklet/engine-dsp-processor.ts');
const outfile = resolve(root, 'public/worklets/engine-dsp-processor.js');

await mkdir(dirname(outfile), { recursive: true });

await esbuild.build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: 'iife',
  target: ['es2022'],
  platform: 'browser',
  sourcemap: false,
  minify: false,
  logLevel: 'info',
});
