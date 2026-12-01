/**
 * Phase 10B — solicitation checklists, bid forms, packet assembly.
 *
 * - Checklist rows are created by STAFF confirming generator
 *   candidates (confirmChecklistCandidates, bulk) or by hand; the
 *   generator never creates rows itself. Confirm is IDEMPOTENT:
 *   confirming the same candidate twice returns the existing row
 *   instead of a duplicate (QA D2, 2026-12-01 — same pattern as 10A
 *   createScreenedOpportunity; a duplicate pending item would block
 *   packet assembly).
 * - `fillFormFromProfile` is DETERMINISTIC (Phase 9 §3): values come
 *   only from the business settings row, the bid profile, company
 *   documents, and the opportunity's takeoff total. A value that is
 *   not on file stays null and is named in `unfilled` — never
 *   invented. The bid amount comes from the priced takeoff total when
 *   one exists, else empty. The bond amount/percentage comes from the
 *   bond checklist items when stated, else empty. EIN comes only from
 *   a stored W-9 company document.
 * - Packet completeness is a PURE function (computePacketCompleteness)
 *   over checklist + required forms + required company-doc kinds.
 *   `assemblePacket` stores the snapshot and marks 'assembled' ONLY
 *   when the missing list is empty — otherwise the packet stays
 *   'draft' with the missing list. There is no API path to 'submitted'
 *   yet (a later phase owns the actual submission); the status exists
 *   in the enum for it.
 * - The packet PDF is generated ON DEMAND from the live rows with the
 *   same hand-rolled writer as invoices (server/invoicePdf.ts) — no
 *   stored blob, no new dependency.
 *
 * TENANCY (Phase 8): every function takes businessId first;
 * single-row getters return null, never undefined.
 */
import { and, asc, eq } from "drizzle-orm";
import {
  bidChecklistItems,
  bidForms,
  bidPackets,
  type BidChecklistCategory,
  type BidChecklistStatus,
  type BidFormKey,
  type BidFormStatus,
  type InsertBidChecklistItem,
  type InsertBidForm,
  type InsertBidPacket,
} from "../drizzle/schema";
import { getDb } from "./db";
import * as db from "./db";
import { getBidOpportunityById, getBidProfileRow } from "./bidBoard";
import { getBidTakeoffs } from "./bidTakeoffs";
import { getCompanyDocuments, parseJsonObject } from "./bidDocs";
import {
  formatDate,
  formatMoney,
  PdfDoc,
  PDF_MARGIN,
} from "./invoicePdf";

// ---------------------------------------------------------------------------
// Checklist items
// ---------------------------------------------------------------------------

export async function getBidChecklistItems(businessId: number, opportunityId: number) {
  const dbConn = await getDb();
  if (!dbConn) return [];
  return dbConn
    .select()
    .from(bidChecklistItems)
    .where(
      and(
        eq(bidChecklistItems.businessId, businessId),
        eq(bidChecklistItems.opportunityId, opportunityId),
      ),
    )
    .orderBy(asc(bidChecklistItems.id));
}

