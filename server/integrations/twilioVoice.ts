/**
 * Phase 10C — Twilio Voice receptionist adapter.
 *
 * Follows the Phase 7 twilio.ts pattern (global fetch, env only, no new
 * dependencies). No Twilio account exists: the adapter reports honest
 * `not_configured` with the exact missing env vars and nothing is faked
 * as connected. `liveVerified` is false until a real probe succeeds.
 *
 * Env (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN are SHARED with the SMS
 * adapter — no new var names invented for credentials):
 * - TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN: Twilio credentials.
 * - TWILIO_VOICE_NUMBER: the business's Twilio phone number for inbound
 *   calls. Missing -> not_configured.
 * - TWILIO_VOICE_WEBHOOK_URL (optional): public URL for the TwiML /
 *   status callbacks. Missing is noted in status, not fatal.
 *
 * VOICE NOTE — "Southern manners" is in the SCRIPT (wording), not a
 * voice model. TwiML is built by hand (no TwiML library) and <Say>
 * uses Twilio's standard voice selection (voice="alice"). There is no
 * voice cloning and no AI voice: the receptionist is a deterministic
 * script — greeting, one speech-gather round, then a transfer /
 * callback fallback.
 */

import { twilioApiBase, twilioBasicAuth } from "./config";
import type { FetchFn } from "./quickbooks";

export const TWILIO_VOICE_REQUIRED_ENV = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VOICE_NUMBER"] as const;

export interface TwilioVoiceStatus {
  configured: boolean;
  /** "not_configured" | "configured" | "error" — same vocabulary as Phase 7. */
  status: "not_configured" | "configured" | "error";
  missingVars: string[];
  liveVerified: false;
  liveVerifiedAt: null;
  voiceNumber: string | null;
  webhookUrl: string | null;
}

export function getTwilioVoiceStatus(env: Record<string, string | undefined> = process.env): TwilioVoiceStatus {
  const missingVars = TWILIO_VOICE_REQUIRED_ENV.filter((name) => !env[name] || String(env[name]).trim() === "");
  const configured = missingVars.length === 0;
  return {
    configured,
    status: configured ? "configured" : "not_configured",
    missingVars,
    liveVerified: false,
    liveVerifiedAt: null,
    voiceNumber: env.TWILIO_VOICE_NUMBER ? String(env.TWILIO_VOICE_NUMBER) : null,
    webhookUrl: env.TWILIO_VOICE_WEBHOOK_URL ? String(env.TWILIO_VOICE_WEBHOOK_URL) : null,
  };
}

export interface TwilioVoiceProbeOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchFn;
}

export type TwilioVoiceProbeResult =
  | { ok: true; liveVerified: true; liveVerifiedAt: string; voiceNumber: string; friendlyName: string | null }
  | { ok: false; liveVerified: false; error: string };

/**
 * Live probe: list the account's incoming numbers filtered to the
 * configured voice number. Only runs when credentials exist; never
 * called in tests without a key (pass a mocked fetchImpl). Returns an
 * error state instead of throwing.
 */
export async function probeTwilioVoice(opts: TwilioVoiceProbeOptions = {}): Promise<TwilioVoiceProbeResult> {
  const env = opts.env ?? process.env;
  const status = getTwilioVoiceStatus(env);
  if (!status.configured) {
    return { ok: false, liveVerified: false, error: `Twilio Voice not configured — missing: ${status.missingVars.join(", ")}` };
  }
  const accountSid = env.TWILIO_ACCOUNT_SID as string;
  const authToken = env.TWILIO_AUTH_TOKEN as string;
  const voiceNumber = status.voiceNumber as string;
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const url = `${twilioApiBase(accountSid)}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(voiceNumber)}`;
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: twilioBasicAuth(accountSid, authToken) },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, liveVerified: false, error: `Twilio voice-number probe failed (${res.status}): ${text.slice(0, 300)}` };
    }
    const json = (await res.json()) as { incoming_phone_numbers?: Array<{ friendly_name?: string; phone_number?: string }> };
    const match = (json.incoming_phone_numbers ?? []).find(
      (n) => n.phone_number === voiceNumber,
    ) ?? (json.incoming_phone_numbers ?? [])[0];
    if (!match) {
      return { ok: false, liveVerified: false, error: `Voice number ${voiceNumber} not found on this Twilio account` };
    }
    return {
      ok: true,
      liveVerified: true,
      liveVerifiedAt: new Date().toISOString(),
      voiceNumber,
      friendlyName: match.friendly_name ?? null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, liveVerified: false, error: `Twilio voice-number probe failed: ${message}` };
  }
}

