import { eq, desc, and, gte, lte, sql, like, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import {
  InsertUser,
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
} from "../drizzle/schema";
import { ENV } from "./_core/env";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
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

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

// ============ CLIENT FUNCTIONS ============
export async function getClients(search?: string) {
  const db = await getDb();
  if (!db) return [];

  if (search) {
    return db
      .select()
      .from(clients)
      .where(or(like(clients.name, `%${search}%`), like(clients.email, `%${search}%`), like(clients.phone, `%${search}%`)))
      .orderBy(desc(clients.createdAt));
  }

  return db.select().from(clients).orderBy(desc(clients.createdAt));
}

export async function getClientById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(clients).where(eq(clients.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function createClient(data: InsertClient) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(clients).values(data);
  return result[0].insertId;
}

export async function updateClient(id: number, data: Partial<InsertClient>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(clients).set(data).where(eq(clients.id, id));
}

export async function deleteClient(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(clients).where(eq(clients.id, id));
}

// ============ TECHNICIAN FUNCTIONS ============
export async function getTechnicians() {
  const db = await getDb();
  if (!db) return [];

  return db.select().from(technicians).orderBy(technicians.name);
}

export async function getTechnicianById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(technicians).where(eq(technicians.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function createTechnician(data: InsertTechnician) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(technicians).values(data);
  return result[0].insertId;
}

export async function updateTechnician(id: number, data: Partial<InsertTechnician>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(technicians).set(data).where(eq(technicians.id, id));
}

export async function updateTechnicianLocation(id: number, latitude: string, longitude: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(technicians)
    .set({
      currentLatitude: latitude,
      currentLongitude: longitude,
      lastLocationUpdate: new Date(),
    })
    .where(eq(technicians.id, id));
}

export async function deleteTechnician(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(technicians).where(eq(technicians.id, id));
}

// ============ SERVICE CATEGORY FUNCTIONS ============
export async function getServiceCategories() {
  const db = await getDb();
  if (!db) return [];

  return db.select().from(serviceCategories).where(eq(serviceCategories.isActive, true)).orderBy(serviceCategories.name);
}

export async function createServiceCategory(data: InsertServiceCategory) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(serviceCategories).values(data);
  return result[0].insertId;
}

export async function updateServiceCategory(id: number, data: Partial<InsertServiceCategory>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(serviceCategories).set(data).where(eq(serviceCategories.id, id));
}

// ============ SERVICE REQUEST FUNCTIONS ============
export async function getServiceRequests(filters?: { status?: string; clientId?: number; technicianId?: number }) {
  const db = await getDb();
  if (!db) return [];

  let query = db.select().from(serviceRequests);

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
    return db
      .select()
      .from(serviceRequests)
      .where(and(...conditions))
      .orderBy(desc(serviceRequests.createdAt));
  }

  return db.select().from(serviceRequests).orderBy(desc(serviceRequests.createdAt));
}

export async function getServiceRequestById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(serviceRequests).where(eq(serviceRequests.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getServiceRequestsByDate(date: Date) {
  const db = await getDb();
  if (!db) return [];

  const startOfDay = new Date(date);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(date);
  endOfDay.setHours(23, 59, 59, 999);

  return db
    .select()
    .from(serviceRequests)
    .where(and(gte(serviceRequests.scheduledDate, startOfDay), lte(serviceRequests.scheduledDate, endOfDay)))
    .orderBy(serviceRequests.scheduledStartTime);
}

export async function createServiceRequest(data: InsertServiceRequest) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(serviceRequests).values(data);
  return result[0].insertId;
}

export async function updateServiceRequest(id: number, data: Partial<InsertServiceRequest>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(serviceRequests).set(data).where(eq(serviceRequests.id, id));
}

export async function deleteServiceRequest(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(serviceRequests).where(eq(serviceRequests.id, id));
}

// ============ INVOICE FUNCTIONS ============
export async function getInvoices(filters?: { status?: string; clientId?: number }) {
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
    return db
      .select()
      .from(invoices)
      .where(and(...conditions))
      .orderBy(desc(invoices.createdAt));
  }

  return db.select().from(invoices).orderBy(desc(invoices.createdAt));
}

export async function getInvoiceById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function createInvoice(data: InsertInvoice) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(invoices).values(data);
  return result[0].insertId;
}

