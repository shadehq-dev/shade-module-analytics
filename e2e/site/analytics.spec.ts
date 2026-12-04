import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { PREVIEW_FILE } from '@shadestack/e2e/site-paths'
import { signIn } from '@shadestack/e2e/helpers'

/*
 * The head part on SHADE's built site, with this module installed and on (SHADE's e2e/module-config.ts). Run with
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
  const hit = page.waitForRequest(request => request.url().endsWith('/api/v1/account/analytics/hit'))
  await page.goto('/nieuws')
  // A beacon's body is not visible to the test; what it counted is checked below.
  await hit
  expect(await context.cookies()).toEqual([])

  await signIn(page, admin.email, admin.password, { at: api })
  await expect.poll(async () => {
    const report = await (await page.request.get(`${api}/api/packages/analytics/report?days=7`)).json() as { pages: { path: string }[] }
    return report.pages.map(row => row.path)
  }).toContain('/nieuws')
})

// AN3: the campaign parameters of the address a visitor arrived at go with the page view, nothing else of the query.
test('counts the campaign a visitor arrived with', async ({ page }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  const campaign = `launch-${Date.now()}`
  const hit = page.waitForRequest(request => request.url().endsWith('/api/v1/account/analytics/hit'))
  await page.goto(`/nieuws?utm_source=newsletter&utm_medium=email&utm_campaign=${campaign}&ref=x`)
  await hit

  await signIn(page, admin.email, admin.password, { at: api })
  await expect.poll(async () => {
    const report = await (await page.request.get(`${api}/api/packages/analytics/report?days=7`)).json() as { campaigns: { source: string, medium: string, campaign: string, views: number }[] }
    return report.campaigns.find(row => row.campaign === campaign)
  }).toEqual({ source: 'newsletter', medium: 'email', campaign, views: 1 })
})

// AN4: a page reached by a link from another page of the site counts as a pair, from the view's own referrer.
test('counts the way from one page to the next', async ({ page }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  await signIn(page, admin.email, admin.password, { at: api })
  const before = async () => {
    const report = await (await page.request.get(`${api}/api/packages/analytics/report?days=7`)).json() as { paths: { from: string, to: string, views: number }[] }
    return report.paths.find(row => row.from === '/' && row.to === '/nieuws')?.views ?? 0
  }
  const start = await before()

  await page.goto('/')
  const hit = page.waitForRequest(request => request.url().endsWith('/api/v1/account/analytics/hit'))
  // A navigation the page makes itself, so the next page's referrer is this one.
  await page.evaluate(() => { location.href = '/nieuws' })
  await page.waitForURL(/\/nieuws$/)
  await hit
  await expect.poll(before).toBe(start + 1)
})

// AN5: a page the site doesn't have is counted as not found, by the path asked for; a view says its device class.
test('counts a visit to a page that does not exist, and the device', async ({ page }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  const missing = `/bestaat-niet-${Date.now()}`
  const hit = page.waitForRequest(request => request.url().endsWith('/api/v1/account/analytics/hit'))
  await page.goto(missing)
  await hit

  await signIn(page, admin.email, admin.password, { at: api })
  await expect.poll(async () => {
    const report = await (await page.request.get(`${api}/api/packages/analytics/report?days=7`)).json() as { notFound: { path: string }[], devices: { device: string }[], pages: { path: string }[] }
    return { notFound: report.notFound.some(row => row.path === missing), counted: report.pages.some(row => row.path === missing), desktop: report.devices.some(row => row.device === 'desktop') }
  }).toEqual({ notFound: true, counted: false, desktop: true })
})

// AN2: a click on an element with `data-goal` (the Counted button and link starters, or any element the editor gives
// the attribute) counts that goal on the page, by a beacon, also when the element is inside it.
test('counts a goal when an element with data-goal is clicked', async ({ page }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  const goal = `clicked-${Date.now()}`
  await signIn(page, admin.email, admin.password, { at: api })
  expect((await page.request.post(`${api}/api/packages/analytics/goals`, { data: { name: goal } })).ok()).toBe(true)

  await page.goto('/nieuws')
  await page.evaluate((name) => {
    const counted = document.createElement('span')
    counted.dataset.goal = name
    counted.innerHTML = '<button type="button">Counted</button>'
    document.body.append(counted)
  }, goal)
  const event = page.waitForRequest(request => request.url().endsWith('/api/v1/account/analytics/event'))
  await page.getByRole('button', { name: 'Counted' }).click()
  await event

  await expect.poll(async () => {
    const report = await (await page.request.get(`${api}/api/packages/analytics/report?days=7`)).json() as { goals: { name: string, count: number, pages: { path: string }[] }[] }
    const counted = report.goals.find(row => row.name === goal)
    return counted && { count: counted.count, pages: counted.pages.map(row => row.path) }
  }).toEqual({ count: 1, pages: ['/nieuws'] })
})
