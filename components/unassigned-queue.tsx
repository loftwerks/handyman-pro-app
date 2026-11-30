/**
 * Unassigned queue (Phase 4) — new / unassigned jobs that would
 * otherwise wait invisibly in a list.
 *
 * Layout decision (documented choice): on a narrow phone screen a
 * side-by-side queue beside the calendar does not fit, so the queue
 * is a collapsible section ABOVE the calendar on every platform —
 * collapsed to a single "Unassigned (n)" row, expanding to the full
 * list. Same component, same place, on web and native.
 *
 * Assign flow (no job detail screen involved): tap "Assign" on a job
 * -> modal with technician picker, day steppers (defaults to the
 * calendar's selected day), start-time chips and duration chips ->
 * "Assign & check" runs the same check-before-save flow as a drag
 * (schedule.checkConflicts first, confirm dialog on warnings, then
 * requests.reschedule with acknowledgeWarnings). The technician is
 * notified server-side.
 */
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";

import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  addDays,
  formatTimeLabel,
  localDateKey,
  minutesToTime,
  parseDateKey,
  parseTimeToMinutes,
  type RescheduleProposal,
  type ScheduleJob,
  type TechnicianRow,
} from "@/lib/schedule";

const START_TIME_CHIPS = ["07:00", "08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00"];
const DURATION_CHIPS = [30, 60, 90, 120, 180];

export interface AssignModalProps {
  job: ScheduleJob | null;
  technicians: TechnicianRow[];
  /** Day the calendar is showing; the modal starts here. */
  initialDateKey: string;
  /** Technician pre-selected by the day view (if any). */
  initialTechnicianId?: number | null;
  onClose: () => void;
  /** Runs the check-before-save flow; the parent owns it. */
  onConfirm: (job: ScheduleJob, proposal: RescheduleProposal) => void;
}

