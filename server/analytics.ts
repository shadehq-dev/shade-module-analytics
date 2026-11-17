import { randomBytes } from 'node:crypto'
import { and, asc, count, desc, eq, gte, lte, ne, sql } from 'drizzle-orm'
import * as z from 'zod'
import { COUNTRY_DATA } from './countries.data.ts'
import { countryOf } from './countries.ts'
import { addDays, assertCan, conflict, type DbOrTx, localParts, notFound, parseInput, isSitePath, readSiteSettings, recordAudit, type ServiceContext, teamMemberIdOf, validation } from '@shadestack/plugin-sdk/server'
import { AnalyticsEvent, AnalyticsHit, AnalyticsQuery, PagePathsQuery, CreateAnalyticsGoalInput, CreateAnalyticsSiteInput, type AnalyticsReport, type AnalyticsSite } from '../shared/analytics.ts'
import { analyticsBreakdowns, analyticsCampaigns, analyticsDaily, analyticsGoals, analyticsGoalsDaily, analyticsPaths, analyticsReferrers, analyticsSeen, analyticsSites } from './analytics.sql.ts'

/*
 * Site analytics (decision 0018). The site's head part reports a page view (`recordHit`, public); editors read the
 * totals (`getAnalytics`). Counting happens while the plugin is on: its routes and head part go with its switch
 * (decision 0018). Privacy by construction:
 * - no cookies; no IP address or browser string is stored;
 * - a visitor is recognised for one day by a keyed hash of IP, browser, site and the date, so not across days. The
 *   hash is pseudonymous (the instance holds the key, so it could re-derive it for a known IP and browser): it is
 *   kept at most one day, never linked to an account, and deleted the next day (the hourly 'visitors' purge);
 * - bots are not counted; browsers that ask not to be tracked are not counted (the script checks).
 * Days are days in the site's time zone (site setting `timeZone`, Europe/Amsterdam by default).
 */

/**
 * What one site stores per day: the distinct paths and the distinct referrer hosts. The rest is folded into `(other)`.
 * The caps are abuse control, not exact (N1, concurrency pass): each hit counts the day's rows and adds its own without
 * a lock, so hits arriving at the same moment can each see room and go over by a few, at most one per hit counted at
 * once. Locking a day's counts for every hit would make every view of a busy site wait on the others.
 */
export const MAX_PATHS_PER_DAY = 2000
export const MAX_REFERRERS_PER_DAY = 500
/** Distinct campaigns (source, medium and campaign together) one site stores per day (AN3), like referrer hosts. */
export const MAX_CAMPAIGNS_PER_DAY = 500
/** Distinct page pairs (from one page to another) one site stores per day (AN4), like paths. */
export const MAX_PAGE_PAIRS_PER_DAY = 2000
/**
 * Distinct values one site stores per day of each breakdown (AN5): the rest counts as `(other)`. Devices and countries
 * are bounded by what they can be; languages and not-found paths come from the page and can be forged, so they are capped.
 */
export const MAX_BREAKDOWN_VALUES_PER_DAY = { 'device': 3, 'country': 300, 'language': 200, 'not-found': 2000 } as const
type BreakdownKind = keyof typeof MAX_BREAKDOWN_VALUES_PER_DAY
/** The longest campaign parameter kept; longer ones are cut. */
export const MAX_CAMPAIGN_LENGTH = 100
/** Distinct goal and page pairs one site stores per day (AN1); a new pair past it counts on the goal's `(other)` page. */
export const MAX_GOAL_PAGES_PER_DAY = 2000
/**
 * How many goals an admin may define (AN1), which bounds the goal counts. Like the caps above it is not exact: goals
 * added at the very same moment may go over by a few.
 */
export const MAX_GOALS = 50
/** The row that holds what did not fit under the caps (not a path, not a host name). */
export const OTHER = '(other)'

const BOTS = /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|curl|wget|python|httpclient|facebookexternalhit/i

type Client = { ip: string | null, userAgent: string | null, origin?: string | null, acceptLanguage?: string | null }

