// ledger 1314:
// a short side column beside a long list stays in view on a wide page,
// and one taller than the window moves above the list at full width.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gridTrackCount } from "../src/lib/gridTracks.js";
import { applyStickySideFit, stickySideFit, STICKY_SIDE_GAP } from "../src/lib/stickySideLayout.js";

afterEach(() => { document.body.innerHTML = ""; });

describe("how many columns a grid resolved to", () => {
  it.each([
    ["650px 360px", 2],
    ["minmax(0px, 1fr) 320px", 2],
    ["minmax(0px, 1fr) minmax(280px, 360px)", 2],
    ["300px 300px 300px", 3],
    ["1040px", 1],
    ["none", 1],
    ["", 1],
  ])("%j is %i", (template, count) => expect(gridTrackCount(template)).toBe(count));
});

describe("which state a side column takes", () => {
  it("does nothing on one column", () => {
    expect(stickySideFit({ tracks: 1, sideHeight: 200, viewportHeight: 900 })).toBe("single");
  });
  it("sticks when it fits the window with room above and below", () => {
    expect(stickySideFit({ tracks: 2, sideHeight: 900 - 2 * STICKY_SIDE_GAP, viewportHeight: 900 })).toBe("stick");
  });
  it("moves above the list when it is taller than that", () => {
    expect(stickySideFit({ tracks: 2, sideHeight: 900 - 2 * STICKY_SIDE_GAP + 1, viewportHeight: 900 })).toBe("stack");
  });
});

function layoutWith({ template, sideHeight, sideClass = "side" }) {
  const layout = document.createElement("div");
  layout.setAttribute("data-sticky-side-layout", "");
  const list = document.createElement("div");
  const side = document.createElement("aside");
  side.className = sideClass;
  layout.append(list, side);
  document.body.append(layout);
  const states = [];
  side.getBoundingClientRect = () => {
    states.push(layout.getAttribute("data-side-fit"));
    return { height: sideHeight };
  };
  const win = { innerHeight: 800, getComputedStyle: () => ({ gridTemplateColumns: template }) };
  return { layout, side, states, win };
}

describe("measuring a layout", () => {
  it("marks the matched column, measures it side by side and writes the state", () => {
    const { layout, side, states, win } = layoutWith({ template: "700px 320px", sideHeight: 500 });
    expect(applyStickySideFit(layout, ".side", win)).toBe("stick");
    expect(side.hasAttribute("data-sticky-side")).toBe(true);
    expect(side.classList.contains("sticky-side-column")).toBe(true);
    expect(layout.getAttribute("data-side-fit")).toBe("stick");
    // Measured in its plain side-by-side state, never in a stacked one.
    expect(states).toEqual(["measure"]);
  });

  it("stacks a side column taller than the window, side first in one column, and stays stacked", () => {
    const { layout, side, win } = layoutWith({ template: "700px 320px", sideHeight: 1200 });
    expect(applyStickySideFit(layout, ".side", win)).toBe("stack");
    expect(layout.style.getPropertyValue("grid-template-columns")).toMatch(/^minmax\(0(px)?, 1fr\)$/);
    expect(side.style.getPropertyValue("order")).toBe("-1");
    expect(applyStickySideFit(layout, ".side", win)).toBeNull();
    expect(layout.getAttribute("data-side-fit")).toBe("stack");
  });

  it("drops the stacked one column when the side fits again", () => {
    const fits = layoutWith({ template: "700px 320px", sideHeight: 1200 });
    applyStickySideFit(fits.layout, ".side", fits.win);
    fits.side.getBoundingClientRect = () => ({ height: 400 });
    expect(applyStickySideFit(fits.layout, ".side", fits.win)).toBe("stick");
    expect(fits.layout.style.getPropertyValue("grid-template-columns")).toBe("");
    expect(fits.side.style.getPropertyValue("order")).toBe("");
  });

  it("leaves a one-column layout alone", () => {
    const { layout, win } = layoutWith({ template: "390px", sideHeight: 200 });
    applyStickySideFit(layout, ".side", win);
    expect(layout.getAttribute("data-side-fit")).toBe("single");
  });

  it("clears the state when the side column is gone", () => {
    const { layout, side, win } = layoutWith({ template: "700px 320px", sideHeight: 300 });
    applyStickySideFit(layout, ".side", win);
    side.remove();
    applyStickySideFit(layout, ".side", win);
    expect(layout.hasAttribute("data-side-fit")).toBe(false);
  });
});

describe("the CSS for the three states", () => {
  const css = readFileSync(resolve("src/fern-theme.css"), "utf8");
  it("makes only a fitting side column sticky, as tall as its content", () => {
    expect(css).toMatch(/\[data-sticky-side-layout\] > \.sticky-side-column \{ align-self: start; \}/);
    expect(css).toMatch(/\[data-sticky-side-layout\]\[data-side-fit="stick"\] > \.sticky-side-column \{\s*position: sticky;\s*top: var\(--sg-space-s16\);/);
  });
  it("has no rule that reaches every child of a layout", () => {
    expect(css).not.toMatch(/\[data-sticky-side-layout\][^{]*> \*/);
  });
});
