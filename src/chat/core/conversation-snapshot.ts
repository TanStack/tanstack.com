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
export type StateSnapshot = ConversationRecords & { changedRecordsOnly?: true }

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
  // When a list is full, a step or trace that is not newer than its oldest one
  // has already left the list. A reader that catches up can still receive it.
  const oldestStep = usage.kept[99]
  const oldestTrace = traces.kept.length < 100 ? undefined : traces.kept[0]
  const newSteps = usage.added.filter(
    (step) => !oldestStep || step.startedAt > oldestStep.startedAt,
  )
  const newTraces = traces.added.filter(
    (trace) => !oldestTrace || trace.time > oldestTrace.time,
  )
  // These are the orders and limits the server reads the lists with.
  return {
    ...snapshot,
    changedRecordsOnly: undefined,
    usageSteps: [...newSteps, ...usage.kept]
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 100),
    traces: [...traces.kept, ...newTraces]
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
  // Every run ends with a full snapshot, so no difference can outlive it.
  if (!previous || next.status !== 'running') return undefined
  const changed = <T extends { id: string }>(
    old: T[] = [],
    items: T[] = [],
  ) => {
    const before = new Map(old.map((item) => [item.id, JSON.stringify(item)]))
    return items.filter((item) => before.get(item.id) !== JSON.stringify(item))
  }
  const records: StateSnapshot = {
    changedRecordsOnly: true,
    usageSteps: changed(previous.usageSteps, next.usageSteps),
    traces: changed(previous.traces, next.traces),
    runs: changed(previous.runs, next.runs),
  }
  // A cleared list, for example, cannot be described by its changed items.
  const { usageSteps, traces, runs } = applyStateSnapshot(previous, records)
  return JSON.stringify([usageSteps, traces, runs]) ===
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
