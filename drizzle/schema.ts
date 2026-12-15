import { int, mysqlEnum, mysqlTable, text, timestamp, varchar, decimal, boolean, json, uniqueIndex, index, primaryKey, type AnyMySqlColumn } from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow.
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  passwordHash: varchar("passwordHash", { length: 255 }),
  // Staff password reset (mirrors portalAccounts): raw token is emailed,
  // only its scrypt hash is stored; single-use, 1-hour expiry.
  resetTokenHash: varchar("resetTokenHash", { length: 255 }),
  resetTokenExpiresAt: timestamp("resetTokenExpiresAt"),
  // Bumped on password reset to revoke outstanding session JWTs.
  tokenVersion: int("tokenVersion").default(0).notNull(),
  loginMethod: varchar("loginMethod", { length: 64 }),
  businessId: int("businessId"),
  isActive: boolean("isActive").default(true).notNull(),
  role: mysqlEnum("role", ["user", "admin", "technician", "customer", "owner", "office", "platform_admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
}, (table) => [uniqueIndex("users_email_unique").on(table.email)]);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Clients table - stores customer/client information
 */
export const clients = mysqlTable("clients", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 20 }),
  address: text("address"),
  city: varchar("city", { length: 100 }),
  state: varchar("state", { length: 50 }),
  zipCode: varchar("zipCode", { length: 20 }),
  notes: text("notes"),
  // Phase 5 (CRM): free-form segment, e.g. residential / commercial / vip.
  segment: varchar("segment", { length: 50 }),
  totalJobs: int("totalJobs").default(0).notNull(),
  totalSpent: decimal("totalSpent", { precision: 10, scale: 2 }).default("0.00").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("clients_businessId_idx").on(table.businessId)],
);

export type Client = typeof clients.$inferSelect;
export type InsertClient = typeof clients.$inferInsert;

/**
 * Phase 5 (CRM) — client properties, tags, notes, leads, communications,
 * reviews. A client has one address on the clients row (their primary
 * contact address) plus any number of properties here; `isPrimary`
 * marks the main service property.
 */
export const clientProperties = mysqlTable("clientProperties", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  clientId: int("clientId").notNull().references(() => clients.id),
  label: varchar("label", { length: 255 }).notNull(),
  address: text("address"),
  city: varchar("city", { length: 100 }),
  state: varchar("state", { length: 50 }),
  zipCode: varchar("zipCode", { length: 20 }),
  // Free-form property type, e.g. "house", "duplex" (staff-entered).
  propertyType: varchar("propertyType", { length: 100 }),
  isPrimary: boolean("isPrimary").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("clientProperties_businessId_idx").on(table.businessId)],
);

export type ClientProperty = typeof clientProperties.$inferSelect;
export type InsertClientProperty = typeof clientProperties.$inferInsert;

export const clientTags = mysqlTable("clientTags", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  color: varchar("color", { length: 20 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("clientTags_businessId_idx").on(table.businessId), uniqueIndex("clientTags_business_name_unique").on(table.businessId, table.name)],
);

export type ClientTag = typeof clientTags.$inferSelect;
export type InsertClientTag = typeof clientTags.$inferInsert;

export const clientTagLinks = mysqlTable(
  "clientTagLinks",
  {
    id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
    clientId: int("clientId").notNull().references(() => clients.id),
    tagId: int("tagId").notNull().references(() => clientTags.id),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("clientTagLinks_client_tag_unique").on(table.clientId, table.tagId), index("clientTagLinks_businessId_idx").on(table.businessId)],
);

export type ClientTagLink = typeof clientTagLinks.$inferSelect;
export type InsertClientTagLink = typeof clientTagLinks.$inferInsert;

export const clientNotes = mysqlTable("clientNotes", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  clientId: int("clientId").notNull().references(() => clients.id),
  authorUserId: int("authorUserId"),
  body: text("body").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("clientNotes_businessId_idx").on(table.businessId)],
);

export type ClientNote = typeof clientNotes.$inferSelect;
export type InsertClientNote = typeof clientNotes.$inferInsert;

/**
 * Lead pipeline. `source` is where the enquiry came from: the public
 * booking form, the customer portal request form, or a manual staff
 * entry. `preferredTimeWindow` is free-form as entered ("morning",
 * "09:00-11:00"); leads.convert parses an HH:MM(-HH:MM) window into
 * the created job's scheduled times and keeps anything else in notes.
 */
export const leads = mysqlTable("leads", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  // Phase 9 — "instant_quote" is the source for leads created by a
  // public instant-quote submission (instantQuotes.submit). It is NOT a
  // booking: hasBookingLead() still counts only source "booking", so an
  // instant quote never completes the onboarding firstBooking step.
  // Phase 10C — "phone" is the source for leads created by the AI
  // receptionist from an inbound call (receptionist.completeCall).
  // Like instant_quote, a phone lead never completes firstBooking.
  // Phase 10D — "bid" is the source for leads created from a bid
  // board opportunity (pipeline.ensureBidLead). A bid lead never
  // completes firstBooking either.
  source: mysqlEnum("source", ["booking", "portal", "manual", "instant_quote", "phone", "bid"]).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 20 }),
  serviceCategoryId: int("serviceCategoryId"),
  message: text("message"),
  preferredDate: timestamp("preferredDate"),
  preferredTimeWindow: varchar("preferredTimeWindow", { length: 50 }),
  // Phase 10D — the pipeline stages for the bid/contract flow are
  // expressed on this same enum (no parallel pipeline table):
  // "bid" = a lead created from a bid opportunity being pursued;
  // "contract" = the bid was won / an estimate was approved / a job
  // was created from the bid; "completed" = that job is done. The
  // forward order is new < contacted < quoted < bid < contract <
  // won < completed; "lost" is terminal. See server/pipeline.ts.
  status: mysqlEnum("status", ["new", "contacted", "quoted", "bid", "contract", "won", "completed", "lost"]).default("new").notNull(),
  clientId: int("clientId"),
  serviceRequestId: int("serviceRequestId"),
  estimateId: int("estimateId"),
  // Phase 10D — the bid opportunity this lead came from (source
  // "bid" only). One lead per opportunity per business: enforced in
  // pipeline.ensureBidLead, not by a unique index (a lead may be
  // unlinked and re-linked by staff action without a DB error).
  bidOpportunityId: int("bidOpportunityId").references(() => bidOpportunities.id),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("leads_businessId_idx").on(table.businessId)],
);

export type Lead = typeof leads.$inferSelect;
export type InsertLead = typeof leads.$inferInsert;

/**
 * Per-client communication history. Every automated message is logged
 * here (estimate send/remind, invoice deliver, appointment reminders,
 * reschedules, review requests) — status "queued" with an honest note
 * while no email/SMS provider exists (Phase 7). Portal messages from
 * the customer are direction "inbound", channel "portal".
 */
export const clientCommunications = mysqlTable("clientCommunications", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  // Owned by the client: deleting a client removes its communication
  // history (ON DELETE CASCADE). Without this, any test or admin flow
  // that deletes a client while history rows exist fails on the FK
  // (Phase 5 follow-up: invoice-pdf-delivery + scheduler-push-dashboard
  // cleanups hit exactly that).
  clientId: int("clientId").notNull().references(() => clients.id, { onDelete: "cascade" }),
  channel: mysqlEnum("channel", ["email", "sms", "push", "portal", "phone"]).notNull(),
  direction: mysqlEnum("direction", ["outbound", "inbound"]).notNull(),
  subject: varchar("subject", { length: 255 }),
  body: text("body").notNull(),
  relatedType: varchar("relatedType", { length: 50 }),
  relatedId: int("relatedId"),
  status: mysqlEnum("status", ["queued", "sent", "delivered", "failed"]).default("queued").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("clientCommunications_businessId_idx").on(table.businessId)],
);

export type ClientCommunication = typeof clientCommunications.$inferSelect;
export type InsertClientCommunication = typeof clientCommunications.$inferInsert;

/** Customer reviews, submitted from the portal for completed jobs. One review per job. */
export const clientReviews = mysqlTable(
  "clientReviews",
  {
    id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
    clientId: int("clientId").notNull().references(() => clients.id),
    serviceRequestId: int("serviceRequestId").notNull().references(() => serviceRequests.id),
    rating: int("rating").notNull(),
    feedback: text("feedback"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [uniqueIndex("clientReviews_job_unique").on(table.serviceRequestId), index("clientReviews_businessId_idx").on(table.businessId)],
);

export type ClientReview = typeof clientReviews.$inferSelect;
export type InsertClientReview = typeof clientReviews.$inferInsert;

/**
 * Portal accounts table - customer-portal credentials (Phase 0).
 * Separate from staff `users`: a portal account belongs to one client and
 * can only ever access that client's own requests/invoices via the portal
 * router. Passwords and reset tokens are stored as scrypt hashes only.
 */
export const portalAccounts = mysqlTable("portalAccounts", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  clientId: int("clientId").notNull().unique().references(() => clients.id),
  email: varchar("email", { length: 320 }).notNull().unique(),
  passwordHash: varchar("passwordHash", { length: 255 }).notNull(),
  resetTokenHash: varchar("resetTokenHash", { length: 255 }),
  resetExpiresAt: timestamp("resetExpiresAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("portalAccounts_businessId_idx").on(table.businessId)],
);

export type PortalAccount = typeof portalAccounts.$inferSelect;
export type InsertPortalAccount = typeof portalAccounts.$inferInsert;

/**
 * Technicians table - stores technician/worker information
 */
export const technicians = mysqlTable("technicians", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  userId: int("userId"),
  name: varchar("name", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 20 }),
  avatar: text("avatar"),
  skills: json("skills").$type<string[]>(),
  certifications: json("certifications").$type<string[]>(),
  status: mysqlEnum("status", ["available", "on_job", "off_duty", "break"]).default("available").notNull(),
  currentLatitude: decimal("currentLatitude", { precision: 10, scale: 8 }),
  currentLongitude: decimal("currentLongitude", { precision: 11, scale: 8 }),
  lastLocationUpdate: timestamp("lastLocationUpdate"),
  currentJobId: int("currentJobId"),
  hourlyRate: decimal("hourlyRate", { precision: 8, scale: 2 }),
  completedJobs: int("completedJobs").default(0).notNull(),
  rating: decimal("rating", { precision: 3, scale: 2 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("technicians_businessId_idx").on(table.businessId)],
);

export type Technician = typeof technicians.$inferSelect;
export type InsertTechnician = typeof technicians.$inferInsert;

/**
 * Service categories table
 */
export const serviceCategories = mysqlTable("serviceCategories", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  icon: varchar("icon", { length: 50 }),
  color: varchar("color", { length: 20 }),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("serviceCategories_businessId_idx").on(table.businessId)],
);

export type ServiceCategory = typeof serviceCategories.$inferSelect;
export type InsertServiceCategory = typeof serviceCategories.$inferInsert;

/**
 * Service requests table - main job/work order tracking
 */
export const serviceRequests = mysqlTable("serviceRequests", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  clientId: int("clientId").notNull(),
  categoryId: int("categoryId"),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  status: mysqlEnum("status", ["new", "scheduled", "in_progress", "completed", "cancelled"]).default("new").notNull(),
  priority: mysqlEnum("priority", ["low", "medium", "high", "urgent"]).default("medium").notNull(),
  technicianId: int("technicianId"),
  scheduledDate: timestamp("scheduledDate"),
  scheduledStartTime: varchar("scheduledStartTime", { length: 10 }),
  scheduledEndTime: varchar("scheduledEndTime", { length: 10 }),
  actualStartTime: timestamp("actualStartTime"),
  actualEndTime: timestamp("actualEndTime"),
  estimatedCost: decimal("estimatedCost", { precision: 10, scale: 2 }),
  actualCost: decimal("actualCost", { precision: 10, scale: 2 }),
  address: text("address"),
  latitude: decimal("latitude", { precision: 10, scale: 8 }),
  longitude: decimal("longitude", { precision: 11, scale: 8 }),
  photos: json("photos").$type<string[]>(),
  notes: text("notes"),
  customerNotes: text("customerNotes"),
  completionNotes: text("completionNotes"),
  // Phase 3 (field operations): free-form materials used on the job,
  // recorded by the technician on site.
  materialsUsed: text("materialsUsed"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("serviceRequests_businessId_idx").on(table.businessId)],
);

export type ServiceRequest = typeof serviceRequests.$inferSelect;
export type InsertServiceRequest = typeof serviceRequests.$inferInsert;

/**
 * Job time entries (Phase 3) — clock-in / pause / resume / clock-out
 * events for one service request. The state machine lives in the router
 * (timeTracking.*): entries are append-only history, `correct` (admin
 * only) is the only mutation. `technicianId` is the technician who
 * performed the action; it is null only when an admin records time on a
 * job with no technician assigned.
 */
export const jobTimeEntries = mysqlTable("jobTimeEntries", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  jobId: int("jobId").notNull().references(() => serviceRequests.id),
  technicianId: int("technicianId"),
  type: mysqlEnum("type", ["clock_in", "pause", "resume", "clock_out"]).notNull(),
  at: timestamp("at").notNull(),
  note: text("note"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("jobTimeEntries_businessId_idx").on(table.businessId)],
);

export type JobTimeEntry = typeof jobTimeEntries.$inferSelect;
export type InsertJobTimeEntry = typeof jobTimeEntries.$inferInsert;

/**
 * Job checklist items (Phase 3) — per-job task list. `required` items
 * gate completion: a job cannot move to "completed" while any required
 * item is undone (see requests.update). `doneBy` is the staff user id
 * that ticked the item.
 */
export const jobChecklistItems = mysqlTable("jobChecklistItems", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  jobId: int("jobId").notNull().references(() => serviceRequests.id),
  label: varchar("label", { length: 255 }).notNull(),
  required: boolean("required").default(false).notNull(),
  done: boolean("done").default(false).notNull(),
  doneBy: int("doneBy"),
  doneAt: timestamp("doneAt"),
  sortOrder: int("sortOrder").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("jobChecklistItems_businessId_idx").on(table.businessId)],
);

export type JobChecklistItem = typeof jobChecklistItems.$inferSelect;
export type InsertJobChecklistItem = typeof jobChecklistItems.$inferInsert;

/**
 * Job photos (Phase 3) — one row per uploaded photo. The file itself
 * lives on local disk under uploads/job-photos/ (see server/jobPhotos.ts);
 * `storageKey` is the file name, `url` is the API-served path
 * (/api/uploads/<storageKey>). No Forge/object storage is configured in
 * this environment, so local files are the storage until Phase 7 adds a
 * provider — the row shape (storageKey + url) is provider-agnostic and
 * can be re-pointed without changing the API.
 */
export const jobPhotos = mysqlTable("jobPhotos", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  jobId: int("jobId").notNull().references(() => serviceRequests.id),
  storageKey: varchar("storageKey", { length: 255 }).notNull(),
  url: text("url").notNull(),
  caption: text("caption"),
  stage: mysqlEnum("stage", ["before", "during", "after"]).notNull(),
  uploadedBy: int("uploadedBy").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("jobPhotos_businessId_idx").on(table.businessId)],
);

