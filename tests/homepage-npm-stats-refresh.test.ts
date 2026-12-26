import assert from 'node:assert/strict'
import test from 'node:test'
import { runWithHostRuntimeEnv } from '../src/server/runtime/host.server'
import {
  getCachedLibraryNpmStatsSummary,
  getHomepageNpmStatsSummary,
  resetHomepageNpmStatsForTest,
  type HomepageNpmStatsSummary,
} from '../src/utils/homepage-npm-stats.server'
import { createMockR2Bucket } from './github-cache-test-utils'

const KEY = 'homepage-npm-stats/v1/tanstack.json'
const EDGE_URL = `https://blob-storage-cache.tanstack.internal/npmDownloadCache/${encodeURIComponent(KEY)}`
const HOUR = 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 24)

function createSummary(updatedAt: number): HomepageNpmStatsSummary {
  return {
    expiresAt: updatedAt + 12 * HOUR,
    librarySummaries: [
      { libraryId: 'query', packageCount: 1, totalDownloads: 1, updatedAt },
    ],
    totalDownloads: 1,
    totalEndDate: '2026-12-23',
    totalPackageCount: 1,
    totalStartDate: '2020-01-01',
    updatedAt,
    weeklyDownloads: 1,
    weeklyEndDate: '2026-12-23',
    weeklyPackageCount: 1,
    weeklyRatePerDay: 1,
    weeklyStartDate: '2026-12-17',
  }
}

const expired = createSummary(NOW - 48 * HOUR)
const fresh = createSummary(NOW - HOUR)

async function withStores(
  t: test.TestContext,
  {
    edge,
    r2,
    failReads = false,
  }: {
    edge?: HomepageNpmStatsSummary
    r2?: HomepageNpmStatsSummary
    failReads?: boolean
  },
  run: (stores: {
    counts: { r2Reads: number; edgeWrites: number }
    readEdgeUpdatedAt: () => Promise<unknown>
  }) => Promise<void>,
) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW })
  const previousCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  const previousRuntime = Object.getOwnPropertyDescriptor(
    globalThis,
    'WebSocketPair',
  )
  const counts = { r2Reads: 0, edgeWrites: 0 }
  const entries = new Map<string, Response>()
  if (edge) {
    entries.set(
      EDGE_URL,
      new Response(JSON.stringify(edge), {
        headers: { 'x-blob-storage-metadata': '{}' },
      }),
    )
  }
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      default: {
        async match(request: Request) {
          return entries.get(request.url)?.clone()
        },
        async put(request: Request, response: Response) {
          counts.edgeWrites += 1
          entries.set(request.url, response.clone())
        },
        async delete(request: Request) {
          return entries.delete(request.url)
        },
      },
    },
  })
  Object.defineProperty(globalThis, 'WebSocketPair', {
    configurable: true,
    value: undefined,
  })
  const mock = createMockR2Bucket()
  if (r2) await mock.bucket.put(KEY, JSON.stringify(r2))
  const bucket = {
    ...mock.bucket,
    async get(key: string) {
      counts.r2Reads += 1
      if (failReads) throw new Error('R2 unavailable')
      return mock.bucket.get(key)
    },
  }
  resetHomepageNpmStatsForTest()
  try {
    await runWithHostRuntimeEnv({ NPM_DOWNLOAD_CACHE: bucket }, () =>
      run({
        counts,
        readEdgeUpdatedAt: async () =>
          (await entries.get(EDGE_URL)?.clone().json())?.updatedAt,
      }),
    )
  } finally {
    if (previousCaches)
      Object.defineProperty(globalThis, 'caches', previousCaches)
    else Reflect.deleteProperty(globalThis, 'caches')
    if (previousRuntime)
      Object.defineProperty(globalThis, 'WebSocketPair', previousRuntime)
    else Reflect.deleteProperty(globalThis, 'WebSocketPair')
    resetHomepageNpmStatsForTest()
  }
}

test('an expired edge copy is replaced by a newer R2 summary', async (t) => {
  await withStores(t, { edge: expired, r2: fresh }, async (stores) => {
    assert.deepEqual(await getHomepageNpmStatsSummary(), fresh)
    assert.deepEqual(
      await getCachedLibraryNpmStatsSummary('query'),
      fresh.librarySummaries[0],
    )
    assert.equal(await stores.readEdgeUpdatedAt(), fresh.updatedAt)
    assert.deepEqual(stores.counts, { r2Reads: 1, edgeWrites: 1 })
  })
})

test('an old R2 summary keeps the stale copy and is rechecked after 5 minutes', async (t) => {
  await withStores(t, { edge: expired, r2: expired }, async ({ counts }) => {
    assert.deepEqual(await getHomepageNpmStatsSummary(), expired)
    assert.deepEqual(await getHomepageNpmStatsSummary(), expired)
    assert.deepEqual(counts, { r2Reads: 1, edgeWrites: 0 })
    t.mock.timers.tick(5 * 60 * 1000)
    assert.deepEqual(await getHomepageNpmStatsSummary(), expired)
    assert.deepEqual(counts, { r2Reads: 2, edgeWrites: 0 })
  })
})

test('an R2 failure or missing object returns the stale copy', async (t) => {
  for (const failReads of [true, false]) {
    await t.test(`failReads: ${failReads}`, async (t) => {
      await withStores(t, { edge: expired, failReads }, async ({ counts }) => {
        assert.deepEqual(await getHomepageNpmStatsSummary(), expired)
        assert.deepEqual(await getHomepageNpmStatsSummary(), expired)
        assert.deepEqual(counts, { r2Reads: 1, edgeWrites: 0 })
      })
    })
  }
})

test('a fresh edge copy does not read R2', async (t) => {
  await withStores(t, { edge: fresh, r2: fresh }, async ({ counts }) => {
    assert.deepEqual(await getHomepageNpmStatsSummary(), fresh)
    assert.deepEqual(counts, { r2Reads: 0, edgeWrites: 0 })
  })
})
