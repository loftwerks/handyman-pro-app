/**
 * Phase 10E — paperwork: job documents (contracts, change orders,
 * pay apps, material orders) + document templates.
 *
 * - The builders (buildContract / buildChangeOrder / buildPayApp /
 *   buildMaterialOrder) are PURE and DETERMINISTIC: they render real
 *   job data only (client, estimate lines with Phase 6 price-book
 *   snapshots, the invoice/payment ledger, job cost entries). They
 *   are NEVER labelled AI — there is no AI provider key, and the
 *   content is a template render, not a model output. Missing data
 *   becomes a NAMED placeholder + needsReview: true (the 10C/10D
 *   pattern). Prices, dates, signatures and terms are never invented.
 * - A contract REFUSES to generate without the real client name, job
 *   address and scope lines (BAD_REQUEST naming the missing fields).
 * - Change orders are versioned: a new one supersedes the previous
 *   live change order for the same job (supersedesId); superseded
 *   rows stay readable, never deleted or overwritten.
 * - Pay apps are computed from the real invoice/payment ledger
 *   (billed to date, previously paid, balance due).
 * - Material orders resolve each line to the CURRENT price-book
 *   price when a priceBookItemId is linked, else the estimate's
 *   snapshot price; a line with no price at all is a $0 line — never
 *   an invented price (same rule as the 10B takeoffs).
 *
 * APPROVAL GATE (same hard rule as 10C/10D): a document may only
 * move to sent/signed after explicit owner/admin approval:
 * draft → approved → sent → signed; void from draft/approved.
 * Sending uses the Phase 7 delivery layer (SendGrid email, PDF
 * attached) and only when configured; unconfigured → {sent:false,
 * reason:'not_configured'} and the row stays 'approved'. Nothing is
 * ever actually sent without credentials AND owner approval.
 *
 * 'signed' is a STAFF-RECORDED state (signedByName + signedAt):
 * no e-signature provider exists, so this is never a cryptographic
 * claim — the code, the PDF and the notes all say so plainly.
 *
 * Documents are DB-only (content JSON); the PDF is rendered on
 * demand from the stored content with the Phase 2 hand-rolled PDF
 * writer, so no file bytes live on disk and no /api/job-docs serve
 * route is needed (unlike 10B's uploaded bid files).
 *
 * TENANCY (Phase 8): every function takes businessId first;
 * single-row getters return null, never undefined.
 */
import * as db from "./db";
import { formatMoney, PdfDoc, PDF_MARGIN, formatDate } from "./invoicePdf";
import { getEnvConfig } from "./integrations/config";
import { sendEmail } from "./integrations/sendgrid";
import type { FetchFn } from "./integrations/quickbooks";
import type {
  BusinessSettings,
  Client,
  Estimate,
  Invoice,
  JobDocument,
  JobDocumentContent,
  JobDocumentKind,
  PriceBookItem,
  ServiceRequest,
} from "../drizzle/schema";
import type { EstimateLineItemInput } from "./estimates";

// ---------------------------------------------------------------------------
// Money (integer cents — same rule as server/reports.ts)
// ---------------------------------------------------------------------------

function toCents(value: string | number | null | undefined): number {
  const n = typeof value === "string" ? parseFloat(value) : Number(value ?? 0);
  return Number.isNaN(n) ? 0 : Math.round(n * 100);
}

function money(cents: number): string {
  return formatMoney(cents / 100);
}

// ---------------------------------------------------------------------------
// Templates: {{named}} placeholders.
// ---------------------------------------------------------------------------

export const TEMPLATE_PLACEHOLDERS = [
  "clientName",
  "jobAddress",
  "jobTitle",
  "businessName",
  "businessPhone",
  "businessEmail",
  "estimateNumber",
  "total",
] as const;

export type TemplateValues = Record<string, string | null | undefined>;

/**
 * PURE: substitute {{name}} placeholders. A placeholder with no value
 * (or not in the known list) is left verbatim and reported in
 * `unresolved` — never silently dropped, never invented.
 */
export function renderTemplate(
  template: string,
  values: TemplateValues,
): { text: string; unresolved: string[] } {
  const unresolved: string[] = [];
  const text = template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_match, name: string) => {
    const value = values[name];
    if (value === null || value === undefined || String(value).trim() === "") {
      if (!unresolved.includes(name)) unresolved.push(name);
      return `{{${name}}}`;
    }
    return String(value);
  });
  return { text, unresolved };
}

function placeholderFor(name: string): string {
  return `[${name} not on file]`;
}

// ---------------------------------------------------------------------------
// Shared builder inputs
// ---------------------------------------------------------------------------

export interface DocumentBusiness {
  name: string | null;
  phone: string | null;
  email: string | null;
  address?: string | null;
}

export interface DocumentClient {
  name: string;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
}

