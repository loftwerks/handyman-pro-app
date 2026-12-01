/**
 * Phase 7 — `integrations` tRPC router (admin-only for settings/status).
 *
 * - `status` / `statusAll`: per-integration status. States are only
 *   "not_configured" | "configured" | "error" — never "connected"
 *   without a successful live probe (see service.ts).
 * - `testConnection`: runs the real probe for one integration.
 * - `getSettings` / `updateSettings`: non-secret settings only
 *   (enabled, sender identity, reminder lead times, calendar id).
 *   Secrets are env-only and can never be read or written here.
 * - `authUrl` / `disconnect`: OAuth start + token removal (QuickBooks,
 *   Google Calendar). The callback itself is an Express route
 *   (server/integrations/webhooks.ts).
 * - `syncInvoice` / `syncPayment` / `syncState`: QuickBooks sync.
 * - `geocode` / `routeDay`: Google Maps.
 * - `sendTestEmail` / `sendTestSms`: admin verification sends (gated
 *   on the provider being configured; honest error otherwise).
 * - `deliveries`: the provider message-delivery log.
 */

import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import { ctxBusinessId } from "../tenancy";
import * as db from "../db";
import { getEnvConfig, INTEGRATION_KEYS, type IntegrationKey } from "./config";
import {
  getAllIntegrationStatuses,
  getIntegrationStatus,
  getGoogleBusinessListingCheck,
  testConnection,
  updateIntegrationSettings,
  getQuickBooksAuthUrl,
  getGoogleAuthUrl,
  disconnectIntegration,
  syncInvoiceToQuickBooks,
  syncPaymentToQuickBooks,
  routeTechnicianDay,
} from "./service";
import { sendEstimateEmail, sendInvoiceEmail, sendAppointmentReminderChannels } from "./delivery";
import { geocodeAddress } from "./maps";
import { sendEmail } from "./sendgrid";
import { sendSms } from "./twilio";

const integrationKeySchema = z.enum(INTEGRATION_KEYS as [IntegrationKey, ...IntegrationKey[]]);

const settingsInput = z.object({
  enabled: z.boolean().optional(),
  senderName: z.string().max(255).nullable().optional(),
  senderEmail: z.string().email().max(320).nullable().optional(),
  senderPhone: z.string().max(20).nullable().optional(),
  reminderLeadHours: z.number().int().min(1).max(168).nullable().optional(),
  config: z.record(z.string(), z.string()).nullable().optional(),
});

function notConfiguredError(integration: IntegrationKey, missing: string[]): never {
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: `${integration} is not configured: set ${missing.join(", ")} in the server environment. No credentials exist yet — see the Phase 7 credentials checklist.`,
  });
}

