import { fileURLToPath } from 'node:url'
import { and, eq, ne } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { tables, testInstance, TEST_DATABASE_URL, type TestInstance } from '@shadestack/plugin-sdk/testing'
import analytics from '../../plugin.ts'
import { analyticsDaily } from '../../server/analytics.sql.ts'
import { getAnalytics } from '../../server/analytics.ts'
import { seedSampleViews } from '../../testing/sample.ts'

describe.skipIf(!TEST_DATABASE_URL)('sample page views', () => {
  let test: TestInstance

  beforeAll(async () => {
    test = await testInstance([analytics], { pluginDirs: { analytics: fileURLToPath(new URL('../..', import.meta.url)) } })
    await test.db.insert(tables.publicPaths).values([{ key: 'home:nl', path: '/' }, { key: 'about:nl', path: '/over-ons' }])
  }, 60_000)
  afterAll(() => test.close())

  it('counts views on each of the days before today, with the site\'s totals, and adds nothing on a second run', async () => {
    const now = new Date('2026-11-16T10:00:00Z')
    const first = await seedSampleViews(test.ctx(), { paths: ['/', '/over-ons', '/not-a-page'], days: 7 }, now)
    expect(first.days).toBe(7)

    const totals = await test.db.select().from(analyticsDaily).where(and(eq(analyticsDaily.site, ''), eq(analyticsDaily.path, '')))
    expect(totals.map(row => row.day).sort()).toEqual(['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15'])
    expect(totals.every(row => row.views > row.visitors && row.visitors > 0)).toBe(true)
    // Only the site's own pages are counted; the site's total is the pages' sum.
    const pages = await test.db.select().from(analyticsDaily).where(ne(analyticsDaily.path, ''))
    expect(new Set(pages.map(row => row.path))).toEqual(new Set(['/', '/over-ons']))
    expect(pages.reduce((sum, row) => sum + row.views, 0)).toBe(totals.reduce((sum, row) => sum + row.views, 0))
    expect((await getAnalytics(test.ctx(), { days: 7 }, now)).totals.views).toBeGreaterThan(0)

    expect(await seedSampleViews(test.ctx(), { paths: ['/'], days: 7 }, now)).toEqual({ days: 0, views: 0 })
  })
})