export function AssignJobModal({
  job,
  technicians,
  initialDateKey,
  initialTechnicianId,
  onClose,
  onConfirm,
}: AssignModalProps) {
  const colors = useColors();
  const [technicianId, setTechnicianId] = useState<number | null>(
    initialTechnicianId ?? technicians[0]?.id ?? null
  );
  const [dateKey, setDateKey] = useState(initialDateKey);
  const [startTime, setStartTime] = useState("09:00");
  const [duration, setDuration] = useState(60);

  // Reset the form whenever a different job is opened.
  const jobId = job?.id ?? null;
  const [lastJobId, setLastJobId] = useState<number | null>(null);
  if (jobId !== lastJobId) {
    setLastJobId(jobId);
    setTechnicianId(initialTechnicianId ?? technicians[0]?.id ?? null);
    setDateKey(initialDateKey);
    setStartTime("09:00");
    setDuration(60);
  }

  const endTime = useMemo(() => {
    const start = parseTimeToMinutes(startTime) ?? 9 * 60;
    return minutesToTime(start + duration);
  }, [startTime, duration]);

  const dateLabel = useMemo(() => {
    const d = parseDateKey(dateKey);
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  }, [dateKey]);

  const canConfirm = job !== null && technicianId !== null;

  return (
    <Modal visible={job !== null} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end" style={{ backgroundColor: "rgba(0,0,0,0.5)" }}>
        <View className="bg-surface rounded-t-3xl p-5" style={{ maxHeight: "85%" }}>
          <View className="flex-row items-center justify-between mb-1">
            <Text className="text-lg font-bold text-foreground">Assign job</Text>
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="w-9 h-9 items-center justify-center"
            >
              <IconSymbol name="xmark" size={20} color={colors.foreground} />
            </Pressable>
          </View>
          {job && (
            <Text className="text-sm text-muted mb-4" numberOfLines={2}>
              {job.title}
            </Text>
          )}

          <ScrollView showsVerticalScrollIndicator={false}>
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
              Technician
            </Text>
            {technicians.length === 0 ? (
              <Text className="text-sm text-muted mb-4">No technicians found.</Text>
            ) : (
              <View className="flex-row flex-wrap gap-2 mb-4">
                {technicians.map((tech) => {
                  const selected = tech.id === technicianId;
                  return (
                    <Pressable
                      key={tech.id}
                      onPress={() => setTechnicianId(tech.id)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className={`px-4 py-2 rounded-full border ${
                        selected ? "bg-primary border-primary" : "border-border"
                      }`}
                    >
                      <Text
                        className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}
                      >
                        {tech.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}

            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
              Day
            </Text>
            <View className="flex-row items-center gap-3 mb-4">
              <Pressable
                onPress={() => setDateKey(localDateKey(addDays(parseDateKey(dateKey), -1)))}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="w-10 h-10 items-center justify-center bg-surface border border-border rounded-full"
              >
                <IconSymbol name="chevron.left" size={20} color={colors.foreground} />
              </Pressable>
              <Text className="text-base font-semibold text-foreground flex-1 text-center">
                {dateLabel}
              </Text>
              <Pressable
                onPress={() => setDateKey(localDateKey(addDays(parseDateKey(dateKey), 1)))}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="w-10 h-10 items-center justify-center bg-surface border border-border rounded-full"
              >
                <IconSymbol name="chevron.right" size={20} color={colors.foreground} />
              </Pressable>
            </View>

            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
              Start time
            </Text>
            <View className="flex-row flex-wrap gap-2 mb-4">
              {START_TIME_CHIPS.map((t) => {
                const selected = t === startTime;
                return (
                  <Pressable
                    key={t}
                    onPress={() => setStartTime(t)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-2 rounded-full border ${
                      selected ? "bg-primary border-primary" : "border-border"
                    }`}
                  >
                    <Text
                      className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}
                    >
                      {formatTimeLabel(t)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
              Duration
            </Text>
            <View className="flex-row flex-wrap gap-2 mb-4">
              {DURATION_CHIPS.map((mins) => {
                const selected = mins === duration;
                return (
                  <Pressable
                    key={mins}
                    onPress={() => setDuration(mins)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-2 rounded-full border ${
                      selected ? "bg-primary border-primary" : "border-border"
                    }`}
                  >
                    <Text
                      className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}
                    >
                      {mins >= 60 ? `${mins / 60}h` : `${mins}m`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View className="bg-primary/10 rounded-xl p-3 mb-4">
              <Text className="text-sm text-foreground">
                {dateLabel} · {formatTimeLabel(startTime)}–{formatTimeLabel(endTime)}
                {technicianId !== null
                  ? ` · ${technicians.find((t) => t.id === technicianId)?.name ?? ""}`
                  : ""}
              </Text>
              <Text className="text-xs text-muted mt-1">
                Conflicts are checked before saving — if the technician is already booked, off
                duty, or outside working hours, you will be asked to confirm.
              </Text>
            </View>
          </ScrollView>

          <View className="flex-row gap-2 mt-2">
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-1 bg-surface border border-border py-3 rounded-xl items-center"
            >
              <Text className="text-foreground font-semibold">Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (!job || technicianId === null) return;
                onConfirm(job, {
                  technicianId,
                  scheduledDate: dateKey,
                  scheduledStartTime: startTime,
                  scheduledEndTime: endTime,
                });
              }}
              disabled={!canConfirm}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-1 bg-primary py-3 rounded-xl items-center"
            >
              <Text className="text-white font-semibold">Assign &amp; check</Text>
            </Pressable>
          </View>
          <View className="h-4" />
        </View>
      </View>
    </Modal>
  );
}

export interface UnassignedQueueProps {
  jobs: ScheduleJob[];
  isLoading: boolean;
  onAssign: (job: ScheduleJob) => void;
  onOpenJob: (job: ScheduleJob) => void;
}

export function UnassignedQueue({ jobs, isLoading, onAssign, onOpenJob }: UnassignedQueueProps) {
  const colors = useColors();
  const [expanded, setExpanded] = useState(false);

  return (
    <View className="mx-4 mt-3 bg-surface rounded-xl border border-border overflow-hidden">
      <Pressable
        onPress={() => setExpanded((e) => !e)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className="flex-row items-center justify-between px-4 py-3"
      >
        <View className="flex-row items-center">
          <IconSymbol name="list.bullet" size={20} color={colors.warning} />
          <Text className="text-base font-semibold text-foreground ml-2">
            Unassigned queue
          </Text>
          <View className="ml-2 bg-warning/20 rounded-full px-2 py-0.5">
            <Text className="text-xs font-bold" style={{ color: colors.warning }}>
              {jobs.length}
            </Text>
          </View>
        </View>
        <IconSymbol
          name={expanded ? "chevron.up" : "chevron.down"}
          size={18}
          color={colors.muted}
        />
      </Pressable>

      {expanded && (
        <View className="px-4 pb-3 border-t border-border">
          {isLoading ? (
            <View className="py-6 items-center">
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : jobs.length === 0 ? (
            <Text className="text-sm text-muted py-3">
              Nothing unassigned — every job has a technician.
            </Text>
          ) : (
            jobs.map((job) => (
              <View key={job.id} className="flex-row items-center py-3 border-t border-border">
                <Pressable
                  onPress={() => onOpenJob(job)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="flex-1 mr-2"
                >
                  <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
                    {job.title}
                  </Text>
                  <Text className="text-xs text-muted mt-0.5">
                    {job.scheduledDate
                      ? `${new Date(job.scheduledDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · ${formatTimeLabel(job.scheduledStartTime)}–${formatTimeLabel(job.scheduledEndTime)}`
                      : "No date set"}
                    {" · "}
                    <Text className="capitalize">{job.status.replace("_", " ")}</Text>
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => onAssign(job)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="bg-primary px-4 py-2 rounded-full"
                >
                  <Text className="text-sm text-white font-semibold">Assign</Text>
                </Pressable>
              </View>
            ))
          )}
        </View>
      )}
    </View>
  );
}
