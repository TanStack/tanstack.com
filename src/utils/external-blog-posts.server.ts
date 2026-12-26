import * as v from 'valibot'
import type { LibraryId } from '~/libraries'
import { getBlobStorageCache } from '~/server/runtime/blob-storage.server'
import { scheduleHostRuntimeTask } from '~/server/runtime/host.server'
import { normalizeBlogAuthors, type BlogCardPost } from '~/utils/blog-format'

const DEFAULT_STANDARD_SITE_TIMEOUT_MS = 5000 // 5 seconds
const DEFAULT_STANDARD_SITE_CACHE_TTL_MS = 60 * 60 * 1000 // 1 hour
const DEFAULT_EXTERNAL_BLOG_RETRY_MS = 60 * 1000 // 1 minute
const STANDARD_SITE_DOCUMENT_COLLECTION = 'site.standard.document'
const STANDARD_SITE_PAGE_LIMIT = 100

const storedExternalBlogPostsSchema = v.object({
  refreshedAt: v.number(),
  posts: v.pipe(
    v.array(
      v.object({
        slug: v.string(),
        title: v.string(),
        published: v.string(),
        excerpt: v.string(),
        headerImage: v.optional(v.string()),
        authors: v.array(v.string()),
        library: v.string(),
        externalUrl: v.string(),
        source: v.string(),
      }),
    ),
    v.minLength(1),
  ),
})

type StoredExternalBlogPosts = {
  refreshedAt: number
  posts: Array<BlogCardPost>
}

const storedPostsBySource = new Map<string, StoredExternalBlogPosts>()
const latestRefreshBySource = new Map<
  string,
  { startedAt: number; posts: Promise<Array<BlogCardPost>> }
>()

type ExternalLibraryId = Extract<LibraryId, 'query' | 'router'>

type ExternalBlogItem = {
  title: string
  link: string
  excerpt: string
  published: string | undefined
  categories: Array<string>
}

type StandardSiteBlob = {
  ref?: {
    $link?: string
  }
  mimeType?: string
  size?: number
}

type StandardSiteDocument = {
  $type?: string
  canonicalUrl?: string
  coverImage?: StandardSiteBlob
  description?: string
  path?: string
  publishedAt?: string
  title?: string
}

type StandardSiteRecord = {
  uri: string
  value: StandardSiteDocument
}

type StandardSiteListRecordsResponse = {
  cursor?: string
  records?: Array<StandardSiteRecord>
}

type StandardSiteExternalBlogSource = {
  type: 'standard-site'
  id: string
  name: string
  siteUrl: string
  pdsUrl: string
  repo: string
  collection?: string
  slugPrefix: string
  authors: Array<string>
  libraries: ReadonlyArray<LibraryId>
  externalUrlSearchParams?: Record<string, string>
  cacheTtlMs?: number
  timeoutMs?: number
  maxPages?: number
  inferLibraries?: (item: ExternalBlogItem) => Array<LibraryId>
}

type ExternalBlogSource = StandardSiteExternalBlogSource

const externalBlogSources: ReadonlyArray<ExternalBlogSource> = [
  {
    type: 'standard-site',
    id: 'tkdodo',
    name: "TkDodo's Blog",
    siteUrl: 'https://tkdodo.eu',
    pdsUrl: 'https://eurosky.social',
    repo: 'did:plc:3nqrhu5mthmias3zc4a2ovzj',
    slugPrefix: 'tkdodo',
    authors: ['Dominik Dorfmeister'],
    libraries: ['query', 'router'],
    externalUrlSearchParams: {
      utm_source: 'tanstack.com',
      utm_medium: 'referral',
      utm_campaign: 'tanstack_blog',
    },
    inferLibraries: inferTanStackQueryAndRouterLibraries,
  },
]

