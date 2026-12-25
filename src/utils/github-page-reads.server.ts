import { AsyncLocalStorage } from 'node:async_hooks'
import { getCurrentHostRuntimeContext } from '~/server/runtime/host.server'

// For a page that has a stored copy from before a push. The first is the most
// that one page view waits for GitHub in total, over all of its files. The
// second is how long a file is served as it is after GitHub failed or was slow.
const PAGE_WAIT_MS = 1500
const REFRESH_RETRY_MS = 30 * 1000
const MAX_REFRESH_PAUSES = 300

type PageView = { isOutdated: boolean; waitLimit?: Promise<void> }

export type PageWait<T> = {
  copy?: { etag: string | undefined; value: T }
  isOver: boolean
}

const pageViews = new WeakMap<object, PageView>()
const pageReads = new AsyncLocalStorage<PageView | undefined>()

/**
 * Reads content that is only shown. When a push invalidated a stored copy and
 * GitHub is slow or fails, `read` gets that copy and the refresh goes on in the
 * background. Do not use it for a result that the browser keeps until a reload.
 */
export function readForPage<T>(read: () => Promise<T>) {
  const context = getCurrentHostRuntimeContext()
  // Without a context, no refresh can go on in the background.
  if (!context) return read()

  const view = pageViews.get(context) ?? { isOutdated: false }
  pageViews.set(context, view)
  return pageReads.run(view, read)
}

/**
 * No shared cache may keep a response with an outdated copy: the push has
 * already purged those caches. Called on the final response, so that no route or
 * server function can overwrite it.
 */
export function preventOutdatedCaching(response: Response) {
  const context = getCurrentHostRuntimeContext()
  if (!context || !pageViews.get(context)?.isOutdated) return response

  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'private, no-store')
  headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export function getPageView() {
  return pageReads.getStore()
}

/** For work whose result is stored, so it must not use an outdated copy. */
export function runOutsidePage<T>(work: () => T) {
  return pageReads.run(undefined, work)
}

export function getPageWaitLimit(view: PageView) {
  view.waitLimit ??= new Promise((resolve) => setTimeout(resolve, PAGE_WAIT_MS))
  return view.waitLimit
}

// The etag ties a pause to one invalidation, so a new push ends it.
const refreshPauses = new Map<
  string,
  { etag: string | undefined; until: number }
>()

// The clock of a Worker can lag behind while a request waits. That only makes a
// pause shorter.
export function pauseRefresh(key: string, etag: string | undefined) {
  if (refreshPauses.size >= MAX_REFRESH_PAUSES) refreshPauses.clear()
  refreshPauses.set(key, { etag, until: Date.now() + REFRESH_RETRY_MS })
}

export function isRefreshPaused(key: string, etag: string | undefined) {
  const pause = refreshPauses.get(key)
  return !!pause && pause.etag === etag && Date.now() < pause.until
}

export function clearRefreshPauses() {
  refreshPauses.clear()
}
