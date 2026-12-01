/**
 * Phase 10E (app) — pure helpers in lib/phase10e-utils.ts: job-document
 * kind/status labels and approval-gate button rules, change-order
 * version + supersedes labels, send/generate result labels (never a
 * fake success), generate + template form validation, nightly-digest
 * counts / date helpers / partial-day honesty copy. No DB, no network
 * — deterministic.
 *
 * Fixtures below are the real seeded rows (verified live against
 * :3000 on 2026-12-01): the four b1 job documents on the faucet job
 * (contract draft $174.90 total, change order v1 approved, pay app
 * draft billed $174.90 / paid $174.90 / balance $0.00, material order
 * draft) and the stored nightly digest for 2026-12-01 (approvals 5,
 * deadlines 4, urgent 0, unanswered 2, overdue 1).
 */
import { describe, it, expect } from "vitest";
import {
  EXPORT_PDF_LABEL,
  JOB_DOCUMENT_KINDS,
  JOB_DOCUMENT_STATUSES,
  STAFF_RECORDED_SIGNATURE_COPY,
  TEMPLATE_PLACEHOLDERS,
  canApproveJobDocument,
  canDeclineJobDocument,
  canSendJobDocument,
  canSignJobDocument,
  canVoidJobDocument,
  changeOrderVersionLabel,
  digestDateLabel,
  digestPartialDayNote,
  formatShortDateTime,
  jobDocumentGenerateResultLabel,
  jobDocumentKindLabel,
  jobDocumentSendResultLabel,
  jobDocumentStatusLabel,
  needsOwnerCardLabel,
  needsOwnerCount,
  sortJobDocuments,
  supersedesLabel,
  todayDateKey,
  validateChangeOrderLines,
  validateDigestDate,
  validateDocumentTemplateForm,
  validateGenerateDocumentForm,
  type JobDocumentSendResult,
} from "../lib/phase10e-utils";

/** Seeded b1 digest counts (nightlyDigests 2026-12-01, live 2026-12-01). */
const SEEDED_DIGEST = {
  needsOwner: {
    approvals: { totalCount: 5 },
    deadlines: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }],
    urgent: [],
    unansweredEstimates: [{ id: 1 }, { id: 2 }],
    overdueInvoices: [{ id: 1 }],
  },
};

describe("job document kind labels", () => {
  it("labels every kind", () => {
    expect(jobDocumentKindLabel("contract")).toBe("Contract");
    expect(jobDocumentKindLabel("change_order")).toBe("Change Order");
    expect(jobDocumentKindLabel("pay_app")).toBe("Payment Application");
    expect(jobDocumentKindLabel("material_order")).toBe("Material Order");
  });

  it("lists exactly the four kinds", () => {
    expect([...JOB_DOCUMENT_KINDS]).toEqual(["contract", "change_order", "pay_app", "material_order"]);
  });

  it("falls back for unknown kinds", () => {
    expect(jobDocumentKindLabel("mystery")).toBe("mystery");
    expect(jobDocumentKindLabel(null)).toBe("Unknown");
  });
});

describe("job document status labels", () => {
  it("labels every status", () => {
    expect(jobDocumentStatusLabel("draft")).toBe("Draft");
    expect(jobDocumentStatusLabel("approved")).toBe("Approved");
    expect(jobDocumentStatusLabel("sent")).toBe("Sent");
    expect(jobDocumentStatusLabel("signed")).toBe("Signed");
    expect(jobDocumentStatusLabel("void")).toBe("Void");
  });

  it("lists exactly the five statuses", () => {
    expect([...JOB_DOCUMENT_STATUSES]).toEqual(["draft", "approved", "sent", "signed", "void"]);
  });
});

describe("job document approval gates", () => {
  it("approve and decline only from draft", () => {
    expect(canApproveJobDocument("draft")).toBe(true);
    expect(canDeclineJobDocument("draft")).toBe(true);
    for (const status of ["approved", "sent", "signed", "void"]) {
      expect(canApproveJobDocument(status)).toBe(false);
      expect(canDeclineJobDocument(status)).toBe(false);
    }
  });

  it("void from draft or approved only", () => {
    expect(canVoidJobDocument("draft")).toBe(true);
    expect(canVoidJobDocument("approved")).toBe(true);
    for (const status of ["sent", "signed", "void"]) {
      expect(canVoidJobDocument(status)).toBe(false);
    }
  });

  it("send only from approved — the hard gate", () => {
    expect(canSendJobDocument("approved")).toBe(true);
    for (const status of ["draft", "sent", "signed", "void"]) {
      expect(canSendJobDocument(status)).toBe(false);
    }
  });

  it("sign only from sent", () => {
    expect(canSignJobDocument("sent")).toBe(true);
    for (const status of ["draft", "approved", "signed", "void"]) {
      expect(canSignJobDocument(status)).toBe(false);
    }
  });

  it("no gate is open on a null or unknown status", () => {
    expect(canApproveJobDocument(null)).toBe(false);
    expect(canDeclineJobDocument(undefined)).toBe(false);
    expect(canVoidJobDocument("mystery")).toBe(false);
    expect(canSendJobDocument(null)).toBe(false);
    expect(canSignJobDocument(undefined)).toBe(false);
  });
});