function normalizeSearchValue(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function includesPhrase(value: string, phrase: string) {
  return value.includes(normalizeSearchValue(phrase))
}

function hasWord(value: string, word: string) {
  return new RegExp(`\\b${word}\\b`).test(value)
}

function inferTanStackQueryAndRouterLibraries(
  item: ExternalBlogItem,
): Array<LibraryId> {
  const signal = normalizeSearchValue(
    `${item.title} ${item.link} ${item.categories.join(' ')}`,
  )
  const libraries: Array<LibraryId> = []

  if (
    includesPhrase(signal, 'react query') ||
    includesPhrase(signal, 'tanstack query') ||
    includesPhrase(signal, 'tan stack query') ||
    hasWord(signal, 'query') ||
    hasWord(signal, 'queries')
  ) {
    libraries.push('query')
  }

  if (
    includesPhrase(signal, 'tanstack router') ||
    includesPhrase(signal, 'tan stack router')
  ) {
    libraries.push('router')
  }

  return libraries
}

export function inferExternalPostLibraries(
  title: string,
  link: string,
): Array<ExternalLibraryId> {
  return inferTanStackQueryAndRouterLibraries({
    title,
    link,
    excerpt: '',
    published: undefined,
    categories: [],
  }) as Array<ExternalLibraryId>
}

function parseStandardSitePublishedDate(publishedAt: string | undefined) {
  if (!publishedAt) {
    return undefined
  }

  const date = new Date(publishedAt)

  if (Number.isNaN(date.getTime())) {
    return undefined
  }

  return date.toISOString().slice(0, 10)
}

function slugify(value: string) {
  return normalizeSearchValue(value).replace(/\s+/g, '-')
}

function getExternalPostSlug(
  source: ExternalBlogSource,
  item: ExternalBlogItem,
) {
  try {
    const pathnameSlug = new URL(item.link).pathname
      .split('/')
      .filter(Boolean)
      .pop()

    if (pathnameSlug) {
      return `${source.slugPrefix}-${pathnameSlug}`
    }
  } catch {
    // Fall through to the title slug.
  }

  return `${source.slugPrefix}-${slugify(item.title)}`
}

function addSearchParams(
  url: string,
  searchParams: Record<string, string> | undefined,
) {
  if (!searchParams) {
    return url
  }

  try {
    const nextUrl = new URL(url)

    for (const [key, value] of Object.entries(searchParams)) {
      nextUrl.searchParams.set(key, value)
    }

    return nextUrl.toString()
  } catch {
    return url
  }
}

function buildStandardSiteCanonicalUrl(
  source: StandardSiteExternalBlogSource,
  document: StandardSiteDocument,
) {
  if (document.canonicalUrl) {
    return document.canonicalUrl
  }

  if (!document.path) {
    return undefined
  }

  return new URL(document.path, source.siteUrl).toString()
}

function buildStandardSiteBlobUrl(
  source: StandardSiteExternalBlogSource,
  blob: StandardSiteBlob | undefined,
) {
  const cid = blob?.ref?.$link

  if (!cid) {
    return undefined
  }

  const url = new URL('/xrpc/com.atproto.sync.getBlob', source.pdsUrl)
  url.searchParams.set('did', source.repo)
  url.searchParams.set('cid', cid)

  return url.toString()
}

async function fetchStandardSitePage(
  source: StandardSiteExternalBlogSource,
  cursor?: string,
): Promise<StandardSiteListRecordsResponse> {
  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(),
    source.timeoutMs ?? DEFAULT_STANDARD_SITE_TIMEOUT_MS,
  )

  try {
    const url = new URL('/xrpc/com.atproto.repo.listRecords', source.pdsUrl)
    url.searchParams.set('repo', source.repo)
    url.searchParams.set(
      'collection',
      source.collection ?? STANDARD_SITE_DOCUMENT_COLLECTION,
    )
    url.searchParams.set('limit', String(STANDARD_SITE_PAGE_LIMIT))

    if (cursor) {
      url.searchParams.set('cursor', cursor)
    }

    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'max-age=3600',
      },
      signal: controller.signal,
    })

    if (!response.ok) {
      throw new Error(
        `Failed to fetch ${url.toString()}: ${response.status} ${
          response.statusText
        }`,
      )
    }

    // Await here so the timeout also covers a body that stalls.
    const page: StandardSiteListRecordsResponse = await response.json()
    return page
  } finally {
    clearTimeout(timeout)
  }
}

async function fetchStandardSiteRecords(
  source: StandardSiteExternalBlogSource,
) {
  const records: Array<StandardSiteRecord> = []
  const maxPages = source.maxPages ?? 10
  let cursor: string | undefined

  for (let page = 0; page < maxPages; page++) {
    const response = await fetchStandardSitePage(source, cursor)
    const pageRecords = Array.isArray(response.records) ? response.records : []

    records.push(...pageRecords)

    if (!response.cursor || pageRecords.length < STANDARD_SITE_PAGE_LIMIT) {
      break
    }

    cursor = response.cursor
  }

  return records
}

