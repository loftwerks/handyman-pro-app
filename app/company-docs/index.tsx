/**
 * Company documents library (Phase 10B) — route `/company-docs`.
 * More menu entry (all staff).
 *
 * List by kind with expiry dates highlighted when within 30 days (or
 * expired), add/edit (kind, title, expiry, metadata fields per kind —
 * past project: client/value/year/description; reference:
 * name/phone/email/company), and optional file attach by pasting text
 * content (uploaded as .txt via companyDocs.create with fileBase64 —
 * the same base64 pattern as bidDocs.upload).
 *
 * HONESTY: rows without a file are labelled "Metadata only — no file
 * attached", never claimed to have a file. No file picker exists in
 * the app (expo-document-picker is not a dependency), so PDF files
 * cannot be picked from the device.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { trpc } from "@/lib/trpc";
import { isBusinessAdmin, useMe } from "@/lib/phase8";
import {
  COMPANY_DOCUMENT_KINDS,
  companyDocKindLabel,
  companyDocMetadataFields,
  companyDocMetadataFieldLabel,
  companyDocMetadataValue,
  companyDocExpiry,
  companyDocExpiryLabel,
  companyDocFileLabel,
  encodeTextToBase64,
  validateCompanyDocForm,
  useCompanyDocuments,
  useCreateCompanyDocument,
  useUpdateCompanyDocument,
  useDeleteCompanyDocument,
  type CompanyDocument,
  type CompanyDocumentKind,
} from "@/lib/phase10b";

function formatExpiryDate(expiresAt: Date | string | null): string {
  if (!expiresAt) return "—";
  const d = new Date(expiresAt);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString();
}

export default function CompanyDocumentsScreen() {
  const router = useRouter();
  const colors = useColors();
  const utils = trpc.useUtils();
  const { role } = useMe();
  const isAdmin = isBusinessAdmin(role);

  const { documents, isLoading, refetch } = useCompanyDocuments();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  // Add form.
  const [kind, setKind] = useState<CompanyDocumentKind>("license");
  const [title, setTitle] = useState("");
  const [expiresAtText, setExpiresAtText] = useState("");
  const [metadataValues, setMetadataValues] = useState<Record<string, string>>({});
  const [fileText, setFileText] = useState("");

  // Edit form (per expanded row).
  const [editTitle, setEditTitle] = useState("");
  const [editExpiresAtText, setEditExpiresAtText] = useState("");
  const [editMetadataValues, setEditMetadataValues] = useState<Record<string, string>>({});

  const createMutation = useCreateCompanyDocument();
  const updateMutation = useUpdateCompanyDocument();
  const deleteMutation = useDeleteCompanyDocument();

  const invalidate = () => {
    void refetch();
    void utils.companyDocs.list.invalidate();
  };

  const metadataFields = companyDocMetadataFields(kind);

  const buildMetadata = (values: Record<string, string>): Record<string, unknown> | null => {
    const out: Record<string, unknown> = {};
    let any = false;
    for (const [field, text] of Object.entries(values)) {
      const trimmed = text.trim();
      if (trimmed.length > 0) {
        out[field] = field === "value" || field === "year" ? Number(trimmed) || trimmed : trimmed;
        any = true;
      }
    }
    return any ? out : null;
  };

  const handleCreate = () => {
    const errors = validateCompanyDocForm({ kind, title, expiresAtText });
    if (errors.length > 0) {
      setError(errors.join(" "));
      return;
    }
    setError(null);
    const fileName = fileText.trim() ? `${title.trim() || kind}.txt` : null;
    createMutation.mutate(
      {
        kind,
        title: title.trim(),
        expiresAt: expiresAtText.trim() ? new Date(expiresAtText.trim()) : null,
        metadata: buildMetadata(metadataValues),
        ...(fileText.trim()
          ? {
              fileName,
              fileBase64: encodeTextToBase64(fileText),
              contentType: "text/plain",
            }
          : {}),
      },
      {
        onSuccess: (doc) => {
          setNotice(
            doc.storageKey
              ? `Added ${doc.title} with a file attached.`
              : `Added ${doc.title} (metadata only — no file attached).`,
          );
          setTitle("");
          setExpiresAtText("");
          setMetadataValues({});
          setFileText("");
          setShowAdd(false);
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not add the company document."),
      },
    );
  };

  const openRow = (doc: CompanyDocument) => {
    if (expandedId === doc.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(doc.id);
    setEditTitle(doc.title);
    setEditExpiresAtText(doc.expiresAt ? new Date(doc.expiresAt).toISOString().slice(0, 10) : "");
    const meta = (doc.metadata ?? {}) as Record<string, unknown>;
    const next: Record<string, string> = {};
    for (const field of companyDocMetadataFields(doc.kind)) {
      const v = meta[field];
      next[field] = v === null || v === undefined ? "" : String(v);
    }
    setEditMetadataValues(next);
  };

  const handleSaveEdit = (doc: CompanyDocument) => {
    if (editTitle.trim().length === 0) {
      setError("Title is required.");
      return;
    }
    const expiresAt = editExpiresAtText.trim() ? new Date(editExpiresAtText.trim()) : null;
    if (expiresAt !== null && Number.isNaN(expiresAt.getTime())) {
      setError("Expiry date is not a valid date.");
      return;
    }
    setError(null);
    updateMutation.mutate(
      {
        id: doc.id,
        title: editTitle.trim(),
        expiresAt,
        metadata: buildMetadata(editMetadataValues),
      },
      {
        onSuccess: () => {
          setNotice("Company document updated.");
          invalidate();
        },
        onError: (err) => setError(err.message || "Could not update the company document."),
      },
    );
  };

  const grouped = COMPANY_DOCUMENT_KINDS.map((k) => ({
    kind: k,
    docs: documents.filter((d) => d.kind === k),
  })).filter((g) => g.docs.length > 0);

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground">Company Documents</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-sm text-muted mb-4">
          Reusable documents for bids: licenses, insurance, bond letters, W-9s, past projects and
          references. Bid forms fill from these, and packet completeness checks for them.
        </Text>

        {isLoading ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : documents.length === 0 ? (
          <Text className="text-sm text-muted mb-4">No company documents yet.</Text>
        ) : (
          grouped.map((group) => (
            <View key={group.kind} className="mb-4">
              <Text className="text-base font-semibold text-foreground mb-2">
                {companyDocKindLabel(group.kind)}
              </Text>
              {group.docs.map((doc) => {
                const expiry = companyDocExpiry(doc.expiresAt);
                const expanded = expandedId === doc.id;
                const meta = (doc.metadata ?? {}) as Record<string, unknown>;
                return (
                  <View key={doc.id} className="bg-surface rounded-xl p-4 border border-border mb-2">
                    <Pressable onPress={() => openRow(doc)} style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}>
                      <Text className="text-base font-medium text-foreground">{doc.title}</Text>
                      <Text
                        className="text-sm mt-1"
                        style={{
                          color:
                            expiry === "expired"
                              ? colors.error
                              : expiry === "expiring_soon"
                                ? colors.warning
                                : colors.muted,
                          fontWeight: expiry === "ok" || expiry === "no_expiry" ? "normal" : "600",
                        }}
                      >
                        Expires: {formatExpiryDate(doc.expiresAt)}
                        {expiry === "expired" ? " — expired" : expiry === "expiring_soon" ? ` — ${companyDocExpiryLabel(expiry)}` : ""}
                      </Text>
                      <Text className="text-sm text-muted mt-1">{companyDocFileLabel(doc.storageKey, doc.fileName)}</Text>
                      {companyDocMetadataFields(doc.kind).map((field) => (
                        <Text key={field} className="text-sm text-muted">
                          {companyDocMetadataFieldLabel(field)}: {companyDocMetadataValue(meta, field)}
                        </Text>
                      ))}
                    </Pressable>
                    {expanded ? (
                      <View className="mt-3 border-t border-border pt-3">
                        <Text className="text-sm font-medium text-foreground mb-1">Title</Text>
                        <TextInput
                          className="bg-background border border-border rounded-xl px-4 py-2 text-base text-foreground mb-3"
                          value={editTitle}
                          onChangeText={setEditTitle}
                          placeholderTextColor={colors.muted}
                        />
                        <Text className="text-sm font-medium text-foreground mb-1">Expiry date (optional)</Text>
                        <TextInput
                          className="bg-background border border-border rounded-xl px-4 py-2 text-base text-foreground mb-3"
                          value={editExpiresAtText}
                          onChangeText={setEditExpiresAtText}
                          placeholder="e.g. 2027-06-01"
                          placeholderTextColor={colors.muted}
                        />
                        {companyDocMetadataFields(doc.kind).map((field) => (
                          <View key={field} className="mb-3">
                            <Text className="text-sm font-medium text-foreground mb-1">
                              {companyDocMetadataFieldLabel(field)}
                            </Text>
                            <TextInput
                              className="bg-background border border-border rounded-xl px-4 py-2 text-base text-foreground"
                              value={editMetadataValues[field] ?? ""}
                              onChangeText={(text) =>
                                setEditMetadataValues((prev) => ({ ...prev, [field]: text }))
                              }
                              placeholder="—"
                              placeholderTextColor={colors.muted}
                            />
                          </View>
                        ))}
                        <View className="flex-row flex-wrap gap-2">
                          <Pressable
                            onPress={() => handleSaveEdit(doc)}
                            disabled={updateMutation.isPending}
                            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                            className="bg-primary px-3 py-2 rounded-full"
                          >
                            <Text className="text-white text-sm font-semibold">Save</Text>
                          </Pressable>
                          {isAdmin ? (
                            <Pressable
                              onPress={() =>
                                Alert.alert("Delete document", `Delete ${doc.title}?`, [
                                  { text: "Cancel", style: "cancel" },
                                  {
                                    text: "Delete",
                                    style: "destructive",
                                    onPress: () =>
                                      deleteMutation.mutate(
                                        { id: doc.id },
                                        {
                                          onSuccess: () => {
                                            setNotice("Company document deleted.");
                                            setExpandedId(null);
                                            invalidate();
                                          },
                                          onError: (err) =>
                                            setError(err.message || "Could not delete the document."),
                                        },
                                      ),
                                  },
                                ])
                              }
                              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                              className="bg-surface px-3 py-2 rounded-full border border-border"
                            >
                              <Text className="text-sm font-semibold text-error">Delete</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ))
        )}

        {notice ? (
          <Text className="text-sm mb-3" style={{ color: colors.success }}>
            {notice}
          </Text>
        ) : null}
        {error ? <Text className="text-sm text-error mb-3">{error}</Text> : null}

        <Pressable
          onPress={() => setShowAdd(!showAdd)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-3 rounded-xl items-center mb-3"
        >
          <Text className="text-white font-semibold">{showAdd ? "Hide add form" : "Add company document"}</Text>
        </Pressable>
        {showAdd ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm font-medium text-foreground mb-2">Kind *</Text>
            <View className="flex-row flex-wrap mb-3">
              {COMPANY_DOCUMENT_KINDS.map((k) => {
                const selected = kind === k;
                return (
                  <Pressable
                    key={k}
                    onPress={() => {
                      setKind(k);
                      setMetadataValues({});
                    }}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                    className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${selected ? "bg-primary border-primary" : "bg-background border-border"}`}
                  >
                    <Text className={`text-sm ${selected ? "text-white" : "text-foreground"}`}>
                      {companyDocKindLabel(k)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text className="text-sm font-medium text-foreground mb-2">Title *</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={title}
              onChangeText={setTitle}
              placeholder="e.g. General liability certificate"
              placeholderTextColor={colors.muted}
            />
            <Text className="text-sm font-medium text-foreground mb-2">Expiry date (optional)</Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3"
              value={expiresAtText}
              onChangeText={setExpiresAtText}
              placeholder="e.g. 2027-06-01"
              placeholderTextColor={colors.muted}
            />
            {metadataFields.map((field) => (
              <View key={field} className="mb-3">
                <Text className="text-sm font-medium text-foreground mb-1">
                  {companyDocMetadataFieldLabel(field)}
                </Text>
                <TextInput
                  className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground"
                  value={metadataValues[field] ?? ""}
                  onChangeText={(text) => setMetadataValues((prev) => ({ ...prev, [field]: text }))}
                  placeholder="—"
                  placeholderTextColor={colors.muted}
                />
              </View>
            ))}
            <Text className="text-sm font-medium text-foreground mb-2">
              File text (optional — pasted text is attached as a .txt file; leave blank for a metadata-only row)
            </Text>
            <TextInput
              className="bg-background border border-border rounded-xl px-4 py-3 text-base text-foreground mb-3 min-h-[80px]"
              value={fileText}
              onChangeText={setFileText}
              placeholder="Paste file text here, or leave blank"
              placeholderTextColor={colors.muted}
              multiline
              textAlignVertical="top"
            />
            <Pressable
              onPress={handleCreate}
              disabled={createMutation.isPending}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className="bg-primary py-3 rounded-xl items-center"
            >
              {createMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="text-white font-semibold">Add document</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
