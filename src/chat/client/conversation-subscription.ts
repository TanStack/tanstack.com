import {
  BackoffDefaults,
  DurableStreamError,
  FetchError,
  stream,
} from '@durable-streams/client'
import type { JsonBatch } from '@durable-streams/client'
import { EventType, type StreamChunk } from '@tanstack/ai'
import { ApiError } from '../components/WorkspaceApi'
import type { History } from '../components/App'

// The server sends something at least every 2 seconds.
const silenceMs = 20_000
const maxDelayMs = 30_000

function isPermanent(error: unknown) {
  return (
    (error instanceof FetchError || error instanceof ApiError) &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429
  )
}

// How long the server wants no request, given in seconds or as a date.
function retryAfterMs(error: unknown) {
  const value = error instanceof FetchError && error.headers['retry-after']
  if (!value) return 0
  const ms = Number(value) * 1000 || Date.parse(value) - Date.now() || 0
  return Math.max(0, Math.min(ms, 3_600_000))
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
    {
      type: EventType.STATE_SNAPSHOT,
      snapshot: {
        ...metadata,
        toolStates: Object.fromEntries(
          messages.flatMap((message) =>
            message.parts.flatMap((part) =>
              part.type === 'tool-call' ? [[part.id, part.state]] : [],
            ),
          ),
        ),
      },
    },
  ]
}

/** Follow a conversation stream until the signal aborts or access ends. The
 * stream client reconnects only after a clean end, and it stops for good when a
 * connection fails, so resume here after the last chunk that was delivered. */
export function conversationSubscription({
  url,
  initialOffset,
  readHistory,
}: {
  url: string
  initialOffset: string
  readHistory: (signal: AbortSignal) => Promise<History>
}) {
  // Shared by all subscriptions, so that a later one continues exactly where an
  // earlier one stopped, also in the middle of a batch.
  let current: Pick<JsonBatch<StreamChunk>, 'items' | 'offset'> = {
    items: [],
    offset: initialOffset,
  }
  let delivered = 0
  let previous = Promise.resolve()
  return async function* (signal?: AbortSignal): AsyncGenerator<StreamChunk> {
    const earlier = previous
    let release = () => {}
    previous = new Promise((resolve) => (release = resolve))
    let attempt = new AbortController()
    let failures = 0
    let unreadable = 0
    let restart = false
    let replaced = false
    let wake = () => {}
    const changed = () => new Promise<void>((resolve) => (wake = resolve))
    // A hidden tab makes no requests. It reconnects when it is visible again.
    const reconnect = () => {
      if (document.hidden) return
      restart = true
      wake()
    }
    const onAbort = () => {
      attempt.abort()
      wake()
    }
    window.addEventListener('online', reconnect)
    document.addEventListener('visibilitychange', reconnect)
    signal?.addEventListener('abort', onAbort)
    try {
      await earlier
      while (!signal?.aborted) {
        restart = false
        const started = Date.now()
        const connection = (attempt = new AbortController())
        const batches: JsonBatch<StreamChunk>[] = []
        let ended = false
        let failure: unknown
        const end = (error?: unknown) => {
          ended = true
          failure = error
          wake()
        }
        let silence = setTimeout(end, silenceMs)
        const active = () => {
          clearTimeout(silence)
          if (!connection.signal.aborted) silence = setTimeout(end, silenceMs)
        }
        stream<StreamChunk>({
          url: new URL(url, window.location.href),
          offset: current.offset,
          live: 'sse',
          json: true,
          signal: connection.signal,
          backoffOptions: { ...BackoffDefaults, maxRetries: 0 },
          // Count bytes, because a long backlog can take minutes to read.
          fetch: async (input, init) => {
            const response = await fetch(input, init)
            let empty = response.ok
            const body = response.body?.pipeThrough(
              new TransformStream<
                Uint8Array<ArrayBuffer>,
                Uint8Array<ArrayBuffer>
              >({
                transform(bytes, controller) {
                  empty = false
                  active()
                  controller.enqueue(bytes)
                },
                // The server always sends something. The stream client would
                // take an empty answer as no news and skip what was cut off.
                flush(controller) {
                  if (empty) controller.error(new TypeError('Empty response'))
                },
              }),
            )
            return body ? new Response(body, response) : response
          },
        })
          .then((response) => {
            response.closed.then(() => end(), end)
            const unsubscribe = response.subscribeJson((batch) => {
              batches.push(batch)
              wake()
            })
            connection.signal.addEventListener('abort', unsubscribe)
          })
          .catch(end)
        try {
          while (!signal?.aborted) {
            if (delivered < current.items.length) {
              yield current.items[delivered]
              delivered++
              continue
            }
            const batch = batches.shift()
            if (batch) {
              replaced = false
              // Data without a new offset was cut off and is sent again.
              if (batch.offset === current.offset) continue
              current = batch
              delivered = 0
            } else if (ended || restart) break
            else await changed()
          }
          clearTimeout(silence)
          if (
            !replaced &&
            failure instanceof FetchError &&
            (failure.status === 404 || failure.status === 410)
          ) {
            // The stream no longer has this offset. Continue from the history.
            silence = setTimeout(() => connection.abort(), silenceMs)
            failure = undefined
            const history = await readHistory(connection.signal).catch(
              (error: unknown) => {
                failure = error
              },
            )
            if (history) {
              current = {
                items: historyEvents(history),
                offset: history.streamOffset,
              }
              delivered = 0
              replaced = true
            }
          }
        } finally {
          clearTimeout(silence)
          connection.abort()
        }
        // A cut can break the JSON once. The same data that never parses is a bug.
        unreadable =
          failure instanceof DurableStreamError &&
          failure.code === 'PARSE_ERROR'
            ? unreadable + 1
            : 0
        if (unreadable === 5 || isPermanent(failure)) throw failure
        failures = restart || Date.now() - started > 10_000 ? 0 : failures + 1
        const requested = retryAfterMs(failure)
        const delay = Math.min(maxDelayMs, 500 * 2 ** failures)
        let allowed = !requested
        const timer = setTimeout(
          () => {
            allowed = true
            reconnect()
          },
          Math.max(requested, delay * (0.5 + Math.random() / 2)),
        )
        while (!signal?.aborted && !(restart && allowed)) await changed()
        clearTimeout(timer)
      }
    } finally {
      release()
      window.removeEventListener('online', reconnect)
      document.removeEventListener('visibilitychange', reconnect)
      signal?.removeEventListener('abort', onAbort)
    }
  }
}
