/**
 * Job folder (Phase 10E) — route `/job-folders/[jobId]`.
 *
 * One view per job aggregating every section the backend returns:
 * job + client, estimates, invoices + payments, photos by stage, the
 * bid packet when the job came from a bid, social posts, review
 * responses, job documents, communications, phone calls. Every
 * section lists real rows or the backend's explicit empty note —
 * never invented entries. The bid section says plainly when the job
 * did not come from a bid opportunity.
 *
 * Reached from the job detail screen ("Job folder →"). Staff-only
 * (the login gate in app/_layout.tsx covers this route).
 */
import { ScrollView, Text, View, Pressable, ActivityIndicator, Image } from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { photoUrl } from "@/lib/field-ops";
import {
  formatShortDateTime,
  jobDocumentKindLabel,
  jobDocumentStatusLabel,
  useJobFolder,
} from "@/lib/phase10e";

function SectionTitle({ title }: { title: string }) {
  return <Text className="text-base font-semibold text-foreground mb-2 mt-2">{title}</Text>;
}

function EmptyNote({ note }: { note: string | null }) {
  if (!note) return null;
  return (
    <View className="bg-surface rounded-xl p-4 border border-border mb-4">
      <Text className="text-sm text-muted">{note}</Text>
    </View>
  );
}

