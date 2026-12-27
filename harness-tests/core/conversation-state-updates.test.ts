import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { DurableObjectState } from '@cloudflare/workers-types'
import type { DefaultAuthEnv } from '@durable-streams/server-cloudflare'
import type { StreamChunk, UIMessage } from '@tanstack/ai'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sqliteDoTransactions } from './fixtures/sqlite-do-storage'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<(request: Request) => Promise<Response>>(),
}))
vi.mock('@durable-streams/server-cloudflare', () => ({
  createStreamsHandler: () => mocks.fetch,
}))
import { ConversationStream } from '../../src/chat/server/conversation-stream'
import {
  conversationEvents,
  type ProjectableConversation,
} from '../../src/chat/server/conversation-events'
import { UsageLedger } from '../../src/chat/server/usage'
import {
  applyStateSnapshot,
  type ConversationRecords,
} from '../../src/chat/core/conversation-snapshot'

type State = ProjectableConversation &
  ConversationRecords & {
    revision: number
    note?: string
    copyOrigin?: { retryAttemptId?: string }
    resetRetry?: { attemptId: string }
  }

let seed = 1
let now = 0
let ids = 0
const logs = new Map<string, StreamChunk[][]>()
const random = () => {
  seed = (seed * 48271) % 2147483647
  return seed / 2147483647
}
const pick = (count: number) => Math.floor(random() * count)
const encoder = new TextEncoder()

beforeEach(() => {
  now = 1_800_000_000_000
  ids = 0
  logs.clear()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  // The append-only log of the real stream, with its server-sent event frames.
  mocks.fetch.mockImplementation(async (request) => {
    const url = new URL(request.url)
    const log = logs.get(url.pathname) ?? []
    logs.set(url.pathname, log)
    if (request.method === 'POST') log.push(await request.json())
    const headers = { 'Stream-Next-Offset': `${log.length}` }
    if (request.method !== 'GET') return new Response(null, { headers })
    expect(url.searchParams.has('records')).toBe(false)
    const events = log.slice(Number(url.searchParams.get('offset'))).flat()
    const bytes = encoder.encode(
      (events.length ? `event: data\ndata:${JSON.stringify(events)}\n\n` : '') +
        `event: control\ndata:{"streamNextOffset":"${log.length}"}\n\n`,
    )
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let at = 0; at < bytes.length; ) {
            const size = 1 + pick(4000)
            controller.enqueue(bytes.slice(at, at + size))
            at += size
          }
          controller.close()
        },
      }),
      { headers: { ...headers, 'Content-Length': `${bytes.length}` } },
    )
  })
})
afterEach(() => vi.restoreAllMocks())

const initial = (): State => ({
  status: 'idle',
  activeRun: null,
  revision: 0,
  messages: [],
  traces: [],
  runs: [],
})

const omitRecords = (event: StreamChunk) => {
  if (event.type !== 'STATE_SNAPSHOT') return event
  const {
    usageSteps: _,
    traces: __,
    runs: ___,
    changedRecordsOnly: ____,
    ...rest
  } = event.snapshot
  return { ...event, snapshot: rest }
}
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value))

function conversation(name: string, state = initial()) {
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
    id: { toString: () => name },
    storage,
  } as unknown as DurableObjectState
  const appends: StreamChunk[][] = []
  logs.set(`/conversations/${name}`, appends)
  const stream = new ConversationStream<State>(ctx, {} as DefaultAuthEnv)
  const ledger = new UsageLedger(ctx.storage.sql)
  const steps: ReturnType<UsageLedger['start']>[] = []
  let saved: State | undefined
  const chat = {
    state,
    appends,
    stream,
    ledger,
    steps,
    startStep() {
      steps.push(
        ledger.start(
          {
            turnId: chat.state.activeRun ?? 'background',
            workspaceId: 'workspace',
            userId: 'user',
          },
          {
            kind: pick(3) ? 'model' : 'kody',
            provider: 'included',
            operation: 'Model pass '.repeat(20),
          },
        ),
      )
    },
    trace() {
      chat.state.traces = [
        ...(chat.state.traces ?? []),
        { id: `trace-${ids++}`, time: now, kind: 'model' as const, label: 'é' },
      ].slice(-100)
    },
    token() {
      const last = chat.state.messages.at(-1)
      if (!last) return
      const [part] = last.parts
      const content = part?.type === 'text' ? part.content : ''
      chat.state.messages = [
        ...chat.state.messages.slice(0, -1),
        {
          ...last,
          parts: [
            {
              type: 'text',
              content: content + 'word "changedRecordsOnly":true ',
            },
          ],
        },
      ]
    },
    run() {
      const id = `run-${ids++}`
      const message = (role: UIMessage['role']): UIMessage => ({
        id: `${role}-${id}`,
        role,
        parts: [{ type: 'text', content: id }],
      })
      chat.state.messages = [
        ...chat.state.messages,
        message('user'),
        message('assistant'),
      ].slice(-6)
      chat.state.status = 'running'
      chat.state.activeRun = id
      chat.state.runs = [
        {
          id,
          identity: {
            userId: 'user',
            workspaceId: 'workspace',
            botId: 'bot',
            conversationId: name,
          },
          mode: 'assistant' as const,
          origin: { kind: 'user' as const, messageId: id },
          status: 'running' as const,
          createdAt: now,
          updatedAt: now,
        },
        ...(chat.state.runs ?? []),
      ]
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
        .slice(0, 20)
    },
    settle() {
      chat.state.runs = chat.state.runs?.map((item) =>
        item.id === chat.state.activeRun
          ? { ...item, status: 'completed' as const, completedAt: now }
          : item,
      )
      chat.state.status = pick(4) ? 'idle' : 'error'
      chat.state.activeRun = null
    },
    // A reset clears everything except the usage and the runs.
    reset() {
      const attemptId = chat.state.copyOrigin?.retryAttemptId
      chat.state = {
        ...initial(),
        revision: chat.state.revision,
        runs: chat.state.runs,
        ...(attemptId ? { resetRetry: { attemptId } } : {}),
      }
    },
    async save() {
      chat.state.revision++
      chat.state.usageSteps = ledger.list()
      storage.transactionSync(() => stream.enqueue(chat.state))
      await stream.flush()
      // Everything except the three lists is what the full format sends.
      const expected = json(conversationEvents(saved, chat.state, name))
      expect(appends.at(-1)?.map(omitRecords)).toEqual(
        expected.map(omitRecords),
      )
      saved = json(chat.state)
    },
  }
  return chat
}
type Conversation = ReturnType<typeof conversation>

