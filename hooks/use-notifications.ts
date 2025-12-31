import { useEffect, useRef, useCallback } from "react";
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import { trpc } from "@/lib/trpc";

// Configure notification behavior
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

interface UseNotificationsOptions {
  recipientType: "technician" | "client" | "admin";
  recipientId: number;
  onNotificationReceived?: (notification: Notifications.Notification) => void;
  onNotificationResponse?: (response: Notifications.NotificationResponse) => void;
}

export function useNotifications(options: UseNotificationsOptions) {
  const { recipientType, recipientId, onNotificationReceived, onNotificationResponse } = options;
  const notificationListener = useRef<Notifications.Subscription | null>(null);
  const responseListener = useRef<Notifications.Subscription | null>(null);

  const utils = trpc.useUtils();

  // Get notifications from server
  const { data: notifications, isLoading, refetch } = trpc.notifications.list.useQuery({
    recipientType,
    recipientId,
  });

  // Get unread count
  const { data: unreadCount } = trpc.notifications.unreadCount.useQuery({
    recipientType,
    recipientId,
  });

  // Get notification preferences
  const { data: preferences } = trpc.notificationPreferences.get.useQuery({
    recipientType,
    recipientId,
  });

  // Register push token mutation
  const registerTokenMutation = trpc.pushTokens.register.useMutation();

  // Mark notification as read
  const markReadMutation = trpc.notifications.markRead.useMutation({
    onSuccess: () => {
      utils.notifications.list.invalidate();
      utils.notifications.unreadCount.invalidate();
    },
  });

  // Mark all notifications as read
  const markAllReadMutation = trpc.notifications.markAllRead.useMutation({
    onSuccess: () => {
      utils.notifications.list.invalidate();
      utils.notifications.unreadCount.invalidate();
    },
  });

  // Delete notification
  const deleteMutation = trpc.notifications.delete.useMutation({
    onSuccess: () => {
      utils.notifications.list.invalidate();
      utils.notifications.unreadCount.invalidate();
    },
  });

  // Update preferences
  const updatePreferencesMutation = trpc.notificationPreferences.update.useMutation({
    onSuccess: () => {
      utils.notificationPreferences.get.invalidate();
    },
  });

  // Register for push notifications
  const registerForPushNotifications = useCallback(async () => {
    if (Platform.OS === "web") {
      console.log("[Notifications] Push notifications not supported on web");
      return null;
    }

    if (!Device.isDevice) {
      console.log("[Notifications] Push notifications require a physical device");
      return null;
    }

    try {
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;

      if (existingStatus !== "granted") {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== "granted") {
        console.log("[Notifications] Permission not granted");
        return null;
      }

      // Get the push token
      const tokenData = await Notifications.getExpoPushTokenAsync();

      const token = tokenData.data;

      // Register the token with our server
      await registerTokenMutation.mutateAsync({
        recipientType,
        recipientId,
        token,
        platform: Platform.OS as "ios" | "android",
      });

      // Configure Android notification channel
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync("default", {
          name: "Default",
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: "#1E3A5F",
        });
      }

      return token;
    } catch (error) {
      console.error("[Notifications] Error registering for push notifications:", error);
      return null;
    }
  }, [recipientType, recipientId, registerTokenMutation]);

  // Set up notification listeners
  useEffect(() => {
    // Register for push notifications on mount
    registerForPushNotifications();

    // Listen for incoming notifications while app is foregrounded
    notificationListener.current = Notifications.addNotificationReceivedListener((notification) => {
      console.log("[Notifications] Received:", notification);
      onNotificationReceived?.(notification);
      // Refresh the notifications list
      refetch();
    });

    // Listen for user interaction with notifications
    responseListener.current = Notifications.addNotificationResponseReceivedListener((response) => {
      console.log("[Notifications] Response:", response);
      onNotificationResponse?.(response);
    });

    return () => {
      if (notificationListener.current) {
        notificationListener.current.remove();
      }
      if (responseListener.current) {
        responseListener.current.remove();
      }
    };
  }, [registerForPushNotifications, onNotificationReceived, onNotificationResponse, refetch]);

  // Mark a single notification as read
  const markAsRead = useCallback(
    (notificationId: number) => {
      markReadMutation.mutate({ id: notificationId });
    },
    [markReadMutation]
  );

  // Mark all notifications as read
  const markAllAsRead = useCallback(() => {
    markAllReadMutation.mutate({ recipientType, recipientId });
  }, [markAllReadMutation, recipientType, recipientId]);

  // Delete a notification
  const deleteNotification = useCallback(
    (notificationId: number) => {
      deleteMutation.mutate({ id: notificationId });
    },
    [deleteMutation]
  );

  // Update notification preferences
  const updatePreferences = useCallback(
    (prefs: {
      jobAssignments?: boolean;
      appointmentReminders?: boolean;
      paymentConfirmations?: boolean;
      statusUpdates?: boolean;
      reminderHoursBefore?: number;
    }) => {
      updatePreferencesMutation.mutate({
        recipientType,
        recipientId,
        ...prefs,
      });
    },
    [updatePreferencesMutation, recipientType, recipientId]
  );

  return {
    notifications: notifications || [],
    unreadCount: unreadCount || 0,
    preferences,
    isLoading,
    refetch,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    updatePreferences,
    registerForPushNotifications,
  };
}

// Schedule a local notification (for testing or reminders)
export async function scheduleLocalNotification(params: {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  trigger?: Notifications.NotificationTriggerInput;
}) {
  const { title, body, data, trigger } = params;

  await Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      data,
      sound: true,
    },
    trigger: trigger || null, // null means immediate
  });
}

// Cancel all scheduled notifications
export async function cancelAllScheduledNotifications() {
  await Notifications.cancelAllScheduledNotificationsAsync();
}

// Get the current badge count
export async function getBadgeCount() {
  return await Notifications.getBadgeCountAsync();
}

// Set the badge count
export async function setBadgeCount(count: number) {
  await Notifications.setBadgeCountAsync(count);
}
