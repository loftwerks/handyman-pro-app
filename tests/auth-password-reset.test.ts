import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter, __resetPasswordResetRateLimits } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { sdk } from "../server/_core/sdk";
import { hashPassword, verifyPassword } from "../server/_core/passwords";
import * as db from "../server/db";
import { sendEmail } from "../server/integrations/sendgrid";

// appId "" simulates tokens signed while VITE_APP_ID was unset on Vercel
// (the Dec 14, 2026 login bounce): verifySession must accept them.
vi.mock("../server/_core/env", () => ({
  ENV: {
    appId: "",
    cookieSecret: "test-session-secret-do-not-use-in-prod",
    databaseUrl: "",
    oAuthServerUrl: "",
    ownerOpenId: "",
    isProduction: false,
    forgeApiUrl: "",
    forgeApiKey: "",
  },
}));

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getUserByEmail: fn(),
    getUserByOpenId: fn(),
    setUserResetToken: fn(),
    verifyUserResetToken: fn(),
    updateUserPasswordAndRevokeSessions: fn(),
    upsertUser: fn(),
  };
});

vi.mock("../server/integrations/sendgrid", () => ({
  sendEmail: vi.fn(async () => ({ messageId: "test-message", status: 202 })),
  sendGridProbeScopes: vi.fn(async () => []),
}));

type UserRow = {
  id: number;
  openId: string;
  name: string | null;
  email: string;
  passwordHash: string;
  resetTokenHash: string | null;
  resetTokenExpiresAt: Date | null;
  tokenVersion: number;
  loginMethod: string;
  businessId: number;
  isActive: boolean;
  role: string;
  createdAt: Date;
  updatedAt: Date;
  lastSignedIn: Date;
};

let user: UserRow;

function makeCtx(ctxUser: TrpcContext["user"] = null) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user: ctxUser,
    req: { hostname: "handyman-pro-app.vercel.app", protocol: "https", headers: {}, ip: "203.0.113.7" },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
}

function sentResetToken(): string {
  const calls = vi.mocked(sendEmail).mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  const message = calls[calls.length - 1][0].message;
  const match = message.text.match(/reset-password\?token=([0-9a-f]{64})/);
  expect(match).not.toBeNull();
  return match![1];
}

beforeEach(async () => {
  vi.clearAllMocks();
  __resetPasswordResetRateLimits();
  process.env.SENDGRID_API_KEY = "test-key";
  process.env.SENDGRID_FROM_EMAIL = "no-reply@example.com";
  process.env.APP_URL = "https://handyman-pro-app.vercel.app";

  user = {
    id: 1,
    openId: "owner-openid",
    name: "Owner",
    email: "owner@example.com",
    passwordHash: await hashPassword("original-pass-1"),
    resetTokenHash: null,
    resetTokenExpiresAt: null,
    tokenVersion: 0,
    loginMethod: "email",
    businessId: 1,
    isActive: true,
    role: "owner",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  };

  vi.mocked(db.getUserByEmail).mockImplementation(async (email: string) =>
    email === user.email ? (user as never) : null,
  );
  vi.mocked(db.getUserByOpenId).mockImplementation(async (openId: string) =>
    openId === user.openId ? (user as never) : null,
  );
  vi.mocked(db.setUserResetToken).mockImplementation(
    async (_userId: number, tokenHash: string, expiresAt: Date) => {
      user.resetTokenHash = tokenHash;
      user.resetTokenExpiresAt = expiresAt;
    },
  );
  vi.mocked(db.verifyUserResetToken).mockImplementation(async (token: string) => {
    if (
      user.resetTokenHash &&
      user.resetTokenExpiresAt &&
      user.resetTokenExpiresAt.getTime() > Date.now() &&
      (await verifyPassword(token, user.resetTokenHash))
    ) {
      return user as never;
    }
    return null as never;
  });
  vi.mocked(db.updateUserPasswordAndRevokeSessions).mockImplementation(
    async (_userId: number, passwordHash: string) => {
      user.passwordHash = passwordHash;
      user.resetTokenHash = null;
      user.resetTokenExpiresAt = null;
      user.tokenVersion += 1;
    },
  );
  vi.mocked(db.upsertUser).mockResolvedValue(undefined as never);
});

afterEach(() => {
  delete process.env.SENDGRID_API_KEY;
  delete process.env.SENDGRID_FROM_EMAIL;
  delete process.env.APP_URL;
  vi.restoreAllMocks();
});

describe("session verification (login bounce regression)", () => {
  it("round-trips a token signed with empty appId and empty name", async () => {
    const token = await sdk.createSessionToken("owner-openid", { name: "" });
    const session = await sdk.verifySession(token);
    expect(session).toMatchObject({ openId: "owner-openid", appId: "", name: "", tokenVersion: 0 });
  });

  it("still rejects an invalid token", async () => {
    expect(await sdk.verifySession("not-a-jwt")).toBeNull();
    const token = await sdk.createSessionToken("owner-openid", { name: "Owner" });
    expect(await sdk.verifySession(token + "tampered")).toBeNull();
  });
});