export interface DocumentJob {
  title: string;
  address?: string | null;
  description?: string | null;
}

export interface DocumentEstimate {
  estimateNumber: string;
  lineItems: EstimateLineItemInput[];
  subtotal: string | number;
  taxAmount: string | number;
  total: string | number;
  terms?: string | null;
}

function businessFromSettings(settings: BusinessSettings | null): DocumentBusiness {
  return {
    name: settings?.businessName ?? null,
    phone: settings?.phone ?? null,
    email: settings?.email ?? null,
    address: settings?.address ?? null,
  };
}

function clientAddress(client: DocumentClient): string | null {
  if (client.address) return client.address;
  const cityLine = [client.city, client.state, client.zipCode].filter(Boolean).join(", ");
  return cityLine || null;
}

function jobAddress(job: DocumentJob, client: DocumentClient): string | null {
  return job.address ?? clientAddress(client);
}

function templateValues(
  business: DocumentBusiness,
  client: DocumentClient,
  job: DocumentJob,
  estimate: DocumentEstimate | null,
  total: string | null,
): TemplateValues {
  return {
    clientName: client.name,
    jobAddress: jobAddress(job, client),
    jobTitle: job.title,
    businessName: business.name,
    businessPhone: business.phone,
    businessEmail: business.email,
    estimateNumber: estimate?.estimateNumber ?? null,
    total,
  };
}

function applyTemplate(
  templateBody: string | null | undefined,
  values: TemplateValues,
): { paragraphs: string[]; placeholders: string[] } {
  if (!templateBody || templateBody.trim() === "") return { paragraphs: [], placeholders: [] };
  const { text, unresolved } = renderTemplate(templateBody, values);
  return {
    paragraphs: text.split(/\n+/).map((p) => p.trim()).filter(Boolean),
    placeholders: unresolved.map((name) => placeholderFor(name)),
  };
}

function finalize(
  content: Omit<JobDocumentContent, "needsReview">,
): JobDocumentContent {
  return { ...content, needsReview: content.placeholders.length > 0 };
}

function estimateLinesToDocLines(items: EstimateLineItemInput[]): JobDocumentContent["lines"] {
  return items.map((item) => {
    const qty = Number(item.quantity) || 0;
    const unit = Number(item.unitPrice) || 0;
    return {
      description: item.description,
      quantity: qty,
      unitPrice: Math.round(unit * 100) / 100,
      total: Math.round(qty * unit * 100) / 100,
    };
  });
}

// ---------------------------------------------------------------------------
// Contract — refuses without client name, job address, scope lines.
// ---------------------------------------------------------------------------

export interface ContractBuilderInput {
  business: DocumentBusiness;
  client: DocumentClient;
  job: DocumentJob;
  estimate?: DocumentEstimate | null;
  templateBody?: string | null;
}

/**
 * PURE: build a contract from real job data. Throws (naming the
 * missing fields) when the client name, the job address, or the scope
 * lines are missing — a contract is never generated with invented
 * parties, addresses or scope.
 */
export function buildContract(input: ContractBuilderInput): JobDocumentContent {
  const missing: string[] = [];
  if (!input.client.name?.trim()) missing.push("client name");
  const address = jobAddress(input.job, input.client);
  if (!address) missing.push("job address");
  const scopeLines = input.estimate ? estimateLinesToDocLines(input.estimate.lineItems) : [];
  if (scopeLines.length === 0) missing.push("scope lines (no estimate lines on file for this job)");
  if (missing.length > 0) {
    throw new Error(`Cannot generate a contract: missing ${missing.join(", ")}`);
  }
  const estimate = input.estimate as DocumentEstimate;
  const values = templateValues(input.business, input.client, input.job, estimate, money(toCents(estimate.total)));
  const template = applyTemplate(input.templateBody, values);
  const paragraphs = [
    ...template.paragraphs,
    `${input.business.name ?? "HandyPro"} agrees to perform the work described below for ${input.client.name} at ${address}.`,
    `Job: ${input.job.title}${input.job.description ? ` — ${input.job.description}` : ""}.`,
    estimate.terms
      ? `Terms: ${estimate.terms}`
      : "Terms (template default): payment due on completion. This line comes from the document template, not from the estimate — review before sending.",
  ];
  const placeholders = [...template.placeholders];
  if (!input.business.phone) placeholders.push(placeholderFor("business phone"));
  if (!input.business.email) placeholders.push(placeholderFor("business email"));
  return finalize({
    heading: `Contract — ${input.job.title}`,
    paragraphs,
    lines: scopeLines,
    totals: [
      { label: "Subtotal", value: money(toCents(estimate.subtotal)) },
      { label: "Tax", value: money(toCents(estimate.taxAmount)) },
      { label: "Total", value: money(toCents(estimate.total)) },
    ],
    placeholders,
  });
}

