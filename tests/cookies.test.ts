import { describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import type { Request } from "express";
import { getSessionCookieOptions } from "../server/_core/cookies";

/**
 * Session cookie domain: parent-domain sharing is only for Manus
 * preview hosts. Deriving ".vercel.app" from the production alias
 * produced a public-suffix Domain attribute that browsers reject,
 * silently dropping the session cookie after signup (Dec 14, 2026).
 * Everywhere else the cookie must be host-only (no Domain attribute).
 */
function fakeReq(hostname: string, protocol = "https"): Request {
  return {
    hostname,
    protocol,
    headers: {},
  } as unknown as Request;
}

describe("getSessionCookieOptions domain", () => {
  it("is host-only on the Vercel production alias", () => {
    expect(getSessionCookieOptions(fakeReq("handyman-pro-app.vercel.app")).domain).toBeUndefined();
  });

  it("is host-only on Vercel deployment/preview hosts", () => {
    expect(
      getSessionCookieOptions(fakeReq("handyman-pro-6a2stbvt1-magami.vercel.app")).domain,
    ).toBeUndefined();
  });

  it("is host-only on custom domains and their subdomains", () => {
    expect(getSessionCookieOptions(fakeReq("app.example.com")).domain).toBeUndefined();
    expect(getSessionCookieOptions(fakeReq("example.com")).domain).toBeUndefined();
  });

  it("shares across Manus preview subdomains", () => {
    expect(getSessionCookieOptions(fakeReq("3000-xxx.manuspre.computer")).domain).toBe(
      ".manuspre.computer",
    );
    expect(getSessionCookieOptions(fakeReq("8081-xxx.manuspre.computer")).domain).toBe(
      ".manuspre.computer",
    );
  });

  it("is host-only for localhost and IPs", () => {
    expect(getSessionCookieOptions(fakeReq("localhost", "http")).domain).toBeUndefined();
    expect(getSessionCookieOptions(fakeReq("127.0.0.1", "http")).domain).toBeUndefined();
    expect(getSessionCookieOptions(fakeReq("192.168.1.10", "http")).domain).toBeUndefined();
  });

  it("does not match lookalike hosts", () => {
    expect(getSessionCookieOptions(fakeReq("manuspre.computer")).domain).toBeUndefined();
    expect(getSessionCookieOptions(fakeReq("evilmanuspre.computer")).domain).toBeUndefined();
    expect(getSessionCookieOptions(fakeReq("foo.manuspre.computer.evil.com")).domain).toBeUndefined();
  });

  it("keeps the rest of the session options intact", () => {
    const options = getSessionCookieOptions(fakeReq("handyman-pro-app.vercel.app"));
    expect(options.httpOnly).toBe(true);
    expect(options.path).toBe("/");
    expect(options.sameSite).toBe("none");
    expect(options.secure).toBe(true);
  });

  it("emits a Set-Cookie header with no Domain for a vercel.app host", async () => {
    const app = express();
    app.set("trust proxy", true);
    app.get("/set", (req, res) => {
      // Simulate the production Host header; Express derives
      // req.hostname from it (trust proxy + X-Forwarded-Host).
      res.cookie("session", "token", {
        ...getSessionCookieOptions(req),
        maxAge: 60_000,
      });
      res.json({ ok: true });
    });
    const server: Server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/set`, {
        headers: {
          "x-forwarded-host": "handyman-pro-app.vercel.app",
          "x-forwarded-proto": "https",
        },
      });
      const setCookie = res.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("session=token");
      expect(setCookie.toLowerCase()).not.toContain("domain=");
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
