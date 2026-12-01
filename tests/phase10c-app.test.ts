/**
 * Phase 10C (app) — pure helpers in lib/phase10c-utils.ts: call
 * classification labels, urgent filtering, the approval-gate button
 * rules (approve / decline / send / edit), pending-count display,
 * business-hours validation, emergency keyword chips, log-call form
 * validation, Twilio Voice honesty labels, send-result labels. No DB,
 * no network — deterministic.
 */
import { describe, it, expect } from "vitest";
import {
  CALL_CLASSIFICATIONS,
  addEmergencyKeyword,
  callClassificationLabel,
  canApproveFollowUp,
  canDeclineFollowUp,
  canEditFollowUp,
  canSendFollowUp,
  filterCalls,
  followUpEditBlockedNote,
  followUpKindLabel,
  followUpSendResultLabel,
  followUpStatusLabel,
  formatCallDuration,
  handledByLabel,
  isUncompletedCall,
  normalizeKeywordList,
  pendingCountLabel,
  removeEmergencyKeyword,
  sortFollowUpMessages,
  splitSummaryLines,
  validateBusinessHours,
  validateLogCallForm,
  voiceStatusLabel,
  type FollowUpSendResult,
} from "../lib/phase10c-utils";

describe("call classification labels", () => {
  it("labels every classification", () => {
    expect(callClassificationLabel("new_lead")).toBe("New lead");
    expect(callClassificationLabel("customer")).toBe("Customer");
    expect(callClassificationLabel("emergency")).toBe("Emergency");
    expect(callClassificationLabel("vendor")).toBe("Vendor");
    expect(callClassificationLabel("other")).toBe("Other");
    expect(callClassificationLabel("unknown")).toBe("Unknown");
    expect(callClassificationLabel("nope")).toBe("nope");
    expect(callClassificationLabel(null)).toBe("Unknown");
  });

  it("lists all six classifications", () => {
    expect([...CALL_CLASSIFICATIONS]).toEqual([
      "new_lead",
      "customer",
      "emergency",
      "vendor",
      "other",
      "unknown",
    ]);
  });

  it("labels handled-by", () => {
    expect(handledByLabel("receptionist")).toBe("Receptionist");
    expect(handledByLabel("staff")).toBe("Staff");
    expect(handledByLabel("missed")).toBe("Missed");
    expect(handledByLabel(null)).toBe("Unknown");
  });
});

describe("call list filtering", () => {
  const calls = [
    { classification: "emergency", urgent: true },
    { classification: "customer", urgent: false },
    { classification: "new_lead", urgent: true },
    { classification: "unknown", urgent: false },
  ];

  it("returns everything with no filter", () => {
    expect(filterCalls(calls, {})).toHaveLength(4);
    expect(filterCalls(calls, { classification: "all" })).toHaveLength(4);
  });

  it("filters by classification", () => {
    expect(filterCalls(calls, { classification: "emergency" })).toEqual([calls[0]]);
    expect(filterCalls(calls, { classification: "vendor" })).toHaveLength(0);
  });

  it("filters urgent only", () => {
    expect(filterCalls(calls, { urgentOnly: true })).toEqual([calls[0], calls[2]]);
  });

  it("combines classification and urgent filters", () => {
    expect(filterCalls(calls, { classification: "new_lead", urgentOnly: true })).toEqual([calls[2]]);
    expect(filterCalls(calls, { classification: "customer", urgentOnly: true })).toHaveLength(0);
  });

  it("detects uncompleted calls by completedAt", () => {
    expect(isUncompletedCall({ completedAt: null })).toBe(true);
    expect(isUncompletedCall({ completedAt: undefined })).toBe(true);
    expect(isUncompletedCall({ completedAt: new Date() })).toBe(false);
  });
});

describe("follow-up labels", () => {
  it("labels every kind", () => {
    expect(followUpKindLabel("appointment_reminder")).toBe("Appointment reminder");
    expect(followUpKindLabel("estimate_followup")).toBe("Estimate follow-up");
    expect(followUpKindLabel("review_request")).toBe("Review request");
    expect(followUpKindLabel("past_customer_checkin")).toBe("Past-customer check-in");
    expect(followUpKindLabel("other")).toBe("Other");
    expect(followUpKindLabel(null)).toBe("Unknown");
  });

  it("labels every status", () => {
    expect(followUpStatusLabel("draft")).toBe("Draft");
    expect(followUpStatusLabel("pending_approval")).toBe("Pending approval");
    expect(followUpStatusLabel("approved")).toBe("Approved");
    expect(followUpStatusLabel("sent")).toBe("Sent");
    expect(followUpStatusLabel("declined")).toBe("Declined");
    expect(followUpStatusLabel("failed")).toBe("Failed");
    expect(followUpStatusLabel("not_configured")).toBe("Not configured");
    expect(followUpStatusLabel(null)).toBe("Unknown");
  });
});

