/**
 * Phase 10C — receptionist + follow-up routers (backend only).
 *
 * - `receptionist`: settings (admin for update), voice status, call
 *   list/get, calls.details, callsForClient (calls are NOT a section of
 *   clients.detail — that 10-section Phase 5 contract is left
 *   untouched; calls surface through this dedicated query), createCall
 *   (staff manual log-a-call), completeCall (staff manual path),
 *   callerProfile lookup, identify.
 * - `followUp`: list/get, draft (deterministic template), update
 *   (edit a draft / pending-approval body/subject), approve /
 *   decline / send (admin — the approval gate), pendingCount.
 *
 * Scoping (Phase 8 rules): every business procedure uses
 * ctxBusinessId(ctx); cross-tenant single-row reads return NOT_FOUND;
 * single-row getters return null, never undefined. No procedure here
 * is named `apply` (tRPC reserved name).
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, protectedProcedure, router } from "./_core/trpc";
import { ctxBusinessId } from "./tenancy";
import * as db from "./db";
import * as receptionist from "./receptionist";
import * as followUp from "./followUp";
import { getTwilioVoiceStatus } from "./integrations/twilioVoice";
import {
  OUTBOUND_MESSAGE_CHANNELS,
  OUTBOUND_MESSAGE_KINDS,
  OUTBOUND_MESSAGE_STATUSES,
  PHONE_CALL_CLASSIFICATIONS,
  PHONE_CALL_DIRECTIONS,
  PHONE_CALL_HANDLED_BY,
} from "../drizzle/schema";

async function getCallOrThrow(businessId: number, id: number) {
  const call = await receptionist.getPhoneCallById(businessId, id);
  if (!call) throw new TRPCError({ code: "NOT_FOUND", message: "Phone call not found" });
  return call;
}

async function getMessageOrThrow(businessId: number, id: number) {
  const row = await followUp.getOutboundMessageById(businessId, id);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Outbound message not found" });
  return row;
}

function toBadRequest(error: unknown): TRPCError {
  return new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : String(error) });
}

const classificationSchema = z.enum(PHONE_CALL_CLASSIFICATIONS);
const handledBySchema = z.enum(PHONE_CALL_HANDLED_BY);
const followUpKindSchema = z.enum(OUTBOUND_MESSAGE_KINDS);
const followUpStatusSchema = z.enum(OUTBOUND_MESSAGE_STATUSES);
const followUpChannelSchema = z.enum(OUTBOUND_MESSAGE_CHANNELS);

const settingsUpdateSchema = z.object({
  greetingName: z.string().min(1).max(255).optional().nullable(),
  voicePersona: z.string().max(2000).optional().nullable(),
  voiceNumber: z.string().min(7).max(20).optional().nullable(),
  businessHoursJson: z
    .object({ open: z.string(), close: z.string(), days: z.array(z.string()) })
    .optional()
    .nullable(),
  afterHoursMessage: z.string().max(2000).optional().nullable(),
  emergencyKeywords: z.array(z.string().min(1)).optional(),
  enabled: z.boolean().optional(),
  requireApprovalForAutomatedFollowUps: z.boolean().optional(),
});

const createCallInputSchema = z.object({
  phoneNumber: z.string().min(7).max(20),
  callerName: z.string().min(1).max(255).optional().nullable(),
  direction: z.enum(PHONE_CALL_DIRECTIONS).optional(),
  classification: classificationSchema.optional(),
  handledBy: handledBySchema.optional(),
  startedAt: z.coerce.date().optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
  summary: z.string().max(5000).optional().nullable(),
  details: z
    .array(z.object({ fieldKey: z.string().min(1).max(100), fieldValue: z.string().min(1).max(5000) }))
    .optional(),
});

const completeCallOutcomeSchema = z.object({
  durationSeconds: z.number().int().nonnegative().optional().nullable(),
  handledBy: handledBySchema.optional(),
  classification: classificationSchema.optional(),
  summary: z.string().max(5000).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
  transcript: z.string().max(20000).optional().nullable(),
  details: z
    .array(z.object({ fieldKey: z.string().min(1).max(100), fieldValue: z.string().min(1).max(5000) }))
    .optional(),
});

// ---------- receptionist ----------

export const receptionistRouter = router({
  settings: router({
    get: protectedProcedure.query(async ({ ctx }) => {
      return receptionist.getReceptionistSettings(ctxBusinessId(ctx));
    }),

    update: adminProcedure.input(settingsUpdateSchema).mutation(async ({ ctx, input }) => {
      return receptionist.upsertReceptionistSettings(ctxBusinessId(ctx), input);
    }),
  }),

  /** Twilio Voice status + whether the receptionist is enabled. */
  status: protectedProcedure.query(async ({ ctx }) => {
    const businessId = ctxBusinessId(ctx);
    const settings = await receptionist.getEffectiveReceptionistSettings(businessId);
    return {
      voice: getTwilioVoiceStatus(),
      enabled: settings.enabled,
      greetingName: settings.greetingName,
      voiceNumber: settings.voiceNumber,
      requireApprovalForAutomatedFollowUps: settings.requireApprovalForAutomatedFollowUps,
    };
  }),

  calls: router({
    list: protectedProcedure
      .input(
        z
          .object({
            clientId: z.number().int().positive().optional(),
            leadId: z.number().int().positive().optional(),
            classification: classificationSchema.optional(),
            handledBy: handledBySchema.optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        return receptionist.getPhoneCalls(ctxBusinessId(ctx), input ?? undefined);
      }),

    get: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ ctx, input }) => getCallOrThrow(ctxBusinessId(ctx), input.id)),

    /** Structured details captured on one call, oldest first. */
    details: protectedProcedure
      .input(z.object({ callId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        await getCallOrThrow(ctxBusinessId(ctx), input.callId);
        return receptionist.getCallDetails(ctxBusinessId(ctx), input.callId);
      }),
  }),

  /**
   * Staff manual path: log a call directly (Log-a-call screen).
   * No auto-classification, no lead creation — those happen on
   * completeCall. The caller is identified (client/lead link + name
   * from the match) and a callerProfile is created for a new number.
   */
  createCall: protectedProcedure.input(createCallInputSchema).mutation(async ({ ctx, input }) => {
    try {
      return await receptionist.createCall(ctxBusinessId(ctx), input);
    } catch (error) {
      throw toBadRequest(error);
    }
  }),

  /** Calls for one client — the dedicated query (clients.detail keeps its 10 sections). */
  callsForClient: protectedProcedure
    .input(z.object({ clientId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      const client = await db.getClientById(businessId, input.clientId);
      if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
      return receptionist.getPhoneCallsForClient(businessId, input.clientId);
    }),

  /** Staff manual path: close a call (webhook-created or seeded) with an outcome + details. */
  completeCall: protectedProcedure
    .input(z.object({ callId: z.number().int().positive(), outcome: completeCallOutcomeSchema.optional() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getCallOrThrow(businessId, input.callId);
      try {
        return await receptionist.completeCall(businessId, input.callId, input.outcome ?? {});
      } catch (error) {
        throw toBadRequest(error);
      }
    }),

  callerProfile: protectedProcedure
    .input(z.object({ phoneNumber: z.string().min(7).max(20) }))
    .query(async ({ ctx, input }) => {
      return receptionist.getCallerProfileByPhone(ctxBusinessId(ctx), input.phoneNumber);
    }),

  /** The webhook's lookup, staff-callable for testing. */
  identify: protectedProcedure
    .input(z.object({ phoneNumber: z.string().min(7).max(20) }))
    .query(async ({ ctx, input }) => {
      return receptionist.identifyCaller(ctxBusinessId(ctx), input.phoneNumber);
    }),
});

