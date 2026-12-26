import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)

// Runs the real server functions, npm client and R2 storage against a fake
// npm, a fake bucket and in-memory database rows.
const fixtures: Record<string, string> = {
  '@tanstack/react-start': `
    export function createServerFn() {
      const fn = { validator: () => fn, handler: (handler) => handler }
      return fn
    }`,
  '~/db/client': `
    export const isDatabaseConfigured = async () => true
    export const retainDatabaseContext = (work) => work`,
  './intent-db.server': `
    const date = new Date(0)
    const none = async () => []
    export const getAllVerifiedPackages = async () =>
      database.packages.map((name) => ({ name, firstSeenAt: date, lastSyncedAt: date }))
    export const searchPackagesByName = async (query) =>
      (await getAllVerifiedPackages()).filter((pkg) => pkg.name.includes(query))
    export const getLatestIntentVersionSkillSummaries = none
    export const getPackageVersions = async () => database.versions
    export const getSkillSummariesForVersions = async (ids, name) => {
      database.skillQueries++
      return database.skills.filter(
        (skill) => ids.includes(skill.packageVersionId) && (!name || skill.name === name),
      )
    }
    export const getSkillsForVersion = () => { throw new Error('loads markdown') }
    export const getSkillFingerprintsForVersion = getSkillsForVersion
    export const getPackageByName = none
    export const getIntentRegistryStats = none
    export const searchSkills = none
    export const touchPackageSyncTime = none
    export const upsertIntentPackage = none
    export const getKnownVersions = none
    export const enqueuePackageVersion = none
    export const markVersionSynced = none
    export const markVersionFailed = none
    export const replaceSkillsForVersion = none`,
}

