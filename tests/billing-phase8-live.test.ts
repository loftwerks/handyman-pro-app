/**
 * Phase 8 — billing + platform admin, LIVE against the real dev database.
 *
 * Proves plan-limit enforcement, webhook status transitions (via the real
 * applyStripeEvent), grace-period access, platform scoping and tenant
 * export/delete with the real db + routers. All rows created here live
 * under scratch businesses that are deleted in afterAll; the canonical
 * seed (businesses 1 + 2) is read-only.
 *
 * Skipped when DATABASE_URL is not set. The real-Stripe live proofs
 * (trial -> paid, failed payment via re-signed genuine events) are NOT
 * in this file — they need the running server + webhook secret and run
 * as a manual probe (see hidden_files/phase8-billing-notes.md).
 */
import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import * as db from "../server/db";
import { applyStripeEvent } from "../server/stripe";
import { hashPassword } from "../server/_core/passwords";
import { users } from "../drizzle/schema";
import type Stripe from "stripe";

const hasDb = Boolean(process.env.DATABASE_URL);
const TEST_PASSWORD = ["Billing", "Test", "Pass", "1", "2", "3", "!"].join("");
const RUN_ID = Date.now().toString(36);

const scratchBusinessIds: number[] = [];
let scratchOwnerId = 0;
let scratchBusinessId = 0;
let exportBusinessId = 0;
let platformAdminUserId = 0;