export type JobPhoto = typeof jobPhotos.$inferSelect;
export type InsertJobPhoto = typeof jobPhotos.$inferInsert;

/**
 * Job signatures (Phase 3) — customer sign-off captured on site. The app
 * captures strokes as SVG (react-native-svg); `signatureData` holds that
 * SVG markup, NOT a PNG. A signature is required before a job can move
 * to "completed" (see requests.update). Only the latest signature per
 * job is surfaced by jobSignatures.getByJob; older rows are kept as
 * history (re-signing adds a row, it never overwrites).
 */
export const jobSignatures = mysqlTable("jobSignatures", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  jobId: int("jobId").notNull().references(() => serviceRequests.id),
  signerName: varchar("signerName", { length: 255 }).notNull(),
  signatureData: text("signatureData").notNull(),
  signedAt: timestamp("signedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("jobSignatures_businessId_idx").on(table.businessId)],
);

export type JobSignature = typeof jobSignatures.$inferSelect;
export type InsertJobSignature = typeof jobSignatures.$inferInsert;

/**
 * Invoices table
 */
export const invoices = mysqlTable("invoices", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  invoiceNumber: varchar("invoiceNumber", { length: 50 }).notNull(),
  clientId: int("clientId").notNull(),
  serviceRequestId: int("serviceRequestId"),
  items: json("items").$type<{ description: string; quantity: number; unitPrice: number; total: number }[]>(),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  taxRate: decimal("taxRate", { precision: 5, scale: 2 }).default("0.00").notNull(),
  taxAmount: decimal("taxAmount", { precision: 10, scale: 2 }).default("0.00").notNull(),
  total: decimal("total", { precision: 10, scale: 2 }).notNull(),
  status: mysqlEnum("status", ["draft", "sent", "paid", "overdue", "cancelled"]).default("draft").notNull(),
  dueDate: timestamp("dueDate"),
  paidAt: timestamp("paidAt"),
  // Phase 2 (Stripe): amount actually collected against this invoice.
  // balanceDue is derived (total - amountPaid) and never stored, so a
  // partial / deposit payment can never desync it from the payments rows.
  // Status is NOT overloaded for partial payment: a partially paid invoice
  // stays "sent"/"overdue" until amountPaid >= total, when it flips paid.
  amountPaid: decimal("amountPaid", { precision: 10, scale: 2 }).default("0.00").notNull(),
  // Deposit requested on this invoice: a fixed amount, or a percentage of
  // the total (percentage wins when both are set). Both default to "off".
  depositAmount: decimal("depositAmount", { precision: 10, scale: 2 }).default("0.00").notNull(),
  depositPercentage: decimal("depositPercentage", { precision: 5, scale: 2 }).default("0.00").notNull(),
  // Phase 9 (financing affordance): staff-marked eligibility for a
  // financing offer. No provider exists — this is a flag only, never an
  // offer or terms. See server/phase9Router.ts (finance.*).
  financeEligible: boolean("financeEligible").default(false).notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("invoices_businessId_idx").on(table.businessId), uniqueIndex("invoices_business_number_unique").on(table.businessId, table.invoiceNumber)],
);

export type Invoice = typeof invoices.$inferSelect;
export type InsertInvoice = typeof invoices.$inferInsert;

/**
 * Payments table
 */
export const payments = mysqlTable("payments", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  invoiceId: int("invoiceId").notNull(),
  clientId: int("clientId").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: mysqlEnum("method", ["cash", "credit_card", "debit_card", "check", "bank_transfer", "digital_wallet"]).notNull(),
  transactionId: varchar("transactionId", { length: 100 }),
  status: mysqlEnum("status", ["pending", "completed", "failed", "refunded"]).default("pending").notNull(),
  notes: text("notes"),
  processedAt: timestamp("processedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  // Phase 2 (Stripe): where the money actually came from. "stripe" rows
  // are gateway-verified (webhook is the source of truth for paid status);
  // "manual" rows are cash/cheque/bank transfer recorded by a staff member
  // and must never claim gateway verification.
  source: mysqlEnum("source", ["stripe", "manual"]).default("manual").notNull(),
  stripeCheckoutSessionId: varchar("stripeCheckoutSessionId", { length: 255 }),
  stripePaymentIntentId: varchar("stripePaymentIntentId", { length: 255 }),
  stripeChargeId: varchar("stripeChargeId", { length: 255 }),
  stripeCheckoutUrl: text("stripeCheckoutUrl"),
  // Manual-payment audit trail: which staff user recorded it, and when.
  // Gateway rows leave these null (Stripe is the audit trail there).
  recordedBy: int("recordedBy"),
  recordedAt: timestamp("recordedAt"),
  },
  (table) => [index("payments_businessId_idx").on(table.businessId)],
);

export type Payment = typeof payments.$inferSelect;
export type InsertPayment = typeof payments.$inferInsert;

/**
 * Invoice delivery queue/log (Phase 2).
 *
 * No email provider exists yet, so a "send" is recorded here as status
 * "queued" with a note saying so — the row is the honest record of what
 * happened, and a real provider (Phase 7) flips queued rows to "sent"
 * and stamps sentAt. One row per delivery attempt: re-sends and
 * reminders add rows, they never overwrite. `pdfReference` names the
 * generated PDF (e.g. "INV-000123.pdf") — the PDF bytes are generated
 * on demand by server/invoicePdf.ts, not stored in the DB.
 */
export const invoiceDeliveries = mysqlTable("invoiceDeliveries", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  invoiceId: int("invoiceId").notNull(),
  channel: mysqlEnum("channel", ["email"]).default("email").notNull(),
  type: mysqlEnum("type", ["invoice", "reminder", "receipt"]).default("invoice").notNull(),
  status: mysqlEnum("status", ["queued", "sent", "failed"]).default("queued").notNull(),
  recipient: varchar("recipient", { length: 320 }),
  subject: varchar("subject", { length: 255 }),
  note: text("note"),
  error: text("error"),
  pdfReference: varchar("pdfReference", { length: 100 }),
  sentAt: timestamp("sentAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("invoiceDeliveries_businessId_idx").on(table.businessId)],
);

export type InvoiceDelivery = typeof invoiceDeliveries.$inferSelect;
export type InsertInvoiceDelivery = typeof invoiceDeliveries.$inferInsert;

/**
 * Payment receipts (Phase 2). One row per completed payment, created
 * exactly once from the payment-completion path (notifyPaymentConfirmation)
 * — the row is also the idempotency key that stops a retried completion
 * from double-counting the client's totalSpent. A receipt is a record
 * referencing the payment + invoice; its PDF is generated on demand by
 * server/invoicePdf.ts (generateReceiptPdf).
 */
export const invoiceReceipts = mysqlTable("invoiceReceipts", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  receiptNumber: varchar("receiptNumber", { length: 50 }).notNull(),
  invoiceId: int("invoiceId").notNull(),
  paymentId: int("paymentId").notNull().unique(),
  clientId: int("clientId").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: varchar("method", { length: 50 }).notNull(),
  issuedAt: timestamp("issuedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("invoiceReceipts_businessId_idx").on(table.businessId), uniqueIndex("invoiceReceipts_business_number_unique").on(table.businessId, table.receiptNumber)],
);

export type InvoiceReceipt = typeof invoiceReceipts.$inferSelect;
export type InsertInvoiceReceipt = typeof invoiceReceipts.$inferInsert;

/**
 * Stripe webhook events table (Phase 2) — idempotency log. Stripe retries
 * deliveries and replays events; a row is inserted for an event id BEFORE
 * it is applied, and the unique index makes a replay a no-op instead of a
 * second payment. Rows are never deleted (audit trail).
 */
export const stripeWebhookEvents = mysqlTable("stripeWebhookEvents", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId"),
  eventId: varchar("eventId", { length: 255 }).notNull().unique(),
  eventType: varchar("eventType", { length: 100 }).notNull(),
  processedAt: timestamp("processedAt").defaultNow().notNull(),
  },
  (table) => [index("stripeWebhookEvents_businessId_idx").on(table.businessId)],
);

export type StripeWebhookEvent = typeof stripeWebhookEvents.$inferSelect;
export type InsertStripeWebhookEvent = typeof stripeWebhookEvents.$inferInsert;

/**
 * Schedule slots — NON-JOB blocks on a technician's calendar (Phase 4).
 *
 * UNIFIED MODEL: jobs (serviceRequests with scheduledDate + start/end
 * time + technicianId) are the source of truth for job blocks; this
 * table holds only the non-job blocks layered on the same calendar:
 * break, time_off, meeting. The old "job" slot type is REMOVED — the
 * seed used to mirror every scheduled job into a job-type slot here,
 * which duplicated serviceRequests and drifted from it; no app code ever
 * read those rows. schedule.range returns jobs + these slots together.
 * `serviceRequestId` stays as a nullable legacy column (always null for
 * non-job blocks) so existing rows need no data migration beyond the
 * enum change; the router no longer accepts or writes it.
 */
export const scheduleSlots = mysqlTable("scheduleSlots", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  technicianId: int("technicianId").notNull(),
  serviceRequestId: int("serviceRequestId"),
  date: timestamp("date").notNull(),
  startTime: varchar("startTime", { length: 10 }).notNull(),
  endTime: varchar("endTime", { length: 10 }).notNull(),
  type: mysqlEnum("type", ["break", "time_off", "meeting"]).default("break").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("scheduleSlots_businessId_idx").on(table.businessId)],
);

