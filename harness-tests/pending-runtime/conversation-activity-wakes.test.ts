import { afterEach, expect, it, vi } from 'vitest'
const copy = vi.hoisted(() => ({
  imported: vi.fn(),
  operation: vi.fn(),
  beforeConfirm: vi.fn(async () => {}),
}))
vi.mock(
  '../../src/chat/server/conversation-copy-storage',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../src/chat/server/conversation-copy-storage')
    >()),
    importedState: copy.imported,
  }),
)
vi.mock(
  '../../src/chat/server/conversation-copy-worker',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../src/chat/server/conversation-copy-worker')
    >()),
    getAuthorizedCopyOperation: copy.operation,
  }),
)
vi.mock(
  '../../src/chat/server/conversation-database',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('../../src/chat/server/conversation-database')
      >()
    return {
      ...original,
      confirmCopyActivityPublication: async (
        input: Parameters<typeof original.confirmCopyActivityPublication>[0],
      ) => {
        await copy.beforeConfirm()
        return original.confirmCopyActivityPublication(input)
      },
    }
  },
)
import { conversationHarness } from './fixtures/conversation-runtime'

const identity = {
  workspaceId: 'w',
  userId: '00000000-0000-4000-8000-000000000001',
  botId: 'b',
  conversationId: 'main-conversation',
}
afterEach(() => vi.restoreAllMocks())

async function setup(saved: Record<string, unknown> = {}) {
  const h = await conversationHarness({ identity, ...saved })
  const publish = vi.fn(
    async (_workspaceId: string): Promise<unknown> => undefined,
  )
  Object.assign(h.env, { WORKSPACE_SYNC: { getByName: () => ({ publish }) } })
  // Starting an instance saves once. Take that wake here, with the binding set.
  const c = await h.reconstruct()
  expect(publish).toHaveBeenCalledExactlyOnceWith('w')
  publish.mockClear()
  const save = async () => {
    await c['save']()
    await h.settle()
  }
  /** What streaming does: the answer grows, the sidebar projection does not. */
  const saveText = async (content: string) => {
    c['state'].messages = [
      { id: 'answer', role: 'assistant', parts: [{ type: 'text', content }] },
    ]
    await save()
  }
  const eventVersion = async () => {
    const [row] =
      await h.db`SELECT event_version::int AS version FROM chat_conversation_activity WHERE conversation_id='main-conversation'`
    return row?.version
  }
  const pauseQueue = (paused: boolean) => {
    c['state'].queue = { version: 0, items: [], paused }
  }
  return { ...h, c, publish, save, saveText, eventVersion, pauseQueue }
}

it('wakes the sidebar for activity changes but not for streamed text', async () => {
  const h = await setup()
  for (let i = 0; i < 20; i++) await h.saveText('a'.repeat(i + 1))
  expect(h.publish).not.toHaveBeenCalled()

  h.pauseQueue(true)
  await h.save()
  expect(h.publish).toHaveBeenCalledOnce()
  await h.saveText('more')
  expect(h.publish).toHaveBeenCalledOnce()
})

it('retries a failed wake on the next save without a new activity row', async () => {
  const h = await setup()
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  h.publish.mockRejectedValueOnce(new Error('Workspace object unavailable'))
  h.pauseQueue(true)
  await h.save()
  expect(error).toHaveBeenCalledOnce()
  const version = await h.eventVersion()

  await h.saveText('ab')
  expect(h.publish).toHaveBeenCalledTimes(2)
  expect(await h.eventVersion()).toBe(version)
  await h.saveText('abc')
  expect(h.publish).toHaveBeenCalledTimes(2)
})

it('wakes for a row that a direct outbox flush already drained', async () => {
  const h = await setup()
  h.pauseQueue(true)
  h.c['persistState']()
  await h.c['activityOutbox'].flush()
  expect(h.publish).not.toHaveBeenCalled()
  await h.save()
  expect(h.publish).toHaveBeenCalledOnce()
})

it.each(['save', 'direct flush'])(
  'wakes again for activity that arrives during a wake through a %s',
  async (path) => {
    const h = await setup()
    let release = () => {}
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    h.publish.mockImplementationOnce(() => blocked)
    try {
      h.pauseQueue(true)
      await h.c['save']()
      await vi.waitFor(() => expect(h.publish).toHaveBeenCalledOnce())
      h.pauseQueue(false)
      if (path === 'save') await h.c['save']()
      else {
        h.c['persistState']()
        await h.c['activityOutbox'].flush()
      }
      expect(h.publish).toHaveBeenCalledOnce()
    } finally {
      release()
    }
    await h.settle()
    if (path === 'direct flush') await h.save()
    expect(h.publish).toHaveBeenCalledTimes(2)
  },
)

it('wakes once from a new instance in case the last one stopped before waking', async () => {
  const h = await setup()
  const restored = await h.reconstruct()
  for (let i = 0; i < 3; i++) {
    await restored['save']()
    await h.settle()
  }
  expect(h.publish).toHaveBeenCalledOnce()
})

it('wakes after an activated copy is marked as read', async () => {
  const h = await setup({
    copyOrigin: { operationId: 'copy', kind: 'copy', copiedAt: 1 },
    copyActivated: false,
  })
  copy.imported.mockReturnValue({ identity, manifest: { messageCount: 3 } })
  copy.operation.mockResolvedValue({
    status: 'ready',
    target_conversation_id: 'main-conversation',
  })
  // Finish the first wake, so only a later one can include the read mark.
  copy.beforeConfirm.mockImplementationOnce(h.settle)
  const unread: boolean[] = []
  h.publish.mockImplementation(async () => {
    const [row] =
      await h.db`SELECT read_version<event_version AS unread FROM chat_conversation_activity WHERE conversation_id='main-conversation'`
    unread.push(row.unread)
  })
  await h.c.activateCopy('copy')
  await h.settle()
  expect(unread).toEqual([true, false])
})
