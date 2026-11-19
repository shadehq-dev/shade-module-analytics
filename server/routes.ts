import { parseInput, type PluginRoute } from '@shadestack/plugin-sdk/server'
import { AnalyticsEvent, AnalyticsHit, AnalyticsQuery, CreateAnalyticsGoalInput, CreateAnalyticsSiteInput } from '../shared/analytics.ts'
import { createAnalyticsGoal, createAnalyticsSite, deleteAnalyticsGoal, deleteAnalyticsSite, getAnalytics, listAnalyticsSites, recordEvent, recordHit } from './analytics.ts'
import { SCRIPT } from './script.ts'

const noContent = () => new Response(null, { status: 204 })

/**
 * Thin: parse, call the service, answer. `public` routes are served at /api/v1/account/analytics/* (the site's head
 * part and other sites' script tags), the rest at /api/plugins/analytics/* (the admin).
 */
export const routes: PluginRoute[] = [
  {
    // A page view. Sent with sendBeacon as text, so no CORS preflight. Answers 204 whatever the body (a malformed one
    // is ignored, not an error); 429 only when rate-limited. Another site's hits count only from its own origin.
    method: 'POST',
    path: '/hit',
    auth: 'public',
    rateLimit: { limit: 120, windowMs: 60_000, key: 'ip' },
    handler: async (ctx, request) => {
      const parsed = AnalyticsHit.safeParse(request.body)
      if (parsed.success) {
        await recordHit(ctx, parsed.data, { ip: request.ip, userAgent: request.headers['account-agent'] ?? null, origin: request.headers.origin ?? null, acceptLanguage: request.headers['accept-language'] ?? null })
      }
      return noContent()
    }
  },
  {
    // A goal reached on a page (AN1), sent like a page view (a beacon as text, no preflight) and rate-limited like it.
    // Unlike a page view it says when it is refused, so a site's mistakes show up: 400 for a malformed body, 404 for a
    // goal the admin has not defined. 204 otherwise, counted or not (bots, another origin, a path the site lacks).
    method: 'POST',
    path: '/event',
    auth: 'public',
    rateLimit: { limit: 120, windowMs: 60_000, key: 'ip' },
    handler: async (ctx, request) => {
      await recordEvent(ctx, parseInput(AnalyticsEvent, request.body), { userAgent: request.headers['account-agent'] ?? null, origin: request.headers.origin ?? null })
      return noContent()
    }
  },
  {
    // The script other sites include (decision 0018), loadable from their pages, and kept by browsers for an hour: SHADE
    // sets Cache-Control from `cache` (decision 0010 point 22).
    method: 'GET',
    path: '/script.js',
    auth: 'public',
    crossOrigin: true,
    rateLimit: { limit: 600, windowMs: 60_000, key: 'ip' },
    cache: { maxAgeSeconds: 3600 },
    handler: async () => new Response(SCRIPT, { headers: { 'content-type': 'text/javascript; charset=utf-8' } })
  },
  {
    method: 'GET',
    path: '/report',
    handler: (ctx, request) => getAnalytics(ctx, parseInput(AnalyticsQuery, request.query))
  },
  {
    method: 'GET',
    path: '/sites',
    handler: ctx => listAnalyticsSites(ctx)
  },
  {
    method: 'POST',
    path: '/sites',
    handler: (ctx, request) => createAnalyticsSite(ctx, parseInput(CreateAnalyticsSiteInput, request.body))
  },
  {
    method: 'DELETE',
    path: '/sites/:id',
    handler: async (ctx, request) => {
      await deleteAnalyticsSite(ctx, request.params.id ?? '')
      return noContent()
    }
  },
  {
    method: 'POST',
    path: '/goals',
    handler: (ctx, request) => createAnalyticsGoal(ctx, parseInput(CreateAnalyticsGoalInput, request.body))
  },
  {
    method: 'DELETE',
    path: '/goals/:name',
    handler: async (ctx, request) => {
      await deleteAnalyticsGoal(ctx, request.params.name ?? '')
      return noContent()
    }
  }
]
