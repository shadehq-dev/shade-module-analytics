import * as z from 'zod'

/*
 * Site analytics (decision 0018): page views, visitors per day and where they came from, counted by SHADE itself.
 * No cookies, no IP addresses, nothing sent to another company, so no cookie banner is needed for it. On while the
 * plugin is on (decision 0018).
 */

/** What the site's script sends for one page view. Untrusted. */
export const AnalyticsHit = z.object({
  /** The page's path, without query or fragment. */
  path: z.string().max(500),
  /** `document.referrer`, if any. */
  referrer: z.string().max(2000).optional(),
  /** Another site's key (decision 0018); SHADE's own site sends none. */
  site: z.string().max(64).optional(),
  /** The campaign parameters in the page's address, when it has them (AN3): `utm_source`, `utm_medium`, `utm_campaign`. */
  utm: z.object({ source: z.string().max(500).optional(), medium: z.string().max(500).optional(), campaign: z.string().max(500).optional() }).optional(),
  /** The device's class at that moment (AN5), worked out in the browser; nothing else of the screen is sent. */
  device: z.enum(['phone', 'tablet', 'desktop']).optional(),
  /** The page's language (AN5), as its `lang` says (`nl`, `en-GB`). */
  language: z.string().max(35).optional()
})
export type AnalyticsHit = z.infer<typeof AnalyticsHit>

/** A goal's name: what a site sends when it happens (`get-started`, `contact-sent`). Lower case, digits and dashes. */
export const GoalName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, { message: 'Use lower case letters, digits and dashes, at most 40' })

/** What a site sends when a goal is reached on one of its pages. Untrusted. */
export const AnalyticsEvent = z.object({
  /** One of the goals the admin defined; others are refused. */
  goal: GoalName,
  /** The path of the page it happened on, without query or fragment. */
  path: z.string().max(500),
  /** Another site's key (decision 0018); SHADE's own site sends none. */
  site: z.string().max(64).optional()
})
export type AnalyticsEvent = z.infer<typeof AnalyticsEvent>

export const CreateAnalyticsGoalInput = z.object({ name: GoalName })
export type CreateAnalyticsGoalInput = z.infer<typeof CreateAnalyticsGoalInput>

export const AnalyticsQuery = z.object({
  /** How many days back, today included. */
  days: z.coerce.number().int().refine(days => [7, 30, 90].includes(days), 'One of 7, 30 or 90').default(30),
  /** A registered site's id (decision 0018); SHADE's own site when missing. */
  site: z.uuid().optional()
})

/** Page pairs (AN4) of a period, optionally only those from or to one page (AN6's `analytics_paths`). */
export const PagePathsQuery = AnalyticsQuery.extend({
  from: z.string().max(500).optional(),
  to: z.string().max(500).optional()
})

/** Another site whose page views SHADE counts (decision 0018). */
export interface AnalyticsSite {
  id: string
  name: string
  origin: string
  key: string
  /** The tag to paste into the site's pages. */
  snippet: string
  createdAt: string
  lastHitAt: string | null
}

export const CreateAnalyticsSiteInput = z.object({
  name: z.string().trim().min(1, 'Required').max(80),
  /** The site's address; only its origin is kept. */
  address: z.url({ protocol: /^https?$/, message: 'Use an address such as https://www.example.com' }).max(500)
})
export type CreateAnalyticsSiteInput = z.infer<typeof CreateAnalyticsSiteInput>

export interface AnalyticsReport {
  /** The registered site shown, or null for SHADE's own site. */
  site: { id: string, name: string } | null
  days: number
  totals: { views: number, visitors: number }
  /** Every day of the period, oldest first, zeros included. */
  daily: { day: string, views: number, visitors: number }[]
  pages: { path: string, views: number, visitors: number }[]
  referrers: { host: string, views: number }[]
  /**
   * The campaigns page views arrived with (AN3), top 20 by views: `''` for a parameter the address lacked, and
   * `source` `(other)` for those past the day's cap.
   */
  campaigns: { source: string, medium: string, campaign: string, views: number }[]
  /**
   * Page views reached from another page of the same site (AN4), top 20 by views: from which page (`from`) to which
   * (`to`); both `(other)` for those past the day's cap.
   */
  paths: { from: string, to: string, views: number }[]
  /** Page views by the device's class (AN5): phone, tablet and desktop, those with views. */
  devices: { device: string, views: number }[]
  /**
   * Page views by country (AN5), top 20: the two-letter code from DB-IP's IP to Country Lite, of the month
   * `countryData` names (null: the plugin has no country data, so none are counted).
   */
  countries: { country: string, views: number }[]
  countryData: string | null
  /**
   * Page views by the page's language and the visitor's preferred one (AN5), top 20: primary codes (`en`, `de`),
   * `''` where one wasn't known.
   */
  languages: { page: string, preferred: string, views: number }[]
  /** Views of the not-found page by the path asked for (AN5), top 20. */
  notFound: { path: string, views: number }[]
  /**
   * Every goal the admin defined, by name, zeros included: how often it was reached in the period, per day (aligned
   * with `daily`) and on which pages (top 10).
   */
  goals: { name: string, count: number, daily: number[], pages: { path: string, count: number }[] }[]
}
