import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { localParts } from '@shadestack/module-sdk/server'
import { testInstance, validateModule, type TestInstance } from '@shadestack/module-sdk/testing'
import analytics from '../../module.ts'
import { analyticsDaily, analyticsGoals, analyticsGoalsDaily, analyticsPaths, analyticsSites } from '../../server/analytics.sql.ts'
import { createAnalyticsGoal, createAnalyticsSite } from '../../server/analytics.ts'
import { analyticsTools } from '../../server/mcp.ts'

// The AI's read-only tools (AN6): what they are declared as, who they refuse, and what they answer.
describe('the MCP tools', () => {
  let test: TestInstance

  beforeAll(async () => {
    test = await testInstance([analytics], { moduleDirs: { analytics: fileURLToPath(new URL('../..', import.meta.url)) } })
  })
  afterAll(() => test.close())
  beforeEach(async () => {
    for (const table of [analyticsDaily, analyticsPaths, analyticsGoalsDaily, analyticsGoals, analyticsSites]) await test.owner.delete(table)
  })

  const now = new Date()
  // Today in the site's default time zone, as the counts are kept.
  const today = localParts(now, 'Europe/Amsterdam').date
  const run = (name: string, input: Record<string, unknown>, role: 'admin' | 'editor' | 'ai' | null = 'ai') => {
    const { spec } = analyticsTools.find(tool => tool.spec.name === name)!
    return spec.handler(test.ctx(role), spec.input.parse(input))
  }

  it('are safe for the AI, read-only and gated by analytics.read, which the plugin grants to ai (the loader checks it)', () => {
    expect(analyticsTools.map(tool => tool.spec.name)).toEqual(['analytics_summary', 'analytics_goals', 'analytics_paths'])
    for (const { spec, exposure } of analyticsTools) {
      expect({ exposure, action: spec.action, readOnly: spec.readOnly, destructive: spec.destructive }).toEqual({ exposure: 'safe-for-ai', action: 'analytics.read', readOnly: true, destructive: undefined })
    }
    expect(analytics.permissions?.grants?.ai).toEqual(['analytics.read'])
    expect(() => validateModule(analytics)).not.toThrow()
  })

  it('refuse an actor without content.read', async () => {
    for (const { spec } of analyticsTools) {
      await expect(spec.handler(test.ctx(null), spec.input.parse({}))).rejects.toMatchObject({ code: expect.stringMatching(/^(FORBIDDEN|UNAUTHORIZED)$/) })
    }
  })

  it('answer from the counts and change none of them', async () => {
    await test.owner.insert(analyticsDaily).values([{ day: today, path: '', views: 3, visitors: 2 }, { day: today, path: '/contact', views: 3, visitors: 2 }])
    await test.owner.insert(analyticsPaths).values([{ day: today, from: '/vergelijking/wordpress', to: '/contact', views: 2 }, { day: today, from: '/', to: '/developers', views: 1 }])
    await createAnalyticsGoal(test.ctx(), { name: 'get-started' })
    await test.owner.insert(analyticsGoalsDaily).values({ day: today, goal: 'get-started', path: '/', count: 4 })
    const shop = await createAnalyticsSite(test.ctx(), { name: 'Shop', address: 'https://shop.example.org' })
    const before = JSON.stringify(await Promise.all([analyticsDaily, analyticsPaths, analyticsGoalsDaily, analyticsGoals, analyticsSites].map(table => test.owner.select().from(table))))

    const summary = await run('analytics_summary', { days: 7 }) as { totals: unknown, pages: { path: string }[], sites: unknown[], goals?: unknown }
    expect(summary.totals).toEqual({ views: 3, visitors: 2 })
    expect(summary.pages.map(page => page.path)).toEqual(['/contact'])
    expect(summary.sites).toEqual([{ id: shop.id, name: 'Shop', origin: 'https://shop.example.org' }])
    expect(summary.goals).toBeUndefined()

    expect(await run('analytics_goals', { days: 7 })).toMatchObject({ days: 7, goals: [{ name: 'get-started', count: 4, pages: [{ path: '/', count: 4 }] }] })

    expect(await run('analytics_paths', { to: '/contact/' })).toEqual({ pairs: [{ from: '/vergelijking/wordpress', to: '/contact', views: 2 }] })
    expect(await run('analytics_paths', { from: '/' })).toEqual({ pairs: [{ from: '/', to: '/developers', views: 1 }] })
    expect((await run('analytics_paths', {}) as { pairs: unknown[] }).pairs).toHaveLength(2)
    await expect(run('analytics_paths', { site: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ code: 'NOT_FOUND' })

    expect(JSON.stringify(await Promise.all([analyticsDaily, analyticsPaths, analyticsGoalsDaily, analyticsGoals, analyticsSites].map(table => test.owner.select().from(table))))).toBe(before)
  })
})
