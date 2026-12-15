import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerIntegrationRoutes } from "../integrations/webhooks";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { stripeWebhookHandler } from "../stripe";
import { sdk } from "./sdk";
import * as db from "../db";
import { findJobPhotoPath } from "../jobPhotos";
import {
  getBidDocumentByStorageKey,
  getCompanyDocumentByStorageKey,
  resolveBidDocPath,
} from "../bidDocs";
import { isBusinessAdmin } from "../tenancy";
import * as portalDb from "../portalDb";
import { verifyPortalToken } from "./portalAuth";
import { PORTAL_COOKIE_NAME } from "../portalRouter";
import { parse as parseCookieHeader } from "cookie";

/**
 * Express app factory — every HTTP route HandyPro serves, with no
 * listen() and no scheduler. Two entrypoints share this:
 *
 * - server/_core/index.ts — long-running server (local dev, `pnpm start`):
 *   adds initializeScheduler() + listen().
 * - api/index.ts — Vercel serverless function: exports the app as the
 *   request handler. The recurring scheduler deliberately does NOT run
 *   there (see docs/vercel.md).
 */
export function createApp() {
  const app = express();

  // Enable CORS for all routes - reflect the request origin to support credentials
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.header("Access-Control-Allow-Origin", origin);
    }
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.header(
      "Access-Control-Allow-Headers",
      "Origin, X-Requested-With, Content-Type, Accept, Authorization",
    );
    res.header("Access-Control-Allow-Credentials", "true");

    // Handle preflight requests
    if (req.method === "OPTIONS") {
      res.sendStatus(200);
      return;
    }
    next();
  });

  // Stripe webhook — registered BEFORE express.json() on purpose. The
  // webhook signature is computed over the RAW request body; the JSON
  // parser would re-serialise it and break every signature. express.raw()
  // hands the handler the untouched Buffer.
  app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), stripeWebhookHandler);

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  registerOAuthRoutes(app);

  // Phase 7 — Twilio webhooks + QuickBooks/Google OAuth callbacks.
  // Mounted after the body parsers: Twilio posts form-urlencoded bodies
  // and its signature is verified over the parsed parameters.
  registerIntegrationRoutes(app);

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  // Phase 3 — serve job photos from local disk. NOT public: the caller
  // must hold a valid staff session (same check tRPC uses, via
  // sdk.authenticateRequest — cookie or Bearer token), and a technician
  // may only fetch photos of jobs assigned to their own technician
  // record. Admins may fetch any job photo; any other role gets 403.
  // Phase 5 — a portal session is also accepted: a portal JWT (Bearer
  // token or portal_session cookie) may fetch ONLY photos whose job
  // belongs to that portal client's own jobs. Never serve a photo to a
  // portal account that doesn't own the job.
  // The photo row is looked up by storageKey so a made-up key 404s
  // instead of leaking a directory listing or a file outside the
  // uploads dir (resolveJobPhotoPath also rejects traversal keys).
  app.get("/api/uploads/:key", async (req, res) => {
    const photo = await db.getJobPhotoByStorageKey(req.params.key);
    if (!photo) {
      res.sendStatus(404);
      return;
    }
    let user;
    try {
      // authenticateRequest takes the Express request: cookie or Bearer token.
      user = await sdk.authenticateRequest(req);
    } catch {
      user = null;
    }
    if (user) {
      // Cross-tenant: a staff session only ever serves its own business's
      // photos (platform admins have no business and get 403 here).
      if (user.businessId !== photo.businessId) {
        res.sendStatus(403);
        return;
      }
      if (user.role === "technician") {
        const job = await db.getServiceRequestById(photo.businessId, photo.jobId);
        const tech = await db.getTechnicianByUserId(photo.businessId, user.id);
        if (!job || !tech || job.technicianId !== tech.id) {
          res.sendStatus(403);
          return;
        }
      } else if (!isBusinessAdmin(user)) {
        res.sendStatus(403);
        return;
      }
    } else {
      // No staff session — try a portal session (Bearer token,
      // x-portal-token header, or portal_session cookie).
      let portalToken: string | null = null;
      const authHeader = req.headers.authorization;
      if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        portalToken = authHeader.slice("Bearer ".length).trim();
      }
      if (!portalToken && typeof req.headers["x-portal-token"] === "string") {
        portalToken = req.headers["x-portal-token"] as string;
      }
      if (!portalToken && typeof req.headers.cookie === "string") {
        portalToken = parseCookieHeader(req.headers.cookie)[PORTAL_COOKIE_NAME] ?? null;
      }
      const portalClientId = await verifyPortalToken(portalToken);
      if (portalClientId === null) {
        res.sendStatus(401);
        return;
      }
      const account = await portalDb.getPortalAccountByClientId(portalClientId);
      if (!account || account.businessId !== photo.businessId) {
        res.sendStatus(403);
        return;
      }
      const job = await db.getServiceRequestById(photo.businessId, photo.jobId);
      if (!job || job.clientId !== portalClientId) {
        res.sendStatus(403);
        return;
      }
    }
    let filePath: string;
    try {
      // Per-business path first, legacy flat path as fallback (pre-Phase-8
      // business-1 files). The business check above already ran.
      filePath = findJobPhotoPath(req.params.key, photo.businessId);
    } catch {
      res.sendStatus(404);
      return;
    }
    res.sendFile(filePath, (err) => {
      if (err && !res.headersSent) res.sendStatus(404);
    });
  });

  // Phase 10B — serve bid documents + company documents from local
  // disk (uploads/<businessId>/bid-docs/). NOT public: the caller must
  // hold a valid staff session (same check tRPC uses, via
  // sdk.authenticateRequest — cookie or Bearer token) for the SAME
  // business as the document row. Any staff role may fetch (the tRPC
  // bidDocs/companyDocs reads are protectedProcedure, not admin-only);
  // portal sessions get 403 — bid documents are staff-only. The row
  // is looked up by storageKey so a made-up key 404s instead of
  // leaking a directory listing or a file outside the uploads dir
  // (resolveBidDocPath also rejects traversal keys).
  app.get("/api/bid-docs/:key", async (req, res) => {
    const doc =
      (await getBidDocumentByStorageKey(req.params.key)) ??
      (await getCompanyDocumentByStorageKey(req.params.key));
    if (!doc) {
      res.sendStatus(404);
      return;
    }
    let user;
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      user = null;
    }
    if (!user || user.businessId !== doc.businessId) {
      res.sendStatus(user ? 403 : 401);
      return;
    }
    let filePath: string;
    try {
      filePath = resolveBidDocPath(req.params.key, doc.businessId);
    } catch {
      res.sendStatus(404);
      return;
    }
    // bidDocuments carry a mimeType; companyDocuments do not — infer
    // from the file extension there.
    const mimeType =
      "mimeType" in doc && doc.mimeType
        ? doc.mimeType
        : req.params.key.toLowerCase().endsWith(".pdf")
          ? "application/pdf"
          : "application/octet-stream";
    res.type(mimeType);
    res.sendFile(filePath, (err) => {
      if (err && !res.headersSent) res.sendStatus(404);
    });
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  // Unknown API routes get an app-level JSON 404 (not Express's HTML
  // default, and distinguishable from a platform routing 404).
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  return app;
}
