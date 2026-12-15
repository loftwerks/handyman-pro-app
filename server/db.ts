import { eq, desc, and, gte, lte, gt, sql, like, or, isNull, isNotNull, inArray, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import mysql from "mysql2";
// expo-server-sdk is ESM-only: a static value import becomes require()
// in Vercel's CommonJS serverless bundle and crashes the whole API at
// module load (ERR_REQUIRE_ESM). Type-only import here (erased at
// compile time); the real class is loaded lazily via dynamic import()
// in deliverExpoPush below.
import type { Expo, ExpoPushMessage, ExpoPushTicket } from "expo-server-sdk";
import {
  InsertUser,
  User,
  users,
  clients,
  InsertClient,
  Client,
  technicians,
  InsertTechnician,
  Technician,
  serviceCategories,
  InsertServiceCategory,
  ServiceCategory,
  serviceRequests,
  InsertServiceRequest,
  ServiceRequest,
  invoices,
  InsertInvoice,
  Invoice,
  payments,
  InsertPayment,
  Payment,
  invoiceDeliveries,
  InsertInvoiceDelivery,
  InvoiceDelivery,
  invoiceReceipts,
  InsertInvoiceReceipt,
  InvoiceReceipt,
  stripeWebhookEvents,
  InsertStripeWebhookEvent,
  StripeWebhookEvent,
  scheduleSlots,
  InsertScheduleSlot,
  ScheduleSlot,
  businessSettings,
  InsertBusinessSettings,
  BusinessSettings,
  notifications,
  InsertNotification,
  Notification,
  notificationPreferences,
  InsertNotificationPreferences,
  NotificationPreferences,
  pushTokens,
  InsertPushToken,
  PushToken,
  recurringServices,
  InsertRecurringService,
  RecurringService,
  recurringServiceInstances,
  InsertRecurringServiceInstance,
  RecurringServiceInstance,
  counters,
  estimates,
  InsertEstimate,
  Estimate,
  estimateTemplates,
  InsertEstimateTemplate,
  EstimateTemplate,
  jobTimeEntries,
  InsertJobTimeEntry,
  JobTimeEntry,
  jobChecklistItems,
  InsertJobChecklistItem,
  JobChecklistItem,
  jobPhotos,
  InsertJobPhoto,
  JobPhoto,
  jobSignatures,
  InsertJobSignature,
  JobSignature,
  clientProperties,
  InsertClientProperty,
  ClientProperty,
  clientTags,
  InsertClientTag,
  ClientTag,
  clientTagLinks,
  InsertClientTagLink,
  ClientTagLink,
  clientNotes,
  InsertClientNote,
  ClientNote,
  leads,
  InsertLead,
  Lead,
  clientCommunications,
  InsertClientCommunication,
  ClientCommunication,
  clientReviews,
  InsertClientReview,
  ClientReview,
  portalAccounts,
  priceBookItems,
  InsertPriceBookItem,
  PriceBookItem,
  jobCostEntries,
  InsertJobCostEntry,
  JobCostEntry,
  integrationSettings,
  InsertIntegrationSettings,
  IntegrationSettings,
  integrationTokens,
  InsertIntegrationToken,
  IntegrationToken,
  integrationSyncState,
  InsertIntegrationSyncState,
  IntegrationSyncState,
  messageDeliveries,
  InsertMessageDelivery,
  MessageDelivery,
  businesses,
  InsertBusiness,
  Business,
  invitations,
  InsertInvitation,
  Invitation,
  auditLog,
  InsertAuditLogEntry,
  AuditLogEntry,
  businessFeatureFlags,
  instantQuoteFlows,
  instantQuotes,
  estimateDraftSuggestions,
  measurements,
  automationRules,
  automationRuns,
  campaigns,
  campaignDeliveries,
  // Phase 10C: receptionist + outbound follow-up.
  callDetails,
  callerProfiles,
  outboundMessages,
  phoneCalls,
  receptionistSettings,
  // Phase 10D: CRM automation (social posts + review responses).
  socialPosts,
  InsertSocialPost,
  SocialPost,
  reviewResponses,
  InsertReviewResponse,
  ReviewResponse,
  // Phase 10E: paperwork (job documents + templates) + nightly digests.
  jobDocuments,
  InsertJobDocument,
  JobDocument,
  JobDocumentContent,
  documentTemplates,
  InsertDocumentTemplate,
  DocumentTemplate,
  nightlyDigests,
  InsertNightlyDigest,
  NightlyDigest,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import {
  ageInDays,
  assertEstimateTransition,
  buildServiceRequestFromEstimate,
  formatEstimateNumber,
  parseEstimateLineItems,
  type EstimateStatus,
} from "./estimates";
import { generateInvoicePdf, generateReceiptPdf, type InvoicePdfInput } from "./invoicePdf";
import { randomBytes } from "node:crypto";
import { hashPassword, verifyPassword } from "./_core/passwords";
import { parsePreferredWindow } from "./crm";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      // Pin the pool to UTC: the dev DB runs TZ=UTC (mysql-start.sh) and
      // stores TIMESTAMP in UTC, while this process may run in any local
      // timezone (the dev VM is America/New_York). Without this, mysql2
      // serialises Date params in local time while MySQL interprets them
      // in UTC — day-boundary queries (dashboard revenue periods) shift
      // by the offset for part of each day, and TIMESTAMP reads come back
      // shifted the same way. timezone "Z" makes params and reads UTC.
      // Hosted MySQL (PlanetScale/TiDB/Aiven) requires TLS and documents
      // it with Prisma-style URL params (sslaccept=strict / ssl-mode=...)
      // that mysql2 does not understand. Translate those into mysql2's
      // ssl option and strip them from the URI; a plain local URL is
      // passed through untouched.
      let uri: string = process.env.DATABASE_URL;
      let ssl: { rejectUnauthorized: boolean } | undefined;
      try {
        const parsed = new URL(uri);
        const sslParam =
          parsed.searchParams.get("sslaccept") ?? parsed.searchParams.get("ssl-mode");
        if (sslParam) {
          ssl = { rejectUnauthorized: sslParam !== "accept_invalid_certs" };
          parsed.searchParams.delete("sslaccept");
          parsed.searchParams.delete("ssl-mode");
          uri = parsed.toString();
        }
      } catch {
        // Unparseable URL — hand it to mysql2 as-is and let it report.
      }
      const pool = mysql.createPool({
        uri,
        timezone: "Z",
        ...(ssl ? { ssl } : {}),
        // Serverless (Vercel): many short-lived instances each holding a
        // default 10-connection pool can exhaust the database's
        // connection limit. Keep the per-instance pool small there;
        // the long-running server keeps mysql2's default.
        ...(process.env.VERCEL ? { connectionLimit: 2 } : {}),
      });
      _db = drizzle(pool);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

// ============ USER FUNCTIONS ============
export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const values: InsertUser = {
      openId: user.openId,
    };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = "admin";
      updateSet.role = "admin";
    }

    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }

    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    await db.insert(users).values(values).onDuplicateKeyUpdate({
      set: updateSet,
    });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

/**
 * Insert a full staff user row (Phase 8 signup/invite). Unlike upsertUser
 * (which only touches openId/name/email/role), this stamps businessId,
 * passwordHash and isActive — the fields a password login needs.
 */
export async function createStaffUser(data: InsertUser): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(users).values(data);
  return result[0].insertId;
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getUserByEmail(email: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function setUserPasswordHash(userId: number, passwordHash: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(users).set({ passwordHash }).where(eq(users.id, userId));
}

// ============ STAFF PASSWORD RESET ============
// Mirrors the portal reset (server/portalDb.ts): the raw token is
// emailed to the user, only its scrypt hash is stored, verification
// scans the small set of users with a live reset token.

export async function setUserResetToken(userId: number, tokenHash: string, expiresAt: Date): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(users)
    .set({ resetTokenHash: tokenHash, resetTokenExpiresAt: expiresAt })
    .where(eq(users.id, userId));
}

/** Find the user holding a given raw reset token (hash-verified, unexpired). */
export async function verifyUserResetToken(token: string) {
  const db = await getDb();
  if (!db) return null;
  const candidates = await db
    .select()
    .from(users)
    .where(and(isNotNull(users.resetTokenHash), gt(users.resetTokenExpiresAt, new Date())));
  for (const user of candidates) {
    if (user.resetTokenHash && (await verifyPassword(token, user.resetTokenHash))) {
      return user;
    }
  }
  return null;
}

/**
 * Set a new password, clear the reset token (single-use), and bump
 * tokenVersion so every session JWT issued before the reset is revoked.
 */
export async function updateUserPasswordAndRevokeSessions(userId: number, passwordHash: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(users)
    .set({
      passwordHash,
      resetTokenHash: null,
      resetTokenExpiresAt: null,
      tokenVersion: sql`${users.tokenVersion} + 1`,
    })
    .where(eq(users.id, userId));
}

// ============ CLIENT FUNCTIONS ============
export async function getClients(businessId: number, search?: string) {
  const db = await getDb();
  if (!db) return [];

  if (search) {
    return db
      .select()
      .from(clients)
      .where(and(eq(clients.businessId, businessId), or(like(clients.name, `%${search}%`), like(clients.email, `%${search}%`), like(clients.phone, `%${search}%`))))
      .orderBy(desc(clients.createdAt));
  }

  return db.select().from(clients).where(eq(clients.businessId, businessId)).orderBy(desc(clients.createdAt));
}

export async function getClientById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(clients).where(and(eq(clients.businessId, businessId), eq(clients.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

/** Phase 5 (CRM import dedupe): the client with this email, or null. */
export async function getClientByEmail(businessId: number, email: string) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(clients).where(and(eq(clients.businessId, businessId), eq(clients.email, email))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createClient(data: InsertClient) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(clients).values(data);
  return result[0].insertId;
}

export async function updateClient(businessId: number, id: number, data: Partial<InsertClient>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(clients).set(data).where(and(eq(clients.businessId, businessId), eq(clients.id, id)));
}

export async function deleteClient(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(clients).where(and(eq(clients.businessId, businessId), eq(clients.id, id)));
}

// ============ TECHNICIAN FUNCTIONS ============
// MariaDB has no native JSON type: Drizzle json() columns are stored as
// LONGTEXT, so mysql2 returns them as strings and Drizzle's MySqlJson
// column has no mapFromDriverValue to parse them back — it relies on the
// MySQL driver's native JSON parsing, which never fires for LONGTEXT.
// A pool-level typeCast does NOT fix this: Drizzle sets its own
// per-query typeCast on every query (TIMESTAMP/DATETIME/DATE only) and
// mysql2 ignores the pool-level one when a query specifies its own, so
// every read must normalise here, in the db accessors — the same pattern
// the rest of this file already uses (normalizeInvoiceRow,
// normalizeEstimateRow, normalizeSocialPostRow, ...). Invalid JSON never
// throws — it falls back to []. Full audit of drizzle/schema.ts json()
// columns, 2026-12-06 (21 tables, 27 columns): everything except
// technicians.skills/certifications, serviceRequests.photos and
// auditLog.details already had a normalizer (phase9, bidBoard, bidDocs,
// bidForms, receptionist, portalRouter); auditLog.details is only dumped
// in the tenant export, never read as an object by a screen.
function normalizeTechnicianRow(row: Technician): Technician {
  return {
    ...row,
    skills: parseJsonStringArray(row.skills),
    certifications: parseJsonStringArray(row.certifications),
  };
}

export async function getTechnicians(businessId: number, ) {
  const db = await getDb();
  if (!db) return [];

  const rows = await db.select().from(technicians).where(eq(technicians.businessId, businessId)).orderBy(technicians.name);
  return rows.map(normalizeTechnicianRow);
}

export async function getTechnicianById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(technicians).where(and(eq(technicians.businessId, businessId), eq(technicians.id, id))).limit(1);
  return result.length > 0 ? normalizeTechnicianRow(result[0]) : null;
}

export async function getTechnicianByUserId(businessId: number, userId: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(technicians).where(and(eq(technicians.businessId, businessId), eq(technicians.userId, userId))).limit(1);
  return result.length > 0 ? normalizeTechnicianRow(result[0]) : null;
}

export async function createTechnician(data: InsertTechnician) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(technicians).values(data);
  return result[0].insertId;
}

export async function updateTechnician(businessId: number, id: number, data: Partial<InsertTechnician>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(technicians).set(data).where(and(eq(technicians.businessId, businessId), eq(technicians.id, id)));
}

export async function updateTechnicianLocation(businessId: number, id: number, latitude: string, longitude: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(technicians)
    .set({
      currentLatitude: latitude,
      currentLongitude: longitude,
      lastLocationUpdate: new Date(),
    })
    .where(and(eq(technicians.businessId, businessId), eq(technicians.id, id)));
}

export async function deleteTechnician(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(technicians).where(and(eq(technicians.businessId, businessId), eq(technicians.id, id)));
}

// ============ SERVICE CATEGORY FUNCTIONS ============
export async function getServiceCategories(businessId: number, ) {
  const db = await getDb();
  if (!db) return [];

  return db.select().from(serviceCategories).where(and(eq(serviceCategories.businessId, businessId), eq(serviceCategories.isActive, true))).orderBy(serviceCategories.name);
}

export async function createServiceCategory(data: InsertServiceCategory) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(serviceCategories).values(data);
  return result[0].insertId;
}

export async function updateServiceCategory(businessId: number, id: number, data: Partial<InsertServiceCategory>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(serviceCategories).set(data).where(and(eq(serviceCategories.businessId, businessId), eq(serviceCategories.id, id)));
}

// ============ SERVICE REQUEST FUNCTIONS ============
// serviceRequests.photos is a Drizzle json() column — same MariaDB
// LONGTEXT behaviour as technicians.skills above: normalise it to an
// array on every read so no caller ever sees a JSON string.
function normalizeServiceRequestRow(row: ServiceRequest): ServiceRequest {
  return { ...row, photos: parseJsonStringArray(row.photos) };
}

export async function getServiceRequests(businessId: number, filters?: { status?: string; clientId?: number; technicianId?: number }) {
  const db = await getDb();
  if (!db) return [];

  let query = db.select().from(serviceRequests).where(eq(serviceRequests.businessId, businessId));

  const conditions = [];
  if (filters?.status) {
    conditions.push(eq(serviceRequests.status, filters.status as any));
  }
  if (filters?.clientId) {
    conditions.push(eq(serviceRequests.clientId, filters.clientId));
  }
  if (filters?.technicianId) {
    conditions.push(eq(serviceRequests.technicianId, filters.technicianId));
  }

  if (conditions.length > 0) {
    const rows = await db
      .select()
      .from(serviceRequests)
      .where(and(eq(serviceRequests.businessId, businessId), and(...conditions)))
      .orderBy(desc(serviceRequests.createdAt));
    return rows.map(normalizeServiceRequestRow);
  }

  const rows = await db.select().from(serviceRequests).where(eq(serviceRequests.businessId, businessId)).orderBy(desc(serviceRequests.createdAt));
  return rows.map(normalizeServiceRequestRow);
}

export async function getServiceRequestById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(serviceRequests).where(and(eq(serviceRequests.businessId, businessId), eq(serviceRequests.id, id))).limit(1);
  return result.length > 0 ? normalizeServiceRequestRow(result[0]) : null;
}

export async function getServiceRequestsByDate(businessId: number, date: Date) {
  const db = await getDb();
  if (!db) return [];

  const startOfDay = new Date(date);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(date);
  endOfDay.setHours(23, 59, 59, 999);

  const rows = await db
    .select()
    .from(serviceRequests)
    .where(and(eq(serviceRequests.businessId, businessId), and(gte(serviceRequests.scheduledDate, startOfDay), lte(serviceRequests.scheduledDate, endOfDay))))
    .orderBy(serviceRequests.scheduledStartTime);
  return rows.map(normalizeServiceRequestRow);
}

/**
 * Phase 4 (schedule.range): jobs whose scheduledDate falls in
 * [start, end). Callers pass business-timezone day bounds (see
 * server/scheduling.ts dayWindowInZone) — never server-local midnight.
 * Optionally scoped to one technician.
 */
export async function getServiceRequestsInRange(businessId: number, start: Date, end: Date, technicianId?: number) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [gte(serviceRequests.scheduledDate, start), lte(serviceRequests.scheduledDate, end)];
  if (technicianId !== undefined) {
    conditions.push(eq(serviceRequests.technicianId, technicianId));
  }

  const rows = await db
    .select()
    .from(serviceRequests)
    .where(and(eq(serviceRequests.businessId, businessId), and(...conditions)))
    .orderBy(serviceRequests.scheduledDate, serviceRequests.scheduledStartTime);
  return rows.map(normalizeServiceRequestRow);
}

/**
 * Phase 4 (schedule.unassigned / dispatch board): jobs with no
 * technician, still awaiting dispatch. Oldest first so the longest
 * waiting job is at the top of the queue. Completed/cancelled jobs are
 * never unassigned work — only "new" / "scheduled" qualify.
 */
export async function getUnassignedServiceRequests(businessId: number, ) {
  const db = await getDb();
  if (!db) return [];

  const rows = await db
    .select()
    .from(serviceRequests)
    .where(and(eq(serviceRequests.businessId, businessId), 
      and(
        isNull(serviceRequests.technicianId),
        inArray(serviceRequests.status, ["new", "scheduled"]),
      ),
    ))
    .orderBy(serviceRequests.createdAt);
  return rows.map(normalizeServiceRequestRow);
}

export async function createServiceRequest(data: InsertServiceRequest) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(serviceRequests).values(data);
  return result[0].insertId;
}

export async function updateServiceRequest(businessId: number, id: number, data: Partial<InsertServiceRequest>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Phase 2: client totalJobs counts COMPLETED jobs. Increment exactly
  // once, on the transition into "completed" — a later edit of an already
  // completed job must not count again. (Seed rows predate this, so their
  // counters stay stale; see the Phase 2 invoicing notes.)
  const existing = await getServiceRequestById(businessId, id);
  await db.update(serviceRequests).set(data).where(and(eq(serviceRequests.businessId, businessId), eq(serviceRequests.id, id)));
  if (data.status === "completed" && existing && existing.status !== "completed") {
    await db
      .update(clients)
      .set({ totalJobs: sql`${clients.totalJobs} + 1` })
      .where(and(eq(clients.businessId, businessId), eq(clients.id, existing.clientId)));
  }
}

export async function deleteServiceRequest(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(serviceRequests).where(and(eq(serviceRequests.businessId, businessId), eq(serviceRequests.id, id)));
}

// ============ INVOICE FUNCTIONS ============
export async function getInvoices(businessId: number, filters?: { status?: string; clientId?: number }) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];
  if (filters?.status) {
    conditions.push(eq(invoices.status, filters.status as any));
  }
  if (filters?.clientId) {
    conditions.push(eq(invoices.clientId, filters.clientId));
  }

  if (conditions.length > 0) {
    const rows = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.businessId, businessId), and(...conditions)))
      .orderBy(desc(invoices.createdAt));
    return rows.map(normalizeInvoiceRow);
  }

  const rows = await db.select().from(invoices).where(eq(invoices.businessId, businessId)).orderBy(desc(invoices.createdAt));
  return rows.map(normalizeInvoiceRow);
}

