import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import {
  clientCommunications,
  clients,
  invoiceDeliveries,
  invoiceReceipts,
  invoices,
  messageDeliveries,
  notifications,
  outboundMessages,
  payments,
  serviceRequests,
} from "../drizzle/schema";
import * as db from "../server/db";
import { generateInvoicePdf, generateReceiptPdf } from "../server/invoicePdf";
import { runSchedulerTick } from "../server/recurring-scheduler";

const TEST_CLIENT_NAME = "Phase2 Invoicing Test Client";

let clientId = 0;
const createdInvoiceIds: number[] = [];
const createdPaymentIds: number[] = [];
const createdRequestIds: number[] = [];
const createdDeliveryIds: number[] = [];
const createdReceiptIds: number[] = [];

async function cleanupTestRows() {
  const conn = await db.getDb();
  if (!conn) return;
  for (const id of createdDeliveryIds) {
    await conn.delete(invoiceDeliveries).where(eq(invoiceDeliveries.id, id));
  }
  for (const id of createdReceiptIds) {
    await conn.delete(invoiceReceipts).where(eq(invoiceReceipts.id, id));
  }
  for (const id of createdPaymentIds) {
    await conn.delete(payments).where(eq(payments.id, id));
  }
  for (const id of createdInvoiceIds) {
    await conn.delete(notifications).where(eq(notifications.relatedEntityId, id));
    await conn.delete(invoices).where(eq(invoices.id, id));
  }
  for (const id of createdRequestIds) {
    await conn.delete(serviceRequests).where(eq(serviceRequests.id, id));
  }
  if (clientId) {
    await conn.delete(notifications).where(eq(notifications.recipientId, clientId));
    // Phase 10C: the scheduler tick (runSchedulerTick, exercised by this
    // file) queues approval-gated follow-ups as outboundMessages rows,
    // which FK-reference clients — remove them before the client.
    const queued = await conn
      .select({ id: outboundMessages.id })
      .from(outboundMessages)
      .where(eq(outboundMessages.clientId, clientId));
    for (const { id } of queued) {
      await conn.delete(messageDeliveries).where(eq(messageDeliveries.relatedId, id));
      await conn.delete(clientCommunications).where(eq(clientCommunications.relatedId, id));
    }
    await conn.delete(outboundMessages).where(eq(outboundMessages.clientId, clientId));
    await conn.delete(clients).where(eq(clients.id, clientId));
  }
  createdInvoiceIds.length = 0;
  createdPaymentIds.length = 0;
  createdRequestIds.length = 0;
  createdDeliveryIds.length = 0;
  createdReceiptIds.length = 0;
}

async function makeInvoice(overrides: Record<string, unknown> = {}) {
  const invoiceNumber = await db.generateInvoiceNumber(1);
  const id = await db.createInvoice({
    businessId: 1,
    invoiceNumber,
    clientId,
    items: [{ description: "Test repair", quantity: 1, unitPrice: 100, total: 100 }],
    subtotal: "100.00",
    taxRate: "0.00",
    taxAmount: "0.00",
    total: "100.00",
    status: "draft",
    dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    ...overrides,
  } as never);
  createdInvoiceIds.push(id);
  return id;
}

function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000);
}

beforeAll(async () => {
  const conn = await db.getDb();
  expect(conn, "dev DB must be available (DATABASE_URL from .env)").toBeTruthy();
  clientId = await db.createClient({ businessId: 1, name: TEST_CLIENT_NAME, email: "phase2-invoicing@example.com" });
});

afterAll(async () => {
  await cleanupTestRows();
});

// ---------------------------------------------------------------------------
// PDF generation (pure — no DB)
// ---------------------------------------------------------------------------

