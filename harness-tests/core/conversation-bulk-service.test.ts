import { expect, it, vi } from 'vitest'
import { applyConversationBulkAction } from '../../src/chat/server/conversation-bulk-actions'
it('preserves per-chat results and original versions when one archive fails', async () => {
  const patch = vi
    .fn()
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new Error('Changed'))
  const moveToSection = vi.fn()
  const result = await applyConversationBulkAction(
    { patch, organize: vi.fn(), moveToSection },
    {
      bots: [
        { id: 'a', version: 1 },
        { id: 'b', version: 2 },
      ],
      action: { type: 'archive', archived: true },
    },
  )
  expect(result).toEqual({
    succeeded: ['a'],
    failed: [{ id: 'b', error: 'Changed' }],
  })
  expect(patch.mock.calls).toEqual([
    ['a', { version: 1, archived: true }],
    ['b', { version: 2, archived: true }],
  ])
  expect(moveToSection).not.toHaveBeenCalled()
})
it('passes pin actions to original organization commands', async () => {
  const organize = vi.fn().mockResolvedValue({})
  const moveToSection = vi.fn()
  expect(
    await applyConversationBulkAction(
      { patch: vi.fn(), organize, moveToSection },
      {
        bots: [{ id: 'a', version: 1 }],
        action: { type: 'pin', pinned: true },
      },
    ),
  ).toEqual({ succeeded: ['a'], failed: [] })
  expect(organize).toHaveBeenCalledWith('a', { pinned: true })
  expect(moveToSection).not.toHaveBeenCalled()
})
it('organizes only the conversations that the shared section move left out', async () => {
  const organize = vi
    .fn()
    .mockRejectedValueOnce(new Error('Conversation not found.'))
  const moveToSection = vi.fn().mockResolvedValue(['c', 'a'])
  expect(
    await applyConversationBulkAction(
      { patch: vi.fn(), organize, moveToSection },
      {
        bots: [
          { id: 'a', version: 1 },
          { id: 'b', version: 1 },
          { id: 'c', version: 1 },
        ],
        action: { type: 'section', sectionId: 's' },
      },
    ),
  ).toEqual({
    succeeded: ['a', 'c'],
    failed: [{ id: 'b', error: 'Conversation not found.' }],
  })
  expect(moveToSection.mock.calls).toEqual([[['a', 'b', 'c'], 's']])
  expect(organize.mock.calls).toEqual([
    ['b', { sectionId: 's', pinned: false }],
  ])
})
