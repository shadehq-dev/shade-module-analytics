import { fileURLToPath } from 'node:url'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runQueuedJobs, tables, testInstance, TEST_DATABASE_URL, updatePluginSettings, type TestInstance } from '@shadestack/plugin-sdk/testing'
import analytics from '../../plugin.ts'
import { analyticsDaily, analyticsReferrers, analyticsSeen, analyticsSites } from '../../server/analytics.sql.ts'
import { createAnalyticsSite, deleteAnalyticsSite, getAnalytics, listAnalyticsSites, MAX_PATHS_PER_DAY, MAX_REFERRERS_PER_DAY, OTHER, recordHit } from '../../server/analytics.ts'
import { routes } from '../../server/routes.ts'
import { SCRIPT } from '../../server/script.ts'
import { holdLock, outcomeOf, untilWaiting } from '@shadestack/plugin-sdk/testing'

const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; rv:131.0) Gecko/20100101 Firefox/131.0'
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1'

describe.skipIf(!TEST_DATABASE_URL)('analytics', () => {
  let test: TestInstance

  beforeAll(async () => {
    // Its tables come from its own migrations, as when an instance loads it.
    test = await testInstance([analytics], { pluginDirs: { analytics: fileURLToPath(new URL('../..', import.meta.url)) } })
  })
  afterAll(() => test.close())
  beforeEach(async () => {
    await test.db.delete(analyticsDaily)
    await test.db.delete(analyticsSeen)
    await test.db.delete(analyticsReferrers)
    await test.db.delete(tables.publicPaths)
    await test.db.delete(analyticsSites)
  })

  const ctx = (role: 'admin' | 'editor' | 'ai' | null = 'admin') => test.ctx(role)

  it('asks for consent only once the owner switches askConsent on (SHADE decision 0018 point 7)', async () => {
    const askWhen = analytics.consent!.askWhen!
    expect(await askWhen(ctx())).toBe(false)
    await updatePluginSettings(ctx(), 'analytics', { values: { askConsent: true } })
    expect(await askWhen(ctx())).toBe(true)
    await updatePluginSettings(ctx(), 'analytics', { values: { askConsent: false } })
    expect(await askWhen(ctx())).toBe(false)
  })

  it('rebuilds the site when askConsent changes, since its pages carry the banner as built', async () => {
    // What earlier saves left for the worker goes first.
    await runQueuedJobs(test.ctx('admin'))
    const reasons: string[] = []
    const watched = test.ctx('admin', { extra: { rebuild: { request: (reason: string) => { reasons.push(reason) }, flush: async () => {} } } })
    // Its hook hears the save on the worker, as the plugin itself (SHADE decision 0051).
    await updatePluginSettings(watched, 'analytics', { values: { askConsent: true } })
    await runQueuedJobs(watched)
    await updatePluginSettings(watched, 'analytics', { values: { askConsent: false } })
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
    expect(new Set((await test.db.select().from(analyticsSeen)).map(row => row.day))).toEqual(new Set(['2026-10-12', '2026-10-13']))
    expect(await analytics.retention!.find(rule => rule.key === 'visitors')!.purge!(test.db, day2, day2)).toBeGreaterThan(0)
    const seen = await test.db.select().from(analyticsSeen)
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
    await test.db.insert(tables.publicPaths).values([{ key: 'home:nl', path: '/' }, { key: 'about:nl', path: '/over-ons' }])
    await hit('/over-ons/', '203.0.113.1', FIREFOX, day1)
    await hit('/made-up-by-a-script', '203.0.113.1', FIREFOX, day1)
    const report = await getAnalytics(ctx(), { days: 7 }, day1)
    expect(report.totals).toEqual({ views: 1, visitors: 1 })
    expect(report.pages.map(page => page.path)).toEqual(['/over-ons'])
  })

  it('counts another site registered with a key, only from its own address (decision 0018)', async () => {
    await expect(createAnalyticsSite(ctx('editor'), { name: 'Shop', address: 'https://shop.example.org/' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const shop = await createAnalyticsSite(ctx(), { name: 'Shop', address: 'https://shop.example.org/products?x=1' })
    expect(shop).toMatchObject({ name: 'Shop', origin: 'https://shop.example.org', lastHitAt: null })
    expect(shop.snippet).toBe(`<script defer src="https://admin.example.org/api/v1/user/analytics/script.js" data-site="${shop.key}"></script>`)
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
    expect(await test.db.select().from(analyticsDaily)).toEqual([])
  })

  it('leaves no counts for a site deleted while a hit for it is counted (N2)', async () => {
    const shop = await createAnalyticsSite(ctx(), { name: 'Shop', address: 'https://shop.example.org' })
    // The delete has removed the site and its counts, and stops before it commits (at its audit entry) while a hit comes in.
    const release = await holdLock(test.db, sql`lock table audit_log in exclusive mode`)
    const deleting = deleteAnalyticsSite(ctx(), shop.id)
    await untilWaiting(test.db, 1, deleting)
    const counting = recordHit(ctx(null), { path: '/cart', site: shop.key }, { ip: '203.0.113.1', userAgent: FIREFOX, origin: 'https://shop.example.org' }, day1)
    await untilWaiting(test.db, 2, counting)
    await release()
    expect(await Promise.all([outcomeOf(deleting), outcomeOf(counting)])).toEqual(['ok', 'ok'])
    for (const table of [analyticsDaily, analyticsSeen, analyticsReferrers]) expect(await test.db.select().from(table).where(eq(table.site, shop.id))).toEqual([])
  })

  it('keeps the distinct paths and referrers of a day bounded, folding the rest into one row', async () => {
    const shop = await createAnalyticsSite(ctx(), { name: 'Shop', address: 'https://shop.example.org' })
    // The day is full already: a new path and a new referrer host go to `(other)`, known ones still count as themselves.
    await test.db.insert(analyticsDaily).values(Array.from({ length: MAX_PATHS_PER_DAY }, (_, index) => ({ site: shop.id, day: '2026-10-12', path: `/p${index}`, views: 1, visitors: 1 })))
    await test.db.insert(analyticsReferrers).values(Array.from({ length: MAX_REFERRERS_PER_DAY }, (_, index) => ({ site: shop.id, day: '2026-10-12', host: `h${index}.example`, views: 1 })))
    const send = (path: string, referrer: string, when = day1) =>
      recordHit(ctx(null), { path, site: shop.key, referrer }, { ip: '203.0.113.1', userAgent: FIREFOX, origin: 'https://shop.example.org' }, when)
    await send('/forged-1', 'https://spam-1.example/')
    await send('/forged-2', 'https://spam-2.example/')
    await send('/p0', 'https://h0.example/')

    const paths = await test.db.select().from(analyticsDaily).where(eq(analyticsDaily.site, shop.id))
    expect(paths).toHaveLength(MAX_PATHS_PER_DAY + 2) // the cap, the totals row and the (other) row
    expect(paths.find(row => row.path === OTHER)).toMatchObject({ views: 2, visitors: 1 })
    expect(paths.find(row => row.path === '/p0')).toMatchObject({ views: 2 })
    expect(paths.find(row => row.path === '/forged-1')).toBeUndefined()
    const referrers = await test.db.select().from(analyticsReferrers).where(eq(analyticsReferrers.site, shop.id))
    expect(referrers).toHaveLength(MAX_REFERRERS_PER_DAY + 1)
    expect(referrers.find(row => row.host === OTHER)).toMatchObject({ views: 2 })
    // Totals still add up: the whole site's row counts every hit.
    expect(paths.find(row => row.path === '')).toMatchObject({ views: 3, visitors: 1 })
    // Another day starts empty.
    await send('/forged-3', 'https://spam-3.example/', day2)
    const next = await test.db.select().from(analyticsDaily).where(and(eq(analyticsDaily.site, shop.id), eq(analyticsDaily.day, '2026-10-13')))
    expect(next.map(row => row.path).sort()).toEqual(['', '/forged-3'])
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
    const stored = async () => (await test.db.select().from(analyticsDaily)).length + (await test.db.select().from(analyticsSeen)).length + (await test.db.select().from(analyticsReferrers)).length

    it('answers 204 and stores nothing for a malformed or oversized body, or without a user agent', async () => {
      for (const body of [undefined, 'not json', 42, { nothing: true }, { path: 'x'.repeat(501) }, { path: '/', referrer: 'x'.repeat(2001) }]) {
        expect(await post(body)).toMatchObject({ status: 204 })
      }
      expect(await post({ path: '/' }, {})).toMatchObject({ status: 204 })
      expect(await stored()).toBe(0)
    })

    it('counts a well-formed hit (core hands a text/plain beacon over parsed)', async () => {
      expect(await post({ path: '/', referrer: 'https://www.google.com/' })).toMatchObject({ status: 204 })
      expect((await getAnalytics(ctx(), { days: 7 })).totals.views).toBe(1)
    })
  })

  it('sends nothing from a script tag without a site key', () => {
    expect(SCRIPT).toContain('if (!site) return')
  })

  describe('the retention purges, in the site’s time zone', () => {
    // 22:30 UTC on the 13th is already the 14th in Amsterdam.
    const now = new Date('2026-10-13T22:30:00Z')
    const purge = (key: string) => analytics.retention!.find(rule => rule.key === key)!.purge!(test.db, now, now)

    it('keeps only today’s hashes', async () => {
      await test.db.insert(analyticsSeen).values([{ day: '2026-10-12', hash: 'a', path: '' }, { day: '2026-10-13', hash: 'b', path: '' }, { day: '2026-10-14', hash: 'c', path: '' }])
      expect(await purge('visitors')).toBe(2)
      expect((await test.db.select().from(analyticsSeen)).map(row => row.day)).toEqual(['2026-10-14'])
    })

    it('deletes counts and referrers before the converted date', async () => {
      await test.db.insert(analyticsDaily).values([{ day: '2026-10-13', path: '', views: 1 }, { day: '2026-10-14', path: '', views: 1 }])
      await test.db.insert(analyticsReferrers).values([{ day: '2026-10-13', host: 'a.example', views: 1 }, { day: '2026-10-14', host: 'a.example', views: 1 }])
      expect(await purge('counts')).toBe(2)
      expect((await test.db.select().from(analyticsDaily)).map(row => row.day)).toEqual(['2026-10-14'])
      expect((await test.db.select().from(analyticsReferrers)).map(row => row.day)).toEqual(['2026-10-14'])
    })
  })
})