export async function getBidChecklistItemById(businessId: number, id: number) {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(bidChecklistItems)
    .where(and(eq(bidChecklistItems.businessId, businessId), eq(bidChecklistItems.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createBidChecklistItem(data: InsertBidChecklistItem): Promise<number> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  const result = await dbConn.insert(bidChecklistItems).values(data);
  return result[0].insertId;
}

/**
 * PURE: dedupe key for a checklist item — (category, title). The title
 * is compared case- and whitespace-insensitively (mirror of the 10A
 * dedupeKey normalisation: trim + lowercase, plus collapsing internal
 * whitespace so "Bid  bond (5%)" matches "Bid bond (5%)").
 */
export function checklistDedupeKey(row: { category: string; title: string }): string {
  return `${row.category}|${row.title.trim().replace(/\s+/g, " ").toLowerCase()}`;
}

/**
 * Find an existing checklist item for this business + opportunity
 * with the same dedupe key as the candidate, or null. Same pattern
 * as 10A findDuplicateBidOpportunity (load the opp's rows, compare
 * keys).
 */
export async function findDuplicateBidChecklistItem(
  businessId: number,
  opportunityId: number,
  candidate: { category: BidChecklistCategory; title: string },
) {
  const key = checklistDedupeKey(candidate);
  const existing = await getBidChecklistItems(businessId, opportunityId);
  return existing.find((c) => checklistDedupeKey(c) === key) ?? null;
}

/** Bulk-confirm generator candidates into real rows. Returns the created ids. */
export async function confirmChecklistCandidates(
  businessId: number,
  opportunityId: number,
  items: Array<{
    category: BidChecklistCategory;
    title: string;
    detail?: string | null;
    dueAt?: Date | null;
    sourceDocumentId?: number | null;
  }>,
): Promise<number[]> {
  const ids: number[] = [];
  for (const item of items) {
    // Idempotent confirm (QA D2, 2026-12-01): a candidate confirmed
    // twice returns the existing row's id instead of creating a
    // duplicate. Checked per item so a duplicate inside one batch
    // also dedupes (the first insert is visible to the second lookup).
    const duplicate = await findDuplicateBidChecklistItem(businessId, opportunityId, {
      category: item.category,
      title: item.title,
    });
    if (duplicate) {
      ids.push(duplicate.id);
      continue;
    }
    ids.push(
      await createBidChecklistItem({
        businessId,
        opportunityId,
        category: item.category,
        title: item.title,
        detail: item.detail ?? null,
        dueAt: item.dueAt ?? null,
        status: "pending",
        sourceDocumentId: item.sourceDocumentId ?? null,
      }),
    );
  }
  return ids;
}

export async function updateBidChecklistItem(
  businessId: number,
  id: number,
  data: Partial<InsertBidChecklistItem>,
): Promise<void> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .update(bidChecklistItems)
    .set(data)
    .where(and(eq(bidChecklistItems.businessId, businessId), eq(bidChecklistItems.id, id)));
}

export async function deleteBidChecklistItem(businessId: number, id: number): Promise<void> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .delete(bidChecklistItems)
    .where(and(eq(bidChecklistItems.businessId, businessId), eq(bidChecklistItems.id, id)));
}

// ---------------------------------------------------------------------------
// Bid forms
// ---------------------------------------------------------------------------

export const BID_FORM_FIELDS: Record<BidFormKey, { formName: string; fields: string[] }> = {
  bid_form: {
    formName: "Bid Form",
    fields: ["bidderName", "bidderAddress", "bidderPhone", "bidderEmail", "projectTitle", "agency", "bidAmount", "licenseNumbers", "bidDate"],
  },
  non_collusion: {
    formName: "Non-Collusion Affidavit",
    fields: ["bidderName", "date", "projectTitle", "agency"],
  },
  bid_bond: {
    formName: "Bid Bond",
    fields: ["bidderName", "bondPercentage", "bondAmount", "projectTitle", "agency", "suretyName"],
  },
  w9: {
    formName: "W-9",
    fields: ["businessName", "ein", "address", "phone", "email"],
  },
};

export function normalizeBidFormRow<T extends { fieldValues?: unknown }>(row: T): T {
  return { ...row, fieldValues: parseJsonObject(row.fieldValues) ?? {} };
}

export async function getBidForms(businessId: number, opportunityId: number) {
  const dbConn = await getDb();
  if (!dbConn) return [];
  const rows = await dbConn
    .select()
    .from(bidForms)
    .where(and(eq(bidForms.businessId, businessId), eq(bidForms.opportunityId, opportunityId)))
    .orderBy(asc(bidForms.id));
  return rows.map(normalizeBidFormRow);
}

export async function getBidFormById(businessId: number, id: number) {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(bidForms)
    .where(and(eq(bidForms.businessId, businessId), eq(bidForms.id, id)))
    .limit(1);
  return result.length > 0 ? normalizeBidFormRow(result[0]) : null;
}

export async function getBidFormByKey(businessId: number, opportunityId: number, formKey: BidFormKey) {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(bidForms)
    .where(
      and(
        eq(bidForms.businessId, businessId),
        eq(bidForms.opportunityId, opportunityId),
        eq(bidForms.formKey, formKey),
      ),
    )
    .limit(1);
  return result.length > 0 ? normalizeBidFormRow(result[0]) : null;
}

export async function createBidForm(data: InsertBidForm): Promise<number> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  const result = await dbConn.insert(bidForms).values(data);
  return result[0].insertId;
}

