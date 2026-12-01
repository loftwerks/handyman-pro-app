/**
 * Receptionist — log a call (Phase 10C) — route `/receptionist/log-call`.
 *
 * Two modes, one form:
 * - CREATE (default, no `callId` param): staff log a call they handled
 *   by entering the phone number, caller name, classification,
 *   handled-by, duration, summary/notes and captured detail rows.
 *   Submits to `receptionist.createCall`, which creates the call row
 *   (identifying the caller and creating a callerProfile for a new
 *   number). createCall takes no duration — a duration entered here
 *   is recorded by completing the just-created call with only
 *   {durationSeconds} (the existing completeCall flow); without a
 *   duration the call stays open and is completed from its detail
 *   screen. Then navigates to the created call's detail screen.
 * - COMPLETE (`?callId=` — reached from an open call's detail
 *   screen): the existing completeCall flow, unchanged — pick the
 *   open call (preselected from the param) and complete it with a
 *   classification, duration, summary/notes and detail rows. The
 *   backend folds the detail rows into the summary and logs the call
 *   on the matched client record.
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  CALL_CLASSIFICATIONS,
  CALL_HANDLED_BY,
  callClassificationLabel,
  formatCallDate,
  handledByLabel,
  isUncompletedCall,
  useCompleteCall,
  useCreateCall,
  usePhoneCalls,
  validateLogCallForm,
  type CallClassification,
  type CallDetailRowInput,
  type CallHandledBy,
} from "@/lib/phase10c";

const DETAIL_SUGGESTIONS = ["service needed", "address", "preferred time", "callback number"];

export default function LogCallScreen() {
  const router = useRouter();
  const { callId: callIdParam } = useLocalSearchParams<{ callId?: string }>();
  const colors = useColors();
  const utils = trpc.useUtils();

  // Complete mode only when the call detail screen passed an open call.
  const completeModeCallId = useMemo(() => {
    if (!callIdParam) return null;
    const parsed = parseInt(callIdParam, 10);
    return Number.isNaN(parsed) ? null : parsed;
  }, [callIdParam]);

  const { calls, isLoading } = usePhoneCalls();
  const openCalls = useMemo(() => calls.filter(isUncompletedCall), [calls]);

  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);
  // Create mode: staff-entered caller fields (editable — creation is possible).
  const [phoneNumber, setPhoneNumber] = useState("");
  const [callerName, setCallerName] = useState("");
  const [classification, setClassification] = useState<CallClassification | null>("unknown");
  const [handledBy, setHandledBy] = useState<CallHandledBy>("staff");
  const [durationMinutes, setDurationMinutes] = useState("");
  const [summary, setSummary] = useState("");
  const [notes, setNotes] = useState("");
  const [details, setDetails] = useState<CallDetailRowInput[]>([
    { fieldKey: "service needed", fieldValue: "" },
    { fieldKey: "address", fieldValue: "" },
    { fieldKey: "preferred time", fieldValue: "" },
    { fieldKey: "callback number", fieldValue: "" },
  ]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (completeModeCallId !== null) setSelectedCallId(completeModeCallId);
  }, [completeModeCallId]);

  useEffect(() => {
    if (completeModeCallId !== null && selectedCallId === null && openCalls.length > 0) {
      setSelectedCallId(openCalls[0].id);
    }
  }, [openCalls, selectedCallId, completeModeCallId]);

  const selectedCall = completeModeCallId !== null ? (openCalls.find((c) => c.id === selectedCallId) ?? null) : null;

  useEffect(() => {
    if (selectedCall) setClassification(selectedCall.classification);
  }, [selectedCall]);

  const createMutation = useCreateCall();
  const completeMutation = useCompleteCall();
  const busy = createMutation.isPending || completeMutation.isPending;

  const updateDetail = (index: number, patch: Partial<CallDetailRowInput>) => {
    setDetails((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const cleanDetails = () =>
    details
      .map((row) => ({ fieldKey: row.fieldKey.trim(), fieldValue: row.fieldValue.trim() }))
      .filter((row) => row.fieldKey !== "" && row.fieldValue !== "");

  const durationSeconds = (): number | null => {
    const trimmed = durationMinutes.trim();
    return trimmed === "" ? null : parseInt(trimmed, 10);
  };

  const goToCall = (callId: number) => {
    void utils.receptionist.calls.list.invalidate();
    void utils.receptionist.calls.get.invalidate({ id: callId });
    router.push(`/receptionist/${callId}` as never);
  };

  const handleCreate = () => {
    const errors = validateLogCallForm({ phoneNumber, classification, durationMinutes, details });
    if (errors.length > 0) {
      setError(errors.join("\n"));
      return;
    }
    const seconds = durationSeconds();
    createMutation.mutate(
      {
        phoneNumber: phoneNumber.trim(),
        callerName: callerName.trim() === "" ? undefined : callerName.trim(),
        classification: classification ?? undefined,
        handledBy,
        summary: summary.trim() === "" ? undefined : summary.trim(),
        notes: notes.trim() === "" ? undefined : notes.trim(),
        details: cleanDetails(),
      },
      {
        onSuccess: (created) => {
          setError(null);
          if (!created) {
            setError("The call could not be created.");
            return;
          }
          if (seconds === null) {
            Alert.alert("Call logged", "The call is on the log. Complete it from the call detail screen when it is finished.");
            goToCall(created.id);
            return;
          }
          // createCall takes no duration: record it by completing the
          // just-created call with only the duration (existing flow).
          completeMutation.mutate(
            { callId: created.id, outcome: { durationSeconds: seconds } },
            {
              onSuccess: () => {
                Alert.alert("Call logged", "The call is completed and logged on the matched client record.");
                goToCall(created.id);
              },
              onError: () => {
                Alert.alert(
                  "Call created",
                  "The call was created, but the duration could not be recorded — complete it from the call detail screen.",
                );
                goToCall(created.id);
              },
            },
          );
        },
        onError: (err) => setError(err.message || "Could not create the call."),
      },
    );
  };

  const handleComplete = () => {
    if (!selectedCall) {
      setError("Pick a call from the log first.");
      return;
    }
    const errors = validateLogCallForm({
      phoneNumber: selectedCall.callerNumber,
      classification,
      durationMinutes,
      details,
    });
    if (errors.length > 0) {
      setError(errors.join("\n"));
      return;
    }
    const seconds = durationSeconds();
    completeMutation.mutate(
      {
        callId: selectedCall.id,
        outcome: {
          classification: classification ?? undefined,
          handledBy,
          durationSeconds: seconds === null ? undefined : seconds,
          summary: summary.trim() === "" ? null : summary.trim(),
          notes: notes.trim() === "" ? null : notes.trim(),
          details: cleanDetails(),
        },
      },
      {
        onSuccess: () => {
          setError(null);
          Alert.alert("Call logged", "The call is completed and logged on the matched client record.");
          goToCall(selectedCall.id);
        },
        onError: (err) => setError(err.message || "Could not complete the call."),
      },
    );
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  const completeMode = completeModeCallId !== null;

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
        <Text className="text-lg font-semibold text-foreground">Log a call</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {completeMode ? (
          <Text className="text-sm text-muted mb-4">
            Pick the open call, then record what was said.
          </Text>
        ) : (
          <Text className="text-sm text-muted mb-4">
            Log a call you handled — enter the caller&apos;s number and what was said. The call is created
            on the log; if you enter a duration it is recorded as completed, otherwise it stays open until
            you complete it from the call detail screen.
          </Text>
        )}

        {completeMode && openCalls.length === 0 ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base text-foreground">
              No open calls right now. Every call on the log is already completed.
            </Text>
          </View>
        ) : null}

        {completeMode ? (
          <>
            <Text className="text-sm font-medium text-foreground mb-2">Open call</Text>
            <View className="mb-4">
              {openCalls.map((call) => {
                const selected = call.id === selectedCallId;
                return (
                  <Pressable
                    key={call.id}
                    onPress={() => setSelectedCallId(call.id)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`rounded-xl p-4 border mb-2 ${
                      selected ? "bg-primary/10 border-primary" : "bg-surface border-border"
                    }`}
                  >
                    <Text className="text-base font-semibold text-foreground">
                      {call.callerName ?? "Unknown caller"} · {call.callerNumber}
                    </Text>
                    <Text className="text-sm text-muted mt-1">
                      {formatCallDate(call.startedAt)} · {callClassificationLabel(call.classification)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {selectedCall ? (
              <>
                <Text className="text-sm font-medium text-foreground mb-2">Caller</Text>
                <View className="bg-surface rounded-xl p-4 border border-border mb-4">
                  <Text className="text-base text-foreground">
                    {selectedCall.callerName ?? "Unknown caller"}
                  </Text>
                  <Text className="text-sm text-muted mt-1">{selectedCall.callerNumber}</Text>
                  <Text className="text-xs text-muted mt-2">
                    Name and number come from the call record and cannot be changed here.
                  </Text>
                </View>
              </>
            ) : null}
          </>
        ) : (
          <>
            <Text className="text-sm font-medium text-foreground mb-2">Phone number</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-4"
              value={phoneNumber}
              onChangeText={setPhoneNumber}
              placeholder="e.g. 3135550142"
              placeholderTextColor={colors.muted}
              keyboardType="phone-pad"
            />

            <Text className="text-sm font-medium text-foreground mb-2">Caller name (optional)</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-4"
              value={callerName}
              onChangeText={setCallerName}
              placeholder="e.g. Marcus Johnson"
              placeholderTextColor={colors.muted}
            />
          </>
        )}

        {(completeMode && selectedCall) || !completeMode ? (
          <>
            <Text className="text-sm font-medium text-foreground mb-2">Classification</Text>
            <View className="flex-row flex-wrap mb-4">
              {CALL_CLASSIFICATIONS.map((value) => {
                const selected = classification === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => setClassification(value)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                      selected ? "bg-primary border-primary" : "bg-surface border-border"
                    }`}
                  >
                    <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                      {callClassificationLabel(value)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text className="text-sm font-medium text-foreground mb-2">Handled by</Text>
            <View className="flex-row flex-wrap mb-4">
              {CALL_HANDLED_BY.map((value) => {
                const selected = handledBy === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => setHandledBy(value)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                      selected ? "bg-primary border-primary" : "bg-surface border-border"
                    }`}
                  >
                    <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                      {handledByLabel(value)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text className="text-sm font-medium text-foreground mb-2">Duration (minutes)</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-4"
              value={durationMinutes}
              onChangeText={setDurationMinutes}
              placeholder="e.g. 5"
              placeholderTextColor={colors.muted}
              keyboardType="number-pad"
            />

            <Text className="text-sm font-medium text-foreground mb-2">Captured details</Text>
            {details.map((row, index) => (
              <View key={index} className="mb-3">
                <View className="flex-row gap-2">
                  <TextInput
                    className="flex-1 bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                    value={row.fieldKey}
                    onChangeText={(value) => updateDetail(index, { fieldKey: value })}
                    placeholder="Field"
                    placeholderTextColor={colors.muted}
                  />
                  <TextInput
                    className="flex-1 bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
                    value={row.fieldValue}
                    onChangeText={(value) => updateDetail(index, { fieldValue: value })}
                    placeholder="Value"
                    placeholderTextColor={colors.muted}
                  />
                  <Pressable
                    onPress={() => setDetails((rows) => rows.filter((_, i) => i !== index))}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className="w-12 items-center justify-center bg-surface border border-border rounded-xl"
                  >
                    <Text className="text-lg text-error">×</Text>
                  </Pressable>
                </View>
              </View>
            ))}
            <Pressable
              onPress={() => {
                const unused = DETAIL_SUGGESTIONS.find(
                  (s) => !details.some((row) => row.fieldKey.trim().toLowerCase() === s),
                );
                setDetails((rows) => [...rows, { fieldKey: unused ?? "", fieldValue: "" }]);
              }}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-surface border border-border rounded-xl py-3 items-center mb-4"
            >
              <Text className="text-foreground font-semibold">+ Add a detail row</Text>
            </Pressable>

            <Text className="text-sm font-medium text-foreground mb-2">Summary / notes</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3 min-h-[80px]"
              value={summary}
              onChangeText={setSummary}
              placeholder="What the caller needed, in your own words"
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-4 min-h-[60px]"
              value={notes}
              onChangeText={setNotes}
              placeholder="Staff notes (optional)"
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />

            {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}

            <Pressable
              onPress={completeMode ? handleComplete : handleCreate}
              disabled={busy}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-4 rounded-xl items-center mb-4"
            >
              {busy ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">
                  {completeMode ? "Complete call" : "Log call"}
                </Text>
              )}
            </Pressable>
          </>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
