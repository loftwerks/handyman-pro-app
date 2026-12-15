import { describe, it, expect, vi, afterEach } from "vitest";

// VITE_APP_ID is unset on Vercel (legacy Manus value). ENV.appId must
// fall back to a stable non-empty id so session tokens never carry an
// empty appId (Dec 14, 2026 login bounce).
describe("ENV.appId fallback", () => {
  afterEach(() => {
    delete process.env.VITE_APP_ID;
    vi.resetModules();
  });

  it('falls back to "handypro" when VITE_APP_ID is unset', async () => {
    delete process.env.VITE_APP_ID;
    vi.resetModules();
    const { ENV } = await import("../server/_core/env");
    expect(ENV.appId).toBe("handypro");
  });

  it('falls back to "handypro" when VITE_APP_ID is empty', async () => {
    process.env.VITE_APP_ID = "";
    vi.resetModules();
    const { ENV } = await import("../server/_core/env");
    expect(ENV.appId).toBe("handypro");
  });

  it("uses VITE_APP_ID when set", async () => {
    process.env.VITE_APP_ID = "manus-app-123";
    vi.resetModules();
    const { ENV } = await import("../server/_core/env");
    expect(ENV.appId).toBe("manus-app-123");
  });
});
