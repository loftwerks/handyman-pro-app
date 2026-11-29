import type { BottomTabBarButtonProps } from "expo-router/tabs";
import { PlatformPressable } from "@react-navigation/elements";
import * as Haptics from "expo-haptics";

export function HapticTab(props: BottomTabBarButtonProps) {
  // expo-router bundles its own react-navigation fork whose color props are
  // typed as RN ColorValue (nullable); @react-navigation/elements types
  // them as string. The values are strings at runtime — coerce the two
  // color-carrying props when handing them to PlatformPressable.
  const { pressColor, hoverEffect, ...rest } = props;
  return (
    <PlatformPressable
      {...rest}
      pressColor={typeof pressColor === "string" ? pressColor : undefined}
      hoverEffect={
        hoverEffect
          ? {
              ...hoverEffect,
              color:
                typeof hoverEffect.color === "string"
                  ? hoverEffect.color
                  : undefined,
            }
          : undefined
      }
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
