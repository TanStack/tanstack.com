import { db, isDatabaseConfigured } from '~/db/client'
import {
  showcases,
  auditLogs,
  type ShowcaseStatus,
  type ShowcaseUseCase,
} from '~/db/schema'
import { and, eq, or, sql, desc, isNotNull, arrayOverlaps } from 'drizzle-orm'
import { requireCapability } from './auth.server'
import { getEffectiveCapabilities } from './capabilities.server'
import { libraryIds } from '~/libraries/ids'
import {
  expandLibraryDependencies,
  parseShowcaseUrl,
  showcaseDecisions,
} from './showcase.shared'
import { notFound } from '@tanstack/react-router'
import { hasCapability, SHOWCASE_USE_CASES } from '~/db/types'
import { notifyModerators, formatShowcaseSubmittedEmail } from './email.server'

const { published } = showcaseDecisions
export const publishedShowcaseCondition = and(
  eq(showcases.status, published.status),
  eq(showcases.placement, published.placement),
  eq(showcases.isFeatured, published.isFeatured),
)

// Sort before pagination so Query-only projects follow the entire main group.
export const showcaseOrder = [
  sql`(${showcases.libraries} = ARRAY['query']::text[] AND NOT ${showcases.isMajorBrand})`,
  desc(showcases.updatedAt),
  showcases.id,
]

export const publicShowcaseColumns = {
  id: showcases.id,
  name: showcases.name,
  tagline: showcases.tagline,
  description: showcases.description,
  url: showcases.url,
  logoUrl: showcases.logoUrl,
  screenshotUrl: showcases.screenshotUrl,
  sourceUrl: showcases.sourceUrl,
  libraries: showcases.libraries,
  useCases: showcases.useCases,
  isFeatured: showcases.isFeatured,
  status: showcases.status,
  placement: showcases.placement,
  createdAt: showcases.createdAt,
  updatedAt: showcases.updatedAt,
}

// Valid library IDs for validation
const validLibraryIds: readonly string[] = libraryIds

// Valid use cases for validation
const validUseCases: readonly string[] = SHOWCASE_USE_CASES

/**
 * Require the user to have the moderate-showcases capability
 */
export async function requireModerateShowcases() {
  return await requireCapability({
    data: { capability: 'moderate-showcases' },
  })
}

/**
 * Validate that user owns the showcase
 */
export async function validateShowcaseOwnership(
  showcaseId: string,
  userId: string,
): Promise<void> {
  const showcase = await db.query.showcases.findFirst({
    where: eq(showcases.id, showcaseId),
  })

  if (!showcase) {
    throw notFound()
  }

  if (showcase.userId !== userId) {
    throw new Error('You do not have permission to modify this showcase')
  }
}

/**
 * Check if user has reached the pending submission limit
 * Returns true if limit is reached, false otherwise
 */
export async function checkPendingSubmissionLimit(
  userId: string,
): Promise<boolean> {
  const pendingSubmissions = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(showcases)
    .where(and(eq(showcases.userId, userId), eq(showcases.status, 'pending')))

  const count = pendingSubmissions[0]?.count ?? 0
  if (count < 5) return false

  // Reviewers also submit projects on behalf of the team.
  const capabilities = await getEffectiveCapabilities(userId)
  return !hasCapability(capabilities, 'moderate-showcases')
}

/**
 * Validate library IDs
 */
export function validateLibraryIds(libraries: string[]): void {
  const invalid = libraries.filter((lib) => !validLibraryIds.includes(lib))
  if (invalid.length > 0) {
    throw new Error(
      `Invalid library IDs: ${invalid.join(', ')}. Valid IDs: ${validLibraryIds.join(', ')}`,
    )
  }
}

/**
 * Validate use cases
 */
export function validateUseCases(useCases: string[]): void {
  const invalid = useCases.filter((uc) => !validUseCases.includes(uc))
  if (invalid.length > 0) {
    throw new Error(
      `Invalid use cases: ${invalid.join(', ')}. Valid use cases: ${validUseCases.join(', ')}`,
    )
  }
}

/**
 * Validate URLs in showcase data
 */
export function validateShowcaseUrls(data: {
  url: string
  screenshotUrl: string
  logoUrl?: string | null
  sourceUrl?: string | null
}): void {
  if (!parseShowcaseUrl(data.url)) {
    throw new Error('Invalid URL format')
  }
  if (!parseShowcaseUrl(data.screenshotUrl)) {
    throw new Error('Invalid screenshot URL format')
  }
  if (data.logoUrl && !parseShowcaseUrl(data.logoUrl)) {
    throw new Error('Invalid logo URL format')
  }
  if (data.sourceUrl && !parseShowcaseUrl(data.sourceUrl)) {
    throw new Error('Invalid source code URL format')
  }
}

// ============================================================================
// Core Operations - Accept userId directly, usable by both UI and MCP
// ============================================================================

