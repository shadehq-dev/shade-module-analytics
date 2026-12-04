import { and, eq, gte } from 'drizzle-orm'
import { localParts, readSiteSettings, type ServiceContext } from '@shadestack/module-sdk/server'
import { analyticsDaily } from '../server/analytics.sql.ts'
import { recordHit } from '../server/analytics.ts'

/*
 * Development only: sample page views for a local instance's screenshots (the SHADE workspace's `pnpm
 * screenshots:sample`). Never imported by module.ts, so not in the module's package. Each view is counted the way a
 * visitor's is, through `recordHit`, on the day it is dated: the daily totals per page and the site's total (the
 * `path=''` rows the dashboard reads) come out as they would. No row is written directly.
 */

const BROWSERS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0'
]
const REFERRERS = ['https://www.google.com/', 'https://duckduckgo.com/', 'https://www.bing.com/', 'https://www.instagram.com/']

/** The same numbers every run: a small linear congruential generator. */
function numbers(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

/**
 * Page views on SHADE's own site for each of the `days` days before today (in the site's time zone): a few dozen
 * visitors a day, more on weekdays, each opening one to three of `paths` (the site's own pages: others are not
 * counted), some coming from a search engine. A day that already has views is left alone, so a second run adds
 * nothing. `ctx`: this module's context. Answers how many views it counted.
 */
export async function seedSampleViews(ctx: ServiceContext, options: { paths: readonly string[], days?: number }, now = new Date()): Promise<{ days: number, views: number }> {
  const { timeZone } = await readSiteSettings(ctx.db)
  const span = options.days ?? 30
  const first = new Date(now.getTime() - span * 86_400_000)
  const counted = new Set((await ctx.db.select({ day: analyticsDaily.day }).from(analyticsDaily)
    .where(and(eq(analyticsDaily.site, ''), eq(analyticsDaily.path, ''), gte(analyticsDaily.day, localParts(first, timeZone).date)))).map(row => row.day))

  let days = 0
  let views = 0
  for (let back = span; back >= 1; back--) {
    // Midday, so the date is the same in every time zone near the site's.
    const at = new Date(now.getTime() - back * 86_400_000)
    at.setUTCHours(12, 0, 0, 0)
    const day = localParts(at, timeZone).date
    if (counted.has(day)) continue
    const random = numbers(Number(day.replaceAll('-', '')))
    const weekend = [0, 6].includes(at.getUTCDay())
    const visitors = Math.round((weekend ? 18 : 30) + random() * 20 + (span - back) * 0.6)
    for (let visitor = 0; visitor < visitors; visitor++) {
      const client = { ip: `192.0.2.${visitor % 250}`, userAgent: BROWSERS[visitor % BROWSERS.length]!, origin: null }
      const pages = 1 + Math.floor(random() * 3)
      for (let page = 0; page < pages; page++) {
        // The home page most often, then the others.
        const path = page === 0 && random() < 0.55 ? options.paths[0]! : options.paths[Math.floor(random() * options.paths.length)]!
        const referrer = page === 0 && random() < 0.4 ? REFERRERS[Math.floor(random() * REFERRERS.length)] : undefined
        await recordHit(ctx, { path, ...(referrer ? { referrer } : {}) }, client, at)
        views++
      }
    }
    days++
  }
  return { days, views }
}
