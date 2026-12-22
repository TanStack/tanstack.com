import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { chromium } from 'playwright-core'

// Opt in with an isolated local database and preview server. Never use production.
const databaseUrl = process.env.SHOWCASE_TEST_DATABASE_URL
const previewUrl = process.env.SHOWCASE_TEST_PREVIEW_URL?.replace(/\/+$/, '')
const browserPath = process.env.SHOWCASE_TEST_BROWSER_PATH
const secret = process.env.SHOWCASE_TEST_SESSION_SECRET

test(
  'only Showcase reviewers can submit beyond the five pending applications',
  { skip: !databaseUrl },
  async () => {
    assert.ok(databaseUrl)
    assert.equal(new URL(databaseUrl).hostname, '127.0.0.1')
    process.env.DATABASE_URL = databaseUrl
    const { db } = await import('../src/db/client')
    const { submitShowcaseCore } = await import('../src/utils/showcase.server')
    const sql = postgres(databaseUrl, { max: 1 })
    const applicant = randomUUID()
    const moderator = randomUUID()
    const admin = randomUUID()
    const submit = (userId: string) =>
      submitShowcaseCore(
        {
          name: 'Application limit test',
          tagline: 'An example',
          description: 'Our dashboard uses Query.',
          url: 'https://example.org/',
          screenshotUrl: 'https://example.org/screenshot.png',
          libraries: ['query'],
          useCases: ['dashboard'],
        },
        { userId },
      )
    try {
      await sql`INSERT INTO users (id, email, capabilities) VALUES
        (${applicant}, ${`${applicant}@example.invalid`}, '{moderate-feedback}'),
        (${moderator}, ${`${moderator}@example.invalid`}, '{moderate-showcases}'),
        (${admin}, ${`${admin}@example.invalid`}, '{admin}')`
      await sql`INSERT INTO showcases (user_id, name, tagline, url, screenshot_url, libraries)
        SELECT id, 'Existing project', 'Example', 'https://example.org/', 'https://example.org/screenshot.png', '{query}'
        FROM users CROSS JOIN generate_series(1, 5)
        WHERE id IN (${applicant}, ${moderator}, ${admin})`
      await assert.rejects(submit(applicant), /limit of 5/)
      for (const id of [moderator, admin]) {
        const result = await submit(id)
        const [row] =
          await sql`SELECT status, placement, is_featured, is_major_brand
          FROM showcases WHERE id = ${result.id}`
        assert.equal(row.status, 'pending')
        assert.equal(row.placement, 'private')
        assert.equal(row.is_featured, false)
        assert.equal(row.is_major_brand, false)
      }
    } finally {
      await sql`DELETE FROM users WHERE id IN (${applicant}, ${moderator}, ${admin})`
      await sql.end()
      await db.$client.end()
    }
  },
)