export async function updateBidForm(
  businessId: number,
  id: number,
  data: Partial<InsertBidForm>,
): Promise<void> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .update(bidForms)
    .set(data)
    .where(and(eq(bidForms.businessId, businessId), eq(bidForms.id, id)));
}

export async function deleteBidForm(businessId: number, id: number): Promise<void> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .delete(bidForms)
    .where(and(eq(bidForms.businessId, businessId), eq(bidForms.id, id)));
}

// ---------------------------------------------------------------------------
// Form fill (pure builder + orchestration)
// ---------------------------------------------------------------------------

export interface FormFillInput {
  formKey: BidFormKey;
  business: { name: string | null; address: string | null; phone: string | null; email: string | null } | null;
  licenseTypes: string[];
  companyDocs: Array<{ kind: string; metadata: Record<string, unknown> | null }>;
  opportunity: { title: string; agency: string; bidDueAt: Date; bondingRequired: boolean } | null;
  /** Sum of priced takeoff lineTotals; null when nothing is priced. */
  takeoffTotal: number | null;
  bondChecklist: Array<{ title: string; detail: string | null }>;
  today?: Date;
}

export interface FormFillResult {
  fieldValues: Record<string, string | null>;
  unfilled: string[];
}

/**
 * PURE: fill one form's fields from the inputs. Every field that has
 * no source value is null and listed in `unfilled` — never invented.
 * - bidAmount: the priced takeoff total (null when nothing priced).
 * - bondPercentage / bondAmount: parsed from the bond checklist items
 *   ("Bid bond (5%)" → 5; amount = pct × bidAmount when known).
 * - ein: only from a stored W-9 company document's metadata.
 * - bidDate / date: today (the fill date — a fact, not an invention).
 */
export function buildFormFieldValues(input: FormFillInput): FormFillResult {
  const fields = BID_FORM_FIELDS[input.formKey].fields;
  const values: Record<string, string | null> = {};
  const today = input.today ?? new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  const businessName = input.business?.name ?? null;
  const w9Doc = input.companyDocs.find((d) => d.kind === "w9");
  const ein =
    w9Doc?.metadata && typeof w9Doc.metadata.ein === "string" && w9Doc.metadata.ein.trim() !== ""
      ? w9Doc.metadata.ein.trim()
      : null;

  let bondPct: number | null = null;
  for (const item of input.bondChecklist) {
    const m = /(\d+(?:\.\d+)?)\s*%/.exec(`${item.title} ${item.detail ?? ""}`);
    if (m) {
      bondPct = parseFloat(m[1]);
      break;
    }
  }
  const bidAmount =
    input.takeoffTotal != null && input.takeoffTotal > 0 ? input.takeoffTotal : null;
  const bondAmount =
    bondPct != null && bidAmount != null ? (bidAmount * bondPct) / 100 : null;

  const source: Record<string, string | null> = {
    bidderName: businessName,
    businessName,
    bidderAddress: input.business?.address ?? null,
    address: input.business?.address ?? null,
    bidderPhone: input.business?.phone ?? null,
    phone: input.business?.phone ?? null,
    bidderEmail: input.business?.email ?? null,
    email: input.business?.email ?? null,
    projectTitle: input.opportunity?.title ?? null,
    agency: input.opportunity?.agency ?? null,
    bidAmount: bidAmount != null ? bidAmount.toFixed(2) : null,
    licenseNumbers: input.licenseTypes.length > 0 ? input.licenseTypes.join(", ") : null,
    bidDate: todayStr,
    date: todayStr,
    bondPercentage: bondPct != null ? String(bondPct) : null,
    bondAmount: bondAmount != null ? bondAmount.toFixed(2) : null,
    suretyName: null,
    ein,
  };
  const unfilled: string[] = [];
  for (const field of fields) {
    const value = source[field] ?? null;
    values[field] = value;
    if (value == null) unfilled.push(field);
  }
  return { fieldValues: values, unfilled };
}