export async function getInvoiceById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(invoices).where(and(eq(invoices.businessId, businessId), eq(invoices.id, id))).limit(1);
  return result.length > 0 ? normalizeInvoiceRow(result[0]) : null;
}

/**
 * Webhook-only unscoped reads. A Stripe webhook event is signature-verified
 * as genuinely from Stripe for this account, and the invoice/payment ids in
 * its metadata are the only handle the event carries — there is no caller
 * business to scope by. Callers MUST scope every subsequent read/write by
 * the returned row's businessId (applyStripeEvent does); these helpers must
 * never be used on any user-facing path.
 */
export async function getInvoiceByIdForWebhook(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
  return result.length > 0 ? normalizeInvoiceRow(result[0]) : null;
}

/** Drizzle returns json() columns as strings — normalize items to an array on read (same pattern as estimates). */
function normalizeInvoiceRow<T extends { items?: unknown }>(row: T): T {
  return { ...row, items: parseEstimateLineItems((row as { items?: unknown }).items) };
}

export async function createInvoice(data: InsertInvoice) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(invoices).values(data);
  return result[0].insertId;
}

export async function updateInvoice(businessId: number, id: number, data: Partial<InsertInvoice>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(invoices).set(data).where(and(eq(invoices.businessId, businessId), eq(invoices.id, id)));
}

export async function deleteInvoice(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(invoices).where(and(eq(invoices.businessId, businessId), eq(invoices.id, id)));
}

/**
 * Concurrency-safe invoice number. Uses the `counters` table ("invoice"
 * row, SELECT ... FOR UPDATE inside a transaction) — the same pattern as
 * generateEstimateNumber (Phase 1). The old count-based generator
 * (`COUNT(*)+1`) raced under parallel callers: two simultaneous creates
 * got the same count and the second insert threw on the unique
 * invoiceNumber constraint — the intermittent invoice-pdf-delivery
 * failures in parallel full-suite runs (Phase 5 follow-up). On first use
 * the counter starts above the highest existing INV-###### number so it
 * can never collide with a row created by the old generator (seeded rows
 * use INV-DEMO-*, test rows used INV-0000NN from the count pattern).
 */
export async function generateInvoiceNumber(businessId: number) {
  const db = await getDb();
  if (!db) return `INV-${Date.now()}`;

  const next = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(counters)
      .where(and(eq(counters.businessId, businessId), eq(counters.name, "invoice")))
      .for("update");
    if (rows.length === 0) {
      const existing = await tx
        .select({ maxNum: sql<number>`COALESCE(MAX(CAST(SUBSTRING(invoiceNumber, 5) AS UNSIGNED)), 0)` })
        .from(invoices)
        .where(
          and(
            eq(invoices.businessId, businessId),
            sql`invoiceNumber REGEXP '^INV-[0-9]+$'`,
          ),
        );
      const start = (existing[0]?.maxNum ?? 0) + 1;
      await tx.insert(counters).values({ businessId, name: "invoice", value: start });
      return start;
    }
    const nextValue = (rows[0].value ?? 0) + 1;
    await tx
      .update(counters)
      .set({ value: nextValue })
      .where(and(eq(counters.businessId, businessId), eq(counters.name, "invoice")));
    return nextValue;
  });
  return `INV-${String(next).padStart(6, "0")}`;
}

// ============ INVOICE PDF + DELIVERY QUEUE (Phase 2) ============
// No email provider exists in this codebase. A delivery is therefore
// recorded as status "queued" with the note below — the Send button must
// surface that honestly ("queued, not emailed") and a real provider
// (Phase 7) is the only thing that may flip rows to "sent".
export const NO_EMAIL_PROVIDER_NOTE =
  "No email provider configured — delivery queued only, not emailed. Awaiting provider decision (Phase 7).";

/** Build the PDF bytes for an invoice, with business + client details. */
export async function buildInvoicePdf(businessId: number, 
  invoiceId: number,
): Promise<{ pdf: Buffer; fileName: string; invoice: Invoice; client: Client | null | undefined }> {
  const invoice = await getInvoiceById(businessId, invoiceId);
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`);
  const client = await getClientById(businessId, invoice.clientId);
  const settings = await getBusinessSettings(businessId);
  // Payment link: the latest Stripe Checkout URL recorded on a payment
  // for this invoice, if the payments engineer has created one. Null
  // until then — the PDF says so honestly instead of inventing a link.
  const pays = await getPayments(businessId, invoiceId);
  const paymentUrl =
    [...pays].reverse().find((p) => p.stripeCheckoutUrl)?.stripeCheckoutUrl ?? null;
  const input: InvoicePdfInput = {
    invoiceNumber: invoice.invoiceNumber,
    issuedAt: invoice.createdAt,
    dueDate: invoice.dueDate,
    business: {
      name: settings?.businessName,
      address: settings?.address,
      phone: settings?.phone,
      email: settings?.email,
    },
    client: {
      name: client?.name ?? "Unknown Client",
      email: client?.email,
      address: client?.address,
      city: client?.city,
      state: client?.state,
      zipCode: client?.zipCode,
    },
    items: (invoice.items ?? []) as InvoicePdfInput["items"],
    subtotal: invoice.subtotal,
    taxRate: invoice.taxRate,
    taxAmount: invoice.taxAmount,
    total: invoice.total,
    amountPaid: invoice.amountPaid,
    paymentUrl,
    notes: invoice.notes,
  };
  return {
    pdf: generateInvoicePdf(input),
    fileName: `${invoice.invoiceNumber}.pdf`,
    invoice,
    client,
  };
}

export async function createInvoiceDelivery(data: InsertInvoiceDelivery) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(invoiceDeliveries).values(data);
  return result[0].insertId;
}

export async function getInvoiceDeliveries(businessId: number, invoiceId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(invoiceDeliveries)
    .where(and(eq(invoiceDeliveries.businessId, businessId), eq(invoiceDeliveries.invoiceId, invoiceId)))
    .orderBy(desc(invoiceDeliveries.createdAt));
}

/**
 * "Send" an invoice — honestly. Generates the PDF (proving it renders),
 * records a QUEUED delivery (no email provider exists), and flips a
 * draft invoice to sent. Re-sending a sent/overdue invoice adds another
 * queued delivery row and leaves the status alone.
 */
export async function deliverInvoice(businessId: number, id: number): Promise<{
  deliveryId: number;
  invoice: Invoice;
  pdfBase64: string;
  fileName: string;
  status: string;
}> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const invoice = await getInvoiceById(businessId, id);
  if (!invoice) throw new Error(`Invoice ${id} not found`);
  if (invoice.status === "cancelled") {
    throw new Error(`Cannot deliver a cancelled invoice (${invoice.invoiceNumber})`);
  }
  if (invoice.status === "paid") {
    throw new Error(`Invoice ${invoice.invoiceNumber} is already paid`);
  }
  if (invoice.status !== "draft" && invoice.status !== "sent" && invoice.status !== "overdue") {
    throw new Error(`Cannot deliver an invoice with status "${invoice.status}"`);
  }

  const { pdf, fileName, client } = await buildInvoicePdf(businessId, id);
  const deliveryId = await createInvoiceDelivery({
    businessId,
    invoiceId: id,
    channel: "email",
    type: "invoice",
    status: "queued",
    recipient: client?.email ?? null,
    subject: `Invoice ${invoice.invoiceNumber} from ${"HandyPro"}`,
    note: NO_EMAIL_PROVIDER_NOTE,
    pdfReference: fileName,
  });
  // Phase 5: log the delivery on the client record (queued — no provider).
  await logCommunication({
    businessId,
    clientId: invoice.clientId,
    channel: "email",
    direction: "outbound",
    subject: `Invoice ${invoice.invoiceNumber} delivered`,
    body: NO_EMAIL_PROVIDER_NOTE,
    relatedType: "invoice",
    relatedId: id,
    status: "queued",
  });

  if (invoice.status === "draft") {
    await db.update(invoices).set({ status: "sent" }).where(and(eq(invoices.businessId, businessId), eq(invoices.id, id)));
  }
  const updated = (await getInvoiceById(businessId, id)) ?? invoice;
  return {
    deliveryId,
    invoice: updated,
    pdfBase64: pdf.toString("base64"),
    fileName,
    status: "queued",
  };
}

// ============ OVERDUE INVOICES (Phase 2) ============

export async function getOverdueInvoices(businessId: number, ) {
  const db = await getDb();
  if (!db) return [];

  const rows = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.businessId, businessId), eq(invoices.status, "overdue")))
    .orderBy(invoices.dueDate);
  return rows.map(normalizeInvoiceRow);
}

/** Configured days between overdue reminders (businessSettings, default 7). */
export async function getOverdueReminderDays(businessId: number, ): Promise<number> {
  const settings = await getBusinessSettings(businessId);
  const days = settings?.overdueReminderDays;
  return typeof days === "number" && days >= 0 ? days : 7;
}

/** Flip unpaid `sent` invoices past their due date to `overdue`. Returns the flipped ids. */
export async function markOverdueInvoices(businessId: number, now: Date = new Date()): Promise<number[]> {
  const db = await getDb();
  if (!db) return [];

  const due = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.businessId, businessId), and(eq(invoices.status, "sent"), lte(invoices.dueDate, now))));
  for (const invoice of due) {
    await db.update(invoices).set({ status: "overdue" }).where(and(eq(invoices.businessId, businessId), eq(invoices.id, invoice.id)));
  }
  return due.map((invoice) => invoice.id);
}

async function getLastReminderAt(businessId: number, invoiceId: number): Promise<Date | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db
    .select()
    .from(invoiceDeliveries)
    .where(and(eq(invoiceDeliveries.businessId, businessId), 
      and(
        eq(invoiceDeliveries.invoiceId, invoiceId),
        eq(invoiceDeliveries.type, "reminder"),
      ),
    ))
    .orderBy(desc(invoiceDeliveries.createdAt))
    .limit(1);
  return rows.length > 0 ? new Date(rows[0].createdAt) : null;
}

/**
 * Queue a payment reminder for an overdue invoice (log/queue only — no
 * real email until a provider exists). Deduped to one reminder per
 * invoice per day; returns { queued: false } when one already went out
 * today. Only overdue invoices can be reminded.
 */
export async function queueOverdueReminder(businessId: number, 
  id: number,
): Promise<{ queued: boolean; deliveryId?: number; reason?: string }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const invoice = await getInvoiceById(businessId, id);
  if (!invoice) throw new Error(`Invoice ${id} not found`);
  if (invoice.status !== "overdue") {
    throw new Error(`Cannot remind on an invoice with status "${invoice.status}" (must be overdue)`);
  }

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const rows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(invoiceDeliveries)
    .where(and(eq(invoiceDeliveries.businessId, businessId), 
      and(
        eq(invoiceDeliveries.invoiceId, id),
        eq(invoiceDeliveries.type, "reminder"),
        gte(invoiceDeliveries.createdAt, startOfDay),
      ),
    ));
  if ((rows[0]?.count || 0) > 0) {
    return { queued: false, reason: "reminder already queued today" };
  }

  const client = await getClientById(businessId, invoice.clientId);
  console.log(
    `[Invoice] Overdue reminder queued for ${invoice.invoiceNumber} (client ${invoice.clientId}) — email provider pending Phase 2/7`,
  );
  const deliveryId = await createInvoiceDelivery({
    businessId,
    invoiceId: id,
    channel: "email",
    type: "reminder",
    status: "queued",
    recipient: client?.email ?? null,
    subject: `Payment reminder: invoice ${invoice.invoiceNumber} is overdue`,
    note: NO_EMAIL_PROVIDER_NOTE,
    pdfReference: `${invoice.invoiceNumber}.pdf`,
  });
  return { queued: true, deliveryId };
}

/**
 * Daily overdue pass (called from the scheduler tick): flip past-due
 * sent invoices to overdue, then queue a reminder for every overdue
 * invoice whose last reminder is at least `overdueReminderDays` old
 * (or never reminded — the first reminder goes out the day it flips).
 */
export async function processOverdueInvoices(businessId: number, now: Date = new Date()): Promise<{
  overdueIds: number[];
  remindersQueued: number;
}> {
  const overdueIds = await markOverdueInvoices(businessId, now);
  const reminderDays = await getOverdueReminderDays(businessId);
  const overdue = await getOverdueInvoices(businessId);
  let remindersQueued = 0;
  for (const invoice of overdue) {
    const last = await getLastReminderAt(businessId, invoice.id);
    const daysSinceLast = last
      ? (now.getTime() - last.getTime()) / (1000 * 60 * 60 * 24)
      : Number.POSITIVE_INFINITY;
    if (daysSinceLast >= reminderDays) {
      const result = await queueOverdueReminder(businessId, invoice.id);
      if (result.queued) remindersQueued += 1;
    }
  }
  return { overdueIds, remindersQueued };
}

// ============ RECEIPTS (Phase 2) ============

export async function getInvoiceReceipts(businessId: number, invoiceId?: number) {
  const db = await getDb();
  if (!db) return [];

  if (invoiceId) {
    return db
      .select()
      .from(invoiceReceipts)
      .where(and(eq(invoiceReceipts.businessId, businessId), eq(invoiceReceipts.invoiceId, invoiceId)))
      .orderBy(desc(invoiceReceipts.createdAt));
  }
  return db.select().from(invoiceReceipts).where(eq(invoiceReceipts.businessId, businessId)).orderBy(desc(invoiceReceipts.createdAt));
}

export async function getInvoiceReceiptByPaymentId(businessId: number, paymentId: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db
    .select()
    .from(invoiceReceipts)
    .where(and(eq(invoiceReceipts.businessId, businessId), eq(invoiceReceipts.paymentId, paymentId)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

/** Build the receipt PDF bytes for a receipt row. */
export async function buildReceiptPdf(businessId: number, receiptId: number): Promise<{ pdf: Buffer; fileName: string }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const rows = await db
    .select()
    .from(invoiceReceipts)
    .where(and(eq(invoiceReceipts.businessId, businessId), eq(invoiceReceipts.id, receiptId)))
    .limit(1);
  const receipt = rows[0];
  if (!receipt) throw new Error(`Receipt ${receiptId} not found`);
  const invoice = await getInvoiceById(businessId, receipt.invoiceId);
  const client = await getClientById(businessId, receipt.clientId);
  const total = parseFloat(String(invoice?.total ?? receipt.amount)) || 0;
  const paid = parseFloat(String(invoice?.amountPaid ?? receipt.amount)) || 0;
  const pdf = generateReceiptPdf({
    receiptNumber: receipt.receiptNumber,
    issuedAt: receipt.issuedAt,
    invoiceNumber: invoice?.invoiceNumber ?? `#${receipt.invoiceId}`,
    clientName: client?.name ?? "Unknown Client",
    amount: receipt.amount,
    method: receipt.method,
    invoiceTotal: total.toFixed(2),
    balanceDue: Math.max(0, Math.round((total - paid) * 100) / 100).toFixed(2),
  });
  return { pdf, fileName: `${receipt.receiptNumber}.pdf` };
}

/**
 * Create the receipt for a completed payment — exactly once. Called from
 * notifyPaymentConfirmation, the shared payment-completion path (manual
 * payments + Stripe webhook both land there via recomputeInvoicePaidAmount).
 * The existing-receipt check is the idempotency key: a retried completion
 * reuses the receipt and must NOT increment the client's totalSpent a
 * second time.
 *
 * The completion path fires only when an invoice becomes fully paid, so
 * this also reconciles any EARLIER partial payments on the same invoice
 * that never got a receipt: every completed payment without a receipt
 * gets one here, each incrementing totalSpent exactly once. A payment on
 * an invoice that never completes therefore gets its receipt only when
 * (if) the invoice completes — see the Phase 2 invoicing notes.
 *
 * amountPaid is deliberately NOT touched here: server/stripe.ts
 * recomputeInvoicePaidAmount is the single place amountPaid moves.
 */
