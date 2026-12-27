/// <reference types="node" />

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getGitHubAvatarUrl } from '../src/utils/githubAvatar'

const avatar = 'https://avatars.githubusercontent.com/u/5400727'

test('asks GitHub for a size that is sharp on 2x screens', () => {
  for (const [displaySize, requested] of [
    [24, 72],
    [36, 72],
    [36.5, 144],
    [69, 144],
    [200, 432],
  ]) {
    assert.equal(
      getGitHubAvatarUrl(`${avatar}?v=4`, displaySize),
      `${avatar}?v=4&s=${requested}`,
    )
  }
})

test('handles avatar URLs without a query or with a size already set', () => {
  assert.equal(getGitHubAvatarUrl(avatar, 24), `${avatar}?s=72`)
  assert.equal(
    getGitHubAvatarUrl(`${avatar}?s=460&v=4`, 24),
    `${avatar}?s=72&v=4`,
  )
  assert.equal(
    getGitHubAvatarUrl('https://github.com/tannerlinsley.png', 28),
    'https://github.com/tannerlinsley.png?size=72',
  )
})

test('leaves every other image URL alone', () => {
  for (const src of [
    'https://example.com/logo.png?format=1500w',
    'https://avatars.githubusercontent.com.example.com/u/1?v=4',
    'https://raw.githubusercontent.com/tannerlinsley/files/master/logo.png',
    'https://github.com/TanStack/router/raw/main/logo.png',
    '/images/logo.png',
    '',
  ]) {
    assert.equal(getGitHubAvatarUrl(src, 24), src)
  }
})
