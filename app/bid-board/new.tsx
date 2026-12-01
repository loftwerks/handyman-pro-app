/**
 * Manual opportunity entry (Phase 10A) — route `/bid-board/new`.
 *
 * Submits to `bidBoard.createOpportunity`; screening runs server-side
 * on create, and the screen navigates to the created opportunity and
 * shows the resulting verdict (screened in / out + reasons).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Switch } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  oppStatusLabel,
  parseWholeDollars,
  screeningReasons,
  useBidSources,
  useCreateOpportunity,
  validateOpportunityForm,
  type BidOpportunity,
} from "@/lib/phase10a";

function Label({ children }: { children: string }) {
  return <Text className="text-sm font-medium text-foreground mb-1">{children}</Text>;
}

function FieldInput(props: {
  value: string;
  onChangeText: (t: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "numeric" | "url";
  multiline?: boolean;
  autoCapitalize?: "none" | "sentences" | "characters";
}) {
  return (
    <TextInput
      className="bg-surface border border-border rounded-xl px-3 py-3 text-base text-foreground mb-3"
      value={props.value}
      onChangeText={props.onChangeText}
      placeholder={props.placeholder}
      placeholderTextColor="#888"
      keyboardType={props.keyboardType ?? "default"}
      multiline={props.multiline}
      autoCapitalize={props.autoCapitalize ?? "sentences"}
    />
  );
}

function defaultDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 14);
  return d.toISOString().slice(0, 10);
}

export default function NewOpportunityScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();

  const [title, setTitle] = useState("");
  const [agency, setAgency] = useState("");
  const [location, setLocation] = useState("");
  const [state, setState] = useState("");
  const [primeOrSub, setPrimeOrSub] = useState<"prime" | "sub">("prime");
  const [gcName, setGcName] = useState("");
  const [dueDate, setDueDate] = useState(defaultDate());
  const [dueTime, setDueTime] = useState("14:00");
  const [estimatedValue, setEstimatedValue] = useState("");
  const [bondingRequired, setBondingRequired] = useState(false);
  const [licenseRequired, setLicenseRequired] = useState("");
  const [naicsCode, setNaicsCode] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [sourceId, setSourceId] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [created, setCreated] = useState<BidOpportunity | null>(null);

  const { sources } = useBidSources();
  const createMutation = useCreateOpportunity();

  const submit = () => {
    const bidDueAtText = `${dueDate.trim()}T${dueTime.trim() || "12:00"}`;
    const formErrors = validateOpportunityForm({
      title,
      agency,
      location,
      state,
      primeOrSub,
      gcName,
      bidDueAtText,
      estimatedValueText: estimatedValue,
      licenseRequired,
      naicsCode,
      url,
      description,
    });
    setErrors(formErrors);
    if (formErrors.length > 0) return;

    const parsedValue = parseWholeDollars(estimatedValue);
    createMutation.mutate(
      {
        sourceId,
        title: title.trim(),
        agency: agency.trim(),
        location: location.trim(),
        state: state.trim().toUpperCase(),
        serviceArea: state.trim() ? [state.trim().toUpperCase()] : undefined,
        description: description.trim() || null,
        naicsCode: naicsCode.trim() || null,
        primeOrSub,
        gcName: primeOrSub === "sub" ? gcName.trim() : null,
        bidDueAt: new Date(bidDueAtText),
        estimatedValue: parsedValue,
        bondingRequired,
        licenseRequired: licenseRequired.trim() || null,
        url: url.trim() || null,
      },
      {
        onSuccess: (opp) => {
          setCreated(opp);
          void utils.bidBoard.list.invalidate();
          void utils.bidBoard.deadlines.invalidate();
        },
        onError: (err) => setErrors([err.message || "Could not create the opportunity."]),
      },
    );
  };

  if (created) {
    const reasons = screeningReasons(created.screeningNotes);
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 px-4 pt-8 items-center">
          <Text className="text-xl font-bold text-foreground text-center">Opportunity created</Text>
          <Text className="text-base text-muted mt-2 text-center">{created.title}</Text>
          <View className="bg-surface rounded-xl p-4 border border-border mt-6 w-full">
            <Text className="text-base font-semibold text-foreground">
              Screening verdict: {oppStatusLabel(created.status)}
            </Text>
            {created.status === "screened_in" ? (
              <Text className="text-sm text-muted mt-2">
                Passed all checks against the bid profile.
              </Text>
            ) : null}
            {reasons.length > 0 ? (
              reasons.map((reason) => (
                <Text key={reason} className="text-sm text-foreground mt-2">
                  • {reason}
                </Text>
              ))
            ) : null}
          </View>
          <Pressable
            onPress={() => router.replace(`/bid-board/${created.id}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary px-6 py-3 rounded-full mt-6"
          >
            <Text className="text-white font-semibold">View opportunity</Text>
          </Pressable>
          <Pressable
            onPress={() => router.replace("/bid-board" as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4"
          >
            <Text className="text-primary font-medium">Back to Bid Board</Text>
          </Pressable>
        </View>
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
        <Text className="text-lg font-semibold text-foreground">New Opportunity</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {errors.length > 0 ? (
          <View className="bg-error/10 rounded-xl p-4 border border-error/30 mb-4">
            {errors.map((e) => (
              <Text key={e} className="text-sm text-error mt-1">
                • {e}
              </Text>
            ))}
          </View>
        ) : null}

        <Label>Title *</Label>
        <FieldInput value={title} onChangeText={setTitle} placeholder="Roof Replacement, Main Library Branch" />

        <Label>Agency *</Label>
        <FieldInput value={agency} onChangeText={setAgency} placeholder="City of Detroit" />

        <Label>Location *</Label>
        <FieldInput value={location} onChangeText={setLocation} placeholder="Detroit" />

        <Label>State (2 letters) *</Label>
        <FieldInput value={state} onChangeText={setState} placeholder="MI" autoCapitalize="characters" />

        <Label>Prime or sub</Label>
        <View className="flex-row gap-2 mb-3">
          {(["prime", "sub"] as const).map((value) => {
            const selected = primeOrSub === value;
            return (
              <Pressable
                key={value}
                onPress={() => setPrimeOrSub(value)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`flex-1 px-4 py-3 rounded-full border items-center ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {value === "prime" ? "Prime" : "Subcontractor"}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {primeOrSub === "sub" ? (
          <>
            <Label>General contractor *</Label>
            <FieldInput value={gcName} onChangeText={setGcName} placeholder="Great Lakes Builders" />
          </>
        ) : null}

        <Label>Bid due date (YYYY-MM-DD) *</Label>
        <FieldInput value={dueDate} onChangeText={setDueDate} placeholder="2026-12-12" autoCapitalize="none" />
        <Label>Bid due time (HH:MM, 24h)</Label>
        <FieldInput value={dueTime} onChangeText={setDueTime} placeholder="14:00" autoCapitalize="none" />

        <Label>Estimated value (whole dollars)</Label>
        <FieldInput value={estimatedValue} onChangeText={setEstimatedValue} placeholder="120000" keyboardType="numeric" />

        <View className="flex-row items-center justify-between bg-surface rounded-xl p-4 border border-border mb-3">
          <Text className="text-base text-foreground">Bonding required</Text>
          <Switch
            value={bondingRequired}
            onValueChange={setBondingRequired}
            trackColor={{ false: colors.muted, true: colors.primary }}
          />
        </View>

        <Label>License required</Label>
        <FieldInput value={licenseRequired} onChangeText={setLicenseRequired} placeholder="Residential builder" />

        <Label>NAICS code</Label>
        <FieldInput value={naicsCode} onChangeText={setNaicsCode} placeholder="238160" autoCapitalize="none" />

        <Label>Posting URL</Label>
        <FieldInput value={url} onChangeText={setUrl} placeholder="https://…" keyboardType="url" autoCapitalize="none" />

        <Label>Source</Label>
        <View className="flex-row flex-wrap mb-3">
          <Pressable
            onPress={() => setSourceId(null)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
              sourceId === null ? "bg-primary border-primary" : "bg-surface border-border"
            }`}
          >
            <Text className={`text-sm font-medium ${sourceId === null ? "text-white" : "text-foreground"}`}>
              None — manual entry
            </Text>
          </Pressable>
          {sources.map((source) => {
            const selected = sourceId === source.id;
            return (
              <Pressable
                key={source.id}
                onPress={() => setSourceId(source.id)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {source.name}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Label>Description</Label>
        <FieldInput value={description} onChangeText={setDescription} placeholder="Scope, notes, contacts…" multiline />

        <Text className="text-sm text-muted mb-4">
          Screening runs on save, against the bid profile — the verdict shows on the next screen.
        </Text>

        <Pressable
          onPress={submit}
          disabled={createMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed || createMutation.isPending ? 0.7 : 1 }]}
          className="bg-primary px-6 py-4 rounded-full items-center mb-4"
        >
          {createMutation.isPending ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text className="text-white font-semibold text-base">Create opportunity</Text>
          )}
        </Pressable>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
