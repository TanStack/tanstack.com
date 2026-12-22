import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { getApprovedShowcasesQueryOptions } from '~/queries/showcases'
import { ShowcaseCard, ShowcaseCardSkeleton } from './ShowcaseCard'
import { PaginationControls } from './PaginationControls'
import { ShowcaseTopBarFilters } from './ShowcaseTopBarFilters'
import type { ShowcaseUseCase } from '~/db/types'
import { ArrowRightIcon } from '@phosphor-icons/react'
import type { LibraryId } from '~/libraries'
import { PAGE_SIZE_OPTIONS } from '~/routes/showcase'

const gridClassName = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6'

export function ShowcaseGallery() {
  const navigate = useNavigate({ from: '/showcase/' })
  const search = useSearch({ from: '/showcase/' })
  const pageSize = search.pageSize ?? 24

  const { data, isPending, isError, refetch } = useQuery(
    getApprovedShowcasesQueryOptions({
      pagination: {
        page: search.page,
        pageSize,
      },
      filters: {
        libraryIds: search.libraryIds,
        useCases: search.useCases,
        hasSourceCode: search.hasSourceCode,
        q: search.q,
      },
    }),
  )

  const handleLibraryToggle = (libraryId: LibraryId) => {
    const current = search.libraryIds || []
    const updated = current.includes(libraryId)
      ? current.filter((id) => id !== libraryId)
      : [...current, libraryId]
    navigate({
      search: (prev) => ({
        ...prev,
        libraryIds: updated.length > 0 ? updated : undefined,
        page: 1,
      }),
    })
  }

  const clearLibraries = () => {
    navigate({
      search: (prev: typeof search) => ({
        ...prev,
        libraryIds: undefined,
        page: 1,
      }),
    })
  }

  const handleUseCaseFilter = (useCase: ShowcaseUseCase) => {
    const current = search.useCases || []
    const updated = current.includes(useCase)
      ? current.filter((c: ShowcaseUseCase) => c !== useCase)
      : [...current, useCase]
    navigate({
      search: (prev: typeof search) => ({
        ...prev,
        useCases: updated.length > 0 ? updated : undefined,
        page: 1,
      }),
    })
  }

  const clearUseCases = () => {
    navigate({
      search: (prev: typeof search) => ({
        ...prev,
        useCases: undefined,
        page: 1,
      }),
    })
  }

  const handleToggleOpenSource = () => {
    navigate({
      search: (prev: typeof search) => ({
        ...prev,
        hasSourceCode: prev.hasSourceCode ? undefined : true,
        page: 1,
      }),
    })
  }

  const handlePageChange = (newPage: number) => {
    navigate({
      search: (prev: typeof search) => ({ ...prev, page: newPage + 1 }),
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

  const handleSearchChange = (q: string) => {
    navigate({
      search: (prev: typeof search) => ({
        ...prev,
        q: q || undefined,
        page: 1,
      }),
    })
  }

  const clearFilters = () => {
    navigate({
      search: {
        page: 1,
        libraryIds: undefined,
        useCases: undefined,
        hasSourceCode: undefined,
        q: undefined,
      },
    })
  }

  const hasFilters =
    (search.libraryIds && search.libraryIds.length > 0) ||
    (search.useCases && search.useCases.length > 0) ||
    search.hasSourceCode ||
    search.q

  return (
    <div className="min-h-screen">
      <div className="max-w-7xl mx-auto px-4 pt-10 sm:pt-14 pb-6 flex flex-wrap gap-3 items-center justify-between">
        <h1 className="text-4xl font-bold text-gray-900 dark:text-white">
          Showcase
        </h1>
        <Link
          to="/showcase/submit"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
        >
          Apply for the showcase
          <ArrowRightIcon className="size-4" />
        </Link>
      </div>

      {/* Filters */}
      <div className="bg-white/80 dark:bg-gray-950/80 backdrop-blur-sm sticky top-[var(--navbar-height)] z-10">
        <div className="max-w-7xl mx-auto px-4 py-3">
          <ShowcaseTopBarFilters
            filters={{
              libraryIds: search.libraryIds,
              useCases: search.useCases,
              hasSourceCode: search.hasSourceCode,
              q: search.q,
            }}
            onLibraryToggle={handleLibraryToggle}
            onClearLibraries={clearLibraries}
            onUseCaseToggle={handleUseCaseFilter}
            onClearUseCases={clearUseCases}
            onToggleOpenSource={handleToggleOpenSource}
            onClearFilters={clearFilters}
            onSearchChange={handleSearchChange}
          />
        </div>
      </div>

      {/* Grid */}
      <div className="max-w-7xl mx-auto px-4 py-8">
        {isPending ? (
          <div className={gridClassName}>
            {Array.from({ length: 6 }).map((_, i) => (
              <ShowcaseCardSkeleton key={i} />
            ))}
          </div>
        ) : isError ? (
          <div className="text-center py-16">
            <p>Couldn't load the showcase.</p>
            <button
              onClick={() => refetch()}
              className="mt-4 text-blue-600 dark:text-blue-400 hover:underline"
            >
              Try again
            </button>
          </div>
        ) : data.showcases.length > 0 ? (
          <>
            <div className={gridClassName}>
              {data.showcases.map(({ showcase }) => (
                <ShowcaseCard key={showcase.id} showcase={showcase} />
              ))}
            </div>

            {data.pagination.totalPages > 1 && (
              <div className="mt-8">
                <PaginationControls
                  currentPage={search.page - 1}
                  totalPages={data.pagination.totalPages}
                  totalItems={data.pagination.total}
                  filteredItems={data.showcases.length}
                  pageSize={pageSize}
                  onPageChange={handlePageChange}
                  onPageSizeChange={handlePageSizeChange}
                  canGoPrevious={search.page > 1}
                  canGoNext={search.page < data.pagination.totalPages}
                  itemLabel="projects"
                  showPageSizeSelector
                  pageSizeOptions={[...PAGE_SIZE_OPTIONS]}
                />
              </div>
            )}
          </>
        ) : hasFilters ? (
          <div className="text-center py-16">
            <p className="text-gray-600 dark:text-gray-400 text-lg">
              No projects found matching your filters.
            </p>
            <button
              onClick={clearFilters}
              className="mt-4 text-blue-600 dark:text-blue-400 hover:underline"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="text-center py-16">
            <p className="text-gray-600 dark:text-gray-400 text-lg">
              No projects have been selected yet.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
