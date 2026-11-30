/**
 * Schedule tab (Phase 4 rebuild).
 *
 * Three views behind one switcher, all fed by the Phase 4 contract:
 * - MONTH: per-day job counts/dots from schedule.range for the whole
 *   month; tap a day to jump to the day view.
 * - WEEK: the pre-Phase-4 week view, unchanged (requests.list +
 *   day headers + job list for the selected day).
 * - DAY: a draggable timeline for one technician (technician picker
 *   — one technician at a time, a column-per-technician layout does
 *   not fit a phone screen), jobs + break/time_off/meeting slots
 *   from schedule.range, drag to move, resize handle to change
 *   duration, tap to open. See components/day-timeline.tsx.
 *
 * Unassigned queue: collapsible section above the calendar (admin
 * only — technicians have their own My Day view). On a narrow phone
 * a side-by-side queue does not fit, so it sits above the calendar
 * on every platform; see components/unassigned-queue.tsx.
 *
 * Dispatch board: linked from the header ("Dispatch" button,
 * /dispatch-board). My Day (technician's own day) is unchanged.
 *
 * All tRPC calls handle null (never assume a query returns
 * undefined — TanStack Query throws on undefined; Phase 3 lesson).
 */
import { ScrollView, Text, View, Pressable, RefreshControl, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useEffect, useState, useCallback, useMemo } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { DayTimeline } from "@/components/day-timeline";
import { AssignJobModal, UnassignedQueue } from "@/components/unassigned-queue";
import {
  integrationEntry,
  integrationStatusLabel,
  useIntegrationStatus,
} from "@/lib/phase7";
import {
  addDays,
  addMonths,
  localDateKey,
  monthRange,
  useRescheduleFlow,
  weekDates,
  type ScheduleJob,
} from "@/lib/schedule";

type CalendarView = "month" | "week" | "day";

function formatDateKey(date: Date) {
  return localDateKey(date);
}

const STATUS_DOT_COLORS: Record<string, string> = {
  new: "#6B7280",
  scheduled: "#1E3A5F",
  in_progress: "#D97706",
  completed: "#22C55E",
  cancelled: "#DC2626",
};

interface DayHeaderProps {
  date: Date;
  isSelected: boolean;
  isToday: boolean;
  jobCount: number;
  onPress: () => void;
}

