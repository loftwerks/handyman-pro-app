import { ScrollView, Text, View, Pressable, RefreshControl, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback, useMemo } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

function getWeekDates(date: Date) {
  const start = new Date(date);
  start.setDate(start.getDate() - start.getDay());
  
  const dates = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    dates.push(d);
  }
  return dates;
}

function formatDateKey(date: Date) {
  return date.toISOString().split("T")[0];
}

interface DayHeaderProps {
  date: Date;
  isSelected: boolean;
  isToday: boolean;
  jobCount: number;
  onPress: () => void;
}

function DayHeader({ date, isSelected, isToday, jobCount, onPress }: DayHeaderProps) {
  const colors = useColors();
  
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
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [weekStart, setWeekStart] = useState(new Date());
  const [refreshing, setRefreshing] = useState(false);

  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const startDate = weekDates[0].toISOString();
  const endDate = weekDates[6].toISOString();

  const { data: requests, isLoading, refetch } = trpc.requests.list.useQuery();
  const { data: clients } = trpc.clients.list.useQuery();
  const { data: technicians } = trpc.technicians.list.useQuery();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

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
    const today = new Date();
    setSelectedDate(today);
    setWeekStart(today);
  };

  return (
    <ScreenContainer>
      {/* Header */}
      <View className="px-4 pt-4 pb-2">
        <View className="flex-row items-center justify-between mb-4">
          <Text className="text-2xl font-bold text-foreground">Schedule</Text>
          <View className="flex-row gap-2">
            <Pressable
              onPress={() => router.push("/technician/day" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary px-4 py-2 rounded-full"
            >
              <Text className="text-sm font-medium text-white">My Day</Text>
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

        {/* Week Navigation */}
        <View className="flex-row items-center justify-between mb-4">
          <Pressable
            onPress={goToPreviousWeek}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="w-10 h-10 items-center justify-center"
          >
            <IconSymbol name="chevron.left" size={24} color={colors.foreground} />
          </Pressable>
          <Text className="text-lg font-semibold text-foreground">
            {weekDates[0].toLocaleDateString("en-US", { month: "long", year: "numeric" })}
          </Text>
          <Pressable
            onPress={goToNextWeek}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="w-10 h-10 items-center justify-center"
          >
            <IconSymbol name="chevron.right" size={24} color={colors.foreground} />
          </Pressable>
        </View>

        {/* Week Days */}
        <View className="flex-row mb-4">
          {weekDates.map((date) => {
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
      </View>

      {/* Schedule List */}
      <ScrollView
        className="flex-1 px-4"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
      >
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
      </ScrollView>
    </ScreenContainer>
  );
}
