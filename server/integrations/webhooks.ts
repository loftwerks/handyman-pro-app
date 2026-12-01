/**
 * Phase 7 — Express webhook / OAuth-callback routes for the integrations.
 *
 * Mounted from server/_core/index.ts via registerIntegrationRoutes(app).
 *
 * - POST /api/integrations/twilio/status — Twilio delivery-status
 *   callback. Signature-verified (X-Twilio-Signature over the full URL
 *   + sorted POST params); an unverified call is rejected 403 and
 *   nothing is updated.
 * - POST /api/integrations/twilio/inbound — Twilio inbound SMS.
 *   Same signature check. The message is logged on the matched client
 *   record (by sender phone); unknown numbers are still logged.
 * - GET /api/integrations/quickbooks/callback — QuickBooks OAuth
 *   redirect. Exchanges the code for tokens and stores them (DB-only).
 * - GET /api/integrations/google/callback — Google OAuth redirect.
 *   Same pattern for Google Calendar.
 *
 * Twilio posts application/x-www-form-urlencoded; these routes must be
 * mounted AFTER express.urlencoded() (see index.ts). The signature is
 * computed over the parsed body — Twilio's algorithm sorts parameters
 * by name, so parsing first is exact.
 */

import type { Express, Request, Response } from "express";
import { verifyTwilioSignature } from "./twilio";
import { handleTwilioInboundSms, handleTwilioStatusWebhook } from "./delivery";
import {
  handleVoiceGather,
  handleVoiceInbound,
  handleVoiceStatus,
} from "../receptionist";
import { handleGoogleCallback, handleQuickBooksCallback } from "./service";

function fullUrl(req: Request): string {
  const protocol = req.protocol;
  const host = req.get("host") ?? "";
  return `${protocol}://${host}${req.originalUrl}`;
}

function twilioParams(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  const body = (req.body ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(body)) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

function verifyTwilio(req: Request): boolean {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken) return false;
  const signature = req.get("X-Twilio-Signature") ?? null;
  return verifyTwilioSignature({ authToken, url: fullUrl(req), params: twilioParams(req), signature });
}

/**
 * Parse the OAuth state the authUrl procedure built: `${businessId}:${random}`.
 * Returns null when the state is missing or malformed — no tokens are ever
 * stored without a business to attribute them to.
 */
