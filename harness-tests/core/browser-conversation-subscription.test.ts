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
let headers: Record<string, string>
let slowBacklog: boolean
let unreadable: boolean
let random: (() => number) | undefined
let readHistory: (signal: AbortSignal) => Promise<History>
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
function open(onChunk?: (chunk: StreamChunk) => void) {
  const chat = new ChatClient({
    onChunk,
    threadId: 'thread',
    connection: {
      subscribe: conversationSubscription({
        url: '/api/chat/conversations/thread/stream',
        initialOffset: offsetOf(0),
        readHistory: (signal) => {
          histories++
          return readHistory(signal)
        },
      }),
      send: async () => {},
    },
  })
  chat.subscribe()
  client = chat
  return chat
}
// End a response after a random number of bytes, cleanly or with an error.
function cut(body: ReadableStream<Uint8Array>) {
  if (!random) return body
  const clean = random() < 0.5
  let left = Math.floor(random() * (random() < 0.3 ? 3 : 2000))
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(bytes, controller) {
        if (left > 0) controller.enqueue(bytes.slice(0, left))
        left -= bytes.length
        if (left > 0) return
        if (clean) controller.terminate()
        else controller.error(new TypeError('network error'))
      },
    }),
  )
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
  headers = {}
  slowBacklog = false
  unreadable = false
  random = undefined
  readHistory = async () => history('from history')
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', browser)
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    requests++
    await new Promise((resolve) => setTimeout(resolve, 5))
    init?.signal?.throwIfAborted()
    if (!online) throw new TypeError('Failed to fetch')
    // Browsers give an error without content an empty body, not a missing one.
    if (status !== 200) return new Response('', { status, headers })
    if (random && random() < 0.4) return new Response('', { status: 500 })
    const query = new URL(input).searchParams
    const sent = Number(query.get('offset'))
    if (!query.get('live')) {
      const bytes = encoder.encode(
        unreadable ? '[{' : JSON.stringify(log.slice(sent)),
      )
      let at = 0
      return new Response(
        cut(
          new ReadableStream<Uint8Array>({
            async pull(controller) {
              // A slow line needs more than a minute for a backlog, but never stops.
              if (slowBacklog) await new Promise((r) => setTimeout(r, 1000))
              const size = slowBacklog
                ? Math.ceil(bytes.length / 100)
                : bytes.length
              controller.enqueue(bytes.slice(at, at + size))
              at += size
              if (at >= bytes.length) controller.close()
            },
          }),
        ),
        {
          headers: {
            'Content-Type': 'application/json',
            'Stream-Next-Offset': offsetOf(log.length),
            'Stream-Up-To-Date': 'true',
          },
        },
      )
    }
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
    return new Response(cut(body), {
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
  online = true
  await wait(30_100)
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

it('delivers every chunk once when connections are cut at random bytes', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    let state = seed * 1000
    const next = () =>
      (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647
    random = next
    log = [...start]
    const seen: StreamChunk[] = []
    const chat = open((chunk) => seen.push(chunk))
    for (let index = 0; index < 30; index++) {
      append(text(`${index} `))
      await wait(next() * 1500)
      if (next() < 0.2) {
        chat.unsubscribe()
        chat.subscribe()
      }
    }
    random = undefined
    append(...finish)
    await wait(60_000)
    expect(seen, `seed ${seed}`).toEqual(log)
    chat.unsubscribe()
    await wait(0)
  }
})

it('reconnects quickly each time after a connection that worked', async () => {
  const chat = open()
  append(...start)
  for (let drop = 0; drop < 8; drop++) {
    await wait(15_000)
    disconnect()
    online = true
    append(text(`${drop} `))
    await wait(1_100)
    expect(transcript(chat)[0].parts).toMatchObject([
      { content: Array.from({ length: drop + 1 }, (_, i) => `${i} `).join('') },
    ])
  }
})

it.each([408, 429, 500])('tries again after %i', async (code) => {
  const chat = open()
  await wait(100)
  disconnect()
  append(...start, text('later'), ...finish)
  status = code
  reconnect()
  await wait(100)
  status = 200
  await wait(2_000)
  expect(transcript(chat)[0].parts).toEqual([
    { type: 'text', content: 'later' },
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

it('stops when the same data never parses, without a request loop', async () => {
  const chat = open()
  await wait(100)
  disconnect()
  unreadable = true
  reconnect()
  await wait(60_000)
  expect(chat.getConnectionStatus()).toBe('error')
  const stopped = requests
  expect(stopped).toBeLessThan(20)
  await wait(600_000)
  browser.dispatchEvent(new Event('online'))
  await wait(1_000)
  expect(requests).toBe(stopped)
})

it('keeps trying when an unreadable answer follows other failures', async () => {
  const chat = open()
  await wait(100)
  status = 500
  disconnect()
  append(...start, text('later'), ...finish)
  online = true
  await wait(120_000)
  status = 200
  unreadable = true
  await wait(30_100)
  unreadable = false
  await wait(30_100)
  expect(transcript(chat)[0].parts).toEqual([
    { type: 'text', content: 'later' },
  ])
})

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

it.each([
  ['while a chunk is processed', (act: () => void) => act()],
  ['just after a chunk', (act: () => void) => setTimeout(act, 0)],
  ['between two chunks', (act: () => void) => queueMicrotask(act)],
])(
  'neither repeats nor loses text when the chat subscribes again %s',
  async (_, schedule) => {
    const words = Array.from({ length: 12 }, (_, index) => `${index} `)
    for (let at = 1; at < 16; at++) {
      log = [...start, ...words.map(text), ...finish]
      let chunks = 0
      const chat = open(() => {
        if (++chunks === at)
          schedule(() => {
            chat.unsubscribe()
            chat.subscribe()
          })
      })
      await wait(500)
      expect(transcript(chat)[0].parts).toEqual([
        { type: 'text', content: words.join('') },
      ])
      expect(chunks).toBe(log.length)
      chat.unsubscribe()
      await wait(0)
    }
  },
)

it('reads a backlog that takes longer than the silence limit', async () => {
  slowBacklog = true
  log = [...start, text('one '), text('two'), ...finish]
  const chat = open()
  await wait(60_000)
  expect(transcript(chat)).toEqual([])
  await wait(45_000)
  expect(transcript(chat)[0].parts).toEqual([
    { type: 'text', content: 'one two' },
  ])
  expect(requests).toBe(2)
})

it('reads a live change that takes longer than the silence limit', async () => {
  const chat = open()
  await wait(100)
  const [connection] = connections
  connections.clear()
  const change = [...start, text('large'), ...finish]
  const bytes = encoder.encode(
    `event: data\ndata:${JSON.stringify(change)}\n\nevent: control\ndata:{"streamNextOffset":"${offsetOf(change.length)}","upToDate":true}\n\n`,
  )
  const before = requests
  for (let at = 0; at < bytes.length; at += 10) {
    connection.controller.enqueue(bytes.slice(at, at + 10))
    await wait(1000)
  }
  expect(bytes.length).toBeGreaterThan(300)
  expect(requests).toBe(before)
  expect(transcript(chat)[0].parts).toEqual([
    { type: 'text', content: 'large' },
  ])
})

it('spreads out requests while the server is down and sends none from a hidden tab', async () => {
  open()
  await wait(100)
  status = 500
  disconnect()
  online = true
  await wait(60_000)
  expect(requests).toBeLessThan(12)
  requests = 0
  const times = new Set<number>()
  for (let second = 0; second < 600; second++) {
    const before = requests
    await wait(1000)
    if (requests > before) times.add(second % 30)
  }
  // At most 4 per minute, and not in step with other tabs.
  expect(requests).toBeGreaterThanOrEqual(19)
  expect(requests).toBeLessThanOrEqual(41)
  expect(times.size).toBeGreaterThan(5)
  setHidden(true)
  await wait(100)
  requests = 0
  await wait(600_000)
  browser.dispatchEvent(new Event('online'))
  await wait(60_000)
  expect(requests).toBe(0)
  status = 200
  append(...start, text('back'), ...finish)
  setHidden(false)
  await wait(100)
  expect(client && transcript(client)[0].parts).toEqual([
    { type: 'text', content: 'back' },
  ])
})

it.each([
  ['seconds', () => '60'],
  ['a date', () => new Date(Date.now() + 60_000).toUTCString()],
])('waits as long as Retry-After asks in %s', async (_, value) => {
  const chat = open()
  await wait(100)
  disconnect()
  append(...start, text('late'), ...finish)
  status = 503
  headers = { 'Retry-After': value() }
  reconnect()
  await wait(100)
  status = 200
  const asked = requests
  // An event from the browser must not shorten the delay.
  browser.dispatchEvent(new Event('online'))
  await wait(58_000)
  expect(requests).toBe(asked)
  await wait(3_000)
  expect(transcript(chat)[0].parts).toEqual([{ type: 'text', content: 'late' }])
})

it('makes no request loop when Retry-After is too long for a timer', async () => {
  open()
  await wait(100)
  disconnect()
  status = 503
  headers = { 'Retry-After': '9999999999' }
  reconnect()
  await wait(100)
  const asked = requests
  await wait(600_000)
  expect(requests).toBe(asked)
})

it('gives up on a history request that hangs and tries again', async () => {
  const signals: AbortSignal[] = []
  readHistory = (signal) => {
    signals.push(signal)
    return new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason)),
    )
  }
  const chat = open()
  await wait(100)
  disconnect()
  status = 410
  reconnect()
  await wait(100)
  expect(signals.map((signal) => signal.aborted)).toEqual([false])
  await wait(25_000)
  expect(signals.map((signal) => signal.aborted)).toEqual([true, false])
  chat.unsubscribe()
  expect(signals[1].aborted).toBe(true)
  await wait(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('restores the tool states and archived messages with the history', async () => {
  readHistory = async () => ({
    ...history(''),
    archivedTurns: 1,
    messages: [
      {
        id: 'reply',
        role: 'assistant',
        parts: [
          { type: 'text', content: 'found' },
          {
            type: 'tool-call',
            id: 'call',
            name: 'search',
            arguments: '{}',
            state: 'approval-requested',
          },
        ],
      },
    ],
  })
  const states: unknown[] = []
  const snapshots: unknown[] = []
  const subscribe = conversationSubscription({
    url: '/api/chat/conversations/thread/stream',
    initialOffset: offsetOf(0),
    readHistory: (signal) => readHistory(signal),
  })
  status = 410
  const stop = new AbortController()
  const reading = (async () => {
    for await (const chunk of subscribe(stop.signal)) {
      if (chunk.type === EventType.STATE_SNAPSHOT) states.push(chunk.snapshot)
      if (chunk.type === EventType.MESSAGES_SNAPSHOT) snapshots.push(chunk)
    }
  })()
  await wait(100)
  status = 200
  await wait(2_000)
  stop.abort()
  await reading
  expect(states).toMatchObject([{ toolStates: { call: 'approval-requested' } }])
  expect(snapshots).toMatchObject([
    {
      rawEvent: { retainedHistoryBefore: 'reply' },
      messages: [{ id: 'reply', content: 'found' }],
    },
  ])
})
