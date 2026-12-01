/**
 * Phase 9 — automation rule engine.
 *
 * Runs the five automation rules for one business, from the
 * per-business scheduler tick (server/recurring-scheduler.ts) or on
 * demand (automations.runNow). Every rule is best-effort and NEVER
 * throws into the tick: a rule failure is recorded in the summary and
 * logged, and the other rules still run (Phase 7 pattern).
 *
 * Dedupe: a rule acts on a target at most once per calendar day
 * (automationRuns, checked via hasAutomationRunToday). Every action —
 * sent, queued, skipped or failed — writes an automationRuns row, so
 * the log is the honest record of what happened.
 *
 * ALL sends go through the Phase 7 delivery layer (sendClientMessage).
 * "queued" means logged/queued with no provider send; "sent" only
 * after a real provider send. Nothing is ever pretended-sent.
 */
import * as db from "./db";
import * as phase9 from "./phase9";
import { sendClientMessage } from "./integrations/delivery";
import { buildFollowUpContent, queueFromAutomation } from "./followUp";
import type { FetchFn } from "./integrations/quickbooks";

export interface AutomationRunOptions {
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
}

export interface AutomationSummary {
  businessId: number;
  rulesRun: number;
  actions: { sent: number; queued: number; skipped: number; failed: number };
  errors: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(date: Date | string | null | undefined, now: Date): number | null {
  if (!date) return null;
  return Math.floor((now.getTime() - new Date(date).getTime()) / DAY_MS);
}

async function logRun(
  businessId: number,
  ruleId: number,
  targetType: string,
  targetId: number,
  action: string,
  status: "queued" | "sent" | "skipped" | "failed",
  detail: string,
): Promise<void> {
  try {
    await phase9.createAutomationRun({ businessId, ruleId, targetType, targetId, action, status, detail });
  } catch (error) {
    console.error(`[Automations] Failed to log run for rule ${ruleId} ${targetType} ${targetId}:`, error);
  }
}

type Counters = { sent: number; queued: number; skipped: number; failed: number };

async function runUnansweredQuote(
  businessId: number,
  rule: NonNullable<Awaited<ReturnType<typeof phase9.getAutomationRuleById>>>,
  now: Date,
  opts: AutomationRunOptions,
  counters: Counters,
): Promise<void> {
  const delayDays = rule.config?.delayDays ?? 3;
  const maxSends = rule.config?.maxSends;
  const estimates = await db.getUnansweredEstimates(businessId);
  let acted = 0;
  for (const estimate of estimates) {
    if (maxSends !== undefined && acted >= maxSends) break;
    if (estimate.ageDays < delayDays) continue;
    if (await phase9.hasAutomationRunToday(businessId, rule.id, "estimate", estimate.id, "remind")) continue;
    try {
      const queued = await db.queueEstimateReminder(businessId, estimate.id);
      if (!queued.sent) {
        // Already reminded today by another path — record the skip so
        // the log explains why nothing happened.
        await logRun(businessId, rule.id, "estimate", estimate.id, "remind", "skipped", queued.reason ?? "reminder already queued today");
        counters.skipped += 1;
        continue;
      }
      const client = await db.getClientById(businessId, estimate.clientId);
      if (!client?.email) {
        // No email on file: nothing to send or queue; the in-app
        // reminder above is the only follow-up.
        await logRun(businessId, rule.id, "estimate", estimate.id, "remind", "queued", "Reminder queued on client record — client has no email");
        counters.queued += 1;
        acted += 1;
        continue;
      }
      const followUpSubject = `Estimate ${estimate.estimateNumber} — still waiting for your response`;
      const followUpBody =
        `Hi ${client.name},\n\nJust a quick follow-up: estimate ${estimate.estimateNumber} (${estimate.title}) — $${estimate.total} — is still waiting for your response. Reply to this email or log in to the portal to approve, decline or ask for changes.`;
      // Phase 10C: when the approval gate is on, the follow-up is
      // queued for the owner instead of being sent directly.
      const approvalQueued = await queueFromAutomation(businessId, {
        kind: "estimate_followup",
        clientId: client.id,
        estimateId: estimate.id,
        channel: "email",
        recipientAddress: client.email,
        subject: followUpSubject,
        body: followUpBody,
      });
      if (approvalQueued.queued) {
        await logRun(
          businessId,
          rule.id,
          "estimate",
          estimate.id,
          "remind",
          "queued",
          approvalQueued.deduped
            ? "Estimate follow-up already awaiting owner approval — nothing sent"
            : "Estimate follow-up queued for owner approval — nothing sent",
        );
        counters.queued += 1;
        acted += 1;
        continue;
      }
      const outcome = await sendClientMessage(
        businessId,
        {
          clientId: client.id,
          channel: "email",
          subject: followUpSubject,
          body: followUpBody,
          relatedType: "estimate",
          relatedId: estimate.id,
        },
        opts,
      );
      acted += 1;
      if (outcome.sent) {
        await logRun(businessId, rule.id, "estimate", estimate.id, "remind", "sent", `Reminder emailed via ${outcome.channel}`);
        counters.sent += 1;
      } else {
        await logRun(
          businessId,
          rule.id,
          "estimate",
          estimate.id,
          "remind",
          "queued",
          outcome.reason === "no_recipient"
            ? "Reminder queued on client record — client has no email"
            : "Reminder queued on client record — no email provider configured",
        );
        counters.queued += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await logRun(businessId, rule.id, "estimate", estimate.id, "remind", "failed", message);
      counters.failed += 1;
    }
  }
}

async function runReviewRequest(
  businessId: number,
  rule: NonNullable<Awaited<ReturnType<typeof phase9.getAutomationRuleById>>>,
  now: Date,
  _opts: AutomationRunOptions,
  counters: Counters,
): Promise<void> {
  const delayDays = rule.config?.delayDays ?? 3;
  const maxSends = rule.config?.maxSends;
  const jobs = await db.getServiceRequests(businessId, { status: "completed" });
  let acted = 0;
  for (const job of jobs) {
    if (maxSends !== undefined && acted >= maxSends) break;
    const completedAt = job.actualEndTime ?? job.updatedAt;
    const age = daysAgo(completedAt, now);
    if (age === null || age < delayDays) continue;
    if (await db.getReviewByServiceRequestId(businessId, job.id)) continue;
    if (await phase9.hasReviewRequestLogged(businessId, job.id)) continue;
    if (await phase9.hasAutomationRunToday(businessId, rule.id, "serviceRequest", job.id, "request_review")) continue;
    try {
      await db.requestReviewForJob(businessId, job.id);
      acted += 1;
      // Phase 10C: the review_request rule previously sent nothing
      // outbound (in-app + portal only). When the approval gate is on,
      // the outbound review request is drafted into the approval queue
      // instead — the owner approves before anything goes out. The
      // in-app request above still happens either way.
      const client = (await db.getClientById(businessId, job.clientId)) ?? null;
      const businessSettings = await db.getBusinessSettings(businessId);
      const channel = client?.email ? "email" : client?.phone ? "sms" : null;
      const recipientAddress = channel === "email" ? client?.email : client?.phone;
      let queuedForApproval = false;
      if (channel && recipientAddress) {
        const content = buildFollowUpContent("review_request", {
          businessName: businessSettings?.businessName ?? "HandyPro",
          clientName: client?.name ?? null,
          jobTitle: job.title,
        });
        const queued = await queueFromAutomation(businessId, {
          kind: "review_request",
          clientId: job.clientId,
          serviceRequestId: job.id,
          channel,
          recipientAddress,
          subject: content.subject,
          body: content.body,
        });
        queuedForApproval = queued.queued;
      }
      await logRun(
        businessId,
        rule.id,
        "serviceRequest",
        job.id,
        "request_review",
        "queued",
        queuedForApproval
          ? "Review request queued for owner approval — nothing sent"
          : "Review request queued (in-app + portal); no email provider send",
      );
      counters.queued += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await logRun(businessId, rule.id, "serviceRequest", job.id, "request_review", "failed", message);
      counters.failed += 1;
    }
  }
}

async function runRecurringReminder(
  businessId: number,
  rule: NonNullable<Awaited<ReturnType<typeof phase9.getAutomationRuleById>>>,
  now: Date,
  opts: AutomationRunOptions,
  counters: Counters,
): Promise<void> {
  const delayDays = rule.config?.delayDays ?? 1;
  const maxSends = rule.config?.maxSends;
  const services = await db.getRecurringServices(businessId, { status: "active" });
  const windowEnd = new Date(now.getTime() + delayDays * DAY_MS);
  let acted = 0;
  for (const service of services) {
    if (maxSends !== undefined && acted >= maxSends) break;
    if (!service.nextServiceDate) continue;
    if (new Date(service.nextServiceDate).getTime() > windowEnd.getTime()) continue;
    if (await phase9.hasAutomationRunToday(businessId, rule.id, "recurringService", service.id, "remind")) continue;
    try {
      const client = await db.getClientById(businessId, service.clientId);
      const when = new Date(service.nextServiceDate).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      const title = `Upcoming service: ${service.title}`;
      const message = `Hi ${client?.name ?? "there"},\n\nYour ${service.title} is scheduled for ${when}. Reply to this message if you need to reschedule.`;
      await db.createNotification({
        businessId,
        recipientType: "client",
        recipientId: service.clientId,
        type: "appointment_reminder",
        title,
        message,
        relatedEntityType: "recurringService",
        relatedEntityId: service.id,
      });
      // Phase 10C: when the approval gate is on, the reminder is queued
      // for the owner instead of being sent directly. (The recurring
      // service has no serviceRequestId — the service title + date in
      // the body identify it.)
      let queuedForApproval = false;
      if (client?.email) {
        const queued = await queueFromAutomation(businessId, {
          kind: "appointment_reminder",
          clientId: client.id,
          channel: "email",
          recipientAddress: client.email,
          subject: title,
          body: message,
        });
        queuedForApproval = queued.queued;
      }
      const outcome = queuedForApproval
        ? null
        : client?.email
          ? await sendClientMessage(
              businessId,
              { clientId: client.id, channel: "email", subject: title, body: message, relatedType: "recurringService", relatedId: service.id },
              opts,
            )
          : { sent: false as const, channel: "email" as const, reason: "no_recipient" as const };
      acted += 1;
      if (queuedForApproval) {
        await logRun(
          businessId,
          rule.id,
          "recurringService",
          service.id,
          "remind",
          "queued",
          "Appointment reminder queued for owner approval — nothing sent",
        );
        counters.queued += 1;
      } else if (outcome && outcome.sent) {
        await logRun(businessId, rule.id, "recurringService", service.id, "remind", "sent", "Recurring-service reminder emailed");
        counters.sent += 1;
      } else if (outcome) {
        await logRun(
          businessId,
          rule.id,
          "recurringService",
          service.id,
          "remind",
          "queued",
          outcome.reason === "no_recipient"
            ? "Reminder queued in-app — client has no email"
            : "Reminder queued in-app — no email provider configured",
        );
        counters.queued += 1;
        await db.logCommunication({
          businessId,
          clientId: service.clientId,
          channel: "email",
          direction: "outbound",
          subject: title,
          body: `${message}\n\n(Queued — no email provider configured.)`,
          relatedType: "recurringService",
          relatedId: service.id,
          status: "queued",
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await logRun(businessId, rule.id, "recurringService", service.id, "remind", "failed", message);
      counters.failed += 1;
    }
  }
}

async function runOverdue(
  businessId: number,
  rule: NonNullable<Awaited<ReturnType<typeof phase9.getAutomationRuleById>>>,
  _now: Date,
  opts: AutomationRunOptions,
  counters: Counters,
): Promise<void> {
  // Note: the tick's overdue step already queues an EMAIL reminder via
  // the invoice-delivery queue (Phase 2/7). This rule adds the SMS leg
  // — a different channel, so a client never gets two emails for one
  // overdue invoice from the same tick.
  const maxSends = rule.config?.maxSends;
  const overdue = await db.getOverdueInvoices(businessId);
  let acted = 0;
  for (const invoice of overdue) {
    if (maxSends !== undefined && acted >= maxSends) break;
    if (await phase9.hasAutomationRunToday(businessId, rule.id, "invoice", invoice.id, "remind_sms")) continue;
    try {
      const client = await db.getClientById(businessId, invoice.clientId);
      const balanceDue = Math.max(0, Math.round((Number(invoice.total) - Number(invoice.amountPaid ?? 0)) * 100) / 100);
      const body = `Hi ${client?.name ?? "there"}, invoice ${invoice.invoiceNumber} for $${balanceDue.toFixed(2)} is past due. Please arrange payment or reply to this message.`;
      const outcome = client?.phone
        ? await sendClientMessage(
            businessId,
            { clientId: client.id, channel: "sms", subject: `Invoice ${invoice.invoiceNumber} past due`, body, relatedType: "invoice", relatedId: invoice.id },
            opts,
          )
        : { sent: false as const, channel: "sms" as const, reason: "no_recipient" as const };
      acted += 1;
      if (outcome.sent) {
        await logRun(businessId, rule.id, "invoice", invoice.id, "remind_sms", "sent", "Overdue reminder sent by SMS");
        counters.sent += 1;
      } else {
        await logRun(
          businessId,
          rule.id,
          "invoice",
          invoice.id,
          "remind_sms",
          "queued",
          outcome.reason === "no_recipient"
            ? "Overdue SMS skipped — client has no phone; email reminder is in the invoice-delivery queue"
            : "Overdue SMS queued — no SMS provider configured; email reminder is in the invoice-delivery queue",
        );
        counters.queued += 1;
        await db.logCommunication({
          businessId,
          clientId: invoice.clientId,
          channel: "sms",
          direction: "outbound",
          subject: `Invoice ${invoice.invoiceNumber} past due`,
          body: `${body}\n\n(Queued — no SMS provider configured.)`,
          relatedType: "invoice",
          relatedId: invoice.id,
          status: "queued",
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await logRun(businessId, rule.id, "invoice", invoice.id, "remind_sms", "failed", message);
      counters.failed += 1;
    }
  }
}

async function runWinback(
  businessId: number,
  rule: NonNullable<Awaited<ReturnType<typeof phase9.getAutomationRuleById>>>,
  now: Date,
  opts: AutomationRunOptions,
  counters: Counters,
): Promise<void> {
  const windowDays = rule.config?.windowDays ?? 180;
  const maxSends = rule.config?.maxSends;
  const [clients, jobs] = await Promise.all([
    db.getClients(businessId),
    db.getServiceRequests(businessId),
  ]);
  const lastJobAt = new Map<number, number>();
  for (const job of jobs) {
    const at = new Date(job.createdAt).getTime();
    if (!lastJobAt.has(job.clientId) || at > (lastJobAt.get(job.clientId) ?? 0)) {
      lastJobAt.set(job.clientId, at);
    }
  }
  const cutoff = now.getTime() - windowDays * DAY_MS;
  let acted = 0;
  for (const client of clients) {
    if (maxSends !== undefined && acted >= maxSends) break;
    const last = lastJobAt.get(client.id);
    if (last !== undefined && last >= cutoff) continue;
    if (await phase9.hasAutomationRunToday(businessId, rule.id, "client", client.id, "winback")) continue;
    try {
      // Phase 10C: when the approval gate is on, the winback check-in
      // is queued for the owner instead of being sent directly.
      let queuedForApproval = false;
      if (client.email) {
        const queued = await queueFromAutomation(businessId, {
          kind: "past_customer_checkin",
          clientId: client.id,
          channel: "email",
          recipientAddress: client.email,
          subject: "We miss you — ready for your next project?",
          body: `Hi ${client.name},\n\nIt's been a while since your last job with us. If something around the house needs attention, reply to this email and we'll get you booked in.`,
        });
        queuedForApproval = queued.queued;
      }
      const outcome = queuedForApproval
        ? null
        : client.email
          ? await sendClientMessage(
              businessId,
              {
                clientId: client.id,
                channel: "email",
                subject: "We miss you — ready for your next project?",
                body: `Hi ${client.name},\n\nIt's been a while since your last job with us. If something around the house needs attention, reply to this email and we'll get you booked in.`,
                relatedType: "client",
                relatedId: client.id,
              },
              opts,
            )
          : { sent: false as const, channel: "email" as const, reason: "no_recipient" as const };
      acted += 1;
      if (queuedForApproval) {
        await logRun(
          businessId,
          rule.id,
          "client",
          client.id,
          "winback",
          "queued",
          "Past-customer check-in queued for owner approval — nothing sent",
        );
        counters.queued += 1;
      } else if (outcome && outcome.sent) {
        await logRun(businessId, rule.id, "client", client.id, "winback", "sent", "Winback email sent");
        counters.sent += 1;
      } else if (outcome) {
        // Winback is LOG ONLY when no channel is configured: no message
        // is sent and no queued communication is faked on the record.
        // The run row itself is the log.
        await logRun(
          businessId,
          rule.id,
          "client",
          client.id,
          "winback",
          "skipped",
          outcome.reason === "no_recipient"
            ? "Winback candidate logged only — client has no email"
            : "Winback candidate logged only — no messaging channel configured, no message sent",
        );
        counters.skipped += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await logRun(businessId, rule.id, "client", client.id, "winback", "failed", message);
      counters.failed += 1;
    }
  }
}

/** Run ONE rule (by id) immediately — automations.runNow and the tick share this. Never throws. */
export async function runAutomationRule(
  businessId: number,
  ruleId: number,
  now: Date = new Date(),
  opts: AutomationRunOptions = {},
): Promise<{ ruleId: number; type: string; actions: Counters; error: string | null }> {
  const rule = await phase9.getAutomationRuleById(businessId, ruleId);
  const counters: Counters = { sent: 0, queued: 0, skipped: 0, failed: 0 };
  if (!rule) return { ruleId, type: "unknown", actions: counters, error: `Automation rule ${ruleId} not found` };
  if (!rule.enabled) {
    return { ruleId, type: rule.type, actions: counters, error: null };
  }
  let error: string | null = null;
  try {
    switch (rule.type) {
      case "unanswered_quote":
        await runUnansweredQuote(businessId, rule, now, opts, counters);
        break;
      case "review_request":
        await runReviewRequest(businessId, rule, now, opts, counters);
        break;
      case "recurring_reminder":
        await runRecurringReminder(businessId, rule, now, opts, counters);
        break;
      case "overdue":
        await runOverdue(businessId, rule, now, opts, counters);
        break;
      case "winback":
        await runWinback(businessId, rule, now, opts, counters);
        break;
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    console.error(`[Automations] Rule ${rule.type} (id ${rule.id}) failed:`, err);
  }
  await phase9.touchAutomationRuleRun(businessId, rule.id, now);
  return { ruleId: rule.id, type: rule.type, actions: counters, error };
}

/** Run every enabled rule for a business. Never throws — errors are collected in the summary. */
export async function runAutomationRules(
  businessId: number,
  now: Date = new Date(),
  opts: AutomationRunOptions = {},
): Promise<AutomationSummary> {
  const counters: Counters = { sent: 0, queued: 0, skipped: 0, failed: 0 };
  const errors: string[] = [];
  let rulesRun = 0;
  let rules: Awaited<ReturnType<typeof phase9.getAutomationRules>> = [];
  try {
    rules = await phase9.getAutomationRules(businessId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[Automations] Failed to load rules for business ${businessId}:`, error);
    return { businessId, rulesRun: 0, actions: counters, errors: [message] };
  }
  for (const rule of rules) {
    if (!rule.enabled) continue;
    rulesRun += 1;
    const result = await runAutomationRule(businessId, rule.id, now, opts);
    counters.sent += result.actions.sent;
    counters.queued += result.actions.queued;
    counters.skipped += result.actions.skipped;
    counters.failed += result.actions.failed;
    if (result.error) errors.push(`${rule.type}: ${result.error}`);
  }
  return { businessId, rulesRun, actions: counters, errors };
}
