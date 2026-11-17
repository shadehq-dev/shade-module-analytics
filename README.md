<picture><source media="(prefers-color-scheme: dark)" srcset=".github/brand/shade-logo-white.svg"><img src=".github/brand/shade-logo-ink.svg" alt="SHADE" height="40"></picture>

# Analytics

A SHADE plugin (`analytics`): page views of the website, and of other sites the business registers, counted by SHADE
itself. No cookies, no IP addresses stored, nothing shared with another company, so no cookie banner is needed for
it; a visitor is recognised within one day only (by a daily hash of IP address and browser: pseudonymous, kept at most one day, not linked to an account), and browsers that ask not to be tracked are not counted (decision
0018). It uses SHADE only through `@shadestack/plugin-sdk`, and works with SHADE `^0.1.0`.

Until October 2026 it was part of SHADE's core (`shade/features/analytics`); decision 0018 made it a plugin. This
repository keeps that folder's history; earlier history is in SHADE's repository.

## What it does
- **Counting**: while the plugin is on, its site part's head (`site/Head.astro`) sends each page view of the site as
  a beacon to `POST /api/v1/user/analytics/hit` (rate-limited per IP). Only addresses the site has count, and when the
  request names an origin it must be the site's (`siteUrl`). Per site and day at most 2,000 distinct paths and 500
  referrer hosts are stored; the rest is added to one `(other)` row, so totals still add up. The caps keep the tables
  from growing without limit, nothing more: hits counted at the same moment may each add a row and go over a cap by
  a few. A hit for a registered site that is deleted at that moment leaves no counts behind.
- **Campaigns** (batch AN3): a page view whose address has `utm_source`, `utm_medium` or `utm_campaign` sends them
  with the hit (nothing else of the query). Each is trimmed, put in lower case and cut at 100 characters; a value
  with `@` in it is dropped (it may be an email address). Views are counted per site, day, source, medium and
  campaign (`''` for a missing one), at most 500 campaigns per site and day, the rest under source `(other)`. No hash
  and no visitors: a campaign is never joined to the day's visitor code.
- **Page paths** (batch AN4): a view whose own referrer is another page of the same site (its host, a path that
  counts, not the page itself) counts the pair "from that page to this one", per site and day. At most 2,000 pairs
  per site and day, the rest under `(other)` to `(other)`. No hash and no visitors: pairs are never chained into a
  visitor's way through the site. In a single-page app, the other sites' script sends the previous address as the
  next view's referrer.
- **Devices, countries, languages, not-found pages** (batch AN5), one table (`analytics_breakdowns`, by `kind`), each
  counted alone per site and day, no hash:
  - `device`: `phone`, `tablet` or `desktop`, worked out in the browser (a coarse pointer is a phone below a 600 px
    short side of the screen, else a tablet; a fine pointer a desktop); only the class is sent.
  - `country`: the two-letter code of the request's IP address, looked up on the instance in DB-IP's IP to Country
    Lite (CC BY 4.0) shipped in `server/countries.data.ts`; the address is not kept. `ZZ` and unknown addresses
    count nothing. Without data (`month: null`) no countries are counted, and the screen says so.
  - `language`: the page's language (the head part's `locale`, other sites' `<html lang>`) and the visitor's
    preferred one (the first of `Accept-Language`), both as primary codes, stored as `en>de`; at most 200 pairs a day.
  - `not-found`: an own-site view of a path the site doesn't have (not in `public_paths`, once publishing filled
    it), which is the site's not-found page: counted here by its path and nothing else (not a page view, no goal); at
    most 2,000 paths a day. Other sites don't report not-found pages.
  - The rest past a cap counts as `(other)`. The screen credits DB-IP under *Countries*, as the licence asks.
- **Other sites**: registered on the Analytics screen with their address, they get a script tag
  (`GET /api/v1/user/analytics/script.js`, loadable from other origins); only views sent from that address count.
- **Goals**: names an admin defines on the screen (at most 50; lower case letters, digits and dashes, such as
  `contact-sent`). A site reports one with `POST /api/v1/user/analytics/event` and `{ goal, path, site? }` (sent like
  a page view: a beacon as text; rate-limited like `/hit`). A name not defined is refused (404), a malformed body too
  (400), so a site cannot fill the table with names of its own; otherwise it answers 204 and counts by the same rules
  as a page view (bots, other origins, paths the site lacks ignored). Only a count per site, day, goal and page is
  kept, with no hash: nothing about who. Per site and day at most 2,000 goal and page pairs; the rest counts on the
  goal's `(other)` page. Deleting a goal deletes its counts.