// ---------------------------------------------------------------------------
// Change order — versioned, supersedes the previous live one.
// ---------------------------------------------------------------------------

export interface ChangeOrderLineInput {
  description: string;
  quantity: number;
  /** Null = no price supplied — the line is a $0 line, never invented. */
  unitPrice: number | null;
}

export interface ChangeOrderBuilderInput {
  business: DocumentBusiness;
  client: DocumentClient;
  job: DocumentJob;
  estimate?: DocumentEstimate | null;
  /** 0 when no previous change order exists for the job. */
  previousVersion: number;
  changes: ChangeOrderLineInput[];
  reason?: string | null;
  templateBody?: string | null;
}

/** PURE: next version number for a job's change-order sequence. */
export function nextChangeOrderVersion(previousVersion: number | null | undefined): number {
  return (previousVersion ?? 0) + 1;
}

/**
 * PURE: build a change order. Changed scope comes from the caller
 * (staff-entered); an empty change list is a named placeholder +
 * needsReview, never an invented scope. Prices come from the caller
 * or stay $0 when not supplied.
 */
export function buildChangeOrder(input: ChangeOrderBuilderInput): JobDocumentContent {
  const estimate = input.estimate ?? null;
  const values = templateValues(
    input.business,
    input.client,
    input.job,
    estimate,
    estimate ? money(toCents(estimate.total)) : null,
  );
  const template = applyTemplate(input.templateBody, values);
  const placeholders = [...template.placeholders];
  const lines: JobDocumentContent["lines"] = [];
  if (input.changes.length === 0) {
    placeholders.push("[no change lines supplied — add the changed scope before sending]");
  }
  for (const change of input.changes) {
    const qty = Number(change.quantity) || 0;
    const unit = change.unitPrice === null || change.unitPrice === undefined ? 0 : Number(change.unitPrice) || 0;
    if (change.unitPrice === null || change.unitPrice === undefined) {
      placeholders.push(`[no price supplied for "${change.description}" — $0 line]`);
    }
    lines.push({
      description: change.description,
      quantity: qty,
      unitPrice: Math.round(unit * 100) / 100,
      total: Math.round(qty * unit * 100) / 100,
    });
  }
  const netChangeCents = lines.reduce((sum, l) => sum + toCents(l.total), 0);
  const totals: { label: string; value: string }[] = [
    { label: "Net change", value: money(netChangeCents) },
  ];
  if (estimate) {
    totals.push({
      label: "Revised contract total",
      value: money(toCents(estimate.total) + netChangeCents),
    });
  } else {
    placeholders.push("[no estimate on file — revised contract total cannot be computed]");
  }
  const paragraphs = [
    ...template.paragraphs,
    `Change order ${input.previousVersion + 1} for ${input.job.title} (${input.client.name}).` +
      (input.previousVersion > 0 ? ` Supersedes change order ${input.previousVersion}.` : ""),
    ...(input.reason ? [`Reason: ${input.reason}`] : []),
    "All other contract terms remain unchanged.",
  ];
  return finalize({ heading: `Change Order ${input.previousVersion + 1} — ${input.job.title}`, paragraphs, lines, totals, placeholders });
}

// ---------------------------------------------------------------------------
// Pay app — computed from the real invoice/payment ledger.
// ---------------------------------------------------------------------------

export interface PayAppBuilderInput {
  business: DocumentBusiness;
  client: DocumentClient;
  job: DocumentJob;
  invoices: Invoice[];
  templateBody?: string | null;
}

/**
 * PURE: build a payment application from the ledger. Billed to date
 * is the sum of non-cancelled invoice totals for the job; previously
 * paid is the sum of amountPaid on those invoices (the ledger's own
 * completed-payment sum — see server/stripe.ts); balance due is the
 * difference. No invoice on file → zeros + a named placeholder +
 * needsReview, never an invented amount.
 */
export function buildPayApp(input: PayAppBuilderInput): JobDocumentContent {
  const live = input.invoices.filter((inv) => inv.status !== "cancelled");
  const values = templateValues(input.business, input.client, input.job, null, null);
  const template = applyTemplate(input.templateBody, values);
  const placeholders = [...template.placeholders];
  if (live.length === 0) {
    placeholders.push("[no invoices on file for this job yet — nothing billed to date]");
  }
  const billedCents = live.reduce((sum, inv) => sum + toCents(inv.total), 0);
  const paidCents = live.reduce((sum, inv) => sum + toCents(inv.amountPaid), 0);
  const balanceCents = Math.max(0, billedCents - paidCents);
  const lines: JobDocumentContent["lines"] = live.map((inv) => ({
    description: `Invoice ${inv.invoiceNumber} (${inv.status})`,
    quantity: 1,
    unitPrice: Math.round(toCents(inv.total) / 100),
    total: Math.round(toCents(inv.total) / 100),
    note: inv.status === "paid" ? "paid in full" : `paid ${money(toCents(inv.amountPaid))} of ${money(toCents(inv.total))}`,
  }));
  const paragraphs = [
    ...template.paragraphs,
    `Payment application for ${input.job.title} (${input.client.name}). Amounts below come from the invoice and payment ledger for this job — nothing estimated.`,
  ];
  return finalize({
    heading: `Payment Application — ${input.job.title}`,
    paragraphs,
    lines,
    totals: [
      { label: "Billed to date", value: money(billedCents) },
      { label: "Previously paid", value: money(paidCents) },
      { label: "Balance due (amount requested)", value: money(balanceCents) },
    ],
    placeholders,
  });
}