/**
 * A view's campaign (AN3), or null without one: each parameter trimmed, in lower case (so `Newsletter` and
 * `newsletter` count together) and cut at `MAX_CAMPAIGN_LENGTH`. A value with `@` in it is dropped: it may be an email
 * address a mailing tool put in the link, and nothing about who is kept.
 */
export function campaignOf(utm: AnalyticsHit['utm']): { source: string, medium: string, campaign: string } | null {
  const clean = (value: string | undefined) => {
    const text = (value ?? '').trim().toLowerCase().slice(0, MAX_CAMPAIGN_LENGTH)
    return text.includes('@') ? '' : text
  }
  const found = { source: clean(utm?.source), medium: clean(utm?.medium), campaign: clean(utm?.campaign) }
  return found.source || found.medium || found.campaign ? found : null
}

/** A language tag's primary code in lower case (`en-GB` → `en`), or `''` when it isn't one. */
export function primaryLanguage(tag: string | null | undefined): string {
  const code = (tag ?? '').trim().split(/[-_;,]/)[0]!.toLowerCase()
  return /^[a-z]{2,3}$/.test(code) ? code : ''
}

/**
 * Where a page view or a goal counts, and on which path (cut at `?` or `#`, no trailing slash); null where it does not:
 * - SHADE's own site (no `site`): not for paths that are not the site's pages, nor when the request names an origin
 *   that is not the site's;
 * - another site (`site`, its key; decision 0018): only when the key is registered and the request comes from that
 *   site's origin (`origin`, the browser's `Origin` header).
 */
async function sourceOf(ctx: ServiceContext, sent: { path: string, site?: string | undefined }, origin: string | null | undefined) {
  const settings = await readSiteSettings(ctx.db)
  if (sent.site) {
    const [registered] = await ctx.db.select().from(analyticsSites).where(eq(analyticsSites.key, sent.site))
    if (!registered || !origin || origin !== registered.origin) return null
    const path = await countedPath(ctx, sent.path, false)
    return path ? { site: registered.id, path, ownHost: new URL(registered.origin).hostname.toLowerCase(), settings, missing: false } : null
  }
  const path = pagePath(sent.path)
  if (!path) return null
  // Beacons from the site carry its origin; a request without an Origin header is not refused (not a browser).
  const siteUrl = new URL(settings.siteUrl)
  if (origin && origin !== siteUrl.origin) return null
  // A path the site doesn't have is its not-found page (AN5): counted there only, not as a page view.
  return { site: '', path, ownHost: siteUrl.hostname.toLowerCase(), settings, missing: !(await isSitePath(ctx.db, path)) }
}

/**
 * A path as it is counted (cut at `?` or `#`, no trailing slash), or null where it never counts: not a path, or for
 * SHADE's own site (`own`) one of the site's tools.
 */
function pagePath(sent: string, own = true): string | null {
  const path = sent.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/'
  if (!path.startsWith('/')) return null
  if (own && /^\/(preview|account|pagefind|_astro|_server-islands)(\/|$)/.test(path)) return null
  return path
}

/**
 * A path as it counts, or null where it does not (`pagePath`). For SHADE's own site (`own`) only addresses the site
 * has (its published pages and item pages, `public_paths`), so scripted hits cannot add made-up paths; until the first
 * publish fills that list, every path counts.
 */
async function countedPath(ctx: ServiceContext, sent: string, own: boolean): Promise<string | null> {
  const path = pagePath(sent, own)
  if (!path || !own) return path
  return await isSitePath(ctx.db, path) ? path : null
}

/** Counts one view under a breakdown's value (AN5); a new value past the day's cap counts as `(other)`. */
async function countBreakdown(tx: DbOrTx, site: string, day: string, kind: BreakdownKind, value: string): Promise<void> {
  const [{ values, same }] = await tx.select({
    values: sql<number>`count(*)::int`,
    same: sql<number>`(count(*) filter (where ${analyticsBreakdowns.value} = ${value}))::int`
  }).from(analyticsBreakdowns).where(and(eq(analyticsBreakdowns.site, site), eq(analyticsBreakdowns.day, day), eq(analyticsBreakdowns.kind, kind), ne(analyticsBreakdowns.value, OTHER))) as [{ values: number, same: number }]
  const counted = same || values < MAX_BREAKDOWN_VALUES_PER_DAY[kind] ? value : OTHER
  await tx.insert(analyticsBreakdowns).values({ site, day, kind, value: counted, views: 1 })
    .onConflictDoUpdate({ target: [analyticsBreakdowns.site, analyticsBreakdowns.day, analyticsBreakdowns.kind, analyticsBreakdowns.value], set: { views: sql`${analyticsBreakdowns.views} + 1` } })
}

