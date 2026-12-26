import { bulkConversationSchema } from '../core/conversation-bulk-actions'
import type { BotWorkspace } from './bot-workspace'

export async function applyConversationBulkAction(
  botWorkspace: Pick<BotWorkspace, 'patch' | 'organize' | 'moveToSection'>,
  body: unknown,
) {
  const input = bulkConversationSchema.parse(body)
  const succeeded: string[] = []
  const failed: { id: string; error: string }[] = []
  let moved = new Set<string>()
  if (input.action.type === 'section') {
    try {
      moved = new Set(
        await botWorkspace.moveToSection(
          input.bots.map((bot) => bot.id),
          input.action.sectionId,
        ),
      )
    } catch (error) {
      // Nothing is lost: a move can be repeated, so the loop below moves the
      // conversations one at a time and reports the error of each one.
      console.error(
        JSON.stringify({
          event: 'conversation_bulk_move_failed',
          error: error instanceof Error ? error.name : 'unknown',
        }),
      )
    }
  }
  for (const bot of input.bots) {
    if (moved.has(bot.id)) {
      succeeded.push(bot.id)
      continue
    }
    try {
      if (input.action.type === 'archive')
        await botWorkspace.patch(bot.id, {
          version: bot.version,
          archived: input.action.archived,
        })
      else
        await botWorkspace.organize(
          bot.id,
          input.action.type === 'pin'
            ? { pinned: input.action.pinned }
            : { sectionId: input.action.sectionId, pinned: false },
        )
      succeeded.push(bot.id)
    } catch (error) {
      failed.push({
        id: bot.id,
        error:
          error instanceof Error
            ? error.message
            : 'Could not save this change.',
      })
    }
  }
  return { succeeded, failed }
}
