/**
 * Phase 6 — Dashboard rebuilt. The old four counts + all-time revenue are
 * gone; the dashboard is now period-based throughout:
 *
 * - This month vs last month revenue (with change %), revenue this week,
 *   jobs this week / today.
 * - Overdue-invoice and unanswered-quote alert cards linking to the
 *   relevant lists.
 * - Today's schedule at a glance, soonest first, tap → job detail.
 *
 * Data: `dashboard.overview` when the Phase 6 backend has landed it;
 * until then the same figures are derived from the landed procedures
 * (dashboard.stats, dashboard.todayJobs, estimates.unanswered,
 * invoices.overdue, invoices.list for last-month revenue) — see
 * lib/phase6.ts for the contract. The notifications bell, scheduler
 * status and quick actions are unchanged.
 */
import { ScrollView, Text, View, Pressable, RefreshControl, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback, useMemo } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { usePushOnLogin } from "@/hooks/use-push-on-login";
import { trpc } from "@/lib/trpc";
import {
  formatMoney,
  toNumber,
  startOfLastMonth,
  endOfLastMonth,
  startOfWeek,
} from "@/lib/phase6";
import { dueRelativeLabel, useBidDeadlines } from "@/lib/phase10a";
import { usePendingFollowUpCount } from "@/lib/phase10c";
import { usePendingSocialPostCount } from "@/lib/phase10d";
import { needsOwnerCardLabel, needsOwnerCount, useLatestDigest } from "@/lib/phase10e";

interface StatCardProps {
  title: string;
  value: string | number;
  sub?: string;
  icon: "doc.text.fill" | "clock.fill" | "checkmark.circle.fill" | "dollarsign.circle.fill";
  color: string;
}

