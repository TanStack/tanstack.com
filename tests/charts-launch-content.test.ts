import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allPosts } from '../.content-collections/generated/index.js'
import { getPublishedPosts, postToBlogCardPost } from '../src/utils/blog'

test('Charts launch video has a card poster and is published', () => {
  const post = allPosts.find((post) => post.slug === 'tanstack-charts-1-0')
  assert.ok(post)
  assert.equal(post.draft, false)
  assert.equal(post.headerImage, '/blog-assets/tanstack-charts-1-0/poster.jpg')
  assert.equal(postToBlogCardPost(post).headerImage, post.headerImage)
  assert.ok(
    getPublishedPosts().some((post) => post.slug === 'tanstack-charts-1-0'),
  )
})
