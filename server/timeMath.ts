/**
 * Pure time math for Phase 3 field operations (no DB access).
 *
 * Kept in its own module (like server/estimates.ts) so the router can
 * use it without going through the mocked db module in tests, and so
 * the state machine stays testable in isolation.
 */
import type { JobTimeEntry } from "../drizzle/schema";

export type TimeEntryType = "clock_in" | "pause" | "resume" | "clock_out";

/** Clock state derived from a job's entries, oldest first. */
export type ClockState = "not_started" | "clocked_in" | "paused" | "clocked_out";

export function deriveClockState(entries: Pick<JobTimeEntry, "type">[]): ClockState {
  const last = entries.length > 0 ? entries[entries.length - 1].type : null;
  if (last === null) return "not_started";
  if (last === "clock_in" || last === "resume") return "clocked_in";
  if (last === "pause") return "paused";
  return "clocked_out";
}

/**
 * Work segments for a job from its entries (oldest first): each
 * [start, end] pair is a clock_in/resume -> pause/clock_out span. An
 * open segment (clocked in, not yet paused/out) is closed at `now`.
 */
export function timeSegments(
  entries: Pick<JobTimeEntry, "at" | "type">[],
  now: Date = new Date(),
): [Date, Date][] {
  const segments: [Date, Date][] = [];
  let segmentStart: Date | null = null;
  for (const entry of entries) {
    if (entry.type === "clock_in" || entry.type === "resume") {
      if (segmentStart === null) segmentStart = entry.at;
    } else if (entry.type === "pause" || entry.type === "clock_out") {
      if (segmentStart !== null) {
        segments.push([segmentStart, entry.at]);
        segmentStart = null;
      }
    }
  }
  if (segmentStart !== null) segments.push([segmentStart, now]);
  return segments;
}

/** Minutes of `segments` falling inside [from, to] (segments are clipped to the window). */
export function minutesInWindow(segments: [Date, Date][], from: Date, to: Date): number {
  let totalMs = 0;
  for (const [start, end] of segments) {
    const clippedStart = Math.max(start.getTime(), from.getTime());
    const clippedEnd = Math.min(end.getTime(), to.getTime());
    if (clippedEnd > clippedStart) totalMs += clippedEnd - clippedStart;
  }
  return Math.max(0, Math.round(totalMs / 60000));
}

/**
 * Billable minutes for a job from its entries (oldest first). Counts
 * clock_in/resume -> pause/clock_out segments; an open segment counts up
 * to `now`. Pauses are excluded by construction (only the segments
 * between work markers count).
 */
export function computeWorkedMinutes(entries: Pick<JobTimeEntry, "at" | "type">[], now: Date = new Date()): number {
  return minutesInWindow(timeSegments(entries, now), new Date(0), now);
}
