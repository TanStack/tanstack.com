import { createServerFn } from '@tanstack/react-start'
import * as v from 'valibot'
import { db } from '~/db/client'
import { showcases, users, auditLogs } from '~/db/schema'
import { eq, ne, and, or, sql, desc, ilike, arrayOverlaps } from 'drizzle-orm'
import { getAuthenticatedUser } from './auth.server-helpers'
import { getCurrentUser } from './auth.functions'
import {
  requireModerateShowcases,
  validateShowcaseUrls,
  validateLibraryIds,
  publishedShowcaseCondition,
  showcaseOrder,
  // Core operations
  submitShowcaseCore,
  updateShowcaseCore,
  deleteShowcaseCore,
  getMyShowcasesCore,
  searchShowcasesCore,
  publicShowcaseColumns,
  getShowcaseCore,
} from './showcase.server'
import {
  expandLibraryDependencies,
  isQueryOnly,
  showcaseDecisionSchema,
  showcaseDecisions,
} from './showcase.shared'
import {
  pageNumberSchema,
  pageSizeSchema,
  showcaseUseCaseSchema,
} from './schemas'

const showcaseLimitSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(1),
  v.maxValue(24),
)
const showcaseTextSchema = (maxLength: number) =>
  v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(maxLength))
const optionalNullableShowcaseTextSchema = (maxLength: number) =>
  v.optional(v.nullable(v.pipe(v.string(), v.maxLength(maxLength))))
const showcaseUrlSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(2048))
const optionalShowcaseUrlSchema = v.optional(
  v.pipe(v.string(), v.maxLength(2048)),
)
const optionalNullableShowcaseUrlSchema = v.optional(
  v.nullable(v.pipe(v.string(), v.maxLength(2048))),
)
const showcaseLibrariesSchema = v.pipe(
  v.array(v.pipe(v.string(), v.maxLength(64))),
  v.minLength(1, 'At least one library is required'),
  v.maxLength(16),
)
const optionalShowcaseUseCasesSchema = v.optional(
  v.pipe(v.array(showcaseUseCaseSchema), v.maxLength(12)),
  [],
)
const showcaseUseCasesSchema = v.pipe(
  v.array(showcaseUseCaseSchema),
  v.maxLength(12),
)

/**
 * Submit a new showcase
 */
export const submitShowcase = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      name: showcaseTextSchema(255),
      tagline: showcaseTextSchema(500),
      description: showcaseTextSchema(4000),
      url: showcaseUrlSchema,
      logoUrl: optionalShowcaseUrlSchema,
      screenshotUrl: showcaseUrlSchema,
      sourceUrl: optionalShowcaseUrlSchema,
      libraries: showcaseLibrariesSchema,
      useCases: optionalShowcaseUseCasesSchema,
    }),
  )
  .handler(async ({ data }) => {
    const user = await getAuthenticatedUser()

    const result = await submitShowcaseCore(
      {
        name: data.name,
        tagline: data.tagline,
        description: data.description,
        url: data.url,
        logoUrl: data.logoUrl,
        screenshotUrl: data.screenshotUrl,
        sourceUrl: data.sourceUrl,
        libraries: data.libraries,
        useCases: data.useCases ?? [],
      },
      { userId: user.userId, source: 'web' },
    )

    return {
      success: true,
      showcaseId: result.id,
    }
  })

/**
 * Update an existing showcase (resets to pending)
 */
export const updateShowcase = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      showcaseId: v.pipe(v.string(), v.uuid()),
      name: showcaseTextSchema(255),
      tagline: showcaseTextSchema(500),
      description: showcaseTextSchema(4000),
      url: showcaseUrlSchema,
      logoUrl: optionalShowcaseUrlSchema,
      screenshotUrl: showcaseUrlSchema,
      sourceUrl: optionalShowcaseUrlSchema,
      libraries: showcaseLibrariesSchema,
      useCases: optionalShowcaseUseCasesSchema,
    }),
  )
  .handler(async ({ data }) => {
    const user = await getAuthenticatedUser()

    return await updateShowcaseCore(
      {
        showcaseId: data.showcaseId,
        name: data.name,
        tagline: data.tagline,
        description: data.description,
        url: data.url,
        logoUrl: data.logoUrl,
        screenshotUrl: data.screenshotUrl,
        sourceUrl: data.sourceUrl,
        libraries: data.libraries,
        useCases: data.useCases ?? [],
      },
      { userId: user.userId, source: 'web' },
    )
  })

/**
 * Delete a showcase
 */
export const deleteShowcase = createServerFn({ method: 'POST' })
  .validator(v.object({ showcaseId: v.pipe(v.string(), v.uuid()) }))
  .handler(async ({ data }) => {
    const user = await getAuthenticatedUser()

    return await deleteShowcaseCore(data.showcaseId, {
      userId: user.userId,
      source: 'web',
    })
  })

/**
 * Get user's own showcases
 */
