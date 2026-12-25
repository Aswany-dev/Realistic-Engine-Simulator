import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(__dirname, '..');
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const outdir = resolve(root, 'dist-electron');

await mkdir(outdir, { recursive: true });
await mkdir(dirname(resolve(outdir, 'main.cjs')), { recursive: true });

const sharedOptions = {
  bundle: true,
  platform: 'node',
  target: ['node20'],
  format: 'cjs',
  external: ['electron'],
  sourcemap: false,
  minify: false,
  logLevel: 'info',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
};

await Promise.all([
  esbuild.build({
    ...sharedOptions,
    entryPoints: [resolve(root, 'electron/main.ts')],
    outfile: resolve(outdir, 'main.cjs'),
  }),
  esbuild.build({
    ...sharedOptions,
    entryPoints: [resolve(root, 'electron/preload.ts')],
    outfile: resolve(outdir, 'preload.cjs'),
  }),
  esbuild.build({
    ...sharedOptions,
    entryPoints: [resolve(root, 'electron/updater/deltaCli.ts')],
    outfile: resolve(outdir, 'delta-cli.cjs'),
  }),
]);
