import { ENV } from "./env";
import { loadJose } from "./jose";

/**
 * Customer-portal JWT helpers (Phase 0).
 *
 * Portal tokens are deliberately distinct from staff session tokens:
 * they carry `purpose: "portal"` and `sub` = the portal client's id
 * (not a staff openId). Staff tokens therefore fail portal verification
 * (wrong/missing purpose) and portal tokens fail staff verification
 * (no openId/appId/name payload). Both are HS256 over JWT_SECRET.
 */

const PORTAL_PURPOSE = "portal";
const PORTAL_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function getSecret(): Uint8Array {
  return new TextEncoder().encode(ENV.cookieSecret);
}

export async function signPortalToken(clientId: number): Promise<string> {
  const issuedAt = Date.now();
  const expirationSeconds = Math.floor((issuedAt + PORTAL_TOKEN_TTL_MS) / 1000);
  const { SignJWT } = await loadJose();
  return new SignJWT({ purpose: PORTAL_PURPOSE })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(String(clientId))
    .setIssuedAt(Math.floor(issuedAt / 1000))
    .setExpirationTime(expirationSeconds)
    .sign(getSecret());
}

/** Verify a portal token. Returns the clientId, or null when invalid/expired/not a portal token. */
export async function verifyPortalToken(token: string | undefined | null): Promise<number | null> {
  if (!token) return null;
  try {
    const { jwtVerify } = await loadJose();
    const { payload } = await jwtVerify(token, getSecret(), { algorithms: ["HS256"] });
    if (payload.purpose !== PORTAL_PURPOSE) return null;
    if (typeof payload.sub !== "string") return null;
    const clientId = Number.parseInt(payload.sub, 10);
    if (!Number.isInteger(clientId) || clientId <= 0) return null;
    return clientId;
  } catch {
    return null;
  }
}