/**
 * The page of the same site a view came from (AN4), by its own referrer: a path that counts, other than the page
 * itself (a reload or a link within the page says nothing about the way through the site). Null otherwise.
 */
async function previousPage(ctx: ServiceContext, referrer: string | undefined, ownHost: string, path: string, own: boolean): Promise<string | null> {
  let url: URL
  try {
    url = new URL(referrer ?? '')
  } catch {
    return null
  }
  if (url.hostname.toLowerCase() !== ownHost) return null
  const from = await countedPath(ctx, url.pathname, own)
  return from && from !== path ? from : null
}

/**
 * Counts one page view. **Public**: no permission check. Ignored (without error) for bots, without a way to hash (no
 * vault), and where it does not count (`sourceOf`).
 */
export async function recordHit(ctx: ServiceContext, input: z.input<typeof AnalyticsHit>, client: Client, now = new Date()): Promise<void> {
  const hit = parseInput(AnalyticsHit, input)
  if (!ctx.vault || !client.userAgent || BOTS.test(client.userAgent)) return
  const source = await sourceOf(ctx, hit, client.origin)
  if (!source) return
  const { site, path, ownHost, settings } = source

  const day = localParts(now, settings.timeZone).date
  if (source.missing) {
    await ctx.db.transaction(tx => countBreakdown(tx, site, day, 'not-found', path))
    return
  }
  // Device, country and languages (AN5): only the class and the codes; the address is looked up here and not kept.
  const country = countryOf(client.ip)
  const page = primaryLanguage(hit.language)
  const preferred = primaryLanguage(client.acceptLanguage)
  const hash = ctx.vault.hash(`analytics|${site}|${day}|${client.ip ?? ''}|${client.userAgent}`)
  let referrer: string | null = null
  try {
    const host = hit.referrer ? new URL(hit.referrer).hostname.toLowerCase() : ''
    if (host && host !== ownHost) referrer = host.replace(/^www\./, '').slice(0, 253)
  } catch {
    // Not a URL: no referrer.
  }
  const campaign = campaignOf(hit.utm)
  const from = referrer ? null : await previousPage(ctx, hit.referrer, ownHost, path, !site)

  await ctx.db.transaction(async (tx) => {
    // A site deleted since it was read above leaves no counts behind (N2): its row is held (`key share`) until the hit
    // is counted, so a delete running now is waited for and then seen, and one starting later deletes this hit's counts.
    if (site) {
      const [still] = await tx.select({ id: analyticsSites.id }).from(analyticsSites).where(eq(analyticsSites.id, site)).for('key share')
      if (!still) return
    }
    // A new value over the day's cap is folded into `(other)`, so forged hits cannot grow the tables without limit.
    const [{ paths, known }] = await tx.select({
      paths: sql<number>`count(*)::int`,
      known: sql<number>`(count(*) filter (where ${analyticsDaily.path} = ${path}))::int`
    }).from(analyticsDaily).where(and(eq(analyticsDaily.site, site), eq(analyticsDaily.day, day), ne(analyticsDaily.path, ''), ne(analyticsDaily.path, OTHER))) as [{ paths: number, known: number }]
    const counted = known || paths < MAX_PATHS_PER_DAY ? path : OTHER
    const seen = async (scope: string) => (await tx.insert(analyticsSeen).values({ site, day, hash, path: scope }).onConflictDoNothing().returning()).length > 0
    for (const scope of ['', counted]) {
      const isNew = await seen(scope)
      await tx.insert(analyticsDaily).values({ site, day, path: scope, views: 1, visitors: isNew ? 1 : 0 })
        .onConflictDoUpdate({
          target: [analyticsDaily.site, analyticsDaily.day, analyticsDaily.path],
          set: { views: sql`${analyticsDaily.views} + 1`, visitors: sql`${analyticsDaily.visitors} + ${isNew ? 1 : 0}` }
        })
    }
    if (referrer) {
      const [{ hosts, same }] = await tx.select({
        hosts: sql<number>`count(*)::int`,
        same: sql<number>`(count(*) filter (where ${analyticsReferrers.host} = ${referrer}))::int`
      }).from(analyticsReferrers).where(and(eq(analyticsReferrers.site, site), eq(analyticsReferrers.day, day), ne(analyticsReferrers.host, OTHER))) as [{ hosts: number, same: number }]
      const host = same || hosts < MAX_REFERRERS_PER_DAY ? referrer : OTHER
      await tx.insert(analyticsReferrers).values({ site, day, host, views: 1 })
        .onConflictDoUpdate({ target: [analyticsReferrers.site, analyticsReferrers.day, analyticsReferrers.host], set: { views: sql`${analyticsReferrers.views} + 1` } })
    }
    if (hit.device) await countBreakdown(tx, site, day, 'device', hit.device)
    if (country) await countBreakdown(tx, site, day, 'country', country)
    if (page || preferred) await countBreakdown(tx, site, day, 'language', `${page}>${preferred}`)
    if (from) {
      // A new pair over the day's cap counts as `(other)` to `(other)`, so the pairs' total still adds up.
      const [{ pairs, same }] = await tx.select({
        pairs: sql<number>`count(*)::int`,
        same: sql<number>`(count(*) filter (where ${analyticsPaths.from} = ${from} and ${analyticsPaths.to} = ${counted}))::int`
      }).from(analyticsPaths).where(and(eq(analyticsPaths.site, site), eq(analyticsPaths.day, day), ne(analyticsPaths.from, OTHER))) as [{ pairs: number, same: number }]
      const pair = same || pairs < MAX_PAGE_PAIRS_PER_DAY ? { from, to: counted } : { from: OTHER, to: OTHER }
      await tx.insert(analyticsPaths).values({ site, day, ...pair, views: 1 })
        .onConflictDoUpdate({ target: [analyticsPaths.site, analyticsPaths.day, analyticsPaths.from, analyticsPaths.to], set: { views: sql`${analyticsPaths.views} + 1` } })
    }
    if (campaign) {
      // A new campaign over the day's cap counts as `(other)`, as referrer hosts do.
      const [{ campaigns, same }] = await tx.select({
        campaigns: sql<number>`count(*)::int`,
        same: sql<number>`(count(*) filter (where ${analyticsCampaigns.source} = ${campaign.source} and ${analyticsCampaigns.medium} = ${campaign.medium} and ${analyticsCampaigns.campaign} = ${campaign.campaign}))::int`
      }).from(analyticsCampaigns).where(and(eq(analyticsCampaigns.site, site), eq(analyticsCampaigns.day, day), ne(analyticsCampaigns.source, OTHER))) as [{ campaigns: number, same: number }]
      const counted = same || campaigns < MAX_CAMPAIGNS_PER_DAY ? campaign : { source: OTHER, medium: '', campaign: '' }
      await tx.insert(analyticsCampaigns).values({ site, day, ...counted, views: 1 })
        .onConflictDoUpdate({
          target: [analyticsCampaigns.site, analyticsCampaigns.day, analyticsCampaigns.source, analyticsCampaigns.medium, analyticsCampaigns.campaign],
          set: { views: sql`${analyticsCampaigns.views} + 1` }
        })
    }
    if (site) await tx.update(analyticsSites).set({ lastHitAt: now }).where(eq(analyticsSites.id, site))
    // Yesterday's hashes are deleted by the hourly 'visitors' purge (plugin.ts), not here: a delete across every site on
    // each hit made the first hits after midnight wait on each other.
  })
}

