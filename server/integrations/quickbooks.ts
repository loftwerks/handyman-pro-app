/**
 * Phase 7 — QuickBooks Online adapter (first-choice accounting provider;
 * Xero stays a follow-up behind the same abstraction).
 *
 * Real code, no live account: every request is built with global `fetch`
 * (the Phase 2 Stripe lesson — the default Node https client ignores the
 * proxy env vars in this VM and requests never reach the provider) and
 * unit-tested against recorded fixtures. Live sync cannot run until
 * Lord provides QuickBooks OAuth credentials + completes the OAuth flow
 * (see hidden_files/phase7-credentials-needed.md).
 *
 * Money: invoices store decimals as strings; QuickBooks wants numbers.
 * Amounts are rounded to cents in exactly one place (toQbAmount).
 */

import { createHash } from "node:crypto";
import {
  QUICKBOOKS_OAUTH_AUTHORIZE_URL,
  QUICKBOOKS_OAUTH_TOKEN_URL,
  quickBooksApiBase,
  quickBooksEnvironment,
} from "./config";
import type { Client, Invoice, Payment } from "../../drizzle/schema";

export type FetchFn = typeof fetch;

/** Decimal dollars ("123.45") -> number rounded to cents. */
export function toQbAmount(amount: string | number): number {
  return Math.round(Number(amount) * 100) / 100;
}

// ---------------------------------------------------------------------------
// Mapping: HandyPro rows -> QuickBooks JSON shapes
// ---------------------------------------------------------------------------

export interface QbCustomer {
  DisplayName: string;
  PrimaryEmailAddr?: { Address: string };
  PrimaryPhone?: { FreeFormNumber: string };
  BillAddr?: {
    Line1?: string;
    City?: string;
    CountrySubDivisionCode?: string;
    PostalCode?: string;
  };
  Notes?: string;
}

export function clientToQuickBooks(client: Pick<Client, "name" | "email" | "phone" | "address" | "city" | "state" | "zipCode">): QbCustomer {
  const qb: QbCustomer = { DisplayName: client.name };
  if (client.email) qb.PrimaryEmailAddr = { Address: client.email };
  if (client.phone) qb.PrimaryPhone = { FreeFormNumber: client.phone };
  if (client.address || client.city || client.state || client.zipCode) {
    qb.BillAddr = {
      ...(client.address ? { Line1: client.address } : {}),
      ...(client.city ? { City: client.city } : {}),
      ...(client.state ? { CountrySubDivisionCode: client.state } : {}),
      ...(client.zipCode ? { PostalCode: client.zipCode } : {}),
    };
  }
  return qb;
}

export interface QbInvoiceLine {
  DetailType: "SalesItemLineDetail";
  Amount: number;
  Description?: string;
  SalesItemLineDetail: {
    ItemRef: { value: string; name?: string };
    Qty: number;
    UnitPrice: number;
    TaxCodeRef?: { value: string };
  };
}

export interface QbInvoice {
  CustomerRef: { value: string };
  DocNumber?: string;
  TxnDate?: string;
  DueDate?: string;
  PrivateNote?: string;
  Line: QbInvoiceLine[];
  TxnTaxDetail?: { TotalTax: number };
  /** HandyPro invoice id, for tracing (not sent to QuickBooks). */
  _handyProInvoiceId?: number;
}

export interface InvoiceToQbInput {
  invoice: Pick<
    Invoice,
    "id" | "invoiceNumber" | "items" | "subtotal" | "taxRate" | "taxAmount" | "total" | "dueDate" | "createdAt" | "notes"
  >;
  /** QuickBooks customer Id (from the customer sync state — never invented). */
  qbCustomerId: string;
  /** QuickBooks item Id used for every HandyPro line (no item catalogue sync yet). */
  qbItemId?: string;
  /** Tax code applied to taxable lines ("TAX" = QuickBooks default taxable). */
  qbTaxCode?: string;
}

const DEFAULT_QB_ITEM_ID = "1"; // QuickBooks "Services" item in a fresh company; overridable per call.

