import assert from 'node:assert/strict'
import test from 'node:test'
import { InthProvider } from '@inth/tanstack-start'
import { testing } from '@inth/tanstack-start/testing'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import IframeHtml from '../src/components/markdown/IframeHtml'

test('wrapped videos keep their links and intervening content before consent', () => {
  const html =
    '<div><iframe src="https://www.youtube.com/embed/videoseries?list=PL123"></iframe>and<iframe src="//player.vimeo.com/video/123?h=abc"></iframe></div>'
  const provider = {
    state: { mode: testing({ country: 'DE' }) },
    children: createElement(IframeHtml, { html }),
  }
  const output = renderToStaticMarkup(createElement(InthProvider, provider))
  assert.doesNotMatch(output, /<iframe/i)
  assert.match(
    output,
    /href="https:\/\/www\.youtube\.com\/playlist\?list=PL123".*>and<.*href="https:\/\/vimeo\.com\/123\/abc"/s,
  )
})
