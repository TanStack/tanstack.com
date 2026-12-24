import assert from 'node:assert/strict'
import test from 'node:test'
import { runWithHostRuntimeEnv } from '../src/server/runtime/host.server'
import {
  getCachedDocsArtifact,
  getCachedGitHubTextFile,
  markGitHubContentStale,
  resetGitHubContentCacheForTest,
} from '../src/utils/github-content-cache.server'
import { createMockR2Bucket } from './github-cache-test-utils'

const repo = 'tanstack/router'
const gitRef = 'main'
const MINUTE = 60_000

test('a refreshed shared copy lasts an hour, and an edge copy checks it again after five minutes', async () => {
  resetGitHubContentCacheForTest()
  const previousCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  const previousRuntime = Object.getOwnPropertyDescriptor(
    globalThis,
    'WebSocketPair',
  )
  const entries = new Map<string, Response>()
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      default: {
        match: async (request: Request) => entries.get(request.url)?.clone(),
        put: async (request: Request, response: Response) => {
          entries.set(request.url, response.clone())
        },
        delete: async (request: Request) => entries.delete(request.url),
      },
    },
  })
  Object.defineProperty(globalThis, 'WebSocketPair', {
    configurable: true,
    value: undefined,
  })
  const edgeMinutesLeft = () => {
    const [response] = entries.values()
    const metadata: Record<string, string> = JSON.parse(
      response?.headers.get('x-blob-storage-metadata') ?? '{}',
    )
    return Math.round((Date.parse(metadata.staleAt) - Date.now()) / MINUTE)
  }
  const mock = createMockR2Bucket()
  const opts = { repo, gitRef, path: 'docs/guide.md' }
  const key = 'github:file/tanstack/router/main/docs/guide.md'
  const sharedMinutesLeft = () => {
    const staleAt = mock.objects.get(key)?.customMetadata?.staleAt ?? ''
    return Math.round((Date.parse(staleAt) - Date.now()) / MINUTE)
  }
  const expireSharedCopy = () => {
    const object = mock.objects.get(key)
    if (object?.customMetadata)
      object.customMetadata.staleAt = new Date(Date.now() - 1).toISOString()
    entries.clear()
  }
  try {
    await runWithHostRuntimeEnv(
      { GITHUB_CONTENT_CACHE: mock.bucket },
      async () => {
        // GitHub can serve a file from before a push for five minutes, so a
        // first copy is checked again soon.
        await getCachedGitHubTextFile({ ...opts, origin: async () => 'old' })
        assert.equal(sharedMinutesLeft(), 5)

        expireSharedCopy()
        await getCachedGitHubTextFile({ ...opts, origin: async () => 'old' })
        assert.equal(sharedMinutesLeft(), 60)
        assert.equal(edgeMinutesLeft(), 5)

        // A copy filled from R2 gets the same five minutes.
        entries.clear()
        await getCachedGitHubTextFile({
          ...opts,
          origin: async () => {
            throw new Error('the shared copy is fresh')
          },
        })
        assert.equal(edgeMinutesLeft(), 5)

        // An invalidated copy stays invalidated at the edge.
        await markGitHubContentStale({ repo, gitRef })
        assert.ok(edgeMinutesLeft() < 0)

        // So is the first copy after an invalidation.
        await getCachedGitHubTextFile({ ...opts, origin: async () => 'old' })
        assert.equal(sharedMinutesLeft(), 5)
        expireSharedCopy()
        await getCachedGitHubTextFile({ ...opts, origin: async () => 'new' })
        assert.equal(sharedMinutesLeft(), 60)
      },
    )
  } finally {
    if (previousCaches)
      Object.defineProperty(globalThis, 'caches', previousCaches)
    else Reflect.deleteProperty(globalThis, 'caches')
    if (previousRuntime)
      Object.defineProperty(globalThis, 'WebSocketPair', previousRuntime)
    else Reflect.deleteProperty(globalThis, 'WebSocketPair')
    resetGitHubContentCacheForTest()
  }
})

test('a docs artifact lasts five minutes, because its build can read an edge copy from before a push', async () => {
  resetGitHubContentCacheForTest()
  const mock = createMockR2Bucket()
  const read = () =>
    getCachedDocsArtifact({
      repo,
      gitRef,
      docsRoot: 'docs',
      artifactType: 'manifest',
      artifactKey: 'all',
      isValue: (value): value is string => typeof value === 'string',
      build: async () => 'built',
    })
  const artifact = () => Array.from(mock.objects.values())[0]
  await runWithHostRuntimeEnv(
    { GITHUB_CONTENT_CACHE: mock.bucket },
    async () => {
      for (let build = 0; build < 2; build += 1) {
        await read()
        const staleAt = artifact()?.customMetadata?.staleAt ?? ''
        assert.equal(Math.round((Date.parse(staleAt) - Date.now()) / MINUTE), 5)
        const metadata = artifact()?.customMetadata
        if (metadata) metadata.staleAt = new Date(Date.now() - 1).toISOString()
      }
    },
  )
  resetGitHubContentCacheForTest()
})

test('push invalidation marks the most recently written files first, several at a time, and stops at its deadline', async () => {
  resetGitHubContentCacheForTest()
  const mock = createMockR2Bucket()
  let active = 0
  let mostActive = 0
  const marked: Array<string> = []
  const bucket = {
    ...mock.bucket,
    async put(...args: Parameters<typeof mock.bucket.put>) {
      active += 1
      mostActive = Math.max(mostActive, active)
      await new Promise((resolve) => setImmediate(resolve))
      active -= 1
      if (args[2]?.customMetadata?.staleAt === new Date(0).toISOString())
        marked.push(args[0])
      return mock.bucket.put(...args)
    },
  }
  await runWithHostRuntimeEnv({ GITHUB_CONTENT_CACHE: bucket }, async () => {
    for (let index = 0; index < 20; index += 1) {
      const path = `docs/${String(index).padStart(2, '0')}.md`
      await getCachedGitHubTextFile({
        repo,
        gitRef,
        path,
        origin: async () => 'old',
      })
      const object = mock.objects.get(
        `github:file/tanstack/router/main/${path}`,
      )
      if (object) object.uploaded = new Date(index)
    }
    assert.equal(await markGitHubContentStale({ repo, gitRef }), 20)
    assert.equal(mostActive, 6)
    assert.ok(marked[0]?.endsWith('/19.md'))
    assert.ok(marked[19]?.endsWith('/00.md'))
    assert.equal(
      await markGitHubContentStale({
        repo,
        gitRef,
        deadline: Date.now() - 1,
      }),
      0,
    )
  })
  resetGitHubContentCacheForTest()
})
