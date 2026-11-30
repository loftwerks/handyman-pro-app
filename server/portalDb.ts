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

export async function getPortalAccountByEmail(email: string): Promise<PortalAccount | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(portalAccounts).where(eq(portalAccounts.email, email)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getPortalAccountByClientId(clientId: number): Promise<PortalAccount | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(portalAccounts).where(eq(portalAccounts.clientId, clientId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function createPortalAccount(
  clientId: number,
  email: string,
  passwordHash: string,
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const values: InsertPortalAccount = { clientId, email, passwordHash };
  const result = await db.insert(portalAccounts).values(values);
  return result[0].insertId;
}

export async function setResetToken(accountId: number, tokenHash: string, expiresAt: Date): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(portalAccounts)
    .set({ resetTokenHash: tokenHash, resetExpiresAt: expiresAt })
    .where(eq(portalAccounts.id, accountId));
}

/**
 * Find the account holding a given raw reset token (hash-verified, unexpired).
 * Returns null for unknown, expired, or already-used tokens.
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

export async function updatePortalPassword(accountId: number, passwordHash: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(portalAccounts)
    .set({ passwordHash, resetTokenHash: null, resetExpiresAt: null })
    .where(eq(portalAccounts.id, accountId));
}

/** Change a portal account's login email (kept in sync when the client edits their contact email). */
export async function updatePortalAccountEmail(accountId: number, email: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(portalAccounts).set({ email }).where(eq(portalAccounts.id, accountId));
}

/** Accounts with a live (unexpired) reset token, newest first. */
export async function listPendingResetAccounts(): Promise<PortalAccount[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(portalAccounts)
    .where(
      and(isNotNull(portalAccounts.resetTokenHash), gt(portalAccounts.resetExpiresAt, new Date())),
    )
    .orderBy(portalAccounts.resetExpiresAt);
}
