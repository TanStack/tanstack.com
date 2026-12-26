import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test, type TestContext } from 'node:test'
import { createMockR2Bucket } from './github-cache-test-utils'
import { runWithHostRuntimeEnv } from '../src/server/runtime/host.server'
import { measureBlobStorageOperations } from '../src/server/runtime/blob-storage-metrics.server'

// The queries are stubbed, so nothing connects. The URL only has to exist.
process.env.DATABASE_URL = 'postgres://stub:stub@127.0.0.1:1/stub'

// Setting response headers only works inside a TanStack Start request.
const stub = 'data:text/javascript,export function setResponseHeaders() {}'
register(
  `data:text/javascript,${encodeURIComponent(`
    export const resolve = (specifier, context, nextResolve) =>
      specifier === '@tanstack/react-start/server'
        ? { shortCircuit: true, url: ${JSON.stringify(stub)} }
        : nextResolve(specifier, context)
  `)}`,
)

const FIVE_MINUTES_MS = 5 * 60 * 1000
const NOON = Date.parse('2026-06-15T12:00:00.000Z')

function mockClock(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: NOON })
}

const row = {
  githubStarCount: 10,
  githubContributorCount: 2,
  githubDependentCount: null,
  githubForkCount: null,
  githubRepositoryCount: null,
  githubDeltaStarCount: null,
  githubDeltaContributorCount: null,
  githubDeltaDependentCount: null,
  githubDeltaForkCount: null,
  npmTotalDownloads: 100,
  npmRatePerDay: null,
  npmUpdatedAt: null,
  timeDeltaMs: null,
}

async function stubOssStatsQuery(t: TestContext, read: () => Promise<unknown>) {
  const { db } = await import('../src/db/client')
  const { getCachedOssStats } = await import('../src/utils/stats-db.server')
  const query = t.mock.method(db.query.ossStatsCache, 'findFirst', read)
  return { getCachedOssStats, queries: () => query.mock.callCount() }
}

// The storage binding is resolved once per process, so the tests share a bucket.
const { bucket, objects } = createMockR2Bucket()

function addChunk(packageName: string, dateTo = '2026-06-14') {
  const dailyData = []
  for (
    let time = Date.parse('2026-05-01T00:00:00.000Z');
    time <= Date.parse(`${dateTo}T00:00:00.000Z`);
    time += 24 * 60 * 60 * 1000
  ) {
    dailyData.push({
      day: new Date(time).toISOString().slice(0, 10),
      downloads: 1,
    })
  }
  objects.set(
    `npm-downloads/v1/daily/${packageName}/2026-05-01/${dateTo}.json`,
    { uploaded: new Date(), value: JSON.stringify({ dailyData }) },
  )
}

async function readDownloads(npmPackageNames: Array<string>) {
  const { fetchRecentDownloadStats } = await import('../src/utils/stats.server')
  return runWithHostRuntimeEnv({ NPM_DOWNLOAD_CACHE: bucket }, () =>
    fetchRecentDownloadStats({
      data: { library: { id: 'library', npmPackageNames } },
    }),
  )
}

// Counts R2 operations with the site's own recorder.
async function countLists(t: TestContext, work: () => Promise<unknown>) {
  const logs: Array<string> = []
  const log = t.mock.method(console, 'log', (line: string) => logs.push(line))
  const random = t.mock.method(Math, 'random', () => 0)
  await measureBlobStorageOperations('test', work)
  log.mock.restore()
  random.mock.restore()
  return logs
    .flatMap((line) => [...line.matchAll(/"list":(\d+)/g)])
    .reduce((total, match) => total + Number(match[1]), 0)
}

test('a stats row is read once, then again after 5 minutes', async (t) => {
  mockClock(t)
  const { getCachedOssStats, queries } = await stubOssStatsQuery(
    t,
    async () => row,
  )

  const first = await getCachedOssStats('library', 'expiry')
  assert.ok(first)
  first.github.starCount = 0
  const second = await getCachedOssStats('library', 'expiry')
  assert.equal(second?.github.starCount, 10)
  assert.equal(queries(), 1)

  t.mock.timers.tick(FIVE_MINUTES_MS - 1)
  await getCachedOssStats('library', 'expiry')
  assert.equal(queries(), 1)

  t.mock.timers.tick(1)
  await getCachedOssStats('library', 'expiry')
  assert.equal(queries(), 2)
})

test('a missing stats row and a failed read are not remembered', async (t) => {
  t.mock.method(console, 'error', () => {})
  const results = [
    async () => undefined,
    async () => Promise.reject(new Error('database down')),
    async () => row,
  ]
  const { getCachedOssStats, queries } = await stubOssStatsQuery(t, () => {
    const next = results.shift()
    assert.ok(next)
    return next()
  })

  assert.equal(await getCachedOssStats('library', 'retry'), null)
  assert.equal(await getCachedOssStats('library', 'retry'), null)
  assert.equal(
    (await getCachedOssStats('library', 'retry'))?.github.starCount,
    10,
  )
  assert.equal(queries(), 3)
})

test('ten landing reads list each package once', async (t) => {
  mockClock(t)
  addChunk('ten-a')
  addChunk('ten-b')

  const lists = await countLists(t, async () => {
    for (let index = 0; index < 10; index += 1) {
      const names = index % 2 ? ['ten-b', 'ten-a'] : ['ten-a', 'ten-b']
      const stats = await readDownloads(names)
      assert.equal(stats.weeklyDownloads, 14)
      stats.weeklyDownloads = 0
    }
  })
  assert.equal(lists, 2)

  t.mock.timers.tick(FIVE_MINUTES_MS)
  assert.equal(await countLists(t, () => readDownloads(['ten-a', 'ten-b'])), 2)
})

test('a partial download total is not remembered', async (t) => {
  mockClock(t)
  // The missing package is looked up in the database next.
  t.mock.method(console, 'error', () => {})
  addChunk('partial-a')

  const names = ['partial-a', 'partial-b']
  assert.equal((await readDownloads(names)).weeklyDownloads, 7)
  addChunk('partial-b')
  assert.equal((await readDownloads(names)).weeklyDownloads, 14)
})

test('a new day misses the remembered download total', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2026-06-15T23:59:00.000Z'),
  })
  addChunk('day', '2026-06-15')
  await readDownloads(['day'])

  t.mock.timers.tick(60 * 1000)
  assert.equal(await countLists(t, () => readDownloads(['day'])), 1)
})

test('remembered download totals are capped at 100 entries', async (t) => {
  mockClock(t)
  for (let index = 0; index <= 100; index += 1) {
    addChunk(`cap-${index}`)
    await readDownloads([`cap-${index}`])
  }

  assert.equal(await countLists(t, () => readDownloads(['cap-1'])), 0)
  assert.equal(await countLists(t, () => readDownloads(['cap-0'])), 1)
})
