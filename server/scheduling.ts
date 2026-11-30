/**
 * Pure scheduling math for Phase 4 (no DB access).
 *
 * Kept in its own module (like server/timeMath.ts) so the router can use
 * it without going through the mocked db module in tests, and so the
 * conflict check, the business-timezone day math and lateness stay
 * testable in isolation.
 *
 * TIMEZONE RULE (Phase 3 lesson): day boundaries are computed in the
 * business timezone from businessSettings (default America/New_York),
 * NEVER in server-local time. The dev DB runs TZ=UTC while the VM runs
 * America/New_York; Phase 3 day/week totals used server-local calendar
 * boundaries and that is a known gap. Every function here that touches a
 * calendar day takes the timezone explicitly.
 *
 * TIMES: jobs and slots store times as "HH:MM" wall-clock strings plus a
 * calendar date ("YYYY-MM-DD" at the router boundary, a timestamp in the
 * DB). Overlap is half-open [start, end): a job ending at 10:00 and one
 * starting at 10:00 do NOT conflict.
 */

export type ScheduleWarningCode = "double_booking" | "outside_working_hours" | "off_duty";

export interface ScheduleWarning {
  code: ScheduleWarningCode;
  message: string;
  /** Id of the job this placement would double-book, when code is double_booking. */
  conflictingJobId?: number;
  /** Id of the slot (break / meeting / time_off) this placement overlaps, when set. */
  conflictingSlotId?: number;
  /** Where the warning came from (Phase 7): "local" is the HandyPro calendar; "google_calendar" is a busy block from Google Calendar free/busy. */
  source?: "local" | "google_calendar";
}

/** A job-shaped row the conflict check needs (only the scheduling fields). */
export interface SchedulableJob {
  id: number;
  status: string;
  scheduledDate?: Date | string | null;
  scheduledStartTime?: string | null;
  scheduledEndTime?: string | null;
}

/** A non-job slot row the conflict check needs. */
export interface SchedulableSlot {
  id: number;
  type: string;
  startTime: string;
  endTime: string;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "HH:MM" -> minutes since midnight, or null when the string is not a valid time. */
export function parseTimeToMinutes(value: string | null | undefined): number | null {
  if (!value || !TIME_RE.test(value)) return null;
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

/** Half-open overlap: [aStart, aEnd) vs [bStart, bEnd), in minutes since midnight. */
export function timesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** Offset of `timeZone` from UTC at the given instant, in milliseconds. */
function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  // hour12:false can render midnight as "24"; modulo keeps it in range.
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return asUtc - date.getTime();
}

/**
 * The UTC instant of a wall-clock time on a calendar date in `timeZone`.
 * Two offset passes so a DST transition inside the day is handled.
 */
export function zonedTimeToUtc(dateStr: string, timeStr: string, timeZone: string): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hour, minute] = timeStr.split(":").map(Number);
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const offset1 = timeZoneOffsetMs(guess, timeZone);
  const utc = new Date(guess.getTime() - offset1);
  const offset2 = timeZoneOffsetMs(utc, timeZone);
  if (offset2 !== offset1) return new Date(guess.getTime() - offset2);
  return utc;
}

/** "YYYY-MM-DD" of the calendar day after `dateStr` (pure date arithmetic). */
export function nextDateStr(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
}

/**
 * [start, end) UTC instants bounding one calendar day in `timeZone`:
 * local midnight at the start of `dateStr` to local midnight at the start
 * of the next day. Use these bounds for every day-scoped DB query so a
 * job at 09:00 ET lands on the same calendar day in every zone.
 */
export function dayWindowInZone(dateStr: string, timeZone: string): { start: Date; end: Date } {
  return {
    start: zonedTimeToUtc(dateStr, "00:00", timeZone),
    end: zonedTimeToUtc(nextDateStr(dateStr), "00:00", timeZone),
  };
}