function StatCard({ title, value, sub, icon, color }: StatCardProps) {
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
      {sub ? <Text className="text-xs text-muted mt-1">{sub}</Text> : null}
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
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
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
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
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
            {statusLabels[status] ?? status}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

function AlertCard({
  title,
  detail,
  color,
  onPress,
}: {
  title: string;
  detail: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="flex-1 bg-surface rounded-xl p-4 border border-border min-w-[140px]"
    >
      <View className="flex-row items-center mb-2">
        <IconSymbol name="exclamationmark.triangle.fill" size={20} color={color} />
        <Text className="text-base font-semibold text-foreground ml-2">{title}</Text>
      </View>
      <Text className="text-sm text-muted">{detail}</Text>
      <Text className="text-sm font-medium mt-2" style={{ color }}>
        View →
      </Text>
    </Pressable>
  );
}

function timeSortKey(time: string | null | undefined): string {
  // "HH:MM" sorts lexicographically; unscheduled goes last.
  return time ?? "99:99";
}

export default function DashboardScreen() {
  const router = useRouter();
  const colors = useColors();
  const [refreshing, setRefreshing] = useState(false);

  // Phase 3: register for push once per session right after login,
  // instead of only when the Notifications screen opens.
  usePushOnLogin();

  // Phase 6 overview (landed in 660f6fe). The RUNNING server predates
  // that commit, so until the coordinator-managed restart the overview
  // query errors and the figures below fall back to the landed
  // dashboard.stats / todayJobs / estimates.unanswered / invoices
  // procedures — the screen works either way.
  const { data: overview, refetch: refetchOverview } =
    trpc.dashboard.overview.useQuery(undefined, { retry: false });

  const { data: stats, isLoading: statsLoading, refetch: refetchStats } = trpc.dashboard.stats.useQuery();
  const { data: todayJobs, isLoading: jobsLoading, refetch: refetchJobs } = trpc.dashboard.todayJobs.useQuery();
  const { data: clients } = trpc.clients.list.useQuery();
  // Phase 8: business name for the dashboard header — settings.get is
  // per-business and readable by all staff roles.
  const { data: businessSettings } = trpc.settings.get.useQuery(undefined, { retry: false });
  const { data: schedulerStatus } = trpc.system.schedulerStatus.useQuery();
  const { data: overdueInvoices, refetch: refetchOverdue } = trpc.invoices.overdue.useQuery();
  const { data: unanswered } = trpc.estimates.unanswered.useQuery();
  const { deadlines: bidsDueSoon } = useBidDeadlines(14);
  // Phase 10C: follow-up approvals waiting — the card below renders
  // only when the count is above 0 (hidden at 0, by design).
  const { count: pendingFollowUpCount } = usePendingFollowUpCount();
  // Phase 10D: scheduled social posts — same pattern, hidden at 0.
  const { count: pendingSocialPostCount } = usePendingSocialPostCount();
  // Phase 10E: nightly digest — the count comes from the digest
  // itself (no pending-count procedure exists); hidden at 0.
  const { digest: latestDigest } = useLatestDigest();
  const needsOwnerItems = needsOwnerCount(latestDigest);
  const { data: invoices } = trpc.invoices.list.useQuery();
  const { data: allRequests } = trpc.requests.list.useQuery();

  // Last-month revenue, derived client-side until dashboard.overview lands:
  // paid invoices whose effective paid date falls in last calendar month.
  const lastMonthRevenue = useMemo(() => {
    const from = startOfLastMonth();
    const to = endOfLastMonth();
    return (invoices ?? [])
      .filter((inv: any) => {
        if (inv.status !== "paid") return false;
        const paidAt = inv.paidAt ? new Date(inv.paidAt) : inv.createdAt ? new Date(inv.createdAt) : null;
        return paidAt !== null && paidAt >= from && paidAt <= to;
      })
      .reduce((sum: number, inv: any) => sum + toNumber(inv.total), 0);
  }, [invoices]);

  // Overview has no week figures — those always come from stats / the
  // requests list. Month figures prefer the overview (business timezone);
  // the fallback derives last-month revenue from paid invoices.
  const revenueThisMonth = overview ? toNumber(overview.revenueThisMonth) : toNumber(stats?.revenueThisMonth);
  const revenueLastMonth = overview ? toNumber(overview.revenueLastMonth) : lastMonthRevenue;
  const revenueThisWeek = toNumber(stats?.revenueThisWeek);
  const changePercent =
    overview?.revenueDeltaPercent !== undefined && overview?.revenueDeltaPercent !== null
      ? toNumber(overview.revenueDeltaPercent)
      : revenueLastMonth > 0
        ? ((revenueThisMonth - revenueLastMonth) / revenueLastMonth) * 100
        : revenueThisMonth > 0
          ? 100
          : 0;

  const jobsThisWeek = useMemo(() => {
    // Jobs scheduled this calendar week (Mon–Sun), not cancelled.
    const weekStart = startOfWeek();
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 7);
    return (allRequests ?? []).filter((job: any) => {
      if (job.status === "cancelled" || !job.scheduledDate) return false;
      const d = new Date(job.scheduledDate);
      return d >= weekStart && d < weekEnd;
    }).length;
  }, [allRequests]);

  const jobsToday = overview ? overview.todayJobs.length : toNumber(stats?.todayJobs);
  const unansweredCount = overview ? overview.unansweredCount : (unanswered?.length ?? toNumber(stats?.unansweredEstimates));
  const overdueCount = overview ? overview.overdueCount : (overdueInvoices?.length ?? toNumber(stats?.overdueInvoices));
  const overdueTotal = overview ? toNumber(overview.overdueBalance) : toNumber(stats?.overdueTotal);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refetchOverview(), refetchStats(), refetchJobs(), refetchOverdue()]);
    setRefreshing(false);
  }, [refetchOverview, refetchStats, refetchJobs, refetchOverdue]);

  const getClientName = (clientId: number) => {
    const client = clients?.find((c) => c.id === clientId);
    return client?.name || "Unknown Client";
  };

  // Today's schedule, soonest first. Overview rows already carry the
  // client name (withClient); the fallback maps from todayJobs + clients.list.
  const todaySchedule = useMemo(() => {
    if (overview?.todayJobs) {
      return [...overview.todayJobs]
        .map((job) => ({
          id: job.id,
          title: job.title,
          clientName: job.clientName ?? "Unknown Client",
          scheduledStartTime: job.scheduledStartTime ?? null,
          status: job.status,
        }))
        .sort((a, b) =>
          timeSortKey(a.scheduledStartTime).localeCompare(timeSortKey(b.scheduledStartTime)),
        );
    }
    return (todayJobs ?? [])
      .map((job: any) => ({
        id: job.id,
        title: job.title,
        clientName: getClientName(job.clientId),
        scheduledStartTime: job.scheduledStartTime ?? null,
        status: job.status,
      }))
      .sort((a, b) =>
        timeSortKey(a.scheduledStartTime).localeCompare(timeSortKey(b.scheduledStartTime)),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview, todayJobs, clients]);

  const formatTime = (time: string | null | undefined) => time ?? "Not scheduled";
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
              {businessSettings?.businessName
                ? `${businessSettings.businessName} · `
                : ""}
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

        {/* Period figures (Phase 6) — this month vs last month, this week, today. */}
        {isLoading ? (
          <View className="h-32 items-center justify-center">
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <>
            <View className="flex-row flex-wrap gap-3 mb-3">
              <StatCard
                title="Revenue this month"
                value={formatMoney(revenueThisMonth)}
                sub={`Last month ${formatMoney(revenueLastMonth)} · ${changePercent >= 0 ? "+" : ""}${changePercent.toFixed(1)}%`}
                icon="dollarsign.circle.fill"
                color={colors.primary}
              />
              <StatCard
                title="Revenue this week"
                value={formatMoney(revenueThisWeek)}
                sub={`Week of ${startOfWeek().toLocaleDateString("en-US", { month: "short", day: "numeric" })}`}
                icon="dollarsign.circle.fill"
                color={colors.primary}
              />
              <StatCard
                title="Jobs this week"
                value={jobsThisWeek}
                sub="Scheduled + in progress"
                icon="doc.text.fill"
                color={colors.primary}
              />
              <StatCard
                title="Jobs today"
                value={jobsToday}
                sub={new Date().toLocaleDateString("en-US", { weekday: "long" })}
                icon="clock.fill"
                color={colors.primary}
              />
            </View>
            <Text className="text-xs text-muted mb-6">
              {overview
                ? "Figures from dashboard.overview."
                : "Figures derived from live data — dashboard.overview is not on the server yet."}
            </Text>

            {/* Alert cards */}
            {(overdueCount > 0 || unansweredCount > 0) && (
              <View className="mb-6">
                <Text className="text-lg font-semibold text-foreground mb-3">Needs Attention</Text>
                <View className="flex-row flex-wrap gap-3">
                  {overdueCount > 0 && (
                    <AlertCard
                      title="Overdue invoices"
                      detail={`${overdueCount} overdue · ${formatMoney(overdueTotal)} outstanding`}
                      color={colors.error}
                      onPress={() => router.push("/invoices" as any)}
                    />
                  )}
                  {unansweredCount > 0 && (
                    <AlertCard
                      title="Unanswered quotes"
                      detail={`${unansweredCount} quote${unansweredCount === 1 ? "" : "s"} sent with no reply yet`}
                      color={colors.warning}
                      onPress={() => router.push("/estimates" as any)}
                    />
                  )}
                </View>
              </View>
            )}
          </>
        )}

        {/* Bids due soon (Phase 10A) — opportunities with a bid deadline
            within 14 days, soonest first, tap → bid board. */}
        {bidsDueSoon.length > 0 && (
          <View className="mb-6">
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-lg font-semibold text-foreground">Bids Due Soon</Text>
              <Pressable
                onPress={() => router.push("/bid-board" as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              >
                <Text className="text-sm text-primary font-medium">View All</Text>
              </Pressable>
            </View>
            {bidsDueSoon.slice(0, 5).map((opp) => (
              <Pressable
                key={opp.id}
                onPress={() => router.push(`/bid-board/${opp.id}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="bg-surface rounded-xl p-4 border border-border mb-3"
              >
                <View className="flex-row items-start justify-between">
                  <View className="flex-1 mr-3">
                    <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                      {opp.title}
                    </Text>
                    <Text className="text-sm text-muted mt-1">
                      {opp.agency} · {opp.location}
                      {opp.state ? `, ${opp.state}` : ""}
                    </Text>
                  </View>
                  <Text className="text-sm font-medium" style={{ color: colors.warning }}>
                    {dueRelativeLabel(opp.bidDueAt)}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}

        {/* Phase 10C — approvals waiting. Shown only when N > 0 (hidden
            at 0, by design); tap → the follow-up approval queue. The
            revenue figures above are untouched. */}
        {pendingFollowUpCount > 0 && (
          <Pressable
            onPress={() => router.push("/follow-up" as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-warning/10 rounded-xl p-4 border border-warning/40 mb-6"
          >
            <View className="flex-row items-center justify-between">
              <Text className="text-base font-semibold text-foreground">
                Approvals waiting: {pendingFollowUpCount}
              </Text>
              <Text className="text-sm text-primary font-medium">Review →</Text>
            </View>
            <Text className="text-sm text-muted mt-1">
              Follow-up messages waiting for owner approval — nothing goes out until you approve it.
            </Text>
          </Pressable>
        )}

        {/* Phase 10D — scheduled social posts. Shown only when N > 0
            (hidden at 0, by design); tap → the social posts list. */}
        {pendingSocialPostCount > 0 && (
          <Pressable
            onPress={() => router.push("/social-posts" as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-warning/10 rounded-xl p-4 border border-warning/40 mb-6"
          >
            <View className="flex-row items-center justify-between">
              <Text className="text-base font-semibold text-foreground">
                Social posts scheduled: {pendingSocialPostCount}
              </Text>
              <Text className="text-sm text-primary font-medium">Review →</Text>
            </View>
            <Text className="text-sm text-muted mt-1">
              Social posts scheduled and waiting for owner approval — nothing is posted until you approve it.
            </Text>
          </Pressable>
        )}

        {/* Phase 10E — nightly digest: items needing the owner.
            Shown only when N > 0 (hidden at 0, by design); tap → the
            nightly summary. The count comes from the digest itself. */}
        {needsOwnerItems > 0 && (
          <Pressable
            onPress={() => router.push("/nightly-summary" as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-warning/10 rounded-xl p-4 border border-warning/40 mb-6"
          >
            <View className="flex-row items-center justify-between">
              <Text className="text-base font-semibold text-foreground">
                Nightly summary: {needsOwnerCardLabel(needsOwnerItems)}
              </Text>
              <Text className="text-sm text-primary font-medium">Review →</Text>
            </View>
            <Text className="text-sm text-muted mt-1">
              Approvals, deadlines, urgent flags, unanswered estimates and overdue invoices from
              the latest nightly summary.
            </Text>
          </Pressable>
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

        {/* Today's Jobs — soonest first */}
        <View className="flex-row items-center justify-between mb-3">
          <Text className="text-lg font-semibold text-foreground">Today&apos;s Schedule</Text>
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
        ) : todaySchedule.length > 0 ? (
          todaySchedule.slice(0, 5).map((job) => (
            <JobItem
              key={job.id}
              title={job.title}
              client={job.clientName ?? "Unknown Client"}
              time={formatTime(job.scheduledStartTime)}
              status={job.status as JobItemProps["status"]}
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
