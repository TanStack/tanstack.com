export type PushChanges = {
  addedOrRemoved: Array<string>
  /** All of the paths: added, modified and removed. */
  changed: Array<string>
}

export type PushEventPayload = {
  after?: unknown
  before?: unknown
  commits: Array<{
    added?: Array<string>
    id?: unknown
    modified?: Array<string>
    removed?: Array<string>
  }>
  created?: unknown
  deleted?: unknown
  forced?: unknown
  ref: string
  repository: {
    full_name: string
  }
}

// GitHub can leave out the files of an extremely large commit. It names no size.
const MAX_TRUSTED_PATHS = 1000

/**
 * The paths that a push changed, or undefined when the payload does not prove
 * that it lists all of them.
 *
 * Only a push of one commit onto the previous head is proof. With several, one
 * can be a merge, whose file list can leave out paths that the push changed.
 */
export function getPushChanges(
  payload: PushEventPayload,
): PushChanges | undefined {
  const [commit] = payload.commits

  if (
    payload.commits.length !== 1 ||
    payload.created !== false ||
    payload.deleted !== false ||
    payload.forced !== false ||
    typeof commit.id !== 'string' ||
    commit.id !== payload.after ||
    !commit.added ||
    !commit.modified ||
    !commit.removed
  ) {
    return undefined
  }

  const addedOrRemoved = [...commit.added, ...commit.removed]
  const changed = [...addedOrRemoved, ...commit.modified]

  return changed.length > 0 && changed.length <= MAX_TRUSTED_PATHS
    ? { addedOrRemoved, changed }
    : undefined
}
