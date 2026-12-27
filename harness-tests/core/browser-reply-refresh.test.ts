import { afterEach, expect, it, vi } from 'vitest'
import { fetchBootstrap } from '../../src/chat/client/bootstrap'
import { createWorkspaceCollections } from '../../src/chat/client/workspace-collections'
import type { WorkspaceBot } from '../../src/chat/core/bot-workspace'
import {
  workspaceCommit,
  type WorkspaceCommit,
  type WorkspaceProjection,
} from '../../src/chat/core/workspace-sync'

const transport = vi.hoisted(() => ({
  deliver: undefined as ((batch: unknown) => Promise<void>) | undefined,
  drop: undefined as ((error: Error) => void) | undefined,
}))
vi.mock('@durable-streams/client', () => ({
  DurableStream: class {
    async stream() {
      return {
        subscribeJson(deliver: typeof transport.deliver) {
          transport.deliver = deliver
          return () => {}
        },
        closed: new Promise((_, reject) => (transport.drop = reject)),
      }
    }
  },
}))

const bot = (id: string): WorkspaceBot => ({
  id,
  workspace_id: 'workspace',
  name: `Conversation ${id}`,
  purpose: '',
  parent_id: null,
  created_at: 1,
  updated_at: 1,
  version: 0,
  archived_at: null,
  deleted_at: null,
  pinned: false,
  section_id: null,
  position: 0,
  tags: [],
})
const state = (count = 2): WorkspaceProjection => ({
  workspaceId: 'workspace',
  userId: 'viewer',
  bots: Array.from({ length: count }, (_, index) => bot(String(index))),
  sections: [],
  activity: {},
})
let release: (() => void) | undefined
async function open(server = state(), userId = 'viewer') {
  vi.useFakeTimers()
  const paths: string[] = []
  let bytes = 0
  const answer = (path: string) => {
    if (path === 'workspace-sync/snapshot')
      return {
        protocol: 1,
        generation: 'epoch',
        version: 0,
        offset: '0',
        state: server,
      }
    const account = { user: { id: userId }, usage: 7 }
    if (path === 'bootstrap?list=omit') return account
    const { bots, sections, activity } = server
    return { ...account, bots, sections, activity }
  }
  const request = async (path: string) => {
    paths.push(path)
    const body = JSON.stringify(answer(path))
    bytes += body.length
    return JSON.parse(body)
  }
  const store = createWorkspaceCollections({
    request,
    initial: state(server.bots.length),
    streamUrl: 'http://fixture/workspace-sync/stream',
  })
  release = store.retain()
  await vi.waitFor(() => expect(transport.deliver).toBeDefined())
  paths.length = 0
  bytes = 0
  return {
    store,
    paths,
    size: () => bytes,
    deliver: (items: WorkspaceCommit[]) => transport.deliver!({ items }),
    reload: () => fetchBootstrap(request, store),
  }
}
afterEach(async () => {
  release?.()
  await vi.advanceTimersByTimeAsync(0)
  transport.deliver = transport.drop = undefined
  vi.useRealTimers()
})

it('loads the same few bytes for any number of conversations while live', async () => {
  const sizes: number[] = []
  for (const count of [10, 1000]) {
    const { deliver, reload, paths, size } = await open(state(count))
    await deliver([])
    const data = await reload()
    expect(paths).toEqual(['bootstrap?list=omit'])
    expect(data.usage).toBe(7)
    expect(data.bots).toHaveLength(count)
    sizes.push(size())
    release?.()
    transport.deliver = undefined
  }
  expect(sizes[1]).toBe(sizes[0])
})

const section = { id: 'one', name: 'One', version: 0, position: 0 }
it.each<[string, (next: WorkspaceProjection) => void]>([
  ['rename', (next) => (next.bots[0].name = 'Renamed')],
  ['avatar', (next) => (next.bots[0].avatar = '🦊')],
  ['archive', (next) => (next.bots[0].archived_at = 5)],
  ['delete', (next) => (next.bots[0].deleted_at = 5)],
  ['pin', (next) => (next.bots[0].pinned = true)],
  ['tags', (next) => (next.bots[0].tags = ['work'])],
  ['new conversation', (next) => next.bots.push(bot('new'))],
  [
    'section',
    (next) => {
      next.sections.push(section)
      next.bots[0].section_id = section.id
    },
  ],
])('keeps a streamed %s in the reloaded data', async (_name, change) => {
  const { deliver, reload, paths } = await open()
  const next = state()
  change(next)
  await deliver([workspaceCommit(state(), next, 'epoch', 1)])
  const { bots, sections, activity } = await reload()
  expect({ bots, sections, activity }).toEqual({
    bots: next.bots,
    sections: next.sections,
    activity: next.activity,
  })
  expect(paths).toEqual(['bootstrap?list=omit'])
})

it('loads the whole list when the stream is silent, dropped or not open yet', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { store, deliver, reload, paths } = await open()
  expect(store.isLive()).toBe(false)
  await reload()
  await deliver([])
  expect(store.isLive()).toBe(true)
  await vi.advanceTimersByTimeAsync(5000)
  expect(store.isLive()).toBe(false)
  await reload()
  await deliver([])
  transport.drop!(new Error('Dropped'))
  await vi.waitFor(() => expect(store.getStatus().error).not.toBeNull())
  expect(store.isLive()).toBe(false)
  await reload()
  expect(paths.filter((path) => path.startsWith('bootstrap'))).toEqual([
    'bootstrap',
    'bootstrap',
    'bootstrap',
  ])
})

it('loads the workspace after a reply only when the stream does not stay live', async () => {
  const { store, deliver, paths } = await open()
  await deliver([])
  const quiet = store.refreshUnlessLive()
  await vi.advanceTimersByTimeAsync(2000)
  await deliver([])
  await vi.advanceTimersByTimeAsync(3000)
  await quiet
  expect(paths).toEqual([])

  // The stream stops just before the reply ends, so it still looks live.
  const stopped = store.refreshUnlessLive()
  await vi.advanceTimersByTimeAsync(5000)
  await stopped
  expect(paths).toEqual(['workspace-sync/snapshot'])

  await vi.advanceTimersByTimeAsync(5000)
  await store.refreshUnlessLive()
  expect(paths).toHaveLength(2)
})

it('does not give one account the list of another', async () => {
  const { deliver, reload, paths } = await open(state(), 'someone-else')
  await deliver([])
  expect((await reload()).user.id).toBe('someone-else')
  expect(paths).toEqual(['bootstrap?list=omit', 'bootstrap'])
})
