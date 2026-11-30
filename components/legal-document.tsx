/**
 * Legal document renderer (Phase 8) — shared by /legal/privacy and
 * /legal/terms. Copy comes from lib/legal-content.ts.
 */
import { ScrollView, Text, View, Pressable } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { LEGAL_UPDATED, type LegalSection } from "@/lib/legal-content";

export function LegalDocument({ title, sections }: { title: string; sections: LegalSection[] }) {
  const router = useRouter();
  const colors = useColors();
  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <View className="flex-row items-center px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground flex-1 text-center pr-10">{title}</Text>
      </View>
      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">Last updated: {LEGAL_UPDATED}</Text>
        {sections.map((section) => (
          <View key={section.heading} className="mb-5">
            <Text className="text-base font-semibold text-foreground mb-1">{section.heading}</Text>
            <Text className="text-base text-foreground leading-6">{section.body}</Text>
          </View>
        ))}
        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
