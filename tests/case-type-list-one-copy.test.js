// REQ-UNIONGROUND-CASE-TYPES-ARE-ONE-FIXED-LIST-OF-SIX-20261122 (#9496): case
// types are each organization's own list, so the website and the phone keep
// one copy of the six starter keys (src/lib/caseTypes.js) and read the rest
// from the organization's catalog. Before this slice the six were written out
// in caseRowLine.js, pulseCharts.js and the phone's saved Pulse charts.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BASE_STARTER_CASE_TYPES } from "../src/lib/caseTypes.js";

const ROOT = resolve(import.meta.dirname, "..");
const SCANNED = ["src", "apps/mobile/src", "api"];
const SHARED = "src/lib/caseTypes.js";
const SOURCE = /\.(?:jsx?|tsx?|mjs)$/;
const SKIPPED = /(?:^|\/)(?:node_modules|__tests__)(?:\/|$)|\.test\.[jt]sx?$/;

function sourceFiles(dir) {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (SKIPPED.test(path)) return [];
    if (entry.isDirectory()) return sourceFiles(path);
    return SOURCE.test(entry.name) ? [path] : [];
  });
}

// An array literal that writes out the six base starter keys as strings
// (catches both the six-key list and the eight-key starter list).
function listCopies(text) {
  return (text.match(/\[[^[\]]{0,600}\]/g) ?? []).filter((literal) => BASE_STARTER_CASE_TYPES
    .every((key) => new RegExp(`(["'\`])${key}\\1`).test(literal)));
}

describe("the starter case types have one copy", () => {
  it("recognises a written-out list in either quote style, and nothing shorter", () => {
    expect(listCopies(`const a = ["Discipline", "Scheduling", "Telework", "Safety", "Pay", "Other"];`)).toHaveLength(1);
    expect(listCopies(`const a = ["Discipline", "Scheduling", "Telework", "Safety", "Pay", "Other", "Account shut off", "Legal threat"];`)).toHaveLength(1);
    expect(listCopies(`values={['all', 'Discipline', 'Scheduling', 'Telework', 'Safety', 'Pay', 'Other']}`)).toHaveLength(1);
    expect(listCopies(`["Discipline", "Scheduling", "Safety", "Pay", "Other"]`)).toHaveLength(0);
    expect(listCopies(`{ Discipline: t('Discipline'), Pay: t('Pay') }`)).toHaveLength(0);
  });

  it("keeps the list only in src/lib/caseTypes.js across the website, the phone and the API", () => {
    const files = SCANNED.flatMap(sourceFiles);
    expect(files.length).toBeGreaterThan(500);
    expect(files).toContain(SHARED);
    const copies = files.filter((file) => file !== SHARED && listCopies(readFileSync(join(ROOT, file), "utf8")).length > 0);
    expect(copies.map((file) => relative(ROOT, join(ROOT, file)))).toEqual([]);
    expect(listCopies(readFileSync(join(ROOT, SHARED), "utf8"))).toHaveLength(1);
  });
});
