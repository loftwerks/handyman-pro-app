import * as db from "./db";
import { sendAppointmentReminderChannels, sendQueuedOverdueReminders } from "./integrations/delivery";
import { getDefaultReminderLeadHours } from "./integrations/service";
import { runAutomationRules } from "./automations";
import { pullBidSourcesForBusiness } from "./bidBoard";

/**
 * Recurring Service Scheduler
 * Processes recurring services (generates service requests) and sends
 * appointment reminders on a daily tick. Started from the server entrypoint
 * (server/_core/index.ts) via initializeScheduler().
 *
 * The last tick's status is kept in memory and exposed via
 * system.schedulerStatus so a silent scheduler failure is detectable from
 * the app (dashboard) and via tRPC.
 */

export interface SchedulerStatus {
  lastRunAt: string | null;
  servicesExamined: number;
  jobsGenerated: number;
  remindersSent: number;
  remindersSkipped: number;
  estimatesExpired: number;
  invoicesOverdue: number;
  overdueRemindersQueued: number;
  /** Phase 7: appointment reminders actually sent by SMS / email (providers configured). */
  remindersSmsSent: number;
  remindersEmailSent: number;
  /** Phase 7: queued overdue reminders actually sent by email in this tick. */
  overdueRemindersSent: number;
  /** Phase 9: automation rules run / actions taken in this tick. */
  automationsRun: number;
  automationsSent: number;
  automationsQueued: number;
  automationsSkipped: number;
  /** Phase 10A: bid-board daily pull (per business). */
  bidPullsRun: number;
  bidPullsInserted: number;
  bidPullsSkipped: number;
  lastError: string | null;
  lastRunDurationMs: number | null;
  totalRuns: number;
}

const status: SchedulerStatus = {
  lastRunAt: null,
  servicesExamined: 0,
  jobsGenerated: 0,
  remindersSent: 0,
  remindersSkipped: 0,
  estimatesExpired: 0,
  invoicesOverdue: 0,
  overdueRemindersQueued: 0,
  remindersSmsSent: 0,
  remindersEmailSent: 0,
  overdueRemindersSent: 0,
  automationsRun: 0,
  automationsSent: 0,
  automationsQueued: 0,
  automationsSkipped: 0,
  bidPullsRun: 0,
  bidPullsInserted: 0,
  bidPullsSkipped: 0,
  lastError: null,
  lastRunDurationMs: null,
  totalRuns: 0,
};

// Last-run status per business (a business admin only ever sees their own
// slice; the global aggregate is for the server log / platform use).
const statusByBusiness = new Map<number, SchedulerStatus>();
const businessRuns = new Map<number, number>();

function emptyStatus(): SchedulerStatus {
  return {
    lastRunAt: null,
    servicesExamined: 0,
    jobsGenerated: 0,
    remindersSent: 0,
    remindersSkipped: 0,
    estimatesExpired: 0,
    invoicesOverdue: 0,
    overdueRemindersQueued: 0,
    remindersSmsSent: 0,
    remindersEmailSent: 0,
    overdueRemindersSent: 0,
    automationsRun: 0,
    automationsSent: 0,
    automationsQueued: 0,
    automationsSkipped: 0,
    bidPullsRun: 0,
    bidPullsInserted: 0,
    bidPullsSkipped: 0,
    lastError: null,
    lastRunDurationMs: null,
    totalRuns: 0,
  };
}

export function getSchedulerStatus(businessId?: number): SchedulerStatus {
  if (businessId === undefined) return { ...status };
  const slice = statusByBusiness.get(businessId);
  return slice ? { ...slice } : emptyStatus();
}

interface ReminderTickResult {
  examined: number;
  sent: number;
  skipped: number;
  smsSent: number;
  emailSent: number;
}

/**
 * Find jobs whose scheduled time falls inside a recipient's reminder window
 * and send appointment reminders for them.
 *
 * Window rule (per recipient): a recipient with reminderHoursBefore = H is
 * reminded when the job is between H-24 and H hours away, so the default
 * 24h preference reminds about jobs scheduled tomorrow, and a 48h
 * preference reminds about jobs the day after tomorrow. A recipient whose
 * appointmentReminders preference is off is never reminded.
 *
 * Dedupe: a job that already has an appointment_reminder notification
 * created today is skipped, so a restart or double tick never double-reminds.
 */
