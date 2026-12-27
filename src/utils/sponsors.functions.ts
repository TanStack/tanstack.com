import { env } from '~/utils/env'
import { createServerFn } from '@tanstack/react-start'
import { setResponseHeaders } from '@tanstack/react-start/server'
import { extent, scaleLinear } from 'd3'
import * as v from 'valibot'
import { graphqlWithAuth } from '~/server/github'
import sponsorMetaData from '~/utils/gh-sponsor-meta.json'
import { getCachedDocsArtifact } from '~/utils/github-content-cache.server'

export type SponsorMeta = {
  login: string
  name?: string
  imageUrl?: string
  linkUrl?: string
  private?: boolean
  amount?: number
}

export type Sponsor = {
  login: string
  name: string
  imageUrl: string
  linkUrl: string
  private: boolean
  amount: number
  createdAt: string
}

export type OssSponsor = {
  linkUrl: string
  login: string
  imageUrl: string
  name: string
  size: number
}

const sponsorMaintainerLogin = 'tannerlinsley'
const MEMORY_TTL_MS = 60 * 1000

let memorySponsors: { sponsors: Array<Sponsor>; expiresAt: number } | undefined

export const getOssSponsors = createServerFn({
  method: 'GET',
}).handler(async (): Promise<Array<OssSponsor>> => {
  const sponsors = await getSponsors()

  setResponseHeaders(
    new Headers({
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Cloudflare-CDN-Cache-Control':
        'public, max-age=300, stale-while-revalidate=300',
    }),
  )

  const [minimumAmount = 0, maximumAmount = 0] = extent(
    sponsors,
    (sponsor) => sponsor.amount,
  )
  const scale = scaleLinear()
    .domain([minimumAmount, maximumAmount])
    .range([0, 1])

  return sponsors
    .filter((d) => !d.private)
    .map((d) => ({
      linkUrl: d.linkUrl,
      login: d.login,
      imageUrl: d.imageUrl,
      name: d.name,
      size: scale(d.amount),
    }))
})

async function getSponsors() {
  const [githubSponsors, sponsorsMeta] = await Promise.all([
    getGithubSponsors(),
    getSponsorsMeta(),
  ])
  // The list is cached, so change copies only.
  const sponsors = githubSponsors.map((sponsor) => ({ ...sponsor }))

  sponsorsMeta.forEach((sponsorMeta: SponsorMeta) => {
    const matchingSponsor = sponsors.find((d) => d.login == sponsorMeta.login)

    if (matchingSponsor) {
      Object.assign(matchingSponsor, {
        name: sponsorMeta.name ?? matchingSponsor.name,
        imageUrl: sponsorMeta.imageUrl ?? matchingSponsor.imageUrl,
        linkUrl: sponsorMeta.linkUrl ?? matchingSponsor.linkUrl,
        private: sponsorMeta.private ?? matchingSponsor.private,
      })
    } else if (sponsorMeta.amount) {
      sponsors.push({
        login: sponsorMeta.login,
        name: sponsorMeta.name || '',
        imageUrl: sponsorMeta.imageUrl || '',
        linkUrl: sponsorMeta.linkUrl || '',
        private: sponsorMeta.private || false,
        createdAt: new Date().toISOString(),
        amount: sponsorMeta.amount || 0,
      })
    }
  })

  sponsors.sort(
    (a, b) =>
      (b.amount || 0) - (a.amount || 0) || a.login.localeCompare(b.login),
  )

  return sponsors
}

// Also remembers a failure, so GitHub is not asked again on every request.
async function getGithubSponsors() {
  if (memorySponsors && memorySponsors.expiresAt > Date.now()) {
    return memorySponsors.sponsors
  }

  const sponsors = await loadGithubSponsors()
  memorySponsors = { sponsors, expiresAt: Date.now() + MEMORY_TTL_MS }
  return sponsors
}