export async function createReceiptForPayment(businessId: number, 
  invoiceId: number,
  paymentId: number,
): Promise<InvoiceReceipt | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const payment = await getPaymentById(businessId, paymentId);
  if (!payment) throw new Error(`Payment ${paymentId} not found`);
  if (payment.status !== "completed") return null;

  const invoice = await getInvoiceById(businessId, invoiceId);
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`);

  const receipt = await createReceiptForOnePayment(invoice, payment);

  // Reconcile earlier partial payments on this invoice that completed
  // without a receipt (the completion path only fires on full payment).
  const pays = await getPayments(businessId, invoiceId);
  for (const other of pays) {
    if (other.id !== paymentId && other.status === "completed") {
      await createReceiptForOnePayment(invoice, other);
    }
  }
  return receipt;
}

/** Insert one receipt row (+ totalSpent increment + delivery log), or reuse the existing row. */
async function createReceiptForOnePayment(
  invoice: Invoice,
  payment: Payment,
): Promise<InvoiceReceipt | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await getInvoiceReceiptByPaymentId(invoice.businessId, payment.id);
  if (existing) return existing;
  if (payment.status !== "completed") return null;

  const receiptNumber = `RCP-${String(payment.id).padStart(6, "0")}`;
  try {
    const result = await db.insert(invoiceReceipts).values({
      businessId: invoice.businessId,
      receiptNumber,
      invoiceId: invoice.id,
      paymentId: payment.id,
      clientId: invoice.clientId,
      amount: payment.amount,
      method: payment.method,
    });
    const receiptId = result[0].insertId;
    // Client totalSpent: increment by THIS payment only, once per receipt.
    // (Seed rows predate this, so seed counters stay stale — see notes.)
    await db
      .update(clients)
      .set({ totalSpent: sql`${clients.totalSpent} + ${payment.amount}` })
      .where(and(eq(clients.businessId, invoice.businessId), eq(clients.id, invoice.clientId)));
    // Log the receipt as a queued delivery so it shows in delivery history.
    await createInvoiceDelivery({
      businessId: invoice.businessId,
      invoiceId: invoice.id,
      channel: "email",
      type: "receipt",
      status: "queued",
      recipient: (await getClientById(invoice.businessId, invoice.clientId))?.email ?? null,
      subject: `Receipt ${receiptNumber} for invoice ${invoice.invoiceNumber}`,
      note: NO_EMAIL_PROVIDER_NOTE,
      pdfReference: `${receiptNumber}.pdf`,
    });
    const rows = await db
      .select()
      .from(invoiceReceipts)
      .where(and(eq(invoiceReceipts.businessId, invoice.businessId), eq(invoiceReceipts.id, receiptId)))
      .limit(1);
    return rows[0] ?? null;
  } catch (err) {
    // A concurrent completion for the same payment hits the unique index
    // on paymentId — that is the other writer winning, not an error.
    if ((err as { code?: string })?.code === "ER_DUP_ENTRY") {
      return (await getInvoiceReceiptByPaymentId(invoice.businessId, payment.id)) ?? null;
    }
    throw err;
  }
}

// ============ PAYMENT FUNCTIONS ============
export async function getPayments(businessId: number, invoiceId?: number) {
  const db = await getDb();
  if (!db) return [];

  if (invoiceId) {
    return db.select().from(payments).where(and(eq(payments.businessId, businessId), eq(payments.invoiceId, invoiceId))).orderBy(desc(payments.createdAt));
  }

  return db.select().from(payments).where(eq(payments.businessId, businessId)).orderBy(desc(payments.createdAt));
}

export async function createPayment(data: InsertPayment) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(payments).values(data);
  return result[0].insertId;
}

export async function updatePayment(businessId: number, id: number, data: Partial<InsertPayment>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(payments).set(data).where(and(eq(payments.businessId, businessId), eq(payments.id, id)));
}

export async function getPaymentById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(payments).where(and(eq(payments.businessId, businessId), eq(payments.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

/** Webhook-only unscoped read — see getInvoiceByIdForWebhook. */
export async function getPaymentByIdForWebhook(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
  return result.length > 0 ? result[0] : null;
}

async function getPaymentByStripeField(field: "stripeCheckoutSessionId" | "stripePaymentIntentId" | "stripeChargeId", value: string) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(payments).where(eq(payments[field], value)).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getPaymentByStripeSessionId(sessionId: string) {
  return getPaymentByStripeField("stripeCheckoutSessionId", sessionId);
}

export async function getPaymentByStripePaymentIntentId(paymentIntentId: string) {
  return getPaymentByStripeField("stripePaymentIntentId", paymentIntentId);
}

export async function getPaymentByStripeChargeId(chargeId: string) {
  return getPaymentByStripeField("stripeChargeId", chargeId);
}

// ============ STRIPE WEBHOOK IDEMPOTENCY (Phase 2) ============
export async function getStripeWebhookEvent(eventId: string) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(stripeWebhookEvents).where(eq(stripeWebhookEvents.eventId, eventId)).limit(1);
  return result.length > 0 ? result[0] : null;
}

/**
 * Record a webhook event id BEFORE applying it. Returns true when this is
 * the first sighting (caller should apply the event), false when the event
 * was already recorded (replay — caller must skip it). The unique index on
 * eventId makes this safe under concurrent redelivery.
 */
export async function recordStripeWebhookEvent(eventId: string, eventType: string, businessId?: number | null): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  try {
    await db.insert(stripeWebhookEvents).values({ eventId, eventType, businessId: businessId ?? null });
    return true;
  } catch (err) {
    // Drizzle wraps the driver error: the mysql2 duplicate-entry code lives
    // on err.cause, not on the outer error. Check both, or a replay throws
    // a 500 instead of returning false (found by the live smoke test).
    const code = (err as { code?: string })?.code;
    const causeCode = (err as { cause?: { code?: string } })?.cause?.code;
    if (code === "ER_DUP_ENTRY" || causeCode === "ER_DUP_ENTRY") return false;
    throw err;
  }
}

// ============ SCHEDULE FUNCTIONS ============
export async function getScheduleSlots(businessId: number, filters?: { technicianId?: number; date?: Date; startDate?: Date; endDate?: Date }) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

  if (filters?.technicianId) {
    conditions.push(eq(scheduleSlots.technicianId, filters.technicianId));
  }

  if (filters?.date) {
    const startOfDay = new Date(filters.date);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(filters.date);
    endOfDay.setHours(23, 59, 59, 999);
    conditions.push(gte(scheduleSlots.date, startOfDay));
    conditions.push(lte(scheduleSlots.date, endOfDay));
  }

  if (filters?.startDate && filters?.endDate) {
    conditions.push(gte(scheduleSlots.date, filters.startDate));
    conditions.push(lte(scheduleSlots.date, filters.endDate));
  }

  if (conditions.length > 0) {
    return db
      .select()
      .from(scheduleSlots)
      .where(and(eq(scheduleSlots.businessId, businessId), and(...conditions)))
      .orderBy(scheduleSlots.date, scheduleSlots.startTime);
  }

  return db.select().from(scheduleSlots).where(eq(scheduleSlots.businessId, businessId)).orderBy(scheduleSlots.date, scheduleSlots.startTime);
}

export async function createScheduleSlot(data: InsertScheduleSlot) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(scheduleSlots).values(data);
  return result[0].insertId;
}

/** Single-row slot getter — null on a miss (never undefined; see Phase 3 commit 01f6172). */
export async function getScheduleSlotById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(scheduleSlots).where(and(eq(scheduleSlots.businessId, businessId), eq(scheduleSlots.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function updateScheduleSlot(businessId: number, id: number, data: Partial<InsertScheduleSlot>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(scheduleSlots).set(data).where(and(eq(scheduleSlots.businessId, businessId), eq(scheduleSlots.id, id)));
}

export async function deleteScheduleSlot(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(scheduleSlots).where(and(eq(scheduleSlots.businessId, businessId), eq(scheduleSlots.id, id)));
}

// ============ BUSINESS SETTINGS FUNCTIONS ============
export async function getBusinessSettings(businessId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(businessSettings)
    .where(eq(businessSettings.businessId, businessId))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

/** Create the default settings row for a business when it has none (signup path). */
export async function ensureBusinessSettings(businessId: number) {
  const existing = await getBusinessSettings(businessId);
  if (existing) return existing;
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(businessSettings).values({ businessId });
  return getBusinessSettings(businessId);
}

export async function upsertBusinessSettings(businessId: number, data: Omit<InsertBusinessSettings, "businessId">) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await getBusinessSettings(businessId);
  if (existing) {
    await db
      .update(businessSettings)
      .set({ ...data, businessId })
      .where(eq(businessSettings.businessId, businessId));
  } else {
    await db.insert(businessSettings).values({ ...data, businessId });
  }
}

// ============ DASHBOARD STATS ============
// Revenue is reported as labelled period totals of PAID invoices, using the
// invoice's paidAt (falling back to createdAt when paidAt is null). The old
// all-time totalRevenue is kept in the response for backward compatibility
// but must NOT be displayed on the dashboard as a current figure.
export async function getDashboardStats(businessId: number) {
  const db = await getDb();
  if (!db) {
    return {
      todayJobs: 0,
      pendingRequests: 0,
      completedJobs: 0,
      totalRevenue: "0.00",
      revenueToday: "0.00",
      revenueThisWeek: "0.00",
      revenueThisMonth: "0.00",
      unansweredEstimates: 0,
      overdueInvoices: 0,
      overdueTotal: "0.00",
    };
  }

  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfTomorrow = new Date(startOfToday);
  startOfTomorrow.setDate(startOfTomorrow.getDate() + 1);

  // Week starts Monday.
  const startOfWeek = new Date(startOfToday);
  const dayOfWeek = startOfWeek.getDay(); // 0 = Sunday
  startOfWeek.setDate(startOfWeek.getDate() - ((dayOfWeek + 6) % 7));

  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const startOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

  // Effective payment date: paidAt when set, otherwise createdAt.
  const paidDate = sql`COALESCE(${invoices.paidAt}, ${invoices.createdAt})`;

  const sumPaidInvoicesBetween = (from: Date, to: Date) =>
    db
      .select({ total: sql<string>`COALESCE(SUM(${invoices.total}), 0)` })
      .from(invoices)
      .where(
        and(
          eq(invoices.businessId, businessId),
          eq(invoices.status, "paid"),
          gte(paidDate, from),
          lte(paidDate, to),
        ),
      );

  const formatMoney = (value: unknown) => {
    const n = typeof value === "string" ? parseFloat(value) : Number(value ?? 0);
    return (Number.isNaN(n) ? 0 : n).toFixed(2);
  };

  const [
    todayJobsResult,
    pendingResult,
    completedResult,
    revenueResult,
    revenueTodayResult,
    revenueWeekResult,
    revenueMonthResult,
    unansweredEstimatesResult,
    overdueCountResult,
    overdueTotalResult,
  ] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(serviceRequests)
      .where(and(eq(serviceRequests.businessId, businessId), gte(serviceRequests.scheduledDate, startOfToday), lte(serviceRequests.scheduledDate, startOfTomorrow))),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(serviceRequests)
      .where(and(eq(serviceRequests.businessId, businessId), eq(serviceRequests.status, "new"))),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(serviceRequests)
      .where(and(eq(serviceRequests.businessId, businessId), eq(serviceRequests.status, "completed"))),
    db.select({ total: sql<string>`COALESCE(SUM(total), 0)` }).from(invoices).where(and(eq(invoices.businessId, businessId), eq(invoices.status, "paid"))),
    sumPaidInvoicesBetween(startOfToday, startOfTomorrow),
    sumPaidInvoicesBetween(startOfWeek, startOfTomorrow),
    sumPaidInvoicesBetween(startOfMonth, startOfNextMonth),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(estimates)
      .where(and(eq(estimates.businessId, businessId), or(eq(estimates.status, "sent"), eq(estimates.status, "viewed")))),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(invoices)
      .where(and(eq(invoices.businessId, businessId), eq(invoices.status, "overdue"))),
    db
      // Overdue exposure is balance due (total - amountPaid), not the
      // headline total — a partially-paid overdue invoice owes less.
      .select({ total: sql<string>`COALESCE(SUM(${invoices.total} - ${invoices.amountPaid}), 0)` })
      .from(invoices)
      .where(and(eq(invoices.businessId, businessId), eq(invoices.status, "overdue"))),
  ]);

  return {
    todayJobs: todayJobsResult[0]?.count || 0,
    pendingRequests: pendingResult[0]?.count || 0,
    completedJobs: completedResult[0]?.count || 0,
    totalRevenue: formatMoney(revenueResult[0]?.total),
    revenueToday: formatMoney(revenueTodayResult[0]?.total),
    revenueThisWeek: formatMoney(revenueWeekResult[0]?.total),
    revenueThisMonth: formatMoney(revenueMonthResult[0]?.total),
    unansweredEstimates: unansweredEstimatesResult[0]?.count || 0,
    overdueInvoices: overdueCountResult[0]?.count || 0,
    overdueTotal: formatMoney(overdueTotalResult[0]?.total),
  };
}


// ============ NOTIFICATION FUNCTIONS ============
export async function getNotifications(businessId: number, filters?: {
  recipientType?: string;
  recipientId?: number;
  isRead?: boolean;
  type?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [eq(notifications.businessId, businessId)];

  if (filters?.recipientType) {
    conditions.push(eq(notifications.recipientType, filters.recipientType as any));
  }
  if (filters?.recipientId) {
    conditions.push(eq(notifications.recipientId, filters.recipientId));
  }
  if (filters?.isRead !== undefined) {
    conditions.push(eq(notifications.isRead, filters.isRead));
  }
  if (filters?.type) {
    conditions.push(eq(notifications.type, filters.type as any));
  }

  if (conditions.length > 0) {
    return db
      .select()
      .from(notifications)
      .where(and(...conditions))
      .orderBy(desc(notifications.createdAt))
      .limit(100);
  }

  return db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(100);
}

export async function getNotificationById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(notifications).where(and(eq(notifications.businessId, businessId), eq(notifications.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createNotification(data: InsertNotification) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(notifications).values(data);
  return result[0].insertId;
}

export async function markNotificationRead(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(and(eq(notifications.businessId, businessId), eq(notifications.id, id)));
}

export async function markAllNotificationsRead(businessId: number, recipientType: string, recipientId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(and(eq(notifications.businessId, businessId), 
      and(
        eq(notifications.recipientType, recipientType as any),
        eq(notifications.recipientId, recipientId),
        eq(notifications.isRead, false)
      )
    ));
}

export async function getUnreadNotificationCount(businessId: number, recipientType: string, recipientId: number) {
  const db = await getDb();
  if (!db) return 0;

  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(notifications)
    .where(and(eq(notifications.businessId, businessId), 
      and(
        eq(notifications.recipientType, recipientType as any),
        eq(notifications.recipientId, recipientId),
        eq(notifications.isRead, false)
      )
    ));

  return result[0]?.count || 0;
}

export async function deleteNotification(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(notifications).where(and(eq(notifications.businessId, businessId), eq(notifications.id, id)));
}

/**
 * Dedupe guard for appointment reminders: true when an appointment_reminder
 * notification already exists for this service request, created today.
 * Used by the scheduler so a restart or double tick never double-reminds.
 */
export async function hasAppointmentReminderToday(businessId: number, serviceRequestId: number) {
  const db = await getDb();
  if (!db) return false;

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(notifications)
    .where(and(eq(notifications.businessId, businessId), 
      and(
        eq(notifications.type, "appointment_reminder"),
        eq(notifications.relatedEntityId, serviceRequestId),
        gte(notifications.createdAt, startOfDay),
      ),
    ));

  return (result[0]?.count || 0) > 0;
}

// ============ NOTIFICATION PREFERENCES FUNCTIONS ============
export async function getNotificationPreferences(businessId: number, recipientType: string, recipientId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(notificationPreferences)
    .where(and(eq(notificationPreferences.businessId, businessId), 
      and(
        eq(notificationPreferences.recipientType, recipientType as any),
        eq(notificationPreferences.recipientId, recipientId)
      )
    ))
    .limit(1);

  return result.length > 0 ? result[0] : null;
}

export async function upsertNotificationPreferences(businessId: number, 
  recipientType: string,
  recipientId: number,
  data: Partial<InsertNotificationPreferences>
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await getNotificationPreferences(businessId, recipientType, recipientId);

  if (existing) {
    await db
      .update(notificationPreferences)
      .set(data)
      .where(and(eq(notificationPreferences.businessId, businessId), eq(notificationPreferences.id, existing.id)));
  } else {
    await db.insert(notificationPreferences).values({
      businessId,
      recipientType: recipientType as any,
      recipientId,
      ...data,
    });
  }
}

// ============ PUSH TOKEN FUNCTIONS ============
export async function getPushTokens(businessId: number, recipientType: string, recipientId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(pushTokens)
    .where(and(eq(pushTokens.businessId, businessId), 
      and(
        eq(pushTokens.recipientType, recipientType as any),
        eq(pushTokens.recipientId, recipientId),
        eq(pushTokens.isActive, true)
      )
    ));
}

export async function getPushTokenByToken(token: string) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(pushTokens).where(eq(pushTokens.token, token)).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function registerPushToken(businessId: number, data: InsertPushToken) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Check if token already exists
  // Token lookup is scoped to this business: the same device token
  // re-registered under another business must not hijack this row.
  const existing = await db
    .select()
    .from(pushTokens)
    .where(and(eq(pushTokens.businessId, businessId), eq(pushTokens.token, data.token)))
    .limit(1);

  if (existing.length > 0) {
    // Update existing token
    await db
      .update(pushTokens)
      .set({
        recipientType: data.recipientType,
        recipientId: data.recipientId,
        platform: data.platform,
        isActive: true,
        updatedAt: new Date(),
      })
      .where(and(eq(pushTokens.businessId, businessId), eq(pushTokens.id, existing[0].id)));
    return existing[0].id;
  }

  const result = await db.insert(pushTokens).values(data);
  return result[0].insertId;
}

export async function deactivatePushToken(token: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(pushTokens).set({ isActive: false }).where(eq(pushTokens.token, token));
}

// ============ NOTIFICATION SERVICE ============
// Expo push delivery (expo-server-sdk, the official Expo server library).
// The client is created lazily so tests can substitute it via vi.mock.
// Permanent delivery failures (DeviceNotRegistered / InvalidCredentials)
// deactivate the token so we stop sending to dead devices.
const PERMANENT_PUSH_ERRORS = new Set(["DeviceNotRegistered", "InvalidCredentials"]);

let _expoClient: Expo | null = null;
let _expoClass: typeof Expo | null = null;

async function loadExpoClass(): Promise<typeof Expo> {
  if (!_expoClass) {
    const sdk = await import("expo-server-sdk");
    _expoClass = sdk.Expo;
  }
  return _expoClass;
}

async function deliverExpoPush(
  tokens: string[],
  title: string,
  body: string,
  data: Record<string, unknown>,
): Promise<void> {
  let ExpoClass: typeof Expo;
  try {
    ExpoClass = await loadExpoClass();
  } catch (error) {
    // Push delivery must never fail the notification record itself.
    console.error("[Push] Failed to load expo-server-sdk:", error);
    return;
  }

  const validTokens = tokens.filter((token) => {
    if (ExpoClass.isExpoPushToken(token)) return true;
    console.warn(`[Push] Skipping invalid Expo push token: ${token}`);
    return false;
  });
  if (validTokens.length === 0) return;

  if (!_expoClient) _expoClient = new ExpoClass();
  const expo = _expoClient;
  const messages: ExpoPushMessage[] = validTokens.map((token) => ({
    to: token,
    title,
    body,
    data,
    sound: "default",
  }));

  const deactivateForPermanentError = async (token: string, errorCode: string | undefined, where: string) => {
    if (errorCode && PERMANENT_PUSH_ERRORS.has(errorCode)) {
      console.warn(`[Push] ${where}: permanent error ${errorCode} for token ${token}; deactivating token`);
      try {
        await deactivatePushToken(token);
      } catch (error) {
        console.error(`[Push] Failed to deactivate token ${token}:`, error);
      }
    }
  };

  try {
    const chunks = expo.chunkPushNotifications(messages);
    const ticketIdToToken = new Map<string, string>();

    let chunkOffset = 0;
    for (const chunk of chunks) {
      const tickets: ExpoPushTicket[] = await expo.sendPushNotificationsAsync(chunk);
      console.log(`[Push] Sent ${chunk.length} push message(s); tickets:`, JSON.stringify(tickets));
      for (let i = 0; i < tickets.length; i++) {
        const ticket = tickets[i];
        const token = validTokens[chunkOffset + i];
        if (!ticket) continue;
        if (ticket.status === "error") {
          console.error(`[Push] Ticket error for token ${token}:`, ticket.message, ticket.details);
          await deactivateForPermanentError(token, ticket.details?.error, "ticket");
        } else if (ticket.id) {
          ticketIdToToken.set(ticket.id, token);
        }
      }
      chunkOffset += chunk.length;
    }

    // Delivery receipts: check what Expo reports after attempting delivery.
    const receiptIds = [...ticketIdToToken.keys()];
    if (receiptIds.length > 0) {
      for (const receiptChunk of expo.chunkPushNotificationReceiptIds(receiptIds)) {
        let receipts: Record<string, { status: string; message?: string; details?: { error?: string } }>;
        try {
          receipts = await expo.getPushNotificationReceiptsAsync(receiptChunk);
        } catch (error) {
          console.error("[Push] Failed to fetch delivery receipts:", error);
          break;
        }
        for (const [receiptId, receipt] of Object.entries(receipts)) {
          if (receipt.status === "error") {
            const token = ticketIdToToken.get(receiptId);
            console.error(`[Push] Receipt error for ticket ${receiptId} (token ${token}):`, receipt.message, receipt.details);
            if (token) await deactivateForPermanentError(token, receipt.details?.error, "receipt");
          }
        }
      }
    }
  } catch (error) {
    // Push delivery must never fail the notification record itself.
    console.error("[Push] Failed to send push notification(s):", error);
  }
}

export async function sendNotification(businessId: number, params: {
  recipientType: "technician" | "client" | "admin";
  recipientId: number;
  type: "job_assignment" | "appointment_reminder" | "payment_confirmation" | "status_update" | "general";
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: number;
}) {
  // Check notification preferences
  const prefs = await getNotificationPreferences(businessId, params.recipientType, params.recipientId);

  // If preferences exist, check if this notification type is enabled
  if (prefs) {
    if (params.type === "job_assignment" && !prefs.jobAssignments) return null;
    if (params.type === "appointment_reminder" && !prefs.appointmentReminders) return null;
    if (params.type === "payment_confirmation" && !prefs.paymentConfirmations) return null;
    if (params.type === "status_update" && !prefs.statusUpdates) return null;
  }

  // Create the notification record
  const notificationId = await createNotification({
    businessId,
    recipientType: params.recipientType,
    recipientId: params.recipientId,
    type: params.type,
    title: params.title,
    message: params.message,
    relatedEntityType: params.relatedEntityType,
    relatedEntityId: params.relatedEntityId,
  });

  // Get push tokens for the recipient and deliver a real Expo push.
  const tokens = await getPushTokens(businessId, params.recipientType, params.recipientId);

  if (tokens.length > 0) {
    await deliverExpoPush(
      tokens.map((t) => t.token),
      params.title,
      params.message,
      {
        type: params.type,
        relatedEntityType: params.relatedEntityType,
        relatedEntityId: params.relatedEntityId,
      },
    );
  }

  return notificationId;
}

// ============ NOTIFICATION TRIGGERS ============
export async function notifyJobAssignment(businessId: number, serviceRequestId: number, technicianId: number) {
  const request = await getServiceRequestById(businessId, serviceRequestId);
  const technician = await getTechnicianById(businessId, technicianId);
  const client = request?.clientId ? await getClientById(businessId, request.clientId) : null;

  if (!request || !technician) return;

  // Notify technician
  await sendNotification(businessId, {
    recipientType: "technician",
    recipientId: technicianId,
    type: "job_assignment",
    title: "New Job Assignment",
    message: `You have been assigned to: ${request.title}${client ? ` for ${client.name}` : ""}`,
    relatedEntityType: "serviceRequest",
    relatedEntityId: serviceRequestId,
  });
}

export async function notifyAppointmentReminder(businessId: number, serviceRequestId: number) {
  const request = await getServiceRequestById(businessId, serviceRequestId);
  if (!request) return;

  const client = await getClientById(businessId, request.clientId);
  const technician = request.technicianId ? await getTechnicianById(businessId, request.technicianId) : null;

  // Notify client
  if (client) {
    const notificationId = await sendNotification(businessId, {
      recipientType: "client",
      recipientId: request.clientId,
      type: "appointment_reminder",
      title: "Upcoming Appointment",
      message: `Reminder: ${request.title} is scheduled for ${
        request.scheduledDate ? new Date(request.scheduledDate).toLocaleDateString() : "soon"
      }${request.scheduledStartTime ? ` at ${request.scheduledStartTime}` : ""}`,
      relatedEntityType: "serviceRequest",
      relatedEntityId: serviceRequestId,
    });
    // Phase 5: log the reminder on the client record when it was
    // actually notified (sendNotification returns null when the
    // client's reminder preference is off). In-app + push only — no
    // email/SMS provider exists, so the log stays "queued" honestly.
    if (notificationId !== null) {
      await logCommunication({
        businessId,
        clientId: request.clientId,
        channel: "push",
        direction: "outbound",
        subject: "Upcoming Appointment",
        body: `Reminder: ${request.title} is scheduled for ${
          request.scheduledDate ? new Date(request.scheduledDate).toLocaleDateString() : "soon"
        }${request.scheduledStartTime ? ` at ${request.scheduledStartTime}` : ""} (in-app notification; push only if a device token is registered — no email/SMS provider).`,
        relatedType: "serviceRequest",
        relatedId: serviceRequestId,
        status: "queued",
      });
    }
  }

  // Notify technician
  if (technician && request.technicianId) {
    await sendNotification(businessId, {
      recipientType: "technician",
      recipientId: request.technicianId,
      type: "appointment_reminder",
      title: "Upcoming Job",
      message: `Reminder: ${request.title}${client ? ` for ${client.name}` : ""} is scheduled for ${
        request.scheduledDate ? new Date(request.scheduledDate).toLocaleDateString() : "soon"
      }${request.scheduledStartTime ? ` at ${request.scheduledStartTime}` : ""}`,
      relatedEntityType: "serviceRequest",
      relatedEntityId: serviceRequestId,
    });
  }
}

export async function notifyPaymentConfirmation(businessId: number, invoiceId: number, paymentId: number) {
  const invoice = await getInvoiceById(businessId, invoiceId);
  if (!invoice) return;

  const client = await getClientById(businessId, invoice.clientId);

  // Notify client
  if (client) {
    await sendNotification(businessId, {
      recipientType: "client",
      recipientId: invoice.clientId,
      type: "payment_confirmation",
      title: "Payment Received",
      message: `Thank you! Your payment of $${parseFloat(invoice.total).toFixed(2)} for invoice ${invoice.invoiceNumber} has been received.`,
      relatedEntityType: "invoice",
      relatedEntityId: invoiceId,
    });
  }

  // Notify the business owner (admin notification is per-tenant:
  // never the hardcoded demo user id 1 from the single-tenant era).
  const ownerId = await getBusinessOwnerId(businessId);
  if (ownerId) {
    await sendNotification(businessId, {
      recipientType: "admin",
      recipientId: ownerId,
      type: "payment_confirmation",
      title: "Payment Received",
      message: `Payment of $${parseFloat(invoice.total).toFixed(2)} received from ${client?.name || "Unknown"} for invoice ${invoice.invoiceNumber}`,
      relatedEntityType: "invoice",
      relatedEntityId: invoiceId,
    });
  }

  // Phase 2: receipt + client totalSpent, exactly once per payment.
  // This is the shared completion path — manual payments.create and the
  // Stripe webhook (via recomputeInvoicePaidAmount) both land here.
  // createReceiptForPayment no-ops for non-completed payments and for a
  // payment that already has a receipt (webhook retry / double call).
  await createReceiptForPayment(businessId, invoiceId, paymentId);
}

export async function notifyStatusUpdate(businessId: number, serviceRequestId: number, newStatus: string) {
  const request = await getServiceRequestById(businessId, serviceRequestId);
  if (!request) return;

  const client = await getClientById(businessId, request.clientId);

  const statusMessages: Record<string, string> = {
    scheduled: "Your service request has been scheduled",
    in_progress: "Work has started on your service request",
    completed: "Your service request has been completed",
    cancelled: "Your service request has been cancelled",
  };

  // Notify client
  if (client) {
    await sendNotification(businessId, {
      recipientType: "client",
      recipientId: request.clientId,
      type: "status_update",
      title: "Service Update",
      message: `${statusMessages[newStatus] || `Status updated to ${newStatus}`}: ${request.title}`,
      relatedEntityType: "serviceRequest",
      relatedEntityId: serviceRequestId,
    });
  }
}

/**
 * Phase 4 (requests.reschedule): tell BOTH sides the job moved.
 *
 * Customer notification IS supported by the existing system — the
 * notifications table has a "client" recipientType and both
 * notifyAppointmentReminder and notifyStatusUpdate already send to it
 * (in-app notification + Expo push when the client has a registered
 * token). No new channel was invented: the client gets a status_update
 * and the technician an appointment_reminder. Note the honest limit —
 * there is still no email/SMS provider (Phase 7), so a client with no
 * app/token only sees this inside the portal notifications list.
 */
export async function notifyJobRescheduled(businessId: number, serviceRequestId: number) {
  const request = await getServiceRequestById(businessId, serviceRequestId);
  if (!request) return;

  const client = await getClientById(businessId, request.clientId);
  const when = request.scheduledDate
    ? new Date(request.scheduledDate).toLocaleDateString()
    : "a new date";
  const time = request.scheduledStartTime ? ` at ${request.scheduledStartTime}` : "";

  // Notify client
  if (client) {
    const notificationId = await sendNotification(businessId, {
      recipientType: "client",
      recipientId: request.clientId,
      type: "status_update",
      title: "Appointment Rescheduled",
      message: `Your appointment "${request.title}" has been rescheduled to ${when}${time}.`,
      relatedEntityType: "serviceRequest",
      relatedEntityId: serviceRequestId,
    });
    // Phase 5: log the reschedule notice on the client record when it
    // was actually notified (null when the client's status-update
    // preference is off). In-app + push only — no email/SMS provider.
    if (notificationId !== null) {
      await logCommunication({
        businessId,
        clientId: request.clientId,
        channel: "portal",
        direction: "outbound",
        subject: "Appointment Rescheduled",
        body: `Your appointment "${request.title}" has been rescheduled to ${when}${time}. (In-app notification; push only if a device token is registered — no email/SMS provider.)`,
        relatedType: "serviceRequest",
        relatedId: serviceRequestId,
        status: "queued",
      });
    }
  }

  // Notify technician
  if (request.technicianId) {
    await sendNotification(businessId, {
      recipientType: "technician",
      recipientId: request.technicianId,
      type: "appointment_reminder",
      title: "Job Rescheduled",
      message: `Job rescheduled: ${request.title}${client ? ` for ${client.name}` : ""} is now ${when}${time}.`,
      relatedEntityType: "serviceRequest",
      relatedEntityId: serviceRequestId,
    });
  }
}


// ============ RECURRING SERVICES FUNCTIONS ============
export async function getRecurringServices(businessId: number, filters?: { clientId?: number; status?: string }) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

  if (filters?.clientId) {
    conditions.push(eq(recurringServices.clientId, filters.clientId));
  }
  if (filters?.status) {
    conditions.push(eq(recurringServices.status, filters.status as any));
  }

  if (conditions.length > 0) {
    return db
      .select()
      .from(recurringServices)
      .where(and(eq(recurringServices.businessId, businessId), and(...conditions)))
      .orderBy(desc(recurringServices.createdAt));
  }

  return db.select().from(recurringServices).where(eq(recurringServices.businessId, businessId)).orderBy(desc(recurringServices.createdAt));
}

export async function getRecurringServiceById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(recurringServices).where(and(eq(recurringServices.businessId, businessId), eq(recurringServices.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createRecurringService(data: InsertRecurringService) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(recurringServices).values(data);
  return result[0].insertId;
}

export async function updateRecurringService(businessId: number, id: number, data: Partial<InsertRecurringService>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(recurringServices).set(data).where(and(eq(recurringServices.businessId, businessId), eq(recurringServices.id, id)));
}

export async function deleteRecurringService(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Delete all instances first
  await db.delete(recurringServiceInstances).where(and(eq(recurringServiceInstances.businessId, businessId), eq(recurringServiceInstances.recurringServiceId, id)));
  
  // Then delete the recurring service
  await db.delete(recurringServices).where(and(eq(recurringServices.businessId, businessId), eq(recurringServices.id, id)));
}

export async function pauseRecurringService(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(recurringServices).set({ status: "paused" }).where(and(eq(recurringServices.businessId, businessId), eq(recurringServices.id, id)));
}

export async function resumeRecurringService(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(recurringServices).set({ status: "active" }).where(and(eq(recurringServices.businessId, businessId), eq(recurringServices.id, id)));
}

// ============ RECURRING SERVICE INSTANCES FUNCTIONS ============
export async function getRecurringServiceInstances(businessId: number, filters?: { recurringServiceId?: number; status?: string }) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

  if (filters?.recurringServiceId) {
    conditions.push(eq(recurringServiceInstances.recurringServiceId, filters.recurringServiceId));
  }
  if (filters?.status) {
    conditions.push(eq(recurringServiceInstances.status, filters.status as any));
  }

  if (conditions.length > 0) {
    return db
      .select()
      .from(recurringServiceInstances)
      .where(and(eq(recurringServiceInstances.businessId, businessId), and(...conditions)))
      .orderBy(desc(recurringServiceInstances.scheduledDate));
  }

  return db.select().from(recurringServiceInstances).where(eq(recurringServiceInstances.businessId, businessId)).orderBy(desc(recurringServiceInstances.scheduledDate));
}

export async function createRecurringServiceInstance(data: InsertRecurringServiceInstance) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(recurringServiceInstances).values(data);
  return result[0].insertId;
}

export async function updateRecurringServiceInstance(businessId: number, id: number, data: Partial<InsertRecurringServiceInstance>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(recurringServiceInstances).set(data).where(and(eq(recurringServiceInstances.businessId, businessId), eq(recurringServiceInstances.id, id)));
}

// ============ RECURRING SERVICE GENERATION ============
export function calculateNextServiceDate(
  frequency: string,
  startDate: Date,
  dayOfWeek?: number,
  dayOfMonth?: number,
  monthOfYear?: number
): Date {
  const next = new Date(startDate);

  switch (frequency) {
    case "weekly":
      if (dayOfWeek !== undefined) {
        const currentDay = next.getDay();
        const daysToAdd = dayOfWeek >= currentDay ? dayOfWeek - currentDay : 7 - currentDay + dayOfWeek;
        next.setDate(next.getDate() + (daysToAdd || 7));
      } else {
        next.setDate(next.getDate() + 7);
      }
      break;

    case "biweekly":
      next.setDate(next.getDate() + 14);
      break;

    case "monthly":
      if (dayOfMonth !== undefined) {
        next.setMonth(next.getMonth() + 1);
        next.setDate(dayOfMonth);
      } else {
        next.setMonth(next.getMonth() + 1);
      }
      break;

    case "quarterly":
      next.setMonth(next.getMonth() + 3);
      if (dayOfMonth !== undefined) {
        next.setDate(dayOfMonth);
      }
      break;

    case "semiannually":
      next.setMonth(next.getMonth() + 6);
      if (dayOfMonth !== undefined) {
        next.setDate(dayOfMonth);
      }
      break;

    case "annually":
      next.setFullYear(next.getFullYear() + 1);
      if (monthOfYear !== undefined && dayOfMonth !== undefined) {
        next.setMonth(monthOfYear - 1);
        next.setDate(dayOfMonth);
      }
      break;
  }

  return next;
}

export async function generateServiceRequestFromRecurring(businessId: number, recurringServiceId: number) {
  const recurring = await getRecurringServiceById(businessId, recurringServiceId);
  if (!recurring || recurring.status !== "active") return null;

  // Create a service request from the recurring service
  const serviceRequestId = await createServiceRequest({
    businessId: recurring.businessId,
    clientId: recurring.clientId,
    categoryId: recurring.categoryId || undefined,
    title: recurring.title,
    description: recurring.description,
    status: "scheduled",
    priority: "medium",
    scheduledDate: recurring.nextServiceDate,
    estimatedCost: recurring.estimatedCost?.toString(),
    address: recurring.address,
    notes: recurring.notes ? `${recurring.notes}\n[From recurring service]` : "[From recurring service]",
  });

  // Create an instance record
  const instanceId = await createRecurringServiceInstance({
    businessId: recurring.businessId,
    recurringServiceId,
    serviceRequestId,
    scheduledDate: recurring.nextServiceDate!,
    status: "scheduled",
  });

  // Calculate and update next service date
  const nextDate = calculateNextServiceDate(
    recurring.frequency,
    recurring.nextServiceDate!,
    recurring.dayOfWeek || undefined,
    recurring.dayOfMonth || undefined,
    recurring.monthOfYear || undefined
  );

  // Check if we've passed the end date
  const shouldEnd = recurring.endDate && nextDate > recurring.endDate;

  await updateRecurringService(businessId, recurringServiceId, {
    lastServiceDate: recurring.nextServiceDate,
    nextServiceDate: shouldEnd ? null : nextDate,
    status: shouldEnd ? "completed" : "active",
  });

  return { serviceRequestId, instanceId };
}

export async function processRecurringServices(businessId: number, ): Promise<{ examined: number; generated: number; errors: number }> {
  const db = await getDb();
  if (!db) return { examined: 0, generated: 0, errors: 0 };

  // Get all active recurring services where nextServiceDate is today or earlier
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const activeRecurring = await db
    .select()
    .from(recurringServices)
    .where(and(eq(recurringServices.businessId, businessId), 
      and(
        eq(recurringServices.status, "active"),
        lte(recurringServices.nextServiceDate, today)
      )
    ));

  let generated = 0;
  let errors = 0;
  for (const recurring of activeRecurring) {
    try {
      const result = await generateServiceRequestFromRecurring(businessId, recurring.id);
      if (result) generated += 1;
    } catch (error) {
      errors += 1;
      console.error(`[Recurring] Failed to generate request for recurring service ${recurring.id}:`, error);
    }
  }

  return { examined: activeRecurring.length, generated, errors };
}

// ============ ESTIMATES FUNCTIONS (Phase 1) ============
// Status transitions live in server/estimates.ts (ESTIMATE_TRANSITIONS);
// every state-changing function below enforces them. Money totals are
// always computed by the caller via computeEstimateTotals — never trusted
// from client input.

/**
 * Concurrency-safe quote number. A transaction holds a row lock on the
 * `estimate` counter row (SELECT ... FOR UPDATE) while it increments, so
 * two simultaneous creates can never receive the same number. This
 * deliberately does NOT count rows (the invoice-number pattern is unsafe
 * under concurrency).
 */
export async function generateEstimateNumber(businessId: number): Promise<string> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const next = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(counters)
      .where(and(eq(counters.businessId, businessId), eq(counters.name, "estimate")))
      .for("update");
    if (rows.length === 0) {
      await tx.insert(counters).values({ businessId, name: "estimate", value: 1 });
      return 1;
    }
    const nextValue = (rows[0].value ?? 0) + 1;
    await tx
      .update(counters)
      .set({ value: nextValue })
      .where(and(eq(counters.businessId, businessId), eq(counters.name, "estimate")));
    return nextValue;
  });
  return formatEstimateNumber(next);
}

export async function getEstimates(businessId: number, filters?: { status?: string; clientId?: number }) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];
  if (filters?.status) {
    conditions.push(eq(estimates.status, filters.status as EstimateStatus));
  }
  if (filters?.clientId) {
    conditions.push(eq(estimates.clientId, filters.clientId));
  }

  const rows =
    conditions.length > 0
      ? await db.select().from(estimates).where(and(eq(estimates.businessId, businessId), and(...conditions))).orderBy(desc(estimates.createdAt))
      : await db.select().from(estimates).where(eq(estimates.businessId, businessId)).orderBy(desc(estimates.createdAt));
  return rows.map(normalizeEstimateRow);
}

export async function getEstimateById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(estimates).where(and(eq(estimates.businessId, businessId), eq(estimates.id, id))).limit(1);
  return result.length > 0 ? normalizeEstimateRow(result[0]) : null;
}

/** Drizzle returns json() columns as strings — normalize lineItems to an array on read. */
function normalizeEstimateRow<T extends { lineItems?: unknown }>(row: T): T {
  return { ...row, lineItems: parseEstimateLineItems((row as { lineItems?: unknown }).lineItems) };
}

/** Same normalization for template rows. */
function normalizeTemplateRow<T extends { lineItems?: unknown }>(row: T): T {
  return { ...row, lineItems: parseEstimateLineItems((row as { lineItems?: unknown }).lineItems) };
}

export async function createEstimate(data: InsertEstimate) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(estimates).values(data);
  return result[0].insertId;
}

export async function updateEstimate(businessId: number, id: number, data: Partial<InsertEstimate>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(estimates).set(data).where(and(eq(estimates.businessId, businessId), eq(estimates.id, id)));
}

export async function deleteEstimate(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(estimates).where(and(eq(estimates.businessId, businessId), eq(estimates.id, id)));
}

/**
 * Send an estimate (draft -> sent). NO real email is sent — no provider
 * exists. The send is logged and queued: sentAt + deliveryStatus
 * "queued" + a delivery note, plus a notification row for the client so
 * the event is visible in-app. Phase 2/7 replaces the queue with real
 * email delivery.
 */
export async function sendEstimate(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const estimate = await getEstimateById(businessId, id);
  if (!estimate) throw new Error(`Estimate ${id} not found`);
  assertEstimateTransition(estimate.status as EstimateStatus, "sent");

  await db
    .update(estimates)
    .set({
      status: "sent",
      sentAt: new Date(),
      deliveryStatus: "queued",
      deliveryNote: "queued — email provider pending Phase 2/7",
    })
    .where(and(eq(estimates.businessId, businessId), eq(estimates.id, id)));

  console.log(
    `[Estimate] ${estimate.estimateNumber} sent to client ${estimate.clientId} (queued — email provider pending Phase 2/7)`,
  );
  await createNotification({
    businessId: estimate.businessId,
    recipientType: "client",
    recipientId: estimate.clientId,
    type: "status_update",
    title: "New Estimate",
    message: `Estimate ${estimate.estimateNumber} (${estimate.title}) — $${estimate.total} — has been sent to you.`,
    relatedEntityType: "estimate",
    relatedEntityId: id,
  });
  // Phase 5: log the send on the client record (queued — no provider).
  await logCommunication({
    businessId,
    clientId: estimate.clientId,
    channel: "email",
    direction: "outbound",
    subject: `Estimate ${estimate.estimateNumber} sent`,
    body: `Estimate ${estimate.estimateNumber} (${estimate.title}) — $${estimate.total} — sent (queued — email provider pending Phase 2/7).`,
    relatedType: "estimate",
    relatedId: id,
    status: "queued",
  });
  return getEstimateById(businessId, id);
}

/** Record a customer view (sent -> viewed). Idempotent for already-viewed estimates. */
export async function markEstimateViewed(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const estimate = await getEstimateById(businessId, id);
  if (!estimate) throw new Error(`Estimate ${id} not found`);
  if (estimate.status === "viewed") return estimate;
  assertEstimateTransition(estimate.status as EstimateStatus, "viewed");

  await db.update(estimates).set({ status: "viewed", viewedAt: new Date() }).where(and(eq(estimates.businessId, businessId), eq(estimates.id, id)));
  return getEstimateById(businessId, id);
}

/**
 * Customer response to an estimate (sent/viewed -> approved/declined).
 * Called by the portal router (portal engineer owns that procedure);
 * the staff router deliberately has no approve/decline procedure.
 * A decline reason, when given, is persisted on the row (Phase 2 Step 0).
 */
export async function respondToEstimate(businessId: number, 
  id: number,
  decision: "approved" | "declined",
  declineReason?: string,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const estimate = await getEstimateById(businessId, id);
  if (!estimate) throw new Error(`Estimate ${id} not found`);
  assertEstimateTransition(estimate.status as EstimateStatus, decision);

  await db
    .update(estimates)
    .set({
      status: decision,
      respondedAt: new Date(),
      ...(decision === "declined" && declineReason !== undefined
        ? { declineReason }
        : {}),
    })
    .where(and(eq(estimates.businessId, businessId), eq(estimates.id, id)));
  return getEstimateById(businessId, id);
}

/**
 * Record a customer's change request on a sent/viewed estimate (Phase 2
 * Step 0). The message is persisted on the row with a timestamp; the
 * status stays sent/viewed and respondedAt is NOT set, so dashboard
 * "unanswered" follow-up keeps surfacing it.
 */
export async function recordChangeRequest(businessId: number, id: number, message: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const estimate = await getEstimateById(businessId, id);
  if (!estimate) throw new Error(`Estimate ${id} not found`);
  if (estimate.status !== "sent" && estimate.status !== "viewed") {
    throw new Error(
      `Only a sent or viewed estimate can have changes requested (current status: ${estimate.status})`,
    );
  }

  await db
    .update(estimates)
    .set({ changeRequestMessage: message, changeRequestedAt: new Date() })
    .where(and(eq(estimates.businessId, businessId), eq(estimates.id, id)));
  return getEstimateById(businessId, id);
}

/** Mark one estimate expired (draft/sent/viewed -> expired, per the transition table). */
export async function expireEstimate(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const estimate = await getEstimateById(businessId, id);
  if (!estimate) throw new Error(`Estimate ${id} not found`);
  assertEstimateTransition(estimate.status as EstimateStatus, "expired");

  await db.update(estimates).set({ status: "expired" }).where(and(eq(estimates.businessId, businessId), eq(estimates.id, id)));
  return getEstimateById(businessId, id);
}

/**
 * Convert an approved estimate into a job — atomically. The estimate row
 * is locked, the transition is enforced, the serviceRequest is created
 * from the estimate's line items/totals via buildServiceRequestFromEstimate
 * (identical, no re-entry), and the estimate is marked converted with the
 * link both ways. No invoice is created here (Phase 2).
 */
export async function convertEstimate(businessId: number, id: number): Promise<{ estimateId: number; serviceRequestId: number }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async (tx) => {
    const rows = await tx.select().from(estimates).where(and(eq(estimates.businessId, businessId), eq(estimates.id, id))).for("update");
    const estimate = rows[0];
    if (!estimate) throw new Error(`Estimate ${id} not found`);
    assertEstimateTransition(estimate.status as EstimateStatus, "converted");

    const job = buildServiceRequestFromEstimate({
      id: estimate.id,
      businessId: estimate.businessId,
      estimateNumber: estimate.estimateNumber,
      clientId: estimate.clientId,
      title: estimate.title,
      // Raw tx row: json() columns arrive as strings (see parseEstimateLineItems).
      lineItems: parseEstimateLineItems(estimate.lineItems),
      subtotal: estimate.subtotal,
      discountAmount: estimate.discountAmount,
      taxAmount: estimate.taxAmount,
      total: estimate.total,
      propertyAddress: estimate.propertyAddress,
      internalNotes: estimate.internalNotes,
      customerNotes: estimate.customerNotes,
    });
    const result = await tx.insert(serviceRequests).values(job);
    const serviceRequestId = result[0].insertId;
    await tx
      .update(estimates)
      .set({ status: "converted", convertedServiceRequestId: serviceRequestId })
      .where(and(eq(estimates.businessId, businessId), eq(estimates.id, id)));
    return { estimateId: id, serviceRequestId };
  });
}

/** Expire every sent/viewed estimate whose expiry date has passed. Returns the expired ids. */
export async function expireDueEstimates(businessId: number, ): Promise<number[]> {
  const db = await getDb();
  if (!db) return [];

  const now = new Date();
  const due = await db
    .select()
    .from(estimates)
    .where(and(eq(estimates.businessId, businessId), 
      and(
        or(eq(estimates.status, "sent"), eq(estimates.status, "viewed")),
        lte(estimates.expiryDate, now),
      ),
    ));
  for (const estimate of due) {
    await db.update(estimates).set({ status: "expired" }).where(and(eq(estimates.businessId, businessId), eq(estimates.id, estimate.id)));
  }
  return due.map((estimate) => estimate.id);
}

export interface UnansweredEstimate extends Estimate {
  /** Whole days since the estimate was sent. */
  ageDays: number;
}

/** Sent/viewed estimates with no customer response, oldest first. */
export async function getUnansweredEstimates(businessId: number, ): Promise<UnansweredEstimate[]> {
  const db = await getDb();
  if (!db) return [];

  const rows = await db
    .select()
    .from(estimates)
    .where(and(eq(estimates.businessId, businessId), or(eq(estimates.status, "sent"), eq(estimates.status, "viewed"))))
    .orderBy(estimates.sentAt);
  return rows.map((row) => ({
    ...normalizeEstimateRow(row),
    ageDays: ageInDays(row.sentAt ?? row.createdAt),
  }));
}

/**
 * Queue a follow-up reminder for an unanswered estimate (log/queue only —
 * no real email/SMS until a provider exists). Deduped to one reminder per
 * estimate per day.
 */
export async function queueEstimateReminder(businessId: number, id: number): Promise<{ sent: boolean; reason?: string }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const estimate = await getEstimateById(businessId, id);
  if (!estimate) throw new Error(`Estimate ${id} not found`);
  if (estimate.status !== "sent" && estimate.status !== "viewed") {
    throw new Error(`Cannot remind on an estimate with status "${estimate.status}"`);
  }

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  // Dedupe on the reminder's own title: the original send notification is
  // also a status_update for this estimate, so it must not count.
  const reminderToday = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(notifications)
    .where(and(eq(notifications.businessId, businessId), 
      and(
        eq(notifications.relatedEntityType, "estimate"),
        eq(notifications.relatedEntityId, id),
        eq(notifications.title, "Estimate Follow-up"),
        gte(notifications.createdAt, startOfDay),
      ),
    ));
  if ((reminderToday[0]?.count || 0) > 0) {
    return { sent: false, reason: "reminder already queued today" };
  }

  console.log(
    `[Estimate] Reminder queued for ${estimate.estimateNumber} (client ${estimate.clientId}) — email provider pending Phase 2/7`,
  );
  await createNotification({
    businessId: estimate.businessId,
    recipientType: "client",
    recipientId: estimate.clientId,
    type: "status_update",
    title: "Estimate Follow-up",
    message: `Reminder: estimate ${estimate.estimateNumber} (${estimate.title}) — $${estimate.total} — is still waiting for your response.`,
    relatedEntityType: "estimate",
    relatedEntityId: id,
  });
  // Phase 5: log the reminder on the client record (queued — no provider).
  await logCommunication({
    businessId,
    clientId: estimate.clientId,
    channel: "email",
    direction: "outbound",
    subject: `Estimate ${estimate.estimateNumber} follow-up reminder`,
    body: `Reminder for estimate ${estimate.estimateNumber} (${estimate.title}) — $${estimate.total} — queued (email provider pending Phase 2/7).`,
    relatedType: "estimate",
    relatedId: id,
    status: "queued",
  });
  return { sent: true };
}

// ============ ESTIMATE TEMPLATE FUNCTIONS (Phase 1) ============
export async function getEstimateTemplates(businessId: number, ) {
  const db = await getDb();
  if (!db) return [];

  const rows = await db.select().from(estimateTemplates).where(eq(estimateTemplates.businessId, businessId)).orderBy(estimateTemplates.name);
  return rows.map(normalizeTemplateRow);
}

export async function getEstimateTemplateById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(estimateTemplates).where(and(eq(estimateTemplates.businessId, businessId), eq(estimateTemplates.id, id))).limit(1);
  return result.length > 0 ? normalizeTemplateRow(result[0]) : null;
}

export async function createEstimateTemplate(data: InsertEstimateTemplate) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(estimateTemplates).values(data);
  return result[0].insertId;
}

export async function updateEstimateTemplate(businessId: number, id: number, data: Partial<InsertEstimateTemplate>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(estimateTemplates).set(data).where(and(eq(estimateTemplates.businessId, businessId), eq(estimateTemplates.id, id)));
}

export async function deleteEstimateTemplate(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(estimateTemplates).where(and(eq(estimateTemplates.businessId, businessId), eq(estimateTemplates.id, id)));
}

// ============ PHASE 3 — FIELD OPERATIONS ============
// Time entries, checklists, photos and signatures. All access control
// (who may act on which job) lives in the router; these functions are
// plain data access. Time entries are append-only history — `correct`
// (admin only, via updateJobTimeEntry) is the sole mutation, and the
// router stamps no audit row beyond the entry itself (keep it simple
// per the Phase 3 scope; the entry's `at`/`note` are the record).
// Pure time math (state derivation, worked minutes) lives in
// server/timeMath.ts so it stays usable without the db module.

export async function createJobTimeEntry(data: InsertJobTimeEntry) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(jobTimeEntries).values(data);
  return result[0].insertId;
}

export async function getJobTimeEntries(businessId: number, jobId: number): Promise<JobTimeEntry[]> {
  const db = await getDb();
  if (!db) return [];

  return db.select().from(jobTimeEntries).where(and(eq(jobTimeEntries.businessId, businessId), eq(jobTimeEntries.jobId, jobId))).orderBy(jobTimeEntries.at, jobTimeEntries.id);
}

export async function getJobTimeEntryById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(jobTimeEntries).where(and(eq(jobTimeEntries.businessId, businessId), eq(jobTimeEntries.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function updateJobTimeEntry(businessId: number, id: number, data: Partial<InsertJobTimeEntry>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(jobTimeEntries).set(data).where(and(eq(jobTimeEntries.businessId, businessId), eq(jobTimeEntries.id, id)));
}

export async function getTimeEntriesByTechnician(businessId: number, technicianId: number): Promise<JobTimeEntry[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(jobTimeEntries)
    .where(and(eq(jobTimeEntries.businessId, businessId), eq(jobTimeEntries.technicianId, technicianId)))
    .orderBy(jobTimeEntries.at, jobTimeEntries.id);
}

export async function createJobChecklistItem(data: InsertJobChecklistItem) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(jobChecklistItems).values(data);
  return result[0].insertId;
}

export async function getJobChecklistItems(businessId: number, jobId: number): Promise<JobChecklistItem[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(jobChecklistItems)
    .where(and(eq(jobChecklistItems.businessId, businessId), eq(jobChecklistItems.jobId, jobId)))
    .orderBy(jobChecklistItems.sortOrder, jobChecklistItems.id);
}

export async function getJobChecklistItemById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(jobChecklistItems).where(and(eq(jobChecklistItems.businessId, businessId), eq(jobChecklistItems.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function updateJobChecklistItem(businessId: number, id: number, data: Partial<InsertJobChecklistItem>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(jobChecklistItems).set(data).where(and(eq(jobChecklistItems.businessId, businessId), eq(jobChecklistItems.id, id)));
}

export async function deleteJobChecklistItem(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(jobChecklistItems).where(and(eq(jobChecklistItems.businessId, businessId), eq(jobChecklistItems.id, id)));
}

/** Required items on a job that are not done — the completion gate. */
export async function getIncompleteRequiredChecklistItems(businessId: number, jobId: number): Promise<JobChecklistItem[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(jobChecklistItems)
    .where(and(eq(jobChecklistItems.businessId, businessId), 
      and(
        eq(jobChecklistItems.jobId, jobId),
        eq(jobChecklistItems.required, true),
        eq(jobChecklistItems.done, false),
      ),
    ));
}

export async function createJobPhoto(data: InsertJobPhoto) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(jobPhotos).values(data);
  return result[0].insertId;
}

export async function getJobPhotos(businessId: number, jobId: number): Promise<JobPhoto[]> {
  const db = await getDb();
  if (!db) return [];

  return db.select().from(jobPhotos).where(and(eq(jobPhotos.businessId, businessId), eq(jobPhotos.jobId, jobId))).orderBy(jobPhotos.createdAt, jobPhotos.id);
}

/** Phase 10D — every job photo for the business, newest first (Google Business listing check). */
export async function getAllJobPhotos(businessId: number): Promise<JobPhoto[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(jobPhotos)
    .where(eq(jobPhotos.businessId, businessId))
    .orderBy(desc(jobPhotos.createdAt), desc(jobPhotos.id));
}

export async function getJobPhotoById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(jobPhotos).where(and(eq(jobPhotos.businessId, businessId), eq(jobPhotos.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getJobPhotoByStorageKey(storageKey: string) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(jobPhotos).where(eq(jobPhotos.storageKey, storageKey)).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function deleteJobPhoto(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(jobPhotos).where(and(eq(jobPhotos.businessId, businessId), eq(jobPhotos.id, id)));
}

export async function createJobSignature(data: InsertJobSignature) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(jobSignatures).values(data);
  return result[0].insertId;
}

/** The latest signature for a job, or undefined when none exists. */
export async function getJobSignatureByJobId(businessId: number, jobId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(jobSignatures)
    .where(and(eq(jobSignatures.businessId, businessId), eq(jobSignatures.jobId, jobId)))
    .orderBy(desc(jobSignatures.signedAt), desc(jobSignatures.id))
    .limit(1);
  // Must be null, not undefined: tRPC query procedures feed TanStack Query,
  // which throws "Query data cannot be undefined" on an undefined result.
  // Jobs with no signature yet (the common case on the field-ops screen)
  // hit this on every load.
  return result.length > 0 ? result[0] : null;
}

// ============ PHASE 5 — CRM, LEADS, COMMUNICATIONS, REVIEWS ============
// All single-row getters return null, never undefined (Phase 3 lesson).
// Access control lives in the router; these functions are plain data
// access, except convertLead which owns the lead -> client + portal
// account + job transaction (same pattern as convertEstimate).

// --- Client properties ---
export async function getClientProperties(businessId: number, clientId: number): Promise<ClientProperty[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(clientProperties)
    .where(and(eq(clientProperties.businessId, businessId), eq(clientProperties.clientId, clientId)))
    .orderBy(desc(clientProperties.isPrimary), clientProperties.id);
}

export async function getClientPropertyById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(clientProperties).where(and(eq(clientProperties.businessId, businessId), eq(clientProperties.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

async function clearPrimaryProperty(businessId: number, clientId: number, exceptId?: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const conditions = [eq(clientProperties.clientId, clientId), eq(clientProperties.isPrimary, true)];
  if (exceptId !== undefined) {
    conditions.push(ne(clientProperties.id, exceptId));
  }
  await db
    .update(clientProperties)
    .set({ isPrimary: false })
    .where(and(eq(clientProperties.businessId, businessId), and(...conditions)));
}

export async function createClientProperty(data: InsertClientProperty) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (data.isPrimary) await clearPrimaryProperty(data.businessId, data.clientId);
  const result = await db.insert(clientProperties).values(data);
  const created = await getClientPropertyById(data.businessId, result[0].insertId);
  if (!created) throw new Error("Failed to create client property");
  return created;
}

export async function updateClientProperty(businessId: number, id: number, data: Partial<InsertClientProperty>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const current = await getClientPropertyById(businessId, id);
  if (!current) throw new Error(`Client property ${id} not found`);
  if (data.isPrimary) await clearPrimaryProperty(businessId, current.clientId, id);
  await db.update(clientProperties).set(data).where(and(eq(clientProperties.businessId, businessId), eq(clientProperties.id, id)));
  const updated = await getClientPropertyById(businessId, id);
  if (!updated) throw new Error(`Client property ${id} not found`);
  return updated;
}

export async function deleteClientProperty(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(clientProperties).where(and(eq(clientProperties.businessId, businessId), eq(clientProperties.id, id)));
}

// --- Client tags ---
export async function getClientTags(businessId: number, ): Promise<ClientTag[]> {
  const db = await getDb();
  if (!db) return [];

  return db.select().from(clientTags).where(eq(clientTags.businessId, businessId)).orderBy(clientTags.name);
}

export async function getClientTagById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(clientTags).where(and(eq(clientTags.businessId, businessId), eq(clientTags.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getClientTagsForClient(businessId: number, clientId: number): Promise<ClientTag[]> {
  const db = await getDb();
  if (!db) return [];

  const rows = await db
    .select({ tag: clientTags })
    .from(clientTagLinks)
    .innerJoin(clientTags, eq(clientTagLinks.tagId, clientTags.id))
    .where(and(eq(clientTagLinks.businessId, businessId), eq(clientTagLinks.clientId, clientId)))
    .orderBy(clientTags.name);
  return rows.map((row) => row.tag);
}

/** Create a tag, or return the existing tag when the name is taken. */
export async function createClientTag(data: InsertClientTag) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await db
    .select()
    .from(clientTags)
    .where(and(eq(clientTags.businessId, data.businessId), eq(clientTags.name, data.name)))
    .limit(1);
  if (existing.length > 0) return existing[0];
  const result = await db.insert(clientTags).values(data);
  const created = await getClientTagById(data.businessId, result[0].insertId);
  if (!created) throw new Error("Failed to create tag");
  return created;
}

export async function addClientTag(businessId: number, clientId: number, tagId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.insert(clientTagLinks).values({ businessId, clientId, tagId }).onDuplicateKeyUpdate({ set: { tagId } });
}

export async function removeClientTag(businessId: number, clientId: number, tagId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .delete(clientTagLinks)
    .where(and(eq(clientTagLinks.businessId, businessId), and(eq(clientTagLinks.clientId, clientId), eq(clientTagLinks.tagId, tagId))));
}

// --- Client notes ---
export async function getClientNotes(businessId: number, clientId: number): Promise<ClientNote[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(clientNotes)
    .where(and(eq(clientNotes.businessId, businessId), eq(clientNotes.clientId, clientId)))
    .orderBy(desc(clientNotes.createdAt), desc(clientNotes.id));
}

export async function createClientNote(data: InsertClientNote) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(clientNotes).values(data);
  return result[0].insertId;
}

// --- Client detail (one call for the whole client record) ---
export interface ClientDetail {
  client: Client;
  properties: ClientProperty[];
  tags: ClientTag[];
  notes: ClientNote[];
  jobs: ServiceRequest[];
  estimates: Estimate[];
  invoices: Invoice[];
  payments: Payment[];
  communications: ClientCommunication[];
  reviews: ClientReview[];
}

/** The full client record in one call, or null when the client does not exist. */
export async function getClientDetail(businessId: number, id: number): Promise<ClientDetail | null> {
  const client = await getClientById(businessId, id);
  if (!client) return null;
  const [properties, tags, notes, jobs, estimatesList, invoicesList, paymentsList, communicationsList, reviewsList] =
    await Promise.all([
      getClientProperties(businessId, id),
      getClientTagsForClient(businessId, id),
      getClientNotes(businessId, id),
      getServiceRequests(businessId, { clientId: id }),
      getEstimates(businessId, { clientId: id }),
      getInvoices(businessId, { clientId: id }),
      getPaymentsByClient(businessId, id),
      getClientCommunications(businessId, id),
      getClientReviews(businessId, id),
    ]);
  return {
    client,
    properties,
    tags,
    notes,
    jobs,
    estimates: estimatesList,
    invoices: invoicesList,
    payments: paymentsList,
    communications: communicationsList,
    reviews: reviewsList,
  };
}

/** Payments for one client, newest first (getPayments filters by invoice only). */
export async function getPaymentsByClient(businessId: number, clientId: number): Promise<Payment[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(payments)
    .where(and(eq(payments.businessId, businessId), eq(payments.clientId, clientId)))
    .orderBy(desc(payments.createdAt), desc(payments.id));
}

// --- Communications log ---
/**
 * Append a row to a client's communication history. This is a LOG — it
 * must never fail the action it records, so a write error is warned
 * and swallowed (returns null) instead of throwing into the caller.
 * Status "queued" is the honest default while no email/SMS provider
 * exists (Phase 7); callers that really delivered something pass
 * status "sent" explicitly.
 */
export async function logCommunication(
  data: InsertClientCommunication,
): Promise<number | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const result = await db.insert(clientCommunications).values(data);
    return result[0].insertId;
  } catch (error) {
    console.warn("[Communications] Failed to log communication:", error);
    return null;
  }
}

export async function getClientCommunications(businessId: number, clientId: number): Promise<ClientCommunication[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(clientCommunications)
    .where(and(eq(clientCommunications.businessId, businessId), eq(clientCommunications.clientId, clientId)))
    .orderBy(desc(clientCommunications.createdAt), desc(clientCommunications.id));
}

export async function getClientCommunicationById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(clientCommunications)
    .where(and(eq(clientCommunications.businessId, businessId), eq(clientCommunications.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

// --- Leads ---
export async function getLeads(businessId: number, status?: string): Promise<Lead[]> {
  const db = await getDb();
  if (!db) return [];

  if (status) {
    return db
      .select()
      .from(leads)
      .where(and(eq(leads.businessId, businessId), eq(leads.status, status as Lead["status"])))
      .orderBy(desc(leads.createdAt), desc(leads.id));
  }
  return db.select().from(leads).where(eq(leads.businessId, businessId)).orderBy(desc(leads.createdAt), desc(leads.id));
}

export async function getLeadById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(leads).where(and(eq(leads.businessId, businessId), eq(leads.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

/**
 * Phase 8 fix — onboarding `firstBooking`: a public booking creates only
 * a Lead (source "booking"), never a serviceRequest, so the onboarding
 * checklist must count booking-source leads too. Existence check only —
 * no full rows fetched. Manual/portal leads do NOT count.
 */
export async function hasBookingLead(businessId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const rows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(leads)
    .where(and(eq(leads.businessId, businessId), eq(leads.source, "booking")));
  return (rows[0]?.count ?? 0) > 0;
}

export async function getLeadByServiceRequestId(businessId: number, serviceRequestId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(leads)
    .where(and(eq(leads.businessId, businessId), eq(leads.serviceRequestId, serviceRequestId)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

/** Phase 10D — the lead whose estimate this is (pipeline: estimate approved → contract). */
export async function getLeadByEstimateId(businessId: number, estimateId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(leads)
    .where(and(eq(leads.businessId, businessId), eq(leads.estimateId, estimateId)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

/** Phase 10D — the lead created from one bid opportunity (one per opportunity per business). */
export async function getLeadByBidOpportunityId(businessId: number, bidOpportunityId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(leads)
    .where(and(eq(leads.businessId, businessId), eq(leads.bidOpportunityId, bidOpportunityId)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createLead(data: InsertLead) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(leads).values(data);
  return result[0].insertId;
}

export async function updateLead(businessId: number, id: number, data: Partial<InsertLead>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(leads).set(data).where(and(eq(leads.businessId, businessId), eq(leads.id, id)));
  return getLeadById(businessId, id);
}

/**
 * Lead rows as the staff screens read them: `service` is the requested
 * service category's name (or null), and `preferredWindow` is the
 * lead's preferred time window (alias of preferredTimeWindow — the
 * column name is the DB field, the alias is what the screens show).
 */
export type LeadRow = Lead & { service: string | null; preferredWindow: string | null };

export function toLeadRow(lead: Lead, categories: ServiceCategory[]): LeadRow {
  const service = lead.serviceCategoryId
    ? (categories.find((c) => c.id === lead.serviceCategoryId)?.name ?? null)
    : null;
  return { ...lead, service, preferredWindow: lead.preferredTimeWindow ?? null };
}

export async function getLeadRows(businessId: number, status?: string): Promise<LeadRow[]> {
  const [rows, categories] = await Promise.all([getLeads(businessId, status), getServiceCategories(businessId)]);
  return rows.map((lead) => toLeadRow(lead, categories));
}

export async function getLeadRowById(businessId: number, id: number): Promise<LeadRow | null> {
  const lead = await getLeadById(businessId, id);
  if (!lead) return null;
  const categories = await getServiceCategories(businessId);
  return toLeadRow(lead, categories);
}

/** Resolve a free-text service name to a category id (case-insensitive), or null. */
export async function resolveServiceCategoryId(businessId: number, service: string): Promise<number | null> {
  const categories = await getServiceCategories(businessId);
  const wanted = service.trim().toLowerCase();
  return categories.find((c) => c.name.toLowerCase() === wanted)?.id ?? null;
}

/** Generate a staff-set initial portal password (returned once, never stored raw). */
export function generateInitialPortalPassword(): string {
  return randomBytes(9).toString("base64url");
}

export interface ConvertLeadResult {
  lead: Lead;
  clientId: number;
  /** The client row (created or linked). */
  client: Client;
  serviceRequestId: number;
  /** The created service request row. */
  job: ServiceRequest | null;
  portalAccountCreated: boolean;
  /** The staff-set initial portal password — returned ONCE; only its scrypt hash is stored. */
  initialPassword: string | null;
  /** Alias of initialPassword (same value, returned ONCE). */
  portalPassword: string | null;
}

/**
 * Convert a lead into a client + job (admin only, via leads.convert).
 * Creates or links the client, creates a portal account for the client
 * with a staff-set initial password when the client has an email and no
 * account yet, creates a service request from the lead's requested
 * service/window (status "new", scheduled per preferredDate/window when
 * given), marks the lead "won", links clientId/serviceRequestId, and
 * logs a communication. Throws when the lead (or a linked clientId)
 * does not exist.
 */
export async function convertLead(businessId: number, 
  id: number,
  opts?: { clientId?: number | null },
): Promise<ConvertLeadResult> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const lead = await getLeadById(businessId, id);
  if (!lead) throw new Error(`Lead ${id} not found`);
  if (lead.status === "won") throw new Error(`Lead ${id} is already won`);

  let clientId: number;
  if (opts?.clientId) {
    const linked = await getClientById(businessId, opts.clientId);
    if (!linked) throw new Error(`Client ${opts.clientId} not found`);
    clientId = linked.id;
  } else {
    clientId = await createClient({
      businessId,
      name: lead.name,
      email: lead.email ?? null,
      phone: lead.phone ?? null,
    });
  }
  const client = await getClientById(businessId, clientId);
  if (!client) throw new Error(`Client ${clientId} not found`);

  // Portal account with a staff-set initial password, when the client
  // has an email and no account yet. Only the scrypt hash is stored.
  let portalAccountCreated = false;
  let initialPassword: string | null = null;
  if (client.email) {
    const existing = await db
      .select()
      .from(portalAccounts)
      .where(and(eq(portalAccounts.businessId, businessId), eq(portalAccounts.clientId, clientId)))
      .limit(1);
    if (existing.length === 0) {
      initialPassword = generateInitialPortalPassword();
      await db.insert(portalAccounts).values({
        businessId,
        clientId,
        email: client.email,
        passwordHash: await hashPassword(initialPassword),
      });
      portalAccountCreated = true;
    }
  }

  // Service request from the lead's requested service/window.
  const categoryName = lead.serviceCategoryId
    ? ((await getServiceCategories(businessId)).find((c) => c.id === lead.serviceCategoryId)?.name ?? null)
    : null;
  const window = parsePreferredWindow(lead.preferredTimeWindow);
  const title = categoryName ? `${categoryName} — ${lead.name}` : `Service request — ${lead.name}`;
  const notes = [
    `From lead #${lead.id} (${lead.source}).`,
    window.unparsed ? `Preferred time: ${window.unparsed}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const serviceRequestId = await createServiceRequest({
    businessId,
    clientId,
    categoryId: lead.serviceCategoryId ?? null,
    title,
    description: lead.message ?? null,
    status: "new",
    priority: "medium",
    technicianId: null,
    scheduledDate: lead.preferredDate ?? null,
    scheduledStartTime: window.startTime,
    scheduledEndTime: window.endTime,
    notes,
  });

  await db
    .update(leads)
    .set({ status: "won", clientId, serviceRequestId })
    .where(and(eq(leads.businessId, businessId), eq(leads.id, id)));
  const updatedLead = (await getLeadById(businessId, id)) ?? lead;

  await logCommunication({
    businessId,
    clientId,
    channel: "portal",
    direction: "outbound",
    subject: "Lead converted",
    body: `Lead #${lead.id} converted: client created/linked and service request #${serviceRequestId} created.`,
    relatedType: "lead",
    relatedId: lead.id,
    status: "queued",
  });

  const job = await getServiceRequestById(businessId, serviceRequestId);
  return {
    lead: updatedLead,
    clientId,
    client,
    serviceRequestId,
    job: job ?? null,
    portalAccountCreated,
    initialPassword,
    portalPassword: initialPassword,
  };
}

