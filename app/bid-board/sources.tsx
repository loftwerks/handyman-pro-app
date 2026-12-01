/**
 * Bid sources (Phase 10A) — route `/bid-board/sources`.
 *
 * Lists sources with kind + enabled + honest configured state. SAM.gov
 * shows "Not connected — SAM_API_KEY missing" while unconfigured —
 * never "Connected" without a live verification (see
 * sourceConfiguredLabel). Admins can enable/disable a source, pull
 * one now (calls `bidBoard.pullNow`; the honest skipped result shows
 * when unconfigured), and create a manual source. Non-admin staff see
 * the list read-only.
 *
 * Nothing here calls SAM.gov — all pulls go through the backend.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Switch, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  sourceConfiguredLabel,
  sourceKindLabel,
  useBidSources,
  useBidSourceStatus,
  useCreateBidSource,
  useDeleteBidSource,
  usePullNow,
  useUpdateBidSource,
  type BidSource,
  type PullNowResult,
} from "@/lib/phase10a";

function SourceCard({ source, isAdmin }: { source: BidSource; isAdmin: boolean }) {
  const colors = useColors();
  const utils = trpc.useUtils();
  const [pullResult, setPullResult] = useState<PullNowResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { status, isLoading: statusLoading } = useBidSourceStatus(source.id);
  const updateMutation = useUpdateBidSource();
  const pullMutation = usePullNow();
  const deleteMutation = useDeleteBidSource();

  const invalidate = () => {
    void utils.bidSources.list.invalidate();
    void utils.bidSources.status.invalidate();
    void utils.bidBoard.list.invalidate();
  };

  const pullNow = () => {
    setError(null);
    setPullResult(null);
    pullMutation.mutate(
      { sourceId: source.id },
      {
        onSuccess: (result) => {
          setPullResult(result);
          invalidate();
        },
        onError: (err) => setError(err.message || "Pull failed."),
      },
    );
  };

  const remove = () => {
    Alert.alert("Delete source?", `Delete "${source.name}"? Opportunities already pulled from it stay on the board.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          deleteMutation.mutate(
            { id: source.id },
            {
              onSuccess: () => invalidate(),
              onError: (err) => setError(err.message || "Could not delete the source."),
            },
          ),
      },
    ]);
  };

  return (
    <View className="bg-surface rounded-xl p-4 border border-border mb-3">
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-semibold text-foreground flex-1 mr-3">{source.name}</Text>
        {isAdmin ? (
          <Switch
            value={source.enabled}
            onValueChange={(value) =>
              updateMutation.mutate(
                { id: source.id, enabled: value },
                {
                  onSuccess: () => {
                    setError(null);
                    invalidate();
                  },
                  onError: (err) => setError(err.message || "Could not update the source."),
                },
              )
            }
            disabled={updateMutation.isPending}
            trackColor={{ false: colors.muted, true: colors.primary }}
          />
        ) : (
          <Text className="text-sm text-muted">{source.enabled ? "Enabled" : "Disabled"}</Text>
        )}
      </View>
      <Text className="text-sm text-muted mt-1">
        {sourceKindLabel(source.kind)}
        {source.baseUrl ? ` · ${source.baseUrl}` : ""}
      </Text>
      {statusLoading ? (
        <Text className="text-sm text-muted mt-2">Checking status…</Text>
      ) : status ? (
        <Text className="text-sm mt-2" style={{ color: status.configured ? colors.foreground : colors.warning }}>
          {sourceConfiguredLabel(status)}
        </Text>
      ) : null}
      {source.lastPulledAt ? (
        <Text className="text-xs text-muted mt-1">
          Last pulled: {new Date(source.lastPulledAt).toLocaleString()}
        </Text>
      ) : null}

      {pullResult ? (
        <View className="bg-background rounded-lg p-3 mt-3 border border-border">
          <Text className="text-sm font-medium text-foreground">
            Pull {pullResult.status === "ok" ? "succeeded" : pullResult.status}
          </Text>
          <Text className="text-sm text-muted mt-1">
            {pullResult.inserted} new · {pullResult.duplicates} duplicates · {pullResult.screenedIn} screened in ·{" "}
            {pullResult.screenedOut} screened out
          </Text>
          {pullResult.note ? <Text className="text-sm text-muted mt-1">{pullResult.note}</Text> : null}
          {pullResult.missingVars && pullResult.missingVars.length > 0 ? (
            <Text className="text-sm mt-1" style={{ color: colors.warning }}>
              Missing: {pullResult.missingVars.join(", ")}
            </Text>
          ) : null}
        </View>
      ) : null}
      {error ? <Text className="text-sm text-error mt-2">{error}</Text> : null}

      {isAdmin ? (
        <View className="flex-row gap-2 mt-3">
          <Pressable
            onPress={pullNow}
            disabled={pullMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed || pullMutation.isPending ? 0.7 : 1 }]}
            className="bg-primary px-4 py-2 rounded-full"
          >
            <Text className="text-white font-semibold text-sm">
              {pullMutation.isPending ? "Pulling…" : "Pull now"}
            </Text>
          </Pressable>
          <Pressable
            onPress={remove}
            disabled={deleteMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed || deleteMutation.isPending ? 0.7 : 1 }]}
            className="bg-surface px-4 py-2 rounded-full border border-border"
          >
            <Text className="text-error font-semibold text-sm">Delete</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export default function BidSourcesScreen() {
  const router = useRouter();
  const colors = useColors();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);
  const utils = trpc.useUtils();

  const { sources, isLoading, isError, error, refetch } = useBidSources();
  const createMutation = useCreateBidSource();

  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<"manual" | "state" | "local" | "gc">("manual");
  const [newBaseUrl, setNewBaseUrl] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [createNotice, setCreateNotice] = useState<string | null>(null);

  const createSource = () => {
    setCreateError(null);
    setCreateNotice(null);
    if (newName.trim().length === 0) {
      setCreateError("A name is required.");
      return;
    }
    if (newBaseUrl.trim().length > 0) {
      try {
        const parsed = new URL(newBaseUrl.trim());
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          setCreateError("Base URL must start with http:// or https://.");
          return;
        }
      } catch {
        setCreateError("Base URL must be a valid web address.");
        return;
      }
    }
    createMutation.mutate(
      {
        name: newName.trim(),
        kind: newKind,
        baseUrl: newBaseUrl.trim() || null,
        enabled: true,
      },
      {
        onSuccess: (created) => {
          setCreateNotice(`Source "${created.name}" created.`);
          setNewName("");
          setNewBaseUrl("");
          void utils.bidSources.list.invalidate();
        },
        onError: (err) => setCreateError(err.message || "Could not create the source."),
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
        <Text className="text-lg font-semibold text-foreground">Bid Sources</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Sources feed the bid board. Only SAM.gov pulls automatically — and only once a SAM.gov API key is set in
          the server environment. Other sources are manual entry.
        </Text>

        {isError ? (
          <Text className="text-base text-error mb-4">
            {error instanceof Error ? error.message : "Could not load bid sources."}
          </Text>
        ) : sources.length === 0 ? (
          <Text className="text-base text-muted mb-4">No bid sources yet.</Text>
        ) : (
          sources.map((source) => <SourceCard key={source.id} source={source} isAdmin={isAdmin} />)
        )}

        {isAdmin ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-base font-semibold text-foreground mb-3">Create a source</Text>
            <Text className="text-sm font-medium text-foreground mb-1">Name *</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-3 py-3 text-base text-foreground mb-3"
              value={newName}
              onChangeText={setNewName}
              placeholder="County bid board"
              placeholderTextColor="#888"
            />
            <Text className="text-sm font-medium text-foreground mb-1">Kind</Text>
            <View className="flex-row flex-wrap mb-3">
              {(["manual", "state", "local", "gc"] as const).map((kind) => {
                const selected = newKind === kind;
                return (
                  <Pressable
                    key={kind}
                    onPress={() => setNewKind(kind)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                      selected ? "bg-primary border-primary" : "bg-background border-border"
                    }`}
                  >
                    <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                      {sourceKindLabel(kind)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text className="text-sm font-medium text-foreground mb-1">Base URL (optional)</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-3 py-3 text-base text-foreground mb-3"
              value={newBaseUrl}
              onChangeText={setNewBaseUrl}
              placeholder="https://…"
              placeholderTextColor="#888"
              keyboardType="url"
              autoCapitalize="none"
            />
            <Text className="text-sm text-muted mb-3">
              Only manual, state, local and GC sources can be created here. A SAM.gov source needs a server API key
              first — ask an admin to set SAM_API_KEY.
            </Text>
            {createError ? <Text className="text-sm text-error mb-2">{createError}</Text> : null}
            {createNotice ? (
              <Text className="text-sm mb-2" style={{ color: colors.success }}>
                {createNotice}
              </Text>
            ) : null}
            <Pressable
              onPress={createSource}
              disabled={createMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed || createMutation.isPending ? 0.7 : 1 }]}
              className="bg-primary px-6 py-3 rounded-full items-center"
            >
              <Text className="text-white font-semibold">Create source</Text>
            </Pressable>
          </View>
        ) : (
          <Text className="text-sm text-muted mb-4">
            Only admins can add sources or pull now — ask an admin to change a source.
          </Text>
        )}

        <Pressable
          onPress={() => void refetch()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="items-center mb-4"
        >
          <Text className="text-primary font-medium">Refresh</Text>
        </Pressable>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