// ---------------------------------------------------------------------------
// Material order — current book price when linked, snapshot otherwise,
// $0 line when no price exists.
// ---------------------------------------------------------------------------

export interface MaterialOrderLineInput {
  description: string;
  quantity: number;
  priceBookItemId?: number | null;
  /** Snapshot unit price from the estimate line (when the line has one). */
  unitPrice?: number | null;
}

export interface MaterialOrderBuilderInput {
  business: DocumentBusiness;
  client: DocumentClient;
  job: DocumentJob;
  estimate?: DocumentEstimate | null;
  /** All price-book items for the business (for link resolution). */
  priceBookItems: PriceBookItem[];
  /** Staff-selected lines; when omitted, derived from the estimate. */
  materialLines?: MaterialOrderLineInput[] | null;
  templateBody?: string | null;
}

/**
 * PURE: resolve one material line to a priced line. Linked item →
 * CURRENT price-book price (never the stale snapshot); unlinked line
 * with a snapshot price → the snapshot, flagged "verify before
 * ordering"; no price anywhere → $0 line + named placeholder. A
 * linked SERVICE item is excluded (labour is not a material) and
 * reported, not silently dropped.
 */
export function resolveMaterialLine(
  line: MaterialOrderLineInput,
  priceBookItems: PriceBookItem[],
): {
  line?: JobDocumentContent["lines"][number];
  excluded?: { description: string; reason: string };
  placeholder?: string;
} {
  if (line.priceBookItemId != null) {
    const item = priceBookItems.find((p) => p.id === line.priceBookItemId);
    if (!item) {
      return { placeholder: `[price-book item ${line.priceBookItemId} for "${line.description}" not found — $0 line]` };
    }
    if (item.type !== "material") {
      return { excluded: { description: line.description, reason: `linked price-book item "${item.name}" is a service, not a material` } };
    }
    if (!item.active) {
      const snapshot = line.unitPrice === null || line.unitPrice === undefined ? 0 : Number(line.unitPrice) || 0;
      if (snapshot === 0) {
        return { placeholder: `[price-book item "${item.name}" is inactive and no snapshot price exists — $0 line]` };
      }
      return {
        line: {
          description: line.description,
          quantity: Number(line.quantity) || 0,
          unitPrice: Math.round(snapshot * 100) / 100,
          total: Math.round((Number(line.quantity) || 0) * snapshot * 100) / 100,
          note: `price-book item "${item.name}" inactive — snapshot price used, verify before ordering`,
        },
      };
    }
    const unit = Number(item.unitPrice) || 0;
    return {
      line: {
        description: line.description,
        quantity: Number(line.quantity) || 0,
        unitPrice: Math.round(unit * 100) / 100,
        total: Math.round((Number(line.quantity) || 0) * unit * 100) / 100,
        note: `current price-book price for "${item.name}"`,
      },
    };
  }
  if (line.unitPrice === null || line.unitPrice === undefined) {
    return { placeholder: `[no price on file for "${line.description}" — $0 line]` };
  }
  const unit = Number(line.unitPrice) || 0;
  return {
    line: {
      description: line.description,
      quantity: Number(line.quantity) || 0,
      unitPrice: Math.round(unit * 100) / 100,
      total: Math.round((Number(line.quantity) || 0) * unit * 100) / 100,
      note: "snapshot price from the estimate — verify before ordering",
    },
  };
}

/**
 * PURE: build a material order. When no lines are supplied, they are
 * derived from the estimate: every line except those linked to a
 * SERVICE price-book item (labour is excluded, never ordered as a
 * material). No estimate / no lines → a named placeholder +
 * needsReview, never an invented order.
 */
