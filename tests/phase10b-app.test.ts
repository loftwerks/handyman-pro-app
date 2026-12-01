/**
 * Phase 10B (app) — pure helpers in lib/phase10b-utils.ts: document
 * kinds + extraction status, takeoff line-total math (incl. $0 and
 * unpriced lines), checklist due urgency, form unfilled-field display,
 * packet completeness, outreach send-gate logic, company-doc expiry
 * classification, base64 text encoding, form validation. No DB, no
 * network — deterministic.
 */
import { describe, it, expect } from "vitest";
import {
  bidDocumentKindLabel,
  extractionStatus,
  extractionStatusLabel,
  takeoffUnitLabel,
  takeoffLineTotal,
  takeoffPricing,
  takeoffPricingLabel,
  formatTakeoffTotal,
  takeoffPricedTotal,
  checklistCategoryLabel,
  checklistStatusLabel,
  nextChecklistStatus,
  checklistDueUrgency,
  bidFormKeyLabel,
  bidFormStatusLabel,
  bidFormFieldLabel,
  unfilledFieldsSummary,
  formFieldDisplayValue,
  isFormEditable,
  completenessPercent,
  completenessSummary,
  isPacketComplete,
  companyDocKindLabel,
  companyDocMetadataFields,
  companyDocMetadataValue,
  companyDocExpiry,
  companyDocExpiryLabel,
  companyDocFileLabel,
  outreachKindLabel,
  outreachStatusLabel,
  outreachSendGate,
  outreachSendResultLabel,
  outreachChannelForContact,
  encodeTextToBase64,
  validateTakeoffForm,
  validateCompanyDocForm,
  validateOutreachDraftForm,
} from "../lib/phase10b-utils";

const NOW = new Date("2026-12-01T12:00:00Z");

describe("document kinds and extraction status", () => {
  it("labels every document kind", () => {
    expect(bidDocumentKindLabel("plans")).toBe("Plans");
    expect(bidDocumentKindLabel("specs")).toBe("Specifications");
    expect(bidDocumentKindLabel("solicitation")).toBe("Solicitation");
    expect(bidDocumentKindLabel("company_doc")).toBe("Company document");
    expect(bidDocumentKindLabel("form")).toBe("Form");
    expect(bidDocumentKindLabel("other")).toBe("Other");
    expect(bidDocumentKindLabel(null)).toBe("Unknown");
  });

  it("distinguishes never-extracted from extracted from no-text", () => {
    expect(extractionStatus(null)).toBe("not_extracted");
    expect(extractionStatus(undefined)).toBe("not_extracted");
    expect(extractionStatus("Some text")).toBe("extracted");
    expect(extractionStatus("")).toBe("no_text");
    expect(extractionStatus("   ")).toBe("no_text");
    expect(extractionStatusLabel("no_text")).toBe("No extractable text — scanned document?");
    expect(extractionStatusLabel("not_extracted")).toBe("Not extracted yet");
    expect(extractionStatusLabel("extracted")).toBe("Text extracted");
  });
});

describe("takeoff line-total math", () => {
  it("multiplies quantity by snapshot price to 2 decimals", () => {
    expect(takeoffLineTotal(3, "185.00")).toBe("555.00");
    expect(takeoffLineTotal("1200", "0.50")).toBe("600.00");
    expect(takeoffLineTotal(2.5, 10)).toBe("25.00");
  });

  it("keeps an explicit $0 line distinct from an unpriced line", () => {
    expect(takeoffLineTotal(1200, "0.00")).toBe("0.00");
    expect(takeoffPricing("0.00", "0.00")).toBe("zero");
    expect(takeoffPricing(null, null)).toBe("unpriced");
    expect(takeoffPricing("185.00", "555.00")).toBe("priced");
    expect(formatTakeoffTotal("555.00")).toBe("$555.00");
    expect(formatTakeoffTotal("0.00")).toBe("$0.00");
    expect(formatTakeoffTotal(null)).toBe("Unpriced");
    expect(takeoffPricingLabel("zero")).toContain("$0 line");
    expect(takeoffPricingLabel("unpriced")).toContain("Unpriced");
  });

  it("returns null while unpriced — never an invented price", () => {
    expect(takeoffLineTotal(250, null)).toBeNull();
    expect(takeoffLineTotal(null, "10.00")).toBeNull();
    expect(takeoffLineTotal("abc", "10.00")).toBeNull();
  });

  it("sums only priced lines for the takeoff total", () => {
    expect(
      takeoffPricedTotal([
        { lineTotal: "555.00" },
        { lineTotal: "0.00" },
        { lineTotal: null },
      ]),
    ).toBe(555);
    expect(takeoffPricedTotal([{ lineTotal: null }])).toBe(0);
  });

  it("labels units", () => {
    expect(takeoffUnitLabel("lf")).toBe("lin ft");
    expect(takeoffUnitLabel("sf")).toBe("sq ft");
    expect(takeoffUnitLabel("lot")).toBe("lot");
  });

  it("validates the takeoff form like the server schema", () => {
    const base = { label: "Paint", quantityText: "3", unit: "ea", unitPriceText: "" };
    expect(validateTakeoffForm(base)).toEqual([]);
    expect(validateTakeoffForm({ ...base, label: "" })).toContain("Label is required");
    expect(validateTakeoffForm({ ...base, quantityText: "0" })).toContain(
      "Quantity must be a number greater than 0",
    );
    expect(validateTakeoffForm({ ...base, quantityText: "lots" })).toContain(
      "Quantity must be a number greater than 0",
    );
    expect(validateTakeoffForm({ ...base, unit: "ton" })).toContain("Choose a unit");
    expect(validateTakeoffForm({ ...base, unitPriceText: "-5" })).toContain(
      "Unit price must be $0 or more",
    );
  });
});