export interface SubmitShowcaseData {
  name: string
  tagline: string
  description: string
  url: string
  logoUrl?: string
  screenshotUrl: string
  sourceUrl?: string
  libraries: string[]
  useCases: ShowcaseUseCase[]
}

export interface SubmitShowcaseOptions {
  userId: string
  source?: 'web' | 'mcp'
}

/**
 * Core: Submit a new showcase
 */
export async function submitShowcaseCore(
  data: SubmitShowcaseData,
  options: SubmitShowcaseOptions,
) {
  const { userId, source = 'web' } = options

  // Check pending submission limit
  const limitReached = await checkPendingSubmissionLimit(userId)
  if (limitReached) {
    throw new Error(
      'You have reached the limit of 5 pending submissions. Please wait for existing submissions to be reviewed.',
    )
  }

  // Validate URLs
  validateShowcaseUrls({
    url: data.url,
    screenshotUrl: data.screenshotUrl,
    logoUrl: data.logoUrl,
    sourceUrl: data.sourceUrl,
  })

  // Validate library IDs
  validateLibraryIds(data.libraries)

  // Validate use cases
  if (data.useCases.length > 0) {
    validateUseCases(data.useCases)
  }

  // Expand library dependencies (e.g., Start includes Router)
  const expandedLibraries = expandLibraryDependencies(data.libraries)

  // Create showcase
  const [newShowcase] = await db
    .insert(showcases)
    .values({
      userId,
      name: data.name,
      tagline: data.tagline,
      description: data.description,
      url: data.url,
      logoUrl: data.logoUrl,
      screenshotUrl: data.screenshotUrl,
      sourceUrl: data.sourceUrl,
      libraries: expandedLibraries,
      useCases: data.useCases,
      ...showcaseDecisions.private,
    })
    .returning()

  // Log the creation
  await db.insert(auditLogs).values({
    actorId: userId,
    action: 'showcase.create',
    targetType: 'showcase',
    targetId: newShowcase.id,
    details: {
      name: data.name,
      url: data.url,
      libraries: expandedLibraries,
      source,
    },
  })

  notifyModerators({
    capability: 'moderate-showcases',
    ...formatShowcaseSubmittedEmail({ id: newShowcase.id }),
  })

  return {
    id: newShowcase.id,
    status: newShowcase.status,
  }
}

export interface UpdateShowcaseData {
  showcaseId: string
  name: string
  tagline: string
  description: string
  url: string
  logoUrl?: string
  screenshotUrl: string
  sourceUrl?: string | null
  libraries: string[]
  useCases: ShowcaseUseCase[]
}

export interface UpdateShowcaseOptions {
  userId: string
  source?: 'web' | 'mcp'
}

/**
 * Core: Update an existing showcase (resets to pending)
 */
export async function updateShowcaseCore(
  data: UpdateShowcaseData,
  options: UpdateShowcaseOptions,
) {
  const { userId, source = 'web' } = options

  // Validate ownership
  await validateShowcaseOwnership(data.showcaseId, userId)

  // Validate URLs
  validateShowcaseUrls({
    url: data.url,
    screenshotUrl: data.screenshotUrl,
    logoUrl: data.logoUrl,
    sourceUrl: data.sourceUrl,
  })

  // Validate library IDs
  validateLibraryIds(data.libraries)

  // Validate use cases
  if (data.useCases.length > 0) {
    validateUseCases(data.useCases)
  }

  // Expand library dependencies
  const expandedLibraries = expandLibraryDependencies(data.libraries)

  // Get existing showcase for audit log
  const [existing] = await db
    .select()
    .from(showcases)
    .where(eq(showcases.id, data.showcaseId))
    .limit(1)

  // Update showcase - edits reset to pending
  await db
    .update(showcases)
    .set({
      name: data.name,
      tagline: data.tagline,
      description: data.description,
      url: data.url,
      logoUrl: data.logoUrl ?? null,
      screenshotUrl: data.screenshotUrl,
      sourceUrl: data.sourceUrl ?? null,
      libraries: expandedLibraries,
      useCases: data.useCases,
      isMajorBrand: false,
      ...showcaseDecisions.private,
      updatedAt: new Date(),
    })
    .where(eq(showcases.id, data.showcaseId))

  // Log the update
  await db.insert(auditLogs).values({
    actorId: userId,
    action: 'showcase.update',
    targetType: 'showcase',
    targetId: data.showcaseId,
    details: {
      before: existing,
      after: {
        name: data.name,
        url: data.url,
        libraries: expandedLibraries,
        isMajorBrand: false,
        ...showcaseDecisions.private,
      },
      source,
    },
  })

  return { success: true }
}

export interface DeleteShowcaseOptions {
  userId: string
  source?: 'web' | 'mcp'
}

/**
 * Core: Delete a showcase
 */
