/**
 * Bid profile editor (Phase 10A) — route `/settings/bid-profile`.
 *
 * Admin only (`bidProfile.update` is an admin procedure). License
 * types, bonding capacity + single limit (whole dollars), service
 * states, service radius, keywords + excluded keywords — all as
 * add/remove chips or numeric fields. Saves via `bidProfile.update`
 * and shows a plain-language summary of what screening will do with
 * these settings (see describeBidProfile).
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState, useEffect } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  describeBidProfile,
  formatWholeDollars,
  normalizeChipList,
  parseWholeDollars,
  useBidProfile,
  useUpdateBidProfile,
  validateBidProfileForm,
  type BidProfileSummaryInput,
} from "@/lib/phase10a";

function ChipListEditor({
  label,
  hint,
  items,
  onChange,
  placeholder,
  autoCapitalize,
}: {
  label: string;
  hint?: string;
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  autoCapitalize?: "none" | "characters";
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const next = normalizeChipList([...items, draft]);
    if (next.length !== items.length) onChange(next);
    setDraft("");
  };
  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-1">{label}</Text>
      {hint ? <Text className="text-xs text-muted mb-2">{hint}</Text> : null}
      <View className="flex-row flex-wrap mb-2">
        {items.map((item) => (
          <Pressable
            key={item.toLowerCase()}
            onPress={() => onChange(items.filter((i) => i.toLowerCase() !== item.toLowerCase()))}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-row items-center bg-primary/10 px-3 py-2 rounded-full mr-2 mb-2"
          >
            <Text className="text-sm text-primary font-medium">{item}</Text>
            <Text className="text-sm text-primary font-bold ml-1">×</Text>
          </Pressable>
        ))}
        {items.length === 0 ? <Text className="text-sm text-muted">None set — tap to add below.</Text> : null}
      </View>
      <View className="flex-row gap-2">
        <TextInput
          className="flex-1 bg-surface border border-border rounded-xl px-3 py-3 text-base text-foreground"
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={add}
          placeholder={placeholder}
          placeholderTextColor="#888"
          autoCapitalize={autoCapitalize ?? "none"}
          returnKeyType="done"
        />
        <Pressable
          onPress={add}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary px-4 py-3 rounded-full justify-center"
        >
          <Text className="text-white font-semibold">Add</Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function BidProfileScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();

  const { profile, isLoading, isError, error } = useBidProfile();
  const updateMutation = useUpdateBidProfile();

  const [licenseTypes, setLicenseTypes] = useState<string[]>([]);
  const [bondingCapacity, setBondingCapacity] = useState("");
  const [bondingSingleLimit, setBondingSingleLimit] = useState("");
  const [serviceStates, setServiceStates] = useState<string[]>([]);
  const [serviceRadiusMiles, setServiceRadiusMiles] = useState("");
  const [keywords, setKeywords] = useState<string[]>([]);
  const [excludedKeywords, setExcludedKeywords] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (profile && !loaded) {
      setLicenseTypes((profile.licenseTypes as unknown as string[]) ?? []);
      setBondingCapacity(profile.bondingCapacity !== null && profile.bondingCapacity !== undefined ? String(profile.bondingCapacity) : "");
      setBondingSingleLimit(profile.bondingSingleLimit !== null && profile.bondingSingleLimit !== undefined ? String(profile.bondingSingleLimit) : "");
      setServiceStates((profile.serviceStates as unknown as string[]) ?? []);
      setServiceRadiusMiles(profile.serviceRadiusMiles !== null && profile.serviceRadiusMiles !== undefined ? String(profile.serviceRadiusMiles) : "");
      setKeywords((profile.keywords as unknown as string[]) ?? []);
      setExcludedKeywords((profile.excludedKeywords as unknown as string[]) ?? []);
      setLoaded(true);
    }
    if (!profile && !isLoading && !loaded) setLoaded(true);
  }, [profile, isLoading, loaded]);

  const summaryInput: BidProfileSummaryInput = {
    licenseTypes: normalizeChipList(licenseTypes),
    bondingCapacity: parseWholeDollars(bondingCapacity),
    bondingSingleLimit: parseWholeDollars(bondingSingleLimit),
    serviceStates: normalizeChipList(serviceStates).map((s) => s.toUpperCase()),
    serviceRadiusMiles: parseWholeDollars(serviceRadiusMiles),
    keywords: normalizeChipList(keywords),
    excludedKeywords: normalizeChipList(excludedKeywords),
  };
  const summary = describeBidProfile(summaryInput);

  const save = () => {
    const formErrors = validateBidProfileForm({
      licenseTypes: normalizeChipList(licenseTypes),
      bondingCapacityText: bondingCapacity,
      bondingSingleLimitText: bondingSingleLimit,
      serviceStates: normalizeChipList(serviceStates),
      serviceRadiusMilesText: serviceRadiusMiles,
      keywords: normalizeChipList(keywords),
      excludedKeywords: normalizeChipList(excludedKeywords),
    });
    setErrors(formErrors);
    if (formErrors.length > 0) return;
    setNotice(null);
    updateMutation.mutate(
      {
        licenseTypes: normalizeChipList(licenseTypes),
        bondingCapacity: parseWholeDollars(bondingCapacity),
        bondingSingleLimit: parseWholeDollars(bondingSingleLimit),
        serviceStates: normalizeChipList(serviceStates).map((s) => s.toUpperCase()),
        serviceRadiusMiles: parseWholeDollars(serviceRadiusMiles),
        keywords: normalizeChipList(keywords),
        excludedKeywords: normalizeChipList(excludedKeywords),
      },
      {
        onSuccess: () => {
          setNotice("Bid profile saved. New opportunities will be screened against these settings.");
          void utils.bidProfile.get.invalidate();
        },
        onError: (err) => setErrors([err.message || "Could not save the bid profile."]),
      },
    );
  };

  if (isLoading || !loaded) {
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
        <Text className="text-lg font-semibold text-foreground">Bid Profile</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {!profile ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm text-muted">
              No bid profile yet — this is the first one. Until a profile exists, every opportunity is screened
              out.
            </Text>
          </View>
        ) : null}
        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load the bid profile."}
          </Text>
        ) : null}

        {errors.length > 0 ? (
          <View className="bg-error/10 rounded-xl p-4 border border-error/30 mb-4">
            {errors.map((e) => (
              <Text key={e} className="text-sm text-error mt-1">
                • {e}
              </Text>
            ))}
          </View>
        ) : null}
        {notice ? (
          <Text className="text-sm mb-4" style={{ color: colors.success }}>
            {notice}
          </Text>
        ) : null}

        <ChipListEditor
          label="Service states *"
          hint="Only work in these states can screen in. Tap a chip to remove it."
          items={serviceStates}
          onChange={setServiceStates}
          placeholder="MI"
          autoCapitalize="characters"
        />

        <ChipListEditor
          label="License types"
          hint="An opportunity that requires a license screens in only when one of these matches."
          items={licenseTypes}
          onChange={setLicenseTypes}
          placeholder="residential builder"
        />

        <Text className="text-sm font-medium text-foreground mb-1">Bonding capacity (whole dollars)</Text>
        <TextInput
          className="bg-surface border border-border rounded-xl px-3 py-3 text-base text-foreground mb-3"
          value={bondingCapacity}
          onChangeText={setBondingCapacity}
          placeholder="500000"
          placeholderTextColor="#888"
          keyboardType="numeric"
        />
        <Text className="text-sm font-medium text-foreground mb-1">Bonding single-job limit (whole dollars)</Text>
        <Text className="text-xs text-muted mb-2">
          Bonded work over this amount is screened out. Leave blank and any bonded work is screened out.
        </Text>
        <TextInput
          className="bg-surface border border-border rounded-xl px-3 py-3 text-base text-foreground mb-3"
          value={bondingSingleLimit}
          onChangeText={setBondingSingleLimit}
          placeholder="250000"
          placeholderTextColor="#888"
          keyboardType="numeric"
        />

        <Text className="text-sm font-medium text-foreground mb-1">Service radius (miles)</Text>
        <TextInput
          className="bg-surface border border-border rounded-xl px-3 py-3 text-base text-foreground mb-4"
          value={serviceRadiusMiles}
          onChangeText={setServiceRadiusMiles}
          placeholder="100"
          placeholderTextColor="#888"
          keyboardType="numeric"
        />

        <ChipListEditor
          label="Keywords"
          hint="When set, a title or description must mention one of these to screen in."
          items={keywords}
          onChange={setKeywords}
          placeholder="remodel"
        />

        <ChipListEditor
          label="Excluded keywords"
          hint="Any opportunity mentioning one of these is screened out."
          items={excludedKeywords}
          onChange={setExcludedKeywords}
          placeholder="asbestos abatement"
        />

        <View className="bg-surface rounded-xl p-4 border border-border mb-4">
          <Text className="text-base font-semibold text-foreground mb-2">What screening will do</Text>
          {summary.map((line) => (
            <Text key={line} className="text-sm text-foreground mt-1">
              • {line}
            </Text>
          ))}
          {summaryInput.bondingCapacity !== null ? (
            <Text className="text-sm text-muted mt-2">
              Capacity on file: {formatWholeDollars(summaryInput.bondingCapacity)}.
            </Text>
          ) : null}
        </View>

        <Pressable
          onPress={save}
          disabled={updateMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed || updateMutation.isPending ? 0.7 : 1 }]}
          className="bg-primary px-6 py-4 rounded-full items-center mb-4"
        >
          {updateMutation.isPending ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text className="text-white font-semibold text-base">Save bid profile</Text>
          )}
        </Pressable>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
