import { ScrollView, Text, View, Pressable, RefreshControl, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { usePushOnLogin } from "@/hooks/use-push-on-login";
import { trpc } from "@/lib/trpc";

interface StatCardProps {
  title: string;
  value: string | number;
  icon: "doc.text.fill" | "clock.fill" | "checkmark.circle.fill" | "dollarsign.circle.fill";
  color: string;
}

function StatCard({ title, value, icon, color }: StatCardProps) {
  const colors = useColors();
  return (
    <View className="flex-1 bg-surface rounded-xl p-4 border border-border min-w-[140px]">
      <View className="flex-row items-center justify-between mb-2">
        <View
          style={{ backgroundColor: color + "20" }}
          className="w-10 h-10 rounded-full items-center justify-center"
        >
          <IconSymbol name={icon} size={20} color={color} />
        </View>
      </View>
      <Text className="text-2xl font-bold text-foreground">{value}</Text>
      <Text className="text-sm text-muted mt-1">{title}</Text>
    </View>
  );
}

interface QuickActionProps {
  title: string;
  icon: "plus.circle.fill" | "person.badge.plus" | "calendar" | "location.fill";
  onPress: () => void;
}

function QuickAction({ title, icon, onPress }: QuickActionProps) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        { opacity: pressed ? 0.7 : 1 },
      ]}
      className="flex-1 bg-surface rounded-xl p-4 border border-border items-center min-w-[80px]"
    >
      <View className="w-12 h-12 rounded-full bg-primary/10 items-center justify-center mb-2">
        <IconSymbol name={icon} size={24} color={colors.primary} />
      </View>
      <Text className="text-xs text-foreground text-center font-medium">{title}</Text>
    </Pressable>
  );
}

interface JobItemProps {
  title: string;
  client: string;
  time: string;
  status: "new" | "scheduled" | "in_progress" | "completed" | "cancelled";
  onPress: () => void;
}

function JobItem({ title, client, time, status, onPress }: JobItemProps) {
  const colors = useColors();
  
  const statusColors: Record<string, string> = {
    new: colors.warning,
    scheduled: colors.primary,
    in_progress: colors.primary,
    completed: colors.success,
    cancelled: colors.error,
  };

  const statusLabels: Record<string, string> = {
    new: "New",
    scheduled: "Scheduled",
    in_progress: "In Progress",
    completed: "Completed",
    cancelled: "Cancelled",
  };

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        { opacity: pressed ? 0.7 : 1 },
      ]}
      className="bg-surface rounded-xl p-4 border border-border mb-3"
    >
      <View className="flex-row items-start justify-between">
        <View className="flex-1 mr-3">
          <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
            {title}
          </Text>
          <Text className="text-sm text-muted mt-1">{client}</Text>
          <View className="flex-row items-center mt-2">
            <IconSymbol name="clock.fill" size={14} color={colors.muted} />
            <Text className="text-sm text-muted ml-1">{time}</Text>
          </View>
        </View>
        <View
          style={{ backgroundColor: statusColors[status] + "20" }}
          className="px-3 py-1 rounded-full"
        >
          <Text style={{ color: statusColors[status] }} className="text-xs font-medium">
            {statusLabels[status]}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

