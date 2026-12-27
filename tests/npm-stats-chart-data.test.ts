import assert from 'node:assert/strict'
import test from 'node:test'
import * as d3 from 'd3'
import { build } from 'esbuild'
import {
  binningOptionsByType,
  getBinnedDownloads,
  getLatestBucketWindow,
} from '../src/components/npm-stats/binning'
import { selectLatestBucketQueryData } from '../src/components/npm-stats/npmQueryOptions'
import {
  binTypeSchema,
  type NpmQueryData,
  type PackageGroup,
} from '../src/components/npm-stats/shared'

// Bundled because Node can't import gifenc's named exports. Server functions
// are never called here, so they are left out.
const bundle = await build({
  entryPoints: ['src/components/npm-stats/NPMStatsChart.tsx'],
  bundle: true,
  write: false,
  logLevel: 'error',
  platform: 'browser',
  format: 'esm',
  define: { 'import.meta.env': '{}' },
  loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
  plugins: [
    {
      name: 'omit-server-functions',
      setup(build) {
        build.onResolve({ filter: /\.functions$/ }, ({ path }) => ({
          path,
          namespace: 'omitted',
        }))
        build.onLoad({ filter: /.*/, namespace: 'omitted' }, () => ({
          contents: 'module.exports = {}',
        }))
      },
    },
  ],
})
const {
  getNpmStatsChartData,
}: typeof import('../src/components/npm-stats/NPMStatsChart') = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0]?.text ?? '').toString('base64')}`
)

type Options = Omit<
  Parameters<typeof getNpmStatsChartData>[0],
  'gradientIdPrefix' | 'packages' | 'queryData' | 'today'
>

// A Wednesday, so the last week, month and year are all partial.
const today = Date.UTC(2026, 9, 14)
const days = 900
const dayMs = 86_400_000

const defaults: Options = {
  barOrientation: 'vertical',
  barSort: 'value',
  binType: 'weekly',
  chartType: 'line',
  normalizeBaseline: true,
  range: 'all-time',
  showBaseline: false,
  showDataMode: 'all',
  transform: 'none',
  viewMode: 'history',
}

const scenarios: Array<{
  name: string
  options?: Partial<Options>
  packagesPerGroup?: number
  baselines?: number
  hide?: boolean
  label?: boolean
}> = [
  { name: 'weekly line' },
  { name: 'daily', options: { binType: 'daily' } },
  {
    name: 'monthly labelled groups',
    options: { binType: 'monthly' },
    packagesPerGroup: 3,
    label: true,
  },
  { name: 'yearly', options: { binType: 'yearly' } },
  { name: 'stacked', options: { chartType: 'stacked' } },
  { name: 'stacked area', options: { chartType: 'stacked-area' } },
  { name: 'stream', options: { chartType: 'stacked-stream' } },
  { name: 'growth', options: { transform: 'normalize-y' } },
  { name: 'one baseline', options: { showBaseline: true }, baselines: 1 },
  { name: 'two baselines', options: { showBaseline: true }, baselines: 2 },
  { name: 'complete data only', options: { showDataMode: 'complete' } },
  { name: 'hidden packages', packagesPerGroup: 3, hide: true },
  {
    name: 'hidden packages in labelled groups',
    packagesPerGroup: 3,
    hide: true,
    label: true,
  },
  { name: 'one year range', options: { range: '365-days' } },
  { name: 'latest bars', options: { viewMode: 'latest', chartType: 'bar' } },
  {
    name: 'latest stacked bars',
    options: { viewMode: 'latest', chartType: 'stacked-bar' },
    packagesPerGroup: 3,
  },
]

function createDownloads(group: number, index: number) {
  // Later groups start later, so series don't share every date.
  const downloads = d3.range(group * 20, days).map((day) => ({
    day: new Date(today - (days - 1 - day) * dayMs).toISOString().slice(0, 10),
    downloads: 1000 * (group + 1) + ((day * 37 + index * 11) % 500),
  }))

  // Bins are cached by array identity, so writing to the rows must throw.
  downloads.forEach((row) => Object.freeze(row))
  Object.freeze(downloads)
  return downloads
}

function createQueryData(packagesPerGroup: number): NpmQueryData {
  return d3.range(5).map((group) => ({
    start: '2024-04-28',
    end: '2026-10-14',
    actualStartDate: new Date(today - (days - 1) * dayMs),
    packages: d3.range(packagesPerGroup).map((index) => ({
      name: `pkg-${group}-${index}`,
      downloads: createDownloads(group, index),
    })),
  }))
}

// Straight from the daily rows, with none of the caching under test.
function getExpectedSeries(
  queryData: NpmQueryData,
  packages: Array<PackageGroup>,
  { binType, range, viewMode }: Options,
) {
  const { bin } = binningOptionsByType[binType]
  const firstDay =
    range === '365-days' ? today - 365 * dayMs : today - (days - 1) * dayMs

  return queryData.map((group, groupIndex) => {
    const packageGroup = packages[groupIndex]
    const isLabelled = !!packageGroup?.label
    const visible = group.packages.filter(
      (_, index) =>
        (index === 0 && !isLabelled) || !packageGroup?.packages[index]?.hidden,
    )
    const rows = visible
      .flatMap((pkg) => pkg.downloads)
      .map((row) => ({ ...row, time: bin.floor(new Date(row.day)).getTime() }))
      .filter((row) => row.time >= bin.floor(new Date(firstDay)).getTime())

    return {
      name: packageGroup?.label ?? group.packages[0]?.name ?? '',
      isHidden: !isLabelled && !!packageGroup?.packages[0]?.hidden,
      isBaseline: viewMode === 'history' && !!packageGroup?.baseline,
      visible,
      points: d3.sort(
        d3.rollup(
          rows,
          (bucket) => d3.sum(bucket, (row) => row.downloads),
          (row) => row.time,
        ),
        ([time]) => time,
      ),
    }
  })
}

for (const {
  name,
  options,
  packagesPerGroup = 1,
  baselines = 0,
  hide = false,
  label = false,
} of scenarios) {
  test(`npm chart data matches the daily rows: ${name}`, () => {
    const config = { ...defaults, ...options }
    const queryData = createQueryData(packagesPerGroup)
    const packages: Array<PackageGroup> = queryData.map((group, i) => ({
      baseline: i < baselines,
      label: label ? `group-${i}` : undefined,
      packages: group.packages.map((pkg, j) => ({
        name: pkg.name ?? '',
        hidden: hide && (i + j) % 3 === 2,
      })),
    }))
    const input = {
      ...config,
      gradientIdPrefix: 'gradient',
      packages,
      queryData,
      today,
    }
    const data = getNpmStatsChartData(input)
    const all = getExpectedSeries(queryData, packages, config)
    const series = all.filter((group) => !group.isHidden)

    // The second call reads cached bins and must not see changed ones.
    assert.equal(
      JSON.stringify(getNpmStatsChartData(input)),
      JSON.stringify(data),
    )

    if (config.viewMode === 'latest') {
      const total = (points: Array<[number, number]>) =>
        d3.sum(points, ([, downloads]) => downloads)
      const byDownloads = d3.sort(series, (group) => -total(group.points))

      assert.deepEqual(
        data.latestBarDomain,
        byDownloads.map((g) => g.name),
      )
      assert.deepEqual(
        data.bars.map((bar) => [
          bar.category,
          bar.seriesName,
          bar.value2 - bar.value1,
        ]),
        byDownloads.flatMap((group) =>
          config.chartType === 'bar'
            ? [[group.name, group.name, total(group.points)]]
            : d3
                .sort(
                  group.visible.map((pkg) => ({
                    name: pkg.name,
                    downloads: d3.sum(pkg.downloads, (d) => d.downloads),
                  })),
                  (pkg) => -pkg.downloads,
                )
                .map((pkg) => [group.name, pkg.name, pkg.downloads]),
        ),
      )
      return
    }

    const partialBinEnd = binningOptionsByType[config.binType].bin
      .floor(new Date(today))
      .getTime()

    if (config.chartType !== 'line') {
      const totals = d3.rollup(
        series.flatMap((group) => group.points),
        (points) => d3.sum(points, ([, downloads]) => downloads),
        ([time]) => time,
      )
      const downloads = new Map(
        series.flatMap((group) =>
          group.points.map(([time, value]) => [`${group.name}:${time}`, value]),
        ),
      )

      assert.equal(data.stackedHistory.length, series.length * totals.size)
      data.stackedHistory.forEach((point) => {
        const time = point.date.getTime()
        const value = downloads.get(`${point.seriesName}:${time}`) ?? 0
        const expected =
          config.chartType === 'stacked-area'
            ? value / (totals.get(time) ?? 1)
            : value
        const height = point.value2 - point.value1
        assert.ok(Math.abs(height - expected) < 1e-6, point.id)
      })
      return
    }

    // Line charts never read the stacked rows, so they aren't built.
    assert.deepEqual(data.stackedHistory, [])

    // One baseline divides by its downloads, several by their average growth.
    const baselineGroups = all.filter((group) => group.isBaseline)
    const divisors = d3.rollup(
      baselineGroups.flatMap(({ points }) =>
        points.map(([time, value]) => ({
          time,
          value:
            baselineGroups.length > 1 ? value / (points[0]?.[1] ?? 1) : value,
        })),
      ),
      (values) => d3.sum(values, (d) => d.value) / values.length,
      (d) => d.time,
    )
    const expected = series.flatMap((group) => {
      const values = group.points.map(
        ([time, value]) => value / (divisors.get(time) ?? 1),
      )
      const first = config.transform === 'normalize-y' ? (values[0] ?? 0) : 0
      return group.points.map(([time], index) => ({
        seriesName: group.name,
        time,
        value: (values[index] ?? 0) - first,
      }))
    })
    if (config.showBaseline) {
      d3.sort(divisors.keys()).forEach((time) => {
        expected.push({ seriesName: '__baseline__', time, value: 1 })
      })
    }
    const toPoint = (point: (typeof data.historyComplete)[number]) => ({
      seriesName: point.seriesName,
      time: point.date.getTime(),
      value: point.value,
    })
    const isAll =
      config.showDataMode === 'all' && config.transform !== 'normalize-y'
    const partialBinStart = binningOptionsByType[config.binType].bin
      .offset(new Date(partialBinEnd), -1)
      .getTime()

    assert.deepEqual(
      data.historyComplete.map(toPoint),
      expected.filter((point) => point.time < partialBinEnd),
    )
    assert.deepEqual(
      data.historyPartial.map(toPoint),
      isAll ? expected.filter((point) => point.time >= partialBinStart) : [],
    )
  })
}

test('daily downloads are binned once per array and bin type', () => {
  const downloads = [
    { day: '2026-10-05', downloads: 2 },
    { day: '2026-10-04', downloads: 1 },
    { day: '2026-10-03', downloads: 4 },
  ]
  const weekly = getBinnedDownloads(downloads, 'weekly')

  assert.deepEqual(weekly, [
    { time: Date.UTC(2026, 8, 27), downloads: 4 },
    { time: Date.UTC(2026, 9, 4), downloads: 3 },
  ])
  assert.equal(getBinnedDownloads(downloads, 'weekly'), weekly)
  assert.notEqual(getBinnedDownloads(downloads, 'daily'), weekly)
  assert.notEqual(getBinnedDownloads([...downloads], 'weekly'), weekly)
})

test('latest bucket selection keeps the same days as comparing dates', () => {
  const now = new Date(today)
  const queryData = createQueryData(1)
  // The cached daily data only promises a string, so allow full timestamps.
  queryData.push({
    start: '',
    end: '',
    packages: [
      {
        name: 'timestamps',
        downloads: (queryData[0]?.packages[0]?.downloads ?? []).map((row) => ({
          ...row,
          day: `${row.day}T00:00:00.000Z`,
        })),
      },
    ],
  })

  for (const binType of binTypeSchema.options) {
    for (const bucketOffset of [0, -1, -2, -7]) {
      const { startDate, endDate } = getLatestBucketWindow({
        binType,
        bucketOffset,
        now,
      })
      const selected = selectLatestBucketQueryData({
        queryData,
        binType,
        bucketOffset,
        now,
      })

      assert.deepEqual(
        selected?.map((group) => group.packages[0]?.downloads),
        queryData.map((group) =>
          group.packages[0]?.downloads.filter((row) => {
            const time = d3.utcDay(new Date(row.day)).getTime()
            return time >= startDate.getTime() && time <= endDate.getTime()
          }),
        ),
      )
    }
  }
})
