import { isPublicShowcase } from '~/utils/showcase.shared'
import { ShowcaseStatusBadge } from '~/components/ShowcaseStatusBadge'
import { Link, createFileRoute } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { getMyShowcasesQueryOptions } from '~/queries/showcases'
import { deleteShowcase } from '~/utils/showcase.functions'
import { findLibrary } from '~/libraries'
import { useToast } from '~/components/ToastProvider'
import { seo } from '~/utils/seo'
import { PlusIcon, TrashIcon, PencilIcon } from '@phosphor-icons/react'
import { Button } from '~/ui'

export const Route = createFileRoute('/account/submissions')({
  loader: async ({ context: { queryClient } }) => {
    await queryClient.fetchQuery(
      getMyShowcasesQueryOptions({
        pagination: { page: 1, pageSize: 20 },
      }),
    )
  },
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: AccountSubmissionsPage,
  head: () => ({
    meta: seo({
      title: 'Showcase applications | Account | TanStack',
      noindex: true,
    }),
  }),
})

function AccountSubmissionsPage() {
  const queryClient = useQueryClient()
  const { notify } = useToast()

  const { data, isLoading } = useQuery(
    getMyShowcasesQueryOptions({
      pagination: { page: 1, pageSize: 20 },
    }),
  )

  const deleteMutation = useMutation({
    mutationFn: deleteShowcase,
    onSuccess: () => {
      notify(
        <div>
          <div className="font-medium">Application deleted</div>
        </div>,
      )
      queryClient.invalidateQueries({ queryKey: ['showcases'] })
    },
    onError: (error: Error) => {
      notify(
        <div>
          <div className="font-medium">Delete failed</div>
          <div className="text-gray-500 dark:text-gray-400 text-xs">
            {error.message}
          </div>
        </div>,
      )
    },
  })

  const handleDelete = (showcaseId: string, published: boolean) => {
    if (
      confirm(
        published
          ? 'Delete this application and remove it from the showcase?'
          : 'Delete this application?',
      )
    ) {
      deleteMutation.mutate({ data: { showcaseId } })
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <h1 className="text-xl font-semibold">Showcase applications</h1>
        <Button size="sm" as={Link} to="/showcase/submit">
          <PlusIcon className="size-4" />
          New application
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-white dark:bg-gray-800 rounded-lg p-4 animate-pulse"
            >
              <div className="h-6 bg-gray-200 dark:bg-gray-700 rounded w-1/3" />
              <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-2/3 mt-2" />
            </div>
          ))}
        </div>
      ) : data?.showcases && data.showcases.length > 0 ? (
        <div className="space-y-4">
          {data.showcases.map((showcase) => (
            <div
              key={showcase.id}
              className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden"
            >
              <div className="flex flex-col sm:flex-row">
                {/* Screenshot */}
                <div className="relative w-full h-48 sm:w-48 sm:h-32 shrink-0 bg-gray-100 dark:bg-gray-900">
                  <img
                    src={showcase.screenshotUrl}
                    alt={showcase.name}
                    className="w-full h-full object-cover"
                  />
                </div>

                {/* Content */}
                <div className="flex-1 min-w-0 p-4">
                  <div className="flex flex-col-reverse sm:flex-row items-start justify-between gap-2">
                    <div className="min-w-0 wrap-anywhere">
                      <h3 className="font-bold text-lg text-gray-900 dark:text-white">
                        {showcase.name}
                      </h3>
                      <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                        {showcase.tagline}
                      </p>
                    </div>
                    <div className="shrink-0">
                      <ShowcaseStatusBadge showcase={showcase} />
                    </div>
                  </div>

                  {/* Libraries */}
                  <div className="flex flex-wrap gap-1 mt-3">
                    {showcase.libraries.map((libId) => {
                      const lib = findLibrary(libId)
                      return (
                        <span
                          key={libId}
                          className="px-2 py-0.5 text-xs rounded bg-gray-100 dark:bg-gray-700"
                        >
                          {lib?.name?.replace('TanStack ', '') || libId}
                        </span>
                      )
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-4">
                    <Link
                      to="/showcase/$id"
                      params={{ id: showcase.id }}
                      className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {isPublicShowcase(showcase)
                        ? 'View showcase'
                        : 'Private preview'}
                    </Link>
                    <Link
                      to="/showcase/edit/$id"
                      params={{ id: showcase.id }}
                      className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm hover:bg-gray-500/10"
                    >
                      <PencilIcon className="w-3 h-3" />
                      Edit
                    </Link>
                    <Button
                      variant="icon"
                      color="red"
                      size="xs"
                      onClick={() =>
                        handleDelete(showcase.id, isPublicShowcase(showcase))
                      }
                    >
                      <TrashIcon className="w-3 h-3" />
                      Delete
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-center py-16 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
          <p className="text-gray-600 dark:text-gray-400 text-lg">
            You haven't applied for the showcase yet.
          </p>
        </div>
      )}
    </div>
  )
}