export async function updateInvoice(id: number, data: Partial<InsertInvoice>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(invoices).set(data).where(eq(invoices.id, id));
}

export async function deleteInvoice(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(invoices).where(eq(invoices.id, id));
}

export async function generateInvoiceNumber() {
  const db = await getDb();
  if (!db) return `INV-${Date.now()}`;

  const result = await db.select({ count: sql<number>`COUNT(*)` }).from(invoices);
  const count = result[0]?.count || 0;
  return `INV-${String(count + 1).padStart(6, "0")}`;
}

// ============ PAYMENT FUNCTIONS ============
export async function getPayments(invoiceId?: number) {
  const db = await getDb();
  if (!db) return [];

  if (invoiceId) {
    return db.select().from(payments).where(eq(payments.invoiceId, invoiceId)).orderBy(desc(payments.createdAt));
  }

  return db.select().from(payments).orderBy(desc(payments.createdAt));
}

export async function createPayment(data: InsertPayment) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(payments).values(data);
  return result[0].insertId;
}

export async function updatePayment(id: number, data: Partial<InsertPayment>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(payments).set(data).where(eq(payments.id, id));
}

// ============ SCHEDULE FUNCTIONS ============
export async function getScheduleSlots(filters?: { technicianId?: number; date?: Date; startDate?: Date; endDate?: Date }) {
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
      .where(and(...conditions))
      .orderBy(scheduleSlots.date, scheduleSlots.startTime);
  }

  return db.select().from(scheduleSlots).orderBy(scheduleSlots.date, scheduleSlots.startTime);
}

export async function createScheduleSlot(data: InsertScheduleSlot) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(scheduleSlots).values(data);
  return result[0].insertId;
}

export async function updateScheduleSlot(id: number, data: Partial<InsertScheduleSlot>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(scheduleSlots).set(data).where(eq(scheduleSlots.id, id));
}

export async function deleteScheduleSlot(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(scheduleSlots).where(eq(scheduleSlots.id, id));
}

// ============ BUSINESS SETTINGS FUNCTIONS ============
export async function getBusinessSettings() {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(businessSettings).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function upsertBusinessSettings(data: InsertBusinessSettings) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await getBusinessSettings();
  if (existing) {
    await db.update(businessSettings).set(data).where(eq(businessSettings.id, existing.id));
  } else {
    await db.insert(businessSettings).values(data);
  }
}

// ============ DASHBOARD STATS ============
export async function getDashboardStats() {
  const db = await getDb();
  if (!db) {
    return {
      todayJobs: 0,
      pendingRequests: 0,
      completedJobs: 0,
      totalRevenue: "0.00",
    };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const [todayJobsResult, pendingResult, completedResult, revenueResult] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(serviceRequests)
      .where(and(gte(serviceRequests.scheduledDate, today), lte(serviceRequests.scheduledDate, tomorrow))),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(serviceRequests)
      .where(eq(serviceRequests.status, "new")),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(serviceRequests)
      .where(eq(serviceRequests.status, "completed")),
    db.select({ total: sql<string>`COALESCE(SUM(total), 0)` }).from(invoices).where(eq(invoices.status, "paid")),
  ]);

  return {
    todayJobs: todayJobsResult[0]?.count || 0,
    pendingRequests: pendingResult[0]?.count || 0,
    completedJobs: completedResult[0]?.count || 0,
    totalRevenue: revenueResult[0]?.total || "0.00",
  };
}


// ============ NOTIFICATION FUNCTIONS ============
export async function getNotifications(filters?: {
  recipientType?: string;
  recipientId?: number;
  isRead?: boolean;
  type?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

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

export async function getNotificationById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(notifications).where(eq(notifications.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function createNotification(data: InsertNotification) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(notifications).values(data);
  return result[0].insertId;
}

export async function markNotificationRead(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(eq(notifications.id, id));
}

export async function markAllNotificationsRead(recipientType: string, recipientId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(
      and(
        eq(notifications.recipientType, recipientType as any),
        eq(notifications.recipientId, recipientId),
        eq(notifications.isRead, false)
      )
    );
}

export async function getUnreadNotificationCount(recipientType: string, recipientId: number) {
  const db = await getDb();
  if (!db) return 0;

  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientType, recipientType as any),
        eq(notifications.recipientId, recipientId),
        eq(notifications.isRead, false)
      )
    );

  return result[0]?.count || 0;
}

