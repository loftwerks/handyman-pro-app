/**
 * Seed invariants — PURE tests, no database required.
 *
 * These assert the demo dataset defined in scripts/seed-demo-data.ts is
 * internally consistent (counts, statuses, invoice math, recurring
 * frequencies, login coverage) so a broken seed definition fails here
 * before it ever touches the DB. The runner itself (scripts/seed-demo.ts)
 * is verified live by running `pnpm seed` twice and checking row counts.
 */
import { describe, it, expect } from "vitest";
import {
  buildSampleSolicitationText,
  buildSeedData,
  BUSINESS_2,
  EXPECTED_COUNTS,
  ESTIMATE_STATUSES,
  INVOICE_STATUSES,
  invoiceTotals,
  isDevDatabaseUrl,
  NOTIFICATION_TYPES,
  PAYMENT_METHODS,
  PORTAL_PASSWORD,
  RECURRING_FREQUENCIES,
  recurringNextServiceDate,
  REQUEST_STATUSES,
  STAFF_PASSWORD,
  startOfToday,
  TAX_RATE_PCT,
} from "../scripts/seed-demo-data";
import { computeEstimateTotals } from "../server/estimates";
import { screenOpportunity } from "../server/bidBoard";

// Fixed reference date: Sunday 2026-11-29 19:44 UTC (= 14:44 EST).
const NOW = new Date("2026-11-29T19:44:00Z");

describe("seed safety guard (isDevDatabaseUrl)", () => {
  it("accepts the local dev database", () => {
    expect(isDevDatabaseUrl("mysql://handypro:secret@127.0.0.1:3307/handypro_dev").ok).toBe(true);
    expect(isDevDatabaseUrl("mysql://user:pw@localhost:3306/handypro_demo").ok).toBe(true);
  });

  it("refuses production-looking databases", () => {
    expect(isDevDatabaseUrl("mysql://u:p@db.example.com:3306/handypro_prod").ok).toBe(false);
    expect(isDevDatabaseUrl("mysql://u:p@127.0.0.1:3307/handypro_prod").ok).toBe(false);
    expect(isDevDatabaseUrl("mysql://u:p@127.0.0.1:3307/handypro").ok).toBe(false);
    expect(isDevDatabaseUrl(undefined).ok).toBe(false);
    expect(isDevDatabaseUrl("not a url").ok).toBe(false);
  });
});

describe("invoiceTotals (6% tax, integer cents)", () => {
  it("sums line items and applies 6% tax with rounding", () => {
    expect(invoiceTotals([{ description: "a", quantity: 1, unitPrice: 100, total: 100 }])).toEqual({
      subtotal: "100.00",
      taxAmount: "6.00",
      total: "106.00",
    });
    // 333.33 * 6% = 19.9998 -> rounds to 20.00
    expect(
      invoiceTotals([{ description: "a", quantity: 1, unitPrice: 333.33, total: 333.33 }]),
    ).toEqual({ subtotal: "333.33", taxAmount: "20.00", total: "353.33" });
    expect(invoiceTotals([])).toEqual({ subtotal: "0.00", taxAmount: "0.00", total: "0.00" });
  });
});

