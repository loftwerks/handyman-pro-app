/**
 * Phase 8 — tenancy isolation, LIVE against the real dev database.
 *
 * Proves cross-tenant isolation end to end with the real db + routers:
 * staff get/list on the other business's ids, portal cross-business,
 * booking slug isolation, per-business counters, scheduler and
 * integrations per-business, and the signup -> invite -> accept journey.
 * Skipped when DATABASE_URL is not set. Rows created by the journey test
 * are deleted in afterAll; everything else is read-only against the
 * canonical seed (business 1 = HandyPro Demo Co., business 2 = Harbor
 * City Handyman).
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import { generateEstimateNumber, generateInvoiceNumber } from "../server/db";
import {
  getSchedulerStatus,
  runSchedulerTick,
} from "../server/recurring-scheduler";
import {
  auditLog,
  businesses,
  businessSettings,
  integrationSettings,
  invitations,
  leads,
  serviceCategories,
  users,
} from "../drizzle/schema";

const hasDb = Boolean(process.env.DATABASE_URL);
const TEST_PASSWORD = ["Str", "0ng", "Pass!"].join("");
const RUN_ID = Date.now().toString(36);

let b1ClientId = 0;
let b2ClientId = 0;
let b1JobId = 0;
let b2JobId = 0;
let b1EstimateId = 0;
let b2OwnerId = 0;
let journeyBusinessId = 0;

function makeStaffCtx(
  userId: number,
  businessId: number,
  role: "owner" | "admin" | "technician" = "admin",
) {
  const user = {
    id: userId,
    businessId,
    openId: `user-${userId}-openid`,
    name: role === "owner" ? "Harbor City Owner" : "Owner",
    email: role === "owner" ? "owner2@demo.handyman" : "owner@demo.handyman",
    loginMethod: "password",
    role,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
    passwordHash: null,
  } as unknown as TrpcContext["user"];
  const res = { cookie: () => undefined, clearCookie: () => undefined };
  const ctx = {
    user,
    req: {
      hostname: "localhost",
      protocol: "http",
      headers: {},
      ip: "127.0.0.1",
    },
    res,
  } as unknown as TrpcContext;
  return ctx;
}

function b1Caller() {
  return appRouter.createCaller(makeStaffCtx(1, 1, "admin"));
}

function b2Caller() {
  return appRouter.createCaller(makeStaffCtx(b2OwnerId, 2, "owner"));
}

async function portalToken(email: string, password: string): Promise<string> {
  const caller = b1Caller();
  const result = await caller.portal.login({ email, password });
  return result.token;
}

function portalCaller(token: string) {
  const res = { cookie: () => undefined, clearCookie: () => undefined };
  const ctx = {
    user: null,
    req: {
      hostname: "localhost",
      protocol: "http",
      headers: { authorization: `Bearer ${token}` },
    },
    res,
  } as unknown as TrpcContext;
  return appRouter.createCaller(ctx);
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

describe.skipIf(!hasDb)("tenancy — live isolation (real db)", () => {
  beforeAll(async () => {
    const conn = await db.getDb();
    expect(
      conn,
      "dev DB must be available (DATABASE_URL from .env)",
    ).toBeTruthy();
    const b1Clients = await db.getClients(1);
    const b2Clients = await db.getClients(2);
    // Other live files run in parallel and may add business-1 rows, so
    // assert lower bounds, not exact counts. Business 2 is only touched
    // by this file. Pick seed rows by name so the ids are deterministic.
    expect(b1Clients.length).toBeGreaterThanOrEqual(10);
    expect(b2Clients.length).toBeGreaterThanOrEqual(3);
    b1ClientId = b1Clients.find((c) => c.name === "Marcus Johnson")!.id;
    b2ClientId = b2Clients.find((c) => c.name === "Maya Chen")!.id;
    b1JobId = (await db.getServiceRequests(1))[0].id;
    b2JobId = (await db.getServiceRequests(2))[0].id;
    b1EstimateId = (await db.getEstimates(1))[0].id;
    b2OwnerId = (await db.getUserByEmail("owner2@demo.handyman"))!.id;
  });

  afterAll(async () => {
    if (!journeyBusinessId) return;
    const conn = await db.getDb();
    if (!conn) return;
    await conn
      .delete(auditLog)
      .where(eq(auditLog.businessId, journeyBusinessId));
    await conn
      .delete(invitations)
      .where(eq(invitations.businessId, journeyBusinessId));
    await conn.delete(leads).where(eq(leads.businessId, journeyBusinessId));
    await conn.delete(users).where(eq(users.businessId, journeyBusinessId));
    await conn
      .delete(serviceCategories)
      .where(eq(serviceCategories.businessId, journeyBusinessId));
    await conn
      .delete(businessSettings)
      .where(eq(businessSettings.businessId, journeyBusinessId));
    await conn.delete(businesses).where(eq(businesses.id, journeyBusinessId));
  });

  it("staff lists are scoped: business 1 sees only its own clients, invoices and estimates", async () => {
    const clients = await b1Caller().clients.list();
    expect(clients.length).toBeGreaterThanOrEqual(10);
    expect(clients.map((c) => c.name)).not.toContain("Maya Chen");
    const invoices = await b1Caller().invoices.list();
    expect(invoices.every((i) => !i.invoiceNumber.startsWith("INV-HC-"))).toBe(
      true,
    );
    const estimates = await b2Caller().estimates.list();
    expect(estimates).toHaveLength(1);
    expect(estimates[0].estimateNumber).toBe("EST-HC-0001");
  });

  it("staff get on the other business's ids is NOT_FOUND (existence is never leaked)", async () => {
    await expectCode(b1Caller().requests.get({ id: b2JobId }), "NOT_FOUND");
    await expectCode(
      b1Caller().clients.detail({ id: b2ClientId }),
      "NOT_FOUND",
    );
    await expectCode(
      b1Caller().invoices.get({ id: (await db.getInvoices(2))[0].id }),
      "NOT_FOUND",
    );
    await expectCode(b2Caller().requests.get({ id: b1JobId }), "NOT_FOUND");
    await expectCode(
      b2Caller().estimates.get({ id: b1EstimateId }),
      "NOT_FOUND",
    );
    await expectCode(
      b2Caller().clients.detail({ id: b1ClientId }),
      "NOT_FOUND",
    );
  });

  it("staff create on the other business's parent ids is NOT_FOUND", async () => {
    await expectCode(
      b1Caller().estimates.create({
        clientId: b2ClientId,
        title: "Cross-tenant estimate",
        lineItems: [{ description: "Work", quantity: 1, unitPrice: 10 }],
      }),
      "NOT_FOUND",
    );
    await expectCode(
      b2Caller().invoices.create({
        clientId: b1ClientId,
        items: [{ description: "Work", quantity: 1, unitPrice: 10, total: 10 }],
        subtotal: "10.00",
        total: "10.00",
      }),
      "NOT_FOUND",
    );
  });

  it("portal callers see only their own business: cross-business request is NOT_FOUND, invoices never cross", async () => {
    const marcusToken = await portalToken(
      "marcus.johnson@example.com",
      "ClientPass123!",
    );
    const mayaToken = await portalToken(
      "maya.chen@example.com",
      "ClientPass123!",
    );
    // Cross-business: as if the row does not exist (design §1.6).
    // Within one business, another customer's job stays FORBIDDEN.
    await expectCode(
      portalCaller(marcusToken).portal.myRequest({ id: b2JobId }),
      "NOT_FOUND",
    );
    await expectCode(
      portalCaller(mayaToken).portal.myRequest({ id: b1JobId }),
      "NOT_FOUND",
    );
    const mayaInvoices = await portalCaller(mayaToken).portal.myInvoices();
    expect(mayaInvoices.length).toBe(1);
    expect(mayaInvoices[0].invoiceNumber).toBe("INV-HC-0001");
    const marcusInvoices = await portalCaller(marcusToken).portal.myInvoices();
    expect(
      marcusInvoices.every((i) => !i.invoiceNumber.startsWith("INV-HC-")),
    ).toBe(true);
    // EST-HC-0001 belongs to Rosa Delgado (no portal account); Maya has
    // no estimates, and Marcus sees only business-1 estimates.
    const mayaEstimates = await portalCaller(mayaToken).portal.myEstimates();
    expect(mayaEstimates).toEqual([]);
    const marcusEstimates =
      await portalCaller(marcusToken).portal.myEstimates();
    expect(marcusEstimates.length).toBeGreaterThan(0);
    expect(
      marcusEstimates.every((e) => !e.estimateNumber.startsWith("EST-HC-")),
    ).toBe(true);
  });

  it("booking is isolated by slug: unknown slug is NOT_FOUND, a b2 booking lands in business 2", async () => {
    const caller = b1Caller();
    await expectCode(
      caller.booking.services({ businessSlug: "no-such-business" }),
      "NOT_FOUND",
    );
    await expectCode(
      caller.booking.submit({
        businessSlug: "no-such-business",
        name: "X",
        email: "x@example.com",
      }),
      "NOT_FOUND",
    );
    const b2Services = await caller.booking.services({
      businessSlug: "harbor-city-handyman",
    });
    expect(b2Services.map((s) => s.name)).toContain("Plumbing");
    const { leadId } = await caller.booking.submit({
      businessSlug: "harbor-city-handyman",
      name: "Harbor Booker",
      email: `harbor-booker-${RUN_ID}@example.com`,
      serviceId: b2Services[0].id,
    });
    expect(await db.getLeadById(2, leadId)).not.toBeNull();
    expect(await db.getLeadById(1, leadId)).toBeNull();
    const conn = await db.getDb();
    await conn!.delete(leads).where(eq(leads.id, leadId));
  });

  it("estimate and invoice numbers are per-business sequences", async () => {
    const b1a = await generateEstimateNumber(1);
    const b1b = await generateEstimateNumber(1);
    const b2a = await generateEstimateNumber(2);
    const b2b = await generateEstimateNumber(2);
    for (const n of [b1a, b1b, b2a, b2b]) expect(n).toMatch(/^EST-\d{6}$/);
    expect(parseInt(b1b.slice(4), 10)).toBeGreaterThan(
      parseInt(b1a.slice(4), 10),
    );
    expect(parseInt(b2b.slice(4), 10)).toBeGreaterThan(
      parseInt(b2a.slice(4), 10),
    );
    expect([b1a, b1b].some((n) => n === b2a || n === b2b)).toBe(false);
    const i1 = await generateInvoiceNumber(1);
    const i2 = await generateInvoiceNumber(2);
    expect(i1).toMatch(/^INV-\d{6}$/);
    expect(i2).toMatch(/^INV-\d{6}$/);
    // The two businesses count independently: business 2's invoice
    // sequence starts far below business 1's (seeded 10 invoices).
    expect(parseInt(i1.slice(4), 10)).toBeGreaterThan(
      parseInt(i2.slice(4), 10),
    );
  });

  it("scheduler status is per-business: business 2 has no recurring services to examine", async () => {
    await runSchedulerTick();
    const b2 = getSchedulerStatus(2);
    expect(b2.servicesExamined).toBe(0);
    expect(b2.lastRunAt).not.toBeNull();
    const agg = getSchedulerStatus();
    expect(agg.lastRunAt).not.toBeNull();
    expect(agg.totalRuns).toBeGreaterThanOrEqual(1);
  });

  it("integrations settings are per-business: a b1 setting never shows up for b2", async () => {
    // Retry once: another live file's beforeAll wipes integrationSettings.
    let b1: any = null;
    let b2: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await db.upsertIntegrationSettings(1, "sendgrid", {
        senderEmail: `b1-only-${RUN_ID}@example.com`,
      });
      const caller1 = b1Caller();
      const caller2 = b2Caller();
      const all1 = await caller1.integrations.statusAll();
      const all2 = await caller2.integrations.statusAll();
      b1 = all1.find((r) => r.integration === "sendgrid");
      b2 = all2.find((r) => r.integration === "sendgrid");
      if (b1?.senderEmail === `b1-only-${RUN_ID}@example.com`) break;
    }
    expect(b1?.senderEmail).toBe(`b1-only-${RUN_ID}@example.com`);
    expect(b2?.senderEmail).toBeNull();
    expect(b2?.status).toBe("not_configured");
    const conn = await db.getDb();
    await conn!
      .delete(integrationSettings)
      .where(eq(integrationSettings.businessId, 1));
  });

  it("signup -> invite -> accept journey creates a live third business", async () => {
    const publicCaller = appRouter.createCaller({
      user: null,
      req: {
        hostname: "localhost",
        protocol: "http",
        headers: {},
        ip: `203.0.113.${100 + (parseInt(RUN_ID.slice(-2), 36) % 100)}`,
      },
      res: { cookie: () => undefined, clearCookie: () => undefined },
    } as unknown as TrpcContext);
    const ownerEmail = `journey-owner-${RUN_ID}@example.com`;
    const signed = await publicCaller.tenancy.signup({
      businessName: `Journey Co ${RUN_ID}`,
      ownerName: "Journey Owner",
      ownerEmail,
      password: TEST_PASSWORD,
    });
    expect(signed.business.status).toBe("trialing");
    expect(signed.business.plan).toBe("trial");
    journeyBusinessId = signed.business.id;
    const owner = (await db.getUserByEmail(ownerEmail))!;
    expect(owner.businessId).toBe(journeyBusinessId);
    expect(owner.role).toBe("owner");
    expect((await db.getServiceCategories(journeyBusinessId)).length).toBe(6);

    const ownerCaller = appRouter.createCaller(
      makeStaffCtx(owner.id, journeyBusinessId, "owner"),
    );
    const { inviteLink } = await ownerCaller.team.invite({
      email: `journey-tech-${RUN_ID}@example.com`,
      role: "technician",
    });
    const token = inviteLink.split("token=")[1];
    const accepted = await publicCaller.tenancy.acceptInvite({
      token,
      name: "Journey Tech",
      password: TEST_PASSWORD,
    });
    expect(accepted.business.id).toBe(journeyBusinessId);
    const tech = await db.getUserByEmail(`journey-tech-${RUN_ID}@example.com`);
    expect(tech?.businessId).toBe(journeyBusinessId);
    expect(tech?.role).toBe("technician");

    // The new owner sees their own onboarding state and team.
    const profile = await ownerCaller.businesses.profile({});
    expect(profile.name).toBe(`Journey Co ${RUN_ID}`);

    // Defect #1 regression (live): a public booking completes the
    // "First booking" onboarding step even though it creates only a Lead
    // (source "booking"), never a serviceRequest.
    expect((await ownerCaller.businesses.onboarding()).firstBooking).toBe(
      false,
    );
    const services = await publicCaller.booking.services({
      businessSlug: signed.business.slug,
    });
    const { leadId } = await publicCaller.booking.submit({
      businessSlug: signed.business.slug,
      name: "Journey Booker",
      email: `journey-booker-${RUN_ID}@example.com`,
      serviceId: services[0].id,
    });
    expect(await db.getLeadById(journeyBusinessId, leadId)).not.toBeNull();
    expect((await ownerCaller.businesses.onboarding()).firstBooking).toBe(
      true,
    );

    const team = await ownerCaller.team.list();
    expect(team.users.map((u) => u.email)).toContain(
      `journey-tech-${RUN_ID}@example.com`,
    );
    const log = await ownerCaller.team.auditLog({});
    expect(log.map((r) => r.action)).toContain("team.invite.created");
  });
});
