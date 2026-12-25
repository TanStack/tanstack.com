import { readDocsFreshness } from './docs-freshness'
import { getDocsTitle } from './docs-title'
import { notFound } from '@tanstack/react-router'
import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import * as v from 'valibot'
import { extractFrameworksFromMarkdown } from './markdown/filterFrameworkContent'
import { buildRedirectManifest, type RedirectManifestEntry } from './redirects'
import { isValidRepoPath, MAX_REPO_PATH_LENGTH } from './repo-path'
import { removeLeadingSlash } from './utils'
import type { DocsRedirectManifest } from './docs-redirects'
import type { GitHubFileNode } from './documents.server'
import { getBranch, getLibrary } from '~/libraries'
import { getClientExampleConfig } from './client-example-config'
import { rewriteWorkspaceProtocolDependencies } from './repository-example'

export type DocsTreeNode = {
  path: string
  children?: Array<DocsTreeNode>
}

type DocsManifest = DocsRedirectManifest

type RepoFileRequest = {
  repo: string
  branch: string
  filePath: string
}

type RepoDirectoryRequest = {
  repo: string
  branch: string
  startingPath: string
}

type ClientExampleRequest = {
  example: string
  framework: string
  libraryId: string
  version: string
}

// Inputs feed into a database cache key + a GitHub API URL. They must be
// shaped like real repo/ref/path values — anything else is a broken backlink,
// a scraper, or a probe and shouldn't get the privilege of becoming a row.
// See assertValidCacheKey in github-content-cache.server.ts for the matching
// defense at the cache boundary.
const repoSchema = v.pipe(
  v.string(),
  v.maxLength(100),
  v.regex(/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/),
)

const branchSchema = v.pipe(
  v.string(),
  v.maxLength(100),
  v.regex(/^[a-zA-Z0-9._/-]+$/),
  v.check(
    (s) =>
      !s.includes('..') &&
      !s.startsWith('/') &&
      !s.endsWith('/') &&
      !s.includes('//'),
    'invalid branch',
  ),
)

const repoPathSchema = v.pipe(
  v.string(),
  v.maxLength(MAX_REPO_PATH_LENGTH),
  v.check(isValidRepoPath, 'invalid path'),
)

const repoFileInput = v.object({
  repo: repoSchema,
  branch: branchSchema,
  filePath: repoPathSchema,
})

const repoDirectoryInput = v.object({
  repo: repoSchema,
  branch: branchSchema,
  startingPath: repoPathSchema,
})

const clientExampleInput = v.object({
  example: repoPathSchema,
  framework: v.pipe(v.string(), v.maxLength(50)),
  libraryId: v.pipe(v.string(), v.maxLength(50)),
  version: branchSchema,
})

const docsManifestInput = v.object({
  repo: repoSchema,
  branch: branchSchema,
  docsRoot: repoPathSchema,
})

const docsRedirectInput = v.object({
  repo: repoSchema,
  branch: branchSchema,
  docsRoot: repoPathSchema,
  docsPaths: v.array(v.pipe(v.string(), v.maxLength(512))),
})

// Matches RAW_FETCH_CONCURRENCY in github-example.server.ts.
const DOCS_MANIFEST_FETCH_CONCURRENCY = 6

export async function mapWithConcurrency<T, TResult>(
  values: Array<T>,
  concurrency: number,
  fn: (value: T) => Promise<TResult>,
) {
  const results = new Array<TResult>(values.length)
  let index = 0

  const workers = Array.from(
    { length: Math.min(concurrency, values.length) },
    async () => {
      while (index < values.length) {
        const currentIndex = index
        index += 1
        results[currentIndex] = await fn(values[currentIndex])
      }
    },
  )

  await Promise.all(workers)

  return results
}

const temporarilyUnavailableMarkdown = `# Content temporarily unavailable

We are having trouble fetching this document from GitHub right now. Please try again in a minute.`

const loadDocumentsServerModule = createServerOnlyFn(
  () => import('./documents.server'),
)

