import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: '.',
  resolve: {
    // Use the shared graph package's sources, so editing it needs no rebuild
    // while the dev server or the web tests run.
    alias: {
      '@agentflow/workflow-graph': fileURLToPath(new URL('../../packages/workflow-graph/src/index.ts', import.meta.url))
    }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000'
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  test: {
    // The design-system submodule (symlinked under public/) ships its own
    // Playwright specs; only this app's unit tests belong to Vitest.
    include: ['src/**/*.test.ts']
  }
});

