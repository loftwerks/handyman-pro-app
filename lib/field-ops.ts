/**
 * Field-operations API access (Phase 3) — typed against the real
 * backend routers (server/routers.ts: timeTracking, jobChecklists,
 * jobPhotos, jobSignatures). No casts: if the backend changes a
 * procedure name or shape, `pnpm check` fails here first.
 *
 * Shapes confirmed against the backend as landed:
 * - timeTracking.listByJob → { jobId, entries, currentState, totalMinutes }
 *   where currentState is "not_started" | "clocked_in" | "paused" |
 *   "clocked_out" and entries are { id, jobId, technicianId, type, at, note }.
 * - jobChecklists.list → JobChecklistItem[] directly.
 * - jobPhotos.list → JobPhoto[] with `storageKey` + `url` (the url is a
 *   relative API path, "/api/uploads/<storageKey>").
 * - jobSignatures.getByJob → latest JobSignature row or null, with `signedAt`.
 * - jobPhotos.remove is ADMIN-ONLY (technicians get 403); the UI gates
 *   the delete affordance on role (see JobFieldOps).
 */
import type { inferRouterOutputs } from "@trpc/server";
import { getApiBaseUrl } from "@/constants/oauth";
import { trpc } from "@/lib/trpc";
import type { AppRouter } from "@/server/routers";

type RouterOutputs = inferRouterOutputs<AppRouter>;

// ---------------------------------------------------------------------------
// Time tracking
// ---------------------------------------------------------------------------

export type TimeState = "not_started" | "clocked_in" | "paused" | "clocked_out";

export type TimeEntry = RouterOutputs["timeTracking"]["listByJob"]["entries"][number];
export type TimeSummary = RouterOutputs["timeTracking"]["listByJob"];

export function useTimeSummary(jobId: number) {
  const query = trpc.timeTracking.listByJob.useQuery(
    { jobId },
    { refetchOnMount: "always" }
  );
  return {
    summary: query.data as TimeSummary | undefined,
    isLoading: query.isLoading,
    refetch: () => query.refetch(),
  };
}

export function useClockMutations() {
  // Callers refetch listByJob explicitly on success (see JobFieldOps);
  // no global invalidation here, so a clock action never refetch-storms
  // the dashboard and unrelated screens.
  const clockIn = trpc.timeTracking.clockIn.useMutation();
  const pause = trpc.timeTracking.pause.useMutation();
  const resume = trpc.timeTracking.resume.useMutation();
  const clockOut = trpc.timeTracking.clockOut.useMutation();
  return { clockIn, pause, resume, clockOut };
}

export function formatMinutes(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

export const TIME_STATE_LABELS: Record<TimeState, string> = {
  not_started: "Not started",
  clocked_in: "Clocked in",
  paused: "Paused",
  clocked_out: "Clocked out",
};

// ---------------------------------------------------------------------------
// Checklists
// ---------------------------------------------------------------------------

export type ChecklistItem = RouterOutputs["jobChecklists"]["list"][number];

export function useChecklist(jobId: number) {
  const query = trpc.jobChecklists.list.useQuery(
    { jobId },
    { refetchOnMount: "always" }
  );
  return { items: (query.data ?? []) as ChecklistItem[], refetch: () => query.refetch() };
}

export function useChecklistMutations() {
  const add = trpc.jobChecklists.add.useMutation();
  const toggle = trpc.jobChecklists.toggle.useMutation();
  const remove = trpc.jobChecklists.remove.useMutation();
  return { add, toggle, remove };
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

export type PhotoStage = "before" | "during" | "after";

export type JobPhoto = RouterOutputs["jobPhotos"]["list"][number];

/**
 * Resolve a displayable URL for a photo record. The backend stores
 * `url` as a relative API path ("/api/uploads/<storageKey>"); prefix it
 * with the API base. Falls back to building from `storageKey`.
 */
export function photoUrl(photo: JobPhoto): string | null {
  if (photo.url) {
    if (photo.url.startsWith("http://") || photo.url.startsWith("https://")) return photo.url;
    if (photo.url.startsWith("/")) return `${getApiBaseUrl()}${photo.url}`;
    return photo.url;
  }
  if (photo.storageKey) return `${getApiBaseUrl()}/api/uploads/${encodeURIComponent(photo.storageKey)}`;
  return null;
}

export function useJobPhotos(jobId: number) {
  const query = trpc.jobPhotos.list.useQuery(
    { jobId },
    { refetchOnMount: "always" }
  );
  return { photos: (query.data ?? []) as JobPhoto[], refetch: () => query.refetch() };
}

export function useJobPhotoMutations() {
  const add = trpc.jobPhotos.add.useMutation();
  const remove = trpc.jobPhotos.remove.useMutation();
  return { add, remove };
}

// ---------------------------------------------------------------------------
// Signatures
// ---------------------------------------------------------------------------

export type JobSignature = RouterOutputs["jobSignatures"]["getByJob"];

export function useJobSignature(jobId: number) {
  const query = trpc.jobSignatures.getByJob.useQuery(
    { jobId },
    { refetchOnMount: "always" }
  );
  return { signature: (query.data ?? null) as JobSignature, refetch: () => query.refetch() };
}

export function useSignatureMutations() {
  const capture = trpc.jobSignatures.capture.useMutation();
  return { capture };
}
