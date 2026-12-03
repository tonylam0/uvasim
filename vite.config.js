import { defineConfig } from 'vite';
import { inspectPlugin } from './inspection/server.mjs';

export default defineConfig({
  plugins: [inspectPlugin()],
  server: {
    watch: { ignored: ['**/inspection/**', '**/reports/**', '**/reference/**', '**/uva-source-data/**'] },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
  },
});
