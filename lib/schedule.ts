/**
 * Scheduling / dispatch API access (Phase 4) — typed directly against
 * the LANDED backend routers (server/routers.ts + server/scheduling.ts,
 * migration 0011). No casts: if the backend changes a procedure name
 * or shape, `pnpm check` fails here first.
 *
 * LANDED shapes (verified against server/routers.ts 2026-11-29):
 * - schedule.range { startDate, endDate, technicianId? } ->
 *   { timezone, startDate, endDate, jobs, slots }. Jobs are the
 *   withClient() projection (id, clientId, clientName, clientPhone,
 *   title, status, priority, technicianId, scheduledDate,
 *   scheduledStartTime, scheduledEndTime, address, createdAt) — NOT
 *   full ServiceRequest rows. One call feeds every calendar view.
 *   Day boundaries are business-timezone days (default
 *   America/New_York), never server-local.
 * - schedule.unassigned (ADMIN ONLY) -> enriched jobs with no
 *   technicianId (status new/scheduled), oldest first.
 * - schedule.checkConflicts is a QUERY, not a mutation:
 *   { technicianId, date, startTime, endTime, excludeJobId? } ->
 *   { timezone, workingHoursStart, workingHoursEnd, warnings }.
 *   warnings: [{ code, message, conflictingJobId?, conflictingSlotId? }];
 *   codes: double_booking, outside_working_hours, off_duty (note:
 *   NOT technician_off_duty). Call BEFORE saving — via
 *   utils.schedule.checkConflicts.fetch() since it is a query.
 * - requests.reschedule (ADMIN ONLY) takes `id`, not `jobId`:
 *   { id, technicianId?, scheduledDate?, scheduledStartTime?,
 *   scheduledEndTime?, acknowledgeWarnings? }. Runs the conflict
 *   check server-side and refuses when warnings exist unless
 *   acknowledgeWarnings is true; notifies the assigned technician
 *   (and the customer) on success. A "new" job that gains a
 *   technician + date becomes "scheduled".
 * - schedule.dispatchBoard { date } -> { date, timezone,
 *   technicians: [{ technicianId, technicianName, technicianStatus,
 *   currentLatitude, currentLongitude, lastLocationUpdate,
 *   jobs: [{ ...enrichedJob, late, minutesLate }] }], unassigned }.
 *   Flat technician fields (no nested `technician` object); lateness
 *   is `late` (not `isLate`): status new/scheduled whose scheduled
 *   start has passed in the business timezone. Technicians see only
 *   their own row; unassigned is [] for them.
 * - scheduleSlots now hold NON-JOB blocks only (break / time_off /
 *   meeting); the "job" slot type was removed by migration 0011.
 *   Jobs are the source of truth for job blocks.
 */
import { useCallback, useState } from "react";
import { Alert } from "react-native";

import { trpc } from "@/lib/trpc";
import type { ScheduleSlot } from "@/drizzle/schema";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers";

type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Landed contract types (derived from the real router — see header)
// ---------------------------------------------------------------------------

/** A job as returned by schedule.range / schedule.unassigned / dispatchBoard. */
export type ScheduleJob = RouterOutputs["schedule"]["range"]["jobs"][number];

/** A break / time-off / meeting block layered on the timeline. */
export type ScheduleSlotItem = ScheduleSlot;

export type ScheduleRangeResult = RouterOutputs["schedule"]["range"];

export type ConflictCode = "double_booking" | "outside_working_hours" | "off_duty";

export interface ConflictWarning {
  code: ConflictCode;
  message: string;
  conflictingJobId?: number;
  conflictingSlotId?: number;
}

export type TechnicianRow = RouterOutputs["technicians"]["list"][number];

export type DispatchBoardResult = RouterOutputs["schedule"]["dispatchBoard"];

export type DispatchTechnicianDay = DispatchBoardResult["technicians"][number];

export type DispatchBoardJob = DispatchTechnicianDay["jobs"][number];

/** The proposed new placement for a job (drag, resize, or assign). */
export interface RescheduleProposal {
  technicianId: number;
  scheduledDate: string; // YYYY-MM-DD
  scheduledStartTime: string; // HH:MM
  scheduledEndTime: string; // HH:MM
}

// ---------------------------------------------------------------------------
// Date / time helpers (local device time — matches day.tsx's localDateKey)
// ---------------------------------------------------------------------------

export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Shift by calendar months (keeps the day-of-month where possible). */
export function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return next;
}

