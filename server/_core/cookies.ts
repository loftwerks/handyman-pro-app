import type { CookieOptions, Request } from "express";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function isIpAddress(host: string) {
  // Basic IPv4 check and IPv6 presence detection.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  return host.includes(":");
}

function isSecureRequest(req: Request) {
  if (req.protocol === "https") return true;

  const forwardedProto = req.headers["x-forwarded-proto"];
  if (!forwardedProto) return false;

  const protoList = Array.isArray(forwardedProto) ? forwardedProto : forwardedProto.split(",");

  return protoList.some((proto) => proto.trim().toLowerCase() === "https");
}

/**
 * Parent domain for cookie sharing across subdomains — ONLY for the
 * Manus preview hosts this was built for:
 * "3000-xxx.manuspre.computer" -> ".manuspre.computer", so cookies set
 * by 3000-xxx can be read by 8081-xxx.
 *
 * Everywhere else return undefined (host-only cookie). Deriving a
 * parent domain generically is wrong: for "handyman-pro-app.vercel.app"
 * it produced Domain=.vercel.app, a public suffix browsers reject, so
 * the session cookie was silently dropped and signup bounced back to
 * login. Host-only is also correct for custom domains, localhost, IPs.
 */
function getParentDomain(hostname: string): string | undefined {
  if (LOCAL_HOSTS.has(hostname) || isIpAddress(hostname)) {
    return undefined;
  }

  if (hostname.endsWith(".manuspre.computer")) {
    return ".manuspre.computer";
  }

  return undefined;
}

export function getSessionCookieOptions(
  req: Request,
): Pick<CookieOptions, "domain" | "httpOnly" | "path" | "sameSite" | "secure"> {
  const hostname = req.hostname;
  const domain = getParentDomain(hostname);

  return {
    domain,
    httpOnly: true,
    path: "/",
    sameSite: "none",
    secure: isSecureRequest(req),
  };
}