const loadGitHubContentCacheServerModule = createServerOnlyFn(
  () => import('./github-content-cache.server'),
)

const loadGitHubPageReadsServerModule = createServerOnlyFn(
  () => import('./github-page-reads.server'),
)

const loadGitHubExampleServerModule = createServerOnlyFn(
  () => import('./github-example.server'),
)

function buildUnavailableFile(filePath: string) {
  if (filePath.toLowerCase().endsWith('.md')) {
    return temporarilyUnavailableMarkdown
  }

  return 'Content temporarily unavailable. Please try again in a minute.'
}

async function readRepoFileOrFallback(
  repo: string,
  branch: string,
  filePath: string,
) {
  const [{ fetchRepoFile, isRecoverableGitHubContentError }, { readForPage }] =
    await Promise.all([
      loadDocumentsServerModule(),
      loadGitHubPageReadsServerModule(),
    ])

  try {
    const { value, isOutdated } = await readForPage(() =>
      fetchRepoFile(repo, branch, filePath),
    )
    return { file: value, isFallback: false, isOutdated }
  } catch (error) {
    if (!isRecoverableGitHubContentError(error)) {
      throw error
    }

    return {
      file: buildUnavailableFile(filePath),
      isFallback: true,
      isOutdated: false,
    }
  }
}

function setDocsCacheHeaders(cdnCacheControl: string) {
  setResponseHeader('Cache-Control', 'public, max-age=0, must-revalidate')
  setResponseHeader('Cloudflare-CDN-Cache-Control', cdnCacheControl)
}

export function isDocsManifest(value: unknown): value is DocsManifest {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('paths' in value) ||
    !('redirects' in value)
  )
    return false
  if (
    !Array.isArray(value.paths) ||
    !value.paths.every((path) => typeof path === 'string') ||
    typeof value.redirects !== 'object' ||
    value.redirects === null ||
    Array.isArray(value.redirects) ||
    !Object.values(value.redirects).every(
      (target) => typeof target === 'string',
    )
  )
    return false
  if (
    !('lastModifiedByPath' in value) ||
    value.lastModifiedByPath === undefined
  )
    return true
  return (
    typeof value.lastModifiedByPath === 'object' &&
    value.lastModifiedByPath !== null &&
    !Array.isArray(value.lastModifiedByPath) &&
    Object.values(value.lastModifiedByPath).every(
      (updated) => readDocsFreshness({ updated }).updated !== undefined,
    )
  )
}

// Extracted so tests can inject a fake fetchFile without hitting real
// GitHub network/cache.
export async function collectRedirectEntriesForFile(
  node: DocsTreeNode,
  opts: {
    docsRoot: string
    fetchFile: (filePath: string) => Promise<string | null>
    onCanonicalPath: (canonicalPath: string) => void
    onLastModified?: (canonicalPath: string, date: string) => void
  },
): Promise<Array<RedirectManifestEntry>> {
  const { extractFrontMatter, isRecoverableGitHubContentError } =
    await loadDocumentsServerModule()
  const canonicalPath = getCanonicalDocsPath(node.path, opts.docsRoot)

  if (canonicalPath === null) {
    return []
  }

  opts.onCanonicalPath(canonicalPath)

  let file: string | null
  try {
    file = await opts.fetchFile(node.path)
  } catch (error) {
    if (!isRecoverableGitHubContentError(error)) {
      throw error
    }

    return []
  }

  if (!file) {
    return []
  }

  const frontMatter = extractFrontMatter(file)
  const updated = readDocsFreshness(frontMatter.data).updated
  if (updated) opts.onLastModified?.(canonicalPath, updated)
  const entries: Array<RedirectManifestEntry> = []

  for (const redirectFrom of frontMatter.data.redirectFrom ?? []) {
    const normalizedRedirect = normalizeDocsRedirectPath(
      redirectFrom,
      opts.docsRoot,
    )

    if (!normalizedRedirect || normalizedRedirect === canonicalPath) {
      continue
    }

    entries.push({
      from: normalizedRedirect,
      to: canonicalPath,
      source: node.path,
    })
  }

  return entries
}