- **Counting clicks** (batch AN2): the head part, and the script other sites include, send a goal when an element
  with `data-goal="<name>"`, or one inside it, is clicked (a middle click too), with the page's path, as a beacon: it
  is sent when the click leaves the page, needs no interactive part, and works on any element the editor gives the
  attribute. The website editor gets two starter components for it, **Counted button** and **Counted link**: a link
  whose goal is set per use (`goal`, required).
- **The screen**: *Analytics* in the admin (`/plugins/analytics/analytics`): views, visitors per day (a chart, and the
  same as a table), the most visited pages and where visitors came from, and the Goals card (each goal's count, its
  top 10 pages and its days), over 7, 30 or 90 days. Reading needs `content.read`, adding or removing sites and goals
  `settings.update`.
- **Retention**: a day's visitor hashes are deleted the next day (fixed); counts (goals included) are kept 730 days by
  default (at least 90), set under *Settings → Data retention*.
- **Switching off** stops counting and removes the script from the site with its next build; the counts stay.

## Working on it
In the SHADE workspace (`shade-workspace`, with this repository at `plugins/analytics`), SHADE's `.env` lists it:

```
SHADE_DEV_PLUGINS=../plugins/analytics
```

`pnpm dev` in the workspace then loads it as if it were installed: its routes, tables, admin page, texts and its
head part (in `astro dev` too). Switch it on under *Plugins* in the admin.

```
pnpm test        # its tests, its texts in both languages included (the service tests need SHADE_TEST_DATABASE_URL)
pnpm typecheck
pnpm db:generate # a migration after changing server/analytics.sql.ts
pnpm test:e2e    # its admin in a browser: SHADE's test instance with this plugin installed as a package
pnpm test:site   # its head part on SHADE's built site
```

