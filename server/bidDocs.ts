/**
 * Phase 10B — bid document intake + text extraction + deterministic
 * generators (takeoff candidates, solicitation checklist).
 *
 * STORAGE (Phase 3 job-photo decision, reused): file BYTES live on
 * local disk under `<repo>/uploads/<businessId>/bid-docs/` — NOT in
 * the DB, NOT base64 in a column. The bidDocuments / companyDocuments
 * rows carry only metadata + `storageKey` (the file name). No object
 * store exists in this environment (see server/jobPhotos.ts).
 *
 * EXTRACTION: no PDF library exists in node_modules (checked
 * 2026-12-01: `ls node_modules | grep -i pdf` → nothing) and no new
 * dependency can be installed in this VM, so PDF text extraction is a
 * hand-rolled minimal extractor (extractTextFromPdfBytes):
 *   - plain (uncompressed) content streams: literal `(...) Tj` and
 *     `[...] TJ` operators, plus `<hex> Tj` strings;
 *   - FlateDecode streams: inflated with Node's built-in zlib, then
 *     the same operator scan.
 *   LIMITS (honest): embedded-text PDFs only. Scanned/image PDFs have
 *   no text layer and return empty text with a warning — never garbled
 *   text. Custom encodings / ToUnicode maps are not interpreted, so
 *   exotic fonts may yield missing or wrong characters. Encrypted PDFs
 *   are not supported. Page count counts `/Type /Page` objects.
 *   Plain .txt/.md files pass through verbatim.
 *   Extraction NEVER claims success on empty text: an empty result
 *   always carries a warning naming the likely cause.
 *
 * GENERATORS: both generators are deterministic, rules-based, NO AI,
 * no key (Phase 9 §3 rule). They return CANDIDATES for staff review —
 * nothing auto-creates a takeoff or checklist row. A candidate with
 * no evidence snippet is never created (every candidate carries its
 * source line). Patterns + known misses are documented on each
 * function; the notes file (phase10b-backend-notes.md) lists them too.
 *
 * TENANCY (Phase 8): every function takes businessId first; single-row
 * getters return null, never undefined; cross-tenant reads therefore
 * return null and the routers turn that into NOT_FOUND.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { and, asc, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  bidDocuments,
  companyDocuments,
  type BidDocumentKind,
  type CompanyDocumentKind,
  type InsertBidDocument,
  type InsertCompanyDocument,
} from "../drizzle/schema";
import { getDb } from "./db";

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

/** Max decoded bid-document size: 25 MiB (solicitations run 250+ pages). */
export const MAX_BID_DOC_BYTES = 25 * 1024 * 1024;

const ALLOWED_CONTENT_TYPES: Record<string, string> = {
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/markdown": ".md",
};

export function getBidDocsDir(businessId: number): string {
  const base = process.env.HANDYPRO_UPLOADS_DIR
    ? process.env.HANDYPRO_UPLOADS_DIR
    : path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "uploads");
  return path.join(base, String(businessId), "bid-docs");
}

export function resolveBidDocPath(storageKey: string, businessId: number): string {
  if (
    !storageKey ||
    storageKey.includes("/") ||
    storageKey.includes("\\") ||
    storageKey.includes("..")
  ) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid storage key" });
  }
  return path.join(getBidDocsDir(businessId), storageKey);
}

/** Decode + validate a base64 upload body (jobPhotos pattern: round-trip check). */
export function decodeBase64Upload(base64: string, maxBytes: number): Buffer {
  const cleaned = base64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length === 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "File data is not valid base64" });
  }
  const bytes = Buffer.from(cleaned, "base64");
  if (bytes.toString("base64").replace(/=+$/, "") !== cleaned.replace(/=+$/, "")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "File data is not valid base64" });
  }
  if (bytes.length > maxBytes) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `File is too large (${(bytes.length / 1024 / 1024).toFixed(1)} MB; maximum ${maxBytes / 1024 / 1024} MB)`,
    });
  }
  return bytes;
}

