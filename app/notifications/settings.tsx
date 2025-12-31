import { useState, useEffect } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Switch,
  StyleSheet,
  Alert,
  Platform,
} from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { useNotifications, scheduleLocalNotification } from "@/hooks/use-notifications";

export default function NotificationSettingsScreen() {
  const router = useRouter();
  const colors = useColors();

  // Using admin as default for demo purposes
  const { preferences, updatePreferences, registerForPushNotifications } = useNotifications({
    recipientType: "admin",
    recipientId: 1,
  });

  const [localPrefs, setLocalPrefs] = useState({
    jobAssignments: true,
    appointmentReminders: true,
    paymentConfirmations: true,
    statusUpdates: true,
    reminderHoursBefore: 24,
  });

  useEffect(() => {
    if (preferences) {
      setLocalPrefs({
        jobAssignments: preferences.jobAssignments,
        appointmentReminders: preferences.appointmentReminders,
        paymentConfirmations: preferences.paymentConfirmations,
        statusUpdates: preferences.statusUpdates,
        reminderHoursBefore: preferences.reminderHoursBefore,
      });
    }
  }, [preferences]);

  const handleToggle = (key: keyof typeof localPrefs) => {
    if (key === "reminderHoursBefore") return;
    
    const newValue = !localPrefs[key];
    setLocalPrefs((prev) => ({ ...prev, [key]: newValue }));
    updatePreferences({ [key]: newValue });
  };

  const handleReminderTimeChange = (hours: number) => {
    setLocalPrefs((prev) => ({ ...prev, reminderHoursBefore: hours }));
    updatePreferences({ reminderHoursBefore: hours });
  };

  const handleTestNotification = async () => {
    if (Platform.OS === "web") {
      Alert.alert(
        "Not Available",
        "Push notifications are not available on web. Please test on a physical device."
      );
      return;
    }

    try {
      await scheduleLocalNotification({
        title: "Test Notification",
        body: "This is a test notification from HandyPro!",
        data: { type: "test" },
      });
      Alert.alert("Success", "Test notification sent!");
    } catch (error) {
      Alert.alert("Error", "Failed to send test notification");
    }
  };

  const handleEnablePushNotifications = async () => {
    const token = await registerForPushNotifications();
    if (token) {
      Alert.alert("Success", "Push notifications enabled!");
    } else {
      Alert.alert(
        "Permission Required",
        "Please enable notifications in your device settings to receive push notifications."
      );
    }
  };

  const reminderOptions = [
    { label: "1 hour before", value: 1 },
    { label: "2 hours before", value: 2 },
    { label: "6 hours before", value: 6 },
    { label: "12 hours before", value: 12 },
    { label: "24 hours before", value: 24 },
    { label: "48 hours before", value: 48 },
  ];

  return (
    <ScreenContainer>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backButton}
        >
          <IconSymbol name="chevron.left" size={24} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>
          Notification Settings
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView style={styles.content}>
        {/* Push Notifications Section */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
            Push Notifications
          </Text>
          <View style={[styles.card, { backgroundColor: colors.surface }]}>
            <TouchableOpacity
              style={styles.actionButton}
              onPress={handleEnablePushNotifications}
            >
              <View style={styles.actionButtonContent}>
                <IconSymbol name="notifications" size={24} color={colors.primary} />
                <View style={styles.actionButtonText}>
                  <Text style={[styles.actionButtonTitle, { color: colors.foreground }]}>
                    Enable Push Notifications
                  </Text>
                  <Text style={[styles.actionButtonSubtitle, { color: colors.muted }]}>
                    Receive notifications on your device
                  </Text>
                </View>
              </View>
              <IconSymbol name="chevron.right" size={20} color={colors.muted} />
            </TouchableOpacity>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <TouchableOpacity
              style={styles.actionButton}
              onPress={handleTestNotification}
            >
              <View style={styles.actionButtonContent}>
                <IconSymbol name="send" size={24} color={colors.primary} />
                <View style={styles.actionButtonText}>
                  <Text style={[styles.actionButtonTitle, { color: colors.foreground }]}>
                    Send Test Notification
                  </Text>
                  <Text style={[styles.actionButtonSubtitle, { color: colors.muted }]}>
                    Verify notifications are working
                  </Text>
                </View>
              </View>
              <IconSymbol name="chevron.right" size={20} color={colors.muted} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Notification Types Section */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
            Notification Types
          </Text>
          <View style={[styles.card, { backgroundColor: colors.surface }]}>
            <View style={styles.toggleRow}>
              <View style={styles.toggleContent}>
                <IconSymbol name="assignment" size={24} color="#1E3A5F" />
                <View style={styles.toggleText}>
                  <Text style={[styles.toggleTitle, { color: colors.foreground }]}>
                    Job Assignments
                  </Text>
                  <Text style={[styles.toggleSubtitle, { color: colors.muted }]}>
                    When a technician is assigned to a job
                  </Text>
                </View>
              </View>
              <Switch
                value={localPrefs.jobAssignments}
                onValueChange={() => handleToggle("jobAssignments")}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor="#fff"
              />
            </View>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <View style={styles.toggleRow}>
              <View style={styles.toggleContent}>
                <IconSymbol name="event" size={24} color="#F59E0B" />
                <View style={styles.toggleText}>
                  <Text style={[styles.toggleTitle, { color: colors.foreground }]}>
                    Appointment Reminders
                  </Text>
                  <Text style={[styles.toggleSubtitle, { color: colors.muted }]}>
                    Reminders before scheduled appointments
                  </Text>
                </View>
              </View>
              <Switch
                value={localPrefs.appointmentReminders}
                onValueChange={() => handleToggle("appointmentReminders")}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor="#fff"
              />
            </View>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <View style={styles.toggleRow}>
              <View style={styles.toggleContent}>
                <IconSymbol name="payment" size={24} color="#22C55E" />
                <View style={styles.toggleText}>
                  <Text style={[styles.toggleTitle, { color: colors.foreground }]}>
                    Payment Confirmations
                  </Text>
                  <Text style={[styles.toggleSubtitle, { color: colors.muted }]}>
                    When payments are received
                  </Text>
                </View>
              </View>
              <Switch
                value={localPrefs.paymentConfirmations}
                onValueChange={() => handleToggle("paymentConfirmations")}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor="#fff"
              />
            </View>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <View style={styles.toggleRow}>
              <View style={styles.toggleContent}>
                <IconSymbol name="info" size={24} color="#3B82F6" />
                <View style={styles.toggleText}>
                  <Text style={[styles.toggleTitle, { color: colors.foreground }]}>
                    Status Updates
                  </Text>
                  <Text style={[styles.toggleSubtitle, { color: colors.muted }]}>
                    When service request status changes
                  </Text>
                </View>
              </View>
              <Switch
                value={localPrefs.statusUpdates}
                onValueChange={() => handleToggle("statusUpdates")}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor="#fff"
              />
            </View>
          </View>
        </View>

        {/* Reminder Timing Section */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
            Reminder Timing
          </Text>
          <Text style={[styles.sectionSubtitle, { color: colors.muted }]}>
            How far in advance to send appointment reminders
          </Text>
          <View style={[styles.card, { backgroundColor: colors.surface }]}>
            {reminderOptions.map((option, index) => (
              <View key={option.value}>
                {index > 0 && (
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                )}
                <TouchableOpacity
                  style={styles.radioRow}
                  onPress={() => handleReminderTimeChange(option.value)}
                >
                  <Text style={[styles.radioLabel, { color: colors.foreground }]}>
                    {option.label}
                  </Text>
                  <View
                    style={[
                      styles.radioOuter,
                      { borderColor: colors.primary },
                      localPrefs.reminderHoursBefore === option.value && {
                        borderColor: colors.primary,
                      },
                    ]}
                  >
                    {localPrefs.reminderHoursBefore === option.value && (
                      <View
                        style={[styles.radioInner, { backgroundColor: colors.primary }]}
                      />
                    )}
                  </View>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        </View>

        {/* Info Section */}
        <View style={styles.infoSection}>
          <IconSymbol name="info" size={20} color={colors.muted} />
          <Text style={[styles.infoText, { color: colors.muted }]}>
            Notification preferences are synced across all your devices. Push notifications
            require permission and may not be available on all platforms.
          </Text>
        </View>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backButton: {
    padding: 4,
    marginRight: 8,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "700",
    flex: 1,
  },
  headerSpacer: {
    width: 32,
  },
  content: {
    flex: 1,
  },
  section: {
    padding: 16,
    paddingBottom: 0,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    marginBottom: 4,
  },
  sectionSubtitle: {
    fontSize: 14,
    marginBottom: 12,
  },
  card: {
    borderRadius: 12,
    overflow: "hidden",
    marginTop: 8,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
  },
  actionButtonContent: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  actionButtonText: {
    marginLeft: 12,
    flex: 1,
  },
  actionButtonTitle: {
    fontSize: 16,
    fontWeight: "500",
  },
  actionButtonSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  divider: {
    height: 1,
    marginLeft: 52,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
  },
  toggleContent: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    marginRight: 12,
  },
  toggleText: {
    marginLeft: 12,
    flex: 1,
  },
  toggleTitle: {
    fontSize: 16,
    fontWeight: "500",
  },
  toggleSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  radioRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
  },
  radioLabel: {
    fontSize: 16,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  radioInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  infoSection: {
    flexDirection: "row",
    padding: 16,
    gap: 12,
    alignItems: "flex-start",
  },
  infoText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
});
