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
  const kept: unknown[] = []
  return {
    window,
    effects,
    kept,
    query: (_options: QueryObserverOptions) => {},
  }
})

// Renders a hook once. Effects run by hand, so a test can close the page.
vi.mock('react', async (original) => ({
  ...(await original<object>()),
  useState: (initial: unknown) => [initial, () => {}],
  useRef: (current: unknown) => ({ current }),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => {
    page.effects.push(effect)
  },
}))
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<object>()),
  useQuery: (options: QueryObserverOptions) => page.query(options),
  useQueryClient: () => undefined,
}))
vi.mock('../../src/chat/components/WorkspaceApi', () => ({
  useWorkspaceApi: () => ({
    workspaceId: 'workspace',
    url: (path: string) => `/files/${path}`,
  }),
}))
vi.mock('../../src/chat/components/useCloudDraft', async (original) => {
  const real =
    await original<typeof import('../../src/chat/components/useCloudDraft')>()
  return {
    ...real,
    useCloudDraft: (...input: Parameters<typeof real.useCloudDraft>) => {
      // useCloudDraft keeps this function for the life of the browser tab.
      page.kept.push(input[3])
      return real.useCloudDraft(...input)
    },
  }
})

import { useComposerAttachments } from '../../src/chat/components/useComposerAttachments'
import { useComposerDraft } from '../../src/chat/components/useComposerDraft'
import {
  composerReferencesKey,
  useComposerReferences,
} from '../../src/chat/components/useComposerReferences'

const user = 'user-1'
const textKey = (id: string) => `gum.draft:${id}`
const referencesKey = (id: string) =>
  composerReferencesKey(user, 'workspace', `bots/${id}`)
const attachmentsKey = (id: string) =>
  JSON.stringify([
    'gum',
    'composer-attachments',
    1,
    user,
    'workspace',
    `bots/${id}`,
  ])
const references = JSON.stringify([
  {
    reference: { kind: 'conversation', botId: 'one', label: 'Planning' },
    token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  },
])
const attachments = JSON.stringify([
  {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    name: 'notes.txt',
    size: 3,
    mediaType: 'text/plain',
  },
])

type Draft = { value: string; revision: number }
let stored: Map<string, string>
let server: Map<string, Draft>
let online: boolean
let hold: Array<() => void> | undefined
let holdMethod: string | undefined
let conversations = 0
let open: Array<() => void>

const newId = () => `conversation-${++conversations}`
const onServer = (key: string) => server.get(key) ?? { value: '', revision: 0 }

