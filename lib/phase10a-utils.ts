/**
 * Phase 10A — pure helpers (no imports, no network, no DB).
 *
 * Split out of lib/phase10a.ts deliberately: that file imports the tRPC
 * client, which pulls the expo / react-native chain that vitest cannot
 * load (no `@/` alias in the vitest run). These helpers are imported by
 * both the screens (via lib/phase10a.ts, which re-exports them) and the
 * unit tests (tests/phase10a-app.test.ts, directly).
 *
 * MIRRORS (the server is the authority on save — these never write
 * anything):
 * - Due-date urgency mirrors the list ordering in
 *   server/bidBoard.ts getBidOpportunities (bidDueAt ascending):
 *   overdue = past due, due soon = within 7 days, otherwise upcoming.
 * - Opportunity-form validation mirrors the Zod schema in
 *   server/bidBoardRouter.ts opportunityInputSchema (required strings,
 *   whole-dollar estimatedValue >= 0, URL must parse). The GC-name
 *   rule (required when primeOrSub is "sub") is a client form rule
 *   only — the server accepts a sub opp without a GC name.
 * - Profile validation mirrors profileInputSchema (arrays capped,
 *   whole-dollar bonding limits >= 0, radius 0–5000).
 * - Screening-reason display splits the server's `screeningNotes`
 *   (reasons joined with "; " by rescreenBidOpportunity /
 *   createScreenedOpportunity).
 *
 * MONEY is whole DOLLARS everywhere in this slice (bonding limits,
 * estimatedValue) — see the Phase 10A backend notes.
 */

// ---------------------------------------------------------------------------
// Opportunity statuses
// ---------------------------------------------------------------------------

export type BidOpportunityStatus =
  | "new"
  | "screened_in"
  | "screened_out"
  | "bid"
  | "won"
  | "lost"
  | "expired";

export const BID_OPPORTUNITY_STATUSES: readonly BidOpportunityStatus[] = [
  "new",
  "screened_in",
  "screened_out",
  "bid",
  "won",
  "lost",
  "expired",
];

export function oppStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "new":
      return "New";
    case "screened_in":
      return "Screened in";
    case "screened_out":
      return "Screened out";
    case "bid":
      return "Bid";
    case "won":
      return "Won";
    case "lost":
      return "Lost";
    case "expired":
      return "Expired";
    default:
      return status ? String(status) : "Unknown";
  }
}

/** Screening stages — the only statuses re-screening applies to (server refuses pipeline opps). */
export function isScreeningStage(status: string | null | undefined): boolean {
  return status === "new" || status === "screened_in" || status === "screened_out";
}

/** Pipeline stages — opps already being bid / decided. */
export function isPipelineStage(status: string | null | undefined): boolean {
  return status === "bid" || status === "won" || status === "lost" || status === "expired";
}

export type PrimeOrSub = "prime" | "sub";

export function primeOrSubLabel(value: string | null | undefined): string {
  if (value === "sub") return "Sub";
  if (value === "prime") return "Prime";
  return value ? String(value) : "Unknown";
}

// ---------------------------------------------------------------------------
// Bid source kinds
// ---------------------------------------------------------------------------

export type BidSourceKind = "sam_gov" | "state" | "local" | "gc" | "manual";

export const BID_SOURCE_KINDS: readonly BidSourceKind[] = [
  "sam_gov",
  "state",
  "local",
  "gc",
  "manual",
];

export function sourceKindLabel(kind: string | null | undefined): string {
  switch (kind) {
    case "sam_gov":
      return "SAM.gov";
    case "state":
      return "State board";
    case "local":
      return "Local board";
    case "gc":
      return "General contractor";
    case "manual":
      return "Manual entry";
    default:
      return kind ? String(kind) : "Unknown";
  }
}

// ---------------------------------------------------------------------------
// Due dates — urgency classification + sorting + filtering
// ---------------------------------------------------------------------------

export type DueUrgency = "overdue" | "due_soon" | "upcoming";

export const DUE_SOON_DAYS = 7;

/** Whole days from `now` until `dueAt` (negative = overdue). Accepts Date, ISO string or timestamp. */
export function daysUntilDue(
  dueAt: Date | string | number | null | undefined,
  now: Date = new Date(),
): number | null {
  if (dueAt === null || dueAt === undefined || dueAt === "") return null;
  const due = dueAt instanceof Date ? dueAt : new Date(dueAt);
  if (Number.isNaN(due.getTime())) return null;
  const msPerDay = 24 * 60 * 60 * 1000;
  // Floor so "due later today" is 0 days, "due yesterday" is -1.
  return Math.floor((due.getTime() - now.getTime()) / msPerDay);
}