/**
 * Counts one goal reached on a page (AN1). **Public**: no permission check. NOT_FOUND for a goal the admin has not
 * defined, so a site cannot add names of its own. Otherwise ignored (without error) like a page view: for bots and
 * where it does not count (`sourceOf`). Only a count per goal, page and day is kept: no hash, nothing about who.
 */
export async function recordEvent(ctx: ServiceContext, input: z.input<typeof AnalyticsEvent>, client: Pick<Client, 'userAgent' | 'origin'>, now = new Date()): Promise<void> {
  const event = parseInput(AnalyticsEvent, input)
  const [defined] = await ctx.db.select({ name: analyticsGoals.name }).from(analyticsGoals).where(eq(analyticsGoals.name, event.goal))
  if (!defined) throw notFound('Unknown goal')
  if (!client.userAgent || BOTS.test(client.userAgent)) return
  const source = await sourceOf(ctx, event, client.origin)
  if (!source || source.missing) return
  const { site, path, settings } = source
  const day = localParts(now, settings.timeZone).date

  await ctx.db.transaction(async (tx) => {
    // A site or goal deleted since it was read leaves no counts behind, as for hits (N2): both rows are held
    // (`key share`) until the count is in.
    if (site) {
      const [still] = await tx.select({ id: analyticsSites.id }).from(analyticsSites).where(eq(analyticsSites.id, site)).for('key share')
      if (!still) return
    }
    const [goal] = await tx.select({ name: analyticsGoals.name }).from(analyticsGoals).where(eq(analyticsGoals.name, event.goal)).for('key share')
    if (!goal) return
    // A new goal and page pair over the day's cap counts on the goal's `(other)` page, so the goal's total still adds up.
    const [{ pairs, known }] = await tx.select({
      pairs: sql<number>`count(*)::int`,
      known: sql<number>`(count(*) filter (where ${analyticsGoalsDaily.goal} = ${event.goal} and ${analyticsGoalsDaily.path} = ${path}))::int`
    }).from(analyticsGoalsDaily).where(and(eq(analyticsGoalsDaily.site, site), eq(analyticsGoalsDaily.day, day), ne(analyticsGoalsDaily.path, OTHER))) as [{ pairs: number, known: number }]
    const counted = known || pairs < MAX_GOAL_PAGES_PER_DAY ? path : OTHER
    await tx.insert(analyticsGoalsDaily).values({ site, day, goal: event.goal, path: counted, count: 1 })
      .onConflictDoUpdate({
        target: [analyticsGoalsDaily.site, analyticsGoalsDaily.day, analyticsGoalsDaily.goal, analyticsGoalsDaily.path],
        set: { count: sql`${analyticsGoalsDaily.count} + 1` }
      })
  })
}