export type ScheduleSlot = typeof scheduleSlots.$inferSelect;
export type InsertScheduleSlot = typeof scheduleSlots.$inferInsert;

/**
 * Business settings table
 */
export const businessSettings = mysqlTable("businessSettings", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  businessName: varchar("businessName", { length: 255 }),
  phone: varchar("phone", { length: 20 }),
  email: varchar("email", { length: 320 }),
  address: text("address"),
  logo: text("logo"),
  taxRate: decimal("taxRate", { precision: 5, scale: 2 }).default("0.00").notNull(),
  currency: varchar("currency", { length: 10 }).default("USD").notNull(),
  timezone: varchar("timezone", { length: 50 }).default("America/New_York").notNull(),
  // Phase 2 (Stripe): who bears card fees. "absorb" (default) = the
  // business eats the fee, no surcharge on the invoice. "pass_through" is
  // configurable but MUST NOT be enabled by default — surcharging is
  // regulated and Lord has not approved it.
  cardFeeHandling: mysqlEnum("cardFeeHandling", ["absorb", "pass_through"]).default("absorb").notNull(),
  // Default deposit requested on new invoices, as a percentage of the
  // total. 0 = off (default). Per-invoice depositAmount /
  // depositPercentage on the invoice override this.
  depositPercentage: decimal("depositPercentage", { precision: 5, scale: 2 }).default("0.00").notNull(),
  workingHoursStart: varchar("workingHoursStart", { length: 10 }).default("08:00").notNull(),
  workingHoursEnd: varchar("workingHoursEnd", { length: 10 }).default("18:00").notNull(),
  // Phase 2: days between overdue-payment reminders (0 = remind on every
  // daily scheduler tick while overdue). The scheduler queues one reminder
  // when an invoice first goes overdue, then again only after this many
  // days since the last reminder.
  overdueReminderDays: int("overdueReminderDays").default(7).notNull(),
  // Phase 6 (job costing): default billable labour rate ($/hour) used
  // when a technician has no per-technician hourlyRate. Null = no
  // default; labour cost then falls back to 0 and is flagged as
  // "unrated" in the margin response.
  defaultLabourRate: decimal("defaultLabourRate", { precision: 8, scale: 2 }),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("businessSettings_businessId_idx").on(table.businessId), uniqueIndex("businessSettings_business_unique").on(table.businessId)],
);

export type BusinessSettings = typeof businessSettings.$inferSelect;
export type InsertBusinessSettings = typeof businessSettings.$inferInsert;


/**
 * Notifications table - stores all notifications sent to users
 */
export const notifications = mysqlTable("notifications", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  recipientType: mysqlEnum("recipientType", ["technician", "client", "admin"]).notNull(),
  recipientId: int("recipientId").notNull(),
  type: mysqlEnum("type", ["job_assignment", "appointment_reminder", "payment_confirmation", "status_update", "general"]).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  relatedEntityType: varchar("relatedEntityType", { length: 50 }),
  relatedEntityId: int("relatedEntityId"),
  isRead: boolean("isRead").default(false).notNull(),
  readAt: timestamp("readAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("notifications_businessId_idx").on(table.businessId)],
);

export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = typeof notifications.$inferInsert;

/**
 * Notification preferences table - stores user notification settings
 */
export const notificationPreferences = mysqlTable("notificationPreferences", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  recipientType: mysqlEnum("recipientType", ["technician", "client", "admin"]).notNull(),
  recipientId: int("recipientId").notNull(),
  jobAssignments: boolean("jobAssignments").default(true).notNull(),
  appointmentReminders: boolean("appointmentReminders").default(true).notNull(),
  paymentConfirmations: boolean("paymentConfirmations").default(true).notNull(),
  statusUpdates: boolean("statusUpdates").default(true).notNull(),
  reminderHoursBefore: int("reminderHoursBefore").default(24).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("notificationPreferences_businessId_idx").on(table.businessId)],
);

export type NotificationPreferences = typeof notificationPreferences.$inferSelect;
export type InsertNotificationPreferences = typeof notificationPreferences.$inferInsert;

/**
 * Push tokens table - stores device push notification tokens
 */
export const pushTokens = mysqlTable("pushTokens", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  recipientType: mysqlEnum("recipientType", ["technician", "client", "admin"]).notNull(),
  recipientId: int("recipientId").notNull(),
  token: varchar("token", { length: 500 }).notNull(),
  platform: mysqlEnum("platform", ["ios", "android", "web"]).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("pushTokens_businessId_idx").on(table.businessId)],
);

export type PushToken = typeof pushTokens.$inferSelect;
export type InsertPushToken = typeof pushTokens.$inferInsert;


/**
 * Recurring services table - stores maintenance contracts and recurring service schedules
 */
export const recurringServices = mysqlTable("recurringServices", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  clientId: int("clientId").notNull(),
  categoryId: int("categoryId"),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  frequency: mysqlEnum("frequency", ["weekly", "biweekly", "monthly", "quarterly", "semiannually", "annually"]).notNull(),
  dayOfWeek: int("dayOfWeek"), // 0-6 for weekly, null for others
  dayOfMonth: int("dayOfMonth"), // 1-31 for monthly, null for others
  monthOfYear: int("monthOfYear"), // 1-12 for quarterly/semiannually/annually, null for others
  estimatedCost: decimal("estimatedCost", { precision: 10, scale: 2 }),
  address: text("address"),
  notes: text("notes"),
  status: mysqlEnum("status", ["active", "paused", "completed", "cancelled"]).default("active").notNull(),
  startDate: timestamp("startDate").notNull(),
  endDate: timestamp("endDate"),
  lastServiceDate: timestamp("lastServiceDate"),
  nextServiceDate: timestamp("nextServiceDate"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("recurringServices_businessId_idx").on(table.businessId)],
);

export type RecurringService = typeof recurringServices.$inferSelect;
export type InsertRecurringService = typeof recurringServices.$inferInsert;

/**
 * Recurring service instances table - tracks individual service requests generated from recurring schedules
 */
export const recurringServiceInstances = mysqlTable("recurringServiceInstances", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  recurringServiceId: int("recurringServiceId").notNull(),
  serviceRequestId: int("serviceRequestId"),
  scheduledDate: timestamp("scheduledDate").notNull(),
  status: mysqlEnum("status", ["pending", "scheduled", "completed", "skipped", "cancelled"]).default("pending").notNull(),
  completedAt: timestamp("completedAt"),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("recurringServiceInstances_businessId_idx").on(table.businessId)],
);

export type RecurringServiceInstance = typeof recurringServiceInstances.$inferSelect;
export type InsertRecurringServiceInstance = typeof recurringServiceInstances.$inferInsert;

/**
 * Counters table — concurrency-safe numbering (Phase 1).
 * One row per sequence (e.g. name "estimate"); the value is bumped inside
 * a transaction holding a row lock (SELECT ... FOR UPDATE), so two
 * simultaneous creates can never receive the same number. Do NOT copy
 * the invoice pattern (count rows) for new sequences.
 */
export const counters = mysqlTable("counters", {
  businessId: int("businessId").notNull(),
  name: varchar("name", { length: 64 }).notNull(),
  value: int("value").default(0).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("counters_businessId_idx").on(table.businessId), primaryKey({ columns: [table.businessId, table.name] })],
);

export type Counter = typeof counters.$inferSelect;
export type InsertCounter = typeof counters.$inferInsert;

/**
 * Estimates table (Phase 1) — quotes sent to clients.
 * Line items are validated JSON (same pattern as invoices.items); see
 * server/estimates.ts for the Zod schema and the money math. Optional
 * (add-on) items are stored with the rest but excluded from the totals.
 * Delivery is log/queue only until an email provider exists (Phase 2/7):
 * deliveryStatus "queued" + deliveryNote record that.
 */
export const estimates = mysqlTable("estimates", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  estimateNumber: varchar("estimateNumber", { length: 50 }).notNull(),
  clientId: int("clientId").notNull().references(() => clients.id),
  categoryId: int("categoryId"),
  title: varchar("title", { length: 255 }).notNull(),
  propertyAddress: text("propertyAddress"),
  propertyType: mysqlEnum("propertyType", ["residential", "commercial"]).default("residential").notNull(),
  poNumber: varchar("poNumber", { length: 100 }),
  billingContact: varchar("billingContact", { length: 255 }),
  lineItems: json("lineItems").$type<{ description: string; quantity: number; unitPrice: number; optional?: boolean; priceBookItemId?: number | null }[]>(),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  discountAmount: decimal("discountAmount", { precision: 10, scale: 2 }).default("0.00").notNull(),
  taxRate: decimal("taxRate", { precision: 5, scale: 2 }).default("0.00").notNull(),
  taxAmount: decimal("taxAmount", { precision: 10, scale: 2 }).default("0.00").notNull(),
  depositAmount: decimal("depositAmount", { precision: 10, scale: 2 }).default("0.00").notNull(),
  total: decimal("total", { precision: 10, scale: 2 }).notNull(),
  status: mysqlEnum("status", ["draft", "sent", "viewed", "approved", "declined", "expired", "converted"]).default("draft").notNull(),
  expiryDate: timestamp("expiryDate"),
  terms: text("terms"),
  internalNotes: text("internalNotes"),
  customerNotes: text("customerNotes"),
  sentAt: timestamp("sentAt"),
  viewedAt: timestamp("viewedAt"),
  respondedAt: timestamp("respondedAt"),
  // Phase 2 Step 0: durable home for the customer's response. Previously
  // the decline reason / change-request message survived only as free text
  // inside admin notification rows. Columns (not an events table): an
  // estimate has at most one decline and the staff need the latest change
  // request; earlier change requests remain in the notification history.
  declineReason: text("declineReason"),
  changeRequestMessage: text("changeRequestMessage"),
  changeRequestedAt: timestamp("changeRequestedAt"),
  // Phase 9 (financing affordance): staff-marked eligibility for a
  // financing offer. No provider exists — this is a flag only, never an
  // offer or terms. See server/phase9Router.ts (finance.*).
  financeEligible: boolean("financeEligible").default(false).notNull(),
  convertedServiceRequestId: int("convertedServiceRequestId").references(() => serviceRequests.id),
  deliveryStatus: varchar("deliveryStatus", { length: 50 }),
  deliveryNote: text("deliveryNote"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("estimates_businessId_idx").on(table.businessId), uniqueIndex("estimates_business_number_unique").on(table.businessId, table.estimateNumber)],
);

export type Estimate = typeof estimates.$inferSelect;
export type InsertEstimate = typeof estimates.$inferInsert;

/**
 * Price book (Phase 6) — a structured list of services and materials
 * with standard prices, labour rates and mark-ups, so pricing is
 * consistent across technicians. Estimate line items and estimate
 * templates may reference a row via `priceBookItemId` (stored in the
 * line-item JSON); the price is SNAPSHOTTED into the estimate's
 * unitPrice at creation, and re-resolved from the CURRENT price book
 * price whenever an estimate is created from a template — so a price
 * change flows into new quotes without editing templates one by one.
 * `labourRate` is the billable $/hour for a service item (null for
 * materials); `markupPercent` is the standard mark-up applied to a
 * material's cost (null when not applicable). `active=false` hides an
 * item from new quotes without deleting history that references it.
 */
