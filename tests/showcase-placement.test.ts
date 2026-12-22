import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as v from 'valibot'
import { SHOWCASE_PLACEMENTS, SHOWCASE_STATUSES } from '../src/db/types'
import {
  getShowcaseDecision,
  isPublicShowcase,
  isQueryOnly,
  parseShowcaseUrl,
  showcaseDecisions,
  showcaseDecisionSchema,
  SHOWCASE_LINK_REL,
} from '../src/utils/showcase.shared'

test('only projects using Query alone qualify for a brand exception', () => {
  assert.equal(isQueryOnly(['query']), true)
  assert.equal(isQueryOnly(['query', 'virtual']), false)
  assert.equal(isQueryOnly(['start', 'router', 'query']), false)
  assert.equal(isQueryOnly(['table']), false)
  assert.equal(isQueryOnly([]), false)
})

test('only an approved project explicitly featured in the showcase is public', () => {
  const publicStates = []
  for (const status of SHOWCASE_STATUSES) {
    for (const placement of SHOWCASE_PLACEMENTS) {
      for (const isFeatured of [false, true]) {
        const project = { status, placement, isFeatured }
        if (isPublicShowcase(project)) publicStates.push(project)
        else
          assert.equal(
            getShowcaseDecision(project),
            status === 'denied' ? 'declined' : 'private',
          )
      }
    }
  }
  assert.deepEqual(publicStates, [
    { status: 'approved', placement: 'showcase', isFeatured: true },
  ])
})

test('a review has one explicit decision, and generic approval cannot publish', () => {
  for (const decision of showcaseDecisionSchema.options) {
    const project = showcaseDecisions[decision]
    assert.equal(getShowcaseDecision(project), decision)
    assert.equal(project.isFeatured, decision === 'published')
    assert.equal(
      project.placement,
      decision === 'published' ? 'showcase' : 'private',
    )
  }
  assert.equal(showcaseDecisions.private.status, 'pending')
  for (const decision of [undefined, 'approved', 'community', 'showcase']) {
    assert.equal(v.safeParse(showcaseDecisionSchema, decision).success, false)
  }
})

test('even selected projects have qualified outbound links', () => {
  const rel = SHOWCASE_LINK_REL.split(' ')
  for (const token of ['noopener', 'noreferrer', 'ugc', 'nofollow']) {
    assert.ok(rel.includes(token))
  }
})

test('the displayed domain is the actual destination and credentials are rejected', () => {
  assert.equal(
    parseShowcaseUrl('https://example.com/path')?.host,
    'example.com',
  )
  assert.equal(parseShowcaseUrl('https://example.com@other.example/'), null)
  assert.equal(parseShowcaseUrl('https://user:pass@example.com'), null)
  assert.equal(parseShowcaseUrl('javascript:alert(1)'), null)
  assert.equal(parseShowcaseUrl('invalid'), null)
})
