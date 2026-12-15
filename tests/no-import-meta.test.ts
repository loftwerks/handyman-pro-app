import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { getUploadsBaseDir } from "../server/uploadsDir";

/**
 * Vercel compiles the API function per-file to CommonJS. Any
 * `import.meta` in server/ or api/ makes that file fail to load in
 * production ("Failed to load ES module ... set type module or use
 * .mjs"), 500ing every /api/* request — Dec 14, 2026, jobPhotos.ts
 * and bidDocs.ts. Guard against reintroducing it. Comments are
 * stripped first so the warning comments themselves don't trip it.
 */
function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...tsFiles(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("no import.meta in server code (Vercel CJS compile)", () => {
  it("server/ and api/ contain no import.meta outside comments", () => {
    const offenders: string[] = [];
    for (const dir of ["server", "api"]) {
      for (const file of tsFiles(path.join(process.cwd(), dir))) {
        const code = readFileSync(file, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/.*$/gm, "");
        if (code.includes("import.meta")) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("getUploadsBaseDir honors HANDYPRO_UPLOADS_DIR override", () => {
    const prev = process.env.HANDYPRO_UPLOADS_DIR;
    process.env.HANDYPRO_UPLOADS_DIR = "/tmp/handypro-test-uploads";
    try {
      expect(getUploadsBaseDir()).toBe("/tmp/handypro-test-uploads");
    } finally {
      if (prev === undefined) delete process.env.HANDYPRO_UPLOADS_DIR;
      else process.env.HANDYPRO_UPLOADS_DIR = prev;
    }
  });

  it("getUploadsBaseDir resolves to <repo>/uploads by default", () => {
    const prev = process.env.HANDYPRO_UPLOADS_DIR;
    delete process.env.HANDYPRO_UPLOADS_DIR;
    try {
      expect(getUploadsBaseDir()).toBe(path.join(process.cwd(), "uploads"));
    } finally {
      if (prev !== undefined) process.env.HANDYPRO_UPLOADS_DIR = prev;
    }
  });
});
