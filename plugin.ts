import { lt } from 'drizzle-orm'
import { definePlugin, getPluginSettings, localParts, readSiteSettings, requestRebuild } from '@shadestack/plugin-sdk/server'
import { analyticsBreakdowns, analyticsCampaigns, analyticsDaily, analyticsGoals, analyticsGoalsDaily, analyticsPaths, analyticsReferrers, analyticsSeen, analyticsSites } from './server/analytics.sql.ts'
import { routes } from './server/routes.ts'
import { analyticsTools } from './server/mcp.ts'
import { STARTERS } from './server/starters.ts'
import { ANALYTICS_ACTIONS } from './shared/actions.ts'

export * from './shared/analytics.ts'

/**
 * Analytics: page views of the site, and of other sites the business registers, counted by SHADE itself without
 * cookies (decision 0018; a plugin since decision 0018). Switched on like any plugin: while it is on, the
 * site's pages send a page view (its site part's head) and the counts show under Analytics.
 */
export default definePlugin({
  name: 'analytics',
  version: '0.1.0',
  shade: '^0.1.0',
  description: 'Page views without cookies: of the site, and of other sites with a script tag.',
  // What it may do (SHADE decision 0008): its public routes (the counter and its script) and the admin's, and hearing
  // its own settings saved (subscribe).
  capabilities: { http: {}, adminPlaces: {}, consent: {}, subscribe: {} },
  // Its settings hook runs as the plugin itself (SHADE decision 0051), so it asks for the rebuild in its own name.
  uses: ['rebuild.request'],
  // Its head part sends each page view to this instance, without cookies or anything kept about the visitor past the
  // day (SHADE decision 0018 point 7), so the site asks no consent for it. An owner who prefers to ask anyway switches
  // on `askConsent`: the category applies then, and the head part waits until the visitor allows it.
  consent: {
    exempt: { reason: 'Counts page views on this instance only: no cookies, no IP address or browser string kept, a visitor recognised for one day.' },
    categories: [{
      key: 'statistics',
      label: { nl: 'Bezoekersstatistieken', en: 'Visitor statistics' },
      description: { nl: 'Tellen welke pagina\'s bezocht worden.', en: 'Counting which pages are visited.' },
      purpose: { nl: 'Zien welke pagina\'s gelezen worden, zonder cookies; je wordt hooguit één dag herkend.', en: 'See which pages are read, without cookies; you are recognised for one day at most.' }
    }],
    head: 'statistics',
    askWhen: async ctx => (await getPluginSettings<{ askConsent?: boolean }>(ctx, 'analytics')).askConsent === true
  },
  settings: {
    fields: [{ kind: 'toggle', name: 'askConsent', label: 'analytics.settings.askConsent', help: 'analytics.settings.askConsentHelp', defaultValue: false }]
  },

  // The site's pages carry the banner and the head part as built, so a change of askConsent rebuilds them, as switching
  // the plugin on or off does.
  on: {
    'plugins.plugin.settings-changed': async (ctx, event) => {
      const { plugin, changed } = event.data as { plugin: string, changed: string[] }
      if (plugin === 'analytics' && changed.includes('askConsent')) requestRebuild(ctx, 'Asking for consent changed')
    }
  },

  db: {
    tables: { analyticsSites, analyticsDaily, analyticsSeen, analyticsReferrers, analyticsCampaigns, analyticsPaths, analyticsBreakdowns, analyticsGoals, analyticsGoalsDaily },
    migrationsFolder: 'migrations'
  },

  server: { routes },

  // Counted button and Counted link for the website editor (SHADE decision 0009; batch AN2): links that count a goal
  // through their `data-goal` attribute, which the head part sends. Only while the website plugin is installed and on.
  contributes: { website: { starters: STARTERS } },

  // Read-only tools for an AI assistant (AN6): the summary, the goals and the page paths, counts only.
  mcp: { tools: analyticsTools },
  permissions: {
    actions: ANALYTICS_ACTIONS,
    // The AI's tools need an action the plugin grants to `ai`; admins hold it as they hold every action.
    grants: { ai: ['analytics.read'] }
  },

  admin: {
    locales: 'admin/locales',
    pages: [
      { path: '/plugins/analytics/analytics', name: 'analytics', file: 'admin/AnalyticsPage.vue' }
    ],
    sidebar: [
      { label: 'analytics.sidebar', icon: 'i-lucide-chart-column', to: '/plugins/analytics/analytics', requires: 'content.read' }
    ],
    widgets: [
      {
        id: 'visits',
        label: 'analytics.widgets.visits',
        description: 'analytics.widgets.visitsDescription',
        file: 'admin/VisitsWidget.vue',
        requires: 'content.read',
        size: 'medium',
        sizes: ['small', 'medium', 'wide'],
        settings: [
          {
            kind: 'select',
            name: 'days',
            label: 'analytics.period',
            options: [
              { label: 'analytics.widgets.days7', value: '7' },
              { label: 'analytics.widgets.days30', value: '30' },
              { label: 'analytics.widgets.days90', value: '90' }
            ],
            defaultValue: '30'
          }
        ]
      }
    ]
  },

  // Counts, and one pseudonymous thing: the daily hash of IP and browser per site, kept at most one day and not linked to
  // an account (decision 0018). So there is no `personalData` part: nothing here can be looked up or exported per person.
  retention: [
    {
      // A visitor is recognised for one day only (decision 0018). Earlier days' hashes go here, within the hour after
      // midnight (a hit deletes none of them).
      key: 'visitors',
      label: 'analytics.retention.visitors',
      help: 'analytics.retention.visitorsHelp',
      defaultDays: 1,
      minDays: 1,
      fixed: true,
      purge: async (db, _before, now) => {
        const today = localParts(now, (await readSiteSettings(db)).timeZone).date
        return (await db.delete(analyticsSeen).where(lt(analyticsSeen.day, today)).returning({ day: analyticsSeen.day })).length
      }
    },
    {
      // Page views, referrers, campaigns, page paths, devices, countries, languages, not-found pages and goals per day:
      // counts, but a row per page per day.
      key: 'counts',
      label: 'analytics.retention.counts',
      help: 'analytics.retention.countsHelp',
      defaultDays: 730,
      minDays: 90,
      purge: async (db, before) => {
        const day = localParts(before, (await readSiteSettings(db)).timeZone).date
        const daily = await db.delete(analyticsDaily).where(lt(analyticsDaily.day, day)).returning({ day: analyticsDaily.day })
        const referrers = await db.delete(analyticsReferrers).where(lt(analyticsReferrers.day, day)).returning({ day: analyticsReferrers.day })
        const campaigns = await db.delete(analyticsCampaigns).where(lt(analyticsCampaigns.day, day)).returning({ day: analyticsCampaigns.day })
        const paths = await db.delete(analyticsPaths).where(lt(analyticsPaths.day, day)).returning({ day: analyticsPaths.day })
        const breakdowns = await db.delete(analyticsBreakdowns).where(lt(analyticsBreakdowns.day, day)).returning({ day: analyticsBreakdowns.day })
        const goals = await db.delete(analyticsGoalsDaily).where(lt(analyticsGoalsDaily.day, day)).returning({ day: analyticsGoalsDaily.day })
        return daily.length + referrers.length + campaigns.length + paths.length + breakdowns.length + goals.length
      }
    }
  ]
})