describe("auth.requestPasswordReset", () => {
  it("emails a single-use link and stores only the token hash", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    await expect(caller.auth.requestPasswordReset({ email: "owner@example.com" })).resolves.toEqual({
      success: true,
    });

    const token = sentResetToken();
    expect(user.resetTokenHash).not.toBeNull();
    expect(user.resetTokenHash).not.toContain(token);
    expect(await verifyPassword(token, user.resetTokenHash!)).toBe(true);
    const ttlMs = user.resetTokenExpiresAt!.getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(55 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(60 * 60 * 1000);
    const sent = vi.mocked(sendEmail).mock.calls[0][0];
    expect(sent.toEmail).toBe("owner@example.com");
    expect(sent.message.text).toContain("https://handyman-pro-app.vercel.app/reset-password?token=");
  });

  it("is enumeration-safe for an unknown email", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    await expect(caller.auth.requestPasswordReset({ email: "nobody@example.com" })).resolves.toEqual({
      success: true,
    });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(user.resetTokenHash).toBeNull();
  });

  it("succeeds without sending (and never logs the token) when SendGrid is not configured", async () => {
    delete process.env.SENDGRID_API_KEY;
    delete process.env.SENDGRID_FROM_EMAIL;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    await expect(caller.auth.requestPasswordReset({ email: "owner@example.com" })).resolves.toEqual({
      success: true,
    });
    expect(sendEmail).not.toHaveBeenCalled();
    const logged = [...warn.mock.calls, ...log.mock.calls].flat().join(" ");
    expect(logged).toContain("not_configured");
    expect(logged).not.toMatch(/[0-9a-f]{64}/);
    expect(logged).not.toContain("reset-password?token=");
  });

  it("rate-limits repeated requests for the same email", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    for (let i = 0; i < 5; i++) {
      await caller.auth.requestPasswordReset({ email: "owner@example.com" });
    }
    const hashAfterFive = user.resetTokenHash;
    await caller.auth.requestPasswordReset({ email: "owner@example.com" });
    expect(sendEmail).toHaveBeenCalledTimes(5);
    expect(user.resetTokenHash).toBe(hashAfterFive);
  });
});

describe("auth.resetPassword", () => {
  it("resets the password, is single-use, and revokes prior sessions", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);

    const login = await caller.auth.login({ email: "owner@example.com", password: "original-pass-1" });
    const oldToken = login.token;

    await caller.auth.requestPasswordReset({ email: "owner@example.com" });
    const token = sentResetToken();
    await expect(
      caller.auth.resetPassword({ token, newPassword: "brand-new-pass-2" }),
    ).resolves.toEqual({ success: true });
    expect(user.resetTokenHash).toBeNull();
    expect(user.tokenVersion).toBe(1);

    // Single-use: the same link cannot be replayed.
    await expect(
      caller.auth.resetPassword({ token, newPassword: "another-pass-3" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Old password dead, new password works.
    await expect(
      caller.auth.login({ email: "owner@example.com", password: "original-pass-1" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller.auth.login({ email: "owner@example.com", password: "brand-new-pass-2" }),
    ).resolves.toMatchObject({ user: { email: "owner@example.com" } });

    // Session issued before the reset is revoked.
    const req = { headers: { cookie: `app_session_id=${oldToken}` } } as never;
    await expect(sdk.authenticateRequest(req)).rejects.toThrow();
  });

  it("rejects wrong and expired tokens", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    await expect(
      caller.auth.resetPassword({ token: "f".repeat(64), newPassword: "brand-new-pass-2" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await caller.auth.requestPasswordReset({ email: "owner@example.com" });
    const token = sentResetToken();
    user.resetTokenExpiresAt = new Date(Date.now() - 1000);
    await expect(
      caller.auth.resetPassword({ token, newPassword: "brand-new-pass-2" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await verifyPassword("original-pass-1", user.passwordHash)).toBe(true);
  });
});

describe("auth.me", () => {
  it("never exposes credential material", async () => {
    user.resetTokenHash = "scrypt$deadbeef";
    const { ctx } = makeCtx(user as never);
    const caller = appRouter.createCaller(ctx);
    const me = await caller.auth.me();
    expect(me).toMatchObject({ email: "owner@example.com" });
    expect(JSON.stringify(me)).not.toContain("passwordHash");
    expect(JSON.stringify(me)).not.toContain("resetTokenHash");
    expect(JSON.stringify(me)).not.toContain("scrypt$");
  });
});
