import * as v from 'valibot'
import { libraries, type LibraryId } from '~/libraries'
import {
  FacetFilterButton,
  FilterCheckbox,
  FilterSearch,
} from '~/components/FilterComponents'
import {
  showcaseDecisionSchema,
  type ShowcaseDecision,
} from '~/utils/showcase.shared'

interface Filters {
  decision?: ShowcaseDecision
  q?: string
  libraryId?: LibraryId[]
}

export function ShowcaseModerationTopBar({
  filters,
  onFilterChange,
}: {
  filters: Filters
  onFilterChange: (filters: Filters) => void
}) {
  const selected = filters.libraryId ?? []
  return (
    <div className="flex flex-wrap items-center gap-2">
      <FilterSearch
        value={filters.q ?? ''}
        onChange={(q) => onFilterChange({ q: q || undefined })}
        placeholder="Search by name or URL"
        className="w-full sm:w-64 py-2"
      />
      <select
        aria-label="Application status"
        className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-900 text-sm"
        value={filters.decision ?? ''}
        onChange={(event) =>
          onFilterChange({
            decision: event.target.value
              ? v.parse(showcaseDecisionSchema, event.target.value)
              : undefined,
          })
        }
      >
        <option value="">All applications</option>
        <option value="private">Private applications</option>
        <option value="published">Published</option>
        <option value="declined">Not selected</option>
      </select>
      <FacetFilterButton
        label="Library"
        hasSelection={selected.length > 0}
        selectionCount={selected.length}
        onClear={() => onFilterChange({ libraryId: undefined })}
      >
        {libraries.map((lib) => (
          <FilterCheckbox
            key={lib.id}
            label={lib.name}
            checked={selected.includes(lib.id)}
            onChange={() => {
              const ids = selected.includes(lib.id)
                ? selected.filter((id) => id !== lib.id)
                : [...selected, lib.id]
              onFilterChange({ libraryId: ids.length ? ids : undefined })
            }}
          />
        ))}
      </FacetFilterButton>
    </div>
  )
}