// ---------- followUp ----------

const draftTargetSchema = z
  .object({
    clientId: z.number().int().positive().optional().nullable(),
    leadId: z.number().int().positive().optional().nullable(),
    estimateId: z.number().int().positive().optional().nullable(),
    invoiceId: z.number().int().positive().optional().nullable(),
    serviceRequestId: z.number().int().positive().optional().nullable(),
  })
  .refine(
    (t) =>
      t.clientId != null || t.leadId != null || t.estimateId != null || t.invoiceId != null || t.serviceRequestId != null,
    { message: "At least one target (client, lead, estimate, invoice or service request) is required" },
  );

export const followUpRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          kind: followUpKindSchema.optional(),
          status: followUpStatusSchema.optional(),
          channel: followUpChannelSchema.optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return followUp.getOutboundMessages(ctxBusinessId(ctx), input ?? undefined);
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => getMessageOrThrow(ctxBusinessId(ctx), input.id)),

  /** Build a draft from real data (deterministic template, never labelled AI). */
  draft: protectedProcedure
    .input(
      z.object({
        kind: followUpKindSchema,
        channel: followUpChannelSchema,
        target: draftTargetSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await followUp.draftFollowUp(ctxBusinessId(ctx), input.kind, input.target, input.channel);
      } catch (error) {
        throw toBadRequest(error);
      }
    }),

  /** Owner/admin approval — the only path toward sending. */
  approve: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getMessageOrThrow(businessId, input.id);
      try {
        return await followUp.approveOutboundMessage(businessId, input.id, ctx.user.id);
      } catch (error) {
        throw toBadRequest(error);
      }
    }),

  /**
   * Owner/admin edit of a draft / pending-approval message's wording —
   * fix it before approving instead of declining + re-drafting.
   * Approved/sent/declined/failed rows are immutable (BAD_REQUEST).
   */
  update: adminProcedure
    .input(
      z
        .object({
          id: z.number().int().positive(),
          body: z.string().min(1).max(20000).optional(),
          subject: z.string().max(255).optional().nullable(),
        })
        .refine((v) => v.body != null || v.subject !== undefined, {
          message: "At least one of body or subject is required",
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getMessageOrThrow(businessId, input.id);
      try {
        return await followUp.updateOutboundMessageContent(businessId, input.id, {
          body: input.body,
          subject: input.subject,
        });
      } catch (error) {
        throw toBadRequest(error);
      }
    }),

  decline: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getMessageOrThrow(businessId, input.id);
      try {
        return await followUp.declineOutboundMessage(businessId, input.id);
      } catch (error) {
        throw toBadRequest(error);
      }
    }),

  /**
   * Send an APPROVED message via the Phase 7 provider adapters — only
   * when that provider is configured. Unconfigured → {sent:false,
   * reason:'not_configured'} and the row stays 'approved'. Never sends
   * without approval, never sends unconfigured.
   */
  send: adminProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const businessId = ctxBusinessId(ctx);
      await getMessageOrThrow(businessId, input.id);
      try {
        return await followUp.sendOutboundMessage(businessId, input.id);
      } catch (error) {
        throw toBadRequest(error);
      }
    }),

  /** Approvals awaiting the owner. */
  pendingCount: protectedProcedure.query(async ({ ctx }) => {
    return followUp.countPendingOutboundMessages(ctxBusinessId(ctx));
  }),
});
