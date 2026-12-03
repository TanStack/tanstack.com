import { createFileRoute } from '@tanstack/react-router'
import OraclesLanding from '~/components/landing/OraclesLanding'
import {
  beforeLoadLibraryLanding,
  getLibraryLandingHead,
  getLibraryLandingHeaders,
  libraryLandingStaleTime,
  loadLibraryLandingRouteData,
} from '../-library-landing-route'

export const Route = createFileRoute('/_library/oracles/$version/')({
  staleTime: libraryLandingStaleTime,
  beforeLoad: ({ params, location }) => {
    beforeLoadLibraryLanding('oracles', params.version, location.href)
  },
  loader: ({ params, context: { queryClient } }) =>
    loadLibraryLandingRouteData('oracles', params.version, queryClient),
  head: ({ match }) =>
    getLibraryLandingHead('oracles', match.status === 'success'),
  headers: () => getLibraryLandingHeaders('oracles'),
  component: OraclesLanding,
})
