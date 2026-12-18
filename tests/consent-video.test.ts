import assert from 'node:assert/strict'
import test from 'node:test'
import { InthProvider } from '@inth/tanstack-start'
import { testing } from '@inth/tanstack-start/testing'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { getVideoEmbed } from '../src/components/markdown/ConsentVideoEmbed'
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
  assert.equal(output.match(/>Allow Experience<\/button>/g)?.length, 2)
  assert.match(
    output,
    /href="https:\/\/www\.youtube\.com\/playlist\?list=PL123".*>and<.*href="https:\/\/vimeo\.com\/123\/abc"/s,
  )
})

test('video players use privacy settings without losing playback parameters', () => {
  assert.equal(
    getVideoEmbed('https://www.youtube.com/embed/abc?start=42')?.embedUrl,
    'https://www.youtube-nocookie.com/embed/abc?start=42',
  )
  assert.equal(
    getVideoEmbed('//player.vimeo.com/video/123?h=abc&dnt=0')?.embedUrl,
    'https://player.vimeo.com/video/123?h=abc&dnt=1',
  )
})
