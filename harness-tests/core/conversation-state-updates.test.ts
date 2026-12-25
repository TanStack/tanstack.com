import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { DurableObjectState } from '@cloudflare/workers-types'
import type { DefaultAuthEnv } from '@durable-streams/server-cloudflare'
import type { StreamChunk } from '@tanstack/ai'
import { afterEach, expect, it, vi } from 'vitest'
import { sqliteDoTransactions } from './fixtures/sqlite-do-storage'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<(request: Request) => Promise<Response>>(),
}))
vi.mock('@durable-streams/server-cloudflare', () => ({
  createStreamsHandler: () => mocks.fetch,
}))
import { ConversationStream } from '../../src/chat/server/conversation-stream'
import type { ProjectableConversation } from '../../src/chat/server/conversation-events'
import { UsageLedger } from '../../src/chat/server/usage'
import {
  applyStateSnapshot,
  type ConversationRecords,
} from '../../src/chat/core/conversation-snapshot'

type State = ProjectableConversation &
  ConversationRecords & { revision: number; note?: string }

afterEach(() => vi.restoreAllMocks())

function conversation(seed = 1) {
  const random = () => {
    seed = (seed * 48271) % 2147483647
    return seed / 2147483647
  }
  const pick = (count: number) => Math.floor(random() * count)
  let now = 1_800_000_000_000
  let ids = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now)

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
  const appends: StreamChunk[][] = []
  mocks.fetch.mockImplementation(async (request) => {
    if (request.method === 'POST') appends.push(await request.json())
    return new Response(null, {
      headers: { 'Stream-Next-Offset': `${appends.length}` },
    })
  })
  const stream = new ConversationStream<State>(ctx, {} as DefaultAuthEnv)
  const ledger = new UsageLedger(ctx.storage.sql)
  const steps: ReturnType<UsageLedger['start']>[] = []
  const state: State = {
    status: 'idle',
    activeRun: null,
    revision: 0,
    messages: [],
    traces: [],
    runs: [],
  }
  const startStep = () => {
    steps.push(
      ledger.start(
        {
          turnId: state.activeRun ?? 'background',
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
  }
  const trace = () => {
    state.traces = [
      ...(state.traces ?? []),
      { id: `trace-${ids++}`, time: now, kind: 'model' as const, label: 'x' },
    ].slice(-100)
  }
  const run = () => {
    const id = `run-${ids++}`
    state.status = 'running'
    state.activeRun = id
    state.runs = [
      {
        id,
        identity: {
          userId: 'user',
          workspaceId: 'workspace',
          botId: 'bot',
          conversationId: 'chat',
        },
        mode: 'assistant' as const,
        origin: { kind: 'user' as const, messageId: id },
        status: 'running' as const,
        createdAt: now,
        updatedAt: now,
      },
      ...(state.runs ?? []),
    ]
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
      .slice(0, 20)
  }
  const settle = () => {
    state.runs = state.runs?.map((item) =>
      item.id === state.activeRun
        ? { ...item, status: 'completed' as const, completedAt: now }
        : item,
    )
    state.status = pick(4) ? 'idle' : 'error'
    state.activeRun = null
  }
  const save = async () => {
    state.revision++
    state.usageSteps = ledger.list()
    storage.transactionSync(() => stream.enqueue(state))
    await stream.flush()
  }
  return {
    appends,
    pick,
    ledger,
    steps,
    state,
    stream,
    startStep,
    trace,
    run,
    settle,
    save,
    tick: (ms: number) => (now += ms),
  }
}

const plain = (value: unknown) => {
  const {
    messages: _,
    toolStates: __,
    ...state
  } = JSON.parse(JSON.stringify(value))
  return state
}

function read(events: StreamChunk[], held: State, current = true) {
  for (const event of events)
    if (event.type === 'STATE_SNAPSHOT') {
      // A tab from before this format replaces its state with the snapshot.
      const snapshot = event.snapshot as State
      held = current ? applyStateSnapshot(held, snapshot) : snapshot
    }
  return held
}

it('does not resend unchanged usage steps, traces and runs during a run', async () => {
  const chat = conversation()
  for (let i = 0; i < 100; i++) {
    chat.tick(1000)
    chat.run()
    chat.trace()
    chat.startStep()
    chat.steps.at(-1)?.finish('succeeded')
    chat.settle()
  }
  await chat.save()
  const full = JSON.stringify(chat.state).length
  const from = chat.appends.length

  chat.tick(1000)
  chat.run()
  await chat.save()
  for (let pass = 0; pass < 5; pass++) {
    chat.startStep()
    chat.trace()
    await chat.save()
    chat.steps.at(-1)?.finish('succeeded')
    await chat.save()
  }
  const sent = chat.appends.slice(from)
  expect(sent).toHaveLength(11)
  for (const events of sent)
    expect(JSON.stringify(events).length).toBeLessThan(full / 10)

  // The end of the run is complete, also for tabs that replace their state.
  chat.settle()
  await chat.save()
  const last = chat.appends.at(-1) ?? []
  const empty: State = {
    status: 'running',
    activeRun: null,
    revision: 0,
    messages: [],
  }
  expect(plain(read(last, empty, false))).toEqual(plain(chat.state))
})

it('gives every reader the same state as the full list, from any offset', async () => {
  for (let seed = 1; seed <= 3; seed++) {
    const chat = conversation(seed)
    await chat.save()
    const published = [plain(chat.state)]
    const readers: { at: number; held: State; missed: boolean }[] = []
    const old: { at: number; held: State }[] = []
    for (let change = 0; change < 300; change++) {
      chat.tick(chat.pick(3))
      const action = chat.pick(20)
      if (chat.state.status !== 'running') {
        if (action < 15) chat.run()
        // A reset clears the traces but keeps the usage.
        else if (action === 15) chat.state.traces = []
        else chat.state.note = `note ${change}`
      } else if (action < 6) chat.startStep()
      else if (action < 11)
        // Not always the newest one: background work overlaps the reply.
        chat.steps.at(-1 - chat.pick(4))?.finish('succeeded')
      else if (action < 15) chat.trace()
      else if (action === 15) chat.ledger.interrupt()
      else if (action === 16) chat.state.note = undefined
      else if (action === 17) {
        // A reset and the next run can reach the stream in one save.
        chat.state.traces = []
        chat.settle()
        chat.run()
      } else if (action === 18) chat.settle()
      await chat.save()
      published.push(plain(chat.state))

      if (chat.pick(10) === 0) {
        const history = await chat.stream.snapshot()
        if (!history) throw new Error('Expected a published snapshot')
        const { streamOffset, ...held } = history
        readers.push({ at: Number(streamOffset), held, missed: false })
        old.push({ at: Number(streamOffset), held })
        if (readers.length > 6) readers.splice(chat.pick(6), 1)
        if (old.length > 3) old.shift()
      }
      for (const reader of readers) {
        // Connected, or offline for a while and then resumed.
        if (chat.pick(3)) continue
        const events = chat.appends.slice(reader.at)
        const missed = events.length > 1 && chat.pick(10) === 0
        // A connection that restarts inside a batch can lose the rest of it.
        reader.held = read(
          (missed ? events.slice(1) : events).flat(),
          reader.held,
        )
        reader.at = chat.appends.length
        reader.missed ||= missed
        if (chat.state.status !== 'running') reader.missed = false
        if (!reader.missed)
          expect(plain(reader.held)).toEqual(published[reader.at - 1])
      }
      if (chat.state.status === 'running') continue
      for (const reader of old) {
        reader.held = read(
          chat.appends.slice(reader.at).flat(),
          reader.held,
          false,
        )
        reader.at = chat.appends.length
        expect(plain(reader.held)).toEqual(plain(chat.state))
      }
    }
    // Reading the whole stream again, with or without the state already held.
    chat.settle()
    await chat.save()
    for (const reader of [...readers, { held: readers[0].held }])
      expect(plain(read(chat.appends.flat(), reader.held))).toEqual(
        plain(chat.state),
      )
  }
})