function standardSiteRecordToBlogCardPost(
  source: StandardSiteExternalBlogSource,
  record: StandardSiteRecord,
): BlogCardPost | undefined {
  const document = record.value
  const title = document.title?.trim()
  const link = buildStandardSiteCanonicalUrl(source, document)
  const published = parseStandardSitePublishedDate(document.publishedAt)

  if (!title || !link || !published) {
    return undefined
  }

  const item: ExternalBlogItem = {
    title,
    link,
    excerpt: document.description?.trim() ?? '',
    published,
    categories: [],
  }
  const libraries =
    source.inferLibraries?.(item) ?? inferTanStackQueryAndRouterLibraries(item)

  if (!libraries.length) {
    return undefined
  }

  return {
    slug: getExternalPostSlug(source, item),
    title,
    published,
    excerpt: item.excerpt,
    headerImage: buildStandardSiteBlobUrl(source, document.coverImage),
    authors: normalizeBlogAuthors(source.authors),
    library: libraries.join(','),
    externalUrl: addSearchParams(link, source.externalUrlSearchParams),
    source: source.name,
  }
}

async function fetchStandardSiteBlogPosts(
  source: StandardSiteExternalBlogSource,
) {
  const records = await fetchStandardSiteRecords(source)

  return records.flatMap((record) => {
    const post = standardSiteRecordToBlogCardPost(source, record)

    return post ? [post] : []
  })
}

async function readStoredPosts(
  key: string,
): Promise<StoredExternalBlogPosts | undefined> {
  try {
    const entry = await getBlobStorageCache('githubContentCache')?.get(key)
    if (!entry) return undefined

    const stored = v.parse(
      storedExternalBlogPostsSchema,
      JSON.parse(entry.text),
    )
    return {
      refreshedAt: stored.refreshedAt,
      posts: stored.posts.map((post) => ({
        ...post,
        headerImage: post.headerImage,
      })),
    }
  } catch (error) {
    console.warn(`Unable to read stored external blog posts ${key}`, error)
    return undefined
  }
}

async function writeStoredPosts(key: string, stored: StoredExternalBlogPosts) {
  try {
    await getBlobStorageCache('githubContentCache')?.put(key, {
      metadata: {},
      text: JSON.stringify(stored),
    })
  } catch (error) {
    console.warn(`Unable to store external blog posts ${key}`, error)
  }
}

// Concurrent requests share one refresh. Its result is kept, including a failure,
// so each isolate tries the feed at most once per retry window. Not fetchCached:
// its expiry depends on a timer that Workers drop when the request ends, so a
// failure could stay cached.
function refreshExternalBlogPosts(
  source: ExternalBlogSource,
  key: string,
  fallback: Array<BlogCardPost>,
) {
  const latest = latestRefreshBySource.get(key)
  if (latest && Date.now() - latest.startedAt < DEFAULT_EXTERNAL_BLOG_RETRY_MS)
    return latest.posts

  const posts = loadExternalBlogPosts(source, key, fallback)
  latestRefreshBySource.set(key, { startedAt: Date.now(), posts })
  return posts
}

async function loadExternalBlogPosts(
  source: ExternalBlogSource,
  key: string,
  fallback: Array<BlogCardPost>,
) {
  try {
    const posts = await fetchStandardSiteBlogPosts(source)

    if (!posts.length) {
      throw new Error('The feed returned no usable posts')
    }

    const stored = { refreshedAt: Date.now(), posts }
    storedPostsBySource.set(key, stored)

    const write = () => writeStoredPosts(key, stored)
    if (!scheduleHostRuntimeTask(write)) await write()

    return posts
  } catch (error) {
    console.warn(
      `Unable to load external blog posts from ${source.name}`,
      error,
    )
    return fallback
  }
}

async function fetchExternalBlogPostsForSource(source: ExternalBlogSource) {
  const key = `external-blog-posts:${source.id}`
  const loaded = storedPostsBySource.get(key) ?? (await readStoredPosts(key))
  // A refresh can finish during a slow read, and its posts are newer.
  const stored = storedPostsBySource.get(key) ?? loaded

  if (stored) {
    storedPostsBySource.set(key, stored)

    const ttl = source.cacheTtlMs ?? DEFAULT_STANDARD_SITE_CACHE_TTL_MS
    if (Date.now() - stored.refreshedAt < ttl) return stored.posts
  }

  const refresh = refreshExternalBlogPosts(source, key, stored?.posts ?? [])
  // Scheduled even when we wait for it, so a visitor who leaves does not cancel
  // the refresh that other requests share.
  const scheduled = scheduleHostRuntimeTask(() => refresh)

  return stored && scheduled ? stored.posts : refresh
}

export async function getExternalBlogPosts(options?: {
  libraryId?: LibraryId
}) {
  const libraryId = options?.libraryId
  const sources = libraryId
    ? externalBlogSources.filter((source) =>
        source.libraries.includes(libraryId),
      )
    : externalBlogSources
  const postsBySource = await Promise.all(
    sources.map((source) => fetchExternalBlogPostsForSource(source)),
  )

  return postsBySource.flat()
}