export const integrationsRouter = router({
  /** Status of one integration (admin). */
  status: adminProcedure
    .input(z.object({ integration: integrationKeySchema }))
    .query(({ ctx, input }) => getIntegrationStatus(ctxBusinessId(ctx), input.integration)),

  /** Status of all six integrations (admin). */
  statusAll: adminProcedure.query(({ ctx }) => getAllIntegrationStatuses(ctxBusinessId(ctx))),

  /**
   * Google Business listing-sync check (admin, Phase 10D): a
   * deterministic dry-run reporting what HandyPro would publish to the
   * Google listing (name, address, phone, hours, services, photos).
   * Refuses honestly with not_configured when unconfigured; posts
   * nothing, ever.
   */
  googleBusinessListing: adminProcedure.query(({ ctx }) => getGoogleBusinessListingCheck(ctxBusinessId(ctx))),

  /** Run the real live probe for one integration (admin). Persists the probe result. */
  testConnection: adminProcedure
    .input(z.object({ integration: integrationKeySchema }))
    .mutation(({ ctx, input }) => testConnection(ctxBusinessId(ctx), input.integration)),

  /** Non-secret settings for one integration (admin). */
  getSettings: adminProcedure
    .input(z.object({ integration: integrationKeySchema }))
    .query(async ({ ctx, input }) => {
      const settings = await db.getIntegrationSettings(ctxBusinessId(ctx), input.integration);
      return {
        integration: input.integration,
        enabled: settings?.enabled ?? true,
        senderName: settings?.senderName ?? null,
        senderEmail: settings?.senderEmail ?? null,
        senderPhone: settings?.senderPhone ?? null,
        reminderLeadHours: settings?.reminderLeadHours ?? null,
        config: (settings?.configJson as Record<string, string> | null) ?? null,
      };
    }),

  /** Update non-secret settings (admin). Secrets are never accepted here. */
  updateSettings: adminProcedure
    .input(z.object({ integration: integrationKeySchema, settings: settingsInput }))
    .mutation(async ({ ctx, input }) => {
      const updated = await updateIntegrationSettings(ctxBusinessId(ctx), input.integration, input.settings);
      return {
        integration: input.integration,
        enabled: updated?.enabled ?? true,
        senderName: updated?.senderName ?? null,
        senderEmail: updated?.senderEmail ?? null,
        senderPhone: updated?.senderPhone ?? null,
        reminderLeadHours: updated?.reminderLeadHours ?? null,
        config: (updated?.configJson as Record<string, string> | null) ?? null,
      };
    }),

  /** OAuth authorization URL (admin). Null when the client id / redirect URI is not in env. */
  authUrl: adminProcedure
    .input(z.object({ integration: z.enum(["quickbooks", "google_calendar"]), state: z.string().min(1).max(255) }))
    .query(({ ctx, input }) => {
      // The OAuth state carries the business: `${businessId}:${clientState}`.
      // The callback parses the prefix and stores the tokens under that
      // business, so one business can never complete OAuth into another's
      // settings. The client's random state is preserved after the colon.
      const state = `${ctxBusinessId(ctx)}:${input.state}`;
      const url =
        input.integration === "quickbooks"
          ? getQuickBooksAuthUrl(state)
          : getGoogleAuthUrl(state);
      return { integration: input.integration, authUrl: url };
    }),

  /** Remove the stored OAuth tokens for an integration (admin). Env credentials are untouched. */
  disconnect: adminProcedure
    .input(z.object({ integration: z.enum(["quickbooks", "google_calendar", "google_business"]) }))
    .mutation(async ({ ctx, input }) => {
      await disconnectIntegration(ctxBusinessId(ctx), input.integration);
      return { disconnected: true, integration: input.integration };
    }),

  /** Sync one invoice to QuickBooks (admin). Honest result, never a fake "synced". */
  syncInvoice: adminProcedure
    .input(z.object({ invoiceId: z.number() }))
    .mutation(({ ctx, input }) => syncInvoiceToQuickBooks(ctxBusinessId(ctx), input.invoiceId)),

  /** Sync one payment to QuickBooks (admin). The invoice must already be synced. */
  syncPayment: adminProcedure
    .input(z.object({ paymentId: z.number() }))
    .mutation(({ ctx, input }) => syncPaymentToQuickBooks(ctxBusinessId(ctx), input.paymentId)),

  /** Sync-state rows, optionally filtered to one integration (admin). */
  syncState: adminProcedure
    .input(z.object({ integration: integrationKeySchema.optional() }).optional())
    .query(({ ctx, input }) => db.listSyncStates(ctxBusinessId(ctx), input?.integration)),

  /** Sync state for one record (admin). Returns null when never attempted. */
  syncStateFor: adminProcedure
    .input(
      z.object({
        integration: integrationKeySchema,
        entityType: z.string().min(1).max(50),
        entityId: z.number(),
      }),
    )
    .query(({ ctx, input }) => db.getSyncState(ctxBusinessId(ctx), input.integration, input.entityType, input.entityId)),

  /** Geocode one address (staff). Honest not_configured error when no Maps key exists. */
  geocode: protectedProcedure
    .input(z.object({ address: z.string().min(1).max(500) }))
    .query(async ({ input }) => {
      const cfg = getEnvConfig("google_maps");
      if (!cfg.configured) notConfiguredError("google_maps", cfg.missingEnvVars);
      const result = await geocodeAddress({ apiKey: process.env.GOOGLE_MAPS_API_KEY as string, address: input.address });
      return result;
    }),

  /** Order one technician's jobs for a day by travel time (staff). */
  routeDay: protectedProcedure
    .input(
      z.object({
        technicianId: z.number(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
      }),
    )
    .query(({ ctx, input }) => routeTechnicianDay(ctxBusinessId(ctx), input.technicianId, input.date)),

  /** Provider message-delivery log (admin), optionally filtered. */
  deliveries: adminProcedure
    .input(
      z
        .object({
          channel: z.enum(["email", "sms"]).optional(),
          clientId: z.number().optional(),
          relatedType: z.string().optional(),
          relatedId: z.number().optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => db.listMessageDeliveries(ctxBusinessId(ctx), input)),

  /** Send a test email via SendGrid (admin). Fails honestly when unconfigured. */
  sendTestEmail: adminProcedure
    .input(z.object({ toEmail: z.string().email(), subject: z.string().min(1).max(255), text: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const cfg = getEnvConfig("sendgrid");
      if (!cfg.configured) notConfiguredError("sendgrid", cfg.missingEnvVars);
      const settings = await db.getIntegrationSettings(ctxBusinessId(ctx), "sendgrid");
      if (settings && !settings.enabled) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "SendGrid is disabled in integration settings." });
      }
      const result = await sendEmail({
        apiKey: process.env.SENDGRID_API_KEY as string,
        fromEmail: settings?.senderEmail ?? (process.env.SENDGRID_FROM_EMAIL as string),
        fromName: settings?.senderName ?? (process.env.SENDGRID_FROM_NAME as string | undefined) ?? null,
        toEmail: input.toEmail,
        message: { subject: input.subject, text: input.text, html: `<p>${input.text}</p>` },
      });
      return { sent: true, messageId: result.messageId };
    }),

  /** Send a test SMS via Twilio (admin). Fails honestly when unconfigured. */
  sendTestSms: adminProcedure
    .input(z.object({ to: z.string().min(7).max(20), body: z.string().min(1).max(1600) }))
    .mutation(async ({ ctx, input }) => {
      const cfg = getEnvConfig("twilio");
      if (!cfg.configured) notConfiguredError("twilio", cfg.missingEnvVars);
      const settings = await db.getIntegrationSettings(ctxBusinessId(ctx), "twilio");
      if (settings && !settings.enabled) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Twilio is disabled in integration settings." });
      }
      const result = await sendSms({
        accountSid: process.env.TWILIO_ACCOUNT_SID as string,
        authToken: process.env.TWILIO_AUTH_TOKEN as string,
        fromNumber: process.env.TWILIO_FROM_NUMBER as string,
        to: input.to,
        body: input.body,
      });
      return { sent: true, sid: result.sid, status: result.status };
    }),

  /** Re-attempt the email send for an already-sent (queued) estimate. */
  resendEstimateEmail: adminProcedure
    .input(z.object({ estimateId: z.number() }))
    .mutation(({ ctx, input }) => sendEstimateEmail(ctxBusinessId(ctx), input.estimateId)),

  /** Re-attempt the email send for an invoice delivery row. */
  resendInvoiceEmail: adminProcedure
    .input(z.object({ deliveryId: z.number(), invoiceId: z.number() }))
    .mutation(({ ctx, input }) => sendInvoiceEmail(ctxBusinessId(ctx), input.deliveryId, input.invoiceId)),

  /** Re-attempt the SMS+email appointment reminder for one job. */
  resendAppointmentReminder: adminProcedure
    .input(z.object({ serviceRequestId: z.number() }))
    .mutation(({ ctx, input }) => sendAppointmentReminderChannels(ctxBusinessId(ctx), input.serviceRequestId)),
});

export type IntegrationsRouter = typeof integrationsRouter;
export { INTEGRATION_KEYS };
