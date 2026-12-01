/**
 * Receptionist — call detail (Phase 10C) — route `/receptionist/[id]`.
 *
 * Caller info (remembered profile / matched client / matched lead via
 * `receptionist.identify`), classification + urgent flag, handled-by,
 * duration, and the captured record: summary, structured detail rows
 * (`receptionist.calls.details`, field/value, oldest first), spoken
 * words and staff notes — shown verbatim, only when the backend has
 * them. Nothing here is a fabricated transcript: an empty transcript
 * means no words were captured for the call. The linked client
 * communications note lives on the client record (Phase 5) — see the
 * client link.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  callClassificationLabel,
  formatCallDate,
  formatCallDuration,
  handledByLabel,
  isUncompletedCall,
  splitSummaryLines,
  useCallDetails,
  useIdentifyCaller,
  usePhoneCallDetail,
} from "@/lib/phase10c";

function Label({ children }: { children: string }) {
  return <Text className="text-sm text-muted">{children}</Text>;
}

function Value({ children }: { children: React.ReactNode }) {
  return <Text className="text-base text-foreground mt-1">{children}</Text>;
}

export default function CallDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useColors();

  const callId = parseInt(id || "0", 10);
  const validCallId = Number.isNaN(callId) ? null : callId;
  const { call, isLoading, notFound } = usePhoneCallDetail(validCallId);
  const { details } = useCallDetails(validCallId);
  const { identified } = useIdentifyCaller(call ? call.callerNumber : null);

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!call || notFound) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Call not found.</Text>
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4 bg-primary px-6 py-3 rounded-full"
          >
            <Text className="text-white font-semibold">Go Back</Text>
          </Pressable>
        </View>
      </ScreenContainer>
    );
  }

  const summaryLines = splitSummaryLines(call.summary);
  const profile = identified?.profile ?? null;
  const client = identified?.client ?? null;
  const lead = identified?.lead ?? null;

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
        <Text className="text-lg font-semibold text-foreground">Call</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-start justify-between mb-1">
          <Text className="text-xl font-bold text-foreground flex-1 mr-3">
            {call.callerName ?? profile?.displayName ?? "Unknown caller"}
          </Text>
          <View className="px-3 py-1 rounded-full bg-primary/10">
            <Text className="text-xs font-medium text-primary">{callClassificationLabel(call.classification)}</Text>
          </View>
        </View>
        {call.urgent ? (
          <Text className="text-base font-semibold mb-1" style={{ color: colors.error }}>
            URGENT — flagged for immediate attention
          </Text>
        ) : null}
        <Text className="text-sm text-muted mb-4">
          {call.callerNumber} · {formatCallDate(call.startedAt)}
        </Text>

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Label>Handled by</Label>
          <Value>
            {handledByLabel(call.handledBy)} · {formatCallDuration(call.durationSeconds)}
          </Value>
          <Text className="text-sm text-muted mt-3">Status</Text>
          <Text className="text-base text-foreground mt-1">
            {call.completedAt ? `Completed ${formatCallDate(call.completedAt)}` : "Open — not yet completed"}
          </Text>
          {call.direction ? (
            <>
              <Text className="text-sm text-muted mt-3">Direction</Text>
              <Text className="text-base text-foreground mt-1 capitalize">{call.direction}</Text>
            </>
          ) : null}
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Caller</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          {profile ? (
            <>
              <Label>Remembered as</Label>
              <Value>
                {profile.displayName} · {profile.callCount} call{profile.callCount === 1 ? "" : "s"}
                {profile.lastCalledAt ? ` · last ${formatCallDate(profile.lastCalledAt)}` : ""}
              </Value>
            </>
          ) : (
            <Text className="text-sm text-muted">No remembered profile for this number yet.</Text>
          )}
          {client ? (
            <Pressable
              onPress={() => router.push(`/clients/${client.id}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-3"
            >
              <Text className="text-base font-medium text-primary">Client: {client.name} →</Text>
              <Text className="text-sm text-muted mt-1">
                The call is logged on this client&apos;s record (Communications).
              </Text>
            </Pressable>
          ) : null}
          {lead ? (
            <Pressable
              onPress={() => router.push(`/leads/${lead.id}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-3"
            >
              <Text className="text-base font-medium text-primary">Lead: {lead.name} →</Text>
            </Pressable>
          ) : null}
          {!client && !lead ? (
            <Text className="text-sm text-muted mt-3">Not matched to a client or a lead.</Text>
          ) : null}
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Captured details</Text>
        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          {summaryLines.length > 0 ? (
            summaryLines.map((line, index) => (
              <Text key={`${index}-${line}`} className="text-base text-foreground py-1">
                {line}
              </Text>
            ))
          ) : (
            <Text className="text-sm text-muted">No details captured for this call yet.</Text>
          )}
          {details.length > 0 ? (
            <>
              <Text className="text-sm text-muted mt-3 mb-1">Structured details</Text>
              {details.map((row) => (
                <View key={row.id} className="flex-row py-1">
                  <Text className="text-base font-medium text-foreground w-1/3 mr-2">{row.fieldKey}</Text>
                  <Text className="text-base text-foreground flex-1">{row.fieldValue}</Text>
                </View>
              ))}
            </>
          ) : null}
        </View>

        {call.transcript ? (
          <>
            <Text className="text-base font-semibold text-foreground mb-2">Spoken words</Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-base text-foreground">{call.transcript}</Text>
              <Text className="text-xs text-muted mt-3">
                Captured from the caller&apos;s own words by the phone system — nothing here was written by
                staff or invented.
              </Text>
            </View>
          </>
        ) : (
          <Text className="text-sm text-muted mb-4">No spoken words were captured for this call.</Text>
        )}

        {call.notes ? (
          <>
            <Text className="text-base font-semibold text-foreground mb-2">Staff notes</Text>
            <View className="bg-surface rounded-xl p-4 border border-border mb-4">
              <Text className="text-base text-foreground">{call.notes}</Text>
            </View>
          </>
        ) : null}

        {isUncompletedCall(call) ? (
          <Pressable
            onPress={() => router.push(`/receptionist/log-call?callId=${call.id}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary py-4 rounded-xl items-center mb-4"
          >
            <Text className="text-white font-semibold">Complete this call</Text>
          </Pressable>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
