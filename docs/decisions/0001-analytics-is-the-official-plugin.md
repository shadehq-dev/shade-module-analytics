# 0001 — Analytics is the official plugin

**Status: Accepted** (points accepted from 21 October 2026; moved from SHADE's records on 27 November 2026). Built. Core's part, that analytics is this official plugin and that its counting waits for consent when the owner asks for it, is SHADE's [0017](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0017-privacy-and-the-european-market.md) point 7. Changes: [history](history/0001.md).

## Context
Analytics was a core service (old 0012, old 0025) and became the official plugin `analytics` (old 0047 point 5). The
points below were the plugin's part of SHADE's [0017](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0017-privacy-and-the-european-market.md) point 7 (before
26 November 2026, 0018 point 7) until 27 November 2026, moved word for word and numbered from 1; SHADE's index maps
them. Core keeps the rule they rest on: without the plugin there is no counting and no script on the site, and a site
part that needs consent waits for it through core's banner.

## Decision
1. No cookies; no IP address or browser string stored. A visitor is recognised within one day only, by a keyed hash of
   IP, browser and date (`analytics_seen`), deleted the next day; visitors add up per day.
2. Bots, Do Not Track and Global Privacy Control are respected (the script doesn't send), as are the site's own paths
   (`/preview`, `/account`). Only addresses the site has are counted, once it knows them.
3. Stored: views and visitors per day and path (`analytics_daily`) and referring hosts per day
   (`analytics_referrers`), in the site's time zone.
4. **Goals** (batch AN1, 17 November 2026): the admin keeps a list of goal names (`analytics_goals`, at most 50),
   and a site reports one reached through `POST /api/v1/user/analytics/event` (a goal and a path), under the same
   rules and rate limit as a hit. Stored: a count per site, day, goal and page (`analytics_goals_daily`), at most
   2,000 goal–page pairs per site and day (the rest counted on the goal's `(other)` page). A goal counts how often
   something happened, never who: it doesn't touch the day's visitor hash. Unlike `/hit`, `/event` answers 404 for
   a goal not on the list and 400 for a malformed body, so a site's wiring mistakes show. Removing a goal deletes
   its counts; the retention purge and deleting a site cover them. The head part and other sites' script send a goal
   when an element with `data-goal`, or one inside it, is clicked, with the page's path, as a beacon (batch AN2); the
   plugin gives the website editor *Counted button* and *Counted link* for it. Nothing more is stored.
5. **Campaigns** (batch AN3): a hit carries the page address's `utm_source`, `utm_medium` and `utm_campaign`, and
   nothing else of its query. Stored: views per site, day, source, medium and campaign (`analytics_campaigns`), each
   value in lower case and at most 100 characters, a value with `@` dropped (it may be an email address), at most
   500 campaigns per site and day (the rest under `(other)`). No visitors: a campaign is never joined to the day's
   hash.
6. **Page paths** (batch AN4): when a hit's own referrer is another counted page of the same site, the pair is
   counted. Stored: views per site, day, from-page and to-page (`analytics_paths`), at most 2,000 pairs per site and
   day (the rest under `(other)`). Each view stands alone: pairs are never chained into a visitor's route, and never
   joined to the day's hash.
7. **Devices, countries, languages and not-found pages** (batch AN5): per site and day, each counted alone
   (`analytics_breakdowns`, never combined with each other or the day's hash): the device class (phone, tablet or
   desktop, worked out in the browser; only the class is sent); the country, as its two-letter code only, looked up
   on the instance in DB-IP's IP to Country Lite (CC BY 4.0, shipped with the plugin and updated with its releases,
   credited in its NOTICE and on its screen; no outside service, no region or city, the address not kept); the
   page's language with the visitor's preferred one (primary codes, from `Accept-Language`); and own-site views of
   paths the site doesn't have, by path, as not-found pages instead of page views. Caps: 200 language pairs and
   2,000 missing paths per site and day.
8. **For AI assistants** (batch AN6): three read-only MCP tools (`analytics_summary`, `analytics_goals`,
   `analytics_paths`), `safe-for-ai`, gated by the plugin's `analytics.read` (granted to `ai`) and reading through the
   same services as the screen (`content.read`). They give the counts above and nothing else: no visitor hash, nothing
   about a person.
9. **Other sites:** admins register a site (a name and its address) and get a site key and a script tag
   (`<script defer src="https://<instance>/api/v1/user/analytics/script.js" data-site="<key>">`). A hit counts only
   when its `Origin` is the registered site's. The screen shows one site at a time.
10. Its routes are on the user API (`/api/v1/user/analytics/hit`, `event`, `script.js`); the hit route answers 204
    whatever the body, only its rate limit answers 429. Its beacon is rendered through the plugins' head part and
    hashed by the Content-Security-Policy like any inline script; `script.js` is a cross-origin public route.
11. Its tables are in its own migrations (the registered sites in `analytics_sites`); reading needs `content.read`
    and managing `settings.update` (core actions).
12. **Its screen** (`/plugins/analytics/analytics`, a sidebar entry for those with `content.read`): totals, a daily
    chart, the top pages and the top referrers over 7, 30 or 90 days, one site at a time. The team's routes for it are
    the plugin's session routes under `/api/packages/analytics/…` (`/report`, `/sites`).
13. **Its legal basis** (16 November 2026, batch B3d, Dimitri). SHADE's position: counting needs no consent under the
    Telecommunicatiewet, article 11.7a, the Dutch form of the ePrivacy Directive's article 5(3), because nothing is
    stored on or read from the visitor's device: no cookie, no local storage, and the request is one the page makes
    anyway. The one-day keyed hash of IP address, browser and date is personal data for a day, processed on legitimate
    interest (GDPR article 6(1)(f)): knowing which pages are used is a real interest of the site owner; counting
    needs only that day's hash, never the address or the browser string; it is gone the next day and is never
    combined across days or sites; the visitor expects a site to know its visits, and Do Not Track and Global Privacy
    Control stop it. The risk is named too: the EDPB's Guidelines 2/2023 on the technical scope of article 5(3) read
    the rule more widely, and techniques that recognise a device without storing anything on it, as fingerprinting
    does, can count. So the site owner confirms the position with their own counsel, and the plugin has a setting,
    *Ask for consent* (`askConsent`, off by default), that puts its counting behind the category `analytics.statistics`
    through `consent.askWhen` ([0017](https://github.com/shadehq-dev/shade/blob/main/docs/decisions/0017-privacy-and-the-european-market.md) point 6): while it is on, nothing is counted until a visitor allows it.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Analytics identifying or following a visitor | No cookie, no IP or browser string stored; a daily keyed hash deleted the next day | `plugins/analytics/test/server/analytics.test.ts`: "counts views, and visitors once a day, without keeping who they are"; `plugins/analytics/e2e/site/analytics.spec.ts`: "counts a page view without cookies" |
| Another site's page counting hits under a registered site's key | A hit counts only when its `Origin` is the registered site's | `analytics.test.ts`: "counts another site registered with a key, only from its own address (decision 0017)" |
| Made-up paths filling the analytics tables | Only addresses the site has are counted; bots and the site's own tools ignored | `analytics.test.ts`: "counts only addresses the site has, once it knows them", "ignores bots and the site's own tools" |

## Revisit when
- A regulator or court settles whether recognising a visitor without storing anything needs consent (point 13).
