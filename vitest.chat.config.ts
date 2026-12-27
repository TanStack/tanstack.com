import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const testRoot = new URL('./harness-tests/core/', import.meta.url)
// A shared module cache ignores mocks for modules another file already loaded,
// so only files that replace or reset modules get a fresh one.
const needsOwnModules = readdirSync(testRoot, { recursive: true })
  .map(String)
  .filter((file) => /\.test\.[jt]s$/.test(file))
  .filter((file) =>
    /\bvi\.(mock|doMock|resetModules)\(/.test(
      readFileSync(new URL(file, testRoot), 'utf8'),
    ),
  )
  .map((file) => `harness-tests/core/${file}`)

export default defineConfig({
  resolve: { alias: { '~': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    maxWorkers: 4,
    // Some tests import whole routes, which passes 5 seconds on a busy machine.
    testTimeout: 20_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'shared',
          include: ['harness-tests/core/**/*.test.{ts,js}'],
          exclude: needsOwnModules,
          isolate: false,
        },
      },
      {
        extends: true,
        test: { name: 'isolated', include: needsOwnModules },
      },
    ],
  },
})
