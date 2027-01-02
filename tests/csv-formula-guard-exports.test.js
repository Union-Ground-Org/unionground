// Record #15284 (named in #15279, record #15201): the workload, institutional
// records, hours and nominations CSV downloads share the formula guard in
// src/lib/csvEscape.js, so a formula after leading spaces is written as text.
// Each keeps its own tab and line-break guard, quoting, separators and line
// endings. Every cell here is a harmless fixture string.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { configuredWorkloadCsv } from "../src/lib/workloadConfiguration.js";
import { serializeOrganizationExport } from "../src/lib/institutionalRecordsApi.js";
import { nominationsCsv } from "../src/features/elections/nominationsApi.js";

const source = (file) => readFileSync(resolve(process.cwd(), file), "utf8");

describe("the four remaining CSV downloads", () => {
  it.each([
    "src/lib/workloadConfiguration.js",
    "src/lib/organizationExportFile.js",
    "src/features/elections/nominationsApi.js",
  ])("%s uses the shared formula guard", (path) => {
    const text = source(path);
    expect(text).toMatch(/import \{ guardCsvFormula \} from "(\.\.\/|\.\/)+(lib\/)?csvEscape\.js";/);
    expect(text).not.toMatch(/\/\^\[=\+/);
  });

  it("writes the workload download with its byte order mark, quoted cells and CRLF", () => {
    const entry = (value) => ({
      createdAt: "2026-11-03T12:00:00Z", receipt: "r", status: "draft", values: { area: value },
      configurationSnapshot: { version: 1, definition: { fields: [{ key: "area", label: "Area", type: "text", unit: "" }] } },
    });
    const csv = configuredWorkloadCsv([entry("  =HYPERLINK(1)"), entry("\tx"), entry("Plain, \"quoted\"")]);
    expect(csv.startsWith("﻿\"created_at\",")).toBe(true);
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe('"2026-11-03T12:00:00Z","r","1","draft","area","Area","text","","\'  =HYPERLINK(1)","",""');
    expect(lines[2]).toContain(',"\'\tx",');
    expect(lines[3]).toContain(',"Plain, ""quoted""",');
  });

  it("writes the institutional records download with LF rows and every cell quoted", () => {
    const csv = serializeOrganizationExport({
      format: "csv", timeZone: "UTC",
      rows: [{ domain: "cases", occurredAt: null, values: { note: "  =HYPERLINK(1)", plain: "Plain, text", tab: "\tx" } }],
    });
    expect(csv).toBe('"domain","occurredAt","note","plain","tab"\n"cases","","\'  =HYPERLINK(1)","Plain, text","\'\tx"');
  });

  it("writes the nominations download with quoted cells and CRLF", () => {
    const csv = nominationsCsv({
      timeZone: "UTC",
      nominations: [{ nomineeName: "  =HYPERLINK(1)", statement: "Ordinary statement", nominatedBy: "\tx", nominatedAt: null, secondedBy: "Sam Synthetic", secondedAt: null }],
    }, ["Nominee", "Statement", "By", "At", "Seconded", "Seconded at"]);
    expect(csv).toBe('"Nominee","Statement","By","At","Seconded","Seconded at"\r\n"\'  =HYPERLINK(1)","Ordinary statement","\'\tx","","Sam Synthetic",""\r\n');
  });
});
