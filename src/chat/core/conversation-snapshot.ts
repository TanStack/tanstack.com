import type { StreamChunk, UIMessage } from '@tanstack/ai'
import type { ConversationRun } from './conversation-runs'
import type { Trace } from './types'
import type { UsageStep } from './usage'

/** The long lists in conversation state. They hold up to 100 usage steps, 100
 * traces and 20 runs, and most of them are the same from one change to the next. */
export interface ConversationRecords {
  usageSteps?: UsageStep[]
  traces?: Trace[]
  runs?: ConversationRun[]
}
type StateSnapshot = ConversationRecords & { changedRecordsOnly?: true }

function replaceById<T extends { id: string }>(
  old: T[] = [],
  changed: T[] = [],
) {
  const updates = new Map(changed.map((item) => [item.id, item]))
  const known = new Set(old.map((item) => item.id))
  return {
    kept: old.map((item) => updates.get(item.id) ?? item),
    added: changed.filter((item) => !known.has(item.id)),
  }
}

/** Rebuild the full lists from the ones already held. Reading an update again,
 * for example after a reconnect, gives the same result. */
export function applyStateSnapshot<T extends StateSnapshot>(
  previous: ConversationRecords,
  snapshot: T,
): T {
  if (!snapshot.changedRecordsOnly) return snapshot
  const usage = replaceById(previous.usageSteps, snapshot.usageSteps)
  const traces = replaceById(previous.traces, snapshot.traces)
  const runs = replaceById(previous.runs, snapshot.runs)
  // These are the orders and limits the server reads the lists with.
  return {
    ...snapshot,
    changedRecordsOnly: undefined,
    usageSteps: [...usage.added, ...usage.kept]
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 100),
    traces: [...traces.kept, ...traces.added]
      .sort((a, b) => a.time - b.time)
      .slice(-100),
    runs: [...runs.added, ...runs.kept]
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
      .slice(0, 20),
  }
}

/** The list items a reader of `previous` still needs, or undefined when it needs
 * the full lists. */
export function changedRecords(
  previous: ConversationRecords | undefined,
  next: ConversationRecords & { status: string },
): StateSnapshot | undefined {
  // Tabs opened before this format existed replace their lists with what they
  // receive. The full snapshot that ends each run gives them everything back.
  if (!previous || next.status !== 'running') return undefined
  const changed = <T extends { id: string }>(
    old: T[] = [],
    items: T[] = [],
  ) => {
    const before = new Map(old.map((item) => [item.id, JSON.stringify(item)]))
    return items.filter((item) => before.get(item.id) !== JSON.stringify(item))
  }
  const steps = changed(previous.usageSteps, next.usageSteps)
  const runs = changed(previous.runs, next.runs)
  // Those tabs also show the last model step and the active run while it works.
  const lastModelStep = next.usageSteps?.find((step) => step.kind === 'model')
  const records: StateSnapshot = {
    changedRecordsOnly: true,
    usageSteps: next.usageSteps?.filter(
      (step) => step === lastModelStep || steps.includes(step),
    ),
    traces: changed(previous.traces, next.traces),
    runs: next.runs?.filter(
      (run) => run.status === 'running' || runs.includes(run),
    ),
  }
  // A cleared list, for example, cannot be described by its changed items.
  const {
    usageSteps,
    traces,
    runs: allRuns,
  } = applyStateSnapshot(previous, records)
  return JSON.stringify([usageSteps, traces, allRuns]) ===
    JSON.stringify([next.usageSteps, next.traces, next.runs])
    ? records
    : undefined
}

// The server window omits archived turns, but an open transcript keeps them.
// A reset has no boundary and still replaces the entire displayed history.
export function retainArchivedMessages(
  chunk: StreamChunk,
  displayed: UIMessage[],
): StreamChunk {
  if (chunk.type !== 'MESSAGES_SNAPSHOT') return chunk
  const boundary = chunk.rawEvent?.retainedHistoryBefore
  if (typeof boundary !== 'string') return chunk
  const index = displayed.findIndex((message) => message.id === boundary)
  if (index < 1) return chunk
  return {
    ...chunk,
    messages: [
      ...displayed.slice(0, index).map((message) => ({
        ...message,
        content: message.parts
          .flatMap((part) => (part.type === 'text' ? [part.content] : []))
          .join(''),
      })),
      ...chunk.messages,
    ],
  }
}