/**
 * Fill one form for an opportunity from the business profile, bid
 * profile, company documents, and takeoff total — then upsert the
 * draft bidForms row. Returns the form row + the unfilled fields.
 * Refuses when the form is already 'submitted' (terminal).
 */
export async function fillFormFromProfile(
  businessId: number,
  opportunityId: number,
  formKey: BidFormKey,
): Promise<{ form: NonNullable<Awaited<ReturnType<typeof getBidFormById>>>; unfilled: string[] }> {
  const opp = await getBidOpportunityById(businessId, opportunityId);
  if (!opp) throw new Error(`Bid opportunity ${opportunityId} not found`);
  const existing = await getBidFormByKey(businessId, opportunityId, formKey);
  if (existing && existing.status === "submitted") {
    throw new Error(`Bid form "${formKey}" is already submitted and cannot be re-filled`);
  }
  const settings = await db.getBusinessSettings(businessId);
  const profile = await getBidProfileRow(businessId);
  const companyDocs = await getCompanyDocuments(businessId);
  const takeoffs = await getBidTakeoffs(businessId, opportunityId);
  const checklist = await getBidChecklistItems(businessId, opportunityId);
  const pricedTotals = takeoffs
    .map((t) => (t.lineTotal != null ? Number(t.lineTotal) : null))
    .filter((v): v is number => v != null);
  const takeoffTotal = pricedTotals.length > 0 ? pricedTotals.reduce((a, b) => a + b, 0) : null;
  const { fieldValues, unfilled } = buildFormFieldValues({
    formKey,
    business: settings
      ? {
          name: settings.businessName ?? null,
          address: settings.address ?? null,
          phone: settings.phone ?? null,
          email: settings.email ?? null,
        }
      : null,
    licenseTypes: (profile?.licenseTypes as string[] | undefined) ?? [],
    companyDocs: companyDocs.map((d) => ({ kind: d.kind, metadata: d.metadata ?? null })),
    opportunity: {
      title: opp.title,
      agency: opp.agency,
      bidDueAt: opp.bidDueAt,
      bondingRequired: opp.bondingRequired,
    },
    takeoffTotal,
    bondChecklist: checklist
      .filter((c) => c.category === "bond")
      .map((c) => ({ title: c.title, detail: c.detail })),
  });
  if (existing) {
    await updateBidForm(businessId, existing.id, { fieldValues });
    const form = await getBidFormById(businessId, existing.id);
    if (!form) throw new Error(`Bid form ${existing.id} not found after update`);
    return { form, unfilled };
  }
  const id = await createBidForm({
    businessId,
    opportunityId,
    formName: BID_FORM_FIELDS[formKey].formName,
    formKey,
    status: "draft",
    fieldValues,
  });
  const form = await getBidFormById(businessId, id);
  if (!form) throw new Error(`Bid form ${id} not found after create`);
  return { form, unfilled };
}

// ---------------------------------------------------------------------------
// Packet completeness (pure) + assembly
// ---------------------------------------------------------------------------

export const COMPANY_DOC_KIND_LABELS: Record<string, string> = {
  license: "business license",
  insurance_cert: "insurance certificate",
  bond_letter: "bond letter",
  w9: "W-9",
  past_project: "past project",
  reference: "reference",
  other: "company document",
};

