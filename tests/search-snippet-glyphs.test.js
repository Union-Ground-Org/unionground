// Ledger 1271 (audit U10-R2-33): search snippets showed the literal checkbox
// glyphs of checklist text ("Checklist: ☐ Bring a case … ☐ Lunch provided"),
// reproduced on SAMPLE with the "Steward training" event. A snippet is a
// preview, so those glyphs are dropped from it; the item's own page is
// unchanged.
import { describe, expect, it } from "vitest";
import { buildSearchIndex, plainSnippet, serverCaseEntries, snippetSegments } from "../src/lib/searchIndex.js";

const CHECKLIST = "Health & safety and the duty to refuse. Checklist: ☐ Bring a case you're working on (names off) ☐ Lunch provided ☑ Child care ☒ Parking";

describe("search snippets drop checkbox glyphs", () => {
  it("in a local entry's snippet, keeping the words and the search terms", () => {
    const index = buildSearchIndex({ events: [{ id: "e1", title: "Steward training", dateLabel: "Oct 3", summary: CHECKLIST, location: "Hall" }] });
    const event = index.find((item) => item.id === "event:e1");
    expect(event.snippet).not.toMatch(/[☐☑☒]/u);
    expect(event.snippet).toContain("Checklist: Bring a case you're working on (names off) Lunch provided Child care Parking");
    expect(event.haystack).toContain("lunch provided");
  });

  it("in a server snippet's segments, with the highlight kept", () => {
    const segments = snippetSegments("Checklist: ☐ [[Bring]] a case ☐ Lunch");
    expect(segments).toEqual([
      { text: "Checklist: ", highlight: false },
      { text: "Bring", highlight: true },
      { text: " a case Lunch", highlight: false },
    ]);
    expect(plainSnippet("☐ ☑ Done")).toBe("Done");
  });

  it("in a case result built from the server's real row shape", () => {
    // public.search_member_cases rows: case_id, reference, title, case_type,
    // step, headline (with [[ ]] around each match) and rank.
    const [row] = serverCaseEntries([{
      case_id: "c1", reference: "GRV-1", title: "Overtime", case_type: "Grievance", step: "Step 1",
      headline: "Notes: ☐ [[call]] HR ☑ send the 😀 form", rank: 0.5,
    }]);
    expect(row.snippet).toBe("Notes: call HR send the 😀 form");
    expect(row.snippetSegments).toEqual([
      { text: "Notes: ", highlight: false },
      { text: "call", highlight: true },
      { text: " HR send the 😀 form", highlight: false },
    ]);
  });
});

describe("a search preview is cut at whole characters", () => {
  const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
  it("never ends on half of an emoji", () => {
    // 160 characters after the glyph is dropped, the last one an emoji.
    const summary = `☐ ${"a".repeat(159)}😀 and more`;
    const index = buildSearchIndex({ events: [{ id: "e2", title: "Long", dateLabel: "Oct 3", summary, location: "Hall" }] });
    const { snippet } = index.find((item) => item.id === "event:e2");
    expect(LONE_SURROGATE.test(snippet)).toBe(false);
    expect([...snippet]).toHaveLength(160);
    expect(snippet.endsWith("😀")).toBe(true);
  });
});
