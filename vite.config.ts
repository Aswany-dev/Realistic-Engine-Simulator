import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string };

const versionQueryPlugin = {
  name: 'res-version-query',
  transformIndexHtml(html: string): string {
    return html.replace(
      /(src|href)="(\/assets\/[^"?#]+\.(?:js|css))"/g,
      `$1="$2?v=${encodeURIComponent(pkg.version)}"`
    );
  },
};

export default defineConfig({
  plugins: [react(), versionQueryPlugin],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/dashboard.js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: (assetInfo) => {
          const name = assetInfo.names?.[0] ?? assetInfo.name ?? '';
          if (name.endsWith('.css')) return 'assets/dashboard.css';
          return 'assets/[name][extname]';
        },
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (normalized.includes('/src/config/')) {
            return 'engine-configs';
          }
          return undefined;
        },
      },
    },
  },
});