// ---------------------------------------------------------------------------
// TwiML builders (pure functions — hand-built XML, no TwiML library)
// ---------------------------------------------------------------------------

/** The gather endpoint Twilio posts speech results to (relative path). */
export const TWILIO_VOICE_GATHER_PATH = "/api/integrations/twilio/voice/gather";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function twimlResponse(inner: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
}

/**
 * Say text with Twilio's standard voice selection. The voice is a
 * stock TTS voice — the persona (e.g. warm, Southern manners) lives in
 * the WORDING of the script, never in a voice model.
 */
function say(text: string): string {
  return `<Say voice="alice">${escapeXml(text)}</Say>`;
}

export interface GreetingSettings {
  greetingName?: string | null;
  voicePersona?: string | null;
}

/**
 * Greeting TwiML: greets by business name (and by caller name when the
 * caller is known — the "remembers callers" behaviour), then gathers
 * the caller's reason by speech. The persona line is deliberately
 * unhurried, polite wording — that is where "Southern manners" lives.
 */
export function buildGreetingTwiml(settings: GreetingSettings, callerName?: string | null): string {
  const business = settings.greetingName ?? "HandyPro";
  const greeting = callerName
    ? `Hi ${callerName}, thank you for calling ${business}. Take your time — how can I help you today?`
    : `Hi, thank you for calling ${business}. Take your time — how can I help you today?`;
  void settings.voicePersona; // Persona shapes the wording above, not a voice model.
  const inner =
    say(greeting) +
    `<Gather input="speech" action="${TWILIO_VOICE_GATHER_PATH}" method="POST" language="en-US" speechTimeout="auto">` +
    say("Please tell me briefly what you need help with — for example, a repair, a quote, or an emergency.") +
    `</Gather>` +
    say("Sorry, I didn't quite catch that. Please try calling again and we'll be glad to help.");
  return twimlResponse(inner);
}

/** One more speech-gather round with the given prompt. */
export function buildCollectTwiml(prompt: string): string {
  const inner =
    `<Gather input="speech" action="${TWILIO_VOICE_GATHER_PATH}" method="POST" language="en-US" speechTimeout="auto">` +
    say(prompt) +
    `</Gather>` +
    say("Sorry, I didn't quite catch that. Please try calling again and we'll be glad to help.");
  return twimlResponse(inner);
}

/**
 * Emergency fallback. When a transfer number is supplied the call is
 * dialled to it; without one there is nothing to dial, so the honest
 * fallback is an urgent callback promise — never a fake "connecting
 * you now" when nobody is being connected.
 */
export function buildTransferTwiml(businessName: string, transferNumber?: string | null): string {
  if (transferNumber) {
    return twimlResponse(
      say("This sounds urgent, so I'll connect you with someone on the team right away.") +
        `<Dial>${escapeXml(transferNumber)}</Dial>`,
    );
  }
  return twimlResponse(
    say(
      `That sounds urgent. I've flagged this as an emergency for ${businessName} and someone from the team will call you back at this number right away. If anyone is in immediate danger, please hang up and call emergency services.`,
    ) + `<Hangup/>`,
  );
}

/**
 * Non-emergency fallback: a callback promise, NOT a recording. No
 * <Record> is used — there is no recording callback — so the caller is
 * told plainly they will be called back, which is what happens (the
 * call row exists with their number).
 */
export function buildVoicemailTwiml(businessName: string): string {
  return twimlResponse(
    say(
      `Thank you for calling ${businessName}. We've saved your number and someone from the team will call you back shortly.`,
    ) + `<Hangup/>`,
  );
}

/**
 * Error TwiML for the unconfigured / disabled case: the receptionist is
 * unavailable. Never a fake greeting that pretends to work.
 */
export function buildUnavailableTwiml(): string {
  return twimlResponse(
    say("Sorry, the receptionist is unavailable right now. Please try again later.") + `<Hangup/>`,
  );
}
