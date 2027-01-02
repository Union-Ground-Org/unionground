// @vitest-environment node
// The operator's texts for Report a problem (#12625). What they do on a
// database is proven in client-problem-reports-db.test.js.
import { describe, expect, it, vi } from "vitest";
import { closeSql, main, openSql, readSql, stateSql } from "../scripts/problem-reports-operator.mjs";
import { demoSurveyReleaseFiles } from "./helpers/demo-survey-release.js";
import { PROBLEM_REPORT_PATHS } from "../src/lib/problemReports.js";

// This edition publishes no legal release yet, so the suite uses a fictional one.
const stamp = JSON.parse(demoSurveyReleaseFiles().stampText);
const paths = PROBLEM_REPORT_PATHS.map(([id, kind]) => ({ id, kind, releaseId: "20261221033500" }));
const published = { ...stamp, release: { ...stamp.release, gatedPaths: paths, contentSha256: "a".repeat(64) } };

describe("problem reports operator", () => {
  it("opens the form only for a release that carries the whole text about it", () => {
    const sql = openSql({ stamp: published, pending: [] });
    expect(sql).toContain(`problem_report_release = '${"a".repeat(64)}'`);
    expect(sql).toContain(`problem_report_versions = '${JSON.stringify(stamp.release.versions)}'::jsonb`);
    // Error uploads from people's devices keep their own switch.
    expect(sql).not.toMatch(/set enabled|, enabled =/u);
    const refusal = "is not in this checkout's legal release";
    expect(() => openSql({ stamp: { ...published, release: { ...published.release, gatedPaths: paths.slice(1) } }, pending: [] })).toThrow(refusal);
    expect(() => openSql({ stamp: published, pending: [{ paths: [{ id: paths[0].id }] }] })).toThrow(refusal);
    expect(() => openSql({ stamp: { ...published, release: null }, pending: [] })).toThrow("no published legal release");
    expect(() => openSql({ stamp: { ...published, release: { ...published.release, versions: { "terms-of-use": "1'; drop" } } }, pending: [] })).toThrow("no published legal release");
  });

  it("keeps an extra name in the release text inside its literal", () => {
    const versions = { ...stamp.release.versions, "x'; drop table y; --": "1", $open$: "2" };
    const sql = openSql({ stamp: { ...published, release: { ...published.release, versions } }, pending: [] });
    const literals = [...sql.matchAll(/'(\{(?:[^']|'')*)'::jsonb/gu)].map(([, text]) => text.replaceAll("''", "'"));
    expect(literals).toHaveLength(2);
    for (const text of literals) expect(JSON.parse(text)).toEqual(versions);
    // The do block still ends where it should.
    expect(sql.split("$open$")).toHaveLength(3);
  });

  it("reads one report by the number a person quotes, and never names the person", () => {
    const sql = readSql(" k7q-2mx ");
    expect(sql).toContain("where r.report_number = 'K7Q-2MX'");
    expect(sql).not.toMatch(/user_id|session_id|email/u);
    for (const bad of ["", "K7Q2MX", "K0Q-2MX", "K7Q-2MX' or true", undefined]) expect(() => readSql(bad)).toThrow("a report number is");
  });

  it("prints a text for each command and nothing else", () => {
    const out = vi.fn();
    main(["state"], { out });
    main(["close"], { out });
    main(["read", "K7Q-2MX"], { out });
    main(["open"], { out, release: () => ({ stamp: published, pending: [] }) });
    expect(out.mock.calls.map(([text]) => text)).toEqual([stateSql(), closeSql(), readSql("K7Q-2MX"), openSql({ stamp: published, pending: [] })]);
    for (const bad of [[], ["read"], ["open", "now"], ["state", "x"], ["read", "K7Q-2MX", "more"], ["delete"]]) expect(() => main(bad, { out })).toThrow("usage:");
  });
});