async function buildDocsManifest({
  repo,
  branch,
  docsRoot,
}: {
  repo: string
  branch: string
  docsRoot: string
}): Promise<DocsManifest> {
  const { fetchApiContents, fetchRepoFile } = await loadDocumentsServerModule()
  const nodes = await fetchApiContents(repo, branch, docsRoot)

  if (!nodes) {
    return { paths: [], redirects: {} }
  }

  return collectDocsManifest(nodes, docsRoot, (filePath) =>
    fetchRepoFile(repo, branch, filePath),
  )
}

export async function collectDocsManifest(
  nodes: Array<DocsTreeNode>,
  docsRoot: string,
  fetchFile: (filePath: string) => Promise<string | null>,
): Promise<DocsManifest> {
  const markdownFiles = flattenDocsNodes(nodes).filter((node) =>
    node.path.endsWith('.md'),
  )
  const markdownPaths = new Set(markdownFiles.map((node) => node.path))
  const paths = new Set<string>()
  const lastModifiedByPath: Record<string, string> = {}

  // A recoverable error on one file must not fail the whole manifest build
  // (see collectRedirectEntriesForFile).
  const redirectsByFile = await mapWithConcurrency(
    markdownFiles,
    DOCS_MANIFEST_FETCH_CONCURRENCY,
    (node) =>
      collectRedirectEntriesForFile(node, {
        docsRoot,
        fetchFile,
        onCanonicalPath: (canonicalPath) => paths.add(canonicalPath),
        onLastModified: (path, date) => {
          // loadDocs tries the sibling .md file before /index.md.
          if (
            !node.path.endsWith('/index.md') ||
            !markdownPaths.has(node.path.replace(/\/index\.md$/, '.md'))
          ) {
            lastModifiedByPath[path] = date
          }
        },
      }),
  )

  return {
    paths: Array.from(paths),
    lastModifiedByPath,
    redirects: buildRedirectManifest(redirectsByFile.flat(), {
      label: `docs redirects for ${docsRoot}`,
    }),
  }
}

async function buildDocsPathManifest({
  repo,
  branch,
  docsRoot,
}: {
  repo: string
  branch: string
  docsRoot: string
}): Promise<DocsManifest> {
  const { fetchApiContents } = await loadDocumentsServerModule()
  const nodes = await fetchApiContents(repo, branch, docsRoot)

  if (!nodes) {
    return { paths: [], redirects: {} }
  }

  const paths = flattenDocsNodes(nodes)
    .filter((node) => node.path.endsWith('.md'))
    .flatMap((node) => {
      const canonicalPath = getCanonicalDocsPath(node.path, docsRoot)
      return canonicalPath === null ? [] : [canonicalPath]
    })

  return {
    paths,
    redirects: {},
  }
}

export const fetchDocsManifest = createServerFn({ method: 'GET' })
  .validator(docsManifestInput)
  .handler(async ({ data }) => {
    const { repo, branch, docsRoot } = data
    const [{ shouldUseLocalDocsFiles }, { getCachedDocsArtifact }] =
      await Promise.all([
        loadDocumentsServerModule(),
        loadGitHubContentCacheServerModule(),
      ])

    if (shouldUseLocalDocsFiles()) {
      return buildDocsManifest({ repo, branch, docsRoot })
    }

    return getCachedDocsArtifact({
      repo,
      gitRef: branch,
      docsRoot,
      artifactType: 'docs-manifest',
      artifactKey: 'default',
      isValue: isDocsManifest,
      build: () => buildDocsManifest({ repo, branch, docsRoot }),
    })
  })