/**
 * Page views, visitors, top pages and referrers of the last 7, 30 or 90 days, of SHADE's own site or a registered
 * one (`site`). Permission `content.read`. NOT_FOUND for an unknown site.
 */
export async function getAnalytics(ctx: ServiceContext, query: z.input<typeof AnalyticsQuery>, now = new Date()): Promise<AnalyticsReport> {
  assertCan(ctx.actor, 'content.read')
  const { days, registered, site, from } = await periodOf(ctx, parseInput(AnalyticsQuery, query), now)
  const inPeriod = and(eq(analyticsDaily.site, site), gte(analyticsDaily.day, from))

  const inGoalPeriod = and(eq(analyticsGoalsDaily.site, site), gte(analyticsGoalsDaily.day, from))
  // Each goal's most frequent pages, at most 10 per goal, ranked in the database.
  const ranked = ctx.db.select({
    goal: analyticsGoalsDaily.goal,
    path: analyticsGoalsDaily.path,
    count: sql<number>`sum(${analyticsGoalsDaily.count})::int`.as('count'),
    rank: sql<number>`row_number() over (partition by ${analyticsGoalsDaily.goal} order by sum(${analyticsGoalsDaily.count}) desc, ${analyticsGoalsDaily.path})`.as('rank')
  }).from(analyticsGoalsDaily).where(inGoalPeriod).groupBy(analyticsGoalsDaily.goal, analyticsGoalsDaily.path).as('ranked')

  // Each breakdown's values in the period, most viewed first, at most 20 (all three devices).
  const breakdown = (kind: BreakdownKind) => ctx.db.select({ value: analyticsBreakdowns.value, views: sql<number>`sum(${analyticsBreakdowns.views})::int` })
    .from(analyticsBreakdowns).where(and(eq(analyticsBreakdowns.site, site), eq(analyticsBreakdowns.kind, kind), gte(analyticsBreakdowns.day, from)))
    .groupBy(analyticsBreakdowns.value).orderBy(desc(sql`sum(${analyticsBreakdowns.views})`), asc(analyticsBreakdowns.value)).limit(20)

  const [totals, pages, referrers, campaigns, paths, devices, countries, languages, missing, goals, goalDays, goalPages] = await Promise.all([
    ctx.db.select({ day: analyticsDaily.day, views: analyticsDaily.views, visitors: analyticsDaily.visitors })
      .from(analyticsDaily).where(and(inPeriod, eq(analyticsDaily.path, ''))),
    ctx.db.select({
      path: analyticsDaily.path,
      views: sql<number>`sum(${analyticsDaily.views})::int`,
      visitors: sql<number>`sum(${analyticsDaily.visitors})::int`
    }).from(analyticsDaily).where(and(inPeriod, ne(analyticsDaily.path, '')))
      .groupBy(analyticsDaily.path).orderBy(desc(sql`sum(${analyticsDaily.views})`)).limit(20),
    ctx.db.select({ host: analyticsReferrers.host, views: sql<number>`sum(${analyticsReferrers.views})::int` })
      .from(analyticsReferrers).where(and(eq(analyticsReferrers.site, site), gte(analyticsReferrers.day, from)))
      .groupBy(analyticsReferrers.host).orderBy(desc(sql`sum(${analyticsReferrers.views})`)).limit(10),
    ctx.db.select({
      source: analyticsCampaigns.source,
      medium: analyticsCampaigns.medium,
      campaign: analyticsCampaigns.campaign,
      views: sql<number>`sum(${analyticsCampaigns.views})::int`
    }).from(analyticsCampaigns).where(and(eq(analyticsCampaigns.site, site), gte(analyticsCampaigns.day, from)))
      .groupBy(analyticsCampaigns.source, analyticsCampaigns.medium, analyticsCampaigns.campaign)
      .orderBy(desc(sql`sum(${analyticsCampaigns.views})`), asc(analyticsCampaigns.source), asc(analyticsCampaigns.medium), asc(analyticsCampaigns.campaign)).limit(20),
    ctx.db.select({ from: analyticsPaths.from, to: analyticsPaths.to, views: sql<number>`sum(${analyticsPaths.views})::int` })
      .from(analyticsPaths).where(and(eq(analyticsPaths.site, site), gte(analyticsPaths.day, from)))
      .groupBy(analyticsPaths.from, analyticsPaths.to)
      .orderBy(desc(sql`sum(${analyticsPaths.views})`), asc(analyticsPaths.from), asc(analyticsPaths.to)).limit(20),
    breakdown('device'),
    breakdown('country'),
    breakdown('language'),
    breakdown('not-found'),
    ctx.db.select({ name: analyticsGoals.name }).from(analyticsGoals).orderBy(asc(analyticsGoals.name)),
    ctx.db.select({ goal: analyticsGoalsDaily.goal, day: analyticsGoalsDaily.day, count: sql<number>`sum(${analyticsGoalsDaily.count})::int` })
      .from(analyticsGoalsDaily).where(inGoalPeriod).groupBy(analyticsGoalsDaily.goal, analyticsGoalsDaily.day),
    ctx.db.select({ goal: ranked.goal, path: ranked.path, count: ranked.count }).from(ranked).where(lte(ranked.rank, 10)).orderBy(asc(ranked.rank))
  ])

  const byDay = new Map(totals.map(row => [row.day, row]))
  const daily = Array.from({ length: days }, (_, index) => {
    const day = addDays(from, index)
    const row = byDay.get(day)
    return { day, views: row?.views ?? 0, visitors: row?.visitors ?? 0 }
  })
  return {
    site: registered ? { id: registered.id, name: registered.name } : null,
    days,
    // Visitors per day add up: someone who came on two days counts twice (they are not recognised across days).
    totals: { views: daily.reduce((sum, row) => sum + row.views, 0), visitors: daily.reduce((sum, row) => sum + row.visitors, 0) },
    daily,
    pages,
    referrers,
    campaigns,
    paths,
    devices: devices.map(({ value, views }) => ({ device: value, views })),
    countries: countries.map(({ value, views }) => ({ country: value, views })),
    countryData: COUNTRY_DATA.month,
    languages: languages.map(({ value, views }) => {
      const [page = '', preferred = ''] = value === OTHER ? [OTHER, OTHER] : value.split('>')
      return { page, preferred, views }
    }),
    notFound: missing.map(({ value, views }) => ({ path: value, views })),
    // A deleted goal's counts go with it, so the defined goals are all there is.
    goals: goals.map(({ name }) => {
      const perDay = new Map(goalDays.filter(row => row.goal === name).map(row => [row.day, row.count]))
      const goalDaily = daily.map(row => perDay.get(row.day) ?? 0)
      return {
        name,
        count: goalDaily.reduce((sum, value) => sum + value, 0),
        daily: goalDaily,
        pages: goalPages.filter(row => row.goal === name).map(({ path, count }) => ({ path, count }))
      }
    })
  }
}

