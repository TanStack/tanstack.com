import assert from 'node:assert/strict'
import test from 'node:test'
import { runWithHostRuntimeEnv } from '../src/server/runtime/host.server'
import {
  fetchApiContents,
  GitHubContentError,
} from '../src/utils/documents.server'
import {
  markGitHubContentStale,
  resetGitHubContentCacheForTest,
} from '../src/utils/github-content-cache.server'
import { createMockR2Bucket } from './github-cache-test-utils'

const repo = 'tanstack/query'
const gitRef = 'main'
const startingPath = 'examples/react/only-in-v4'
const directoryKey = `github:dir/${repo}/${gitRef}/${startingPath}`

type Reply = () => Response | Promise<Response>

const status = (code: number) => () => new Response('{}', { status: code })
const notFound = status(404)

function tree(truncated: boolean) {
  return () =>
    Response.json({
      sha: 'root',
      truncated,
      url: 'https://api.github.com/tree/root',
      tree: [
        {
          path: 'examples/react/other',
          sha: 'other',
          type: 'tree',
          url: 'https://api.github.com/tree/other',
        },
      ],
    })
}

function directory() {
  return Response.json([
    {
      name: 'package.json',
      path: `${startingPath}/package.json`,
      type: 'file',
      _links: { self: 'https://api.github.com/package.json' },
    },
  ])
}

async function withGitHub(
  run: (context: {
    counts: { github: number; reads: number; writes: number }
    edge: Map<string, Response>
    objects: ReturnType<typeof createMockR2Bucket>['objects']
    read: () => ReturnType<typeof fetchApiContents>
    replies: { authorized: Reply; anonymous: Reply; tree: Reply }
  }) => Promise<void>,
) {
  resetGitHubContentCacheForTest()
  const previousFetch = globalThis.fetch
  const previousCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  const previousRuntime = Object.getOwnPropertyDescriptor(
    globalThis,
    'WebSocketPair',
  )
  const edge = new Map<string, Response>()
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      default: {
        match: async (request: Request) => edge.get(request.url)?.clone(),
        put: async (request: Request, response: Response) => {
          edge.set(request.url, response.clone())
        },
        delete: async (request: Request) => edge.delete(request.url),
      },
    },
  })
  Object.defineProperty(globalThis, 'WebSocketPair', {
    configurable: true,
    value: undefined,
  })

  const counts = { github: 0, reads: 0, writes: 0 }
  const replies = {
    authorized: notFound,
    anonymous: notFound,
    tree: tree(false),
  }
  globalThis.fetch = async (input, init) => {
    counts.github += 1
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes('/git/trees/')) return replies.tree()
    return new Headers(init?.headers).has('Authorization')
      ? replies.authorized()
      : replies.anonymous()
  }

  const { bucket, objects } = createMockR2Bucket()
  const env = {
    GITHUB_AUTH_TOKEN: 'test-token',
    GITHUB_CONTENT_CACHE: {
      ...bucket,
      get: async (key: string) => {
        counts.reads += 1
        return bucket.get(key)
      },
      put: async (...args: Parameters<typeof bucket.put>) => {
        counts.writes += 1
        return bucket.put(...args)
      },
    },
  }

  try {
    await runWithHostRuntimeEnv(env, () =>
      run({
        counts,
        edge,
        objects,
        read: () => fetchApiContents(repo, gitRef, startingPath),
        replies,
      }),
    )
  } finally {
    globalThis.fetch = previousFetch
    if (previousCaches)
      Object.defineProperty(globalThis, 'caches', previousCaches)
    else Reflect.deleteProperty(globalThis, 'caches')
    if (previousRuntime)
      Object.defineProperty(globalThis, 'WebSocketPair', previousRuntime)
    else Reflect.deleteProperty(globalThis, 'WebSocketPair')
    resetGitHubContentCacheForTest()
  }
}

