import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import type {
  BinType,
  NpmQueryData,
  PackageGroup,
  TimeRange,
  ViewMode,
} from './shared'
import { fetchNpmDownloadsBulk } from '~/utils/stats-queries.functions'
import {
  formatNpmStatsDate,
  getHistoryStartDate,
  getLatestBucketWindow,
  getUtcDay,
  getUtcToday,
} from './binning'

/**
 * Shared TanStack Query options for fetching NPM download statistics.
 * Used by both the main /stats/npm page and library-specific NPM stats pages.
 */
export function npmQueryOptions({
  packageGroups,
  range,
}: {
  packageGroups: PackageGroup[]
  range: TimeRange
  viewMode?: ViewMode
  binType?: BinType
  bucketOffset?: number
}) {
  const now = getUtcToday()
  const dateWindow = {
    startDate: getHistoryStartDate(range, now),
    endDate: now,
  }

  return queryOptions({
    queryKey: [
      'npm-stats',
      packageGroups.map((pg) => ({
        packages: pg.packages.map((p) => ({ name: p.name })),
      })),
      range,
    ],
    queryFn: async ({ client, queryKey }): Promise<NpmQueryData> => {
      try {
        const start = formatNpmStatsDate(dateWindow.startDate)
        const end = formatNpmStatsDate(dateWindow.endDate)
        const downloadsByName = new Map<
          string,
          NpmQueryData[number]['packages'][number]['downloads']
        >()

        // A key that already has data is being refreshed, so fetch everything.
        // Otherwise reuse the packages other comparisons already loaded.
        if (!client.getQueryData(queryKey)) {
          for (const [key, data] of client.getQueriesData<NpmQueryData>({
            queryKey: ['npm-stats'],
          })) {
            if (key[2] !== range) continue
            for (const group of data ?? []) {
              if (group.error || group.end !== end) continue
              for (const pkg of group.packages) {
                if (pkg.name && pkg.downloads.length) {
                  downloadsByName.set(pkg.name, pkg.downloads)
                }
              }
            }
          }
        }

        const incompleteNames = new Set<string>()

        // The server doubles the numbers of a package it is asked for twice
        const missingNames = new Set(
          packageGroups
            .flatMap((pg) => pg.packages.map((p) => p.name))
            .filter((name) => !downloadsByName.has(name)),
        )

        if (missingNames.size) {
          const results = await fetchNpmDownloadsBulk({
            data: {
              packageGroups: [
                { packages: Array.from(missingNames, (name) => ({ name })) },
              ],
              startDate: start,
              endDate: end,
            },
          })
          for (const pkg of results.flatMap((result) => result.packages)) {
            downloadsByName.set(pkg.name, pkg.downloads)
            if (pkg.incomplete) incompleteNames.add(pkg.name)
          }
        }

        return packageGroups.map((packageGroup) => {
          let actualStartDate = dateWindow.startDate
          const packages = packageGroup.packages.map((pkg) => ({
            ...pkg,
            downloads: downloadsByName.get(pkg.name) ?? [],
          }))

          // Find the earliest non-zero download for this package group
          for (const pkg of packages) {
            const firstNonZero = pkg.downloads.find((d) => d.downloads > 0)
            if (firstNonZero) {
              const firstNonZeroDate = getUtcDay(new Date(firstNonZero.day))
              if (firstNonZeroDate < actualStartDate) {
                actualStartDate = firstNonZeroDate
              }
            }
          }

          return {
            packages,
            start: formatNpmStatsDate(actualStartDate),
            end,
            error: packages.some((pkg) => incompleteNames.has(pkg.name))
              ? 'Some npm data is missing. Try again in a minute.'
              : undefined,
            actualStartDate,
          }
        })
      } catch (error) {
        console.error('Failed to fetch npm stats:', error)
        // Return error state for all package groups
        return packageGroups.map((packageGroup) => ({
          packages: packageGroup.packages.map((pkg) => ({
            ...pkg,
            downloads: [],
          })),
          start: formatNpmStatsDate(dateWindow.startDate),
          end: formatNpmStatsDate(dateWindow.endDate),
          error: 'Failed to fetch package data (see console for details)',
          actualStartDate: dateWindow.startDate,
        }))
      }
    },
    placeholderData: keepPreviousData,
  })
}

export function selectLatestBucketQueryData({
  queryData,
  binType,
  bucketOffset,
  now = getUtcToday(),
}: {
  queryData: NpmQueryData | undefined
  binType: BinType
  bucketOffset: number
  now?: Date
}) {
  if (!queryData) return undefined

  const dateWindow = getLatestBucketWindow({ binType, bucketOffset, now })
  const startTime = dateWindow.startDate.getTime()
  const endTime = dateWindow.endDate.getTime()

  return queryData.map((packageGroup) => ({
    ...packageGroup,
    packages: packageGroup.packages.map((pkg) => ({
      ...pkg,
      downloads: pkg.downloads.filter((download) => {
        const dayTime = getUtcDay(new Date(download.day)).getTime()
        return dayTime >= startTime && dayTime <= endTime
      }),
    })),
    start: formatNpmStatsDate(dateWindow.startDate),
    end: formatNpmStatsDate(dateWindow.endDate),
    actualStartDate: dateWindow.startDate,
  }))
}
