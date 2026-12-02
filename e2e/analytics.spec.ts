import { expect, test } from '@playwright/test'
import { createTeamMember, openSection } from '@shadestack/e2e/helpers'

/*
 * The admin, against SHADE's test instance with this plugin installed as a package (SHADE's e2e/plugin-config.ts).
 * Run with `pnpm test:e2e` after building SHADE. The plugin is switched on like any plugin.
 */
test.beforeEach(async ({ page }) => {
  expect((await page.request.put('/api/plugins/catalog/analytics/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15'

test('counts a page view and shows it', async ({ page }) => {
  // A page view, as the site's head part sends it (from an ordinary browser).
  const path = `/test-${Date.now()}`
  const sent = await page.request.post('/api/v1/account/analytics/hit', {
    headers: { 'content-type': 'text/plain', 'account-agent': BROWSER },
    data: JSON.stringify({ path, referrer: 'https://www.example.org/links' })
  })
  expect(sent.status()).toBe(204)
  // A malformed body is ignored, not an error.
  expect((await page.request.post('/api/v1/account/analytics/hit', { headers: { 'content-type': 'text/plain', 'account-agent': BROWSER }, data: 'not json' })).status()).toBe(204)

  await page.goto('/')
  await (await openSection(page, 'Insights')).getByRole('link', { name: 'Analytics', exact: true }).click()
  await expect(page).toHaveURL(/\/plugins\/analytics\/analytics$/)
  await page.getByRole('combobox', { name: 'Period' }).click()
  await page.getByRole('option', { name: 'Last 90 days' }).click()
  await expect(page.getByTestId('analytics-pages')).toContainText(path)
  await expect(page.getByText('example.org')).toBeVisible()

  // The figures per day are a table too, for a keyboard and a screen reader: today's row holds the view just counted.
  await page.getByText('Show as a table').click()
  const perDay = page.getByRole('table', { name: 'Page views and visitors per day' })
  await expect(perDay.getByRole('columnheader', { name: 'Day' })).toBeVisible()
  await expect(perDay.getByRole('row')).toHaveCount(91)
  await expect(perDay.getByRole('row').last().getByRole('cell').first()).not.toHaveText('0')
})

/*
 * Campaigns (AN3): a page view that arrived with utm parameters, on the Campaigns card.
 */
test('shows the campaigns page views arrived with', async ({ page }) => {
  const campaign = `launch-${Date.now()}`
  const sent = await page.request.post('/api/v1/account/analytics/hit', {
    headers: { 'content-type': 'text/plain', 'account-agent': BROWSER },
    data: JSON.stringify({ path: '/', utm: { source: 'Show-HN', medium: 'social', campaign } })
  })
  expect(sent.status()).toBe(204)

  await page.goto('/plugins/analytics/analytics')
  const row = page.getByTestId('analytics-campaigns').getByRole('listitem').filter({ hasText: campaign })
  await expect(row).toContainText('show-hn / social')
  await expect(row.locator('[data-slot="value"]')).toHaveText('1')
})

/*
 * Page paths (AN4): a view reached from another page of the same site, on the From page to page card. Counted for a
 * registered site, whose address the test chooses.
 */
test('shows from which page of a site visitors went to which', async ({ page }) => {
  const stamp = Date.now()
  const origin = `https://docs-${stamp}.example.test`
  const site = await (await page.request.post('/api/plugins/analytics/sites', { data: { name: `Docs ${stamp}`, address: origin } })).json() as { id: string, key: string }
  const sent = await page.request.post('/api/v1/account/analytics/hit', {
    headers: { 'content-type': 'text/plain', 'account-agent': BROWSER, 'origin': origin },
    data: JSON.stringify({ path: '/contact', referrer: `${origin}/compare/wordpress`, site: site.key })
  })
  expect(sent.status()).toBe(204)

  await page.goto('/plugins/analytics/analytics')
  await page.getByRole('combobox', { name: 'Site' }).click()
  await page.getByRole('option', { name: `Docs ${stamp}` }).click()
  const row = page.getByTestId('analytics-paths').getByRole('row').filter({ hasText: '/compare/wordpress' })
  await expect(row.getByRole('cell')).toHaveText(['/compare/wordpress', '/contact', '1'])
  expect((await page.request.delete(`/api/plugins/analytics/sites/${site.id}`)).ok()).toBe(true)
})

/*
 * Devices, languages and countries (AN5): what a view says about itself, on their cards; the country data's credit.
 */
test('shows page views by device and language, and credits the country data', async ({ page }) => {
  const sent = await page.request.post('/api/v1/account/analytics/hit', {
    headers: { 'content-type': 'text/plain', 'account-agent': BROWSER, 'accept-language': 'de-DE,de;q=0.9' },
    data: JSON.stringify({ path: '/', device: 'tablet', language: 'en-GB' })
  })
  expect(sent.status()).toBe(204)

  await page.goto('/plugins/analytics/analytics')
  await expect(page.getByTestId('analytics-devices').getByRole('listitem').filter({ hasText: 'Tablet' })).toBeVisible()
  // Only the primary codes are kept: en-GB counts as English.
  await expect(page.getByTestId('analytics-languages').getByRole('row').filter({ hasText: 'English' }).filter({ hasText: 'German' })).toBeVisible()
  await expect(page.getByTestId('analytics-country-credit').getByRole('link', { name: 'IP Geolocation by DB-IP' })).toHaveAttribute('href', 'https://db-ip.com')
})

/*
 * The AI's tools (AN6): an AI account's MCP token lists the three read-only tools and reads the summary.
 */
test('gives an AI client its read-only tools over MCP', async ({ page }) => {
  const stamp = Date.now()
  const ai = await createTeamMember(page.request, { email: `stats-${stamp}@shade.test`, name: 'Statistiekbot', role: 'ai' })
  const { raw } = await (await page.request.post('/api/tokens', { data: { name: `Stats ${stamp}`, kind: 'mcp', teamMemberId: ai.id } })).json() as { raw: string }
  const mcp = (id: number, method: string, params: Record<string, unknown>) => page.request.post('/api/mcp', {
    headers: { authorization: `Bearer ${raw}`, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id, method, params }
  })

  const listed = await (await mcp(1, 'tools/list', {})).text()
  for (const name of ['analytics_summary', 'analytics_goals', 'analytics_paths']) expect(listed).toContain(`"name":"${name}"`)
  expect(listed).toMatch(/"name":"analytics_summary"[^]*?"readOnlyHint":true/)

  const called = await mcp(2, 'tools/call', { name: 'analytics_summary', arguments: { days: 7 } })
  expect(called.ok()).toBe(true)
  const text = await called.text()
  expect(text).not.toContain('"isError":true')
  expect(text).toContain('totals')
})

/*
 * Other sites (decision 0017): registered on the analytics screen, counted from their own address only.
 */
test('counts the page views of another registered site', async ({ page }) => {
  const stamp = Date.now()
  const origin = `https://shop-${stamp}.example.test`
  await page.goto('/plugins/analytics/analytics')
  const card = page.getByTestId('analytics-sites')
  await card.getByRole('button', { name: 'Add a site' }).click()
  await card.getByLabel('Name').fill(`Shop ${stamp}`)
  await card.getByLabel('Address').fill(`${origin}/`)
  await card.getByRole('button', { name: 'Add', exact: true }).click()
  const snippet = card.locator('code', { hasText: 'data-site="site_' })
  await expect(snippet).toContainText('/api/v1/account/analytics/script.js')
  const key = /data-site="([^"]+)"/.exec(await snippet.textContent() ?? '')![1]!

  // The script it includes, loadable from that site.
  const script = await page.request.get('/api/v1/account/analytics/script.js')
  expect(script.headers()['cross-origin-resource-policy']).toBe('cross-origin')
  // Its declared cache: an hour (decision 0013 point 18).
  expect(script.headers()['cache-control']).toBe('public, max-age=3600')
  // It sends page views, and goals of clicked `data-goal` elements (AN2), to this instance's analytics routes.
  expect(await script.text()).toContain("'/api/v1/account/analytics/' + route")
  expect(await script.text()).toContain("beacon('hit'")

  const send = (from: string) => page.request.post('/api/v1/account/analytics/hit', {
    data: JSON.stringify({ path: '/products', site: key }),
    headers: { 'content-type': 'text/plain', 'origin': from, 'account-agent': 'Mozilla/5.0 (Windows NT 10.0; rv:131.0) Gecko/20100101 Firefox/131.0' }
  })
  expect((await send(origin)).status()).toBe(204)
  expect((await send('https://elsewhere.example.test')).status()).toBe(204)

  await page.reload()
  await page.getByRole('combobox', { name: 'Site' }).click()
  await page.getByRole('option', { name: `Shop ${stamp}` }).click()
  await expect(page.getByTestId('analytics-views').locator('[data-slot="value"]')).toHaveText('1')
  await expect(page.getByTestId('analytics-pages')).toContainText('/products')
})

/*
 * Goals (AN1): defined on the Goals card, sent by the site, refused when not defined.
 */
test('counts a goal the admin defined, and refuses one it did not', async ({ page }) => {
  const goal = `goal-${Date.now()}`
  const send = (name: string) => page.request.post('/api/v1/account/analytics/event', {
    headers: { 'content-type': 'text/plain', 'account-agent': BROWSER },
    data: JSON.stringify({ goal: name, path: '/contact' })
  })
  expect((await send(goal)).status()).toBe(404)

  await page.goto('/plugins/analytics/analytics')
  const card = page.getByTestId('analytics-goals')
  await card.getByRole('button', { name: 'Add a goal' }).click()
  await card.getByLabel('Name').fill(goal)
  await card.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(card.getByTestId(`analytics-goal-${goal}`)).toHaveText('0')

  expect((await send(goal)).status()).toBe(204)
  expect((await send(goal)).status()).toBe(204)
  await page.reload()
  await expect(card.getByTestId(`analytics-goal-${goal}`)).toHaveText('2')
  const row = card.locator('li', { hasText: goal })
  await row.getByText('Pages and days').click()
  await expect(row.getByRole('table', { name: `Pages where ${goal} was reached` })).toContainText('/contact')
  await expect(row.getByRole('table', { name: `Days on which ${goal} was reached` }).getByRole('row')).toHaveCount(2)

  // Stopping it deletes its counts; the site's calls are refused again.
  await row.getByRole('button', { name: `Stop counting ${goal}` }).click()
  await page.getByRole('button', { name: 'Stop and delete' }).click()
  await expect(card.getByTestId(`analytics-goal-${goal}`)).toHaveCount(0)
  expect((await send(goal)).status()).toBe(404)
})

test('lists its retention periods with SHADE’s, the visitors’ fixed at one day', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByRole('spinbutton', { name: 'Analytics: recognising a visitor' })).toBeDisabled()
  await expect(page.getByRole('spinbutton', { name: 'Analytics: page views and what is counted with them per day' })).toHaveValue('730')
})

test('counts nothing while switched off, and its screen goes', async ({ page }) => {
  // Switching off keeps the counts, so the name is confirmed (as on the Plugins screen).
  expect((await page.request.post('/api/plugins/catalog/analytics/turn-off')).ok()).toBe(true)
  await expect(async () => {
    const sent = await page.request.post('/api/v1/account/analytics/hit', { headers: { 'content-type': 'text/plain', 'account-agent': BROWSER }, data: JSON.stringify({ path: '/' }) })
    expect(sent.status()).toBe(404)
  }).toPass({ timeout: 20_000 })
  expect((await page.request.get('/api/plugins/analytics/report')).status()).toBe(404)
  await page.goto('/')
  // Nothing else is in Insights here, so its row goes with the plugin.
  await expect(page.getByTestId('work-nav').getByRole('button', { name: 'Insights', exact: true })).toHaveCount(0)
})

test('says so when the other sites cannot be loaded, with a retry', async ({ page }) => {
  let failing = true
  await page.route('**/api/plugins/analytics/sites', route => (failing && route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Something went wrong' } } }) : route.fallback()))
  await page.goto('/plugins/analytics/analytics')
  const card = page.getByTestId('analytics-sites')
  await expect(card.getByRole('alert')).toContainText('This could not be loaded.')
  // No "add a site" while the list is unknown.
  await expect(card.getByRole('button', { name: 'Add a site' })).toHaveCount(0)
  failing = false
  await card.getByRole('button', { name: 'Try again' }).click()
  await expect(card.getByRole('alert')).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Add a site' })).toBeVisible()
})

test('says so when the browser refuses to copy a script tag', async ({ page }) => {
  const stamp = Date.now()
  expect((await page.request.post('/api/plugins/analytics/sites', { data: { name: `Refused ${stamp}`, address: `https://refused-${stamp}.example.test/` } })).ok()).toBe(true)
  // A browser without the clipboard permission (or on an http address) refuses.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')) } })
  })
  await page.goto('/plugins/analytics/analytics')
  const card = page.getByTestId('analytics-sites')
  await card.locator('li', { hasText: `Refused ${stamp}` }).getByRole('button', { name: 'Copy' }).click()
  await expect(page.getByText('Could not copy: select the script tag and copy it yourself.').first()).toBeVisible()
})