// --- Reviews ---
export async function getClientReviews(businessId: number, clientId: number): Promise<ClientReview[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(clientReviews)
    .where(and(eq(clientReviews.businessId, businessId), eq(clientReviews.clientId, clientId)))
    .orderBy(desc(clientReviews.createdAt), desc(clientReviews.id));
}

export async function getReviewByServiceRequestId(businessId: number, serviceRequestId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(clientReviews)
    .where(and(eq(clientReviews.businessId, businessId), eq(clientReviews.serviceRequestId, serviceRequestId)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

/** Phase 10D — one review by id (review-response drafts). */
export async function getReviewById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(clientReviews)
    .where(and(eq(clientReviews.businessId, businessId), eq(clientReviews.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createClientReview(data: InsertClientReview) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(clientReviews).values(data);
  return result[0].insertId;
}

// --- Phase 10D: social posts (deterministic drafts from real job photos) ---

/**
 * MySQL returns JSON columns as JSON *strings* in this setup (the same
 * driver behaviour Phase 7 documents for integrationSettings.configJson
 * and 10A normalises for bidOpportunities.serviceArea). The Drizzle
 * types say string[], so every social-post read normalises both JSON
 * columns — without this the API hands the app a string where it
 * expects an array. Invalid JSON never throws — it falls back to [].
 */
function parseJsonStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  if (typeof value === "string" && value.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeSocialPostRow(row: SocialPost): SocialPost {
  return {
    ...row,
    photoKeys: parseJsonStringArray(row.photoKeys),
    platforms: parseJsonStringArray(row.platforms),
  };
}

export async function getSocialPosts(
  businessId: number,
  filters?: { jobId?: number; status?: string },
): Promise<SocialPost[]> {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(socialPosts.businessId, businessId)];
  if (filters?.jobId != null) conditions.push(eq(socialPosts.jobId, filters.jobId));
  if (filters?.status) conditions.push(eq(socialPosts.status, filters.status as SocialPost["status"]));
  const rows = await db
    .select()
    .from(socialPosts)
    .where(and(...conditions))
    .orderBy(desc(socialPosts.createdAt), desc(socialPosts.id));
  return rows.map(normalizeSocialPostRow);
}

export async function getSocialPostById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(socialPosts)
    .where(and(eq(socialPosts.businessId, businessId), eq(socialPosts.id, id)))
    .limit(1);
  return result.length > 0 ? normalizeSocialPostRow(result[0]) : null;
}

export async function createSocialPost(data: InsertSocialPost) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(socialPosts).values(data);
  return result[0].insertId;
}

export async function updateSocialPost(businessId: number, id: number, data: Partial<InsertSocialPost>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(socialPosts)
    .set(data)
    .where(and(eq(socialPosts.businessId, businessId), eq(socialPosts.id, id)));
  return getSocialPostById(businessId, id);
}

/** Posts awaiting the owner: socialPosts in 'scheduled' (drafts are not counted — only scheduled ones wait). */
export async function countPendingSocialPosts(businessId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(socialPosts)
    .where(and(eq(socialPosts.businessId, businessId), eq(socialPosts.status, "scheduled")));
  return rows[0]?.count ?? 0;
}

// --- Phase 10D: review responses (deterministic reply drafts) ---

export async function getReviewResponses(
  businessId: number,
  filters?: { reviewId?: number; status?: string; serviceRequestId?: number },
): Promise<ReviewResponse[]> {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(reviewResponses.businessId, businessId)];
  if (filters?.reviewId != null) conditions.push(eq(reviewResponses.reviewId, filters.reviewId));
  if (filters?.status) conditions.push(eq(reviewResponses.status, filters.status as ReviewResponse["status"]));
  if (filters?.serviceRequestId != null) conditions.push(eq(reviewResponses.serviceRequestId, filters.serviceRequestId));
  return db
    .select()
    .from(reviewResponses)
    .where(and(...conditions))
    .orderBy(desc(reviewResponses.createdAt), desc(reviewResponses.id));
}

export async function getReviewResponseById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(reviewResponses)
    .where(and(eq(reviewResponses.businessId, businessId), eq(reviewResponses.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

/** The open (draft/approved) response for one review, if any — drafting is idempotent per review. */
export async function getOpenReviewResponseByReviewId(businessId: number, reviewId: number) {
  const rows = await getReviewResponses(businessId, { reviewId });
  return rows.find((r) => r.status === "draft" || r.status === "approved") ?? null;
}

export async function createReviewResponse(data: InsertReviewResponse) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(reviewResponses).values(data);
  return result[0].insertId;
}

export async function updateReviewResponse(businessId: number, id: number, data: Partial<InsertReviewResponse>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(reviewResponses)
    .set(data)
    .where(and(eq(reviewResponses.businessId, businessId), eq(reviewResponses.id, id)));
  return getReviewResponseById(businessId, id);
}

// ---------------------------------------------------------------------------
// Phase 10E — paperwork: job documents, document templates, nightly digests.
// JSON columns (content / digest) come back from MySQL as strings in this
// setup (same driver behaviour as Phase 10D's social-post columns), so
// every read normalises them back to objects (never a string to the API).
// ---------------------------------------------------------------------------

function parseJsonObject<T>(value: unknown): T | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as T;
  if (typeof value === "string" && value.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as T) : null;
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeJobDocumentRow(row: JobDocument): JobDocument {
  return { ...row, content: parseJsonObject<JobDocumentContent>(row.content) ?? null };
}

export async function getJobDocuments(
  businessId: number,
  filters?: { jobId?: number; kind?: string; status?: string },
): Promise<JobDocument[]> {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(jobDocuments.businessId, businessId)];
  if (filters?.jobId != null) conditions.push(eq(jobDocuments.jobId, filters.jobId));
  if (filters?.kind) conditions.push(eq(jobDocuments.kind, filters.kind as JobDocument["kind"]));
  if (filters?.status) conditions.push(eq(jobDocuments.status, filters.status as JobDocument["status"]));
  const rows = await db
    .select()
    .from(jobDocuments)
    .where(and(...conditions))
    .orderBy(desc(jobDocuments.createdAt), desc(jobDocuments.id));
  return rows.map(normalizeJobDocumentRow);
}

export async function getJobDocumentById(businessId: number, id: number): Promise<JobDocument | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(jobDocuments)
    .where(and(eq(jobDocuments.businessId, businessId), eq(jobDocuments.id, id)))
    .limit(1);
  return result.length > 0 ? normalizeJobDocumentRow(result[0]) : null;
}

/** Latest change order for a job (by version, then id) — the row a new one supersedes. */
export async function getLatestChangeOrder(businessId: number, jobId: number): Promise<JobDocument | null> {
  const rows = await getJobDocuments(businessId, { jobId, kind: "change_order" });
  const live = rows.filter((r) => r.status !== "void");
  if (live.length === 0) return null;
  live.sort((a, b) => b.version - a.version || b.id - a.id);
  return live[0];
}

export async function createJobDocument(data: InsertJobDocument): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(jobDocuments).values(data);
  return result[0].insertId;
}

export async function updateJobDocument(businessId: number, id: number, data: Partial<InsertJobDocument>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(jobDocuments)
    .set(data)
    .where(and(eq(jobDocuments.businessId, businessId), eq(jobDocuments.id, id)));
  return getJobDocumentById(businessId, id);
}

export async function getDocumentTemplates(businessId: number, kind?: string): Promise<DocumentTemplate[]> {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(documentTemplates.businessId, businessId)];
  if (kind) conditions.push(eq(documentTemplates.kind, kind as DocumentTemplate["kind"]));
  return db
    .select()
    .from(documentTemplates)
    .where(and(...conditions))
    .orderBy(desc(documentTemplates.isDefault), documentTemplates.name);
}

