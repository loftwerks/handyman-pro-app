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
