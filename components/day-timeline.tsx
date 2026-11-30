/**
 * Day timeline (Phase 4) — one technician's day as a vertical timeline
 * with draggable / resizable job blocks and break / time-off / meeting
 * slots layered on the same timeline.
 *
 * Interaction (zero new dependencies — PanResponder, the same pattern
 * as components/signature-pad.tsx):
 * - Drag a job block vertically to move it to another time. The block
 *   follows the finger with a 15-minute snap; on release the parent
 *   runs the check-before-save flow (schedule.checkConflicts first,
 *   confirm dialog on warnings, then requests.reschedule). A tap
 *   (<8px movement) opens the job instead — dragging never opens
 *   the job detail screen.
 * - Drag the handle at the bottom of a block to resize it (change
 *   duration, minimum 15 minutes). Same check-before-save flow.
 * - While a drag is active the parent ScrollView is locked
 *   (setParentScrollEnabled(false)) so the gesture does not scroll
 *   the page; it is re-enabled on release / terminate.
 *
 * Phase 3 lesson honoured: any ref value is snapshotted into a local
 * BEFORE the ref is cleared — setState updaters run after the handler
 * returns, so reading the ref inside an updater would see the
 * cleared value.
 *
 * Layout: the timeline spans working hours (businessSettings
 * workingHoursStart/End, default 08:00–18:00). Drag/resize proposals
 * clamp to that span, so a block always lands exactly where the user
 * dropped it; the outside_working_hours warning is exercised through
 * the assign flow (which offers times outside working hours), not by
 * dragging off the timeline. Jobs entirely outside working hours
 * (saved earlier, e.g. via assign-with-confirm) are listed under the
 * timeline instead of being clipped invisibly.
 */
import { useMemo, useRef, useState } from "react";
import {
  PanResponder,
  Pressable,
  Text,
  View,
} from "react-native";

import { useColors } from "@/hooks/use-colors";
import {
  computeIsLate,
  formatTimeLabel,
  localDateKey,
  minutesToTime,
  parseTimeToMinutes,
  snapMinutes,
  type RescheduleProposal,
  type ScheduleJob,
  type ScheduleSlotItem,
} from "@/lib/schedule";
import { JobIntegrationBadges } from "@/components/integration-status-badge";

export const PX_PER_HOUR = 72;
const SNAP_MINUTES = 15;
const MIN_DURATION_MINUTES = 15;
const TAP_THRESHOLD_PX = 8;

const SLOT_STYLES: Record<string, { bg: string; label: string }> = {
  break: { bg: "#FEF3C7", label: "Break" },
  time_off: { bg: "#E5E7EB", label: "Time off" },
  meeting: { bg: "#DBEAFE", label: "Meeting" },
  job: { bg: "#E0E7FF", label: "Job" },
};

const STATUS_COLORS: Record<string, string> = {
  new: "#6B7280",
  scheduled: "#1E3A5F",
  in_progress: "#D97706",
  completed: "#22C55E",
  cancelled: "#DC2626",
};

interface TimedJob {
  job: ScheduleJob;
  startMin: number;
  endMin: number;
}

function timedJobs(jobs: ScheduleJob[]): TimedJob[] {
  return jobs
    .map((job) => {
      const startMin = parseTimeToMinutes(job.scheduledStartTime);
      const endMin = parseTimeToMinutes(job.scheduledEndTime);
      if (startMin === null || endMin === null || endMin <= startMin) return null;
      return { job, startMin, endMin };
    })
    .filter((j): j is TimedJob => j !== null)
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
}

