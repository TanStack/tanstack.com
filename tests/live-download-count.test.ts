/// <reference types="node" />

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const repoRoot = path.resolve(import.meta.dirname, '..')
const chromePath = [
  process.env.CHROME_BIN,
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  chromium.executablePath(),
].find((candidate) => candidate && fs.existsSync(candidate))

test(
  'the live download count ticks only near the viewport and catches up on return',
  { skip: chromePath ? false : 'Chrome is not installed', timeout: 60_000 },
  async (t) => {
    const fetchedAt = Date.UTC(2026, 0, 1)
    // One download per second, so the count equals the seconds since the fetch.
    const bundle = await build({
      stdin: {
        contents: `
          import React from 'react'
          import { hydrateRoot } from 'react-dom/client'
          import { LiveDownloadCount } from './src/components/home/LiveDownloadCount'
          hydrateRoot(document.getElementById('root'), React.createElement(
            LiveDownloadCount,
            { value: 1000, ratePerDay: 86400, fetchedAt: ${fetchedAt} },
          ))
        `,
        resolveDir: repoRoot,
        loader: 'tsx',
      },
      alias: { '~': path.join(repoRoot, 'src') },
      bundle: true,
      format: 'iife',
      platform: 'browser',
      write: false,
    })
    const browser = await chromium.launch({ executablePath: chromePath })
    t.after(() => browser.close())
    const page = await browser.newPage({
      viewport: { width: 390, height: 600 },
    })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await page.clock.install({ time: fetchedAt })
    await page.clock.pauseAt(fetchedAt + 10_000)
    await page.setContent(
      '<!doctype html><div id="root"><span><span>1,000</span></span></div><div style="height:3000px"></div>',
    )
    await page.addScriptTag({ content: bundle.outputFiles[0].text })

    const shows = (expected: string) =>
      page.waitForFunction((text) => {
        const count = document.querySelector('number-flow-react')
        return count && Reflect.get(count, '_data').valueAsString === text
      }, expected)
    const shown = () =>
      page
        .locator('number-flow-react')
        .evaluate((count) => Reflect.get(count, '_data').valueAsString)
    const scrollTo = async (top: number) => {
      await page.evaluate((y) => window.scrollTo(0, y), top)
      // Real frames, so the intersection observer reports the new position.
      await page.screenshot()
      await page.screenshot()
    }
    const setHidden = (hidden: boolean) =>
      page.evaluate((value) => {
        Object.defineProperty(document, 'hidden', {
          configurable: true,
          value,
        })
        document.dispatchEvent(new Event('visibilitychange'))
      }, hidden)

    await page.locator('number-flow-react').waitFor({ state: 'attached' })
    await page.clock.runFor(5_000)
    await shows('1,015')

    await scrollTo(2_000)
    await page.clock.runFor(60_000)
    assert.equal(await shown(), '1,015')

    await scrollTo(0)
    await shows('1,075')

    await setHidden(true)
    await page.clock.runFor(60_000)
    assert.equal(await shown(), '1,075')
    await setHidden(false)
    await shows('1,135')

    assert.deepEqual(errors, [])
  },
)
