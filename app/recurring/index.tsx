import { ScrollView, Text, View, Pressable, FlatList, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { ScreenContainer } from "@/components/screen-container";
import { trpc } from "@/lib/trpc";
import { useColors } from "@/hooks/use-colors";
import { cn } from "@/lib/utils";

export default function RecurringServicesScreen() {
  const router = useRouter();
  const colors = useColors();
  const { data: services, isLoading, refetch } = trpc.recurringServices.list.useQuery({ status: "active" });

  const getFrequencyLabel = (frequency: string) => {
    const labels: Record<string, string> = {
      weekly: "Weekly",
      biweekly: "Every 2 Weeks",
      monthly: "Monthly",
      quarterly: "Quarterly",
      semiannually: "Semi-Annually",
      annually: "Annually",
    };
    return labels[frequency] || frequency;
  };

  const renderService = ({ item }: { item: any }) => (
    <Pressable
      onPress={() => router.push("/(tabs)/more" as any)}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
    >
      <View className="bg-surface border border-border rounded-lg p-4 mb-3">
        <View className="flex-row justify-between items-start mb-2">
          <View className="flex-1">
            <Text className="text-lg font-semibold text-foreground">{item.title}</Text>
            <Text className="text-sm text-muted mt-1">{getFrequencyLabel(item.frequency)}</Text>
          </View>
          <View className="bg-success/20 px-2 py-1 rounded">
            <Text className="text-xs font-semibold text-success">Active</Text>
          </View>
        </View>

        {item.estimatedCost && (
          <Text className="text-sm text-foreground font-semibold mb-2">
            Est. Cost: ${parseFloat(item.estimatedCost).toFixed(2)}
          </Text>
        )}

        {item.nextServiceDate && (
          <Text className="text-xs text-muted">
            Next: {new Date(item.nextServiceDate).toLocaleDateString()}
          </Text>
        )}
      </View>
    </Pressable>
  );

  return (
    <ScreenContainer className="p-4">
      <View className="flex-row justify-between items-center mb-6">
        <Text className="text-2xl font-bold text-foreground">Recurring Services</Text>
      <Pressable
        onPress={() => router.push("/(tabs)/more" as any)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      >
        <View className="bg-primary px-4 py-2 rounded-lg">
          <Text className="text-white font-semibold text-sm">+ New</Text>
        </View>
      </Pressable>
      </View>

      {isLoading ? (
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : !services || services.length === 0 ? (
        <View className="flex-1 justify-center items-center">
          <Text className="text-muted text-center">No recurring services yet</Text>
          <Pressable
            onPress={() => router.push("/(tabs)/more" as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }, { marginTop: 16 }]}
          >
            <Text className="text-primary font-semibold">Create one now</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={services}
          renderItem={renderService}
          keyExtractor={(item) => item.id.toString()}
          scrollEnabled={false}
          contentContainerStyle={{ paddingBottom: 20 }}
        />
      )}
    </ScreenContainer>
  );
}