function DayHeader({ date, isSelected, isToday, jobCount, onPress }: DayHeaderProps) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className={`flex-1 items-center py-3 rounded-xl mx-1 ${
        isSelected ? "bg-primary" : isToday ? "bg-primary/10" : ""
      }`}
    >
      <Text
        className={`text-xs font-medium ${
          isSelected ? "text-white" : "text-muted"
        }`}
      >
        {date.toLocaleDateString("en-US", { weekday: "short" })}
      </Text>
      <Text
        className={`text-lg font-bold mt-1 ${
          isSelected ? "text-white" : "text-foreground"
        }`}
      >
        {date.getDate()}
      </Text>
      {jobCount > 0 && (
        <View
          className={`w-5 h-5 rounded-full items-center justify-center mt-1 ${
            isSelected ? "bg-white/20" : "bg-primary/20"
          }`}
        >
          <Text
            className={`text-xs font-bold ${
              isSelected ? "text-white" : "text-primary"
            }`}
          >
            {jobCount}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

interface ScheduleItemProps {
  title: string;
  clientName: string;
  technicianName: string;
  startTime: string;
  endTime: string;
  status: string;
  onPress: () => void;
}

function ScheduleItem({ title, clientName, technicianName, startTime, endTime, status, onPress }: ScheduleItemProps) {
  const colors = useColors();

  const statusColors: Record<string, string> = {
    new: colors.warning,
    scheduled: colors.primary,
    in_progress: colors.primary,
    completed: colors.success,
    cancelled: colors.error,
  };

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="flex-row bg-surface rounded-xl border border-border mb-3 overflow-hidden"
    >
      <View
        style={{ backgroundColor: statusColors[status] || colors.primary }}
        className="w-1"
      />
      <View className="flex-1 p-4">
        <View className="flex-row items-center justify-between">
          <Text className="text-base font-semibold text-foreground flex-1 mr-2" numberOfLines={1}>
            {title}
          </Text>
          <Text className="text-sm text-muted">
            {startTime} - {endTime}
          </Text>
        </View>
        <Text className="text-sm text-muted mt-1">{clientName}</Text>
        {technicianName && (
          <View className="flex-row items-center mt-2">
            <View className="w-6 h-6 rounded-full bg-primary/10 items-center justify-center mr-2">
              <IconSymbol name="person.fill" size={12} color={colors.primary} />
            </View>
            <Text className="text-sm text-foreground">{technicianName}</Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}

export default function ScheduleScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();

  const [view, setView] = useState<CalendarView>("week");
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [weekStart, setWeekStart] = useState(new Date());
  const [monthCursor, setMonthCursor] = useState(new Date());
  const [refreshing, setRefreshing] = useState(false);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const [selectedTechId, setSelectedTechId] = useState<number | null>(null);
  const [assignJob, setAssignJob] = useState<ScheduleJob | null>(null);

  const me = trpc.auth.me.useQuery();
  const isAdmin = me.data?.role === "admin";

  // Phase 7: Google Calendar sync state for the schedule header. The
  // per-job badges live in DayTimeline (calendarSync field on the job
  // row, rendered only when the backend attaches it). Status is
  // admin-only on the backend — technicians see no line (forbidden).
  const { entries: integrationEntries, routerAvailable, forbidden: calendarForbidden } =
    useIntegrationStatus();
  const calendarEntry = integrationEntry(integrationEntries, "google_calendar");

  const weekDatesList = useMemo(() => weekDates(weekStart), [weekStart]);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const selectedDateKey = formatDateKey(selectedDate);
  const month = useMemo(() => monthRange(monthCursor), [monthCursor]);

  const { data: requests, isLoading, refetch } = trpc.requests.list.useQuery();
  const { data: clients } = trpc.clients.list.useQuery();
  const { data: technicians } = trpc.technicians.list.useQuery();
  const { data: settings } = trpc.settings.get.useQuery();

  const workStart = settings?.workingHoursStart ?? "08:00";
  const workEnd = settings?.workingHoursEnd ?? "18:00";

  // Month view: one schedule.range call for the whole month.
  const monthRangeQuery = trpc.schedule.range.useQuery(
    { startDate: month.startDate, endDate: month.endDate },
    { enabled: view === "month" }
  );
  const monthJobs = useMemo(
    () => monthRangeQuery.data?.jobs ?? [],
    [monthRangeQuery.data]
  );

  // Day view: one schedule.range call for the day + technician.
  const dayRangeQuery = trpc.schedule.range.useQuery(
    {
      startDate: selectedDateKey,
      endDate: selectedDateKey,
      technicianId: selectedTechId ?? undefined,
    },
    { enabled: view === "day" && selectedTechId !== null }
  );
  const dayJobs = useMemo(
    () => dayRangeQuery.data?.jobs ?? [],
    [dayRangeQuery.data]
  );
  const daySlots = useMemo(
    () => dayRangeQuery.data?.slots ?? [],
    [dayRangeQuery.data]
  );

  // Unassigned queue (admin only — technicians see their own day).
  const unassignedQuery = trpc.schedule.unassigned.useQuery(undefined, {
    enabled: isAdmin,
  });
  const unassignedJobs = useMemo(
    () => unassignedQuery.data ?? [],
    [unassignedQuery.data]
  );

  const rescheduleFlow = useRescheduleFlow();

  // Default the day-view technician picker to the first technician.
  useEffect(() => {
    if (selectedTechId === null && technicians && technicians.length > 0) {
      setSelectedTechId(technicians[0].id);
    }
  }, [technicians, selectedTechId]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      refetch(),
      utils.schedule.range.invalidate(),
      utils.schedule.unassigned.invalidate(),
    ]);
    setRefreshing(false);
  }, [refetch, utils]);

  const getClientName = (clientId: number) => {
    const client = clients?.find((c) => c.id === clientId);
    return client?.name || "Unknown Client";
  };

  const getTechnicianName = (techId: number | null) => {
    if (!techId) return "";
    const tech = technicians?.find((t) => t.id === techId);
    return tech?.name || "";
  };

  const getJobCountForDate = (date: Date) => {
    if (!requests) return 0;
    const dateKey = formatDateKey(date);
    return requests.filter((r) => {
      if (!r.scheduledDate) return false;
      return formatDateKey(new Date(r.scheduledDate)) === dateKey;
    }).length;
  };

  const selectedDateRequests = useMemo(() => {
    if (!requests) return [];
    const dateKey = formatDateKey(selectedDate);
    return requests.filter((r) => {
      if (!r.scheduledDate) return false;
      return formatDateKey(new Date(r.scheduledDate)) === dateKey;
    }).sort((a, b) => {
      if (!a.scheduledStartTime) return 1;
      if (!b.scheduledStartTime) return -1;
      return a.scheduledStartTime.localeCompare(b.scheduledStartTime);
    });
  }, [requests, selectedDate]);

  // Month grid: 6 rows x 7 cols starting on the Sunday of the week
  // containing the 1st; days outside the month render dimmed.
  const monthCells = useMemo(() => {
    const first = new Date(monthCursor.getFullYear(), monthCursor.getMonth(), 1);
    const gridStart = addDays(first, -first.getDay());
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  }, [monthCursor]);

  const monthJobsByDay = useMemo(() => {
    const map = new Map<string, ScheduleJob[]>();
    for (const job of monthJobs) {
      if (!job.scheduledDate) continue;
      const key = formatDateKey(new Date(job.scheduledDate));
      const list = map.get(key) ?? [];
      list.push(job);
      map.set(key, list);
    }
    return map;
  }, [monthJobs]);

  const openJob = useCallback(
    (job: ScheduleJob) => router.push(`/requests/${job.id}` as any),
    [router]
  );

  const goToPreviousWeek = () => {
    const newStart = new Date(weekStart);
    newStart.setDate(newStart.getDate() - 7);
    setWeekStart(newStart);
  };

  const goToNextWeek = () => {
    const newStart = new Date(weekStart);
    newStart.setDate(newStart.getDate() + 7);
    setWeekStart(newStart);
  };

  const goToToday = () => {
    const now = new Date();
    setSelectedDate(now);
    setWeekStart(now);
    setMonthCursor(now);
  };

  const goToDayView = (date: Date) => {
    setSelectedDate(date);
    setView("day");
  };

  const viewButton = (label: string, value: CalendarView) => {
    const active = view === value;
    return (
      <Pressable
        key={value}
        onPress={() => setView(value)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        className={`flex-1 py-2 rounded-full items-center ${
          active ? "bg-primary" : ""
        }`}
      >
        <Text
          className={`text-sm font-semibold ${active ? "text-white" : "text-foreground"}`}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  return (
    <ScreenContainer>
      {/* Header */}
      <View className="px-4 pt-4 pb-2">
        <View className="flex-row items-center justify-between mb-4">
          <Text className="text-2xl font-bold text-foreground">Schedule</Text>
          <View className="flex-row gap-2">
            {isAdmin && (
              <Pressable
                onPress={() => router.push("/dispatch-board" as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-primary px-4 py-2 rounded-full"
              >
                <Text className="text-sm font-medium text-white">Dispatch</Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => router.push("/technician/day" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary/10 px-4 py-2 rounded-full"
            >
              <Text className="text-sm font-medium text-primary">My Day</Text>
            </Pressable>
            <Pressable
              onPress={goToToday}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary/10 px-4 py-2 rounded-full"
            >
              <Text className="text-sm font-medium text-primary">Today</Text>
            </Pressable>
          </View>
        </View>

        {/* View switcher */}
        <View className="flex-row bg-surface border border-border rounded-full p-1 mb-3">
          {viewButton("Month", "month")}
          {viewButton("Week", "week")}
          {viewButton("Day", "day")}
        </View>

        {/* Phase 7: calendar sync state. "Not connected" is the honest
            state until Google Calendar is configured; per-job badges
            appear on the day view only when the backend reports them.
            Hidden for non-admins (status is admin-only server-side). */}
        {!calendarForbidden && (
          <Text className="text-xs text-muted px-1 mb-3">
            {!routerAvailable
              ? "Google Calendar status unavailable — integrations API not deployed yet."
              : calendarEntry
                ? `Google Calendar: ${integrationStatusLabel(calendarEntry.status, calendarEntry.liveVerifiedAt)}${calendarEntry.status === "not_configured" ? " — jobs are not synced to calendars" : ""}`
                : "Google Calendar: status unknown."}
          </Text>
        )}

        {/* Week navigation (week view only — month/day have their own) */}
        {view === "week" && (
          <>
            <View className="flex-row items-center justify-between mb-4">
              <Pressable
                onPress={goToPreviousWeek}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="w-10 h-10 items-center justify-center"
              >
                <IconSymbol name="chevron.left" size={24} color={colors.foreground} />
              </Pressable>
              <Text className="text-lg font-semibold text-foreground">
                {weekDatesList[0].toLocaleDateString("en-US", { month: "long", year: "numeric" })}
              </Text>
              <Pressable
                onPress={goToNextWeek}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="w-10 h-10 items-center justify-center"
              >
                <IconSymbol name="chevron.right" size={24} color={colors.foreground} />
              </Pressable>
            </View>

            <View className="flex-row mb-4">
              {weekDatesList.map((date) => {
                const dateKey = formatDateKey(date);
                const selectedKey = formatDateKey(selectedDate);
                const todayKey = formatDateKey(today);

                return (
                  <DayHeader
                    key={dateKey}
                    date={date}
                    isSelected={dateKey === selectedKey}
                    isToday={dateKey === todayKey}
                    jobCount={getJobCountForDate(date)}
                    onPress={() => setSelectedDate(date)}
                  />
                );
              })}
            </View>
          </>
        )}
      </View>

      {/* Unassigned queue (admin only; collapsible, above the calendar) */}
      {isAdmin && (
        <UnassignedQueue
          jobs={unassignedJobs}
          isLoading={unassignedQuery.isLoading}
          onAssign={(job) => setAssignJob(job)}
          onOpenJob={openJob}
        />
      )}

      <ScrollView
        className="flex-1 px-4"
        scrollEnabled={scrollEnabled}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
      >
        {/* ------------------------------ MONTH VIEW ------------------------------ */}
        {view === "month" && (
          <View>
            <View className="flex-row items-center justify-between mb-3 mt-3">
              <Pressable
                onPress={() => setMonthCursor(addMonths(monthCursor, -1))}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="w-10 h-10 items-center justify-center"
              >
                <IconSymbol name="chevron.left" size={24} color={colors.foreground} />
              </Pressable>
              <Text className="text-lg font-semibold text-foreground">
                {monthCursor.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
              </Text>
              <Pressable
                onPress={() => setMonthCursor(addMonths(monthCursor, 1))}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="w-10 h-10 items-center justify-center"
              >
                <IconSymbol name="chevron.right" size={24} color={colors.foreground} />
              </Pressable>
            </View>

            <View className="flex-row mb-1">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <Text key={d} className="flex-1 text-center text-xs font-semibold text-muted">
                  {d}
                </Text>
              ))}
            </View>

            {monthRangeQuery.isLoading ? (
              <View className="py-20 items-center justify-center">
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            ) : (
              Array.from({ length: 6 }, (_, weekIdx) => (
                <View key={weekIdx} className="flex-row">
                  {monthCells.slice(weekIdx * 7, weekIdx * 7 + 7).map((date) => {
                    const dateKey = formatDateKey(date);
                    const inMonth = date.getMonth() === monthCursor.getMonth();
                    const isTodayCell = dateKey === formatDateKey(today);
                    const isSelectedCell = dateKey === selectedDateKey;
                    const dayJobs = monthJobsByDay.get(dateKey) ?? [];
                    return (
                      <Pressable
                        key={dateKey}
                        onPress={() => goToDayView(date)}
                        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                        className={`flex-1 aspect-square items-center justify-start pt-1.5 m-0.5 rounded-lg border ${
                          isSelectedCell
                            ? "bg-primary border-primary"
                            : isTodayCell
                              ? "bg-primary/10 border-primary"
                              : "bg-surface border-border"
                        }`}
                      >
                        <Text
                          className={`text-sm font-semibold ${
                            !inMonth
                              ? "text-muted/50"
                              : isSelectedCell
                                ? "text-white"
                                : "text-foreground"
                          }`}
                        >
                          {date.getDate()}
                        </Text>
                        {dayJobs.length > 0 && (
                          <View className="flex-row mt-1 flex-wrap justify-center px-1">
                            {dayJobs.slice(0, 3).map((job) => (
                              <View
                                key={job.id}
                                className="w-1.5 h-1.5 rounded-full mx-0.5"
                                style={{
                                  backgroundColor: isSelectedCell
                                    ? "#FFFFFF"
                                    : STATUS_DOT_COLORS[job.status] ?? colors.primary,
                                }}
                              />
                            ))}
                            {dayJobs.length > 3 && (
                              <Text
                                className={`text-[10px] font-bold ml-0.5 ${
                                  isSelectedCell ? "text-white" : "text-muted"
                                }`}
                              >
                                +{dayJobs.length - 3}
                              </Text>
                            )}
                          </View>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              ))
            )}
            <Text className="text-xs text-muted mt-3">
              Tap a day to open the day timeline. Dots show scheduled jobs (up to 3 per day).
            </Text>
            <View className="h-24" />
          </View>
        )}

        {/* ------------------------------ WEEK VIEW ------------------------------ */}
        {view === "week" && (
          <View>
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-lg font-semibold text-foreground">
                {selectedDate.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
              </Text>
              <Text className="text-sm text-muted">
                {selectedDateRequests.length} job{selectedDateRequests.length !== 1 ? "s" : ""}
              </Text>
            </View>

            {isLoading ? (
              <View className="py-20 items-center justify-center">
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            ) : selectedDateRequests.length > 0 ? (
              selectedDateRequests.map((request) => (
                <ScheduleItem
                  key={request.id}
                  title={request.title}
                  clientName={getClientName(request.clientId)}
                  technicianName={getTechnicianName(request.technicianId)}
                  startTime={request.scheduledStartTime || "TBD"}
                  endTime={request.scheduledEndTime || "TBD"}
                  status={request.status}
                  onPress={() => router.push(`/requests/${request.id}` as any)}
                />
              ))
            ) : (
              <View className="py-20 items-center justify-center">
                <IconSymbol name="calendar" size={64} color={colors.muted} />
                <Text className="text-lg text-muted mt-4">No jobs scheduled</Text>
                <Pressable
                  onPress={() => router.push("/requests/new" as any)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="mt-4 bg-primary px-6 py-3 rounded-full"
                >
                  <Text className="text-white font-semibold">Schedule a Job</Text>
                </Pressable>
              </View>
            )}

            <View className="h-24" />
          </View>
        )}

        {/* ------------------------------ DAY VIEW ------------------------------ */}
        {view === "day" && (
          <View className="mt-3">
            {/* Day navigation */}
            <View className="flex-row items-center justify-between mb-3">
              <Pressable
                onPress={() => setSelectedDate(addDays(selectedDate, -1))}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="w-10 h-10 items-center justify-center"
              >
                <IconSymbol name="chevron.left" size={24} color={colors.foreground} />
              </Pressable>
              <Text className="text-lg font-semibold text-foreground">
                {selectedDate.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
              </Text>
              <Pressable
                onPress={() => setSelectedDate(addDays(selectedDate, 1))}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="w-10 h-10 items-center justify-center"
              >
                <IconSymbol name="chevron.right" size={24} color={colors.foreground} />
              </Pressable>
            </View>

            {/* Technician picker: one technician at a time. */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-4">
              {(technicians ?? []).map((tech) => {
                const selected = tech.id === selectedTechId;
                return (
                  <Pressable
                    key={tech.id}
                    onPress={() => setSelectedTechId(tech.id)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-4 py-2 rounded-full mr-2 border ${
                      selected ? "bg-primary border-primary" : "bg-surface border-border"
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
              {(technicians ?? []).length === 0 && (
                <Text className="text-sm text-muted">No technicians found.</Text>
              )}
            </ScrollView>

            {selectedTechId === null ? (
              <View className="py-20 items-center justify-center">
                <Text className="text-base text-muted">Select a technician to see their day.</Text>
              </View>
            ) : dayRangeQuery.isLoading ? (
              <View className="py-20 items-center justify-center">
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            ) : (
              <DayTimeline
                dateKey={selectedDateKey}
                technicianId={selectedTechId}
                jobs={dayJobs}
                slots={daySlots}
                workStart={workStart}
                workEnd={workEnd}
                savingJobId={rescheduleFlow.savingJobId}
                onProposeMove={(job, proposal) => rescheduleFlow.propose(job, proposal)}
                onOpenJob={openJob}
                onAssignTime={(job) => setAssignJob(job)}
                setParentScrollEnabled={setScrollEnabled}
              />
            )}

            <View className="h-24" />
          </View>
        )}
      </ScrollView>

      {/* Assign modal: queue jobs AND untimed day-view jobs share it. */}
      <AssignJobModal
        job={assignJob}
        technicians={technicians ?? []}
        initialDateKey={selectedDateKey}
        initialTechnicianId={selectedTechId}
        onClose={() => setAssignJob(null)}
        onConfirm={(job, proposal) => {
          setAssignJob(null);
          rescheduleFlow.propose(job, proposal);
        }}
      />
    </ScreenContainer>
  );
}