/**
 * Invoice -> QuickBooks Invoice JSON. Line items map 1:1 (description,
 * quantity, unit price); tax maps to TxnTaxDetail.TotalTax; the deposit /
 * amountPaid on the invoice is NOT part of the Invoice — partial
 * payments sync separately as QuickBooks Payments (see
 * paymentToQuickBooks), so a partially paid invoice can never desync.
 */
export function invoiceToQuickBooks(input: InvoiceToQbInput): QbInvoice {
  const { invoice, qbCustomerId } = input;
  const qbItemId = input.qbItemId ?? DEFAULT_QB_ITEM_ID;
  const items = (invoice.items ?? []) as { description: string; quantity: number; unitPrice: number; total: number }[];
  const taxable = Number(invoice.taxAmount ?? 0) > 0;
  const lines: QbInvoiceLine[] = items.map((item) => ({
    DetailType: "SalesItemLineDetail",
    Amount: toQbAmount(item.total),
    Description: item.description,
    SalesItemLineDetail: {
      ItemRef: { value: qbItemId },
      Qty: Number(item.quantity),
      UnitPrice: toQbAmount(item.unitPrice),
      ...(taxable ? { TaxCodeRef: { value: input.qbTaxCode ?? "TAX" } } : {}),
    },
  }));
  if (lines.length === 0) {
    // QuickBooks rejects an invoice with no lines; a zero-line HandyPro
    // invoice still syncs as one line for the subtotal so the totals match.
    lines.push({
      DetailType: "SalesItemLineDetail",
      Amount: toQbAmount(invoice.subtotal),
      Description: "Services",
      SalesItemLineDetail: { ItemRef: { value: qbItemId }, Qty: 1, UnitPrice: toQbAmount(invoice.subtotal) },
    });
  }
  const qb: QbInvoice = {
    CustomerRef: { value: qbCustomerId },
    DocNumber: invoice.invoiceNumber,
    TxnDate: new Date(invoice.createdAt).toISOString().slice(0, 10),
    Line: lines,
  };
  if (invoice.dueDate) qb.DueDate = new Date(invoice.dueDate).toISOString().slice(0, 10);
  if (invoice.notes) qb.PrivateNote = invoice.notes;
  const tax = toQbAmount(invoice.taxAmount ?? 0);
  if (tax > 0) qb.TxnTaxDetail = { TotalTax: tax };
  return qb;
}

export interface QbPayment {
  CustomerRef: { value: string };
  TotalAmt: number;
  TxnDate?: string;
  PrivateNote?: string;
  Line: { Amount: number; LinkedTxn: { TxnId: string; TxnType: "Invoice" }[] }[];
}

/**
 * Payment -> QuickBooks Payment JSON. Links the payment to the synced
 * QuickBooks Invoice (qbInvoiceId) — a payment with no synced invoice
 * cannot be sent, so the caller must sync the invoice first.
 */
export function paymentToQuickBooks(
  payment: Pick<Payment, "amount" | "notes" | "createdAt">,
  qbCustomerId: string,
  qbInvoiceId: string,
): QbPayment {
  const qb: QbPayment = {
    CustomerRef: { value: qbCustomerId },
    TotalAmt: toQbAmount(payment.amount),
    TxnDate: new Date(payment.createdAt).toISOString().slice(0, 10),
    Line: [{ Amount: toQbAmount(payment.amount), LinkedTxn: [{ TxnId: qbInvoiceId, TxnType: "Invoice" }] }],
  };
  if (payment.notes) qb.PrivateNote = payment.notes;
  return qb;
}

// ---------------------------------------------------------------------------
// OAuth2 (authorization-code flow + refresh). Secrets from env only.
// ---------------------------------------------------------------------------

export function buildQuickBooksAuthUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
  scope?: string;
}): string {
  const url = new URL(QUICKBOOKS_OAUTH_AUTHORIZE_URL);
  url.searchParams.set("client_id", opts.clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", opts.scope ?? "com.intuit.quickbooks.accounting");
  url.searchParams.set("state", opts.state);
  return url.toString();
}

export interface QbTokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  x_refresh_token_expires_in: number;
  realmId?: string;
}

