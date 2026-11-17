import type { PluginMcpTool, ServiceContext } from '@shadestack/plugin-sdk/server'
import * as z from 'zod'
import { getAnalytics, getPagePaths, listAnalyticsSites } from './analytics.ts'

/*
 * The AI's read-only tools for the site's numbers (AN6): an assistant can answer "how did the launch week go?" from the
 * same counts as the Analytics screen. Each is `safe-for-ai`, gated by `analytics.read` (granted to `ai`), and its
 * handler reads through the services, which check `content.read` as the screen does. They only read counts: there is
 * nothing about a person in them to give.
 */

const Period = {
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30).describe('How many days back, today included: 7, 30 or 90'),
  site: z.uuid().optional().describe('A registered other site\'s id (from analytics_summary\'s sites); this website when left out')
}

/** A tool, safe for the AI and read-only (core checks its action at load and before each call). */
function tool<I extends z.ZodObject>(spec: { name: string, description: string, input: I, handler: (ctx: ServiceContext, input: z.output<I>) => Promise<unknown> }): PluginMcpTool {
  // Kept: core parses the input with `spec.input` before it calls the handler, which TypeScript can't relate to the
  // SDK's one handler type for every tool.
  return { spec: { ...spec, action: 'analytics.read', readOnly: true } as unknown as PluginMcpTool['spec'], exposure: 'safe-for-ai' }
}

export const analyticsTools: PluginMcpTool[] = [
  tool({
    name: 'analytics_summary',
    description: 'The website\'s visits over the last 7, 30 or 90 days, counted without cookies: page views and visitors (in total and per day; visitors are counted per day and added up), the most viewed pages, the sites and campaigns visitors came from, devices, countries, languages (the page\'s and the visitor\'s preferred one) and pages not found. Also lists the other sites counted, by id, for the site input. Counts only; there is nothing about individual visitors. Goals are in analytics_goals, the way from page to page in analytics_paths.',
    input: z.object(Period),
    handler: async (ctx, input) => {
      const [report, sites] = await Promise.all([getAnalytics(ctx, input), listAnalyticsSites(ctx)])
      const { goals: _goals, paths: _paths, ...summary } = report
      return { ...summary, pages: summary.pages.slice(0, 10), sites: sites.map(({ id, name, origin }) => ({ id, name, origin })) }
    }
  }),
  tool({
    name: 'analytics_goals',
    description: 'How often each goal the admin defined (a button or link clicked, a form sent) was reached over the last 7, 30 or 90 days: its total, its count per day (aligned with days, oldest first) and its 10 most frequent pages. Goals count times, not visitors.',
    input: z.object(Period),
    handler: async (ctx, input) => {
      const report = await getAnalytics(ctx, input)
      return { days: report.days, from: report.daily[0]?.day, goals: report.goals }
    }
  }),
  tool({
    name: 'analytics_paths',
    description: 'Which page visitors opened next from another page of the same site, over the last 7, 30 or 90 days: pairs of from and to with their views, most viewed first, at most 50. Give to (such as /contact) for the pages that lead there, or from for where a page leads. Each view is counted alone, so this shows pairs, not whole routes through the site.',
    input: z.object({
      ...Period,
      from: z.string().max(500).optional().describe('Only pairs starting at this path'),
      to: z.string().max(500).optional().describe('Only pairs ending at this path')
    }),
    handler: async (ctx, input) => ({ pairs: await getPagePaths(ctx, input) })
  })
]