export const getMyShowcases = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      pagination: v.object({
        page: v.optional(pageNumberSchema, 1),
        pageSize: v.optional(pageSizeSchema, 20),
      }),
    }),
  )
  .handler(async ({ data }) => {
    const user = await getAuthenticatedUser()

    return await getMyShowcasesCore({
      userId: user.userId,
      pagination: data.pagination,
    })
  })

/**
 * Get published showcases
 */
export const getApprovedShowcases = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      pagination: v.object({
        page: v.optional(pageNumberSchema, 1),
        pageSize: v.optional(pageSizeSchema, 24),
      }),
      filters: v.optional(
        v.object({
          libraryIds: v.optional(
            v.pipe(
              v.array(v.pipe(v.string(), v.maxLength(64))),
              v.maxLength(16),
            ),
          ),
          useCases: v.optional(
            v.pipe(v.array(showcaseUseCaseSchema), v.maxLength(12)),
          ),
          hasSourceCode: v.optional(v.boolean()),
          q: v.optional(v.pipe(v.string(), v.maxLength(120))),
        }),
      ),
    }),
  )
  .handler(async ({ data }) => {
    return await searchShowcasesCore({
      pagination: data.pagination,
      filters: data.filters,
    })
  })

/** Featured projects for the game. */
export const getFeaturedShowcases = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      limit: v.optional(showcaseLimitSchema, 6),
    }),
  )
  .handler(async ({ data }) => {
    const result = await searchShowcasesCore({
      pagination: { page: 1, pageSize: data.limit },
    })
    return { showcases: result.showcases }
  })

/**
 * List showcases for moderation (moderate-showcases capability required)
 */
export const listShowcasesForModeration = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      pagination: v.object({
        page: v.optional(pageNumberSchema, 1),
        pageSize: v.optional(pageSizeSchema, 50),
      }),
      filters: v.optional(
        v.object({
          decision: v.optional(showcaseDecisionSchema),
          q: v.optional(v.pipe(v.string(), v.maxLength(120))),
          libraryId: v.optional(
            v.pipe(
              v.array(v.pipe(v.string(), v.maxLength(64))),
              v.maxLength(16),
            ),
          ),
          userId: v.optional(v.pipe(v.string(), v.uuid())),
        }),
      ),
    }),
  )
  .handler(async ({ data }) => {
    await requireModerateShowcases()

    const { page, pageSize } = data.pagination
    const filters = data.filters ?? {}

    // Build where conditions
    const conditions = []

    switch (filters.decision) {
      case 'published':
        conditions.push(publishedShowcaseCondition)
        break
      case 'declined':
        conditions.push(eq(showcases.status, 'denied'))
        break
      case 'private':
        conditions.push(
          ne(showcases.status, 'denied'),
          sql`NOT ${publishedShowcaseCondition}`,
        )
        break
    }

    if (filters.q?.trim()) {
      const term = '%' + filters.q.trim() + '%'
      conditions.push(
        or(ilike(showcases.name, term), ilike(showcases.url, term)),
      )
    }

    if (filters.libraryId?.length) {
      conditions.push(arrayOverlaps(showcases.libraries, filters.libraryId))
    }

    if (filters.userId) {
      conditions.push(eq(showcases.userId, filters.userId))
    }

    const whereClause = and(...conditions)

    // Get total count
    const [countResult] = await db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(showcases)
      .where(whereClause)

    const total = countResult?.count ?? 0

    // Get paginated results with user info
    const offset = (page - 1) * pageSize
    const showcaseList = await db
      .select({
        showcase: showcases,
        user: {
          id: users.id,
          name: users.name,
          email: users.email,
          image: users.image,
        },
      })
      .from(showcases)
      .leftJoin(users, eq(showcases.userId, users.id))
      .where(whereClause)
      .orderBy(
        sql`CASE ${showcases.status} WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'denied' THEN 2 END`,
        ...(filters.decision === 'published'
          ? showcaseOrder
          : [desc(showcases.updatedAt), showcases.id]),
      )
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
  })

// Only published projects and the caller's own applications are visible here.
export const getShowcase = createServerFn({ method: 'POST' })
  .validator(v.object({ showcaseId: v.pipe(v.string(), v.uuid()) }))
  .handler(async ({ data }) => {
    const user = await getCurrentUser()
    return await getShowcaseCore(data.showcaseId, { userId: user?.userId })
  })

/**
 * Get a single showcase by ID for admin (moderate-showcases capability required)
 */
export const adminGetShowcase = createServerFn({ method: 'POST' })
  .validator(v.object({ showcaseId: v.pipe(v.string(), v.uuid()) }))
  .handler(async ({ data }) => {
    await requireModerateShowcases()

    const [result] = await db
      .select({
        showcase: showcases,
        user: {
          id: users.id,
          name: users.name,
          email: users.email,
          image: users.image,
        },
      })
      .from(showcases)
      .leftJoin(users, eq(showcases.userId, users.id))
      .where(eq(showcases.id, data.showcaseId))
      .limit(1)

    if (!result) {
      return null
    }

    return { showcase: result.showcase, user: result.user }
  })

