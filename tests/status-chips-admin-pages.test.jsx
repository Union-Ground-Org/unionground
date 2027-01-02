// UX-UG-AUDIT-WEB-STATUSES-LOOK-ALIKE-20261207 (record 12826): the
// admin pages: each status is a toned chip (standards 2.8).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("status chips: admin pages", () => {
  it("tones admin operations: job health figures, retention runs and import batches (U01-98, U01-82, U01-135)", () => {
    expect(readFileSync("src/features/operations/JobHealthPanel.jsx", "utf8")).toContain('const JOB_HEALTH_TONES = new Map([["healthy", "ok"], ["running", "info"], ["stale", "due"], ["never_run", "due"], ["failing", "danger"]]);');
    for (const tone of ["ok", "due", "info", "danger"]) expect(readFileSync("src/views/fern-operations-tools.css", "utf8")).toContain(`.fern-operations-figures > [data-tone="${tone}"] {`);
    expect(readFileSync("src/features/retention/RetentionEnginePanel.jsx", "utf8")).toMatch(/<Chip tone=\{RETENTION_RUN_TONES\.get\(run\.status\) \?\? "neutral"\}/u);
    expect(readFileSync("src/features/memberOperations/MemberOperations.jsx", "utf8")).toMatch(/<Chip tone=\{BATCH_TONES\.get\(batch\.state\) \?\? "neutral"\} className="member-operations-status"/u);
  });
});
