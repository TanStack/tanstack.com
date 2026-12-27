import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getPushChanges,
  type PushEventPayload,
} from '../src/utils/github-push-changes'

const commit = {
  id: 'head',
  added: ['docs/new.md'],
  modified: ['src/index.ts'],
  removed: ['docs/old.md'],
}
const push: PushEventPayload = {
  ref: 'refs/heads/main',
  repository: { full_name: 'TanStack/router' },
  after: 'head',
  created: false,
  deleted: false,
  forced: false,
  commits: [commit],
}

test('a push of one commit lists what it changed', () => {
  assert.deepEqual(getPushChanges(push), {
    addedOrRemoved: ['docs/new.md', 'docs/old.md'],
    changed: ['docs/new.md', 'docs/old.md', 'src/index.ts'],
  })
})

const paths = (count: number) =>
  Array.from({ length: count }, (_, index) => `src/${index}.ts`)

const unproven: Record<string, Partial<PushEventPayload>> = {
  'forced push': { forced: true },
  'created branch': { created: true },
  'deleted branch': { deleted: true, commits: [] },
  'missing flags': { created: undefined, deleted: undefined },
  'invalid flag': { forced: 'false' },
  'no commits': { commits: [] },
  'several commits, such as a merge': {
    commits: [{ ...commit, id: 'first' }, commit],
  },
  'a commit that is not the new head': { after: 'other' },
  'no commit id': { after: undefined, commits: [{ ...commit, id: undefined }] },
  'a missing list': { commits: [{ ...commit, removed: undefined }] },
  'no files': {
    commits: [{ id: 'head', added: [], modified: [], removed: [] }],
  },
  'an extremely large commit': {
    commits: [{ ...commit, modified: paths(1000) }],
  },
}

for (const [name, fields] of Object.entries(unproven)) {
  test(`the file list is not trusted: ${name}`, () => {
    assert.equal(getPushChanges({ ...push, ...fields }), undefined)
  })
}