/** "YYYY-MM-DD" key of a Date in `timeZone` (for grouping DB rows by business day). */
export function dateKeyInZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export interface CheckConflictsInput {
  /** Calendar date ("YYYY-MM-DD") of the proposed placement, in the business timezone. */
  date: string;
  startTime: string;
  endTime: string;
  /** Jobs already on this technician's calendar that day (same date). */
  jobs: SchedulableJob[];
  /** Non-job slots already on this technician's calendar that day. */
  slots: SchedulableSlot[];
  workingHoursStart: string;
  workingHoursEnd: string;
  /** Job being moved (reschedule): it must not conflict with itself. */
  excludeJobId?: number;
  /** Slot being moved (slot update): it must not conflict with itself. */
  excludeSlotId?: number;
}

/**
 * Pure conflict check. Returns warnings (never throws): the caller
 * decides whether warnings block the save (reschedule/assign refuses
 * unless the client passes acknowledgeWarnings:true after the user
 * confirms — see requests.reschedule).
 *
 * - double_booking: overlaps another active job, or a break/meeting slot.
 *   Completed/cancelled jobs never block (their slot is done).
 * - outside_working_hours: starts before workingHoursStart or ends after
 *   workingHoursEnd.
 * - off_duty: overlaps a time_off slot.
 */
export function checkConflicts(input: CheckConflictsInput): ScheduleWarning[] {
  const warnings: ScheduleWarning[] = [];
  const start = parseTimeToMinutes(input.startTime);
  const end = parseTimeToMinutes(input.endTime);
  if (start === null || end === null || start >= end) return warnings;

  const workStart = parseTimeToMinutes(input.workingHoursStart);
  const workEnd = parseTimeToMinutes(input.workingHoursEnd);
  if (workStart !== null && workEnd !== null && (start < workStart || end > workEnd)) {
    warnings.push({
      code: "outside_working_hours",
      message: `Scheduled ${input.startTime}–${input.endTime} is outside working hours ${input.workingHoursStart}–${input.workingHoursEnd}`,
    });
  }

  for (const job of input.jobs) {
    if (job.id === input.excludeJobId) continue;
    if (job.status === "completed" || job.status === "cancelled") continue;
    const jobStart = parseTimeToMinutes(job.scheduledStartTime);
    const jobEnd = parseTimeToMinutes(job.scheduledEndTime);
    if (jobStart === null || jobEnd === null) continue;
    if (timesOverlap(start, end, jobStart, jobEnd)) {
      warnings.push({
        code: "double_booking",
        message: `Overlaps job #${job.id} (${job.scheduledStartTime}–${job.scheduledEndTime})`,
        conflictingJobId: job.id,
      });
    }
  }

  for (const slot of input.slots) {
    if (slot.id === input.excludeSlotId) continue;
    const slotStart = parseTimeToMinutes(slot.startTime);
    const slotEnd = parseTimeToMinutes(slot.endTime);
    if (slotStart === null || slotEnd === null) continue;
    if (!timesOverlap(start, end, slotStart, slotEnd)) continue;
    if (slot.type === "time_off") {
      warnings.push({
        code: "off_duty",
        message: `Technician is off duty ${slot.startTime}–${slot.endTime}`,
        conflictingSlotId: slot.id,
      });
    } else {
      // break / meeting: the technician is busy, same as a double-booking.
      warnings.push({
        code: "double_booking",
        message: `Overlaps ${slot.type} ${slot.startTime}–${slot.endTime}`,
        conflictingSlotId: slot.id,
      });
    }
  }

  return warnings;
}

/**
 * Lateness for one job on the dispatch board: the scheduled start
 * (wall-clock time on `date`, in the business timezone) has passed and
 * the job has not started (status new/scheduled) — in_progress jobs have
 * started, completed/cancelled jobs are done. Unscheduled jobs are never
 * late. `now` is injectable so tests can pin it.
 */
export function jobLateness(
  job: SchedulableJob,
  date: string,
  timeZone: string,
  now: Date = new Date(),
): { late: boolean; minutesLate: number } {
  const notLate = { late: false, minutesLate: 0 };
  if (job.status !== "new" && job.status !== "scheduled") return notLate;
  if (!job.scheduledStartTime) return notLate;
  const startAt = zonedTimeToUtc(date, job.scheduledStartTime, timeZone);
  const minutesLate = Math.floor((now.getTime() - startAt.getTime()) / 60000);
  if (minutesLate <= 0) return notLate;
  return { late: true, minutesLate };
}
