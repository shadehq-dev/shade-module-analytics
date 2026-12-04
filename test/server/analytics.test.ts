import { fileURLToPath } from 'node:url'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runQueuedJobs, tables, testInstance, updateModuleSettings, type TestInstance } from '@shadestack/module-sdk/testing'
import analytics from '../../module.ts'
import { analyticsBreakdowns, analyticsCampaigns, analyticsDaily, analyticsGoals, analyticsGoalsDaily, analyticsPaths, analyticsReferrers, analyticsSeen, analyticsSites } from '../../server/analytics.sql.ts'
import { campaignOf, createAnalyticsGoal, createAnalyticsSite, deleteAnalyticsGoal, deleteAnalyticsSite, getAnalytics, listAnalyticsSites, MAX_BREAKDOWN_VALUES_PER_DAY, MAX_CAMPAIGNS_PER_DAY, MAX_GOAL_PAGES_PER_DAY, MAX_GOALS, MAX_PAGE_PAIRS_PER_DAY, MAX_PATHS_PER_DAY, MAX_REFERRERS_PER_DAY, OTHER, recordEvent, recordHit } from '../../server/analytics.ts'
import { routes } from '../../server/routes.ts'
import { holdLock, outcomeOf, stubIpCountries, untilWaiting } from '@shadestack/module-sdk/testing'
import { COUNTRY_DATA } from '../testing/fixtures/countries.ts'

// The test country data instead of the shipped month's (203.0.113.0/24, the tests' addresses, is NL there).

const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; rv:131.0) Gecko/20100101 Firefox/131.0'
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1'

