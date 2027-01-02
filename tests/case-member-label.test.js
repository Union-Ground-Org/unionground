import { describe, expect, it } from "vitest";
import { isCaseMemberSearchCapped, labelCaseMemberCandidates, normalizeCaseMemberLabel } from "../src/lib/caseMemberLabel.js";

describe("member candidate labels", () => {
  it.each([
    ["  Ｊｏｓé   Example  ", "josé example"],
    ["Jose\u200B\u0301 Example", "josé example"],
    ["Jos\uFE0Fé Example", "josé example"],
    ["Jos\u{E0100}é Ex\u2060ample", "josé example"],
  ])("normalizes compatibility forms, spaces and invisible marks: %s", (label, expected) => {
    expect(normalizeCaseMemberLabel(label)).toBe(expected);
  });

  it("blocks visually identical rows without blocking the same name in another campaign", () => {
    const rows = [
      { userId: "first", fullName: "José Example", chapterName: "North" },
      { userId: "second", fullName: "Jose\u200B\u0301  Example", chapterName: "n\uFE0Forth" },
      { userId: "third", fullName: "José Example", chapterName: "West" },
    ];
    expect(labelCaseMemberCandidates(rows).map((row) => row.ambiguous)).toEqual([true, true, false]);
  });

  it("only uses visually distinct, human-readable details to separate same-name rows", () => {
    const first = { userId: "first", fullName: "José Example", unitName: "Unit A" };
    const second = { userId: "second", fullName: "José Example", unitName: "Unit\u200B A", memberCode: "50768b2f-15c1-4662-b7e9-f90c5bddada4" };
    const rows = labelCaseMemberCandidates([first, second], () => "Unit");
    expect(rows.map((row) => [row.label, row.ambiguous])).toEqual([["José Example", true], ["José Example", true]]);
    expect(labelCaseMemberCandidates([first, { ...second, unitName: "Unit B" }], () => "Unit")
      .map((row) => [row.label, row.ambiguous])).toEqual([["José Example · Unit: Unit A", false], ["José Example · Unit: Unit B", false]]);
  });

  it("treats 20 or more rows as an incomplete search", () => {
    expect([19, 20, 21].map((count) => isCaseMemberSearchCapped(Array(count)))).toEqual([false, true, true]);
  });
});