export const fetchDocsPathManifest = createServerFn({ method: 'GET' })
  .validator(docsManifestInput)
  .handler(async ({ data }) => {
    const { repo, branch, docsRoot } = data
    const [{ shouldUseLocalDocsFiles }, { getCachedDocsArtifact }] =
      await Promise.all([
        loadDocumentsServerModule(),
        loadGitHubContentCacheServerModule(),
      ])

    if (shouldUseLocalDocsFiles()) {
      return buildDocsPathManifest({ repo, branch, docsRoot })
    }

    return getCachedDocsArtifact({
      repo,
      gitRef: branch,
      docsRoot,
      artifactType: 'docs-path-manifest',
      artifactKey: 'default',
      isValue: isDocsManifest,
      build: () => buildDocsPathManifest({ repo, branch, docsRoot }),
    })
  })

export const fetchDocsRedirect = createServerFn({ method: 'GET' })
  .validator(docsRedirectInput)
  .handler(async ({ data }) => {
    const { isRecoverableGitHubContentError } =
      await loadDocumentsServerModule()
    let manifest: DocsManifest

    try {
      manifest = await fetchDocsManifest({
        data: {
          repo: data.repo,
          branch: data.branch,
          docsRoot: data.docsRoot,
        },
      })
    } catch (error) {
      if (isRecoverableGitHubContentError(error)) {
        return null
      }

      throw error
    }

    for (const docsPath of data.docsPaths) {
      const normalizedDocsPath = normalizeDocsRedirectPath(
        docsPath,
        data.docsRoot,
      )

      if (!normalizedDocsPath) {
        continue
      }

      const redirectedPath = manifest.redirects[normalizedDocsPath]

      if (redirectedPath !== undefined) {
        return redirectedPath
      }
    }

    return null
  })

export const fetchDocs = createServerFn({ method: 'GET' })
  .validator(repoFileInput)
  .handler(async ({ data }: { data: RepoFileRequest }) => {
    const { repo, branch, filePath } = data
    const result = await readRepoFileOrFallback(repo, branch, filePath)

    if (!result.file) {
      throw notFound()
    }

    const { extractFrontMatter } = await loadDocumentsServerModule()
    const frontMatter = extractFrontMatter(result.file)
    const description = frontMatter.data.description
    const keywords = extractFrontMatterKeywords(frontMatter.data.keywords)

    setDocsCacheHeaders(
      result.isFallback || result.isOutdated
        ? 'no-store'
        : 'public, max-age=3600, stale-while-revalidate=86400',
    )
    if (result.isFallback) setResponseHeader('Cache-Control', 'no-store')

    return {
      content: frontMatter.content,
      isFallback: result.isFallback,
      title: getDocsTitle(frontMatter.data?.title, frontMatter.content),
      description,
      keywords,
      frameworks: extractFrameworksFromMarkdown(frontMatter.content),
      filePath,
      frontmatter: frontMatter.data,
      freshness: readDocsFreshness(frontMatter.data),
    }
  })

function extractFrontMatterKeywords(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const normalized = value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0)

    return normalized.length > 0 ? normalized.join(', ') : undefined
  }

  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
  }

  return undefined
}

export const fetchFile = createServerFn({ method: 'GET' })
  .validator(repoFileInput)
  .handler(async ({ data }: { data: RepoFileRequest }) => {
    const { repo, branch, filePath } = data
    const result = await readRepoFileOrFallback(repo, branch, filePath)

    if (!result.file) {
      throw notFound()
    }

    setDocsCacheHeaders(
      result.isFallback || result.isOutdated
        ? 'no-store'
        : 'public, max-age=300, stale-while-revalidate=300',
    )
    if (result.isFallback) setResponseHeader('Cache-Control', 'no-store')

    return result.file
  })

