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
  isIntegrationId,
  isIntegrationStatusValue,
} from "../lib/phase7-utils";

describe("integration catalogue", () => {
  it("has exactly the six integrations (Phase 7 five + Phase 10D google_business)", () => {
    expect(INTEGRATIONS.map((m) => m.id)).toEqual([
      "quickbooks",
      "google_calendar",
      "twilio",
      "sendgrid",
      "google_maps",
      "google_business",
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