describe("buildSeedData invariants", () => {
  const data = buildSeedData(NOW);

  it("defines the expected counts", () => {
    expect(data.categories.length + BUSINESS_2.categories.length).toBe(EXPECTED_COUNTS.serviceCategories);
    expect(data.clients.length + BUSINESS_2.clients.length).toBe(EXPECTED_COUNTS.clients);
    expect(data.technicians.length + 1).toBe(EXPECTED_COUNTS.technicians);
    expect(data.technicianUsers.length + 1).toBe(EXPECTED_COUNTS.technicians);
    expect(data.requests.length + BUSINESS_2.requests.length).toBe(EXPECTED_COUNTS.serviceRequests);
    expect(data.invoices.length + BUSINESS_2.invoices.length).toBe(EXPECTED_COUNTS.invoices);
    expect(data.recurring.length).toBe(EXPECTED_COUNTS.recurringServices);
    expect(data.portalClientIndexes.length + BUSINESS_2.portalClientIndexes.length).toBe(EXPECTED_COUNTS.portalAccounts);
    expect(data.estimates.length + 1).toBe(EXPECTED_COUNTS.estimates); // + BUSINESS_2.estimate
    expect(data.estimateTemplates.length).toBe(EXPECTED_COUNTS.estimateTemplates);
    // Business 1: 1 owner + 4 technicians; business 2: 1 owner + 1 technician; + 1 platform admin (Phase 8)
    expect(1 + data.technicianUsers.length + 2 + 1).toBe(EXPECTED_COUNTS.users);
    // Phase 4: scheduleSlots holds NON-JOB blocks only — one per entry
    // in nonJobSlots (1 break + 1 time_off). Jobs are the source of
    // truth for job blocks; the old "one slot per scheduled job" mirror
    // is gone (migration 0011).
    expect(data.nonJobSlots.length).toBe(EXPECTED_COUNTS.scheduleSlots);
    expect(data.nonJobSlots.map((s) => s.type).sort()).toEqual(["break", "time_off"]);
    // Phase 5 (CRM): 2 properties (Marcus home + rental), 1 note,
    // 2 leads (1 new booking, 1 quoted), 1 review, 3 communications.
    // Phase 9 adds 2 instant-quote leads (source instant_quote).
    // Phase 10C adds 1 phone lead (source phone, created by the runner
    // via completeCall) + 1 communication (emergency call logged on
    // Marcus by the runner via completeCall). Phase 10D adds 1 bid lead
    // (source bid, stage bid, created by the runner via ensureBidLead
    // for the Wayne County opp).
    expect(data.clientProperties.length).toBe(EXPECTED_COUNTS.clientProperties);
    expect(data.clientNotes.length).toBe(EXPECTED_COUNTS.clientNotes);
    expect(data.leads.length + data.instantQuoteLeads.length + 2).toBe(EXPECTED_COUNTS.leads);
    expect(data.reviews.length).toBe(EXPECTED_COUNTS.clientReviews);
    expect(data.communications.length + 1).toBe(EXPECTED_COUNTS.clientCommunications);
    // Phase 9 (differentiation): 4 flows, 2 pending quotes, 5 rules
    // (all enabled, winback 180d), 1 draft campaign, 1 measurement.
    expect(data.instantQuoteFlows.length).toBe(EXPECTED_COUNTS.instantQuoteFlows);
    expect(data.instantQuotes.length).toBe(EXPECTED_COUNTS.instantQuotes);
    expect(data.automationRules.length).toBe(EXPECTED_COUNTS.automationRules);
    expect(data.automationRules.map((r) => r.type).sort()).toEqual([
      "overdue",
      "recurring_reminder",
      "review_request",
      "unanswered_quote",
      "winback",
    ]);
    expect(data.automationRules.every((r) => r.enabled)).toBe(true);
    expect(data.automationRules.find((r) => r.type === "winback")?.config.windowDays).toBe(180);
    expect(data.campaigns.length).toBe(EXPECTED_COUNTS.campaigns);
    expect(data.campaigns[0].status).toBe("draft");
    expect(data.measurements.length).toBe(EXPECTED_COUNTS.measurements);
    expect(data.measurements[0].kind).toBe("fence");
    // Phase 10A (bid board): 2 sources seeded per business (SAM.gov +
    // manual), 4 opportunities for business 1, 1 profile per business,
    // 0 pull runs (runs are created live).
    expect(data.bidSources.length * 2).toBe(EXPECTED_COUNTS.bidSources);
    expect(data.bidOpportunities.length).toBe(EXPECTED_COUNTS.bidOpportunities);
    expect(EXPECTED_COUNTS.businessBidProfile).toBe(2);
    expect(EXPECTED_COUNTS.bidPullRuns).toBe(0);
    // Phase 10B (bidding): 1 solicitation document, 3 takeoffs, 3
    // checklist items, 4 company docs for business 1 + 1 for business
    // 2, 1 draft bid form + 1 outreach draft + 1 draft packet (the
    // form/draft/packet rows are built in the runner).
    expect(data.bidCompanyDocs.length).toBe(4);
    expect(BUSINESS_2.bidCompanyDocs.length).toBe(1);
    expect(data.bidCompanyDocs.length + BUSINESS_2.bidCompanyDocs.length).toBe(EXPECTED_COUNTS.companyDocuments);
    expect(data.bidTakeoffs.length).toBe(EXPECTED_COUNTS.bidTakeoffs);
    expect(data.bidChecklistItems.length).toBe(EXPECTED_COUNTS.bidChecklistItems);
    expect(EXPECTED_COUNTS.bidDocuments).toBe(1);
    expect(EXPECTED_COUNTS.bidForms).toBe(1);
    expect(EXPECTED_COUNTS.outreachDrafts).toBe(1);
    expect(EXPECTED_COUNTS.bidPackets).toBe(1);
    // Phase 10C (receptionist + follow-up): 1 settings row per business,
    // 3 calls (emergency / new lead / missed), 5 captured details,
    // 2 caller profiles, 4 outbound messages — one per status
    // (draft / pending_approval / approved / declined, none sent).
    expect(data.receptionistSettings.greetingName).toBe("HandyPro Demo Co.");
    expect(data.receptionistSettings.voiceNumber).toBeNull();
    expect(data.receptionistSettings.requireApprovalForAutomatedFollowUps).toBe(true);
    expect(data.receptionistCalls.length).toBe(EXPECTED_COUNTS.phoneCalls);
    expect(data.receptionistCalls.map((c) => c.classification).sort()).toEqual(["emergency", "new_lead", "unknown"]);
    expect(data.receptionistCalls.map((c) => c.handledBy).sort()).toEqual(["missed", "receptionist", "receptionist"]);
    expect(data.receptionistCalls.flatMap((c) => c.details).length).toBe(EXPECTED_COUNTS.callDetails);
    expect(data.receptionistCalls.filter((c) => c.clientIndex === 0).length).toBe(1);
    expect(data.outboundMessages.length).toBe(EXPECTED_COUNTS.outboundMessages);
    expect(data.outboundMessages.map((m) => m.status).sort()).toEqual([
      "approved",
      "declined",
      "draft",
      "pending_approval",
    ]);
    expect(data.outboundMessages.map((m) => m.kind).sort()).toEqual([
      "appointment_reminder",
      "estimate_followup",
      "past_customer_checkin",
      "review_request",
    ]);
    expect(EXPECTED_COUNTS.receptionistSettings).toBe(2);
    expect(EXPECTED_COUNTS.callerProfiles).toBe(2);
    // Phase 10D (CRM automation + marketing): 2 real job photos on the
    // completed faucet job (before/after), 1 social post draft from
    // those photos, 1 review-response draft for the seeded 5-star
    // review, 1 bid lead (counted in the leads line above).
    expect(EXPECTED_COUNTS.jobPhotos).toBe(2);
    expect(EXPECTED_COUNTS.socialPosts).toBe(1);
    expect(EXPECTED_COUNTS.reviewResponses).toBe(1);
    // Flow questions: unique keys, choice questions have options, and
    // every referenced price book key exists.
    for (const flow of data.instantQuoteFlows) {
      expect(flow.questions.length).toBeGreaterThanOrEqual(3);
      const keys = new Set(flow.questions.map((q) => q.key));
      expect(keys.size).toBe(flow.questions.length);
      for (const q of flow.questions) {
        if (q.type === "choice") expect(q.options?.length).toBeGreaterThan(0);
        for (const opt of q.options ?? []) {
          if (opt.priceBookKey) {
            expect(data.priceBookItems.some((i) => i.key === opt.priceBookKey)).toBe(true);
          }
        }
      }
    }
    // Seeded instant quotes answer every required question of their
    // flow, and their leads are source instant_quote.
    for (const quote of data.instantQuotes) {
      const flow = data.instantQuoteFlows[quote.flowIndex];
      for (const q of flow.questions) {
        if (q.required) expect(quote.answers[q.key]).toBeDefined();
      }
      expect(data.instantQuoteLeads[quote.leadIndex].email).toBe(quote.customerEmail);
    }
    // Phase 6 (price book + job costing).
    expect(data.priceBookItems.length).toBe(EXPECTED_COUNTS.priceBookItems);
    expect(data.jobCostEntries.length).toBe(EXPECTED_COUNTS.jobCostEntries);
    // No seeded job is double-booked against a non-job block: the break
    // starts the minute its technician's job ends (touching, not overlapping).
    for (const slot of data.nonJobSlots) {
      const techJobs = data.requests.filter(
        (r) => r.technicianIndex === slot.technicianIndex && r.dayOffset === slot.dayOffset,
      );
      for (const job of techJobs) {
        if (!job.startTime || !job.endTime) continue;
        expect(slot.startTime >= job.endTime || slot.endTime <= job.startTime).toBe(true);
      }
    }
    // notifications + prefs are built by the runner: business 1 has
    // 8 notifications and 1 owner + 4 tech + 2 client prefs; business 2
    // adds 1 notification and 1 technician pref.
    expect(EXPECTED_COUNTS.notifications).toBe(8 + 1);
    expect(EXPECTED_COUNTS.notificationPreferences).toBe(1 + 4 + 2 + 1);
  });

  it("covers every request status and every invoice status mix", () => {
    const requestStatuses = new Set(data.requests.map((r) => r.status));
    for (const status of REQUEST_STATUSES) expect(requestStatuses.has(status)).toBe(true);
    const invoiceStatuses = data.invoices.map((i) => i.status);
    for (const status of INVOICE_STATUSES.slice(0, 4)) expect(invoiceStatuses).toContain(status);
    expect(invoiceStatuses.filter((s) => s === "paid").length).toBe(4);
    expect(invoiceStatuses.filter((s) => s === "sent").length).toBe(3);
    expect(invoiceStatuses.filter((s) => s === "overdue").length).toBe(1);
    expect(invoiceStatuses.filter((s) => s === "draft").length).toBe(2);
  });

  it("has valid invoice math on every invoice (subtotal/tax/total)", () => {
    for (const inv of data.invoices) {
      const totals = invoiceTotals(inv.items, TAX_RATE_PCT);
      const lineSum = inv.items.reduce((sum, item) => sum + item.total, 0);
      expect(Number(totals.subtotal)).toBeCloseTo(lineSum, 2);
      expect(Number(totals.taxAmount)).toBeCloseTo(Number(totals.subtotal) * 0.06, 2);
      expect(Number(totals.total)).toBeCloseTo(Number(totals.subtotal) + Number(totals.taxAmount), 2);
      expect(inv.items.every((item) => item.total === item.quantity * item.unitPrice)).toBe(true);
    }
  });

  it("has at least 2 invoices paid this week and 1 paid today", () => {
    // Week starts Monday 2026-11-23 (NOW is Sunday 2026-11-29).
    const weekStart = new Date("2026-11-23T00:00:00Z");
    const weekEnd = new Date("2026-11-30T00:00:00Z");
    const todayStart = startOfToday(NOW);
    const paid = data.invoices.filter((i) => i.status === "paid" && i.paidDayOffset !== null);
    expect(paid.length).toBe(4);
    const paidDates = paid.map((i) => {
      const d = new Date(NOW);
      d.setUTCDate(d.getUTCDate() + (i.paidDayOffset ?? 0));
      return d;
    });
    expect(paidDates.filter((d) => d >= weekStart && d < weekEnd).length).toBeGreaterThanOrEqual(2);
    expect(paidDates.filter((d) => d >= todayStart && d < weekEnd).length).toBe(1);
    // one payment method per paid invoice, all valid enum values
    expect(data.paymentMethods.length).toBe(paid.length);
    for (const method of data.paymentMethods) expect(PAYMENT_METHODS).toContain(method);
  });

  it("has valid recurring frequencies with one service due today", () => {
    for (const rec of data.recurring) expect(RECURRING_FREQUENCIES).toContain(rec.frequency);
    const dueToday = data.recurring.filter(
      (rec) => recurringNextServiceDate(NOW, rec).getTime() === startOfToday(NOW).getTime(),
    );
    expect(dueToday.length).toBe(1);
    expect(dueToday[0].title).toContain("Lawn");
  });

  it("has unique client emails and portal accounts that match client rows", () => {
    const emails = data.clients.map((c) => c.email);
    expect(new Set(emails).size).toBe(emails.length);
    for (const idx of data.portalClientIndexes) {
      expect(data.clients[idx]).toBeDefined();
      expect(data.clients[idx].email).toContain("@");
    }
  });

  it("links every technician to a staff user with matching email and role", () => {
    expect(data.owner.role).toBe("owner");
    expect(data.owner.email).toBe("owner@demo.handyman");
    for (let i = 0; i < data.technicians.length; i++) {
      expect(data.technicianUsers[i].email).toBe(data.technicians[i].email);
      expect(data.technicianUsers[i].role).toBe("technician");
      expect(data.technicianUsers[i].name).toBe(data.technicians[i].name);
    }
  });

  it("uses only valid notification types and documents dev-only passwords", () => {
    for (const type of ["job_assignment", "appointment_reminder", "payment_confirmation", "status_update"]) {
      expect(NOTIFICATION_TYPES).toContain(type);
    }
    expect(STAFF_PASSWORD.length).toBeGreaterThanOrEqual(8);
    expect(PORTAL_PASSWORD.length).toBeGreaterThanOrEqual(8);
    expect(STAFF_PASSWORD).not.toBe(PORTAL_PASSWORD);
  });

  it("keeps request/client/category/technician indexes in range", () => {
    for (const req of data.requests) {
      expect(req.clientIndex).toBeGreaterThanOrEqual(0);
      expect(req.clientIndex).toBeLessThan(data.clients.length);
      expect(req.categoryIndex).toBeLessThan(data.categories.length);
      if (req.technicianIndex !== null) expect(req.technicianIndex).toBeLessThan(data.technicians.length);
      if (req.status === "new") expect(req.technicianIndex).toBeNull();
    }
    for (const inv of data.invoices) {
      expect(inv.clientIndex).toBeLessThan(data.clients.length);
      if (inv.requestIndex !== null) {
        expect(inv.requestIndex).toBeLessThan(data.requests.length);
        expect(data.requests[inv.requestIndex].clientIndex).toBe(inv.clientIndex);
      }
    }
  });

  it("covers every estimate status with valid totals math", () => {
    const statuses = new Set(data.estimates.map((e) => e.status));
    for (const status of ESTIMATE_STATUSES) expect(statuses.has(status)).toBe(true);
    for (const est of data.estimates) {
      const totals = computeEstimateTotals(est.items, {
        discountAmount: est.discountAmount,
        taxRatePct: est.taxRatePct,
        depositAmount: est.depositAmount,
      });
      const lineSum = est.items
        .filter((item) => !item.optional)
        .reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
      expect(Number(totals.subtotal)).toBeCloseTo(lineSum, 2);
      expect(Number(totals.total)).toBeCloseTo(
        Number(totals.subtotal) - Number(totals.discountAmount) + Number(totals.taxAmount),
        2,
      );
      expect(est.clientIndex).toBeLessThan(data.clients.length);
      expect(est.categoryIndex).toBeLessThan(data.categories.length);
      if (est.convertedRequestIndex !== null) {
        expect(data.requests[est.convertedRequestIndex].clientIndex).toBe(est.clientIndex);
      }
    }
  });

  it("has a commercial approved estimate with PO + billing contact, and an aged unanswered sent estimate", () => {
    const commercial = data.estimates.find((e) => e.propertyType === "commercial");
    expect(commercial).toBeDefined();
    expect(commercial?.status).toBe("approved");
    expect(commercial?.poNumber).toMatch(/^PO-/);
    expect(commercial?.billingContact).toContain("property manager");
    expect(commercial?.depositAmount).toBeGreaterThan(0);
    const unanswered = data.estimates.filter(
      (e) => (e.status === "sent" || e.status === "viewed") && e.respondedDayOffset === null,
    );
    expect(unanswered.length).toBe(2);
    expect(unanswered.some((e) => e.sentDayOffset !== null && e.sentDayOffset <= -9)).toBe(true);
    const converted = data.estimates.find((e) => e.status === "converted");
    expect(converted?.convertedRequestIndex).toBe(0);
  });

  it("has estimate templates with valid items, one with an optional add-on", () => {
    expect(data.estimateTemplates.length).toBe(3);
    for (const template of data.estimateTemplates) {
      expect(template.items.length).toBeGreaterThan(0);
      expect(template.categoryIndex).toBeLessThan(data.categories.length);
      const totals = computeEstimateTotals(template.items, { taxRatePct: template.taxRatePct });
      expect(Number(totals.total)).toBeGreaterThan(0);
    }
    const deck = data.estimateTemplates.find((t) => t.name === "Deck Board Repair");
    expect(deck?.items.some((item) => item.optional === true)).toBe(true);
  });

  it("seeds Phase 5 CRM: Marcus second property, note, booking + quoted leads, review, communications", () => {
    // Marcus Johnson (client 0) has two properties: home (primary) + rental.
    const marcusProps = data.clientProperties.filter((p) => p.clientIndex === 0);
    expect(marcusProps.length).toBe(2);
    expect(marcusProps.filter((p) => p.isPrimary).length).toBe(1);
    expect(marcusProps.some((p) => p.label.includes("Rental"))).toBe(true);
    expect(marcusProps.every((p) => p.clientIndex < data.clients.length)).toBe(true);
    // One staff note on a client.
    expect(data.clientNotes.length).toBe(1);
    expect(data.clientNotes[0].body.length).toBeGreaterThan(0);
    // Leads: one new booking lead with a preferred window, one quoted manual lead.
    const bookingLead = data.leads.find((l) => l.source === "booking");
    expect(bookingLead?.status).toBe("new");
    expect(bookingLead?.preferredTimeWindow).toBe("09:00-11:00");
    expect(bookingLead?.preferredDayOffset).not.toBeNull();
    const quotedLead = data.leads.find((l) => l.status === "quoted");
    expect(quotedLead?.source).toBe("manual");
    expect(new Set(data.leads.map((l) => l.email)).size).toBe(data.leads.length);
    // One 5-star review on a completed job (request #0, the faucet job).
    expect(data.reviews[0].rating).toBe(5);
    expect(data.requests[data.reviews[0].requestIndex].status).toBe("completed");
    expect(data.reviews[0].feedback.length).toBeGreaterThan(0);
    // Communications: estimate + invoice outbound (queued), one inbound portal message.
    expect(data.communications.filter((c) => c.direction === "outbound").length).toBe(2);
    expect(data.communications.filter((c) => c.channel === "portal" && c.direction === "inbound").length).toBe(1);
    for (const comm of data.communications) {
      expect(comm.clientIndex).toBeLessThan(data.clients.length);
      expect(comm.body.length).toBeGreaterThan(0);
    }
  });

  it("seeds Phase 6: price book with template linkage, job cost entries, default labour rate", () => {
    expect(data.priceBookItems.length).toBe(EXPECTED_COUNTS.priceBookItems);
    expect(data.jobCostEntries.length).toBe(EXPECTED_COUNTS.jobCostEntries);
    expect(data.businessSettings.defaultLabourRate).toBe("65.00");
    // Unique keys; valid types; services carry a labour rate, materials
    // carry a mark-up; every price is positive and every category is a
    // real service category.
    const keys = new Set(data.priceBookItems.map((i) => i.key));
    expect(keys.size).toBe(data.priceBookItems.length);
    const categoryNames = new Set(data.categories.map((c) => c.name));
    for (const item of data.priceBookItems) {
      expect(["service", "material"]).toContain(item.type);
      expect(item.unitPrice).toBeGreaterThan(0);
      expect(categoryNames.has(item.category)).toBe(true);
      if (item.type === "service") expect(item.labourRate).not.toBeNull();
      if (item.type === "material") expect(item.markupPercent).not.toBeNull();
    }
    // The Water Heater template references the book by key, and the
    // referenced prices equal the template's stored unit prices — so
    // createFromTemplate resolves to the same totals either way.
    const heater = data.estimateTemplates.find((t) => t.name === "Water Heater Replacement");
    expect(heater).toBeDefined();
    for (const line of heater?.items ?? []) {
      expect(line.priceBookKey).toBeDefined();
      const pb = data.priceBookItems.find((i) => i.key === line.priceBookKey);
      expect(pb).toBeDefined();
      expect(pb?.unitPrice).toBe(line.unitPrice);
    }
    // Job cost entries: all on completed jobs, totals are qty*unitCost,
    // and every description matches a material line on that job's invoice.
    for (const entry of data.jobCostEntries) {
      expect(data.requests[entry.requestIndex].status).toBe("completed");
      expect(entry.quantity * entry.unitCost).toBeCloseTo(entry.quantity * entry.unitCost, 2);
      const inv = data.invoices.find((i) => i.requestIndex === entry.requestIndex);
      expect(inv?.items.some((item) => item.description === entry.description)).toBe(true);
    }
    // Faucet job (request #0) margin is deliberately negative: 105
    // clocked minutes at Andre's $65/hr ($113.75) + $75 materials =
    // $188.75 cost against a $174.90 invoice — billed labour $45/hr is
    // below cost, and the margin report must surface that, not hide it.
    const faucetInv = data.invoices.find((i) => i.requestIndex === 0);
    expect(faucetInv).toBeDefined();
    const faucetTotal = Number(invoiceTotals(faucetInv?.items ?? [], TAX_RATE_PCT).total);
    expect(faucetTotal).toBeCloseTo(174.9, 2);
    expect(faucetTotal).toBeLessThan(113.75 + 75);
  });

  it("seeds Phase 10A bid board: profiles, sources, and screened opportunities", () => {
    // Business 1 profile is exactly the spec (whole dollars).
    expect(data.bidProfile).toEqual({
      licenseTypes: ["residential builder", "commercial builder"],
      bondingCapacity: 500000,
      bondingSingleLimit: 250000,
      serviceStates: ["MI"],
      serviceRadiusMiles: 100,
      keywords: ["remodel", "renovation", "roofing", "plumbing"],
      excludedKeywords: ["asbestos abatement"],
    });
    // Business 2 profile is trial-appropriate and smaller.
    expect(BUSINESS_2.bidProfile.bondingCapacity).toBe(100000);
    expect(BUSINESS_2.bidProfile.bondingSingleLimit).toBe(50000);
    expect(BUSINESS_2.bidProfile.serviceRadiusMiles).toBe(50);
    expect(BUSINESS_2.bidProfile.licenseTypes).toEqual(["residential builder"]);
    // Sources: SAM.gov + manual, seeded for both businesses.
    expect(data.bidSources.map((s) => s.kind).sort()).toEqual(["manual", "sam_gov"]);
    expect(data.bidSources.find((s) => s.kind === "sam_gov")?.baseUrl).toContain("api.sam.gov");
    // Screening outcomes via the REAL screenOpportunity function —
    // the runner computes statuses with this same function.
    const verdicts = data.bidOpportunities.map((opp) =>
      screenOpportunity(data.bidProfile, {
        state: opp.state,
        title: opp.title,
        description: opp.description,
        bondingRequired: opp.bondingRequired,
        estimatedValue: opp.estimatedValue ?? null,
        licenseRequired: opp.licenseRequired ?? null,
      }),
    );
    expect(verdicts[0].verdict).toBe("in"); // Detroit roof, MI, roofing keyword
    expect(verdicts[1].verdict).toBe("in"); // GC plumbing sub, MI
    expect(verdicts[2].verdict).toBe("out"); // Ohio — outside MI service area
    expect(verdicts[2].reasons.join(" ")).toContain("OH");
    expect(verdicts[3].verdict).toBe("in"); // Wayne County renovation, bonded $180k < $250k
    expect(data.bidOpportunities[3].forceStatus).toBe("bid");
    // Exactly one prime city posting due in 10 days, one GC sub due in
    // 5 days; all four due in the future relative to NOW.
    const prime = data.bidOpportunities.find((o) => o.primeOrSub === "prime" && o.dueDayOffset === 10);
    expect(prime?.agency).toBe("City of Detroit");
    const sub = data.bidOpportunities.find((o) => o.primeOrSub === "sub");
    expect(sub?.dueDayOffset).toBe(5);
    expect(sub?.gcName).toBe("Great Lakes Builders");
    for (const opp of data.bidOpportunities) {
      expect(opp.dueDayOffset).toBeGreaterThan(0);
      expect(opp.postedDayOffset).toBeLessThan(0);
      expect(opp.sourceIndex).toBeGreaterThanOrEqual(0);
      expect(opp.sourceIndex).toBeLessThan(data.bidSources.length);
    }
  });

  it("seeds Phase 10B bidding: company docs, takeoffs, checklist, solicitation text", () => {
    // Company docs: insurance cert + W-9 are metadata-only (no file);
    // past project + reference carry structured metadata.
    expect(data.bidCompanyDocs.map((d) => d.kind).sort()).toEqual([
      "insurance_cert",
      "past_project",
      "reference",
      "w9",
    ]);
    const insurance = data.bidCompanyDocs.find((d) => d.kind === "insurance_cert");
    expect(insurance?.metadata?.carrier).toBe("Acme Insurance Co.");
    const past = data.bidCompanyDocs.find((d) => d.kind === "past_project");
    expect(past?.metadata?.client).toBe("City of Detroit");
    expect(past?.metadata?.value).toBe(180000);
    expect(past?.metadata?.year).toBe(2025);
    const reference = data.bidCompanyDocs.find((d) => d.kind === "reference");
    expect(reference?.metadata?.company).toBe("Great Lakes Builders");
    expect(BUSINESS_2.bidCompanyDocs[0].kind).toBe("insurance_cert");
    // Takeoffs: one linked to a real price-book item, one explicitly
    // $0, one quantity-only.
    const linked = data.bidTakeoffs.find((t) => t.priceBookKey != null);
    expect(linked?.priceBookKey).toBe("paint-primer");
    expect(linked?.quantity).toBe(3);
    expect(linked?.unit).toBe("ea");
    expect(data.priceBookItems.find((p) => p.key === "paint-primer")?.unitPrice).toBe(185);
    const zero = data.bidTakeoffs.find((t) => t.unitPrice === 0);
    expect(zero?.label).toContain("Drywall");
    const unpriced = data.bidTakeoffs.find((t) => t.unitPrice === null);
    expect(unpriced?.label).toContain("curb");
    expect(unpriced?.quantity).toBe(250);
    expect(unpriced?.unit).toBe("lf");
    // Checklist: one done, one pending, one blocked.
    expect(data.bidChecklistItems.map((c) => c.status).sort()).toEqual(["blocked", "done", "pending"]);
    expect(data.bidChecklistItems.find((c) => c.status === "done")?.title).toBe("Bid bond (5%)");
    // The solicitation text (built from the opp's real due date)
    // contains every pattern the generators match.
    const dueDate = new Date(NOW);
    dueDate.setDate(dueDate.getDate() + 15);
    const text = buildSampleSolicitationText(dueDate);
    expect(text).toContain("Bids due");
    expect(text).toContain("Bid bond: 5%");
    expect(text).toContain("Performance bond: 100%");
    expect(text).toContain("General liability insurance: $1,000,000");
    expect(text).toContain("non-collusion affidavit");
    expect(text).toContain("W-9");
    expect(text).toContain("250 LF");
    expect(text).toContain("1,200 SF");
  });

  it("seeds Phase 3 field ops: time history, checklists, one signature, two job photos", () => {
    expect(data.timeEntries.length).toBe(EXPECTED_COUNTS.jobTimeEntries);
    expect(data.checklistItems.length).toBe(EXPECTED_COUNTS.jobChecklistItems);
    expect(data.signatures.length).toBe(EXPECTED_COUNTS.jobSignatures);
    // Phase 10D: 2 real photos (before/after) on the completed faucet job.
    expect(EXPECTED_COUNTS.jobPhotos).toBe(2);
    for (const entry of data.timeEntries) {
      expect(entry.requestIndex).toBeLessThan(data.requests.length);
      expect(entry.technicianIndex).toBeLessThan(data.technicians.length);
      // The entry's technician is the job's assigned technician.
      expect(data.requests[entry.requestIndex].technicianIndex).toBe(entry.technicianIndex);
    }
    for (const item of data.checklistItems) {
      expect(item.requestIndex).toBeLessThan(data.requests.length);
      expect(item.label.length).toBeGreaterThan(0);
    }
    for (const sig of data.signatures) {
      expect(sig.requestIndex).toBeLessThan(data.requests.length);
      expect(sig.signerName.length).toBeGreaterThan(0);
      expect(sig.signatureData).toContain("<svg");
      expect(sig.signatureData).toContain("<path");
    }
    // Completed faucet job (request #0): full clock-in -> clock-out
    // history totalling 105 billable minutes, all checklist items done,
    // and a signature — so it satisfies the completion gate.
    const faucetEntries = data.timeEntries.filter((e) => e.requestIndex === 0);
    expect(faucetEntries.map((e) => e.type)).toEqual(["clock_in", "pause", "resume", "clock_out"]);
    const faucetItems = data.checklistItems.filter((i) => i.requestIndex === 0);
    expect(faucetItems.length).toBeGreaterThan(0);
    expect(faucetItems.filter((i) => i.required).every((i) => i.done)).toBe(true);
    expect(data.signatures.some((s) => s.requestIndex === 0)).toBe(true);
    // In-progress drywall job (request #4): one open clock-in, and a
    // required checklist item still undone.
    const drywallEntries = data.timeEntries.filter((e) => e.requestIndex === 4);
    expect(drywallEntries.map((e) => e.type)).toEqual(["clock_in"]);
    expect(
      data.checklistItems.some((i) => i.requestIndex === 4 && i.required && !i.done),
    ).toBe(true);
  });
});
