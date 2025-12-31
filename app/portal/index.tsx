import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";

interface ServiceRequestCardProps {
  title: string;
  status: string;
  scheduledDate: Date | null;
  onPress: () => void;
}

function ServiceRequestCard({ title, status, scheduledDate, onPress }: ServiceRequestCardProps) {
  const colors = useColors();

  const statusColors: Record<string, string> = {
    new: colors.warning,
    scheduled: colors.primary,
    in_progress: colors.primary,
    completed: colors.success,
    cancelled: colors.error,
  };

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="bg-surface rounded-xl p-4 border border-border mb-3"
    >
      <View className="flex-row items-start justify-between">
        <View className="flex-1 mr-3">
          <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
            {title}
          </Text>
          <Text className="text-sm text-muted mt-1">
            {scheduledDate
              ? new Date(scheduledDate).toLocaleDateString("en-US", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                })
              : "Not yet scheduled"}
          </Text>
        </View>
        <View
          style={{ backgroundColor: (statusColors[status] || colors.muted) + "20" }}
          className="px-3 py-1 rounded-full"
        >
          <Text
            style={{ color: statusColors[status] || colors.muted }}
            className="text-xs font-medium capitalize"
          >
            {status.replace("_", " ")}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

export default function CustomerPortalScreen() {
  const router = useRouter();
  const colors = useColors();
  const [searchEmail, setSearchEmail] = useState("");
  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);

  const { data: clients } = trpc.clients.list.useQuery({ search: searchEmail || undefined });
  const { data: requests, isLoading: requestsLoading } = trpc.requests.list.useQuery(
    selectedClientId ? { clientId: selectedClientId } : undefined,
    { enabled: !!selectedClientId }
  );
  const { data: invoices } = trpc.invoices.list.useQuery(
    selectedClientId ? { clientId: selectedClientId } : undefined,
    { enabled: !!selectedClientId }
  );

  const handleSearch = () => {
    if (!searchEmail.trim()) {
      Alert.alert("Error", "Please enter your email address");
      return;
    }

    const client = clients?.find(
      (c) => c.email?.toLowerCase() === searchEmail.trim().toLowerCase()
    );

    if (client) {
      setSelectedClientId(client.id);
    } else {
      Alert.alert("Not Found", "No account found with this email address. Please contact us to create an account.");
    }
  };

  const handleLogout = () => {
    setSelectedClientId(null);
    setSearchEmail("");
  };

  const selectedClient = clients?.find((c) => c.id === selectedClientId);
  const pendingInvoices = invoices?.filter((i) => i.status === "sent" || i.status === "overdue") || [];
  const upcomingRequests = requests?.filter((r) => r.status === "scheduled" || r.status === "new") || [];
  const pastRequests = requests?.filter((r) => r.status === "completed" || r.status === "cancelled") || [];

  // Customer Portal Login
  if (!selectedClientId) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        {/* Header */}
        <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="w-10 h-10 items-center justify-center"
          >
            <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
          </Pressable>
          <Text className="text-lg font-semibold text-foreground">Customer Portal</Text>
          <View className="w-10" />
        </View>

        <View className="flex-1 px-4 justify-center">
          <View className="items-center mb-8">
            <View className="w-20 h-20 rounded-full bg-primary/10 items-center justify-center mb-4">
              <IconSymbol name="person.2.fill" size={40} color={colors.primary} />
            </View>
            <Text className="text-2xl font-bold text-foreground">Welcome Back</Text>
            <Text className="text-base text-muted mt-2 text-center">
              Enter your email to view your service history and upcoming appointments
            </Text>
          </View>

          <View className="mb-4">
            <Text className="text-sm font-medium text-foreground mb-2">Email Address</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
              value={searchEmail}
              onChangeText={setSearchEmail}
              placeholder="your@email.com"
              placeholderTextColor={colors.muted}
              keyboardType="email-address"
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={handleSearch}
            />
          </View>

          <Pressable
            onPress={handleSearch}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary py-4 rounded-xl items-center"
          >
            <Text className="text-white font-semibold">Continue</Text>
          </Pressable>

          <View className="mt-8 items-center">
            <Text className="text-sm text-muted text-center">
              Don't have an account?{"\n"}Contact us to get started.
            </Text>
          </View>
        </View>
      </ScreenContainer>
    );
  }

  // Customer Dashboard
  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">My Account</Text>
        <Pressable
          onPress={handleLogout}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="xmark" size={20} color={colors.muted} />
        </Pressable>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {/* Welcome Section */}
        <View className="px-4 py-6 border-b border-border">
          <Text className="text-2xl font-bold text-foreground">
            Hello, {selectedClient?.name?.split(" ")[0] || "Customer"}
          </Text>
          <Text className="text-base text-muted mt-1">{selectedClient?.email}</Text>
        </View>

        {/* Quick Actions */}
        <View className="px-4 py-4 border-b border-border">
          <Pressable
            onPress={() => router.push(`/portal/request?clientId=${selectedClientId}` as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-row items-center bg-primary rounded-xl p-4"
          >
            <View className="w-12 h-12 rounded-full bg-white/20 items-center justify-center mr-4">
              <IconSymbol name="plus.circle.fill" size={24} color="#FFFFFF" />
            </View>
            <View className="flex-1">
              <Text className="text-base font-semibold text-white">Request Service</Text>
              <Text className="text-sm text-white/80">Schedule a new appointment</Text>
            </View>
            <IconSymbol name="chevron.right" size={20} color="#FFFFFF" />
          </Pressable>
        </View>

        {/* Pending Invoices */}
        {pendingInvoices.length > 0 && (
          <View className="px-4 py-4 border-b border-border">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
              Pending Payments
            </Text>
            {pendingInvoices.map((invoice) => (
              <Pressable
                key={invoice.id}
                onPress={() => router.push(`/portal/invoice/${invoice.id}?clientId=${selectedClientId}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-row items-center bg-warning/10 rounded-xl p-4 mb-2"
              >
                <IconSymbol name="creditcard.fill" size={24} color={colors.warning} />
                <View className="flex-1 ml-3">
                  <Text className="text-base font-semibold text-foreground">
                    Invoice #{invoice.invoiceNumber}
                  </Text>
                  <Text className="text-sm text-muted">
                    ${parseFloat(invoice.total).toFixed(2)} due
                  </Text>
                </View>
                <Text className="text-sm font-semibold text-warning">Pay Now</Text>
              </Pressable>
            ))}
          </View>
        )}

        {/* Upcoming Appointments */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Upcoming Appointments
          </Text>
          {requestsLoading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : upcomingRequests.length > 0 ? (
            upcomingRequests.map((request) => (
              <ServiceRequestCard
                key={request.id}
                title={request.title}
                status={request.status}
                scheduledDate={request.scheduledDate}
                onPress={() => router.push(`/portal/request/${request.id}` as any)}
              />
            ))
          ) : (
            <View className="py-8 items-center">
              <IconSymbol name="calendar" size={48} color={colors.muted} />
              <Text className="text-base text-muted mt-3">No upcoming appointments</Text>
            </View>
          )}
        </View>

        {/* Service History */}
        <View className="px-4 py-4">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            Service History
          </Text>
          {pastRequests.length > 0 ? (
            pastRequests.slice(0, 5).map((request) => (
              <ServiceRequestCard
                key={request.id}
                title={request.title}
                status={request.status}
                scheduledDate={request.scheduledDate}
                onPress={() => router.push(`/portal/request/${request.id}` as any)}
              />
            ))
          ) : (
            <View className="py-8 items-center">
              <IconSymbol name="doc.text.fill" size={48} color={colors.muted} />
              <Text className="text-base text-muted mt-3">No service history yet</Text>
            </View>
          )}
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
