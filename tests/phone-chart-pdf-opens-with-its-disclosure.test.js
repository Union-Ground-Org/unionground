// @vitest-environment node
// REQ-UG-PULSE-CHARTING-REMAINING-20261218 (#14614). The phone apps can
// share a Pulse chart as a printable PDF. These checks cover the
// disclosure itself. Export is independent of publication
// and tested on the phone Share screen and in the file service.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chartPdfPublished } from "../apps/mobile/src/lib/legalReleaseGate.ts";
import { bundledLegalReleaseFiles } from "../src/lib/legalReleaseBundle.js";
import { fictionalReleaseStamp } from "./helpers/fictional-release.js";

vi.mock("../src/lib/legalReleaseBundle.js", async (original) => ({ ...await original(), bundledLegalReleaseFiles: vi.fn() }));
const { bundledLegalReleaseFiles: builtFiles } = await vi.importActual("../src/lib/legalReleaseBundle.js");

const PATH = "native-pulse-chart-pdf";
// This edition has published no release; a made-up one that names the path
// shows that the gate opens with its own release and with nothing less.
const release = { ...fictionalReleaseStamp.release, gatedPaths: [{ id: PATH, kind: "sharing", releaseId: fictionalReleaseStamp.release.migrationId }] };

beforeEach(() => { bundledLegalReleaseFiles.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); });

// Asks as the app does, in a build that carries this release.
async function asks(built, site = {}) {
  const committed = JSON.parse(readFileSync("content/legal/release-stamp.json", "utf8"));
  const stampText = JSON.stringify({ ...committed, release: built });
  const ids = [...new Set([built.migrationId, ...built.gatedPaths.map(({ releaseId }) => releaseId)])];
  bundledLegalReleaseFiles.mockReturnValue({ pendingDirectoryPresent: true, pendingTexts: [], stampText });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ stampJson: stampText, liveReleaseIds: ids, verifiedPackReleaseIds: ids, ...site }) })));
  return chartPdfPublished("https://example.invalid");
}

it("recognizes a published disclosure for the printable chart", async () => {
  expect(await asks(release)).toBe(true);
});

it("does not verify the disclosure until the site proves that release, and in a build without the path", async () => {
  expect(await asks(release, { liveReleaseIds: [] })).toBe(false);
  expect(await asks(release, { verifiedPackReleaseIds: [] })).toBe(false);
  expect(await asks(release, { stampJson: "another release" })).toBe(false);
  expect(await asks({ ...release, gatedPaths: release.gatedPaths.filter(({ id }) => id !== PATH) })).toBe(false);
});

it("reports the disclosure as not published in today's build, without asking the site", async () => {
  expect(JSON.parse(readFileSync("content/legal/release-stamp.json", "utf8")).release).toBeNull();
  bundledLegalReleaseFiles.mockReturnValue(builtFiles());
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect(await chartPdfPublished("https://example.invalid")).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});

it("keeps the folder, name and size a disclosure of the file has to state", () => {
  const service = readFileSync("apps/mobile/src/services/savedPulseCharts.ts", "utf8");
  const folder = /PULSE_CHART_EXPORT_CACHE_KEY = ["']([^"']+)["']/u.exec(readFileSync("apps/mobile/src/lib/savedPulseCharts.ts", "utf8"))[1];
  expect(service).toContain("picture ? 'chart.png' : 'chart.pdf'");
  expect(service).toContain("bytes.length > 4 * 1024 * 1024");
  expect(folder).toMatch(/^[\w-]+$/u);
});