export async function getDocumentTemplateById(businessId: number, id: number): Promise<DocumentTemplate | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(documentTemplates)
    .where(and(eq(documentTemplates.businessId, businessId), eq(documentTemplates.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

/** The default template for a kind, if the business marked one. */
export async function getDefaultDocumentTemplate(
  businessId: number,
  kind: string,
): Promise<DocumentTemplate | null> {
  const rows = await getDocumentTemplates(businessId, kind);
  return rows.find((r) => r.isDefault) ?? null;
}

export async function createDocumentTemplate(data: InsertDocumentTemplate): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (data.isDefault) {
    // One default per business+kind: clear the old one first.
    await db
      .update(documentTemplates)
      .set({ isDefault: false })
      .where(and(eq(documentTemplates.businessId, data.businessId), eq(documentTemplates.kind, data.kind)));
  }
  const result = await db.insert(documentTemplates).values(data);
  return result[0].insertId;
}

export async function updateDocumentTemplate(
  businessId: number,
  id: number,
  data: Partial<InsertDocumentTemplate>,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (data.isDefault) {
    const existing = await getDocumentTemplateById(businessId, id);
    if (existing) {
      await db
        .update(documentTemplates)
        .set({ isDefault: false })
        .where(and(eq(documentTemplates.businessId, businessId), eq(documentTemplates.kind, existing.kind)));
    }
  }
  await db
    .update(documentTemplates)
    .set(data)
    .where(and(eq(documentTemplates.businessId, businessId), eq(documentTemplates.id, id)));
  return getDocumentTemplateById(businessId, id);
}

function normalizeNightlyDigestRow(row: NightlyDigest): NightlyDigest {
  return { ...row, digest: parseJsonObject<Record<string, unknown>>(row.digest) ?? null };
}

export async function getNightlyDigestByDate(businessId: number, date: string): Promise<NightlyDigest | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(nightlyDigests)
    .where(and(eq(nightlyDigests.businessId, businessId), eq(nightlyDigests.date, date)))
    .limit(1);
  return result.length > 0 ? normalizeNightlyDigestRow(result[0]) : null;
}

export async function getLatestNightlyDigest(businessId: number): Promise<NightlyDigest | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(nightlyDigests)
    .where(eq(nightlyDigests.businessId, businessId))
    .orderBy(desc(nightlyDigests.date), desc(nightlyDigests.id))
    .limit(1);
  return result.length > 0 ? normalizeNightlyDigestRow(result[0]) : null;
}

