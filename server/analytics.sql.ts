import { createdAt, id, teamMemberReference } from '@shadestack/plugin-sdk/server'
import { date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/*
 * Site analytics (decision 0018): counts, and a daily hash. No cookies and no IP addresses are stored; a visitor is
 * recognised within one day only, by a keyed hash of IP and browser that is pseudonymous, changes every day and is
 * deleted the day after.
 */

/**
 * Other sites whose page views SHADE counts (decision 0018): their own pages, with a script tag and this site's key.
 * Only hits sent from the registered origin count.
 */
export const analyticsSites = pgTable('analytics_sites', {
  id: id(),
  name: text('name').notNull(),
  /** `https://www.example.com`: hits must come from here. */
  origin: text('origin').notNull().unique(),
  /** Public: in the script tag. Names the site, proves nothing on its own (the origin does). */
  key: text('key').notNull().unique(),
  createdBy: teamMemberReference('created_by'),
  createdAt: createdAt(),
  lastHitAt: timestamp('last_hit_at', { withTimezone: true })
})

/** Page views and visitors per day and path; path `''` holds the whole site's totals. `site` `''` is SHADE's own. */
export const analyticsDaily = pgTable('analytics_daily', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  path: text('path').notNull(),
  views: integer('views').notNull().default(0),
  visitors: integer('visitors').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.site, t.day, t.path] })
])

/** Which visitors (daily hash) were seen on which path today: only to count each once. Kept for a day. */
export const analyticsSeen = pgTable('analytics_seen', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  hash: text('hash').notNull(),
  path: text('path').notNull()
}, t => [
  primaryKey({ columns: [t.site, t.day, t.hash, t.path] })
])

/** Views per day by the site that linked to the page (host name only). */
export const analyticsReferrers = pgTable('analytics_referrers', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  host: text('host').notNull(),
  views: integer('views').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.site, t.day, t.host] }),
  index('analytics_referrers_day_idx').on(t.day)
])

/**
 * The goals a site may report (AN1): defined by an admin, so a site cannot fill the counts with names of its own. Shared
 * by SHADE's own site and the other sites; their counts are kept apart.
 */
export const analyticsGoals = pgTable('analytics_goals', {
  name: text('name').primaryKey(),
  createdBy: teamMemberReference('created_by'),
  createdAt: createdAt()
})

/** How often a goal was reached per day and page. Counts only: nothing about who reached it. `site` `''` is SHADE's own. */
export const analyticsGoalsDaily = pgTable('analytics_goals_daily', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  goal: text('goal').notNull(),
  path: text('path').notNull(),
  count: integer('count').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.site, t.day, t.goal, t.path] }),
  index('analytics_goals_daily_day_idx').on(t.day)
])

/**
 * Page views per day that arrived with campaign parameters in their address (AN3): `utm_source`, `utm_medium` and
 * `utm_campaign`, `''` where one was missing. Counts only: no hash, so nothing joins a campaign to a visitor.
 */
export const analyticsCampaigns = pgTable('analytics_campaigns', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  source: text('source').notNull(),
  medium: text('medium').notNull(),
  campaign: text('campaign').notNull(),
  views: integer('views').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.site, t.day, t.source, t.medium, t.campaign] }),
  index('analytics_campaigns_day_idx').on(t.day)
])

/**
 * Views per day of a page reached from another page of the same site (AN4): `from` is the path in the view's own
 * referrer, `to` the page viewed. Counts only: no hash, so a pair is never joined to a visitor or to another pair.
 */
export const analyticsPaths = pgTable('analytics_paths', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  from: text('from_path').notNull(),
  to: text('to_path').notNull(),
  views: integer('views').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.site, t.day, t.from, t.to] }),
  index('analytics_paths_day_idx').on(t.day)
])

/**
 * Page views per day by one thing about the view (AN5), `kind` saying which: `device` (`phone`, `tablet`, `desktop`),
 * `country` (a two-letter code, looked up on the instance from the address, which is not kept), `language` (the page's
 * language and the visitor's preferred one, `en>de`) and `not-found` (the path of a page the site doesn't have). Counts
 * only: no hash, and the kinds are never joined to each other or to a visitor.
 */
export const analyticsBreakdowns = pgTable('analytics_breakdowns', {
  site: text('site').notNull().default(''),
  day: date('day').notNull(),
  kind: text('kind').notNull(),
  value: text('value').notNull(),
  views: integer('views').notNull().default(0)
}, t => [
  primaryKey({ columns: [t.site, t.day, t.kind, t.value] }),
  index('analytics_breakdowns_day_idx').on(t.day)
])
