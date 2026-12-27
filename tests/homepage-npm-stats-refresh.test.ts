import assert from 'node:assert/strict'
import test from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { runWithHostRuntimeEnv } from '../src/server/runtime/host.server'
import {
  getCachedLibraryNpmStatsSummary,
  getHomepageNpmStatsSummary,
  refreshHomepageNpmStatsSummary,
  resetHomepageNpmStatsForTest,
  type HomepageNpmStatsSummary,
} from '../src/utils/homepage-npm-stats.server'
import { addUtcDays } from '../src/utils/npm-download-ranges'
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
          // Storing download chunks here would hide what the refresh keeps.
          if (request.url !== EDGE_URL) return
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
    async put(...args: Parameters<typeof mock.bucket.put>) {
      return args[0] === KEY ? mock.bucket.put(...args) : null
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

test('a refresh sums batches without keeping every daily series in memory', async (t) => {
  setFlagsFromString('--expose_gc')
  const gc: () => void = runInNewContext('gc')
  const packageCount = 200
  let heapBefore = 0
  let heapGrowth = 0
  let downloadRequests = 0
  const originalFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  // Cache misses log a missing DATABASE_URL here.
  t.mock.method(console, 'error', () => {})

  await withStores(t, {}, async () => {
    // t.mock.method would keep every response, and with it the memory.
    globalThis.fetch = async (input) => {
      assert.ok(typeof input === 'string')
      if (input.includes('/-/org/')) {
        return Response.json(
          Object.fromEntries(
            Array.from({ length: packageCount }, (_, index) => [
              `@tanstack/memory-test-${index}`,
              'write',
            ]),
          ),
        )
      }

      downloadRequests += 1
      if (downloadRequests % 200 === 0) {
        gc()
        heapGrowth = Math.max(
          heapGrowth,
          process.memoryUsage().heapUsed - heapBefore,
        )
      }

      const [, from, to] = input.match(/range\/([^:]+):([^/]+)\//) ?? []
      const downloads: Array<{ day: string; downloads: number }> = []
      for (let day = from; day <= to; day = addUtcDays(day, 1)) {
        downloads.push({ day, downloads: 1 })
      }
      return Response.json({ downloads })
    }

    gc()
    heapBefore = process.memoryUsage().heapUsed
    const summary = await refreshHomepageNpmStatsSummary()

    // The range is January 10, 2015 through December 23, 2026.
    assert.equal(summary.totalDownloads, summary.totalPackageCount * 4366)
    assert.equal(summary.weeklyDownloads, summary.weeklyPackageCount * 7)
    t.diagnostic(`heap grew by ${heapGrowth >> 20} MB`)
    assert.ok(
      heapGrowth < 40 * 1024 * 1024,
      `heap grew by ${Math.round(heapGrowth / 1024 / 1024)} MB`,
    )
  })
})
