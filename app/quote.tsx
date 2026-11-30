/**
 * Public instant-quote page (Phase 9) — routes `/quote` and
 * `/quote/<business-slug>`.
 *
 * Reachable WITHOUT logging in: the root layout exempts the "quote"
 * segment from the staff login redirect, and
 * `instantQuoteFlows.publicList` / `instantQuotes.submit` are public
 * procedures. The slug comes from the URL: the path segment
 * (`/quote/handypro-demo-co`) or the `?slug=` query param. There is NO
 * fallback business: a link without a slug shows an honest "link
 * incomplete" state instead of silently quoting for the demo business.
 *
 * The visitor picks one of the business's active flows, answers its
 * guided questions (choice / number / text), and submits. The server
 * computes the indicative range from the flow's price rules; the page
 * shows the range and a "we'll review it" state — a staff member
 * reviews every quote before anything becomes an estimate.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { isValidBusinessSlug } from "@/lib/phase8-utils";
import {
  formatMoney,
  usePublicInstantQuoteFlows,
  useSubmitInstantQuote,
  validateQuoteAnswers,
  type InstantQuoteFlow,
} from "@/lib/phase9";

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
  keyboardType?: "default" | "email-address" | "phone-pad" | "decimal-pad";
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

export default function QuoteScreen() {
  const router = useRouter();
  const colors = useColors();
  // Slug from the path (/quote/<slug>) or the query string (?slug=<slug>).
  const { slug, flow: flowParam } = useLocalSearchParams<{ slug?: string; flow?: string }>();
  const businessSlug = Array.isArray(slug) ? slug[0] : slug;
  const slugValid = isValidBusinessSlug(businessSlug);
  const flowParamId = Array.isArray(flowParam) ? flowParam[0] : flowParam;

  const [selectedFlowId, setSelectedFlowId] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [numberDrafts, setNumberDrafts] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    quoteId: number;
    indicativeLow: number;
    indicativeHigh: number;
  } | null>(null);

  const { flows, featureEnabled, isLoading, isError, error: flowsError, notFound } =
    usePublicInstantQuoteFlows(slugValid ? (businessSlug as string) : null);

  // Preselect the flow from ?flow=<id> when it names a real flow.
  useEffect(() => {
    if (flowParamId && flows.length > 0) {
      const id = parseInt(flowParamId, 10);
      if (!Number.isNaN(id) && flows.some((f) => f.id === id)) {
        setSelectedFlowId(id);
      }
    }
  }, [flowParamId, flows]);

  const selectedFlow: InstantQuoteFlow | null =
    flows.find((f) => f.id === selectedFlowId) ?? null;
  const questions = selectedFlow?.questions ?? [];

  const submitMutation = useSubmitInstantQuote();

  const pickFlow = (flowId: number) => {
    // Snapshot the choice before clearing answers (no gesture handler
    // here clears state mid-update, but the order is deliberate all
    // the same: new flow first, then a clean answer set).
    const next = flowId;
    setSelectedFlowId(next);
    setAnswers({});
    setNumberDrafts({});
    setError(null);
  };

  const handleSubmit = () => {
    if (!selectedFlow) {
      setError("Please choose what you need a quote for.");
      return;
    }
    if (!name.trim()) {
      setError("Please enter your name.");
      return;
    }
    if (!email.trim() || !email.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    const validation = validateQuoteAnswers(questions, answers);
    if (validation.length > 0) {
      setError(validation.join(" "));
      return;
    }
    setError(null);
    submitMutation.mutate(
      {
        businessSlug: businessSlug as string,
        flowId: selectedFlow.id,
        customerName: name.trim(),
        customerEmail: email.trim(),
        customerPhone: phone.trim() || undefined,
        answers,
      },
      {
        onSuccess: (r) => {
          setError(null);
          setResult({ quoteId: r.quoteId, indicativeLow: r.indicativeLow, indicativeHigh: r.indicativeHigh });
        },
        onError: (err) => {
          setError(err.message || "Something went wrong. Please try again.");
        },
      },
    );
  };

  // No slug, no quote: never guess a business.
  if (!slugValid) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>
          <View className="flex-1 items-center justify-center px-6 py-10 max-w-[560px] w-full self-center">
            <Text className="text-2xl font-bold text-foreground text-center">Quote link incomplete</Text>
            <Text className="text-base text-muted mt-3 text-center">
              This instant-quote link doesn&apos;t name a business. Please use the quote link
              from the business you want a quote from — it looks like
              /quote/your-business-name.
            </Text>
          </View>
        </ScrollView>
      </ScreenContainer>
    );
  }

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (notFound || (isError && flowsError)) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>
          <View className="flex-1 items-center justify-center px-6 py-10 max-w-[560px] w-full self-center">
            <Text className="text-2xl font-bold text-foreground text-center">Business not found</Text>
            <Text className="text-base text-muted mt-3 text-center">
              We couldn&apos;t find a business for this quote link. Please check the link and try
              again.
            </Text>
          </View>
        </ScrollView>
      </ScreenContainer>
    );
  }

  if (!featureEnabled) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>
          <View className="flex-1 items-center justify-center px-6 py-10 max-w-[560px] w-full self-center">
            <Text className="text-2xl font-bold text-foreground text-center">Instant quotes aren&apos;t available</Text>
            <Text className="text-base text-muted mt-3 text-center">
              This business isn&apos;t taking instant quotes right now. Please contact them
              directly or try the booking page instead.
            </Text>
            <Pressable
              onPress={() => router.push(`/book/${businessSlug}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-6"
            >
              <Text className="text-base text-primary font-medium">Book a service instead →</Text>
            </Pressable>
          </View>
        </ScrollView>
      </ScreenContainer>
    );
  }

  // Success state: the indicative range + "we'll review it". No
  // estimate exists yet — staff review every quote first.
  if (result !== null) {
    const single = result.indicativeLow === result.indicativeHigh;
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>
          <View className="flex-1 items-center justify-center px-6 py-10 max-w-[560px] w-full self-center">
            <View className="w-20 h-20 rounded-full bg-success/10 items-center justify-center mb-4">
              <IconSymbol name="checkmark.circle.fill" size={44} color={colors.success} />
            </View>
            <Text className="text-2xl font-bold text-foreground text-center">Your indicative quote</Text>
            <View className="bg-surface border border-border rounded-xl px-6 py-4 mt-6">
              <Text className="text-sm text-muted text-center">Indicative range</Text>
              <Text className="text-xl font-bold text-foreground text-center mt-1">
                {single
                  ? formatMoney(result.indicativeLow)
                  : `${formatMoney(result.indicativeLow)} – ${formatMoney(result.indicativeHigh)}`}
              </Text>
            </View>
            <Text className="text-base text-muted mt-4 text-center">
              This is an indicative range from the answers you gave — not a final price. Our team
              will review your request and confirm the quote by email or phone.
            </Text>
            <Text className="text-sm text-muted mt-4 text-center">
              Reference #{result.quoteId} — please keep it for your records.
            </Text>
            <Pressable
              onPress={() => router.push(`/book/${businessSlug}` as never)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-8"
            >
              <Text className="text-base text-primary font-medium">Book a service instead</Text>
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
          <Text className="text-2xl font-bold text-foreground">Get an Instant Quote</Text>
          <Text className="text-base text-muted mt-2">
            Answer a few questions and we&apos;ll give you an indicative price range straight
            away. No account needed — our team reviews every quote before confirming it.
          </Text>

          <Text className="text-sm font-medium text-foreground mt-6 mb-2">
            What do you need? <Text className="text-error">*</Text>
          </Text>
          {flows.length === 0 ? (
            <Text className="text-sm text-muted mb-4">
              No instant-quote options are available right now — please use the booking page and
              describe what you need.
            </Text>
          ) : (
            <View className="flex-row flex-wrap mb-4">
              {flows.map((flow) => {
                const selected = selectedFlowId === flow.id;
                return (
                  <Pressable
                    key={flow.id}
                    onPress={() => pickFlow(flow.id)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                      selected ? "bg-primary border-primary" : "bg-surface border-border"
                    }`}
                  >
                    <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                      {flow.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {selectedFlow ? (
            <>
              {questions.map((question) => {
                if (question.type === "choice") {
                  const current = answers[question.key];
                  return (
                    <View key={question.key} className="mb-4">
                      <Text className="text-sm font-medium text-foreground mb-2">
                        {question.label}
                        {question.required && <Text className="text-error"> *</Text>}
                      </Text>
                      <View className="flex-row flex-wrap">
                        {(question.options ?? []).map((option) => {
                          const selected = current === option.value;
                          return (
                            <Pressable
                              key={option.value}
                              onPress={() =>
                                setAnswers((prev) => ({ ...prev, [question.key]: option.value }))
                              }
                              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                              className={`px-4 py-2 rounded-full border mr-2 mb-2 ${
                                selected ? "bg-primary border-primary" : "bg-surface border-border"
                              }`}
                            >
                              <Text className={`text-sm font-medium ${selected ? "text-white" : "text-foreground"}`}>
                                {option.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  );
                }
                if (question.type === "number") {
                  return (
                    <FormField
                      key={question.key}
                      label={question.label}
                      value={numberDrafts[question.key] ?? ""}
                      onChangeText={(text) => {
                        const nextDrafts = { ...numberDrafts, [question.key]: text };
                        setNumberDrafts(nextDrafts);
                        const n = parseFloat(text);
                        setAnswers((prev) => {
                          const next = { ...prev };
                          if (text.trim() === "" || Number.isNaN(n)) delete next[question.key];
                          else next[question.key] = n;
                          return next;
                        });
                      }}
                      placeholder="Enter a number"
                      keyboardType="decimal-pad"
                      required={question.required}
                    />
                  );
                }
                return (
                  <FormField
                    key={question.key}
                    label={question.label}
                    value={typeof answers[question.key] === "string" ? (answers[question.key] as string) : ""}
                    onChangeText={(text) =>
                      setAnswers((prev) => ({ ...prev, [question.key]: text }))
                    }
                    placeholder="Your answer"
                    required={question.required}
                  />
                );
              })}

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
            </>
          ) : null}

          {error ? <Text className="mb-4 text-base text-error">{error}</Text> : null}

          <Pressable
            onPress={handleSubmit}
            disabled={submitMutation.isPending || selectedFlow === null}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary py-4 rounded-xl items-center"
          >
            {submitMutation.isPending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text className="text-white font-semibold">Get My Instant Quote</Text>
            )}
          </Pressable>

          <Pressable
            onPress={() => router.push(`/book/${businessSlug}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4 items-center"
          >
            <Text className="text-sm text-primary font-medium">
              Prefer to talk to someone? Book a service
            </Text>
          </Pressable>

          <View className="h-12" />
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}