describe("approval-gate button enablement", () => {
  it("approve is allowed only from draft or pending_approval", () => {
    expect(canApproveFollowUp("draft")).toBe(true);
    expect(canApproveFollowUp("pending_approval")).toBe(true);
    for (const s of ["approved", "sent", "declined", "failed", "not_configured", null]) {
      expect(canApproveFollowUp(s)).toBe(false);
    }
  });

  it("decline is allowed from draft, pending_approval or approved", () => {
    expect(canDeclineFollowUp("draft")).toBe(true);
    expect(canDeclineFollowUp("pending_approval")).toBe(true);
    expect(canDeclineFollowUp("approved")).toBe(true);
    for (const s of ["sent", "declined", "failed", "not_configured", null]) {
      expect(canDeclineFollowUp(s)).toBe(false);
    }
  });

  it("send is allowed ONLY when approved — the hard gate", () => {
    expect(canSendFollowUp("approved")).toBe(true);
    for (const s of ["draft", "pending_approval", "sent", "declined", "failed", "not_configured", null]) {
      expect(canSendFollowUp(s)).toBe(false);
    }
  });

  it("edit is allowed only from draft or pending_approval", () => {
    expect(canEditFollowUp("draft")).toBe(true);
    expect(canEditFollowUp("pending_approval")).toBe(true);
    for (const s of ["approved", "sent", "declined", "failed", "not_configured", null]) {
      expect(canEditFollowUp(s)).toBe(false);
    }
  });

  it("approved messages explain decline-and-redraft; editable rows have no note", () => {
    expect(followUpEditBlockedNote("approved")).toBe(
      "Approved messages can't be edited — decline and re-draft to change wording.",
    );
    expect(followUpEditBlockedNote("sent")).toContain("already sent");
    expect(followUpEditBlockedNote("declined")).toContain("create a new draft");
    expect(followUpEditBlockedNote("failed")).toContain("create a new draft");
    expect(followUpEditBlockedNote("draft")).toBeNull();
    expect(followUpEditBlockedNote("pending_approval")).toBeNull();
  });

  it("sorts pending approvals first, then newest first", () => {
    const messages = [
      { id: 1, status: "draft", createdAt: new Date("2026-12-01T10:00:00Z") },
      { id: 2, status: "pending_approval", createdAt: new Date("2026-11-30T10:00:00Z") },
      { id: 3, status: "approved", createdAt: new Date("2026-12-01T11:00:00Z") },
      { id: 4, status: "pending_approval", createdAt: new Date("2026-12-01T09:00:00Z") },
    ];
    expect(sortFollowUpMessages(messages).map((m) => m.id)).toEqual([4, 2, 3, 1]);
  });
});

describe("pending count display", () => {
  it("labels the count", () => {
    expect(pendingCountLabel(0)).toBe("No approvals waiting");
    expect(pendingCountLabel(1)).toBe("Pending: 1");
    expect(pendingCountLabel(4)).toBe("Pending: 4");
  });
});

describe("send result labels", () => {
  it("never fakes a send on an unconfigured refusal", () => {
    const refused: FollowUpSendResult = {
      sent: false,
      reason: "not_configured",
      missingVars: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"],
    };
    const label = followUpSendResultLabel(refused);
    expect(label).toContain("Not sent");
    expect(label).toContain("TWILIO_ACCOUNT_SID");
    expect(label).toContain("stays approved");
    expect(label).not.toContain("Sent —");
  });

  it("labels a real send and a provider error", () => {
    expect(followUpSendResultLabel({ sent: true, channel: "sms", providerMessageId: "SM123" })).toContain(
      "Sent —",
    );
    expect(
      followUpSendResultLabel({ sent: false, reason: "error", error: "timeout" }).toLowerCase(),
    ).toContain("failed");
  });
});

