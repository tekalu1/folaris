import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

/**
 * Test setup: unit tests of the server, the shared rules and the screen's pure logic. Having this file also
 * stops Vitest from walking up and picking a config from a parent directory.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
      // The screen draws with the export's own layout code (`web/vite.config.ts` has the same two).
      '@video': fileURLToPath(new URL('./video', import.meta.url)),
    },
  },
  test: {
    include: ['server/**/*.test.ts', 'shared/**/*.test.ts', 'web/src/**/*.test.ts', 'scripts/**/*.test.ts'],
    setupFiles: ['web/src/i18n/index.ts'],
    environment: 'node',
    testTimeout: 30_000,
  },
})
