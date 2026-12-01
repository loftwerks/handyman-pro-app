/**
 * Nightly summary (Phase 10E) — route `/nightly-summary`.
 *
 * The owner's nightly digest, built from HandyPro's own records for
 * one date — two sections exactly as the backend builds them:
 * (a) WHAT CAME IN — counts + itemised lists with links (calls by
 * classification with urgent flagged, new leads by source, bid
 * opportunities new + due soon, outbound sent vs pending, social
 * posts drafted, review responses drafted, jobs completed,
 * estimates/invoices created, payments received);
 * (b) WHAT NEEDS THE OWNER — approvals pending with ids + the action
 * needed, deadlines in the next 7 days, urgent flags, unanswered
 * estimates, overdue invoices.
 *
 * A digest generated for TODAY is a partial-day snapshot — the
 * screen says so plainly ("generated from today's records so far").
 * Regenerate (admin) calls generate with force:true and replaces the
 * stored digest; the confirm dialog says so before it runs.
 * Generation is idempotent per date otherwise — loading the screen
 * never rewrites the stored digest.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route);
 * regenerate is admin-only. There is no pending-count procedure for
 * the digest, so the More menu carries no badge for this screen —
 * the dashboard card counts from the digest itself.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  digestDateLabel,
  digestPartialDayNote,
  formatShortDateTime,
  todayDateKey,
  useGenerateDigest,
  useLatestDigest,
  validateDigestDate,
  type DigestItem,
} from "@/lib/phase10e";

function DigestItems({ items }: { items: DigestItem[] }) {
  const router = useRouter();
  if (items.length === 0) {
    return <Text className="text-sm text-muted">Nothing here.</Text>;
  }
  return (
    <View>
      {items.map((item) => (
        <Pressable
          key={`${item.kind}-${item.id}`}
          onPress={() => router.push(item.link as never)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="py-2 border-b border-border"
        >
          <Text className="text-base font-medium text-foreground">{item.title}</Text>
          {item.detail ? (
            <Text className="text-sm text-muted mt-1" numberOfLines={2}>
              {item.detail}
            </Text>
          ) : null}
          {item.action ? (
            <Text className="text-sm font-medium text-primary mt-1">{item.action}</Text>
          ) : null}
          {item.dueAt ? (
            <Text className="text-xs text-muted mt-1">Due {formatShortDateTime(item.dueAt)}</Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

function CountLine({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-center justify-between py-1">
      <Text className="text-base text-foreground">{label}</Text>
      <Text className="text-base font-semibold text-foreground">{value}</Text>
    </View>
  );
}

export default function NightlySummaryScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const today = todayDateKey();
  const [date, setDate] = useState(today);
  const [dateInput, setDateInput] = useState(today);
  const [dateError, setDateError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const { digest, isLoading, refetch } = useLatestDigest(date);
  const generateMutation = useGenerateDigest();

  const partialDayNote = digest ? digestPartialDayNote(digest.date, today) : null;

  const handleLoadDate = () => {
    const errors = validateDigestDate(dateInput);
    if (errors.length > 0) {
      setDateError(errors.join(" "));
      return;
    }
    setDateError(null);
    setDate(dateInput.trim());
  };

  const handleRegenerate = () => {
    Alert.alert(
      "Regenerate this summary?",
      `This regenerates the summary for ${digestDateLabel(date)} from the current records and REPLACES the stored one. The old summary is gone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Regenerate",
          onPress: () =>
            generateMutation.mutate(
              { date, force: true },
              {
                onSuccess: (generated) => {
                  setError(null);
                  setResult(
                    generated.replaced
                      ? `Summary for ${digestDateLabel(date)} regenerated and replaced.`
                      : `Summary for ${digestDateLabel(date)} generated.`,
                  );
                  void utils.nightlyDigest.latest.invalidate();
                  void refetch();
                },
                onError: (err) => setError(err.message || "Could not regenerate the summary."),
              },
            ),
        },
      ],
    );
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Nightly summary</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Built from HandyPro&apos;s own records for one day — what came in, and what needs the
          owner. Nothing here is sampled or invented.
        </Text>

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-sm text-muted">Date (YYYY-MM-DD)</Text>
          <View className="flex-row gap-2 mt-1">
            <TextInput
              className="flex-1 bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
              value={dateInput}
              onChangeText={setDateInput}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.muted}
            />
            <Pressable
              onPress={handleLoadDate}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary/10 px-4 py-3 rounded-xl items-center justify-center"
            >
              <Text className="text-sm font-semibold text-primary">Load</Text>
            </Pressable>
          </View>
          {dateError ? <Text className="text-sm text-error mt-2">{dateError}</Text> : null}
        </View>

        {!digest ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground">
              No nightly summary for {digestDateLabel(date)} yet.
            </Text>
            <Text className="text-sm text-muted mt-1">
              The scheduler generates one each day, or an owner can regenerate it below. A summary
              for today only covers the records so far — regenerate tonight for the full day.
            </Text>
          </View>
        ) : (
          <>
            <Text className="text-xl font-bold text-foreground">{digestDateLabel(digest.date)}</Text>
            <Text className="text-sm text-muted mt-1 mb-4">
              Generated {formatShortDateTime(digest.generatedAt)}
            </Text>
            {partialDayNote ? (
              <View className="bg-warning/10 rounded-xl p-4 border border-warning/40 mb-4">
                <Text className="text-sm text-foreground">{partialDayNote}</Text>
              </View>
            ) : null}

            <Text className="text-lg font-semibold text-foreground mb-2">What came in</Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <CountLine
                label="Phone calls"
                value={`${digest.cameIn.phoneCalls.count} (${digest.cameIn.phoneCalls.urgent} urgent)`}
              />
              {Object.entries(digest.cameIn.phoneCalls.byClassification).map(([key, value]) => (
                <Text key={key} className="text-sm text-muted ml-2">
                  · {key}: {value}
                </Text>
              ))}
              <DigestItems items={digest.cameIn.phoneCalls.items} />
              <View className="mt-3">
                <CountLine label="New leads" value={`${digest.cameIn.leads.count}`} />
                {Object.entries(digest.cameIn.leads.bySource).map(([key, value]) => (
                  <Text key={key} className="text-sm text-muted ml-2">
                    · {key}: {value}
                  </Text>
                ))}
                <DigestItems items={digest.cameIn.leads.items} />
              </View>
              <View className="mt-3">
                <CountLine
                  label="Bid opportunities"
                  value={`${digest.cameIn.bidOpportunities.newCount} new`}
                />
                <DigestItems items={digest.cameIn.bidOpportunities.newItems} />
                {digest.cameIn.bidOpportunities.dueSoon.length > 0 ? (
                  <>
                    <Text className="text-sm font-semibold text-muted mt-2">Due soon</Text>
                    <DigestItems items={digest.cameIn.bidOpportunities.dueSoon} />
                  </>
                ) : null}
              </View>
              <View className="mt-3">
                <CountLine
                  label="Outbound messages"
                  value={`${digest.cameIn.outboundMessages.sent} sent · ${digest.cameIn.outboundMessages.pendingApproval} pending approval`}
                />
                <DigestItems items={digest.cameIn.outboundMessages.items} />
              </View>
              <View className="mt-3">
                <CountLine
                  label="Social posts drafted"
                  value={`${digest.cameIn.socialPostsDrafted.length}`}
                />
                <DigestItems items={digest.cameIn.socialPostsDrafted} />
              </View>
              <View className="mt-3">
                <CountLine
                  label="Review responses drafted"
                  value={`${digest.cameIn.reviewResponsesDrafted.length}`}
                />
                <DigestItems items={digest.cameIn.reviewResponsesDrafted} />
              </View>
              <View className="mt-3">
                <CountLine
                  label="Jobs completed"
                  value={`${digest.cameIn.jobsCompleted.length}`}
                />
                <DigestItems items={digest.cameIn.jobsCompleted} />
              </View>
              <View className="mt-3">
                <CountLine
                  label="Estimates created"
                  value={`${digest.cameIn.estimatesCreated.length}`}
                />
                <DigestItems items={digest.cameIn.estimatesCreated} />
              </View>
              <View className="mt-3">
                <CountLine
                  label="Invoices created"
                  value={`${digest.cameIn.invoicesCreated.length}`}
                />
                <DigestItems items={digest.cameIn.invoicesCreated} />
              </View>
              <View className="mt-3">
                <CountLine
                  label="Payments received"
                  value={`${digest.cameIn.paymentsReceived.count} · ${digest.cameIn.paymentsReceived.total}`}
                />
                <DigestItems items={digest.cameIn.paymentsReceived.items} />
              </View>
            </View>

            <Text className="text-lg font-semibold text-foreground mb-2">What needs the owner</Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <CountLine
                label="Approvals pending"
                value={`${digest.needsOwner.approvals.totalCount}`}
              />
              <DigestItems items={digest.needsOwner.approvals.followUp} />
              <DigestItems items={digest.needsOwner.approvals.socialPosts} />
              <DigestItems items={digest.needsOwner.approvals.reviewResponses} />
              <DigestItems items={digest.needsOwner.approvals.jobDocuments} />
              <View className="mt-3">
                <CountLine
                  label="Deadlines (next 7 days)"
                  value={`${digest.needsOwner.deadlines.length}`}
                />
                <DigestItems items={digest.needsOwner.deadlines} />
              </View>
              <View className="mt-3">
                <CountLine label="Urgent" value={`${digest.needsOwner.urgent.length}`} />
                <DigestItems items={digest.needsOwner.urgent} />
              </View>
              <View className="mt-3">
                <CountLine
                  label="Unanswered estimates"
                  value={`${digest.needsOwner.unansweredEstimates.length}`}
                />
                <DigestItems items={digest.needsOwner.unansweredEstimates} />
              </View>
              <View className="mt-3">
                <CountLine
                  label="Overdue invoices"
                  value={`${digest.needsOwner.overdueInvoices.length}`}
                />
                <DigestItems items={digest.needsOwner.overdueInvoices} />
              </View>
            </View>
          </>
        )}

        {result ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">{result}</Text>
          </View>
        ) : null}
        {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}

        {!isAdmin ? (
          <Text className="text-sm text-muted mb-4">
            Only an owner or admin can regenerate the nightly summary.
          </Text>
        ) : null}
        <Pressable
          onPress={handleRegenerate}
          disabled={!isAdmin || generateMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed || !isAdmin ? 0.5 : 0.7 }]}
          className="bg-primary py-4 rounded-xl items-center mb-4"
        >
          {generateMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">Regenerate summary for this date</Text>
          )}
        </Pressable>
        <Text className="text-sm text-muted mb-4">
          Regenerating replaces the stored summary for this date with a fresh one from the current
          records. Loading the screen never rewrites it.
        </Text>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