/** Write one file under the business's bid-docs dir; returns the storage key. */
export async function storeBidDocFile(
  businessId: number,
  bytes: Buffer,
  extension: string,
  prefix: string,
): Promise<string> {
  const storageKey = `${prefix}-${randomBytes(16).toString("hex")}${extension}`;
  const dir = getBidDocsDir(businessId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, storageKey), bytes);
  return storageKey;
}

/** Delete a bid-doc file; missing files are a no-op. */
export async function deleteBidDocFile(storageKey: string, businessId: number): Promise<void> {
  await unlink(resolveBidDocPath(storageKey, businessId)).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Bid documents (CRUD + upload)
// ---------------------------------------------------------------------------

export async function getBidDocuments(businessId: number, opportunityId?: number) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(bidDocuments.businessId, businessId)];
  if (opportunityId != null) conditions.push(eq(bidDocuments.opportunityId, opportunityId));
  return db
    .select()
    .from(bidDocuments)
    .where(and(...conditions))
    .orderBy(desc(bidDocuments.createdAt), desc(bidDocuments.id));
}

export async function getBidDocumentById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(bidDocuments)
    .where(and(eq(bidDocuments.businessId, businessId), eq(bidDocuments.id, id)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

/** Lookup by storage key only (serve route) — the caller checks businessId. */
export async function getBidDocumentByStorageKey(storageKey: string) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(bidDocuments)
    .where(eq(bidDocuments.storageKey, storageKey))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function createBidDocument(data: InsertBidDocument): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(bidDocuments).values(data);
  return result[0].insertId;
}

export async function updateBidDocument(
  businessId: number,
  id: number,
  data: Partial<InsertBidDocument>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(bidDocuments)
    .set(data)
    .where(and(eq(bidDocuments.businessId, businessId), eq(bidDocuments.id, id)));
}

export async function deleteBidDocument(businessId: number, id: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .delete(bidDocuments)
    .where(and(eq(bidDocuments.businessId, businessId), eq(bidDocuments.id, id)));
}

/**
 * Validate + store one uploaded bid document. The file is written
 * before the row is inserted; if the insert fails the file is removed
 * again so no orphan is left behind (jobPhotos pattern). Returns the
 * created bidDocuments row id. Extraction is NOT run here — the caller
 * runs extractBidDocumentText (or the candidates/checklist endpoints
 * run it lazily on first use).
 */
export async function saveBidDocument(input: {
  businessId: number;
  opportunityId: number | null;
  kind: BidDocumentKind;
  fileName: string;
  base64: string;
  contentType: string;
  uploadedByUserId: number;
}): Promise<number> {
  const extension = ALLOWED_CONTENT_TYPES[input.contentType];
  if (!extension) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Unsupported document content type "${input.contentType}" (allowed: application/pdf, text/plain, text/markdown)`,
    });
  }
  const bytes = decodeBase64Upload(input.base64, MAX_BID_DOC_BYTES);
  const storageKey = await storeBidDocFile(
    input.businessId,
    bytes,
    extension,
    input.opportunityId != null ? `bid-${input.opportunityId}` : "bid",
  );
  try {
    return await createBidDocument({
      businessId: input.businessId,
      opportunityId: input.opportunityId,
      kind: input.kind,
      fileName: input.fileName,
      mimeType: input.contentType,
      storageKey,
      sizeBytes: bytes.length,
      extractedText: null,
      pageCount: null,
      uploadedByUserId: input.uploadedByUserId,
    });
  } catch (error) {
    await unlink(path.join(getBidDocsDir(input.businessId), storageKey)).catch(() => undefined);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Text extraction (pure)
// ---------------------------------------------------------------------------

export interface ExtractionResult {
  text: string;
  pageCount: number | null;
  method: "pdf-flate" | "pdf-plain" | "text";
  warnings: string[];
}

/** Plain text / markdown: verbatim passthrough. */
export function extractTextFromPlainText(text: string): ExtractionResult {
  const trimmed = text.replace(/\r\n/g, "\n");
  return {
    text: trimmed,
    pageCount: null,
    method: "text",
    warnings:
      trimmed.trim() === "" ? ["no extractable text — the file is empty"] : [],
  };
}

function unescapePdfString(raw: string): string {
  return raw.replace(/\\([nrtbf\\()])|\\([0-7]{1,3})/g, (_m, simple?: string, octal?: string) => {
    if (octal !== undefined) return String.fromCharCode(parseInt(octal, 8));
    switch (simple) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "\\":
        return "\\";
      case "(":
        return "(";
      case ")":
        return ")";
      default:
        return "";
    }
  });
}

/**
 * Pull the text runs out of one (already decoded) content-stream body:
 * `(...) Tj` literal strings, `[...] TJ` arrays (elements joined with
 * no separator — a TJ array is one typeset line), and `<hex> Tj` hex
 * strings (decoded latin1; skipped when mostly non-printable).
 */
function extractTextRuns(streamBody: string): string[] {
  const runs: string[] = [];
  // [...] TJ — process arrays first so their inner (...) are not also
  // matched as standalone Tj runs.
  const tjArrayRe = /\[((?:[^\[\]\\]|\\.|\(.*?\))*)\]\s*TJ/g;
  const consumed: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = tjArrayRe.exec(streamBody)) !== null) {
    const inner = m[1];
    const parts: string[] = [];
    const litRe = /\((?:\\.|[^\\()])*\)/g;
    let lm: RegExpExecArray | null;
    while ((lm = litRe.exec(inner)) !== null) {
      parts.push(unescapePdfString(lm[0].slice(1, -1)));
    }
    if (parts.length > 0) runs.push(parts.join(""));
    consumed.push([m.index, m.index + m[0].length]);
  }
  const insideConsumed = (index: number) =>
    consumed.some(([start, end]) => index >= start && index < end);
  // (...) Tj
  const tjRe = /\(((?:\\.|[^\\()])*)\)\s*Tj/g;
  while ((m = tjRe.exec(streamBody)) !== null) {
    if (insideConsumed(m.index)) continue;
    runs.push(unescapePdfString(m[1]));
  }
  // <hex> Tj
  const hexRe = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  while ((m = hexRe.exec(streamBody)) !== null) {
    if (insideConsumed(m.index)) continue;
    const hex = m[1].replace(/\s+/g, "");
    if (hex.length === 0 || hex.length % 2 !== 0) continue;
    const bytes = Buffer.from(hex, "hex");
    const printable = [...bytes].filter((b) => b >= 0x20 && b <= 0x7e).length;
    if (bytes.length > 0 && printable / bytes.length >= 0.8) {
      runs.push(bytes.toString("latin1"));
    }
  }
  return runs;
}

/**
 * Minimal PDF text extractor (see module header for limits). Returns
 * the runs joined with newlines, a page count, the method, and
 * warnings. An empty result ALWAYS carries a warning — extraction
 * never claims success on nothing.
 */
export function extractTextFromPdfBytes(bytes: Buffer): ExtractionResult {
  const warnings: string[] = [];
  const raw = bytes.toString("latin1");
  if (!raw.startsWith("%PDF")) {
    return {
      text: "",
      pageCount: null,
      method: "pdf-plain",
      warnings: ["not a PDF file — no %PDF header found"],
    };
  }
  const pageMatches = raw.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  const pageCount = pageMatches ? pageMatches.length : null;

  let usedFlate = false;
  const runs: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  let streamCount = 0;
  while ((m = streamRe.exec(raw)) !== null) {
    streamCount += 1;
    const dictBefore = raw.slice(Math.max(0, m.index - 600), m.index);
    const isFlate = /\/FlateDecode/.test(dictBefore);
    let body = m[1];
    if (isFlate) {
      try {
        body = inflateSync(Buffer.from(body, "latin1")).toString("latin1");
        usedFlate = true;
      } catch {
        warnings.push("a FlateDecode stream could not be inflated — its text was skipped");
        continue;
      }
    }
    runs.push(...extractTextRuns(body));
  }
  if (streamCount === 0) {
    warnings.push("no content streams found — this PDF has no extractable text layer");
  }
  const text = runs
    .map((r) => r.replace(/\s+$/u, ""))
    .filter((r) => r.trim() !== "")
    .join("\n");
  if (text.trim() === "") {
    warnings.push("no extractable text — scanned/image PDF?");
  }
  return {
    text,
    pageCount,
    method: usedFlate ? "pdf-flate" : "pdf-plain",
    warnings,
  };
}

/** Read a stored bid-doc file from disk and extract its text. Pure wrt the DB. */
export async function extractTextFromFile(
  businessId: number,
  storageKey: string,
  mimeType: string | null,
): Promise<ExtractionResult> {
  const filePath = resolveBidDocPath(storageKey, businessId);
  if (!existsSync(filePath)) {
    return {
      text: "",
      pageCount: null,
      method: "text",
      warnings: ["stored file not found on disk"],
    };
  }
  const bytes = await readFile(filePath);
  if (mimeType === "application/pdf" || storageKey.toLowerCase().endsWith(".pdf")) {
    return extractTextFromPdfBytes(bytes);
  }
  return extractTextFromPlainText(bytes.toString("utf8"));
}

/**
 * Run extraction for one bid document and STORE the result on the row
 * (extractedText + pageCount). Returns the extraction result. Throws
 * NOT_FOUND (as a plain Error the router converts) when the row is
 * missing in this business.
 */
export async function extractBidDocumentText(
  businessId: number,
  id: number,
): Promise<ExtractionResult & { id: number }> {
  const doc = await getBidDocumentById(businessId, id);
  if (!doc) throw new Error(`Bid document ${id} not found`);
  const result = await extractTextFromFile(businessId, doc.storageKey, doc.mimeType);
  await updateBidDocument(businessId, id, {
    extractedText: result.text,
    pageCount: result.pageCount,
  });
  return { ...result, id };
}

/** Load extracted text, running extraction first when it has never run. */
export async function getBidDocumentText(
  businessId: number,
  id: number,
): Promise<{ doc: NonNullable<Awaited<ReturnType<typeof getBidDocumentById>>>; text: string }> {
  const doc = await getBidDocumentById(businessId, id);
  if (!doc) throw new Error(`Bid document ${id} not found`);
  if (doc.extractedText == null) {
    const result = await extractBidDocumentText(businessId, id);
    return { doc: { ...doc, extractedText: result.text, pageCount: result.pageCount }, text: result.text };
  }
  return { doc, text: doc.extractedText };
}

// ---------------------------------------------------------------------------
// Takeoff candidates (pure, deterministic)
// ---------------------------------------------------------------------------

export interface TakeoffCandidate {
  label: string;
  quantity: number;
  unit: (typeof import("../drizzle/schema").BID_TAKEOFF_UNITS)[number];
  confidence: "high" | "medium" | "low";
  sourceLine: string;
}

const UNIT_ALIASES: Record<string, TakeoffCandidate["unit"]> = {
  lf: "lf",
  "lin ft": "lf",
  "lin. ft": "lf",
  "linear ft": "lf",
  "linear feet": "lf",
  sf: "sf",
  "sq ft": "sf",
  "sq. ft": "sf",
  sqft: "sf",
  sy: "sy",
  "sq yd": "sy",
  "sq. yd": "sy",
  cy: "cy",
  "cu yd": "cy",
  "cu. yd": "cy",
  ea: "ea",
  each: "ea",
  hr: "hr",
  hrs: "hr",
  hour: "hr",
  hours: "hr",
  lot: "lot",
  ls: "lot",
};

const UNIT_PATTERN =
  "(LF|SF|SY|CY|EA|HR|LOT|LIN\\.?\\s*FT|LINEAR\\s*FEET|LINEAR\\s*FT|SQ\\.?\\s*FT|SQFT|SQ\\.?\\s*YD|CU\\.?\\s*YD|EACH|HRS?|HOURS?|LS)";

function cleanLabel(raw: string): string {
  return raw
    .replace(/^[\s\-•·*\d.)\]]+/, "")
    .replace(/[\s:–—-]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministic takeoff-candidate extraction from extracted text.
 *
 * PATTERNS (documented): a line carrying `<number> <unit>` where the
 * unit is one of LF/SF/SY/CY/EA/HR/LOT (+ written-out aliases: lin ft,
 * sq ft, sq yd, cu yd, each, hrs, ls). The description is the text on
 * the SAME line before the quantity (preferred) or after it; when the
 * line is quantity-only, the nearest non-empty previous line is used
 * (medium confidence). Quantities use a comma thousands separator
 * ("1,200 SF") and optional decimals.
 *   high: same-line description of 3+ words.
 *   medium: same-line description of 1–2 words, or description taken
 *     from the previous line.
 *   low: description found but the quantity/unit match is ambiguous
 *     (e.g. a range "200-250 LF" — the upper bound is taken and the
 *     range is noted in the label).
 * KNOWN MISSES (honest): quantities written as words ("two hundred
 * linear feet"); quantities in tables with the description in a
 * different column/row; units not in the alias list (e.g. "TON", "GAL",
 * "ROLL"); percentages and dollar amounts are never treated as
 * quantities. A candidate with no description anywhere is SKIPPED
 * (a bare quantity is not actionable) — it is not returned as a
 * low-confidence guess.
 */
export function extractTakeoffCandidates(text: string): TakeoffCandidate[] {
  const lines = text.split(/\r?\n/);
  const candidates: TakeoffCandidate[] = [];
  const seen = new Set<string>();
  const qtyRe = new RegExp(`(\\d[\\d,]*\\.?\\d*)\\s*${UNIT_PATTERN}\\b`, "i");
  const rangeRe = new RegExp(`(\\d[\\d,]*\\.?\\d*)\\s*-\\s*(\\d[\\d,]*\\.?\\d*)\\s*${UNIT_PATTERN}\\b`, "i");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.trim() === "") continue;
    let quantity: number | null = null;
    let unit: TakeoffCandidate["unit"] | null = null;
    let isRange = false;
    let single: RegExpExecArray | null = null;
    const range = rangeRe.exec(line);
    if (range) {
      quantity = parseFloat(range[2].replace(/,/g, ""));
      unit = UNIT_ALIASES[range[3].toLowerCase().replace(/\s+/g, " ").trim()] ?? null;
      isRange = true;
    } else {
      single = qtyRe.exec(line);
      if (single) {
        quantity = parseFloat(single[1].replace(/,/g, ""));
        unit = UNIT_ALIASES[single[2].toLowerCase().replace(/\s+/g, " ").trim()] ?? null;
      }
    }
    if (quantity == null || unit == null || !(quantity > 0)) continue;

    const match = range ?? single;
    const matchIndex = match?.index ?? 0;
    const matchText = match?.[0] ?? "";
    const before = cleanLabel(line.slice(0, matchIndex));
    const after = cleanLabel(line.slice(matchIndex + matchText.length)).replace(/^of\s+/i, "");
    let label = "";
    let confidence: TakeoffCandidate["confidence"] = "high";
    if (before !== "") {
      label = before;
      confidence = before.split(/\s+/).length >= 3 ? "high" : "medium";
    } else if (after !== "") {
      label = after;
      confidence = after.split(/\s+/).length >= 3 ? "high" : "medium";
    } else {
      // Quantity-only line: fall back to the nearest previous non-empty line.
      for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
        const prev = cleanLabel(lines[j]);
        if (prev !== "" && !qtyRe.test(lines[j])) {
          label = prev;
          confidence = "medium";
          break;
        }
      }
      if (label === "") continue; // bare quantity — skipped, see header
    }
    if (isRange) {
      label = `${label} (range — upper bound used)`;
      confidence = "low";
    }
    const key = `${label.toLowerCase()}|${quantity}|${unit}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ label, quantity, unit, confidence, sourceLine: line.trim().slice(0, 200) });
    if (candidates.length >= 200) break;
  }
  return candidates;
}