describe("job document sorting", () => {
  it("drafts first, then newest first", () => {
    const docs = [
      { id: 3, status: "approved", createdAt: "2026-12-01T10:00:00.000Z" },
      { id: 1, status: "draft", createdAt: "2026-11-30T10:00:00.000Z" },
      { id: 4, status: "draft", createdAt: "2026-12-01T09:00:00.000Z" },
      { id: 2, status: "signed", createdAt: "2026-12-01T11:00:00.000Z" },
    ];
    expect(sortJobDocuments(docs).map((d) => d.id)).toEqual([4, 1, 2, 3]);
  });

  it("does not mutate the input", () => {
    const docs = [
      { id: 1, status: "approved", createdAt: "2026-12-01T10:00:00.000Z" },
      { id: 2, status: "draft", createdAt: "2026-12-01T09:00:00.000Z" },
    ];
    const sorted = sortJobDocuments(docs);
    expect(docs[0].id).toBe(1);
    expect(sorted[0].id).toBe(2);
  });
});

describe("change order version labels", () => {
  it("labels change orders with their version", () => {
    expect(changeOrderVersionLabel("change_order", 1)).toBe("Change Order v1");
    expect(changeOrderVersionLabel("change_order", 2)).toBe("Change Order v2");
  });

  it("labels other kinds without a version", () => {
    expect(changeOrderVersionLabel("contract", 1)).toBe("Contract");
    expect(changeOrderVersionLabel("pay_app", 1)).toBe("Payment Application");
    expect(changeOrderVersionLabel("material_order", 1)).toBe("Material Order");
  });

  it("supersedes label names the superseded version and id", () => {
    expect(supersedesLabel(2, 1)).toBe("Supersedes Change Order v1 (#2)");
    expect(supersedesLabel(2, null)).toBe("Supersedes document #2");
    expect(supersedesLabel(null, null)).toBeNull();
  });
});

describe("job document send result labels", () => {
  it("labels a real send as sent", () => {
    const result: JobDocumentSendResult = { sent: true, channel: "email", providerMessageId: "x" };
    expect(jobDocumentSendResultLabel(result)).toContain("Sent");
  });

  it("labels the unconfigured refusal honestly and names the missing vars", () => {
    const result: JobDocumentSendResult = {
      sent: false,
      reason: "not_configured",
      missingVars: ["SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL"],
    };
    const label = jobDocumentSendResultLabel(result);
    expect(label).toContain("Not sent");
    expect(label).toContain("SENDGRID_API_KEY");
    expect(label).toContain("SENDGRID_FROM_EMAIL");
    expect(label).toContain("stays approved");
    expect(label).not.toContain("Sent —");
  });

  it("labels the no-recipient refusal honestly", () => {
    const result: JobDocumentSendResult = { sent: false, reason: "no_recipient" };
    const label = jobDocumentSendResultLabel(result);
    expect(label).toContain("no email address on file");
    expect(label).toContain("stays approved");
  });

  it("labels a provider error without claiming a send", () => {
    const result: JobDocumentSendResult = { sent: false, reason: "error", error: "boom" };
    const label = jobDocumentSendResultLabel(result);
    expect(label).toContain("Not sent");
    expect(label).toContain("boom");
  });
});

describe("job document generate result labels", () => {
  it("flags needsReview drafts plainly", () => {
    const label = jobDocumentGenerateResultLabel({ needsReview: true, kind: "pay_app", version: 1 });
    expect(label).toContain("Payment Application");
    expect(label).toContain("placeholders");
    expect(label).toContain("review it before approving");
  });

  it("labels a clean draft from the job's real details", () => {
    const label = jobDocumentGenerateResultLabel({ needsReview: false, kind: "change_order", version: 2 });
    expect(label).toBe("Change Order v2 draft created from the job's real details.");
  });
});

describe("staff-recorded signature copy", () => {
  it("says staff-recorded and never claims a cryptographic signature", () => {
    expect(STAFF_RECORDED_SIGNATURE_COPY).toContain("staff-recorded");
    expect(STAFF_RECORDED_SIGNATURE_COPY).toContain("not a cryptographic");
    expect(STAFF_RECORDED_SIGNATURE_COPY).toContain("No electronic-signature provider is connected");
  });

  it("export PDF label is exact", () => {
    expect(EXPORT_PDF_LABEL).toBe("Export PDF");
  });
});

