import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import * as PortalAuth from "@/lib/portal-auth";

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
  const utils = trpc.useUtils();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A stored portal token from a previous session; null = not signed in.
  const [portalToken, setPortalToken] = useState<string | null>(null);
  const [tokenChecked, setTokenChecked] = useState(false);

  useEffect(() => {
    PortalAuth.getPortalToken().then((token) => {
      setPortalToken(token);
      setTokenChecked(true);
    });
  }, []);

  // Only the signed-in client's own records, via the portal router.
  // Nothing (no invoices, no requests) loads before sign-in.
  const { data: client, isLoading: clientLoading } = trpc.portal.me.useQuery(undefined, {
    enabled: !!portalToken,
    retry: false,
  });
  const { data: requests, isLoading: requestsLoading } = trpc.portal.myRequests.useQuery(undefined, {
    enabled: !!portalToken,
  });
  const { data: invoices } = trpc.portal.myInvoices.useQuery(undefined, {
    enabled: !!portalToken,
  });
  const { data: estimates } = trpc.portal.myEstimates.useQuery(undefined, {
    enabled: !!portalToken,
  });

  const loginMutation = trpc.portal.login.useMutation({
    onSuccess: async (result) => {
      await PortalAuth.setPortalToken(result.token);
      setError(null);
      setPortalToken(result.token);
      await utils.portal.me.invalidate();
      await utils.portal.myRequests.invalidate();
      await utils.portal.myInvoices.invalidate();
      await utils.portal.myEstimates.invalidate();
    },
    onError: () => {
      // Generic message: the server never says whether the email exists.
      setError("Invalid email or password");
    },
  });

  const handleLogin = () => {
    if (!email.trim() || !password) {
      setError("Please enter your email and password");
      return;
    }
    setError(null);
    loginMutation.mutate({ email: email.trim(), password });
  };

  const handleLogout = async () => {
    await PortalAuth.removePortalToken();
    setPortalToken(null);
    setEmail("");
    setPassword("");
    setError(null);
    await utils.portal.me.invalidate();
    await utils.portal.myRequests.invalidate();
    await utils.portal.myInvoices.invalidate();
    await utils.portal.myEstimates.invalidate();
  };

  // A stored token that the server rejects (expired/revoked) drops back to login.
  useEffect(() => {
    if (portalToken && !clientLoading && !client) {
      void handleLogout();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalToken, clientLoading, client]);

  const pendingInvoices = invoices?.filter((i) => i.status === "sent" || i.status === "overdue") || [];
  const awaitingEstimates =
    estimates?.filter((e) => e.status === "sent" || e.status === "viewed") || [];
  const upcomingRequests = requests?.filter((r) => r.status === "scheduled" || r.status === "new") || [];
  const pastRequests = requests?.filter((r) => r.status === "completed" || r.status === "cancelled") || [];

  // Customer Portal Login
  if (!portalToken || !tokenChecked) {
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
              Sign in to view your service history, upcoming appointments, and invoices
            </Text>
          </View>

          <View className="mb-4">
            <Text className="text-sm font-medium text-foreground mb-2">Email Address</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
              value={email}
              onChangeText={setEmail}
              placeholder="your@email.com"
              placeholderTextColor={colors.muted}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="emailAddress"
              returnKeyType="next"
            />
          </View>

          <View className="mb-4">
            <Text className="text-sm font-medium text-foreground mb-2">Password</Text>
            <TextInput
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
              value={password}
              onChangeText={setPassword}
              placeholder="Password"
              placeholderTextColor={colors.muted}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="password"
              returnKeyType="done"
              onSubmitEditing={handleLogin}
            />
          </View>

          {error ? <Text className="mb-4 text-base text-error">{error}</Text> : null}

          <Pressable
            onPress={handleLogin}
            disabled={loginMutation.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary py-4 rounded-xl items-center"
          >
            {loginMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text className="text-white font-semibold">Sign In</Text>
            )}
          </Pressable>

          <Pressable
            onPress={() => router.push("/portal/forgot" as any)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4 items-center"
          >
            <Text className="text-sm text-primary font-medium">Forgot your password?</Text>
          </Pressable>

          <View className="mt-8 items-center">
            <Text className="text-sm text-muted text-center">
              Don&apos;t have an account?{"\n"}Contact us to get started.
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
          onPress={() => void handleLogout()}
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
            Hello, {client?.name?.split(" ")[0] || "Customer"}
          </Text>
          <Text className="text-base text-muted mt-1">{client?.email}</Text>
        </View>

        {/* Quick Actions */}
        <View className="px-4 py-4 border-b border-border">
          <Pressable
            onPress={() => router.push("/portal/request" as any)}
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
                onPress={() => router.push(`/portal/invoice/${invoice.id}` as any)}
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
                <Text className="text-sm font-semibold text-warning">View</Text>
              </Pressable>
            ))}
          </View>
        )}

        {/* My Estimates */}
        <View className="px-4 py-4 border-b border-border">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            My Estimates
          </Text>
          {awaitingEstimates.length > 0 ? (
            awaitingEstimates.map((estimate) => (
              <Pressable
                key={estimate.id}
                onPress={() => router.push(`/portal/estimate/${estimate.id}` as any)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-row items-center bg-primary/10 rounded-xl p-4 mb-2"
              >
                <IconSymbol name="doc.text.fill" size={24} color={colors.primary} />
                <View className="flex-1 ml-3">
                  <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                    {estimate.title || `Estimate ${estimate.estimateNumber || `#${estimate.id}`}`}
                  </Text>
                  <Text className="text-sm text-muted">
                    ${parseFloat(estimate.total ?? "0").toFixed(2)} · awaiting your response
                  </Text>
                </View>
                <Text className="text-sm font-semibold text-primary">Review</Text>
              </Pressable>
            ))
          ) : (
            <Pressable
              onPress={() => router.push("/portal/estimates" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center rounded-xl p-4"
            >
              <IconSymbol name="doc.text.fill" size={24} color={colors.muted} />
              <View className="flex-1 ml-3">
                <Text className="text-base text-muted">
                  {estimates && estimates.length > 0
                    ? "No estimates awaiting your response"
                    : "No estimates yet"}
                </Text>
              </View>
              <Text className="text-sm font-semibold text-primary">View all</Text>
            </Pressable>
          )}
        </View>

        {/* Upcoming Appointments */}
        <View className="px-4 py-4 border-b border-border">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide">
              Upcoming Appointments
            </Text>
            <Pressable
              onPress={() => router.push("/portal/appointments" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <Text className="text-sm text-primary font-medium">View all</Text>
            </Pressable>
          </View>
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
        <View className="px-4 py-4 border-b border-border">
          <View className="flex-row items-center justify-between mb-3">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide">
              Service History
            </Text>
            <Pressable
              onPress={() => router.push("/portal/history" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <Text className="text-sm text-primary font-medium">View full history</Text>
            </Pressable>
          </View>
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

        {/* My Account (Phase 5) */}
        <View className="px-4 py-4">
          <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
            My Account
          </Text>
          {(
            [
              ["message.fill", "Messages", "Message the business", "/portal/messages"],
              ["person.fill", "Contact Details", "Update your name, email, phone and address", "/portal/contact"],
              ["envelope.fill", "Communications", "Quotes, invoices and reminders we've sent you", "/portal/communications"],
            ] as const
          ).map(([icon, title, subtitle, href]) => (
            <Pressable
              key={href}
              onPress={() => router.push(href as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
            >
              <View className="w-12 h-12 rounded-full bg-primary/10 items-center justify-center mr-4">
                <IconSymbol name={icon} size={24} color={colors.primary} />
              </View>
              <View className="flex-1">
                <Text className="text-base font-semibold text-foreground">{title}</Text>
                <Text className="text-sm text-muted mt-1">{subtitle}</Text>
              </View>
              <IconSymbol name="chevron.right" size={20} color={colors.muted} />
            </Pressable>
          ))}
        </View>

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
