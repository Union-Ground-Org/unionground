// ledger 1314:
// cards in a row share one height with their buttons on the bottom
// edge, and a lone last card fills its row (option A as
// written; a last row of two or more cards is left as it is).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gridTrackCount } from "../src/lib/gridTracks.js";
import { applyLastCardSpan, lastCardSpan } from "../src/lib/loneLastCard.js";

afterEach(() => { document.body.innerHTML = ""; });

describe("how many columns a grid resolved to", () => {
  it.each([["320px 320px 320px", 3], ["minmax(0px, 1fr) 360px", 2], ["390px", 1], ["none", 1]])(
    "%j is %i", (template, count) => expect(gridTrackCount(template)).toBe(count));
});

describe("how far the last card reaches", () => {
  it.each([
    // [cards, columns, span]
    [25, 3, 3], // U02-196: the 25th clause alone fills its row
    [16, 3, 3], // U01-158: one record left over
    [7, 2, 2], // a two-column ballot grid: the seventh is alone
    [5, 3, 1], // U07-78: two cards on the last row stay as they are
    [8, 5, 1], // U04-107: three tiles on the last row stay as they are
    [6, 3, 1], // full rows: nothing changes
    [1, 3, 1], // one card is not a short row to fill
    [4, 1, 1], // one column: nothing changes
  ])("%i cards in %i columns: %i", (count, tracks, span) => expect(lastCardSpan(count, tracks)).toBe(span));
});

function grid(count, template) {
  const node = document.createElement("div");
  for (let index = 0; index < count; index += 1) node.append(document.createElement("article"));
  document.body.append(node);
  return { node, win: { getComputedStyle: () => ({ gridTemplateColumns: template }) } };
}

describe("marking a grid", () => {
  it("writes the span when the last row is short", () => {
    const { node, win } = grid(4, "300px 300px 300px");
    expect(applyLastCardSpan(node, win)).toBe(3);
    expect(node.getAttribute("data-last-span")).toBe("3");
    expect(node.style.getPropertyValue("--last-span")).toBe("3");
  });
  it("clears it when the rows fill, as after a card is added", () => {
    const { node, win } = grid(4, "300px 300px 300px");
    applyLastCardSpan(node, win);
    node.append(document.createElement("article"), document.createElement("article"));
    expect(applyLastCardSpan(node, win)).toBe(1);
    expect(node.hasAttribute("data-last-span")).toBe(false);
    expect(node.style.getPropertyValue("--last-span")).toBe("");
  });
});

describe("a grid that narrows", () => {
  // A span wider than the grid makes the browser add columns, so a turned
  // tablet counted the old span as columns and kept cards off the screen.
  it("counts the columns without the span it wrote before", () => {
    const { node } = grid(3, "");
    const win = { getComputedStyle: (element) => ({ gridTemplateColumns: element.hasAttribute("data-last-span") ? "160px 92px" : "262px" }) };
    node.setAttribute("data-last-span", "2");
    node.style.setProperty("--last-span", "2");
    expect(applyLastCardSpan(node, win)).toBe(1);
    expect(node.hasAttribute("data-last-span")).toBe(false);
  });
});

describe("the CSS", () => {
  const read = (path) => readFileSync(resolve(path), "utf8");
  it("spans the last card by the measured count", () => {
    expect(read("src/components/workspacePages.css")).toContain(".sg-app [data-last-span] > :last-child { grid-column: span var(--last-span); }");
  });
  it("puts a question's status, votes and replies on the bottom edge", () => {
    expect(read("src/views/fern-help-workspaces.css")).toMatch(/\.qa-result__open > small \{ margin-top: auto; \}/);
  });
});
