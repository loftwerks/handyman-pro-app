/**
 * Vercel serverless entrypoint for the HandyPro API.
 *
 * Every /api/* request lands here and is handed to the same Express
 * app the long-running server uses (server/_core/app.ts) — tRPC at
 * /api/trpc, /api/health, Stripe and Twilio webhooks, OAuth callbacks,
 * and the auth-gated upload routes. req.url keeps its full /api/...
 * path, which is what Express expects.
 *
 * Routing: this file must stay api/index.ts with the vercel.json
 * rewrite { source: "/api/:path*", destination: "/api/index" }.
 * The earlier api/[...path].ts name is a Next.js convention; plain
 * Vercel functions treat it as a single-segment dynamic route, so
 * /api/health reached the function but nested paths like
 * /api/trpc/auth.me and /api/stripe/webhook 404'd at the platform
 * (production, Dec 14, 2026).
 *
 * Deliberately NOT started here: initializeScheduler() (recurring
 * services, reminders, bid-board pull, nightly digest). Serverless
 * functions have no daily tick; see docs/vercel.md for the follow-up
 * (Vercel Cron hitting an authenticated trigger route).
 *
 * Uploads are read from local disk (uploads/) — ephemeral and
 * per-instance on Vercel, so job photos / bid documents uploaded in
 * production will not persist until object storage lands. The auth
 * checks on those routes are unchanged.
 */
import { createApp } from "../server/_core/app";

// Vercel must not pre-parse request bodies: Express owns parsing
// (express.json/urlencoded in createApp), and the Stripe webhook
// signature is computed over the raw body.
export const config = {
  api: {
    bodyParser: false,
  },
};

const app = createApp();

export default app;
