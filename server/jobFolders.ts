/**
 * Phase 10E — job folders: a pure READ aggregation, no new storage.
 *
 * One view per job: the job, the client, estimates, invoices +
 * payments, Phase 3 photos (by stage), the Phase 10B bid packet
 * (documents / takeoffs / checklist / forms) when the job came from
 * a bid — linked via the lead → bidOpportunity chain where it
 * exists, never invented — Phase 10D social posts + review
 * responses for the job, Phase 10E job documents, Phase 5
 * communications, and Phase 10C phone calls for the client.
 *
 * Every section lists real rows or an explicit empty state — never
 * invented entries. Cross-tenant reads return NOT_FOUND (the router
 * throws when the job itself is not in this business).
 */
import * as db from "./db";
import { getBidOpportunityById } from "./bidBoard";
import { getBidDocuments } from "./bidDocs";
import { getBidTakeoffs } from "./bidTakeoffs";
import { getBidChecklistItems, getBidForms } from "./bidForms";
import { getPhoneCallsForClient } from "./receptionist";

export interface FolderSection<T> {
  items: T[];
  empty: boolean;
  /** Plain-language note shown when the section is empty. */
  note: string | null;
}

function section<T>(items: T[], emptyNote: string): FolderSection<T> {
  return { items, empty: items.length === 0, note: items.length === 0 ? emptyNote : null };
}

export interface JobFolder {
  job: NonNullable<Awaited<ReturnType<typeof db.getServiceRequestById>>>;
  client: NonNullable<Awaited<ReturnType<typeof db.getClientById>>>;
  estimates: FolderSection<Awaited<ReturnType<typeof db.getEstimatesForServiceRequest>>[number]>;
  invoices: FolderSection<{
    invoice: Awaited<ReturnType<typeof db.getInvoicesForServiceRequest>>[number];
    payments: Awaited<ReturnType<typeof db.getPayments>>[number][];
  }>;
  photos: {
    before: Awaited<ReturnType<typeof db.getJobPhotos>>;
    during: Awaited<ReturnType<typeof db.getJobPhotos>>;
    after: Awaited<ReturnType<typeof db.getJobPhotos>>;
    empty: boolean;
    note: string | null;
  };
  bid: FolderSection<unknown> & {
    opportunity: Awaited<ReturnType<typeof getBidOpportunityById>> | null;
    documents: Awaited<ReturnType<typeof getBidDocuments>>;
    takeoffs: Awaited<ReturnType<typeof getBidTakeoffs>>;
    checklist: Awaited<ReturnType<typeof getBidChecklistItems>>;
    forms: Awaited<ReturnType<typeof getBidForms>>;
  };
  socialPosts: FolderSection<Awaited<ReturnType<typeof db.getSocialPosts>>[number]>;
  reviewResponses: FolderSection<Awaited<ReturnType<typeof db.getReviewResponses>>[number]>;
  jobDocuments: FolderSection<Awaited<ReturnType<typeof db.getJobDocuments>>[number]>;
  communications: FolderSection<Awaited<ReturnType<typeof db.getClientCommunications>>[number]>;
  phoneCalls: FolderSection<Awaited<ReturnType<typeof getPhoneCallsForClient>>[number]>;
}

/**
 * Build the folder for one job. Throws when the job is not in this
 * business (the router maps it to NOT_FOUND).
 */
export async function getJobFolder(businessId: number, jobId: number): Promise<JobFolder> {
  const job = await db.getServiceRequestById(businessId, jobId);
  if (!job) throw new Error(`Job ${jobId} not found`);
  const client = await db.getClientById(businessId, job.clientId);
  if (!client) throw new Error(`Client ${job.clientId} for job ${jobId} not found`);

  const [estimates, invoices, photos, socialPosts, reviewResponses, jobDocuments, communications, phoneCalls] =
    await Promise.all([
      db.getEstimatesForServiceRequest(businessId, jobId),
      db.getInvoicesForServiceRequest(businessId, jobId),
      db.getJobPhotos(businessId, jobId),
      db.getSocialPosts(businessId, { jobId }),
      db.getReviewResponses(businessId, { serviceRequestId: jobId }),
      db.getJobDocuments(businessId, { jobId }),
      db.getClientCommunications(businessId, job.clientId),
      getPhoneCallsForClient(businessId, job.clientId),
    ]);

  const invoicesWithPayments = await Promise.all(
    invoices.map(async (invoice) => ({
      invoice,
      payments: await db.getPayments(businessId, invoice.id),
    })),
  );

  const before = photos.filter((p) => p.stage === "before");
  const during = photos.filter((p) => p.stage === "during");
  const after = photos.filter((p) => p.stage === "after");

  // Bid section: the link is lead → bidOpportunityId, where it
  // exists. No lead or no bid opportunity on the lead = the job did
  // not come from a bid; the section is empty with a plain note —
  // never an invented link.
  const lead = await db.getLeadByServiceRequestId(businessId, jobId);
  let opportunity: Awaited<ReturnType<typeof getBidOpportunityById>> = null;
  let bidDocuments: Awaited<ReturnType<typeof getBidDocuments>> = [];
  let bidTakeoffs: Awaited<ReturnType<typeof getBidTakeoffs>> = [];
  let bidChecklist: Awaited<ReturnType<typeof getBidChecklistItems>> = [];
  let bidForms: Awaited<ReturnType<typeof getBidForms>> = [];
  if (lead?.bidOpportunityId != null) {
    opportunity = await getBidOpportunityById(businessId, lead.bidOpportunityId);
    if (opportunity) {
      [bidDocuments, bidTakeoffs, bidChecklist, bidForms] = await Promise.all([
        getBidDocuments(businessId, opportunity.id),
        getBidTakeoffs(businessId, opportunity.id),
        getBidChecklistItems(businessId, opportunity.id),
        getBidForms(businessId, opportunity.id),
      ]);
    }
  }
  const bidItemCount = bidDocuments.length + bidTakeoffs.length + bidChecklist.length + bidForms.length;

  return {
    job,
    client,
    estimates: section(estimates, "No estimates converted into this job yet."),
    invoices: section(invoicesWithPayments, "No invoices raised against this job yet."),
    photos: {
      before,
      during,
      after,
      empty: photos.length === 0,
      note: photos.length === 0 ? "No photos uploaded for this job yet." : null,
    },
    bid: {
      items: bidItemCount > 0 ? [opportunity] : [],
      empty: bidItemCount === 0,
      note:
        bidItemCount === 0
          ? opportunity
            ? "This job came from a bid opportunity, but the packet has no documents, takeoffs, checklist items or forms yet."
            : "This job did not come from a bid opportunity — no bid packet linked."
          : null,
      opportunity,
      documents: bidDocuments,
      takeoffs: bidTakeoffs,
      checklist: bidChecklist,
      forms: bidForms,
    },
    socialPosts: section(socialPosts, "No social posts drafted from this job yet."),
    reviewResponses: section(reviewResponses, "No review responses for this job yet."),
    jobDocuments: section(jobDocuments, "No paperwork generated for this job yet."),
    communications: section(communications, "No communications logged for this client yet."),
    phoneCalls: section(phoneCalls, "No phone calls logged for this client yet."),
  };
}
