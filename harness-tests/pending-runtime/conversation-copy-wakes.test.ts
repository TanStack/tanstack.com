import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const resume = vi.hoisted(() =>
  vi.fn<
    typeof import('../../src/chat/server/conversation-copy-worker').resumeConversationCopies
  >(),
)
vi.mock(
  '../../src/chat/server/conversation-copy-worker',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../src/chat/server/conversation-copy-worker')
    >()),
    resumeConversationCopies: resume,
  }),
)
import { conversationHarness } from './fixtures/conversation-runtime'

const identity = {
  workspaceId: 'w',
  userId: '00000000-0000-4000-8000-000000000001',
  botId: 'b',
  conversationId: 'main-conversation',
}
beforeEach(() => {
  resume.mockReset().mockResolvedValue({ pending: false })
})
afterEach(() => {
  vi.restoreAllMocks()
})

async function setup() {
  const h = await conversationHarness({ identity })
  const { storage } = h.ctx
  /** Cloudflare clears the alarm before it calls the handler. */
  const fire = async (c = h.c) => {
    await storage.deleteAlarm()
    await c.alarm()
    await h.settle()
  }
  return { ...h, fire, getAlarm: storage.getAlarm }
}

it('checks once for two close alarms and leaves no alarm when nothing is pending', async () => {
  const h = await setup()
  await h.fire()
  await h.fire()
  expect(resume).toHaveBeenCalledOnce()
  expect(await h.getAlarm()).toBeNull()
})

it('checks again 30 seconds later', async () => {
  const h = await setup()
  await h.fire()
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + 30_000)
  await h.fire()
  expect(resume).toHaveBeenCalledTimes(2)
})

it('checks on the next alarm after a copy wake', async () => {
  const h = await setup()
  await h.fire()
  await h.c.wakeCopies()
  expect(await h.getAlarm()).not.toBeNull()
  await h.fire()
  expect(resume).toHaveBeenCalledTimes(2)
})

it.each(['nothing pending', 'a later copy', 'a failure'])(
  'keeps a copy wake that arrives during a check with %s',
  async (outcome) => {
    const h = await setup()
    resume.mockImplementationOnce(async () => {
      await h.c.wakeCopies()
      if (outcome === 'a failure') throw new Error('Database unavailable')
      return outcome === 'a later copy'
        ? { pending: true, nextWakeAt: Date.now() + 10_000 }
        : { pending: false }
    })
    await h.fire()
    expect(await h.getAlarm()).toBeLessThanOrEqual(Date.now() + 1)
    await h.fire()
    expect(resume).toHaveBeenCalledTimes(2)
    expect(await h.getAlarm()).toBeNull()
  },
)

it('restores the alarm of a pending copy after a skipped check', async () => {
  const h = await setup()
  const nextWakeAt = Date.now() + 10_000
  resume.mockResolvedValue({ pending: true, nextWakeAt })
  await h.fire()
  expect(await h.getAlarm()).toBe(nextWakeAt)
  await h.fire()
  expect(resume).toHaveBeenCalledOnce()
  expect(await h.getAlarm()).toBe(nextWakeAt)
})

it('keeps checking while a copy is registered but not visible yet', async () => {
  const h = await setup()
  const registerUntil = Date.now() + 10_000
  await h.c.wakeCopies({ operationId: crypto.randomUUID(), registerUntil })
  await h.fire()
  const next = Number(await h.getAlarm())
  expect(next).toBeGreaterThan(Date.now())
  expect(next).toBeLessThan(registerUntil)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(next)
  await h.fire()
  expect(resume).toHaveBeenCalledTimes(2)
  clock.mockReturnValue(registerUntil)
  await h.fire()
  expect(resume).toHaveBeenCalledTimes(3)
  expect(await h.getAlarm()).toBeNull()
})

it('keeps a retry alarm after a failed check', async () => {
  const h = await setup()
  resume.mockRejectedValueOnce(new Error('Database unavailable'))
  await h.fire()
  await h.fire()
  expect(resume).toHaveBeenCalledOnce()
  const retry = await h.getAlarm()
  expect(retry).toBeGreaterThan(Date.now())
  vi.spyOn(Date, 'now').mockReturnValue(Number(retry))
  await h.fire()
  expect(resume).toHaveBeenCalledTimes(2)
  expect(await h.getAlarm()).toBeNull()
})

it('checks on the first alarm of a new instance', async () => {
  const h = await setup()
  await h.fire()
  await h.fire(await h.reconstruct())
  expect(resume).toHaveBeenCalledTimes(2)
})
