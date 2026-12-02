import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const routeSource = readFileSync(
  new URL(
    '../src/routes/_library/charts.catalog.charts.$caseId.tsx',
    import.meta.url,
  ),
  'utf8',
)

test('charts catalog case route guards undefined loader data before reading case', () => {
  const component = routeSource.slice(
    routeSource.indexOf('function ChartsCatalogCaseRoute'),
  )
  const guardIndex = component.indexOf(
    'if (!data) return <ChartsCatalogDetailPending />',
  )
  const caseIndex = component.indexOf('catalogCase={data.case}')
  assert.ok(
    guardIndex !== -1,
    'expected a pending fallback when loader data is undefined',
  )
  assert.ok(
    guardIndex < caseIndex,
    'guard must run before data.case is accessed',
  )
})
