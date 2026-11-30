/**
 * Job photo storage (Phase 3) — LOCAL FILES.
 *
 * DECISION: photos are stored on local disk under
 * `<repo>/uploads/<businessId>/job-photos/` (Phase 8), NOT in the Forge
 * object store. Pre-Phase-8 business-1 files live at the legacy path
 * `<repo>/uploads/job-photos/`; reads fall back there when the
 * per-business path has no file.
 * server/storage.ts needs BUILT_IN_FORGE_API_URL / BUILT_IN_FORGE_API_KEY
 * and neither is present in this environment's .env (checked by name
 * only), so there is no object store to use. Local files keep Phase 3
 * shippable without a new provider.
 *
 * The shape is provider-agnostic on purpose: the jobPhotos row carries
 * `storageKey` (the file name) + `url` (the API-served path
 * /api/uploads/<storageKey>). If Phase 7 adds an object store, only this
 * module and the /api/uploads route change — the tRPC API, the row
 * shape and the app stay the same.
 *
 * Security notes:
 * - File names are non-guessable: <jobId>-<32 hex chars>.<ext>. Listing
 *   the directory is not exposed; the only read path is /api/uploads/:key
 *   in server/_core/index.ts, which requires a valid staff session and
 *   (for technicians) ownership of the job.
 * - Only image content types are accepted, the extension comes from the
 *   validated content type (never from client input), and resolve paths
 *   reject any key containing a separator or "..".
 * - `uploads/` is git-ignored; uploaded photos are runtime data, not
 *   repo content. They are NOT backed up by git — a future object store
 *   fixes that; until then the VM's workspace is the copy of record.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TRPCError } from "@trpc/server";
import * as db from "./db";

/** Max decoded photo size: 5 MiB. */
export const MAX_JOB_PHOTO_BYTES = 5 * 1024 * 1024;

const ALLOWED_CONTENT_TYPES: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

export type PhotoStage = "before" | "during" | "after";

/**
 * Upload root. HANDYPRO_UPLOADS_DIR overrides it (tests point it at a
 * temp dir); otherwise <repo>/uploads. Read lazily so tests can set the
 * env var before calling.
 */
export function getUploadsDir(businessId?: number): string {
  const base = process.env.HANDYPRO_UPLOADS_DIR
    ? process.env.HANDYPRO_UPLOADS_DIR
    : path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "uploads");
  // Per-business layout (Phase 8); no businessId = legacy flat layout.
  return businessId === undefined ? path.join(base, "job-photos") : path.join(base, String(businessId), "job-photos");
}

export function jobPhotoUrl(storageKey: string): string {
  return `/api/uploads/${storageKey}`;
}

/** Resolve a storage key to a disk path, rejecting traversal attempts. */
export function resolveJobPhotoPath(storageKey: string, businessId?: number): string {
  if (
    !storageKey ||
    storageKey.includes("/") ||
    storageKey.includes("\\") ||
    storageKey.includes("..")
  ) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid storage key" });
  }
  return path.join(getUploadsDir(businessId), storageKey);
}

/**
 * Resolve a photo's disk path for serving/deleting: the per-business path
 * first, falling back to the legacy flat path (pre-Phase-8 business-1
 * files). Returns the per-business path when neither exists (so the
 * caller gets a clean ENOENT rather than serving a stale legacy file).
 */
export function findJobPhotoPath(storageKey: string, businessId?: number): string {
  const businessPath = resolveJobPhotoPath(storageKey, businessId);
  if (existsSync(businessPath)) return businessPath;
  if (businessId !== undefined) {
    const legacyPath = resolveJobPhotoPath(storageKey);
    if (existsSync(legacyPath)) return legacyPath;
  }
  return businessPath;
}

/**
 * Validate + store one photo. Returns the created jobPhotos row id.
 * Throws BAD_REQUEST for a bad content type, malformed base64, or an
 * oversize file. The file is written before the row is inserted; if the
 * insert fails the file is removed again so no orphan is left behind.
 */
export async function saveJobPhoto(input: {
  businessId: number;
  jobId: number;
  base64: string;
  contentType: string;
  caption?: string | null;
  stage: PhotoStage;
  uploadedBy: number;
}): Promise<number> {
  const extension = ALLOWED_CONTENT_TYPES[input.contentType];
  if (!extension) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Unsupported photo content type "${input.contentType}" (allowed: image/jpeg, image/png, image/webp, image/gif)`,
    });
  }

  // Accept a bare base64 string or a data: URI; anything else is rejected.
  const cleaned = input.base64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length === 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Photo data is not valid base64" });
  }
  const bytes = Buffer.from(cleaned, "base64");
  // Round-trip check: real base64 re-encodes to itself (modulo padding).
  if (bytes.toString("base64").replace(/=+$/, "") !== cleaned.replace(/=+$/, "")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Photo data is not valid base64" });
  }
  if (bytes.length > MAX_JOB_PHOTO_BYTES) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Photo is too large (${(bytes.length / 1024 / 1024).toFixed(1)} MB; maximum ${MAX_JOB_PHOTO_BYTES / 1024 / 1024} MB)`,
    });
  }

  const storageKey = `${input.jobId}-${randomBytes(16).toString("hex")}${extension}`;
  const dir = getUploadsDir(input.businessId);
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, storageKey);
  await writeFile(filePath, bytes);
  try {
    return await db.createJobPhoto({
      businessId: input.businessId,
      jobId: input.jobId,
      storageKey,
      url: jobPhotoUrl(storageKey),
      caption: input.caption ?? null,
      stage: input.stage,
      uploadedBy: input.uploadedBy,
    });
  } catch (error) {
    // Don't leave an orphan file behind if the row insert fails.
    await unlink(filePath).catch(() => undefined);
    throw error;
  }
}

/** Delete a photo file; missing files are a no-op (row delete still proceeds). */
export async function deleteJobPhotoFile(storageKey: string, businessId?: number): Promise<void> {
  await unlink(findJobPhotoPath(storageKey, businessId)).catch(() => undefined);
}