// ---------------------------------------------------------------------------
// Solicitation checklist candidates (pure, deterministic)
// ---------------------------------------------------------------------------

export interface ChecklistCandidate {
  category: "form" | "certification" | "bond" | "insurance" | "deadline" | "other";
  title: string;
  detail: string | null;
  dueAt: Date | null;
  /** The exact source line — a candidate without one is never created. */
  evidence: string;
}

const MONTHS: Record<string, number> = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
  jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};

function parseSolicitationDate(text: string): Date | null {
  const longForm =
    /(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+(\d{1,2}),?\s+(\d{4})/i.exec(text);
  if (longForm) {
    const month = MONTHS[longForm[1].toLowerCase().replace(".", "")];
    const day = parseInt(longForm[2], 10);
    const year = parseInt(longForm[3], 10);
    if (month !== undefined && day >= 1 && day <= 31) {
      return new Date(year, month, day, 17, 0, 0);
    }
  }
  const numeric = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text);
  if (numeric) {
    const month = parseInt(numeric[1], 10) - 1;
    const day = parseInt(numeric[2], 10);
    const year = parseInt(numeric[3], 10);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      return new Date(year, month, day, 17, 0, 0);
    }
  }
  return null;
}

/**
 * Deterministic checklist-candidate extraction from a solicitation's
 * extracted text. Scans LINE BY LINE for:
 *   - deadlines: "bids due" / "due date" / "submission deadline" /
 *     "bid opening" / "proposals due" + a date on the same line
 *     (long form "December 18, 2026" or numeric "12/18/2026");
 *     the parsed date becomes dueAt (17:00 local). A deadline line
 *     with NO parseable date produces NO candidate — a deadline
 *     without a date is not actionable.
 *   - bonds: "bid bond" / "performance bond" / "payment bond", with a
 *     percentage when the line states one ("5%");
 *   - insurance: "general liability" (+ dollar limit when stated),
 *     "workers comp(ensation)", "umbrella", "commercial auto",
 *     "builder's risk";
 *   - forms / certifications: "non-collusion", "W-9", "EEO", "DBE",
 *     "MBE", "bid form", plus a generic "affidavit"/"certification"
 *     fallback only when no specific pattern matched the line.
 * Every candidate carries its source line as `evidence` + `detail`.
 * KNOWN MISSES (honest): dates split across lines, dates written as
 * words ("the eighteenth of December"), bond percentages written as
 * words ("five percent"), requirements stated only in an attached
 * form (not in the solicitation text), insurance limits in a table
 * whose limit sits on a different line. Deduped by (category, title).
 */