export function buildMaterialOrder(input: MaterialOrderBuilderInput): JobDocumentContent {
  const estimate = input.estimate ?? null;
  const values = templateValues(input.business, input.client, input.job, estimate, estimate ? money(toCents(estimate.total)) : null);
  const template = applyTemplate(input.templateBody, values);
  const placeholders = [...template.placeholders];
  const excludedLines: { description: string; reason: string }[] = [];

  let sourceLines: MaterialOrderLineInput[];
  if (input.materialLines && input.materialLines.length > 0) {
    sourceLines = input.materialLines;
  } else if (estimate) {
    sourceLines = estimate.lineItems.map((item) => ({
      description: item.description,
      quantity: Number(item.quantity) || 0,
      priceBookItemId: item.priceBookItemId ?? null,
      unitPrice: Number(item.unitPrice) || 0,
    }));
  } else {
    sourceLines = [];
  }

  const lines: JobDocumentContent["lines"] = [];
  for (const source of sourceLines) {
    const resolved = resolveMaterialLine(source, input.priceBookItems);
    if (resolved.line) {
      // A $0 priced line still lands in the order (explicit $0, never hidden).
      lines.push(resolved.line);
      if (resolved.line.unitPrice === 0 && !resolved.line.note?.includes("$0")) {
        // $0 because the snapshot itself was 0 — name it.
        placeholders.push(`[no price on file for "${source.description}" — $0 line]`);
      }
    } else if (resolved.placeholder) {
      placeholders.push(resolved.placeholder);
      lines.push({
        description: source.description,
        quantity: Number(source.quantity) || 0,
        unitPrice: 0,
        total: 0,
        note: "no price on file — $0 line",
      });
    } else if (resolved.excluded) {
      excludedLines.push(resolved.excluded);
    }
  }
  if (sourceLines.length === 0) {
    placeholders.push("[no material lines found — select material lines from the estimate]");
  }
  const totalCents = lines.reduce((sum, l) => sum + toCents(l.total), 0);
  const paragraphs = [
    ...template.paragraphs,
    `Material order for ${input.job.title} (${input.client.name}). Prices are the current price-book price where a price-book item is linked, otherwise the estimate's snapshot price. $0 lines have no price on file — never an invented price.`,
  ];
  return finalize({
    heading: `Material Order — ${input.job.title}`,
    paragraphs,
    lines,
    totals: [{ label: "Order total", value: money(totalCents) }],
    placeholders,
    excludedLines: excludedLines.length > 0 ? excludedLines : undefined,
  });
}

// ---------------------------------------------------------------------------
// Kind labels / titles
// ---------------------------------------------------------------------------

export const JOB_DOCUMENT_KIND_LABELS: Record<JobDocumentKind, string> = {
  contract: "Contract",
  change_order: "Change Order",
  pay_app: "Payment Application",
  material_order: "Material Order",
};

function documentTitle(kind: JobDocumentKind, job: DocumentJob, version: number): string {
  const label = JOB_DOCUMENT_KIND_LABELS[kind];
  return kind === "change_order" ? `${label} ${version} — ${job.title}` : `${label} — ${job.title}`;
}

// ---------------------------------------------------------------------------
// Generate / state machine
// ---------------------------------------------------------------------------

export interface GenerateJobDocumentInput {
  jobId: number;
  kind: JobDocumentKind;
  estimateId?: number | null;
  /** Change-order lines (staff-entered changed scope). */
  changes?: ChangeOrderLineInput[] | null;
  /** Material-order lines (staff-selected). */
  lines?: MaterialOrderLineInput[] | null;
  reason?: string | null;
}

async function loadJobContext(businessId: number, jobId: number) {
  const job = await db.getServiceRequestById(businessId, jobId);
  if (!job) throw new Error(`Job ${jobId} not found`);
  const client = await db.getClientById(businessId, job.clientId);
  if (!client) throw new Error(`Client ${job.clientId} for job ${jobId} not found`);
  const settings = await db.getBusinessSettings(businessId);
  return { job, client, settings, business: businessFromSettings(settings) };
}

function toDocumentEstimate(estimate: Estimate | null): DocumentEstimate | null {
  if (!estimate) return null;
  return {
    estimateNumber: estimate.estimateNumber,
    lineItems: (estimate.lineItems ?? []) as EstimateLineItemInput[],
    subtotal: estimate.subtotal,
    taxAmount: estimate.taxAmount,
    total: estimate.total,
    terms: estimate.terms,
  };
}

async function pickEstimate(
  businessId: number,
  job: ServiceRequest,
  client: Client,
  estimateId?: number | null,
): Promise<DocumentEstimate | null> {
  if (estimateId != null) {
    const estimate = await db.getEstimateById(businessId, estimateId);
    if (!estimate) throw new Error(`Estimate ${estimateId} not found`);
    return toDocumentEstimate(estimate);
  }
  const forJob = await db.getEstimatesForServiceRequest(businessId, job.id);
  if (forJob.length > 0) return toDocumentEstimate(forJob[0]);
  const forClient = await db.getEstimates(businessId, { clientId: client.id });
  return forClient.length > 0 ? toDocumentEstimate(forClient[0]) : null;
}

/**
 * Generate a draft document from real job data. Throws when the job
 * or client is missing, or when a contract lacks the required fields
 * (the error names them). Change orders version + supersede.
 */