export interface PacketCompletenessInput {
  bondingRequired: boolean;
  checklist: Array<{ status: BidChecklistStatus; title: string }>;
  forms: Array<{ formKey: string; status: BidFormStatus }>;
  /** Company-doc kinds present for the business (any row counts). */
  companyDocKinds: string[];
}

export interface PacketCompleteness {
  total: number;
  done: number;
  blocked: number;
  missing: string[];
}

export function requiredFormKeys(bondingRequired: boolean): BidFormKey[] {
  return bondingRequired
    ? ["bid_form", "non_collusion", "w9", "bid_bond"]
    : ["bid_form", "non_collusion", "w9"];
}

export function requiredCompanyDocKinds(bondingRequired: boolean): string[] {
  return bondingRequired
    ? ["license", "insurance_cert", "w9", "bond_letter"]
    : ["license", "insurance_cert", "w9"];
}

/**
 * PURE: packet completeness. total = actionable checklist items
 * (status != 'na') + required forms + required company-doc kinds.
 * done counts checklist 'done' + forms 'ready'/'submitted' + doc
 * kinds present. blocked counts checklist 'blocked'. missing names
 * every gap in plain language. A packet is complete only when the
 * missing list is empty.
 */
export function computePacketCompleteness(input: PacketCompletenessInput): PacketCompleteness {
  const actionable = input.checklist.filter((c) => c.status !== "na");
  const requiredForms = requiredFormKeys(input.bondingRequired);
  const requiredDocs = requiredCompanyDocKinds(input.bondingRequired);
  const missing: string[] = [];
  let done = 0;
  for (const item of actionable) {
    if (item.status === "done") done += 1;
    else if (item.status === "blocked") missing.push(`Checklist (blocked): ${item.title}`);
    else missing.push(`Checklist: ${item.title}`);
  }
  for (const formKey of requiredForms) {
    const form = input.forms.find((f) => f.formKey === formKey);
    if (form && (form.status === "ready" || form.status === "submitted")) done += 1;
    else missing.push(`Form: ${BID_FORM_FIELDS[formKey as BidFormKey].formName} not ready`);
  }
  for (const kind of requiredDocs) {
    if (input.companyDocKinds.includes(kind)) done += 1;
    else missing.push(`Company document: ${COMPANY_DOC_KIND_LABELS[kind] ?? kind} missing`);
  }
  return {
    total: actionable.length + requiredForms.length + requiredDocs.length,
    done,
    blocked: actionable.filter((c) => c.status === "blocked").length,
    missing,
  };
}

export function normalizeBidPacketRow<T extends { completeness?: unknown }>(row: T): T {
  const parsed = parseJsonObject(row.completeness);
  const completeness: PacketCompleteness =
    parsed &&
    typeof parsed.total === "number" &&
    typeof parsed.done === "number" &&
    typeof parsed.blocked === "number" &&
    Array.isArray(parsed.missing)
      ? (parsed as unknown as PacketCompleteness)
      : { total: 0, done: 0, blocked: 0, missing: [] };
  return { ...row, completeness };
}

export async function getBidPacketByOpportunity(businessId: number, opportunityId: number) {
  const dbConn = await getDb();
  if (!dbConn) return null;
  const result = await dbConn
    .select()
    .from(bidPackets)
    .where(
      and(
        eq(bidPackets.businessId, businessId),
        eq(bidPackets.opportunityId, opportunityId),
      ),
    )
    .limit(1);
  return result.length > 0 ? normalizeBidPacketRow(result[0]) : null;
}

export async function createBidPacket(data: InsertBidPacket): Promise<number> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  const result = await dbConn.insert(bidPackets).values(data);
  return result[0].insertId;
}

export async function updateBidPacket(
  businessId: number,
  id: number,
  data: Partial<InsertBidPacket>,
): Promise<void> {
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Database not available");
  await dbConn
    .update(bidPackets)
    .set(data)
    .where(and(eq(bidPackets.businessId, businessId), eq(bidPackets.id, id)));
}

