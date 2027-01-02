// Follow-up of tooling ledger 1049 (#12376): the one
// CSV cell escape lives in src/lib/csvEscape.js, which imports nothing, so a
// view that only writes CSV cells does not load the case export's strings and
// helpers. src/lib/caseExport.js re-exports the same function for its callers.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { csvEscape, guardCsvFormula } from "../src/lib/csvEscape.js";
import { csvCell as organizationCsvCell } from "../src/features/organizationIntelligence/export.js";
import { csvEscape as fromCaseExport } from "../src/lib/caseExport.js";

const source = (file) => readFileSync(resolve(process.cwd(), file), "utf8");

describe("the shared CSV cell escape", () => {
  it("lives in a module that imports nothing", () => {
    expect(source("src/lib/csvEscape.js")).not.toMatch(/^\s*import\b|\bimport\(|\brequire\(/m);
  });

  it("is the same function the case export re-exports", () => {
    expect(fromCaseExport).toBe(csvEscape);
  });

  it.each([
    "src/features/intakeQueue/intakeApi.js",
    "src/features/pulse/pulseCharts.js",
    "src/views/NumbersView.jsx",
    "src/views/TasksReport.jsx",
    "src/views/WorkloadView.jsx",
  ])("is what %s imports, without loading the case export", (path) => {
    const text = source(path);
    expect(text).toMatch(/import \{ csvEscape \} from "(\.\.\/)+lib\/csvEscape\.js";/);
    expect(text).not.toMatch(/lib\/caseExport\.js/);
  });

  it.each([
    ["plain", "plain"],
    ["Ruiz, Ana", '"Ruiz, Ana"'],
    ['say "hi"', '"say ""hi"""'],
    ["line\nbreak", '"line\nbreak"'],
    ["=cmd|'/c calc'!A1", "'=cmd|'/c calc'!A1"],
    ["  +1", "'  +1"],
    ["-2", "'-2"],
    ["@SUM(A1)", "'@SUM(A1)"],
    [null, ""],
    [undefined, ""],
    [0, "0"],
  ])("escapes %j as %j", (value, cell) => {
    expect(csvEscape(value)).toBe(cell);
  });

  // #15201: the survey, bargaining survey and organization exporters quote
  // cells their own way but share this formula guard, so a formula after
  // leading spaces is text in every download.
  it.each([
    "src/features/engagement/surveyExport.js",
    "src/features/organizationIntelligence/export.js",
  ])("is the formula guard %s uses", (path) => {
    const text = source(path);
    expect(text).toMatch(/import \{ guardCsvFormula \} from "(\.\.\/)+lib\/csvEscape\.js";/);
    expect(text).not.toMatch(/\/\^\[=\+\\-@/);
  });

  it.each([
    ["plain", "plain"],
    ["  =HYPERLINK(1)", "'  =HYPERLINK(1)"],
    ["\t@x", "'\t@x"],
    ["a=b", "a=b"],
    ["", ""],
  ])("guards %j as %j", (text, guarded) => {
    expect(guardCsvFormula(text)).toBe(guarded);
  });

  it.each([
    ["Synthetic steward", "Synthetic steward"],
    ["Ruiz, Ana", '"Ruiz, Ana"'],
    ["  =HYPERLINK(1)", "'  =HYPERLINK(1)"],
    ["\tx", "'\tx"],
    ["line\r\nbreak", '"line\nbreak"'],
  ])("writes the organization cell %j as %j", (value, cell) => {
    expect(organizationCsvCell(value)).toBe(cell);
  });
});