/**
 * Admin update a showcase (moderate-showcases capability required)
 * Publish the reviewed version or keep the application private.
 */
export const adminUpdateShowcase = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      showcaseId: v.pipe(v.string(), v.uuid()),
      name: showcaseTextSchema(255),
      tagline: showcaseTextSchema(500),
      description: optionalNullableShowcaseTextSchema(4000),
      url: showcaseUrlSchema,
      logoUrl: optionalNullableShowcaseUrlSchema,
      screenshotUrl: showcaseUrlSchema,
      sourceUrl: optionalNullableShowcaseUrlSchema,
      libraries: showcaseLibrariesSchema,
      useCases: showcaseUseCasesSchema,
      decision: showcaseDecisionSchema,
      isMajorBrand: v.boolean(),
      expectedUpdatedAt: v.date(),
      reviewReason: v.pipe(
        v.string(),
        v.trim(),
        v.minLength(1, 'A decision reason is required'),
        v.maxLength(4000),
      ),
      moderationNote: optionalNullableShowcaseTextSchema(20000),
    }),
  )
  .handler(async ({ data }) => {
    const moderator = await requireModerateShowcases()

    validateShowcaseUrls(data)
    validateLibraryIds(data.libraries)

    // Get existing for audit log
    const existing = await db
      .select()
      .from(showcases)
      .where(eq(showcases.id, data.showcaseId))
      .limit(1)

    if (!existing[0]) {
      throw new Error('Showcase not found')
    }

    // Expand library dependencies
    const expandedLibraries = expandLibraryDependencies(data.libraries)

    const publication = {
      ...showcaseDecisions[data.decision],
      isMajorBrand:
        data.isMajorBrand &&
        isQueryOnly(expandedLibraries) &&
        data.decision !== 'declined',
    }

    // Update showcase
    await db.transaction(async (tx) => {
      const updated = await tx
        .update(showcases)
        .set({
          name: data.name,
          tagline: data.tagline,
          description: data.description ?? null,
          url: data.url,
          logoUrl: data.logoUrl ?? null,
          screenshotUrl: data.screenshotUrl,
          sourceUrl: data.sourceUrl ?? null,
          libraries: expandedLibraries,
          useCases: data.useCases,
          ...publication,
          reviewReason: data.reviewReason,
          moderationNote: data.moderationNote ?? null,
          moderatedBy: moderator.userId,
          moderatedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(showcases.id, data.showcaseId),
            eq(
              sql`date_trunc('milliseconds', ${showcases.updatedAt})`,
              data.expectedUpdatedAt.toISOString(),
            ),
          ),
        )
        .returning({ id: showcases.id })
      if (!updated.length)
        throw new Error(
          'This project changed since you opened it. Reload before saving.',
        )

      // Log the update
      await tx.insert(auditLogs).values({
        actorId: moderator.userId,
        action: 'showcase.update',
        targetType: 'showcase',
        targetId: data.showcaseId,
        details: {
          updatedBy: 'admin',
          before: existing[0],
          after: {
            name: data.name,
            tagline: data.tagline,
            url: data.url,
            libraries: expandedLibraries,
            ...publication,
            reviewReason: data.reviewReason,
          },
        },
      })
    })

    return { success: true }
  })

/**
 * Admin delete a showcase (moderate-showcases capability required)
 */
export const adminDeleteShowcase = createServerFn({ method: 'POST' })
  .validator(v.object({ showcaseId: v.pipe(v.string(), v.uuid()) }))
  .handler(async ({ data }) => {
    const moderator = await requireModerateShowcases()

    // Get existing for audit log
    const existing = await db
      .select()
      .from(showcases)
      .where(eq(showcases.id, data.showcaseId))
      .limit(1)

    if (!existing[0]) {
      throw new Error('Showcase not found')
    }

    // Delete showcase
    await db.delete(showcases).where(eq(showcases.id, data.showcaseId))

    // Log the deletion
    await db.insert(auditLogs).values({
      actorId: moderator.userId,
      action: 'showcase.delete',
      targetType: 'showcase',
      targetId: data.showcaseId,
      details: { deleted: existing[0], deletedBy: 'moderator' },
    })

    return { success: true }
  })

/**
 * Get related showcases (same libraries, excluding current showcase)
 */
export const getRelatedShowcases = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      showcaseId: v.pipe(v.string(), v.uuid()),
      libraries: v.pipe(
        v.array(v.pipe(v.string(), v.maxLength(64))),
        v.maxLength(16),
      ),
      limit: v.optional(showcaseLimitSchema, 4),
    }),
  )
  .handler(async ({ data }) => {
    if (data.libraries.length === 0) {
      return { showcases: [] }
    }

    const showcaseList = await db
      .select({ showcase: publicShowcaseColumns })
      .from(showcases)
      .where(
        and(
          publishedShowcaseCondition,
          ne(showcases.id, data.showcaseId),
          arrayOverlaps(showcases.libraries, data.libraries),
        ),
      )
      .orderBy(...showcaseOrder)
      .limit(data.limit)

    return { showcases: showcaseList }
  })