async function loadGithubSponsors() {
  if (
    !env.GITHUB_AUTH_TOKEN ||
    env.GITHUB_AUTH_TOKEN === 'USE_A_REAL_KEY_IN_PRODUCTION'
  )
    return []

  const fetched: Array<Sponsor> = []
  let askedGithub = false

  try {
    return await getCachedDocsArtifact({
      repo: 'tanstack/tanstack.com',
      gitRef: 'main',
      docsRoot: 'sponsors',
      artifactType: 'github-sponsors',
      artifactKey: sponsorMaintainerLogin,
      isValue: isSponsorList,
      build: () => {
        askedGithub = true
        return fetchGithubSponsors(fetched)
      },
    })
  } catch (error) {
    // No stored list to serve. Show what was fetched, but do not store it.
    console.error('No stored GitHub sponsors to fall back to', error)
    if (!askedGithub) {
      // The store itself failed, so ask GitHub directly.
      await fetchGithubSponsors(fetched).catch(() => undefined)
    }
    return fetched
  }
}

function isSponsorList(value: unknown): value is Array<Sponsor> {
  return v.is(
    v.pipe(
      v.array(
        v.object({
          login: v.string(),
          name: v.string(),
          imageUrl: v.string(),
          linkUrl: v.string(),
          private: v.boolean(),
          amount: v.number(),
          createdAt: v.string(),
        }),
      ),
      v.minLength(1),
    ),
    value,
  )
}

// Throws unless every page loads, so a partial or empty list is never stored.
async function fetchGithubSponsors(sponsors: Array<Sponsor>) {
  try {
    const fetchPage = async (cursor = '') => {
      type SponsorshipEdge = {
        node: {
          sponsorEntity: {
            avatarUrl: string
            login: string
            name?: string | null
            url: string
          } | null
          tier: {
            monthlyPriceInDollars: number
          } | null
        }
      }

      type GraphQLResponse = {
        user: {
          sponsorshipsAsMaintainer: {
            pageInfo: {
              hasNextPage: boolean
              endCursor: string
            }
            edges: Array<SponsorshipEdge>
          }
        } | null
      }

      const res = await graphqlWithAuth<GraphQLResponse>(
        `
      query ($cursor: String, $login: String!) {
        user(login: $login) {
          sponsorshipsAsMaintainer(first: 100, after: $cursor, includePrivate: false) {
            pageInfo {
              hasNextPage
              endCursor
            }
            edges {
              node {
                sponsorEntity {
                  ... on Actor {
                    avatarUrl
                    login
                    url
                  }
                  ... on User {
                    name
                  }
                }
                tier {
                  monthlyPriceInDollars
                }
              }
            }
          }
        }
      }
      `,
        {
          cursor,
          login: sponsorMaintainerLogin,
        },
      )

      const sponsorships = res.user?.sponsorshipsAsMaintainer

      if (!sponsorships) {
        throw new Error('GitHub returned no sponsorships')
      }

      const {
        pageInfo: { hasNextPage, endCursor },
        edges,
      } = sponsorships

      const mapped = edges
        .map((edge) => {
          const {
            node: { sponsorEntity, tier },
          } = edge

          if (!sponsorEntity) {
            return null
          }

          const { avatarUrl, name, login } = sponsorEntity

          return {
            name: name || login,
            login,
            amount: tier?.monthlyPriceInDollars || 0,
            createdAt: '',
            private: false,
            imageUrl: avatarUrl,
            linkUrl: sponsorEntity.url,
          }
        })
        .filter((d): d is Sponsor => d !== null)

      sponsors.push(...mapped)

      if (hasNextPage) {
        return fetchPage(endCursor)
      }
    }

    await fetchPage()

    if (!sponsors.length) {
      throw new Error('GitHub returned no sponsors')
    }
  } catch (error) {
    const status =
      error instanceof Error && 'status' in error ? error.status : undefined

    if (status === 401 || status === 403) {
      sponsors.length = 0
    }

    // Logged here because a stored list hides this error from the caller.
    console.error('Failed to fetch GitHub sponsors', error)
    throw error
  }

  return sponsors
}

async function getSponsorsMeta() {
  return sponsorMetaData as Array<SponsorMeta>
}