describe("checklist due urgency", () => {
  it("labels categories and statuses", () => {
    expect(checklistCategoryLabel("bond")).toBe("Bond");
    expect(checklistCategoryLabel("deadline")).toBe("Deadline");
    expect(checklistStatusLabel("blocked")).toBe("Blocked");
    expect(checklistStatusLabel("na")).toBe("Not applicable");
    expect(nextChecklistStatus("pending")).toBe("done");
    expect(nextChecklistStatus("done")).toBe("pending");
    expect(nextChecklistStatus("blocked")).toBe("pending");
  });

  it("flags due within 7 days, overdue, and ignores done/na items", () => {
    expect(checklistDueUrgency("2026-12-05T17:00:00Z", "pending", NOW)).toBe("due_soon");
    expect(checklistDueUrgency("2026-11-28T17:00:00Z", "pending", NOW)).toBe("overdue");
    expect(checklistDueUrgency("2026-12-20T17:00:00Z", "pending", NOW)).toBe("upcoming");
    expect(checklistDueUrgency("2026-11-28T17:00:00Z", "done", NOW)).toBeNull();
    expect(checklistDueUrgency("2026-11-28T17:00:00Z", "na", NOW)).toBeNull();
    expect(checklistDueUrgency(null, "pending", NOW)).toBeNull();
  });
});

describe("form unfilled-field display", () => {
  it("labels form keys, statuses and fields", () => {
    expect(bidFormKeyLabel("bid_form")).toBe("Bid Form");
    expect(bidFormKeyLabel("non_collusion")).toBe("Non-Collusion Affidavit");
    expect(bidFormKeyLabel("w9")).toBe("W-9");
    expect(bidFormStatusLabel("ready")).toBe("Ready");
    expect(bidFormStatusLabel("submitted")).toBe("Submitted");
    expect(bidFormFieldLabel("ein")).toBe("EIN");
    expect(bidFormFieldLabel("bidAmount")).toBe("Bid amount");
  });

  it("names unfilled fields plainly and never invents values", () => {
    expect(unfilledFieldsSummary([])).toBe("All fields filled");
    expect(unfilledFieldsSummary(["ein"])).toBe("Not filled (no source on file): EIN");
    expect(unfilledFieldsSummary(["ein", "suretyName"])).toContain("EIN");
    expect(unfilledFieldsSummary(["ein", "suretyName"])).toContain("Surety name");
    expect(formFieldDisplayValue(null)).toBe("Not filled");
    expect(formFieldDisplayValue("")).toBe("Not filled");
    expect(formFieldDisplayValue("555.00")).toBe("555.00");
  });

  it("treats submitted as terminal", () => {
    expect(isFormEditable("draft")).toBe(true);
    expect(isFormEditable("ready")).toBe(true);
    expect(isFormEditable("submitted")).toBe(false);
  });
});

describe("packet completeness display", () => {
  it("computes percent and summary from the backend snapshot", () => {
    const c = { total: 11, done: 3, blocked: 1, missing: ["a", "b"] };
    expect(completenessPercent(c)).toBe(27);
    expect(completenessSummary(c)).toBe("3 of 11 complete · 1 blocked");
    expect(isPacketComplete(c)).toBe(false);
    expect(isPacketComplete({ total: 11, done: 11, blocked: 0, missing: [] })).toBe(true);
    expect(isPacketComplete(null)).toBe(false);
    expect(completenessSummary(null)).toContain("No packet yet");
    expect(completenessPercent({ total: 0, done: 0, blocked: 0, missing: [] })).toBe(0);
  });
});

