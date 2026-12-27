import {
  QueryClient,
  QueryObserver,
  type QueryObserverOptions,
} from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const page = vi.hoisted(() => {
  // Query decides at import time whether it runs in a browser and may poll.
  const window = new EventTarget()
  vi.stubGlobal('window', window)
  const effects: Array<() => void | (() => void)> = []
  return {
    window,
    effects,
    renders: 0,
    shown: undefined as unknown,
    query: (_options: QueryObserverOptions) => {},
  }
})

// One mounted component: state setters count as renders, effects run by hand.
vi.mock('react', () => ({
  useState: (initial: unknown) => [
    initial,
    (next: unknown) => {
      page.renders++
      if (typeof next === 'object') page.shown = next
    },
  ],
  useRef: (current: unknown) => ({ current }),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => {
    page.effects.push(effect)
  },
}))
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<object>()),
  useQuery: (options: QueryObserverOptions) => page.query(options),
}))

import { useComposerDraft } from '../../src/chat/components/useComposerDraft'

let stored: Map<string, string>
let writes: number
let remote: { value: string; revision: number }
let online: boolean
let full: boolean
let requests: string[]
let cleanups: Array<() => void>
let conversation = 0

beforeEach(() => {
  vi.useFakeTimers()
  stored = new Map()
  writes = 0
  remote = { value: 'Saved idea', revision: 1 }
  online = true
  full = false
  requests = []
  cleanups = []
  page.effects.length = 0
  vi.stubGlobal('window', page.window)
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new Error('QuotaExceededError')
      writes++
      stored.set(key, value)
    },
    removeItem: (key: string) => {
      writes++
      stored.delete(key)
    },
  })
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    requests.push(init.method ?? 'GET')
    if (!online) throw new TypeError('Failed to fetch')
    if (init.method !== 'POST') return Response.json(remote)
    const input = JSON.parse(String(init.body))
    const saved = input.revision === remote.revision
    if (saved) remote = { value: input.value, revision: remote.revision + 1 }
    return Response.json({ saved, draft: remote })
  })
  const client = new QueryClient()
  page.query = (options) => {
    page.effects.push(() =>
      new QueryObserver(client, options).subscribe(() => {
        page.renders++
      }),
    )
  }
})
afterEach(() => {
  for (const cleanup of cleanups) cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function Composer(scope: string) {
  return useComposerDraft(scope, 'user-1')
}
async function open() {
  const scope = `conversation-${++conversation}`
  const [, setDraft] = Composer(scope)
  for (const effect of page.effects) {
    const cleanup = effect()
    if (cleanup) cleanups.push(cleanup)
  }
  await polls(2)
  reset()
  return { key: `gum.draft:${scope}`, setDraft }
}
const polls = (count: number) => vi.advanceTimersByTimeAsync(count * 3000)
function reset() {
  page.renders = 0
  writes = 0
  requests = []
}

it.each(['Saved idea', ''])(
  'keeps polling an untouched draft without rendering or writing (%j)',
  async (value) => {
    remote = { value, revision: 1 }
    const { key } = await open()
    expect(page.shown).toEqual({ key, value })
    await polls(20)
    expect(requests).toEqual(Array(20).fill('GET'))
    expect({ renders: page.renders, writes }).toEqual({ renders: 0, writes: 0 })
  },
)

it('shows a draft edited on another device after a quiet period', async () => {
  const { key } = await open()
  await polls(5)
  remote = { value: 'Edited on the phone', revision: 2 }
  await polls(1)
  expect(page.shown).toEqual({ key, value: 'Edited on the phone' })
  expect(stored.get(key)).toBe('Edited on the phone')
})

it('saves a local edit after a quiet period and becomes quiet again', async () => {
  const { setDraft } = await open()
  setDraft('Saved idea, longer')
  await polls(1)
  expect(remote).toEqual({ value: 'Saved idea, longer', revision: 2 })
  await polls(1)
  reset()
  await polls(5)
  expect({ renders: page.renders, writes }).toEqual({ renders: 0, writes: 0 })
})

it('stores and renders a failed poll once, then its recovery once', async () => {
  await open()
  online = false
  await polls(1)
  expect(page.renders).toBe(1)
  await polls(4)
  expect(page.renders).toBe(1)
  online = true
  await polls(1)
  expect(page.renders).toBe(2)
  await polls(4)
  expect(page.renders).toBe(2)
})

it('restores a draft when another tab clears browser storage', async () => {
  const { key } = await open()
  const before = new Map(stored)
  stored.clear()
  await polls(1)
  expect(page.shown).toEqual({ key, value: 'Saved idea' })
  expect(stored).toEqual(before)
})

it('shows the other draft when full storage never held the local text', async () => {
  full = true
  remote = { value: '', revision: 1 }
  const { key, setDraft } = await open()
  setDraft('Typed here')
  remote = { value: '', revision: 2 }
  await polls(1)
  const [, , , sync] = Composer(key.slice('gum.draft:'.length))
  expect(sync.conflict).toEqual({ value: '', revision: 2 })
  expect(page.shown).toEqual({ key, value: 'Typed here' })
  sync.resolve(true)
  expect(page.shown).toEqual({ key, value: '' })
})

it('shows the newest other draft when it changed just before the choice', async () => {
  const { key, setDraft } = await open()
  setDraft('Typed here')
  remote = { value: 'From the phone', revision: 2 }
  await polls(1)
  const [, , , sync] = Composer(key.slice('gum.draft:'.length))
  remote = { value: 'From the phone, longer', revision: 3 }
  await polls(1)
  sync.resolve(true)
  expect(page.shown).toEqual({ key, value: 'From the phone, longer' })
  expect(stored.get(key)).toBe('From the phone, longer')
})
