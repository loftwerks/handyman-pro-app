import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { SignJWT } from "jose";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { ENV } from "../server/_core/env";
import { verifyPortalToken } from "../server/_core/portalAuth";
import { hashPassword, verifyPassword } from "../server/_core/passwords";
import { PORTAL_COOKIE_NAME } from "../server/portalRouter";
import * as db from "../server/db";
import * as portalDb from "../server/portalDb";

// Vitest does not load the repo .env, so JWT_SECRET would be empty and jose
// refuses to sign with a zero-length key. Give this file a test secret.
vi.mock("../server/_core/env", () => ({
  ENV: {
    appId: "test-app",
    cookieSecret: "test-portal-secret-do-not-use-in-prod",
    databaseUrl: "",
    oAuthServerUrl: "",
    ownerOpenId: "",
    isProduction: false,
    forgeApiUrl: "",
    forgeApiKey: "",
  },
}));

// Mock the portal DB module with a small in-memory store so the reset flow
// runs end to end (request -> reset -> login) without a real database.
vi.mock("../server/portalDb", () => {
  const fn = () => vi.fn();
  return {
    getPortalAccountByEmail: fn(),
    getPortalAccountByClientId: fn(),
    createPortalAccount: fn(),
    setResetToken: fn(),
    verifyResetToken: fn(),
    updatePortalPassword: fn(),
    updatePortalAccountEmail: fn(),
    listPendingResetAccounts: fn(),
  };
});

// Mock the staff db module: only the reads/writes the portal router uses.
vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getClientById: fn(),
    getServiceRequests: fn(),
    getServiceRequestById: fn(),
    getInvoices: fn(),
    getInvoiceById: fn(),
    createServiceRequest: fn(),
    getLeadByServiceRequestId: fn(),
    createLead: fn(),
    getJobPhotos: fn(),
    getClientCommunications: fn(),
    logCommunication: fn(),
    getClientCommunicationById: fn(),
    getReviewByServiceRequestId: fn(),
    createClientReview: fn(),
    updateClient: fn(),
  };
});

type PortalAccountRow = {
  id: number;
  businessId: number;
  clientId: number;
  email: string;
  passwordHash: string;
  resetTokenHash: string | null;
  resetExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const clientA = { id: 1, businessId: 1, name: "Alice Client", email: "alice@example.com" };
const clientB = { id: 2, businessId: 1, name: "Bob Client", email: "bob@example.com" };

let accountA: PortalAccountRow;
let accountB: PortalAccountRow;

const invoiceA = { id: 100, clientId: 1, invoiceNumber: "INV-100", total: "50.00", status: "sent" };
const invoiceB = { id: 200, clientId: 2, invoiceNumber: "INV-200", total: "75.00", status: "sent" };
const requestA = { id: 10, clientId: 1, title: "Fix faucet", status: "scheduled" };
const requestB = { id: 20, clientId: 2, title: "Fix roof", status: "scheduled" };

function makeCtx(portalToken?: string, user: TrpcContext["user"] = null) {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: {
      hostname: "localhost",
      protocol: "http",
      headers: portalToken ? { authorization: `Bearer ${portalToken}` } : {},
    },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
}

async function loginAsA(): Promise<string> {
  const { ctx } = makeCtx();
  const caller = appRouter.createCaller(ctx);
  const result = await caller.portal.login({ email: "alice@example.com", password: "portal-pass-123" });
  return result.token;
}

async function expectCode(promise: Promise<unknown>, code: "UNAUTHORIZED" | "FORBIDDEN" | "BAD_REQUEST" | "NOT_FOUND") {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
  }
}