function parseOAuthState(state: unknown): number | null {
  if (typeof state !== "string") return null;
  const [businessId] = state.split(":");
  const id = Number(businessId);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function oauthCallbackPage(title: string, detail: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>` +
    `<body style="font-family:sans-serif;padding:2rem"><h1>${title}</h1><p>${detail}</p>` +
    `<p>You can close this window and return to HandyPro.</p></body></html>`;
}

export function registerIntegrationRoutes(app: Express): void {
  app.post("/api/integrations/twilio/status", async (req: Request, res: Response) => {
    if (!verifyTwilio(req)) {
      res.sendStatus(403);
      return;
    }
    try {
      const updated = await handleTwilioStatusWebhook(twilioParams(req));
      res.json({ ok: true, updated });
    } catch (error) {
      console.error("[Integrations] Twilio status webhook failed:", error);
      res.sendStatus(500);
    }
  });

  app.post("/api/integrations/twilio/inbound", async (req: Request, res: Response) => {
    if (!verifyTwilio(req)) {
      res.sendStatus(403);
      return;
    }
    try {
      const clientId = await handleTwilioInboundSms(twilioParams(req));
      // Twilio expects an (empty) TwiML response.
      res.type("text/xml").send(`<?xml version="1.0" encoding="UTF-8"?><Response></Response>`);
      void clientId;
    } catch (error) {
      console.error("[Integrations] Twilio inbound webhook failed:", error);
      res.sendStatus(500);
    }
  });

  // Phase 10C — Twilio Voice receptionist. Same signature check as the
  // SMS webhooks: an unverified call is rejected 403 and nothing is
  // created. A VERIFIED call that cannot be served (number unclaimed,
  // Voice unconfigured, receptionist disabled) gets an error TwiML
  // saying the receptionist is unavailable — never a fake greeting.
  app.post("/api/integrations/twilio/voice", async (req: Request, res: Response) => {
    if (!verifyTwilio(req)) {
      res.sendStatus(403);
      return;
    }
    try {
      const { twiml } = await handleVoiceInbound(twilioParams(req));
      res.type("text/xml").send(twiml);
    } catch (error) {
      console.error("[Integrations] Twilio voice webhook failed:", error);
      res.sendStatus(500);
    }
  });

  app.post("/api/integrations/twilio/voice/gather", async (req: Request, res: Response) => {
    if (!verifyTwilio(req)) {
      res.sendStatus(403);
      return;
    }
    try {
      const { twiml } = await handleVoiceGather(twilioParams(req));
      res.type("text/xml").send(twiml);
    } catch (error) {
      console.error("[Integrations] Twilio voice gather webhook failed:", error);
      res.sendStatus(500);
    }
  });

  app.post("/api/integrations/twilio/voice/status", async (req: Request, res: Response) => {
    if (!verifyTwilio(req)) {
      res.sendStatus(403);
      return;
    }
    try {
      const updated = await handleVoiceStatus(twilioParams(req));
      res.json({ ok: true, updated });
    } catch (error) {
      console.error("[Integrations] Twilio voice status webhook failed:", error);
      res.sendStatus(500);
    }
  });

  app.get("/api/integrations/quickbooks/callback", async (req: Request, res: Response) => {
    const code = typeof req.query.code === "string" ? req.query.code : null;
    const error = typeof req.query.error === "string" ? req.query.error : null;
    const businessId = parseOAuthState(req.query.state);
    if (error || !code) {
      res.status(400).send(oauthCallbackPage("QuickBooks connection failed", `QuickBooks returned an error${error ? `: ${error}` : " (no authorization code received)"}. No tokens were stored.`));
      return;
    }
    if (businessId === null) {
      res.status(400).send(oauthCallbackPage("QuickBooks connection failed", "The OAuth state is missing or malformed — no business could be determined. No tokens were stored."));
      return;
    }
    try {
      const { realmId } = await handleQuickBooksCallback(businessId, code);
      res.send(oauthCallbackPage("QuickBooks connected", `Authorization complete${realmId ? ` for company ${realmId}` : ""}. Tokens are stored server-side; HandyPro can now sync invoices, payments, and customers.`));
    } catch (err) {
      console.error("[Integrations] QuickBooks callback failed:", err);
      res.status(500).send(oauthCallbackPage("QuickBooks connection failed", "The authorization code could not be exchanged for tokens. No tokens were stored."));
    }
  });

  app.get("/api/integrations/google/callback", async (req: Request, res: Response) => {
    const code = typeof req.query.code === "string" ? req.query.code : null;
    const error = typeof req.query.error === "string" ? req.query.error : null;
    const businessId = parseOAuthState(req.query.state);
    if (error || !code) {
      res.status(400).send(oauthCallbackPage("Google Calendar connection failed", `Google returned an error${error ? `: ${error}` : " (no authorization code received)"}. No tokens were stored.`));
      return;
    }
    if (businessId === null) {
      res.status(400).send(oauthCallbackPage("Google Calendar connection failed", "The OAuth state is missing or malformed — no business could be determined. No tokens were stored."));
      return;
    }
    try {
      await handleGoogleCallback(businessId, code);
      res.send(oauthCallbackPage("Google Calendar connected", "Authorization complete. Tokens are stored server-side; HandyPro can now create calendar events and check free/busy time."));
    } catch (err) {
      console.error("[Integrations] Google callback failed:", err);
      res.status(500).send(oauthCallbackPage("Google Calendar connection failed", "The authorization code could not be exchanged for tokens. No tokens were stored."));
    }
  });
}
