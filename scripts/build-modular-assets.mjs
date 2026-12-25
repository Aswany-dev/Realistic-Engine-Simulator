import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(__dirname, '..');
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));

// Bundle src/config/index.ts in memory and emit deterministic engine-configs.json
const result = await esbuild.build({
  entryPoints: [resolve(root, 'src/config/index.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  target: ['node20'],
  logLevel: 'silent',
});

const bundledCode = result.outputFiles[0].text;
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundledCode, 'utf8').toString('base64')}`;
const configMod = await import(moduleUrl);
const engines = configMod.ENGINE_LIBRARY;

if (!Array.isArray(engines) || engines.length === 0) {
  throw new Error('Failed to extract ENGINE_LIBRARY for public/config/engine-configs.json');
}

const configOutDir = resolve(root, 'public/config');
await mkdir(configOutDir, { recursive: true });
const engineConfigPayload = {
  schemaVersion: 1,
  configVersion: pkg.version,
  engineCount: engines.length,
  engines,
};
await writeFile(
  resolve(configOutDir, 'engine-configs.json'),
  `${JSON.stringify(engineConfigPayload, null, 2)}\n`,
  'utf8'
);

// Maintain a separately versioned audio library catalog for modular audio pack updates
const audioLibDir = resolve(root, 'public/audio-library');
const audioCatalogPath = resolve(audioLibDir, 'catalog.json');
await mkdir(audioLibDir, { recursive: true });
if (!existsSync(audioCatalogPath)) {
  const catalogPayload = {
    schemaVersion: 1,
    libraryVersion: '1.0.0',
    description:
      'Versioned audio asset catalog. Place licensed or CC0 per-pack recordings under public/audio-library/packs/<packId>/ so unchanged audio packs are never re-downloaded during app updates.',
    packs: [],
  };
  await writeFile(audioCatalogPath, `${JSON.stringify(catalogPayload, null, 2)}\n`, 'utf8');
}

console.log(
  `Modular assets built: public/config/engine-configs.json (${engines.length} engines), public/audio-library/catalog.json`
);