beforeEach(async () => {
  vi.clearAllMocks();
  accountA = {
    id: 10,
    businessId: 1,
    clientId: 1,
    email: "alice@example.com",
    passwordHash: await hashPassword("portal-pass-123"),
    resetTokenHash: null,
    resetExpiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  accountB = {
    id: 11,
    businessId: 1,
    clientId: 2,
    email: "bob@example.com",
    passwordHash: await hashPassword("bob-portal-pass"),
    resetTokenHash: null,
    resetExpiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const accounts = [accountA, accountB];

  vi.mocked(portalDb.getPortalAccountByEmail).mockImplementation(async (email: string) =>
    accounts.find((a) => a.email === email),
  );
  vi.mocked(portalDb.getPortalAccountByClientId).mockImplementation(async (clientId: number) =>
    accounts.find((a) => a.clientId === clientId),
  );
  vi.mocked(portalDb.setResetToken).mockImplementation(async (_businessId: number, accountId: number, tokenHash: string, expiresAt: Date) => {
    const account = accounts.find((a) => a.id === accountId);
    if (account) {
      account.resetTokenHash = tokenHash;
      account.resetExpiresAt = expiresAt;
    }
  });
  vi.mocked(portalDb.verifyResetToken).mockImplementation(async (token: string) => {
    for (const account of accounts) {
      if (
        account.resetTokenHash &&
        account.resetExpiresAt &&
        account.resetExpiresAt.getTime() > Date.now() &&
        (await verifyPassword(token, account.resetTokenHash))
      ) {
        return account as never;
      }
    }
    return null as never;
  });
  vi.mocked(portalDb.updatePortalPassword).mockImplementation(async (_businessId: number, accountId: number, passwordHash: string) => {
    const account = accounts.find((a) => a.id === accountId);
    if (account) {
      account.passwordHash = passwordHash;
      account.resetTokenHash = null;
      account.resetExpiresAt = null;
    }
  });
  vi.mocked(portalDb.listPendingResetAccounts).mockImplementation(async () =>
    accounts.filter(
      (a) => a.resetTokenHash && a.resetExpiresAt && a.resetExpiresAt.getTime() > Date.now(),
    ) as never,
  );

  vi.mocked(db.getClientById).mockImplementation(async (_businessId: number, id: number) =>
    id === 1 ? (clientA as never) : id === 2 ? (clientB as never) : undefined,
  );
  vi.mocked(db.getInvoices).mockImplementation(async (_businessId: number, filters?: { clientId?: number }) =>
    (filters?.clientId === 1 ? [invoiceA] : filters?.clientId === 2 ? [invoiceB] : [invoiceA, invoiceB]) as never,
  );
  vi.mocked(db.getInvoiceById).mockImplementation(async (_businessId: number, id: number) =>
    id === 100 ? (invoiceA as never) : id === 200 ? (invoiceB as never) : undefined,
  );
  vi.mocked(db.getServiceRequests).mockImplementation(async (_businessId: number, filters?: { clientId?: number }) =>
    (filters?.clientId === 1 ? [requestA] : filters?.clientId === 2 ? [requestB] : [requestA, requestB]) as never,
  );
  vi.mocked(db.getServiceRequestById).mockImplementation(async (_businessId: number, id: number) =>
    id === 10 ? (requestA as never) : id === 20 ? (requestB as never) : undefined,
  );
  vi.mocked(db.createServiceRequest).mockResolvedValue(99 as never);
});

describe("portal.login", () => {
  it("succeeds with correct credentials, sets the portal cookie and returns a verifiable token", async () => {
    const { ctx, res } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.login({ email: "alice@example.com", password: "portal-pass-123" });

    expect(result.client).toMatchObject({ id: 1, name: "Alice Client", email: "alice@example.com" });
    expect(await verifyPortalToken(result.token)).toBe(1);
    expect(res.cookie).toHaveBeenCalledTimes(1);
    const [name] = res.cookie.mock.calls[0] as [string, string, Record<string, unknown>];
    expect(name).toBe(PORTAL_COOKIE_NAME);
  });

  it("rejects a wrong password with the generic UNAUTHORIZED message", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    let message = "";
    try {
      await caller.portal.login({ email: "alice@example.com", password: "wrong-password" });
      expect.unreachable("login should have failed");
    } catch (err) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe("UNAUTHORIZED");
      message = (err as TRPCError).message;
    }
    expect(message).toBe("Invalid email or password");
  });

  it("rejects an unknown email with the same generic message (no enumeration)", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    let message = "";
    try {
      await caller.portal.login({ email: "nobody@example.com", password: "whatever" });
      expect.unreachable("login should have failed");
    } catch (err) {
      expect(err).toBeInstanceOf(TRPCError);
      expect((err as TRPCError).code).toBe("UNAUTHORIZED");
      message = (err as TRPCError).message;
    }
    expect(message).toBe("Invalid email or password");
  });
});