export const priceBookItems = mysqlTable("priceBookItems", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  type: mysqlEnum("type", ["service", "material"]).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  unit: varchar("unit", { length: 50 }).default("each").notNull(),
  unitPrice: decimal("unitPrice", { precision: 10, scale: 2 }).notNull(),
  labourRate: decimal("labourRate", { precision: 8, scale: 2 }),
  markupPercent: decimal("markupPercent", { precision: 5, scale: 2 }),
  category: varchar("category", { length: 100 }),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("priceBookItems_businessId_idx").on(table.businessId)],
);

export type PriceBookItem = typeof priceBookItems.$inferSelect;
export type InsertPriceBookItem = typeof priceBookItems.$inferInsert;

/**
 * Job cost entries (Phase 6) — manual costs recorded against a job:
 * materials bought, other out-of-pocket costs. LABOUR is NOT stored
 * here: it is derived from Phase 3 time entries × the labour rate
 * (see server/reports.ts computeJobMargin), so time corrections flow
 * into margin automatically and labour can never double-count.
 * `totalCost` is stored (quantity × unitCost, computed by the caller)
 * so the row is self-contained for the accountant export.
 */
export const jobCostEntries = mysqlTable("jobCostEntries", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  jobId: int("jobId").notNull().references(() => serviceRequests.id),
  kind: mysqlEnum("kind", ["labour", "material", "other"]).notNull(),
  description: varchar("description", { length: 255 }).notNull(),
  quantity: decimal("quantity", { precision: 10, scale: 2 }).default("1.00").notNull(),
  unitCost: decimal("unitCost", { precision: 10, scale: 2 }).notNull(),
  totalCost: decimal("totalCost", { precision: 10, scale: 2 }).notNull(),
  technicianId: int("technicianId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("jobCostEntries_businessId_idx").on(table.businessId)],
);

export type JobCostEntry = typeof jobCostEntries.$inferSelect;
export type InsertJobCostEntry = typeof jobCostEntries.$inferInsert;

/**
 * Reusable estimate templates (Phase 1) — common jobs quoted repeatedly.
 */
export const estimateTemplates = mysqlTable("estimateTemplates", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  category: varchar("category", { length: 100 }),
  categoryId: int("categoryId"),
  lineItems: json("lineItems").$type<{ description: string; quantity: number; unitPrice: number; optional?: boolean; priceBookItemId?: number | null }[]>(),
  taxRate: decimal("taxRate", { precision: 5, scale: 2 }).default("0.00").notNull(),
  terms: text("terms"),
  customerNotes: text("customerNotes"),
  propertyType: mysqlEnum("propertyType", ["residential", "commercial"]).default("residential").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("estimateTemplates_businessId_idx").on(table.businessId)],
);

export type EstimateTemplate = typeof estimateTemplates.$inferSelect;
export type InsertEstimateTemplate = typeof estimateTemplates.$inferInsert;

/**
 * Phase 7 — integrations.
 *
 * Secrets (API keys, OAuth client secrets, tokens) live ONLY in process
 * env or, for OAuth refresh tokens, in `integrationTokens` — never in
 * `integrationSettings` and never committed. `integrationSettings` holds
 * the non-secret admin choices (enabled, sender identity, reminder lead
 * times, calendar id). Status is DERIVED, never stored as a claim:
 * "connected" is only ever reported after a successful live probe
 * (see server/integrations/service.ts); the stored lastTest* fields are
 * the audit trail of the most recent probe.
 */
