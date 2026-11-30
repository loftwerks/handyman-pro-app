/**
 * Phase 7 (app) — pure helpers in lib/phase7-utils.ts: integration
 * catalogue + status labels, delivery / communication status labels,
 * route formatting, wire normalisation and payload validators. No DB,
 * no network — deterministic. The helpers live in the dependency-free
 * lib/phase7-utils.ts because lib/phase7.ts imports the tRPC HTTP
 * adapter (expo chain, no `@/` alias in the vitest run); they are
 * re-exported from lib/phase7.ts for screens.
 */
import { describe, it, expect } from "vitest";
import {
  INTEGRATIONS,
  integrationMeta,
  integrationStatusLabel,
  integrationStatusTone,
  deliveryStatusLabel,
  communicationStatusLabel,
  calendarSyncLabel,
  addressValidationLabel,
  formatTravelSeconds,
  formatRouteDistanceMeters,
  normalizeWireValue,
  parseIntegrationStatusPayload,
  parseDayRoutePayload,
  isIntegrationId,
  isIntegrationStatusValue,
} from "../lib/phase7-utils";

describe("integration catalogue", () => {
  it("has exactly the five Phase 7 integrations", () => {
    expect(INTEGRATIONS.map((m) => m.id)).toEqual([
      "quickbooks",
      "google_calendar",
      "twilio",
      "sendgrid",
      "google_maps",
    ]);
  });

  it("every entry says secrets live in server env, never in the app", () => {
    for (const meta of INTEGRATIONS) {
      expect(meta.neededToConnect).toMatch(/server env/i);
      expect(meta.neededToConnect).toMatch(/never entered here/i);
      expect(meta.description.length).toBeGreaterThan(20);
    }
  });

  it("integrationMeta finds by id, null for unknown", () => {
    expect(integrationMeta("sendgrid")?.name).toBe("Email (SendGrid)");
    expect(integrationMeta("email")).toBeNull();
    expect(isIntegrationId("google_maps")).toBe(true);
    expect(isIntegrationId("maps")).toBe(false);
    expect(isIntegrationStatusValue("configured")).toBe(true);
    expect(isIntegrationStatusValue("connected")).toBe(false);
  });
});

describe("status labels — never a fake connected badge", () => {
  it("integration statuses label honestly — configured is not connected", () => {
    expect(integrationStatusLabel("not_configured")).toBe("Not connected");
    // Backend rule: "configured" = env present, NOT live-verified.
    expect(integrationStatusLabel("configured")).toBe("Configured — not verified");
    expect(integrationStatusLabel("configured", "2026-11-30T00:00:00.000Z")).toBe("Connected");
    expect(integrationStatusLabel("error")).toBe("Connection error");
    expect(integrationStatusTone("not_configured")).toBe("muted");
    // Only a live-verified integration earns the success tone.
    expect(integrationStatusTone("configured")).toBe("muted");
    expect(integrationStatusTone("configured", "2026-11-30T00:00:00.000Z")).toBe("success");
    expect(integrationStatusTone("error")).toBe("error");
  });

  it("delivery statuses: queued is explicitly not emailed", () => {
    expect(deliveryStatusLabel("queued")).toBe("Queued — not emailed");
    expect(deliveryStatusLabel("sent")).toBe("Sent");
    expect(deliveryStatusLabel("failed")).toBe("Failed");
    expect(deliveryStatusLabel("weird")).toBe("Queued — not emailed");
  });

  it("communication statuses: queued is explicitly not sent", () => {
    expect(communicationStatusLabel("queued")).toBe("Queued — not sent");
    expect(communicationStatusLabel("sent")).toBe("Sent");
    expect(communicationStatusLabel("delivered")).toBe("Delivered");
    expect(communicationStatusLabel("failed")).toBe("Failed");
  });

  it("calendar sync + address validation labels", () => {
    expect(calendarSyncLabel("synced")).toBe("Synced to calendar");
    expect(calendarSyncLabel("not_configured")).toBe("Calendar not connected");
    expect(calendarSyncLabel("failed")).toBe("Calendar sync failed");
    expect(addressValidationLabel("valid")).toBe("Address verified");
    expect(addressValidationLabel("invalid")).toBe("Address not found");
    expect(addressValidationLabel("unverified")).toBe("Address unverified");
  });
});

describe("route formatting", () => {
  it("travel seconds -> minutes / hours", () => {
    expect(formatTravelSeconds(720)).toBe("12 min");
    expect(formatTravelSeconds(0)).toBe("0 min");
    expect(formatTravelSeconds(3900)).toBe("1 h 5 min");
    expect(formatTravelSeconds(3600)).toBe("1 h");
    expect(formatTravelSeconds(null)).toBeNull();
    expect(formatTravelSeconds(undefined)).toBeNull();
    expect(formatTravelSeconds(-5)).toBeNull();
  });

  it("route distance metres -> m / mi", () => {
    expect(formatRouteDistanceMeters(850)).toBe("850 m");
    expect(formatRouteDistanceMeters(5200)).toBe("3.2 mi");
    expect(formatRouteDistanceMeters(1609)).toBe("1.0 mi");
    expect(formatRouteDistanceMeters(null)).toBeNull();
    expect(formatRouteDistanceMeters(-1)).toBeNull();
  });
});

