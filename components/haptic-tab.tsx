import type { BottomTabBarButtonProps } from "expo-router/tabs";
import { Pressable } from "react-native";
import * as Haptics from "expo-haptics";

export function HapticTab(props: Omit<BottomTabBarButtonProps, "ref">) {
  // Do NOT use PlatformPressable from @react-navigation/elements here.
  // In SDK 58 expo-router vendors its own react-navigation fork
  // (expo-router/build/react-navigation/*) with its own ThemeContext, and
  // the tab navigator provides the theme through that fork. The top-level
  // @react-navigation/elements PlatformPressable reads useTheme from the
  // top-level @react-navigation/core, whose ThemeContext has no provider
  // above the tabs — it throws "Couldn't find a theme" on launch.
  // react-native's Pressable reads no navigation theme, so it cannot hit
  // the mismatch. Map the PlatformPressable-only props by hand:
  // pressColor -> android_ripple color, pressOpacity -> pressed opacity,
  // hoverEffect/href are web-only and dropped. "ref" is omitted too: the
  // vendored PlatformPressable types it as Ref of the component itself
  // (unusable), and BottomTabItem never passes a ref to the button.
  const { pressColor, hoverEffect, href, pressOpacity, android_ripple, style, ...rest } =
    props;
  void hoverEffect;
  void href;
  return (
    <Pressable
      {...rest}
      android_ripple={{
        ...android_ripple,
        ...(pressColor != null ? { color: pressColor } : null),
      }}
      style={({ pressed }) => [
        style,
        pressed && pressOpacity != null && pressOpacity !== 1
          ? { opacity: pressOpacity }
          : null,
      ]}
      onPressIn={(ev) => {
        if (process.env.EXPO_OS === "ios") {
          // Add a soft haptic feedback when pressing down on the tabs.
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        }
        props.onPressIn?.(ev);
      }}
    />
  );
}
