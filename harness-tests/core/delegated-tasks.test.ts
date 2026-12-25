import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  environmentManager,
  QueryClient,
  QueryObserver,
  type UseQueryOptions,
} from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  DelegatedTasksSnapshot,
  DelegatedTaskView,
} from '../../src/chat/core/delegated-task-view'
import { conversationDestination } from '../../src/chat/core/conversation-destination'
const captured = vi.hoisted(
  (): { options?: UseQueryOptions<DelegatedTasksSnapshot> } => ({}),
)
// Capture the hook's real options, then run them through a real observer.
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery: (options: UseQueryOptions<DelegatedTasksSnapshot>) => {
    captured.options = options
    return { data: undefined, error: null, refetch: vi.fn() }
  },
}))
import { useDelegatedTasks } from '../../src/chat/components/DelegatedTasks'
const destination = conversationDestination(
  {
    userId: 'owner',
    workspaceId: 'private',
    botId: 'bot',
    mainConversationId: 'conversation',
  },
  {
    userId: 'owner',
    workspaceId: 'private',
    botId: 'bot',
    conversationId: 'conversation',
  },
)
const item = (status: DelegatedTaskView['status']): DelegatedTaskView => ({
  id: 'child',
  conversationId: 'child-conversation',
  objective: 'Check the docs',
  status,
  observedAt: 1,
})
type Input = { visible?: boolean; active: boolean; delegating: boolean }
function hookOptions({ visible = true, active, delegating }: Input) {
  function Probe() {
    useDelegatedTasks({
      destination,
      taskId: 'task',
      visible,
      active,
      delegating,
    })
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  if (!captured.options) throw new Error('The hook did not create a query.')
  return captured.options
}
let items: DelegatedTaskView[]
let client: QueryClient
const fetchTasks = vi.fn<typeof fetch>()
let unsubscribe = () => {}
function observe(input: Input) {
  const observer = new QueryObserver(
    client,
    client.defaultQueryOptions(hookOptions(input)),
  )
  unsubscribe = observer.subscribe(() => {})
  return {
    observer,
    update: (next: Input) =>
      observer.setOptions(client.defaultQueryOptions(hookOptions(next))),
  }
}
beforeEach(() => {
  vi.useFakeTimers()
  environmentManager.setIsServer(() => false)
  items = []
  // Match the app's default stale time.
  client = new QueryClient({
    defaultOptions: { queries: { staleTime: 1000 * 60 * 5 } },
  })
  fetchTasks.mockReset()
  fetchTasks.mockImplementation(async () =>
    Response.json({ taskId: 'task', waiting: false, items }),
  )
  vi.stubGlobal('fetch', fetchTasks)
})
afterEach(() => {
  unsubscribe()
  client.clear()
  environmentManager.setIsServer(() => typeof window === 'undefined')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
it('loads once and does not poll while a turn runs without delegating', async () => {
  observe({ active: true, delegating: false })
  await vi.advanceTimersByTimeAsync(59_000)
  expect(fetchTasks).toHaveBeenCalledTimes(1)
})
it('polls once the running turn delegates', async () => {
  const { update } = observe({ active: true, delegating: false })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(fetchTasks).toHaveBeenCalledTimes(1)
  update({ active: true, delegating: true })
  await vi.advanceTimersByTimeAsync(6_000)
  expect(fetchTasks).toHaveBeenCalledTimes(4)
})
it('retries a failed load while the turn runs, then stops', async () => {
  fetchTasks.mockRejectedValueOnce(new Error('Offline'))
  const { observer } = observe({ active: true, delegating: false })
  await vi.advanceTimersByTimeAsync(1_000)
  expect(observer.getCurrentResult().status).toBe('error')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(observer.getCurrentResult().status).toBe('success')
  expect(fetchTasks).toHaveBeenCalledTimes(2)
})
it('polls an unsettled task while idle until it settles', async () => {
  items = [item('admitted')]
  observe({ active: false, delegating: false })
  await vi.advanceTimersByTimeAsync(5_000)
  expect(fetchTasks).toHaveBeenCalledTimes(3)
  items = [item('settled')]
  await vi.advanceTimersByTimeAsync(20_000)
  expect(fetchTasks).toHaveBeenCalledTimes(4)
})
it('does not load or poll while hidden', async () => {
  observe({ visible: false, active: true, delegating: true })
  await vi.advanceTimersByTimeAsync(20_000)
  expect(fetchTasks).not.toHaveBeenCalled()
})
it('loads a settled task when the turn ends, because the key changes with active', async () => {
  const { observer, update } = observe({ active: true, delegating: false })
  await vi.advanceTimersByTimeAsync(1_000)
  expect(observer.getCurrentResult().data?.items).toEqual([])
  items = [item('settled')]
  const running = hookOptions({ active: true, delegating: false }).queryKey
  const idle = hookOptions({ active: false, delegating: false }).queryKey
  expect(idle).not.toEqual(running)
  expect(hookOptions({ active: true, delegating: true }).queryKey).toEqual(
    running,
  )
  update({ active: false, delegating: false })
  await vi.advanceTimersByTimeAsync(1_000)
  expect(observer.getCurrentResult().data?.items).toEqual(items)
  expect(fetchTasks).toHaveBeenCalledTimes(2)
})
