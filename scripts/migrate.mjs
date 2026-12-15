/**
 * Migrate-on-deploy for HandyPro (Vercel build step, Dec 14 2026).
 *
 * Why this exists: the production DATABASE_URL (TiDB Cloud Starter) is
 * entered by the owner directly in Vercel's env settings and never
 * passes through chat, this repo, or a dev machine. So the schema can
 * only be applied from inside the Vercel build, using that env var.
 *
 * Behavior:
 * - DATABASE_URL unset/empty  -> log and exit 0. Local builds and
 *   Vercel builds without the env var (e.g. before it is configured)
 *   must keep passing; the app shell + /api/health work without a DB.
 * - VERCEL_ENV set and not "production" -> log and exit 0. A preview
 *   deployment must never apply its branch's migrations to the
 *   production database just because the env var is visible to it.
 * - Otherwise: create the target database if it does not exist yet
 *   (TiDB Starter starts with no app database), then apply the
 *   drizzle migrations in ../drizzle via drizzle-orm's mysql2
 *   migrator. The migrator records applied migrations in
 *   __drizzle_migrations, so re-running on every deploy is a no-op
 *   once the schema is current (idempotent).
 * - Any failure with DATABASE_URL set exits non-zero and fails the
 *   build: shipping code against an unmigrated schema is worse than
 *   a red deploy.
 *
 * Plain JS on purpose: drizzle-orm and mysql2 are runtime
 * `dependencies`, while tsx is a devDependency. `node scripts/migrate.mjs`
 * works on a fresh Vercel install with no reliance on devDeps.
 *
 * TLS: mirrors server/db.ts — Prisma-style sslaccept=strict /
 * ssl-mode=... URL params are translated to mysql2's ssl option and
 * stripped from the URI. Credentials are never logged; only the
 * host and database name are printed.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

const databaseUrl = process.env.DATABASE_URL?.trim();

if (!databaseUrl) {
  console.log(
    "[migrate] DATABASE_URL is not set — skipping migrations. " +
      "Data-backed API calls will fail until it is configured (see docs/vercel.md).",
  );
  process.exit(0);
}

const vercelEnv = process.env.VERCEL_ENV;
if (vercelEnv && vercelEnv !== "production") {
  console.log(
    `[migrate] VERCEL_ENV=${vercelEnv} — skipping migrations so a ` +
      "non-production deployment cannot migrate the production database.",
  );
  process.exit(0);
}

let parsed;
try {
  parsed = new URL(databaseUrl);
} catch {
  console.error("[migrate] DATABASE_URL is not a parseable URL — failing the build.");
  process.exit(1);
}

// Same TLS translation as server/db.ts.
let ssl;
const sslParam =
  parsed.searchParams.get("sslaccept") ?? parsed.searchParams.get("ssl-mode");
if (sslParam) {
  ssl = { rejectUnauthorized: sslParam !== "accept_invalid_certs" };
  parsed.searchParams.delete("sslaccept");
  parsed.searchParams.delete("ssl-mode");
}

const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
if (dbName && !/^[A-Za-z0-9_]+$/.test(dbName)) {
  console.error(
    `[migrate] Database name "${dbName}" contains unsupported characters — failing the build.`,
  );
  process.exit(1);
}

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "drizzle",
);

async function main() {
  if (dbName) {
    // Connect without a database first: a fresh TiDB Starter cluster
    // has no `handypro` database, and connecting straight to a
    // nonexistent database would fail before migrations could run.
    const serverUrl = new URL(parsed.toString());
    serverUrl.pathname = "/";
    const admin = await mysql.createConnection({
      uri: serverUrl.toString(),
      timezone: "Z",
      ...(ssl ? { ssl } : {}),
    });
    try {
      await admin.query(
        `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4`,
      );
    } finally {
      await admin.end();
    }
  }

  console.log(
    `[migrate] Applying drizzle migrations to ${parsed.hostname}` +
      `${parsed.port ? `:${parsed.port}` : ""}/${dbName || "(default db)"} ...`,
  );
  const pool = mysql.createPool({
    uri: parsed.toString(),
    timezone: "Z",
    connectionLimit: 1,
    ...(ssl ? { ssl } : {}),
  });
  try {
    await migrate(drizzle(pool), { migrationsFolder });
  } finally {
    await pool.end();
  }
  console.log("[migrate] Migrations are up to date.");
}

main().catch((error) => {
  console.error("[migrate] Migration failed — failing the build:", error);
  process.exit(1);
});