export async function deleteNotification(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(notifications).where(eq(notifications.id, id));
}

// ============ NOTIFICATION PREFERENCES FUNCTIONS ============
export async function getNotificationPreferences(recipientType: string, recipientId: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.recipientType, recipientType as any),
        eq(notificationPreferences.recipientId, recipientId)
      )
    )
    .limit(1);

  return result.length > 0 ? result[0] : undefined;
}

export async function upsertNotificationPreferences(
  recipientType: string,
  recipientId: number,
  data: Partial<InsertNotificationPreferences>
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await getNotificationPreferences(recipientType, recipientId);

  if (existing) {
    await db
      .update(notificationPreferences)
      .set(data)
      .where(eq(notificationPreferences.id, existing.id));
  } else {
    await db.insert(notificationPreferences).values({
      recipientType: recipientType as any,
      recipientId,
      ...data,
    });
  }
}

// ============ PUSH TOKEN FUNCTIONS ============
export async function getPushTokens(recipientType: string, recipientId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(pushTokens)
    .where(
      and(
        eq(pushTokens.recipientType, recipientType as any),
        eq(pushTokens.recipientId, recipientId),
        eq(pushTokens.isActive, true)
      )
    );
}

export async function registerPushToken(data: InsertPushToken) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Check if token already exists
  const existing = await db
    .select()
    .from(pushTokens)
    .where(eq(pushTokens.token, data.token))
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
      .where(eq(pushTokens.id, existing[0].id));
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
export async function sendNotification(params: {
  recipientType: "technician" | "client" | "admin";
  recipientId: number;
  type: "job_assignment" | "appointment_reminder" | "payment_confirmation" | "status_update" | "general";
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: number;
}) {
  // Check notification preferences
  const prefs = await getNotificationPreferences(params.recipientType, params.recipientId);

  // If preferences exist, check if this notification type is enabled
  if (prefs) {
    if (params.type === "job_assignment" && !prefs.jobAssignments) return null;
    if (params.type === "appointment_reminder" && !prefs.appointmentReminders) return null;
    if (params.type === "payment_confirmation" && !prefs.paymentConfirmations) return null;
    if (params.type === "status_update" && !prefs.statusUpdates) return null;
  }

  // Create the notification record
  const notificationId = await createNotification({
    recipientType: params.recipientType,
    recipientId: params.recipientId,
    type: params.type,
    title: params.title,
    message: params.message,
    relatedEntityType: params.relatedEntityType,
    relatedEntityId: params.relatedEntityId,
  });

  // Get push tokens for the recipient
  const tokens = await getPushTokens(params.recipientType, params.recipientId);

  // In a production app, you would send push notifications here using Expo's push notification service
  // For now, we just log the notification
  if (tokens.length > 0) {
    console.log(`[Notification] Would send push to ${tokens.length} device(s):`, {
      title: params.title,
      body: params.message,
      data: {
        type: params.type,
        relatedEntityType: params.relatedEntityType,
        relatedEntityId: params.relatedEntityId,
      },
    });
  }

  return notificationId;
}

// ============ NOTIFICATION TRIGGERS ============
export async function notifyJobAssignment(serviceRequestId: number, technicianId: number) {
  const request = await getServiceRequestById(serviceRequestId);
  const technician = await getTechnicianById(technicianId);
  const client = request?.clientId ? await getClientById(request.clientId) : null;

  if (!request || !technician) return;

  // Notify technician
  await sendNotification({
    recipientType: "technician",
    recipientId: technicianId,
    type: "job_assignment",
    title: "New Job Assignment",
    message: `You have been assigned to: ${request.title}${client ? ` for ${client.name}` : ""}`,
    relatedEntityType: "serviceRequest",
    relatedEntityId: serviceRequestId,
  });
}