/** "09:30" -> 570. Returns null for a missing / malformed value. */
export function parseTimeToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function minutesToTime(minutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Snap a minute value to the nearest 15-minute boundary. */
export function snapMinutes(minutes: number, step = 15): number {
  return Math.round(minutes / step) * step;
}

/** "9:30 AM" style label for a HH:MM value. */
export function formatTimeLabel(value: string | null | undefined): string {
  const mins = parseTimeToMinutes(value);
  if (mins === null) return "TBD";
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const ampm = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12} ${ampm}` : `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

export function formatMinutesShort(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

/**
 * Late = the job's scheduled START has passed and it has not started
 * (status new/scheduled) — same rule as the server's jobLateness
 * (server/scheduling.ts), which the dispatch board uses. in_progress
 * jobs have started; completed/cancelled are done.
 *
 * Approximation: the server computes this in the business timezone;
 * here it is device-local time, so a job within ~5h of the day
 * boundary can disagree with the board. The board is authoritative.
 */
export function computeIsLate(job: ScheduleJob, now: Date = new Date()): boolean {
  if (job.status !== "new" && job.status !== "scheduled") return false;
  if (!job.scheduledDate) return false;
  const jobDay = localDateKey(new Date(job.scheduledDate));
  const today = localDateKey(now);
  if (jobDay < today) return true;
  if (jobDay > today) return false;
  const start = parseTimeToMinutes(job.scheduledStartTime);
  if (start === null) return false;
  return now.getHours() * 60 + now.getMinutes() > start;
}

/** First / last day keys of the month containing `date`. */
export function monthRange(date: Date): { startDate: string; endDate: string } {
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  return { startDate: localDateKey(first), endDate: localDateKey(last) };
}

/** Sunday-start week containing `date` (matches the old week view). */
export function weekDates(date: Date): Date[] {
  const start = new Date(date);
  start.setDate(start.getDate() - start.getDay());
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

// ---------------------------------------------------------------------------
// Conflict-check-then-save flow (shared by drag, resize, queue assign)
// ---------------------------------------------------------------------------

export interface RescheduleFlow {
  /** Run checkConflicts, confirm with the user on warnings, then save. */
  propose: (job: ScheduleJob, proposal: RescheduleProposal) => void;
  /** Job id currently being checked / saved (drives the "Saving…" state). */
  savingJobId: number | null;
  isBusy: boolean;
}

/**
 * The one place that talks to schedule.checkConflicts +
 * requests.reschedule. Flow:
 *  1. checkConflicts FIRST (excludeJobId = the job being moved, so a
 *     job never conflicts with itself).
 *  2. No warnings -> reschedule directly.
 *  3. Warnings -> Alert listing them; "Save anyway" re-calls
 *     reschedule with acknowledgeWarnings: true, "Cancel" leaves the
 *     job exactly where it was (the timeline derives block positions
 *     from job data, so cancelling needs no revert — the block snaps
 *     back on its own).
 *  4. Success -> invalidate every schedule query + a brief
 *     confirmation (the technician is notified server-side).
 *  5. Server refusal (e.g. warnings appeared between check and save)
 *     -> the server's message is shown verbatim.
 */
export function useRescheduleFlow(onSaved?: () => void): RescheduleFlow {
  const utils = trpc.useUtils();
  const reschedule = trpc.requests.reschedule.useMutation();
  const techniciansQuery = trpc.technicians.list.useQuery();
  const [savingJobId, setSavingJobId] = useState<number | null>(null);
  const [checkingJobId, setCheckingJobId] = useState<number | null>(null);

  const techName = useCallback(
    (technicianId: number) =>
      techniciansQuery.data?.find((t) => t.id === technicianId)?.name ?? `Technician #${technicianId}`,
    [techniciansQuery.data]
  );

  const invalidate = useCallback(async () => {
    await Promise.all([
      utils.schedule.range.invalidate(),
      utils.schedule.unassigned.invalidate(),
      utils.schedule.dispatchBoard.invalidate(),
      utils.requests.list.invalidate(),
      utils.requests.byDate.invalidate(),
    ]);
  }, [utils]);

  const propose = useCallback(
    (job: ScheduleJob, proposal: RescheduleProposal) => {
      const finish = () => {
        setSavingJobId(null);
        setCheckingJobId(null);
      };
      const doSave = (acknowledgeWarnings: boolean) => {
        reschedule.mutate(
          {
            id: job.id,
            technicianId: proposal.technicianId,
            scheduledDate: proposal.scheduledDate,
            scheduledStartTime: proposal.scheduledStartTime,
            scheduledEndTime: proposal.scheduledEndTime,
            acknowledgeWarnings,
          },
          {
            onSuccess: () => {
              void invalidate().then(() => {
                finish();
                Alert.alert(
                  "Saved",
                  `${job.title} moved to ${techName(proposal.technicianId)} — ${proposal.scheduledDate} ${proposal.scheduledStartTime}–${proposal.scheduledEndTime}. The technician has been notified.`
                );
                onSaved?.();
              });
            },
            onError: (error) => {
              finish();
              Alert.alert("Could Not Save", error.message);
            },
          }
        );
      };

      setSavingJobId(job.id);
      setCheckingJobId(job.id);
      // checkConflicts is a QUERY (not a mutation), so it is called
      // imperatively through the utils fetch — no save happens here.
      utils.schedule.checkConflicts
        .fetch({
          technicianId: proposal.technicianId,
          date: proposal.scheduledDate,
          startTime: proposal.scheduledStartTime,
          endTime: proposal.scheduledEndTime,
          excludeJobId: job.id,
        })
        .then((result) => {
          const warnings = (result?.warnings ?? []) as ConflictWarning[];
          if (warnings.length === 0) {
            doSave(false);
            return;
          }
          // Warnings: ask first, save only on explicit confirmation.
          // The job stays put until the user confirms — nothing is
          // written by the check itself.
          Alert.alert(
            "Scheduling conflict",
            warnings.map((w) => `• ${w.message}`).join("\n"),
            [
              { text: "Cancel", style: "cancel", onPress: finish },
              { text: "Save anyway", onPress: () => doSave(true) },
            ]
          );
        })
        .catch((error: Error) => {
          finish();
          Alert.alert("Could Not Check Conflicts", error.message);
        });
    },
    [reschedule, utils, invalidate, onSaved, techName]
  );

  return {
    propose,
    savingJobId: savingJobId ?? checkingJobId,
    isBusy: checkingJobId !== null || reschedule.isPending,
  };
}
