import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { listShowcasesForModerationQueryOptions } from '~/queries/showcases'
import { adminDeleteShowcase } from '~/utils/showcase.functions'
import { ShowcaseModerationTopBar } from './ShowcaseModerationTopBar'
import { ShowcaseModerationList } from './ShowcaseModerationList'
import { useToast } from '~/components/ToastProvider'
import { Spinner } from '~/components/Spinner'

export function ShowcaseModerationPage() {
  const navigate = useNavigate({ from: '/admin/showcases/' })
  const search = useSearch({ from: '/admin/showcases/' })
  const queryClient = useQueryClient()
  const { notify } = useToast()

  const { data, isLoading, error } = useQuery(
    listShowcasesForModerationQueryOptions({
      pagination: {
        page: search.page,
        pageSize: search.pageSize,
      },
      filters: {
        decision: search.decision,
        q: search.q,
        libraryId: search.libraryId,
      },
    }),
  )

  const deleteMutation = useMutation({
    mutationFn: adminDeleteShowcase,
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

  const handleFilterChange = (filters: Partial<typeof search>) => {
    navigate({
      search: (prev: typeof search) => ({
        ...prev,
        ...filters,
        page: 1,
      }),
    })
  }

  const handlePageChange = (newPage: number) => {
    navigate({
      search: (prev: typeof search) => ({ ...prev, page: newPage }),
    })
  }

  const handlePageSizeChange = (newPageSize: number) => {
    navigate({
      search: (prev: typeof search) => ({
        ...prev,
        pageSize: newPageSize,
        page: 1,
      }),
    })
  }

  const handleDelete = (showcaseId: string) => {
    deleteMutation.mutate({
      data: { showcaseId },
    })
  }

  return (
    <div className="w-full p-4">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
            Showcase applications
          </h1>
          {isLoading && (
            <Spinner className="text-gray-500 dark:text-gray-400" />
          )}
        </div>

        <ShowcaseModerationTopBar
          filters={{
            decision: search.decision,
            q: search.q,
            libraryId: search.libraryId,
          }}
          onFilterChange={handleFilterChange}
        />

        <div className="flex-1 min-w-0">
          <ShowcaseModerationList
            data={data}
            isLoading={isLoading}
            error={error}
            page={search.page}
            pageSize={search.pageSize}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
            onDelete={handleDelete}
            isModeratingId={
              deleteMutation.isPending
                ? deleteMutation.variables?.data.showcaseId
                : undefined
            }
          />
        </div>
      </div>
    </div>
  )
}
