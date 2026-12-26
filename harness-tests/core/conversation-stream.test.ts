import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { DurableObjectState } from '@cloudflare/workers-types'
import type { DefaultAuthEnv } from '@durable-streams/server-cloudflare'
import { StreamProcessor, type StreamChunk, type UIMessage } from '@tanstack/ai'
import { expect, it, vi } from 'vitest'
import { sqliteDoTransactions } from './fixtures/sqlite-do-storage'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<(request: Request) => Promise<Response>>(),
}))
vi.mock('@durable-streams/server-cloudflare', () => ({
  createStreamsHandler: () => mocks.fetch,
}))
import { ConversationStream } from '../../src/chat/server/conversation-stream'
import type { ProjectableConversation } from '../../src/chat/server/conversation-events'

interface State extends ProjectableConversation {
  usage: string[]
}

// An append-only log with the real protocol's producer deduplication.
function durableLog() {
  const appends: StreamChunk[][] = []
  let failure: 'rejected' | 'unacknowledged' | undefined
  mocks.fetch.mockImplementation(async (request) => {
    const headers = new Headers({ 'Stream-Next-Offset': `${appends.length}` })
    if (request.method !== 'POST') return new Response(null, { headers })
    const failed = failure
    failure = undefined
    if (failed === 'rejected') return new Response(null, { status: 503 })
    const sequence = Number(request.headers.get('Producer-Seq'))
    if (sequence < appends.length) {
      headers.set('Producer-Epoch', '0')
      headers.set('Producer-Seq', `${sequence}`)
      headers.delete('Stream-Next-Offset')
      return new Response(null, { status: 204, headers })
    }
    expect(sequence).toBe(appends.length)
    appends.push(await request.json())
    if (failed === 'unacknowledged') throw new Error('Connection lost')
    headers.set('Stream-Next-Offset', `${appends.length}`)
    return new Response(null, { headers })
  })
  return {
    appends,
    failNext: (kind: typeof failure) => {
      failure = kind
    },
  }
}

const text = (messages: UIMessage[]) =>
  messages.map((message) => [
    message.id,
    message.parts.flatMap((part) =>
      part.type === 'text' ? [part.content] : [],
    ),
  ])

it('keeps every reader current through failed appends, restarts and rollbacks', async () => {
  const db = new DatabaseSync(':memory:')
  const storage = {
    sql: {
      exec: (query: string, ...values: SQLInputValue[]) => {
        const statement = db.prepare(query)
        const rows = statement.columns().length
          ? statement.all(...values)
          : (statement.run(...values), [])
        return { toArray: () => rows }
      },
    },
    ...sqliteDoTransactions(db),
  }
  const ctx = {
    id: { toString: () => 'chat' },
    storage,
  } as unknown as DurableObjectState
  const env = {} as DefaultAuthEnv
  const log = durableLog()
  let stream = new ConversationStream<State>(ctx, env)
  // One object mutated in place, as the conversation does with its live state.
  const answer = { type: 'text' as const, content: '' }
  const state: State = {
    status: 'running',
    activeRun: 'run',
    transcriptRevision: 0,
    usage: [],
    messages: [{ id: 'answer', role: 'assistant', parts: [answer] }],
  }
  const save = () => storage.transactionSync(() => stream.enqueue(state))
  const token = () => {
    answer.content += 'word '
    state.transcriptRevision = (state.transcriptRevision ?? 0) + 1
  }
  const readers: { offset: number; snapshot: State }[] = []
  const join = async () => {
    const snapshot = await stream.snapshot()
    if (!snapshot) throw new Error('Expected a published snapshot')
    const { streamOffset, ...published } = snapshot
    readers.push({ offset: Number(streamOffset), snapshot: published })
  }

  save()
  await join()
  token()
  save()
  await join()

  // The state change is in an append the stream rejected. The owner restarts
  // before retrying, and further tokens are queued behind it.
  token()
  state.usage.push('rejected')
  save()
  log.failNext('rejected')
  await expect(stream.flush()).rejects.toThrow('Could not persist')
  stream = new ConversationStream<State>(ctx, env)
  token()
  save()
  await join()

  // The stream kept the append, but its acknowledgment was lost.
  token()
  state.usage.push('unacknowledged')
  save()
  log.failNext('unacknowledged')
  await expect(stream.flush()).rejects.toThrow('Connection lost')
  stream = new ConversationStream<State>(ctx, env)
  token()
  save()
  await join()

  // A rolled-back save must not count as sent.
  token()
  state.usage.push('rolled back once')
  expect(() =>
    storage.transactionSync(() => {
      stream.enqueue(state)
      throw new Error('Rollback')
    }),
  ).toThrow('Rollback')
  save()
  await join()
  token()
  save()
  await join()

  const { messages, transcriptRevision: _, ...expected } = state
  for (const reader of readers) {
    const processor = new StreamProcessor({
      initialMessages: reader.snapshot.messages,
    })
    let metadata: unknown = reader.snapshot
    for (const event of log.appends.slice(reader.offset).flat()) {
      processor.processChunk(event)
      if (event.type === 'STATE_SNAPSHOT') metadata = event.snapshot
    }
    expect(metadata).toMatchObject(expected)
    expect(text(processor.getMessages())).toEqual(text(messages))
  }
  expect(log.appends.every((events) => events.length > 0)).toBe(true)
  // First save plus three usage changes; the four token-only saves send none.
  expect(
    log.appends.filter((events) =>
      events.some((event) => event.type === 'STATE_SNAPSHOT'),
    ),
  ).toHaveLength(4)
  db.close()
})