export async function generateJobDocument(
  businessId: number,
  input: GenerateJobDocumentInput,
  createdByUserId?: number | null,
): Promise<JobDocument | null> {
  const { job, client, business } = await loadJobContext(businessId, input.jobId);
  const docClient: DocumentClient = {
    name: client.name,
    email: client.email,
    address: client.address,
    city: client.city,
    state: client.state,
    zipCode: client.zipCode,
  };
  const docJob: DocumentJob = { title: job.title, address: job.address, description: job.description };
  const template = await db.getDefaultDocumentTemplate(businessId, input.kind);
  const templateBody = template?.bodyTemplate ?? null;
  const estimate = await pickEstimate(businessId, job, client, input.estimateId);

  let version = 1;
  let supersedesId: number | null = null;
  let content: JobDocumentContent;

  switch (input.kind) {
    case "contract":
      content = buildContract({ business, client: docClient, job: docJob, estimate, templateBody });
      break;
    case "change_order": {
      const previous = await db.getLatestChangeOrder(businessId, job.id);
      version = nextChangeOrderVersion(previous?.version);
      supersedesId = previous?.id ?? null;
      content = buildChangeOrder({
        business,
        client: docClient,
        job: docJob,
        estimate,
        previousVersion: previous?.version ?? 0,
        changes: input.changes ?? [],
        reason: input.reason ?? null,
        templateBody,
      });
      break;
    }
    case "pay_app": {
      const invoices = await db.getInvoicesForServiceRequest(businessId, job.id);
      content = buildPayApp({ business, client: docClient, job: docJob, invoices, templateBody });
      break;
    }
    case "material_order": {
      const priceBookItems = await db.getPriceBookItems(businessId);
      content = buildMaterialOrder({
        business,
        client: docClient,
        job: docJob,
        estimate,
        priceBookItems,
        materialLines: input.lines ?? null,
        templateBody,
      });
      break;
    }
  }

  const id = await db.createJobDocument({
    businessId,
    jobId: job.id,
    kind: input.kind,
    title: documentTitle(input.kind, docJob, version),
    content,
    status: "draft",
    version,
    supersedesId,
    createdByUserId: createdByUserId ?? null,
  });
  return db.getJobDocumentById(businessId, id);
}

function assertTransition(doc: JobDocument, from: JobDocument["status"][], to: string): void {
  if (!from.includes(doc.status)) {
    throw new Error(`Job document ${doc.id} is ${doc.status} — cannot move to ${to} from ${doc.status}`);
  }
}

/** Approve a draft (draft → approved). Only from 'draft'. */
export async function approveJobDocument(businessId: number, id: number, userId: number) {
  const doc = await db.getJobDocumentById(businessId, id);
  if (!doc) throw new Error(`Job document ${id} not found`);
  assertTransition(doc, ["draft"], "approved");
  return db.updateJobDocument(businessId, id, {
    status: "approved",
    approvedByUserId: userId,
    approvedAt: new Date(),
  });
}

/**
 * Decline a draft (draft → void). The pre-approval rejection; 'void'
 * is the post-approval one. Both land on the same terminal status.
 */
export async function declineJobDocument(businessId: number, id: number) {
  const doc = await db.getJobDocumentById(businessId, id);
  if (!doc) throw new Error(`Job document ${id} not found`);
  assertTransition(doc, ["draft"], "void");
  return db.updateJobDocument(businessId, id, { status: "void" });
}

/** Void a draft or approved document (draft/approved → void). */
export async function voidJobDocument(businessId: number, id: number) {
  const doc = await db.getJobDocumentById(businessId, id);
  if (!doc) throw new Error(`Job document ${id} not found`);
  assertTransition(doc, ["draft", "approved"], "void");
  return db.updateJobDocument(businessId, id, { status: "void" });
}

export type SendJobDocumentResult =
  | { sent: true; channel: "email"; providerMessageId: string | null }
  | { sent: false; reason: "not_configured" | "no_recipient" | "error"; missingVars?: string[]; error?: string };

export interface SendJobDocumentOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchFn;
}

/**
 * Send an APPROVED document by email (SendGrid, PDF attached).
 * Refuses honestly when unconfigured (row stays 'approved') and
 * when the client has no email. 'sent' is set only after the
 * provider accepts the message; the attempt is logged in
 * messageDeliveries (relatedType 'job_document'). Never throws for
 * expected states.
 */