describe("invoice PDF generation", () => {
  const baseInput = {
    invoiceNumber: "INV-000123",
    issuedAt: new Date("2026-11-29"),
    dueDate: new Date("2026-12-13"),
    business: { name: "HandyPro Demo Co.", address: "1 Main St, Detroit, MI", phone: "555-0100", email: "office@example.com" },
    client: { name: "Test Client", email: "client@example.com", address: "2 Oak Ave", city: "Detroit", state: "MI", zipCode: "48201" },
    items: [
      { description: "Fix leaking faucet in kitchen", quantity: 2, unitPrice: 75, total: 150 },
      { description: "Replace worn-out garbage disposal unit under the sink", quantity: 1, unitPrice: 220.5, total: 220.5 },
    ],
    subtotal: "370.50",
    taxRate: "6.00",
    taxAmount: "22.23",
    total: "392.73",
    amountPaid: "0.00",
    notes: "Thank you — payment due within 14 days.",
  };

  it("generates a structurally valid PDF containing the invoice number and total", () => {
    const pdf = generateInvoicePdf(baseInput);
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain("INV-000123");
    expect(text).toContain("$392.73");
    expect(text).toContain("Fix leaking faucet in kitchen");
    expect(text).toContain("/Type /Page");
    // xref offset must point at the xref table (structural validity).
    const startxref = Number(text.match(/startxref\n(\d+)/)?.[1]);
    expect(Number.isFinite(startxref)).toBe(true);
    expect(text.slice(startxref, startxref + 4)).toBe("xref");
  });

  it("shows balance due and the honest no-payment-link line when no Stripe URL exists", () => {
    const pdf = generateInvoicePdf({ ...baseInput, amountPaid: "100.00" });
    const text = pdf.toString("latin1");
    expect(text).toContain("$292.73"); // 392.73 - 100.00 balance due
    expect(text).toContain("Online payment link not yet available");
  });

  it("shows the payment URL when a Stripe session exists", () => {
    const pdf = generateInvoicePdf({ ...baseInput, paymentUrl: "https://checkout.stripe.com/pay/cs_test_123" });
    const text = pdf.toString("latin1");
    expect(text).toContain("https://checkout.stripe.com/pay/cs_test_123");
  });

  it("handles many line items across pages and empty items", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      description: `Line item ${i + 1} with a fairly long description to force wrapping across lines`,
      quantity: 1,
      unitPrice: 10,
      total: 10,
    }));
    const pdf = generateInvoicePdf({ ...baseInput, items: many, total: "600.00", subtotal: "600.00" });
    const text = pdf.toString("latin1");
    expect(text).toContain("Line item 60");
    expect((text.match(/\/Type \/Page/g) || []).length).toBeGreaterThan(1);

    const empty = generateInvoicePdf({ ...baseInput, items: [] });
    expect(empty.toString("latin1")).toContain("No line items.");
  });

  it("generates a receipt PDF with receipt number, amount and balance", () => {
    const pdf = generateReceiptPdf({
      receiptNumber: "RCP-000042",
      issuedAt: new Date("2026-11-29"),
      invoiceNumber: "INV-000123",
      clientName: "Test Client",
      amount: "392.73",
      method: "cash",
      invoiceTotal: "392.73",
      balanceDue: "0.00",
    });
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("RCP-000042");
    expect(text).toContain("$392.73");
    expect(text).toContain("Payment Receipt");
  });
});

// ---------------------------------------------------------------------------
// Delivery queue / send
// ---------------------------------------------------------------------------

describe("invoice numbering (Phase 5 fix)", () => {
  it("parallel generateInvoiceNumber calls return distinct numbers", async () => {
    // The old count-based generator raced: two simultaneous callers got
    // the same COUNT(*)+1 and the second insert threw on the unique
    // invoiceNumber constraint (intermittent invoice-pdf-delivery
    // failures in parallel full-suite runs). The counters-table
    // generator must never repeat a number under concurrency.
    const numbers = await Promise.all(
      Array.from({ length: 8 }, () => db.generateInvoiceNumber(1))
    );
    expect(new Set(numbers).size).toBe(numbers.length);
    for (const n of numbers) expect(n).toMatch(/^INV-\d{6}$/);
  });
});

