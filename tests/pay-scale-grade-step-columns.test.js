// Seen on SAMPLE (Dec 11, 2026, Advisor, Pay tools > Pay-scale tables, Proxy and Fern): the scale table sits
// in a result card, whose Fern-layout rule sets `table-layout: fixed` and lets cell text break anywhere. With
// #12848's 1% width on Grade and Step, those columns drew about 10px wide: "BW-1" broke one character a line
// and the headers were cut to "G S". These checks fail on that version.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/views/fern-member-economics.css"), "utf8");
const base = readFileSync(resolve(process.cwd(), "src/views/payTools.css"), "utf8");

describe("the pay-scale table's Grade and Step columns keep their words", () => {
  it("still asks Grade and Step for only the room they need", () => {
    expect(base).toMatch(/\.mi1-pay__table-scroll > \.mi1-pay__table th:is\(:nth-child\(1\), :nth-child\(2\)\)\s*\{\s*width:\s*1%;/u);
  });

  it("lays the scale table out by its content, though the result card's tables are fixed", () => {
    expect(css).toMatch(/\.sg-app\[data-fern-layout\] \.mi1-pay__result \.mi1-pay__table\s*\{[^}]*table-layout:\s*fixed/u);
    expect(css).toMatch(/\.sg-app\[data-fern-layout\] \.mi1-pay__result \.mi1-pay__table-scroll > \.mi1-pay__table\s*\{\s*table-layout:\s*auto;\s*\}/u);
  });

  it("keeps Grade and Step whole while the other cells may still wrap", () => {
    expect(css).toMatch(/\.sg-app\[data-fern-layout\] \.mi1-pay__table :is\(th, td\)\s*\{[^}]*overflow-wrap:\s*anywhere/u);
    expect(css).toMatch(/\.sg-app\[data-fern-layout\] \.mi1-pay__table-scroll > \.mi1-pay__table :is\(th, td\):is\(:nth-child\(1\), :nth-child\(2\)\)\s*\{\s*white-space:\s*nowrap;\s*overflow-wrap:\s*normal;\s*\}/u);
  });
});