export default function JobFolderScreen() {
  const router = useRouter();
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const colors = useColors();

  const jobIdNum = parseInt(jobId || "0", 10);
  const { folder, isLoading, notFound } = useJobFolder(Number.isNaN(jobIdNum) ? null : jobIdNum);

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (!folder || notFound) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-lg text-muted">Job folder not found.</Text>
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            className="mt-4 bg-primary px-6 py-3 rounded-full"
          >
            <Text className="text-white font-semibold">Go Back</Text>
          </Pressable>
        </View>
      </ScreenContainer>
    );
  }

  const { job, client } = folder;
  const bidCount =
    folder.bid.documents.length +
    folder.bid.takeoffs.length +
    folder.bid.checklist.length +
    folder.bid.forms.length;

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
        <Text className="text-lg font-semibold text-foreground">Job folder</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        <Text className="text-xl font-bold text-foreground">{job.title}</Text>
        <Text className="text-base text-muted mt-1">
          Job #{job.id} · {job.status.replace("_", " ")}
        </Text>
        <Pressable
          onPress={() => router.push(`/requests/${job.id}` as never)}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="mt-1 mb-2"
        >
          <Text className="text-base text-primary font-medium">Open the job →</Text>
        </Pressable>

        <View className="bg-surface rounded-xl p-4 border border-border mb-2">
          <Text className="text-sm text-muted">Client</Text>
          <Pressable
            onPress={() => router.push(`/clients/${client.id}` as never)}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          >
            <Text className="text-base text-primary font-medium mt-1">{client.name}</Text>
          </Pressable>
          {client.email ? <Text className="text-sm text-muted mt-1">{client.email}</Text> : null}
          {client.phone ? <Text className="text-sm text-muted">{client.phone}</Text> : null}
          {job.address ? (
            <>
              <Text className="text-sm text-muted mt-3">Job address</Text>
              <Text className="text-base text-foreground mt-1">{job.address}</Text>
            </>
          ) : null}
        </View>

        <SectionTitle title={`Estimates (${folder.estimates.items.length})`} />
        {folder.estimates.empty ? (
          <EmptyNote note={folder.estimates.note} />
        ) : (
          <View className="bg-surface rounded-xl border border-border mb-4">
            {folder.estimates.items.map((estimate) => (
              <Pressable
                key={estimate.id}
                onPress={() => router.push(`/estimates/${estimate.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="px-4 py-3 border-b border-border"
              >
                <Text className="text-base font-medium text-foreground">
                  {estimate.estimateNumber} — ${estimate.total}
                </Text>
                <Text className="text-sm text-muted mt-1">
                  {estimate.title} · {estimate.status}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        <SectionTitle title={`Invoices & payments (${folder.invoices.items.length})`} />
        {folder.invoices.empty ? (
          <EmptyNote note={folder.invoices.note} />
        ) : (
          <View className="bg-surface rounded-xl border border-border mb-4">
            {folder.invoices.items.map(({ invoice, payments }) => (
              <Pressable
                key={invoice.id}
                onPress={() => router.push(`/invoices/${invoice.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="px-4 py-3 border-b border-border"
              >
                <Text className="text-base font-medium text-foreground">
                  {invoice.invoiceNumber} — ${invoice.total} ({invoice.status})
                </Text>
                <Text className="text-sm text-muted mt-1">
                  Paid ${invoice.amountPaid ?? "0.00"}
                  {payments.length > 0
                    ? ` · ${payments.length} payment${payments.length === 1 ? "" : "s"}: ` +
                      payments.map((p) => `$${p.amount}`).join(", ")
                    : " · no payments recorded"}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        <SectionTitle title="Photos" />
        {folder.photos.empty ? (
          <EmptyNote note={folder.photos.note} />
        ) : (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            {(
              [
                ["Before", folder.photos.before],
                ["During", folder.photos.during],
                ["After", folder.photos.after],
              ] as const
            ).map(([stage, photos]) => (
              <View key={stage} className="mb-3">
                <Text className="text-sm font-semibold text-muted mb-2">
                  {stage} ({photos.length})
                </Text>
                {photos.length === 0 ? (
                  <Text className="text-sm text-muted">No {stage.toLowerCase()} photos.</Text>
                ) : (
                  photos.map((photo) => {
                    const url = photoUrl(photo);
                    return (
                      <View key={photo.id} className="flex-row items-center py-2 border-b border-border">
                        {url ? (
                          <Image source={{ uri: url }} className="w-16 h-16 rounded-lg mr-3" resizeMode="cover" />
                        ) : (
                          <View className="w-16 h-16 rounded-lg mr-3 bg-surface-muted items-center justify-center">
                            <Text className="text-xs text-muted">No image</Text>
                          </View>
                        )}
                        <View className="flex-1">
                          <Text className="text-sm font-medium text-foreground">
                            {photo.caption || photo.storageKey}
                          </Text>
                          <Text className="text-xs text-muted mt-1">
                            {formatShortDateTime(photo.createdAt)}
                          </Text>
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            ))}
          </View>
        )}

        <SectionTitle title="Bid packet" />
        {folder.bid.empty ? (
          <EmptyNote note={folder.bid.note} />
        ) : (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            {folder.bid.opportunity ? (
              <Pressable
                onPress={() => router.push(`/bid-board/${folder.bid.opportunity?.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              >
                <Text className="text-base font-medium text-primary">
                  {folder.bid.opportunity.title} →
                </Text>
                <Text className="text-sm text-muted mt-1">
                  {folder.bid.opportunity.agency} · {folder.bid.opportunity.location}
                </Text>
              </Pressable>
            ) : null}
            <Text className="text-sm text-muted mt-3">
              {bidCount} packet item{bidCount === 1 ? "" : "s"}: {folder.bid.documents.length}{" "}
              document{folder.bid.documents.length === 1 ? "" : "s"}, {folder.bid.takeoffs.length}{" "}
              takeoff{folder.bid.takeoffs.length === 1 ? "" : "s"}, {folder.bid.checklist.length}{" "}
              checklist item{folder.bid.checklist.length === 1 ? "" : "s"}, {folder.bid.forms.length}{" "}
              form{folder.bid.forms.length === 1 ? "" : "s"}.
            </Text>
            {folder.bid.documents.map((bidDoc) => (
              <Text key={bidDoc.id} className="text-sm text-foreground mt-2">
                • {bidDoc.fileName} ({bidDoc.kind})
              </Text>
            ))}
            {folder.bid.takeoffs.map((takeoff) => (
              <Text key={takeoff.id} className="text-sm text-foreground mt-2">
                • Takeoff: {takeoff.label} — {takeoff.quantity} {takeoff.unit}
                {takeoff.unitPrice != null ? ` @ $${takeoff.unitPrice}` : " (unpriced)"}
              </Text>
            ))}
            {folder.bid.checklist.map((item) => (
              <Text key={item.id} className="text-sm text-foreground mt-2">
                • Checklist: {item.title} ({item.status})
              </Text>
            ))}
            {folder.bid.forms.map((form) => (
              <Text key={form.id} className="text-sm text-foreground mt-2">
                • Form: {form.formName} ({form.status})
              </Text>
            ))}
          </View>
        )}

        <SectionTitle title={`Social posts (${folder.socialPosts.items.length})`} />
        {folder.socialPosts.empty ? (
          <EmptyNote note={folder.socialPosts.note} />
        ) : (
          <View className="bg-surface rounded-xl border border-border mb-4">
            {folder.socialPosts.items.map((post) => (
              <Pressable
                key={post.id}
                onPress={() => router.push(`/social-posts/${post.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="px-4 py-3 border-b border-border"
              >
                <Text className="text-base font-medium text-foreground" numberOfLines={2}>
                  {post.body}
                </Text>
                <Text className="text-sm text-muted mt-1">
                  {(post.platforms ?? []).join(" · ")} · {post.status}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        <SectionTitle title={`Review responses (${folder.reviewResponses.items.length})`} />
        {folder.reviewResponses.empty ? (
          <EmptyNote note={folder.reviewResponses.note} />
        ) : (
          <View className="bg-surface rounded-xl border border-border mb-4">
            {folder.reviewResponses.items.map((response) => (
              <Pressable
                key={response.id}
                onPress={() => router.push(`/review-responses/${response.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="px-4 py-3 border-b border-border"
              >
                <Text className="text-base font-medium text-foreground" numberOfLines={2}>
                  {response.body}
                </Text>
                <Text className="text-sm text-muted mt-1">Review #{response.reviewId} · {response.status}</Text>
              </Pressable>
            ))}
          </View>
        )}

        <SectionTitle title={`Job documents (${folder.jobDocuments.items.length})`} />
        {folder.jobDocuments.empty ? (
          <EmptyNote note={folder.jobDocuments.note} />
        ) : (
          <View className="bg-surface rounded-xl border border-border mb-4">
            {folder.jobDocuments.items.map((doc) => (
              <Pressable
                key={doc.id}
                onPress={() => router.push(`/job-documents/${doc.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="px-4 py-3 border-b border-border"
              >
                <Text className="text-base font-medium text-foreground" numberOfLines={1}>
                  {doc.title}
                </Text>
                <Text className="text-sm text-muted mt-1">
                  {jobDocumentKindLabel(doc.kind)} v{doc.version} ·{" "}
                  {jobDocumentStatusLabel(doc.status)}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        <SectionTitle title={`Communications (${folder.communications.items.length})`} />
        {folder.communications.empty ? (
          <EmptyNote note={folder.communications.note} />
        ) : (
          <View className="bg-surface rounded-xl border border-border mb-4">
            {folder.communications.items.map((comm) => (
              <View key={comm.id} className="px-4 py-3 border-b border-border">
                <Text className="text-base font-medium text-foreground">
                  {comm.channel} · {comm.direction} · {comm.status}
                </Text>
                {comm.subject ? (
                  <Text className="text-sm text-foreground mt-1">{comm.subject}</Text>
                ) : null}
                <Text className="text-sm text-muted mt-1" numberOfLines={2}>
                  {comm.body}
                </Text>
                <Text className="text-xs text-muted mt-1">{formatShortDateTime(comm.createdAt)}</Text>
              </View>
            ))}
          </View>
        )}

        <SectionTitle title={`Phone calls (${folder.phoneCalls.items.length})`} />
        {folder.phoneCalls.empty ? (
          <EmptyNote note={folder.phoneCalls.note} />
        ) : (
          <View className="bg-surface rounded-xl border border-border mb-4">
            {folder.phoneCalls.items.map((call) => (
              <Pressable
                key={call.id}
                onPress={() => router.push(`/receptionist/calls/${call.id}` as never)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className="px-4 py-3 border-b border-border"
              >
                <Text className="text-base font-medium text-foreground">
                  {call.callerName ?? call.callerNumber} ({call.classification}
                  {call.urgent ? ", urgent" : ""})
                </Text>
                {call.summary ? (
                  <Text className="text-sm text-muted mt-1" numberOfLines={2}>
                    {call.summary}
                  </Text>
                ) : null}
                <Text className="text-xs text-muted mt-1">{formatShortDateTime(call.startedAt)}</Text>
              </Pressable>
            ))}
          </View>
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
