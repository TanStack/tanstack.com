import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ShowcaseImage } from '../src/components/ShowcaseImage'

beforeEach(() => {
  Object.assign(globalThis, {
    __TANSTACK_ENABLE_IMAGE_TRANSFORMATIONS__: true,
    __TANSTACK_SITE_URL__: 'https://tanstack.com',
  })
})

function imageProps(src: string): ComponentProps<typeof ShowcaseImage> {
  return {
    src,
    alt: '',
    loading: 'lazy',
    sizes: '40px',
    widths: [80, 160],
    aspectRatio: 1,
  }
}

function render(src: string) {
  return renderToStaticMarkup(createElement(ShowcaseImage, imageProps(src)))
}

test('asks for a resized copy of our own uploads', () => {
  const markup = render('https://9hzqfznh4u.ufs.sh/f/abc')
  const resized = (width: number) =>
    `https://tanstack.com/cdn-cgi/image/width=${width},height=${width},fit=crop,quality=80,format=auto/api/showcase-image/abc`
  assert.ok(markup.includes(`src="${resized(80)}"`), markup)
  assert.ok(markup.includes(`${resized(80)} 80w, ${resized(160)} 160w`), markup)
  assert.ok(markup.includes('sizes="40px"'), markup)
})

test('keeps the raw URL of every other image', () => {
  const markup = render('https://example.com/logo.png')
  assert.ok(markup.includes('src="https://example.com/logo.png"'), markup)
  assert.ok(!/srcset|sizes|cdn-cgi/i.test(markup), markup)
})

test('hydration neither downloads lazy images nor starts over', () => {
  for (const src of [
    'https://9hzqfznh4u.ufs.sh/f/abc',
    'https://example.com/logo.png',
  ]) {
    let image: ReturnType<typeof ShowcaseImage> | undefined
    function Probe() {
      image = ShowcaseImage(imageProps(src))
      return image
    }
    renderToStaticMarkup(createElement(Probe))
    assert.equal(image?.props.suppressHydrationWarning, true)
    // A callback ref could change state while the page hydrates.
    assert.notEqual(typeof image?.props.ref, 'function')
  }
})
