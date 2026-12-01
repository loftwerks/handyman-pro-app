/**
 * Receptionist — settings (Phase 10C) — route `/receptionist/settings`.
 *
 * Admin-only editing (non-admins see the settings read-only):
 * enabled toggle, greeting name, voice persona text, voice number,
 * business hours, emergency keywords, after-hours message, and the
 * `requireApprovalForAutomatedFollowUps` toggle. Saves via
 * `receptionist.settings.update`.
 *
 * HONEST NOTES (from the landed backend):
 * - The manner lives in the SCRIPT wording (greeting name + persona
 *   text), not a voice model — the receptionist is rules-based, not
 *   AI, and Twilio reads the script with its standard voice. There is
 *   no voice cloning.
 * - The after-hours message is stored but the greeting flow does not
 *   use it yet — the screen says so rather than promising behaviour.
 * - The Twilio Voice status card shows honest not_configured with the
 *   exact missing env vars; "Connected" appears only when a live
 *   probe has verified the number (liveVerifiedAt).
 *
 * Staff-only (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert, Switch } from "react-native";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  BUSINESS_HOURS_DAYS,
  DEFAULT_BUSINESS_HOURS,
  addEmergencyKeyword,
  removeEmergencyKeyword,
  useReceptionistSettings,
  useReceptionistStatus,
  useUpdateReceptionistSettings,
  validateBusinessHours,
  voiceStatusLabel,
} from "@/lib/phase10c";

export default function ReceptionistSettingsScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const { settings, isLoading } = useReceptionistSettings();
  const { status } = useReceptionistStatus();

  const [enabled, setEnabled] = useState(true);
  const [greetingName, setGreetingName] = useState("");
  const [voicePersona, setVoicePersona] = useState("");
  const [voiceNumber, setVoiceNumber] = useState("");
  const [open, setOpen] = useState(DEFAULT_BUSINESS_HOURS.open);
  const [close, setClose] = useState(DEFAULT_BUSINESS_HOURS.close);
  const [days, setDays] = useState<string[]>([...DEFAULT_BUSINESS_HOURS.days]);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [newKeyword, setNewKeyword] = useState("");
  const [afterHoursMessage, setAfterHoursMessage] = useState("");
  const [requireApproval, setRequireApproval] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setEnabled(settings.enabled);
    setGreetingName(settings.greetingName ?? "");
    setVoicePersona(settings.voicePersona ?? "");
    setVoiceNumber(settings.voiceNumber ?? "");
    setOpen(settings.businessHours?.open ?? DEFAULT_BUSINESS_HOURS.open);
    setClose(settings.businessHours?.close ?? DEFAULT_BUSINESS_HOURS.close);
    setDays(settings.businessHours?.days ?? [...DEFAULT_BUSINESS_HOURS.days]);
    setKeywords(settings.emergencyKeywordList ?? []);
    setAfterHoursMessage(settings.afterHoursMessage ?? "");
    setRequireApproval(settings.requireApprovalForAutomatedFollowUps);
  }, [settings]);

  const updateMutation = useUpdateReceptionistSettings();

  const toggleDay = (day: string) => {
    setDays((current) =>
      current.includes(day) ? current.filter((d) => d !== day) : [...current, day],
    );
  };

  const handleSave = () => {
    const hoursErrors = validateBusinessHours({ open, close, days });
    if (hoursErrors.length > 0) {
      setError(hoursErrors.join("\n"));
      return;
    }
    setError(null);
    updateMutation.mutate(
      {
        enabled,
        greetingName: greetingName.trim() === "" ? null : greetingName.trim(),
        voicePersona: voicePersona.trim() === "" ? null : voicePersona.trim(),
        voiceNumber: voiceNumber.trim() === "" ? null : voiceNumber.trim(),
        businessHoursJson: { open: open.trim(), close: close.trim(), days },
        emergencyKeywords: keywords,
        afterHoursMessage: afterHoursMessage.trim() === "" ? null : afterHoursMessage.trim(),
        requireApprovalForAutomatedFollowUps: requireApproval,
      },
      {
        onSuccess: () => {
          setSaved(true);
          void utils.receptionist.settings.get.invalidate();
          void utils.receptionist.status.invalidate();
          Alert.alert("Saved", "Receptionist settings updated.");
        },
        onError: (err) => setError(err.message || "Could not save the settings."),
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

  const fieldEditable = isAdmin;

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
        <Text className="text-lg font-semibold text-foreground">Receptionist Settings</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {!isAdmin ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">
              You can view these settings. Only an owner or admin can change them.
            </Text>
          </View>
        ) : null}

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-base font-semibold text-foreground mb-2">Twilio Voice</Text>
          {status ? (
            <>
              <Text className="text-base text-foreground">{voiceStatusLabel(status.voice)}</Text>
              {status.voice.missingVars.length > 0 ? (
                <Text className="text-sm text-muted mt-2">
                  The phone receptionist cannot answer calls until these are set on the server:{" "}
                  {status.voice.missingVars.join(", ")}.
                </Text>
              ) : null}
              {status.voiceNumber ? (
                <Text className="text-sm text-muted mt-2">Voice number on file: {status.voiceNumber}</Text>
              ) : (
                <Text className="text-sm text-muted mt-2">
                  No voice number on file — inbound calls cannot be matched to this business.
                </Text>
              )}
            </>
          ) : (
            <Text className="text-sm text-muted">Voice status unavailable.</Text>
          )}
        </View>

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <View className="flex-row items-center justify-between">
            <View className="flex-1 mr-3">
              <Text className="text-base font-semibold text-foreground">Receptionist enabled</Text>
              <Text className="text-sm text-muted mt-1">
                When off, the phone system refuses inbound calls with an error message instead of greeting.
              </Text>
            </View>
            <Switch value={enabled} onValueChange={setEnabled} disabled={!fieldEditable} />
          </View>
        </View>

        <Text className="text-sm font-medium text-foreground mb-2">Greeting name</Text>
        <TextInput
          className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-4"
          value={greetingName}
          onChangeText={setGreetingName}
          placeholder="Business name used in the greeting"
          placeholderTextColor={colors.muted}
          editable={fieldEditable}
        />

        <Text className="text-sm font-medium text-foreground mb-2">Voice persona</Text>
        <TextInput
          className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-2 min-h-[80px]"
          value={voicePersona}
          onChangeText={setVoicePersona}
          placeholder="e.g. warm, Southern manners — greets by name, never rushes"
          placeholderTextColor={colors.muted}
          multiline
          textAlignVertical="top"
          editable={fieldEditable}
        />
        <Text className="text-xs text-muted mb-4">
          The manner lives in the script wording, not a voice model. The receptionist follows a script and
          reads it with the phone system&apos;s standard voice — there is no AI voice and no voice cloning.
        </Text>

        <Text className="text-sm font-medium text-foreground mb-2">Voice number</Text>
        <TextInput
          className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-4"
          value={voiceNumber}
          onChangeText={setVoiceNumber}
          placeholder="Twilio number that rings the receptionist"
          placeholderTextColor={colors.muted}
          keyboardType="phone-pad"
          editable={fieldEditable}
        />

        <Text className="text-base font-semibold text-foreground mb-2">Business hours</Text>
        <View className="flex-row gap-2 mb-3">
          <View className="flex-1">
            <Text className="text-sm text-muted mb-1">Opens</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
              value={open}
              onChangeText={setOpen}
              placeholder="08:00"
              placeholderTextColor={colors.muted}
              editable={fieldEditable}
            />
          </View>
          <View className="flex-1">
            <Text className="text-sm text-muted mb-1">Closes</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
              value={close}
              onChangeText={setClose}
              placeholder="17:00"
              placeholderTextColor={colors.muted}
              editable={fieldEditable}
            />
          </View>
        </View>
        <View className="flex-row flex-wrap mb-4">
          {BUSINESS_HOURS_DAYS.map((day) => {
            const selected = days.includes(day);
            return (
              <Pressable
                key={day}
                onPress={() => fieldEditable && toggleDay(day)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-3 py-2 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                  {day}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text className="text-base font-semibold text-foreground mb-2">Emergency keywords</Text>
        <Text className="text-sm text-muted mb-3">
          Words in what the caller says that mark the call an emergency (and urgent), whoever is calling.
        </Text>
        <View className="flex-row flex-wrap mb-3">
          {keywords.map((keyword) => (
            <View
              key={keyword}
              className="flex-row items-center bg-error/10 border border-error/30 rounded-full px-3 py-2 mr-2 mb-2"
            >
              <Text className="text-sm font-medium text-foreground">{keyword}</Text>
              {fieldEditable ? (
                <Pressable
                  onPress={() => setKeywords((list) => removeEmergencyKeyword(list, keyword))}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="ml-2"
                >
                  <Text className="text-base text-error">×</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
          {keywords.length === 0 ? (
            <Text className="text-sm text-muted">No emergency keywords set.</Text>
          ) : null}
        </View>
        {fieldEditable ? (
          <View className="flex-row gap-2 mb-4">
            <TextInput
              className="flex-1 bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
              value={newKeyword}
              onChangeText={setNewKeyword}
              placeholder="Add a keyword"
              placeholderTextColor={colors.muted}
              onSubmitEditing={() => {
                setKeywords((list) => addEmergencyKeyword(list, newKeyword));
                setNewKeyword("");
              }}
            />
            <Pressable
              onPress={() => {
                setKeywords((list) => addEmergencyKeyword(list, newKeyword));
                setNewKeyword("");
              }}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary px-5 rounded-xl items-center justify-center"
            >
              <Text className="text-white font-semibold">Add</Text>
            </Pressable>
          </View>
        ) : null}

        <Text className="text-sm font-medium text-foreground mb-2">After-hours message</Text>
        <TextInput
          className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-2 min-h-[80px]"
          value={afterHoursMessage}
          onChangeText={setAfterHoursMessage}
          placeholder="Message played outside business hours"
          placeholderTextColor={colors.muted}
          multiline
          textAlignVertical="top"
          editable={fieldEditable}
        />
        <Text className="text-xs text-muted mb-4">
          Stored, but the greeting flow does not use it yet — setting it does not change what callers hear
          today.
        </Text>

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <View className="flex-row items-center justify-between">
            <View className="flex-1 mr-3">
              <Text className="text-base font-semibold text-foreground">
                Owner approves automated follow-ups
              </Text>
              <Text className="text-sm text-muted mt-1">
                When on, automated follow-ups wait in the approval queue — nothing goes out without the
                owner approving it. When off, automations send follow-ups directly.
              </Text>
            </View>
            <Switch value={requireApproval} onValueChange={setRequireApproval} disabled={!fieldEditable} />
          </View>
        </View>

        {error ? <Text className="text-base text-error mb-3">{error}</Text> : null}
        {saved ? <Text className="text-base mb-3" style={{ color: colors.success }}>Settings saved.</Text> : null}

        {isAdmin ? (
          <Pressable
            onPress={handleSave}
            disabled={updateMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary py-4 rounded-xl items-center mb-4"
          >
            {updateMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text className="text-white font-semibold">Save settings</Text>
            )}
          </Pressable>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