/** Greedy lane assignment so overlapping blocks sit side by side. */
function assignLanes(items: TimedJob[]): Map<number, { lane: number; lanes: number }> {
  const laneOf = new Map<number, number>();
  const laneEnds: number[] = [];
  for (const item of items) {
    let lane = laneEnds.findIndex((end) => end <= item.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(item.endMin);
    } else {
      laneEnds[lane] = item.endMin;
    }
    laneOf.set(item.job.id, lane);
  }
  const result = new Map<number, { lane: number; lanes: number }>();
  for (const item of items) {
    const overlapping = items.filter(
      (o) => o.startMin < item.endMin && item.startMin < o.endMin
    );
    const lanes = Math.max(...overlapping.map((o) => (laneOf.get(o.job.id) ?? 0) + 1));
    result.set(item.job.id, { lane: laneOf.get(item.job.id) ?? 0, lanes });
  }
  return result;
}

// ---------------------------------------------------------------------------
// One draggable + resizable job block
// ---------------------------------------------------------------------------

interface DraggableJobBlockProps {
  job: ScheduleJob;
  startMin: number;
  endMin: number;
  top: number;
  height: number;
  laneLeftPct: number;
  laneWidthPct: number;
  workStartMin: number;
  workEndMin: number;
  timelineHeight: number;
  dateKey: string;
  technicianId: number;
  isLate: boolean;
  saving: boolean;
  onProposeMove: (job: ScheduleJob, proposal: RescheduleProposal) => void;
  onOpenJob: (job: ScheduleJob) => void;
  setParentScrollEnabled: (enabled: boolean) => void;
}

