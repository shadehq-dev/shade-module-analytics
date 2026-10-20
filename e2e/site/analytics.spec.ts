import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { PREVIEW_FILE } from '@shadestack/e2e/site-paths'

/*
 * The head part on SHADE's built site, with this plugin installed and on (SHADE's e2e/plugin-config.ts). Run with
 * `pnpm test:site` after building SHADE.
 */

// Headless Chrome says so in its user agent, and bots are not counted: browse as an ordinary browser.
test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' })

// SHADE's site tests switch a consent banner on; this visitor has chosen already.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('shade-consent', JSON.stringify({ asked: ['test-consent.embed'], granted: [], at: new Date().toISOString() })))
})

test('counts a page view without cookies', async ({ page, context }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  const hit = page.waitForRequest(request => request.url().endsWith('/api/v1/visitor/analytics/hit'))
  await page.goto('/nieuws')
  // A beacon's body is not visible to the test; what it counted is checked below.
  await hit
  expect(await context.cookies()).toEqual([])

  await page.goto(`${api}/login`)
  await page.getByLabel('Email').fill(admin.email)
  await page.getByLabel('Password').fill(admin.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  await expect.poll(async () => {
    const report = await (await page.request.get(`${api}/api/plugins/analytics/report?days=7`)).json() as { pages: { path: string }[] }
    return report.pages.map(row => row.path)
  }).toContain('/nieuws')
})
