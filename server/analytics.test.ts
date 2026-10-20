import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/plugin-sdk/server'
import {
  createTestDatabase,
  createVault,
  loadPlugins,
  noopHooks,
  tables,
  TEST_DATABASE_URL,
  type TestDatabase
} from '@shadestack/plugin-sdk/testing'
import analytics from '../plugin'
import { analyticsDaily, analyticsReferrers, analyticsSeen, analyticsSites } from './analytics.sql'
import { createAnalyticsSite, deleteAnalyticsSite, getAnalytics, listAnalyticsSites, recordHit } from './analytics'

const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; rv:131.0) Gecko/20100101 Firefox/131.0'
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1'

describe.skipIf(!TEST_DATABASE_URL)('analytics', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    // Its tables come from its own migrations, as when an instance loads it.
    await loadPlugins([analytics], { db: test.db, migrate: true, pluginDirs: { analytics: fileURLToPath(new URL('..', import.meta.url)) } })
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(analyticsDaily)
    await test.db.delete(analyticsSeen)
    await test.db.delete(analyticsReferrers)
    await test.db.delete(tables.publicPaths)
    await test.db.delete(analyticsSites)
  })

  const ctx = (role: 'admin' | 'editor' | 'ai' | null = 'admin'): ServiceContext => ({
    db: test.db,
    actor: role ? { id: SYSTEM_ACTOR_ID, role, name: 'CLI' } : null,
    via: role ? 'admin' : 'api',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault: createVault('a-test-secret-that-is-long-enough-to-use'),
    publicUrl: 'https://admin.example.org'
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
    // The next day the same person is a new visitor (not recognised across days), and yesterday's hashes are gone.
    await hit('/', '203.0.113.1', FIREFOX, day2)

    const report = await getAnalytics(ctx('editor'), { days: 7 }, day2)
    expect(report.totals).toEqual({ views: 5, visitors: 3 })
    expect(report.daily.slice(-2)).toEqual([{ day: '2026-10-12', views: 4, visitors: 2 }, { day: '2026-10-13', views: 1, visitors: 1 }])
    expect(report.daily).toHaveLength(7)
    expect(report.pages).toEqual([{ path: '/', views: 4, visitors: 3 }, { path: '/over-ons', views: 1, visitors: 1 }])
    // Links from the site itself are not referrers.
    expect(report.referrers).toEqual([{ host: 'google.com', views: 1 }])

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
    expect(shop.snippet).toBe(`<script defer src="https://admin.example.org/api/v1/visitor/analytics/script.js" data-site="${shop.key}"></script>`)
    await expect(createAnalyticsSite(ctx(), { name: 'Again', address: 'https://shop.example.org' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await listAnalyticsSites(ctx('editor'))).map(site => site.name)).toEqual(['Shop'])

    // From its own origin only, any path.
    const send = (origin: string | null, path = '/products/boat', key = shop.key) =>
      recordHit(ctx(null), { path, site: key, referrer: 'https://www.google.com/' }, { ip: '203.0.113.1', userAgent: FIREFOX, origin }, day1)
    await send('https://shop.example.org')
    await send('https://shop.example.org', '/cart')
    await send('https://evil.example')
    await send(null)
    await send('https://shop.example.org', '/x', 'site_unknown')

    const report = await getAnalytics(ctx('editor'), { days: 7, site: shop.id }, day1)
    expect(report).toMatchObject({ site: { id: shop.id, name: 'Shop' }, totals: { views: 2, visitors: 1 }, referrers: [{ host: 'google.com', views: 2 }] })
    expect(report.pages.map(page => page.path).sort()).toEqual(['/cart', '/products/boat'])
    // SHADE's own site has none of it.
    expect((await getAnalytics(ctx('editor'), { days: 7 }, day1)).totals.views).toBe(0)
    expect((await listAnalyticsSites(ctx()))[0]!.lastHitAt).toBe(day1.toISOString())

    await deleteAnalyticsSite(ctx(), shop.id)
    await expect(getAnalytics(ctx(), { days: 7, site: shop.id }, day1)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await test.db.select().from(analyticsDaily)).toEqual([])
  })
})
