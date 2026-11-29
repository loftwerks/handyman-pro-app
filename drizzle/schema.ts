import { int, mysqlEnum, mysqlTable, text, timestamp, varchar, decimal, boolean, json, uniqueIndex } from "drizzle-orm/mysql-core";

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
  role: mysqlEnum("role", ["user", "admin", "technician", "customer"]).default("user").notNull(),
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
  name: varchar("name", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 20 }),
  address: text("address"),
  city: varchar("city", { length: 100 }),
  state: varchar("state", { length: 50 }),
  zipCode: varchar("zipCode", { length: 20 }),
  notes: text("notes"),
  totalJobs: int("totalJobs").default(0).notNull(),
  totalSpent: decimal("totalSpent", { precision: 10, scale: 2 }).default("0.00").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Client = typeof clients.$inferSelect;
export type InsertClient = typeof clients.$inferInsert;

/**
 * Portal accounts table - customer-portal credentials (Phase 0).
 * Separate from staff `users`: a portal account belongs to one client and
 * can only ever access that client's own requests/invoices via the portal
 * router. Passwords and reset tokens are stored as scrypt hashes only.
 */
export const portalAccounts = mysqlTable("portalAccounts", {
  id: int("id").autoincrement().primaryKey(),
  clientId: int("clientId").notNull().unique().references(() => clients.id),
  email: varchar("email", { length: 320 }).notNull().unique(),
  passwordHash: varchar("passwordHash", { length: 255 }).notNull(),
  resetTokenHash: varchar("resetTokenHash", { length: 255 }),
  resetExpiresAt: timestamp("resetExpiresAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PortalAccount = typeof portalAccounts.$inferSelect;
export type InsertPortalAccount = typeof portalAccounts.$inferInsert;

/**
 * Technicians table - stores technician/worker information
 */
export const technicians = mysqlTable("technicians", {
  id: int("id").autoincrement().primaryKey(),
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
});

export type Technician = typeof technicians.$inferSelect;
export type InsertTechnician = typeof technicians.$inferInsert;

/**
 * Service categories table
 */
export const serviceCategories = mysqlTable("serviceCategories", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  icon: varchar("icon", { length: 50 }),
  color: varchar("color", { length: 20 }),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ServiceCategory = typeof serviceCategories.$inferSelect;
export type InsertServiceCategory = typeof serviceCategories.$inferInsert;

/**
 * Service requests table - main job/work order tracking
 */
export const serviceRequests = mysqlTable("serviceRequests", {
  id: int("id").autoincrement().primaryKey(),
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
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ServiceRequest = typeof serviceRequests.$inferSelect;
export type InsertServiceRequest = typeof serviceRequests.$inferInsert;

/**
 * Invoices table
 */
export const invoices = mysqlTable("invoices", {
  id: int("id").autoincrement().primaryKey(),
  invoiceNumber: varchar("invoiceNumber", { length: 50 }).notNull().unique(),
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
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Invoice = typeof invoices.$inferSelect;
export type InsertInvoice = typeof invoices.$inferInsert;

/**
 * Payments table
 */
export const payments = mysqlTable("payments", {
  id: int("id").autoincrement().primaryKey(),
  invoiceId: int("invoiceId").notNull(),
  clientId: int("clientId").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: mysqlEnum("method", ["cash", "credit_card", "debit_card", "check", "bank_transfer", "digital_wallet"]).notNull(),
  transactionId: varchar("transactionId", { length: 100 }),
  status: mysqlEnum("status", ["pending", "completed", "failed", "refunded"]).default("pending").notNull(),
  notes: text("notes"),
  processedAt: timestamp("processedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Payment = typeof payments.$inferSelect;
export type InsertPayment = typeof payments.$inferInsert;

/**
 * Schedule/Jobs table - for calendar scheduling
 */
export const scheduleSlots = mysqlTable("scheduleSlots", {
  id: int("id").autoincrement().primaryKey(),
  technicianId: int("technicianId").notNull(),
  serviceRequestId: int("serviceRequestId"),
  date: timestamp("date").notNull(),
  startTime: varchar("startTime", { length: 10 }).notNull(),
  endTime: varchar("endTime", { length: 10 }).notNull(),
  type: mysqlEnum("type", ["job", "break", "time_off", "meeting"]).default("job").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ScheduleSlot = typeof scheduleSlots.$inferSelect;
export type InsertScheduleSlot = typeof scheduleSlots.$inferInsert;

/**
 * Business settings table
 */
export const businessSettings = mysqlTable("businessSettings", {
  id: int("id").autoincrement().primaryKey(),
  businessName: varchar("businessName", { length: 255 }),
  phone: varchar("phone", { length: 20 }),
  email: varchar("email", { length: 320 }),
  address: text("address"),
  logo: text("logo"),
  taxRate: decimal("taxRate", { precision: 5, scale: 2 }).default("0.00").notNull(),
  currency: varchar("currency", { length: 10 }).default("USD").notNull(),
  timezone: varchar("timezone", { length: 50 }).default("America/New_York").notNull(),
  workingHoursStart: varchar("workingHoursStart", { length: 10 }).default("08:00").notNull(),
  workingHoursEnd: varchar("workingHoursEnd", { length: 10 }).default("18:00").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type BusinessSettings = typeof businessSettings.$inferSelect;
export type InsertBusinessSettings = typeof businessSettings.$inferInsert;


/**
 * Notifications table - stores all notifications sent to users
 */
export const notifications = mysqlTable("notifications", {
  id: int("id").autoincrement().primaryKey(),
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
});

export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = typeof notifications.$inferInsert;

/**
 * Notification preferences table - stores user notification settings
 */
export const notificationPreferences = mysqlTable("notificationPreferences", {
  id: int("id").autoincrement().primaryKey(),
  recipientType: mysqlEnum("recipientType", ["technician", "client", "admin"]).notNull(),
  recipientId: int("recipientId").notNull(),
  jobAssignments: boolean("jobAssignments").default(true).notNull(),
  appointmentReminders: boolean("appointmentReminders").default(true).notNull(),
  paymentConfirmations: boolean("paymentConfirmations").default(true).notNull(),
  statusUpdates: boolean("statusUpdates").default(true).notNull(),
  reminderHoursBefore: int("reminderHoursBefore").default(24).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type NotificationPreferences = typeof notificationPreferences.$inferSelect;
export type InsertNotificationPreferences = typeof notificationPreferences.$inferInsert;

/**
 * Push tokens table - stores device push notification tokens
 */
export const pushTokens = mysqlTable("pushTokens", {
  id: int("id").autoincrement().primaryKey(),
  recipientType: mysqlEnum("recipientType", ["technician", "client", "admin"]).notNull(),
  recipientId: int("recipientId").notNull(),
  token: varchar("token", { length: 500 }).notNull(),
  platform: mysqlEnum("platform", ["ios", "android", "web"]).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PushToken = typeof pushTokens.$inferSelect;
export type InsertPushToken = typeof pushTokens.$inferInsert;


/**
 * Recurring services table - stores maintenance contracts and recurring service schedules
 */
export const recurringServices = mysqlTable("recurringServices", {
  id: int("id").autoincrement().primaryKey(),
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
});

export type RecurringService = typeof recurringServices.$inferSelect;
export type InsertRecurringService = typeof recurringServices.$inferInsert;

/**
 * Recurring service instances table - tracks individual service requests generated from recurring schedules
 */
export const recurringServiceInstances = mysqlTable("recurringServiceInstances", {
  id: int("id").autoincrement().primaryKey(),
  recurringServiceId: int("recurringServiceId").notNull(),
  serviceRequestId: int("serviceRequestId"),
  scheduledDate: timestamp("scheduledDate").notNull(),
  status: mysqlEnum("status", ["pending", "scheduled", "completed", "skipped", "cancelled"]).default("pending").notNull(),
  completedAt: timestamp("completedAt"),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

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
  name: varchar("name", { length: 64 }).primaryKey(),
  value: int("value").default(0).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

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
  estimateNumber: varchar("estimateNumber", { length: 50 }).notNull().unique(),
  clientId: int("clientId").notNull().references(() => clients.id),
  categoryId: int("categoryId"),
  title: varchar("title", { length: 255 }).notNull(),
  propertyAddress: text("propertyAddress"),
  propertyType: mysqlEnum("propertyType", ["residential", "commercial"]).default("residential").notNull(),
  poNumber: varchar("poNumber", { length: 100 }),
  billingContact: varchar("billingContact", { length: 255 }),
  lineItems: json("lineItems").$type<{ description: string; quantity: number; unitPrice: number; optional?: boolean }[]>(),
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
});

export type Estimate = typeof estimates.$inferSelect;
export type InsertEstimate = typeof estimates.$inferInsert;

/**
 * Reusable estimate templates (Phase 1) — common jobs quoted repeatedly.
 */
export const estimateTemplates = mysqlTable("estimateTemplates", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  category: varchar("category", { length: 100 }),
  categoryId: int("categoryId"),
  lineItems: json("lineItems").$type<{ description: string; quantity: number; unitPrice: number; optional?: boolean }[]>(),
  taxRate: decimal("taxRate", { precision: 5, scale: 2 }).default("0.00").notNull(),
  terms: text("terms"),
  customerNotes: text("customerNotes"),
  propertyType: mysqlEnum("propertyType", ["residential", "commercial"]).default("residential").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type EstimateTemplate = typeof estimateTemplates.$inferSelect;
export type InsertEstimateTemplate = typeof estimateTemplates.$inferInsert;