/**
 * Insert or replace the digest for (businessId, date). Returns whether
 * the row was newly created (false = an existing row was replaced).
 */
export async function upsertNightlyDigest(
  businessId: number,
  date: string,
  digest: Record<string, unknown>,
  generatedByUserId?: number | null,
): Promise<{ created: boolean; row: NightlyDigest | null }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const existing = await getNightlyDigestByDate(businessId, date);
  if (existing) {
    await db
      .update(nightlyDigests)
      .set({ digest, generatedAt: new Date(), generatedByUserId: generatedByUserId ?? null })
      .where(eq(nightlyDigests.id, existing.id));
    return { created: false, row: await getNightlyDigestByDate(businessId, date) };
  }
  await db.insert(nightlyDigests).values({
    businessId,
    date,
    digest,
    generatedByUserId: generatedByUserId ?? null,
  });
  return { created: true, row: await getNightlyDigestByDate(businessId, date) ?? null };
}

/** Estimates converted into this job (convertedServiceRequestId = jobId), newest first. */
export async function getEstimatesForServiceRequest(businessId: number, serviceRequestId: number) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(estimates)
    .where(and(eq(estimates.businessId, businessId), eq(estimates.convertedServiceRequestId, serviceRequestId)))
    .orderBy(desc(estimates.createdAt), desc(estimates.id));
  return rows.map(normalizeEstimateRow);
}