describe("invoice delivery queue", () => {
  it("deliverInvoice flips draft -> sent and records a queued (not emailed) delivery", async () => {
    const invoiceId = await makeInvoice({ status: "draft" });
    const result = await db.deliverInvoice(1, invoiceId);

    expect(result.status).toBe("queued");
    expect(result.fileName).toBe(result.invoice.invoiceNumber + ".pdf");
    expect(Buffer.from(result.pdfBase64, "base64").toString("latin1").startsWith("%PDF-1.4")).toBe(true);
    expect(result.invoice.status).toBe("sent");

    const deliveries = await db.getInvoiceDeliveries(1, invoiceId);
    expect(deliveries.length).toBe(1);
    createdDeliveryIds.push(deliveries[0].id);
    expect(deliveries[0].type).toBe("invoice");
    expect(deliveries[0].status).toBe("queued");
    expect(deliveries[0].recipient).toBe("phase2-invoicing@example.com");
    expect(deliveries[0].note).toContain("No email provider configured");
    expect(deliveries[0].pdfReference).toBe(result.fileName);
  });

  it("re-delivering a sent invoice adds another queued row and leaves status sent", async () => {
    const invoiceId = await makeInvoice({ status: "draft" });
    await db.deliverInvoice(1, invoiceId);
    const second = await db.deliverInvoice(1, invoiceId);
    expect(second.invoice.status).toBe("sent");
    const deliveries = await db.getInvoiceDeliveries(1, invoiceId);
    expect(deliveries.length).toBe(2);
    for (const d of deliveries) createdDeliveryIds.push(d.id);
  });

  it("refuses to deliver paid or cancelled invoices", async () => {
    const paidId = await makeInvoice({ status: "paid" });
    await expect(db.deliverInvoice(1, paidId)).rejects.toThrow(/already paid/);
    const cancelledId = await makeInvoice({ status: "cancelled" });
    await expect(db.deliverInvoice(1, cancelledId)).rejects.toThrow(/cancelled/);
  });
});

// ---------------------------------------------------------------------------
// Overdue handling + reminders + cadence
// ---------------------------------------------------------------------------

