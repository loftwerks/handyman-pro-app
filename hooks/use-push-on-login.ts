/**
 * Push registration on login (Phase 3).
 *
 * The permission prompt used to fire only when the Notifications screen
 * opened (useNotifications is mounted there). This hook runs on the
 * dashboard instead — i.e. right after login — and registers the push
 * token once per session for the logged-in staff user.
 *
 * Recipient derivation mirrors app/notifications/index.tsx, but with
 * the REAL user instead of its hardcoded admin/1: admins register as
 * ("admin", user.id); technicians register as ("technician",
 * linked-technician-id). A technician with no linked record is skipped
 * (there is no valid recipientId to register). The server also enforces
 * this for non-admins (pushTokens.register overrides with the caller's
 * own recipient), so a wrong client-side guess cannot register someone
 * else's token.
 *
 * Session guard: a module-level Set keyed by recipient, so navigating
 * away from the dashboard and back never re-prompts. Remote push
 * cannot be tested in Expo Go (removed in SDK 53) — this is verified
 * by code inspection + typecheck + bundle build, not by expecting a
 * device token.
 */
import { useEffect, useMemo, useRef } from "react";
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";

import { trpc } from "@/lib/trpc";

const attemptedRecipients = new Set<string>();

export function usePushOnLogin() {
  const me = trpc.auth.me.useQuery();
  const technicians = trpc.technicians.list.useQuery(undefined, { enabled: !!me.data });
  const registerToken = trpc.pushTokens.register.useMutation();
  const registerTokenRef = useRef(registerToken);
  registerTokenRef.current = registerToken;

  const recipient = useMemo(() => {
    if (!me.data) return undefined; // still loading
    if (me.data.role === "technician") {
      const tech = technicians.data?.find((t) => t.userId === me.data?.id);
      if (technicians.isLoading) return undefined;
      if (!tech) return null; // no linked record — cannot register
      return { recipientType: "technician" as const, recipientId: tech.id };
    }
    // Admins (and any other staff role) register under their user id.
    return { recipientType: "admin" as const, recipientId: me.data.id };
  }, [me.data, technicians.data, technicians.isLoading]);

  useEffect(() => {
    if (!recipient) return;
    const key = `${recipient.recipientType}:${recipient.recipientId}`;
    if (attemptedRecipients.has(key)) return;
    attemptedRecipients.add(key);

    const run = async () => {
      if (Platform.OS === "web") return;
      if (!Device.isDevice) {
        console.log("[PushOnLogin] No physical device — skipping push registration");
        return;
      }
      try {
        const { status: existing } = await Notifications.getPermissionsAsync();
        let finalStatus = existing;
        if (existing !== "granted") {
          const { status } = await Notifications.requestPermissionsAsync();
          finalStatus = status;
        }
        if (finalStatus !== "granted") {
          console.log("[PushOnLogin] Push permission not granted");
          return;
        }
        const tokenData = await Notifications.getExpoPushTokenAsync();
        await registerTokenRef.current.mutateAsync({
          recipientType: recipient.recipientType,
          recipientId: recipient.recipientId,
          token: tokenData.data,
          platform: Platform.OS as "ios" | "android",
        });
        if (Platform.OS === "android") {
          await Notifications.setNotificationChannelAsync("default", {
            name: "Default",
            importance: Notifications.AndroidImportance.MAX,
            vibrationPattern: [0, 250, 250, 250],
            lightColor: "#1E3A5F",
          });
        }
        console.log("[PushOnLogin] Push token registered");
      } catch (error) {
        console.error("[PushOnLogin] Push registration failed:", error);
      }
    };

    void run();
  }, [recipient]);
}
