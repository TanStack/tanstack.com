import assert from 'node:assert/strict'
import { publicLibraries } from '../src/libraries/libraries'

for (const library of publicLibraries) {
  assert.equal(
    library.to,
    `/${library.id}/latest`,
    `${library.name} links directly to its canonical landing page`,
  )
}

console.log('libraries utils tests passed')
