/**
 * Phase 8 — tenancy: signup / onboarding / team (MOCKED db).
 *
 * Covers the tenancy, businesses and team routers in
 * server/tenancyRouter.ts against an in-memory mock of the db module, so
 * the signup -> invite -> accept journey, the last-owner guard, the
 * signup rate limit and the profile/onboarding reads run without a real
 * database. The live cross-tenant isolation proofs are in
 * tests/tenancy-phase8-live.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { router } from "../server/_core/trpc";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import { hashPassword, verifyPassword } from "../server/_core/passwords";
import {
  __resetTenancyRateLimits,
  tenancyRouter,
  businessesRouter,
  teamRouter,
} from "../server/tenancyRouter";

vi.mock("../server/db", () => {
  const fn = () => vi.fn();
  return {
    getUserByEmail: fn(),
    getBusinessBySlug: fn(),
    getBusinessById: fn(),
    createBusiness: fn(),
    createStaffUser: fn(),
    updateBusiness: fn(),
    getBusinessSettings: fn(),
    upsertBusinessSettings: fn(),
    getServiceCategories: fn(),
    createServiceCategory: fn(),
    getBusinessUsers: fn(),
    getBusinessUserById: fn(),
    updateBusinessUser: fn(),
    countBusinessOwners: fn(),
    getBusinessOwnerId: fn(),
    createInvitation: fn(),
    getInvitationsForBusiness: fn(),
    findInvitationByToken: fn(),
    markInvitationAccepted: fn(),
    logAudit: fn(),
    getAuditLog: fn(),
    getClients: fn(),
    getServiceRequests: fn(),
    getLeads: fn(),
    hasBookingLead: fn(),
    getPriceBookItems: fn(),
    isBusinessUsable: fn(),
  };
});

vi.mock("../server/_core/sdk", () => ({
  sdk: { createSessionToken: vi.fn(async () => "test-session-token") },
}));

const TEST_PASSWORD = ["Str", "0ng", "Pass!"].join("");

// The three routers under one caller, like the real appRouter mount.
const tenancyAppRouter = router({
  tenancy: tenancyRouter,
  businesses: businessesRouter,
  team: teamRouter,
});

const mockedDb = vi.mocked(db);

type UserRow = NonNullable<TrpcContext["user"]>;

function makeUser(overrides: Partial<UserRow>): UserRow {
  return {
    id: 1,
    businessId: 1,
    openId: "owner-openid",
    name: "Owner",
    email: "owner@example.com",
    loginMethod: "password",
    role: "owner",
    isActive: true,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    lastSignedIn: new Date("2026-01-01T00:00:00Z"),
    passwordHash: null,
    ...overrides,
  } as UserRow;
}

const ownerUser = makeUser({});
const secondOwnerUser = makeUser({
  id: 2,
  openId: "owner2-openid",
  email: "owner2@example.com",
});
const techUser = makeUser({
  id: 5,
  openId: "tech-openid",
  name: "Mike Tech",
  email: "tech@example.com",
  role: "technician",
});
const platformAdminUser = makeUser({
  id: 99,
  openId: "platform-openid",
  role: "admin",
  businessId: null,
});

function makeCtx(user: UserRow | null, ip = "203.0.113.1") {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const ctx = {
    user,
    req: { hostname: "localhost", protocol: "http", headers: {}, ip },
    res,
  } as unknown as TrpcContext;
  return { ctx, res };
}

function caller(user: UserRow | null, ip = "203.0.113.1") {
  return tenancyAppRouter.createCaller(makeCtx(user, ip).ctx);
}

async function expectCode(promise: Promise<unknown>, code: string) {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
  }
}

// --- In-memory store backing the mocked db module ---
let businesses: any[];
let users: any[];
let settings: Map<number, any>;
let categories: any[];
let invitations: any[];
let audit: any[];
let clients: any[];
let jobs: any[];
let leads: any[];
let nextId: number;

function installStoreMocks() {
  mockedDb.getUserByEmail.mockImplementation(async (email: string) =>
    users.find((u) => u.email.toLowerCase() === email.toLowerCase()),
  );
  mockedDb.getBusinessBySlug.mockImplementation(
    async (slug: string) => businesses.find((b) => b.slug === slug) ?? null,
  );
  mockedDb.getBusinessById.mockImplementation(
    async (id: number) => businesses.find((b) => b.id === id) ?? null,
  );
  mockedDb.createBusiness.mockImplementation(async (data: any) => {
    const id = nextId++;
    businesses.push({
      id,
      logo: null,
      trialEndsAt: data.trialEndsAt ?? null,
      graceEndsAt: null,
      ...data,
    });
    return id;
  });
  mockedDb.createStaffUser.mockImplementation(async (data: any) => {
    const id = nextId++;
    users.push({
      id,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: null,
      ...data,
    });
    return id;
  });
  mockedDb.updateBusiness.mockImplementation(async (id: number, patch: any) => {
    const row = businesses.find((b) => b.id === id);
    if (row) Object.assign(row, patch);
  });
  mockedDb.getBusinessSettings.mockImplementation(
    async (businessId: number) => settings.get(businessId) ?? null,
  );
  mockedDb.upsertBusinessSettings.mockImplementation(
    async (businessId: number, data: any) => {
      settings.set(businessId, {
        ...(settings.get(businessId) ?? {}),
        ...data,
      });
    },
  );
  mockedDb.getServiceCategories.mockImplementation(async (businessId: number) =>
    categories.filter((c) => c.businessId === businessId),
  );
  mockedDb.createServiceCategory.mockImplementation(async (data: any) => {
    const id = nextId++;
    categories.push({ id, ...data });
    return id;
  });
  mockedDb.getBusinessUsers.mockImplementation(async (businessId: number) =>
    users.filter((u) => u.businessId === businessId),
  );
  mockedDb.getBusinessUserById.mockImplementation(
    async (businessId: number, id: number) =>
      users.find((u) => u.businessId === businessId && u.id === id) ?? null,
  );
  mockedDb.updateBusinessUser.mockImplementation(
    async (_businessId: number, id: number, patch: any) => {
      const row = users.find((u) => u.id === id);
      if (row) Object.assign(row, patch);
    },
  );
  mockedDb.countBusinessOwners.mockImplementation(
    async (businessId: number) =>
      users.filter((u) => u.businessId === businessId && u.role === "owner")
        .length,
  );
  mockedDb.getBusinessOwnerId.mockImplementation(
    async (businessId: number) =>
      users.find((u) => u.businessId === businessId && u.role === "owner")
        ?.id ?? null,
  );
  mockedDb.createInvitation.mockImplementation(async (data: any) => {
    const id = nextId++;
    invitations.push({ id, acceptedAt: null, createdAt: new Date(), ...data });
    return id;
  });
  mockedDb.getInvitationsForBusiness.mockImplementation(
    async (businessId: number) =>
      invitations.filter((i) => i.businessId === businessId),
  );
  // Mirrors the real db: only unaccepted, unexpired invitations, hash-verified.
  mockedDb.findInvitationByToken.mockImplementation(async (token: string) => {
    const now = Date.now();
    for (const inv of invitations) {
      if (inv.acceptedAt) continue;
      if (new Date(inv.expiresAt).getTime() <= now) continue;
      if (await verifyPassword(token, inv.tokenHash)) return inv;
    }
    return null;
  });
  mockedDb.markInvitationAccepted.mockImplementation(async (id: number) => {
    const inv = invitations.find((i) => i.id === id);
    if (inv) inv.acceptedAt = new Date();
  });
  mockedDb.logAudit.mockImplementation(async (data: any) => {
    const id = nextId++;
    audit.push({ id, createdAt: new Date(), ...data });
    return id;
  });
  mockedDb.getAuditLog.mockImplementation(
    async (businessId: number, limit?: number) =>
      audit.filter((a) => a.businessId === businessId).slice(0, limit ?? 50),
  );
  mockedDb.getClients.mockImplementation(async (businessId: number) =>
    clients.filter((c) => c.businessId === businessId),
  );
  mockedDb.getServiceRequests.mockImplementation(async (businessId: number) =>
    jobs.filter((j) => j.businessId === businessId),
  );
  // Mirrors the real db.hasBookingLead: only source "booking" counts.
  mockedDb.getLeads.mockImplementation(async (businessId: number) =>
    leads.filter((l) => l.businessId === businessId),
  );
  mockedDb.hasBookingLead.mockImplementation(async (businessId: number) =>
    leads.some((l) => l.businessId === businessId && l.source === "booking"),
  );
  mockedDb.getPriceBookItems.mockImplementation(async () => []);
  mockedDb.isBusinessUsable.mockImplementation(() => true);
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetTenancyRateLimits();
  businesses = [
    {
      id: 1,
      name: "HandyPro Demo Co.",
      slug: "handypro-demo-co",
      logo: null,
      timezone: "America/New_York",
      plan: "pro",
      status: "active",
      trialEndsAt: null,
      graceEndsAt: null,
    },
  ];
  users = [
    {
      id: 1,
      businessId: 1,
      openId: "owner-openid",
      name: "Owner",
      email: "owner@example.com",
      role: "owner",
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
      passwordHash: "x",
    },
    {
      id: 5,
      businessId: 1,
      openId: "tech-openid",
      name: "Mike Tech",
      email: "tech@example.com",
      role: "technician",
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
      passwordHash: "x",
    },
  ];
  settings = new Map([
    [
      1,
      {
        businessId: 1,
        businessName: "HandyPro Demo Co.",
        phone: "(313) 555-0100",
        email: "office@demo.handyman",
        timezone: "America/New_York",
      },
    ],
  ]);
  categories = [
    { id: 1, businessId: 1, name: "Plumbing", isActive: true },
    { id: 2, businessId: 1, name: "Electrical", isActive: true },
  ];
  invitations = [];
  audit = [];
  clients = [];
  jobs = [];
  leads = [];
  nextId = 100;
  installStoreMocks();
});

describe("tenancy.signup", () => {
  it("creates a trialing business + owner + settings + 6 categories and logs the owner in", async () => {
    const { ctx, res } = makeCtx(null);
    const c = tenancyAppRouter.createCaller(ctx);
    const result = await c.tenancy.signup({
      businessName: "New Horizons Handyman",
      ownerName: "Nina Owner",
      ownerEmail: "nina@example.com",
      password: TEST_PASSWORD,
      timezone: "America/Chicago",
    });
    expect(result.business.slug).toBe("new-horizons-handyman");
    expect(result.business.plan).toBe("trial");
    expect(result.business.status).toBe("trialing");
    expect(result.token).toBe("test-session-token");
    expect(res.cookie).toHaveBeenCalledTimes(1);
    const business = businesses.find((b) => b.slug === "new-horizons-handyman");
    expect(business).toBeDefined();
    expect(new Date(business.trialEndsAt).getTime()).toBeGreaterThan(
      Date.now() + 13 * 24 * 60 * 60 * 1000,
    );
    const owner = users.find((u) => u.email === "nina@example.com");
    expect(owner?.role).toBe("owner");
    expect(owner?.businessId).toBe(business.id);
    expect(await verifyPassword("Str0ngPass!", owner.passwordHash)).toBe(true);
    expect(settings.get(business.id)?.businessName).toBe(
      "New Horizons Handyman",
    );
    expect(
      categories.filter((cat) => cat.businessId === business.id),
    ).toHaveLength(6);
    expect(
      audit.some(
        (a) => a.action === "business.signup" && a.businessId === business.id,
      ),
    ).toBe(true);
  });

  it("uniquifies the slug on collision", async () => {
    const c = caller(null);
    const result = await c.tenancy.signup({
      businessName: "HandyPro Demo Co.",
      ownerName: "Copy Owner",
      ownerEmail: "copy@example.com",
      password: TEST_PASSWORD,
    });
    expect(result.business.slug).toBe("handypro-demo-co-2");
  });

  it("rejects an already-registered owner email and an invalid timezone", async () => {
    const c = caller(null);
    await expectCode(
      c.tenancy.signup({
        businessName: "Dup Co",
        ownerName: "Dup",
        ownerEmail: "owner@example.com",
        password: "Str0ngPass!",
      }),
      "BAD_REQUEST",
    );
    await expectCode(
      c.tenancy.signup({
        businessName: "Bad TZ Co",
        ownerName: "T",
        ownerEmail: "tz@example.com",
        password: "Str0ngPass!",
        timezone: "Mars/Olympus",
      }),
      "BAD_REQUEST",
    );
  });

  it("rate-limits to 5 signups per IP per hour", async () => {
    const c = caller(null, "203.0.113.77");
    for (let i = 0; i < 5; i++) {
      await c.tenancy.signup({
        businessName: `Rate Co ${i}`,
        ownerName: "R",
        ownerEmail: `rate${i}@example.com`,
        password: TEST_PASSWORD,
      });
    }
    await expectCode(
      c.tenancy.signup({
        businessName: "Rate Co 5",
        ownerName: "R",
        ownerEmail: "rate5@example.com",
        password: "Str0ngPass!",
      }),
      "TOO_MANY_REQUESTS",
    );
    // Another IP is unaffected.
    const other = caller(null, "203.0.113.78");
    await expect(
      other.tenancy.signup({
        businessName: "Other Co",
        ownerName: "O",
        ownerEmail: "other@example.com",
        password: "Str0ngPass!",
      }),
    ).resolves.toMatchObject({
      business: expect.objectContaining({ slug: "other-co" }),
    });
  });
});

describe("tenancy.acceptInvite + team.invite journey", () => {
  it("invite returns the link once; accept creates the user in that business and marks the invite accepted", async () => {
    const owner = caller(ownerUser);
    const { invitation, inviteLink } = await owner.team.invite({
      email: "newtech@example.com",
      role: "technician",
    });
    expect(inviteLink).toMatch(/^\/invite\?token=[0-9a-f]{64}$/);
    expect(invitation.email).toBe("newtech@example.com");
    const token = inviteLink.split("token=")[1];

    const c = caller(null);
    const result = await c.tenancy.acceptInvite({
      token,
      name: "New Tech",
      password: "Str0ngPass!",
    });
    expect(result.business.id).toBe(1);
    expect(result.token).toBe("test-session-token");
    const user = users.find((u) => u.email === "newtech@example.com");
    expect(user?.role).toBe("technician");
    expect(user?.businessId).toBe(1);
    expect(
      invitations.find((i) => i.id === invitation.id)?.acceptedAt,
    ).not.toBeNull();
    expect(audit.some((a) => a.action === "team.invite.accepted")).toBe(true);

    // The same token is single-use.
    await expectCode(
      c.tenancy.acceptInvite({ token, name: "Again", password: "Str0ngPass!" }),
      "BAD_REQUEST",
    );
  });

  it("rejects unknown tokens and duplicate invites / existing members", async () => {
    const c = caller(null);
    await expectCode(
      c.tenancy.acceptInvite({
        token: "nope",
        name: "N",
        password: "Str0ngPass!",
      }),
      "BAD_REQUEST",
    );
    const owner = caller(ownerUser);
    await owner.team.invite({ email: "dup@example.com", role: "office" });
    await expectCode(
      owner.team.invite({ email: "dup@example.com", role: "office" }),
      "BAD_REQUEST",
    );
    await expectCode(
      owner.team.invite({ email: "owner@example.com", role: "office" }),
      "BAD_REQUEST",
    );
  });
});

describe("businesses.profile / onboarding", () => {
  it("profile reads with {} and updates with fields; updateProfile is the same handler", async () => {
    const c = caller(ownerUser);
    const read = await c.businesses.profile({});
    expect(read).toMatchObject({
      id: 1,
      name: "HandyPro Demo Co.",
      phone: "(313) 555-0100",
    });
    const updated = await c.businesses.profile({
      name: "Renamed Co.",
      phone: "(313) 555-9999",
    });
    expect(updated.name).toBe("Renamed Co.");
    expect(updated.phone).toBe("(313) 555-9999");
    expect(businesses.find((b) => b.id === 1)?.name).toBe("Renamed Co.");
    const viaAlias = await c.businesses.updateProfile({
      timezone: "America/Chicago",
    });
    expect(viaAlias.timezone).toBe("America/Chicago");
    await expectCode(
      c.businesses.profile({ timezone: "Mars/Olympus" }),
      "BAD_REQUEST",
    );
  });

  it("onboarding checklist is derived from real data", async () => {
    const c = caller(ownerUser);
    const fresh = await c.businesses.onboarding();
    expect(fresh).toEqual({
      profile: true, // settings has businessName + phone
      categories: true, // 2 active categories
      priceBook: false,
      teamInvited: true, // 2 users (owner + tech) already on the team
      firstClient: false,
      firstBooking: false,
      allDone: false,
    });
    clients.push({ id: 9, businessId: 1 });
    jobs.push({ id: 9, businessId: 1 });
    const invited = await c.businesses.onboarding();
    expect(invited.firstClient).toBe(true);
    expect(invited.firstBooking).toBe(true);
    expect(invited.teamInvited).toBe(true);
  });

  it("firstBooking is true from a booking-source lead alone, false for a manual lead alone", async () => {
    const c = caller(ownerUser);
    // A public booking creates only a Lead (source "booking"), never a
    // serviceRequest — that lead IS the first booking (Defect #1).
    expect((await c.businesses.onboarding()).firstBooking).toBe(false);
    leads.push({ id: 11, businessId: 1, source: "manual" });
    expect((await c.businesses.onboarding()).firstBooking).toBe(false);
    leads.push({ id: 12, businessId: 1, source: "booking" });
    expect((await c.businesses.onboarding()).firstBooking).toBe(true);
  });

  it("a platform admin (no business) gets FORBIDDEN on business procedures", async () => {
    const c = caller(platformAdminUser);
    await expectCode(c.businesses.profile({}), "FORBIDDEN");
    await expectCode(c.businesses.onboarding(), "FORBIDDEN");
    await expectCode(c.team.list(), "FORBIDDEN");
  });

  it("a technician cannot use the team or business admin procedures", async () => {
    const c = caller(techUser);
    await expectCode(c.team.list(), "FORBIDDEN");
    await expectCode(c.businesses.profile({}), "FORBIDDEN");
  });
});

describe("team.list / updateRole / deactivate / reactivate / auditLog", () => {
  it("list returns users (no passwordHash) plus pending invitations", async () => {
    const c = caller(ownerUser);
    await c.team.invite({ email: "pending@example.com", role: "office" });
    const result = await c.team.list();
    expect(result.users).toHaveLength(2);
    expect(result.users.every((u: any) => !("passwordHash" in u))).toBe(true);
    expect(result.invitations).toHaveLength(1);
    expect(result.invitations[0].email).toBe("pending@example.com");
  });

  it("updateRole changes a role; demoting the last owner is FORBIDDEN", async () => {
    const c = caller(ownerUser);
    const changed = await c.team.updateRole({ userId: 5, role: "office" });
    expect(changed).not.toBeNull();
    expect(changed!.role).toBe("office");
    await expectCode(
      c.team.updateRole({ userId: 1, role: "admin" }),
      "FORBIDDEN",
    );
    await expectCode(
      c.team.updateRole({ userId: 999, role: "admin" }),
      "NOT_FOUND",
    );
    // With a second owner present, demoting one is fine.
    users.push({ ...secondOwnerUser, id: 2 });
    const demoted = await c.team.updateRole({ userId: 1, role: "admin" });
    expect(demoted).not.toBeNull();
    expect(demoted!.role).toBe("admin");
  });

  it("deactivate/reactivate flip isActive; deactivating the last owner is FORBIDDEN", async () => {
    const c = caller(ownerUser);
    const off = await c.team.deactivate({ userId: 5 });
    expect(off).toEqual({ id: 5, isActive: false });
    expect(users.find((u) => u.id === 5)?.isActive).toBe(false);
    const on = await c.team.reactivate({ userId: 5 });
    expect(on).toEqual({ id: 5, isActive: true });
    await expectCode(c.team.deactivate({ userId: 1 }), "FORBIDDEN");
    await expectCode(c.team.deactivate({ userId: 999 }), "NOT_FOUND");
  });

  it("auditLog lists the team's actions", async () => {
    const c = caller(ownerUser);
    await c.team.invite({ email: "audit@example.com", role: "technician" });
    await c.team.updateRole({ userId: 5, role: "office" });
    const rows = await c.team.auditLog({});
    expect(rows.map((r: any) => r.action)).toEqual(
      expect.arrayContaining(["team.invite.created", "team.role.changed"]),
    );
    expect(rows.every((r: any) => r.businessId === undefined)).toBe(true); // businessId is never exposed
  });
});
