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
- **API** — `api/index.ts` is the serverless function that exports the
  Express app from `server/_core/app.ts` (`createApp()`), reached via
  the `vercel.json` rewrite `{ source: "/api/:path*", destination:
  "/api/index" }` (listed before the SPA rewrite, which excludes
  `/api/`). Do not rename it back to `api/[...path].ts`: that is a
  Next.js convention, and plain Vercel functions treat it as a
  single-segment dynamic route — `/api/health` worked but nested
  paths (`/api/trpc/*`, `/api/stripe/webhook`) 404'd at the platform
  (Dec 14, 2026). The same app factory backs the long-running server
  (`server/_core/index.ts`, `pnpm dev:server` / `pnpm start`), which
  additionally starts the scheduler and listens on a port.
- **ESM-only dependencies must be lazy-loaded.** The serverless bundle
  is CommonJS; a static value import of an ESM-only package becomes
  `require()` and crashes every `/api/*` request at module load with
  `ERR_REQUIRE_ESM`. Known cases: `expo-server-sdk` (lazy in
  `server/db.ts`) and `jose` (lazy via `server/_core/jose.ts`, used by
  session + portal JWTs, failing closed). All other server imports
  (`@trpc/server`, `axios`, `cookie`, `drizzle-orm`, `express`,
  `mysql2`, `stripe`, `superjson`, `zod`) ship a require/CJS entry.
  Check any new server dependency's `exports` for a `require`
  condition before importing it statically.