/**
 * Assemble (or re-assemble) the packet for one opportunity: compute
 * completeness from the live rows, store the snapshot, and set status
 * 'assembled' ONLY when nothing is missing — otherwise 'draft' with
 * the missing list. Refuses when the packet is already 'submitted'.
 * Returns {packet, missing}.
 */
export async function assemblePacket(businessId: number, opportunityId: number) {
  const opp = await getBidOpportunityById(businessId, opportunityId);
  if (!opp) throw new Error(`Bid opportunity ${opportunityId} not found`);
  const existing = await getBidPacketByOpportunity(businessId, opportunityId);
  if (existing && existing.status === "submitted") {
    throw new Error(`Bid packet for opportunity ${opportunityId} is already submitted`);
  }
  const checklist = await getBidChecklistItems(businessId, opportunityId);
  const forms = await getBidForms(businessId, opportunityId);
  const companyDocs = await getCompanyDocuments(businessId);
  const completeness = computePacketCompleteness({
    bondingRequired: opp.bondingRequired,
    checklist: checklist.map((c) => ({ status: c.status, title: c.title })),
    forms: forms.map((f) => ({ formKey: f.formKey, status: f.status })),
    companyDocKinds: [...new Set(companyDocs.map((d) => d.kind))],
  });
  const status = completeness.missing.length === 0 ? "assembled" : "draft";
  if (existing) {
    await updateBidPacket(businessId, existing.id, { status, completeness });
  } else {
    await createBidPacket({ businessId, opportunityId, status, completeness });
  }
  const packet = await getBidPacketByOpportunity(businessId, opportunityId);
  if (!packet) throw new Error(`Bid packet for opportunity ${opportunityId} not found after assemble`);
  return { packet, missing: completeness.missing };
}

// ---------------------------------------------------------------------------
// Packet PDF (generated on demand from the live rows)
// ---------------------------------------------------------------------------

export interface PacketPdfInput {
  businessName: string | null;
  businessAddress: string | null;
  businessPhone: string | null;
  businessEmail: string | null;
  opportunity: {
    title: string;
    agency: string;
    location: string;
    bidDueAt: Date;
    estimatedValue: number | null;
    bondingRequired: boolean;
  };
  completeness: PacketCompleteness;
  checklist: Array<{ category: string; title: string; status: string; detail: string | null }>;
  takeoffs: Array<{
    label: string;
    quantity: string | number;
    unit: string;
    unitPrice: string | number | null;
    lineTotal: string | number | null;
  }>;
  forms: Array<{ formName: string; status: string }>;
  companyDocs: Array<{ kind: string; title: string; expiresAt: Date | null }>;
}

