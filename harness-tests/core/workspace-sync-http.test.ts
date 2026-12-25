// These HTTP fixtures represent admitted accounts. Access grants are tested in chat-access.test.ts.
vi.mock('~/chat/access.server', () => ({
  hasChatAccess: async (user: { capabilities: string[] }) =>
    user.capabilities.includes('builder') ||
    user.capabilities.includes('admin'),
}))
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  policy: vi.fn(),
  member: vi.fn(),
  runtime: vi.fn(),
  snapshot: vi.fn(),
  canRead: vi.fn(),
  read: vi.fn(),
}))
vi.mock('~/auth/index.server', () => ({
  getAuthService: () => ({ getCurrentUser: mocks.user }),
}))
vi.mock('~/server/runtime/host.server', () => ({
  getHostRuntimeEnv: mocks.runtime,
}))
vi.mock('../../src/chat/workspace-policy.server', () => ({
  readWorkspacePolicy: mocks.policy,
  WorkspacePolicyError: class extends Error {
    status = 403
  },
}))
vi.mock('../../src/chat/server/workspace-sync-projection', () => ({
  syncMembership: mocks.member,
}))
vi.mock('../../src/chat/server/workspace-sync', () => ({
  workspaceStreamRequest: mocks.read,
}))
import { handleWorkspaceSync } from '../../src/chat/server/workspace-sync-http.server'
const url =
  'https://tanstack.com/api/chat/workspace-sync/stream?workspaceId=workspace&generation=11111111-1111-4111-8111-111111111111&offset=0'