describe("normalizeWireValue", () => {
  it("converts Dates to ISO strings, keeps nulls as null", () => {
    const d = new Date("2026-11-30T10:00:00.000Z");
    expect(normalizeWireValue(d)).toBe("2026-11-30T10:00:00.000Z");
    expect(normalizeWireValue(null)).toBeNull();
    expect(normalizeWireValue(undefined)).toBeUndefined();
    expect(
      normalizeWireValue({ at: d, list: [d, null, "x"], n: 3 }),
    ).toEqual({
      at: "2026-11-30T10:00:00.000Z",
      list: ["2026-11-30T10:00:00.000Z", null, "x"],
      n: 3,
    });
  });
});

describe("parseIntegrationStatusPayload", () => {
  it("accepts a well-formed payload and orders by catalogue", () => {
    const parsed = parseIntegrationStatusPayload({
      integrations: [
        { id: "sendgrid", status: "not_configured", detail: null, lastSyncAt: null, lastError: null, syncTarget: null, liveVerifiedAt: null },
        { id: "quickbooks", status: "configured", detail: "QB Online", lastSyncAt: "2026-11-29T00:00:00.000Z", lastError: null, syncTarget: "HandyPro Demo Co.", liveVerifiedAt: "2026-11-29T12:00:00.000Z" },
      ],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.map((e) => e.id)).toEqual(["quickbooks", "sendgrid"]);
    expect(parsed?.[0]?.status).toBe("configured");
    expect(parsed?.[0]?.liveVerifiedAt).toBe("2026-11-29T12:00:00.000Z");
    expect(integrationStatusLabel(parsed![0]!.status, parsed![0]!.liveVerifiedAt)).toBe("Connected");
  });

  it("rejects wrong shapes and unknown ids/statuses", () => {
    expect(parseIntegrationStatusPayload(null)).toBeNull();
    expect(parseIntegrationStatusPayload({})).toBeNull();
    expect(parseIntegrationStatusPayload({ integrations: "no" })).toBeNull();
    expect(
      parseIntegrationStatusPayload({ integrations: [{ id: "stripe", status: "configured" }] }),
    ).toBeNull();
    expect(
      parseIntegrationStatusPayload({ integrations: [{ id: "sendgrid", status: "connected" }] }),
    ).toBeNull();
  });
});

describe("parseDayRoutePayload", () => {
  it("accepts a route payload, sorts stops by order", () => {
    const parsed = parseDayRoutePayload({
      date: "2026-11-30",
      technicianId: 2,
      mapsConfigured: true,
      orderedBy: "route",
      totalTravelSeconds: 1800,
      totalDistanceMeters: 12000,
      note: null,
      stops: [
        { jobId: 5, order: 2, title: "Drywall", address: "1 Main St", clientName: "Angela", scheduledStartTime: "10:00", scheduledEndTime: "11:00", travelSecondsFromPrevious: 900, distanceMetersFromPrevious: 6000 },
        { jobId: 3, order: 1, title: "Faucet", address: "2 Oak Ave", clientName: "Marcus", scheduledStartTime: "08:00", scheduledEndTime: "09:00", travelSecondsFromPrevious: null, distanceMetersFromPrevious: null },
      ],
    });
    expect(parsed?.orderedBy).toBe("route");
    expect(parsed?.mapsConfigured).toBe(true);
    expect(parsed?.stops.map((s) => s.jobId)).toEqual([3, 5]);
    expect(parsed?.stops[1]?.travelSecondsFromPrevious).toBe(900);
    expect(parsed?.totalTravelSeconds).toBe(1800);
  });

  it("drops stops with a bad jobId, rejects payloads without stops", () => {
    const parsed = parseDayRoutePayload({
      date: "2026-11-30",
      technicianId: null,
      mapsConfigured: false,
      orderedBy: "schedule",
      totalTravelSeconds: null,
      totalDistanceMeters: null,
      note: "Maps not connected",
      stops: [
        { jobId: "x", order: 1, title: "Bad" },
        { jobId: 3, order: 2, title: "Good", address: null, clientName: null, scheduledStartTime: null, scheduledEndTime: null, travelSecondsFromPrevious: null, distanceMetersFromPrevious: null },
      ],
    });
    expect(parsed?.stops.map((s) => s.jobId)).toEqual([3]);
    expect(parseDayRoutePayload({ date: "2026-11-30" })).toBeNull();
    expect(parseDayRoutePayload(null)).toBeNull();
  });
});
