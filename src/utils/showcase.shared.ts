import * as v from 'valibot'
import type { Showcase, ShowcaseUseCase } from '~/db/types'

export function isQueryOnly(libraries: readonly string[]) {
  return libraries.length === 1 && libraries[0] === 'query'
}

export function expandLibraryDependencies(libraries: Array<string>) {
  const expanded = new Set(libraries)

  if (expanded.has('start')) {
    expanded.add('router')
  }

  return Array.from(expanded)
}

export function getAutoIncludedLibraries(selectedLibraries: Array<string>) {
  const autoIncluded: Record<string, string> = {}

  if (selectedLibraries.includes('start')) {
    autoIncluded.router = 'Included via Start'
  }

  return autoIncluded
}

export function parseShowcaseUrl(value: string) {
  const url = URL.parse(value)
  if (!url || url.username || url.password) return null
  return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
}

export const USE_CASE_LABELS: Record<ShowcaseUseCase, string> = {
  blog: 'Blog',
  'developer-tool': 'Developer Tool',
  dashboard: 'Dashboard',
  documentation: 'Documentation',
  'e-commerce': 'E-commerce',
  marketing: 'Marketing',
  media: 'Media',
  'open-source': 'Open Source',
  portfolio: 'Portfolio',
  saas: 'SaaS',
  social: 'Social',
}

export const showcaseDecisionSchema = v.picklist([
  'private',
  'published',
  'declined',
])
export type ShowcaseDecision = v.InferOutput<typeof showcaseDecisionSchema>
type Publication = Pick<Showcase, 'status' | 'placement' | 'isFeatured'>

// Older approvals included directory listings. Only the team's featured
// Showcase selections carry over. A review writes all three fields together.
export const showcaseDecisions: Record<ShowcaseDecision, Publication> = {
  private: { status: 'pending', placement: 'private', isFeatured: false },
  published: { status: 'approved', placement: 'showcase', isFeatured: true },
  declined: { status: 'denied', placement: 'private', isFeatured: false },
}

export function isPublicShowcase(project: Publication) {
  const { published } = showcaseDecisions
  return (
    project.status === published.status &&
    project.placement === published.placement &&
    project.isFeatured === published.isFeatured
  )
}

export function getShowcaseDecision(project: Publication): ShowcaseDecision {
  if (isPublicShowcase(project)) return 'published'
  return project.status === 'denied' ? 'declined' : 'private'
}

export const SHOWCASE_LINK_REL = 'noopener noreferrer ugc nofollow'
