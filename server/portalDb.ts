import { and, eq, gt, isNotNull } from "drizzle-orm";
import { portalAccounts, type InsertPortalAccount, type PortalAccount } from "../drizzle/schema";
import { getDb } from "./db";
import { verifyPassword } from "./_core/passwords";

/**
 * Portal-account data access (Phase 0). Lives here — not in server/db.ts —
 * so the portal router owns its auth table. Reset tokens are stored only
 * as scrypt hashes, so verification scans the (small) set of accounts with
 * a live reset token and compares with the salted hash; the raw token is
 * never persisted.
 */

/**
 * Global lookup by login email: login/reset have no caller business yet.
 * The returned row carries businessId; every subsequent call scopes by it,
 * and the router verifies account.businessId === client.businessId.
 */
export async function getPortalAccountByEmail(email: string): Promise<PortalAccount | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(portalAccounts).where(eq(portalAccounts.email, email)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

/**
 * Global lookup by clientId: client ids are globally unique (one
 * auto-increment sequence), so the row is unambiguous. Callers scope
 * everything after it by the account/client businessId.
 */
export async function getPortalAccountByClientId(clientId: number): Promise<PortalAccount | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(portalAccounts).where(eq(portalAccounts.clientId, clientId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function createPortalAccount(
  businessId: number,
  clientId: number,
  email: string,
  passwordHash: string,
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const values: InsertPortalAccount = { businessId, clientId, email, passwordHash };
  const result = await db.insert(portalAccounts).values(values);
  return result[0].insertId;
}

export async function setResetToken(businessId: number, accountId: number, tokenHash: string, expiresAt: Date): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(portalAccounts)
    .set({ resetTokenHash: tokenHash, resetExpiresAt: expiresAt })
    .where(and(eq(portalAccounts.businessId, businessId), eq(portalAccounts.id, accountId)));
}

/**
 * Find the account holding a given raw reset token (hash-verified, unexpired).
 * Returns null for unknown, expired, or already-used tokens.
 */
/**
 * Global lookup by raw reset token (bearer secret, hash-verified). The
 * returned row carries businessId; the password update scopes by it.
 */
export async function verifyResetToken(token: string): Promise<PortalAccount | null> {
  const db = await getDb();
  if (!db) return null;
  const candidates = await db
    .select()
    .from(portalAccounts)
    .where(
      and(isNotNull(portalAccounts.resetTokenHash), gt(portalAccounts.resetExpiresAt, new Date())),
    );
  for (const account of candidates) {
    if (account.resetTokenHash && (await verifyPassword(token, account.resetTokenHash))) {
      return account;
    }
  }
  return null;
}

export async function updatePortalPassword(businessId: number, accountId: number, passwordHash: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(portalAccounts)
    .set({ passwordHash, resetTokenHash: null, resetExpiresAt: null })
    .where(and(eq(portalAccounts.businessId, businessId), eq(portalAccounts.id, accountId)));
}

/** Change a portal account's login email (kept in sync when the client edits their contact email). */
export async function updatePortalAccountEmail(businessId: number, accountId: number, email: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(portalAccounts).set({ email }).where(and(eq(portalAccounts.businessId, businessId), eq(portalAccounts.id, accountId)));
}

/** Accounts with a live (unexpired) reset token, newest first. */
export async function listPendingResetAccounts(businessId: number): Promise<PortalAccount[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(portalAccounts)
    .where(
      and(eq(portalAccounts.businessId, businessId), isNotNull(portalAccounts.resetTokenHash), gt(portalAccounts.resetExpiresAt, new Date())),
    )
    .orderBy(portalAccounts.resetExpiresAt);
}