/** Invoices raised against this job (serviceRequestId = jobId), newest first. */
export async function getInvoicesForServiceRequest(businessId: number, serviceRequestId: number) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.businessId, businessId), eq(invoices.serviceRequestId, serviceRequestId)))
    .orderBy(desc(invoices.createdAt), desc(invoices.id));
  return rows.map(normalizeInvoiceRow);
}

/**
 * Post-completion review follow-up: when a job transitions to
 * "completed", create a review-request notification for the client
 * (portal-visible) AND a clientCommunications row ("portal", outbound,
 * "review request queued"). The portal submitReview flow is how the
 * customer responds. Idempotent per job — a second completion (or a
 * re-save) does not send a second request.
 */
export async function requestReviewForJob(businessId: number, serviceRequestId: number): Promise<void> {
  const job = await getServiceRequestById(businessId, serviceRequestId);
  if (!job || job.status !== "completed") return;
  if (await getReviewByServiceRequestId(businessId, serviceRequestId)) return;
  const db = await getDb();
  if (!db) return;
  const already = await db
    .select()
    .from(clientCommunications)
    .where(and(eq(clientCommunications.businessId, businessId), 
      and(
        eq(clientCommunications.relatedType, "serviceRequest"),
        eq(clientCommunications.relatedId, serviceRequestId),
        eq(clientCommunications.subject, "Review request queued"),
      ),
    ))
    .limit(1);
  if (already.length > 0) return;

  const message =
    `Your job "${job.title}" is complete — how did we do? ` +
    `Please leave a rating and feedback in the portal.`;
  await createNotification({
    businessId: job.businessId,
    recipientType: "client",
    recipientId: job.clientId,
    type: "status_update",
    title: "How was your service?",
    message,
    relatedEntityType: "serviceRequest",
    relatedEntityId: serviceRequestId,
  });
  await logCommunication({
    businessId,
    clientId: job.clientId,
    channel: "portal",
    direction: "outbound",
    subject: "Review request queued",
    body: message,
    relatedType: "serviceRequest",
    relatedId: serviceRequestId,
    status: "queued",
  });
}

// ============ PRICE BOOK + JOB COSTING (Phase 6) ============
// Price book items are soft-deactivated (active=false), never hard
// deleted while an estimate references them — deletePriceBookItem
// refuses when any estimate or template line item references the id,
// so history can never point at a vanished price. Job cost entries
// are hard-deleted (admin / owning technician only, enforced in the
// router); labour is derived from time entries, never stored here.

export async function getPriceBookItems(businessId: number, filters?: {
  search?: string;
  category?: string;
  type?: string;
  activeOnly?: boolean;
}): Promise<PriceBookItem[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];
  if (filters?.category) conditions.push(eq(priceBookItems.category, filters.category));
  if (filters?.type) conditions.push(eq(priceBookItems.type, filters.type as "service" | "material"));
  if (filters?.activeOnly) conditions.push(eq(priceBookItems.active, true));
  if (filters?.search) {
    const term = `%${filters.search}%`;
    conditions.push(
      or(like(priceBookItems.name, term), like(priceBookItems.description, term)) as never,
    );
  }
  const rows =
    conditions.length > 0
      ? await db.select().from(priceBookItems).where(and(eq(priceBookItems.businessId, businessId), and(...conditions))).orderBy(priceBookItems.category, priceBookItems.name)
      : await db.select().from(priceBookItems).where(eq(priceBookItems.businessId, businessId)).orderBy(priceBookItems.category, priceBookItems.name);
  return rows;
}

/** Single-row price book getter — null on a miss, never undefined (Phase 3 lesson). */
export async function getPriceBookItemById(businessId: number, id: number): Promise<PriceBookItem | null> {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(priceBookItems).where(and(eq(priceBookItems.businessId, businessId), eq(priceBookItems.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createPriceBookItem(data: InsertPriceBookItem) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(priceBookItems).values(data);
  return result[0].insertId;
}

export async function updatePriceBookItem(businessId: number, id: number, data: Partial<InsertPriceBookItem>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(priceBookItems).set(data).where(and(eq(priceBookItems.businessId, businessId), eq(priceBookItems.id, id)));
}

/**
 * Delete a price book item. Refuses when any estimate or template line
 * item references it (the reference is stored in the line-item JSON,
 * so the check reads every row's parsed items) — deactivate instead.
 * Returns true when deleted, false when blocked by references.
 */
export async function deletePriceBookItem(businessId: number, id: number): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [allEstimates, allTemplates] = await Promise.all([
    db.select({ lineItems: estimates.lineItems }).from(estimates),
    db.select({ lineItems: estimateTemplates.lineItems }).from(estimateTemplates).where(eq(estimateTemplates.businessId, businessId)),
  ]);
  const referenced = [...allEstimates, ...allTemplates].some((row) =>
    parseEstimateLineItems(row.lineItems).some((item) => item.priceBookItemId === id),
  );
  if (referenced) return false;
  await db.delete(priceBookItems).where(and(eq(priceBookItems.businessId, businessId), eq(priceBookItems.id, id)));
  return true;
}

export async function getJobCostEntries(businessId: number, jobId: number): Promise<JobCostEntry[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(jobCostEntries)
    .where(and(eq(jobCostEntries.businessId, businessId), eq(jobCostEntries.jobId, jobId)))
    .orderBy(jobCostEntries.createdAt, jobCostEntries.id);
}

/** Single-row job-cost getter — null on a miss, never undefined (Phase 3 lesson). */
export async function getJobCostEntryById(businessId: number, id: number): Promise<JobCostEntry | null> {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(jobCostEntries).where(and(eq(jobCostEntries.businessId, businessId), eq(jobCostEntries.id, id))).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createJobCostEntry(data: InsertJobCostEntry) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(jobCostEntries).values(data);
  return result[0].insertId;
}

export async function updateJobCostEntry(businessId: number, id: number, data: Partial<InsertJobCostEntry>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(jobCostEntries).set(data).where(and(eq(jobCostEntries.businessId, businessId), eq(jobCostEntries.id, id)));
}

export async function deleteJobCostEntry(businessId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(jobCostEntries).where(and(eq(jobCostEntries.businessId, businessId), eq(jobCostEntries.id, id)));
}

/** All time entries, oldest first — for technician performance + margin reports. */
export async function getAllJobTimeEntries(businessId: number, ): Promise<JobTimeEntry[]> {
  const db = await getDb();
  if (!db) return [];

  return db.select().from(jobTimeEntries).where(eq(jobTimeEntries.businessId, businessId)).orderBy(jobTimeEntries.at, jobTimeEntries.id);
}

/** All client reviews — for technician performance ratings. */
export async function getAllClientReviews(businessId: number, ): Promise<ClientReview[]> {
  const db = await getDb();
  if (!db) return [];

  return db.select().from(clientReviews).where(eq(clientReviews.businessId, businessId)).orderBy(desc(clientReviews.createdAt), desc(clientReviews.id));
}

// ============ PHASE 7 — INTEGRATIONS (settings / tokens / sync state / message log) ============
// Secrets live in env only. These functions persist ONLY non-secret admin
// choices (integrationSettings), OAuth tokens (integrationTokens — DB-only,
// never returned by a router), per-record sync state, and the provider
// message-delivery log. Single-row getters return null, never undefined.

/**
 * Parse a stored integration-config value into an object.
 *
 * REPO QUIRK (see parseEstimateLineItems): Drizzle/mysql2 returns `json()`
 * columns as JSON *strings*, not parsed values — `integrationSettings.configJson`
 * arrives as a string. Every read of integration settings must go through
 * normalizeIntegrationSettingsRow; without it `config?.qbItemId` always fell
 * back to "1" and `config?.calendarId` always fell back to null. Invalid JSON
 * never throws — it falls back to null.
 */
function parseIntegrationConfigJson(value: unknown): Record<string, string> | null {
  if (value == null) return null;
  if (typeof value === "object" && !Array.isArray(value)) return value as Record<string, string>;
  if (typeof value === "string" && value.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, string>)
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeIntegrationSettingsRow(row: IntegrationSettings): IntegrationSettings {
  return { ...row, configJson: parseIntegrationConfigJson(row.configJson) };
}

export async function getIntegrationSettings(businessId: number, integration: string): Promise<IntegrationSettings | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db.select().from(integrationSettings).where(and(eq(integrationSettings.businessId, businessId), eq(integrationSettings.integration, integration))).limit(1);
  return rows.length > 0 ? normalizeIntegrationSettingsRow(rows[0]) : null;
}

export async function getAllIntegrationSettings(businessId: number, ): Promise<IntegrationSettings[]> {
  const db = await getDb();
  if (!db) return [];

  const rows = await db.select().from(integrationSettings).where(eq(integrationSettings.businessId, businessId)).orderBy(integrationSettings.integration);
  return rows.map(normalizeIntegrationSettingsRow);
}

/** Upsert the non-secret settings for one integration. Never accepts secrets — see server/integrations/config.ts. */
export async function upsertIntegrationSettings(businessId: number, 
  integration: string,
  data: Omit<InsertIntegrationSettings, "integration" | "businessId">,
): Promise<IntegrationSettings | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await getIntegrationSettings(businessId, integration);
  if (existing) {
    await db.update(integrationSettings).set(data).where(and(eq(integrationSettings.businessId, businessId), eq(integrationSettings.id, existing.id)));
  } else {
    await db.insert(integrationSettings).values({ businessId, integration, ...data });
  }
  return getIntegrationSettings(businessId, integration);
}

export async function getIntegrationToken(businessId: number, integration: string): Promise<IntegrationToken | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db.select().from(integrationTokens).where(and(eq(integrationTokens.businessId, businessId), eq(integrationTokens.integration, integration))).limit(1);
  return rows.length > 0 ? rows[0] : null;
}

export async function upsertIntegrationToken(businessId: number, 
  integration: string,
  data: Omit<InsertIntegrationToken, "integration" | "businessId">,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await getIntegrationToken(businessId, integration);
  if (existing) {
    await db.update(integrationTokens).set(data).where(and(eq(integrationTokens.businessId, businessId), eq(integrationTokens.id, existing.id)));
  } else {
    await db.insert(integrationTokens).values({ businessId, integration, ...data });
  }
}

export async function deleteIntegrationToken(businessId: number, integration: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(integrationTokens).where(and(eq(integrationTokens.businessId, businessId), eq(integrationTokens.integration, integration)));
}

export async function getSyncState(businessId: number, 
  integration: string,
  entityType: string,
  entityId: number,
): Promise<IntegrationSyncState | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db
    .select()
    .from(integrationSyncState)
    .where(and(eq(integrationSyncState.businessId, businessId), 
      and(
        eq(integrationSyncState.integration, integration),
        eq(integrationSyncState.entityType, entityType),
        eq(integrationSyncState.entityId, entityId),
      ),
    ))
    .limit(1);
  return rows.length > 0 ? rows[0] : null;
}

export async function listSyncStates(businessId: number, integration?: string): Promise<IntegrationSyncState[]> {
  const db = await getDb();
  if (!db) return [];

  if (integration) {
    return db
      .select()
      .from(integrationSyncState)
      .where(and(eq(integrationSyncState.businessId, businessId), eq(integrationSyncState.integration, integration)))
      .orderBy(desc(integrationSyncState.updatedAt));
  }
  return db.select().from(integrationSyncState).where(eq(integrationSyncState.businessId, businessId)).orderBy(desc(integrationSyncState.updatedAt));
}

/** Upsert one sync-state row, bumping attempts and stamping lastSyncedAt only on a successful sync. */
export async function upsertSyncState(businessId: number, 
  integration: string,
  entityType: string,
  entityId: number,
  patch: { providerId?: string | null; status: "pending" | "synced" | "failed"; lastError?: string | null },
): Promise<IntegrationSyncState | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await getSyncState(businessId, integration, entityType, entityId);
  const attempts = (existing?.attempts ?? 0) + 1;
  if (existing) {
    await db
      .update(integrationSyncState)
      .set({
        ...patch,
        attempts,
        ...(patch.status === "synced" ? { lastSyncedAt: new Date() } : {}),
      })
      .where(and(eq(integrationSyncState.businessId, businessId), eq(integrationSyncState.id, existing.id)));
  } else {
    await db.insert(integrationSyncState).values({
      businessId,
      integration,
      entityType,
      entityId,
      providerId: patch.providerId ?? null,
      status: patch.status,
      lastError: patch.lastError ?? null,
      attempts,
      ...(patch.status === "synced" ? { lastSyncedAt: new Date() } : {}),
    });
  }
  return getSyncState(businessId, integration, entityType, entityId);
}

export async function createMessageDelivery(data: InsertMessageDelivery): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(messageDeliveries).values(data);
  return result[0].insertId;
}

export async function getMessageDeliveryById(businessId: number, id: number): Promise<MessageDelivery | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db.select().from(messageDeliveries).where(and(eq(messageDeliveries.businessId, businessId), eq(messageDeliveries.id, id))).limit(1);
  return rows.length > 0 ? rows[0] : null;
}

export async function getMessageDeliveryByProviderId(providerMessageId: string): Promise<MessageDelivery | null> {
  const db = await getDb();
  if (!db) return null;

  const rows = await db
    .select()
    .from(messageDeliveries)
    .where(eq(messageDeliveries.providerMessageId, providerMessageId))
    .limit(1);
  return rows.length > 0 ? rows[0] : null;
}

export async function listMessageDeliveries(businessId: number, filter?: {
  channel?: "email" | "sms";
  clientId?: number;
  relatedType?: string;
  relatedId?: number;
}): Promise<MessageDelivery[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions = [eq(messageDeliveries.businessId, businessId)];
  if (filter?.channel) conditions.push(eq(messageDeliveries.channel, filter.channel));
  if (filter?.clientId !== undefined) conditions.push(eq(messageDeliveries.clientId, filter.clientId));
  if (filter?.relatedType) conditions.push(eq(messageDeliveries.relatedType, filter.relatedType));
  if (filter?.relatedId !== undefined) conditions.push(eq(messageDeliveries.relatedId, filter.relatedId));
  const query = db.select().from(messageDeliveries);
  if (conditions.length > 0) {
    return query.where(and(...conditions)).orderBy(desc(messageDeliveries.createdAt), desc(messageDeliveries.id));
  }
  return query.orderBy(desc(messageDeliveries.createdAt), desc(messageDeliveries.id));
}

export async function updateMessageDeliveryStatus(
  businessId: number,
  id: number,
  patch: { status: "queued" | "sent" | "delivered" | "failed"; providerMessageId?: string | null; error?: string | null },
): Promise<MessageDelivery | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(messageDeliveries)
    .set(patch)
    .where(and(eq(messageDeliveries.businessId, businessId), eq(messageDeliveries.id, id)));
  return getMessageDeliveryById(businessId, id);
}

/** Queued invoice-reminder deliveries that have never been sent (for the scheduler's provider pass). */
export async function getQueuedReminderDeliveries(businessId: number, ): Promise<import("../drizzle/schema").InvoiceDelivery[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(invoiceDeliveries)
    .where(and(eq(invoiceDeliveries.businessId, businessId), and(eq(invoiceDeliveries.type, "reminder"), eq(invoiceDeliveries.status, "queued"))))
    .orderBy(invoiceDeliveries.createdAt);
}

