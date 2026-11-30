/**
 * Phase 7 — Twilio SMS adapter.
 *
 * Real fetch-based client (Phase 2 proxy lesson). Messages API send,
 * HMAC-SHA1 request-signature verification for the inbound /
 * delivery-status webhooks (Twilio's documented algorithm: HMAC-SHA1
 * over the full request URL + POST parameters sorted by name, base64).
 * No live account exists; sends are tested against recorded fixtures
 * and the honest unconfigured path is the default until credentials
 * exist (see hidden_files/phase7-credentials-needed.md).
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { twilioApiBase, twilioBasicAuth } from "./config";
import type { FetchFn } from "./quickbooks";

export interface TwilioSendOptions {
  accountSid: string;
  authToken: string;
  fromNumber: string;
  to: string;
  body: string;
  fetchImpl?: FetchFn;
}

export interface TwilioMessageResponse {
  sid: string;
  status: string;
  to: string;
  from: string;
  body: string;
  date_created?: string;
  error_code?: string | null;
  error_message?: string | null;
}

/**
 * Send one SMS via the Messages API. Throws on non-2xx with Twilio's
 * message. Returns the provider message SID (the key the delivery-status
 * webhook later reports on).
 */
export async function sendSms(opts: TwilioSendOptions): Promise<TwilioMessageResponse> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = `${twilioApiBase(opts.accountSid)}/Messages.json`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: twilioBasicAuth(opts.accountSid, opts.authToken),
    },
    body: new URLSearchParams({ To: opts.to, From: opts.fromNumber, Body: opts.body }).toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Twilio SMS send failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return (await res.json()) as TwilioMessageResponse;
}

/** Live probe for testConnection: read the account record. Returns the account friendly name. */
export async function twilioProbeAccount(opts: {
  accountSid: string;
  authToken: string;
  fetchImpl?: FetchFn;
}): Promise<string> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(`${twilioApiBase(opts.accountSid)}.json`, {
    method: "GET",
    headers: { Authorization: twilioBasicAuth(opts.accountSid, opts.authToken) },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Twilio account probe failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const json = (await res.json()) as { friendly_name?: string };
  return json.friendly_name ?? opts.accountSid;
}

/**
 * Verify a Twilio webhook signature (X-Twilio-Signature header).
 * Twilio's algorithm: sort the POST parameters by name, append
 * key+value for each to the full request URL, HMAC-SHA1 with the auth
 * token, base64-encode. A missing/empty signature never verifies.
 */
export function verifyTwilioSignature(opts: {
  authToken: string;
  url: string;
  params: Record<string, string>;
  signature: string | null | undefined;
}): boolean {
  if (!opts.signature) return false;
  const sortedKeys = Object.keys(opts.params).sort();
  const data = sortedKeys.reduce((acc, key) => acc + key + opts.params[key], opts.url);
  const expected = createHmac("sha1", opts.authToken).update(data).digest("base64");
  // Constant-time compare on equal-length buffers; a length mismatch is
  // a certain failure (timing-safe compare throws on unequal lengths).
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(opts.signature);
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

/** Normalise a phone number for lookup: keep only digits, require 10+. Returns null when unusable. */
export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/** Twilio delivery statuses that count as "delivered" vs "failed" in our log. */
export function mapTwilioDeliveryStatus(twilioStatus: string): "delivered" | "failed" | "sent" | null {
  switch (twilioStatus) {
    case "delivered":
      return "delivered";
    case "undelivered":
    case "failed":
      return "failed";
    case "sent":
    case "queued":
      return "sent";
    default:
      return null;
  }
}