test('a missing directory is served from cache until it expires', async () => {
  await withGitHub(async ({ counts, edge, objects, read, replies }) => {
    const reset = () =>
      Object.assign(counts, { github: 0, reads: 0, writes: 0 })

    assert.equal(await read(), null)
    assert.equal(objects.get(directoryKey)?.customMetadata?.isPresent, 'false')

    reset()
    assert.equal(await read(), null)
    assert.deepEqual(counts, { github: 0, reads: 0, writes: 0 })

    // Another edge location reuses the shared copy.
    edge.clear()
    assert.equal(await read(), null)
    assert.deepEqual(counts, { github: 0, reads: 1, writes: 0 })

    replies.authorized = directory
    const metadata = objects.get(directoryKey)?.customMetadata
    assert.ok(metadata)
    const minutesLeft = (Date.parse(metadata.staleAt) - Date.now()) / 60_000
    assert.ok(minutesLeft > 14 && minutesLeft <= 15)
    metadata.staleAt = new Date(Date.now() - 1000).toISOString()
    edge.clear()
    assert.equal((await read())?.length, 1)
  })
})

test('a push invalidation shows a new directory at once', async () => {
  await withGitHub(async ({ read, replies }) => {
    assert.equal(await read(), null)
    replies.authorized = directory
    await markGitHubContentStale({ repo, gitRef })
    assert.equal((await read())?.length, 1)
  })
})

const failures: Record<string, { authorized: Reply; anonymous: Reply }> = {
  'network error': same(() => Promise.reject(new TypeError('fetch failed'))),
  timeout: same(() =>
    Promise.reject(new DOMException('Timed out', 'AbortError')),
  ),
  'invalid JSON': same(() => new Response('<html>')),
  'unexpected JSON': same(() => Response.json({ message: 'odd' })),
  'rejected token, then anonymous 404': {
    authorized: status(401),
    anonymous: notFound,
  },
  'forbidden token, then anonymous 404': {
    authorized: status(403),
    anonymous: notFound,
  },
  'masked 404, then anonymous rate limit': {
    authorized: notFound,
    anonymous: status(403),
  },
}
for (const code of [401, 403, 429, 500, 502, 503]) {
  failures[`status ${code}`] = same(status(code))
}

function same(reply: Reply) {
  return { authorized: reply, anonymous: reply }
}

const treeReplies: Record<string, Reply> = {
  'complete tree': tree(false),
  'truncated tree': tree(true),
  'tree rate limited': status(403),
}

for (const [failure, reply] of Object.entries(failures)) {
  for (const [treeName, treeReply] of Object.entries(treeReplies)) {
    test(`never caches a missing directory: ${failure}, ${treeName}`, async () => {
      await withGitHub(async ({ edge, objects, read, replies }) => {
        replies.authorized = reply.authorized
        replies.anonymous = reply.anonymous
        replies.tree = treeReply
        await assert.rejects(read(), GitHubContentError)
        assert.equal(objects.has(directoryKey), false)
        for (const response of edge.values()) {
          const metadata = response.headers.get('x-blob-storage-metadata')
          assert.doesNotMatch(metadata ?? '', /"isPresent":"false"/)
        }

        replies.authorized = directory
        assert.equal((await read())?.length, 1)
      })
    })
  }
}

test('local docs mode does not store a missing directory', async () => {
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    TANSTACK_DOCS_USE_REMOTE: process.env.TANSTACK_DOCS_USE_REMOTE,
  }
  Object.assign(process.env, {
    NODE_ENV: 'development',
    TANSTACK_DOCS_USE_REMOTE: '',
  })
  try {
    await withGitHub(async ({ objects }) => {
      assert.equal(
        await fetchApiContents('tanstack/no-such-repo', gitRef, startingPath),
        null,
      )
      assert.deepEqual(
        Array.from(objects.keys()).filter((key) => key.endsWith(startingPath)),
        [],
      )
    })
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name)
      else Reflect.set(process.env, name, value)
    }
  }
})
