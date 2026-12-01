/**
 * HandyPro demo-data definitions (Phase 0 seed) — PURE module, no DB access.
 *
 * Everything in this file is deterministic given a reference date (`now`):
 * `buildSeedData(now)` returns the full fictional dataset the seed script
 * inserts. Keeping the definitions here (separate from the runner in
 * ./seed-demo.ts) lets tests assert the seed's invariants without a database.
 *
 * ALL people, addresses, emails and phone numbers below are FICTIONAL,
 * invented for the demo. Phone numbers use the 555-01xx range reserved
 * for fictional use. Demo emails use @example.com (clients) and
 * @demo.handyman (staff/portal logins).
 *
 * DEV-ONLY CREDENTIALS: the passwords below are documented demo logins.
 * They must NEVER be used outside this local dev database.
 */

export const STAFF_PASSWORD = "DemoPass123!";
export const PORTAL_PASSWORD = "ClientPass123!";
/** Phase 8 — platform admin (DEV-ONLY, no business). See seed-demo.ts §10b. */
export const PLATFORM_ADMIN_EMAIL = "platform@handypro.dev";
export const PLATFORM_PASSWORD = ["Platform", "Pass", "123", "!"].join("");

export const TAX_RATE_PCT = 6;

/** Expected row counts after a successful seed (before the scheduler ticks). */
export const EXPECTED_COUNTS = {
  // Phase 8: two businesses. Business 1 = the original demo data (unchanged);
  // business 2 = Harbor City Handyman (owner2 + 1 tech, 3 clients, 3 jobs,
  // 2 invoices, 1 estimate, 1 portal account). Counts below are GLOBAL
  // (both businesses summed); per-business counts are asserted live.
  businesses: 2,
  invitations: 0,
  auditLog: 0,
  businessSettings: 2,
  serviceCategories: 12,
  users: 8, // b1: 1 owner + 4 technicians; b2: 1 owner + 1 technician; + 1 platform admin (businessId null)
  technicians: 5,
  clients: 13,
  portalAccounts: 3,
  serviceRequests: 18,
  scheduleSlots: 2, // Phase 4: non-job blocks only (1 break + 1 time_off); job-type slots removed (migration 0011)
  invoices: 12,
  payments: 5,
  recurringServices: 4,
  recurringServiceInstances: 0,
  notifications: 9,
  notificationPreferences: 8,
  pushTokens: 0,
  estimates: 8,
  estimateTemplates: 3,
  counters: 4, // per-business `estimate` + `invoice` counter rows (Phase 5/8)
  // Phase 3 field operations (2 seeded photos on the completed faucet
  // job — before/after, real files under uploads/1/job-photos/)
  jobTimeEntries: 5,
  jobChecklistItems: 9,
  jobPhotos: 2,
  jobSignatures: 1,
  // Phase 5 (CRM): 2 properties for Marcus (home + rental), 1 note,
  // 2 leads (1 new booking, 1 quoted), 1 review, 3 communications.
  clientProperties: 2,
  clientNotes: 1,
  leads: 6, // 2 Phase 5 leads + 2 Phase 9 instant-quote leads (source instant_quote) + 1 Phase 10C phone lead (source phone, created by the runner via completeCall) + 1 Phase 10D bid lead (source bid, stage bid, created by the runner via ensureBidLead for the Wayne County opp)
  clientReviews: 1,
  clientCommunications: 4, // 3 seeded + 1 Phase 10C (emergency call logged on Marcus by the runner via completeCall)
  // Phase 6 (price book + job costing): 19 price book items across
  // the six categories, 5 material cost entries on completed jobs.
  priceBookItems: 19,
  jobCostEntries: 5,
  // Phase 9 (differentiation): 4 instant-quote flows + 2 pending
  // instant quotes (b1), 1 deterministic suggestion on a b1 estimate,
  // 1 fence measurement on a b1 job, 5 automation rules (b1, all
  // enabled incl. winback 180d), 1 draft campaign (b1), feature flags
  // all enabled for both businesses (6 x 2). automationRuns and
  // campaignDeliveries start at 0 — runs/deliveries are created live.
  businessFeatureFlags: 12,
  instantQuoteFlows: 4,
  instantQuotes: 2,
  estimateDraftSuggestions: 1,
  measurements: 1,
  automationRules: 5,
  automationRuns: 0,
  campaigns: 1,
  campaignDeliveries: 0,
  // Phase 10A (bid board): 1 bidding profile per business, SAM.gov +
  // manual sources for both businesses, 4 opportunities for b1 (2
  // screened_in, 1 screened_out, 1 in the pipeline as 'bid').
  // bidPullRuns starts at 0 — runs are created live by the scheduler
  // pull / admin pullNow.
  businessBidProfile: 2,
  bidSources: 4,
  bidOpportunities: 4,
  bidPullRuns: 0,
  // Phase 10B (bidding): company docs for both businesses (4 b1 + 1
  // b2), 1 solicitation document + 3 takeoffs + 3 checklist items +
  // 1 draft bid form + 1 outreach draft + 1 draft packet on the
  // business-1 'bid' opportunity (Wayne County, opp 4).
  bidDocuments: 1,
  bidTakeoffs: 3,
  bidChecklistItems: 3,
  bidForms: 1,
  companyDocuments: 5,
  outreachDrafts: 1,
  bidPackets: 1,
  // Phase 10C (receptionist + follow-up): 1 settings row per business,
  // 3 calls (emergency / new lead / missed), 5 captured details,
  // 2 caller profiles (built by completeCall), 4 outbound messages
  // (draft / pending_approval / approved / declined — NONE ever sent).
  receptionistSettings: 2,
  phoneCalls: 3,
  callDetails: 5,
  callerProfiles: 2,
  outboundMessages: 4,
  // Phase 10D (CRM automation + marketing): 1 social post draft from
  // the completed faucet job's real before/after photos, 1
  // review-response draft for the seeded 5-star review. Both stay
  // 'draft' — nothing is ever posted or sent.
  socialPosts: 1,
  reviewResponses: 1,
  // Phase 10E (paperwork + nightly digest): 4 default templates (one
  // per kind, b1), 5 job documents (b1: draft contract, APPROVED
  // change order v1, draft pay app, draft material order — all on the
  // faucet job; b2: 1 draft contract on its deck job), 1 stored
  // nightly digest for today (b1 only — b2 gets one from the
  // scheduler tick, not the seed).
  jobDocuments: 5,
  documentTemplates: 4,
  nightlyDigests: 1,
} as const;

export const ESTIMATE_STATUSES = ["draft", "sent", "viewed", "approved", "declined", "expired", "converted"] as const;

export const REQUEST_STATUSES = ["new", "scheduled", "in_progress", "completed", "cancelled"] as const;
export const INVOICE_STATUSES = ["draft", "sent", "paid", "overdue", "cancelled"] as const;
export const RECURRING_FREQUENCIES = ["weekly", "biweekly", "monthly", "quarterly", "semiannually", "annually"] as const;
export const NOTIFICATION_TYPES = [
  "job_assignment",
  "appointment_reminder",
  "payment_confirmation",
  "status_update",
  "general",
] as const;
export const PAYMENT_METHODS = ["cash", "credit_card", "debit_card", "check", "bank_transfer", "digital_wallet"] as const;

// ---------------------------------------------------------------------------
// Safety guard (pure, unit-testable)
// ---------------------------------------------------------------------------

export interface GuardResult {
  ok: boolean;
  reason: string;
}

/**
 * The seed may ONLY run against a local dev/demo database:
 * hostname must be 127.0.0.1 / localhost / ::1 AND the database name must
 * contain "dev" or "demo" (case-insensitive). Anything else is refused.
 */
export function isDevDatabaseUrl(raw: string | undefined): GuardResult {
  if (!raw || raw.trim() === "") {
    return { ok: false, reason: "DATABASE_URL is not set" };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "DATABASE_URL is not a valid URL" };
  }
  const host = url.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    return { ok: false, reason: `refusing non-local database host "${url.hostname}"` };
  }
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, "")).toLowerCase();
  if (!dbName.includes("dev") && !dbName.includes("demo")) {
    return { ok: false, reason: `refusing database "${dbName}" (name must contain "dev" or "demo")` };
  }
  return { ok: true, reason: `dev database OK (${host}, database "${dbName}")` };
}

// ---------------------------------------------------------------------------
// Money math (integer cents — no float drift)
// ---------------------------------------------------------------------------

export interface InvoiceItem {
  description: string;
  quantity: number;
  unitPrice: number; // dollars, e.g. 85.5
  total: number; // quantity * unitPrice, dollars
}

export interface InvoiceTotals {
  subtotal: string;
  taxAmount: string;
  total: string;
}

const toCents = (dollars: number) => Math.round(dollars * 100);
const fromCents = (cents: number) => (cents / 100).toFixed(2);

/** subtotal = sum of line totals; tax = TAX_RATE_PCT% of subtotal (rounded); total = subtotal + tax. */
export function invoiceTotals(items: InvoiceItem[], taxRatePct: number = TAX_RATE_PCT): InvoiceTotals {
  const subtotalCents = items.reduce((sum, item) => sum + toCents(item.total), 0);
  const taxCents = Math.round((subtotalCents * taxRatePct) / 100);
  return {
    subtotal: fromCents(subtotalCents),
    taxAmount: fromCents(taxCents),
    total: fromCents(subtotalCents + taxCents),
  };
}

// ---------------------------------------------------------------------------
// Date helpers — all dates derive from `now` so re-seeding stays relative.
// The container's local clock is UTC; hours are chosen as UTC equivalents of
// morning EST times (14:00 UTC = 09:00 EST) so a date lands on the same
// calendar day in both zones.
// ---------------------------------------------------------------------------

/** `offsetDays` from `now`, at `hourUTC:minuteUTC`. */
export function atDay(now: Date, offsetDays: number, hourUTC = 14, minuteUTC = 0): Date {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  d.setUTCHours(hourUTC, minuteUTC, 0, 0);
  return d;
}