describe("company-doc expiry classification", () => {
  it("labels kinds and metadata fields per kind", () => {
    expect(companyDocKindLabel("insurance_cert")).toBe("Insurance certificate");
    expect(companyDocKindLabel("past_project")).toBe("Past project");
    expect(companyDocMetadataFields("past_project")).toEqual([
      "client",
      "value",
      "year",
      "description",
    ]);
    expect(companyDocMetadataFields("reference")).toEqual(["name", "phone", "email", "company"]);
    expect(companyDocMetadataValue({ client: "City of Detroit", value: 180000 }, "client")).toBe(
      "City of Detroit",
    );
    expect(companyDocMetadataValue(null, "client")).toBe("—");
  });

  it("classifies expiry with the 30-day window", () => {
    expect(companyDocExpiry("2026-11-15T00:00:00Z", NOW)).toBe("expired");
    expect(companyDocExpiry("2026-12-20T00:00:00Z", NOW)).toBe("expiring_soon");
    expect(companyDocExpiry("2027-06-01T00:00:00Z", NOW)).toBe("ok");
    expect(companyDocExpiry(null, NOW)).toBe("no_expiry");
    expect(companyDocExpiryLabel("expiring_soon")).toBe("Expiring soon (within 30 days)");
    expect(companyDocExpiryLabel("expired")).toBe("Expired");
  });

  it("never claims a file is attached for metadata-only rows", () => {
    expect(companyDocFileLabel(null, null)).toBe("Metadata only — no file attached");
    expect(companyDocFileLabel(null, "w9.pdf")).toBe("Metadata only — no file attached");
    expect(companyDocFileLabel("abc.pdf", "w9.pdf")).toBe("File attached: w9.pdf");
  });

  it("validates the company-doc form like the server schema", () => {
    expect(validateCompanyDocForm({ kind: "license", title: "License", expiresAtText: "" })).toEqual([]);
    expect(validateCompanyDocForm({ kind: "license", title: "", expiresAtText: "" })).toContain(
      "Title is required",
    );
    expect(validateCompanyDocForm({ kind: "license", title: "x", expiresAtText: "not a date" })).toContain(
      "Expiry date is not a valid date",
    );
  });
});

describe("outreach send-gate logic", () => {
  it("labels kinds and statuses", () => {
    expect(outreachKindLabel("sub")).toBe("Subcontractor");
    expect(outreachKindLabel("supplier")).toBe("Supplier");
    expect(outreachStatusLabel("approved")).toBe("Approved — ready to send");
    expect(outreachStatusLabel("sent")).toBe("Sent");
  });

  it("only lets approved drafts send", () => {
    expect(outreachSendGate("draft").canSend).toBe(false);
    expect(outreachSendGate("draft").reason).toContain("approval");
    expect(outreachSendGate("approved").canSend).toBe(true);
    expect(outreachSendGate("sent").canSend).toBe(false);
    expect(outreachSendGate("declined").canSend).toBe(false);
  });

  it("labels honest send refusals instead of a fake sent", () => {
    expect(outreachSendResultLabel({ sent: true, channel: "email" })).toBe("Sent via email");
    expect(outreachSendResultLabel({ sent: true, channel: "sms" })).toBe("Sent via SMS");
    expect(
      outreachSendResultLabel({ sent: false, reason: "not_configured", missingVars: ["SENDGRID_API_KEY"] }),
    ).toBe("Not sent — provider not configured (missing: SENDGRID_API_KEY)");
    expect(outreachSendResultLabel({ sent: false, reason: "not_configured" })).toBe(
      "Not sent — provider not configured",
    );
    expect(outreachSendResultLabel({ sent: false, reason: "no_recipient" })).toBe(
      "Not sent — no recipient contact on the draft",
    );
    expect(outreachSendResultLabel(null)).toBe("Not sent yet");
  });

  it("picks the channel from the contact", () => {
    expect(outreachChannelForContact("bob@example.com")).toBe("email");
    expect(outreachChannelForContact("+13135550100")).toBe("sms");
    expect(outreachChannelForContact(null)).toBeNull();
  });

  it("validates the outreach draft form", () => {
    expect(validateOutreachDraftForm({ kind: "sub", recipientName: "", recipientContact: "" })).toEqual([]);
    expect(validateOutreachDraftForm({ kind: "other", recipientName: "", recipientContact: "" })).toContain(
      "Choose sub or supplier",
    );
  });
});

describe("base64 text encoding for uploads", () => {
  it("round-trips through the standard base64 alphabet", () => {
    // "Hello, world!" in base64 — a fixed vector, not environment-dependent.
    expect(encodeTextToBase64("Hello, world!")).toBe("SGVsbG8sIHdvcmxkIQ==");
    expect(encodeTextToBase64("")).toBe("");
    // Non-ASCII survives the UTF-8 path.
    expect(encodeTextToBase64("café")).toBe("Y2Fmw6k=");
  });
});