describe("generate document form validation", () => {
  it("requires a job and a kind", () => {
    expect(validateGenerateDocumentForm({ jobId: null, kind: null })).toEqual([
      "Pick a job to generate from.",
      "Pick a document kind.",
    ]);
    expect(validateGenerateDocumentForm({ jobId: 1, kind: "contract" })).toEqual([]);
  });

  it("rejects an unknown kind", () => {
    expect(validateGenerateDocumentForm({ jobId: 1, kind: "mystery" })).toEqual([
      "Document kind must be contract, change order, payment application or material order.",
    ]);
  });
});

describe("change order line validation", () => {
  it("accepts a priced line and a $0 line", () => {
    expect(
      validateChangeOrderLines([
        { description: "Shut-off valve", quantity: 1, unitPrice: 45 },
        { description: "Extra labour", quantity: 2, unitPrice: null },
      ]),
    ).toEqual([]);
  });

  it("rejects a missing description, a non-positive quantity and a negative price", () => {
    const errors = validateChangeOrderLines([
      { description: "  ", quantity: 0, unitPrice: -5 },
      { description: "Valve", quantity: null, unitPrice: null },
    ]);
    expect(errors).toContain("Change line 1: add a description of the changed scope.");
    expect(errors).toContain("Change line 1: quantity must be greater than 0.");
    expect(errors).toContain("Change line 1: unit price must be 0 or more (leave it blank for a $0 line).");
    expect(errors).toContain("Change line 2: quantity must be greater than 0.");
  });

  it("an empty change list is valid — the backend flags it as a placeholder instead", () => {
    expect(validateChangeOrderLines([])).toEqual([]);
  });
});

describe("document template form validation", () => {
  it("requires a kind, a name and a body", () => {
    expect(validateDocumentTemplateForm({ kind: null, name: "", bodyTemplate: "" })).toEqual([
      "Pick a document kind.",
      "Give the template a name.",
      "Write the template body — use {{placeholders}} for client, job and totals.",
    ]);
    expect(
      validateDocumentTemplateForm({
        kind: "contract",
        name: "Standard contract",
        bodyTemplate: "Between {{businessName}} and {{clientName}}.",
      }),
    ).toEqual([]);
  });

  it("lists the backend's template placeholders", () => {
    expect([...TEMPLATE_PLACEHOLDERS]).toEqual([
      "clientName",
      "jobAddress",
      "jobTitle",
      "businessName",
      "businessPhone",
      "businessEmail",
      "estimateNumber",
      "total",
    ]);
  });
});

describe("nightly digest counts", () => {
  it("sums the seeded digest's needs-owner items: 5 + 4 + 0 + 2 + 1 = 12", () => {
    expect(needsOwnerCount(SEEDED_DIGEST)).toBe(12);
  });

  it("returns 0 for a null digest or an empty digest", () => {
    expect(needsOwnerCount(null)).toBe(0);
    expect(needsOwnerCount(undefined)).toBe(0);
    expect(
      needsOwnerCount({
        needsOwner: {
          approvals: { totalCount: 0 },
          deadlines: [],
          urgent: [],
          unansweredEstimates: [],
          overdueInvoices: [],
        },
      }),
    ).toBe(0);
  });

  it("labels the dashboard card count", () => {
    expect(needsOwnerCardLabel(1)).toBe("1 item needs the owner");
    expect(needsOwnerCardLabel(12)).toBe("12 items need the owner");
  });
});

describe("nightly digest dates", () => {
  it("accepts YYYY-MM-DD and rejects anything else", () => {
    expect(validateDigestDate("2026-12-01")).toEqual([]);
    expect(validateDigestDate("12/01/2026")).toEqual(["Date must be YYYY-MM-DD, e.g. 2026-12-01."]);
    expect(validateDigestDate("2026-12-1")).toEqual(["Date must be YYYY-MM-DD, e.g. 2026-12-01."]);
    expect(validateDigestDate("")).toEqual(["Date must be YYYY-MM-DD, e.g. 2026-12-01."]);
  });

  it("todayDateKey renders YYYY-MM-DD", () => {
    expect(todayDateKey(new Date(2026, 11, 1, 8, 30))).toBe("2026-12-01");
  });

  it("flags today as a partial-day snapshot and past dates as full", () => {
    expect(digestPartialDayNote("2026-12-01", "2026-12-01")).toContain("partial-day snapshot");
    expect(digestPartialDayNote("2026-12-01", "2026-12-01")).toContain("today's records so far");
    expect(digestPartialDayNote("2026-11-30", "2026-12-01")).toBeNull();
  });

  it("labels a digest date in words", () => {
    expect(digestDateLabel("2026-12-01")).toBe("Tuesday, December 1, 2026");
    expect(digestDateLabel("not-a-date")).toBe("not-a-date");
  });
});

describe("formatShortDateTime", () => {
  it("renders a date and never renders Invalid Date", () => {
    expect(formatShortDateTime("2026-12-01T10:00:00.000Z")).toContain("Dec 1, 2026");
    expect(formatShortDateTime(null)).toBe("—");
    expect(formatShortDateTime(undefined)).toBe("—");
    expect(formatShortDateTime("garbage")).toBe("—");
  });
});
