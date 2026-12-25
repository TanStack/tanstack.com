import { afterEach, expect, it, vi } from 'vitest'
import { createWorkspaceCollections } from '../../src/chat/client/workspace-collections'
import type { WorkspaceSyncSnapshot } from '../../src/chat/core/workspace-sync'

// The real stream client runs here. Only the network is replaced.
const snapshot: WorkspaceSyncSnapshot = {
  protocol: 1,
  generation: 'epoch',
  version: 0,
  offset: '0',
  state: {
    workspaceId: 'workspace',
    userId: 'viewer',
    bots: [],
    sections: [],
    activity: {},
  },
}
const caughtUp = () =>
  new Response('[]', {
    headers: {
      'Content-Type': 'application/json',
      'Stream-Next-Offset': '0',
      'Stream-Up-To-Date': 'true',
    },
  })
const control =
  'event: control\ndata:{"streamNextOffset":"0","upToDate":true}\n\n'
function sse(ends: boolean) {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(control))
        if (ends) controller.close()
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}
const slowPoll = () =>
  new Promise<Response>((resolve) =>
    setTimeout(() => resolve(caughtUp()), 2000),
  )
let release: (() => void) | undefined
function start(live: (mode: string) => Response | Promise<Response>) {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const modes: Array<string | null> = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const mode = new URL(String(input)).searchParams.get('live')
    modes.push(mode)
    await new Promise((resolve) => setTimeout(resolve, 1))
    return mode ? live(mode) : caughtUp()
  })
  const request = vi.fn(async () => snapshot)
  release = createWorkspaceCollections({
    request,
    initial: snapshot.state,
    streamUrl: 'http://fixture/workspace-sync/stream',
  }).retain()
  return { modes, request }
}
afterEach(async () => {
  release?.()
  await vi.advanceTimersByTimeAsync(0)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('holds one connection while nothing changes', async () => {
  // Answer other modes at once, as the stream server does for an unknown mode.
  const { modes, request } = start((mode) =>
    mode === 'sse' ? sse(false) : caughtUp(),
  )
  await vi.advanceTimersByTimeAsync(100)
  expect(modes).toEqual([null, 'sse'])
  expect(request).toHaveBeenCalledTimes(1)
})

it('reconnects when a connection goes silent', async () => {
  // One keep-alive, then nothing, as after a sleep or a network change.
  const { modes, request } = start(() => sse(false))
  await vi.advanceTimersByTimeAsync(9_000)
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(9_000)
  expect(request).toHaveBeenCalledTimes(2)
  expect(modes).toEqual([null, 'sse', null, 'sse'])
})

it('changes to long polling when SSE connections stay silent', async () => {
  // A proxy that holds back the whole response.
  const { modes } = start((mode) =>
    mode === 'sse' ? new Response(new ReadableStream()) : slowPoll(),
  )
  await vi.advanceTimersByTimeAsync(55_000)
  expect(modes.filter((mode) => mode === 'sse')).toHaveLength(3)
  expect(modes).toContain('long-poll')
})

it('changes to long polling when SSE connections keep ending at once', async () => {
  const { modes } = start((mode) => (mode === 'sse' ? sse(true) : slowPoll()))
  await vi.advanceTimersByTimeAsync(20_000)
  const early = modes.length
  expect(early).toBeLessThan(25)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(new Set(modes.slice(early))).toEqual(new Set(['long-poll']))
  expect(modes.length - early).toBeLessThanOrEqual(11)
})

it('opens no connection after the workspace closes during a reconnect', async () => {
  // The longest delay before the stream client connects again.
  vi.spyOn(Math, 'random').mockReturnValue(0.99)
  const { modes } = start((mode) => sse(mode === 'sse'))
  await vi.advanceTimersByTimeAsync(50)
  expect(modes).toEqual([null, 'sse'])
  release?.()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(modes).toEqual([null, 'sse'])
})

it('backs off when every connection ends at once', async () => {
  const { request } = start((mode) =>
    mode === 'sse' ? sse(true) : new Response(null, { status: 409 }),
  )
  await vi.advanceTimersByTimeAsync(120_000)
  const early = request.mock.calls.length
  await vi.advanceTimersByTimeAsync(120_000)
  expect(early).toBeLessThan(12)
  expect(request.mock.calls.length - early).toBeLessThanOrEqual(4)
})
