/**
 * Lazy loader for jose (JWT sign/verify).
 *
 * jose@6 is ESM-only (package.json "type": "module", no require
 * export): a static value import becomes require() in Vercel's
 * CommonJS serverless bundle and crashes the whole API at module
 * load with ERR_REQUIRE_ESM (production, Dec 14, 2026 — same failure
 * mode as expo-server-sdk, fixed in fbc2efa). Dynamic import() is
 * preserved by the bundler and loads the ESM build correctly.
 *
 * Callers must fail closed: signing propagates a load failure as an
 * error, verification treats it as an invalid token (null).
 */
let _jose: Promise<typeof import("jose")> | null = null;

export function loadJose(): Promise<typeof import("jose")> {
  if (!_jose) {
    _jose = import("jose").catch((error) => {
      // Do not cache a failed load; a later call may succeed.
      _jose = null;
      throw error;
    });
  }
  return _jose;
}
