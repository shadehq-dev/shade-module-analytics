<picture><source media="(prefers-color-scheme: dark)" srcset=".github/brand/shade-logo-white.svg"><img src=".github/brand/shade-logo-ink.svg" alt="SHADE" height="40"></picture>

# Analytics

A SHADE plugin (`analytics`): page views of the website, and of other sites the business registers, counted by SHADE
itself. No cookies, no IP addresses stored, nothing shared with another company, so no cookie banner is needed for
it; a visitor is recognised within one day only, and browsers that ask not to be tracked are not counted (decision
0018). It uses SHADE only through `@shadestack/plugin-sdk`, and works with SHADE `^0.1.0`.

Until October 2026 it was part of SHADE's core (`shade/features/analytics`); decision 0018 made it a plugin. This
repository keeps that folder's history; earlier history is in SHADE's repository.

## What it does
- **Counting**: while the plugin is on, its site part's head (`site/Head.astro`) sends each page view of the site as
  a beacon to `POST /api/v1/user/analytics/hit` (rate-limited per IP). Only addresses the site has count.
- **Other sites**: registered on the Analytics screen with their address, they get a script tag
  (`GET /api/v1/user/analytics/script.js`, loadable from other origins); only views sent from that address count.
- **The screen**: *Analytics* in the admin (`/plugins/analytics/analytics`): views, visitors per day, the most
  visited pages and where visitors came from, over 7, 30 or 90 days. Reading needs `content.read`, adding or removing
  sites `settings.update`.
- **Retention**: a day's visitor hashes are deleted the next day (fixed); counts are kept 730 days by default (at
  least 90), set under *Settings → Data retention*.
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
pnpm package                                           # dist/analytics-<version>.shade-plugin.json
pnpm exec shade-plugin sign dist/analytics-<version>.shade-plugin.json --name <key name> --key <private key file>
```

An instance installs the signed package on its Plugins screen when it trusts the key (`SHADE_TRUSTED_PLUGIN_KEYS`).
The private key never goes in this repository. Raise `version` in `plugin.ts` and `package.json` for every release.

See *Writing a plugin* in the SHADE docs, and *Analytics* for what it does.

## Licence

Apache-2.0, like SHADE: see `LICENSE` and `NOTICE`.

The name SHADE and its logo belong to RG Digital and are not covered by the licence: see [TRADEMARKS.md](https://github.com/shadehq-dev/shade/blob/main/TRADEMARKS.md).