async function postTokenForm(
  body: Record<string, string>,
  clientId: string,
  clientSecret: string,
  fetchImpl: FetchFn,
): Promise<QbTokenResponse> {
  const res = await fetchImpl(QUICKBOOKS_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams(body).toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`QuickBooks token exchange failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return (await res.json()) as QbTokenResponse;
}

export async function exchangeQuickBooksCode(opts: {
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: FetchFn;
}): Promise<QbTokenResponse> {
  return postTokenForm(
    { grant_type: "authorization_code", code: opts.code, redirect_uri: opts.redirectUri },
    opts.clientId,
    opts.clientSecret,
    opts.fetchImpl ?? fetch,
  );
}

export async function refreshQuickBooksToken(opts: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: FetchFn;
}): Promise<QbTokenResponse> {
  return postTokenForm(
    { grant_type: "refresh_token", refresh_token: opts.refreshToken },
    opts.clientId,
    opts.clientSecret,
    opts.fetchImpl ?? fetch,
  );
}

// ---------------------------------------------------------------------------
// Authenticated API client (fetch-based; honours the proxy env vars)
// ---------------------------------------------------------------------------

export interface QbApiOptions {
  accessToken: string;
  realmId: string;
  fetchImpl?: FetchFn;
  env?: NodeJS.ProcessEnv;
  minorVersion?: string;
}

function qbUrl(realmId: string, path: string, env: NodeJS.ProcessEnv, minorVersion: string): string {
  const url = new URL(`${quickBooksApiBase(env)}/v3/company/${realmId}${path}`);
  url.searchParams.set("minorversion", minorVersion);
  return url.toString();
}

/** One authenticated QuickBooks request. Throws on non-2xx with the provider's message. */
export async function qbRequest<T>(opts: QbApiOptions & { method: string; path: string; body?: unknown }): Promise<T> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = qbUrl(opts.realmId, opts.path, opts.env ?? process.env, opts.minorVersion ?? "75");
  const res = await fetchImpl(url, {
    method: opts.method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.accessToken}`,
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`QuickBooks API ${opts.method} ${opts.path} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

export interface QbCreateResponse {
  Invoice?: { Id: string; SyncToken: string };
  Customer?: { Id: string; SyncToken: string };
  Payment?: { Id: string; SyncToken: string };
  CompanyInfo?: { CompanyName: string };
  QueryResponse?: { Invoice?: { Id: string }[]; Customer?: { Id: string }[] };
  time?: string;
}

export async function qbCreateCustomer(opts: QbApiOptions & { customer: QbCustomer }): Promise<string> {
  const res = await qbRequest<QbCreateResponse>({ ...opts, method: "POST", path: "/customer", body: opts.customer });
  const id = res.Customer?.Id;
  if (!id) throw new Error("QuickBooks customer create returned no Id");
  return id;
}

export async function qbCreateInvoice(opts: QbApiOptions & { invoice: QbInvoice }): Promise<string> {
  const { _handyProInvoiceId: _ignored, ...body } = opts.invoice;
  const res = await qbRequest<QbCreateResponse>({ ...opts, method: "POST", path: "/invoice", body });
  const id = res.Invoice?.Id;
  if (!id) throw new Error("QuickBooks invoice create returned no Id");
  return id;
}

export async function qbCreatePayment(opts: QbApiOptions & { payment: QbPayment }): Promise<string> {
  const res = await qbRequest<QbCreateResponse>({ ...opts, method: "POST", path: "/payment", body: opts.payment });
  const id = res.Payment?.Id;
  if (!id) throw new Error("QuickBooks payment create returned no Id");
  return id;
}

/** Live probe for testConnection: read the company info for the realm. Returns the company name. */
export async function qbProbeCompany(opts: QbApiOptions): Promise<string> {
  const res = await qbRequest<QbCreateResponse>({ ...opts, method: "GET", path: `/companyinfo/${opts.realmId}` });
  return res.CompanyInfo?.CompanyName ?? "QuickBooks company";
}

/** Deterministic idempotency key for a sync attempt (handy for logging; QuickBooks itself has no idempotency header on create). */
export function qbSyncKey(integration: string, entityType: string, entityId: number): string {
  return createHash("sha256").update(`${integration}:${entityType}:${entityId}`).digest("hex").slice(0, 16);
}