The browser tests need SHADE built first (`pnpm --dir ../../shade build`, or `pnpm build` in `shade/apps/admin`
and `shade/apps/api`), Postgres (`SHADE_TEST_DATABASE_URL`) and Redis (SHADE's test Redis, which starts on its own while Docker runs; or `E2E_REDIS_URL`). Its Dutch error messages are in
`admin/locales/errors.nl.json`, next to its admin texts.

## Releasing it
```
pnpm data:countries                                    # server/countries.data.ts from this month's DB-IP file
pnpm package                                           # dist/analytics-<version>.shade-plugin.json
pnpm exec shade-plugin sign dist/analytics-<version>.shade-plugin.json --name <key name> --key <private key file>
```

An instance installs the signed package on its Plugins screen when it trusts the key (`SHADE_TRUSTED_PLUGIN_KEYS`).
`pnpm data:countries` downloads DB-IP's free *IP to Country Lite* for this month (last month's while this month's
isn't out) and writes `server/countries.data.ts`, which is committed and ships in the package; given a file it reads
that instead. DB-IP publishes a new file monthly: run it before every release, and release at least monthly to keep
the countries current. The instance never downloads anything. The credit is in `NOTICE` and on the screen.
The private key never goes in this repository. Raise `version` in `plugin.ts` and `package.json` for every release.

See *Writing a plugin* in the SHADE docs, and *Analytics* for what it does.

## Code and tests

Keep this section true in the same pull request as the code it describes.

What [Analytics (plugin)](https://docs.shadehq.dev/guide/plugins/analytics) in the docs is made of in the code, and its tests.

### Code

- Paths are from this repository's root.
  - `plugin.ts`: manifest (its six tables and migrations, routes, admin page and sidebar entry with `content.read`,
    retention kinds `visitors` (fixed, one day) and `counts` (730 days, at least 90)). One action of its own,
    `analytics.read` (`shared/actions.ts`, granted to `ai`), gating its MCP tools (`mcp`, AN6); no
    `personalData` part: counts, plus the daily hash (pseudonymous, kept for one day at most, not linked to an account).
    Consent (SHADE decision 0018 point 7): exempt, with the category `statistics` (gating its head part) applying
    while the setting `askConsent` (a toggle, off by default) is on, through `consent.askWhen`; the
    plugin hears `plugins.plugin.settings-changed` in `on` (the `subscribe` capability) and asks for a rebuild when
    that setting changes, as the plugin itself (SHADE delivers the event on its worker, decision 0051), so `uses`
    lists `rebuild.request`. Its starters through
    `contributes.website.starters` (`@shadestack/plugin-website` an optional peer, so it runs without it).
  - `shared/analytics.ts`: `AnalyticsHit` (`{ path, referrer?, site?, utm? }`), `AnalyticsEvent` (`{ goal, path, site? }`),
    `GoalName`, `AnalyticsQuery` (`days` 7/30/90, default 30; `site`), `CreateAnalyticsSiteInput`,
    `CreateAnalyticsGoalInput`, `AnalyticsReport` (with `goals`: each defined goal's count, counts per day and top 10
    pages), `AnalyticsSite`.
  - `server/analytics.ts`: `recordHit(ctx, hit, { ip, userAgent, origin? }, now?)` (public, no permission check,
    needs `ctx.vault`), `recordEvent(ctx, event, { userAgent, origin? }, now?)` (public, NOT_FOUND for a goal not
    defined), both counting where `sourceOf` says (the site, the path, the origin check); `getAnalytics(ctx, query,
    now?)`, `listAnalyticsSites`, `createAnalyticsSite`, `deleteAnalyticsSite` (counts deleted too),
    `createAnalyticsGoal` (`MAX_GOALS`), `deleteAnalyticsGoal` (its counts deleted too). Counting runs while the plugin
    is on: its routes and head part go with its switch.
  - `server/analytics.sql.ts`: tables `analytics_sites`, `analytics_daily` (key site + day + path; path `''` is the
    whole site, site `''` SHADE's own), `analytics_seen` (key site + day + hash + path), `analytics_referrers` (key
    site + day + host, index on day), `analytics_goals` (key name), `analytics_goals_daily` (key site + day + goal +
    path, index on day). Migrations `migrations/0000_analytics.sql` and `0001_goals.sql`, tracked in
    `__drizzle_migrations_analytics`; `analytics_campaigns` (key site + day + source + medium + campaign, index on
    day) in `0002_campaigns.sql`; `analytics_paths` (columns `from_path`, `to_path`; key site + day + from + to, index
    on day) in `0003_paths.sql`. `campaignOf` in `server/analytics.ts` cleans a hit's `utm`; `countedPath` says how a
    path counts (hits and the page a view came from), `previousPage` reads the latter from the referrer;
    `primaryLanguage` and `countBreakdown` count AN5's breakdowns in `analytics_breakdowns` (`0004_breakdowns.sql`).
  - `server/mcp.ts`: `analyticsTools`, three `safe-for-ai` read-only tools gated by `analytics.read`:
    `analytics_summary` (the report without goals and paths, top 10 pages, and the registered sites),
    `analytics_goals` and `analytics_paths` (`getPagePaths` in `server/analytics.ts`: at most 50 pairs, optionally
    `from` or `to` one page). Their handlers read through the services, which check `content.read`.
  - `server/countries.ts`: `countryOf(ip)` (binary search in the data, decoded once) and `packCountries(csv, month)`,
    which `scripts/countries.ts` (`pnpm data:countries`) uses to write `server/countries.data.ts`.
  - `server/routes.ts`: `POST /hit`, `POST /event` and `GET /script.js` (public, at `/api/v1/user/analytics/…`; the
    script with `crossOrigin: true`), `GET /report`, `GET`/`POST /sites`, `DELETE /sites/:id`, `POST /goals`,
    `DELETE /goals/:name` (session, at `/api/plugins/analytics/…`). `server/script.ts`: the script other sites include.
  - `server/starters.ts`: `analytics-counted-button` and `analytics-counted-link`, an `a` with `href` and `data-goal`
    bound to the `link` and `goal` properties.
  - `site/Head.astro` and `site/index.ts`: the head part (`SiteHeadProps`), a beacon to the hit route, and one to the
    event route for each click on a `data-goal` element; not in previews.
  - `admin/AnalyticsPage.vue` and `admin/locales/{en,nl,errors.nl}.json`.
- In SHADE: nothing of it. Core dropped the tables it had (and the old `service_settings` row) when analytics left; the plugin's own
  migration creates them. `analytics` is among the plugin names
  core never uses (`scripts/plugin-names.mjs`).

### Tests

- `test/server/analytics.test.ts` (Postgres, the plugin loaded with its migrations): views and daily visitors are counted,
  query and fragment are stripped, a visitor is new again the next day, older hashes stay until the purge deletes them, no IP is stored,
  links from the site itself are not referrers; bots, `/preview`, `/account` and non-paths are ignored; a 12-day
  period is refused; only paths the site has are counted once it knows them; another site registered with a key
  counts only from its origin, apart from the own site's counts, and is deleted with its counts, also those of a hit
  counted while it is deleted (a site id that is no UUID is NOT_FOUND); the own site's hits count only from its origin; a full day folds new paths and referrer hosts into
  `(other)`; the hit route answers 204 and stores nothing for a malformed or oversized body or no user agent; both
  retention purges, in the site's time zone (goal counts included).
  Goals: defined by admins only, in the name's format, once, at most `MAX_GOALS`; counted per day and page, a name
  not defined refused, bots, other origins, the site's tools and paths it lacks ignored, nothing but the count kept;
  deleting a goal deletes its counts; another site's goals count only from its origin and go with the site; a full
  day folds new pages into the goal's `(other)`; the event route refuses a malformed body (400) and an unknown goal
  (404), and is rate-limited like `/hit`. Campaigns (AN3): `campaignOf` trims, lowers, cuts and drops values with
  `@`; views with them count per day apart from visitors, not for bots or the site's tools, per site and gone with a
  deleted site; a full day folds new campaigns into `(other)`; the counts purge covers them. Page paths (AN4): a pair
  from the view's own referrer on the site's host, normalised, not for other hosts, no referrer or the same page;
  only from pages that count; per site, gone with a deleted site; a full day folds new pairs into `(other)`. The
  other sites' script sends the previous address as a single-page app's referrer. AN5: views counted by device,
  country (the test data, `test/testing/fixtures/countries.ts`) and language pair, apart from each other, nothing
  of the address kept; a path the site lacks counted as not found and nothing else, once it knows its paths; per
  site, deleted with it; caps; the purge. `test/server/countries.test.ts`: IPv4, IPv6 and mapped addresses, gaps,
  the end of the space, no data; `packCountries` merges neighbours, refuses a changed format, and the shipped data
  reads. The script test: the device class and the page's language, nothing else of the screen.
- `test/plugin.test.ts`: the manifest passes the loader's checks; its texts in English and Dutch; exempt, with the
  `statistics` category, its head gate, `askWhen` and the `askConsent` toggle.
- `test/server/mcp.test.ts` (Postgres): the tools are `safe-for-ai`, read-only and gated by `analytics.read`
  (granted to `ai`), the manifest passes the loader's checks; each refuses an actor without `content.read`; they answer
  from the counts (summary without goals, goals per page, pairs filtered by `to` and `from`, NOT_FOUND for an unknown
  site) and change no row. `e2e/analytics.spec.ts` also: an AI account's MCP token lists the three tools as read-only
  and calls the summary.
- `test/server/starters.test.ts`: each starter is a component the website editor takes (`checkComponent`), counting
  through a bound `data-goal`. `test/server/script.test.ts`: the script other sites include, against a stand-in
  browser: without `data-site` it sends nothing; a click on a `data-goal` element or inside one sends the goal with
  the path and key, a middle click too, a right click not; with Do Not Track nothing is sent or listened to.
- `test/server/analytics.test.ts` also: `askWhen` follows `askConsent`, and changing it asks for a rebuild.
- `e2e/analytics.spec.ts` (SHADE's test instance with the plugin installed): a hit shown on the screen over 90 days
  with its referrer; a goal added on the Goals card, counted with its page and day, refused before it is defined and
  after it is stopped; another site added, its script loadable cross-origin, a hit from its origin counted and one from
  elsewhere not; its retention periods on the Settings screen; switched off, the hit route and the screen are gone;
  other sites that fail to load show an error with a retry (not an empty list), and a refused copy says so.
- `e2e/site/analytics.spec.ts` (SHADE's built site with the plugin on): the head part sends the beacon, sets no
  cookies, and the page shows up in the report; a click on a button inside a `data-goal` element counts that goal on
  the page.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The other-sites script tag is `<script defer src="https://<shade-api>/api/v1/user/analytics/script.js"
  data-site="site_…"></script>`. The site's head part (rendered for the plugins that are on,
  `PublishedSiteData.plugins`; left out of previews) does nothing when `navigator.doNotTrack === '1'` or
  `navigator.globalPrivacyControl` is set; otherwise it sends one `navigator.sendBeacon` to `<user
  API>/api/v1/user/analytics/hit` with `{ path: location.pathname, referrer: document.referrer, utm? }` as plain text (so no
  CORS preflight); the user API address comes from the `shade-user-api` meta tag.
- A visitor's daily hash is HMAC-SHA256 (key derived from `APP_SECRET`, via the vault, `shade/kernel/vault.ts`) of
  `analytics | site | day | IP | user agent`. Ignored hits still answer 204: no user agent, or a user agent matching `bot`,
  `crawl`, `spider`, `slurp`, `preview`, `monitor`, `headless`, `lighthouse`, `curl`, `wget`, `python`, `httpclient`,
  `facebookexternalhit`; paths not starting with `/`; own-site hits whose `Origin` is not `siteUrl`'s; paths not in `public_paths` (once publishing has filled it);
  `path` over 500 or `referrer` over 2000 characters. The hit route is rate-limited at 120 a minute per IP, keyed by an
  HMAC of the IP (429 over it); a period other than 7/30/90 is VALIDATION; while off the routes answer 404.
  `analytics_seen` rows of earlier days are deleted by the hourly retention job (kind `analytics.visitors`), not by a
  hit; counts use retention kind `analytics.counts`. Only own-site hits ask SHADE whether the path is the site's
  (`isSitePath`, two EXISTS queries).

## Licence

Apache-2.0, like SHADE: see `LICENSE` and `NOTICE`.

The name SHADE and its logo belong to RG Digital and are not covered by the licence: see [TRADEMARKS.md](https://github.com/shadehq-dev/shade/blob/main/TRADEMARKS.md).