describe("overdue handling", () => {
  it("flips past-due sent invoices to overdue and leaves the rest alone", async () => {
    const pastDueSent = await makeInvoice({ status: "sent", dueDate: daysAgo(1) });
    const futureSent = await makeInvoice({ status: "sent", dueDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000) });
    const pastDueDraft = await makeInvoice({ status: "draft", dueDate: daysAgo(1) });
    const pastDuePaid = await makeInvoice({ status: "paid", dueDate: daysAgo(1) });

    const flipped = await db.markOverdueInvoices(1);
    // NOTE: do NOT assert flipped contains pastDueSent. A parallel test
    // file (scheduler-push-dashboard) runs the scheduler tick, which also
    // flips overdue invoices — if that tick runs between makeInvoice and
    // this call, pastDueSent is already overdue and not in this call's
    // return. The status assertion below verifies the flip either way.
    expect(flipped).not.toContain(futureSent);
    expect(flipped).not.toContain(pastDueDraft);
    expect(flipped).not.toContain(pastDuePaid);

    expect((await db.getInvoiceById(1, pastDueSent))?.status).toBe("overdue");
    expect((await db.getInvoiceById(1, futureSent))?.status).toBe("sent");
    expect((await db.getInvoiceById(1, pastDueDraft))?.status).toBe("draft");
    expect((await db.getInvoiceById(1, pastDuePaid))?.status).toBe("paid");

    const overdue = await db.getOverdueInvoices(1);
    expect(overdue.map((i) => i.id)).toContain(pastDueSent);
  });

  it("queues an overdue reminder once per day, and rejects non-overdue invoices", async () => {
    const overdueId = await makeInvoice({ status: "overdue", dueDate: daysAgo(2) });
    const first = await db.queueOverdueReminder(1, overdueId);
    expect(first.queued).toBe(true);
    if (first.deliveryId) createdDeliveryIds.push(first.deliveryId);

    const second = await db.queueOverdueReminder(1, overdueId);
    expect(second.queued).toBe(false);
    expect(second.reason).toMatch(/already queued today/);

    const sentId = await makeInvoice({ status: "sent", dueDate: daysAgo(1) });
    await expect(db.queueOverdueReminder(1, sentId)).rejects.toThrow(/must be overdue/);
  });

  it("respects the configured reminder cadence (days since last reminder)", async () => {
    const overdueId = await makeInvoice({ status: "overdue", dueDate: daysAgo(10) });
    // A reminder went out 10 days ago: with the default 7-day cadence a
    // new one is due; with a 30-day cadence it is not.
    const oldReminderId = await db.createInvoiceDelivery({
      businessId: 1,
      invoiceId: overdueId,
      channel: "email",
      type: "reminder",
      status: "queued",
      recipient: "phase2-invoicing@example.com",
      note: "old test reminder",
      createdAt: daysAgo(10),
    } as never);
    createdDeliveryIds.push(oldReminderId);

    const originalDays = await db.getOverdueReminderDays(1);
    expect(originalDays).toBe(7);
    try {
      await db.upsertBusinessSettings(1, { overdueReminderDays: 30 });
      expect(await db.getOverdueReminderDays(1)).toBe(30);
      // Cadence is per-invoice: this invoice was reminded 10 days ago,
      // inside the 30-day window, so it must NOT get another reminder.
      // (Other overdue invoices in the shared dev DB may still qualify —
      // assert on this invoice's rows only.)
      await db.processOverdueInvoices(1);
      expect((await db.getInvoiceDeliveries(1, overdueId)).filter((d) => d.type === "reminder").length).toBe(1);

      await db.upsertBusinessSettings(1, { overdueReminderDays: 7 });
      await db.processOverdueInvoices(1);
      const reminders = (await db.getInvoiceDeliveries(1, overdueId)).filter((d) => d.type === "reminder");
      expect(reminders.length).toBe(2);
      for (const d of reminders) {
        if (!createdDeliveryIds.includes(d.id)) createdDeliveryIds.push(d.id);
      }
    } finally {
      await db.upsertBusinessSettings(1, { overdueReminderDays: 7 });
    }
  });

  it("scheduler tick flips overdue invoices and reports them", async () => {
    const pastDueSent = await makeInvoice({ status: "sent", dueDate: daysAgo(1) });
    // A parallel test file (scheduler-push-dashboard) also runs the
    // scheduler tick; if it already flipped this invoice, this tick has
    // nothing new to report. Only assert the report count when this tick
    // is the one doing the flip — the status check below verifies the
    // outcome either way.
    const wasAlreadyOverdue = (await db.getInvoiceById(1, pastDueSent))?.status === "overdue";
    const status = await runSchedulerTick();
    if (!wasAlreadyOverdue) {
      expect(status.invoicesOverdue).toBeGreaterThanOrEqual(1);
    }
    expect((await db.getInvoiceById(1, pastDueSent))?.status).toBe("overdue");
    const deliveries = await db.getInvoiceDeliveries(1, pastDueSent);
    expect(deliveries.some((d) => d.type === "reminder")).toBe(true);
    for (const d of deliveries) {
      if (!createdDeliveryIds.includes(d.id)) createdDeliveryIds.push(d.id);
    }
    const stats = await db.getDashboardStats(1);
    expect(stats.overdueInvoices).toBeGreaterThanOrEqual(1);
    expect(parseFloat(stats.overdueTotal)).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Receipts + client counters
// ---------------------------------------------------------------------------

describe("receipts and client counters", () => {
  it("creates one receipt per completed payment and increments totalSpent once, even on retry", async () => {
    const invoiceId = await makeInvoice({ status: "sent", total: "100.00", subtotal: "100.00" });
    const before = await db.getClientById(1, clientId);
    const beforeSpent = parseFloat(before?.totalSpent ?? "0");

    const paymentId = await db.createPayment({
      businessId: 1,
      invoiceId,
      clientId,
      amount: "100.00",
      method: "cash",
      status: "completed",
      processedAt: new Date(),
    });
    createdPaymentIds.push(paymentId);

    await db.notifyPaymentConfirmation(1, invoiceId, paymentId);
    const receipts = await db.getInvoiceReceipts(1, invoiceId);
    expect(receipts.length).toBe(1);
    createdReceiptIds.push(receipts[0].id);
    expect(receipts[0].receiptNumber).toBe(`RCP-${String(paymentId).padStart(6, "0")}`);
    expect(receipts[0].amount).toBe("100.00");

    const afterFirst = await db.getClientById(1, clientId);
    expect(parseFloat(afterFirst?.totalSpent ?? "0")).toBeCloseTo(beforeSpent + 100, 2);

    // Retried completion: same payment, same invoice — no second receipt,
    // no second totalSpent increment.
    await db.notifyPaymentConfirmation(1, invoiceId, paymentId);
    expect((await db.getInvoiceReceipts(1, invoiceId)).length).toBe(1);
    const afterRetry = await db.getClientById(1, clientId);
    expect(parseFloat(afterRetry?.totalSpent ?? "0")).toBeCloseTo(beforeSpent + 100, 2);

    // The receipt PDF renders from the receipt row.
    const { pdf, fileName } = await db.buildReceiptPdf(1, receipts[0].id);
    expect(fileName).toBe(receipts[0].receiptNumber + ".pdf");
    expect(pdf.toString("latin1")).toContain(receipts[0].receiptNumber);
  });

  it("reconciles an earlier partial payment when the invoice completes", async () => {
    const invoiceId = await makeInvoice({ status: "sent", total: "100.00", subtotal: "100.00" });
    const before = await db.getClientById(1, clientId);
    const beforeSpent = parseFloat(before?.totalSpent ?? "0");

    const partialId = await db.createPayment({
      businessId: 1,
      invoiceId,
      clientId,
      amount: "40.00",
      method: "cash",
      status: "completed",
      processedAt: new Date(),
    });
    const finalId = await db.createPayment({
      businessId: 1,
      invoiceId,
      clientId,
      amount: "60.00",
      method: "cash",
      status: "completed",
      processedAt: new Date(),
    });
    createdPaymentIds.push(partialId, finalId);

    // Completion fires once, for the final payment — both payments get receipts.
    await db.notifyPaymentConfirmation(1, invoiceId, finalId);
    const receipts = await db.getInvoiceReceipts(1, invoiceId);
    expect(receipts.map((r) => r.paymentId).sort()).toEqual([partialId, finalId].sort());
    for (const r of receipts) createdReceiptIds.push(r.id);
    const after = await db.getClientById(1, clientId);
    expect(parseFloat(after?.totalSpent ?? "0")).toBeCloseTo(beforeSpent + 100, 2);
  });

  it("does not create a receipt for a pending payment", async () => {
    const invoiceId = await makeInvoice({ status: "sent" });
    const paymentId = await db.createPayment({
      businessId: 1,
      invoiceId,
      clientId,
      amount: "100.00",
      method: "cash",
      status: "pending",
    });
    createdPaymentIds.push(paymentId);
    await db.notifyPaymentConfirmation(1, invoiceId, paymentId);
    expect(await db.getInvoiceReceipts(1, invoiceId)).toEqual([]);
  });

  it("increments totalJobs exactly once per job completion", async () => {
    const before = await db.getClientById(1, clientId);
    const beforeJobs = before?.totalJobs ?? 0;

    const requestId = await db.createServiceRequest({
      businessId: 1,
      clientId,
      title: "Phase2 Counter Test Job",
      status: "scheduled",
    });
    createdRequestIds.push(requestId);

    await db.updateServiceRequest(1, requestId, { status: "completed" });
    expect((await db.getClientById(1, clientId))?.totalJobs).toBe(beforeJobs + 1);

    // Re-saving an already-completed job must not count again.
    await db.updateServiceRequest(1, requestId, { status: "completed", notes: "touched again" });
    expect((await db.getClientById(1, clientId))?.totalJobs).toBe(beforeJobs + 1);

    const secondId = await db.createServiceRequest({
      businessId: 1,
      clientId,
      title: "Phase2 Counter Test Job 2",
      status: "scheduled",
    });
    createdRequestIds.push(secondId);
    await db.updateServiceRequest(1, secondId, { status: "completed" });
    expect((await db.getClientById(1, clientId))?.totalJobs).toBe(beforeJobs + 2);
  });
});