export const integrationSettings = mysqlTable("integrationSettings", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  /** One row per integration: quickbooks | google_calendar | twilio | sendgrid | google_maps. */
  integration: varchar("integration", { length: 50 }).notNull().unique(),
  enabled: boolean("enabled").default(true).notNull(),
  senderName: varchar("senderName", { length: 255 }),
  senderEmail: varchar("senderEmail", { length: 320 }),
  senderPhone: varchar("senderPhone", { length: 20 }),
  /** Hours before an appointment the reminder goes out (default 24). */
  reminderLeadHours: int("reminderLeadHours"),
  /** Non-secret provider config as JSON, e.g. { calendarId, realmId }. */
  configJson: json("configJson").$type<Record<string, string>>(),
  lastTestAt: timestamp("lastTestAt"),
  /** "ok" | "failed" | null (never probed). */
  lastTestStatus: varchar("lastTestStatus", { length: 20 }),
  lastTestError: text("lastTestError"),
  /** Last time a live probe SUCCEEDED (the only basis for "live verified"). */
  liveVerifiedAt: timestamp("liveVerifiedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("integrationSettings_businessId_idx").on(table.businessId), uniqueIndex("integrationSettings_business_integration_unique").on(table.businessId, table.integration)],
);

export type IntegrationSettings = typeof integrationSettings.$inferSelect;
export type InsertIntegrationSettings = typeof integrationSettings.$inferInsert;

/** OAuth tokens for QuickBooks / Google. Refresh tokens are secrets: DB-only, never logged or returned by any router. */
export const integrationTokens = mysqlTable("integrationTokens", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  integration: varchar("integration", { length: 50 }).notNull(),
  accessToken: text("accessToken").notNull(),
  refreshToken: text("refreshToken"),
  tokenType: varchar("tokenType", { length: 50 }),
  expiresAt: timestamp("expiresAt"),
  scope: text("scope"),
  /** QuickBooks company (realm) id, when known. */
  realmId: varchar("realmId", { length: 100 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("integrationTokens_businessId_idx").on(table.businessId), uniqueIndex("integrationTokens_business_integration_unique").on(table.businessId, table.integration)],
);

export type IntegrationToken = typeof integrationTokens.$inferSelect;
export type InsertIntegrationToken = typeof integrationTokens.$inferInsert;

/**
 * Per-record sync state with an external provider (QuickBooks first;
 * the same shape serves any future provider). One row per
 * (integration, entityType, entityId). `providerId` is the id on the
 * provider side (e.g. the QuickBooks Invoice Id); `status` tracks the
 * last attempt honestly — a failed sync stays "failed" with the error
 * until a later attempt succeeds.
 */
export const integrationSyncState = mysqlTable(
  "integrationSyncState",
  {
    id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
    integration: varchar("integration", { length: 50 }).notNull(),
    entityType: varchar("entityType", { length: 50 }).notNull(),
    entityId: int("entityId").notNull(),
    providerId: varchar("providerId", { length: 100 }),
    status: mysqlEnum("status", ["pending", "synced", "failed"]).default("pending").notNull(),
    lastError: text("lastError"),
    attempts: int("attempts").default(0).notNull(),
    lastSyncedAt: timestamp("lastSyncedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [uniqueIndex("integrationSyncState_unique").on(table.businessId, table.integration, table.entityType, table.entityId), index("integrationSyncState_businessId_idx").on(table.businessId)],
);

export type IntegrationSyncState = typeof integrationSyncState.$inferSelect;
export type InsertIntegrationSyncState = typeof integrationSyncState.$inferInsert;

/**
 * Delivery-attempt log for provider messages (email via SendGrid, SMS
 * via Twilio). One row per attempt — re-sends add rows, never overwrite.
 * `invoiceDeliveries` stays the invoice-email queue/history; this table
 * is the provider-level log with the provider's message id so Twilio
 * delivery-status webhooks can update a row from "sent" to "delivered"
 * (or "failed"). Inbound SMS also lands here (direction "inbound") and
 * is mirrored to clientCommunications on the matched client record.
 */
export const messageDeliveries = mysqlTable("messageDeliveries", {
  id: int("id").autoincrement().primaryKey(),
  businessId: int("businessId").notNull(),
  channel: mysqlEnum("channel", ["email", "sms"]).notNull(),
  direction: mysqlEnum("direction", ["outbound", "inbound"]).default("outbound").notNull(),
  clientId: int("clientId").references(() => clients.id, { onDelete: "cascade" }),
  relatedType: varchar("relatedType", { length: 50 }),
  relatedId: int("relatedId"),
  provider: varchar("provider", { length: 50 }).notNull(),
  providerMessageId: varchar("providerMessageId", { length: 100 }),
  status: mysqlEnum("status", ["queued", "sent", "delivered", "failed"]).default("queued").notNull(),
  recipient: varchar("recipient", { length: 320 }),
  subject: varchar("subject", { length: 255 }),
  body: text("body").notNull(),
  error: text("error"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("messageDeliveries_businessId_idx").on(table.businessId)],
);

export type MessageDelivery = typeof messageDeliveries.$inferSelect;
export type InsertMessageDelivery = typeof messageDeliveries.$inferInsert;

/**
 * Phase 8 — businesses (tenants). One row per HandyPro customer
 * business. Every business-data row in every other table carries the
 * owning businessId; users.businessId NULL means platform admin only.
 * Access rule: status trialing|active|past_due (past_due only while
 * graceEndsAt is in the future) may use the product; suspended|
 * cancelled|past_due-past-grace are blocked in the tRPC middleware.
 */
export const businesses = mysqlTable(
  "businesses",
  {
    id: int("id").autoincrement().primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull().unique(),
    logo: text("logo"),
    timezone: varchar("timezone", { length: 50 }).default("America/New_York").notNull(),
    plan: mysqlEnum("plan", ["trial", "starter", "pro"]).default("trial").notNull(),
    status: mysqlEnum("status", ["trialing", "active", "past_due", "suspended", "cancelled"])
      .default("trialing")
      .notNull(),
    trialEndsAt: timestamp("trialEndsAt"),
    graceEndsAt: timestamp("graceEndsAt"),
    stripeCustomerId: varchar("stripeCustomerId", { length: 100 }),
    stripeSubscriptionId: varchar("stripeSubscriptionId", { length: 100 }),
    stripePriceId: varchar("stripePriceId", { length: 100 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("businesses_slug_idx").on(table.slug)],
);

export type Business = typeof businesses.$inferSelect;
export type InsertBusiness = typeof businesses.$inferInsert;

/**
 * Phase 8 — team invitations. tokenHash is the scrypt hash of the
 * one-time invite token; the raw token is returned to the inviter ONCE
 * (no email provider exists) and never persisted.
 */
export const invitations = mysqlTable(
  "invitations",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    email: varchar("email", { length: 320 }).notNull(),
    role: mysqlEnum("role", ["owner", "admin", "office", "technician"]).default("office").notNull(),
    tokenHash: varchar("tokenHash", { length: 255 }).notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    acceptedAt: timestamp("acceptedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("invitations_businessId_idx").on(table.businessId)],
);

export type Invitation = typeof invitations.$inferSelect;
export type InsertInvitation = typeof invitations.$inferInsert;

/**
 * Phase 8 — audit log. One row per tenant-affecting action (signup,
 * invite/accept, role change, deactivate/reactivate, plan change,
 * subscription events, export/delete, platform actions). details is
 * free-form JSON; never put secrets in it.
 */
export const auditLog = mysqlTable(
  "auditLog",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId"),
    actorUserId: int("actorUserId"),
    action: varchar("action", { length: 100 }).notNull(),
    entityType: varchar("entityType", { length: 50 }),
    entityId: int("entityId"),
    details: json("details").$type<Record<string, unknown>>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("auditLog_businessId_idx").on(table.businessId)],
);

export type AuditLogEntry = typeof auditLog.$inferSelect;
export type InsertAuditLogEntry = typeof auditLog.$inferInsert;

// ---------------------------------------------------------------------------
// Phase 9 — differentiation: feature flags, instant quotes, AI-assisted
// estimating, measurements, automations, marketing campaigns, financing.
// Every table carries businessId; every single-row getter in
// server/phase9.ts filters by it and returns null on a miss.
// ---------------------------------------------------------------------------

/** Phase 9 feature flags. A missing row means ENABLED (default-on): a
 * new business gets every Phase 9 feature until an admin turns one off.
 * `featureFlags.update` upserts the row. */
export const FEATURE_FLAG_NAMES = [
  "instant_quotes",
  "ai_assist",
  "measurements",
  "automations",
  "campaigns",
  "financing",
] as const;
export type FeatureFlagName = (typeof FEATURE_FLAG_NAMES)[number];

export const businessFeatureFlags = mysqlTable(
  "businessFeatureFlags",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    feature: mysqlEnum("feature", [...FEATURE_FLAG_NAMES]).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("businessFeatureFlags_businessId_idx").on(table.businessId),
    uniqueIndex("businessFeatureFlags_business_feature_unique").on(table.businessId, table.feature),
  ],
);

export type BusinessFeatureFlag = typeof businessFeatureFlags.$inferSelect;
export type InsertBusinessFeatureFlag = typeof businessFeatureFlags.$inferInsert;

/**
 * Phase 9 — instant-quote flow (a public questionnaire for one service
 * category). `questions` is JSON: array of {key, label, type:
 * choice|number|text, options?: [{value, label, priceDelta?,
 * priceBookItemId?}], required}. A choice option is priced from its
 * referenced price book item's CURRENT unitPrice when the item exists
 * and is active; otherwise priceDelta (or 0) is used and the fallback
 * is noted in the stored quote answers — a price is never invented.
 */
export const instantQuoteFlows = mysqlTable(
  "instantQuoteFlows",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    serviceCategoryId: int("serviceCategoryId"),
    name: varchar("name", { length: 255 }).notNull(),
    active: boolean("active").default(true).notNull(),
    questions: json("questions").$type<
      {
        key: string;
        label: string;
        type: "choice" | "number" | "text";
        options?: { value: string; label: string; priceDelta?: number; priceBookItemId?: number }[];
        required: boolean;
      }[]
    >(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("instantQuoteFlows_businessId_idx").on(table.businessId)],
);

export type InstantQuoteFlow = typeof instantQuoteFlows.$inferSelect;
export type InsertInstantQuoteFlow = typeof instantQuoteFlows.$inferInsert;

/**
 * Phase 9 — one public instant-quote submission. The indicative range
 * is computed at submit time from the flow's price rules (see
 * server/instantQuotes.ts). `answers` is the submitted answers object;
 * when a referenced price book item was missing/inactive at pricing
 * time, a `_pricingNotes` array is merged in — the fallback is part of
 * the stored record, never silent. `status` is the staff review state:
 * pending_review -> approved (a draft estimate is created) or dismissed;
 * approved -> converted once the work is booked.
 */
export const instantQuotes = mysqlTable(
  "instantQuotes",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    flowId: int("flowId").notNull().references(() => instantQuoteFlows.id),
    leadId: int("leadId").references(() => leads.id),
    estimateId: int("estimateId").references(() => estimates.id),
    customerName: varchar("customerName", { length: 255 }).notNull(),
    customerEmail: varchar("customerEmail", { length: 320 }).notNull(),
    customerPhone: varchar("customerPhone", { length: 20 }),
    answers: json("answers").$type<Record<string, unknown>>(),
    indicativeLow: decimal("indicativeLow", { precision: 10, scale: 2 }).notNull(),
    indicativeHigh: decimal("indicativeHigh", { precision: 10, scale: 2 }).notNull(),
    status: mysqlEnum("status", ["pending_review", "approved", "converted", "dismissed"])
      .default("pending_review")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("instantQuotes_businessId_idx").on(table.businessId)],
);

export type InstantQuote = typeof instantQuotes.$inferSelect;
export type InsertInstantQuote = typeof instantQuotes.$inferInsert;

/**
 * Phase 9 — AI-assisted estimating: one suggested line-item set for an
 * estimate (or a service request). `provider` is honest: 'deterministic'
 * means the rule-based generator in server/aiAssist.ts (keyword match
 * against the current price book) — deterministic output is NEVER
 * labelled AI output; 'llm' means a real provider call succeeded.
 * `generatedBy` is the API-facing form ('deterministic-rules' | 'llm').
 * Applying is a HUMAN action (aiAssist.apply): the items are appended
 * to the estimate and totals recomputed server-side.
 */
export const estimateDraftSuggestions = mysqlTable(
  "estimateDraftSuggestions",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    estimateId: int("estimateId").references(() => estimates.id),
    serviceRequestId: int("serviceRequestId").references(() => serviceRequests.id),
    source: mysqlEnum("source", ["notes", "photo", "manual"]).default("notes").notNull(),
    provider: mysqlEnum("provider", ["deterministic", "llm"]).default("deterministic").notNull(),
    suggestedItems: json("suggestedItems").$type<
      { description: string; quantity: number; unitPrice: number; priceBookItemId?: number | null }[]
    >(),
    status: mysqlEnum("status", ["pending", "applied", "dismissed"]).default("pending").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("estimateDraftSuggestions_businessId_idx").on(table.businessId)],
);

export type EstimateDraftSuggestion = typeof estimateDraftSuggestions.$inferSelect;
export type InsertEstimateDraftSuggestion = typeof estimateDraftSuggestions.$inferInsert;

/**
 * Phase 9 — measurements. Pure math lives in server/measurements.ts
 * (rectangle area, perimeter, slope-adjusted roof area; 2-decimal
 * rounding; every supplied dimension must be > 0). `computedAreaSqFt`
 * is null for linear-only measurements (fence/perimeter).
 * `source: "satellite"` rows store CALLER-SUPPLIED pre-computed values
 * only — the live satellite fetch is NOT built (see
 * measurements.satelliteStatus); `source: "photo"` stores the caller's
 * measurements with a `photoNote` — no pixel math is attempted.
 */
export const measurements = mysqlTable(
  "measurements",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    estimateId: int("estimateId").references(() => estimates.id),
    serviceRequestId: int("serviceRequestId").references(() => serviceRequests.id),
    kind: mysqlEnum("kind", ["fence", "roof", "lawn", "driveway", "other"]).notNull(),
    label: varchar("label", { length: 255 }).notNull(),
    inputs: json("inputs").$type<{
      lengthFt?: number;
      widthFt?: number;
      heightFt?: number;
      perimeterFt?: number;
      slopeFactor?: number;
      referenceObjectLengthFt?: number;
    }>(),
    computedAreaSqFt: decimal("computedAreaSqFt", { precision: 10, scale: 2 }),
    computedQuantity: decimal("computedQuantity", { precision: 10, scale: 2 }).notNull(),
    unit: mysqlEnum("unit", ["sq_ft", "linear_ft", "each"]).default("sq_ft").notNull(),
    source: mysqlEnum("source", ["manual", "photo", "satellite"]).default("manual").notNull(),
    photoNote: text("photoNote"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("measurements_businessId_idx").on(table.businessId)],
);

export type Measurement = typeof measurements.$inferSelect;
export type InsertMeasurement = typeof measurements.$inferInsert;

/**
 * Phase 9 — automation rules. One row per rule type per business
 * (created lazily by ensureAutomationRules, called from the scheduler
 * tick and automations.rules). `config` is JSON: {delayDays,
 * maxSends?, template?, windowDays?} — windowDays is the winback
 * lookback (default 180). Rules run in the per-business scheduler tick
 * (server/recurring-scheduler.ts) after the existing reminder work;
 * every action is recorded in automationRuns (the per-day dedupe key).
 */
export const AUTOMATION_RULE_TYPES = [
  "unanswered_quote",
  "review_request",
  "recurring_reminder",
  "overdue",
  "winback",
] as const;
export type AutomationRuleType = (typeof AUTOMATION_RULE_TYPES)[number];

export const automationRules = mysqlTable(
  "automationRules",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    type: mysqlEnum("type", [...AUTOMATION_RULE_TYPES]).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    config: json("config").$type<{
      delayDays?: number;
      maxSends?: number;
      template?: string;
      windowDays?: number;
    }>(),
    lastRunAt: timestamp("lastRunAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("automationRules_businessId_idx").on(table.businessId),
    uniqueIndex("automationRules_business_type_unique").on(table.businessId, table.type),
  ],
);

export type AutomationRule = typeof automationRules.$inferSelect;
export type InsertAutomationRule = typeof automationRules.$inferInsert;

/**
 * Phase 9 — automation run log. One row per attempted action; the
 * (ruleId, targetType, targetId, action, calendar day) tuple is the
 * dedupe key that stops a rule from acting on the same target twice in
 * one day. `status` is honest: "queued" means logged/queued with no
 * provider send (nothing is ever pretended-sent), "sent" only after a
 * real provider send, "skipped" when a rule deliberately took no
 * action, "failed" with the error in `detail`.
 */
export const automationRuns = mysqlTable(
  "automationRuns",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    ruleId: int("ruleId").notNull().references(() => automationRules.id),
    targetType: varchar("targetType", { length: 50 }).notNull(),
    targetId: int("targetId").notNull(),
    action: varchar("action", { length: 100 }).notNull(),
    status: mysqlEnum("status", ["queued", "sent", "skipped", "failed"]).default("queued").notNull(),
    detail: text("detail"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("automationRuns_businessId_idx").on(table.businessId)],
);

export type AutomationRun = typeof automationRuns.$inferSelect;
export type InsertAutomationRun = typeof automationRuns.$inferInsert;

/**
 * Phase 9 — marketing campaigns. `tagId` null means "all clients of
 * the business"; otherwise the Phase 5 tag segment. Sending is a HUMAN
 * action (campaigns.send): one campaignDeliveries row per client per
 * channel, sent via the Phase 7 delivery layer. When no provider is
 * configured the rows are status "not_configured" with the honest
 * reason and the campaign still flips to sent with a `deliveryNote`
 * saying so — delivery is never pretended.
 */
export const campaigns = mysqlTable(
  "campaigns",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    tagId: int("tagId").references(() => clientTags.id),
    subject: varchar("subject", { length: 255 }).notNull(),
    body: text("body").notNull(),
    status: mysqlEnum("status", ["draft", "scheduled", "sent"]).default("draft").notNull(),
    scheduledAt: timestamp("scheduledAt"),
    sentAt: timestamp("sentAt"),
    deliveryNote: text("deliveryNote"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("campaigns_businessId_idx").on(table.businessId)],
);

export type Campaign = typeof campaigns.$inferSelect;
export type InsertCampaign = typeof campaigns.$inferInsert;

export const campaignDeliveries = mysqlTable(
  "campaignDeliveries",
  {
    id: int("id").autoincrement().primaryKey(),
    campaignId: int("campaignId").notNull().references(() => campaigns.id),
    businessId: int("businessId").notNull(),
    clientId: int("clientId").notNull().references(() => clients.id),
    channel: mysqlEnum("channel", ["email", "sms"]).notNull(),
    status: mysqlEnum("status", ["queued", "sent", "failed", "not_configured"])
      .default("queued")
      .notNull(),
    error: text("error"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("campaignDeliveries_businessId_idx").on(table.businessId)],
);

export type CampaignDelivery = typeof campaignDeliveries.$inferSelect;
export type InsertCampaignDelivery = typeof campaignDeliveries.$inferInsert;

/**
 * Phase 10A — bid board (commercial bidding, part 1: opportunity
 * model + ingestion + screening + scheduler pull).
 *
 * Money is whole DOLLARS everywhere in this slice (bondingCapacity,
 * bondingSingleLimit, estimatedValue are int dollars) — documented
 * here and in phase10a-backend-notes.md so a later cents migration
 * does not silently misread them.
 *
 * Screening is a pure function (server/bidBoard.ts screenOpportunity)
 * — there is deliberately NO bidScreeningRules table. A screened-out
 * opportunity is stored with status 'screened_out' + reasons in
 * screeningNotes, never silently dropped.
 *
 * Keys live ONLY in server env (SAM_API_KEY). `bidSources.apiKeyConfigured`
 * is a stored boolean flag only — never a key. The live truth for a
 * sam_gov source is env, reported by bidSources.status.
 */
export const BID_SOURCE_KINDS = ["sam_gov", "state", "local", "gc", "manual"] as const;
export type BidSourceKind = (typeof BID_SOURCE_KINDS)[number];

export const bidSources = mysqlTable(
  "bidSources",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    kind: mysqlEnum("kind", [...BID_SOURCE_KINDS]).notNull(),
    baseUrl: text("baseUrl"),
    /** Stored flag only — the key itself lives in server env, never here. */
    apiKeyConfigured: boolean("apiKeyConfigured").default(false).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    lastPulledAt: timestamp("lastPulledAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [index("bidSources_businessId_idx").on(table.businessId)],
);

export type BidSource = typeof bidSources.$inferSelect;
export type InsertBidSource = typeof bidSources.$inferInsert;

export const BID_OPPORTUNITY_STATUSES = [
  "new",
  "screened_in",
  "screened_out",
  "bid",
  "won",
  "lost",
  "expired",
] as const;
export type BidOpportunityStatus = (typeof BID_OPPORTUNITY_STATUSES)[number];

export const bidOpportunities = mysqlTable(
  "bidOpportunities",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    sourceId: int("sourceId").references(() => bidSources.id),
    title: varchar("title", { length: 255 }).notNull(),
    agency: varchar("agency", { length: 255 }).notNull(),
    /** Free-text location, e.g. "Detroit, MI". */
    location: varchar("location", { length: 255 }).notNull(),
    /** Two-letter state code, e.g. "MI" — the screening service-area key. */
    state: varchar("state", { length: 10 }).notNull(),
    /** Service-area tags, e.g. ["detroit-metro", "wayne-county"]. */
    serviceArea: json("serviceArea").$type<string[]>(),
    description: text("description"),
    naicsCode: varchar("naicsCode", { length: 10 }),
    setAside: varchar("setAside", { length: 255 }),
    primeOrSub: mysqlEnum("primeOrSub", ["prime", "sub"]).default("prime").notNull(),
    /** Prime/GC name for sub opportunities. */
    gcName: varchar("gcName", { length: 255 }),
    bidDueAt: timestamp("bidDueAt").notNull(),
    postedAt: timestamp("postedAt"),
    /** Whole dollars. Null = unknown. */
    estimatedValue: int("estimatedValue"),
    bondingRequired: boolean("bondingRequired").default(false).notNull(),
    licenseRequired: varchar("licenseRequired", { length: 255 }),
    url: text("url"),
    status: mysqlEnum("status", [...BID_OPPORTUNITY_STATUSES]).default("new").notNull(),
    /** Screening verdict reasons (screened_out) or notes. */
    screeningNotes: text("screeningNotes"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [index("bidOpportunities_businessId_idx").on(table.businessId)],
);

export type BidOpportunity = typeof bidOpportunities.$inferSelect;
export type InsertBidOpportunity = typeof bidOpportunities.$inferInsert;

/**
 * Phase 10A — one bidding profile per business. The screening
 * function reads this row; a missing row means "no profile" and
 * screening returns 'out' with a reason saying so (an opp must never
 * silently pass with no profile behind it). Bonding limits are whole
 * dollars. JSON arrays are stored as JSON columns (same repo quirk as
 * Phase 7/9: drizzle/mysql2 returns them as strings — parse on read).
 */
export const businessBidProfile = mysqlTable(
  "businessBidProfile",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    licenseTypes: json("licenseTypes").$type<string[]>(),
    /** Whole dollars — total bonding capacity. */
    bondingCapacity: int("bondingCapacity"),
    /** Whole dollars — max single job the business can bond. */
    bondingSingleLimit: int("bondingSingleLimit"),
    serviceStates: json("serviceStates").$type<string[]>(),
    serviceRadiusMiles: int("serviceRadiusMiles"),
    keywords: json("keywords").$type<string[]>(),
    excludedKeywords: json("excludedKeywords").$type<string[]>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("businessBidProfile_businessId_idx").on(table.businessId),
    uniqueIndex("businessBidProfile_business_unique").on(table.businessId),
  ],
);

export type BusinessBidProfile = typeof businessBidProfile.$inferSelect;
export type InsertBusinessBidProfile = typeof businessBidProfile.$inferInsert;

/**
 * Phase 10A — one row per bid-board pull attempt (scheduler daily
 * pull + admin pullNow). The (businessId, sourceId, calendar day)
 * tuple is the per-day dedupe key: the scheduler never pulls the same
 * source twice in one day. `status` is honest: 'ok' only after a real
 * fetch + ingest, 'skipped' when unconfigured/disabled/already pulled,
 * 'error' with the message in `note`.
 */
export const bidPullRuns = mysqlTable(
  "bidPullRuns",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    sourceId: int("sourceId").notNull().references(() => bidSources.id),
    pulledAt: timestamp("pulledAt").defaultNow().notNull(),
    status: mysqlEnum("status", ["ok", "skipped", "error"]).default("skipped").notNull(),
    inserted: int("inserted").default(0).notNull(),
    duplicates: int("duplicates").default(0).notNull(),
    screenedIn: int("screenedIn").default(0).notNull(),
    screenedOut: int("screenedOut").default(0).notNull(),
    note: text("note"),
  },
  (table) => [index("bidPullRuns_businessId_idx").on(table.businessId)],
);

export type BidPullRun = typeof bidPullRuns.$inferSelect;
export type InsertBidPullRun = typeof bidPullRuns.$inferInsert;

// ---------------------------------------------------------------------------
// Phase 10B — bidding: document intake, takeoff, solicitation checklists,
// bid forms, company documents, outreach drafts, packet assembly.
// ---------------------------------------------------------------------------

/**
 * Phase 10B — bid documents (uploaded plans / specs / solicitations /
 * company docs / forms). File BYTES live on local disk under
 * `uploads/<businessId>/bid-docs/` (same local-file decision as Phase 3
 * job photos — no object store exists in this environment); the row
 * carries only metadata + `storageKey` (the file name) + the text
 * extraction result. `opportunityId` is nullable: a company doc has
 * none. `extractedText` is mediumtext and nullable — null means "not
 * extracted yet", empty string with a warning means "extraction ran
 * and found no text" (never claim success on empty text).
 */
export const BID_DOCUMENT_KINDS = ["plans", "specs", "solicitation", "company_doc", "form", "other"] as const;
export type BidDocumentKind = (typeof BID_DOCUMENT_KINDS)[number];

export const bidDocuments = mysqlTable(
  "bidDocuments",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    opportunityId: int("opportunityId").references(() => bidOpportunities.id),
    kind: mysqlEnum("kind", [...BID_DOCUMENT_KINDS]).notNull(),
    fileName: varchar("fileName", { length: 255 }).notNull(),
    mimeType: varchar("mimeType", { length: 100 }),
    /** File name only (no path) under uploads/<businessId>/bid-docs/. */
    storageKey: varchar("storageKey", { length: 255 }).notNull(),
    sizeBytes: int("sizeBytes"),
    /** Text-extraction result; null = not extracted yet. */
    extractedText: text("extractedText"),
    pageCount: int("pageCount"),
    uploadedByUserId: int("uploadedByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    index("bidDocuments_businessId_idx").on(table.businessId),
    index("bidDocuments_opportunityId_idx").on(table.opportunityId),
  ],
);

export type BidDocument = typeof bidDocuments.$inferSelect;
export type InsertBidDocument = typeof bidDocuments.$inferInsert;

/**
 * Phase 10B — takeoff lines for one opportunity. `unitPrice` is a
 * SNAPSHOT taken when the line is linked to a price-book item (Phase 6
 * rule: the book price at link time, never re-priced later); null means
 * "no price yet — never invent one" and `lineTotal` is null with it. A
 * line deliberately priced at $0 stores unitPrice "0.00" (owner-supplied
 * item) — distinct from null. Money is dollars, 2 decimals.
 */
export const BID_TAKEOFF_UNITS = ["ea", "lf", "sf", "sy", "cy", "hr", "lot"] as const;
export type BidTakeoffUnit = (typeof BID_TAKEOFF_UNITS)[number];

export const bidTakeoffs = mysqlTable(
  "bidTakeoffs",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    opportunityId: int("opportunityId").notNull().references(() => bidOpportunities.id),
    documentId: int("documentId").references(() => bidDocuments.id),
    label: varchar("label", { length: 255 }).notNull(),
    quantity: decimal("quantity", { precision: 12, scale: 2 }).notNull(),
    unit: mysqlEnum("unit", [...BID_TAKEOFF_UNITS]).notNull(),
    priceBookItemId: int("priceBookItemId").references(() => priceBookItems.id),
    /** Snapshot of the book unitPrice at link time; null = unpriced. */
    unitPrice: decimal("unitPrice", { precision: 10, scale: 2 }),
    /** quantity * unitPrice (2-decimal); null while unpriced. */
    lineTotal: decimal("lineTotal", { precision: 12, scale: 2 }),
    notes: text("notes"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("bidTakeoffs_businessId_idx").on(table.businessId),
    index("bidTakeoffs_opportunityId_idx").on(table.opportunityId),
  ],
);

export type BidTakeoff = typeof bidTakeoffs.$inferSelect;
export type InsertBidTakeoff = typeof bidTakeoffs.$inferInsert;

/**
 * Phase 10B — solicitation checklist items for one opportunity. Rows
 * are created by STAFF confirming generator candidates (or by hand);
 * the generator never creates rows itself. `status` 'blocked' means a
 * missing dependency is holding the packet; 'na' items are excluded
 * from packet completeness.
 */
export const BID_CHECKLIST_CATEGORIES = ["form", "certification", "bond", "insurance", "deadline", "other"] as const;
export type BidChecklistCategory = (typeof BID_CHECKLIST_CATEGORIES)[number];

export const BID_CHECKLIST_STATUSES = ["pending", "done", "na", "blocked"] as const;
export type BidChecklistStatus = (typeof BID_CHECKLIST_STATUSES)[number];

export const bidChecklistItems = mysqlTable(
  "bidChecklistItems",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    opportunityId: int("opportunityId").notNull().references(() => bidOpportunities.id),
    category: mysqlEnum("category", [...BID_CHECKLIST_CATEGORIES]).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    detail: text("detail"),
    dueAt: timestamp("dueAt"),
    status: mysqlEnum("status", [...BID_CHECKLIST_STATUSES]).default("pending").notNull(),
    sourceDocumentId: int("sourceDocumentId").references(() => bidDocuments.id),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("bidChecklistItems_businessId_idx").on(table.businessId),
    index("bidChecklistItems_opportunityId_idx").on(table.opportunityId),
  ],
);

export type BidChecklistItem = typeof bidChecklistItems.$inferSelect;
export type InsertBidChecklistItem = typeof bidChecklistItems.$inferInsert;

/**
 * Phase 10B — filled bid forms for one opportunity. `fieldValues` is
 * the filled form as JSON ({fieldName: value | null}); unfilled fields
 * stay null — never invented. One row per (business, opportunity,
 * formKey). `status` 'submitted' is terminal for edits (fill/update
 * refuse it).
 */
export const BID_FORM_KEYS = ["bid_form", "bid_bond", "non_collusion", "w9"] as const;
export type BidFormKey = (typeof BID_FORM_KEYS)[number];

export const BID_FORM_STATUSES = ["draft", "ready", "submitted"] as const;
export type BidFormStatus = (typeof BID_FORM_STATUSES)[number];

export const bidForms = mysqlTable(
  "bidForms",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    opportunityId: int("opportunityId").notNull().references(() => bidOpportunities.id),
    formName: varchar("formName", { length: 255 }).notNull(),
    formKey: varchar("formKey", { length: 50 }).notNull(),
    status: mysqlEnum("status", [...BID_FORM_STATUSES]).default("draft").notNull(),
    fieldValues: json("fieldValues").$type<Record<string, unknown>>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("bidForms_businessId_idx").on(table.businessId),
    index("bidForms_opportunityId_idx").on(table.opportunityId),
    uniqueIndex("bidForms_business_opp_form_unique").on(table.businessId, table.opportunityId, table.formKey),
  ],
);

export type BidForm = typeof bidForms.$inferSelect;
export type InsertBidForm = typeof bidForms.$inferInsert;

/**
 * Phase 10B — the business's reusable company documents (license,
 * insurance certificate, bond letter, W-9, past projects, references).
 * These are what bid forms draw from and what packet completeness
 * checks for. `storageKey` is null for metadata-only rows (seed +
 * manual entries without a file); `metadata` carries kind-specific
 * fields (past_project: {client, value, year, description};
 * reference: {name, phone, email, company}; insurance_cert:
 * {carrier, policyNumber, limit}; w9: {businessName, ein?}).
 */
export const COMPANY_DOCUMENT_KINDS = ["license", "insurance_cert", "bond_letter", "w9", "past_project", "reference", "other"] as const;
export type CompanyDocumentKind = (typeof COMPANY_DOCUMENT_KINDS)[number];

export const companyDocuments = mysqlTable(
  "companyDocuments",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    kind: mysqlEnum("kind", [...COMPANY_DOCUMENT_KINDS]).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    fileName: varchar("fileName", { length: 255 }),
    /** File name only under uploads/<businessId>/bid-docs/; null = metadata only. */
    storageKey: varchar("storageKey", { length: 255 }),
    expiresAt: timestamp("expiresAt"),
    metadata: json("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("companyDocuments_businessId_idx").on(table.businessId),
    index("companyDocuments_kind_idx").on(table.kind),
  ],
);

export type CompanyDocument = typeof companyDocuments.$inferSelect;
export type InsertCompanyDocument = typeof companyDocuments.$inferInsert;

/**
 * Phase 10B — sub / supplier pricing outreach drafts for one
 * opportunity. NOTHING here sends anything: 'draft' -> (owner/admin
 * approve) -> 'approved' -> (Phase 7 delivery layer, only when the
 * provider is configured) -> 'sent'. Unconfigured send is refused
 * honestly and the draft stays 'approved'. 'declined' is a human
 * decision to drop the draft.
 */
export const OUTREACH_DRAFT_KINDS = ["sub", "supplier"] as const;
export type OutreachDraftKind = (typeof OUTREACH_DRAFT_KINDS)[number];

export const OUTREACH_DRAFT_STATUSES = ["draft", "approved", "sent", "declined"] as const;
export type OutreachDraftStatus = (typeof OUTREACH_DRAFT_STATUSES)[number];

export const outreachDrafts = mysqlTable(
  "outreachDrafts",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    opportunityId: int("opportunityId").references(() => bidOpportunities.id),
    kind: mysqlEnum("kind", [...OUTREACH_DRAFT_KINDS]).notNull(),
    recipientName: varchar("recipientName", { length: 255 }),
    recipientContact: varchar("recipientContact", { length: 320 }),
    subject: varchar("subject", { length: 255 }).notNull(),
    body: text("body").notNull(),
    status: mysqlEnum("status", [...OUTREACH_DRAFT_STATUSES]).default("draft").notNull(),
    createdByUserId: int("createdByUserId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("outreachDrafts_businessId_idx").on(table.businessId),
    index("outreachDrafts_opportunityId_idx").on(table.opportunityId),
  ],
);

export type OutreachDraft = typeof outreachDrafts.$inferSelect;
export type InsertOutreachDraft = typeof outreachDrafts.$inferInsert;

/**
 * Phase 10B — one packet assembly record per opportunity. The packet
 * is an ASSEMBLY record, not a stored blob: the PDF is generated on
 * demand from the live rows. `completeness` is the computed snapshot
 * {total, done, blocked, missing: string[]} at assemble time. Status
 * is 'assembled' ONLY when the missing list is empty; otherwise it
 * stays 'draft' with the missing list stored.
 */
export const BID_PACKET_STATUSES = ["draft", "assembled", "submitted"] as const;
export type BidPacketStatus = (typeof BID_PACKET_STATUSES)[number];

export const bidPackets = mysqlTable(
  "bidPackets",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    opportunityId: int("opportunityId").notNull().references(() => bidOpportunities.id),
    status: mysqlEnum("status", [...BID_PACKET_STATUSES]).default("draft").notNull(),
    completeness: json("completeness").$type<{ total: number; done: number; blocked: number; missing: string[] }>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("bidPackets_businessId_idx").on(table.businessId),
    uniqueIndex("bidPackets_business_opp_unique").on(table.businessId, table.opportunityId),
  ],
);

export type BidPacket = typeof bidPackets.$inferSelect;
export type InsertBidPacket = typeof bidPackets.$inferInsert;

// ---------------------------------------------------------------------------
// Phase 10C — AI receptionist + outbound follow-up (owner approval gate)
// ---------------------------------------------------------------------------

/**
 * Phase 10C — one receptionist-settings row per business. `voicePersona`
 * is free text describing the receptionist's MANNER (e.g. "warm,
 * Southern manners") — it shapes the greeting SCRIPT, never a voice
 * model: there is no voice cloning and no AI voice. `voiceNumber` is
 * the business's Twilio voice number (E.164 digits); the inbound voice
 * webhook routes a call to a business by matching the called number
 * (`To`) against this field — without it a call cannot be attributed
 * to a business and is refused with an error TwiML. `emergencyKeywords`
 * drives the deterministic classifier (receptionist.classifyCall).
 * `requireApprovalForAutomatedFollowUps` (default TRUE) is Lord's
 * hard rule: when true, automation rules that would send a follow-up
 * message queue it as `pending_approval` instead of sending.
 */
export const DEFAULT_EMERGENCY_KEYWORDS: readonly string[] = [
  "flood",
  "burst pipe",
  "no heat",
  "no water",
  "gas leak",
  "sewage",
  "fire",
  "emergency",
];

export const receptionistSettings = mysqlTable(
  "receptionistSettings",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    greetingName: varchar("greetingName", { length: 255 }),
    voicePersona: text("voicePersona"),
    voiceNumber: varchar("voiceNumber", { length: 20 }),
    businessHoursJson: json("businessHoursJson").$type<{ open: string; close: string; days: string[] } | null>(),
    afterHoursMessage: text("afterHoursMessage"),
    emergencyKeywords: json("emergencyKeywords").$type<string[]>(),
    enabled: boolean("enabled").default(true).notNull(),
    requireApprovalForAutomatedFollowUps: boolean("requireApprovalForAutomatedFollowUps").default(true).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("receptionistSettings_businessId_idx").on(table.businessId),
    uniqueIndex("receptionistSettings_business_unique").on(table.businessId),
  ],
);

export type ReceptionistSettings = typeof receptionistSettings.$inferSelect;
export type InsertReceptionistSettings = typeof receptionistSettings.$inferInsert;

export const PHONE_CALL_DIRECTIONS = ["inbound", "outbound"] as const;
export type PhoneCallDirection = (typeof PHONE_CALL_DIRECTIONS)[number];

export const PHONE_CALL_CLASSIFICATIONS = ["new_lead", "customer", "emergency", "vendor", "other", "unknown"] as const;
export type PhoneCallClassification = (typeof PHONE_CALL_CLASSIFICATIONS)[number];

export const PHONE_CALL_HANDLED_BY = ["receptionist", "staff", "missed"] as const;
export type PhoneCallHandledBy = (typeof PHONE_CALL_HANDLED_BY)[number];

/**
 * Phase 10C — one row per phone call. `callerNumber` is the Phase 7
 * normalised form (digits only, US country code stripped). `transcript`
 * holds the captured details ONLY from a real webhook payload (Twilio
 * speech recognition) or staff-entered notes — it is never a
 * fabricated transcript and stays empty until then. `providerCallSid`
 * is the Twilio CallSid, the correlation key for the gather/status
 * callbacks. `completedAt` makes completeCall idempotent: a second
 * completion is a no-op.
 */
export const phoneCalls = mysqlTable(
  "phoneCalls",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    callerNumber: varchar("callerNumber", { length: 20 }).notNull(),
    callerName: varchar("callerName", { length: 255 }),
    direction: mysqlEnum("direction", [...PHONE_CALL_DIRECTIONS]).default("inbound").notNull(),
    classification: mysqlEnum("classification", [...PHONE_CALL_CLASSIFICATIONS]).default("unknown").notNull(),
    clientId: int("clientId").references(() => clients.id),
    leadId: int("leadId").references(() => leads.id),
    providerCallSid: varchar("providerCallSid", { length: 64 }),
    startedAt: timestamp("startedAt").defaultNow().notNull(),
    durationSeconds: int("durationSeconds"),
    transcript: text("transcript"),
    summary: text("summary"),
    urgent: boolean("urgent").default(false).notNull(),
    handledBy: mysqlEnum("handledBy", [...PHONE_CALL_HANDLED_BY]).default("receptionist").notNull(),
    completedAt: timestamp("completedAt"),
    notes: text("notes"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("phoneCalls_businessId_idx").on(table.businessId),
    index("phoneCalls_callerNumber_idx").on(table.callerNumber),
    index("phoneCalls_providerCallSid_idx").on(table.providerCallSid),
    index("phoneCalls_clientId_idx").on(table.clientId),
    index("phoneCalls_leadId_idx").on(table.leadId),
  ],
);

export type PhoneCall = typeof phoneCalls.$inferSelect;
export type InsertPhoneCall = typeof phoneCalls.$inferInsert;

/**
 * Phase 10C — structured capture: one row per detail the receptionist
 * collected on a call (service needed, address, preferred time,
 * callback number, ...). Deleting a call removes its details.
 */
export const callDetails = mysqlTable(
  "callDetails",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    callId: int("callId").notNull().references(() => phoneCalls.id, { onDelete: "cascade" }),
    fieldKey: varchar("fieldKey", { length: 100 }).notNull(),
    fieldValue: text("fieldValue").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    index("callDetails_businessId_idx").on(table.businessId),
    index("callDetails_callId_idx").on(table.callId),
  ],
);