export const fetchRepoDirectoryContents = createServerFn({
  method: 'GET',
})
  .validator(repoDirectoryInput)
  .handler(async ({ data }: { data: RepoDirectoryRequest }) => {
    const { repo, branch, startingPath } = data
    const [
      { fetchApiContents, isRecoverableGitHubContentError },
      { readForPage },
    ] = await Promise.all([
      loadDocumentsServerModule(),
      loadGitHubPageReadsServerModule(),
    ])
    let githubContents: Array<GitHubFileNode> | null
    let isOutdated: boolean

    try {
      const result = await readForPage(() =>
        fetchApiContents(repo, branch, startingPath),
      )
      githubContents = result.value
      isOutdated = result.isOutdated
    } catch (error) {
      if (!isRecoverableGitHubContentError(error)) {
        throw error
      }

      return null
    }

    setDocsCacheHeaders(
      isOutdated
        ? 'no-store'
        : 'public, max-age=300, stale-while-revalidate=300',
    )

    return githubContents
  })

export const fetchClientExampleFiles = createServerFn({ method: 'GET' })
  .validator(clientExampleInput)
  .handler(async ({ data }: { data: ClientExampleRequest }) => {
    const config = getClientExampleConfig({
      framework: data.framework,
      libraryId: data.libraryId,
      slug: data.example,
      version: data.version,
    })

    if (!config) {
      return {
        success: false as const,
        error: 'Example is not supported by the client runtime',
        reason: 'not-found' as const,
      }
    }

    const library = getLibrary(config.libraryId)
    const gitRef = getBranch(library, data.version)
    const examplePath = `examples/${config.framework}/${config.slug}`
    const {
      ensureCacheableFetchExampleFilesResponse,
      fetchExampleFiles,
      isFetchExampleFilesResponse,
    } = await loadGitHubExampleServerModule()
    const { getCachedDocsArtifact } = await loadGitHubContentCacheServerModule()
    const result = await getCachedDocsArtifact({
      artifactKey: 'workspace-v2',
      artifactType: 'client-example',
      build: async () => {
        const fetched = ensureCacheableFetchExampleFilesResponse(
          await fetchExampleFiles(library.repo, gitRef, examplePath, {
            preserveBinary: true,
          }),
        )

        if (!fetched.success) {
          return fetched
        }

        return {
          ...fetched,
          files: rewriteWorkspaceProtocolDependencies(fetched.files),
        }
      },
      docsRoot: examplePath,
      gitRef,
      isValue: isFetchExampleFilesResponse,
      repo: library.repo,
    })

    setDocsCacheHeaders('public, max-age=300, stale-while-revalidate=300')

    return result
  })

function flattenDocsNodes(nodes: Array<DocsTreeNode>): Array<DocsTreeNode> {
  return nodes.flatMap((node) => [
    node,
    ...flattenDocsNodes(node.children ?? []),
  ])
}

function getCanonicalDocsPath(filePath: string, docsRoot: string) {
  const normalizedFilePath = removeLeadingSlash(filePath)
  const normalizedDocsRoot = removeLeadingSlash(docsRoot)
  const docsRootPrefix = `${normalizedDocsRoot}/`

  if (!normalizedFilePath.startsWith(docsRootPrefix)) {
    return null
  }

  return normalizedFilePath
    .slice(docsRootPrefix.length)
    .replace(/\.md$/, '')
    .replace(/\/index$/, '')
}

function normalizeDocsRedirectPath(path: string, docsRoot?: string) {
  const normalizedPath = removeLeadingSlash(path.trim()).replace(/\/+$/g, '')

  if (!normalizedPath || !isValidRepoPath(normalizedPath)) {
    return null
  }

  const docsRootPrefix = getDocsRootPrefix(docsRoot)

  if (docsRootPrefix && normalizedPath.startsWith(`${docsRootPrefix}/`)) {
    return normalizedPath.slice(docsRootPrefix.length + 1) || ''
  }

  return normalizedPath
}

function getDocsRootPrefix(docsRoot?: string) {
  if (!docsRoot) {
    return null
  }

  const normalizedDocsRoot = removeLeadingSlash(docsRoot).replace(/\/+$/g, '')

  if (!normalizedDocsRoot.startsWith('docs/')) {
    return null
  }

  return normalizedDocsRoot.slice('docs/'.length) || null
}