/**
 * Urgency of a bid deadline relative to `now`:
 * - overdue: due date has passed
 * - due_soon: due within the next 7 days (inclusive)
 * - upcoming: further out
 * Null/unparseable due date has no urgency.
 */
export function dueUrgency(
  dueAt: Date | string | number | null | undefined,
  now: Date = new Date(),
): DueUrgency | null {
  const days = daysUntilDue(dueAt, now);
  if (days === null) return null;
  if (days < 0) return "overdue";
  if (days <= DUE_SOON_DAYS) return "due_soon";
  return "upcoming";
}

export function dueUrgencyLabel(urgency: DueUrgency | null): string {
  switch (urgency) {
    case "overdue":
      return "Overdue";
    case "due_soon":
      return "Due soon";
    case "upcoming":
      return "Upcoming";
    default:
      return "No due date";
  }
}

/** "Dec 12, 2026 · 2:00 PM" style display; "—" when missing/unparseable. */
export function formatDueDate(dueAt: Date | string | number | null | undefined): string {
  if (dueAt === null || dueAt === undefined || dueAt === "") return "—";
  const due = dueAt instanceof Date ? dueAt : new Date(dueAt);
  if (Number.isNaN(due.getTime())) return "—";
  return due.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Short relative label: "Overdue by 2 days", "Due in 3 days", "Due today", "Due in 12 days". */
export function dueRelativeLabel(
  dueAt: Date | string | number | null | undefined,
  now: Date = new Date(),
): string {
  const days = daysUntilDue(dueAt, now);
  if (days === null) return "No due date";
  if (days < 0) return days === -1 ? "Overdue by 1 day" : `Overdue by ${-days} days`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due in ${days} days`;
}

export interface DueSortable {
  bidDueAt: Date | string | number | null | undefined;
  id: number;
}

/** bidDueAt ascending (server order); ties break by id. Missing due dates sort last. */
export function sortOpportunitiesByDue<T extends DueSortable>(opps: readonly T[]): T[] {
  return [...opps].sort((a, b) => {
    const aTime = a.bidDueAt ? new Date(a.bidDueAt).getTime() : Number.POSITIVE_INFINITY;
    const bTime = b.bidDueAt ? new Date(b.bidDueAt).getTime() : Number.POSITIVE_INFINITY;
    const aMs = Number.isNaN(aTime) ? Number.POSITIVE_INFINITY : aTime;
    const bMs = Number.isNaN(bTime) ? Number.POSITIVE_INFINITY : bTime;
    if (aMs !== bMs) return aMs - bMs;
    return a.id - b.id;
  });
}

export type BidBoardFilter = "all" | BidOpportunityStatus;

export const BID_BOARD_FILTERS: readonly BidBoardFilter[] = [
  "all",
  "new",
  "screened_in",
  "screened_out",
  "bid",
  "won",
  "lost",
  "expired",
];

export function filterOpportunities<T extends { status: string }>(
  opps: readonly T[],
  filter: BidBoardFilter,
): T[] {
  if (filter === "all") return [...opps];
  return opps.filter((o) => o.status === filter);
}

// ---------------------------------------------------------------------------
// Screening notes — display logic
// ---------------------------------------------------------------------------

/**
 * Split the server's screeningNotes (reasons joined with "; ") back
 * into individual reasons. Empty/null notes → empty list (a
 * screened-in opp legitimately has no reasons).
 */
export function screeningReasons(notes: string | null | undefined): string[] {
  if (!notes) return [];
  return notes
    .split(";")
    .map((r) => r.trim())
    .filter((r) => r.length > 0);
}

/** One-line verdict for a row: "Screened in" or the first out-reason. */
export function screeningSummary(
  status: string | null | undefined,
  notes: string | null | undefined,
): string {
  if (status === "screened_out") {
    const reasons = screeningReasons(notes);
    return reasons.length > 0 ? reasons[0] : "Screened out (no reason recorded)";
  }
  if (status === "screened_in") return "Screened in — passed all checks";
  return oppStatusLabel(status);
}

// ---------------------------------------------------------------------------
// Money (whole dollars)
// ---------------------------------------------------------------------------

/** "$120,000" — whole dollars, no cents (this slice never stores cents). */
export function formatWholeDollars(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : parseFloat(value);
  if (Number.isNaN(n)) return "—";
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

/** Parse a whole-dollar text field ("120000", "$120,000") → int or null when blank/invalid. */
export function parseWholeDollars(text: string | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const cleaned = text.replace(/[$,\s]/g, "");
  if (cleaned === "") return null;
  if (!/^\d+$/.test(cleaned)) return null;
  return parseInt(cleaned, 10);
}

// ---------------------------------------------------------------------------
// Source honesty — never show "Connected" without a live verification
// ---------------------------------------------------------------------------

export interface SourceStatusInput {
  kind: string | null | undefined;
  configured: boolean;
  missingVars: string[];
  liveVerified: boolean;
  liveVerifiedAt: string | Date | null | undefined;
}

/**
 * Honest one-line status for a bid source. SAM.gov says "Not
 * connected — SAM_API_KEY missing" while unconfigured; a configured
 * key with no successful pull is "key set, not yet verified" — never
 * "Connected". "Connected" appears only with a liveVerifiedAt from a
 * real pull. Manual sources need no connection at all.
 */
export function sourceConfiguredLabel(status: SourceStatusInput): string {
  if (status.kind === "manual") return "Manual entry — no connection needed";
  if (status.kind === "sam_gov") {
    if (!status.configured) {
      const missing = status.missingVars.length > 0 ? status.missingVars.join(", ") : "SAM_API_KEY";
      return `Not connected — ${missing} missing`;
    }
    if (status.liveVerified && status.liveVerifiedAt) {
      return `Connected — verified ${new Date(status.liveVerifiedAt).toLocaleDateString()}`;
    }
    return "API key set — not yet verified by a pull";
  }
  if (!status.configured) return "Not connected";
  if (status.liveVerified && status.liveVerifiedAt) {
    return `Connected — verified ${new Date(status.liveVerifiedAt).toLocaleDateString()}`;
  }
  return "Configured — not yet verified by a pull";
}

// ---------------------------------------------------------------------------
// Manual opportunity form validation (mirrors server opportunityInputSchema)
// ---------------------------------------------------------------------------

export interface OpportunityFormInput {
  title: string;
  agency: string;
  location: string;
  state: string;
  primeOrSub: string;
  gcName: string;
  bidDueAtText: string;
  estimatedValueText: string;
  licenseRequired: string;
  naicsCode: string;
  url: string;
  description: string;
}

/** Returns error strings (empty = valid). bidDueAtText must parse as a date. */
export function validateOpportunityForm(form: OpportunityFormInput): string[] {
  const errors: string[] = [];
  if (form.title.trim().length === 0) errors.push("Title is required");
  if (form.title.trim().length > 255) errors.push("Title must be 255 characters or fewer");
  if (form.agency.trim().length === 0) errors.push("Agency is required");
  if (form.location.trim().length === 0) errors.push("Location is required");
  if (form.state.trim().length === 0) errors.push("State is required");
  if (form.state.trim().length > 10) errors.push("State must be 10 characters or fewer");
  if (form.primeOrSub !== "prime" && form.primeOrSub !== "sub") {
    errors.push("Choose prime or sub");
  }
  if (form.primeOrSub === "sub" && form.gcName.trim().length === 0) {
    errors.push("GC name is required for a subcontractor opportunity");
  }
  if (form.gcName.trim().length > 255) errors.push("GC name must be 255 characters or fewer");
  if (form.bidDueAtText.trim().length === 0) {
    errors.push("Bid due date is required");
  } else {
    const parsed = new Date(form.bidDueAtText.trim());
    if (Number.isNaN(parsed.getTime())) errors.push("Bid due date is not a valid date");
  }
  if (form.estimatedValueText.trim().length > 0) {
    const value = parseWholeDollars(form.estimatedValueText);
    if (value === null || value < 0) errors.push("Estimated value must be a whole-dollar amount of $0 or more");
    if (value !== null && value > 1_000_000_000) errors.push("Estimated value must be $1,000,000,000 or less");
  }
  if (form.licenseRequired.trim().length > 255) {
    errors.push("License required must be 255 characters or fewer");
  }
  if (form.naicsCode.trim().length > 10) errors.push("NAICS code must be 10 characters or fewer");
  if (form.url.trim().length > 0) {
    try {
      const parsed = new URL(form.url.trim());
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        errors.push("URL must start with http:// or https://");
      }
    } catch {
      errors.push("URL must be a valid web address");
    }
  }
  if (form.description.trim().length > 10000) {
    errors.push("Description must be 10,000 characters or fewer");
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Bid profile form validation + plain-language summary
// (mirrors server profileInputSchema)
// ---------------------------------------------------------------------------

export interface BidProfileFormInput {
  licenseTypes: string[];
  bondingCapacityText: string;
  bondingSingleLimitText: string;
  serviceStates: string[];
  serviceRadiusMilesText: string;
  keywords: string[];
  excludedKeywords: string[];
}

export function validateBidProfileForm(form: BidProfileFormInput): string[] {
  const errors: string[] = [];
  const checkList = (items: string[], label: string, maxItems: number, maxLen: number) => {
    if (items.length > maxItems) errors.push(`${label} can have at most ${maxItems} entries`);
    for (const item of items) {
      if (item.trim().length === 0) errors.push(`${label} cannot contain blank entries`);
      if (item.length > maxLen) errors.push(`${label} entries must be ${maxLen} characters or fewer`);
    }
  };
  checkList(form.licenseTypes, "License types", 20, 100);
  checkList(form.serviceStates, "Service states", 60, 10);
  checkList(form.keywords, "Keywords", 50, 100);
  checkList(form.excludedKeywords, "Excluded keywords", 50, 100);

  const checkMoney = (text: string, label: string) => {
    if (text.trim().length === 0) return;
    const value = parseWholeDollars(text);
    if (value === null || value < 0) errors.push(`${label} must be a whole-dollar amount of $0 or more`);
    if (value !== null && value > 1_000_000_000) errors.push(`${label} must be $1,000,000,000 or less`);
  };
  checkMoney(form.bondingCapacityText, "Bonding capacity");
  checkMoney(form.bondingSingleLimitText, "Bonding single limit");

  if (form.serviceRadiusMilesText.trim().length > 0) {
    const miles = parseWholeDollars(form.serviceRadiusMilesText);
    if (miles === null || miles < 0) errors.push("Service radius must be a whole number of miles, 0 or more");
    if (miles !== null && miles > 5000) errors.push("Service radius must be 5,000 miles or less");
  }
  return errors;
}

/** Normalise a chip list: trim, drop blanks, dedupe (case-insensitive), keep first casing. */
export function normalizeChipList(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = raw.trim();
    if (item.length === 0) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export interface BidProfileSummaryInput {
  licenseTypes: readonly string[];
  bondingCapacity: number | null | undefined;
  bondingSingleLimit: number | null | undefined;
  serviceStates: readonly string[];
  serviceRadiusMiles: number | null | undefined;
  keywords: readonly string[];
  excludedKeywords: readonly string[];
}

/**
 * Plain-language summary of what screening will do with these
 * settings — shown on the profile editor so an admin can see the
 * effect before saving. Mirrors the rule order in
 * server/bidBoard.ts screenOpportunity.
 */
export function describeBidProfile(profile: BidProfileSummaryInput): string[] {
  const lines: string[] = [];
  if (profile.serviceStates.length === 0) {
    lines.push("No service states set — every opportunity will be screened out until at least one state is added.");
  } else {
    lines.push(
      `Only opportunities in ${profile.serviceStates.join(", ")} will screen in; work anywhere else is screened out.`,
    );
  }
  if (profile.bondingSingleLimit !== null && profile.bondingSingleLimit !== undefined) {
    lines.push(
      `Bonded work over ${formatWholeDollars(profile.bondingSingleLimit)} will be screened out (single-job limit).`,
    );
  } else {
    lines.push("No single-job bonding limit set — any bonded opportunity will be screened out.");
  }
  if (profile.bondingCapacity !== null && profile.bondingCapacity !== undefined) {
    lines.push(`Total bonding capacity on file: ${formatWholeDollars(profile.bondingCapacity)}.`);
  }
  if (profile.licenseTypes.length === 0) {
    lines.push("No license types set — any opportunity that requires a license will be screened out.");
  } else {
    lines.push(`Opportunities requiring one of these licenses can screen in: ${profile.licenseTypes.join(", ")}.`);
  }
  if (profile.keywords.length === 0) {
    lines.push("No keywords set — keyword screening is off (any title/description passes this check).");
  } else {
    lines.push(`Titles or descriptions must mention one of: ${profile.keywords.join(", ")}.`);
  }
  if (profile.excludedKeywords.length > 0) {
    lines.push(`Any opportunity mentioning ${profile.excludedKeywords.join(", ")} is screened out.`);
  }
  if (profile.serviceRadiusMiles !== null && profile.serviceRadiusMiles !== undefined) {
    lines.push(`Service radius on file: ${profile.serviceRadiusMiles} miles.`);
  }
  return lines;
}
