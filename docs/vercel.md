# HandyPro on Vercel

How the Vercel deployment is wired, what it cannot do yet, and what
must be configured before it serves real traffic. Adapted Dec 14, 2026.

## Shape

- **Web app** — `vercel.json` buildCommand runs
  `npx expo export --platform web`, pre-creating
  `node_modules/react-native-css-interop/.cache/web.css` first:
  NativeWind's `forceWriteFileSystem` (metro.config.js) writes that
  file mid-bundle, and on a fresh install Metro's haste map has never
  seen it, failing the export with "Failed to get the SHA-1 for
  .../.cache/web.css" (first Vercel build, Dec 14 2026). Locally the
  cache file already exists from dev, so it only bites on clean CI.
  The static export in `dist/` is the
  output directory. Non-`/api/` paths rewrite to `/index.html` (SPA
  fallback); the filesystem (static files + functions) takes precedence
  over rewrites, so real exported pages and the API still win.
- **API** — `api/[...path].ts` is a catch-all serverless function that
  exports the Express app from `server/_core/app.ts` (`createApp()`).
  The same app factory backs the long-running server
  (`server/_core/index.ts`, `pnpm dev:server` / `pnpm start`), which
  additionally starts the scheduler and listens on a port.
- The web client calls the API same-origin (`getApiBaseUrl()` returns
  `""` on web when `EXPO_PUBLIC_API_BASE_URL` is unset), so no API base
  URL needs baking into the web build.

## Required environment variables (Vercel project settings)

Nothing works end-to-end until these exist. Secrets must be entered in
Vercel directly — never committed.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Hosted MySQL/MariaDB connection string. TLS params `sslaccept=strict` / `ssl-mode=...` are translated to mysql2's `ssl` option in `server/db.ts`. On Vercel the per-instance pool is capped at 2 connections. |
| `JWT_SECRET` | Session/portal token signing (`cookieSecret`). |
| `APP_URL` | Public base URL, used in links (portal, booking, quotes). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PUBLISHABLE_KEY` | Payments. The webhook endpoint must be repointed to `https://<domain>/api/stripe/webhook` in Stripe when going live — a deliberate, separate step. |
| `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL`, `SENDGRID_FROM_NAME` | Email delivery (adapter reports `not_configured` without them). |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | SMS / voice receptionist webhooks. |
| `GOOGLE_MAPS_API_KEY` | Maps (build-time for the web bundle). |
| `OAUTH_SERVER_URL`, `OWNER_OPEN_ID`, `VITE_APP_ID`, `BUILT_IN_FORGE_API_URL`, `BUILT_IN_FORGE_API_KEY` | Legacy Manus OAuth/Forge wiring; only needed if that login path is used. |
| `QUICKBOOKS_CLIENT_ID/SECRET/REALM_ID`, `GOOGLE_CLIENT_ID/SECRET`, `GOOGLE_CALENDAR_ID`, `GOOGLE_BUSINESS_CLIENT_ID/SECRET/LOCATION_ID`, `SAM_API_KEY`, `FACEBOOK_PAGE_ACCESS_TOKEN`, `INSTAGRAM_ACCESS_TOKEN` | Phase 7/10 integration adapters; each reports `not_configured` until its credentials exist. |

Without `DATABASE_URL`, `/api/health` answers and the web shell loads,
but every data-backed tRPC call fails. That is the expected state
until a hosted database is provisioned and the schema migrated
(`pnpm db:push` against it) and seeded.

## Known limitations on Vercel

1. **Scheduler does not run.** `initializeScheduler()` (recurring
   service generation, appointment reminders, estimate expiry, overdue
   invoice reminders, automation rules, bid-board daily pull, nightly
   digest) only runs in the long-running server. Serverless functions
   have no daily tick. Follow-up: add an authenticated trigger route
   (e.g. `POST /api/cron/tick` guarded by a `CRON_SECRET` bearer) that
   runs one scheduler tick, and schedule it with Vercel Cron. Until
   then those jobs silently don't happen in production.
2. **Uploads are ephemeral.** Job photos and bid/company documents are
   stored on local disk under `uploads/` and served by auth-gated
   routes (`/api/uploads/:key`, `/api/bid-docs/:key`). On Vercel the
   filesystem is per-instance and wiped between deployments, so files
   uploaded in production will disappear and previously uploaded files
   404. The auth checks are unchanged — this is a durability gap, not
   a security one. Follow-up: object storage (e.g. Vercel Blob or S3)
   behind `server/jobPhotos.ts` / `server/bidDocs.ts`.
3. **Function duration.** `api/[...path].ts` is capped at 60s
   (`maxDuration` in `vercel.json`). Long operations (large PDF/report
   generation, bulk imports) must finish inside that.
4. **Deployment protection.** The project has Vercel SSO protection on
   deployment URLs (`all_except_custom_domains`); unauthenticated
   requests to `*.vercel.app` URLs get a Vercel login wall until a
   custom domain is attached or protection settings change. That is a
   project-settings decision for the owner, not changed in code.

## Local behavior is unchanged

`pnpm dev` (Metro + API on :3000), `pnpm build && pnpm start`
(esbuild bundle in `dist/index.js` — note: same `dist/` name the Expo
web export uses; they are different artifacts for different targets),
and the EAS Android build (`eas.json`) are unaffected.
