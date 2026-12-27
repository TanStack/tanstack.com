import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DragDropManager, Draggable } from '@dnd-kit/dom'
import { useDraggable, useDroppable } from '@dnd-kit/react'
import { useHotkeys } from '@tanstack/react-hotkeys'
import { BatchedAccessibility } from '../../src/chat/client/batched-accessibility'
import { BotWorkspace } from '../../src/chat/components/BotWorkspace'
import type { WorkspaceBot } from '../../src/chat/core/bot-workspace'

vi.mock('@tanstack/react-hotkeys', async (original) => {
  const module = await original<typeof import('@tanstack/react-hotkeys')>()
  return { ...module, useHotkeys: vi.fn(module.useHotkeys) }
})
vi.mock('@dnd-kit/react', async (original) => {
  const module = await original<typeof import('@dnd-kit/react')>()
  return {
    ...module,
    useDraggable: vi.fn(module.useDraggable),
    useDroppable: vi.fn(module.useDroppable),
  }
})
afterEach(() => {
  vi.restoreAllMocks()
})

const bots = Array.from(
  { length: 50 },
  (_, index): WorkspaceBot => ({
    id: `bot-${index}`,
    workspace_id: 'workspace',
    parent_id: null,
    name: `Conversation ${index}`,
    purpose: '',
    avatar: null,
    created_at: index,
    updated_at: index,
    version: 0,
    archived_at: null,
    deleted_at: null,
    pinned: false,
    section_id: null,
    position: index,
    tags: [],
  }),
)

function renderSidebar(activeId: string | null) {
  vi.mocked(useHotkeys).mockClear()
  vi.mocked(useDraggable).mockClear()
  vi.mocked(useDroppable).mockClear()
  const html = renderToStaticMarkup(
    createElement(BotWorkspace, {
      bots,
      sections: [],
      activeId,
      view: { view: 'bots', sort: 'position', group: 'section' },
      onViewChange: () => {},
      onSelect: () => {},
      onCreate: () => {},
      onChanged: () => {},
      request: async () => undefined,
    }),
  )
  return {
    rows: html.split('data-bot-id=').length - 1,
    hotkeys: vi
      .mocked(useHotkeys)
      .mock.calls.reduce((total, [hotkeys]) => total + hotkeys.length, 0),
    draggables: vi.mocked(useDraggable).mock.calls.length,
    droppables: vi.mocked(useDroppable).mock.calls.length,
  }
}

describe('chat sidebar registrations', () => {
  it('registers shortcuts only for the open conversation', () => {
    expect(renderSidebar(null)).toMatchObject({ rows: 50, hotkeys: 0 })
    expect(renderSidebar('bot-7')).toMatchObject({ rows: 50, hotkeys: 6 })
  })

  it('registers one drag source and one drop target for each row', () => {
    // The extra drop target is the heading of the Recent group.
    expect(renderSidebar(null)).toMatchObject({
      draggables: 50,
      droppables: 51,
    })
  })

  it('scans all draggables once for a batch of changes', async () => {
    const handle = vi.spyOn(Draggable.prototype, 'handle', 'get')
    const manager = new DragDropManager({
      plugins: [BatchedAccessibility],
      sensors: [],
    })
    const add = (id: string) =>
      new Draggable({ id, register: false }, manager).register()
    for (let index = 0; index < 200; index++) add(`row-${index}`)
    await Promise.resolve()
    expect(handle).toHaveBeenCalledTimes(200)

    // Changes after the first batch are still picked up, again in one scan.
    handle.mockClear()
    add('late-1')
    add('late-2')
    await Promise.resolve()
    expect(handle).toHaveBeenCalledTimes(202)
    manager.destroy()
  })
})
