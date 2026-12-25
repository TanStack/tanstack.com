import { BackoffDefaults, FetchError, stream } from '@durable-streams/client'
import type { JsonBatch } from '@durable-streams/client'
import { EventType, type StreamChunk } from '@tanstack/ai'
import { ApiError } from '../components/WorkspaceApi'
import type { History } from '../components/App'

// The server sends a batch at least every 2 seconds, empty if nothing changed.
const silenceMs = 20_000
const maxDelayMs = 10_000

function isPermanent(error: unknown) {
  return (
    (error instanceof FetchError || error instanceof ApiError) &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429
  )
}

// The same events as the server sends when it replaces the transcript.
function historyEvents({ messages, ...metadata }: History): StreamChunk[] {
  return [
    {
      type: EventType.MESSAGES_SNAPSHOT,
      rawEvent: {
        retainedHistoryBefore:
          (metadata.archivedTurns ?? 0) > 0 ? messages[0]?.id : undefined,
      },
      messages: messages.map((message) => ({
        ...message,
        content: message.parts
          .flatMap((part) => (part.type === 'text' ? [part.content] : []))
          .join(''),
      })),
    },
    { type: EventType.STATE_SNAPSHOT, snapshot: metadata },
  ]
}

/** Follow a conversation stream until the signal aborts or access ends. The
 * stream client reconnects only after a clean end, and it stops for good when a
 * connection fails, so resume here from the last batch that was delivered. */
export function conversationSubscription({
  url,
  initialOffset,
  readHistory,
}: {
  url: string
  initialOffset: string
  readHistory: () => Promise<History>
}) {
  let offset = initialOffset
  return async function* (signal?: AbortSignal): AsyncGenerator<StreamChunk> {
    let failures = 0
    let restart = false
    let replaced = false
    let wake = () => {}
    const changed = () => new Promise<void>((resolve) => (wake = resolve))
    const reconnect = () => {
      restart = true
      wake()
    }
    const onVisible = () => {
      if (!document.hidden) reconnect()
    }
    const onAbort = () => wake()
    window.addEventListener('online', reconnect)
    document.addEventListener('visibilitychange', onVisible)
    signal?.addEventListener('abort', onAbort)
    try {
      while (!signal?.aborted) {
        restart = false
        const started = Date.now()
        const attempt = new AbortController()
        const batches: JsonBatch<StreamChunk>[] = []
        let ended = false
        let failure: unknown
        const end = (error?: unknown) => {
          if (attempt.signal.aborted) return
          ended = true
          failure = error
          wake()
        }
        // The stream client closes the connection of a hidden tab.
        const onSilence = () => {
          if (!document.hidden) end()
        }
        let silence = setTimeout(onSilence, silenceMs)
        stream<StreamChunk>({
          url: new URL(url, window.location.href),
          offset,
          live: 'sse',
          json: true,
          signal: attempt.signal,
          backoffOptions: { ...BackoffDefaults, maxRetries: 0 },
        })
          .then((response) => {
            // Reading a long backlog can take longer than the silence limit.
            clearTimeout(silence)
            response.closed.then(() => end(), end)
            const unsubscribe = response.subscribeJson((batch) => {
              if (attempt.signal.aborted) return
              clearTimeout(silence)
              silence = setTimeout(onSilence, silenceMs)
              batches.push(batch)
              wake()
            })
            attempt.signal.addEventListener('abort', unsubscribe)
          })
          .catch(end)
        try {
          while (!signal?.aborted) {
            const batch = batches.shift()
            if (batch) {
              replaced = false
              // Data without a new offset was cut off and is sent again.
              if (batch.offset === offset) continue
              yield* batch.items
              offset = batch.offset
            } else if (ended || restart) break
            else await changed()
          }
        } finally {
          clearTimeout(silence)
          attempt.abort()
        }
        if (
          !replaced &&
          failure instanceof FetchError &&
          (failure.status === 404 || failure.status === 410)
        ) {
          // The stream no longer has this offset. Start again from the history.
          failure = undefined
          const history = await readHistory().catch((error: unknown) => {
            failure = error
          })
          if (signal?.aborted) return
          if (history) {
            yield* historyEvents(history)
            offset = history.streamOffset
            replaced = true
          }
        }
        if (isPermanent(failure)) throw failure
        if (restart || Date.now() - started > maxDelayMs) failures = 0
        else failures++
        const retryAfter =
          failure instanceof FetchError
            ? Number(failure.headers['retry-after']) * 1000 || 0
            : 0
        const delay = Math.min(maxDelayMs, 500 * 2 ** failures)
        const timer = setTimeout(
          reconnect,
          Math.max(retryAfter, delay * (0.5 + Math.random() / 2)),
        )
        while (!restart && !signal?.aborted) await changed()
        clearTimeout(timer)
      }
    } finally {
      window.removeEventListener('online', reconnect)
      document.removeEventListener('visibilitychange', onVisible)
      signal?.removeEventListener('abort', onAbort)
    }
  }
}
