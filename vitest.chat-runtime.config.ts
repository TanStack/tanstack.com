import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { alias: { '~': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['harness-tests/pending-runtime/**/*.test.ts'],
    environment: 'node',
    // Each worker gets its own copy of the database.
    globalSetup: ['harness-tests/postgres/worker-databases.ts'],
    setupFiles: ['harness-tests/postgres/use-worker-database.ts'],
    maxWorkers: 4,
  },
})