/** Start of `now`'s calendar day (00:00 UTC). */
export function startOfToday(now: Date): Date {
  const d = new Date(now);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

// ---------------------------------------------------------------------------
// Dataset
// ---------------------------------------------------------------------------

export interface SeedData {
  businessSettings: {
    businessName: string;
    phone: string;
    email: string;
    address: string;
    taxRate: string;
    currency: string;
    timezone: string;
    workingHoursStart: string;
    workingHoursEnd: string;
    /** Phase 6: default billable labour rate ($/hour) when a technician has no hourlyRate. */
    defaultLabourRate: string;
  };
  categories: { name: string; description: string; icon: string; color: string }[];
  owner: { openId: string; name: string; email: string; role: "admin" | "owner" };
  technicianUsers: { openId: string; name: string; email: string; role: "technician" }[];
  technicians: {
    name: string;
    email: string;
    phone: string;
    skills: string[];
    certifications: string[];
    status: "available" | "on_job" | "off_duty" | "break";
    hourlyRate: string;
    rating: string;
  }[];
  clients: {
    name: string;
    email: string;
    phone: string;
    address: string;
    city: string;
    state: string;
    zipCode: string;
    notes: string;
  }[];
  /** Portal accounts reference clients by index into `clients`. */
  portalClientIndexes: number[];
  requests: {
    clientIndex: number;
    categoryIndex: number;
    title: string;
    description: string;
    status: (typeof REQUEST_STATUSES)[number];
    priority: "low" | "medium" | "high" | "urgent";
    technicianIndex: number | null;
    dayOffset: number | null; // scheduled day relative to today; null = unscheduled
    startTime: string | null;
    endTime: string | null;
    estimatedCost: string;
    actualCost: string | null;
    notes: string | null;
    completionNotes: string | null;
  }[];
  invoices: {
    invoiceNumber: string;
    clientIndex: number;
    requestIndex: number | null;
    items: InvoiceItem[];
    status: (typeof INVOICE_STATUSES)[number];
    dueDayOffset: number;
    paidDayOffset: number | null; // null = unpaid; 0 = paid today
    paidHourUTC: number;
    notes: string;
  }[];
  /** Phase 4 non-job schedule blocks (break / time_off / meeting).
   * Technician references are indexes into `technicians`. Times are
   * wall-clock HH:MM on the technician's calendar day (dayOffset).
   * No job-type slots: jobs are the source of truth for job blocks. */
  nonJobSlots: {
    technicianIndex: number;
    dayOffset: number;
    type: "break" | "time_off" | "meeting";
    startTime: string;
    endTime: string;
    notes: string;
  }[];
  /** One payment per paid invoice; method chosen per invoice below. */
  paymentMethods: ("cash" | "credit_card" | "check")[];
  recurring: {
    clientIndex: number;
    categoryIndex: number;
    title: string;
    description: string;
    frequency: (typeof RECURRING_FREQUENCIES)[number];
    dayOfWeek: number | null;
    dayOfMonth: number | null;
    monthOfYear: number | null;
    estimatedCost: string;
    address: string;
    startDayOffset: number;
    lastServiceDayOffset: number | null;
    nextServiceDayOffset: number | "today-start";
  }[];
  /** Phase 1 estimates: one per status (draft/sent/viewed/approved/declined/converted). */
  estimates: {
    estimateNumber: string;
    clientIndex: number;
    categoryIndex: number;
    title: string;
    propertyType: "residential" | "commercial";
    propertyAddress: string | null; // null = client's address
    poNumber: string | null;
    billingContact: string | null;
    items: { description: string; quantity: number; unitPrice: number; optional?: boolean }[];
    discountAmount: number;
    taxRatePct: number;
    depositAmount: number;
    status: (typeof ESTIMATE_STATUSES)[number];
    sentDayOffset: number | null;
    viewedDayOffset: number | null;
    respondedDayOffset: number | null;
    expiryDayOffset: number;
    convertedRequestIndex: number | null;
    terms: string;
    internalNotes: string | null;
    customerNotes: string | null;
  }[];
  estimateTemplates: {
    name: string;
    category: string;
    categoryIndex: number;
    items: { description: string; quantity: number; unitPrice: number; optional?: boolean; priceBookKey?: string }[];
    taxRatePct: number;
    terms: string;
    customerNotes: string | null;
    propertyType: "residential" | "commercial";
  }[];
  /** Phase 6 (price book). `key` is a stable handle the seed runner
   * uses to link template line items to price book rows (the runner
   * resolves key -> id); it is not stored in the DB. Service prices
   * are the billable $/hour (unit "hour"); material prices carry the
   * standard mark-up in markupPercent. */
  priceBookItems: {
    key: string;
    type: "service" | "material";
    name: string;
    description: string;
    unit: string;
    unitPrice: number;
    labourRate: number | null;
    markupPercent: number | null;
    category: string;
  }[];
  /** Phase 6 (job costing): material costs on completed jobs.
   * Labour is NOT seeded here — it is derived from the Phase 3 time
   * entries, so the faucet job's margin shows its 105 clocked minutes
   * at Andre's $65/hr. Note the faucet job prices labour at $45/hr on
   * the invoice but costs $65/hr: its seeded margin is deliberately
   * negative (-$13.85), demonstrating that the report surfaces
   * underpriced labour instead of hiding it. */
  jobCostEntries: {
    requestIndex: number;
    technicianIndex: number | null;
    kind: "material" | "other";
    description: string;
    quantity: number;
    unitCost: number;
  }[];
  /** Phase 3 field operations. Request/technician references are indexes
   * into `requests` / `technicians`. Times are day offsets + UTC hours
   * (see atDay). No seeded photos: photo upload is verified live. */
  timeEntries: {
    requestIndex: number;
    technicianIndex: number;
    type: "clock_in" | "pause" | "resume" | "clock_out";
    dayOffset: number; // relative to today
    hourUTC?: number;
    minuteUTC?: number;
    /** When set, `at` is this many minutes before seed time instead of the
     * fixed UTC hour — used for the open clock-in so it is never
     * future-dated (a fixed 13:00 UTC clock-in reads 0 minutes when
     * seeding before 13:00 UTC). */
    minutesAgo?: number;
    note: string | null;
  }[];
  checklistItems: {
    requestIndex: number;
    label: string;
    required: boolean;
    done: boolean;
  }[];
  signatures: {
    requestIndex: number;
    signerName: string;
    dayOffset: number;
    hourUTC: number;
    minuteUTC: number;
    signatureData: string; // SVG stroke markup, as captured on site
  }[];
  /** Phase 5 (CRM). Client/request references are indexes into
   * `clients` / `requests`. The second property is Marcus Johnson's
   * rental; the review is on his completed faucet job (request #0). */
  clientProperties: {
    clientIndex: number;
    label: string;
    address: string;
    city: string;
    state: string;
    zipCode: string;
    propertyType: string | null;
    isPrimary: boolean;
  }[];
  clientNotes: { clientIndex: number; body: string }[];
  leads: {
    name: string;
    email: string;
    phone: string;
    categoryIndex: number | null;
    message: string;
    source: "booking" | "portal" | "manual";
    status: "new" | "contacted" | "quoted" | "won" | "lost";
    preferredDayOffset: number | null;
    preferredTimeWindow: string | null;
  }[];
  reviews: { requestIndex: number; rating: number; feedback: string }[];
  communications: {
    clientIndex: number;
    channel: "email" | "sms" | "push" | "portal" | "phone";
    direction: "outbound" | "inbound";
    subject: string | null;
    body: string;
    relatedType: string | null;
    status: "queued" | "sent" | "delivered" | "failed";
  }[];
  /** Phase 9 (differentiation). Flow questions reference price book
   * items by `priceBookKey` (resolved to ids by the runner, like
   * template line items). `instantQuoteLeads` are the leads created by
   * the two seeded instant quotes (source instant_quote); `instantQuotes`
   * reference them by index, and their indicative ranges are computed
   * by the runner from the flow's price rules (never hand-written).
   * The draft suggestion is GENERATED at seed time by the deterministic
   * generator (server/aiAssist.ts) from the faucet estimate's text —
   * never hand-written "AI" output. The measurement's computed values
   * come from server/measurements.ts. Automation rules are the five
   * defaults (all enabled, winback 180-day window). */
  instantQuoteFlows: {
    name: string;
    categoryIndex: number;
    active: boolean;
    questions: {
      key: string;
      label: string;
      type: "choice" | "number" | "text";
      options?: { value: string; label: string; priceDelta?: number; priceBookKey?: string }[];
      required: boolean;
    }[];
  }[];
  instantQuoteLeads: {
    name: string;
    email: string;
    phone: string;
    categoryIndex: number;
    message: string;
  }[];
  instantQuotes: {
    flowIndex: number;
    leadIndex: number;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    answers: Record<string, string | number>;
  }[];
  automationRules: {
    type: "unanswered_quote" | "review_request" | "recurring_reminder" | "overdue" | "winback";
    enabled: boolean;
    config: { delayDays?: number; windowDays?: number };
  }[];
  campaigns: {
    name: string;
    subject: string;
    body: string;
    status: "draft" | "scheduled" | "sent";
  }[];
  measurements: {
    requestIndex: number;
    kind: "fence" | "roof" | "lawn" | "driveway" | "other";
    label: string;
    inputs: { lengthFt?: number; widthFt?: number; heightFt?: number; perimeterFt?: number; slopeFactor?: number };
    source: "manual" | "photo" | "satellite";
  }[];
  /** Phase 10A (bid board). Bonding limits are whole DOLLARS.
   * `bidSources` are seeded for BOTH businesses (SAM.gov + manual);
   * `bidOpportunities` are business 1 only. The runner screens every
   * seeded opportunity with server/bidBoard.ts screenOpportunity —
   * statuses are never hand-written, except `forceStatus` on the
   * pipeline opp (screened in, then moved to 'bid' to show the
   * pipeline). `sourceIndex` indexes bidSources. */
  bidProfile: {
    licenseTypes: string[];
    bondingCapacity: number;
    bondingSingleLimit: number;
    serviceStates: string[];
    serviceRadiusMiles: number;
    keywords: string[];
    excludedKeywords: string[];
  };
  bidSources: {
    name: string;
    kind: "sam_gov" | "state" | "local" | "gc" | "manual";
    baseUrl?: string;
  }[];
  bidOpportunities: {
    sourceIndex: number;
    title: string;
    agency: string;
    location: string;
    state: string;
    serviceArea?: string[];
    description: string;
    naicsCode?: string;
    setAside?: string;
    primeOrSub: "prime" | "sub";
    gcName?: string;
    dueDayOffset: number;
    postedDayOffset: number;
    estimatedValue?: number;
    bondingRequired: boolean;
    licenseRequired?: string;
    url?: string;
    forceStatus?: "bid";
  }[];
  /** Phase 10B (bidding). `bidCompanyDocs` are the business-1 reusable
   * company documents (insurance cert + W-9 are metadata-only rows —
   * storageKey null, no real file; see the runner note). `bidTakeoffs`
   * are on the 'bid' opportunity (Wayne County, opp 4): one linked to
   * a real price-book item (snapshot price), one explicitly $0
   * (owner-supplied), one quantity-only (no price yet). The bid form,
   * outreach draft and packet are built in the runner with the REAL
   * fill/draft/assemble functions. */
  bidCompanyDocs: {
    kind: "license" | "insurance_cert" | "bond_letter" | "w9" | "past_project" | "reference" | "other";
    title: string;
    expiresDayOffset?: number;
    metadata?: Record<string, unknown>;
  }[];
  bidTakeoffs: {
    label: string;
    quantity: number;
    unit: "ea" | "lf" | "sf" | "sy" | "cy" | "hr" | "lot";
    priceBookKey?: string;
    unitPrice?: number | null;
    notes?: string;
  }[];
  bidChecklistItems: {
    category: "form" | "certification" | "bond" | "insurance" | "deadline" | "other";
    title: string;
    detail: string;
    status: "pending" | "done" | "na" | "blocked";
  }[];
  /** Phase 10C (receptionist + follow-up). Settings for business 1
   * (voiceNumber null — no Twilio number, Voice honestly
   * not_configured). The calls are scenario rows with staff-entered
   * summaries; the runner closes the two completed ones through the
   * real completeCall. Outbound messages are built in the runner with
   * the real draftFollowUp and moved to their seeded status. */
  receptionistSettings: {
    greetingName: string;
    voicePersona: string;
    voiceNumber: string | null;
    businessHours: { open: string; close: string; days: string[] };
    afterHoursMessage: string;
    emergencyKeywords: string[];
    enabled: boolean;
    requireApprovalForAutomatedFollowUps: boolean;
  };
  receptionistCalls: {
    callerNumber: string;
    clientIndex: number | null;
    classification: "emergency" | "new_lead" | "unknown";
    handledBy: "receptionist" | "missed";
    dayOffset: number;
    hourUTC: number;
    minuteUTC: number;
    durationSeconds: number | null;
    summary: string | null;
    notes: string | null;
    details: { fieldKey: string; fieldValue: string }[];
  }[];
  outboundMessages: {
    kind: "appointment_reminder" | "estimate_followup" | "review_request" | "past_customer_checkin";
    channel: "email" | "sms";
    target: { clientIndex: number | null; estimateIndex: number | null; serviceRequestIndex: number | null };
    status: "draft" | "pending_approval" | "approved" | "declined";
  }[];
}

/**
 * Phase 10B — sample solicitation text for the seeded Wayne County
 * opportunity. Written to disk by the runner as a real .txt bid
 * document AND pre-filled as the row's extractedText (a .txt
 * passthrough — exactly what extractText would produce). It is built
 * from the opportunity's real due date so the deadline the checklist
 * generator finds always matches the seeded bidDueAt. The text
 * deliberately contains every pattern the generators match: a bid
 * deadline (long-form date), bid/performance/payment bonds with
 * percentages, general liability + workers comp insurance, a
 * non-collusion affidavit, a bid form, a W-9, an EEO certification,
 * and takeoff quantities (LF/SF/EA/SY/CY/HR).
 */
export function buildSampleSolicitationText(dueDate: Date): string {
  const longDate = dueDate.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  return [
    "WAYNE COUNTY — COURTHOUSE LOBBY RENOVATION",
    "Invitation to Bid — Sealed bids will be received by Wayne County.",
    "",
    `Bids due ${longDate} at 2:00 PM local time.`,
    `Submission deadline: ${longDate}, 2:00 PM local time. Late bids will not be accepted.`,
    "",
    "BONDING",
    "Bid bond: 5% of the total bid amount is required with the bid.",
    "Performance bond: 100% of the contract amount is required from the successful bidder.",
    "Payment bond: 100% of the contract amount is required from the successful bidder.",
    "",
    "INSURANCE",
    "General liability insurance: $1,000,000 per occurrence / $2,000,000 aggregate.",
    "Workers compensation insurance is required for all workers on site.",
    "",
    "REQUIRED FORMS AND CERTIFICATIONS",
    "Submit a signed non-collusion affidavit with the bid.",
    "Form A — Bid Form must be completed in full.",
    "A current W-9 must be on file.",
    "EEO certification is required for all bidders.",
    "",
    "SCOPE OF WORK — QUANTITIES (for estimating; verify in field):",
    "- Remove and replace concrete curb: 250 LF",
    "- Drywall patch and finish, lobby walls: 1,200 SF",
    "- LED light fixtures, supply and install: 12 EA",
    "- Carpet tile, lobby: 85 SY",
    "- Concrete sidewalk replacement: 30 CY",
    "- General labor, punch-list: 40 HR",
    "- Paint + primer (White Dove), lobby walls: 3 EA",
    "",
    "All work to be completed within 90 calendar days of notice to proceed.",
  ].join("\n");
}

export function buildSeedData(now: Date): SeedData {
  return {
    businessSettings: {
      businessName: "HandyPro Demo Co.",
      phone: "(313) 555-0100",
      email: "hello@demo.handyman",
      address: "1000 Woodward Ave, Detroit, MI 48226",
      taxRate: "6.00",
      currency: "USD",
      timezone: "America/New_York",
      workingHoursStart: "08:00",
      workingHoursEnd: "18:00",
      defaultLabourRate: "65.00",
    },

    categories: [
      { name: "Plumbing", description: "Leaks, fixtures, drains and water heaters", icon: "wrench", color: "#2563EB" },
      { name: "Electrical", description: "Panels, outlets, lighting and wiring", icon: "zap", color: "#F59E0B" },
      { name: "Carpentry", description: "Decks, trim, doors and wood repair", icon: "hammer", color: "#92400E" },
      { name: "Painting", description: "Interior and exterior painting", icon: "paintbrush", color: "#7C3AED" },
      { name: "Drywall", description: "Drywall repair, patching and finishing", icon: "layers", color: "#64748B" },
      { name: "General Repairs", description: "Yard work, handyman jobs and odd repairs", icon: "tool", color: "#059669" },
    ],

    owner: { openId: "demo-owner", name: "Dana Owner", email: "owner@demo.handyman", role: "owner" },

    technicianUsers: [
      { openId: "demo-tech-1", name: "Andre Whitfield", email: "tech1@demo.handyman", role: "technician" },
      { openId: "demo-tech-2", name: "Sofia Ramirez", email: "tech2@demo.handyman", role: "technician" },
      { openId: "demo-tech-3", name: "James Okafor", email: "tech3@demo.handyman", role: "technician" },
      { openId: "demo-tech-4", name: "Lena Kowalski", email: "tech4@demo.handyman", role: "technician" },
    ],

    technicians: [
      {
        name: "Andre Whitfield",
        email: "tech1@demo.handyman",
        phone: "(313) 555-0111",
        skills: ["Plumbing", "Electrical"],
        certifications: ["Licensed Journeyman Plumber"],
        status: "available",
        hourlyRate: "65.00",
        rating: "4.90",
      },
      {
        name: "Sofia Ramirez",
        email: "tech2@demo.handyman",
        phone: "(313) 555-0112",
        skills: ["Painting", "Drywall"],
        certifications: ["EPA Lead-Safe Certified"],
        status: "on_job",
        hourlyRate: "55.00",
        rating: "4.80",
      },
      {
        name: "James Okafor",
        email: "tech3@demo.handyman",
        phone: "(313) 555-0113",
        skills: ["Carpentry", "General Repairs"],
        certifications: ["OSHA 10"],
        status: "available",
        hourlyRate: "60.00",
        rating: "4.70",
      },
      {
        name: "Lena Kowalski",
        email: "tech4@demo.handyman",
        phone: "(313) 555-0114",
        skills: ["Electrical", "General Repairs"],
        certifications: ["Licensed Electrician"],
        status: "available",
        hourlyRate: "58.00",
        rating: "4.90",
      },
    ],

    clients: [
      { name: "Marcus Johnson", email: "marcus.johnson@example.com", phone: "(313) 555-0142", address: "1420 W Grand Blvd", city: "Detroit", state: "MI", zipCode: "48208", notes: "Prefers morning appointments. Dog on site — call on arrival." },
      { name: "Angela Torres", email: "angela.torres@example.com", phone: "(313) 555-0187", address: "87 Elm St", city: "Dearborn", state: "MI", zipCode: "48124", notes: "Gate code 4410. Text before arrival." },
      { name: "Brian Kowalski", email: "brian.kowalski@example.com", phone: "(248) 555-0119", address: "2210 Woodward Ave", city: "Ferndale", state: "MI", zipCode: "48220", notes: "Deck is 12 years old; check joists." },
      { name: "Denise Carter", email: "denise.carter@example.com", phone: "(313) 555-0163", address: "5400 Orchard Lake Rd", city: "Southfield", state: "MI", zipCode: "48034", notes: "Two-story home; paint is Benjamin Moore White Dove." },
      { name: "Robert Nguyen", email: "robert.nguyen@example.com", phone: "(248) 555-0127", address: "312 Maple Ave", city: "Royal Oak", state: "MI", zipCode: "48067", notes: "Rental property — tenant is home weekdays after 5pm." },
      { name: "Keisha Williams", email: "keisha.williams@example.com", phone: "(313) 555-0155", address: "915 Livernois Ave", city: "Troy", state: "MI", zipCode: "48083", notes: "Weekly lawn client. Side gate sticks — lift to open." },
      { name: "Tom Becker", email: "tom.becker@example.com", phone: "(734) 555-0131", address: "44 Ann Arbor Rd", city: "Ann Arbor", state: "MI", zipCode: "48103", notes: "Gutters clog every fall; large oak over the roof." },
      { name: "Latoya Brown", email: "latoya.brown@example.com", phone: "(313) 555-0174", address: "1200 E Warren Ave", city: "Detroit", state: "MI", zipCode: "48214", notes: "Overdue balance — collect before starting new work." },
      { name: "Sam Patel", email: "sam.patel@example.com", phone: "(313) 555-0198", address: "7600 N Telegraph Rd", city: "Dearborn Heights", state: "MI", zipCode: "48127", notes: "New client; referred by Marcus Johnson." },
      { name: "Grace Miller", email: "grace.miller@example.com", phone: "(313) 555-0120", address: "33 Lakeshore Dr", city: "Grosse Pointe", state: "MI", zipCode: "48236", notes: "Lakefront home; watch for damp in the basement." },
    ],

    portalClientIndexes: [0, 1], // Marcus Johnson + Angela Torres get portal logins

    requests: [
      // --- completed (4) ---
      { clientIndex: 0, categoryIndex: 0, title: "Fix leaking kitchen faucet", description: "Kitchen faucet drips constantly and the base leaks into the cabinet below.", status: "completed", priority: "medium", technicianIndex: 0, dayOffset: -13, startTime: "09:00", endTime: "11:00", estimatedCost: "180.00", actualCost: "165.00", notes: null, completionNotes: "Replaced cartridge and supply lines. Leak resolved." },
      { clientIndex: 1, categoryIndex: 1, title: "Replace faulty breaker panel", description: "Main breaker trips under load; panel is 30 years old and undersized for the house.", status: "completed", priority: "high", technicianIndex: 0, dayOffset: -11, startTime: "08:00", endTime: "15:00", estimatedCost: "850.00", actualCost: "820.00", notes: null, completionNotes: "Installed new 200A panel. Passed inspection." },
      { clientIndex: 2, categoryIndex: 2, title: "Repair rotted deck boards", description: "Six deck boards rotted through near the stairs; check joists underneath.", status: "completed", priority: "medium", technicianIndex: 2, dayOffset: -9, startTime: "09:00", endTime: "14:00", estimatedCost: "640.00", actualCost: "610.00", notes: null, completionNotes: "Replaced 6 boards and 2 joists. Stained to match." },
      { clientIndex: 3, categoryIndex: 3, title: "Repaint master bedroom", description: "Repaint master bedroom walls and ceiling, two coats, White Dove.", status: "completed", priority: "low", technicianIndex: 1, dayOffset: -6, startTime: "09:00", endTime: "16:00", estimatedCost: "950.00", actualCost: "925.00", notes: null, completionNotes: "Two coats complete. Touch-up paint left with client." },
      // --- in_progress (2) ---
      { clientIndex: 4, categoryIndex: 4, title: "Patch drywall after leak repair", description: "Two large holes in the living-room wall left after the plumber fixed a pipe leak.", status: "in_progress", priority: "medium", technicianIndex: 1, dayOffset: -2, startTime: "09:00", endTime: "13:00", estimatedCost: "320.00", actualCost: null, notes: "First coat of mud done; needs sanding and second coat.", completionNotes: null },
      { clientIndex: 5, categoryIndex: 2, title: "Build custom shelving in garage", description: "Wall-mounted shelving along the garage north wall, 12 ft run.", status: "in_progress", priority: "low", technicianIndex: 2, dayOffset: -1, startTime: "10:00", endTime: "15:00", estimatedCost: "540.00", actualCost: null, notes: "Frame built; shelves going up tomorrow.", completionNotes: null },
      // --- scheduled (4) ---
      { clientIndex: 6, categoryIndex: 0, title: "Install new water heater", description: "Replace 12-year-old 40-gal water heater with a 50-gal unit.", status: "scheduled", priority: "high", technicianIndex: 0, dayOffset: 0, startTime: "09:00", endTime: "12:00", estimatedCost: "1150.00", actualCost: null, notes: "Old unit drained and ready for haul-away.", completionNotes: null },
      { clientIndex: 7, categoryIndex: 1, title: "Install ceiling fan in living room", description: "Install a 52-inch ceiling fan with remote; existing fixture has no fan-rated box.", status: "scheduled", priority: "medium", technicianIndex: 3, dayOffset: 1, startTime: "10:00", endTime: "12:00", estimatedCost: "210.00", actualCost: null, notes: null, completionNotes: null },
      { clientIndex: 8, categoryIndex: 3, title: "Paint upstairs hallway", description: "Repaint upstairs hallway and stairwell, one accent wall in navy.", status: "scheduled", priority: "low", technicianIndex: 1, dayOffset: 2, startTime: "09:00", endTime: "15:00", estimatedCost: "480.00", actualCost: null, notes: null, completionNotes: null },
      { clientIndex: 9, categoryIndex: 5, title: "Fall yard cleanup", description: "Leaf removal, gutter check and winterize outdoor faucets.", status: "scheduled", priority: "medium", technicianIndex: 3, dayOffset: 4, startTime: "08:00", endTime: "12:00", estimatedCost: "260.00", actualCost: null, notes: null, completionNotes: null },
      // --- new (3, unassigned) ---
      { clientIndex: 8, categoryIndex: 0, title: "Unclog bathroom drain", description: "Guest bathroom sink drains very slowly; likely hair buildup in the trap.", status: "new", priority: "medium", technicianIndex: null, dayOffset: null, startTime: null, endTime: null, estimatedCost: "120.00", actualCost: null, notes: null, completionNotes: null },
      { clientIndex: 9, categoryIndex: 4, title: "Fix hole in hallway drywall", description: "Doorknob punched a hole in the hallway drywall.", status: "new", priority: "low", technicianIndex: null, dayOffset: null, startTime: null, endTime: null, estimatedCost: "140.00", actualCost: null, notes: null, completionNotes: null },
      { clientIndex: 0, categoryIndex: 1, title: "Add outdoor outlet on patio", description: "Install a GFCI outlet on the back patio for holiday lights.", status: "new", priority: "low", technicianIndex: null, dayOffset: null, startTime: null, endTime: null, estimatedCost: "190.00", actualCost: null, notes: null, completionNotes: null },
      // --- cancelled (2) ---
      { clientIndex: 4, categoryIndex: 5, title: "Assemble backyard shed kit", description: "Assemble an 8x10 shed kit in the backyard.", status: "cancelled", priority: "low", technicianIndex: 2, dayOffset: -8, startTime: "09:00", endTime: "16:00", estimatedCost: "450.00", actualCost: null, notes: "Client cancelled — decided to return the kit.", completionNotes: null },
      { clientIndex: 7, categoryIndex: 3, title: "Paint basement stairwell", description: "Paint basement stairwell walls and steps.", status: "cancelled", priority: "low", technicianIndex: 1, dayOffset: -5, startTime: "09:00", endTime: "13:00", estimatedCost: "380.00", actualCost: null, notes: "Client cancelled — selling the house instead.", completionNotes: null },
    ],

    // Phase 4 non-job schedule blocks. Andre's lunch break starts the
    // minute his water-heater job ends (12:00) — touching, not
    // overlapping. Sofia takes tomorrow off; she has no job that day.
    // (Unassigned jobs already exist: the three "new" requests above
    // have technicianIndex null, so no extra unassigned job is seeded.)
    nonJobSlots: [
      { technicianIndex: 0, dayOffset: 0, type: "break", startTime: "12:00", endTime: "12:30", notes: "Lunch break" },
      { technicianIndex: 1, dayOffset: 1, type: "time_off", startTime: "09:00", endTime: "17:00", notes: "Personal day — unavailable" },
    ],

    invoices: [
      // --- paid (4): 1 today, 1 this week (Fri), 2 earlier this month ---
      { invoiceNumber: "INV-DEMO-0001", clientIndex: 0, requestIndex: 0, items: [{ description: "Faucet cartridge + supply lines", quantity: 1, unitPrice: 75, total: 75 }, { description: "Labor — faucet repair (2 hrs)", quantity: 2, unitPrice: 45, total: 90 }], status: "paid", dueDayOffset: -1, paidDayOffset: 0, paidHourUTC: 15, notes: "Paid in full." },
      { invoiceNumber: "INV-DEMO-0002", clientIndex: 1, requestIndex: 1, items: [{ description: "200A breaker panel", quantity: 1, unitPrice: 420, total: 420 }, { description: "Labor — panel replacement (8 hrs)", quantity: 8, unitPrice: 50, total: 400 }], status: "paid", dueDayOffset: -4, paidDayOffset: -2, paidHourUTC: 15, notes: "Paid by card." },
      { invoiceNumber: "INV-DEMO-0003", clientIndex: 2, requestIndex: 2, items: [{ description: "Pressure-treated deck boards", quantity: 6, unitPrice: 28, total: 168 }, { description: "Joists + hardware", quantity: 1, unitPrice: 92, total: 92 }, { description: "Labor — deck repair (6 hrs)", quantity: 6, unitPrice: 50, total: 300 }, { description: "Stain + supplies", quantity: 1, unitPrice: 50, total: 50 }], status: "paid", dueDayOffset: -6, paidDayOffset: -9, paidHourUTC: 16, notes: "Paid by check." },
      { invoiceNumber: "INV-DEMO-0004", clientIndex: 3, requestIndex: 3, items: [{ description: "Paint + primer (White Dove)", quantity: 1, unitPrice: 185, total: 185 }, { description: "Labor — painting (12 hrs)", quantity: 12, unitPrice: 50, total: 600 }, { description: "Supplies + drop cloths", quantity: 1, unitPrice: 40, total: 40 }, { description: "Ceiling paint", quantity: 1, unitPrice: 100, total: 100 }], status: "paid", dueDayOffset: -3, paidDayOffset: -13, paidHourUTC: 17, notes: "Paid by card." },
      // --- sent (3) ---
      { invoiceNumber: "INV-DEMO-0005", clientIndex: 4, requestIndex: 4, items: [{ description: "Drywall sheets + mud", quantity: 1, unitPrice: 85, total: 85 }, { description: "Labor — drywall patch (4 hrs)", quantity: 4, unitPrice: 50, total: 200 }], status: "sent", dueDayOffset: 7, paidDayOffset: null, paidHourUTC: 15, notes: "Net 14." },
      { invoiceNumber: "INV-DEMO-0006", clientIndex: 5, requestIndex: 5, items: [{ description: "Lumber + brackets", quantity: 1, unitPrice: 190, total: 190 }, { description: "Labor — shelving (6 hrs)", quantity: 6, unitPrice: 50, total: 300 }], status: "sent", dueDayOffset: 4, paidDayOffset: null, paidHourUTC: 15, notes: "Net 14." },
      { invoiceNumber: "INV-DEMO-0007", clientIndex: 6, requestIndex: 6, items: [{ description: "50-gal water heater", quantity: 1, unitPrice: 720, total: 720 }, { description: "Labor — install (3 hrs)", quantity: 3, unitPrice: 50, total: 150 }], status: "sent", dueDayOffset: 14, paidDayOffset: null, paidHourUTC: 15, notes: "Deposit of $500 already discussed; balance on completion." },
      // --- overdue (1) ---
      { invoiceNumber: "INV-DEMO-0008", clientIndex: 7, requestIndex: null, items: [{ description: "Ceiling fan + fan-rated box", quantity: 1, unitPrice: 120, total: 120 }, { description: "Labor — install (2 hrs)", quantity: 2, unitPrice: 50, total: 100 }], status: "overdue", dueDayOffset: -7, paidDayOffset: null, paidHourUTC: 15, notes: "Past due — follow up with client." },
      // --- draft (2) ---
      { invoiceNumber: "INV-DEMO-0009", clientIndex: 8, requestIndex: 8, items: [{ description: "Drain snake service", quantity: 1, unitPrice: 120, total: 120 }], status: "draft", dueDayOffset: 14, paidDayOffset: null, paidHourUTC: 15, notes: "Draft — not yet sent." },
      { invoiceNumber: "INV-DEMO-0010", clientIndex: 9, requestIndex: 9, items: [{ description: "Leaf removal + haul-away", quantity: 1, unitPrice: 150, total: 150 }, { description: "Faucet winterizing", quantity: 1, unitPrice: 60, total: 60 }], status: "draft", dueDayOffset: 14, paidDayOffset: null, paidHourUTC: 15, notes: "Draft — not yet sent." },
    ],

    paymentMethods: ["credit_card", "cash", "check", "credit_card"],

    recurring: [
      {
        clientIndex: 5, categoryIndex: 5, title: "Weekly Lawn Care & Yard Cleanup", description: "Mow, trim edges and clear clippings every week.",
        frequency: "weekly", dayOfWeek: 0, dayOfMonth: null, monthOfYear: null, estimatedCost: "85.00",
        address: "915 Livernois Ave, Troy, MI 48083", startDayOffset: -21, lastServiceDayOffset: -7,
        nextServiceDayOffset: "today-start", // start of today (00:00 UTC): due NOW, so the scheduler generates a job on its next tick
      },
      {
        clientIndex: 0, categoryIndex: 5, title: "Monthly HVAC Filter Replacement", description: "Replace furnace filters and check airflow monthly.",
        frequency: "monthly", dayOfWeek: null, dayOfMonth: 15, monthOfYear: null, estimatedCost: "45.00",
        address: "1420 W Grand Blvd, Detroit, MI 48208", startDayOffset: -60, lastServiceDayOffset: -14,
        nextServiceDayOffset: 16, // Dec 15
      },
      {
        clientIndex: 6, categoryIndex: 5, title: "Quarterly Gutter Cleaning", description: "Clean gutters and downspouts; flush and check for leaks.",
        frequency: "quarterly", dayOfWeek: null, dayOfMonth: 10, monthOfYear: null, estimatedCost: "180.00",
        address: "44 Ann Arbor Rd, Ann Arbor, MI 48103", startDayOffset: -90, lastServiceDayOffset: -50,
        nextServiceDayOffset: 11, // Dec 10
      },
      {
        clientIndex: 2, categoryIndex: 2, title: "Annual Furnace Tune-Up", description: "Full furnace inspection, cleaning and safety check each fall.",
        frequency: "annually", dayOfWeek: null, dayOfMonth: 15, monthOfYear: 10, estimatedCost: "220.00",
        address: "2210 Woodward Ave, Ferndale, MI 48220", startDayOffset: -365, lastServiceDayOffset: -45,
        nextServiceDayOffset: 320, // Oct 15 next year
      },
    ],

    // --- Phase 1 estimates: one per status; residential + commercial ---
    estimates: [
      // draft — residential, Marcus Johnson
      { estimateNumber: "EST-DEMO-0001", clientIndex: 0, categoryIndex: 0, title: "Replace kitchen faucet and supply lines", propertyType: "residential", propertyAddress: null, poNumber: null, billingContact: null,
        items: [{ description: "Faucet cartridge + supply lines", quantity: 1, unitPrice: 75 }, { description: "Labor — faucet replacement (2 hrs)", quantity: 2, unitPrice: 45 }],
        discountAmount: 0, taxRatePct: TAX_RATE_PCT, depositAmount: 0, status: "draft",
        sentDayOffset: null, viewedDayOffset: null, respondedDayOffset: null, expiryDayOffset: 30, convertedRequestIndex: null,
        terms: "Valid 30 days. Payment due on completion.", internalNotes: "Client wants a morning slot; dog on site.", customerNotes: null },
      // sent, unanswered 9 days — residential, Angela Torres
      { estimateNumber: "EST-DEMO-0002", clientIndex: 1, categoryIndex: 1, title: "Install ceiling fan in living room", propertyType: "residential", propertyAddress: null, poNumber: null, billingContact: null,
        items: [{ description: "52-inch ceiling fan + fan-rated box", quantity: 1, unitPrice: 120 }, { description: "Labor — install (2 hrs)", quantity: 2, unitPrice: 50 }],
        discountAmount: 0, taxRatePct: TAX_RATE_PCT, depositAmount: 0, status: "sent",
        sentDayOffset: -9, viewedDayOffset: null, respondedDayOffset: null, expiryDayOffset: 21, convertedRequestIndex: null,
        terms: "Valid 30 days from send date.", internalNotes: null, customerNotes: "Gate code 4410 — text before arrival." },
      // viewed, unanswered — residential, Denise Carter
      { estimateNumber: "EST-DEMO-0003", clientIndex: 3, categoryIndex: 4, title: "Patch and paint hallway drywall", propertyType: "residential", propertyAddress: null, poNumber: null, billingContact: null,
        items: [{ description: "Drywall sheets + mud", quantity: 1, unitPrice: 85 }, { description: "Labor — patch and paint (4 hrs)", quantity: 4, unitPrice: 50 }],
        discountAmount: 10, taxRatePct: TAX_RATE_PCT, depositAmount: 0, status: "viewed",
        sentDayOffset: -5, viewedDayOffset: -4, respondedDayOffset: null, expiryDayOffset: 25, convertedRequestIndex: null,
        terms: "Valid 30 days from send date.", internalNotes: "10% courtesy discount applied — do not discount further.", customerNotes: null },
      // approved — COMMERCIAL, Robert Nguyen (rental property manager), PO + billing contact
      { estimateNumber: "EST-DEMO-0004", clientIndex: 4, categoryIndex: 5, title: "Common-area maintenance — rental units", propertyType: "commercial", propertyAddress: "312 Maple Ave, Royal Oak, MI 48067", poNumber: "PO-2026-1147", billingContact: "Robert Nguyen, property manager — billing@nguyen-properties.example.com",
        items: [{ description: "Hallway light fixtures (4)", quantity: 4, unitPrice: 65 }, { description: "Labor — fixture replacement (4 hrs)", quantity: 4, unitPrice: 55 }, { description: "Touch-up paint, common areas", quantity: 1, unitPrice: 120 }],
        discountAmount: 0, taxRatePct: TAX_RATE_PCT, depositAmount: 200, status: "approved",
        sentDayOffset: -6, viewedDayOffset: -5, respondedDayOffset: -2, expiryDayOffset: 24, convertedRequestIndex: null,
        terms: "Valid 30 days. $200 deposit due to schedule; balance on completion. Net 30 for approved vendors.", internalNotes: "Tenant home weekdays after 5pm — schedule accordingly.", customerNotes: "PO-2026-1147 must appear on the invoice." },
      // declined — residential, Tom Becker
      { estimateNumber: "EST-DEMO-0005", clientIndex: 6, categoryIndex: 0, title: "Install new water heater", propertyType: "residential", propertyAddress: null, poNumber: null, billingContact: null,
        items: [{ description: "50-gal water heater", quantity: 1, unitPrice: 720 }, { description: "Labor — install (3 hrs)", quantity: 3, unitPrice: 50 }],
        discountAmount: 0, taxRatePct: TAX_RATE_PCT, depositAmount: 0, status: "declined",
        sentDayOffset: -8, viewedDayOffset: -7, respondedDayOffset: -3, expiryDayOffset: 22, convertedRequestIndex: null,
        terms: "Valid 30 days from send date.", internalNotes: "Client declined — price too high; may revisit in spring.", customerNotes: null },
      // converted — residential, Marcus Johnson; linked to seeded request #1 (faucet job)
      { estimateNumber: "EST-DEMO-0006", clientIndex: 0, categoryIndex: 0, title: "Fix leaking kitchen faucet", propertyType: "residential", propertyAddress: null, poNumber: null, billingContact: null,
        items: [{ description: "Faucet cartridge + supply lines", quantity: 1, unitPrice: 75 }, { description: "Labor — faucet repair (2 hrs)", quantity: 2, unitPrice: 45 }],
        discountAmount: 0, taxRatePct: TAX_RATE_PCT, depositAmount: 0, status: "converted",
        sentDayOffset: -14, viewedDayOffset: -14, respondedDayOffset: -13, expiryDayOffset: 16, convertedRequestIndex: 0,
        terms: "Valid 30 days from send date.", internalNotes: null, customerNotes: null },
      // expired — residential, Grace Miller (sent 40 days ago, expiry passed)
      { estimateNumber: "EST-DEMO-0007", clientIndex: 9, categoryIndex: 5, title: "Fall yard cleanup", propertyType: "residential", propertyAddress: null, poNumber: null, billingContact: null,
        items: [{ description: "Leaf removal + haul-away", quantity: 1, unitPrice: 150 }, { description: "Faucet winterizing", quantity: 1, unitPrice: 60 }],
        discountAmount: 0, taxRatePct: TAX_RATE_PCT, depositAmount: 0, status: "expired",
        sentDayOffset: -40, viewedDayOffset: null, respondedDayOffset: null, expiryDayOffset: -10, convertedRequestIndex: null,
        terms: "Valid 30 days from send date.", internalNotes: "Expired unanswered — re-quote if client returns.", customerNotes: null },
    ],

    estimateTemplates: [
      { name: "Water Heater Replacement", category: "Plumbing", categoryIndex: 0,
        items: [
          { description: "50-gal water heater", quantity: 1, unitPrice: 720, priceBookKey: "water-heater-50gal" },
          { description: "Labor — install (3 hrs)", quantity: 3, unitPrice: 50, priceBookKey: "water-heater-install-labour" },
        ],
        taxRatePct: TAX_RATE_PCT, terms: "Valid 30 days. 50% deposit required to schedule.", customerNotes: null, propertyType: "residential" },
      { name: "Interior Room Painting", category: "Painting", categoryIndex: 3,
        items: [{ description: "Paint + primer", quantity: 1, unitPrice: 185 }, { description: "Labor — painting (12 hrs)", quantity: 12, unitPrice: 50 }, { description: "Supplies + drop cloths", quantity: 1, unitPrice: 40 }],
        taxRatePct: TAX_RATE_PCT, terms: "Valid 30 days. Two coats included; touch-up paint left with client.", customerNotes: null, propertyType: "residential" },
      { name: "Deck Board Repair", category: "Carpentry", categoryIndex: 2,
        items: [{ description: "Pressure-treated deck boards", quantity: 6, unitPrice: 28 }, { description: "Joists + hardware", quantity: 1, unitPrice: 92 }, { description: "Labor — deck repair (6 hrs)", quantity: 6, unitPrice: 50 }, { description: "Stain to match", quantity: 1, unitPrice: 50 }, { description: "Stain entire deck", quantity: 1, unitPrice: 150, optional: true }],
        taxRatePct: TAX_RATE_PCT, terms: "Valid 30 days.", customerNotes: null, propertyType: "residential" },
    ],

    // Phase 6 (price book): standard prices matching the seeded
    // invoice/estimate line items, so a template priced from the book
    // totals identically to its hand-written equivalent. The Water
    // Heater template above references water-heater-50gal and
    // water-heater-install-labour by key.
    priceBookItems: [
      { key: "faucet-repair-labour", type: "service", name: "Faucet repair labour", description: "Billable labour for faucet repair and replacement", unit: "hour", unitPrice: 45, labourRate: 65, markupPercent: null, category: "Plumbing" },
      { key: "water-heater-install-labour", type: "service", name: "Water heater install labour", description: "Billable labour for water heater replacement", unit: "hour", unitPrice: 50, labourRate: 65, markupPercent: null, category: "Plumbing" },
      { key: "drain-clearing", type: "service", name: "Drain clearing", description: "Clear a slow or blocked drain, including trap clean-out", unit: "each", unitPrice: 120, labourRate: 65, markupPercent: null, category: "Plumbing" },
      { key: "faucet-cartridge-kit", type: "material", name: "Faucet cartridge + supply lines", description: "Cartridge and braided supply lines for a standard kitchen faucet", unit: "each", unitPrice: 75, labourRate: null, markupPercent: 25, category: "Plumbing" },
      { key: "water-heater-50gal", type: "material", name: "50-gal water heater", description: "50-gallon electric water heater, 6-year warranty", unit: "each", unitPrice: 720, labourRate: null, markupPercent: 15, category: "Plumbing" },
      { key: "panel-replacement-labour", type: "service", name: "Breaker panel replacement labour", description: "Billable labour for main panel replacement", unit: "hour", unitPrice: 50, labourRate: 65, markupPercent: null, category: "Electrical" },
      { key: "breaker-panel-200a", type: "material", name: "200A breaker panel", description: "200-amp main breaker panel with breakers", unit: "each", unitPrice: 420, labourRate: null, markupPercent: 15, category: "Electrical" },
      { key: "ceiling-fan-install-labour", type: "service", name: "Ceiling fan install labour", description: "Billable labour for ceiling fan install, including fan-rated box", unit: "hour", unitPrice: 50, labourRate: 65, markupPercent: null, category: "Electrical" },
      { key: "ceiling-fan-52in", type: "material", name: "52-inch ceiling fan + fan-rated box", description: "52-inch ceiling fan with remote and fan-rated ceiling box", unit: "each", unitPrice: 120, labourRate: null, markupPercent: 20, category: "Electrical" },
      { key: "outlet-install", type: "service", name: "GFCI outlet install", description: "Install a GFCI outlet, including wiring and box", unit: "each", unitPrice: 95, labourRate: 65, markupPercent: null, category: "Electrical" },
      { key: "deck-repair-labour", type: "service", name: "Deck repair labour", description: "Billable labour for deck board and joist repair", unit: "hour", unitPrice: 50, labourRate: 60, markupPercent: null, category: "Carpentry" },
      { key: "deck-boards", type: "material", name: "Pressure-treated deck boards", description: "Pressure-treated deck board, per board", unit: "each", unitPrice: 28, labourRate: null, markupPercent: 25, category: "Carpentry" },
      { key: "joists-hardware", type: "material", name: "Joists + hardware", description: "Replacement joists, hangers and fasteners", unit: "each", unitPrice: 92, labourRate: null, markupPercent: 20, category: "Carpentry" },
      { key: "painting-labour", type: "service", name: "Painting labour", description: "Billable labour for interior painting", unit: "hour", unitPrice: 50, labourRate: 55, markupPercent: null, category: "Painting" },
      { key: "paint-primer", type: "material", name: "Paint + primer (White Dove)", description: "Benjamin Moore White Dove paint and primer, per room", unit: "each", unitPrice: 185, labourRate: null, markupPercent: 20, category: "Painting" },
      { key: "drywall-labour", type: "service", name: "Drywall patch labour", description: "Billable labour for drywall patching and finishing", unit: "hour", unitPrice: 50, labourRate: 55, markupPercent: null, category: "Drywall" },
      { key: "drywall-materials", type: "material", name: "Drywall sheets + mud", description: "Drywall sheets, joint compound and tape", unit: "each", unitPrice: 85, labourRate: null, markupPercent: 25, category: "Drywall" },
      { key: "yard-cleanup-labour", type: "service", name: "Yard cleanup labour", description: "Billable labour for leaf removal and yard cleanup", unit: "hour", unitPrice: 45, labourRate: 55, markupPercent: null, category: "General Repairs" },
      { key: "lawn-care-visit", type: "service", name: "Weekly lawn care visit", description: "Mow, trim edges and clear clippings, per visit", unit: "each", unitPrice: 85, labourRate: 55, markupPercent: null, category: "General Repairs" },
    ],

    // Phase 6 (job costing): material costs on the four completed jobs,
    // matching the material lines on their invoices.
    jobCostEntries: [
      { requestIndex: 0, technicianIndex: 0, kind: "material", description: "Faucet cartridge + supply lines", quantity: 1, unitCost: 75 },
      { requestIndex: 1, technicianIndex: 0, kind: "material", description: "200A breaker panel", quantity: 1, unitCost: 420 },
      { requestIndex: 2, technicianIndex: 2, kind: "material", description: "Pressure-treated deck boards", quantity: 6, unitCost: 28 },
      { requestIndex: 2, technicianIndex: 2, kind: "material", description: "Joists + hardware", quantity: 1, unitCost: 92 },
      { requestIndex: 3, technicianIndex: 1, kind: "material", description: "Paint + primer (White Dove)", quantity: 1, unitCost: 185 },
    ],

    // Phase 3 field operations.
    // Time: request #0 (faucet, completed, Andre) has a full history —
    // clock-in 09:00 ET, pause 10:00, resume 10:15, clock-out 11:00 ET
    // = 105 billable minutes. Request #4 (drywall, in progress, Sofia)
    // has an open clock-in from 30 minutes before seed time (relative,
    // so it always reads ~30 minutes, never 0 or future-dated).
    timeEntries: [
      { requestIndex: 0, technicianIndex: 0, type: "clock_in", dayOffset: -13, hourUTC: 14, minuteUTC: 0, note: null },
      { requestIndex: 0, technicianIndex: 0, type: "pause", dayOffset: -13, hourUTC: 15, minuteUTC: 0, note: "Parts run — supply lines" },
      { requestIndex: 0, technicianIndex: 0, type: "resume", dayOffset: -13, hourUTC: 15, minuteUTC: 15, note: null },
      { requestIndex: 0, technicianIndex: 0, type: "clock_out", dayOffset: -13, hourUTC: 16, minuteUTC: 0, note: "Leak resolved, cleaned up" },
      { requestIndex: 4, technicianIndex: 1, type: "clock_in", dayOffset: 0, minutesAgo: 30, note: "Started second coat of mud" },
    ],

    // Checklists: request #0 (completed faucet) is fully done including
    // its required items, so it satisfies the completion gate;
    // request #4 (drywall, in progress) has one required item still open;
    // request #5 (shelving, in progress) has a required item still open.
    checklistItems: [
      { requestIndex: 0, label: "Shut off water and drain lines", required: true, done: true },
      { requestIndex: 0, label: "Replace cartridge and supply lines", required: true, done: true },
      { requestIndex: 0, label: "Test for leaks and wipe down cabinet", required: false, done: true },
      { requestIndex: 4, label: "Sand first coat smooth", required: true, done: true },
      { requestIndex: 4, label: "Apply second coat of mud", required: true, done: false },
      { requestIndex: 4, label: "Sand and paint to match", required: false, done: false },
      { requestIndex: 4, label: "Clean up dust and debris", required: false, done: true },
      { requestIndex: 5, label: "Anchor shelving to wall studs", required: true, done: false },
      { requestIndex: 5, label: "Label shelf zones", required: false, done: false },
    ],

    // Signature: Marcus Johnson signed off the completed faucet job.
    // Hand-written SVG scribble path, as the app captures strokes.
    signatures: [
      { requestIndex: 0, signerName: "Marcus Johnson", dayOffset: -13, hourUTC: 16, minuteUTC: 5,
        signatureData: '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="80" viewBox="0 0 220 80"><path d="M12 52 C 28 18, 38 20, 44 48 S 62 22, 74 44 S 96 30, 108 50 S 132 24, 146 46 S 172 34, 186 48 S 204 40, 212 44" fill="none" stroke="#111111" stroke-width="2.5" stroke-linecap="round"/></svg>' },
    ],

    // Phase 5 (CRM): Marcus has a second property (his rental); one
    // staff note; one new booking lead + one quoted manual lead; one
    // 5-star review on the completed faucet job; three communication
    // rows (estimate sent, invoice delivered, portal message in).
    clientProperties: [
      { clientIndex: 0, label: "Home", address: "1420 W Grand Blvd", city: "Detroit", state: "MI", zipCode: "48208", propertyType: "house", isPrimary: true },
      { clientIndex: 0, label: "Rental — 88 Oak St", address: "88 Oak St", city: "Detroit", state: "MI", zipCode: "48226", propertyType: "duplex", isPrimary: false },
    ],
    clientNotes: [
      { clientIndex: 0, body: "Prefers text over calls. Dog on site — call on arrival." },
    ],
    leads: [
      { name: "Jordan Ellis", email: "jordan.ellis@example.com", phone: "(313) 555-0110", categoryIndex: 0, message: "Kitchen tap leaking — need a plumber this week.", source: "booking", status: "new", preferredDayOffset: 2, preferredTimeWindow: "09:00-11:00" },
      { name: "Priya Nair", email: "priya.nair@example.com", phone: "(248) 555-0144", categoryIndex: 3, message: "Repaint living room, approx 400 sq ft.", source: "manual", status: "quoted", preferredDayOffset: null, preferredTimeWindow: null },
    ],
    reviews: [
      { requestIndex: 0, rating: 5, feedback: "Fixed the leak fast and left everything clean. Would book again." },
    ],
    communications: [
      { clientIndex: 0, channel: "email", direction: "outbound", subject: "Estimate EST-DEMO-0006 sent", body: "Estimate EST-DEMO-0006 (Fix leaking kitchen faucet) sent — queued, email provider pending Phase 2/7.", relatedType: "estimate", status: "queued" },
      { clientIndex: 0, channel: "email", direction: "outbound", subject: "Invoice INV-DEMO-0001 delivered", body: "No email provider configured — delivery queued only, not emailed. Awaiting provider decision (Phase 7).", relatedType: "invoice", status: "queued" },
      { clientIndex: 1, channel: "portal", direction: "inbound", subject: null, body: "Hi, can we move the ceiling fan install to the afternoon?", relatedType: "serviceRequest", status: "sent" },
    ],

    // Phase 9 (differentiation) — business 1 only.
    instantQuoteFlows: [
      {
        name: "Faucet replacement",
        categoryIndex: 0,
        active: true,
        questions: [
          { key: "faucet_type", label: "What kind of faucet?", type: "choice", required: true, options: [
            { value: "standard", label: "Standard faucet", priceDelta: 0 },
            { value: "premium", label: "Premium brushed-nickel faucet", priceDelta: 120 },
          ] },
          { key: "supply_lines", label: "Replace the supply lines too?", type: "choice", required: true, options: [
            { value: "yes", label: "Yes — replace supply lines", priceBookKey: "faucet-cartridge-kit" },
            { value: "no", label: "No — keep existing supply lines", priceDelta: 0 },
          ] },
          { key: "faucet_count", label: "How many faucets?", type: "number", required: true },
          { key: "notes", label: "Anything else we should know?", type: "text", required: false },
        ],
      },
      {
        name: "Ceiling fan install",
        categoryIndex: 1,
        active: true,
        questions: [
          { key: "fan_supplied", label: "Do you already have the fan?", type: "choice", required: true, options: [
            { value: "customer", label: "Yes — I already have the fan", priceDelta: 0 },
            { value: "supply", label: "No — please supply the fan", priceBookKey: "ceiling-fan-52in" },
          ] },
          { key: "fan_rated_box", label: "Install a fan-rated ceiling box?", type: "choice", required: false, options: [
            { value: "yes", label: "Yes — install a fan-rated box", priceDelta: 45 },
            { value: "no", label: "No — box is already fan-rated", priceDelta: 0 },
          ] },
          { key: "rooms", label: "How many fans?", type: "number", required: true },
        ],
      },
      {
        name: "Room painting",
        categoryIndex: 3,
        active: true,
        questions: [
          { key: "rooms", label: "How many rooms?", type: "number", required: true },
          { key: "ceiling", label: "Include the ceilings?", type: "choice", required: true, options: [
            { value: "yes", label: "Yes — paint ceilings too", priceDelta: 100 },
            { value: "no", label: "No — walls only", priceDelta: 0 },
          ] },
          { key: "paint_supplied", label: "Who supplies the paint?", type: "choice", required: true, options: [
            { value: "customer", label: "I supply the paint", priceDelta: 0 },
            { value: "supply", label: "Please supply paint + primer", priceBookKey: "paint-primer" },
          ] },
          { key: "notes", label: "Anything else we should know?", type: "text", required: false },
        ],
      },
      {
        name: "Yard cleanup",
        categoryIndex: 5,
        active: true,
        questions: [
          { key: "service", label: "What do you need?", type: "choice", required: true, options: [
            { value: "lawn", label: "Weekly lawn care visit", priceBookKey: "lawn-care-visit" },
            { value: "cleanup", label: "Full yard cleanup", priceBookKey: "yard-cleanup-labour" },
          ] },
          { key: "urgency", label: "How soon?", type: "choice", required: false, options: [
            { value: "standard", label: "Next available slot", priceDelta: 0 },
            { value: "urgent", label: "This week (priority scheduling)", priceDelta: 50 },
          ] },
          { key: "notes", label: "Anything else we should know?", type: "text", required: false },
        ],
      },
    ],
    instantQuoteLeads: [
      { name: "Nia Thompson", email: "nia.thompson@example.com", phone: "(313) 555-0133", categoryIndex: 0, message: "Instant quote via \"Faucet replacement\"." },
      { name: "Chris Delgado", email: "chris.delgado@example.com", phone: "(248) 555-0166", categoryIndex: 3, message: "Instant quote via \"Room painting\"." },
    ],
    instantQuotes: [
      // Premium faucet ($120) + supply lines from the price book ($75)
      // = indicative $195–$195 (every question answered).
      { flowIndex: 0, leadIndex: 0, customerName: "Nia Thompson", customerEmail: "nia.thompson@example.com", customerPhone: "(313) 555-0133",
        answers: { faucet_type: "premium", supply_lines: "yes", faucet_count: 2, notes: "Master bath faucet also drips." } },
      // Ceilings ($100) + paint + primer from the price book ($185)
      // = indicative $285–$285 (every question answered).
      { flowIndex: 2, leadIndex: 1, customerName: "Chris Delgado", customerEmail: "chris.delgado@example.com", customerPhone: "(248) 555-0166",
        answers: { rooms: 2, ceiling: "yes", paint_supplied: "supply" } },
    ],
    automationRules: [
      { type: "unanswered_quote", enabled: true, config: { delayDays: 3 } },
      { type: "review_request", enabled: true, config: { delayDays: 3 } },
      { type: "recurring_reminder", enabled: true, config: { delayDays: 1 } },
      { type: "overdue", enabled: true, config: { delayDays: 0 } },
      { type: "winback", enabled: true, config: { delayDays: 0, windowDays: 180 } },
    ],
    campaigns: [
      { name: "Spring maintenance check-in", subject: "Time for your spring home check-up?", body: "Hi there — spring is a good time to check gutters, outdoor faucets and deck boards before the summer rush. Reply to this message and we'll get you booked in.", status: "draft" },
    ],
    measurements: [
      // Back fence run around Brian Kowalski's deck job (request #2):
      // 24 ft x 16 ft yard -> 80 linear ft of fence.
      { requestIndex: 2, kind: "fence", label: "Back fence run", inputs: { lengthFt: 24, widthFt: 16 }, source: "manual" },
    ],
    // Phase 10A (bid board). Bonding limits are whole DOLLARS.
    // The runner screens every seeded opportunity with the real
    // screenOpportunity function — expected outcomes: opp 1 + 2
    // screened_in, opp 3 screened_out (OH outside the MI service
    // area), opp 4 screened in then moved to 'bid' (forceStatus).
    bidProfile: {
      licenseTypes: ["residential builder", "commercial builder"],
      bondingCapacity: 500000,
      bondingSingleLimit: 250000,
      serviceStates: ["MI"],
      serviceRadiusMiles: 100,
      keywords: ["remodel", "renovation", "roofing", "plumbing"],
      excludedKeywords: ["asbestos abatement"],
    },
    bidSources: [
      { name: "SAM.gov", kind: "sam_gov", baseUrl: "https://api.sam.gov/opportunities/v2/search" },
      { name: "Manual entry", kind: "manual" },
    ],
    bidOpportunities: [
      {
        sourceIndex: 0, title: "City of Detroit — Roof Replacement, Main Library Branch",
        agency: "City of Detroit", location: "Detroit, MI", state: "MI",
        serviceArea: ["detroit-metro", "wayne-county"],
        description: "Roofing replacement and gutter work on the Main Library branch. Tear-off, new membrane and flashing.",
        naicsCode: "238160", primeOrSub: "prime",
        dueDayOffset: 10, postedDayOffset: -1,
        estimatedValue: 120000, bondingRequired: true, licenseRequired: "Residential builder",
        url: "https://sam.gov/opp/demo-detroit-roof-001",
      },
      {
        sourceIndex: 1, title: "Subcontractor — Plumbing Rough-In, Riverside Apartments",
        agency: "Great Lakes Builders", location: "Grand Rapids, MI", state: "MI",
        description: "Plumbing rough-in for a 24-unit apartment build. GC supplies fixtures; sub supplies labour and rough-in materials.",
        primeOrSub: "sub", gcName: "Great Lakes Builders",
        dueDayOffset: 5, postedDayOffset: -2,
        estimatedValue: 85000, bondingRequired: false, licenseRequired: "Commercial builder",
      },
      {
        sourceIndex: 0, title: "Ohio DOT — Rest Area Renovation, I-75",
        agency: "Ohio Department of Transportation", location: "Toledo, OH", state: "OH",
        description: "Renovation of rest area facilities including restrooms and roofing repairs.",
        naicsCode: "236220", primeOrSub: "prime",
        dueDayOffset: 12, postedDayOffset: -1,
        estimatedValue: 95000, bondingRequired: false, licenseRequired: "Commercial builder",
        url: "https://sam.gov/opp/demo-ohio-rest-area-001",
      },
      {
        sourceIndex: 1, title: "Wayne County — Courthouse Lobby Renovation",
        agency: "Wayne County", location: "Detroit, MI", state: "MI",
        description: "Lobby renovation including drywall, paint and flooring. Phased work — the building stays open.",
        naicsCode: "236220", primeOrSub: "prime",
        dueDayOffset: 15, postedDayOffset: -3,
        estimatedValue: 180000, bondingRequired: true, licenseRequired: "Commercial builder",
        url: "https://sam.gov/opp/demo-wayne-courthouse-001",
        forceStatus: "bid",
      },
    ],
    // Phase 10B (bidding) — on the 'bid' opportunity (Wayne County).
    // Company docs: insurance cert + W-9 are METADATA ONLY (no real
    // file; the runner stores the note in metadata). No license doc
    // and no bond letter on file — the seeded packet is therefore an
    // honest draft with a real missing list.
    bidCompanyDocs: [
      {
        kind: "insurance_cert",
        title: "General Liability Insurance — Acme Insurance Co.",
        expiresDayOffset: 365,
        metadata: {
          carrier: "Acme Insurance Co.",
          policyNumber: "GL-2026-DEMO-001",
          limit: "$1,000,000 per occurrence / $2,000,000 aggregate",
          note: "Metadata only — no file uploaded in seed",
        },
      },
      {
        kind: "w9",
        title: "W-9 — HandyPro Demo Co.",
        metadata: {
          businessName: "HandyPro Demo Co.",
          note: "Metadata only — no file uploaded in seed; no EIN stored, so the W-9 form fill leaves EIN unfilled",
        },
      },
      {
        kind: "past_project",
        title: "Past project — Courthouse Lobby, City of Detroit (2025)",
        metadata: {
          client: "City of Detroit",
          value: 180000,
          year: 2025,
          description: "Lobby renovation including drywall, paint and flooring, phased while the building stayed open.",
        },
      },
      {
        kind: "reference",
        title: "Reference — Great Lakes Builders",
        metadata: {
          name: "Sam Whitaker",
          phone: "(616) 555-0140",
          email: "sam.whitaker@greatlakesbuilders.example",
          company: "Great Lakes Builders",
        },
      },
    ],
    bidTakeoffs: [
      {
        label: "Paint + primer (White Dove), lobby walls",
        quantity: 3,
        unit: "ea",
        priceBookKey: "paint-primer",
        notes: "Linked to the price book — snapshot price $185.00 each.",
      },
      {
        label: "Drywall patch and finish, lobby walls",
        quantity: 1200,
        unit: "sf",
        unitPrice: 0,
        notes: "Owner-supplied material — explicitly priced at $0.",
      },
      {
        label: "Remove and replace concrete curb",
        quantity: 250,
        unit: "lf",
        unitPrice: null,
        notes: "Price pending — awaiting supplier quote.",
      },
    ],
    bidChecklistItems: [
      {
        category: "bond",
        title: "Bid bond (5%)",
        detail: "5% bid bond required per solicitation §2 — bond on file.",
        status: "done",
      },
      {
        category: "insurance",
        title: "General liability insurance certificate",
        detail: "$1,000,000 per occurrence — certificate requested from Acme Insurance Co.",
        status: "pending",
      },
      {
        category: "bond",
        title: "Performance bond (100%)",
        detail: "Surety letter not yet received — blocked until the surety responds.",
        status: "blocked",
      },
    ],
    /** Phase 10C (receptionist + follow-up). `voiceNumber` is null: no
     * Twilio number exists, so Voice is honestly not_configured.
     * The calls are scenario rows with staff-entered summaries — the
     * transcript stays EMPTY (no real call took place, so no transcript
     * is fabricated). The runner closes the two completed calls through
     * the real completeCall: it bumps the caller profiles, logs the
     * emergency call on Marcus's client record, and creates the phone
     * lead for the unknown number. */
    receptionistSettings: {
      greetingName: "HandyPro Demo Co.",
      voicePersona: "warm, Southern manners — greets by name, never rushes",
      voiceNumber: null as string | null,
      businessHours: { open: "08:00", close: "17:00", days: ["Mon", "Tue", "Wed", "Thu", "Fri"] },
      afterHoursMessage:
        "Thanks for calling HandyPro Demo Co. Our office hours are Monday to Friday, 8am to 5pm. Please leave your number and we'll call you back.",
      emergencyKeywords: ["flood", "burst pipe", "no heat", "no water", "gas leak", "sewage", "fire", "emergency"],
      enabled: true,
      requireApprovalForAutomatedFollowUps: true,
    },
    receptionistCalls: [
      {
        callerNumber: "(313) 555-0142", // Marcus Johnson (clientIndex 0)
        clientIndex: 0 as number | null,
        classification: "emergency" as const,
        handledBy: "receptionist" as const,
        dayOffset: -1,
        hourUTC: 10,
        minuteUTC: 30,
        durationSeconds: 183 as number | null,
        summary:
          "Emergency call — burst pipe at the kitchen sink supply line, water pooling in the cabinet. Caller shut off the main. Flagged urgent.",
        notes: "Seeded scenario row — transcript empty (no real call took place).",
        details: [
          { fieldKey: "service_needed", fieldValue: "Burst pipe repair" },
          { fieldKey: "address", fieldValue: "1420 W Grand Blvd, Detroit, MI 48208" },
          { fieldKey: "callback_number", fieldValue: "3135550142" },
        ],
      },
      {
        callerNumber: "(313) 555-0177", // unknown number — becomes a phone lead
        clientIndex: null as number | null,
        classification: "new_lead" as const,
        handledBy: "receptionist" as const,
        dayOffset: -1,
        hourUTC: 14,
        minuteUTC: 5,
        durationSeconds: 96 as number | null,
        summary:
          "New lead — caller asked about replacing a kitchen faucet and wanted a price range. Left a callback number.",
        notes: "Seeded scenario row — transcript empty (no real call took place).",
        details: [
          { fieldKey: "service_needed", fieldValue: "Kitchen faucet replacement" },
          { fieldKey: "callback_number", fieldValue: "3135550177" },
        ],
      },
      {
        callerNumber: "(313) 555-0188", // unknown number — missed, no details
        clientIndex: null as number | null,
        classification: "unknown" as const,
        handledBy: "missed" as const,
        dayOffset: 0,
        hourUTC: 9,
        minuteUTC: 15,
        durationSeconds: null as number | null,
        summary: null as string | null,
        notes: null as string | null,
        details: [] as Array<{ fieldKey: string; fieldValue: string }>,
      },
    ],
    /** Outbound follow-ups. The runner builds each with the real
     * draftFollowUp, then moves it to its seeded status with the real
     * gate functions (approve / decline) or a direct status set for
     * pending_approval. NONE is ever 'sent': no message was ever
     * actually delivered. */
    outboundMessages: [
      {
        kind: "estimate_followup" as const,
        channel: "email" as const,
        target: { clientIndex: 1 as number | null, estimateIndex: 1 as number | null, serviceRequestIndex: null as number | null },
        status: "draft" as const,
      },
      {
        kind: "appointment_reminder" as const,
        channel: "email" as const,
        target: { clientIndex: 6 as number | null, estimateIndex: null as number | null, serviceRequestIndex: 6 as number | null },
        status: "pending_approval" as const,
      },
      {
        kind: "review_request" as const,
        channel: "email" as const,
        target: { clientIndex: 0 as number | null, estimateIndex: null as number | null, serviceRequestIndex: 0 as number | null },
        status: "approved" as const,
      },
      {
        kind: "past_customer_checkin" as const,
        channel: "email" as const,
        target: { clientIndex: 0 as number | null, estimateIndex: null as number | null, serviceRequestIndex: null as number | null },
        status: "declined" as const,
      },
    ],
  };
}

/** Resolve a recurring service's nextServiceDate from its definition. */
export function recurringNextServiceDate(now: Date, r: SeedData["recurring"][number]): Date {
  if (r.nextServiceDayOffset === "today-start") return startOfToday(now);
  return atDay(now, r.nextServiceDayOffset, 9, 0);
}

/**
 * Phase 8 — business 2: "Harbor City Handyman" (Grand Rapids).
 * Small on purpose: 1 owner + 1 tech, 3 clients, 3 jobs, 2 invoices,
 * 1 estimate, 1 portal account. The seed runner inserts it with
 * businessId 2 after the business-1 data. Field shapes mirror SeedData
 * (client/request/invoice/estimate entries) but are a standalone literal
 * so business 1 stays untouched.
 */
export const BUSINESS_2 = {
  business: {
    name: "Harbor City Handyman",
    slug: "harbor-city-handyman",
    timezone: "America/New_York",
    plan: "trial" as const,
    status: "trialing" as const,
  },
  businessSettings: {
    businessName: "Harbor City Handyman",
    phone: "(616) 555-0200",
    email: "hello@harborcity.handyman",
    address: "250 Monroe Ave NW, Grand Rapids, MI 49503",
    taxRate: "6.00",
    currency: "USD",
    timezone: "America/New_York",
    workingHoursStart: "08:00",
    workingHoursEnd: "18:00",
    defaultLabourRate: "60.00",
  },
  categories: [
    { name: "Plumbing", description: "Leaks, fixtures, drains and water heaters", icon: "wrench", color: "#2563EB" },
    { name: "Electrical", description: "Panels, outlets, lighting and wiring", icon: "zap", color: "#F59E0B" },
    { name: "Carpentry", description: "Decks, trim, doors and wood repair", icon: "hammer", color: "#92400E" },
    { name: "Painting", description: "Interior and exterior painting", icon: "paintbrush", color: "#7C3AED" },
    { name: "Drywall", description: "Drywall repair, patching and finishing", icon: "layers", color: "#64748B" },
    { name: "General Repairs", description: "Yard work, handyman jobs and odd repairs", icon: "tool", color: "#059669" },
  ],
  owner: { openId: "demo-owner-2", name: "Harbor City Owner", email: "owner2@demo.handyman", role: "owner" as const },
  technicianUser: { openId: "demo-tech-2-1", name: "Miguel Santos", email: "tech2-1@demo.handyman", role: "technician" as const },
  technician: {
    name: "Miguel Santos",
    email: "tech2-1@demo.handyman",
    phone: "(616) 555-0211",
    skills: ["Plumbing", "General Repairs"],
    certifications: [] as string[],
    status: "available" as const,
    hourlyRate: "60.00",
    rating: "4.80",
  },
  clients: [
    { name: "Maya Chen", email: "maya.chen@example.com", phone: "(616) 555-0221", address: "12 Fulton St E", city: "Grand Rapids", state: "MI", zipCode: "49503", notes: "Harbor City client" },
    { name: "Dan Whitaker", email: "dan.whitaker@example.com", phone: "(616) 555-0222", address: "88 Wealthy St SE", city: "Grand Rapids", state: "MI", zipCode: "49506", notes: "" },
    { name: "Rosa Delgado", email: "rosa.delgado@example.com", phone: "(616) 555-0223", address: "301 Cherry St SE", city: "Grand Rapids", state: "MI", zipCode: "49503", notes: "" },
  ],
  /** Portal accounts reference clients by index into `clients`. */
  portalClientIndexes: [0],
  requests: [
    { clientIndex: 0, categoryIndex: 0, title: "Fix leaking kitchen faucet", description: "Kitchen faucet drips constantly", status: "completed" as const, priority: "medium" as const, technicianIndex: 0, dayOffset: -2, startTime: "09:00", endTime: "10:30", estimatedCost: "180.00", actualCost: "180.00", notes: null as string | null, completionNotes: "Replaced cartridge." },
    { clientIndex: 1, categoryIndex: 1, title: "Install ceiling fan in bedroom", description: "Replace light fixture with ceiling fan", status: "scheduled" as const, priority: "medium" as const, technicianIndex: 0, dayOffset: 1, startTime: "10:00", endTime: "12:00", estimatedCost: "220.00", actualCost: null as string | null, notes: null as string | null, completionNotes: null as string | null },
    { clientIndex: 2, categoryIndex: 5, title: "Repair back deck boards", description: "Three deck boards rotted", status: "new" as const, priority: "low" as const, technicianIndex: null as number | null, dayOffset: null as number | null, startTime: null as string | null, endTime: null as string | null, estimatedCost: "350.00", actualCost: null as string | null, notes: null as string | null, completionNotes: null as string | null },
  ],
  invoices: [
    { invoiceNumber: "INV-HC-0001", clientIndex: 0, requestIndex: 0, items: [{ description: "Faucet cartridge + labour", quantity: 1, unitPrice: 180, total: 180 }], status: "paid" as const, dueDayOffset: 7, paidDayOffset: -1, paidHourUTC: 15, notes: "Harbor City demo invoice." },
    { invoiceNumber: "INV-HC-0002", clientIndex: 1, requestIndex: 1, items: [{ description: "Ceiling fan install", quantity: 1, unitPrice: 220, total: 220 }], status: "sent" as const, dueDayOffset: 14, paidDayOffset: null as number | null, paidHourUTC: 15, notes: "" },
  ],
  /** One payment per paid invoice. */
  paymentMethods: ["credit_card" as const],
  estimate: {
    estimateNumber: "EST-HC-0001",
    clientIndex: 2,
    categoryIndex: 5,
    title: "Deck board repair",
    propertyType: "residential" as const,
    propertyAddress: null as string | null,
    poNumber: null as string | null,
    billingContact: null as string | null,
    items: [{ description: "Replace 3 deck boards", quantity: 3, unitPrice: 85 }],
    discountAmount: 0,
    taxRatePct: 6,
    depositAmount: 0,
    status: "sent" as const,
    sentDayOffset: 0,
    viewedDayOffset: null as number | null,
    respondedDayOffset: null as number | null,
    expiryDayOffset: 14,
    convertedRequestIndex: null as number | null,
    terms: "Net 14.",
    internalNotes: null as string | null,
    customerNotes: null as string | null,
  },
  /** Phase 10A (bid board) — trial-appropriate smaller values. Bonding
   * limits are whole DOLLARS. No seeded opportunities for business 2. */
  bidProfile: {
    licenseTypes: ["residential builder"],
    bondingCapacity: 100000,
    bondingSingleLimit: 50000,
    serviceStates: ["MI"],
    serviceRadiusMiles: 50,
    keywords: ["remodel", "renovation", "plumbing"],
    excludedKeywords: ["asbestos abatement"],
  },
  /** Phase 10B — business 2 gets one metadata-only company doc and
   * nothing else (no opportunities, no packet). */
  bidCompanyDocs: [
    {
      kind: "insurance_cert" as const,
      title: "General Liability Insurance — Harbor Mutual",
      expiresDayOffset: 300,
      metadata: {
        carrier: "Harbor Mutual",
        policyNumber: "GL-2026-HC-001",
        limit: "$1,000,000 per occurrence",
        note: "Metadata only — no file uploaded in seed",
      },
    },
  ],
};