beforeEach(() => {
  vi.useFakeTimers()
  stored = new Map()
  server = new Map()
  online = true
  hold = undefined
  holdMethod = undefined
  open = []
  page.effects.length = 0
  page.kept.length = 0
  vi.stubGlobal('window', page.window)
  vi.stubGlobal('navigator', {})
  vi.stubGlobal(
    'StorageEvent',
    class extends Event {
      key: string
      constructor(type: string, init: { key: string }) {
        super(type)
        this.key = init.key
      }
    },
  )
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!url.startsWith('/api/')) return new Promise(() => {})
    if (hold && (!holdMethod || holdMethod === init.method))
      await new Promise<void>((release) => hold?.push(release))
    if (!online) throw new TypeError('Failed to fetch')
    const key = decodeURIComponent(url.split('/').at(-1) ?? '')
    const draft = onServer(key)
    if (init.method !== 'POST') return Response.json(draft)
    const input: Draft = JSON.parse(String(init.body))
    const saved = input.revision === draft.revision
    if (saved)
      server.set(key, { value: input.value, revision: draft.revision + 1 })
    return Response.json({ saved, draft: onServer(key) })
  })
  const client = new QueryClient()
  page.query = (options) => {
    page.effects.push(() =>
      new QueryObserver(client, options).subscribe(() => {}),
    )
  }
})
afterEach(async () => {
  for (const close of open) close()
  // Drafts outlive their page, so finish them before the next test.
  release()
  online = true
  await wait(60_000)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
function release() {
  const waiting = hold ?? []
  hold = undefined
  for (const next of waiting) next()
}

function Conversation(id: string) {
  const [, setDraft] = useComposerDraft(id, user)
  useComposerAttachments({ botId: id, userId: user })
  useComposerReferences({ userId: user, resourcePath: `bots/${id}` })
  return setDraft
}
function show(id: string) {
  const setDraft = Conversation(id)
  const cleanups = page.effects.splice(0).map((effect) => effect())
  const close = () => {
    for (const cleanup of cleanups.splice(0)) cleanup?.()
  }
  open.push(close)
  return { setDraft, close }
}

it('keeps nothing of a closed conversation in the functions it leaves behind', () => {
  show(newId()).close()
  const first = page.kept.splice(0)
  show(newId()).close()
  // Shared functions cannot refer to one conversation or its page.
  expect(first).toHaveLength(3)
  expect(page.kept).toHaveLength(3)
  page.kept.forEach((kept, index) => expect(kept).toBe(first[index]))
})

it('saves a draft typed just before switching to another conversation', async () => {
  const [a, b] = [newId(), newId()]
  const first = show(a)
  await wait(100)
  first.setDraft('Typed last')
  first.close()
  show(b)
  await wait(2000)
  expect(onServer(textKey(a)).value).toBe('Typed last')
  expect(onServer(textKey(b)).value).toBe('')
  expect(stored.get(textKey(b))).toBeUndefined()
})

it.each(['GET', 'POST'])(
  'saves text typed while a %s finishes after closing',
  async (method) => {
    const [a, b] = [newId(), newId()]
    const first = show(a)
    await wait(100)
    first.setDraft('First')
    hold = []
    holdMethod = method
    await wait(700)
    expect(hold).toHaveLength(1)
    first.setDraft('First and second')
    first.close()
    show(b)
    release()
    await wait(3000)
    expect(onServer(textKey(a)).value).toBe('First and second')
    expect(stored.get(textKey(a))).toBe('First and second')
    expect(stored.get(textKey(b))).toBeUndefined()
  },
)

it('retries a failed save after the conversation closed', async () => {
  const id = newId()
  const { setDraft, close } = show(id)
  await wait(100)
  online = false
  setDraft('Offline thought')
  close()
  await wait(4000)
  expect(onServer(textKey(id)).value).toBe('')
  online = true
  await wait(30_000)
  expect(onServer(textKey(id)).value).toBe('Offline thought')
})

it('saves a closed conversation when the connection returns', async () => {
  const id = newId()
  const { setDraft, close } = show(id)
  await wait(100)
  online = false
  vi.stubGlobal('navigator', { onLine: false })
  setDraft('Offline thought')
  close()
  await wait(120_000)
  expect(onServer(textKey(id)).value).toBe('')
  online = true
  vi.stubGlobal('navigator', { onLine: true })
  page.window.dispatchEvent(new Event('online'))
  await wait(1)
  expect(onServer(textKey(id)).value).toBe('Offline thought')
})

it('gives a late answer to the closed conversation, never the open one', async () => {
  const [a, b] = [newId(), newId()]
  server.set(textKey(a), { value: 'From the phone', revision: 1 })
  server.set(referencesKey(a), { value: references, revision: 1 })
  server.set(attachmentsKey(a), { value: attachments, revision: 1 })
  hold = []
  const first = show(a)
  await wait(100)
  first.close()
  show(b)
  release()
  await wait(100)
  expect(stored.get(textKey(a))).toBe('From the phone')
  expect(stored.get(referencesKey(a))).toBe(references)
  expect(stored.get(attachmentsKey(a))).toBe(attachments)
  for (const key of [textKey(b), referencesKey(b), attachmentsKey(b)])
    expect(stored.get(key)).toBeUndefined()
})

it('ignores saved references and attachments that cannot be read', async () => {
  const id = newId()
  server.set(referencesKey(id), { value: '[{"reference":1}]', revision: 1 })
  server.set(attachmentsKey(id), { value: '[{"id":1}]', revision: 1 })
  show(id)
  await wait(100)
  expect(stored.get(referencesKey(id))).toBeUndefined()
  expect(stored.get(attachmentsKey(id))).toBeUndefined()
})

it('restores the latest selections when a conversation reopens', async () => {
  const id = newId()
  const first = show(id)
  await wait(100)
  first.setDraft('Unsaved')
  first.close()
  server.set(referencesKey(id), { value: references, revision: 1 })
  server.set(attachmentsKey(id), { value: attachments, revision: 1 })
  show(id)
  expect(stored.get(textKey(id))).toBe('Unsaved')
  await wait(1000)
  expect(stored.get(textKey(id))).toBe('Unsaved')
  expect(onServer(textKey(id)).value).toBe('Unsaved')
  expect(stored.get(referencesKey(id))).toBe(references)
  expect(stored.get(attachmentsKey(id))).toBe(attachments)
})