export async function sendAppointmentReminders(businessId: number, now: Date = new Date()): Promise<ReminderTickResult> {
  const requests = await db.getServiceRequests(businessId);
  let examined = 0;
  let sent = 0;
  let skipped = 0;
  let smsSent = 0;
  let emailSent = 0;

  // Phase 7: the default reminder lead time can be set in integration
  // settings (SendGrid/Twilio); a per-recipient preference still wins.
  const defaultLeadHours = (await getDefaultReminderLeadHours(businessId)) ?? 24;

  for (const request of requests) {
    if (!request.scheduledDate) continue;
    if (request.status !== "scheduled" && request.status !== "in_progress") continue;

    const scheduledAt = new Date(request.scheduledDate);
    if (request.scheduledStartTime) {
      const match = /^(\d{1,2}):(\d{2})/.exec(request.scheduledStartTime);
      if (match) {
        scheduledAt.setHours(parseInt(match[1], 10), parseInt(match[2], 10), 0, 0);
      }
    }
    const hoursUntil = (scheduledAt.getTime() - now.getTime()) / (1000 * 60 * 60);
    if (hoursUntil < 0) continue; // already past

    const recipients: { recipientType: string; recipientId: number }[] = [
      { recipientType: "client", recipientId: request.clientId },
    ];
    if (request.technicianId) {
      recipients.push({ recipientType: "technician", recipientId: request.technicianId });
    }

    let due = false;
    for (const recipient of recipients) {
      const prefs = await db.getNotificationPreferences(businessId, recipient.recipientType, recipient.recipientId);
      if (prefs && !prefs.appointmentReminders) continue;
      const hoursBefore = prefs?.reminderHoursBefore ?? defaultLeadHours;
      if (hoursUntil <= hoursBefore && hoursUntil > hoursBefore - 24) {
        due = true;
        break;
      }
    }
    if (!due) continue;

    examined += 1;

    if (await db.hasAppointmentReminderToday(businessId, request.id)) {
      skipped += 1;
      console.log(`[Scheduler] Reminder skipped: job ${request.id} already reminded today`);
      continue;
    }

    try {
      await db.notifyAppointmentReminder(businessId, request.id);
      sent += 1;
      console.log(
        `[Scheduler] Reminder sent: job ${request.id} "${request.title}" scheduled ${scheduledAt.toISOString()}`,
      );
    } catch (error) {
      console.error(`[Scheduler] Reminder failed for job ${request.id}:`, error);
      throw error;
    }

    // Phase 7: SMS + email legs, when the providers are configured.
    // Best-effort and never fatal to the tick: a provider failure is
    // logged on the client record and counted, not thrown. When no
    // provider is configured this is a no-op (the in-app + push
    // reminder above is the whole reminder, as before).
    try {
      const channels = await sendAppointmentReminderChannels(businessId, request.id);
      if (channels.sms?.sent) smsSent += 1;
      if (channels.email?.sent) emailSent += 1;
    } catch (error) {
      console.error(`[Scheduler] Reminder SMS/email failed for job ${request.id}:`, error);
    }
  }

  return { examined, sent, skipped, smsSent, emailSent };
}

/**
 * One scheduler tick: generate service requests from due recurring services,
 * then send appointment reminders. Never throws — errors are recorded in
 * the last-run status so a silent failure is detectable.
 */
