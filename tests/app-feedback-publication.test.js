import { expect, it, vi } from "vitest";
import stamp from "./fixtures/fictional-release-stamp.json";
import { appFeedbackPublished } from "../src/features/appFeedback/appFeedbackPublication.js";

const releaseId = stamp.release.migrationId;
const paths = [
  ["app-feedback", "collection"], ["app-feedback-review", "use"],
  ["app-feedback-reply", "sharing"], ["app-feedback-retention", "retention"],
].map(([id, kind]) => ({ id, kind, releaseId }));
const files = {
  pendingDirectoryPresent: true, pendingTexts: [],
  stampText: JSON.stringify({ ...stamp, release: { ...stamp.release, gatedPaths: paths } }),
};

it("accepts tracked #13905 notices before publication only on a verified current deployment", async () => {
  const pending = {
    schema: 1, recordId: "REQ-UNIONGROUND-APP-FEEDBACK-TO-DEVELOPERS-20261210",
    instruments: {}, release: "next", paths: paths.map(({ id, kind }) => ({ id, kind, release: "next" })),
  };
  const stampText = JSON.stringify({ ...stamp, release: { ...stamp.release, gatedPaths: [] } });
  const proof = { stampJson: stampText, liveReleaseIds: [releaseId], verifiedPackReleaseIds: [releaseId] };
  const check = (notices, deployment = proof) => appFeedbackPublished({
    ...files, stampText, pendingTexts: notices.map((entry) => JSON.stringify(entry)),
  }, "", async () => ({ ok: true, json: async () => deployment }));
  expect(await check([pending])).toBe(true);
  expect(await check([])).toBe(false);
  expect(await check([{ ...pending, recordId: "other" }])).toBe(false);
  expect(await check([{ ...pending, paths: pending.paths.slice(1) }])).toBe(false);
  expect(await check([pending, pending])).toBe(false);
  expect(await check([pending], { ...proof, stampJson: "stale" })).toBe(false);
  expect(await check([pending], { ...proof, liveReleaseIds: [] })).toBe(false);
  expect(await check([pending], { ...proof, verifiedPackReleaseIds: [] })).toBe(false);
  expect(await check([pending], { ...proof, liveReleaseIds: releaseId })).toBe(false);
});

it("requires feedback-specific publication and matching live and database proof, including on the demo portal", async () => {
  const proof = { stampJson: files.stampText, liveReleaseIds: [releaseId], verifiedPackReleaseIds: [releaseId] };
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => proof }));
  const check = (overrides = {}) => appFeedbackPublished({ ...files, ...overrides }, "https://demo.invalid", fetcher);
  expect(await check({ stampText: "bad" })).toBe(false);
  for (const path of paths) {
    const gatedPaths = paths.filter((other) => path !== other);
    expect(await check({ stampText: JSON.stringify({ ...stamp, release: { ...stamp.release, gatedPaths } }) })).toBe(false);
    const pending = { schema: 1, recordId: "pending", instruments: {}, paths: [{ ...path, release: "next" }] };
    expect(await check({ pendingTexts: [JSON.stringify(pending)] })).toBe(false);
  }
  expect(fetcher).not.toHaveBeenCalled();
  for (const missing of [{ stampJson: "old" }, { liveReleaseIds: [] }, { verifiedPackReleaseIds: [] }]) {
    fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({ ...proof, ...missing }) });
    expect(await check()).toBe(false);
  }
  expect(await check()).toBe(true);
  expect(fetcher).toHaveBeenCalledWith("https://demo.invalid/api/legal-pack?publication=1", expect.anything());
});