export type CallDetail = typeof callDetails.$inferSelect;
export type InsertCallDetail = typeof callDetails.$inferInsert;

export const OUTBOUND_MESSAGE_KINDS = [
  "appointment_reminder",
  "estimate_followup",
  "review_request",
  "past_customer_checkin",
  "other",
] as const;
export type OutboundMessageKind = (typeof OUTBOUND_MESSAGE_KINDS)[number];

export const OUTBOUND_MESSAGE_CHANNELS = ["sms", "email"] as const;
export type OutboundMessageChannel = (typeof OUTBOUND_MESSAGE_CHANNELS)[number];

export const OUTBOUND_MESSAGE_STATUSES = [
  "draft",
  "pending_approval",
  "approved",
  "sent",
  "declined",
  "failed",
  "not_configured",
] as const;
export type OutboundMessageStatus = (typeof OUTBOUND_MESSAGE_STATUSES)[number];

/** The four follow-up kinds the approval gate covers. */
export const FOLLOW_UP_KINDS: readonly OutboundMessageKind[] = [
  "appointment_reminder",
  "estimate_followup",
  "review_request",
  "past_customer_checkin",
];

/**
 * Phase 10C — outbound follow-up messages behind a HARD owner-approval
 * gate. The state machine: draft → approved → sent; draft →
 * pending_approval → approved → sent; draft/approved/pending_approval
 * → declined. `send` is refused unless the row is 'approved'. When the
 * provider is unconfigured the send returns {sent:false,
 * reason:'not_configured'} and the row STAYS 'approved' — it never
 * flips to 'sent' or 'failed' on a config refusal; 'failed' is only
 * for a real provider error. 'not_configured' is a reserved status
 * value (no flow sets it today). Nothing in the seed is ever 'sent':
 * no message was ever actually delivered.
 */
