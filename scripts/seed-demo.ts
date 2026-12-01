/**
 * HandyPro demo-data seed — Phase 0 (repeatable).
 *
 * Usage:  pnpm seed        (runs: tsx scripts/seed-demo.ts)
 *
 * REPEATABLE: the script clears every demo-owned table first (and resets
 * AUTO_INCREMENT), then re-inserts the same fictional dataset from
 * ./seed-demo-data.ts. Running it twice produces identical row counts
 * and identical ids.
 *
 * SAFETY GUARD (mandatory): refuses to run unless DATABASE_URL points at a
 * local dev/demo database (host 127.0.0.1/localhost/::1 AND database name
 * containing "dev" or "demo"). It will NEVER run against a
 * production-looking database. See isDevDatabaseUrl() in seed-demo-data.ts.
 *
 * This also removes the throwaway verification admin
 * (phase0-verify-admin@test.local): the seed clears the users table.
 *
 * DEV-ONLY CREDENTIALS (see the printed summary and the Phase 0 runbook):
 *   staff password: DemoPass123!   portal password: ClientPass123!
 * NEVER use these outside this local dev database.
 */
import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import {
  auditLog,
  automationRules,
  automationRuns,
  bidChecklistItems,
  bidDocuments,
  bidForms,
  bidOpportunities,
  bidPackets,
  bidPullRuns,
  bidSources,
  bidTakeoffs,
  businessBidProfile,
  businessFeatureFlags,
  businesses,
  businessSettings,
  callDetails,
  callerProfiles,
  campaignDeliveries,
  campaigns,
  clientCommunications,
  clientNotes,
  clientProperties,
  clientReviews,
  clients,
  companyDocuments,
  counters,
  estimateDraftSuggestions,
  estimates,
  estimateTemplates,
  instantQuoteFlows,
  instantQuotes,
  invoiceDeliveries,
  invoiceReceipts,
  invoices,
  jobChecklistItems,
  jobCostEntries,
  jobDocuments,
  jobPhotos,
  jobSignatures,
  jobTimeEntries,
  leads,
  measurements,
  nightlyDigests,
  notificationPreferences,
  notifications,
  documentTemplates,
  outboundMessages,
  outreachDrafts,
  payments,
  phoneCalls,
  portalAccounts,
  priceBookItems,
  pushTokens,
  receptionistSettings,
  recurringServiceInstances,
  recurringServices,
  reviewResponses,
  scheduleSlots,
  serviceCategories,
  serviceRequests,
  socialPosts,
  stripeWebhookEvents,
  technicians,
  invitations,
  users,
} from "../drizzle/schema";
import { getDb } from "../server/db";
import { computeEstimateTotals } from "../server/estimates";
import { computeIndicativeRange } from "../server/instantQuotes";
import { generateDeterministicSuggestions } from "../server/aiAssist";
import { computeMeasurement } from "../server/measurements";
import { screenOpportunity } from "../server/bidBoard";
import { getBidDocsDir } from "../server/bidDocs";
import { getUploadsDir } from "../server/jobPhotos";
import { ensureBidLead } from "../server/pipeline";
import { draftSocialPost } from "../server/socialPosts";
import { draftReviewResponse } from "../server/reviewResponses";
import { approveJobDocument, generateJobDocument } from "../server/jobDocuments";
import { generateNightlyDigest, todayKeyInZone } from "../server/nightlyDigest";
import { assemblePacket, fillFormFromProfile } from "../server/bidForms";
import { draftOutreach } from "../server/bidOutreach";
import { completeCall } from "../server/receptionist";
import {
  approveOutboundMessage,
  declineOutboundMessage,
  draftFollowUp,
  updateOutboundMessage,
} from "../server/followUp";
import { normalizePhone } from "../server/integrations/twilio";
import { DEFAULT_EMERGENCY_KEYWORDS, FEATURE_FLAG_NAMES } from "../drizzle/schema";
import { hashPassword } from "../server/_core/passwords";
import {
  atDay,
  buildSampleSolicitationText,
  buildSeedData,
  BUSINESS_2,
  EXPECTED_COUNTS,
  invoiceTotals,
  isDevDatabaseUrl,
  PORTAL_PASSWORD,
  PLATFORM_ADMIN_EMAIL,
  PLATFORM_PASSWORD,
  recurringNextServiceDate,
  STAFF_PASSWORD,
  startOfToday,
  TAX_RATE_PCT,
} from "./seed-demo-data";

// Tables cleared on every run, children first (portalAccounts has an FK to
// clients; the rest are cleared in dependency order for safety).
// Phase 9 children (instantQuotes -> leads/estimates/flows,
// estimateDraftSuggestions + measurements -> estimates/jobs,
// campaignDeliveries -> campaigns/clients, automationRuns -> rules)
// are cleared before their parents.
const TABLES_TO_CLEAR: { table: any; sqlName: string }[] = [
  // Phase 10E children (jobDocuments -> serviceRequests) are cleared
  // before their parents; documentTemplates / nightlyDigests are
  // tenant rows with no FKs.
  { table: jobDocuments, sqlName: "jobDocuments" },
  { table: documentTemplates, sqlName: "documentTemplates" },
  { table: nightlyDigests, sqlName: "nightlyDigests" },
  // Phase 10D children (socialPosts -> serviceRequests;
  // reviewResponses -> clientReviews) are cleared before their parents.
  { table: socialPosts, sqlName: "socialPosts" },
  { table: reviewResponses, sqlName: "reviewResponses" },
  // Phase 10C children (callDetails -> phoneCalls; outboundMessages ->
  // clients/leads/estimates/invoices/serviceRequests; callerProfiles ->
  // clients) are cleared before their parents.
  { table: callDetails, sqlName: "callDetails" },
  { table: outboundMessages, sqlName: "outboundMessages" },
  { table: callerProfiles, sqlName: "callerProfiles" },
  { table: phoneCalls, sqlName: "phoneCalls" },
  { table: receptionistSettings, sqlName: "receptionistSettings" },
  { table: campaignDeliveries, sqlName: "campaignDeliveries" },
  { table: automationRuns, sqlName: "automationRuns" },
  { table: bidPullRuns, sqlName: "bidPullRuns" },
  // Phase 10B children (takeoffs/checklist/forms/packets/drafts ->
  // bidDocuments/bidOpportunities; companyDocs is standalone) are
  // cleared before their parents.
  { table: bidTakeoffs, sqlName: "bidTakeoffs" },
  { table: bidChecklistItems, sqlName: "bidChecklistItems" },
  { table: bidForms, sqlName: "bidForms" },
  { table: bidPackets, sqlName: "bidPackets" },
  { table: outreachDrafts, sqlName: "outreachDrafts" },
  { table: bidDocuments, sqlName: "bidDocuments" },
  { table: companyDocuments, sqlName: "companyDocuments" },
  { table: instantQuotes, sqlName: "instantQuotes" },
  { table: estimateDraftSuggestions, sqlName: "estimateDraftSuggestions" },
  { table: measurements, sqlName: "measurements" },
  // Phase 10D: leads reference bidOpportunities (bidOpportunityId FK,
  // ON DELETE NO ACTION) and are referenced by instantQuotes (cleared
  // above) — so leads go here: after instantQuotes, before the
  // opportunities, estimates, jobs and clients they point at.
  { table: leads, sqlName: "leads" },
  { table: bidOpportunities, sqlName: "bidOpportunities" },
  { table: invoiceReceipts, sqlName: "invoiceReceipts" },
  { table: invoiceDeliveries, sqlName: "invoiceDeliveries" },
  { table: stripeWebhookEvents, sqlName: "stripeWebhookEvents" },
  { table: payments, sqlName: "payments" },
  { table: recurringServiceInstances, sqlName: "recurringServiceInstances" },
  { table: notifications, sqlName: "notifications" },
  { table: notificationPreferences, sqlName: "notificationPreferences" },
  { table: pushTokens, sqlName: "pushTokens" },
  { table: invoices, sqlName: "invoices" },
  { table: estimates, sqlName: "estimates" },
  { table: estimateTemplates, sqlName: "estimateTemplates" },
  { table: counters, sqlName: "counters" },
  { table: jobPhotos, sqlName: "jobPhotos" },
  { table: jobSignatures, sqlName: "jobSignatures" },
  { table: jobChecklistItems, sqlName: "jobChecklistItems" },
  { table: jobTimeEntries, sqlName: "jobTimeEntries" },
  { table: jobCostEntries, sqlName: "jobCostEntries" },
  { table: priceBookItems, sqlName: "priceBookItems" },
  { table: clientReviews, sqlName: "clientReviews" },
  { table: clientCommunications, sqlName: "clientCommunications" },
  { table: clientNotes, sqlName: "clientNotes" },
  { table: clientProperties, sqlName: "clientProperties" },
  { table: serviceRequests, sqlName: "serviceRequests" },
  { table: recurringServices, sqlName: "recurringServices" },
  { table: scheduleSlots, sqlName: "scheduleSlots" },
  { table: portalAccounts, sqlName: "portalAccounts" },
  { table: clients, sqlName: "clients" },
  { table: technicians, sqlName: "technicians" },
  { table: users, sqlName: "users" },
  { table: serviceCategories, sqlName: "serviceCategories" },
  { table: businessSettings, sqlName: "businessSettings" },
  { table: invitations, sqlName: "invitations" },
  { table: auditLog, sqlName: "auditLog" },
  { table: campaigns, sqlName: "campaigns" },
  { table: automationRules, sqlName: "automationRules" },
  { table: bidSources, sqlName: "bidSources" },
  { table: businessBidProfile, sqlName: "businessBidProfile" },
  { table: instantQuoteFlows, sqlName: "instantQuoteFlows" },
  { table: businessFeatureFlags, sqlName: "businessFeatureFlags" },
  { table: businesses, sqlName: "businesses" },
] as const;

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