const plain = (value: unknown) => {
  const {
    messages: _,
    toolStates: __,
    ...state
  } = json(value) as State & {
    toolStates?: unknown
  }
  return state
}

/** A tab. Tabs from before this format do not send `records`, and replace their
 * state with every snapshot. */
class Tab {
  offset = ''
  base = ''
  held = initial()
  missed = false
  constructor(
    public chat: Conversation,
    public current: boolean,
  ) {}
  async open() {
    const history = await this.chat.stream.snapshot()
    if (!history) throw new Error('Expected a published snapshot')
    const { streamOffset, ...held } = history
    this.held = held
    this.offset = this.base = streamOffset
    return this
  }
  apply(events: StreamChunk[]) {
    for (const event of events)
      if (event.type === 'STATE_SNAPSHOT') {
        this.missed = false
        this.held = this.current
          ? applyStateSnapshot<State>(this.held, event.snapshot)
          : event.snapshot
      }
  }
  /** One connection, up to the end of the log. */
  async connect(loseTail = false) {
    const response = await this.chat.stream.read(
      `?offset=${this.offset}&live=sse` +
        (this.current ? `&records=${this.base}` : ''),
    )
    const text = await response.text()
    const length = response.headers.get('Content-Length')
    if (length) expect(encoder.encode(text)).toHaveLength(Number(length))
    const data = text.match(/^event: data\ndata:(.*)$/m)?.[1]
    const events: StreamChunk[] = data ? JSON.parse(data) : []
    this.offset = response.headers.get('Stream-Next-Offset') ?? ''
    // The stream client can move its offset and then drop the rest of a batch.
    const kept = loseTail ? events.slice(0, pick(events.length + 1)) : events
    this.apply(kept)
    this.missed ||= events
      .slice(kept.length)
      .some((event) => event.type === 'STATE_SNAPSHOT')
    return { events, bytes: text.length }
  }
}

async function longConversation() {
  const chat = conversation('long')
  for (let i = 0; i < 100; i++) {
    now += 1000
    chat.run()
    chat.trace()
    chat.startStep()
    chat.steps.at(-1)?.finish('succeeded')
    chat.settle()
  }
  await chat.save()
  return chat
}

it('does not resend unchanged usage steps, traces and runs during a run', async () => {
  const chat = await longConversation()
  const full = JSON.stringify(chat.state).length
  const from = chat.appends.length
  const tab = await new Tab(chat, true).open()

  now += 1000
  chat.run()
  await chat.save()
  for (let pass = 0; pass < 5; pass++) {
    chat.startStep()
    chat.trace()
    await chat.save()
    chat.steps.at(-1)?.finish('succeeded')
    await chat.save()
  }
  for (const events of chat.appends.slice(from))
    expect(JSON.stringify(events).length).toBeLessThan(full / 10)
  // A page that just loaded its history receives them as they are.
  expect((await tab.connect()).bytes).toBeLessThan(full)
  expect(plain(tab.held)).toEqual(plain(chat.state))

  // The end of a run is complete.
  chat.settle()
  await chat.save()
  const last = new Tab(chat, false)
  last.apply(chat.appends.at(-1) ?? [])
  expect(plain(last.held)).toEqual(plain(chat.state))
})

