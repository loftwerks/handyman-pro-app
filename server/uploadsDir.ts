/**
 * Uploads base directory resolution — CJS + ESM safe.
 *
 * Do NOT use `import.meta.url` here (or anywhere in server/ or api/):
 * Vercel compiles the API function per-file to CommonJS `.js`, and a
 * file containing `import.meta` fails to load there ("Failed to load
 * ES module ... set type module or use .mjs"), 500ing every /api/*
 * request at module load (Dec 14, 2026). `__dirname` is the mirror
 * problem: defined in CJS, absent in ESM (tsx dev, esbuild ESM
 * bundle). `typeof __dirname` is safe in both — typeof of an
 * undeclared identifier does not throw.
 *
 * Resolution order:
 * 1. HANDYPRO_UPLOADS_DIR env override (tests point it at a temp dir).
 * 2. CJS (Vercel function, compiled output): this file lives in
 *    server/, so <repo>/uploads is one level up from __dirname. On
 *    Vercel that is /var/task/uploads — ephemeral and possibly
 *    read-only, which is fine: nothing is created at load time, and
 *    write paths surface a normal request error until object storage
 *    lands (see docs/vercel.md).
 * 3. ESM (tsx dev server, `pnpm build` ESM bundle): walk up from
 *    process.cwd() to the nearest package.json (repo root) and use
 *    <repo>/uploads — identical to the old import.meta resolution
 *    when run from anywhere inside the repo.
 */
import { existsSync } from "node:fs";
import path from "node:path";

export function getUploadsBaseDir(): string {
  const override = process.env.HANDYPRO_UPLOADS_DIR;
  if (override) return override;

  if (typeof __dirname !== "undefined" && __dirname) {
    return path.join(path.resolve(__dirname, ".."), "uploads");
  }

  let dir = process.cwd();
  for (;;) {
    if (existsSync(path.join(dir, "package.json"))) {
      return path.join(dir, "uploads");
    }
    const parent = path.dirname(dir);
    if (parent === dir) return path.join(process.cwd(), "uploads");
    dir = parent;
  }
}
