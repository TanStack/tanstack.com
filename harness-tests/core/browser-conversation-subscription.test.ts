import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatClient } from '@tanstack/ai-client'
import { EventType, type StreamChunk } from '@tanstack/ai'
import { conversationSubscription } from '../../src/chat/client/conversation-subscription'
import type { History } from '../../src/chat/components/App'

// The real chat client and stream client run here. Only the network is replaced
// by a server with the frames and offsets of the conversation stream.
class Page extends EventTarget {
  hidden = false
}
const encoder = new TextEncoder()
const offsetOf = (index: number) => String(index).padStart(16, '0')
let page: Page
let browser: EventTarget & { location: { href: string } }
let log: StreamChunk[]
let online: boolean
let status: number
let requests: number
let histories: number
let client: ChatClient | undefined
const connections = new Set<{
  sent: number
  controller: ReadableStreamDefaultController<Uint8Array>
}>()

function flush(connection: {
  sent: number
  controller: ReadableStreamDefaultController<Uint8Array>
}) {
  if (!connections.has(connection)) return
  const items = log.slice(connection.sent)
  connection.sent = log.length
  connection.controller.enqueue(
    encoder.encode(
      (items.length ? `event: data\ndata:${JSON.stringify(items)}\n\n` : '') +
        `event: control\ndata:{"streamNextOffset":"${offsetOf(log.length)}","upToDate":true}\n\n`,
    ),
  )
}
function append(...chunks: StreamChunk[]) {
  log.push(...chunks)
  if (online) for (const connection of connections) flush(connection)
}
function disconnect() {
  online = false
  for (const connection of connections)
    connection.controller.error(new TypeError('network error'))
  connections.clear()
}
function reconnect() {
  online = true
  browser.dispatchEvent(new Event('online'))
}
function setHidden(hidden: boolean) {
  page.hidden = hidden
  page.dispatchEvent(new Event('visibilitychange'))
}
const text = (delta: string): StreamChunk => ({
  type: EventType.TEXT_MESSAGE_CONTENT,
  messageId: 'reply',
  delta,
})
const start: StreamChunk[] = [
  { type: EventType.RUN_STARTED, threadId: 'thread', runId: 'run' },
  { type: EventType.TEXT_MESSAGE_START, messageId: 'reply', role: 'assistant' },
]
const finish: StreamChunk[] = [
  { type: EventType.TEXT_MESSAGE_END, messageId: 'reply' },
  { type: EventType.RUN_FINISHED, threadId: 'thread', runId: 'run' },
]
const toolStart: StreamChunk[] = [
  {
    type: EventType.TOOL_CALL_START,
    toolCallId: 'call',
    toolCallName: 'search',
    parentMessageId: 'reply',
  },
  { type: EventType.TOOL_CALL_ARGS, toolCallId: 'call', delta: '{"q":' },
]
const toolEnd: StreamChunk[] = [
  { type: EventType.TOOL_CALL_ARGS, toolCallId: 'call', delta: '"router"}' },
  { type: EventType.TOOL_CALL_END, toolCallId: 'call' },
  {
    type: EventType.TOOL_CALL_RESULT,
    messageId: 'reply',
    toolCallId: 'call',
    content: 'found',
    role: 'tool',
  },
]
const history = (content: string): History => ({
  messages: [
    { id: 'reply', role: 'assistant', parts: [{ type: 'text', content }] },
  ],
  streamOffset: offsetOf(log.length),
  status: 'idle',
  activeRun: null,
  traces: [],
  approvals: [],
})
function open() {
  const chat = new ChatClient({
    threadId: 'thread',
    connection: {
      subscribe: conversationSubscription({
        url: '/api/chat/conversations/thread/stream',
        initialOffset: offsetOf(0),
        readHistory: async () => {
          histories++
          return history('from history')
        },
      }),
      send: async () => {},
    },
  })
  chat.subscribe()
  client = chat
  return chat
}
const transcript = (chat: ChatClient) =>
  chat.getMessages().map(({ id, role, parts }) => ({ id, role, parts }))
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  page = new Page()
  browser = Object.assign(new EventTarget(), {
    location: { href: 'https://fixture.test/chat' },
  })
  log = []
  online = true
  status = 200
  requests = 0
  histories = 0
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', browser)
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    requests++
    await new Promise((resolve) => setTimeout(resolve, 5))
    init?.signal?.throwIfAborted()
    if (!online) throw new TypeError('Failed to fetch')
    if (status !== 200) return new Response(null, { status })
    const query = new URL(input).searchParams
    const sent = Number(query.get('offset'))
    if (!query.get('live'))
      return Response.json(log.slice(sent), {
        headers: {
          'Stream-Next-Offset': offsetOf(log.length),
          'Stream-Up-To-Date': 'true',
        },
      })
    let release = () => {}
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const connection = { sent, controller }
        connections.add(connection)
        flush(connection)
        const keepAlive = setInterval(() => flush(connection), 2000)
        release = () => {
          clearInterval(keepAlive)
          connections.delete(connection)
        }
        init?.signal?.addEventListener('abort', () => {
          release()
          controller.error(init.signal?.reason)
        })
      },
      cancel: () => release(),
    })
    return new Response(body, {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  })
})
afterEach(async () => {
  client?.unsubscribe()
  await wait(0)
  connections.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([1_000, 3_000, 30_000, 180_000])(
  'continues a reply and a tool call after %i ms offline',
  async (ms) => {
    const steps = [
      [...start, text('one ')],
      [text('two '), ...toolStart],
      toolEnd,
      [text('three'), ...finish],
    ]
    const undisturbed = open()
    await wait(100)
    for (const step of steps) {
      append(...step)
      await wait(100)
    }
    const expected = transcript(undisturbed)
    expect(expected[0].parts.map((part) => part.type)).toContain('tool-call')
    undisturbed.unsubscribe()
    log = []

    const chat = open()
    await wait(100)
    for (const step of steps) {
      append(...step)
      await wait(100)
      disconnect()
      await wait(ms)
      reconnect()
      await wait(100)
    }
    expect(transcript(chat)).toEqual(expected)
    expect(chat.getError()).toBeUndefined()
  },
)

it('continues when the server finishes while the page is offline', async () => {
  const chat = open()
  append(...start, text('one '))
  await wait(100)
  disconnect()
  append(text('two'), ...finish)
  await wait(3_000)
  reconnect()
  await wait(100)
  expect(transcript(chat)[0].parts).toEqual([
    { type: 'text', content: 'one two' },
  ])
  expect(chat.getSessionGenerating()).toBe(false)
})

it('finds the connection again without an online event', async () => {
  const chat = open()
  await wait(100)
  disconnect()
  append(...start, text('first'), ...finish)
  await wait(180_000)
  // Attempts while offline are spaced out, and the last delay is capped.
  expect(requests).toBeLessThan(35)
  online = true
  await wait(10_100)
  expect(transcript(chat)[0].parts).toEqual([
    { type: 'text', content: 'first' },
  ])
})

it('replaces a connection that went silent', async () => {
  const chat = open()
  await wait(100)
  // The connection stays open, but nothing arrives on it any more.
  connections.clear()
  append(...start, text('late'), ...finish)
  await wait(10_000)
  expect(transcript(chat)).toEqual([])
  await wait(12_000)
  expect(transcript(chat)[0].parts).toEqual([{ type: 'text', content: 'late' }])
})

it('continues after a tab is hidden and shown quickly', async () => {
  const chat = open()
  append(...start, text('one '))
  await wait(100)
  for (let i = 0; i < 6; i++) {
    setHidden(true)
    await wait(2)
    setHidden(false)
    await wait(2)
  }
  await wait(100)
  append(text('two'), ...finish)
  await wait(100)
  expect(transcript(chat)[0].parts).toEqual([
    { type: 'text', content: 'one two' },
  ])
})

it.each([401, 403])('stops when access ends with %i', async (code) => {
  const chat = open()
  await wait(100)
  disconnect()
  status = code
  reconnect()
  await wait(100)
  const stopped = requests
  await wait(120_000)
  browser.dispatchEvent(new Event('online'))
  await wait(1_000)
  expect(requests).toBe(stopped)
  expect(histories).toBe(0)
  expect(chat.getError()).toMatchObject({ status: code })
})

it.each([404, 410])(
  'reads the history once when the stream answers %i',
  async (code) => {
    const chat = open()
    append(...start, text('one '))
    await wait(100)
    disconnect()
    status = code
    reconnect()
    await wait(10)
    status = 200
    await wait(1_000)
    expect(histories).toBe(1)
    expect(transcript(chat)[0].parts).toEqual([
      { type: 'text', content: 'from history' },
    ])
    append(text(' and more'))
    await wait(100)
    expect(transcript(chat)[0].parts).toMatchObject([
      { content: 'from history and more' },
    ])
    disconnect()
    status = code
    reconnect()
    await wait(120_000)
    // One more history read, then the same answer again ends the subscription.
    expect(histories).toBe(2)
    expect(chat.getError()).toMatchObject({ status: code })
  },
)

it('stops at once when the conversation closes', async () => {
  const chat = open()
  await wait(100)
  disconnect()
  await wait(5_000)
  chat.unsubscribe()
  const stopped = requests
  await wait(120_000)
  reconnect()
  await wait(1_000)
  expect(requests).toBe(stopped)
  expect(vi.getTimerCount()).toBe(0)
})
