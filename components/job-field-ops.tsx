/**
 * Field-operations section for the job detail screen (Phase 3):
 * time tracking, job photos, checklists, signature capture, and the
 * gated "Mark complete" flow.
 *
 * Server gate (enforced by requests.update): completing a job is
 * rejected unless all REQUIRED checklist items are done and a
 * signature exists. The server's rejection message is surfaced
 * verbatim in an alert, and the section also shows the blockers
 * up front so the technician is not surprised.
 */
import { useState } from "react";
import {
  Alert,
  Image,
  Modal,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";

import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import {
  TIME_STATE_LABELS,
  formatMinutes,
  photoUrl,
  useChecklist,
  useChecklistMutations,
  useClockMutations,
  useJobPhotoMutations,
  useJobPhotos,
  useJobSignature,
  useSignatureMutations,
  useTimeSummary,
  type PhotoStage,
} from "@/lib/field-ops";
import { SignaturePad, SavedSignature } from "@/components/signature-pad";

const STAGES: { key: PhotoStage; label: string }[] = [
  { key: "before", label: "Before" },
  { key: "during", label: "During" },
  { key: "after", label: "After" },
];

function SectionTitle({ children }: { children: string }) {
  return (
    <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
      {children}
    </Text>
  );
}

interface JobFieldOpsProps {
  jobId: number;
  jobStatus: string;
  onCompleted: () => void;
}

export function JobFieldOps({ jobId, jobStatus, onCompleted }: JobFieldOpsProps) {
  const colors = useColors();
  const utils = trpc.useUtils();

  // --- Time tracking ---
  const { summary, isLoading: timeLoading, refetch: refetchTime } = useTimeSummary(jobId);
  // Backend shape: listByJob -> { entries, currentState, totalMinutes }.
  const timeState = summary?.currentState ?? "not_started";
  const totalMinutes = summary?.totalMinutes ?? 0;
  const timeEntryCount = summary?.entries.length ?? 0;

  // Photo removal is admin-only on the server (403 for technicians),
  // so the delete affordance is only shown to admins.
  const me = trpc.auth.me.useQuery();
  const canDeletePhotos = me.data?.role === "admin";
  const clock = useClockMutations();
  const [note, setNote] = useState("");

  // --- Checklists ---
  const { items: checklist, refetch: refetchChecklist } = useChecklist(jobId);
  const checklistMut = useChecklistMutations();
  const [newLabel, setNewLabel] = useState("");
  const [newRequired, setNewRequired] = useState(false);

  // --- Photos ---
  const { photos, refetch: refetchPhotos } = useJobPhotos(jobId);
  const photoMut = useJobPhotoMutations();
  const [stage, setStage] = useState<PhotoStage>("before");
  const [caption, setCaption] = useState("");
  const [uploading, setUploading] = useState(false);
  const [viewerPhoto, setViewerPhoto] = useState<{ url: string; caption: string | null; stage: string } | null>(null);

  // --- Signature ---
  const { signature, refetch: refetchSignature } = useJobSignature(jobId);
  const sigMut = useSignatureMutations();
  const [signerName, setSignerName] = useState("");
  const [replacingSignature, setReplacingSignature] = useState(false);

  // --- Completion ---
  const updateMutation = trpc.requests.update.useMutation({
    onSuccess: () => {
      utils.requests.get.invalidate({ id: jobId });
      utils.requests.list.invalidate();
      utils.dashboard.stats.invalidate();
      utils.dashboard.todayJobs.invalidate();
      Alert.alert(
        "Job Completed",
        `Time tracked: ${formatMinutes(totalMinutes)} across ${timeEntryCount} entr${timeEntryCount === 1 ? "y" : "ies"}\nPhotos: ${photos.length}\nSigned by: ${(signature?.signerName ?? signerName) || "—"}${completionNotes ? `\nNotes: ${completionNotes}` : ""}`
      );
      onCompleted();
    },
    onError: (error) => {
      // Server gate message (missing required checklist / signature).
      Alert.alert("Cannot Complete Job", error.message || "The server rejected the completion.");
    },
  });
  const [completionNotes, setCompletionNotes] = useState("");

  const refetchAll = () => {
    void refetchTime();
    void refetchChecklist();
    void refetchPhotos();
    void refetchSignature();
  };

  const clockBusy =
    clock.clockIn.isPending || clock.pause.isPending || clock.resume.isPending || clock.clockOut.isPending;

  const handleClock = (action: "clockIn" | "pause" | "resume" | "clockOut") => {
    const input = { jobId, ...(note.trim() ? { note: note.trim() } : {}) };
    clock[action].mutate(input, {
      onSuccess: () => {
        setNote("");
        void refetchTime();
      },
      onError: (error) => Alert.alert("Time Tracking Error", error.message),
    });
  };

  // --- Photos: pick + upload as base64 ---
  const pickPhoto = async (fromCamera: boolean) => {
    try {
      const perm = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Permission Needed", "Allow photo access to add job photos.");
        return;
      }
      const result = fromCamera
        ? await ImagePicker.launchCameraAsync({
            quality: 0.7,
            base64: true,
            exif: false,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ["images"],
            quality: 0.7,
            base64: true,
            exif: false,
          });
      if (result.canceled || !result.assets?.[0]?.base64) return;
      const asset = result.assets[0];
      const base64 = asset.base64;
      if (!base64) return;
      setUploading(true);
      await photoMut.add.mutateAsync({
        jobId,
        base64,
        contentType: asset.mimeType ?? "image/jpeg",
        caption: caption.trim() || undefined,
        stage,
      });
      setCaption("");
      void refetchPhotos();
    } catch (error) {
      Alert.alert("Photo Upload Failed", error instanceof Error ? error.message : "Unknown error");
    } finally {
      setUploading(false);
    }
  };

  const deletePhoto = (photoId: number) => {
    Alert.alert("Delete Photo", "Remove this photo from the job?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          photoMut.remove.mutate(
            { id: photoId },
            {
              onSuccess: () => void refetchPhotos(),
              onError: (error) => Alert.alert("Error", error.message),
            }
          );
        },
      },
    ]);
  };

  // --- Completion blockers (client-side mirror of the server gate) ---
  const undoneRequired = checklist.filter((c) => c.required && !c.done);
  const blockers: string[] = [];
  if (undoneRequired.length > 0) {
    blockers.push(
      `${undoneRequired.length} required checklist item${undoneRequired.length === 1 ? " is" : "s are"} not done: ${undoneRequired.map((c) => c.label).join(", ")}`
    );
  }
  if (!signature) blockers.push("No customer signature captured yet");
  const isCompleted = jobStatus === "completed";

  const handleMarkComplete = () => {
    if (blockers.length > 0) {
      Alert.alert(
        "Cannot Complete Job Yet",
        blockers.join("\n\n") +
          "\n\nThe server will also reject completion until these are resolved."
      );
      return;
    }
    Alert.alert("Mark Job Complete", "This will mark the job completed. Continue?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Complete",
        onPress: () =>
          updateMutation.mutate({
            id: jobId,
            status: "completed",
            ...(completionNotes.trim() ? { completionNotes: completionNotes.trim() } : {}),
          }),
      },
    ]);
  };

  return (
    <View>
      {/* ---------------- Time Tracking ---------------- */}
      <View className="px-4 py-4 border-b border-border">
        <SectionTitle>Time Tracking</SectionTitle>
        {timeLoading ? (
          <Text className="text-sm text-muted">Loading time…</Text>
        ) : (
          <>
            <View className="flex-row items-center justify-between">
              <View
                style={{
                  backgroundColor:
                    (timeState === "clocked_in" ? colors.success : colors.primary) + "20",
                }}
                className="px-3 py-1 rounded-full"
              >
                <Text
                  style={{
                    color: timeState === "clocked_in" ? colors.success : colors.primary,
                  }}
                  className="text-sm font-semibold"
                >
                  {TIME_STATE_LABELS[timeState]}
                </Text>
              </View>
              <Text className="text-base font-bold text-foreground">
                Total: {formatMinutes(totalMinutes)}
              </Text>
            </View>
            {timeEntryCount > 0 && (
              <Text className="text-sm text-muted mt-2">
                {timeEntryCount} entr{timeEntryCount === 1 ? "y" : "ies"}
              </Text>
            )}
          </>
        )}

        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="Note (optional)"
          placeholderTextColor={colors.muted}
          className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mt-3"
        />
        <View className="flex-row gap-2 mt-3">
          {(timeState === "not_started" || timeState === "clocked_out") && (
            <Pressable
              onPress={() => handleClock("clockIn")}
              disabled={clockBusy}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="flex-1 bg-primary py-3 rounded-xl items-center"
            >
              <Text className="text-white font-semibold">Clock In</Text>
            </Pressable>
          )}
          {timeState === "clocked_in" && (
            <>
              <Pressable
                onPress={() => handleClock("pause")}
                disabled={clockBusy}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-1 bg-warning/10 py-3 rounded-xl items-center"
              >
                <Text className="font-semibold" style={{ color: colors.warning }}>Pause</Text>
              </Pressable>
              <Pressable
                onPress={() => handleClock("clockOut")}
                disabled={clockBusy}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-1 bg-success py-3 rounded-xl items-center"
              >
                <Text className="text-white font-semibold">Clock Out</Text>
              </Pressable>
            </>
          )}
          {timeState === "paused" && (
            <>
              <Pressable
                onPress={() => handleClock("resume")}
                disabled={clockBusy}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-1 bg-primary py-3 rounded-xl items-center"
              >
                <Text className="text-white font-semibold">Resume</Text>
              </Pressable>
              <Pressable
                onPress={() => handleClock("clockOut")}
                disabled={clockBusy}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-1 bg-success py-3 rounded-xl items-center"
              >
                <Text className="text-white font-semibold">Clock Out</Text>
              </Pressable>
            </>
          )}
        </View>
      </View>

      {/* ---------------- Photos ---------------- */}
      <View className="px-4 py-4 border-b border-border">
        <SectionTitle>Job Photos</SectionTitle>

        <View className="flex-row gap-2 mb-3">
          {STAGES.map((s) => (
            <Pressable
              key={s.key}
              onPress={() => setStage(s.key)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`px-4 py-2 rounded-full ${
                stage === s.key ? "bg-primary" : "bg-surface border border-border"
              }`}
            >
              <Text className={`text-sm font-medium ${stage === s.key ? "text-white" : "text-foreground"}`}>
                {s.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <TextInput
          value={caption}
          onChangeText={setCaption}
          placeholder="Caption (optional)"
          placeholderTextColor={colors.muted}
          className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
        />
        <View className="flex-row gap-2 mt-3">
          <Pressable
            onPress={() => void pickPhoto(true)}
            disabled={uploading}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-1 bg-primary py-3 rounded-xl items-center"
          >
            <Text className="text-white font-semibold">{uploading ? "Uploading…" : "Take Photo"}</Text>
          </Pressable>
          <Pressable
            onPress={() => void pickPhoto(false)}
            disabled={uploading}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="flex-1 bg-surface border border-border py-3 rounded-xl items-center"
          >
            <Text className="text-foreground font-semibold">From Library</Text>
          </Pressable>
        </View>

        {photos.length === 0 ? (
          <Text className="text-sm text-muted mt-3">No photos yet.</Text>
        ) : (
          <View className="flex-row flex-wrap gap-2 mt-3">
            {photos.map((photo) => {
              const url = photoUrl(photo);
              return (
                <Pressable
                  key={photo.id}
                  onPress={() =>
                    url && setViewerPhoto({ url, caption: photo.caption, stage: photo.stage })
                  }
                  onLongPress={canDeletePhotos ? () => deletePhoto(photo.id) : undefined}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  className="w-[31%] aspect-square rounded-xl overflow-hidden bg-surface border border-border"
                >
                  {url ? (
                    <Image source={{ uri: url }} className="w-full h-full" resizeMode="cover" />
                  ) : (
                    <View className="flex-1 items-center justify-center">
                      <Text className="text-xs text-muted">No preview</Text>
                    </View>
                  )}
                  <View className="absolute bottom-0 left-0 right-0 bg-black/50 px-2 py-1">
                    <Text className="text-xs text-white font-medium capitalize">{photo.stage}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
        {photos.length > 0 && (
          <Text className="text-xs text-muted mt-2">
            Tap a photo to view full size.
            {canDeletePhotos ? " Long-press to delete." : " Only admins can delete photos."}
          </Text>
        )}

        <Modal visible={viewerPhoto !== null} transparent animationType="fade">
          <Pressable
            onPress={() => setViewerPhoto(null)}
            className="flex-1 bg-black/90 items-center justify-center p-4"
          >
            {viewerPhoto && (
              <View className="w-full">
                <Image
                  source={{ uri: viewerPhoto.url }}
                  className="w-full aspect-square rounded-xl"
                  resizeMode="contain"
                />
                <Text className="text-white text-center mt-3 capitalize">{viewerPhoto.stage}</Text>
                {viewerPhoto.caption && (
                  <Text className="text-white/80 text-center mt-1">{viewerPhoto.caption}</Text>
                )}
                <Text className="text-white/60 text-center mt-2 text-sm">Tap anywhere to close</Text>
              </View>
            )}
          </Pressable>
        </Modal>
      </View>

      {/* ---------------- Checklists ---------------- */}
      <View className="px-4 py-4 border-b border-border">
        <SectionTitle>Checklist</SectionTitle>
        {checklist.length === 0 ? (
          <Text className="text-sm text-muted">No checklist items yet. Add the first one below.</Text>
        ) : (
          checklist.map((item) => (
            <View key={item.id} className="flex-row items-center py-2 border-b border-border">
              <Pressable
                onPress={() =>
                  checklistMut.toggle.mutate(
                    { id: item.id, done: !item.done },
                    {
                      onSuccess: () => void refetchChecklist(),
                      onError: (error) => Alert.alert("Error", error.message),
                    }
                  )
                }
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="flex-row items-center flex-1"
              >
                <View
                  style={{
                    backgroundColor: item.done ? colors.success : "transparent",
                    borderColor: item.done ? colors.success : colors.muted,
                  }}
                  className="w-6 h-6 rounded-md border-2 items-center justify-center mr-3"
                >
                  {item.done && <Text className="text-white text-sm font-bold">✓</Text>}
                </View>
                <Text
                  className={`flex-1 text-base ${
                    item.done ? "text-muted line-through" : "text-foreground"
                  }`}
                >
                  {item.label}
                </Text>
              </Pressable>
              {item.required && (
                <View className="bg-warning/10 px-2 py-1 rounded-full ml-2">
                  <Text className="text-xs font-semibold" style={{ color: colors.warning }}>
                    Required
                  </Text>
                </View>
              )}
              <Pressable
                onPress={() =>
                  Alert.alert("Remove Item", `Remove "${item.label}"?`, [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Remove",
                      style: "destructive",
                      onPress: () =>
                        checklistMut.remove.mutate(
                          { id: item.id },
                          {
                            onSuccess: () => void refetchChecklist(),
                            onError: (error) => Alert.alert("Error", error.message),
                          }
                        ),
                    },
                  ])
                }
                className="ml-2 px-2"
              >
                <Text className="text-error text-lg">×</Text>
              </Pressable>
            </View>
          ))
        )}

        <View className="flex-row gap-2 mt-3">
          <TextInput
            value={newLabel}
            onChangeText={setNewLabel}
            placeholder="New checklist item"
            placeholderTextColor={colors.muted}
            className="flex-1 bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
          />
          <Pressable
            onPress={() => setNewRequired((v) => !v)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className={`px-3 py-3 rounded-xl border ${
              newRequired ? "bg-warning/10 border-warning" : "bg-surface border-border"
            }`}
          >
            <Text className="text-sm font-medium" style={{ color: newRequired ? colors.warning : colors.foreground }}>
              Required
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              if (!newLabel.trim()) return;
              checklistMut.add.mutate(
                { jobId, label: newLabel.trim(), required: newRequired },
                {
                  onSuccess: () => {
                    setNewLabel("");
                    setNewRequired(false);
                    void refetchChecklist();
                  },
                  onError: (error) => Alert.alert("Error", error.message),
                }
              );
            }}
            disabled={!newLabel.trim() || checklistMut.add.isPending}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="bg-primary px-4 rounded-xl items-center justify-center"
          >
            <Text className="text-white font-semibold">Add</Text>
          </Pressable>
        </View>
      </View>

      {/* ---------------- Signature ---------------- */}
      <View className="px-4 py-4 border-b border-border">
        <SectionTitle>Customer Signature</SectionTitle>
        {signature && !replacingSignature ? (
          <>
            <SavedSignature
              pathData={signature.signatureData}
              signerName={signature.signerName}
              signedAt={signature.signedAt}
            />
            <Pressable
              onPress={() => setReplacingSignature(true)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="mt-3 bg-surface border border-border py-3 rounded-xl items-center"
            >
              <Text className="text-foreground font-semibold">Replace Signature</Text>
            </Pressable>
          </>
        ) : (
          <>
            <TextInput
              value={signerName}
              onChangeText={setSignerName}
              placeholder="Signer name (customer)"
              placeholderTextColor={colors.muted}
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
            />
            <SignaturePad
              saving={sigMut.capture.isPending}
              onSave={(pathData) => {
                if (!signerName.trim()) {
                  Alert.alert("Signer Name Required", "Enter the customer's name before saving the signature.");
                  return;
                }
                sigMut.capture.mutate(
                  { jobId, signerName: signerName.trim(), signatureData: pathData },
                  {
                    onSuccess: () => {
                      setReplacingSignature(false);
                      void refetchSignature();
                    },
                    onError: (error) => Alert.alert("Error", error.message),
                  }
                );
              }}
            />
          </>
        )}
      </View>

      {/* ---------------- Completion ---------------- */}
      <View className="px-4 py-4 border-b border-border">
        <SectionTitle>Complete Job</SectionTitle>
        {blockers.length > 0 && !isCompleted && (
          <View className="bg-warning/10 rounded-xl p-4 border border-warning/30 mb-3">
            <Text className="text-sm font-semibold" style={{ color: colors.warning }}>
              Completion is blocked:
            </Text>
            {blockers.map((b) => (
              <Text key={b} className="text-sm text-foreground mt-1">
                • {b}
              </Text>
            ))}
          </View>
        )}
        {isCompleted && (
          <View className="bg-success/10 rounded-xl p-4 border border-success/30 mb-3">
            <Text className="text-sm font-semibold" style={{ color: colors.success }}>
              Job completed · {formatMinutes(totalMinutes)} tracked · {photos.length} photo
              {photos.length === 1 ? "" : "s"}
              {signature ? ` · signed by ${signature.signerName}` : ""}
            </Text>
          </View>
        )}
        {!isCompleted && (
          <>
            <TextInput
              value={completionNotes}
              onChangeText={setCompletionNotes}
              placeholder="Completion notes (optional)"
              placeholderTextColor={colors.muted}
              multiline
              className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
            />
            <Pressable
              onPress={handleMarkComplete}
              disabled={updateMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-success py-4 rounded-xl items-center"
            >
              <Text className="text-white font-semibold">
                {updateMutation.isPending ? "Completing…" : "Mark Complete"}
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}
