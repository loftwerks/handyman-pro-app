/**
 * Phase 7 — SendGrid email adapter (v3 Mail Send API).
 *
 * Real fetch-based client (Phase 2 proxy lesson). No live account
 * exists; sends are tested against recorded fixtures and the honest
 * unconfigured path is the default until an API key exists (see
 * hidden_files/phase7-credentials-needed.md).
 */

import { SENDGRID_API_BASE } from "./config";
import type { FetchFn } from "./quickbooks";
import type { EmailMessage } from "./messages";

export interface SendGridSendOptions {
  apiKey: string;
  fromEmail: string;
  fromName?: string | null;
  toEmail: string;
  toName?: string | null;
  message: EmailMessage;
  /** Optional PDF attachment ({ filename, base64Content }). */
  attachment?: { filename: string; base64Content: string } | null;
  fetchImpl?: FetchFn;
}

export interface SendGridSendResult {
  /** SendGrid returns 202 with an X-Message-Id header on success. */
  messageId: string | null;
  status: number;
}

/**
 * Send one email via the v3 Mail Send API. Throws on non-2xx with
 * SendGrid's error body. A 202 means accepted (SendGrid delivers
 * asynchronously — delivery itself is not confirmed by this call).
 */
export async function sendEmail(opts: SendGridSendOptions): Promise<SendGridSendResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const personalization: Record<string, unknown> = {
    to: [{ email: opts.toEmail, ...(opts.toName ? { name: opts.toName } : {}) }],
    subject: opts.message.subject,
  };
  const body: Record<string, unknown> = {
    personalizations: [personalization],
    from: { email: opts.fromEmail, ...(opts.fromName ? { name: opts.fromName } : {}) },
    content: [
      { type: "text/plain", value: opts.message.text },
      { type: "text/html", value: opts.message.html },
    ],
  };
  if (opts.attachment) {
    body.attachments = [
      {
        content: opts.attachment.base64Content,
        filename: opts.attachment.filename,
        type: "application/pdf",
        disposition: "attachment",
      },
    ];
  }
  const res = await fetchImpl(`${SENDGRID_API_BASE}/mail/send`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
    },
    body: JSON.stringify(body),
  });
  if (res.status !== 202 && !res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`SendGrid send failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const messageId = res.headers?.get?.("x-message-id") ?? null;
  return { messageId, status: res.status };
}

/** Live probe for testConnection: list the scopes this API key grants. Returns the scope list. */
export async function sendGridProbeScopes(opts: { apiKey: string; fetchImpl?: FetchFn }): Promise<string[]> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(`${SENDGRID_API_BASE}/scopes`, {
    method: "GET",
    headers: { Authorization: `Bearer ${opts.apiKey}` },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`SendGrid probe failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const json = (await res.json()) as { scopes?: string[] };
  return json.scopes ?? [];
}