test(
  'only team selections are public, and application edits require a new review',
  {
    skip: !databaseUrl || !previewUrl || !secret || !browserPath,
    timeout: 180_000,
  },
  async () => {
    assert.ok(databaseUrl && previewUrl && secret && browserPath)
    assert.equal(new URL(databaseUrl).hostname, '127.0.0.1')
    assert.equal(new URL(previewUrl).hostname, '127.0.0.1')
    const sql = postgres(databaseUrl, { max: 1 })
    const ownerId = randomUUID()
    const moderatorId = randomUUID()
    const otherId = randomUUID()
    const curatedId = randomUUID()
    const legacyId = randomUUID()
    const declinedId = randomUUID()
    const communityId = randomUUID()
    const hiddenId = randomUUID()
    const pendingId = randomUUID()
    const browser = await chromium.launch({
      executablePath: browserPath,
      headless: true,
    })
    const context = await browser.newContext()
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === new URL(previewUrl).origin
        ? route.continue()
        : route.abort(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(30000)
    const signIn = async (userId: string) => {
      const payload = Buffer.from(
        `${userId}:${Date.now() + 3600000}:0`,
      ).toString('base64url')
      const signature = createHmac('sha256', secret)
        .update(payload)
        .digest('base64url')
      await context.addCookies([
        {
          name: 'session_token',
          value: `${payload}.${signature}`,
          url: previewUrl,
        },
      ])
    }
    const assertPrivate = async (id: string) => {
      const response = await fetch(`${previewUrl}/showcase/${id}`)
      assert.equal(response.status, 404)
      const html = await response.text()
      assert.doesNotMatch(html, /example\.org|INTERNAL-|Review test/)
    }
    const review = page.getByRole('button', { name: 'Review application' })
    const decision = page.getByLabel('Decision', { exact: true })
    const reason = page.getByLabel('Reason for this decision')
    const verification = page.getByLabel('How did you verify this project?')
    try {
      await sql`INSERT INTO users (id, email, name, capabilities) VALUES
      (${ownerId}, ${`${ownerId}@example.invalid`}, 'Review test owner', '{}'),
      (${otherId}, ${`${otherId}@example.invalid`}, 'Another user', '{}'),
      (${moderatorId}, ${`${moderatorId}@example.invalid`}, 'Review test moderator', '{moderate-showcases}')`
      for (const [id, name, status, placement, featured] of [
        [curatedId, 'Review test Showcase', 'approved', 'showcase', true],
        [legacyId, 'Review test Legacy', 'approved', 'showcase', false],
        [communityId, 'Review test Community', 'approved', 'community', false],
        [hiddenId, 'Review test Private', 'approved', 'private', true],
        [pendingId, 'Review test Pending', 'pending', 'showcase', true],
        [declinedId, 'Review test Declined', 'denied', 'private', false],
      ]) {
        await sql`INSERT INTO showcases (id, user_id, name, tagline, description, url, screenshot_url, source_url, libraries, status, placement, is_featured, moderation_note, review_reason)
        VALUES (${id}, ${ownerId}, ${name}, 'A project for publication testing', 'Our dashboard uses TanStack Query for live reports.', ${`https://example.org/${id}`}, ${`${previewUrl}/blog-assets/streaming-structured-output/header.png`}, 'https://github.com/example/project', '{query}', ${status}, ${placement}, ${featured}, 'INTERNAL-NOTE-MUST-NOT-LEAK', 'INTERNAL-REASON-MUST-NOT-LEAK')`
      }

      const redirect = await fetch(`${previewUrl}/community-projects?q=spam`, {
        redirect: 'manual',
      })
      assert.equal(redirect.status, 301)
      assert.equal(
        new URL(redirect.headers.get('location') ?? '', previewUrl).href,
        `${previewUrl}/showcase`,
      )

      const oldPage = await fetch(
        `${previewUrl}/showcase?page=3&q=Review%20test`,
      )
      assert.equal(oldPage.status, 200)
      const firstPage = new URL(oldPage.url)
      assert.equal(firstPage.searchParams.get('q'), 'Review test')
      assert.equal(firstPage.searchParams.has('page'), false)
      assert.match(await oldPage.text(), /Review test Showcase/)

      const galleryUrl = `${previewUrl}/showcase?q=Review%20test&placement=community`
      const gallery = await fetch(galleryUrl)
      assert.equal(gallery.status, 200)
      const html = await gallery.text()
      await page.goto(galleryUrl)
      await page.waitForLoadState('networkidle')
      await page
        .getByRole('heading', { name: 'Review test Showcase', exact: true })
        .waitFor()
      assert.doesNotMatch(
        html,
        /INTERNAL-|Review test (Community|Private|Pending|Legacy|Declined)/,
      )
      assert.equal(
        await page.locator('a[href^="/community-projects"]').count(),
        0,
      )
      assert.ok(!html.includes(ownerId))
      for (const label of [
        'Visit Review test Showcase',
        'View source for Review test Showcase',
      ]) {
        const link = page.getByRole('link', { name: label, exact: true })
        assert.match((await link.getAttribute('rel')) ?? '', /ugc.*nofollow/)
      }
      await page.screenshot({
        path: join(tmpdir(), 'showcase-curated-preview.png'),
        fullPage: true,
      })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.screenshot({
        path: join(tmpdir(), 'showcase-mobile.png'),
        fullPage: true,
      })
      await page.setViewportSize({ width: 1280, height: 900 })

      for (const id of [
        legacyId,
        communityId,
        hiddenId,
        pendingId,
        declinedId,
      ]) {
        assert.ok(!html.includes(id))
        await assertPrivate(id)
      }

      await page.goto(`${previewUrl}/showcase/${curatedId}`)
      await page
        .getByRole('heading', { name: 'Review test Showcase' })
        .waitFor()
      assert.doesNotMatch(
        await page.content(),
        /INTERNAL-|Review test (Community|Private|Pending|Legacy|Declined)/,
      )
      assert.match(
        (await page
          .getByRole('link', { name: 'Visit Site', exact: true })
          .getAttribute('rel')) ?? '',
        /ugc.*nofollow/,
      )

      await signIn(otherId)
      const unrelated = await page.goto(`${previewUrl}/showcase/${communityId}`)
      assert.equal(unrelated?.status(), 404)
      assert.doesNotMatch(
        await page.content(),
        /Review test Community|example\.org/,
      )
      await page.goto(`${previewUrl}/admin/showcases/${communityId}`)
      assert.equal(new URL(page.url()).pathname, '/account')
      assert.doesNotMatch(await page.content(), /INTERNAL-/)

      await signIn(ownerId)
      const preview = await page.goto(`${previewUrl}/showcase/${communityId}`)
      assert.match(preview?.headers()['cache-control'] ?? '', /no-store/)
      await page
        .getByRole('heading', { name: 'Review test Community' })
        .waitFor()
      assert.match(
        (await page.locator('meta[name="robots"]').getAttribute('content')) ??
          '',
        /noindex/,
      )
      assert.match(
        (await page
          .getByRole('link', { name: 'Visit Site', exact: true })
          .getAttribute('rel')) ?? '',
        /nofollow/,
      )
      assert.doesNotMatch(await page.content(), /INTERNAL-|Rate this project/)
      await page.goto(`${previewUrl}/account/submissions`)
      await page
        .getByRole('heading', { name: 'Review test Community' })
        .waitFor()
      assert.equal(await page.getByText('Private', { exact: true }).count(), 4)
      assert.equal(
        await page.getByText('Published', { exact: true }).count(),
        1,
      )
      assert.doesNotMatch(await page.content(), /INTERNAL-/)
      await page.screenshot({
        path: join(tmpdir(), 'showcase-account.png'),
        fullPage: true,
      })
      await page.goto(`${previewUrl}/showcase/submit`)
      await page
        .getByRole('heading', { name: 'Apply for the showcase' })
        .waitFor()
      assert.equal(
        await page
          .getByLabel('How does your company use TanStack?')
          .getAttribute('required'),
        '',
      )
      await page.getByText('Screenshot', { exact: false }).first().waitFor()
      await page.screenshot({
        path: join(tmpdir(), 'showcase-form.png'),
        fullPage: true,
      })

      await signIn(moderatorId)
      await page.goto(
        `${previewUrl}/admin/showcases?decision=private&q=Review%20test`,
        { waitUntil: 'networkidle' },
      )
      await page
        .getByRole('link', { name: 'Review test Legacy', exact: true })
        .waitFor()
      assert.equal(
        await page.getByRole('link', { name: 'Review', exact: true }).count(),
        4,
      )
      assert.equal(
        await page.getByRole('link', { name: 'Review test Showcase' }).count(),
        0,
      )
      await page.screenshot({
        path: join(tmpdir(), 'showcase-queue.png'),
        fullPage: true,
      })
      const status = page.getByLabel('Application status')
      await status.selectOption('published')
      await page.getByRole('link', { name: 'Review test Showcase' }).waitFor()
      assert.equal(
        await page.getByRole('link', { name: 'Review', exact: true }).count(),
        1,
      )
      await status.selectOption('declined')
      await page.getByRole('link', { name: 'Review test Declined' }).waitFor()
      assert.equal(
        await page.getByRole('link', { name: 'Review', exact: true }).count(),
        1,
      )
      await status.selectOption('private')
      await page
        .getByRole('link', { name: 'Review test Community', exact: true })
        .click()
      await review.click()
      assert.equal(await decision.inputValue(), 'private')
      await decision.selectOption('published')
      assert.equal(await verification.inputValue(), '')
      const exception = page.getByRole('checkbox', {
        name: /Major brand exception/,
      })
      assert.equal(await exception.isChecked(), false)
      await exception.check()
      const publish = page.getByRole('button', {
        name: 'Publish to showcase',
        exact: true,
      })
      assert.ok(await publish.isDisabled())
      await verification.fill('Verified the company website and linked source.')
      await page.screenshot({
        path: join(tmpdir(), 'showcase-review-editor.png'),
        fullPage: true,
      })
      await publish.click()
      await review.waitFor()
      const [saved] =
        await sql`SELECT status, placement, is_featured, is_major_brand, review_reason, moderated_by FROM showcases WHERE id = ${communityId}`
      assert.equal(saved.status, 'approved')
      assert.equal(saved.placement, 'showcase')
      assert.equal(saved.is_featured, true)
      assert.equal(saved.is_major_brand, true)
      assert.equal(saved.moderated_by, moderatorId)
      assert.equal(
        saved.review_reason,
        'Verified the company website and linked source.',
      )
      const [audit] =
        await sql`SELECT details FROM audit_logs WHERE target_id = ${communityId} ORDER BY created_at DESC LIMIT 1`
      assert.equal(audit.details.before.placement, 'community')
      assert.equal(audit.details.after.placement, 'showcase')
      assert.equal(audit.details.after.isFeatured, true)
      assert.equal(audit.details.after.isMajorBrand, true)
      const published = await fetch(`${previewUrl}/showcase/${communityId}`)
      assert.equal(published.status, 200)
      const publishedHTML = await published.text()
      assert.match(publishedHTML, /Review test Community/)
      assert.doesNotMatch(
        publishedHTML,
        /Verified the company|INTERNAL-|isMajorBrand/,
      )
      // The newest Query-only project still belongs on the final page.
      await sql`UPDATE showcases SET updated_at = now() WHERE id = ${curatedId}`
      await sql`INSERT INTO showcases (user_id, name, tagline, url, screenshot_url, libraries, status, placement, is_featured, updated_at)
        VALUES (${otherId}, 'Review test Mixed', 'Another project', 'https://example.org/', 'https://example.org/preview.png',
          '{query,table}', 'approved', 'showcase', true, now() - interval '1 day')`
      const expected = ['Community', 'Mixed', 'Showcase']
      for (const [index, name] of expected.entries()) {
        const galleryPage: Response = await fetch(
          `${previewUrl}/showcase?q=Review%20test&pageSize=1&page=${index + 1}`,
        )
        assert.equal(galleryPage.status, 200)
        const result = await galleryPage.text()
        assert.deepEqual(
          expected.filter((title) => result.includes(`Review test ${title}`)),
          [name],
        )
      }
      assert.match(
        await (await fetch(`${previewUrl}/showcase/${curatedId}`)).text(),
        /Review test Community/,
      )

      await review.click()
      await decision.selectOption('private')
      await reason.fill('Recheck the destination.')
      await page.getByRole('button', { name: 'Unpublish' }).click()
      await review.waitFor()
      await assertPrivate(communityId)
      assert.doesNotMatch(
        await (await fetch(`${previewUrl}/showcase/${curatedId}`)).text(),
        /Review test Community/,
      )

      await review.click()
      await decision.selectOption('published')
      await verification.fill('This stale save must be refused.')
      await sql`UPDATE showcases SET url = 'https://example.org/changed', updated_at = now() + interval '1 second' WHERE id = ${communityId}`
      await publish.click()
      await page
        .getByText(
          'This project changed since you opened it. Reload before saving.',
          { exact: true },
        )
        .waitFor()
      const [concurrent] =
        await sql`SELECT url, review_reason, is_featured FROM showcases WHERE id = ${communityId}`
      assert.equal(concurrent.url, 'https://example.org/changed')
      assert.equal(concurrent.review_reason, 'Recheck the destination.')
      assert.equal(concurrent.is_featured, false)
      await assertPrivate(communityId)

      await signIn(ownerId)
      await sql`UPDATE showcases SET is_major_brand = true WHERE id = ${curatedId}`
      await page.goto(`${previewUrl}/showcase/edit/${curatedId}`)
      await page.waitForLoadState('networkidle')
      await page
        .getByLabel('Tagline', { exact: false })
        .fill('Updated project description')
      page.once('dialog', (dialog) => dialog.accept())
      await page.getByRole('button', { name: 'Save Changes' }).click()
      await page.waitForURL('**/account/submissions')
      const [edited] =
        await sql`SELECT status, placement, is_featured, is_major_brand, moderation_note FROM showcases WHERE id = ${curatedId}`
      assert.equal(edited.status, 'pending')
      assert.equal(edited.placement, 'private')
      assert.equal(edited.is_featured, false)
      assert.equal(edited.is_major_brand, false)
      assert.equal(edited.moderation_note, 'INTERNAL-NOTE-MUST-NOT-LEAK')
      await assertPrivate(curatedId)
    } catch (error) {
      console.error(
        await page
          .locator('body')
          .innerText({ timeout: 2000 })
          .then((text) => text.slice(-6000))
          .catch(() => 'Page diagnostics unavailable'),
      )
      throw error
    } finally {
      try {
        await browser.close()
      } finally {
        try {
          await sql`DELETE FROM audit_logs WHERE actor_id IN (${ownerId}, ${moderatorId})`
          await sql`DELETE FROM users WHERE id IN (${ownerId}, ${moderatorId}, ${otherId})`
        } finally {
          await sql.end()
        }
      }
    }
  },
)
