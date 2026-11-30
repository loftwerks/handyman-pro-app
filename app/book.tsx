/**
 * Public online booking page (Phase 5, Phase 8) — routes `/book` and
 * `/book/<business-slug>`.
 *
 * Phase 8: booking is scoped by business slug — `booking.services` /
 * `booking.submit` REQUIRE `businessSlug` (server/routers.ts). The slug
 * comes from the URL: the path segment (`/book/handypro-demo-co`) or
 * the `?slug=` query param. There is NO fallback business: a link
 * without a slug shows an honest "link incomplete" state instead of
 * silently booking into the demo business.
 *
 * Reachable WITHOUT logging in: the root layout exempts the "book"
 * segment from the staff login redirect, and `booking.services` /
 * `booking.submit` are public procedures. No internal data is shown:
 * on success the page shows only a plain confirmation with the
 * reference number (the created lead id). Renders as a normal app
 * route on mobile too, and as a centred narrow form on web.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { BOOKING_TIME_WINDOWS, DATE_INPUT_RE } from "@/lib/phase5";
import { isValidBusinessSlug } from "@/lib/phase8-utils";

function FormField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = "default",
  multiline = false,
  required = false,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "email-address" | "phone-pad";
  multiline?: boolean;
  required?: boolean;
}) {
  const colors = useColors();
  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-foreground mb-2">
        {label}
        {required && <Text className="text-error"> *</Text>}
      </Text>
      <TextInput
        className={`bg-surface border border-border rounded-xl px-4 text-base text-foreground ${
          multiline ? "py-3 min-h-[100px]" : "py-3"
        }`}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={keyboardType}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        returnKeyType={multiline ? "default" : "done"}
      />
    </View>
  );
}

export default function BookScreen() {
  const router = useRouter();
  const colors = useColors();
  // Slug from the path (/book/<slug>) or the query string (?slug=<slug>).
  const { slug } = useLocalSearchParams<{ slug?: string }>();
  const businessSlug = Array.isArray(slug) ? slug[0] : slug;
  const slugValid = isValidBusinessSlug(businessSlug);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [serviceCategoryId, setServiceCategoryId] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [preferredDate, setPreferredDate] = useState("");
  const [preferredTimeWindow, setPreferredTimeWindow] = useState<string>("Any time");
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<number | null>(null);

  const { data: services, isLoading: servicesLoading } = trpc.booking.services.useQuery(
    { businessSlug: businessSlug ?? "" },
    { enabled: slugValid, retry: false },
  );

  const submitMutation = trpc.booking.submit.useMutation({
    onSuccess: (result) => {
      setError(null);
      setReference(result.leadId);
    },
    onError: (err) => {
      setError(err.message || "Something went wrong. Please try again.");
    },
  });

  const handleSubmit = () => {
    if (!name.trim()) {
      setError("Please enter your name.");
      return;
    }
    if (!email.trim() || !email.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (serviceCategoryId === null) {
      setError("Please choose a service.");
      return;
    }
    if (preferredDate.trim() && !DATE_INPUT_RE.test(preferredDate.trim())) {
      setError("Preferred date must be YYYY-MM-DD, e.g. 2026-12-05.");
      return;
    }
    setError(null);
    submitMutation.mutate({
      businessSlug: businessSlug as string,
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim() || undefined,
      serviceCategoryId,
      message: message.trim() || undefined,
      preferredDate: preferredDate.trim() || undefined,
      preferredTimeWindow,
    });
  };

  // No slug, no booking: never guess a business. The visitor needs a
  // link from the business (e.g. /book/handypro-demo-co).
  if (!slugValid) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>
          <View className="flex-1 items-center justify-center px-6 py-10 max-w-[560px] w-full self-center">
            <Text className="text-2xl font-bold text-foreground text-center">Booking link incomplete</Text>
            <Text className="text-base text-muted mt-3 text-center">
              This booking link doesn&apos;t name a business. Please use the booking link
              from the business you want to book with — it looks like
              /book/your-business-name.
            </Text>
          </View>
        </ScrollView>
      </ScreenContainer>
    );
  }

  // Success state: plain confirmation + reference only. No internal data.
  if (reference !== null) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>
          <View className="flex-1 items-center justify-center px-6 py-10 max-w-[560px] w-full self-center">
            <View className="w-20 h-20 rounded-full bg-success/10 items-center justify-center mb-4">
              <IconSymbol name="checkmark.circle.fill" size={44} color={colors.success} />
            </View>
            <Text className="text-2xl font-bold text-foreground text-center">Request received</Text>
            <Text className="text-base text-muted mt-3 text-center">
              Thank you, {name.trim().split(" ")[0]}. We&apos;ll be in touch soon to confirm your
              appointment.
            </Text>
            <View className="bg-surface border border-border rounded-xl px-6 py-4 mt-6">
              <Text className="text-sm text-muted text-center">Your reference number</Text>
              <Text className="text-xl font-bold text-foreground text-center mt-1">
                #{reference}
              </Text>
            </View>
            <Text className="text-sm text-muted mt-4 text-center">
              Please keep this reference for your records.
            </Text>
            <Pressable
              onPress={() => router.push("/portal" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-8"
            >
              <Text className="text-base text-primary font-medium">
                Already a customer? Sign in to the portal
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <View className="px-4 py-6 max-w-[560px] w-full self-center">
          <Text className="text-2xl font-bold text-foreground">Book a Service</Text>
          <Text className="text-base text-muted mt-2">
            Tell us what you need and when works for you. We&apos;ll confirm your appointment by
            email or phone — no account needed.
          </Text>
          <Pressable
            onPress={() => router.push(`/quote/${businessSlug}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-3"
          >
            <Text className="text-base text-primary font-medium">
              Want a price first? Get an instant quote →
            </Text>
          </Pressable>

          <View className="mt-6">
            <FormField
              label="Your name"
              value={name}
              onChangeText={setName}
              placeholder="Full name"
              required
            />
            <FormField
              label="Email"
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              keyboardType="email-address"
              required
            />
            <FormField
              label="Phone"
              value={phone}
              onChangeText={setPhone}
              placeholder="(555) 123-4567"
              keyboardType="phone-pad"
            />

            <Text className="text-sm font-medium text-foreground mb-2">
              Service <Text className="text-error">*</Text>
            </Text>
            {servicesLoading ? (
              <ActivityIndicator size="small" color={colors.primary} className="mb-4" />
            ) : services && services.length > 0 ? (
              <View className="flex-row flex-wrap mb-4">
                {services.map((service) => {
                  const selected = serviceCategoryId === service.id;
                  return (
                    <Pressable
                      key={service.id}
                      onPress={() => setServiceCategoryId(service.id)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                      className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                        selected ? "bg-primary border-primary" : "bg-surface border-border"
                      }`}
                    >
                      <Text
                        className={`text-sm font-medium ${
                          selected ? "text-white" : "text-foreground"
                        }`}
                      >
                        {service.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <Text className="text-sm text-muted mb-4">
                No services are listed right now — please describe what you need below and
                we&apos;ll get back to you.
              </Text>
            )}

            <FormField
              label="What do you need done?"
              value={message}
              onChangeText={setMessage}
              placeholder="Describe the job — e.g. fix a leaking kitchen faucet"
              multiline
            />

            <FormField
              label="Preferred date"
              value={preferredDate}
              onChangeText={setPreferredDate}
              placeholder="YYYY-MM-DD"
            />

            <Text className="text-sm font-medium text-foreground mb-2">Preferred time</Text>
            <View className="flex-row flex-wrap mb-4">
              {BOOKING_TIME_WINDOWS.map((window) => {
                const selected = preferredTimeWindow === window;
                return (
                  <Pressable
                    key={window}
                    onPress={() => setPreferredTimeWindow(window)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                      selected ? "bg-primary border-primary" : "bg-surface border-border"
                    }`}
                  >
                    <Text
                      className={`text-sm font-medium ${
                        selected ? "text-white" : "text-foreground"
                      }`}
                    >
                      {window}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {error ? <Text className="mb-4 text-base text-error">{error}</Text> : null}

            <Pressable
              onPress={handleSubmit}
              disabled={submitMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-4 rounded-xl items-center"
            >
              {submitMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Request Booking</Text>
              )}
            </Pressable>

            <Pressable
              onPress={() => router.push("/portal" as any)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-4 items-center"
            >
              <Text className="text-sm text-primary font-medium">
                Already a customer? Sign in to the portal
              </Text>
            </Pressable>
          </View>

          <View className="h-12" />
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}