function DraggableJobBlock(props: DraggableJobBlockProps) {
  const colors = useColors();
  const [dragDy, setDragDy] = useState(0);
  const [resizeDy, setResizeDy] = useState(0);

  // PanResponder callbacks are created once; mirror the latest props
  // in a ref so a gesture that spans a refetch still uses fresh data.
  const latest = useRef(props);
  latest.current = props;

  const dragDyRef = useRef(0);
  const resizeDyRef = useRef(0);

  const pxPerMin = PX_PER_HOUR / 60;

  const moveResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        dragDyRef.current = 0;
        setDragDy(0);
        latest.current.setParentScrollEnabled(false);
      },
      onPanResponderMove: (_event, gestureState) => {
        dragDyRef.current = gestureState.dy;
        // Snap the preview to 15 minutes; the committed value is
        // snapped again from the ref on release (see below).
        const snapped = snapMinutes(gestureState.dy / pxPerMin, SNAP_MINUTES) * pxPerMin;
        setDragDy(snapped);
      },
      onPanResponderRelease: () => {
        // Snapshot the ref BEFORE clearing it: setState updaters run
        // after this handler returns, so reading dragDyRef.current
        // inside one would see the cleared 0 and the drop would be
        // silently lost (Phase 3 signature-pad lesson).
        const dy = dragDyRef.current;
        dragDyRef.current = 0;
        const p = latest.current;
        setDragDy(0);
        p.setParentScrollEnabled(true);
        if (Math.abs(dy) < TAP_THRESHOLD_PX) {
          p.onOpenJob(p.job);
          return;
        }
        const deltaMin = snapMinutes(dy / pxPerMin, SNAP_MINUTES);
        const duration = p.endMin - p.startMin;
        const newStart = Math.max(
          p.workStartMin,
          Math.min(p.workEndMin - MIN_DURATION_MINUTES, p.startMin + deltaMin)
        );
        if (newStart === p.startMin) return; // dropped back where it started
        p.onProposeMove(p.job, {
          technicianId: p.technicianId,
          scheduledDate: p.dateKey,
          scheduledStartTime: minutesToTime(newStart),
          scheduledEndTime: minutesToTime(newStart + duration),
        });
      },
      onPanResponderTerminate: () => {
        dragDyRef.current = 0;
        const p = latest.current;
        setDragDy(0);
        p.setParentScrollEnabled(true);
      },
    })
  ).current;

  const resizeResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        resizeDyRef.current = 0;
        setResizeDy(0);
        latest.current.setParentScrollEnabled(false);
      },
      onPanResponderMove: (_event, gestureState) => {
        resizeDyRef.current = gestureState.dy;
        const snapped = snapMinutes(gestureState.dy / pxPerMin, SNAP_MINUTES) * pxPerMin;
        setResizeDy(snapped);
      },
      onPanResponderRelease: () => {
        // Snapshot BEFORE clearing (same lesson as the move responder).
        const dy = resizeDyRef.current;
        resizeDyRef.current = 0;
        const p = latest.current;
        setResizeDy(0);
        p.setParentScrollEnabled(true);
        if (Math.abs(dy) < TAP_THRESHOLD_PX) return; // tap on the handle: no-op
        const deltaMin = snapMinutes(dy / pxPerMin, SNAP_MINUTES);
        const newEnd = Math.max(
          p.startMin + MIN_DURATION_MINUTES,
          Math.min(p.workEndMin, p.endMin + deltaMin)
        );
        if (newEnd === p.endMin) return;
        p.onProposeMove(p.job, {
          technicianId: p.technicianId,
          scheduledDate: p.dateKey,
          scheduledStartTime: minutesToTime(p.startMin),
          scheduledEndTime: minutesToTime(newEnd),
        });
      },
      onPanResponderTerminate: () => {
        resizeDyRef.current = 0;
        const p = latest.current;
        setResizeDy(0);
        p.setParentScrollEnabled(true);
      },
    })
  ).current;

  const { job, isLate, saving } = props;
  const dragging = dragDy !== 0;
  const resizing = resizeDy !== 0;
  const shownTop = Math.max(
    0,
    Math.min(props.timelineHeight - 24, props.top + dragDy)
  );
  const shownHeight = Math.max(
    24,
    Math.min(props.timelineHeight - shownTop, props.height + resizeDy)
  );
  const statusColor = STATUS_COLORS[job.status] ?? colors.primary;

  return (
    <View
      {...moveResponder.panHandlers}
      style={{
        position: "absolute",
        top: shownTop,
        height: shownHeight,
        left: `${props.laneLeftPct}%`,
        width: `${props.laneWidthPct}%`,
        opacity: dragging || resizing ? 0.85 : 1,
        zIndex: dragging || resizing ? 10 : 1,
      }}
    >
      <View
        className="flex-1 rounded-lg border overflow-hidden"
        style={{
          backgroundColor: isLate ? "#FEE2E2" : "#EFF6FF",
          borderColor: isLate ? "#DC2626" : statusColor,
          borderLeftWidth: 4,
          opacity: saving ? 0.6 : 1,
        }}
      >
        <View className="px-2 pt-1.5">
          <Text className="text-xs font-bold text-foreground" numberOfLines={1}>
            {job.title}
          </Text>
          <Text className="text-[11px] text-muted" numberOfLines={1}>
            {formatTimeLabel(job.scheduledStartTime)}–{formatTimeLabel(job.scheduledEndTime)}
            {isLate ? " · LATE" : ""}
            {saving ? " · Saving…" : ""}
          </Text>
          {job.address && shownHeight > 56 && (
            <Text className="text-[11px] text-muted mt-0.5" numberOfLines={1}>
              {job.address}
            </Text>
          )}
          {/* Phase 7: per-job calendar sync / address validation badges.
              Rendered only when the backend attached the fields — the
              component returns null otherwise, so tall cards are
              unchanged until the backend reports them. */}
          {shownHeight > 56 && <JobIntegrationBadges job={job} />}
        </View>
        {/* Resize handle: bottom strip with its own responder. */}
        <View
          {...resizeResponder.panHandlers}
          className="absolute bottom-0 left-0 right-0 items-center justify-center"
          style={{ height: 16 }}
        >
          <View
            className="rounded-full"
            style={{ width: 32, height: 4, backgroundColor: statusColor, opacity: 0.7 }}
          />
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// The timeline itself
// ---------------------------------------------------------------------------

export interface DayTimelineProps {
  dateKey: string;
  technicianId: number;
  jobs: ScheduleJob[];
  slots: ScheduleSlotItem[];
  workStart: string;
  workEnd: string;
  savingJobId: number | null;
  onProposeMove: (job: ScheduleJob, proposal: RescheduleProposal) => void;
  onOpenJob: (job: ScheduleJob) => void;
  /** Untimed job (no start time) — parent opens the assign-time flow. */
  onAssignTime: (job: ScheduleJob) => void;
  setParentScrollEnabled: (enabled: boolean) => void;
}

export function DayTimeline({
  dateKey,
  technicianId,
  jobs,
  slots,
  workStart,
  workEnd,
  savingJobId,
  onProposeMove,
  onOpenJob,
  onAssignTime,
  setParentScrollEnabled,
}: DayTimelineProps) {
  const colors = useColors();
  const workStartMin = parseTimeToMinutes(workStart) ?? 8 * 60;
  const workEndMin = parseTimeToMinutes(workEnd) ?? 18 * 60;
  const pxPerMin = PX_PER_HOUR / 60;
  const timelineHeight = Math.max(1, (workEndMin - workStartMin) * pxPerMin);

  const isToday = dateKey === localDateKey(new Date());
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowTop = (nowMin - workStartMin) * pxPerMin;

  const { inRange, outside, untimed } = useMemo(() => {
    const all = timedJobs(jobs);
    const inRange: TimedJob[] = [];
    const outside: TimedJob[] = [];
    for (const item of all) {
      if (item.endMin <= workStartMin || item.startMin >= workEndMin) outside.push(item);
      else inRange.push(item);
    }
    const untimed = jobs.filter((j) => parseTimeToMinutes(j.scheduledStartTime) === null);
    return { inRange, outside, untimed };
  }, [jobs, workStartMin, workEndMin]);

  const lanes = useMemo(() => assignLanes(inRange), [inRange]);

  const hours: number[] = [];
  for (let h = Math.floor(workStartMin / 60); h <= Math.floor(workEndMin / 60); h++) {
    hours.push(h * 60);
  }

  const visibleSlots = (slots ?? []).filter((s) => {
    const sStart = parseTimeToMinutes(s.startTime);
    const sEnd = parseTimeToMinutes(s.endTime);
    return sStart !== null && sEnd !== null && sEnd > workStartMin && sStart < workEndMin;
  });

  return (
    <View>
      {/* Untimed jobs: no start time, so they cannot sit on the timeline. */}
      {untimed.length > 0 && (
        <View className="mb-3 bg-surface rounded-xl border border-border p-3">
          <Text className="text-sm font-semibold text-foreground mb-2">
            No time set ({untimed.length})
          </Text>
          {untimed.map((job) => (
            <Pressable
              key={job.id}
              onPress={() => onAssignTime(job)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center justify-between py-2 border-t border-border"
            >
              <Text className="text-sm text-foreground flex-1 mr-2" numberOfLines={1}>
                {job.title}
              </Text>
              <Text className="text-sm text-primary font-semibold">Set time</Text>
            </Pressable>
          ))}
        </View>
      )}

      <View className="flex-row">
        {/* Hour gutter */}
        <View style={{ width: 48 }}>
          {hours.map((hMin) => (
            <View
              key={hMin}
              style={{ position: "absolute", top: Math.max(0, (hMin - workStartMin) * pxPerMin - 8) }}
            >
              <Text className="text-[11px] text-muted">
                {formatTimeLabel(minutesToTime(hMin))}
              </Text>
            </View>
          ))}
          <View style={{ height: timelineHeight }} />
        </View>

        {/* Timeline body */}
        <View className="flex-1 relative" style={{ height: timelineHeight }}>
          {/* Hour lines */}
          {hours.map((hMin) => (
            <View
              key={hMin}
              className="absolute left-0 right-0 border-t border-border"
              style={{ top: (hMin - workStartMin) * pxPerMin }}
            />
          ))}

          {/* Slots: break / time off / meeting, layered under jobs. */}
          {visibleSlots.map((slot) => {
            const sStart = parseTimeToMinutes(slot.startTime) ?? workStartMin;
            const sEnd = parseTimeToMinutes(slot.endTime) ?? workStartMin;
            const top = Math.max(0, (sStart - workStartMin) * pxPerMin);
            const height = Math.max(
              16,
              (Math.min(sEnd, workEndMin) - Math.max(sStart, workStartMin)) * pxPerMin
            );
            const style = SLOT_STYLES[slot.type] ?? SLOT_STYLES.break;
            return (
              <View
                key={slot.id}
                className="absolute left-0 right-0 rounded-lg px-2 py-1"
                style={{ top, height, backgroundColor: style.bg, zIndex: 0 }}
              >
                <Text className="text-[11px] font-semibold text-foreground" numberOfLines={1}>
                  {style.label} · {formatTimeLabel(slot.startTime)}–{formatTimeLabel(slot.endTime)}
                </Text>
                {slot.notes && height > 36 && (
                  <Text className="text-[11px] text-muted" numberOfLines={1}>
                    {slot.notes}
                  </Text>
                )}
              </View>
            );
          })}

          {/* Job blocks (draggable / resizable). */}
          {inRange.map((item) => {
            const { lane, lanes: laneCount } = lanes.get(item.job.id) ?? { lane: 0, lanes: 1 };
            const clampedStart = Math.max(item.startMin, workStartMin);
            const clampedEnd = Math.min(item.endMin, workEndMin);
            return (
              <DraggableJobBlock
                key={item.job.id}
                job={item.job}
                startMin={item.startMin}
                endMin={item.endMin}
                top={(clampedStart - workStartMin) * pxPerMin}
                height={Math.max(24, (clampedEnd - clampedStart) * pxPerMin)}
                laneLeftPct={(lane * 100) / laneCount}
                laneWidthPct={100 / laneCount}
                workStartMin={workStartMin}
                workEndMin={workEndMin}
                timelineHeight={timelineHeight}
                dateKey={dateKey}
                technicianId={technicianId}
                isLate={computeIsLate(item.job)}
                saving={savingJobId === item.job.id}
                onProposeMove={onProposeMove}
                onOpenJob={onOpenJob}
                setParentScrollEnabled={setParentScrollEnabled}
              />
            );
          })}

          {/* Now line */}
          {isToday && nowTop >= 0 && nowTop <= timelineHeight && (
            <View
              className="absolute left-0 right-0"
              style={{ top: nowTop, zIndex: 5 }}
              pointerEvents="none"
            >
              <View style={{ height: 2, backgroundColor: "#DC2626" }} />
            </View>
          )}
        </View>
      </View>

      {/* Jobs saved outside working hours: listed, never hidden. */}
      {outside.length > 0 && (
        <View className="mt-3 bg-surface rounded-xl border border-border p-3">
          <Text className="text-sm font-semibold text-foreground mb-2">
            Outside working hours ({outside.length})
          </Text>
          {outside.map(({ job }) => (
            <Pressable
              key={job.id}
              onPress={() => onOpenJob(job)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center justify-between py-2 border-t border-border"
            >
              <Text className="text-sm text-foreground flex-1 mr-2" numberOfLines={1}>
                {job.title}
              </Text>
              <Text className="text-xs text-muted">
                {formatTimeLabel(job.scheduledStartTime)}–{formatTimeLabel(job.scheduledEndTime)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      <Text className="text-xs text-muted mt-3">
        Drag a job to move it · drag the handle at the bottom of a job to change its duration · tap a job to open it.
      </Text>
      <Text className="text-xs text-muted mt-1">
        Working hours {formatTimeLabel(workStart)}–{formatTimeLabel(workEnd)}. Moves are checked for
        conflicts before saving.
      </Text>
    </View>
  );
}