/** Mark one invoice delivery sent/failed (Phase 7 provider pass). Never overwrites a sent row with queued. */
export async function updateInvoiceDeliveryStatus(
  id: number,
  patch: { status: "queued" | "sent" | "failed"; sentAt?: Date | null; error?: string | null; note?: string | null },
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(invoiceDeliveries).set(patch).where(eq(invoiceDeliveries.id, id));
}

/** Find a client by phone number (digits-only match, for inbound SMS). Returns null when no match. */
export async function getClientByPhone(phone: string): Promise<import("../drizzle/schema").Client | null> {
  const db = await getDb();
  if (!db) return null;

  const digits = phone.replace(/\D/g, "");
  const needle = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (needle.length < 10) return null;
  const all = await db.select().from(clients);
  for (const client of all) {
    if (!client.phone) continue;
    const c = client.phone.replace(/\D/g, "");
    const cNorm = c.length === 11 && c.startsWith("1") ? c.slice(1) : c;
    if (cNorm === needle) return client;
  }
  return null;
}

// ============ TENANCY (Phase 8) ============
// Business (tenant) + team + invitation + audit-log data access. Every
// function here is already business-scoped: lookups verify businessId
// and cross-tenant access returns null (never leaks existence).

export async function getBusinessById(id: number): Promise<Business | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(businesses).where(eq(businesses.id, id)).limit(1);
  return rows.length > 0 ? rows[0] : null;
}

export async function getBusinessBySlug(slug: string): Promise<Business | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(businesses).where(eq(businesses.slug, slug)).limit(1);
  return rows.length > 0 ? rows[0] : null;
}

export async function getAllBusinesses(): Promise<Business[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(businesses).orderBy(businesses.id);
}

export async function createBusiness(data: InsertBusiness): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(businesses).values(data);
  return result[0].insertId;
}

export async function updateBusiness(id: number, data: Partial<InsertBusiness>): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(businesses).set(data).where(eq(businesses.id, id));
}

/** Is this business allowed to use the product right now? past_due only inside its grace window. */
export function isBusinessUsable(business: Business): boolean {
  if (business.status === "trialing" || business.status === "active") return true;
  if (business.status === "past_due") {
    return !!business.graceEndsAt && new Date(business.graceEndsAt).getTime() > Date.now();
  }
  return false;
}

/** The business owner's staff user id (role owner first, else admin), or null. */
export async function getBusinessOwnerId(businessId: number): Promise<number | null> {
  const db = await getDb();
  if (!db) return null;
  const owners = await db
    .select()
    .from(users)
    .where(and(eq(users.businessId, businessId), eq(users.role, "owner")))
    .orderBy(users.id)
    .limit(1);
  if (owners.length > 0) return owners[0].id;
  const admins = await db
    .select()
    .from(users)
    .where(and(eq(users.businessId, businessId), eq(users.role, "admin")))
    .orderBy(users.id)
    .limit(1);
  return admins.length > 0 ? admins[0].id : null;
}

/** Count owners in a business (the last-owner guard needs this). */
export async function countBusinessOwners(businessId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(users)
    .where(and(eq(users.businessId, businessId), eq(users.role, "owner")));
  return rows[0]?.count ?? 0;
}

export async function getBusinessUsers(businessId: number): Promise<User[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(users)
    .where(eq(users.businessId, businessId))
    .orderBy(users.id);
}

export async function getBusinessUserById(businessId: number, id: number): Promise<User | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(users)
    .where(and(eq(users.businessId, businessId), eq(users.id, id)))
    .limit(1);
  return rows.length > 0 ? rows[0] : null;
}

export async function updateBusinessUser(
  businessId: number,
  id: number,
  data: Partial<Pick<User, "role" | "isActive" | "name">>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(users)
    .set(data)
    .where(and(eq(users.businessId, businessId), eq(users.id, id)));
}

// --- Invitations ---
export async function createInvitation(data: InsertInvitation): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(invitations).values(data);
  return result[0].insertId;
}

export async function getInvitationsForBusiness(businessId: number): Promise<Invitation[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(invitations)
    .where(eq(invitations.businessId, businessId))
    .orderBy(desc(invitations.createdAt));
}

/** Find the live invitation matching a raw token (hash-verified). Scans the small set of unaccepted, unexpired invitations. */
export async function findInvitationByToken(token: string): Promise<Invitation | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(invitations)
    .where(and(isNull(invitations.acceptedAt), gt(invitations.expiresAt, new Date())));
  for (const row of rows) {
    if (await verifyPassword(token, row.tokenHash)) return row;
  }
  return null;
}

export async function markInvitationAccepted(id: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, id));
}

// --- Audit log ---
export async function logAudit(entry: InsertAuditLogEntry): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(auditLog).values(entry);
  return result[0].insertId;
}

export async function getAuditLog(businessId: number, limit = 100): Promise<AuditLogEntry[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(auditLog)
    .where(eq(auditLog.businessId, businessId))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit);
}

/** Platform-level audit view: all businesses, newest first. No PII is stored in audit details. */
export async function getPlatformAuditLog(limit = 100): Promise<AuditLogEntry[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(auditLog)
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit);
}

// --- Billing lookups (Phase 8) ---

export async function getBusinessByStripeCustomerId(customerId: string): Promise<Business | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(businesses).where(eq(businesses.stripeCustomerId, customerId)).limit(1);
  return rows.length > 0 ? rows[0] : null;
}

export async function getBusinessByStripeSubscriptionId(subscriptionId: string): Promise<Business | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(businesses)
    .where(eq(businesses.stripeSubscriptionId, subscriptionId))
    .limit(1);
  return rows.length > 0 ? rows[0] : null;
}

/** Counts the platform console shows (counts only — never customer PII). */
export async function getBusinessCounts(businessId: number): Promise<{
  users: number;
  technicians: number;
  clients: number;
  jobs: number;
  invoices: number;
  estimates: number;
  leads: number;
}> {
  const db = await getDb();
  if (!db) return { users: 0, technicians: 0, clients: 0, jobs: 0, invoices: 0, estimates: 0, leads: 0 };
  const countOne = async (table: MySqlTable): Promise<number> => {
    const [rows] = await db.execute(
      sql`select count(*) as \`count\` from ${table} where \`businessId\` = ${businessId}`,
    );
    const row = (rows as unknown as Array<{ count: number }>)[0];
    return row?.count ?? 0;
  };
  const [usersCount, techniciansCount, clientsCount, jobsCount, invoicesCount, estimatesCount, leadsCount] =
    await Promise.all([
      countOne(users),
      countOne(technicians),
      countOne(clients),
      countOne(serviceRequests),
      countOne(invoices),
      countOne(estimates),
      countOne(leads),
    ]);
  return {
    users: usersCount,
    technicians: techniciansCount,
    clients: clientsCount,
    jobs: jobsCount,
    invoices: invoicesCount,
    estimates: estimatesCount,
    leads: leadsCount,
  };
}

/** Stamp the owning business on a webhook event row once it is resolved from the payload. */
export async function setStripeWebhookEventBusinessId(eventId: string, businessId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db
    .update(stripeWebhookEvents)
    .set({ businessId })
    .where(eq(stripeWebhookEvents.eventId, eventId));
}

// --- Tenant export / delete (Phase 8) ---

/**
 * Export every row a business owns, as a JSON bundle. Password hashes and
 * reset tokens are stripped from user / portal rows — an export is a data
 * portability artifact, never a credential leak. The business row itself
 * is included under `business`.
 */
export async function exportBusinessData(businessId: number): Promise<Record<string, unknown[]>> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  // Plain selects per table (typed individually — drizzle tables differ).
  const business = await getBusinessById(businessId);
  const [
    settingsRows,
    userRows,
    clientRows,
    clientPropertyRows,
    clientTagRows,
    clientTagLinkRows,
    clientNoteRows,
    clientCommunicationRows,
    clientReviewRows,
    leadRows,
    portalAccountRows,
    technicianRows,
    serviceCategoryRows,
    serviceRequestRows,
    jobTimeEntryRows,
    jobChecklistItemRows,
    jobPhotoRows,
    jobSignatureRows,
    invoiceRows,
    paymentRows,
    invoiceDeliveryRows,
    invoiceReceiptRows,
    scheduleSlotRows,
    notificationRows,
    notificationPreferenceRows,
    pushTokenRows,
    recurringServiceRows,
    recurringServiceInstanceRows,
    estimateRows,
    estimateTemplateRows,
    priceBookItemRows,
    jobCostEntryRows,
    integrationSettingRows,
    integrationTokenRows,
    integrationSyncStateRows,
    messageDeliveryRows,
    counterRows,
    invitationRows,
    auditRows,
    webhookEventRows,
    featureFlagRows,
    instantQuoteFlowRows,
    instantQuoteRows,
    draftSuggestionRows,
    measurementRows,
    automationRuleRows,
    automationRunRows,
    campaignRows,
    campaignDeliveryRows,
  ] = await Promise.all([
    db.select().from(businessSettings).where(eq(businessSettings.businessId, businessId)),
    db.select().from(users).where(eq(users.businessId, businessId)),
    db.select().from(clients).where(eq(clients.businessId, businessId)),
    db.select().from(clientProperties).where(eq(clientProperties.businessId, businessId)),
    db.select().from(clientTags).where(eq(clientTags.businessId, businessId)),
    db.select().from(clientTagLinks).where(eq(clientTagLinks.businessId, businessId)),
    db.select().from(clientNotes).where(eq(clientNotes.businessId, businessId)),
    db.select().from(clientCommunications).where(eq(clientCommunications.businessId, businessId)),
    db.select().from(clientReviews).where(eq(clientReviews.businessId, businessId)),
    db.select().from(leads).where(eq(leads.businessId, businessId)),
    db.select().from(portalAccounts).where(eq(portalAccounts.businessId, businessId)),
    db.select().from(technicians).where(eq(technicians.businessId, businessId)),
    db.select().from(serviceCategories).where(eq(serviceCategories.businessId, businessId)),
    db.select().from(serviceRequests).where(eq(serviceRequests.businessId, businessId)),
    db.select().from(jobTimeEntries).where(eq(jobTimeEntries.businessId, businessId)),
    db.select().from(jobChecklistItems).where(eq(jobChecklistItems.businessId, businessId)),
    db.select().from(jobPhotos).where(eq(jobPhotos.businessId, businessId)),
    db.select().from(jobSignatures).where(eq(jobSignatures.businessId, businessId)),
    db.select().from(invoices).where(eq(invoices.businessId, businessId)),
    db.select().from(payments).where(eq(payments.businessId, businessId)),
    db.select().from(invoiceDeliveries).where(eq(invoiceDeliveries.businessId, businessId)),
    db.select().from(invoiceReceipts).where(eq(invoiceReceipts.businessId, businessId)),
    db.select().from(scheduleSlots).where(eq(scheduleSlots.businessId, businessId)),
    db.select().from(notifications).where(eq(notifications.businessId, businessId)),
    db.select().from(notificationPreferences).where(eq(notificationPreferences.businessId, businessId)),
    db.select().from(pushTokens).where(eq(pushTokens.businessId, businessId)),
    db.select().from(recurringServices).where(eq(recurringServices.businessId, businessId)),
    db.select().from(recurringServiceInstances).where(eq(recurringServiceInstances.businessId, businessId)),
    db.select().from(estimates).where(eq(estimates.businessId, businessId)),
    db.select().from(estimateTemplates).where(eq(estimateTemplates.businessId, businessId)),
    db.select().from(priceBookItems).where(eq(priceBookItems.businessId, businessId)),
    db.select().from(jobCostEntries).where(eq(jobCostEntries.businessId, businessId)),
    db.select().from(integrationSettings).where(eq(integrationSettings.businessId, businessId)),
    db.select().from(integrationTokens).where(eq(integrationTokens.businessId, businessId)),
    db.select().from(integrationSyncState).where(eq(integrationSyncState.businessId, businessId)),
    db.select().from(messageDeliveries).where(eq(messageDeliveries.businessId, businessId)),
    db.select().from(counters).where(eq(counters.businessId, businessId)),
    db.select().from(invitations).where(eq(invitations.businessId, businessId)),
    db.select().from(auditLog).where(eq(auditLog.businessId, businessId)),
    db.select().from(stripeWebhookEvents).where(eq(stripeWebhookEvents.businessId, businessId)),
    // Phase 9 — differentiation tables.
    db.select().from(businessFeatureFlags).where(eq(businessFeatureFlags.businessId, businessId)),
    db.select().from(instantQuoteFlows).where(eq(instantQuoteFlows.businessId, businessId)),
    db.select().from(instantQuotes).where(eq(instantQuotes.businessId, businessId)),
    db.select().from(estimateDraftSuggestions).where(eq(estimateDraftSuggestions.businessId, businessId)),
    db.select().from(measurements).where(eq(measurements.businessId, businessId)),
    db.select().from(automationRules).where(eq(automationRules.businessId, businessId)),
    db.select().from(automationRuns).where(eq(automationRuns.businessId, businessId)),
    db.select().from(campaigns).where(eq(campaigns.businessId, businessId)),
    db.select().from(campaignDeliveries).where(eq(campaignDeliveries.businessId, businessId)),
  ]);
  const stripUserSecrets = (row: Record<string, unknown>) => {
    const { passwordHash: _passwordHash, ...rest } = row;
    void _passwordHash;
    return rest;
  };
  const stripPortalSecrets = (row: Record<string, unknown>) => {
    const { passwordHash: _ph, resetTokenHash: _rt, ...rest } = row;
    void _ph;
    void _rt;
    return rest;
  };
  return {
    business: business ? [business] : [],
    businessSettings: settingsRows,
    users: userRows.map((row) => stripUserSecrets(row as unknown as Record<string, unknown>)),
    clients: clientRows,
    clientProperties: clientPropertyRows,
    clientTags: clientTagRows,
    clientTagLinks: clientTagLinkRows,
    clientNotes: clientNoteRows,
    clientCommunications: clientCommunicationRows,
    clientReviews: clientReviewRows,
    leads: leadRows,
    portalAccounts: portalAccountRows.map((row) => stripPortalSecrets(row as unknown as Record<string, unknown>)),
    technicians: technicianRows,
    serviceCategories: serviceCategoryRows,
    serviceRequests: serviceRequestRows,
    jobTimeEntries: jobTimeEntryRows,
    jobChecklistItems: jobChecklistItemRows,
    jobPhotos: jobPhotoRows,
    jobSignatures: jobSignatureRows,
    invoices: invoiceRows,
    payments: paymentRows,
    invoiceDeliveries: invoiceDeliveryRows,
    invoiceReceipts: invoiceReceiptRows,
    scheduleSlots: scheduleSlotRows,
    notifications: notificationRows,
    notificationPreferences: notificationPreferenceRows,
    pushTokens: pushTokenRows,
    recurringServices: recurringServiceRows,
    recurringServiceInstances: recurringServiceInstanceRows,
    estimates: estimateRows,
    estimateTemplates: estimateTemplateRows,
    priceBookItems: priceBookItemRows,
    jobCostEntries: jobCostEntryRows,
    integrationSettings: integrationSettingRows,
    integrationTokens: integrationTokenRows,
    integrationSyncState: integrationSyncStateRows,
    messageDeliveries: messageDeliveryRows,
    counters: counterRows,
    invitations: invitationRows,
    auditLog: auditRows,
    stripeWebhookEvents: webhookEventRows,
    // Phase 9 — differentiation tables.
    businessFeatureFlags: featureFlagRows,
    instantQuoteFlows: instantQuoteFlowRows,
    instantQuotes: instantQuoteRows,
    estimateDraftSuggestions: draftSuggestionRows,
    measurements: measurementRows,
    automationRules: automationRuleRows,
    automationRuns: automationRunRows,
    campaigns: campaignRows,
    campaignDeliveries: campaignDeliveryRows,
  };
}

/**
 * Delete a whole tenant transactionally. Children first (MySQL FKs have
 * no ON DELETE CASCADE on most tables), the businesses row last. The
 * caller cancels the Stripe subscription first and writes the audit
 * entry afterwards (an audit row written inside this transaction would
 * be deleted with the rest).
 */
export async function deleteTenantData(businessId: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.transaction(async (tx) => {
    const wipe = async (table: MySqlTable) =>
      tx.execute(sql`delete from ${table} where \`businessId\` = ${businessId}`);
    // Job children (FK jobId -> serviceRequests).
    await wipe(jobTimeEntries);
    await wipe(jobChecklistItems);
    await wipe(jobPhotos);
    await wipe(jobSignatures);
    await wipe(jobCostEntries);
    // Invoice children (FK invoiceId -> invoices).
    await wipe(payments);
    await wipe(invoiceDeliveries);
    await wipe(invoiceReceipts);
    // Phase 9 children (FKs to flows / rules / campaigns / estimates /
    // jobs / leads / clients) — before their parents below.
    await wipe(campaignDeliveries);
    await wipe(automationRuns);
    await wipe(instantQuotes);
    await wipe(estimateDraftSuggestions);
    await wipe(measurements);
    // Phase 10C children (FKs to calls / clients / leads / estimates /
    // invoices / jobs) — before their parents below. callDetails before
    // phoneCalls; outboundMessages before clients/leads/estimates.
    await wipe(callDetails);
    await wipe(outboundMessages);
    await wipe(phoneCalls);
    await wipe(callerProfiles);
    await wipe(receptionistSettings);
    // Phase 10D children (FKs to jobs / reviews) — before their parents
    // below. socialPosts before serviceRequests; reviewResponses before
    // clientReviews.
    await wipe(socialPosts);
    await wipe(reviewResponses);
    // Phase 10E children (FK jobId -> serviceRequests; self-FK on
    // jobDocuments) — before serviceRequests below. nightlyDigests has
    // no FK but is tenant data all the same.
    await wipe(jobDocuments);
    await wipe(documentTemplates);
    await wipe(nightlyDigests);
    // Estimates (FK clientId -> clients, convertedServiceRequestId -> serviceRequests).
    await wipe(estimates);
    // Recurring instances (FK serviceRequestId -> serviceRequests).
    await wipe(recurringServiceInstances);
    // Client children (FK clientId -> clients).
    await wipe(clientProperties);
    await wipe(clientTagLinks);
    await wipe(clientNotes);
    await wipe(clientCommunications);
    await wipe(clientReviews);
    await wipe(portalAccounts);
    await wipe(leads);
    await wipe(messageDeliveries);
    // Invoices, then jobs.
    await wipe(invoices);
    await wipe(serviceRequests);
    await wipe(recurringServices);
    await wipe(scheduleSlots);
    // Messaging / integrations / misc.
    await wipe(notifications);
    await wipe(notificationPreferences);
    await wipe(pushTokens);
    await wipe(integrationTokens);
    await wipe(integrationSyncState);
    await wipe(integrationSettings);
    await wipe(estimateTemplates);
    await wipe(priceBookItems);
    await wipe(counters);
    await wipe(clientTags);
    // Phase 9 parents (FK targets above are already wiped).
    await wipe(campaigns);
    await wipe(automationRules);
    await wipe(instantQuoteFlows);
    await wipe(businessFeatureFlags);
    // Parents.
    await wipe(clients);
    await wipe(technicians);
    await wipe(serviceCategories);
    await wipe(invitations);
    await wipe(auditLog);
    await wipe(businessSettings);
    await wipe(stripeWebhookEvents);
    await wipe(users);
    await tx.delete(businesses).where(eq(businesses.id, businessId));
  });
}