export const outboundMessages = mysqlTable(
  "outboundMessages",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    kind: mysqlEnum("kind", [...OUTBOUND_MESSAGE_KINDS]).notNull(),
    clientId: int("clientId").references(() => clients.id),
    leadId: int("leadId").references(() => leads.id),
    estimateId: int("estimateId").references(() => estimates.id),
    invoiceId: int("invoiceId").references(() => invoices.id),
    serviceRequestId: int("serviceRequestId").references(() => serviceRequests.id),
    channel: mysqlEnum("channel", [...OUTBOUND_MESSAGE_CHANNELS]).notNull(),
    recipientAddress: varchar("recipientAddress", { length: 320 }).notNull(),
    subject: varchar("subject", { length: 255 }),
    body: text("body").notNull(),
    status: mysqlEnum("status", [...OUTBOUND_MESSAGE_STATUSES]).default("draft").notNull(),
    approvedByUserId: int("approvedByUserId"),
    approvedAt: timestamp("approvedAt"),
    sentAt: timestamp("sentAt"),
    providerMessageId: varchar("providerMessageId", { length: 100 }),
    failureReason: text("failureReason"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("outboundMessages_businessId_idx").on(table.businessId),
    index("outboundMessages_status_idx").on(table.status),
    index("outboundMessages_kind_idx").on(table.kind),
  ],
);