beforeEach(() => {
  vi.resetAllMocks()
  mocks.user.mockResolvedValue({ userId: 'owner', capabilities: ['builder'] })
  mocks.member.mockResolvedValue({ generation: 'same' })
  mocks.canRead.mockResolvedValue(true)
  mocks.runtime.mockResolvedValue({
    STREAMS: {},
    WORKSPACE_SYNC: {
      getByName: () => ({ snapshot: mocks.snapshot, canRead: mocks.canRead }),
    },
  })
})
it('returns the streaming response uncached after access revalidation', async () => {
  const response = new Response('stream', {
    headers: {
      'Stream-Next-Offset': '1',
      'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
    },
  })
  mocks.read.mockResolvedValue(response)
  const result = await handleWorkspaceSync(new Request(url), 'stream')
  expect(result.headers.get('Stream-Next-Offset')).toBe('1')
  expect(result.headers.get('Cache-Control')).toBe('no-store')
  expect(await result.text()).toBe('stream')
  expect(mocks.user).toHaveBeenCalledTimes(2)
  expect(mocks.member).toHaveBeenCalledTimes(2)
})
it('cancels a long-poll response when membership changes', async () => {
  const cancel = vi.fn()
  mocks.read.mockResolvedValue(new Response(new ReadableStream({ cancel })))
  mocks.member
    .mockResolvedValueOnce({ generation: 'old' })
    .mockResolvedValueOnce({ generation: 'new' })
  expect((await handleWorkspaceSync(new Request(url), 'stream')).status).toBe(
    403,
  )
  expect(cancel).toHaveBeenCalledTimes(1)
})
it('rejects a snapshot if membership changes while publishing', async () => {
  mocks.snapshot.mockResolvedValue({ state: {} })
  mocks.member
    .mockResolvedValueOnce({ generation: 'old' })
    .mockResolvedValueOnce({ generation: 'new' })
  expect((await handleWorkspaceSync(new Request(url), 'snapshot')).status).toBe(
    403,
  )
})
it('denies signed-out requests before sync storage', async () => {
  mocks.user.mockResolvedValue(null)
  expect((await handleWorkspaceSync(new Request(url), 'stream')).status).toBe(
    401,
  )
  expect(mocks.runtime).not.toHaveBeenCalled()
})
it.each(['long-poll', 'sse'])(
  'forwards live=%s to the stream server',
  async (live) => {
    mocks.read.mockResolvedValue(new Response(null, { status: 204 }))
    const result = await handleWorkspaceSync(
      new Request(`${url}&live=${live}&cursor=7`),
      'stream',
    )
    expect(mocks.read.mock.calls[0][3]).toBe(`?offset=0&live=${live}&cursor=7`)
    expect(result.status).toBe(204)
    expect(result.headers.get('Cache-Control')).toBe('no-store')
  },
)
it('withholds a long-poll answer when chat access ends during the wait', async () => {
  mocks.read.mockImplementation(async () => {
    mocks.user.mockResolvedValue({ userId: 'owner', capabilities: [] })
    return new Response('[{"name":"private"}]')
  })
  const result = await handleWorkspaceSync(
    new Request(`${url}&live=long-poll`),
    'stream',
  )
  expect(result.status).toBe(403)
  expect(await result.text()).not.toContain('private')
})
it('waits longer on the server when a long poll finds no change', async () => {
  const empty = () => new Response(null, { status: 204 })
  mocks.read
    .mockImplementationOnce(async () => empty())
    .mockImplementationOnce(async () => empty())
    .mockImplementation(async () => new Response('[{"name":"new"}]'))
  const poll = () =>
    handleWorkspaceSync(new Request(`${url}&live=long-poll`), 'stream')
  expect(await (await poll()).text()).toContain('new')
  expect(mocks.read).toHaveBeenCalledTimes(3)
  // One check before the wait and one before the data.
  expect(mocks.user).toHaveBeenCalledTimes(2)
  mocks.read.mockReset().mockImplementation(async () => empty())
  mocks.user.mockClear()
  expect((await poll()).status).toBe(204)
  expect(mocks.read).toHaveBeenCalledTimes(4)
  expect(mocks.user).toHaveBeenCalledTimes(1)
})
it('withholds a change that arrives late in a long poll after access ended', async () => {
  mocks.read
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockImplementation(async () => {
      mocks.member.mockResolvedValue(undefined)
      return new Response('[{"name":"private"}]')
    })
  const result = await handleWorkspaceSync(
    new Request(`${url}&live=long-poll`),
    'stream',
  )
  expect(result.status).toBe(403)
  expect(await result.text()).not.toContain('private')
})
it('tells a long poll at once that its stream was closed', async () => {
  mocks.read.mockResolvedValue(
    new Response(null, { status: 204, headers: { 'Stream-Closed': 'true' } }),
  )
  const result = await handleWorkspaceSync(
    new Request(`${url}&live=long-poll`),
    'stream',
  )
  expect(result.headers.get('Stream-Closed')).toBe('true')
  expect(mocks.read).toHaveBeenCalledTimes(1)
})
it('does not read a stream that the viewer may not read', async () => {
  mocks.canRead.mockResolvedValue(false)
  const result = await handleWorkspaceSync(
    new Request(`${url}&live=sse`),
    'stream',
  )
  expect(result.status).toBe(409)
  expect(mocks.read).not.toHaveBeenCalled()
})
it.each(['true', ''])('rejects the unknown live mode "%s"', async (live) => {
  const result = await handleWorkspaceSync(
    new Request(`${url}&live=${live}`),
    'stream',
  )
  expect(result.status).toBe(400)
  expect(mocks.read).not.toHaveBeenCalled()
})
it('does not let a stream error be cached', async () => {
  mocks.read.mockResolvedValue(new Response(null, { status: 409 }))
  const result = await handleWorkspaceSync(new Request(url), 'stream')
  expect(result.status).toBe(409)
  expect(result.headers.get('Cache-Control')).toBe('no-store')
})
const keepAlive = 'event: control\ndata:{"streamNextOffset":"1"}\n\n'
const change = 'event: data\ndata:[{"name":"private"}]\n\n' + keepAlive
async function openSse() {
  const cancel = vi.fn()
  let send!: (text: string) => void
  mocks.read.mockResolvedValue(
    new Response(
      new ReadableStream({
        start(controller) {
          send = (text) => controller.enqueue(new TextEncoder().encode(text))
        },
        cancel,
      }),
    ),
  )
  const result = await handleWorkspaceSync(
    new Request(`${url}&live=sse`),
    'stream',
  )
  const reader = result.body!.getReader()
  const next = async () => {
    const { done, value } = await reader.read()
    return done ? undefined : new TextDecoder().decode(value)
  }
  return { send, next, cancel }
}
it('checks access again before each SSE change, but not for keep-alives', async () => {
  const { send, next } = await openSse()
  mocks.user.mockClear()
  send(keepAlive)
  expect(await next()).toBe(keepAlive)
  expect(mocks.user).not.toHaveBeenCalled()
  send(change)
  expect(await next()).toBe(change)
  expect(mocks.user).toHaveBeenCalledTimes(1)
})
it.each([
  ['the session ends', () => mocks.user.mockResolvedValue(null)],
  [
    'chat access is removed',
    () => mocks.user.mockResolvedValue({ userId: 'owner', capabilities: [] }),
  ],
  ['membership is removed', () => mocks.member.mockResolvedValue(undefined)],
])(
  'ends an open SSE response without the change after %s',
  async (_, revoke) => {
    const { send, next, cancel } = await openSse()
    revoke()
    send(change)
    expect(await next()).toBeUndefined()
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1))
  },
)