describe("business-hours validation", () => {
  it("accepts a normal weekday schedule", () => {
    expect(
      validateBusinessHours({ open: "08:00", close: "17:00", days: ["Mon", "Tue", "Wed", "Thu", "Fri"] }),
    ).toEqual([]);
  });

  it("rejects bad times, reversed hours and empty days", () => {
    expect(validateBusinessHours({ open: "8am", close: "17:00", days: ["Mon"] })).toHaveLength(1);
    expect(validateBusinessHours({ open: "17:00", close: "08:00", days: ["Mon"] })).toContain(
      "Opening time must be before closing time.",
    );
    expect(validateBusinessHours({ open: "08:00", close: "08:00", days: ["Mon"] })).toContain(
      "Opening time must be before closing time.",
    );
    expect(validateBusinessHours({ open: "08:00", close: "17:00", days: [] })).toContain(
      "Pick at least one day.",
    );
  });
});

describe("emergency keyword chips", () => {
  it("normalizes comma/newline lists, trims and dedupes case-insensitively", () => {
    expect(normalizeKeywordList("flood, Burst Pipe\nflood,  gas leak ")).toEqual([
      "flood",
      "Burst Pipe",
      "gas leak",
    ]);
    expect(normalizeKeywordList("")).toEqual([]);
  });

  it("adds without duplicates and removes case-insensitively", () => {
    const list = ["flood", "fire"];
    expect(addEmergencyKeyword(list, "sewage")).toEqual(["flood", "fire", "sewage"]);
    expect(addEmergencyKeyword(list, "FLOOD")).toEqual(list);
    expect(addEmergencyKeyword(list, "  ")).toEqual(list);
    expect(removeEmergencyKeyword(list, "FIRE")).toEqual(["flood"]);
  });
});

describe("log-call form validation", () => {
  const valid = {
    phoneNumber: "3135550142",
    classification: "customer",
    durationMinutes: "5",
    details: [{ fieldKey: "service needed", fieldValue: "leak repair" }],
  };

  it("accepts a complete form", () => {
    expect(validateLogCallForm(valid)).toEqual([]);
    expect(validateLogCallForm({ ...valid, durationMinutes: "" })).toEqual([]);
  });

  it("accepts the create-mode defaults (unknown classification, no duration yet)", () => {
    expect(
      validateLogCallForm({ phoneNumber: "3135550142", classification: "unknown", durationMinutes: "", details: [] }),
    ).toEqual([]);
  });

  it("requires a phone number and a classification", () => {
    expect(validateLogCallForm({ ...valid, phoneNumber: "123" })).toContain(
      "A phone number is required (at least 7 digits).",
    );
    expect(validateLogCallForm({ ...valid, classification: null })).toContain(
      "Pick a classification for the call.",
    );
    expect(validateLogCallForm({ ...valid, classification: "bogus" })).toContain(
      "Pick a valid classification for the call.",
    );
  });

  it("rejects bad durations and half-filled detail rows", () => {
    expect(validateLogCallForm({ ...valid, durationMinutes: "-1" })).toHaveLength(1);
    expect(validateLogCallForm({ ...valid, durationMinutes: "2.5" })).toHaveLength(1);
    expect(
      validateLogCallForm({ ...valid, details: [{ fieldKey: "address", fieldValue: "" }] }),
    ).toContain("Detail row 1 needs both a field and a value.");
    expect(validateLogCallForm({ ...valid, details: [{ fieldKey: "", fieldValue: "" }] })).toEqual([]);
  });
});

describe("call display helpers", () => {
  it("formats durations", () => {
    expect(formatCallDuration(null)).toBe("—");
    expect(formatCallDuration(undefined)).toBe("—");
    expect(formatCallDuration(45)).toBe("45s");
    expect(formatCallDuration(180)).toBe("3m");
    expect(formatCallDuration(192)).toBe("3m 12s");
  });

  it("splits a folded summary into verbatim lines", () => {
    expect(splitSummaryLines("service needed: leak repair\naddress: 12 Main St\n\n")).toEqual([
      "service needed: leak repair",
      "address: 12 Main St",
    ]);
    expect(splitSummaryLines(null)).toEqual([]);
  });
});

describe("Twilio Voice honesty label", () => {
  it("names the missing vars when not configured", () => {
    expect(
      voiceStatusLabel({
        configured: false,
        status: "not_configured",
        missingVars: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VOICE_NUMBER"],
        liveVerifiedAt: null,
      }),
    ).toBe(
      "Not connected — missing: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VOICE_NUMBER",
    );
  });

  it("never says Connected without a live verification", () => {
    expect(
      voiceStatusLabel({ configured: true, status: "configured", missingVars: [], liveVerifiedAt: null }),
    ).toBe("Configured — not yet verified by a live probe");
    expect(
      voiceStatusLabel({
        configured: true,
        status: "configured",
        missingVars: [],
        liveVerifiedAt: new Date("2026-12-01T10:00:00Z"),
      }),
    ).toContain("Connected — verified");
  });
});
