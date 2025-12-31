// Fallback for using MaterialIcons on Android and web.

import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { SymbolWeight, SymbolViewProps } from "expo-symbols";
import { ComponentProps } from "react";
import { OpaqueColorValue, type StyleProp, type TextStyle } from "react-native";

type IconMapping = Record<SymbolViewProps["name"], ComponentProps<typeof MaterialIcons>["name"]>;
type IconSymbolName = keyof typeof MAPPING;

/**
 * Add your SF Symbols to Material Icons mappings here.
 */
const MAPPING = {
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
  
  // Status
  "exclamationmark.triangle.fill": "warning",
  "info.circle.fill": "info",
  "exclamationmark.circle.fill": "error",
  
  // Misc
  "magnifyingglass": "search",
  "line.3.horizontal.decrease.circle": "filter-list",
  "star.fill": "star",
  "chart.bar.fill": "bar-chart",
  "list.bullet": "list",
  "square.grid.2x2.fill": "grid-view",
  
  // Legacy mappings
  "chevron.left.forwardslash.chevron.right": "code",
} as IconMapping;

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
  color: string | OpaqueColorValue;
  style?: StyleProp<TextStyle>;
  weight?: SymbolWeight;
}) {
  return <MaterialIcons color={color} size={size} name={MAPPING[name]} style={style} />;
}
