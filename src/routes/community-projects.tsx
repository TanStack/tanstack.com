import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/community-projects')({
  beforeLoad: () => {
    throw redirect({ to: '/showcase', statusCode: 301, replace: true })
  },
})