- **No `import.meta` in `server/` or `api/`.** Vercel compiles the
  function per-file to CommonJS `.js` (no `type: module` in
  package.json); a file containing `import.meta` fails to load in
  production ("Failed to load ES module ... set type module or use
  .mjs") and 500s every `/api/*` request — `server/jobPhotos.ts` and
  `server/bidDocs.ts` did exactly this on Dec 14, 2026, after the
  routing fix let nested paths reach the function. Path resolution
  goes through `server/uploadsDir.ts` (`__dirname` in CJS, cwd
  walk-up to package.json in ESM/tsx, `HANDYPRO_UPLOADS_DIR`
  override). `tests/no-import-meta.test.ts` guards this. Verify
  boot fixes with a per-file CJS compile (`tsc --module commonjs`
  to a temp dir, boot `api/index.js` with plain node) — an esbuild
  bundle rewrites `import.meta` and hides this class of failure.
- **`trailingSlash: false`** in `vercel.json`: `/api/:path*` does
  not match a trailing-slash path, so `/api/health/` platform-404'd
  while `/api/health` worked. With `trailingSlash: false` Vercel
  308-redirects `/api/health/` → `/api/health` (method/body
  preserved) before rewrites run.
- The web client calls the API same-origin (`getApiBaseUrl()` returns
  `""` on web when `EXPO_PUBLIC_API_BASE_URL` is unset), so no API base
  URL needs baking into the web build.
- **Database migrations run inside the build** (`scripts/migrate.mjs`,
  first step of `buildCommand`, before the web export). The production
  `DATABASE_URL` is entered by the owner directly in Vercel env
  settings and never passes through chat, this repo, or a dev machine,
  so the build is the only place the schema can be applied. Behavior:
  - `DATABASE_URL` unset → logs and exits 0 (builds keep passing
    before the database is configured).
  - `VERCEL_ENV` set and not `production` → logs and exits 0, so a
    preview deployment can never apply its branch's migrations to the
    production database.
  - Otherwise → creates the target database if it does not exist yet
    (a fresh TiDB Starter cluster has no app database), then applies
    the `drizzle/` migrations via drizzle-orm's mysql2 migrator.
    Applied migrations are recorded in `__drizzle_migrations`, so
    re-running every deploy is a no-op once current. A migration
    failure fails the build — shipping code against an unmigrated
    schema is worse than a red deploy.
  - Plain JS using only runtime dependencies (`drizzle-orm`, `mysql2`);
    no reliance on devDependencies like `tsx` on a fresh install.
    Also runnable by hand as `pnpm db:migrate` anywhere
    `DATABASE_URL` is set.

## Required environment variables (Vercel project settings)

Nothing works end-to-end until these exist. Secrets must be entered in
Vercel directly — never committed.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Hosted MySQL connection string — production is TiDB Cloud Starter (free, AWS us-east-1, cluster `handypro`), format: `mysql://<user>:<password>@gateway01.us-east-1.prod.aws.tidbcloud.com:4000/handypro?sslaccept=strict`. Generate the password in the TiDB console (Connect → Generate Password) and paste the full string into Vercel env (Production scope) yourself; it must never be committed or sent through chat. TLS params `sslaccept=strict` / `ssl-mode=...` are translated to mysql2's `ssl` option in `server/db.ts` and `scripts/migrate.mjs`. On Vercel the per-instance pool is capped at 2 connections. Setting this variable is what turns on migrate-on-deploy (see Shape above). |
| `JWT_SECRET` | Session/portal token signing (`cookieSecret`). Still required — generate a long random value and enter it in Vercel env directly. |
| `APP_URL` | Public base URL, used in links (portal, booking, quotes). Still required — set to the production URL (custom domain once attached, else the `*.vercel.app` alias). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PUBLISHABLE_KEY` | Payments. The webhook endpoint must be repointed to `https://<domain>/api/stripe/webhook` in Stripe when going live — a deliberate, separate step. |
| `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL`, `SENDGRID_FROM_NAME` | Email delivery (adapter reports `not_configured` without them). **Required for staff password-reset emails**: `SENDGRID_API_KEY` + `SENDGRID_FROM_EMAIL` must be set (Production) or reset links are never emailed — the request still returns success (enumeration-safe) and logs `not_configured` without the token. `SENDGRID_FROM_NAME` optional. Reset links are built from `APP_URL` + `/reset-password?token=...`. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | SMS / voice receptionist webhooks. |
| `GOOGLE_MAPS_API_KEY` | Maps (build-time for the web bundle). |
| `OAUTH_SERVER_URL`, `OWNER_OPEN_ID`, `VITE_APP_ID`, `BUILT_IN_FORGE_API_URL`, `BUILT_IN_FORGE_API_KEY` | Legacy Manus OAuth/Forge wiring; only needed if that login path is used. `VITE_APP_ID` is **not** load-bearing for staff sessions: `ENV.appId` falls back to `"handypro"` when unset/empty, and `verifySession` requires only a non-empty `openId` (tokens signed with `appId: ""` while it was unset bounced every login on Dec 14, 2026 — do not re-tighten that check). |
| `QUICKBOOKS_CLIENT_ID/SECRET/REALM_ID`, `GOOGLE_CLIENT_ID/SECRET`, `GOOGLE_CALENDAR_ID`, `GOOGLE_BUSINESS_CLIENT_ID/SECRET/LOCATION_ID`, `SAM_API_KEY`, `FACEBOOK_PAGE_ACCESS_TOKEN`, `INSTAGRAM_ACCESS_TOKEN` | Phase 7/10 integration adapters; each reports `not_configured` until its credentials exist. |

Without `DATABASE_URL`, `/api/health` answers and the web shell loads,
but every data-backed tRPC call fails. Once `DATABASE_URL` is set in
Vercel (Production) and the next production deployment runs, the build
creates the `handypro` database on the TiDB cluster if needed and
applies all `drizzle/` migrations automatically — no manual
`pnpm db:push` against production, and the connection string never
leaves Vercel.

Production starts **empty**: the demo seed (`pnpm seed`) has a safety
guard that refuses to run against a remote `DATABASE_URL`, and it is
not part of the deploy. First use is the normal signup/onboarding
flow, which creates the first business and owner account.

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
3. **Function duration.** `api/index.ts` is capped at 60s
   (`maxDuration` in `vercel.json`). Long operations (large PDF/report
   generation, bulk imports) must finish inside that.
4. **Deployment protection.** The project has Vercel SSO protection on
   deployment URLs (`all_except_custom_domains`); unauthenticated
   requests to `*.vercel.app` URLs get a Vercel login wall until a
   custom domain is attached or protection settings change. That is a
   project-settings decision for the owner, not changed in code.

## Session cookies

Session/portal cookies are host-only (`server/_core/cookies.ts` sets no
`Domain`) except on `*.manuspre.computer` preview hosts, where the
parent domain is shared across preview subdomains. Never derive a
parent domain generically: from `handyman-pro-app.vercel.app` that
produced `Domain=.vercel.app`, a public suffix browsers reject, so
signup appeared to succeed but the session cookie was dropped
(Dec 14, 2026). Guarded by `tests/cookies.test.ts`.

## Local behavior is unchanged

`pnpm dev` (Metro + API on :3000), `pnpm build && pnpm start`
(esbuild bundle in `dist/index.js` — note: same `dist/` name the Expo
web export uses; they are different artifacts for different targets),
and the EAS Android build (`eas.json`) are unaffected.
