import { existsSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const PRIVATE_DIR = new URL('./src/data/private/', import.meta.url);

/**
 * Personal listings and settings live in src/data/private/, which Git ignores. They are available in
 * `npm run dev` and `npm run build:personal`. A normal `npm run build` never contains them.
 */
function privateData(): Plugin {
  const ID = 'virtual:private-data';
  let include = false;
  return {
    name: 'private-data',
    configResolved(config) {
      include = config.command === 'serve' || config.mode === 'personal';
    },
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    load(id) {
      if (id !== `\0${ID}`) return undefined;
      const readJson = (name: string, fallback: unknown) => {
        const file = new URL(name, PRIVATE_DIR);
        if (!include || !existsSync(file)) return fallback;
        this.addWatchFile(file.pathname);
        return JSON.parse(readFileSync(file, 'utf8'));
      };
      const apartments = readJson('apartments.json', []);
      const rawSettings = readJson('settings.json', {}) as Record<string, unknown>;
      // Never serialize server/CLI-only keys such as spreadsheetId into browser bundles
      const safeSettings: Record<string, unknown> = {};
      if (typeof rawSettings.weeklyCapNzd === 'number') safeSettings.weeklyCapNzd = rawSettings.weeklyCapNzd;
      if (typeof rawSettings.defaultCampusId === 'string') safeSettings.defaultCampusId = rawSettings.defaultCampusId;
      return `export const apartments = ${JSON.stringify(apartments)};\nexport const settings = ${JSON.stringify(safeSettings)};`;
    },
  };
}

export default defineConfig({
  plugins: [react(), privateData()],
  base: process.env.VITE_BASE_PATH || './',
  build: {
    chunkSizeWarningLimit: 850,
    rollupOptions: {
      output: {
        manualChunks: {
          maplibre: ['maplibre-gl'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
});
