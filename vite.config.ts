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
      const read = (name: string, fallback: string) => {
        const file = new URL(name, PRIVATE_DIR);
        if (!include || !existsSync(file)) return fallback;
        this.addWatchFile(file.pathname);
        return JSON.stringify(JSON.parse(readFileSync(file, 'utf8')));
      };
      return `export const apartments = ${read('apartments.json', '[]')};\nexport const settings = ${read('settings.json', '{}')};`;
    },
  };
}

export default defineConfig({
  plugins: [react(), privateData()],
  base: process.env.VITE_BASE_PATH || './',
});