export default function DashboardScreen() {
  const router = useRouter();
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);

  // Phase 3: register for push once per session right after login,
  // instead of only when the Notifications screen opens.
  usePushOnLogin();

  const { data: stats, isLoading: statsLoading, refetch: refetchStats } = trpc.dashboard.stats.useQuery();
  const { data: todayJobs, isLoading: jobsLoading, refetch: refetchJobs } = trpc.dashboard.todayJobs.useQuery();
  const { data: clients } = trpc.clients.list.useQuery();
  const { data: schedulerStatus } = trpc.system.schedulerStatus.useQuery();
  const { data: overdueInvoices, refetch: refetchOverdue } = trpc.invoices.overdue.useQuery();

  const formatMoney = (value: string | undefined) =>
    `$${parseFloat(value || "0").toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refetchStats(), refetchJobs(), refetchOverdue()]);
    setRefreshing(false);
  }, [refetchStats, refetchJobs, refetchOverdue]);

  const getClientName = (clientId: number) => {
    const client = clients?.find((c) => c.id === clientId);
    return client?.name || "Unknown Client";
  };

  const formatTime = (time: string | null) => {
    if (!time) return "Not scheduled";
    return time;
  };

  const isLoading = statsLoading || jobsLoading;

  return (
    <ScreenContainer className="px-4">
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
      >
        {/* Header */}
        <View className="pt-4 pb-6 flex-row justify-between items-start">
          <View>
            <Text className="text-2xl font-bold text-foreground">Dashboard</Text>
            <Text className="text-base text-muted mt-1">
              {new Date().toLocaleDateString("en-US", {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
            </Text>
          </View>
          <Pressable
            onPress={() => router.push("/notifications")}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="w-10 h-10 rounded-full bg-surface items-center justify-center border border-border"
          >
            <IconSymbol name="bell.fill" size={20} color={colors.foreground} />
          </Pressable>
        </View>

        {/* Stats Cards */}
        {isLoading ? (
          <View className="h-32 items-center justify-center">
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <View className="flex-row flex-wrap gap-3 mb-6">
            <StatCard
              title="Today's Jobs"
              value={stats?.todayJobs || 0}
              icon="doc.text.fill"
              color={colors.primary}
            />
            <StatCard
              title="Pending"
              value={stats?.pendingRequests || 0}
              icon="clock.fill"
              color={colors.warning}
            />
            <StatCard
              title="Completed"
              value={stats?.completedJobs || 0}
              icon="checkmark.circle.fill"
              color={colors.success}
            />
            <StatCard
              title="Unanswered quotes"
              value={stats?.unansweredEstimates || 0}
              icon="clock.fill"
              color={colors.warning}
            />
            <StatCard
              title="Overdue invoices"
              value={stats?.overdueInvoices || 0}
              icon="clock.fill"
              color={colors.error}
            />
            <StatCard
              title="Overdue balance"
              value={formatMoney(stats?.overdueTotal)}
              icon="dollarsign.circle.fill"
              color={colors.error}
            />
            <StatCard
              title="Revenue today"
              value={formatMoney(stats?.revenueToday)}
              icon="dollarsign.circle.fill"
              color={colors.primary}
            />
            <StatCard
              title="Revenue this week"
              value={formatMoney(stats?.revenueThisWeek)}
              icon="dollarsign.circle.fill"
              color={colors.primary}
            />
            <StatCard
              title="Revenue this month"
              value={formatMoney(stats?.revenueThisMonth)}
              icon="dollarsign.circle.fill"
              color={colors.primary}
            />
          </View>
        )}

        {/* Scheduler status — a stale last run or an error means the daily
            recurring-services / reminder tick has silently failed. */}
        <View className="bg-surface rounded-xl p-4 border border-border mb-6">
          <Text className="text-base font-semibold text-foreground mb-2">Scheduler</Text>
          {!schedulerStatus?.lastRunAt ? (
            <Text className="text-sm text-muted">Scheduler has not run yet.</Text>
          ) : (
            <>
              <Text className="text-sm text-muted">
                Last run: {new Date(schedulerStatus.lastRunAt).toLocaleString()}
              </Text>
              <Text className="text-sm text-muted mt-1">
                Jobs generated: {schedulerStatus.jobsGenerated} · Reminders sent:{" "}
                {schedulerStatus.remindersSent} · Skipped: {schedulerStatus.remindersSkipped}
              </Text>
              {schedulerStatus.lastError ? (
                <Text className="text-sm font-medium mt-1" style={{ color: colors.error }}>
                  Last error: {schedulerStatus.lastError}
                </Text>
              ) : (
                <Text className="text-sm mt-1" style={{ color: colors.success }}>
                  Last run completed without errors.
                </Text>
              )}
            </>
          )}
        </View>

        {/* Quick Actions */}
        <Text className="text-lg font-semibold text-foreground mb-3">Quick Actions</Text>
        <View className="flex-row gap-3 mb-6">
          <QuickAction
            title="New Request"
            icon="plus.circle.fill"
            onPress={() => router.push("/requests/new")}
          />
          <QuickAction
            title="Add Client"
            icon="person.badge.plus"
            onPress={() => router.push("/clients/new")}
          />
          <QuickAction
            title="Schedule"
            icon="calendar"
            onPress={() => router.push("/(tabs)/schedule")}
          />
          <QuickAction
            title="GPS Track"
            icon="location.fill"
            onPress={() => router.push("/technicians/map")}
          />
        </View>

        {/* Overdue Invoices (Phase 2) — unpaid invoices past their due
            date, flipped by the daily scheduler tick. Tapping one opens
            the invoice detail, where a reminder can be queued. */}
        {overdueInvoices && overdueInvoices.length > 0 && (
          <View className="mb-6">
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-lg font-semibold text-foreground">Overdue Invoices</Text>
              <Pressable
                onPress={() => router.push("/invoices" as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              >
                <Text className="text-sm text-primary font-medium">View All</Text>
              </Pressable>
            </View>
            {overdueInvoices.slice(0, 5).map((invoice: any) => (
              <Pressable
                key={invoice.id}
                onPress={() => router.push(`/invoices/${invoice.id}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-surface rounded-xl p-4 border border-border mb-3"
              >
                <View className="flex-row items-start justify-between">
                  <View className="flex-1 mr-3">
                    <Text className="text-base font-semibold text-foreground">
                      {invoice.invoiceNumber}
                    </Text>
                    <Text className="text-sm text-muted mt-1">{getClientName(invoice.clientId)}</Text>
                    <Text className="text-sm mt-1" style={{ color: colors.error }}>
                      Due{" "}
                      {invoice.dueDate
                        ? new Date(invoice.dueDate).toLocaleDateString()
                        : "date not set"}
                    </Text>
                  </View>
                  <Text className="text-base font-bold text-foreground">
                    $
                    {Math.max(
                      0,
                      parseFloat(invoice.total) - parseFloat(invoice.amountPaid ?? "0")
                    ).toFixed(2)}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}

        {/* Today's Jobs */}
        <View className="flex-row items-center justify-between mb-3">
          <Text className="text-lg font-semibold text-foreground">Today's Jobs</Text>
          <Pressable
            onPress={() => router.push("/(tabs)/requests")}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          >
            <Text className="text-sm text-primary font-medium">View All</Text>
          </Pressable>
        </View>

        {jobsLoading ? (
          <View className="h-32 items-center justify-center">
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        ) : todayJobs && todayJobs.length > 0 ? (
          todayJobs.slice(0, 5).map((job) => (
            <JobItem
              key={job.id}
              title={job.title}
              client={getClientName(job.clientId)}
              time={formatTime(job.scheduledStartTime)}
              status={job.status}
              onPress={() => router.push(`/requests/${job.id}`)}
            />
          ))
        ) : (
          <View className="bg-surface rounded-xl p-6 border border-border items-center">
            <IconSymbol name="calendar" size={48} color={colors.muted} />
            <Text className="text-base text-muted mt-3">No jobs scheduled for today</Text>
            <Pressable
              onPress={() => router.push("/requests/new")}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-4 bg-primary px-6 py-3 rounded-full"
            >
              <Text className="text-white font-semibold">Create New Request</Text>
            </Pressable>
          </View>
        )}

        <View className="h-8" />
      </ScrollView>
    </ScreenContainer>
  );
}