const bundle = build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      export * from './src/utils/intent.functions'
      export { runWithHostRuntimeEnv, runWithHostRuntimeContext } from './src/server/runtime/host.server'`,
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'iife',
  globalName: 'intent',
  plugins: [
    {
      name: 'fixtures',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          path in fixtures ? { path, namespace: 'fixture' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({
          contents: fixtures[path],
        }))
      },
    },
  ],
})

const listed = { '@a/popular': 900, 'b-listed': 50, '@c/listed': 10 }
const unlisted = '@tanstack/react-router'

const database = {
  packages: ['b-listed', unlisted, '@c/listed', '@a/popular'],
  versions: [
    { id: 4, version: '1.3.0', publishedAt: null },
    { id: 3, version: '1.2.0', publishedAt: null },
    { id: 2, version: '1.1.0', publishedAt: null },
    { id: 1, version: '1.0.0', publishedAt: null },
  ],
  skills: [
    skill(1, 1, 'setup', 'a', 10),
    skill(2, 1, 'query', 'b', 5),
    skill(3, 2, 'setup', 'c', 12),
    skill(4, 4, 'setup', 'c', 12),
  ],
  skillQueries: 0,
}

function skill(
  id: number,
  packageVersionId: number,
  name: string,
  contentHash: string,
  lineCount: number,
) {
  return { id, packageVersionId, name, contentHash, lineCount }
}

type Metadata = Record<string, string>
let stored:
  | { text: string; uploaded: Date; customMetadata?: Metadata }
  | undefined
let lookups: Array<string> = []
let searchStatus = 200
let now = Date.now()
let lookup: (signal?: AbortSignal | null) => Promise<Response>

const storedCounts = () => JSON.parse(stored?.text ?? '{}')

const bucket = {
  get: async () => stored && { ...stored, text: async () => stored?.text },
  put: async (
    _key: string,
    text: string,
    options: { customMetadata?: Metadata },
  ) => {
    stored = {
      text,
      uploaded: new Date(now),
      customMetadata: options.customMetadata,
    }
    return {}
  },
  list: async () => ({ objects: [], truncated: false }),
  delete: async () => {},
}

async function fakeFetch(input: string | URL | Request, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.hostname === 'registry.npmjs.org') {
    const objects = Object.entries(listed)
      // Text search returns no download counts here: only the full list may
      // be used for counts.
      .map(([name, monthly]) => ({
        package: { name, description: '', links: {} },
        score: { final: 1 },
        ...(url.search.includes('text=keywords') && {
          downloads: { monthly, weekly: 1 },
        }),
      }))
    return Response.json(
      { objects, total: objects.length, time: '' },
      { status: searchStatus },
    )
  }
  lookups.push(decodeURIComponent(url.pathname.split('/last-month/')[1]))
  return lookup(init?.signal)
}

beforeEach(() => {
  stored = undefined
  lookups = []
  searchStatus = 200
  database.skillQueries = 0
  lookup = async () => Response.json({ downloads: 500, package: unlisted })
})

// Each call is a new isolate: module state and memory caches start empty.
async function newIsolate() {
  const result = await bundle
  const tasks: Array<Promise<unknown>> = []
  const api = runInNewContext(`${result.outputFiles[0].text}\nintent`, {
    require,
    process,
    database,
    fetch: fakeFetch,
    Date: class extends Date {
      static now() {
        return now
      }
    },
    console: { ...console, warn() {} },
    AbortController,
    AbortSignal: { timeout: () => AbortSignal.timeout(20) },
    Headers,
    Request,
    Response,
    URL,
    setTimeout,
    clearTimeout,
    performance,
    Buffer,
  })
  return {
    api,
    settle: () => Promise.all(tasks),
    async directory(data: { search?: string } = {}) {
      const page = await api.runWithHostRuntimeEnv(
        { NPM_DOWNLOAD_CACHE: bucket },
        () =>
          api.runWithHostRuntimeContext(
            { waitUntil: (task: Promise<unknown>) => tasks.push(task) },
            () => api.getIntentDirectory({ data }),
          ),
      )
      const counts: Array<[string, number]> = page.packages.map(
        (pkg: { name: string; monthlyDownloads: number }) => [
          pkg.name,
          pkg.monthlyDownloads,
        ],
      )
      return Array.from(counts, ([name, count]) => `${name}=${count}`)
    },
  }
}

const complete = [
  '@a/popular=900',
  `${unlisted}=500`,
  'b-listed=50',
  '@c/listed=10',
]

test('the page does not wait for npm lookups, and other isolates get their result', async () => {
  let answer: (response: Response) => void = () => {}
  lookup = () => new Promise((resolve) => (answer = resolve))

  const first = await newIsolate()
  assert.deepEqual(await first.directory(), [
    '@a/popular=900',
    'b-listed=50',
    '@c/listed=10',
    `${unlisted}=0`,
  ])
  while (lookups.length === 0) await new Promise((r) => setTimeout(r, 1))
  assert.deepEqual(lookups, [unlisted], 'only packages search does not list')
  answer(Response.json({ downloads: 500, package: unlisted }))
  await first.settle()

  now += 61_000
  assert.deepEqual(await first.directory(), complete)

  const second = await newIsolate()
  assert.deepEqual(await second.directory(), complete)
  await second.settle()
  assert.equal(lookups.length, 1, 'fresh stored counts are not looked up again')
})

test('a text search uses the counts of the full package list', async () => {
  const isolate = await newIsolate()
  assert.deepEqual(await isolate.directory({ search: 'listed' }), [
    'b-listed=50',
    '@c/listed=10',
  ])
  await isolate.settle()
})

test('a rate-limited lookup keeps the last good count and is never stored as 0', async () => {
  lookup = async () => new Response('{}', { status: 429 })
  const unknown = await newIsolate()
  await unknown.directory()
  await unknown.settle()
  assert.equal(lookups.length, 1)
  assert.deepEqual(storedCounts(), listed)

  const lastGood = JSON.stringify({ [unlisted]: 500 })
  stored = { text: lastGood, uploaded: new Date(0) }
  const known = await newIsolate()
  assert.deepEqual(await known.directory(), complete)
  await known.settle()
  assert.equal(lookups.length, 2)
  assert.equal(storedCounts()[unlisted], 500)

  stored = undefined
  lookup = async () => {
    // Another isolate succeeds while this lookup is rate limited
    stored = { text: lastGood, uploaded: new Date(now) }
    return new Response('{}', { status: 429 })
  }
  const concurrent = await newIsolate()
  await concurrent.directory()
  await concurrent.settle()
  assert.deepEqual(storedCounts(), { ...listed, [unlisted]: 500 })
})

test('a response body that stalls does not lose the other counts', async () => {
  lookup = async (signal) =>
    new Response(
      new ReadableStream({
        start(controller) {
          signal?.addEventListener('abort', () =>
            controller.error(signal.reason),
          )
        },
      }),
    )
  const isolate = await newIsolate()
  await isolate.directory()
  const settled = await Promise.race([
    isolate.settle().then(() => true),
    new Promise((resolve) => setTimeout(resolve, 2_000, false).unref()),
  ])
  assert.equal(settled, true, 'the refresh is stuck on the body')
  assert.deepEqual(storedCounts(), listed)
})

test('storing a new package does not postpone the refresh of the others', async (t) => {
  const { packages } = database
  t.after(() => (database.packages = packages))
  // The shape the first deploy wrote: no lookup time, so it is looked up once
  stored = { text: JSON.stringify({ [unlisted]: 1 }), uploaded: new Date(now) }
  const isolate = await newIsolate()
  const refresh = async () => {
    await isolate.directory()
    await isolate.settle()
    return lookups.splice(0)
  }
  assert.deepEqual(await refresh(), [unlisted])
  assert.equal(storedCounts()[unlisted], 500)

  now += 50 * 60_000
  database.packages = [...packages, '@new/package']
  assert.deepEqual(await refresh(), ['@new/package'])

  now += 11 * 60_000
  assert.deepEqual((await refresh()).sort(), ['@new/package', unlisted])
})

test('a stale refresh where every lookup fails is retried, not postponed', async () => {
  stored = { text: JSON.stringify({ [unlisted]: 1 }), uploaded: new Date(0) }
  lookup = async () => new Response('{}', { status: 429 })
  const isolate = await newIsolate()
  await isolate.directory()
  await isolate.settle()

  now += 6 * 60_000
  lookup = async () => Response.json({ downloads: 500, package: unlisted })
  await isolate.directory()
  await isolate.settle()
  assert.equal(storedCounts()[unlisted], 500)
})

test('a package new in npm search is stored without waiting an hour', async () => {
  stored = {
    text: JSON.stringify({ [unlisted]: 500 }),
    uploaded: new Date(now),
    customMetadata: { lookedUpAt: String(now) },
  }
  const isolate = await newIsolate()
  await isolate.directory()
  await isolate.settle()
  assert.deepEqual(lookups, [])
  assert.deepEqual(storedCounts(), { ...listed, [unlisted]: 500 })
})

test('packages that keep timing out do not block the ones after them', async (t) => {
  const { packages } = database
  t.after(() => (database.packages = packages))
  database.packages = Array.from({ length: 17 }, (_, i) => `@slow/${i}`)
  lookup = async () => {
    now += 10_000
    return new Response('{}', { status: 504 })
  }

  const isolate = await newIsolate()
  for (let refresh = 0; refresh < 200; refresh++) {
    now += 5 * 60_000
    await isolate.directory()
    await isolate.settle()
  }
  assert.equal(new Set(lookups).size, 17)
})

test('all counts come from storage while npm search is down', async () => {
  const healthy = await newIsolate()
  await healthy.directory()
  await healthy.settle()

  searchStatus = 503
  const down = await newIsolate()
  assert.deepEqual(await down.directory(), complete)
  await down.settle()
  assert.equal(lookups.length, 1, 'an outage does not look up every package')
})

test('skill history and changelog use one query and keep versions without skills', async () => {
  const { api } = await newIsolate()
  const data = { packageName: 'pkg', skillName: 'setup' }

  const history = await api.getIntentSingleSkillHistory({ data })
  assert.equal(database.skillQueries, 1)
  assert.deepEqual(
    Array.from(
      history,
      (entry: { version: string; status: string; lineCountDelta: number }) =>
        `${entry.version} ${entry.status} ${entry.lineCountDelta}`,
    ),
    [
      '1.3.0 added 12',
      '1.2.0 removed -12',
      '1.1.0 modified 2',
      '1.0.0 added 10',
    ],
  )

  const changelog = await api.getIntentPackageChangelog({ data })
  assert.equal(database.skillQueries, 2)
  assert.deepEqual(
    Array.from(
      changelog,
      (entry: {
        version: string
        total: number
        diff: Record<string, Array<unknown>>
      }) =>
        `${entry.version} ${entry.total} +${entry.diff.added.length} -${entry.diff.removed.length} ~${entry.diff.modified.length}`,
    ),
    [
      '1.3.0 1 +1 -0 ~0',
      '1.2.0 0 +0 -1 ~0',
      '1.1.0 1 +0 -1 ~1',
      '1.0.0 2 +2 -0 ~0',
    ],
  )
})