/** The site a report is of (NOT_FOUND for an unknown one) and the first day of its period, in the site's time zone. */
async function periodOf(ctx: ServiceContext, { days, site: siteId }: z.output<typeof AnalyticsQuery>, now: Date) {
  const [registered] = siteId ? await ctx.db.select().from(analyticsSites).where(eq(analyticsSites.id, siteId)) : []
  if (siteId && !registered) throw notFound('Site not found')
  const today = localParts(now, (await readSiteSettings(ctx.db)).timeZone).date
  return { days, registered, site: registered?.id ?? '', from: addDays(today, -(days - 1)) }
}

/**
 * Page pairs (AN4) of the last 7, 30 or 90 days, most viewed first, at most 50: all, or only those from or to one page
 * (`from`, `to`, cut and trimmed as a page view's path). Permission `content.read`. NOT_FOUND for an unknown site.
 */
export async function getPagePaths(ctx: ServiceContext, query: z.input<typeof PagePathsQuery>, now = new Date()): Promise<{ from: string, to: string, views: number }[]> {
  assertCan(ctx.actor, 'content.read')
  const input = parseInput(PagePathsQuery, query)
  const { site, from } = await periodOf(ctx, input, now)
  const page = (sent: string | undefined) => (sent === undefined ? undefined : pagePath(sent, false) ?? sent)
  const [fromPage, toPage] = [page(input.from), page(input.to)]
  return ctx.db.select({ from: analyticsPaths.from, to: analyticsPaths.to, views: sql<number>`sum(${analyticsPaths.views})::int` })
    .from(analyticsPaths)
    .where(and(eq(analyticsPaths.site, site), gte(analyticsPaths.day, from), fromPage ? eq(analyticsPaths.from, fromPage) : undefined, toPage ? eq(analyticsPaths.to, toPage) : undefined))
    .groupBy(analyticsPaths.from, analyticsPaths.to)
    .orderBy(desc(sql`sum(${analyticsPaths.views})`), asc(analyticsPaths.from), asc(analyticsPaths.to)).limit(50)
}

