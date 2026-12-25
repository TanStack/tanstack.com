import * as v from 'valibot'
import { getBlobStorage } from '~/server/runtime/blob-storage.server'
import { scheduleHostRuntimeTask } from '~/server/runtime/host.server'
import { fetchBulkDownloads } from './intent.server'

// Last known monthly downloads for every package, shared by all isolates.
// Covers packages npm search does not list, and all packages while it is down.
const STORAGE_KEY = 'intent-download-counts/v1.json'
const LOOKUP_MAX_AGE_MS = 60 * 60 * 1000
const REFRESH_INTERVAL_MS = 5 * 60 * 1000
const REREAD_INTERVAL_MS = 60 * 1000

const storedCountsSchema = v.record(v.string(), v.number())

let nextRefreshAt = 0
let nextReadAt = 0
let knownCounts = new Map<string, number>()

async function readStoredCounts() {
  const storage = await getBlobStorage('npmDownloadCache')
  const object = await storage?.get(STORAGE_KEY)
  if (!object) return { counts: new Map<string, number>(), lookedUpAt: 0 }

  const counts = v.parse(storedCountsSchema, JSON.parse(await object.text()))
  return {
    counts: new Map(Object.entries(counts)),
    // When all packages were last looked up. Other writes do not change it.
    lookedUpAt: Number(object.metadata?.lookedUpAt ?? 0),
  }
}

// Not fetchCached: its expiry depends on a timer that Workers drop when the
// request ends, so an early empty read would stay cached.
export async function getStoredDownloadCounts() {
  if (Date.now() < nextReadAt) return knownCounts

  try {
    knownCounts = (await readStoredCounts()).counts
    nextReadAt = Date.now() + REREAD_INTERVAL_MS
  } catch (error) {
    console.warn('[Intent] Reading stored download counts failed:', error)
  }
  return knownCounts
}

// Looks up packages npm search does not list, after the response is sent.
export function scheduleDownloadCountRefresh(
  packageNames: Array<string>,
  searchCounts: Map<string, number>,
) {
  if (Date.now() < nextRefreshAt) return
  nextRefreshAt = Date.now() + REFRESH_INTERVAL_MS

  scheduleHostRuntimeTask(async () => {
    try {
      await refreshStoredCounts(packageNames, searchCounts)
    } catch (error) {
      console.warn('[Intent] Refreshing download counts failed:', error)
    }
  })
}

async function refreshStoredCounts(
  packageNames: Array<string>,
  searchCounts: Map<string, number>,
) {
  const storage = await getBlobStorage('npmDownloadCache')
  if (!storage) return

  const { counts, lookedUpAt } = await readStoredCounts()
  const isStale = Date.now() - lookedUpAt > LOOKUP_MAX_AGE_MS
  const lookedUp = await fetchBulkDownloads(
    packageNames.filter(
      (name) => !searchCounts.has(name) && (isStale || !counts.has(name)),
    ),
  )
  const hasNewCounts =
    lookedUp.size > 0 ||
    [...searchCounts.keys()].some((name) => !counts.has(name))
  if (!isStale && !hasNewCounts) return

  // Failed lookups are absent from lookedUp, so the last good count stays.
  // Read again: another isolate may have stored counts during the lookups.
  const latest = await readStoredCounts()
  await storage.put(
    STORAGE_KEY,
    JSON.stringify(
      Object.fromEntries([...latest.counts, ...searchCounts, ...lookedUp]),
    ),
    {
      contentType: 'application/json; charset=utf-8',
      metadata: {
        lookedUpAt: String(
          isStale && lookedUp.size > 0 ? Date.now() : latest.lookedUpAt,
        ),
      },
    },
  )
}