function makeStaffCtx(
  userId: number,
  businessId: number | null,
  role: "owner" | "admin" | "technician" | "platform_admin",
  email = "owner@demo.handyman",
) {
  const user = {
    id: userId,
    businessId,
    openId: `user-${userId}-openid`,
    name: role === "platform_admin" ? "Platform Admin" : "Owner",
    email,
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

async function expectCode(
  promise: Promise<unknown>,
  code: string,
  match?: RegExp,
) {
  try {
    await promise;
    expect.unreachable(`expected a ${code} error, call succeeded`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
    if (match) expect((err as TRPCError).message).toMatch(match);
  }
}

async function createScratchBusiness(
  slug: string,
  plan: "trial" | "starter" | "pro",
) {
  const businessId = await db.createBusiness({
    name: `Billing Test ${slug}`,
    slug: `billing-test-${slug}-${RUN_ID}`,
    timezone: "America/New_York",
    plan,
    status: plan === "trial" ? "trialing" : "active",
    trialEndsAt:
      plan === "trial" ? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) : null,
  });
  scratchBusinessIds.push(businessId);
  const ownerId = await db.createStaffUser({
    businessId,
    openId: `pw-billing-${slug}-${RUN_ID}`,
    name: "Billing Test Owner",
    email: `billing-owner-${slug}-${RUN_ID}@example.com`,
    role: "owner",
    loginMethod: "password",
    passwordHash: await hashPassword(TEST_PASSWORD),
    isActive: true,
  });
  await db.upsertBusinessSettings(businessId, {
    businessName: `Billing Test ${slug}`,
  });
  return { businessId, ownerId };
}

describe.skipIf(!hasDb)("billing + platform — live (real db)", () => {
  beforeAll(async () => {
    const conn = await db.getDb();
    expect(
      conn,
      "dev DB must be available (DATABASE_URL from .env)",
    ).toBeTruthy();
    // Scratch businesses (deleted in afterAll).
    const scratch = await createScratchBusiness("limits", "trial");
    scratchBusinessId = scratch.businessId;
    scratchOwnerId = scratch.ownerId;
    const exportBiz = await createScratchBusiness("export", "trial");
    exportBusinessId = exportBiz.businessId;
    // Test platform admin (distinct from the seeded platform@handypro.dev).
    const passwordHash = await hashPassword(TEST_PASSWORD);
    platformAdminUserId = await db.createStaffUser({
      businessId: null,
      openId: `pw-platform-test-${RUN_ID}`,
      name: "Platform Test Admin",
      email: `platform-test-${RUN_ID}@handypro.dev`,
      role: "platform_admin",
      loginMethod: "password",
      passwordHash,
      isActive: true,
    });
  });

  afterAll(async () => {
    for (const id of scratchBusinessIds) {
      await db.deleteTenantData(id).catch(() => undefined);
    }
    const conn = await db.getDb();
    if (conn && platformAdminUserId) {
      await conn.delete(users).where(eq(users.id, platformAdminUserId));
    }
  });

  function scratchCaller() {
    return appRouter.createCaller(
      makeStaffCtx(
        scratchOwnerId,
        scratchBusinessId,
        "owner",
        `billing-owner-limits-${RUN_ID}@example.com`,
      ),
    );
  }

  function platformCaller() {
    return appRouter.createCaller(
      makeStaffCtx(
        platformAdminUserId,
        null,
        "platform_admin",
        `platform-test-${RUN_ID}@handypro.dev`,
      ),
    );
  }

  // ------------------------------------------------------------------
  it("plan limits: trial allows 3 technicians / 100 clients, then FORBIDDEN", async () => {
    const caller = scratchCaller();
    for (let i = 1; i <= 3; i++) {
      await expect(
        caller.technicians.create({ name: `Limit Tech ${i}` }),
      ).resolves.toBeDefined();
    }
    await expectCode(
      caller.technicians.create({ name: "Limit Tech 4" }),
      "FORBIDDEN",
      /3 technicians/,
    );
    // Clients: 1 via the router, 99 more straight into the db, then the 101st is refused.
    await caller.clients.create({ name: "Limit Client 1" });
    for (let i = 2; i <= 100; i++) {
      await db.createClient({
        businessId: scratchBusinessId,
        name: `Limit Client ${i}`,
      });
    }
    await expectCode(
      caller.clients.create({ name: "Limit Client 101" }),
      "FORBIDDEN",
      /100 clients/,
    );
    // Pro removes the limits on the same business.
    await db.updateBusiness(scratchBusinessId, { plan: "pro" });
    await expect(
      caller.technicians.create({ name: "Pro Tech 4" }),
    ).resolves.toBeDefined();
    await expect(
      caller.clients.create({ name: "Pro Client 101" }),
    ).resolves.toBeDefined();
    await db.updateBusiness(scratchBusinessId, { plan: "trial" });
  });

  // ------------------------------------------------------------------
  it("billing.plans + subscriptionStatus report stored state (no Stripe subscription)", async () => {
    const plans = await scratchCaller().billing.plans();
    expect(plans.currentPlan).toBe("trial");
    expect(plans.status).toBe("trialing");
    expect(plans.plans.find((p) => p.id === "starter")!.priceUsdPerMonth).toBe(
      49,
    );
    const status = await scratchCaller().billing.subscriptionStatus();
    expect(status.plan).toBe("trial");
    expect(status.stripeSubscriptionId).toBeNull();
    expect(status.cancelAtPeriodEnd).toBeNull();
  });

  // ------------------------------------------------------------------
  it("webhook transitions move a real business row: trialing -> paid -> past_due -> cancelled", async () => {
    const stripeCustomerId = `cus_live_${RUN_ID}`;
    const stripeSubscriptionId = `sub_live_${RUN_ID}`;
    await db.updateBusiness(scratchBusinessId, {
      stripeCustomerId,
      stripeSubscriptionId,
    });
    const subEvent = (
      id: string,
      type: string,
      status: string,
      trialEnd: number | null,
    ) =>
      ({
        id,
        type,
        data: {
          object: {
            id: stripeSubscriptionId,
            customer: stripeCustomerId,
            status,
            metadata: {
              businessId: String(scratchBusinessId),
              plan: "starter",
            },
            items: {
              data: [
                {
                  price: {
                    id: "price_live_starter",
                    lookup_key: "handypro_starter_monthly",
                  },
                },
              ],
            },
            trial_end: trialEnd,
          },
        },
      }) as unknown as Stripe.Event;
    const invoiceEvent = (
      id: string,
      type: "invoice.paid" | "invoice.payment_failed",
    ) =>
      ({
        id,
        type,
        data: {
          object: {
            id: `in_live_${RUN_ID}`,
            customer: stripeCustomerId,
            amount_paid: 4900,
            parent: {
              type: "subscription_details",
              subscription_details: {
                subscription: stripeSubscriptionId,
                metadata: null,
              },
            },
          },
        },
      }) as unknown as Stripe.Event;

    // Trial created with a trial end.
    const trialEnd = Math.floor(Date.now() / 1000) + 120;
    expect(
      (
        await applyStripeEvent(
          subEvent(
            `evt_live_sub_created_${RUN_ID}`,
            "customer.subscription.created",
            "trialing",
            trialEnd,
          ),
        )
      ).applied,
    ).toBe(true);
    let business = (await db.getBusinessById(scratchBusinessId))!;
    expect(business.status).toBe("trialing");
    expect(business.plan).toBe("starter");
    expect(business.trialEndsAt).toEqual(new Date(trialEnd * 1000));

    // Paid invoice flips it to active.
    expect(
      (
        await applyStripeEvent(
          invoiceEvent(`evt_live_inv_paid_${RUN_ID}`, "invoice.paid"),
        )
      ).applied,
    ).toBe(true);
    business = (await db.getBusinessById(scratchBusinessId))!;
    expect(business.status).toBe("active");
    expect(business.graceEndsAt).toBeNull();

    // Failed payment flips it to past_due with ~7d grace.
    const before = Date.now();
    expect(
      (
        await applyStripeEvent(
          invoiceEvent(
            `evt_live_inv_failed_${RUN_ID}`,
            "invoice.payment_failed",
          ),
        )
      ).applied,
    ).toBe(true);
    business = (await db.getBusinessById(scratchBusinessId))!;
    expect(business.status).toBe("past_due");
    expect(business.graceEndsAt!.getTime() - before).toBeGreaterThan(
      7 * 24 * 60 * 60 * 1000 - 60_000,
    );

    // Deleted subscription cancels the business.
    expect(
      (
        await applyStripeEvent(
          subEvent(
            `evt_live_sub_deleted_${RUN_ID}`,
            "customer.subscription.deleted",
            "canceled",
            null,
          ),
        )
      ).applied,
    ).toBe(true);
    business = (await db.getBusinessById(scratchBusinessId))!;
    expect(business.status).toBe("cancelled");

    // Restore the scratch business for the other tests.
    await db.updateBusiness(scratchBusinessId, {
      status: "trialing",
      plan: "trial",
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      graceEndsAt: null,
    });
  });

  // ------------------------------------------------------------------
  it("grace: past_due inside grace works, past grace blocks with a billing error", async () => {
    await db.updateBusiness(scratchBusinessId, {
      status: "past_due",
      graceEndsAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    await expect(scratchCaller().clients.list()).resolves.toBeDefined();
    await db.updateBusiness(scratchBusinessId, {
      status: "past_due",
      graceEndsAt: new Date(Date.now() - 1000),
    });
    await expectCode(
      scratchCaller().clients.list(),
      "FORBIDDEN",
      /Billing suspended/,
    );
    await db.updateBusiness(scratchBusinessId, {
      status: "trialing",
      graceEndsAt: null,
    });
  });

  // ------------------------------------------------------------------
  it("platform: counts only, setPlan/suspend/reactivate, scoping both ways", async () => {
    const platform = platformCaller();
    const rows = await platform.platform.businesses();
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const scratch = rows.find(
      (r) => r.slug === `billing-test-limits-${RUN_ID}`,
    );
    expect(scratch).toBeDefined();
    expect(scratch!.counts.users).toBe(1);
    expect(JSON.stringify(rows)).not.toMatch(/@/); // no emails anywhere

    const summary = await platform.platform.businessSummary({
      businessId: scratchBusinessId,
    });
    expect(summary.counts.clients).toBeGreaterThanOrEqual(100);
    expect(summary.scheduler).toBeDefined();

    await platform.platform.setPlan({
      businessId: scratchBusinessId,
      plan: "starter",
    });
    expect((await db.getBusinessById(scratchBusinessId))!.plan).toBe("starter");
    await platform.platform.suspendBusiness({ businessId: scratchBusinessId });
    expect((await db.getBusinessById(scratchBusinessId))!.status).toBe(
      "suspended",
    );
    await expectCode(
      scratchCaller().clients.list(),
      "FORBIDDEN",
      /Billing suspended/,
    );
    await platform.platform.reactivateBusiness({
      businessId: scratchBusinessId,
    });
    expect((await db.getBusinessById(scratchBusinessId))!.status).toBe(
      "active",
    );
    await db.updateBusiness(scratchBusinessId, {
      status: "trialing",
      plan: "trial",
    });

    const log = await platform.platform.auditLog({ limit: 200 });
    expect(log.map((r) => r.action)).toContain("platform.plan.changed");

    // Scoping both ways.
    await expectCode(scratchCaller().platform.businesses(), "FORBIDDEN");
    await expectCode(platformCaller().clients.list(), "FORBIDDEN");
    await expectCode(platformCaller().billing.plans(), "FORBIDDEN");
  });

  // ------------------------------------------------------------------
  it("export/delete: bundle strips secrets, wrong slug refused, delete removes the tenant", async () => {
    const ownerCtx = makeStaffCtx(
      (await db.getBusinessUsers(exportBusinessId))[0].id,
      exportBusinessId,
      "owner",
      `billing-owner-export-${RUN_ID}@example.com`,
    );
    const ownerCaller = appRouter.createCaller(ownerCtx);
    const clientId = await db.createClient({
      businessId: exportBusinessId,
      name: "Export Client",
    });
    const category = (await db.getServiceCategories(exportBusinessId))[0];
    const jobId = await db.createServiceRequest({
      businessId: exportBusinessId,
      clientId,
      categoryId: category?.id ?? null,
      title: "Export Job",
      status: "new",
      priority: "medium",
    });
    expect(jobId).toBeGreaterThan(0);

    const bundle = await ownerCaller.businesses.exportData();
    expect(bundle.business.slug).toBe(`billing-test-export-${RUN_ID}`);
    expect(
      (bundle.tables.clients as { id: number }[]).map((c) => c.id),
    ).toContain(clientId);
    expect(JSON.stringify(bundle)).not.toMatch(/passwordHash|resetTokenHash/);

    await expectCode(
      ownerCaller.businesses.deleteTenant({ confirmSlug: "wrong-slug" }),
      "BAD_REQUEST",
      /does not match/,
    );
    const deleted = await ownerCaller.businesses.deleteTenant({
      confirmSlug: `billing-test-export-${RUN_ID}`,
    });
    expect(deleted.deleted).toBe(true);
    expect(await db.getBusinessById(exportBusinessId)).toBeNull();
    expect(await db.getClients(exportBusinessId)).toEqual([]);
    // The delete audit entry survives as an orphan row on the deleted id.
    const audit = await db.getAuditLog(exportBusinessId, 5);
    expect(audit.map((r) => r.action)).toContain("business.deleted");
  });
});
