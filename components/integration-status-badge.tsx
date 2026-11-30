/**
 * Phase 7 — shared integration status badges.
 *
 * Every badge renders ONLY what the backend reports. A missing field
 * renders nothing (CalendarSyncBadge / AddressValidationBadge return
 * null when the backend attached no value) — never a guessed "synced"
 * or "verified". IntegrationStatusLine shows the router-unavailable
 * state when the integrations router has not landed on the running
 * server, so a missing status is never rendered as "not connected".
 */
import { Text, View } from "react-native";

import { useColors } from "@/hooks/use-colors";
import {
  addressValidationLabel,
  calendarSyncLabel,
  calendarSyncTone,
  communicationStatusLabel,
  communicationStatusTone,
  deliveryStatusLabel,
  deliveryStatusTone,
  integrationMeta,
  integrationStatusLabel,
  integrationStatusTone,
  useIntegrationStatus,
  type AddressValidation,
  type CalendarSyncState,
  type IntegrationId,
  type IntegrationStatusEntry,
  type JobIntegrationFields,
} from "@/lib/phase7";

type Tone = "muted" | "success" | "error";

function toneColor(tone: Tone, colors: ReturnType<typeof useColors>): string {
  switch (tone) {
    case "success":
      return colors.success;
    case "error":
      return colors.error;
    case "muted":
    default:
      return colors.muted;
  }
}

function Pill({ tone, label }: { tone: Tone; label: string }) {
  const colors = useColors();
  const color = toneColor(tone, colors);
  return (
    <View style={{ backgroundColor: color + "20" }} className="px-3 py-1 rounded-full">
      <Text style={{ color }} className="text-xs font-medium">
        {label}
      </Text>
    </View>
  );
}

/** Status pill for one integration, from its live status entry. */
export function IntegrationStatusBadge({ entry }: { entry: IntegrationStatusEntry }) {
  return (
    <Pill
      tone={integrationStatusTone(entry.status, entry.liveVerifiedAt)}
      label={integrationStatusLabel(entry.status, entry.liveVerifiedAt)}
    />
  );
}

/**
 * One-line integration status for embedding in detail screens
 * (invoice / estimate delivery sections). Reads the live status list;
 * when the router is unavailable it says so instead of claiming a
 * status it cannot know.
 */
export function IntegrationStatusLine({
  integrationId,
  whenNotConfigured,
}: {
  integrationId: IntegrationId;
  /** Honest consequence copy shown when the integration is not connected. */
  whenNotConfigured: string;
}) {
  const colors = useColors();
  const { entries, routerAvailable, forbidden, isLoading } = useIntegrationStatus();
  const meta = integrationMeta(integrationId);
  const name = meta?.name ?? integrationId;

  // Status is admin-only on the backend: non-admins get FORBIDDEN and
  // see no provider line at all (the delivery rows themselves are
  // still visible to staff).
  if (forbidden) return null;
  if (isLoading) {
    return <Text className="text-sm text-muted">Checking {name} status…</Text>;
  }
  if (!routerAvailable) {
    return (
      <Text className="text-sm text-muted">
        {name} status unavailable — the integrations API is not deployed on the
        running server yet.
      </Text>
    );
  }
  const entry = entries.find((e) => e.id === integrationId) ?? null;
  if (!entry || entry.status === "not_configured") {
    return (
      <Text className="text-sm text-muted">
        {name}: Not connected. {whenNotConfigured}
      </Text>
    );
  }
  if (entry.status === "error") {
    return (
      <Text className="text-sm" style={{ color: colors.error }}>
        {name}: Connection error{entry.lastError ? ` — ${entry.lastError}` : ""}.
      </Text>
    );
  }
  return (
    <Text className="text-sm" style={{ color: colors.success }}>
      {name}:{" "}
      {entry.liveVerifiedAt
        ? `Connected (verified ${new Date(entry.liveVerifiedAt).toLocaleString()})`
        : "Configured — not verified live"}
      {entry.detail ? ` — ${entry.detail}` : ""}.
    </Text>
  );
}

/** Status pill for one invoiceDeliveries row (landed Phase 2 data). */
export function DeliveryStatusBadge({ status }: { status: string }) {
  return <Pill tone={deliveryStatusTone(status)} label={deliveryStatusLabel(status)} />;
}

/** Status pill for one clientCommunications row (landed Phase 5 data). */
export function CommunicationStatusPill({ status }: { status: string }) {
  return (
    <Pill tone={communicationStatusTone(status)} label={communicationStatusLabel(status)} />
  );
}

/**
 * Per-job calendar sync badge. Renders NOTHING when the backend
 * attached no calendarSync field to the job row — the absence of a
 * badge means "unknown", never "not synced".
 */
export function CalendarSyncBadge({ state }: { state: CalendarSyncState | null | undefined }) {
  if (!state) return null;
  return <Pill tone={calendarSyncTone(state.status)} label={calendarSyncLabel(state.status)} />;
}

/**
 * Address validation badge. Renders NOTHING when the backend attached
 * no addressValidation field — an address with no badge is unverified
 * by omission, and no coordinates are ever shown unless the backend
 * reported them.
 */
export function AddressValidationBadge({
  validation,
}: {
  validation: AddressValidation | null | undefined;
}) {
  if (!validation) return null;
  const tone: Tone = validation.status === "valid" ? "success" : "muted";
  return <Pill tone={tone} label={addressValidationLabel(validation.status)} />;
}

/**
 * Both optional per-job integration badges in one row. The prop type
 * is the two optional fields plus the job id (every job row has one —
 * the id also keeps this from being a weak type, which TS rejects).
 * The component only ever reads calendarSync / addressValidation, so
 * ANY job row shape is assignable (ScheduleJob, dispatch-board job,
 * requests.byDate row). Returns null when the backend attached
 * neither field, so screens with no integration data show no extra UI.
 */
export function JobIntegrationBadges({
  job,
}: {
  job: { id: number } & JobIntegrationFields;
}) {
  const calendarSync = job.calendarSync ?? null;
  const addressValidation = job.addressValidation ?? null;
  if (!calendarSync && !addressValidation) return null;
  return (
    <View className="flex-row gap-2 mt-1 flex-wrap">
      <CalendarSyncBadge state={calendarSync} />
      <AddressValidationBadge validation={addressValidation} />
    </View>
  );
}
