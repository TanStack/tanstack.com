import assert from 'node:assert/strict'
import {
  createServer,
  request as httpRequest,
  type ServerResponse,
} from 'node:http'
import { after, afterEach, before, test } from 'node:test'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'

// The worker's clock starts here and runs 4 times too fast, so the 10 s npm
// timeout takes 2.5 s and the 2 s page wait 0.5 s.
const NOW = Date.UTC(2026, 5, 15, 12)
const SPEED = 4
const MINUTE_MS = 60_000
const YEAR_START = '2026-01-01'
const TODAY = '2026-06-15'
const YESTERDAY = '2026-06-14'

type View = {
  ms: number
  packages: Array<{
    name: string
    incomplete: boolean
    days: number
    last?: string
  }>
}
type Answer = (response: ServerResponse, url: string) => void

function daily(from: string, to: string) {
  const downloads = []
  for (let time = Date.parse(from); time <= Date.parse(to); time += 864e5) {
    downloads.push({
      day: new Date(time).toISOString().slice(0, 10),
      downloads: 5,
    })
  }
  return downloads
}

const healthy: Answer = (response, url) => {
  const [, from, to] = url.match(/range\/(.{10}):(.{10})\//) ?? []
  assert.ok(from && to)
  response.end(JSON.stringify({ downloads: daily(from, to) }))
}
const unavailable: Answer = (response) => response.writeHead(503).end()
const hanging: Answer = () => {}

let calls: Array<string> = []
let answer = healthy
const npm = createServer((request, response) => {
  calls.push(request.url ?? '')
  answer(response, request.url ?? '')
})
let runtime: Miniflare
let url: URL

// Runs the real loader in workerd, so timeouts, waitUntil, promises shared
// between requests and R2 are native.
before(async () => {
  const bundle = await build({
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    external: ['node:*', 'cloudflare:*'],
    logLevel: 'error',
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { runWithHostRuntimeContext, runWithHostRuntimeEnv } from './src/server/runtime/host.server';
        import { fetchNpmDownloadsBulk } from './src/utils/stats.server';
        const RealDate = Date, realFetch = fetch, realSetTimeout = setTimeout;
        const realTimeout = AbortSignal.timeout.bind(AbortSignal);
        const speed = ${SPEED};
        let start, offset = 0;
        const now = () => ${NOW} + (RealDate.now() - (start ??= RealDate.now())) * speed + offset;
        globalThis.Date = class extends RealDate {
          constructor(...args) { args.length ? super(...args) : super(now()) }
          static now() { return now() }
        };
        globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms / speed, ...args);
        let cutOff = false;
        AbortSignal.timeout = (ms) => cutOff ? new AbortController().signal : realTimeout(ms / speed);
        console.error = console.warn = () => {};
        export default {
          async fetch(request, env, context) {
            const { advance, ...data } = await request.json();
            cutOff = data.cutOff;
            if (advance) { offset += advance; return new Response('ok') }
            globalThis.fetch = (url, init) => realFetch(String(url).replace('https://api.npmjs.org', env.NPM_URL), init);
            const started = Date.now();
            const [group] = await runWithHostRuntimeEnv(env, () =>
              runWithHostRuntimeContext(context, () => fetchNpmDownloadsBulk({ data })));
            return Response.json({
              ms: Date.now() - started,
              packages: group.packages.map(({ name, incomplete, downloads }) =>
                ({ name, incomplete, days: downloads.length, last: downloads.at(-1)?.day })),
            });
          }
        };
      `,
    },
    plugins: [
      {
        name: 'fixtures',
        setup(builder) {
          const fixtures: Record<string, string> = {
            '~/db/client':
              'export function retainDatabaseContext(task) { return task }',
            './stats-db.server': `
              const none = async () => new Map();
              export const getBatchNpmDownloadChunks = none;
              export const getLatestNpmDownloadChunksBeforeRangeEnd = none;`,
            './homepage-npm-stats.server': 'export {}',
            './stats.functions':
              'export const fetchGitHubOwnerStats = 0, fetchGitHubRepoStats = 0',
            '@tanstack/react-start/server':
              'export function setResponseHeaders() {}',
            './request-timing.server':
              'export function timeRequestWork(name, work) { return work() }',
            '~/libraries': 'export const libraries = []',
          }
          builder.onResolve({ filter: /.*/ }, ({ path }) =>
            path in fixtures ? { path, namespace: 'fixture' } : undefined,
          )
          builder.onLoad(
            { filter: /.*/, namespace: 'fixture' },
            ({ path }) => ({ contents: fixtures[path] }),
          )
        },
      },
    ],
  })
  await new Promise<void>((resolve) => npm.listen(0, '127.0.0.1', resolve))
  const address = npm.address()
  assert.ok(address && typeof address !== 'string')
  runtime = new Miniflare({
    workers: [
      {
        config: {
          name: 'npm-stats-test',
          compatibilityDate: '2026-06-19',
          compatibilityFlags: ['nodejs_compat'],
          manifest: {
            mainModule: 'index.js',
            modules: {
              'index.js': { type: 'esm', contents: bundle.outputFiles[0].text },
            },
          },
          env: {
            NPM_DOWNLOAD_CACHE: { type: 'r2' },
            NPM_URL: {
              type: 'text',
              value: `http://127.0.0.1:${address.port}`,
            },
          },
        },
      },
    ],
  })
  url = await runtime.ready
})