export async function deleteShowcaseCore(
  showcaseId: string,
  options: DeleteShowcaseOptions,
) {
  const { userId, source = 'web' } = options

  // Validate ownership
  await validateShowcaseOwnership(showcaseId, userId)

  // Get existing for audit log
  const [existing] = await db
    .select()
    .from(showcases)
    .where(eq(showcases.id, showcaseId))
    .limit(1)

  // Delete showcase
  await db.delete(showcases).where(eq(showcases.id, showcaseId))

  // Log the deletion
  await db.insert(auditLogs).values({
    actorId: userId,
    action: 'showcase.delete',
    targetType: 'showcase',
    targetId: showcaseId,
    details: { deleted: existing, source },
  })

  return { success: true }
}

export interface GetMyShowcasesOptions {
  userId: string
  pagination?: {
    page?: number
    pageSize?: number
  }
  status?: ShowcaseStatus
}

/**
 * Core: Get user's own showcases
 */
export async function getMyShowcasesCore(options: GetMyShowcasesOptions) {
  const { userId, pagination = {}, status } = options
  const page = pagination.page ?? 1
  const pageSize = pagination.pageSize ?? 20

  // Build where conditions
  const conditions = [eq(showcases.userId, userId)]

  if (status) {
    conditions.push(eq(showcases.status, status))
  }

  const whereClause = and(...conditions)

  // Get total count
  const [countResult] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(showcases)
    .where(whereClause)

  const total = countResult?.count ?? 0

  // Get paginated results
  const offset = (page - 1) * pageSize
  const showcaseList = await db
    .select(publicShowcaseColumns)
    .from(showcases)
    .where(whereClause)
    .orderBy(desc(showcases.createdAt))
    .limit(pageSize)
    .offset(offset)

  return {
    showcases: showcaseList,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
  }
}

export interface SearchShowcasesFilters {
  libraryIds?: string[]
  useCases?: ShowcaseUseCase[]
  hasSourceCode?: boolean
  q?: string
}

export interface SearchShowcasesOptions {
  filters?: SearchShowcasesFilters
  pagination?: {
    page?: number
    pageSize?: number
  }
}

/**
 * Search published projects. Callers cannot choose a different audience.
 */
export async function searchShowcasesCore(
  options: SearchShowcasesOptions = {},
) {
  const { filters = {}, pagination = {} } = options
  const page = pagination.page ?? 1
  const pageSize = pagination.pageSize ?? 24

  if (
    process.env.NODE_ENV === 'development' &&
    !(await isDatabaseConfigured())
  ) {
    return {
      showcases: [],
      pagination: { page, pageSize, total: 0, totalPages: 0 },
    }
  }

  // Build where conditions
  const conditions = [publishedShowcaseCondition]

  if (filters.libraryIds && filters.libraryIds.length > 0) {
    conditions.push(arrayOverlaps(showcases.libraries, filters.libraryIds))
  }

  if (filters.useCases && filters.useCases.length > 0) {
    conditions.push(arrayOverlaps(showcases.useCases, filters.useCases))
  }

  if (filters.hasSourceCode === true) {
    conditions.push(isNotNull(showcases.sourceUrl))
  }

  if (filters.q && filters.q.trim()) {
    const searchTerm = `%${filters.q.trim().toLowerCase()}%`
    conditions.push(
      sql`(
        LOWER(${showcases.name}) LIKE ${searchTerm} OR
        LOWER(${showcases.tagline}) LIKE ${searchTerm} OR
        LOWER(COALESCE(${showcases.description}, '')) LIKE ${searchTerm} OR
        LOWER(${showcases.url}) LIKE ${searchTerm}
      )`,
    )
  }

  const whereClause = and(...conditions)

  // Get total count
  const [countResult] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(showcases)
    .where(whereClause)

  const total = countResult?.count ?? 0

  const offset = (page - 1) * pageSize
  const showcaseList = await db
    .select({ showcase: publicShowcaseColumns })
    .from(showcases)
    .where(whereClause)
    .orderBy(...showcaseOrder)
    .limit(pageSize)
    .offset(offset)

  return {
    showcases: showcaseList,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
  }
}

export interface GetShowcaseOptions {
  userId?: string
}

/**
 * Core: Get a single showcase by ID
 * Owners can also preview their own private applications.
 */
export async function getShowcaseCore(
  showcaseId: string,
  options: GetShowcaseOptions = {},
) {
  const { userId } = options
  if (process.env.NODE_ENV === 'development' && !(await isDatabaseConfigured()))
    throw notFound()

  const [result] = await db
    .select({ showcase: publicShowcaseColumns, ownerId: showcases.userId })
    .from(showcases)
    .where(
      and(
        eq(showcases.id, showcaseId),
        or(
          publishedShowcaseCondition,
          userId ? eq(showcases.userId, userId) : undefined,
        ),
      ),
    )
    .limit(1)

  if (!result) {
    throw notFound()
  }

  return { showcase: result.showcase, isOwner: result.ownerId === userId }
}
