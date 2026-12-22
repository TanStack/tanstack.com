import { redirect, createFileRoute } from '@tanstack/react-router'
import { seo } from '~/utils/seo'
import { ShowcaseSubmitForm } from '~/components/ShowcaseSubmitForm'
import { requireAuth } from '~/utils/auth.functions'
import { getShowcase } from '~/utils/showcase.functions'

export const Route = createFileRoute('/showcase/edit/$id')({
  beforeLoad: async ({ params }) => {
    try {
      await requireAuth()
    } catch {
      throw redirect({
        to: '/login',
        search: { redirect: `/showcase/edit/${params.id}` },
      })
    }
  },
  loader: async ({ params }) => {
    const result = await getShowcase({ data: { showcaseId: params.id } })

    // Verify ownership for editing
    if (!result.isOwner) {
      throw redirect({ to: '/account/submissions' })
    }

    return { showcase: result.showcase }
  },
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: EditShowcasePage,
  head: () => ({
    meta: seo({
      noindex: true,
      title: 'Edit showcase application | TanStack',
      description: 'Update your showcase application.',
    }),
  }),
})

function EditShowcasePage() {
  const { showcase } = Route.useLoaderData()
  return <ShowcaseSubmitForm showcase={showcase} />
}