/** Hand-rolled PDF (invoicePdf writer): cover, completeness, checklist, takeoff, forms, docs. */
export function generateBidPacketPdf(input: PacketPdfInput): Buffer {
  const doc = new PdfDoc();
  const MARGIN = PDF_MARGIN;
  const businessName = input.businessName || "HandyPro";
  doc.line(MARGIN, 18, true, businessName, 22);
  if (input.businessAddress) doc.paragraph(MARGIN, 10, false, input.businessAddress, 60, 13);
  if (input.businessPhone) doc.line(MARGIN, 10, false, input.businessPhone, 13);
  if (input.businessEmail) doc.line(MARGIN, 10, false, input.businessEmail, 13);
  doc.text(430, 792 - MARGIN - 4, 22, true, "BID PACKET");
  doc.move(10);
  doc.rule();
  doc.move(18);

  doc.line(MARGIN, 13, true, input.opportunity.title, 17);
  doc.line(MARGIN, 10, false, `Agency: ${input.opportunity.agency}`, 14);
  doc.line(MARGIN, 10, false, `Location: ${input.opportunity.location}`, 14);
  doc.line(MARGIN, 10, false, `Bid due: ${formatDate(input.opportunity.bidDueAt)}`, 14);
  if (input.opportunity.estimatedValue != null) {
    doc.line(MARGIN, 10, false, `Estimated value: $${input.opportunity.estimatedValue.toLocaleString("en-US")}`, 14);
  }
  doc.line(MARGIN, 10, false, `Bonding required: ${input.opportunity.bondingRequired ? "Yes" : "No"}`, 14);
  doc.move(12);

  // Completeness.
  const c = input.completeness;
  doc.line(MARGIN, 11, true, `Completeness: ${c.done} of ${c.total} complete${c.blocked > 0 ? ` (${c.blocked} blocked)` : ""}`, 15);
  if (c.missing.length > 0) {
    doc.line(MARGIN, 10, false, "Still missing:", 14);
    for (const item of c.missing) {
      doc.paragraph(MARGIN + 12, 10, false, `• ${item}`, 85, 13);
    }
  } else {
    doc.line(MARGIN, 10, false, "Nothing missing — packet is complete.", 14);
  }
  doc.move(12);

  // Checklist.
  doc.line(MARGIN, 11, true, "Checklist", 15);
  if (input.checklist.length === 0) {
    doc.line(MARGIN, 10, false, "No checklist items.", 14);
  }
  for (const item of input.checklist) {
    doc.ensureRoom(28);
    doc.paragraph(MARGIN, 10, false, `[${item.status.toUpperCase()}] ${item.title} (${item.category})`, 85, 13);
    if (item.detail) doc.paragraph(MARGIN + 12, 10, false, item.detail, 85, 12);
  }
  doc.move(10);

  // Takeoff.
  doc.line(MARGIN, 11, true, "Takeoff", 15);
  if (input.takeoffs.length === 0) {
    doc.line(MARGIN, 10, false, "No takeoff lines.", 14);
  }
  let takeoffTotal = 0;
  for (const t of input.takeoffs) {
    const qty = Number(t.quantity);
    const unitPrice = t.unitPrice != null ? Number(t.unitPrice) : null;
    const lineTotal = t.lineTotal != null ? Number(t.lineTotal) : null;
    if (lineTotal != null) takeoffTotal += lineTotal;
    doc.ensureRoom(28);
    doc.paragraph(MARGIN, 10, false, `${t.label} — ${qty} ${t.unit}`, 85, 13);
    doc.text(400, doc.cursorY + 13, 10, false, unitPrice != null ? formatMoney(unitPrice) : "unpriced");
    doc.text(505, doc.cursorY + 13, 10, false, lineTotal != null ? formatMoney(lineTotal) : "—");
  }
  doc.move(4);
  doc.rule();
  doc.move(14);
  doc.text(400, doc.cursorY, 11, true, "Takeoff total (priced lines):");
  doc.text(505, doc.cursorY, 11, true, formatMoney(takeoffTotal));
  doc.move(20);

  // Forms.
  doc.line(MARGIN, 11, true, "Forms", 15);
  if (input.forms.length === 0) {
    doc.line(MARGIN, 10, false, "No forms.", 14);
  }
  for (const f of input.forms) {
    doc.paragraph(MARGIN, 10, false, `${f.formName} — ${f.status}`, 85, 13);
  }
  doc.move(10);

  // Company documents.
  doc.line(MARGIN, 11, true, "Company documents", 15);
  if (input.companyDocs.length === 0) {
    doc.line(MARGIN, 10, false, "No company documents on file.", 14);
  }
  for (const d of input.companyDocs) {
    doc.ensureRoom(16);
    doc.paragraph(
      MARGIN,
      10,
      false,
      `${COMPANY_DOC_KIND_LABELS[d.kind] ?? d.kind}: ${d.title}${d.expiresAt ? ` (expires ${formatDate(d.expiresAt)})` : ""}`,
      85,
      13,
    );
  }
  doc.move(12);
  doc.line(MARGIN, 10, false, "Generated by HandyPro — verify all figures against the solicitation before submitting.", 13);
  return doc.toBuffer();
}
