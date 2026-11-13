import { randomBytes } from 'node:crypto'
import { and, asc, count, desc, eq, gte, ne, sql } from 'drizzle-orm'
import * as z from 'zod'
import { addDays, assertCan, conflict, localParts, notFound, parseInput, isSitePath, readSiteSettings, recordAudit, type ServiceContext, teamMemberIdOf } from '@shadestack/plugin-sdk/server'
import { AnalyticsHit, AnalyticsQuery, CreateAnalyticsSiteInput, type AnalyticsReport, type AnalyticsSite } from '../shared/analytics.ts'
import { analyticsDaily, analyticsReferrers, analyticsSeen, analyticsSites } from './analytics.sql.ts'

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
/** The row that holds what did not fit under the caps (not a path, not a host name). */
export const OTHER = '(other)'

const BOTS = /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|curl|wget|python|httpclient|facebookexternalhit/i

/**
 * Counts one page view. **Public**: no permission check. Ignored (without error) for bots and without a way to hash
 * (no vault), and:
 * - SHADE's own site (no `site`): for paths that are not the site's pages, and when the request names an origin that is
 *   not the site's;
 * - another site (`site`, its key; decision 0018): unless the key is registered and the request comes from that
 *   site's origin (`client.origin`, the browser's `Origin` header).
 */
export async function recordHit(ctx: ServiceContext, input: z.input<typeof AnalyticsHit>, client: { ip: string | null, userAgent: string | null, origin?: string | null }, now = new Date()): Promise<void> {
  const hit = parseInput(AnalyticsHit, input)
  if (!ctx.vault || !client.userAgent || BOTS.test(client.userAgent)) return
  const path = hit.path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/'
  if (!path.startsWith('/')) return

  const settings = await readSiteSettings(ctx.db)
  let site = ''
  let ownHost: string
  if (hit.site) {
    const [registered] = await ctx.db.select().from(analyticsSites).where(eq(analyticsSites.key, hit.site))
    if (!registered || !client.origin || client.origin !== registered.origin) return
    site = registered.id
    ownHost = new URL(registered.origin).hostname.toLowerCase()
  } else {
    if (/^\/(preview|account|pagefind|_astro|_server-islands)(\/|$)/.test(path)) return
    // Only addresses the site has (its published pages and item pages, `public_paths`): scripted hits cannot add
    // made-up paths. Until the first publish fills that list, every path counts.
    if (!(await isSitePath(ctx.db, path))) return
    // Beacons from the site carry its origin; a request without an Origin header is not refused (not a browser).
    const siteUrl = new URL(settings.siteUrl)
    if (client.origin && client.origin !== siteUrl.origin) return
    ownHost = siteUrl.hostname.toLowerCase()
  }

  const day = localParts(now, settings.timeZone).date
  const hash = ctx.vault.hash(`analytics|${site}|${day}|${client.ip ?? ''}|${client.userAgent}`)
  let referrer: string | null = null
  try {
    const host = hit.referrer ? new URL(hit.referrer).hostname.toLowerCase() : ''
    if (host && host !== ownHost) referrer = host.replace(/^www\./, '').slice(0, 253)
  } catch {
    // Not a URL: no referrer.
  }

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
    if (site) await tx.update(analyticsSites).set({ lastHitAt: now }).where(eq(analyticsSites.id, site))
    // Yesterday's hashes are deleted by the hourly 'visitors' purge (plugin.ts), not here: a delete across every site on
    // each hit made the first hits after midnight wait on each other.
  })
}

/**
 * Page views, visitors, top pages and referrers of the last 7, 30 or 90 days, of SHADE's own site or a registered
 * one (`site`). Permission `content.read`. NOT_FOUND for an unknown site.
 */
export async function getAnalytics(ctx: ServiceContext, query: z.input<typeof AnalyticsQuery>, now = new Date()): Promise<AnalyticsReport> {
  assertCan(ctx.actor, 'content.read')
  const { days, site: siteId } = parseInput(AnalyticsQuery, query)
  const [registered] = siteId ? await ctx.db.select().from(analyticsSites).where(eq(analyticsSites.id, siteId)) : []
  if (siteId && !registered) throw notFound('Site not found')
  const site = registered?.id ?? ''
  const today = localParts(now, (await readSiteSettings(ctx.db)).timeZone).date
  const from = addDays(today, -(days - 1))
  const inPeriod = and(eq(analyticsDaily.site, site), gte(analyticsDaily.day, from))

  const [totals, pages, referrers] = await Promise.all([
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
      .groupBy(analyticsReferrers.host).orderBy(desc(sql`sum(${analyticsReferrers.views})`)).limit(10)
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
    referrers
  }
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
    for (const table of [analyticsDaily, analyticsSeen, analyticsReferrers]) await tx.delete(table).where(eq(table.site, id))
    await recordAudit(tx, ctx, { action: 'settings.update', targetType: 'analytics_site', targetId: id, summary: `Stopped counting page views of ${deleted.name} and deleted its counts` })
  })
}