export async function notifyAppointmentReminder(serviceRequestId: number) {
  const request = await getServiceRequestById(serviceRequestId);
  if (!request) return;

  const client = await getClientById(request.clientId);
  const technician = request.technicianId ? await getTechnicianById(request.technicianId) : null;

  // Notify client
  if (client) {
    await sendNotification({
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
  }

  // Notify technician
  if (technician && request.technicianId) {
    await sendNotification({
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

export async function notifyPaymentConfirmation(invoiceId: number, paymentId: number) {
  const invoice = await getInvoiceById(invoiceId);
  if (!invoice) return;

  const client = await getClientById(invoice.clientId);

  // Notify client
  if (client) {
    await sendNotification({
      recipientType: "client",
      recipientId: invoice.clientId,
      type: "payment_confirmation",
      title: "Payment Received",
      message: `Thank you! Your payment of $${parseFloat(invoice.total).toFixed(2)} for invoice ${invoice.invoiceNumber} has been received.`,
      relatedEntityType: "invoice",
      relatedEntityId: invoiceId,
    });
  }

  // Notify admin (business owner)
  await sendNotification({
    recipientType: "admin",
    recipientId: 1, // Default admin ID
    type: "payment_confirmation",
    title: "Payment Received",
    message: `Payment of $${parseFloat(invoice.total).toFixed(2)} received from ${client?.name || "Unknown"} for invoice ${invoice.invoiceNumber}`,
    relatedEntityType: "invoice",
    relatedEntityId: invoiceId,
  });
}

export async function notifyStatusUpdate(serviceRequestId: number, newStatus: string) {
  const request = await getServiceRequestById(serviceRequestId);
  if (!request) return;

  const client = await getClientById(request.clientId);

  const statusMessages: Record<string, string> = {
    scheduled: "Your service request has been scheduled",
    in_progress: "Work has started on your service request",
    completed: "Your service request has been completed",
    cancelled: "Your service request has been cancelled",
  };

  // Notify client
  if (client) {
    await sendNotification({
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


// ============ RECURRING SERVICES FUNCTIONS ============
export async function getRecurringServices(filters?: { clientId?: number; status?: string }) {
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
      .where(and(...conditions))
      .orderBy(desc(recurringServices.createdAt));
  }

  return db.select().from(recurringServices).orderBy(desc(recurringServices.createdAt));
}

export async function getRecurringServiceById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(recurringServices).where(eq(recurringServices.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function createRecurringService(data: InsertRecurringService) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(recurringServices).values(data);
  return result[0].insertId;
}

export async function updateRecurringService(id: number, data: Partial<InsertRecurringService>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(recurringServices).set(data).where(eq(recurringServices.id, id));
}

export async function deleteRecurringService(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Delete all instances first
  await db.delete(recurringServiceInstances).where(eq(recurringServiceInstances.recurringServiceId, id));
  
  // Then delete the recurring service
  await db.delete(recurringServices).where(eq(recurringServices.id, id));
}

export async function pauseRecurringService(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(recurringServices).set({ status: "paused" }).where(eq(recurringServices.id, id));
}

export async function resumeRecurringService(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(recurringServices).set({ status: "active" }).where(eq(recurringServices.id, id));
}

// ============ RECURRING SERVICE INSTANCES FUNCTIONS ============
export async function getRecurringServiceInstances(filters?: { recurringServiceId?: number; status?: string }) {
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
      .where(and(...conditions))
      .orderBy(desc(recurringServiceInstances.scheduledDate));
  }

  return db.select().from(recurringServiceInstances).orderBy(desc(recurringServiceInstances.scheduledDate));
}

export async function createRecurringServiceInstance(data: InsertRecurringServiceInstance) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(recurringServiceInstances).values(data);
  return result[0].insertId;
}

export async function updateRecurringServiceInstance(id: number, data: Partial<InsertRecurringServiceInstance>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(recurringServiceInstances).set(data).where(eq(recurringServiceInstances.id, id));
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

export async function generateServiceRequestFromRecurring(recurringServiceId: number) {
  const recurring = await getRecurringServiceById(recurringServiceId);
  if (!recurring || recurring.status !== "active") return null;

  // Create a service request from the recurring service
  const serviceRequestId = await createServiceRequest({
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

  await updateRecurringService(recurringServiceId, {
    lastServiceDate: recurring.nextServiceDate,
    nextServiceDate: shouldEnd ? null : nextDate,
    status: shouldEnd ? "completed" : "active",
  });

  return { serviceRequestId, instanceId };
}

export async function processRecurringServices() {
  const db = await getDb();
  if (!db) return;

  // Get all active recurring services where nextServiceDate is today or earlier
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const activeRecurring = await db
    .select()
    .from(recurringServices)
    .where(
      and(
        eq(recurringServices.status, "active"),
        lte(recurringServices.nextServiceDate, today)
      )
    );

  for (const recurring of activeRecurring) {
    await generateServiceRequestFromRecurring(recurring.id);
  }
}
