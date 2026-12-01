/**
 * Receptionist — call log (Phase 10C) — route `/receptionist`.
 *
 * Phone calls for the business, newest first (the server sorts by
 * startedAt desc), with classification filter chips and an "Urgent
 * only" toggle. Urgent calls are highlighted; each row shows the
 * caller name/number, classification badge, handled-by and duration.
 * Tap a row to open the call detail.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route;
 * no public exemption). The receptionist is rules-based — nothing
 * here labels it AI. Transcripts/summaries come only from the
 * backend (real webhook payloads or staff notes).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  CALL_CLASSIFICATIONS,
  callClassificationLabel,
  filterCalls,
  formatCallDate,
  formatCallDuration,
  handledByLabel,
  usePhoneCalls,
  type CallClassification,
  type PhoneCall,
} from "@/lib/phase10c";

type Filter = CallClassification | "all";

function CallRow({ call }: { call: PhoneCall }) {
  const router = useRouter();
  const colors = useColors();

  return (
    <Pressable
      onPress={() => router.push(`/receptionist/${call.id}` as never)}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className={`rounded-xl p-4 border mb-3 ${
        call.urgent ? "bg-error/10 border-error/40" : "bg-surface border-border"
      }`}
    >
      <View className="flex-row items-start justify-between">
        <Text className="text-base font-semibold text-foreground flex-1 mr-2" numberOfLines={1}>
          {call.callerName ?? "Unknown caller"}
        </Text>
        <View className="px-3 py-1 rounded-full bg-primary/10">
          <Text className="text-xs font-medium text-primary">{callClassificationLabel(call.classification)}</Text>
        </View>
      </View>
      <Text className="text-sm text-muted mt-1">
        {call.callerNumber} · {formatCallDate(call.startedAt)}
      </Text>
      <View className="flex-row items-center justify-between mt-2">
        <Text className="text-sm text-muted">
          {handledByLabel(call.handledBy)} · {formatCallDuration(call.durationSeconds)}
          {call.completedAt ? "" : " · Open"}
        </Text>
        {call.urgent ? (
          <Text className="text-sm font-semibold" style={{ color: colors.error }}>
            URGENT
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export default function ReceptionistScreen() {
  const router = useRouter();
  const colors = useColors();
  const { role } = useMe();
  const [filter, setFilter] = useState<Filter>("all");
  const [urgentOnly, setUrgentOnly] = useState(false);

  const { calls, isLoading, isError, error } = usePhoneCalls();
  const visible = filterCalls(calls, { classification: filter, urgentOnly });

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
        <Text className="text-lg font-semibold text-foreground">Receptionist</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Calls answered by the phone receptionist (rules-based — it follows a script, it is not AI).
        </Text>

        <View className="flex-row gap-2 mb-4">
          <Pressable
            onPress={() => router.push("/receptionist/log-call" as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-1 bg-primary px-4 py-3 rounded-full items-center"
          >
            <Text className="text-white font-semibold">Log a call</Text>
          </Pressable>
          {isBusinessAdmin(role) ? (
            <Pressable
              onPress={() => router.push("/receptionist/settings" as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-1 bg-surface px-4 py-3 rounded-full items-center border border-border"
            >
              <Text className="text-foreground font-semibold">Settings</Text>
            </Pressable>
          ) : null}
        </View>

        <View className="flex-row flex-wrap mb-4">
          {(["all", ...CALL_CLASSIFICATIONS] as Filter[]).map((value) => {
            const selected = filter === value;
            return (
              <Pressable
                key={value}
                onPress={() => setFilter(value)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {value === "all" ? "All" : callClassificationLabel(value)}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => setUrgentOnly((v) => !v)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
              urgentOnly ? "bg-error border-error" : "bg-surface border-border"
            }`}
          >
            <Text className={`text-sm font-medium ${urgentOnly ? "text-white" : "text-foreground"}`}>
              Urgent only
            </Text>
          </Pressable>
        </View>

        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load the call log."}
          </Text>
        ) : visible.length === 0 ? (
          <Text className="text-base text-muted">
            {calls.length === 0
              ? "No phone calls yet. Calls appear here when someone rings the receptionist number."
              : "No calls match this filter."}
          </Text>
        ) : (
          visible.map((call) => <CallRow key={call.id} call={call} />)
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
