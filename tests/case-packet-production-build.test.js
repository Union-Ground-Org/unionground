// @vitest-environment node

// The member's Export packet, compiled as the website is. A production build
// keeps only part of the English word tables in place
// (scripts/lib/deferred-english.mjs); development and the other tests keep
// them whole, so an export that failed for every English reader turned no test
// red. This one compiles the packet, exports a case in both languages and
// compares every line with the packet made from the source.
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { TextDecoder } from "node:util";
import { unzipSync } from "fflate";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deferredEnglishPlugin } from "../scripts/lib/deferred-english.mjs";
import { buildCasePacket } from "../src/lib/casePacket.js";

const now = new Date("2026-08-02T02:10:00Z");
const item = {
  id: "87d1cd28-1368-4b69-95a2-f9aad90ddff0", reference: "GR-381", title: "Schedule grievance", type: "Scheduling",
  status: "active", step: "Step 2", articles: "Article 9", deadlineValue: "2026-08-20", stewardName: "José Muñoz", coordinatorName: "Ana Ortiz",
  updates: [{ body: "Notified HR.", occurred_on: "2026-07-22", created_at: "2026-07-22T15:00:00Z" }],
  files: [{ id: "file-1", filename: "shift.pdf", mimeType: "application/pdf", sizeBytes: 3, createdAt: "2026-07-23T15:00:00Z" }],
  transitions: ["Intake", "Step 1", "Mediation", "Arbitration", "Closed"].map((step, index, steps) => ({
    from_step: steps[index - 1] ?? "Step 3", to_step: step, outcome: "board_move", created_at: `2026-07-1${index}T15:00:00Z`,
  })),
};
const details = { description: "Shift changed without notice.", incidentDate: "2026-07-21", remedySought: "Restore the shift.", filingStatus: "filed", filingDate: "2026-07-25" };

async function pdf(make, lang, changes) {
  const zip = unzipSync(await make({ ...item, ...changes }, async () => new Uint8Array([6, 2, 8]), details, { lang, now, timeZone: "America/New_York", madeBy: "Darnell Foster" }));
  return new TextDecoder("windows-1252").decode(zip["case-packet-summary.pdf"]);
}

describe("the case packet in a production build", () => {
  let folder;
  let compiled;
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "case-packet-build-"));
    // The split runs in a build only, never under the test runner's own flag.
    vi.stubEnv("VITEST", undefined);
    try {
      await build({
        configFile: false,
        logLevel: "silent",
        plugins: [deferredEnglishPlugin()],
        build: { ssr: resolve("src/lib/casePacket.js"), outDir: folder, emptyOutDir: false, minify: false },
        ssr: { noExternal: true },
      });
    } finally { vi.unstubAllEnvs(); }
    const entry = (await readdir(folder)).find((name) => /^casePacket\.m?js$/.test(name));
    compiled = await import(/* @vite-ignore */ pathToFileURL(join(folder, entry)).href);
  }, 120_000);
  afterAll(() => rm(folder, { recursive: true, force: true }));

  it.each([
    ["en", ["Status: Active", "Issue type: Scheduling", "Committee: José Muñoz"]],
    ["es", ["Estado: Activo", "Comité: José Muñoz"]],
  ])("exports every word in %s", async (lang, lines) => {
    for (const changes of [{}, { status: "resolved", outcome: { outcome: "denied", summary: "Management denied it." } }]) {
      const text = await pdf(compiled.buildCasePacket, lang, changes);
      expect(text).toBe(await pdf(buildCasePacket, lang, changes));
      expect(text).not.toMatch(/\b(?:cases|coordinator|caseIntake|caseOutcome|caseworkOutcome)\.[a-z]\w*/);
      if (!changes.status) for (const line of lines) expect(text).toContain(line);
    }
  });
});