// ── Other sites (decision 0018) ─────────────────────────────────────────────────────────────────────────────

type SiteRow = typeof analyticsSites.$inferSelect

function siteOf(row: SiteRow, apiUrl: string | undefined): AnalyticsSite {
  const script = `${(apiUrl ?? '').replace(/\/+$/, '')}/api/v1/user/analytics/script.js`
  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    key: row.key,
    snippet: `<script defer src="${script}" data-site="${row.key}"></script>`,
    createdAt: row.createdAt.toISOString(),
    lastHitAt: row.lastHitAt?.toISOString() ?? null
  }
}

/** The sites whose page views SHADE counts besides its own. Permission `content.read`. */
export async function listAnalyticsSites(ctx: ServiceContext): Promise<AnalyticsSite[]> {
  assertCan(ctx.actor, 'content.read')
  const rows = await ctx.db.select().from(analyticsSites).orderBy(asc(analyticsSites.name))
  return rows.map(row => siteOf(row, ctx.apiUrl))
}

/**
 * Registers another site: its name and address (only the origin is kept), with a new key for its script tag.
 * Permission `settings.update`. CONFLICT when the address is registered already. Audit `settings.update`.
 */
export async function createAnalyticsSite(ctx: ServiceContext, input: z.input<typeof CreateAnalyticsSiteInput>): Promise<AnalyticsSite> {
  assertCan(ctx.actor, 'settings.update')
  const { name, address } = parseInput(CreateAnalyticsSiteInput, input)
  const origin = new URL(address).origin
  const [taken] = await ctx.db.select({ id: analyticsSites.id }).from(analyticsSites).where(eq(analyticsSites.origin, origin))
  if (taken) throw conflict('This site is counted already')
  const row = await ctx.db.transaction(async (tx) => {
    const [created] = await tx.insert(analyticsSites).values({ name, origin, key: `site_${randomBytes(12).toString('base64url')}`, createdBy: teamMemberIdOf(ctx) }).returning()
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'analytics_site', targetId: created!.id, summary: `Started counting page views of ${name} (${origin})` })
    return created!
  })
  return siteOf(row, ctx.apiUrl)
}