async function runBusinessTick(businessId: number, runStarted: string): Promise<SchedulerStatus> {
  const startedAt = Date.now();
  let servicesExamined = 0;
  let jobsGenerated = 0;
  let remindersSent = 0;
  let remindersSkipped = 0;
  let lastError: string | null = null;

  try {
    const result = await db.processRecurringServices(businessId);
    servicesExamined = result.examined;
    jobsGenerated = result.generated;
    if (result.errors > 0) {
      lastError = `${result.errors} recurring service(s) failed to generate`;
    }
    console.log(
      `[Scheduler] Tick ${runStarted} business ${businessId}: examined ${servicesExamined} due recurring service(s), generated ${jobsGenerated} job(s), ${result.errors} error(s)`,
    );
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    console.error(`[Scheduler] Tick ${runStarted} business ${businessId}: recurring processing failed:`, error);
  }

  let remindersSmsSent = 0;
  let remindersEmailSent = 0;
  try {
    const reminders = await sendAppointmentReminders(businessId);
    remindersSent = reminders.sent;
    remindersSkipped = reminders.skipped;
    remindersSmsSent = reminders.smsSent;
    remindersEmailSent = reminders.emailSent;
    console.log(
      `[Scheduler] Tick ${runStarted} business ${businessId}: reminders examined ${reminders.examined}, sent ${reminders.sent}, skipped ${reminders.skipped}, sms ${reminders.smsSent}, email ${reminders.emailSent}`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lastError = lastError ? `${lastError}; reminders failed: ${message}` : `reminders failed: ${message}`;
    console.error(`[Scheduler] Tick ${runStarted} business ${businessId}: appointment reminders failed:`, error);
  }

  // Phase 2 Step 0: expire sent/viewed estimates past their expiry date.
  // Its own try/catch so an expiry failure never blocks the other tick work.
  let estimatesExpired = 0;
  try {
    const expiredIds = await db.expireDueEstimates(businessId);
    estimatesExpired = expiredIds.length;
    if (estimatesExpired > 0) {
      console.log(`[Scheduler] Tick ${runStarted} business ${businessId}: expired ${estimatesExpired} estimate(s): ${expiredIds.join(", ")}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lastError = lastError ? `${lastError}; estimate expiry failed: ${message}` : `estimate expiry failed: ${message}`;
    console.error(`[Scheduler] Tick ${runStarted} business ${businessId}: estimate expiry failed:`, error);
  }

  // Phase 2: flip past-due sent invoices to overdue and queue reminders
  // on the configured cadence (businessSettings.overdueReminderDays).
  // Own try/catch so an overdue failure never blocks the other tick work.
  let invoicesOverdue = 0;
  let overdueRemindersQueued = 0;
  let overdueRemindersSent = 0;
  try {
    const overdue = await db.processOverdueInvoices(businessId);
    invoicesOverdue = overdue.overdueIds.length;
    overdueRemindersQueued = overdue.remindersQueued;
    if (invoicesOverdue > 0 || overdueRemindersQueued > 0) {
      console.log(
        `[Scheduler] Tick ${runStarted} business ${businessId}: ${invoicesOverdue} invoice(s) newly overdue, ${overdueRemindersQueued} overdue reminder(s) queued`,
      );
    }
    // Phase 7: send the queued overdue reminders by email when
    // SendGrid is configured. Best-effort: failures stay queued/failed
    // in the delivery log and never fail the tick.
    try {
      const sent = await sendQueuedOverdueReminders(businessId);
      overdueRemindersSent = sent.sent;
      if (sent.examined > 0) {
        console.log(
          `[Scheduler] Tick ${runStarted} business ${businessId}: overdue reminders examined ${sent.examined}, sent ${sent.sent}, failed ${sent.failed}${sent.skippedNotConfigured ? " (no email provider configured)" : ""}`,
        );
      }
    } catch (error) {
      console.error(`[Scheduler] Tick ${runStarted} business ${businessId}: overdue reminder send failed:`, error);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lastError = lastError ? `${lastError}; overdue processing failed: ${message}` : `overdue processing failed: ${message}`;
    console.error(`[Scheduler] Tick ${runStarted} business ${businessId}: overdue processing failed:`, error);
  }

  // Phase 9: run the enabled automation rules for this business
  // (unanswered quotes, review requests, recurring reminders, overdue
  // SMS, winback). Own try/catch — runAutomationRules never throws by
  // design, but the tick must survive even a bug in the engine.
  let automationsRun = 0;
  let automationsSent = 0;
  let automationsQueued = 0;
  let automationsSkipped = 0;
  try {
    const auto = await runAutomationRules(businessId);
    automationsRun = auto.rulesRun;
    automationsSent = auto.actions.sent;
    automationsQueued = auto.actions.queued;
    automationsSkipped = auto.actions.skipped;
    if (auto.errors.length > 0) {
      const message = `automations failed: ${auto.errors.join("; ")}`;
      lastError = lastError ? `${lastError}; ${message}` : message;
    }
    if (automationsRun > 0 || automationsSent + automationsQueued + automationsSkipped > 0) {
      console.log(
        `[Scheduler] Tick ${runStarted} business ${businessId}: automations rulesRun=${automationsRun}, sent=${automationsSent}, queued=${automationsQueued}, skipped=${automationsSkipped}`,
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lastError = lastError ? `${lastError}; automations failed: ${message}` : `automations failed: ${message}`;
    console.error(`[Scheduler] Tick ${runStarted} business ${businessId}: automations failed:`, error);
  }

  // Phase 10A: daily bid-board pull (enabled sam_gov sources, once per
  // business per day — per-day dedupe lives in bidPullRuns). Own
  // try/catch — pullBidSourcesForBusiness never throws by design, but
  // the tick must survive even a bug in the pull. Without a SAM_API_KEY
  // this records a skipped run per source and inserts nothing.
  let bidPullsRun = 0;
  let bidPullsInserted = 0;
  let bidPullsSkipped = 0;
  try {
    const pulls = await pullBidSourcesForBusiness(businessId);
    bidPullsRun = pulls.pulled;
    bidPullsInserted = pulls.inserted;
    bidPullsSkipped = pulls.skipped;
    if (pulls.errors > 0) {
      const message = `bid-board pull failed for ${pulls.errors} source(s)`;
      lastError = lastError ? `${lastError}; ${message}` : message;
    }
    if (pulls.sourcesExamined > 0) {
      console.log(
        `[Scheduler] Tick ${runStarted} business ${businessId}: bid-board pull sources=${pulls.sourcesExamined}, pulled=${pulls.pulled}, inserted=${pulls.inserted}, skipped=${pulls.skipped}, errors=${pulls.errors}`,
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lastError = lastError ? `${lastError}; bid-board pull failed: ${message}` : `bid-board pull failed: ${message}`;
    console.error(`[Scheduler] Tick ${runStarted} business ${businessId}: bid-board pull failed:`, error);
  }

  const totalRuns = (businessRuns.get(businessId) ?? 0) + 1;
  businessRuns.set(businessId, totalRuns);
  const slice: SchedulerStatus = {
    lastRunAt: runStarted,
    servicesExamined,
    jobsGenerated,
    remindersSent,
    remindersSkipped,
    remindersSmsSent,
    remindersEmailSent,
    estimatesExpired,
    invoicesOverdue,
    overdueRemindersQueued,
    overdueRemindersSent,
    automationsRun,
    automationsSent,
    automationsQueued,
    automationsSkipped,
    bidPullsRun,
    bidPullsInserted,
    bidPullsSkipped,
    lastError,
    lastRunDurationMs: Date.now() - startedAt,
    totalRuns,
  };

  console.log(
    `[Scheduler] Tick ${runStarted} business ${businessId} finished in ${slice.lastRunDurationMs}ms: ` +
      `jobsGenerated=${jobsGenerated}, remindersSent=${remindersSent}, remindersSkipped=${remindersSkipped}, ` +
      `remindersSmsSent=${slice.remindersSmsSent}, remindersEmailSent=${slice.remindersEmailSent}, ` +
      `estimatesExpired=${estimatesExpired}, invoicesOverdue=${invoicesOverdue}, overdueRemindersQueued=${overdueRemindersQueued}, overdueRemindersSent=${overdueRemindersSent}, automationsRun=${automationsRun}, automationsSent=${automationsSent}, automationsQueued=${automationsQueued}, automationsSkipped=${automationsSkipped}, bidPullsRun=${bidPullsRun}, bidPullsInserted=${bidPullsInserted}, bidPullsSkipped=${bidPullsSkipped}, lastError=${lastError ?? "none"}`,
  );

  return slice;
}


/**
 * One scheduler tick: loop every usable business (trialing / active /
 * past_due within grace) and run its tick with its own settings, then
 * aggregate the counts into the global status. A failure in one
 * business never blocks the others — it is recorded on that business's
 * slice and in the aggregate lastError.
 */
export async function runSchedulerTick(): Promise<SchedulerStatus> {
  const startedAt = Date.now();
  const runStarted = new Date().toISOString();
  const agg = emptyStatus();
  agg.lastRunAt = runStarted;
  const errors: string[] = [];

  let businesses: import("../drizzle/schema").Business[] = [];
  try {
    businesses = await db.getAllBusinesses();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    status.lastError = `failed to list businesses: ${message}`;
    status.lastRunAt = runStarted;
    status.lastRunDurationMs = Date.now() - startedAt;
    status.totalRuns += 1;
    console.error(`[Scheduler] Tick ${runStarted}: failed to list businesses:`, error);
    return getSchedulerStatus();
  }

  for (const business of businesses) {
    if (!db.isBusinessUsable(business)) continue;
    try {
      const slice = await runBusinessTick(business.id, runStarted);
      statusByBusiness.set(business.id, slice);
      agg.servicesExamined += slice.servicesExamined;
      agg.jobsGenerated += slice.jobsGenerated;
      agg.remindersSent += slice.remindersSent;
      agg.remindersSkipped += slice.remindersSkipped;
      agg.remindersSmsSent += slice.remindersSmsSent;
      agg.remindersEmailSent += slice.remindersEmailSent;
      agg.estimatesExpired += slice.estimatesExpired;
      agg.invoicesOverdue += slice.invoicesOverdue;
      agg.overdueRemindersQueued += slice.overdueRemindersQueued;
      agg.overdueRemindersSent += slice.overdueRemindersSent;
      agg.automationsRun += slice.automationsRun;
      agg.automationsSent += slice.automationsSent;
      agg.automationsQueued += slice.automationsQueued;
      agg.automationsSkipped += slice.automationsSkipped;
      agg.bidPullsRun += slice.bidPullsRun;
      agg.bidPullsInserted += slice.bidPullsInserted;
      agg.bidPullsSkipped += slice.bidPullsSkipped;
      if (slice.lastError) errors.push(`business ${business.id}: ${slice.lastError}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`business ${business.id}: ${message}`);
      console.error(`[Scheduler] Tick ${runStarted} business ${business.id} failed:`, error);
    }
  }

  agg.lastError = errors.length > 0 ? errors.join("; ") : null;
  agg.lastRunDurationMs = Date.now() - startedAt;
  agg.totalRuns = status.totalRuns + 1;
  Object.assign(status, agg);
  console.log(
    `[Scheduler] Tick ${runStarted} finished in ${agg.lastRunDurationMs}ms across ${businesses.filter((b) => db.isBusinessUsable(b)).length} business(es): ` +
      `jobsGenerated=${agg.jobsGenerated}, remindersSent=${agg.remindersSent}, automationsRun=${agg.automationsRun}, automationsSent=${agg.automationsSent}, automationsQueued=${agg.automationsQueued}, bidPullsRun=${agg.bidPullsRun}, bidPullsInserted=${agg.bidPullsInserted}, bidPullsSkipped=${agg.bidPullsSkipped}, lastError=${agg.lastError ?? "none"}`,
  );
  return getSchedulerStatus();
}

// Back-compat alias for the original entry point name.
export async function scheduleRecurringServices(): Promise<SchedulerStatus> {
  return runSchedulerTick();
}

let initialized = false;

export async function initializeScheduler() {
  if (initialized) {
    console.log("[Scheduler] Already initialized, skipping");
    return;
  }
  initialized = true;

  // Run immediately on startup
  await runSchedulerTick();

  // Then run daily at midnight
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);

  const timeUntilMidnight = tomorrow.getTime() - now.getTime();

  setTimeout(() => {
    void runSchedulerTick();
    // Then run every 24 hours
    setInterval(() => {
      void runSchedulerTick();
    }, 24 * 60 * 60 * 1000);
  }, timeUntilMidnight);

  console.log("[Scheduler] Recurring service scheduler initialized (daily tick at midnight + appointment reminders)");
}
