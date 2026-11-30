import { int, mysqlEnum, mysqlTable, text, timestamp, varchar, decimal, boolean, json, uniqueIndex, index, primaryKey } from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow.
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  passwordHash: varchar("passwordHash", { length: 255 }),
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
  source: mysqlEnum("source", ["booking", "portal", "manual"]).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 20 }),
  serviceCategoryId: int("serviceCategoryId"),
  message: text("message"),
  preferredDate: timestamp("preferredDate"),
  preferredTimeWindow: varchar("preferredTimeWindow", { length: 50 }),
  status: mysqlEnum("status", ["new", "contacted", "quoted", "won", "lost"]).default("new").notNull(),
  clientId: int("clientId"),
  serviceRequestId: int("serviceRequestId"),
  estimateId: int("estimateId"),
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
