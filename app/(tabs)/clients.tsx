import { FlatList, Text, View, Pressable, TextInput, RefreshControl, ActivityIndicator, Alert, ScrollView } from "react-native";
import { useRouter } from "expo-router";
import { useState, useCallback } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { saveTextFile } from "@/lib/save-file";

interface ClientItemProps {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  totalJobs: number;
  onPress: () => void;
}

function ClientItem({ name, phone, email, totalJobs, onPress }: ClientItemProps) {
  const colors = useColors();
  
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3 mx-4"
    >
      <View className="flex-row items-center">
        <View className="w-12 h-12 rounded-full bg-primary/10 items-center justify-center mr-3">
          <Text className="text-lg font-bold text-primary">
            {name.charAt(0).toUpperCase()}
          </Text>
        </View>
        <View className="flex-1">
          <Text className="text-base font-semibold text-foreground">{name}</Text>
          {phone && (
            <View className="flex-row items-center mt-1">
              <IconSymbol name="phone.fill" size={12} color={colors.muted} />
              <Text className="text-sm text-muted ml-1">{phone}</Text>
            </View>
          )}
          {email && (
            <View className="flex-row items-center mt-1">
              <IconSymbol name="envelope.fill" size={12} color={colors.muted} />
              <Text className="text-sm text-muted ml-1" numberOfLines={1}>{email}</Text>
            </View>
          )}
        </View>
        <View className="items-end">
          <Text className="text-sm text-muted">{totalJobs} jobs</Text>
          <IconSymbol name="chevron.right" size={20} color={colors.muted} />
        </View>
      </View>
    </Pressable>
  );
}

export default function ClientsScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const [searchQuery, setSearchQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importCsv, setImportCsv] = useState("");
  const [importResult, setImportResult] = useState<{
    created: number;
    skipped: number;
    errors: string[];
  } | null>(null);
  const [exporting, setExporting] = useState(false);

  const { data: clients, isLoading, refetch } = trpc.clients.list.useQuery({ search: searchQuery || undefined });

  const importMutation = trpc.clients.importCsv.useMutation({
    onSuccess: (result) => {
      setImportResult(result);
      void refetch();
      void utils.clients.list.invalidate();
    },
    onError: (error) => {
      Alert.alert("Import failed", error.message || "Could not import the CSV");
    },
  });

  const handleExport = async () => {
    setExporting(true);
    try {
      // exportCsv is a query (a read) that returns { csv }; fetch it
      // imperatively so the CSV is only generated when the user taps Export.
      const result = await utils.clients.exportCsv.fetch();
      const fileName = `handypro-clients-${new Date().toISOString().slice(0, 10)}.csv`;
      const saved = await saveTextFile(result.csv, fileName, "text/csv");
      Alert.alert("Export saved", `Client list saved to ${saved.location}.`);
    } catch (error) {
      Alert.alert("Export failed", error instanceof Error ? error.message : "Could not export clients");
    } finally {
      setExporting(false);
    }
  };

  const handleImport = () => {
    if (!importCsv.trim()) {
      Alert.alert("Nothing to import", "Paste CSV text into the box first.");
      return;
    }
    setImportResult(null);
    importMutation.mutate({ csv: importCsv });
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const filteredClients = clients || [];

  return (
    <ScreenContainer>
      {/* Header */}
      <View className="px-4 pt-4 pb-2">
        <View className="flex-row items-center justify-between mb-4">
          <Text className="text-2xl font-bold text-foreground">Clients</Text>
          <Pressable
            onPress={() => router.push("/clients/new" as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary w-10 h-10 rounded-full items-center justify-center"
          >
            <IconSymbol name="plus" size={24} color="#FFFFFF" />
          </Pressable>
        </View>

        {/* Search Bar */}
        <View className="flex-row items-center bg-surface border border-border rounded-xl px-4 py-3">
          <IconSymbol name="magnifyingglass" size={20} color={colors.muted} />
          <TextInput
            className="flex-1 ml-3 text-base text-foreground"
            placeholder="Search clients..."
            placeholderTextColor={colors.muted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <Pressable onPress={() => setSearchQuery("")}>
              <IconSymbol name="xmark" size={20} color={colors.muted} />
            </Pressable>
          )}
        </View>

        {/* Leads / Export / Import actions */}
        <View className="flex-row mt-3 gap-2">
          <Pressable
            onPress={() => router.push("/leads" as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-1 bg-primary/10 py-2.5 rounded-full items-center"
          >
            <Text className="text-sm text-primary font-semibold">Leads</Text>
          </Pressable>
          <Pressable
            onPress={() => void handleExport()}
            disabled={exporting}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-1 bg-primary/10 py-2.5 rounded-full items-center"
          >
            <Text className="text-sm text-primary font-semibold">
              {exporting ? "Exporting…" : "Export CSV"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setShowImport((v) => !v)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-1 bg-primary/10 py-2.5 rounded-full items-center"
          >
            <Text className="text-sm text-primary font-semibold">Import CSV</Text>
          </Pressable>
        </View>

        {/* Import panel: staff pastes CSV, imports, sees created/skipped/errors */}
        {showImport && (
          <View className="bg-surface border border-border rounded-xl p-4 mt-3">
            <Text className="text-sm font-medium text-foreground mb-2">
              Paste client CSV (same columns as the export: name, email, phone, address, city,
              state, zipCode, segment, notes)
            </Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-3 py-2.5 text-base text-foreground min-h-[120px]"
              value={importCsv}
              onChangeText={setImportCsv}
              placeholder={"name,email,phone,address,city,state,zipCode,notes\nJane Doe,jane@example.com,555-1234,…"}
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
            <Pressable
              onPress={handleImport}
              disabled={importMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-3 rounded-xl items-center mt-3"
            >
              {importMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Import</Text>
              )}
            </Pressable>
            {importResult && (
              <View className="mt-3">
                <Text className="text-base text-foreground">
                  Imported {importResult.created} client{importResult.created === 1 ? "" : "s"}
                  {importResult.skipped > 0
                    ? `, skipped ${importResult.skipped}`
                    : ""}
                </Text>
                {importResult.errors.length > 0 && (
                  <ScrollView className="mt-2 max-h-[120px]">
                    {importResult.errors.map((err, i) => (
                      <Text key={i} className="text-sm text-error mt-1">
                        • {err}
                      </Text>
                    ))}
                  </ScrollView>
                )}
              </View>
            )}
          </View>
        )}
      </View>

      {/* Client List */}
      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={filteredClients}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => (
            <ClientItem
              id={item.id}
              name={item.name}
              phone={item.phone}
              email={item.email}
              totalJobs={item.totalJobs}
              onPress={() => router.push(`/clients/${item.id}` as any)}
            />
          )}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
          ListEmptyComponent={
            <View className="flex-1 items-center justify-center py-20">
              <IconSymbol name="person.2.fill" size={64} color={colors.muted} />
              <Text className="text-lg text-muted mt-4">No clients found</Text>
              <Pressable
                onPress={() => router.push("/clients/new" as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="mt-4 bg-primary px-6 py-3 rounded-full"
              >
                <Text className="text-white font-semibold">Add Your First Client</Text>
              </Pressable>
            </View>
          }
        />
      )}
    </ScreenContainer>
  );
}
