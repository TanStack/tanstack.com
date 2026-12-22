import { redirect, createFileRoute } from '@tanstack/react-router'
import * as v from 'valibot'
import { seo } from '~/utils/seo'
import { ShowcaseModerationPage } from '~/components/ShowcaseModerationPage'
import { listShowcasesForModerationQueryOptions } from '~/queries/showcases'
import { requireCapability } from '~/utils/auth.functions'
import {
  libraryIdSchema,
  pageNumberSchema,
  pageSizeSchema,
} from '~/utils/schemas'
import { showcaseDecisionSchema } from '~/utils/showcase.shared'

const searchSchema = v.object({
  page: v.optional(pageNumberSchema, 1),
  pageSize: v.optional(pageSizeSchema, 50),
  decision: v.optional(showcaseDecisionSchema),
  q: v.optional(v.pipe(v.string(), v.maxLength(120))),
  libraryId: v.optional(v.pipe(v.array(libraryIdSchema), v.maxLength(16))),
})

export const Route = createFileRoute('/admin/showcases/')({
  beforeLoad: async () => {
    try {
      const user = await requireCapability({
        data: { capability: 'moderate-showcases' },
      })
      return { user }
    } catch {
      throw redirect({ to: '/login' })
    }
  },
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({
    page: search.page,
    pageSize: search.pageSize,
    decision: search.decision,
    q: search.q,
    libraryId: search.libraryId,
  }),
  loader: async ({ deps, context: { queryClient } }) => {
    await queryClient.fetchQuery(
      listShowcasesForModerationQueryOptions({
        pagination: {
          page: deps.page,
          pageSize: deps.pageSize,
        },
        filters: {
          decision: deps.decision,
          q: deps.q,
          libraryId: deps.libraryId,
        },
      }),
    )
  },
  headers: () => ({
    'cache-control': 'private, no-store',
  }),
  component: ShowcaseModerationPage,
  head: () => ({
    meta: seo({
      title: 'Showcase applications | Admin | TanStack',
      noindex: true,
    }),
  }),
})
