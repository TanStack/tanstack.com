import assert from 'node:assert/strict'
import test, { beforeEach, type TestContext } from 'node:test'
import {
  runWithHostRuntimeContext,
  runWithHostRuntimeEnv,
} from '../src/server/runtime/host.server'
import {
  getCachedGitHubJsonContent,
  getCachedGitHubTextFile,
  markGitHubContentStale,
  resetGitHubContentCacheForTest,
} from '../src/utils/github-content-cache.server'
import { readForPage } from '../src/utils/github-page-reads.server'
import { createMockR2Bucket } from './github-cache-test-utils'

const repo = 'tanstack/router'
const gitRef = 'main'
const PAGE_WAIT_MS = 1500
const RETRY_MS = 30_000

type Origin = () => Promise<string | null>

const hang: Origin = () => new Promise(() => {})
const fail: Origin = async () => {
  throw new Error('GitHub is down')
}

beforeEach(resetGitHubContentCacheForTest)

function createSite() {
  const { bucket } = createMockR2Bucket()
  const tasks: Array<Promise<unknown>> = []
  let originCalls = 0

  const inEnv = <T>(work: () => Promise<T>) =>
    runWithHostRuntimeEnv({ GITHUB_CONTENT_CACHE: bucket }, work)
  const readFile = (origin: Origin, path = 'docs/guide.md') =>
    getCachedGitHubTextFile({
      repo,
      gitRef,
      path,
      origin: () => {
        originCalls++
        return origin()
      },
    })

  return {
    inEnv,
    readFile,
    tasks,
    push: () => inEnv(() => markGitHubContentStale({ repo, gitRef })),
    store: (value: string, path?: string) =>
      inEnv(() => readFile(async () => value, path)),
    async view<T>(work: () => Promise<T>) {
      const startedAt = performance.now()
      const callsBefore = originCalls
      const result = await inEnv(() =>
        runWithHostRuntimeContext(
          {
            waitUntil: (task: Promise<unknown>) => {
              tasks.push(task)
            },
          },
          work,
        ),
      )
      return {
        result,
        originCalls: originCalls - callsBefore,
        ms: performance.now() - startedAt,
      }
    },
  }
}

function assertWaitedOnce(ms: number) {
  assert.ok(ms > PAGE_WAIT_MS - 100 && ms < PAGE_WAIT_MS * 1.6, `${ms} ms`)
}

function assertDidNotWait(ms: number) {
  assert.ok(ms < PAGE_WAIT_MS / 3, `${ms} ms`)
}

const outdated = { value: 'old', isOutdated: true }

test('a page gets the stored copy when GitHub hangs, and the next views do not wait', async () => {
  const site = createSite()
  await site.store('old')
  await site.push()
  const view = (origin: Origin) =>
    site.view(() => readForPage(() => site.readFile(origin)))

  const together = await Promise.all(
    Array.from({ length: 8 }, () => view(hang)),
  )
  for (const { result, ms } of together) {
    assert.deepEqual(result, outdated)
    assertWaitedOnce(ms)
  }

  const next = await view(hang)
  assert.deepEqual(next.result, outdated)
  assert.equal(next.originCalls, 0)
  assertDidNotWait(next.ms)

  // A new push is not hidden by the earlier timeout.
  await site.push()
  assert.deepEqual((await view(async () => 'new')).result, {
    value: 'new',
    isOutdated: false,
  })
})

test('a slow refresh finishes in the background', async () => {
  const site = createSite()
  await site.store('old')
  await site.push()
  let answer: (value: string) => void = () => {}
  const slow = await site.view(() =>
    readForPage(() =>
      site.readFile(() => new Promise((resolve) => (answer = resolve))),
    ),
  )
  assert.deepEqual(slow.result, outdated)
  assert.equal(site.tasks.length, 1)

  answer('new')
  await Promise.all(site.tasks)
  const next = await site.view(() => readForPage(() => site.readFile(fail)))
  assert.deepEqual(next.result, { value: 'new', isOutdated: false })
  assert.equal(next.originCalls, 0)
})

test('a page that needs several files in series waits once', async () => {
  const site = createSite()
  const paths = ['docs/config.json', 'docs/a.md', 'docs/b.md']
  for (const path of paths) await site.store('old', path)
  await site.push()

  const viewAll = () =>
    site.view(async () => {
      for (const path of paths) {
        assert.deepEqual(
          await readForPage(() => site.readFile(hang, path)),
          outdated,
        )
      }
    })
  assertWaitedOnce((await viewAll()).ms)

  await new Promise((resolve) => setTimeout(resolve, 20))
  const second = await viewAll()
  assert.equal(second.originCalls, 0)
  assertDidNotWait(second.ms)
})

test('a failed refresh is retried after the pause', async (t: TestContext) => {
  const site = createSite()
  await site.store('old')
  await site.push()
  const view = (origin: Origin) =>
    site.view(() => readForPage(() => site.readFile(origin)))

  const first = await view(fail)
  assert.deepEqual(first.result, outdated)
  assert.equal(first.originCalls, 1)
  assertDidNotWait(first.ms)
  assert.equal((await view(fail)).originCalls, 0)

  const now = Date.now()
  t.mock.method(Date, 'now', () => now + RETRY_MS)
  assert.deepEqual((await view(async () => 'new')).result, {
    value: 'new',
    isOutdated: false,
  })
})

test('a refresh that was cancelled with its request does not block later views', async () => {
  const site = createSite()
  await site.store('old')
  await site.push()
  // Its promise never settles, as when a Worker cancels the request.
  void site.view(() => site.readFile(hang))
  await new Promise((resolve) => setTimeout(resolve, 20))

  const joined = await site.view(() => readForPage(() => site.readFile(fail)))
  assert.deepEqual(joined.result, outdated)
  assertWaitedOnce(joined.ms)
  const next = await site.view(() =>
    readForPage(() => site.readFile(async () => 'new')),
  )
  assert.deepEqual(next.result, { value: 'new', isOutdated: false })
})

test('reads that are not for a page, or cannot go on in the background, wait for GitHub', async () => {
  const slow: Origin = () =>
    new Promise((resolve) =>
      setTimeout(() => resolve('new'), PAGE_WAIT_MS + 200),
    )
  const site = createSite()
  await site.store('old')
  await site.push()
  assert.equal((await site.view(() => site.readFile(slow))).result, 'new')

  await site.push()
  assert.deepEqual(
    await site.inEnv(() => readForPage(() => site.readFile(slow))),
    {
      value: 'new',
      isOutdated: false,
    },
  )
})

test('an outdated copy is not used to refresh another entry', async () => {
  const site = createSite()
  const readDirectory = (origin: Origin) =>
    getCachedGitHubJsonContent({
      repo,
      gitRef,
      path: 'docs',
      isValue: (value): value is string => typeof value === 'string',
      origin: () => site.readFile(origin, 'tree'),
    })
  await site.inEnv(() => readDirectory(async () => 'old'))
  await site.push()

  let answer: (value: string) => void = () => {}
  const slow: Origin = () => new Promise((resolve) => (answer = resolve))
  const first = await site.view(() => readForPage(() => readDirectory(slow)))
  assert.deepEqual(first.result, outdated)
  answer('new')
  await Promise.all(site.tasks)
  assert.deepEqual(
    (await site.view(() => readForPage(() => readDirectory(fail)))).result,
    { value: 'new', isOutdated: false },
  )
})