export async function sendJobDocument(
  businessId: number,
  id: number,
  opts: SendJobDocumentOptions = {},
): Promise<SendJobDocumentResult> {
  const doc = await db.getJobDocumentById(businessId, id);
  if (!doc) throw new Error(`Job document ${id} not found`);
  assertTransition(doc, ["approved"], "sent");
  const { job, client, settings } = await loadJobContext(businessId, doc.jobId);
  if (!client.email) return { sent: false, reason: "no_recipient" };

  const env = opts.env ?? process.env;
  const cfg = getEnvConfig("sendgrid", env);
  if (!cfg.configured) {
    return { sent: false, reason: "not_configured", missingVars: cfg.missingEnvVars };
  }
  const integrationSettings = await db.getIntegrationSettings(businessId, "sendgrid");
  if (integrationSettings && !integrationSettings.enabled) {
    return { sent: false, reason: "not_configured", missingVars: ["sendgrid disabled in integration settings"] };
  }

  const pdf = generateJobDocumentPdf({ document: doc, business: businessFromSettings(settings), client, job });
  const businessName = settings?.businessName ?? "HandyPro";
  try {
    const result = await sendEmail({
      apiKey: env.SENDGRID_API_KEY as string,
      fromEmail: integrationSettings?.senderEmail ?? (env.SENDGRID_FROM_EMAIL as string),
      fromName: integrationSettings?.senderName ?? (env.SENDGRID_FROM_NAME as string | undefined) ?? null,
      toEmail: client.email.trim(),
      toName: client.name ?? null,
      message: {
        subject: `${doc.title} — ${businessName}`,
        text: `Hi ${client.name},\n\nPlease find attached: ${doc.title} for "${job.title}".\n\n— ${businessName}`,
        html: `<p>Hi ${client.name},</p><p>Please find attached: ${doc.title} for &quot;${job.title}&quot;.</p><p>— ${businessName}</p>`,
      },
      attachment: { filename: `${doc.title.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`, base64Content: pdf.toString("base64") },
      fetchImpl: opts.fetchImpl,
    });
    await db
      .createMessageDelivery({
        businessId,
        channel: "email",
        direction: "outbound",
        clientId: client.id,
        relatedType: "job_document",
        relatedId: doc.id,
        provider: "sendgrid",
        providerMessageId: result.messageId,
        status: "sent",
        recipient: client.email,
        subject: `${doc.title} — ${businessName}`,
        body: `Job document sent: ${doc.title}`,
        error: null,
      })
      .catch(() => undefined);
    await db.updateJobDocument(businessId, id, { status: "sent", sentAt: new Date() });
    return { sent: true, channel: "email", providerMessageId: result.messageId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db
      .createMessageDelivery({
        businessId,
        channel: "email",
        direction: "outbound",
        clientId: client.id,
        relatedType: "job_document",
        relatedId: doc.id,
        provider: "sendgrid",
        providerMessageId: null,
        status: "failed",
        recipient: client.email,
        subject: `${doc.title} — ${businessName}`,
        body: `Job document send failed: ${doc.title}`,
        error: message,
      })
      .catch(() => undefined);
    return { sent: false, reason: "error", error: message };
  }
}

/**
 * Record a signature on a SENT document (sent → signed).
 * STAFF-RECORDED ONLY: no e-signature provider exists. The signer
 * name is the person who signed on paper / in person, recorded by
 * the staff member calling this — never a cryptographic claim.
 */
export async function signJobDocument(businessId: number, id: number, signerName: string) {
  const doc = await db.getJobDocumentById(businessId, id);
  if (!doc) throw new Error(`Job document ${id} not found`);
  assertTransition(doc, ["sent"], "signed");
  if (!signerName?.trim()) throw new Error("signerName is required to record a signature");
  return db.updateJobDocument(businessId, id, {
    status: "signed",
    signedAt: new Date(),
    signedByName: signerName.trim(),
  });
}

// ---------------------------------------------------------------------------
// PDF (Phase 2 hand-rolled writer — same pattern as the invoice PDF)
// ---------------------------------------------------------------------------

export interface JobDocumentPdfInput {
  document: JobDocument;
  business: DocumentBusiness;
  client: DocumentClient & { name: string };
  job: DocumentJob;
}

export function generateJobDocumentPdf(input: JobDocumentPdfInput): Buffer {
  const doc = new PdfDoc();
  const content = input.document.content;
  const businessName = input.business.name ?? "HandyPro";
  const label = JOB_DOCUMENT_KIND_LABELS[input.document.kind];

  doc.line(PDF_MARGIN, 18, true, businessName, 22);
  if (input.business.address) doc.paragraph(PDF_MARGIN, 10, false, input.business.address, 60, 13);
  if (input.business.phone) doc.line(PDF_MARGIN, 10, false, input.business.phone, 13);
  if (input.business.email) doc.line(PDF_MARGIN, 10, false, input.business.email, 13);
  doc.text(430, 792 - PDF_MARGIN - 4, 16, true, label.toUpperCase());
  doc.text(430, 792 - PDF_MARGIN - 24, 10, false, `v${input.document.version} — ${input.document.status}`);
  doc.move(10);
  doc.rule();
  doc.move(18);

  doc.line(PDF_MARGIN, 14, true, input.document.title, 18);
  doc.move(4);
  const address = jobAddress(input.job, input.client);
  doc.line(PDF_MARGIN, 11, true, "Client", 15);
  doc.line(PDF_MARGIN, 10, false, input.client.name, 13);
  if (address) doc.line(PDF_MARGIN, 10, false, address, 13);
  if (input.client.email) doc.line(PDF_MARGIN, 10, false, input.client.email, 13);
  doc.move(6);
  doc.line(PDF_MARGIN, 11, true, "Job", 15);
  doc.line(PDF_MARGIN, 10, false, input.job.title, 13);
  if (input.job.description) doc.paragraph(PDF_MARGIN, 10, false, input.job.description, 95, 13);
  doc.move(12);

  if (!content) {
    doc.line(PDF_MARGIN, 10, false, "No content stored for this document.", 13);
    return doc.toBuffer();
  }

  for (const paragraph of content.paragraphs) {
    doc.paragraph(PDF_MARGIN, 10, false, paragraph, 95, 13);
    doc.move(4);
  }
  doc.move(6);

  if (content.lines.length > 0) {
    doc.ensureRoom(60);
    doc.line(PDF_MARGIN, 10, true, "Description", 14);
    doc.text(380, doc.cursorY + 14, 10, true, "Qty");
    doc.text(425, doc.cursorY + 14, 10, true, "Unit Price");
    doc.text(505, doc.cursorY + 14, 10, true, "Amount");
    doc.rule(doc.cursorY + 4);
    doc.move(6);
    for (const line of content.lines) {
      const descLines = line.description.split(/\n+/);
      const rowHeight = descLines.length * 13 + 4;
      doc.ensureRoom(rowHeight + 6);
      const rowTop = doc.cursorY;
      descLines.forEach((part, idx) => {
        doc.text(PDF_MARGIN, rowTop - idx * 13, 10, false, part.slice(0, 58));
      });
      doc.text(380, rowTop, 10, false, String(line.quantity));
      doc.text(425, rowTop, 10, false, formatMoney(line.unitPrice));
      doc.text(505, rowTop, 10, false, formatMoney(line.total));
      doc.move(rowHeight);
      if (line.note) {
        doc.text(PDF_MARGIN, doc.cursorY + 13, 9, false, line.note.slice(0, 95));
        doc.move(2);
      }
    }
    doc.move(4);
    doc.rule();
    doc.move(16);
  }

  for (const total of content.totals) {
    doc.text(400, doc.cursorY, 11, true, total.label);
    doc.text(505, doc.cursorY, 11, true, total.value);
    doc.move(16);
  }
  doc.move(8);

  if (content.placeholders.length > 0) {
    doc.line(PDF_MARGIN, 11, true, "Needs review — missing information", 15);
    for (const placeholder of content.placeholders) {
      doc.paragraph(PDF_MARGIN, 10, false, `• ${placeholder}`, 95, 13);
    }
    doc.move(8);
  }
  if (content.excludedLines && content.excludedLines.length > 0) {
    doc.line(PDF_MARGIN, 11, true, "Not included", 15);
    for (const excluded of content.excludedLines) {
      doc.paragraph(PDF_MARGIN, 10, false, `• ${excluded.description} — ${excluded.reason}`, 95, 13);
    }
    doc.move(8);
  }

  doc.move(12);
  if (input.document.status === "signed") {
    doc.line(PDF_MARGIN, 11, true, "Signature (staff-recorded)", 15);
    doc.paragraph(
      PDF_MARGIN,
      10,
      false,
      `Signed by ${input.document.signedByName ?? "—"} on ${formatDate(input.document.signedAt)}. ` +
        "This is a staff-recorded signature — no electronic-signature provider was used and this is not a cryptographic signature.",
      95,
      13,
    );
  } else {
    doc.line(PDF_MARGIN, 10, false, "Signature: ___________________________________________    Date: ______________", 13);
    doc.move(6);
    doc.paragraph(
      PDF_MARGIN,
      9,
      false,
      "Signatures on HandyPro documents are recorded by staff. No electronic-signature provider is connected.",
      95,
      12,
    );
  }

  return doc.toBuffer();
}

/** Load the context and render the stored document's PDF. */
export async function exportJobDocumentPdf(businessId: number, id: number): Promise<Buffer> {
  const doc = await db.getJobDocumentById(businessId, id);
  if (!doc) throw new Error(`Job document ${id} not found`);
  const { job, client, settings } = await loadJobContext(businessId, doc.jobId);
  return generateJobDocumentPdf({
    document: doc,
    business: businessFromSettings(settings),
    client: { name: client.name, email: client.email, address: client.address, city: client.city, state: client.state, zipCode: client.zipCode },
    job: { title: job.title, address: job.address, description: job.description },
  });
}