describe('analytics', () => {
  let test: TestInstance

  beforeAll(async () => {
    stubIpCountries(COUNTRY_DATA)
    // Its tables come from its own migrations, as when an instance loads it.
    test = await testInstance([analytics], { moduleDirs: { analytics: fileURLToPath(new URL('../..', import.meta.url)) } })
  })
  afterAll(() => {
    stubIpCountries(null)
    return test.close()
  })
  beforeEach(async () => {
    await test.owner.delete(analyticsDaily)
    await test.owner.delete(analyticsSeen)
    await test.owner.delete(analyticsReferrers)
    await test.owner.delete(analyticsCampaigns)
    await test.owner.delete(analyticsPaths)
    await test.owner.delete(analyticsBreakdowns)
    await test.owner.delete(analyticsGoalsDaily)
    await test.owner.delete(analyticsGoals)
    await test.owner.delete(tables.publicPaths)
    await test.owner.delete(analyticsSites)
  })

  const ctx = (role: 'admin' | 'editor' | 'ai' | null = 'admin') => test.ctx(role)

  it('asks for consent only once the owner switches askConsent on (analytics:0001 point 13)', async () => {
    const askWhen = analytics.consent!.askWhen!
    expect(await askWhen(ctx())).toBe(false)
    await updateModuleSettings(ctx(), 'analytics', { values: { askConsent: true } })
    expect(await askWhen(ctx())).toBe(true)
    await updateModuleSettings(ctx(), 'analytics', { values: { askConsent: false } })
    expect(await askWhen(ctx())).toBe(false)
  })

  it('rebuilds the site when askConsent changes, since its pages carry the banner as built', async () => {
    // What earlier saves left for the worker goes first.
    await runQueuedJobs(test.ctx('admin'))
    const reasons: string[] = []
    const watched = test.ctx('admin', { extra: { rebuild: { request: (reason: string) => { reasons.push(reason) }, flush: async () => {} } } })
    // It hears the save in `on` on the worker, as the module itself (SHADE decision 0014).
    await updateModuleSettings(watched, 'analytics', { values: { askConsent: true } })
    await runQueuedJobs(watched)
    await updateModuleSettings(watched, 'analytics', { values: { askConsent: false } })
    await runQueuedJobs(watched)
    expect(reasons).toEqual(['analytics: Asking for consent changed', 'analytics: Asking for consent changed'])
  })

  const day1 = new Date('2026-10-12T10:00:00Z')
  const day2 = new Date('2026-10-13T10:00:00Z')
  const hit = (path: string, ip: string, userAgent: string, when: Date, referrer?: string) =>
    recordHit(ctx(null), { path, ...(referrer ? { referrer } : {}) }, { ip, userAgent }, when)

  it('counts views, and visitors once a day, without keeping who they are', async () => {
    await hit('/', '203.0.113.1', FIREFOX, day1, 'https://www.google.com/search?q=voorbeeld')
    await hit('/over-ons?utm=x#team', '203.0.113.1', FIREFOX, day1)
    await hit('/', '203.0.113.1', FIREFOX, day1)
    await hit('/', '198.51.100.7', SAFARI, day1, 'https://example.org/over-ons')
    // The next day the same person is a new visitor (not recognised across days).
    await hit('/', '203.0.113.1', FIREFOX, day2)

    const report = await getAnalytics(ctx('editor'), { days: 7 }, day2)
    expect(report.totals).toEqual({ views: 5, visitors: 3 })
    expect(report.daily.slice(-2)).toEqual([{ day: '2026-10-12', views: 4, visitors: 2 }, { day: '2026-10-13', views: 1, visitors: 1 }])
    expect(report.daily).toHaveLength(7)
    expect(report.pages).toEqual([{ path: '/', views: 4, visitors: 3 }, { path: '/over-ons', views: 1, visitors: 1 }])
    // Links from the site itself are not referrers.
    expect(report.referrers).toEqual([{ host: 'google.com', views: 1 }])

    // A hit deletes nothing of yesterday's (no delete across every site on each hit): the hourly purge does.
    expect(new Set((await test.owner.select().from(analyticsSeen)).map(row => row.day))).toEqual(new Set(['2026-10-12', '2026-10-13']))
    expect(await analytics.retention!.find(rule => rule.key === 'visitors')!.purge!(test.ctx().db, day2, day2)).toBeGreaterThan(0)
    const seen = await test.owner.select().from(analyticsSeen)
    expect(seen.every(row => row.day === '2026-10-13')).toBe(true)
    expect(JSON.stringify(seen)).not.toContain('203.0.113.1')
  })

  it('ignores bots and the site’s own tools', async () => {
    await hit('/', '203.0.113.2', 'Mozilla/5.0 (compatible; Googlebot/2.1)', day1)
    await hit('/preview', '203.0.113.3', FIREFOX, day1)
    await hit('/account', '203.0.113.3', FIREFOX, day1)
    await hit('not-a-path', '203.0.113.3', FIREFOX, day1)
    expect((await getAnalytics(ctx(), { days: 7 }, day1)).totals).toEqual({ views: 0, visitors: 0 })
    await expect(getAnalytics(ctx(), { days: 12 })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('counts only addresses the site has, once it knows them', async () => {
    await test.owner.insert(tables.publicPaths).values([{ key: 'home:nl', path: '/' }, { key: 'about:nl', path: '/over-ons' }])
    await hit('/over-ons/', '203.0.113.1', FIREFOX, day1)
    await hit('/made-up-by-a-script', '203.0.113.1', FIREFOX, day1)
    const report = await getAnalytics(ctx(), { days: 7 }, day1)
    expect(report.totals).toEqual({ views: 1, visitors: 1 })
    expect(report.pages.map(page => page.path)).toEqual(['/over-ons'])
  })

  it('counts another site registered with a key, only from its own address (decision 0017)', async () => {
    await expect(createAnalyticsSite(ctx('editor'), { name: 'Shop', address: 'https://shop.example.org/' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const shop = await createAnalyticsSite(ctx(), { name: 'Shop', address: 'https://shop.example.org/products?x=1' })
    expect(shop).toMatchObject({ name: 'Shop', origin: 'https://shop.example.org', lastHitAt: null })
    expect(shop.snippet).toBe(`<script defer src="https://admin.example.org/api/v1/account/analytics/script.js" data-site="${shop.key}"></script>`)
    await expect(createAnalyticsSite(ctx(), { name: 'Again', address: 'https://shop.example.org' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await listAnalyticsSites(ctx('editor'))).map(site => site.name)).toEqual(['Shop'])

    // From its own origin only, any path.
    const send = (origin: string | null, path = '/products/lamp', key = shop.key) =>
      recordHit(ctx(null), { path, site: key, referrer: 'https://www.google.com/' }, { ip: '203.0.113.1', userAgent: FIREFOX, origin }, day1)
    await send('https://shop.example.org')
    await send('https://shop.example.org', '/cart')
    await send('https://evil.example')
    await send(null)
    await send('https://shop.example.org', '/x', 'site_unknown')

    const report = await getAnalytics(ctx('editor'), { days: 7, site: shop.id }, day1)
    expect(report).toMatchObject({ site: { id: shop.id, name: 'Shop' }, totals: { views: 2, visitors: 1 }, referrers: [{ host: 'google.com', views: 2 }] })
    expect(report.pages.map(page => page.path).sort()).toEqual(['/cart', '/products/lamp'])
    // SHADE's own site has none of it.
    expect((await getAnalytics(ctx('editor'), { days: 7 }, day1)).totals.views).toBe(0)
    expect((await listAnalyticsSites(ctx()))[0]!.lastHitAt).toBe(day1.toISOString())

    await deleteAnalyticsSite(ctx(), shop.id)
    await expect(getAnalytics(ctx(), { days: 7, site: shop.id }, day1)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await test.owner.select().from(analyticsDaily)).toEqual([])
  })

  it('leaves no counts for a site deleted while a hit for it is counted (N2)', async () => {
    const shop = await createAnalyticsSite(ctx(), { name: 'Shop', address: 'https://shop.example.org' })
    // The delete has removed the site and its counts, and stops before it commits (at its audit entry) while a hit comes in.
    const release = await holdLock(test.owner, sql`lock table audit_log in exclusive mode`)
    const deleting = deleteAnalyticsSite(ctx(), shop.id)
    await untilWaiting(test.owner, 1, deleting)
    const counting = recordHit(ctx(null), { path: '/cart', site: shop.key, referrer: 'https://shop.example.org/products', utm: { source: 'newsletter' }, device: 'phone' }, { ip: '203.0.113.1', userAgent: FIREFOX, origin: 'https://shop.example.org' }, day1)
    await untilWaiting(test.owner, 2, counting)
    await release()
    expect(await Promise.all([outcomeOf(deleting), outcomeOf(counting)])).toEqual(['ok', 'ok'])
    for (const table of [analyticsDaily, analyticsSeen, analyticsReferrers, analyticsCampaigns, analyticsPaths, analyticsBreakdowns]) expect(await test.owner.select().from(table).where(eq(table.site, shop.id))).toEqual([])
  })

  it('keeps the distinct paths and referrers of a day bounded, folding the rest into one row', async () => {
    const shop = await createAnalyticsSite(ctx(), { name: 'Shop', address: 'https://shop.example.org' })
    // The day is full already: a new path and a new referrer host go to `(other)`, known ones still count as themselves.
    await test.owner.insert(analyticsDaily).values(Array.from({ length: MAX_PATHS_PER_DAY }, (_, index) => ({ site: shop.id, day: '2026-10-12', path: `/p${index}`, views: 1, visitors: 1 })))
    await test.owner.insert(analyticsReferrers).values(Array.from({ length: MAX_REFERRERS_PER_DAY }, (_, index) => ({ site: shop.id, day: '2026-10-12', host: `h${index}.example`, views: 1 })))
    const send = (path: string, referrer: string, when = day1) =>
      recordHit(ctx(null), { path, site: shop.key, referrer }, { ip: '203.0.113.1', userAgent: FIREFOX, origin: 'https://shop.example.org' }, when)
    await send('/forged-1', 'https://spam-1.example/')
    await send('/forged-2', 'https://spam-2.example/')
    await send('/p0', 'https://h0.example/')

    const paths = await test.owner.select().from(analyticsDaily).where(eq(analyticsDaily.site, shop.id))
    expect(paths).toHaveLength(MAX_PATHS_PER_DAY + 2) // the cap, the totals row and the (other) row
    expect(paths.find(row => row.path === OTHER)).toMatchObject({ views: 2, visitors: 1 })
    expect(paths.find(row => row.path === '/p0')).toMatchObject({ views: 2 })
    expect(paths.find(row => row.path === '/forged-1')).toBeUndefined()
    const referrers = await test.owner.select().from(analyticsReferrers).where(eq(analyticsReferrers.site, shop.id))
    expect(referrers).toHaveLength(MAX_REFERRERS_PER_DAY + 1)
    expect(referrers.find(row => row.host === OTHER)).toMatchObject({ views: 2 })
    // Totals still add up: the whole site's row counts every hit.
    expect(paths.find(row => row.path === '')).toMatchObject({ views: 3, visitors: 1 })
    // Another day starts empty.
    await send('/forged-3', 'https://spam-3.example/', day2)
    const next = await test.owner.select().from(analyticsDaily).where(and(eq(analyticsDaily.site, shop.id), eq(analyticsDaily.day, '2026-10-13')))
    expect(next.map(row => row.path).sort()).toEqual(['', '/forged-3'])
  })

  describe('campaigns (AN3)', () => {
    const landing = (utm: Record<string, string> | undefined, when = day1, site?: { key: string, origin: string }) =>
      recordHit(ctx(null), { path: '/', ...(utm ? { utm } : {}), ...(site ? { site: site.key } : {}) }, { ip: '203.0.113.1', userAgent: FIREFOX, origin: site?.origin ?? null }, when)

    it('reads a view’s parameters: trimmed, in lower case, cut, and without anything that looks like an email address', () => {
      expect(campaignOf(undefined)).toBeNull()
      expect(campaignOf({ source: '  ', medium: '' })).toBeNull()
      expect(campaignOf({ source: ' Show-HN ', campaign: 'Launch' })).toEqual({ source: 'show-hn', medium: '', campaign: 'launch' })
      expect(campaignOf({ source: 'newsletter', campaign: 'jan@example.org' })).toEqual({ source: 'newsletter', medium: '', campaign: '' })
      expect(campaignOf({ campaign: 'x'.repeat(300) })!.campaign).toHaveLength(100)
    })

    it('count the views that arrive with them per day, apart from the page views’ visitors', async () => {
      await landing({ source: 'news.ycombinator.com', medium: 'social', campaign: 'launch' })
      await landing({ source: 'News.ycombinator.com', medium: 'social', campaign: 'launch' })
      await landing({ source: 'reddit', campaign: 'launch' })
      await landing(undefined)
      await landing({ source: 'reddit', campaign: 'launch' }, day2)
      const report = await getAnalytics(ctx('editor'), { days: 7 }, day2)
      expect(report.campaigns).toEqual([
        { source: 'news.ycombinator.com', medium: 'social', campaign: 'launch', views: 2 },
        { source: 'reddit', medium: '', campaign: 'launch', views: 2 }
      ])
      expect(report.totals.views).toBe(5)
      // Only the count: no hash, no address, no browser.
      expect(Object.keys((await test.owner.select().from(analyticsCampaigns))[0]!).sort()).toEqual(['campaign', 'day', 'medium', 'site', 'source', 'views'])
    })

    it('count nothing for a view that doesn’t count (a bot, a path the site lacks)', async () => {
      await recordHit(ctx(null), { path: '/', utm: { source: 'x' } }, { ip: '203.0.113.2', userAgent: 'Googlebot/2.1' }, day1)
      await recordHit(ctx(null), { path: '/preview', utm: { source: 'x' } }, { ip: '203.0.113.2', userAgent: FIREFOX }, day1)
      expect(await test.owner.select().from(analyticsCampaigns)).toEqual([])
    })

    it('are kept per site, and go with a deleted site', async () => {
      const shop = await createAnalyticsSite(ctx(), { name: 'Shop', address: 'https://shop.example.org' })
      await landing({ source: 'newsletter' }, day1, shop)
      expect((await getAnalytics(ctx(), { days: 7, site: shop.id }, day1)).campaigns).toEqual([{ source: 'newsletter', medium: '', campaign: '', views: 1 }])
      expect((await getAnalytics(ctx(), { days: 7 }, day1)).campaigns).toEqual([])
      await deleteAnalyticsSite(ctx(), shop.id)
      expect(await test.owner.select().from(analyticsCampaigns)).toEqual([])
    })

    it('keep a day’s campaigns bounded, folding new ones into (other)', async () => {
      await test.owner.insert(analyticsCampaigns).values(Array.from({ length: MAX_CAMPAIGNS_PER_DAY }, (_, index) => ({ day: '2026-10-12', source: `s${index}`, medium: '', campaign: '', views: 1 })))
      await landing({ source: 'forged-1' })
      await landing({ source: 'forged-2', campaign: 'x' })
      await landing({ source: 's0' })
      const rows = await test.owner.select().from(analyticsCampaigns)
      expect(rows).toHaveLength(MAX_CAMPAIGNS_PER_DAY + 1)
      expect(rows.find(row => row.source === OTHER)).toMatchObject({ medium: '', campaign: '', views: 2 })
      expect(rows.find(row => row.source === 's0')).toMatchObject({ views: 2 })
    })
  })

  describe('page paths (AN4)', () => {
    const from = (path: string, referrer: string | undefined, site?: { key: string, origin: string }) =>
      recordHit(ctx(null), { path, ...(referrer ? { referrer } : {}), ...(site ? { site: site.key } : {}) }, { ip: '203.0.113.1', userAgent: FIREFOX, origin: site?.origin ?? null }, day1)

    it('count a page reached from another page of the site, by the view’s own referrer, apart from visitors', async () => {
      await from('/contact', 'https://example.org/vergelijking/wordpress/?tab=2#prijs')
      await from('/contact/', 'https://example.org/vergelijking/wordpress')
      await from('/developers', 'https://example.org/')
      // Not a pair: from another site (a referrer), without a referrer, a reload of the same page.
      await from('/contact', 'https://news.ycombinator.com/item?id=1')
      await from('/contact', undefined)
      await from('/contact', 'https://example.org/contact?x=1')
      const report = await getAnalytics(ctx('editor'), { days: 7 }, day1)
      expect(report.paths).toEqual([
        { from: '/vergelijking/wordpress', to: '/contact', views: 2 },
        { from: '/', to: '/developers', views: 1 }
      ])
      expect(report.totals.views).toBe(6)
      // Only the count: no hash, no address, no browser.
      expect(Object.keys((await test.owner.select().from(analyticsPaths))[0]!).sort()).toEqual(['day', 'from', 'site', 'to', 'views'])
    })

    it('count only from pages that count themselves: not the site’s tools, nor addresses it lacks once it knows them', async () => {
      await test.owner.insert(tables.publicPaths).values([{ key: 'home:nl', path: '/' }, { key: 'contact:nl', path: '/contact' }])
      await from('/contact', 'https://example.org/account/sign-in')
      await from('/contact', 'https://example.org/made-up')
      await from('/contact', 'https://example.org/')
      expect((await getAnalytics(ctx(), { days: 7 }, day1)).paths).toEqual([{ from: '/', to: '/contact', views: 1 }])
    })

    it('are kept per site, from its own host only, and go with a deleted site', async () => {
      const shop = await createAnalyticsSite(ctx(), { name: 'Shop', address: 'https://shop.example.org' })
      await from('/cart', 'https://shop.example.org/products/lamp', shop)
      await from('/cart', 'https://example.org/products/lamp', shop)
      expect((await getAnalytics(ctx(), { days: 7, site: shop.id }, day1)).paths).toEqual([{ from: '/products/lamp', to: '/cart', views: 1 }])
      expect((await getAnalytics(ctx(), { days: 7 }, day1)).paths).toEqual([])
      await deleteAnalyticsSite(ctx(), shop.id)
      expect(await test.owner.select().from(analyticsPaths)).toEqual([])
    })

    it('keep a day’s pairs bounded, folding new ones into (other) to (other)', async () => {
      await test.owner.insert(analyticsPaths).values(Array.from({ length: MAX_PAGE_PAIRS_PER_DAY }, (_, index) => ({ day: '2026-10-12', from: `/p${index}`, to: '/', views: 1 })))
      await from('/forged-1', 'https://example.org/forged-0')
      await from('/forged-2', 'https://example.org/forged-0')
      await from('/', 'https://example.org/p0')
      const rows = await test.owner.select().from(analyticsPaths)
      expect(rows).toHaveLength(MAX_PAGE_PAIRS_PER_DAY + 1)
      expect(rows.find(row => row.from === OTHER)).toMatchObject({ to: OTHER, views: 2 })
      expect(rows.find(row => row.from === '/p0')).toMatchObject({ views: 2 })
    })
  })

  describe('devices, countries, languages and not-found pages (AN5)', () => {
    const view = (path: string, extra: { device?: 'phone' | 'tablet' | 'desktop', language?: string } = {}, client: { ip?: string, acceptLanguage?: string } = {}) =>
      recordHit(ctx(null), { path, ...extra }, { ip: client.ip ?? '203.0.113.1', userAgent: FIREFOX, acceptLanguage: client.acceptLanguage ?? null }, day1)

    it('count each view by its device class, country and languages, apart from each other and from visitors', async () => {
      await view('/', { device: 'phone', language: 'en-GB' }, { acceptLanguage: 'de-DE,de;q=0.9' })
      await view('/', { device: 'phone', language: 'en' }, { acceptLanguage: 'de' })
      await view('/', { device: 'desktop', language: 'nl' }, { ip: '2001:200:1::1', acceptLanguage: 'nl-NL' })
      // An address the data doesn't know, and nothing about the device or languages.
      await view('/', {}, { ip: '198.51.100.7' })
      const report = await getAnalytics(ctx('editor'), { days: 7 }, day1)
      expect(report.devices).toEqual([{ device: 'phone', views: 2 }, { device: 'desktop', views: 1 }])
      expect(report.countries).toEqual([{ country: 'NL', views: 2 }, { country: 'JP', views: 1 }])
      expect(report.countryData).toBe('2026-11')
      expect(report.languages).toEqual([{ page: 'en', preferred: 'de', views: 2 }, { page: 'nl', preferred: 'nl', views: 1 }])
      expect(report.totals.views).toBe(4)
      // Only the class and the codes are kept: no address, no hash, no browser.
      const stored = JSON.stringify(await test.owner.select().from(analyticsBreakdowns))
      expect(stored).not.toMatch(/203\.0\.113|2001:200|Firefox/)
      expect(Object.keys((await test.owner.select().from(analyticsBreakdowns))[0]!).sort()).toEqual(['day', 'kind', 'site', 'value', 'views'])
    })

    it('count a view of a path the site doesn’t have as a not-found page, not as a page view, once it knows its paths', async () => {
      await view('/oude-blog')
      expect((await getAnalytics(ctx(), { days: 7 }, day1)).notFound).toEqual([])
      await test.owner.delete(analyticsDaily)
      await test.owner.insert(tables.publicPaths).values([{ key: 'home:nl', path: '/' }])
      await view('/oude-blog/', { device: 'phone' })
      await view('/oude-blog?ref=x')
      await view('/account/sign-in')
      await view('/')
      const report = await getAnalytics(ctx(), { days: 7 }, day1)
      expect(report.notFound).toEqual([{ path: '/oude-blog', views: 2 }])
      expect(report.totals.views).toBe(1)
      expect(report.pages.map(page => page.path)).toEqual(['/'])
      // Nothing else of the not-found view is counted.
      expect(report.devices).toEqual([])
      // Nor a goal on it.
      await createAnalyticsGoal(ctx(), { name: 'get-started' })
      await recordEvent(ctx(null), { goal: 'get-started', path: '/oude-blog' }, { userAgent: FIREFOX }, day1)
      expect((await getAnalytics(ctx(), { days: 7 }, day1)).goals[0]!.count).toBe(0)
    })

    it('are kept per site, and go with a deleted site', async () => {
      const shop = await createAnalyticsSite(ctx(), { name: 'Shop', address: 'https://shop.example.org' })
      await recordHit(ctx(null), { path: '/cart', site: shop.key, device: 'tablet' }, { ip: '203.0.113.1', userAgent: FIREFOX, origin: shop.origin }, day1)
      expect((await getAnalytics(ctx(), { days: 7, site: shop.id }, day1)).devices).toEqual([{ device: 'tablet', views: 1 }])
      expect((await getAnalytics(ctx(), { days: 7 }, day1)).devices).toEqual([])
      await deleteAnalyticsSite(ctx(), shop.id)
      expect(await test.owner.select().from(analyticsBreakdowns)).toEqual([])
    })

    it('keep a day’s not-found paths and language pairs bounded, folding new ones into (other)', async () => {
      await test.owner.insert(tables.publicPaths).values([{ key: 'home:nl', path: '/' }])
      await test.owner.insert(analyticsBreakdowns).values(Array.from({ length: MAX_BREAKDOWN_VALUES_PER_DAY['not-found'] }, (_, index) => ({ day: '2026-10-12', kind: 'not-found', value: `/gone-${index}`, views: 1 })))
      await test.owner.insert(analyticsBreakdowns).values(Array.from({ length: MAX_BREAKDOWN_VALUES_PER_DAY.language }, (_, index) => ({ day: '2026-10-12', kind: 'language', value: `l${index}>`, views: 1 })))
      await view('/forged-1')
      await view('/forged-2')
      await view('/gone-0')
      await view('/', { language: 'en' }, { acceptLanguage: 'de' })
      const rows = await test.owner.select().from(analyticsBreakdowns)
      expect(rows.find(row => row.kind === 'not-found' && row.value === OTHER)).toMatchObject({ views: 2 })
      expect(rows.find(row => row.kind === 'not-found' && row.value === '/gone-0')).toMatchObject({ views: 2 })
      expect(rows.find(row => row.kind === 'language' && row.value === OTHER)).toMatchObject({ views: 1 })
      expect((await getAnalytics(ctx(), { days: 7 }, day1)).languages).toContainEqual({ page: OTHER, preferred: OTHER, views: 1 })
    })
  })

  it('counts SHADE’s own site only from the site’s origin, when the request says where it comes from', async () => {
    const send = (origin: string | null) => recordHit(ctx(null), { path: '/' }, { ip: '203.0.113.1', userAgent: FIREFOX, origin }, day1)
    await send('https://evil.example')
    expect((await getAnalytics(ctx(), { days: 7 }, day1)).totals.views).toBe(0)
    await send('https://example.org')
    await send(null)
    expect((await getAnalytics(ctx(), { days: 7 }, day1)).totals.views).toBe(2)
  })

  it('answers NOT_FOUND when a site id is not a UUID', async () => {
    await expect(deleteAnalyticsSite(ctx(), 'abc')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  describe('the public hit route', () => {
    const route = routes.find(candidate => candidate.path === '/hit')!
    const post = (body: unknown, headers: Record<string, string> = { 'user-agent': FIREFOX }) =>
      route.handler(ctx(null), { params: {}, query: {}, body, headers, ip: '203.0.113.1' })
    const stored = async () => (await test.owner.select().from(analyticsDaily)).length + (await test.owner.select().from(analyticsSeen)).length + (await test.owner.select().from(analyticsReferrers)).length

    it('answers 204 and stores nothing for a malformed or oversized body, or without a user agent', async () => {
      for (const body of [undefined, 'not json', 42, { nothing: true }, { path: 'x'.repeat(501) }, { path: '/', referrer: 'x'.repeat(2001) }]) {
        expect(await post(body)).toMatchObject({ status: 204 })
      }
      expect(await post({ path: '/' }, {})).toMatchObject({ status: 204 })
      expect(await stored()).toBe(0)
    })

    it('drops a bot by its User-Agent header and counts the same hit from a browser', async () => {
      expect(await post({ path: '/' }, { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' })).toMatchObject({ status: 204 })
      expect(await stored()).toBe(0)
      expect(await post({ path: '/' }, { 'user-agent': FIREFOX })).toMatchObject({ status: 204 })
      expect((await getAnalytics(ctx(), { days: 7 })).totals.views).toBe(1)
    })

    it('counts a well-formed hit (core hands a text/plain beacon over parsed)', async () => {
      expect(await post({ path: '/', referrer: 'https://www.google.com/' })).toMatchObject({ status: 204 })
      expect((await getAnalytics(ctx(), { days: 7 })).totals.views).toBe(1)
    })
  })

  describe('goals (AN1)', () => {
    const reach = (goal: string, path: string, when = day1, client: { userAgent?: string | null, origin?: string | null, site?: string } = {}) =>
      recordEvent(ctx(null), { goal, path, ...(client.site ? { site: client.site } : {}) }, { userAgent: client.userAgent === undefined ? FIREFOX : client.userAgent, origin: client.origin ?? null }, when)

    it('are defined by an admin, by a name the site sends', async () => {
      await expect(createAnalyticsGoal(ctx('editor'), { name: 'get-started' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      for (const name of ['Get started', 'get_started', '-x', 'x'.repeat(41), '']) {
        await expect(createAnalyticsGoal(ctx(), { name })).rejects.toMatchObject({ code: 'VALIDATION' })
      }
      expect(await createAnalyticsGoal(ctx(), { name: 'get-started' })).toEqual({ name: 'get-started' })
      await expect(createAnalyticsGoal(ctx(), { name: 'get-started' })).rejects.toMatchObject({ code: 'CONFLICT' })
      await expect(deleteAnalyticsGoal(ctx('editor'), 'get-started')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(deleteAnalyticsGoal(ctx(), 'unknown')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    })

    it('are capped at MAX_GOALS', async () => {
      await test.owner.insert(analyticsGoals).values(Array.from({ length: MAX_GOALS }, (_, index) => ({ name: `goal-${index}` })))
      await expect(createAnalyticsGoal(ctx(), { name: 'one-more' })).rejects.toMatchObject({ code: 'VALIDATION', message: `At most ${MAX_GOALS} goals` })
    })

    it('count per day and page, refuse names not defined and keep nothing about who', async () => {
      await createAnalyticsGoal(ctx(), { name: 'contact-sent' })
      await createAnalyticsGoal(ctx(), { name: 'get-started' })
      await reach('get-started', '/')
      await reach('get-started', '/?utm_source=x')
      await reach('get-started', '/developers/')
      await reach('contact-sent', '/contact', day2)
      await reach('get-started', '/', day2)
      await expect(reach('made-up', '/')).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // Ignored like a page view: bots, no browser, another origin, the site's own tools.
      await reach('get-started', '/', day1, { userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1)' })
      await reach('get-started', '/', day1, { userAgent: null })
      await reach('get-started', '/', day1, { origin: 'https://evil.example' })
      await reach('get-started', '/preview/x')

      const report = await getAnalytics(ctx('editor'), { days: 7 }, day2)
      expect(report.goals).toEqual([
        { name: 'contact-sent', count: 1, daily: [0, 0, 0, 0, 0, 0, 1], pages: [{ path: '/contact', count: 1 }] },
        { name: 'get-started', count: 4, daily: [0, 0, 0, 0, 0, 3, 1], pages: [{ path: '/', count: 3 }, { path: '/developers', count: 1 }] }
      ])
      // A goal is not a page view.
      expect(report.totals.views).toBe(0)
      expect(Object.keys((await test.owner.select().from(analyticsGoalsDaily))[0]!).sort()).toEqual(['count', 'day', 'goal', 'path', 'site'])

      // Deleting a goal deletes its counts; the site's calls with its name are refused from then on.
      await deleteAnalyticsGoal(ctx(), 'get-started')
      expect((await getAnalytics(ctx(), { days: 7 }, day2)).goals.map(goal => goal.name)).toEqual(['contact-sent'])
      expect(await test.owner.select().from(analyticsGoalsDaily).where(eq(analyticsGoalsDaily.goal, 'get-started'))).toEqual([])
      await expect(reach('get-started', '/')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    })

    it('count only paths the site has, once it knows them', async () => {
      await createAnalyticsGoal(ctx(), { name: 'get-started' })
      await test.owner.insert(tables.publicPaths).values([{ key: 'home:nl', path: '/' }])
      await reach('get-started', '/')
      await reach('get-started', '/made-up-by-a-script')
      expect((await getAnalytics(ctx(), { days: 7 }, day1)).goals[0]!.pages).toEqual([{ path: '/', count: 1 }])
    })

    it('count for another site only from its address, apart from SHADE’s own, and go with the site', async () => {
      await createAnalyticsGoal(ctx(), { name: 'copied-command' })
      const docs = await createAnalyticsSite(ctx(), { name: 'Docs', address: 'https://docs.example.org' })
      await reach('copied-command', '/install', day1, { site: docs.key, origin: 'https://docs.example.org' })
      await reach('copied-command', '/install', day1, { site: docs.key, origin: 'https://evil.example' })
      await reach('copied-command', '/install', day1, { site: docs.key })
      expect((await getAnalytics(ctx(), { days: 7, site: docs.id }, day1)).goals[0]).toMatchObject({ count: 1, pages: [{ path: '/install', count: 1 }] })
      expect((await getAnalytics(ctx(), { days: 7 }, day1)).goals[0]!.count).toBe(0)
      await deleteAnalyticsSite(ctx(), docs.id)
      expect(await test.owner.select().from(analyticsGoalsDaily)).toEqual([])
    })

    it('keep a day’s goal and page pairs bounded, folding the rest into the goal’s (other) page', async () => {
      await createAnalyticsGoal(ctx(), { name: 'get-started' })
      await test.owner.insert(analyticsGoalsDaily).values(Array.from({ length: MAX_GOAL_PAGES_PER_DAY }, (_, index) => ({ day: '2026-10-12', goal: 'get-started', path: `/p${index}`, count: 1 })))
      await reach('get-started', '/forged-1')
      await reach('get-started', '/forged-2')
      await reach('get-started', '/p0')
      const rows = await test.owner.select().from(analyticsGoalsDaily)
      expect(rows).toHaveLength(MAX_GOAL_PAGES_PER_DAY + 1)
      expect(rows.find(row => row.path === OTHER)).toMatchObject({ count: 2 })
      expect(rows.find(row => row.path === '/p0')).toMatchObject({ count: 2 })
      // The goal's total still adds up; its pages are the top 10.
      const [goal] = (await getAnalytics(ctx(), { days: 7 }, day1)).goals
      expect(goal!.count).toBe(MAX_GOAL_PAGES_PER_DAY + 3)
      expect(goal!.pages).toHaveLength(10)
      expect(goal!.pages.slice(0, 2)).toEqual(expect.arrayContaining([{ path: OTHER, count: 2 }, { path: '/p0', count: 2 }]))
    })

    describe('the public event route', () => {
      const route = routes.find(candidate => candidate.path === '/event')!
      const post = (body: unknown) => route.handler(ctx(null), { params: {}, query: {}, body, headers: { 'user-agent': FIREFOX }, ip: '203.0.113.1' })

      it('is rate-limited like the hit route', () => {
        expect(route.rateLimit).toEqual(routes.find(candidate => candidate.path === '/hit')!.rateLimit)
      })

      it('refuses a malformed body and a goal not defined, and answers 204 for one that is', async () => {
        await createAnalyticsGoal(ctx(), { name: 'get-started' })
        for (const body of [undefined, 'not json', { goal: 'get-started' }, { goal: 'Get Started', path: '/' }, { goal: 'get-started', path: 'x'.repeat(501) }]) {
          await expect(post(body)).rejects.toMatchObject({ code: 'VALIDATION' })
        }
        await expect(post({ goal: 'made-up', path: '/' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
        expect(await post({ goal: 'get-started', path: '/' })).toMatchObject({ status: 204 })
        expect((await getAnalytics(ctx(), { days: 7 })).goals[0]!.count).toBe(1)
      })
    })
  })

  describe('the retention purges, in the site’s time zone', () => {
    // 22:30 UTC on the 13th is already the 14th in Amsterdam.
    const now = new Date('2026-10-13T22:30:00Z')
    const purge = (key: string) => analytics.retention!.find(rule => rule.key === key)!.purge!(test.ctx().db, now, now)

    it('keeps only today’s hashes', async () => {
      await test.owner.insert(analyticsSeen).values([{ day: '2026-10-12', hash: 'a', path: '' }, { day: '2026-10-13', hash: 'b', path: '' }, { day: '2026-10-14', hash: 'c', path: '' }])
      expect(await purge('visitors')).toBe(2)
      expect((await test.owner.select().from(analyticsSeen)).map(row => row.day)).toEqual(['2026-10-14'])
    })

    it('deletes counts and referrers before the converted date', async () => {
      await test.owner.insert(analyticsDaily).values([{ day: '2026-10-13', path: '', views: 1 }, { day: '2026-10-14', path: '', views: 1 }])
      await test.owner.insert(analyticsReferrers).values([{ day: '2026-10-13', host: 'a.example', views: 1 }, { day: '2026-10-14', host: 'a.example', views: 1 }])
      await test.owner.insert(analyticsGoalsDaily).values([{ day: '2026-10-13', goal: 'g', path: '/', count: 1 }, { day: '2026-10-14', goal: 'g', path: '/', count: 1 }])
      await test.owner.insert(analyticsCampaigns).values([{ day: '2026-10-13', source: 's', medium: '', campaign: '', views: 1 }, { day: '2026-10-14', source: 's', medium: '', campaign: '', views: 1 }])
      await test.owner.insert(analyticsPaths).values([{ day: '2026-10-13', from: '/a', to: '/b', views: 1 }, { day: '2026-10-14', from: '/a', to: '/b', views: 1 }])
      await test.owner.insert(analyticsBreakdowns).values([{ day: '2026-10-13', kind: 'device', value: 'phone', views: 1 }, { day: '2026-10-14', kind: 'device', value: 'phone', views: 1 }])
      expect(await purge('counts')).toBe(6)
      expect((await test.owner.select().from(analyticsBreakdowns)).map(row => row.day)).toEqual(['2026-10-14'])
      expect((await test.owner.select().from(analyticsPaths)).map(row => row.day)).toEqual(['2026-10-14'])
      expect((await test.owner.select().from(analyticsCampaigns)).map(row => row.day)).toEqual(['2026-10-14'])
      expect((await test.owner.select().from(analyticsDaily)).map(row => row.day)).toEqual(['2026-10-14'])
      expect((await test.owner.select().from(analyticsReferrers)).map(row => row.day)).toEqual(['2026-10-14'])
      expect((await test.owner.select().from(analyticsGoalsDaily)).map(row => row.day)).toEqual(['2026-10-14'])
    })
  })
})
