import type { PublicShowcase } from '~/db/types'
import { Badge } from '~/ui'
import { getShowcaseDecision } from '~/utils/showcase.shared'

export function ShowcaseStatusBadge({
  showcase,
}: {
  showcase: PublicShowcase
}) {
  switch (getShowcaseDecision(showcase)) {
    case 'published':
      return <Badge variant="success">Published</Badge>
    case 'declined':
      return <Badge>Not selected</Badge>
    case 'private':
      return <Badge>Private</Badge>
  }
}