export type OutboundMessage = typeof outboundMessages.$inferSelect;
export type InsertOutboundMessage = typeof outboundMessages.$inferInsert;

/**
 * Phase 10C — "remembers callers by name the next time they call".
 * One row per phone number per business, built from CRM matches + call
 * history (callCount / lastCalledAt bump on every completed call).
 * `phoneNumber` is the Phase 7 normalised form (digits only).
 */
export const callerProfiles = mysqlTable(
  "callerProfiles",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    phoneNumber: varchar("phoneNumber", { length: 20 }).notNull(),
    displayName: varchar("displayName", { length: 255 }).notNull(),
    clientId: int("clientId").references(() => clients.id),
    callCount: int("callCount").default(0).notNull(),
    lastCalledAt: timestamp("lastCalledAt"),
    notes: text("notes"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("callerProfiles_businessId_idx").on(table.businessId),
    uniqueIndex("callerProfiles_business_phone_unique").on(table.businessId, table.phoneNumber),
  ],
);

export type CallerProfile = typeof callerProfiles.$inferSelect;
export type InsertCallerProfile = typeof callerProfiles.$inferInsert;

export const SOCIAL_POST_STATUSES = ["draft", "scheduled", "approved", "posted", "declined"] as const;
export type SocialPostStatus = (typeof SOCIAL_POST_STATUSES)[number];

export const SOCIAL_POST_PLATFORMS = ["facebook", "instagram"] as const;
export type SocialPostPlatform = (typeof SOCIAL_POST_PLATFORMS)[number];

/**
 * Phase 10D — social post drafts from real job photos (Phase 3).
 *
 * The body is a DETERMINISTIC draft (rules-based, never labelled AI)
 * built from real job data only — service performed, location, and
 * before/after photo references by upload key (server/socialPosts.ts).
 * The client name is NEVER used: no consent/shareable flag exists on
 * clients (Phase 5/3 store none), so the draft uses service + location
 * only until Lord decides how consent is captured (see
 * phase10d-backend-notes.md). No price, testimonial or metric is ever
 * invented; missing data becomes a named placeholder and the draft is
 * flagged needsReview (computed, not a column).
 *
 * Approval gate (same hard rule as 10C follow-ups): a post may only
 * move to 'posted' after explicit owner/admin approval AND only when a
 * posting provider is configured. No provider exists today, so `post`
 * always refuses honestly with not_configured and the row stays
 * 'approved'. Nothing is ever actually posted by this code.
 */
export const socialPosts = mysqlTable(
  "socialPosts",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    jobId: int("jobId").notNull().references(() => serviceRequests.id),
    /** Real Phase 3 photo upload keys referenced by this draft (JSON). */
    photoKeys: json("photoKeys").$type<string[]>(),
    body: text("body").notNull(),
    /** Platforms this draft targets: "facebook" | "instagram" (JSON). */
    platforms: json("platforms").$type<string[]>(),
    status: mysqlEnum("status", [...SOCIAL_POST_STATUSES]).default("draft").notNull(),
    scheduledFor: timestamp("scheduledFor"),
    approvedByUserId: int("approvedByUserId"),
    approvedAt: timestamp("approvedAt"),
    postedAt: timestamp("postedAt"),
    providerPostId: varchar("providerPostId", { length: 255 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("socialPosts_businessId_idx").on(table.businessId),
    index("socialPosts_job_idx").on(table.jobId),
    index("socialPosts_status_idx").on(table.status),
  ],
);

export type SocialPost = typeof socialPosts.$inferSelect;
export type InsertSocialPost = typeof socialPosts.$inferInsert;

export const REVIEW_RESPONSE_STATUSES = ["draft", "approved", "sent", "declined"] as const;
export type ReviewResponseStatus = (typeof REVIEW_RESPONSE_STATUSES)[number];

/**
 * Phase 10D — deterministic reply drafts for client reviews (Phase 5
 * clientReviews). The body is built from the review's real content
 * only (rating + feedback + job title): 4–5 stars get a thank-you
 * draft, 1–3 stars get a courteous "please contact us" draft that
 * never admits fault for specifics not stated in the review. No
 * customer name beyond what the review carries, no invented facts.
 *
 * Approval gate (same hard rule as 10C): a response may only move to
 * 'sent' after explicit owner/admin approval AND only via a configured
 * provider (Google Business reply — no credentials exist), so `send`
 * always refuses honestly with not_configured and the row stays
 * 'approved'. Nothing is ever actually sent by this code.
 */
export const reviewResponses = mysqlTable(
  "reviewResponses",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    reviewId: int("reviewId").notNull().references(() => clientReviews.id),
    clientId: int("clientId").notNull().references(() => clients.id),
    serviceRequestId: int("serviceRequestId").references(() => serviceRequests.id),
    body: text("body").notNull(),
    status: mysqlEnum("status", [...REVIEW_RESPONSE_STATUSES]).default("draft").notNull(),
    approvedByUserId: int("approvedByUserId"),
    approvedAt: timestamp("approvedAt"),
    sentAt: timestamp("sentAt"),
    providerMessageId: varchar("providerMessageId", { length: 100 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("reviewResponses_businessId_idx").on(table.businessId),
    index("reviewResponses_review_idx").on(table.reviewId),
    index("reviewResponses_status_idx").on(table.status),
  ],
);

export type ReviewResponse = typeof reviewResponses.$inferSelect;
export type InsertReviewResponse = typeof reviewResponses.$inferInsert;

export const JOB_DOCUMENT_KINDS = ["contract", "change_order", "pay_app", "material_order"] as const;
export type JobDocumentKind = (typeof JOB_DOCUMENT_KINDS)[number];

export const JOB_DOCUMENT_STATUSES = ["draft", "approved", "sent", "signed", "void"] as const;
export type JobDocumentStatus = (typeof JOB_DOCUMENT_STATUSES)[number];

/**
 * Phase 10E — paperwork: generated documents for one JOB (per-job,
 * unlike the Phase 10B bidDocuments which belong to a bid
 * opportunity). A document is a DETERMINISTIC render of real job
 * data (client, estimate lines with Phase 6 price-book snapshots,
 * invoice/payment ledger, job cost entries) — never labelled AI,
 * never invented. `content` is the structured body (headings,
 * paragraphs, lines, totals, named placeholders + needsReview flag);
 * the PDF is rendered on demand from it (server/jobDocuments.ts),
 * so no file bytes are stored on disk and no serve route is needed
 * (unlike 10B's uploaded files — see phase10e-backend-notes.md).
 *
 * State machine: draft → approved → sent → signed; void from
 * draft/approved. 'decline' (router) also lands on 'void' — it is
 * the pre-approval rejection, void is the post-approval one.
 * Change orders are versioned: a new change order for a job
 * supersedes the previous one (supersedesId); superseded rows stay
 * readable, never deleted or overwritten.
 *
 * 'signed' is a STAFF-RECORDED state (signedByName + signedAt):
 * no e-signature provider exists, so this is never a cryptographic
 * claim — the PDF says so plainly.
 */
export interface JobDocumentContent {
  heading: string;
  paragraphs: string[];
  lines: { description: string; quantity: number; unitPrice: number; total: number; note?: string | null }[];
  totals: { label: string; value: string }[];
  /** Named pieces of missing data (e.g. "[no invoice on file yet]"). */
  placeholders: string[];
  /** True when any placeholder is present — the owner must review. */
  needsReview: boolean;
  /** Lines considered but deliberately left out, with the reason. */
  excludedLines?: { description: string; reason: string }[];
}

export const jobDocuments = mysqlTable(
  "jobDocuments",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    jobId: int("jobId").notNull().references(() => serviceRequests.id),
    kind: mysqlEnum("kind", [...JOB_DOCUMENT_KINDS]).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    content: json("content").$type<JobDocumentContent>(),
    status: mysqlEnum("status", [...JOB_DOCUMENT_STATUSES]).default("draft").notNull(),
    /** Per job+kind sequence (change orders increment; others stay 1 unless regenerated). */
    version: int("version").default(1).notNull(),
    /** Previous change order for the same job this row supersedes (null otherwise). */
    supersedesId: int("supersedesId").references((): AnyMySqlColumn => jobDocuments.id),
    createdByUserId: int("createdByUserId"),
    approvedByUserId: int("approvedByUserId"),
    approvedAt: timestamp("approvedAt"),
    sentAt: timestamp("sentAt"),
    /** Staff-recorded signature only — no e-signature provider exists. */
    signedAt: timestamp("signedAt"),
    signedByName: varchar("signedByName", { length: 255 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("jobDocuments_businessId_idx").on(table.businessId),
    index("jobDocuments_job_idx").on(table.jobId),
    index("jobDocuments_status_idx").on(table.status),
  ],
);

export type JobDocument = typeof jobDocuments.$inferSelect;
export type InsertJobDocument = typeof jobDocuments.$inferInsert;

/**
 * Phase 10E — document templates: per-business, per-kind body
 * templates with {{named}} placeholders ({{clientName}},
 * {{jobAddress}}, {{jobTitle}}, {{businessName}}, {{total}}).
 * Unknown placeholders are left verbatim and listed in the
 * generated content's placeholders + needsReview — never silently
 * dropped or invented. A template is optional: generation falls
 * back to the built-in deterministic body when none is marked
 * default for the kind.
 */
export const documentTemplates = mysqlTable(
  "documentTemplates",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    kind: mysqlEnum("kind", [...JOB_DOCUMENT_KINDS]).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    bodyTemplate: text("bodyTemplate").notNull(),
    isDefault: boolean("isDefault").default(false).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("documentTemplates_businessId_idx").on(table.businessId),
    index("documentTemplates_kind_idx").on(table.kind),
  ],
);

export type DocumentTemplate = typeof documentTemplates.$inferSelect;
export type InsertDocumentTemplate = typeof documentTemplates.$inferInsert;

/**
 * Phase 10E — nightly digests: one stored digest per business per
 * calendar date ("YYYY-MM-DD" in the BUSINESS timezone). The digest
 * JSON is built by the pure builder in server/nightlyDigest.ts from
 * real rows only — never invented, never sampled. Generation is
 * idempotent per (businessId, date): re-running returns the stored
 * digest unless forced, in which case it regenerates and replaces.
 * The scheduler tick generates today's digest best-effort (once per
 * day per business via this row); the nightly scheduled job
 * regenerates with force to pick up the full day.
 */
export const nightlyDigests = mysqlTable(
  "nightlyDigests",
  {
    id: int("id").autoincrement().primaryKey(),
    businessId: int("businessId").notNull(),
    /** Calendar date in the business timezone ("YYYY-MM-DD"). */
    date: varchar("date", { length: 10 }).notNull(),
    digest: json("digest").$type<Record<string, unknown>>(),
    generatedAt: timestamp("generatedAt").defaultNow().notNull(),
    generatedByUserId: int("generatedByUserId"),
  },
  (table) => [
    index("nightlyDigests_businessId_idx").on(table.businessId),
    uniqueIndex("nightlyDigests_business_date_unique").on(table.businessId, table.date),
  ],
);

export type NightlyDigest = typeof nightlyDigests.$inferSelect;
export type InsertNightlyDigest = typeof nightlyDigests.$inferInsert;
