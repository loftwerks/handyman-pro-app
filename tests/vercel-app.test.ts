import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { createApp } from "../server/_core/app";

/**
 * Vercel adaptation: the Express app must be constructible without
 * listen() or the recurring scheduler (api/[...path].ts exports it as
 * the serverless handler), and /api/health must answer without a
 * database — it is the deployment smoke check.
 */
describe("createApp (Vercel serverless entry)", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createApp().listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  it("serves /api/health without a database", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; timestamp: number };
    expect(body.ok).toBe(true);
    expect(typeof body.timestamp).toBe("number");
  });

  it("404s unknown /api routes instead of falling through", async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    expect(res.status).toBe(404);
  });
});
