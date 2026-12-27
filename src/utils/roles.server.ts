// Helper function to validate admin capability
// Imports .server modules to avoid client bundle
export async function requireAdmin() {
  const { getAuthenticatedUser } = await import('./auth.server-helpers')

  // The user already carries effective (direct + role) capabilities, read from
  // the database for this request.
  const user = await getAuthenticatedUser()

  if (!user.capabilities.includes('admin')) {
    throw new Error('admin capability required')
  }

  return { currentUser: user }
}
