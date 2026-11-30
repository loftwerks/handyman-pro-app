/**
 * Phase 5 (CRM) — pure helpers, no DB access.
 *
 * CSV import/export for the client list, and parsing of a lead's free-form
 * preferred time window ("09:00-11:00", "09:00", "morning") into the
 * scheduled start/end times of the job leads.convert creates. Anything
 * that is not an HH:MM window is kept as free text in the job notes
 * instead of being silently dropped.
 */

/** One parsed row of a client CSV import, with its 1-based line number. */
export interface ParsedClientRow {
  line: number;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  segment: string | null;
  notes: string | null;
}

export const CLIENT_CSV_COLUMNS = [
  "name",
  "email",
  "phone",
  "address",
  "city",
  "state",
  "zipCode",
  "segment",
  "notes",
] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Split one CSV record into fields, honouring double-quoted fields ("a,""b"""). */
export function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

function escapeCsvField(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export interface ClientCsvRow {
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  segment?: string | null;
  notes?: string | null;
}

/** Serialise client rows to CSV (header + one row per client). */
export function clientsToCsv(rows: ClientCsvRow[]): string {
  const lines = [CLIENT_CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(
      CLIENT_CSV_COLUMNS.map((col) => escapeCsvField(row[col] ?? null)).join(","),
    );
  }
  return lines.join("\n");
}

export interface ParseClientCsvResult {
  rows: ParsedClientRow[];
  errors: string[];
}

/**
 * Parse a client CSV. The header must name the CLIENT_CSV_COLUMNS
 * (extra columns are ignored, missing columns read as empty). A row is
 * returned with an error — never thrown — when the name is blank or the
 * email is present but malformed, so one bad row can never abort an
 * import. Blank lines are skipped silently.
 */
export function parseClientCsv(csv: string): ParseClientCsvResult {
  const rows: ParsedClientRow[] = [];
  const errors: string[] = [];
  const lines = csv.split(/\r\n|\r|\n/);
  if (lines.length === 0 || lines.every((line) => line.trim() === "")) {
    return { rows, errors: ["CSV is empty"] };
  }
  const header = splitCsvLine(lines[0]).map((h) => h.trim());
  const colIndex = (name: string) => header.indexOf(name);
  if (colIndex("name") === -1) {
    return { rows, errors: ["CSV header must include a \"name\" column"] };
  }
  const get = (fields: string[], name: string): string | null => {
    const idx = colIndex(name);
    if (idx === -1 || idx >= fields.length) return null;
    const value = fields[idx].trim();
    return value === "" ? null : value;
  };
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    const lineNo = i + 1;
    const fields = splitCsvLine(line);
    const name = get(fields, "name");
    const email = get(fields, "email");
    if (!name) {
      errors.push(`Line ${lineNo}: name is required`);
      continue;
    }
    if (email !== null && !EMAIL_RE.test(email)) {
      errors.push(`Line ${lineNo}: invalid email "${email}"`);
      continue;
    }
    rows.push({
      line: lineNo,
      name,
      email,
      phone: get(fields, "phone"),
      address: get(fields, "address"),
      city: get(fields, "city"),
      state: get(fields, "state"),
      zipCode: get(fields, "zipCode"),
      segment: get(fields, "segment"),
      notes: get(fields, "notes"),
    });
  }
  return { rows, errors };
}

/** "HH:MM" with a valid 24-hour time, or null. */
export function parseClockTime(value: string): string | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? match[0] : null;
}

export interface PreferredWindow {
  startTime: string | null;
  endTime: string | null;
  /** The original text, when it could not be parsed as clock times. */
  unparsed: string | null;
}

/**
 * Parse a lead's preferred time window. "09:00-11:00" -> start/end;
 * "09:00" -> start only; anything else ("morning", "after 5pm") is
 * returned as `unparsed` so the caller can keep it in the job notes.
 * An end that is not after the start is treated as unparsed.
 */
export function parsePreferredWindow(window: string | null | undefined): PreferredWindow {
  if (!window || window.trim() === "") {
    return { startTime: null, endTime: null, unparsed: null };
  }
  const text = window.trim();
  const parts = text.split("-").map((p) => p.trim());
  if (parts.length === 1) {
    const start = parseClockTime(parts[0]);
    return start
      ? { startTime: start, endTime: null, unparsed: null }
      : { startTime: null, endTime: null, unparsed: text };
  }
  if (parts.length === 2) {
    const start = parseClockTime(parts[0]);
    const end = parseClockTime(parts[1]);
    if (start && end && end > start) {
      return { startTime: start, endTime: end, unparsed: null };
    }
  }
  return { startTime: null, endTime: null, unparsed: text };
}
