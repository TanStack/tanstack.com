import { createFileRoute } from '@tanstack/react-router'
import { readShowcaseImage } from '~/utils/showcase-image.server'

export const Route = createFileRoute('/api/showcase-image/$key')({
  server: {
    handlers: { GET: ({ params }) => readShowcaseImage(params.key) },
  },
})
