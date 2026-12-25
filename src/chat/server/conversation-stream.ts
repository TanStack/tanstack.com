import { EventType } from '@ag-ui/core'
import type { DurableObjectState } from '@cloudflare/workers-types'
import type { StreamChunk } from '@tanstack/ai'
import type { DefaultAuthEnv } from '@durable-streams/server-cloudflare'
import { createStreamsHandler } from '@durable-streams/server-cloudflare'
import {
  changedRecords,
  type ConversationRecords,
  type StateSnapshot,
} from '../core/conversation-snapshot'
import { confirmedAppendOffset } from './stream-append'
import {
  conversationEvents,
  type ProjectableConversation,
} from './conversation-events'

const handleStream = createStreamsHandler({ cors: false })

// Only reached after the API authenticates the conversation, or internally by
// its owner. Never mount the unprotected protocol handler on a public route.
export function streamRequest(
  env: DefaultAuthEnv,
  id: string,
  init: RequestInit = {},
  query = '',
) {
  return handleStream(
    new Request(
      `https://streams.internal/conversations/${encodeURIComponent(id)}${query}`,
      init,
    ),
    env,
  )
}

/** Put the full lists in snapshots that carry only the changed records. */
function withFullRecords(
  records: () => ConversationRecords,
  firstOnly: boolean,
) {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let line = ''
  let done = false
  const complete = (text: string) => {
    if (done || !text.includes('"changedRecordsOnly":true')) return text
    const start = text.indexOf('[')
    const events: StreamChunk[] = JSON.parse(text.slice(start))
    return (
      text.slice(0, start) +
      JSON.stringify(
        events.map((event) => {
          if (done || event.type !== EventType.STATE_SNAPSHOT) return event
          const { changedRecordsOnly, ...snapshot }: StateSnapshot =
            event.snapshot
          if (!changedRecordsOnly) return event
          done = firstOnly
          return { ...event, snapshot: { ...snapshot, ...records() } }
        }),
      )
    )
  }
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const lines = decoder.decode(chunk, { stream: true }).split('\n')
      const rest = lines.pop() ?? ''
      let output = ''
      for (const text of lines) {
        output += complete(line + text) + '\n'
        line = ''
      }
      line += rest
      if (output) controller.enqueue(encoder.encode(output))
    },
    flush(controller) {
      if (line) controller.enqueue(encoder.encode(complete(line)))
    },
  })
}

export class ConversationStream<
  T extends ProjectableConversation & ConversationRecords,
> {
  private flushing?: Promise<void>
  constructor(
    private ctx: DurableObjectState,
    private env: DefaultAuthEnv,
  ) {
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS stream_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, events TEXT NOT NULL, projection TEXT NOT NULL)',
    )
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS stream_projection (id INTEGER PRIMARY KEY CHECK(id=1), queued TEXT, published TEXT, cursor TEXT)',
    )
  }
  // Called in the same synchronous storage transaction as the conversation save.
  enqueue(state: T) {
    const projection = JSON.stringify(state)
    // Read within the caller's transaction. An outer rollback must also restore
    // the base used for the next patch, including when this instance survives.
    const row = this.ctx.storage.sql
      .exec<{ queued: string }>(
        'SELECT queued FROM stream_projection WHERE id=1',
      )
      .toArray()[0]
    if (row?.queued === projection) return
    const previous = row?.queued ? JSON.parse(row.queued) : undefined
    const events = conversationEvents(
      previous,
      state,
      state.identity?.conversationId ?? this.ctx.id.toString(),
    ).map((event) =>
      event.type === EventType.STATE_SNAPSHOT
        ? {
            ...event,
            snapshot: { ...event.snapshot, ...changedRecords(previous, state) },
          }
        : event,
    )
    this.ctx.storage.sql.exec(
      'INSERT INTO stream_outbox (events,projection) VALUES (?,?)',
      JSON.stringify(events),
      projection,
    )
    this.ctx.storage.sql.exec(
      'INSERT INTO stream_projection (id,queued) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET queued=excluded.queued',
      projection,
    )
  }
  async flush(): Promise<void> {
    do {
      if (!this.flushing)
        this.flushing = this.drain().finally(() => {
          this.flushing = undefined
        })
      await this.flushing
    } while (
      this.ctx.storage.sql
        .exec('SELECT id FROM stream_outbox LIMIT 1')
        .toArray().length
    )
  }
  private async drain() {
    if (
      !this.ctx.storage.sql
        .exec('SELECT id FROM stream_outbox LIMIT 1')
        .toArray().length
    )
      return
    const id = this.ctx.id.toString()
    const created = await streamRequest(this.env, id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
    })
    if (!created.ok) throw new Error('Could not open the conversation stream.')
    while (true) {
      const row = this.ctx.storage.sql
        .exec<{ id: number; events: string; projection: string }>(
          'SELECT id,events,projection FROM stream_outbox ORDER BY id LIMIT 1',
        )
        .toArray()[0]
      if (!row) return
      const response = await streamRequest(this.env, id, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Producer-Id': id,
          'Producer-Epoch': '0',
          'Producer-Seq': String(row.id - 1),
        },
        body: row.events,
      })
      const { offset: cursor, recoveryStatus } = await confirmedAppendOffset(
        response,
        { epoch: 0, sequence: row.id - 1 },
        () => streamRequest(this.env, id, { method: 'HEAD' }),
      )
      if (!response.ok || !cursor) {
        console.error('conversation_stream_append_failed', {
          status: response.status,
          recoveryStatus,
          hasCursor: Boolean(cursor),
          producerSequence: row.id - 1,
          expectedSequence: response.headers.get('Producer-Expected-Seq'),
          receivedSequence: response.headers.get('Producer-Received-Seq'),
          producerEpoch: response.headers.get('Producer-Epoch'),
          streamClosed: response.headers.get('Stream-Closed'),
        })
        throw new Error('Could not persist conversation updates.')
      }
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec(
          'UPDATE stream_projection SET published=?,cursor=? WHERE id=1',
          row.projection,
          cursor,
        )
        this.ctx.storage.sql.exec(
          'DELETE FROM stream_outbox WHERE id=?',
          row.id,
        )
      })
    }
  }
  /** Pages name the offset their history came from in `records`, and can apply
   * changed records on top of it. After a reconnect they may have missed some, so
   * the first snapshot is full. Tabs from before this get only full snapshots. */
  async read(query: string): Promise<Response> {
    const params = new URLSearchParams(query)
    const base = params.get('records')
    params.delete('records')
    const response = await streamRequest(
      this.env,
      this.ctx.id.toString(),
      { method: 'GET' },
      '?' + params.toString(),
    )
    if (!response.body || (base && base === params.get('offset')))
      return response
    const full = new Response(
      response.body.pipeThrough(
        withFullRecords(() => this.records(), base !== null),
      ),
      response,
    )
    full.headers.delete('Content-Length')
    return full
  }
  private records(): ConversationRecords {
    const row = this.ctx.storage.sql
      .exec<{ queued: string }>(
        'SELECT queued FROM stream_projection WHERE id=1',
      )
      .toArray()[0]
    if (!row) return {}
    const { usageSteps, traces, runs }: T = JSON.parse(row.queued)
    return { usageSteps, traces, runs }
  }
  async snapshot(): Promise<(T & { streamOffset: string }) | undefined> {
    await this.flush()
    const row = this.ctx.storage.sql
      .exec<{ published: string; cursor: string }>(
        'SELECT published,cursor FROM stream_projection WHERE id=1',
      )
      .toArray()[0]
    return row?.published
      ? { ...JSON.parse(row.published), streamOffset: row.cursor }
      : undefined
  }
}
