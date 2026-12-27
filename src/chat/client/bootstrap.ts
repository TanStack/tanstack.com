import type { Bootstrap, BootstrapAccount } from '../components/App'
import type { WorkspaceCollections } from './workspace-collections'

/** While the workspace stream is live, load only what it does not deliver. */
export async function fetchBootstrap(
  request: <T>(path: string) => Promise<T>,
  store: Pick<WorkspaceCollections, 'isLive' | 'read'> | undefined,
): Promise<Bootstrap> {
  if (store?.isLive()) {
    const account = await request<BootstrapAccount>('bootstrap?list=omit')
    const { userId, bots, sections, activity } = store.read()
    // Never give one account's list to another after a sign-in change.
    if (account.user.id === userId)
      return { ...account, bots, sections, activity }
  }
  return request<Bootstrap>('bootstrap')
}
