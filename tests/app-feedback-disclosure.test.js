// @vitest-environment node
// App feedback opens only on a release that gates its four paths. This edition
// has published no release and no retention text yet; what the nightly job does
// with feedback is read from the job itself.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { feedbackPackMatches } from "../src/features/appFeedback/appFeedbackPublication.js";
import stamp from "./fixtures/fictional-release-stamp.json";

const PATHS = [["app-feedback", "collection"], ["app-feedback-review", "use"], ["app-feedback-reply", "sharing"], ["app-feedback-retention", "retention"]]
  .map(([id, kind]) => ({ id, kind, releaseId: stamp.release.migrationId }));

describe("App feedback and the release that opens it", () => {
  it("opens on its four paths, and on nothing less", () => {
    const releases = [stamp.release.migrationId];
    const stampJson = JSON.stringify({ release: { ...stamp.release, gatedPaths: PATHS } });
    const deployment = { stampJson, liveReleaseIds: releases, verifiedPackReleaseIds: releases };
    const context = (gatedPaths) => ({ pending: [], pendingUnreadable: false, releaseId: stamp.release.migrationId, stampJson, gatedPaths });
    expect(feedbackPackMatches(context(PATHS), deployment)).toBe(true);
    for (const { id } of PATHS) expect(feedbackPackMatches(context(PATHS.filter((path) => path.id !== id)), deployment), id).toBe(false);
  });

  it("stays closed while this edition has no release", () => {
    const current = JSON.parse(readFileSync("content/legal/release-stamp.json", "utf8"));
    expect(current.release).toBeNull();
    expect(feedbackPackMatches({ pending: [], pendingUnreadable: false, releaseId: null, stampJson: JSON.stringify(current), gatedPaths: [] },
      { stampJson: JSON.stringify(current), liveReleaseIds: [], verifiedPackReleaseIds: [] })).toBe(false);
  });

  it("deletes signed-in feedback after 12 months, demo feedback after 90 days and a visit code after 2 days", () => {
    const jobs = readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql")).sort()
      .map((name) => readFileSync(`supabase/migrations/${name}`, "utf8"))
      .flatMap((sql) => sql.split(/\bcreate (?:or replace )?function /iu).slice(1))
      .filter((body) => body.startsWith("private.purge_expired_app_feedback("));
    expect(jobs.length, "the job that deletes App feedback exists").toBeGreaterThan(0);
    const body = jobs.at(-1).split(/\$[a-z_]*\$/u)[1].replace(/\s+/gu, " ");
    const now = "pg_catalog.now() - interval";
    expect(body, "demo feedback").toContain(`expired.demo and expired.created_at < ${now} '90 days'`);
    expect(body, "signed-in feedback").toContain(`not expired.demo and expired.created_at < ${now} '12 months'`);
    expect(body.split(";").find((statement) => statement.includes("private.app_feedback_demo_sends")), "demo visit code").toContain(`${now} '2 days'`);
  });
});