after(async () => {
  npm.closeAllConnections()
  npm.close()
  await runtime.dispose()
})

afterEach(() => {
  calls = []
  answer = healthy
})

const names = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${prefix}-${index}`)

function send(body: unknown) {
  return runtime.dispatchFetch('https://test/', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

const request = (packages: Array<string>, startDate = YEAR_START) => ({
  packageGroups: [{ packages: packages.map((name) => ({ name })) }],
  startDate,
  endDate: TODAY,
})

async function view(packages: Array<string>, startDate?: string) {
  const response = await send(request(packages, startDate))
  assert.equal(response.status, 200)
  const result: View = JSON.parse(await response.text())
  return result
}

const lastDays = (result: View) => [
  ...new Set(result.packages.map((pkg) => pkg.last)),
]

function takeCalls() {
  const count = calls.length
  calls = []
  return count
}

const key = (name: string, to: string) =>
  `npm-downloads/v1/daily/${name}/${YEAR_START}/${to}.json`

async function cacheYesterday(packages: Array<string>, to = YESTERDAY) {
  const bucket = await runtime.getR2Bucket('NPM_DOWNLOAD_CACHE')
  for (const name of packages) {
    await bucket.put(
      key(name, to),
      JSON.stringify({ dailyData: daily(YEAR_START, to) }),
    )
  }
}

async function isStored(name: string) {
  const bucket = await runtime.getR2Bucket('NPM_DOWNLOAD_CACHE')
  return Boolean(await bucket.head(key(name, TODAY)))
}

const limit = { timeout: 30_000 }

test('20 visitors at once share one npm call per package', limit, async () => {
  answer = (response, url) => setTimeout(() => healthy(response, url), 20)
  const views = await Promise.all(
    Array.from({ length: 20 }, () => view(names('shared', 8))),
  )
  assert.equal(takeCalls(), 8)
  for (const result of views) assert.deepEqual(lastDays(result), [TODAY])
})

test(
  'a visitor who leaves does not break the call others share',
  limit,
  async () => {
    answer = (response, url) => setTimeout(() => healthy(response, url), 300)
    const leaving = httpRequest(url, { method: 'POST' })
    leaving.on('error', () => {})
    leaving.end(JSON.stringify(request(['leaver'])))
    while (!calls.length) await new Promise((resolve) => setTimeout(resolve, 5))
    const staying = view(['leaver'])
    await new Promise((resolve) => setTimeout(resolve, 50))
    leaving.abort()
    assert.deepEqual(lastDays(await staying), [TODAY])
    assert.equal(takeCalls(), 1)
  },
)

// Stands in for Workers cancelling the request that owns the shared call.
test(
  'a shared call that never settles is given up and replaced',
  limit,
  async () => {
    answer = hanging
    void send({ ...request(['lost']), cutOff: true }).catch(() => {})
    while (!calls.length) await new Promise((resolve) => setTimeout(resolve, 5))
    const joined = await view(['lost'])
    assert.equal(joined.packages[0]?.incomplete, true)
    assert.equal(takeCalls(), 1)

    answer = healthy
    assert.deepEqual(lastDays(await view(['lost'])), [TODAY])
    assert.equal(takeCalls(), 1)
  },
)

test(
  'cached data is served without new calls for a minute after a failure',
  limit,
  async () => {
    const packages = names('outage', 8)
    await cacheYesterday(packages)
    answer = unavailable
    assert.deepEqual(lastDays(await view(packages)), [YESTERDAY])
    assert.equal(takeCalls(), 8)

    const cached = await view(packages)
    assert.deepEqual(lastDays(cached), [YESTERDAY])
    assert.ok(cached.packages.every((pkg) => !pkg.incomplete))
    assert.equal(takeCalls(), 0)

    answer = healthy
    await send({ advance: MINUTE_MS })
    assert.deepEqual(lastDays(await view(packages)), [TODAY])
    assert.equal(takeCalls(), 8)
  },
)

test('hanging npm does not hold up cached data', limit, async () => {
  const stalledBody: Answer = (response) => response.write('{"downloads":[')
  for (const [prefix, stall] of [
    ['hang', hanging],
    ['stall', stalledBody],
  ] as const) {
    const packages = names(prefix, 8)
    await cacheYesterday(packages)
    answer = stall
    const first = await view(packages)
    assert.deepEqual(lastDays(first), [YESTERDAY])
    assert.ok(first.ms < 9_000, `waited ${first.ms}ms`)

    const second = await view(packages)
    assert.deepEqual(lastDays(second), [YESTERDAY])
    assert.ok(second.ms < 1_900, `waited ${second.ms}ms`)
  }
})

test(
  'hanging npm with nothing cached ends, is marked and stores nothing',
  limit,
  async () => {
    answer = hanging
    const result = await view(names('cold', 32), '2020-01-01')
    assert.ok(result.packages.every((pkg) => pkg.incomplete && !pkg.days))
    assert.ok(result.ms < 40_000, `waited ${result.ms}ms`)
    assert.equal(await isStored('cold-0'), false)

    answer = healthy
    const retry = await view(['cold-0'])
    assert.deepEqual(lastDays(retry), [TODAY])
    assert.equal(retry.packages[0]?.incomplete, false)
  },
)

test(
  'slow npm serves cached data and finishes the refresh afterwards',
  limit,
  async () => {
    await cacheYesterday(['slow'])
    answer = (response, url) => setTimeout(() => healthy(response, url), 1_000)
    assert.deepEqual(lastDays(await view(['slow'])), [YESTERDAY])
    while (!(await isStored('slow'))) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.deepEqual(lastDays(await view(['slow'])), [TODAY])
    assert.equal(takeCalls(), 1)
  },
)

test('slow npm is waited for when the cached data is old', limit, async () => {
  await cacheYesterday(['old'], '2026-03-01')
  answer = (response, url) => setTimeout(() => healthy(response, url), 1_000)
  assert.deepEqual(lastDays(await view(['old'])), [TODAY])
})

test('one failing package does not affect the others', limit, async () => {
  const packages = names('mixed', 32)
  answer = (response, url) =>
    (url.endsWith('/mixed-3') ? unavailable : healthy)(response, url)
  const { packages: results } = await view(packages)
  for (const pkg of results) {
    assert.equal(pkg.incomplete, pkg.name === 'mixed-3')
    assert.equal(pkg.last, pkg.name === 'mixed-3' ? undefined : TODAY)
  }
  assert.equal(takeCalls(), 32)

  await view(packages)
  assert.equal(takeCalls(), 1)
})

// Last, because the pause covers every package.
test(
  'a rate limit pauses every call for as long as npm asks',
  limit,
  async () => {
    await cacheYesterday(['limited', 'other'])
    answer = (response) =>
      response.writeHead(429, { 'retry-after': '120' }).end()
    assert.deepEqual(lastDays(await view(['limited'])), [YESTERDAY])
    assert.equal(takeCalls(), 1)

    answer = healthy
    await send({ advance: MINUTE_MS })
    assert.deepEqual(lastDays(await view(['limited', 'other'])), [YESTERDAY])
    assert.equal(takeCalls(), 0)

    await send({ advance: 2 * MINUTE_MS })
    assert.deepEqual(lastDays(await view(['limited', 'other'])), [TODAY])
  },
)