/** Stops counting a site and deletes its counts. Permission `settings.update`. NOT_FOUND. Audit `settings.update`. */
export async function deleteAnalyticsSite(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  if (!z.uuid().safeParse(id).success) throw notFound('Site not found')
  await ctx.db.transaction(async (tx) => {
    const [deleted] = await tx.delete(analyticsSites).where(eq(analyticsSites.id, id)).returning()
    if (!deleted) throw notFound('Site not found')
    for (const table of [analyticsDaily, analyticsSeen, analyticsReferrers, analyticsCampaigns, analyticsPaths, analyticsBreakdowns, analyticsGoalsDaily]) await tx.delete(table).where(eq(table.site, id))
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'analytics_site', targetId: id, summary: `Stopped counting page views of ${deleted.name} and deleted its counts` })
  })
}

// ── Goals (AN1) ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Defines a goal the sites may report, by the name they send. Permission `settings.update`. CONFLICT when it exists
 * already; VALIDATION past `MAX_GOALS`. Audit `settings.update`.
 */
export async function createAnalyticsGoal(ctx: ServiceContext, input: z.input<typeof CreateAnalyticsGoalInput>): Promise<{ name: string }> {
  assertCan(ctx.actor, 'settings.update')
  const { name } = parseInput(CreateAnalyticsGoalInput, input)
  const [{ total }] = await ctx.db.select({ total: count() }).from(analyticsGoals) as [{ total: number }]
  if (total >= MAX_GOALS) throw validation('At most 50 goals')
  await ctx.db.transaction(async (tx) => {
    const [created] = await tx.insert(analyticsGoals).values({ name, createdBy: teamMemberIdOf(ctx) }).onConflictDoNothing().returning()
    if (!created) throw conflict('This goal is counted already')
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'analytics_goal', targetId: name, summary: `Started counting the goal ${name}` })
  })
  return { name }
}

/** Stops counting a goal and deletes its counts, of every site. Permission `settings.update`. NOT_FOUND. Audit `settings.update`. */
export async function deleteAnalyticsGoal(ctx: ServiceContext, name: string): Promise<void> {
  assertCan(ctx.actor, 'settings.update')
  await ctx.db.transaction(async (tx) => {
    const [deleted] = await tx.delete(analyticsGoals).where(eq(analyticsGoals.name, name)).returning()
    if (!deleted) throw notFound('Goal not found')
    await tx.delete(analyticsGoalsDaily).where(eq(analyticsGoalsDaily.goal, name))
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'analytics_goal', targetId: name, summary: `Stopped counting the goal ${name} and deleted its counts` })
  })
}