async function countRows(conn: Db, table: any) {
  const rows = await conn.select({ c: sql<number>`COUNT(*)` }).from(table);
  return Number(rows[0]?.c ?? 0);
}

async function main(): Promise<void> {
  const guard = isDevDatabaseUrl(process.env.DATABASE_URL);
  if (!guard.ok) {
    console.error(`[seed] REFUSED: ${guard.reason}.`);
    console.error("[seed] The demo seed only runs against a local dev/demo database");
    console.error('[seed] (host 127.0.0.1/localhost and database name containing "dev" or "demo").');
    console.error("[seed] Nothing was changed. Check DATABASE_URL in .env and try again.");
    process.exitCode = 1;
    return;
  }
  console.log(`[seed] Guard passed: ${guard.reason}.`);

  const conn = await getDb();
  if (!conn) {
    console.error("[seed] ERROR: could not connect to the database (getDb() returned null).");
    process.exitCode = 1;
    return;
  }

  const now = new Date();
  const data = buildSeedData(now);

  // --- 1. Clear all demo-owned tables (repeatability) + reset ids. ---
  // Phase 10E: jobDocuments.supersedesId is a self-FK, so a bulk delete
  // fails while any row still points at another row in the same table
  // (e.g. a v2 change order superseding v1). Break the links first.
  await conn.execute(sql.raw("UPDATE `jobDocuments` SET `supersedesId` = NULL"));
  for (const { table, sqlName } of TABLES_TO_CLEAR) {
    await conn.delete(table);
    await conn.execute(sql.raw(`ALTER TABLE \`${sqlName}\` AUTO_INCREMENT = 1`));
  }
  console.log("[seed] Cleared demo tables (users table cleared — throwaway admin removed).");

  // --- 1b. Businesses (Phase 8): business 1 = the original demo data,
  // business 2 = Harbor City Handyman. AUTO_INCREMENT was reset above,
  // so these get ids 1 and 2 — captured here, never assumed.
  const business1Result = await conn.insert(businesses).values({
    name: "HandyPro Demo Co.",
    slug: "handypro-demo-co",
    timezone: "America/New_York",
    plan: "pro",
    status: "active",
  });
  const business1Id = business1Result[0].insertId;
  const business2Result = await conn.insert(businesses).values({
    name: BUSINESS_2.business.name,
    slug: BUSINESS_2.business.slug,
    timezone: BUSINESS_2.business.timezone,
    plan: BUSINESS_2.business.plan,
    status: BUSINESS_2.business.status,
    trialEndsAt: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
  });
  const business2Id = business2Result[0].insertId;
  console.log(`[seed] Businesses: 1 = HandyPro Demo Co. (id ${business1Id}), 2 = Harbor City Handyman (id ${business2Id}).`);

  // --- 2. Business settings + categories. ---
  await conn.insert(businessSettings).values({
      businessId: 1,
    businessName: data.businessSettings.businessName,
    phone: data.businessSettings.phone,
    email: data.businessSettings.email,
    address: data.businessSettings.address,
    taxRate: data.businessSettings.taxRate,
    currency: data.businessSettings.currency,
    timezone: data.businessSettings.timezone,
    workingHoursStart: data.businessSettings.workingHoursStart,
    workingHoursEnd: data.businessSettings.workingHoursEnd,
    defaultLabourRate: data.businessSettings.defaultLabourRate,
  });
  const categoryIds: number[] = [];
  for (const category of data.categories) {
    const result = await conn.insert(serviceCategories).values({ ...category, businessId: 1 });
    categoryIds.push(result[0].insertId);
  }

  // --- 2b. Phase 6 price book (before templates: template line items
  // reference price book rows by key, resolved to ids here). ---
  const priceBookIdByKey = new Map<string, number>();
  for (const item of data.priceBookItems) {
    const result = await conn.insert(priceBookItems).values({
      businessId: 1,
      type: item.type,
      name: item.name,
      description: item.description,
      unit: item.unit,
      unitPrice: item.unitPrice.toFixed(2),
      labourRate: item.labourRate === null ? null : item.labourRate.toFixed(2),
      markupPercent: item.markupPercent === null ? null : item.markupPercent.toFixed(2),
      category: item.category,
      active: true,
    });
    priceBookIdByKey.set(item.key, result[0].insertId);
  }

  // --- 2c. Phase 9 instant-quote flows (before estimates: the seeded
  // quotes reference flows by id). priceBookKey -> id resolved here,
  // like template line items above.
  const instantQuoteFlowIds: number[] = [];
  for (const flow of data.instantQuoteFlows) {
    const result = await conn.insert(instantQuoteFlows).values({
      businessId: 1,
      serviceCategoryId: categoryIds[flow.categoryIndex],
      name: flow.name,
      active: flow.active,
      questions: flow.questions.map((q) => ({
        ...q,
        options: q.options?.map((opt) => {
          const { priceBookKey, ...rest } = opt as typeof opt & { priceBookKey?: string };
          // Every seeded key exists in the price book; undefined only
          // if a key is misspelled (the runner would then price from
          // priceDelta/0 with a note — never silently wrong).
          return priceBookKey
            ? { ...rest, priceBookItemId: priceBookIdByKey.get(priceBookKey) }
            : rest;
        }),
      })),
    });
    instantQuoteFlowIds.push(result[0].insertId);
  }

  // --- 3. Staff users: owner admin + 4 technicians (scrypt passwords). ---
  const staffPasswordHash = await hashPassword(STAFF_PASSWORD);
  const ownerResult = await conn.insert(users).values({
      businessId: 1,
    openId: data.owner.openId,
    name: data.owner.name,
    email: data.owner.email,
    role: data.owner.role,
    loginMethod: "password",
    passwordHash: staffPasswordHash,
  });
  const ownerUserId = ownerResult[0].insertId;

  const technicianUserIds: number[] = [];
  for (const techUser of data.technicianUsers) {
    const result = await conn.insert(users).values({
      businessId: 1,
      openId: techUser.openId,
      name: techUser.name,
      email: techUser.email,
      role: techUser.role,
      loginMethod: "password",
      passwordHash: staffPasswordHash,
    });
    technicianUserIds.push(result[0].insertId);
  }

  // --- 4. Technicians linked to their staff users. ---
  const technicianIds: number[] = [];
  for (let i = 0; i < data.technicians.length; i++) {
    const tech = data.technicians[i];
    const result = await conn.insert(technicians).values({
      businessId: 1,
      userId: technicianUserIds[i],
      name: tech.name,
      email: tech.email,
      phone: tech.phone,
      skills: tech.skills,
      certifications: tech.certifications,
      status: tech.status,
      hourlyRate: tech.hourlyRate,
      rating: tech.rating,
    });
    technicianIds.push(result[0].insertId);
  }

  // --- 5. Clients + portal accounts for 2 of them. ---
  const clientIds: number[] = [];
  for (const client of data.clients) {
    const result = await conn.insert(clients).values({ ...client, businessId: 1 });
    clientIds.push(result[0].insertId);
  }
  const portalPasswordHash = await hashPassword(PORTAL_PASSWORD);
  for (const clientIndex of data.portalClientIndexes) {
    await conn.insert(portalAccounts).values({
      businessId: 1,
      clientId: clientIds[clientIndex],
      email: data.clients[clientIndex].email,
      passwordHash: portalPasswordHash,
    });
  }

  // --- 6. Service requests. (Phase 4: no job-type schedule slots are
  // created here any more — jobs are the source of truth for job blocks;
  // non-job blocks are inserted in §6b below.) ---
  const requestIds: number[] = [];
  for (const req of data.requests) {
    const scheduledDate = req.dayOffset === null ? null : atDay(now, req.dayOffset, 14, 0);
    const result = await conn.insert(serviceRequests).values({
      businessId: 1,
      clientId: clientIds[req.clientIndex],
      categoryId: categoryIds[req.categoryIndex],
      title: req.title,
      description: req.description,
      status: req.status,
      priority: req.priority,
      technicianId: req.technicianIndex === null ? null : technicianIds[req.technicianIndex],
      scheduledDate,
      scheduledStartTime: req.startTime,
      scheduledEndTime: req.endTime,
      actualStartTime:
        req.status === "in_progress" || req.status === "completed"
          ? atDay(now, req.dayOffset ?? 0, 14, 0)
          : null,
      actualEndTime: req.status === "completed" ? atDay(now, req.dayOffset ?? 0, 17, 0) : null,
      estimatedCost: req.estimatedCost,
      actualCost: req.actualCost,
      address: data.clients[req.clientIndex].address,
      notes: req.notes,
      completionNotes: req.completionNotes,
    });
    const requestId = result[0].insertId;
    requestIds.push(requestId);
  }

  // --- 6b. Phase 4 non-job schedule blocks (break / time_off / meeting).
  // Job-type slots are GONE (migration 0011): jobs are the source of
  // truth for job blocks, so the seed no longer mirrors scheduled jobs
  // into scheduleSlots. The slot `date` is the day's 14:00 UTC instant
  // (09:00 ET) so the row lands on the same calendar day in both zones.
  for (const slot of data.nonJobSlots) {
    await conn.insert(scheduleSlots).values({
      businessId: 1,
      technicianId: technicianIds[slot.technicianIndex],
      serviceRequestId: null,
      date: atDay(now, slot.dayOffset, 14, 0),
      startTime: slot.startTime,
      endTime: slot.endTime,
      type: slot.type,
      notes: slot.notes,
    });
  }

  // --- 6c. Phase 3 field operations: time entries, checklists, signature.
  // No seeded photos: photo upload is verified live, not faked.
  // doneBy/doneAt for done checklist items come from the job's assigned
  // technician (staff user id) on the job's scheduled day.
  for (const entry of data.timeEntries) {
    await conn.insert(jobTimeEntries).values({
      businessId: 1,
      jobId: requestIds[entry.requestIndex],
      technicianId: technicianIds[entry.technicianIndex],
      type: entry.type,
      at:
        entry.minutesAgo !== undefined
          ? new Date(now.getTime() - entry.minutesAgo * 60 * 1000)
          : atDay(now, entry.dayOffset, entry.hourUTC ?? 14, entry.minuteUTC ?? 0),
      note: entry.note,
    });
  }
  for (const item of data.checklistItems) {
    const req = data.requests[item.requestIndex];
    await conn.insert(jobChecklistItems).values({
      businessId: 1,
      jobId: requestIds[item.requestIndex],
      label: item.label,
      required: item.required,
      done: item.done,
      doneBy: item.done && req.technicianIndex !== null ? technicianUserIds[req.technicianIndex] : null,
      doneAt: item.done ? atDay(now, req.dayOffset ?? 0, 15, 0) : null,
      sortOrder: data.checklistItems
        .filter((other) => other.requestIndex === item.requestIndex)
        .indexOf(item),
    });
  }
  for (const sig of data.signatures) {
    await conn.insert(jobSignatures).values({
      businessId: 1,
      jobId: requestIds[sig.requestIndex],
      signerName: sig.signerName,
      signatureData: sig.signatureData,
      signedAt: atDay(now, sig.dayOffset, sig.hourUTC, sig.minuteUTC),
    });
  }

  for (const entry of data.jobCostEntries) {
    await conn.insert(jobCostEntries).values({
      businessId: 1,
      jobId: requestIds[entry.requestIndex],
      kind: entry.kind,
      description: entry.description,
      quantity: entry.quantity.toFixed(2),
      unitCost: entry.unitCost.toFixed(2),
      totalCost: (entry.quantity * entry.unitCost).toFixed(2),
      technicianId: entry.technicianIndex === null ? null : technicianIds[entry.technicianIndex],
    });
  }

  // --- 6e. Phase 9 measurements. Computed values come from the same
  // pure math the live endpoint uses (server/measurements.ts).
  for (const m of data.measurements) {
    const computed = computeMeasurement(m.kind, m.inputs);
    await conn.insert(measurements).values({
      businessId: 1,
      serviceRequestId: requestIds[m.requestIndex],
      kind: m.kind,
      label: m.label,
      inputs: m.inputs,
      computedAreaSqFt: computed.computedAreaSqFt === null ? null : computed.computedAreaSqFt.toFixed(2),
      computedQuantity: computed.computedQuantity.toFixed(2),
      unit: computed.unit,
      source: m.source,
    });
  }

  // --- 6d. Phase 5 (CRM): properties, notes, leads, reviews, communications.
  for (const prop of data.clientProperties) {
    await conn.insert(clientProperties).values({
      businessId: 1,
      clientId: clientIds[prop.clientIndex],
      label: prop.label,
      address: prop.address,
      city: prop.city,
      state: prop.state,
      zipCode: prop.zipCode,
      propertyType: prop.propertyType,
      isPrimary: prop.isPrimary,
    });
  }
  for (const note of data.clientNotes) {
    await conn.insert(clientNotes).values({
      businessId: 1,
      clientId: clientIds[note.clientIndex],
      authorUserId: ownerUserId,
      body: note.body,
    });
  }
  for (const lead of data.leads) {
    await conn.insert(leads).values({
      businessId: 1,
      source: lead.source,
      name: lead.name,
      email: lead.email,
      phone: lead.phone,
      serviceCategoryId: lead.categoryIndex === null ? null : categoryIds[lead.categoryIndex],
      message: lead.message,
      preferredDate: lead.preferredDayOffset === null ? null : atDay(now, lead.preferredDayOffset, 14, 0),
      preferredTimeWindow: lead.preferredTimeWindow,
      status: lead.status,
    });
  }
  // --- 6d2. Phase 9 instant-quote leads + quotes. The indicative
  // range is COMPUTED here from the flow's price rules (same pure
  // function the live submit uses) — never hand-written.
  const instantQuoteLeadIds: number[] = [];
  for (const lead of data.instantQuoteLeads) {
    const result = await conn.insert(leads).values({
      businessId: 1,
      source: "instant_quote",
      name: lead.name,
      email: lead.email,
      phone: lead.phone,
      serviceCategoryId: categoryIds[lead.categoryIndex],
      message: lead.message,
      status: "new",
    });
    instantQuoteLeadIds.push(result[0].insertId);
  }
  // Sync price-book lookup for the range math: id -> current price.
  const seedPriceLookup = new Map<number, { unitPrice: number; active: boolean }>();
  for (const item of data.priceBookItems) {
    const id = priceBookIdByKey.get(item.key);
    if (id !== undefined) seedPriceLookup.set(id, { unitPrice: item.unitPrice, active: true });
  }
  for (const quote of data.instantQuotes) {
    const flowDef = data.instantQuoteFlows[quote.flowIndex];
    const questions = flowDef.questions.map((q) => ({
      ...q,
      options: q.options?.map((opt) => {
        const { priceBookKey, ...rest } = opt as typeof opt & { priceBookKey?: string };
        return priceBookKey
          ? { ...rest, priceBookItemId: priceBookIdByKey.get(priceBookKey) }
          : rest;
      }),
    }));
    const range = computeIndicativeRange(questions, quote.answers, (id) => seedPriceLookup.get(id) ?? null);
    await conn.insert(instantQuotes).values({
      businessId: 1,
      flowId: instantQuoteFlowIds[quote.flowIndex],
      leadId: instantQuoteLeadIds[quote.leadIndex],
      customerName: quote.customerName,
      customerEmail: quote.customerEmail,
      customerPhone: quote.customerPhone,
      answers: quote.answers,
      indicativeLow: range.low.toFixed(2),
      indicativeHigh: range.high.toFixed(2),
      status: "pending_review",
    });
  }
  let seededReviewId: number | null = null;
  for (const review of data.reviews) {
    const req = data.requests[review.requestIndex];
    const reviewResult = await conn.insert(clientReviews).values({
      businessId: 1,
      clientId: clientIds[req.clientIndex],
      serviceRequestId: requestIds[review.requestIndex],
      rating: review.rating,
      feedback: review.feedback,
    });
    if (seededReviewId === null) seededReviewId = reviewResult[0].insertId;
  }
  for (const comm of data.communications) {
    await conn.insert(clientCommunications).values({
      businessId: 1,
      clientId: clientIds[comm.clientIndex],
      channel: comm.channel,
      direction: comm.direction,
      subject: comm.subject,
      body: comm.body,
      relatedType: comm.relatedType,
      relatedId: null,
      status: comm.status,
    });
  }

  // --- 7. Invoices (6% tax math via invoiceTotals) + payments for paid ones. ---
  const invoiceIds: number[] = [];
  const paidInvoiceIndexes: number[] = [];
  for (let i = 0; i < data.invoices.length; i++) {
    const inv = data.invoices[i];
    const totals = invoiceTotals([...inv.items], TAX_RATE_PCT);
    const paidAt = inv.paidDayOffset === null ? null : atDay(now, inv.paidDayOffset, inv.paidHourUTC, 30);
    const result = await conn.insert(invoices).values({
      businessId: 1,
      invoiceNumber: inv.invoiceNumber,
      clientId: clientIds[inv.clientIndex],
      serviceRequestId: inv.requestIndex === null ? null : requestIds[inv.requestIndex],
      items: inv.items,
      subtotal: totals.subtotal,
      taxRate: TAX_RATE_PCT.toFixed(2),
      taxAmount: totals.taxAmount,
      total: totals.total,
      status: inv.status,
      // Phase 2 (Stripe): amountPaid is the sum of completed payments —
      // seeded paid invoices are fully paid, so it equals the total.
      amountPaid: inv.status === "paid" ? totals.total : "0.00",
      dueDate: atDay(now, inv.dueDayOffset, 17, 0),
      paidAt,
      notes: inv.notes,
    });
    invoiceIds.push(result[0].insertId);
    if (inv.status === "paid") paidInvoiceIndexes.push(i);
  }
  for (let p = 0; p < paidInvoiceIndexes.length; p++) {
    const invIndex = paidInvoiceIndexes[p];
    const inv = data.invoices[invIndex];
    const totals = invoiceTotals(inv.items, TAX_RATE_PCT);
    await conn.insert(payments).values({
      businessId: 1,
      invoiceId: invoiceIds[invIndex],
      clientId: clientIds[inv.clientIndex],
      amount: totals.total,
      method: data.paymentMethods[p],
      transactionId: data.paymentMethods[p] === "cash" ? null : `DEMO-TXN-${String(invIndex + 1).padStart(4, "0")}`,
      status: "completed",
      source: "manual",
      notes: "Demo payment.",
      recordedBy: ownerUserId,
      recordedAt: atDay(now, inv.paidDayOffset ?? 0, inv.paidHourUTC, 30),
      processedAt: atDay(now, inv.paidDayOffset ?? 0, inv.paidHourUTC, 30),
    });
  }

  // --- 8. Recurring services (one with nextServiceDate = start of today, so
  // the scheduler generates a job on its next tick). ---
  const recurringIds: number[] = [];
  for (const rec of data.recurring) {
    const result = await conn.insert(recurringServices).values({
      businessId: 1,
      clientId: clientIds[rec.clientIndex],
      categoryId: categoryIds[rec.categoryIndex],
      title: rec.title,
      description: rec.description,
      frequency: rec.frequency,
      dayOfWeek: rec.dayOfWeek,
      dayOfMonth: rec.dayOfMonth,
      monthOfYear: rec.monthOfYear,
      estimatedCost: rec.estimatedCost,
      address: rec.address,
      status: "active",
      startDate: atDay(now, rec.startDayOffset, 9, 0),
      lastServiceDate: rec.lastServiceDayOffset === null ? null : atDay(now, rec.lastServiceDayOffset, 9, 0),
      nextServiceDate: recurringNextServiceDate(now, rec),
    });
    recurringIds.push(result[0].insertId);
  }

  // --- 8b. Estimate templates + estimates (Phase 1). Totals use the same
  // integer-cents math as the live code (computeEstimateTotals). The
  // converted estimate links to seeded request #1 (Marcus faucet job).
  // The `estimate` counter is set to the estimate count so the next live
  // number continues the sequence (EST-000007 after this seed).
  for (const template of data.estimateTemplates) {
    await conn.insert(estimateTemplates).values({
      businessId: 1,
      name: template.name,
      category: template.category,
      categoryId: categoryIds[template.categoryIndex],
      // Phase 6: template lines carrying a priceBookKey get the
      // resolved priceBookItemId stored, so createFromTemplate can
      // re-price them from the current price book.
      lineItems: template.items.map((item) => {
        const { priceBookKey, ...rest } = item as typeof item & { priceBookKey?: string };
        return priceBookKey
          ? { ...rest, priceBookItemId: priceBookIdByKey.get(priceBookKey) ?? null }
          : rest;
      }),
      taxRate: template.taxRatePct.toFixed(2),
      terms: template.terms,
      customerNotes: template.customerNotes,
      propertyType: template.propertyType,
    });
  }
  const estimateIds: number[] = [];
  for (const est of data.estimates) {
    const totals = computeEstimateTotals([...est.items], {
      discountAmount: est.discountAmount,
      taxRatePct: est.taxRatePct,
      depositAmount: est.depositAmount,
    });
    const result = await conn.insert(estimates).values({
      businessId: 1,
      estimateNumber: est.estimateNumber,
      clientId: clientIds[est.clientIndex],
      categoryId: categoryIds[est.categoryIndex],
      title: est.title,
      propertyAddress: est.propertyAddress ?? data.clients[est.clientIndex].address,
      propertyType: est.propertyType,
      poNumber: est.poNumber,
      billingContact: est.billingContact,
      lineItems: [...est.items],
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      taxRate: est.taxRatePct.toFixed(2),
      taxAmount: totals.taxAmount,
      depositAmount: totals.depositAmount,
      total: totals.total,
      status: est.status,
      expiryDate: atDay(now, est.expiryDayOffset, 17, 0),
      terms: est.terms,
      internalNotes: est.internalNotes,
      customerNotes: est.customerNotes,
      sentAt: est.sentDayOffset === null ? null : atDay(now, est.sentDayOffset, 14, 0),
      viewedAt: est.viewedDayOffset === null ? null : atDay(now, est.viewedDayOffset, 15, 0),
      respondedAt: est.respondedDayOffset === null ? null : atDay(now, est.respondedDayOffset, 16, 0),
      convertedServiceRequestId: est.convertedRequestIndex === null ? null : requestIds[est.convertedRequestIndex],
      deliveryStatus: est.sentDayOffset === null ? null : "queued",
      deliveryNote:
        est.sentDayOffset === null ? null : "queued — email provider pending Phase 2/7",
    });
    estimateIds.push(result[0].insertId);
  }
  await conn.insert(counters).values({
      businessId: 1, name: "estimate", value: data.estimates.length });
  // Phase 5: the `invoice` counter must exist after a seed, or the first
  // parallel generateInvoiceNumber call races on creating the row (see
  // server/db.ts). Seeded invoices use INV-DEMO-*, so 0 is correct — the
  // first live number is INV-000001.
  await conn.insert(counters).values({
      businessId: 1, name: "invoice", value: 0 });

  // --- 8c. Phase 9 deterministic suggestion on the draft faucet
  // estimate (EST-DEMO-0001, estimateIds[0]). GENERATED by the
  // deterministic generator from the estimate's own text — never
  // hand-written "AI" output. provider 'deterministic', status pending.
  {
    const est = data.estimates[0];
    const text = [
      est.title,
      est.customerNotes,
      est.internalNotes,
      ...est.items.map((i) => i.description),
    ]
      .filter(Boolean)
      .join("\n");
    const catalogue = data.priceBookItems.map((item) => ({
      id: priceBookIdByKey.get(item.key) as number,
      businessId: 1,
      type: item.type,
      name: item.name,
      description: item.description,
      unit: item.unit,
      unitPrice: item.unitPrice.toFixed(2),
      labourRate: item.labourRate === null ? null : item.labourRate.toFixed(2),
      markupPercent: item.markupPercent === null ? null : item.markupPercent.toFixed(2),
      category: item.category,
      active: true,
      createdAt: now,
      updatedAt: now,
    }));
    const suggestedItems = generateDeterministicSuggestions(text, catalogue, "Plumbing");
    await conn.insert(estimateDraftSuggestions).values({
      businessId: 1,
      estimateId: estimateIds[0],
      source: "notes",
      provider: "deterministic",
      suggestedItems,
      status: "pending",
    });
  }

  // --- 9. Notifications + notification preferences. ---
  const todayJob = requestIds[6]; // "Install new water heater", scheduled today
  const tomorrowJob = requestIds[7]; // "Install ceiling fan", scheduled tomorrow
  const paidTodayInvoice = invoiceIds[0];
  const completedRequest = requestIds[0];
  const cancelledRequest = requestIds[13];
  await conn.insert(notifications).values([
    { businessId: 1, recipientType: "technician", recipientId: technicianIds[0], type: "job_assignment", title: "New Job Assignment", message: "You have been assigned to: Install new water heater for Tom Becker", relatedEntityType: "serviceRequest", relatedEntityId: todayJob },
    { businessId: 1, recipientType: "technician", recipientId: technicianIds[3], type: "job_assignment", title: "New Job Assignment", message: "You have been assigned to: Install ceiling fan in living room for Latoya Brown", relatedEntityType: "serviceRequest", relatedEntityId: tomorrowJob },
    { businessId: 1, recipientType: "client", recipientId: clientIds[7], type: "appointment_reminder", title: "Upcoming Appointment", message: "Reminder: Install ceiling fan in living room is scheduled for tomorrow at 10:00", relatedEntityType: "serviceRequest", relatedEntityId: tomorrowJob },
    { businessId: 1, recipientType: "client", recipientId: clientIds[0], type: "payment_confirmation", title: "Payment Received", message: "Thank you! Your payment for invoice INV-DEMO-0001 has been received.", relatedEntityType: "invoice", relatedEntityId: paidTodayInvoice },
    { businessId: 1, recipientType: "admin", recipientId: ownerUserId, type: "payment_confirmation", title: "Payment Received", message: "Payment received from Marcus Johnson for invoice INV-DEMO-0001", relatedEntityType: "invoice", relatedEntityId: paidTodayInvoice },
    { businessId: 1, recipientType: "client", recipientId: clientIds[3], type: "status_update", title: "Service Update", message: "Your service request has been completed: Repaint master bedroom", relatedEntityType: "serviceRequest", relatedEntityId: completedRequest },
    { businessId: 1, recipientType: "client", recipientId: clientIds[4], type: "status_update", title: "Service Update", message: "Your service request has been cancelled: Assemble backyard shed kit", relatedEntityType: "serviceRequest", relatedEntityId: cancelledRequest },
    { businessId: 1, recipientType: "admin", recipientId: ownerUserId, type: "general", title: "Welcome to HandyPro Demo Co.", message: "Demo data seeded. Owner login: owner@demo.handyman.", relatedEntityType: null, relatedEntityId: null },
  ]);
  await conn.insert(notificationPreferences).values([
    { businessId: 1, recipientType: "admin", recipientId: ownerUserId, jobAssignments: true, appointmentReminders: true, paymentConfirmations: true, statusUpdates: true, reminderHoursBefore: 24 },
    ...technicianIds.map((techId, i) => ({
      businessId: 1,
      recipientType: "technician" as const,
      recipientId: techId,
      jobAssignments: true,
      appointmentReminders: true,
      paymentConfirmations: false,
      statusUpdates: true,
      reminderHoursBefore: i === 1 ? 48 : 24,
    })),
    ...data.portalClientIndexes.map((clientIndex) => ({
      businessId: 1,
      recipientType: "client" as const,
      recipientId: clientIds[clientIndex],
      jobAssignments: false,
      appointmentReminders: true,
      paymentConfirmations: true,
      statusUpdates: true,
      reminderHoursBefore: 24,
    })),
  ]);

  // --- 9c. Phase 9: automation rules + draft campaign (b1), feature
  // flags all enabled for both businesses (a missing row also means
  // enabled — the rows make the default explicit and visible).
  for (const rule of data.automationRules) {
    await conn.insert(automationRules).values({
      businessId: 1,
      type: rule.type,
      enabled: rule.enabled,
      config: rule.config,
    });
  }
  for (const campaign of data.campaigns) {
    await conn.insert(campaigns).values({
      businessId: 1,
      name: campaign.name,
      tagId: null,
      subject: campaign.subject,
      body: campaign.body,
      status: campaign.status,
    });
  }
  for (const businessId of [1, 2]) {
    for (const feature of FEATURE_FLAG_NAMES) {
      await conn.insert(businessFeatureFlags).values({ businessId, feature, enabled: true });
    }
  }

  // --- 9d. Phase 10A: bid board — profiles + sources for both
  // businesses, 4 opportunities for business 1. Every seeded
  // opportunity is screened with the REAL screenOpportunity function
  // against the business-1 profile (statuses are computed, never
  // hand-written), except the pipeline opp, which is screened in and
  // then moved to 'bid' (forceStatus) to show the pipeline. The
  // SAM.gov source is seeded enabled with apiKeyConfigured=false —
  // honest: no SAM_API_KEY exists in server env.
  await conn.insert(businessBidProfile).values({ businessId: 1, ...data.bidProfile });
  await conn.insert(businessBidProfile).values({ businessId: business2Id, ...BUSINESS_2.bidProfile });
  const bidSourceIds: number[] = [];
  for (const businessId of [1, business2Id]) {
    for (const source of data.bidSources) {
      const result = await conn.insert(bidSources).values({
        businessId,
        name: source.name,
        kind: source.kind,
        baseUrl: source.baseUrl ?? null,
        apiKeyConfigured: source.kind === "manual",
        enabled: true,
      });
      if (businessId === 1) bidSourceIds.push(result[0].insertId);
    }
  }
  const bidOppIds: number[] = [];
  for (const opp of data.bidOpportunities) {
    const verdict = screenOpportunity(data.bidProfile, {
      state: opp.state,
      title: opp.title,
      description: opp.description,
      bondingRequired: opp.bondingRequired,
      estimatedValue: opp.estimatedValue ?? null,
      licenseRequired: opp.licenseRequired ?? null,
    });
    const oppResult = await conn.insert(bidOpportunities).values({
      businessId: 1,
      sourceId: bidSourceIds[opp.sourceIndex],
      title: opp.title,
      agency: opp.agency,
      location: opp.location,
      state: opp.state,
      serviceArea: opp.serviceArea ?? [],
      description: opp.description,
      naicsCode: opp.naicsCode ?? null,
      setAside: opp.setAside ?? null,
      primeOrSub: opp.primeOrSub,
      gcName: opp.gcName ?? null,
      bidDueAt: atDay(now, opp.dueDayOffset, 17, 0),
      postedAt: atDay(now, opp.postedDayOffset, 9, 0),
      estimatedValue: opp.estimatedValue ?? null,
      bondingRequired: opp.bondingRequired,
      licenseRequired: opp.licenseRequired ?? null,
      url: opp.url ?? null,
      status: opp.forceStatus ?? (verdict.verdict === "in" ? "screened_in" : "screened_out"),
      screeningNotes: verdict.reasons.length > 0 ? verdict.reasons.join("; ") : null,
    });
    bidOppIds.push(oppResult[0].insertId);
  }

  // --- 9e. Phase 10B: bidding — company docs, solicitation document,
  // takeoffs, checklist, bid form, outreach draft, packet — all on the
  // business-1 'bid' opportunity (Wayne County, opp 4). The bid form,
  // outreach draft and packet are built with the REAL fill / draft /
  // assemble functions (same pattern as 10A screening in the runner).
  // The solicitation text file is written to disk under
  // uploads/1/bid-docs/ AND pre-filled as the row's extractedText (a
  // .txt passthrough — exactly what extractText would produce).
  const wayneOppId = bidOppIds[3];
  const wayneDueAt = atDay(now, 15, 17, 0);
  for (const doc of data.bidCompanyDocs) {
    await conn.insert(companyDocuments).values({
      businessId: 1,
      kind: doc.kind,
      title: doc.title,
      fileName: null,
      storageKey: null,
      expiresAt: doc.expiresDayOffset != null ? atDay(now, doc.expiresDayOffset, 9, 0) : null,
      metadata: doc.metadata ?? null,
    });
  }
  const solicitationText = buildSampleSolicitationText(wayneDueAt);
  const solicitationFileName = "wayne-county-solicitation.txt";
  await mkdir(getBidDocsDir(1), { recursive: true });
  await writeFile(path.join(getBidDocsDir(1), solicitationFileName), solicitationText, "utf8");
  const bidDocResult = await conn.insert(bidDocuments).values({
    businessId: 1,
    opportunityId: wayneOppId,
    kind: "solicitation",
    fileName: solicitationFileName,
    mimeType: "text/plain",
    storageKey: solicitationFileName,
    sizeBytes: Buffer.byteLength(solicitationText, "utf8"),
    extractedText: solicitationText,
    pageCount: 1,
    uploadedByUserId: ownerUserId,
  });
  const bidDocId = bidDocResult[0].insertId;
  for (const takeoff of data.bidTakeoffs) {
    const linkedPrice =
      takeoff.priceBookKey != null ? priceBookIdByKey.get(takeoff.priceBookKey) : undefined;
    const unitPrice =
      linkedPrice != null
        ? Number(data.priceBookItems.find((p) => p.key === takeoff.priceBookKey)?.unitPrice ?? 0)
        : takeoff.unitPrice ?? null;
    const lineTotal =
      unitPrice != null ? (takeoff.quantity * unitPrice).toFixed(2) : null;
    await conn.insert(bidTakeoffs).values({
      businessId: 1,
      opportunityId: wayneOppId,
      documentId: bidDocId,
      label: takeoff.label,
      quantity: takeoff.quantity.toFixed(2),
      unit: takeoff.unit,
      priceBookItemId: linkedPrice ?? null,
      unitPrice: unitPrice != null ? unitPrice.toFixed(2) : null,
      lineTotal,
      notes: takeoff.notes ?? null,
    });
  }
  for (const item of data.bidChecklistItems) {
    await conn.insert(bidChecklistItems).values({
      businessId: 1,
      opportunityId: wayneOppId,
      category: item.category,
      title: item.title,
      detail: item.detail,
      dueAt: null,
      status: item.status,
      sourceDocumentId: bidDocId,
    });
  }
  // Draft bid form, filled from the real profile (bid amount comes
  // from the priced takeoff total: $555.00).
  await fillFormFromProfile(1, wayneOppId, "bid_form");
  // Draft sub outreach to the GC (template built from the opp +
  // takeoff quantities; status stays 'draft' — nothing is sent).
  await draftOutreach(
    1,
    wayneOppId,
    "sub",
    "Great Lakes Builders",
    "estimating@greatlakesbuilders.example",
    ownerUserId,
  );
  // Draft packet — honestly incomplete (no license doc, no bond
  // letter, forms not ready, checklist items pending/blocked).
  await assemblePacket(1, wayneOppId);

  // --- 9f. Phase 10C: receptionist settings, calls, outbound follow-ups.
  // The two completed calls are closed through the REAL completeCall
  // (same pattern as 10B): it bumps the caller profiles, logs the
  // emergency call on Marcus's client record, and creates the phone
  // lead for the unknown number. Seeded calls are scenario rows with
  // staff-entered summaries — transcript stays empty (no real call
  // took place, so no transcript is fabricated).
  const receptionistSettingsData = data.receptionistSettings;
  await conn.insert(receptionistSettings).values({
    businessId: 1,
    greetingName: receptionistSettingsData.greetingName,
    voicePersona: receptionistSettingsData.voicePersona,
    voiceNumber: receptionistSettingsData.voiceNumber,
    businessHoursJson: receptionistSettingsData.businessHours,
    afterHoursMessage: receptionistSettingsData.afterHoursMessage,
    emergencyKeywords: receptionistSettingsData.emergencyKeywords,
    enabled: receptionistSettingsData.enabled,
    requireApprovalForAutomatedFollowUps: receptionistSettingsData.requireApprovalForAutomatedFollowUps,
  });
  for (const call of data.receptionistCalls) {
    const callResult = await conn.insert(phoneCalls).values({
      businessId: 1,
      callerNumber: normalizePhone(call.callerNumber) ?? call.callerNumber,
      callerName: null,
      direction: "inbound",
      classification: call.classification,
      clientId: call.clientIndex == null ? null : clientIds[call.clientIndex],
      leadId: null,
      providerCallSid: null,
      startedAt: atDay(now, call.dayOffset, call.hourUTC, call.minuteUTC),
      durationSeconds: null,
      transcript: null,
      summary: null,
      urgent: call.classification === "emergency",
      handledBy: call.handledBy,
      completedAt: null,
      notes: null,
    });
    const callId = callResult[0].insertId;
    for (const detail of call.details) {
      await conn.insert(callDetails).values({
        businessId: 1,
        callId,
        fieldKey: detail.fieldKey,
        fieldValue: detail.fieldValue,
      });
    }
    if (call.handledBy !== "missed") {
      await completeCall(1, callId, {
        durationSeconds: call.durationSeconds,
        summary: call.summary,
        notes: call.notes,
      });
    }
  }
  // Outbound follow-ups: built with the real draftFollowUp, then moved
  // to their seeded status with the real gate functions (approve /
  // decline) or a direct status set for pending_approval. NONE is ever
  // 'sent': no message was ever actually delivered.
  for (const msg of data.outboundMessages) {
    const { message } = await draftFollowUp(
      1,
      msg.kind,
      {
        clientId: msg.target.clientIndex == null ? null : clientIds[msg.target.clientIndex],
        leadId: null,
        estimateId: msg.target.estimateIndex == null ? null : estimateIds[msg.target.estimateIndex],
        invoiceId: null,
        serviceRequestId: msg.target.serviceRequestIndex == null ? null : requestIds[msg.target.serviceRequestIndex],
      },
      msg.channel,
    );
    if (msg.status === "pending_approval") {
      await updateOutboundMessage(1, message.id, { status: "pending_approval" });
    } else if (msg.status === "approved") {
      await approveOutboundMessage(1, message.id, ownerUserId);
    } else if (msg.status === "declined") {
      await declineOutboundMessage(1, message.id);
    }
  }

  // --- 9g. Phase 10D: CRM automation + marketing seed.
  // (a) Two REAL job photos on the completed faucet job (job 1):
  // before/after files written to disk under uploads/1/job-photos/
  // (1x1 PNG placeholders — the files exist and serve, the demo has no
  // real camera photos; the rows reference them by upload key exactly
  // as a live upload would). (b) A social post draft built with the
  // REAL draftSocialPost from that job + its photos. (c) A review
  // response draft built with the REAL draftReviewResponse for the
  // seeded 5-star review. (d) The bid lead for the Wayne County opp
  // built with the REAL ensureBidLead (source "bid", stage "bid").
  // Both drafts stay 'draft' — nothing is ever posted or sent.
  const faucetJobId = requestIds[0];
  const onePxPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64",
  );
  await mkdir(getUploadsDir(1), { recursive: true });
  const seedPhotoKeys = [
    `${faucetJobId}-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png`,
    `${faucetJobId}-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png`,
  ];
  const seedPhotoStages = ["before", "after"] as const;
  const seedPhotoCaptions = [
    "Faucet base leaking into the cabinet below",
    "New cartridge and supply lines fitted — leak resolved",
  ];
  for (let i = 0; i < seedPhotoKeys.length; i++) {
    await writeFile(path.join(getUploadsDir(1), seedPhotoKeys[i]), onePxPng);
    await conn.insert(jobPhotos).values({
      businessId: 1,
      jobId: faucetJobId,
      storageKey: seedPhotoKeys[i],
      url: `/api/uploads/${seedPhotoKeys[i]}`,
      caption: seedPhotoCaptions[i],
      stage: seedPhotoStages[i],
      uploadedBy: ownerUserId,
    });
  }
  await draftSocialPost(1, faucetJobId, ["facebook", "instagram"]);
  if (seededReviewId !== null) {
    await draftReviewResponse(1, seededReviewId);
  }
  await ensureBidLead(1, wayneOppId);

  // --- 9h. Phase 10E: paperwork + nightly digest seed.
  // (a) One default template per document kind for b1 (the
  // {{placeholders}} are real — generate substitutes them from job
  // data, unknown ones stay verbatim + needsReview). (b) One job
  // document of each kind on the completed faucet job (job 1,
  // Marcus): a draft contract (from EST-DEMO-0006, the job-linked
  // converted estimate), an APPROVED change order (v1, shut-off
  // valve, $45), a draft pay app (from the real ledger:
  // INV-DEMO-0001 paid in full, $174.90 billed / $174.90 paid /
  // $0.00 due), and a draft material order (cartridge + supply
  // lines at the $75 snapshot price). Nothing is sent or signed.
  // (c) One stored nightly digest for today (business timezone).
  const defaultTemplates: { kind: "contract" | "change_order" | "pay_app" | "material_order"; name: string; bodyTemplate: string }[] = [
    {
      kind: "contract",
      name: "Standard service contract",
      bodyTemplate:
        "This agreement is between {{businessName}} and {{clientName}} for the work at {{jobAddress}} ({{jobTitle}}). Total contract value: {{total}}.",
    },
    {
      kind: "change_order",
      name: "Standard change order",
      bodyTemplate: "Change order for {{jobTitle}} at {{jobAddress}} for {{clientName}}.",
    },
    {
      kind: "pay_app",
      name: "Standard payment application",
      bodyTemplate: "Payment application for {{jobTitle}} — {{clientName}}.",
    },
    {
      kind: "material_order",
      name: "Standard material order",
      bodyTemplate: "Material order for {{jobTitle}} at {{jobAddress}}.",
    },
  ];
  for (const template of defaultTemplates) {
    await conn.insert(documentTemplates).values({
      businessId: 1,
      kind: template.kind,
      name: template.name,
      bodyTemplate: template.bodyTemplate,
      isDefault: true,
    });
  }
  await generateJobDocument(1, { jobId: faucetJobId, kind: "contract" }, ownerUserId);
  const seedChangeOrder = await generateJobDocument(
    1,
    {
      jobId: faucetJobId,
      kind: "change_order",
      changes: [{ description: "Add shut-off valve replacement", quantity: 1, unitPrice: 45 }],
      reason: "Shut-off valve seized during cartridge replacement",
    },
    ownerUserId,
  );
  if (seedChangeOrder) await approveJobDocument(1, seedChangeOrder.id, ownerUserId);
  await generateJobDocument(1, { jobId: faucetJobId, kind: "pay_app" }, ownerUserId);
  await generateJobDocument(
    1,
    {
      jobId: faucetJobId,
      kind: "material_order",
      lines: [{ description: "Faucet cartridge + supply lines", quantity: 1, unitPrice: 75 }],
    },
    ownerUserId,
  );
  await generateNightlyDigest(1, todayKeyInZone("America/New_York"), { generatedByUserId: ownerUserId });

  // --- 10. Client rollups: totalJobs / totalSpent (paid invoices only). ---
  for (let i = 0; i < clientIds.length; i++) {
    const jobCount = data.requests.filter((r) => r.clientIndex === i).length;
    const spent = data.invoices
      .filter((inv) => inv.clientIndex === i && inv.status === "paid")
      .reduce((sum, inv) => sum + Number(invoiceTotals(inv.items, TAX_RATE_PCT).total), 0);
    await conn
      .update(clients)
      .set({ totalJobs: jobCount, totalSpent: spent.toFixed(2) })
      .where(eq(clients.id, clientIds[i]));
  }


  // --- 10b. Phase 8 business 2: Harbor City Handyman (businessId 2).
  // Small by design: 1 owner + 1 tech, 3 clients, 3 jobs, 2 invoices,
  // 1 estimate, 1 portal account. Mirrors the business-1 inserts above.
  await conn.insert(businessSettings).values({
    businessId: business2Id,
    businessName: BUSINESS_2.businessSettings.businessName,
    phone: BUSINESS_2.businessSettings.phone,
    email: BUSINESS_2.businessSettings.email,
    address: BUSINESS_2.businessSettings.address,
    taxRate: BUSINESS_2.businessSettings.taxRate,
    currency: BUSINESS_2.businessSettings.currency,
    timezone: BUSINESS_2.businessSettings.timezone,
    workingHoursStart: BUSINESS_2.businessSettings.workingHoursStart,
    workingHoursEnd: BUSINESS_2.businessSettings.workingHoursEnd,
    defaultLabourRate: BUSINESS_2.businessSettings.defaultLabourRate,
  });
  const b2CategoryIds: number[] = [];
  for (const category of BUSINESS_2.categories) {
    const result = await conn.insert(serviceCategories).values({ ...category, businessId: business2Id, isActive: true });
    b2CategoryIds.push(result[0].insertId);
  }
  const b2OwnerResult = await conn.insert(users).values({
    businessId: business2Id,
    openId: BUSINESS_2.owner.openId,
    name: BUSINESS_2.owner.name,
    email: BUSINESS_2.owner.email,
    role: BUSINESS_2.owner.role,
    loginMethod: "password",
    passwordHash: staffPasswordHash,
  });
  const b2OwnerUserId = b2OwnerResult[0].insertId;
  // Phase 10B — business 2 gets one metadata-only company doc.
  for (const doc of BUSINESS_2.bidCompanyDocs) {
    await conn.insert(companyDocuments).values({
      businessId: business2Id,
      kind: doc.kind,
      title: doc.title,
      fileName: null,
      storageKey: null,
      expiresAt: doc.expiresDayOffset != null ? atDay(now, doc.expiresDayOffset, 9, 0) : null,
      metadata: doc.metadata ?? null,
    });
  }
  // Phase 10C — business 2 gets a receptionist settings row only
  // (enabled, defaults). No calls, no outbound messages.
  await conn.insert(receptionistSettings).values({
    businessId: business2Id,
    greetingName: "Harbor City Handyman",
    voicePersona: null,
    voiceNumber: null,
    businessHoursJson: null,
    afterHoursMessage: null,
    emergencyKeywords: [...DEFAULT_EMERGENCY_KEYWORDS],
    enabled: true,
    requireApprovalForAutomatedFollowUps: true,
  });
  const b2TechUserResult = await conn.insert(users).values({
    businessId: business2Id,
    openId: BUSINESS_2.technicianUser.openId,
    name: BUSINESS_2.technicianUser.name,
    email: BUSINESS_2.technicianUser.email,
    role: BUSINESS_2.technicianUser.role,
    loginMethod: "password",
    passwordHash: staffPasswordHash,
  });
  const b2TechUserId = b2TechUserResult[0].insertId;
  const b2TechResult = await conn.insert(technicians).values({
    businessId: business2Id,
    userId: b2TechUserId,
    name: BUSINESS_2.technician.name,
    email: BUSINESS_2.technician.email,
    phone: BUSINESS_2.technician.phone,
    skills: BUSINESS_2.technician.skills,
    certifications: BUSINESS_2.technician.certifications,
    status: BUSINESS_2.technician.status,
    hourlyRate: BUSINESS_2.technician.hourlyRate,
    rating: BUSINESS_2.technician.rating,
  });
  const b2TechnicianId = b2TechResult[0].insertId;
  const b2ClientIds: number[] = [];
  for (const client of BUSINESS_2.clients) {
    const result = await conn.insert(clients).values({ ...client, businessId: business2Id });
    b2ClientIds.push(result[0].insertId);
  }
  for (const clientIndex of BUSINESS_2.portalClientIndexes) {
    await conn.insert(portalAccounts).values({
      businessId: business2Id,
      clientId: b2ClientIds[clientIndex],
      email: BUSINESS_2.clients[clientIndex].email,
      passwordHash: portalPasswordHash,
    });
  }
  const b2RequestIds: number[] = [];
  for (const req of BUSINESS_2.requests) {
    const scheduledDate = req.dayOffset === null ? null : atDay(now, req.dayOffset, 14, 0);
    const result = await conn.insert(serviceRequests).values({
      businessId: business2Id,
      clientId: b2ClientIds[req.clientIndex],
      categoryId: b2CategoryIds[req.categoryIndex],
      title: req.title,
      description: req.description,
      status: req.status,
      priority: req.priority,
      technicianId: req.technicianIndex === null ? null : b2TechnicianId,
      scheduledDate,
      scheduledStartTime: req.startTime,
      scheduledEndTime: req.endTime,
      actualStartTime:
        req.status === "completed" ? atDay(now, req.dayOffset ?? 0, 14, 0) : null,
      actualEndTime: req.status === "completed" ? atDay(now, req.dayOffset ?? 0, 17, 0) : null,
      estimatedCost: req.estimatedCost,
      actualCost: req.actualCost,
      address: BUSINESS_2.clients[req.clientIndex].address,
      notes: req.notes,
      completionNotes: req.completionNotes,
    });
    b2RequestIds.push(result[0].insertId);
  }
  const b2InvoiceIds: number[] = [];
  for (let i = 0; i < BUSINESS_2.invoices.length; i++) {
    const inv = BUSINESS_2.invoices[i];
    const totals = invoiceTotals([...inv.items], TAX_RATE_PCT);
    const paidAt = inv.paidDayOffset === null ? null : atDay(now, inv.paidDayOffset, inv.paidHourUTC, 30);
    const result = await conn.insert(invoices).values({
      businessId: business2Id,
      invoiceNumber: inv.invoiceNumber,
      clientId: b2ClientIds[inv.clientIndex],
      serviceRequestId: inv.requestIndex === null ? null : b2RequestIds[inv.requestIndex],
      items: [...inv.items],
      subtotal: totals.subtotal,
      taxRate: TAX_RATE_PCT.toFixed(2),
      taxAmount: totals.taxAmount,
      total: totals.total,
      status: inv.status,
      amountPaid: inv.status === "paid" ? totals.total : "0.00",
      dueDate: atDay(now, inv.dueDayOffset, 17, 0),
      paidAt,
      notes: inv.notes,
    });
    b2InvoiceIds.push(result[0].insertId);
    if (inv.status === "paid") {
      await conn.insert(payments).values({
        businessId: business2Id,
        invoiceId: result[0].insertId,
        clientId: b2ClientIds[inv.clientIndex],
        amount: totals.total,
        method: BUSINESS_2.paymentMethods[0],
        transactionId: `DEMO-TXN-HC-${String(i + 1).padStart(4, "0")}`,
        status: "completed",
        source: "manual",
        notes: "Demo payment.",
        recordedBy: b2OwnerUserId,
        recordedAt: atDay(now, inv.paidDayOffset ?? 0, inv.paidHourUTC, 30),
        processedAt: atDay(now, inv.paidDayOffset ?? 0, inv.paidHourUTC, 30),
      });
    }
  }
  {
    const est = BUSINESS_2.estimate;
    const totals = computeEstimateTotals([...est.items], {
      discountAmount: est.discountAmount,
      taxRatePct: est.taxRatePct,
      depositAmount: est.depositAmount,
    });
    await conn.insert(estimates).values({
      businessId: business2Id,
      estimateNumber: est.estimateNumber,
      clientId: b2ClientIds[est.clientIndex],
      categoryId: b2CategoryIds[est.categoryIndex],
      title: est.title,
      propertyAddress: est.propertyAddress ?? BUSINESS_2.clients[est.clientIndex].address,
      propertyType: est.propertyType,
      poNumber: est.poNumber,
      billingContact: est.billingContact,
      lineItems: [...est.items],
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      taxRate: est.taxRatePct.toFixed(2),
      taxAmount: totals.taxAmount,
      depositAmount: totals.depositAmount,
      total: totals.total,
      status: est.status,
      expiryDate: atDay(now, est.expiryDayOffset, 17, 0),
      terms: est.terms,
      internalNotes: est.internalNotes,
      customerNotes: est.customerNotes,
      sentAt: est.sentDayOffset === null ? null : atDay(now, est.sentDayOffset, 14, 0),
      viewedAt: est.viewedDayOffset === null ? null : atDay(now, est.viewedDayOffset, 15, 0),
      respondedAt: est.respondedDayOffset === null ? null : atDay(now, est.respondedDayOffset, 16, 0),
      convertedServiceRequestId: est.convertedRequestIndex === null ? null : b2RequestIds[est.convertedRequestIndex],
      deliveryStatus: est.sentDayOffset === null ? null : "queued",
      deliveryNote: est.sentDayOffset === null ? null : "queued — email provider pending Phase 2/7",
    });
  }
  await conn.insert(counters).values({ businessId: business2Id, name: "estimate", value: 1 });
  await conn.insert(counters).values({ businessId: business2Id, name: "invoice", value: 0 });
  await conn.insert(notifications).values([
    { businessId: business2Id, recipientType: "admin", recipientId: b2OwnerUserId, type: "general", title: "Welcome to Harbor City Handyman", message: "Demo data seeded. Owner login: owner2@demo.handyman.", relatedEntityType: null, relatedEntityId: null },
  ]);
  await conn.insert(notificationPreferences).values([
    { businessId: business2Id, recipientType: "admin", recipientId: b2OwnerUserId, jobAssignments: true, appointmentReminders: true, paymentConfirmations: true, statusUpdates: true, reminderHoursBefore: 24 },
  ]);
  for (let i = 0; i < b2ClientIds.length; i++) {
    const jobCount = BUSINESS_2.requests.filter((r) => r.clientIndex === i).length;
    const spent = BUSINESS_2.invoices
      .filter((inv) => inv.clientIndex === i && inv.status === "paid")
      .reduce((sum, inv) => sum + Number(invoiceTotals([...inv.items], TAX_RATE_PCT).total), 0);
    await conn
      .update(clients)
      .set({ totalJobs: jobCount, totalSpent: spent.toFixed(2) })
      .where(eq(clients.id, b2ClientIds[i]));
  }

  // Phase 10E — business 2 gets one draft contract on its deck job
  // (b2RequestIds[2], client 2 — the client of EST-HC-0001, so the
  // contract generates from that estimate's real lines). Minimal by
  // design: no templates, no other documents, no digest.
  await generateJobDocument(2, { jobId: b2RequestIds[2], kind: "contract" }, b2OwnerUserId);

  // --- 10b. Phase 8 — platform admin (DEV-ONLY). No business: businessId
  // null, role platform_admin. The platform console only. Password is a
  // documented demo login — never use outside this local dev database.
  const platformPasswordHash = await hashPassword(PLATFORM_PASSWORD);
  await conn.insert(users).values({
    businessId: null,
    openId: "demo-platform-admin",
    name: "Platform Admin",
    email: PLATFORM_ADMIN_EMAIL,
    role: "platform_admin",
    loginMethod: "password",
    passwordHash: platformPasswordHash,
  });

  // --- 11. Verify + report counts. ---
  const tables: { label: string; table: any; sqlName: string }[] = [
    { label: "businesses", table: businesses, sqlName: "businesses" },
    { label: "invitations", table: invitations, sqlName: "invitations" },
    { label: "auditLog", table: auditLog, sqlName: "auditLog" },
    { label: "businessSettings", table: businessSettings, sqlName: "businessSettings" },
    { label: "serviceCategories", table: serviceCategories, sqlName: "serviceCategories" },
    { label: "users", table: users, sqlName: "users" },
    { label: "technicians", table: technicians, sqlName: "technicians" },
    { label: "clients", table: clients, sqlName: "clients" },
    { label: "portalAccounts", table: portalAccounts, sqlName: "portalAccounts" },
    { label: "serviceRequests", table: serviceRequests, sqlName: "serviceRequests" },
    { label: "jobTimeEntries", table: jobTimeEntries, sqlName: "jobTimeEntries" },
    { label: "jobChecklistItems", table: jobChecklistItems, sqlName: "jobChecklistItems" },
    { label: "jobPhotos", table: jobPhotos, sqlName: "jobPhotos" },
    { label: "jobSignatures", table: jobSignatures, sqlName: "jobSignatures" },
    { label: "scheduleSlots", table: scheduleSlots, sqlName: "scheduleSlots" },
    { label: "invoices", table: invoices, sqlName: "invoices" },
    { label: "payments", table: payments, sqlName: "payments" },
    { label: "recurringServices", table: recurringServices, sqlName: "recurringServices" },
    { label: "recurringServiceInstances", table: recurringServiceInstances, sqlName: "recurringServiceInstances" },
    { label: "estimates", table: estimates, sqlName: "estimates" },
    { label: "estimateTemplates", table: estimateTemplates, sqlName: "estimateTemplates" },
    { label: "counters", table: counters, sqlName: "counters" },
    { label: "clientProperties", table: clientProperties, sqlName: "clientProperties" },
    { label: "clientNotes", table: clientNotes, sqlName: "clientNotes" },
    { label: "leads", table: leads, sqlName: "leads" },
    { label: "clientReviews", table: clientReviews, sqlName: "clientReviews" },
    { label: "clientCommunications", table: clientCommunications, sqlName: "clientCommunications" },
    { label: "priceBookItems", table: priceBookItems, sqlName: "priceBookItems" },
    { label: "jobCostEntries", table: jobCostEntries, sqlName: "jobCostEntries" },
    { label: "notifications", table: notifications, sqlName: "notifications" },
    { label: "notificationPreferences", table: notificationPreferences, sqlName: "notificationPreferences" },
    { label: "pushTokens", table: pushTokens, sqlName: "pushTokens" },
    // Phase 9 — differentiation tables.
    { label: "businessFeatureFlags", table: businessFeatureFlags, sqlName: "businessFeatureFlags" },
    { label: "instantQuoteFlows", table: instantQuoteFlows, sqlName: "instantQuoteFlows" },
    { label: "instantQuotes", table: instantQuotes, sqlName: "instantQuotes" },
    { label: "estimateDraftSuggestions", table: estimateDraftSuggestions, sqlName: "estimateDraftSuggestions" },
    { label: "measurements", table: measurements, sqlName: "measurements" },
    { label: "automationRules", table: automationRules, sqlName: "automationRules" },
    { label: "automationRuns", table: automationRuns, sqlName: "automationRuns" },
    { label: "campaigns", table: campaigns, sqlName: "campaigns" },
    { label: "campaignDeliveries", table: campaignDeliveries, sqlName: "campaignDeliveries" },
    // Phase 10A — bid board tables.
    { label: "businessBidProfile", table: businessBidProfile, sqlName: "businessBidProfile" },
    { label: "bidSources", table: bidSources, sqlName: "bidSources" },
    { label: "bidOpportunities", table: bidOpportunities, sqlName: "bidOpportunities" },
    { label: "bidPullRuns", table: bidPullRuns, sqlName: "bidPullRuns" },
    // Phase 10B — bidding tables.
    { label: "bidDocuments", table: bidDocuments, sqlName: "bidDocuments" },
    { label: "bidTakeoffs", table: bidTakeoffs, sqlName: "bidTakeoffs" },
    { label: "bidChecklistItems", table: bidChecklistItems, sqlName: "bidChecklistItems" },
    { label: "bidForms", table: bidForms, sqlName: "bidForms" },
    { label: "companyDocuments", table: companyDocuments, sqlName: "companyDocuments" },
    { label: "outreachDrafts", table: outreachDrafts, sqlName: "outreachDrafts" },
    { label: "bidPackets", table: bidPackets, sqlName: "bidPackets" },
    // Phase 10C — receptionist + follow-up tables.
    { label: "receptionistSettings", table: receptionistSettings, sqlName: "receptionistSettings" },
    { label: "phoneCalls", table: phoneCalls, sqlName: "phoneCalls" },
    { label: "callDetails", table: callDetails, sqlName: "callDetails" },
    { label: "callerProfiles", table: callerProfiles, sqlName: "callerProfiles" },
    { label: "outboundMessages", table: outboundMessages, sqlName: "outboundMessages" },
    // Phase 10D — CRM automation + marketing tables.
    { label: "socialPosts", table: socialPosts, sqlName: "socialPosts" },
    { label: "reviewResponses", table: reviewResponses, sqlName: "reviewResponses" },
    // Phase 10E — paperwork + nightly digest tables.
    { label: "jobDocuments", table: jobDocuments, sqlName: "jobDocuments" },
    { label: "documentTemplates", table: documentTemplates, sqlName: "documentTemplates" },
    { label: "nightlyDigests", table: nightlyDigests, sqlName: "nightlyDigests" },
  ];
  console.log("[seed] Demo data seeded. Row counts:");
  let mismatch = false;
  for (const { label, table } of tables) {
    const count = await countRows(conn, table);
    const expected = (EXPECTED_COUNTS as Record<string, number>)[label];
    const flag = expected !== undefined && count !== expected ? `  <-- MISMATCH (expected ${expected})` : "";
    if (flag) mismatch = true;
    console.log(`[seed]   ${label}: ${count}${flag}`);
  }
  if (mismatch) {
    console.error("[seed] ERROR: counts do not match EXPECTED_COUNTS — see mismatches above.");
    process.exitCode = 1;
    return;
  }

  console.log("[seed] Scheduler note: recurring service 'Weekly Lawn Care & Yard Cleanup'");
  console.log(`[seed]   has nextServiceDate = start of today (${startOfToday(now).toISOString()}), so the`);
  console.log("[seed]   scheduler will generate a job from it on the server's next tick.");
  console.log("[seed] Demo logins (DEV-ONLY — local dev database only):");
  console.log(`[seed]   Owner:                owner@demo.handyman / ${STAFF_PASSWORD}`);
  console.log(`[seed]   Owner (business 2):   owner2@demo.handyman / ${STAFF_PASSWORD} (Harbor City Handyman)`);
  console.log(`[seed]   Platform admin:       ${PLATFORM_ADMIN_EMAIL} / ${PLATFORM_PASSWORD} (DEV-ONLY, no business)`);
  console.log(`[seed]   Technician (b2):      tech2-1@demo.handyman / ${STAFF_PASSWORD} (Miguel Santos)`);
  console.log(`[seed]   Portal client (b2):   maya.chen@example.com / ${PORTAL_PASSWORD} (Maya Chen)`);
  for (let i = 0; i < data.technicianUsers.length; i++) {
    console.log(`[seed]   Technician ${i + 1}:        ${data.technicianUsers[i].email} / ${STAFF_PASSWORD} (${data.technicians[i].name})`);
  }
  for (const clientIndex of data.portalClientIndexes) {
    console.log(`[seed]   Portal client:        ${data.clients[clientIndex].email} / ${PORTAL_PASSWORD} (${data.clients[clientIndex].name})`);
  }
  console.log(`[seed]   Recurring service ids: ${recurringIds.join(", ")} (weekly lawn care = ${recurringIds[0]})`);
  console.log(`[seed]   Estimate ids: ${estimateIds.join(", ")} (draft/sent/viewed/approved/declined/expired/converted; next number EST-000008)`);
  console.log(`[seed]   Field ops: ${data.timeEntries.length} time entries, ${data.checklistItems.length} checklist items, ${data.signatures.length} signature(s), 2 photos on the completed faucet job (before/after, real files under uploads/1/job-photos/)`);
  console.log(`[seed]   Phase 9: ${data.instantQuoteFlows.length} instant-quote flows, ${data.instantQuotes.length} pending instant quotes, 1 deterministic suggestion on EST-DEMO-0001, ${data.measurements.length} measurement, ${data.automationRules.length} automation rules (all enabled), ${data.campaigns.length} draft campaign, feature flags all enabled for both businesses`);
  console.log(`[seed]   Phase 10A: ${data.bidOpportunities.length} bid opportunities (2 screened_in, 1 screened_out, 1 bid), bid profiles + SAM.gov/manual sources for both businesses, 0 pull runs (pulls happen live)`);
  console.log(`[seed]   Phase 10B: 1 solicitation document + 3 takeoffs + 3 checklist items + 1 draft bid form + 1 outreach draft + 1 draft packet on the Wayne County opp, 4 company docs (b1) + 1 (b2, metadata only)`);
  console.log(`[seed]   Phase 10C: receptionist settings for both businesses (approval gate on), 3 calls (1 emergency Marcus / 1 new-lead phone lead / 1 missed), 5 call details, 2 caller profiles, 4 outbound messages (draft / pending_approval / approved / declined — none sent)`);
  console.log(`[seed]   Phase 10D: 1 bid lead (Wayne County opp, source bid, stage bid), 2 job photos on the faucet job, 1 social post draft (facebook + instagram, from the real photos), 1 review-response draft (5-star thank-you) — both drafts, nothing posted or sent`);
  console.log(`[seed]   Phase 10E: 4 default document templates (b1), 5 job documents (b1: draft contract / approved change order v1 / draft pay app / draft material order on the faucet job; b2: 1 draft contract on its deck job), 1 stored nightly digest for today (b1) — nothing sent or signed`);
}

// Run only when invoked directly (`pnpm seed` / `tsx scripts/seed-demo.ts`),
// never when imported by a test. Explicit process.exit is required: the
// drizzle/mysql2 pool from getDb() keeps the event loop alive otherwise.
const invokedAsScript = Boolean(process.argv[1]) && /seed-demo\.(ts|js)$/.test(process.argv[1]);
if (invokedAsScript) {
  main()
    .then(() => process.exit(process.exitCode ?? 0))
    .catch((error) => {
      console.error("[seed] FATAL:", error);
      process.exit(1);
    });
}