export function buildChecklistFromSolicitation(
  text: string,
  opportunityId: number,
): Array<ChecklistCandidate & { opportunityId: number }> {
  void opportunityId; // carried by the caller into the confirmed rows
  const candidates: Array<ChecklistCandidate & { opportunityId: number }> = [];
  const seen = new Set<string>();
  const push = (c: ChecklistCandidate) => {
    const key = `${c.category}|${c.title.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ ...c, opportunityId });
  };
  const snippet = (line: string) => line.trim().slice(0, 200);

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") continue;

    // Deadlines — only with a parseable date on the same line.
    if (/(bids?\s+(?:are\s+)?due|due\s+date|submission\s+deadline|bid\s+opening|proposals?\s+due)/i.test(line)) {
      const dueAt = parseSolicitationDate(line);
      if (dueAt) {
        const isOpening = /bid\s+opening/i.test(line);
        push({
          category: "deadline",
          title: isOpening ? "Bid opening" : "Bid submission deadline",
          detail: snippet(line),
          dueAt,
          evidence: snippet(line),
        });
      }
    }

    // Bonds.
    const bondMatch = /(bid bond|performance bond|payment bond)/i.exec(line);
    if (bondMatch) {
      const pctMatch = /(\d+(?:\.\d+)?)\s*%/.exec(line);
      const kindLower = bondMatch[1].toLowerCase();
      const kind = kindLower.charAt(0).toUpperCase() + kindLower.slice(1);
      push({
        category: "bond",
        title: pctMatch ? `${kind} (${pctMatch[1]}%)` : `${kind} (percentage not stated)`,
        detail: snippet(line),
        dueAt: null,
        evidence: snippet(line),
      });
    }

    // Insurance.
    const insurancePatterns: Array<{ re: RegExp; label: string }> = [
      { re: /general liability/i, label: "General liability insurance" },
      { re: /workers'? comp(ensation)?/i, label: "Workers compensation insurance" },
      { re: /umbrella/i, label: "Umbrella liability insurance" },
      { re: /commercial auto/i, label: "Commercial auto insurance" },
      { re: /builder'?s risk/i, label: "Builder's risk insurance" },
    ];
    for (const { re, label } of insurancePatterns) {
      if (re.test(line)) {
        const limitMatch = /\$[\d,]+(?:\.\d{2})?/.exec(line);
        push({
          category: "insurance",
          title: limitMatch ? `${label} (${limitMatch[0]} limit stated)` : label,
          detail: snippet(line),
          dueAt: null,
          evidence: snippet(line),
        });
      }
    }

    // Forms / certifications — specific patterns first.
    let specificMatched = false;
    const formPatterns: Array<{ re: RegExp; category: ChecklistCandidate["category"]; title: string }> = [
      { re: /non-collusion/i, category: "form", title: "Non-collusion affidavit" },
      { re: /\bW-9\b/, category: "form", title: "W-9 form" },
      { re: /\bEEO\b/, category: "certification", title: "EEO certification" },
      { re: /\bDBE\b/, category: "certification", title: "DBE certification" },
      { re: /\bMBE\b/, category: "certification", title: "MBE certification" },
      { re: /bid form/i, category: "form", title: "Bid form" },
    ];
    for (const { re, category, title } of formPatterns) {
      if (re.test(line)) {
        specificMatched = true;
        push({ category, title, detail: snippet(line), dueAt: null, evidence: snippet(line) });
      }
    }
    if (!specificMatched) {
      if (/affidavit/i.test(line)) {
        push({ category: "form", title: "Affidavit", detail: snippet(line), dueAt: null, evidence: snippet(line) });
      } else if (/certification/i.test(line)) {
        push({ category: "certification", title: "Certification", detail: snippet(line), dueAt: null, evidence: snippet(line) });
      }
    }
  }
  return candidates;
}

// ---------------------------------------------------------------------------
// Company documents (CRUD)
// ---------------------------------------------------------------------------

export async function getCompanyDocuments(businessId: number, kind?: CompanyDocumentKind) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(companyDocuments.businessId, businessId)];
  if (kind) conditions.push(eq(companyDocuments.kind, kind));
  const rows = await db
    .select()
    .from(companyDocuments)
    .where(and(...conditions))
    .orderBy(asc(companyDocuments.kind), asc(companyDocuments.id));
  return rows.map(normalizeCompanyDocRow);
}

export async function getCompanyDocumentById(businessId: number, id: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(companyDocuments)
    .where(and(eq(companyDocuments.businessId, businessId), eq(companyDocuments.id, id)))
    .limit(1);
  return result.length > 0 ? normalizeCompanyDocRow(result[0]) : null;
}

/** Lookup by storage key only (serve route) — the caller checks businessId. */
export async function getCompanyDocumentByStorageKey(storageKey: string) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(companyDocuments)
    .where(eq(companyDocuments.storageKey, storageKey))
    .limit(1);
  return result.length > 0 ? normalizeCompanyDocRow(result[0]) : null;
}

export function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (value == null) return null;
  if (typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string" && value.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeCompanyDocRow<T extends { metadata?: unknown }>(row: T): T {
  return { ...row, metadata: parseJsonObject(row.metadata) };
}

export async function createCompanyDocument(data: InsertCompanyDocument): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(companyDocuments).values(data);
  return result[0].insertId;
}

export async function updateCompanyDocument(
  businessId: number,
  id: number,
  data: Partial<InsertCompanyDocument>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(companyDocuments)
    .set(data)
    .where(and(eq(companyDocuments.businessId, businessId), eq(companyDocuments.id, id)));
}

export async function deleteCompanyDocument(businessId: number, id: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .delete(companyDocuments)
    .where(and(eq(companyDocuments.businessId, businessId), eq(companyDocuments.id, id)));
}
