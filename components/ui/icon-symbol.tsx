// Fallback for using MaterialIcons on Android and web.

import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { SymbolWeight } from "expo-symbols";
import { ComponentProps } from "react";
import { type ColorValue, type StyleProp, type TextStyle } from "react-native";

type MaterialIconName = ComponentProps<typeof MaterialIcons>["name"];

/**
 * Add your SF Symbols to Material Icons mappings here.
 */
const MAPPING: Record<string, MaterialIconName> = {
  // Navigation
  "house.fill": "home",
  "person.2.fill": "people",
  "doc.text.fill": "description",
  "calendar": "calendar-today",
  "ellipsis.circle.fill": "more-horiz",
  
  // Actions
  "plus": "add",
  "plus.circle.fill": "add-circle",
  "pencil": "edit",
  "trash.fill": "delete",
  "xmark": "close",
  "checkmark": "check",
  "checkmark.circle.fill": "check-circle",
  
  // Navigation arrows
  "chevron.left": "chevron-left",
  "chevron.right": "chevron-right",
  "chevron.down": "keyboard-arrow-down",
  "chevron.up": "keyboard-arrow-up",
  "arrow.left": "arrow-back",
  "arrow.right": "arrow-forward",
  
  // Communication
  "phone.fill": "phone",
  "envelope.fill": "email",
  "message.fill": "message",
  "paperplane.fill": "send",
  
  // Location
  "location.fill": "location-on",
  "map.fill": "map",
  "pin.fill": "push-pin",
  
  // Business
  "person.fill": "person",
  "person.badge.plus": "person-add",
  "wrench.fill": "build",
  "hammer.fill": "handyman",
  "creditcard.fill": "credit-card",
  "dollarsign.circle.fill": "attach-money",
  "doc.plaintext.fill": "receipt",
  "clock.fill": "schedule",
  "bell.fill": "notifications",
  "gear": "settings",
  
  // Notification types
  "assignment": "assignment",
  "event": "event",
  "payment": "payment",
  "info": "info",
  "notifications": "notifications",
  "settings": "settings",
  "send": "send",
  
  // Status
  "exclamationmark.triangle.fill": "warning",
  "info.circle.fill": "info",
  "exclamationmark.circle.fill": "error",
  
  // Misc
  "magnifyingglass": "search",
  "link": "link",
  "line.3.horizontal.decrease.circle": "filter-list",
  "star.fill": "star",
  "chart.bar.fill": "bar-chart",
  "list.bullet": "list",
  "square.grid.2x2.fill": "grid-view",
  
  // Legacy mappings
  "chevron.left.forwardslash.chevron.right": "code",
};

type IconSymbolName = keyof typeof MAPPING;

/**
 * An icon component that uses native SF Symbols on iOS, and Material Icons on Android and web.
 */
export function IconSymbol({
  name,
  size = 24,
  color,
  style,
}: {
  name: IconSymbolName;
  size?: number;
  color: ColorValue;
  style?: StyleProp<TextStyle>;
  weight?: SymbolWeight;
}) {
  const iconName = MAPPING[name] || "help";
  // MaterialIcons takes string | OpaqueColorValue; the tab tint color is a
  // string at runtime, but RN 0.88 types it as ColorValue (nullable, and
  // possibly a processed number). Normalize once, here.
  const resolvedColor =
    typeof color === "number" ? undefined : (color ?? undefined);
  return (
    <MaterialIcons color={resolvedColor} size={size} name={iconName} style={style} />
  );
}