it('sends only full lists to a tab from before this format', async () => {
  const chat = await longConversation()
  const tab = await new Tab(chat, false).open()
  now += 1000
  chat.run()
  await chat.save()
  await tab.connect()
  chat.startStep()
  await chat.save()
  await tab.connect()
  expect(tab.held.status).toBe('running')
  expect(tab.held.usageSteps).toHaveLength(100)
  expect(tab.held).not.toHaveProperty('changedRecordsOnly')
  expect(plain(tab.held)).toEqual(plain(chat.state))
})

it('repairs lists with a missed update as soon as a tab reconnects', async () => {
  const chat = await longConversation()
  const tab = await new Tab(chat, true).open()
  now += 1000
  chat.run()
  chat.startStep()
  await chat.save()
  tab.offset = `${chat.appends.length}` // Read, but never applied.
  for (let i = 0; i < 2; i++) {
    chat.trace()
    await chat.save()
  }
  const { events } = await tab.connect()
  expect(plain(tab.held)).toEqual(plain(chat.state))
  // Only the first snapshot of the connection is full.
  expect(
    events.map((event) =>
      event.type === 'STATE_SNAPSHOT' ? event.snapshot.usageSteps.length : 0,
    ),
  ).toEqual([100, 0])
})

it('does not bring back records that left the list when a tab catches up', async () => {
  const chat = await longConversation()
  // The two oldest steps and traces of the full lists start at the same time.
  now += 1000
  const trace = (id: string) => ({
    id,
    time: now,
    kind: 'model' as const,
    label: id,
  })
  chat.state.traces = [trace('a'), trace('b')]
  chat.startStep()
  chat.startStep()
  const oldest = chat.steps.at(-2)
  for (let i = 0; i < 98; i++) {
    now += 1000
    chat.startStep()
    chat.trace()
  }
  chat.run()
  await chat.save()
  const tab = await new Tab(chat, true).open()
  chat.state.note = 'online'
  await chat.save()
  await tab.connect()

  // While the tab is offline, the oldest ones change and then leave the lists.
  chat.state.note = 'offline'
  await chat.save()
  oldest?.finish('succeeded')
  chat.state.traces = chat.state.traces?.map((item) =>
    item.id === 'a' ? { ...item, detail: 'changed' } : item,
  )
  await chat.save()
  now += 1000
  chat.startStep()
  chat.trace()
  await chat.save()
  await tab.connect()
  expect(tab.held.status).toBe('running')
  expect(plain(tab.held)).toEqual(plain(chat.state))
})

// One test per seed, so each has the full time limit on a slow CI machine.
it.each([1, 2, 3])(
  'gives every reader the same state as the full format, from any offset (seed %i)',
  async (start) => {
    seed = start
    const chats = [conversation(`chat-${start}`)]
    await chats[0].save()
    const tabs: Tab[] = []
    for (let change = 0; change < 400; change++) {
      now += pick(3)
      const chat = chats[pick(chats.length)]
      const action = pick(24)
      if (chat.state.status !== 'running') {
        if (action < 16) chat.run()
        else if (action === 16) chat.reset()
        else if (action < 20 && chats.length < 4) {
          // A copy, or the copy that a retry runs in, is a new conversation
          // with the messages. The original stays open and keeps changing.
          const copy = conversation(`copy-${start}-${chats.length}`, {
            ...initial(),
            messages: json(chat.state.messages),
            copyOrigin: pick(2) ? { retryAttemptId: `retry-${ids++}` } : {},
          })
          chats.push(copy)
          await copy.save()
        } else chat.state.note = `note ${change}`
      } else if (action < 5) chat.startStep()
      else if (action < 10)
        // Not always the newest one: background work overlaps the reply.
        chat.steps.at(-1 - pick(4))?.finish('succeeded')
      else if (action < 13) chat.trace()
      else if (action < 18) chat.token()
      else if (action === 18) chat.ledger.interrupt()
      else if (action === 19) chat.state.note = undefined
      else if (action === 20) {
        // A reset and the next run can reach the stream in one save.
        chat.settle()
        chat.reset()
        chat.run()
      } else if (action === 21) chat.settle()
      await chat.save()

      if (pick(8) === 0) {
        tabs.push(await new Tab(chat, pick(3) > 0).open())
        if (tabs.length > 8) tabs.splice(pick(8), 1)
      }
      for (const tab of tabs) {
        // Connected, or offline for a while and then resumed.
        if (pick(3)) continue
        await tab.connect(pick(8) === 0)
        if (!tab.missed) expect(plain(tab.held)).toEqual(plain(tab.chat.state))
      }
    }
    for (const chat of chats) {
      if (chat.state.status === 'running') chat.settle()
      chat.state.note = 'done'
      await chat.save()
    }
    // Every tab ends current, also when it reads its stream again from the start.
    for (const again of [false, true])
      for (const tab of tabs) {
        if (again) tab.offset = '0'
        await tab.connect()
        expect(plain(tab.held)).toEqual(plain(tab.chat.state))
      }
  },
)