describe("portal scoping", () => {
  it("rejects unauthenticated portal.myInvoices with UNAUTHORIZED", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.myInvoices(), "UNAUTHORIZED");
    await expectCode(caller.portal.myRequest({ id: 10 }), "UNAUTHORIZED");
    await expectCode(caller.portal.me(), "UNAUTHORIZED");
  });

  it("a staff-shaped token (no portal purpose) does not grant portal access", async () => {
    const staffLikeToken = await new SignJWT({ openId: "staff-openid", appId: ENV.appId, name: "Staff" })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
      .sign(new TextEncoder().encode(ENV.cookieSecret));
    const { ctx } = makeCtx(staffLikeToken);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.myInvoices(), "UNAUTHORIZED");
  });

  it("a portal token does not grant staff access", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    // ctx.user is null (portal tokens never produce a staff user), so a
    // staff procedure stays UNAUTHORIZED even with a valid portal token.
    await expectCode(caller.clients.list(), "UNAUTHORIZED");
  });

  it("myInvoices as client A returns only client A's invoices", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    const result = await caller.portal.myInvoices();
    expect(db.getInvoices).toHaveBeenCalledWith(1, { clientId: 1 });
    expect(result).toEqual([invoiceA]);
  });

  it("myInvoice for client B's invoice is FORBIDDEN for client A", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.myInvoice({ id: 200 }), "FORBIDDEN");
    await expect(caller.portal.myInvoice({ id: 100 })).resolves.toEqual(invoiceA);
  });

  it("myRequest for client B's request is FORBIDDEN for client A", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await expectCode(caller.portal.myRequest({ id: 20 }), "FORBIDDEN");
    await expect(caller.portal.myRequest({ id: 10 })).resolves.toEqual(requestA);
  });

  it("createRequest forces the caller's own clientId", async () => {
    const token = await loginAsA();
    const { ctx } = makeCtx(token);
    const caller = appRouter.createCaller(ctx);
    await caller.portal.createRequest({ title: "Leaky pipe", description: "Under sink" });
    expect(db.createServiceRequest).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 1, title: "Leaky pipe" }),
    );
  });
});

describe("portal password reset", () => {
  it("request -> reset -> login with the new password works, and the token is single-use", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);

    await expect(caller.portal.requestReset({ email: "alice@example.com" })).resolves.toEqual({
      success: true,
    });
    // The reset link is logged (no email provider in Phase 0).
    const logged = logSpy.mock.calls.map((c) => String(c[0])).join("\n");
    const match = logged.match(/\/portal\/reset\?token=([a-f0-9]+)/);
    expect(match).not.toBeNull();
    const token = match?.[1] as string;
    logSpy.mockRestore();

    await expect(
      caller.portal.resetPassword({ token, newPassword: "brand-new-pass-9" }),
    ).resolves.toEqual({ success: true });

    // Login with the new password works.
    const result = await caller.portal.login({ email: "alice@example.com", password: "brand-new-pass-9" });
    expect(await verifyPortalToken(result.token)).toBe(1);
    // Old password no longer works.
    await expectCode(
      caller.portal.login({ email: "alice@example.com", password: "portal-pass-123" }),
      "UNAUTHORIZED",
    );
    // The token is single-use: replaying it fails.
    await expectCode(
      caller.portal.resetPassword({ token, newPassword: "another-pass-9" }),
      "BAD_REQUEST",
    );
  });

  it("an expired token is rejected", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    await caller.portal.requestReset({ email: "alice@example.com" });
    const logged = logSpy.mock.calls.map((c) => String(c[0])).join("\n");
    const token = logged.match(/\/portal\/reset\?token=([a-f0-9]+)/)?.[1] as string;
    logSpy.mockRestore();

    // Expire the token.
    accountA.resetExpiresAt = new Date(Date.now() - 1000);
    await expectCode(
      caller.portal.resetPassword({ token, newPassword: "brand-new-pass-9" }),
      "BAD_REQUEST",
    );
  });

  it("requestReset for an unknown email still returns success (no enumeration)", async () => {
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    await expect(caller.portal.requestReset({ email: "nobody@example.com" })).resolves.toEqual({
      success: true,
    });
    expect(portalDb.setResetToken).not.toHaveBeenCalled();
  });

  it("listResetRequests is admin-only and exposes the pending link", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const { ctx } = makeCtx();
    const caller = appRouter.createCaller(ctx);
    await caller.portal.requestReset({ email: "alice@example.com" });
    logSpy.mockRestore();

    const adminUser = {
      id: 1,
      businessId: 1,
      openId: "admin-openid",
      name: "Owner",
      email: "owner@example.com",
      loginMethod: "email",
      role: "admin",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
      passwordHash: null,
    } as TrpcContext["user"];
    const { ctx: adminCtx } = makeCtx(undefined, adminUser);
    const adminCaller = appRouter.createCaller(adminCtx);
    const pending = await adminCaller.portal.listResetRequests();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ email: "alice@example.com", clientId: 1 });
    expect(pending[0].resetLink).toMatch(/^\/portal\/reset\?token=[a-f0-9]+$/);

    // A portal caller (or nobody) cannot list reset requests.
    const token = await loginAsA();
    const { ctx: portalCtx } = makeCtx(token);
    await expectCode(appRouter.createCaller(portalCtx).portal.listResetRequests(), "UNAUTHORIZED");
    await expectCode(caller.portal.listResetRequests(), "UNAUTHORIZED");
  });
});
