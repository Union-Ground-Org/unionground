import { readFileSync } from "node:fs";
import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopRail } from "../src/components/DesktopRail.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { STAFF_PLANES } from "../src/lib/staffPlanes.js";

// BUG-UNIONGROUND-AUDIT-WEB-RAIL-CURRENT-ROW-20261207 (#12769), the Steward
// areas of the audit: the list's edge fades laid a dark
// smear over the first row (U03-R2-6) and over the open page's white row
// above the Command palette (U03-77), and the Steward Q&A preview page marked
// no row at all (U04-117).
const STEWARD = STAFF_PLANES.find((plane) => plane.key === "steward");

beforeEach(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
});

afterEach(() => {
  delete globalThis.ResizeObserver;
  window.history.replaceState(null, "", "/");
});

function stewardRail(pathname, active) {
  window.history.replaceState(null, "", pathname);
  return render(
    <LanguageProvider lang="en">
      <DesktopRail active={active} activeHat="steward" memberId="edge-fades" staffPlanes={[STEWARD]} deskEntrances={[STEWARD]} onAsk={vi.fn()} renderMode="desktop" onNavigate={vi.fn()} />
    </LanguageProvider>,
  );
}

function scrollList(list, { top, client = 500, height = 1600 }) {
  Object.defineProperty(list, "clientHeight", { configurable: true, value: client });
  Object.defineProperty(list, "scrollHeight", { configurable: true, value: height });
  list.scrollTop = top;
  fireEvent.scroll(list);
}

describe("the list's edge fades", () => {
  it("are marked only for an edge with rows scrolled past it", () => {
    const { container } = stewardRail("/m/steward", "steward");
    const list = container.querySelector(".desktop-rail__items:not(.desktop-rail__items--foot)");
    scrollList(list, { top: 0 });
    expect([list.dataset.rowsAbove, list.dataset.rowsBelow]).toEqual(["false", "true"]);
    scrollList(list, { top: 400 });
    expect([list.dataset.rowsAbove, list.dataset.rowsBelow]).toEqual(["true", "true"]);
    scrollList(list, { top: 1100 });
    expect([list.dataset.rowsAbove, list.dataset.rowsBelow]).toEqual(["true", "false"]);
  });

  // #12793 (rows cut off at the rail's edges): the list masks its own top and
  // bottom 28px, each only while rows are scrolled past that edge, and keeps a
  // focused or revealed row clear of both fades. The old 10px ::before fade and
  // the palette's shadow are gone from the eager sheet.
  it("paint nothing at rest: each 28px edge fade turns on only with rows past it", () => {
    const edges = readFileSync("src/components/desktopRail.css", "utf8");
    expect(edges).toMatch(/--rail-fade-top: 0px;[\s\S]*--rail-fade-bottom: 0px;/);
    expect(edges).toContain('.desktop-rail__items[data-rows-above="true"]:not(.desktop-rail__items--foot) { --rail-fade-top: 28px; }');
    expect(edges).toContain('.desktop-rail__items[data-rows-below="true"]:not(.desktop-rail__items--foot) { --rail-fade-bottom: 28px; }');
    expect(edges).toMatch(/mask-image: linear-gradient\(to bottom, transparent 0, #000 var\(--rail-fade-top\), #000 calc\(100% - var\(--rail-fade-bottom\)\), transparent 100%\);/);
    expect(edges).toMatch(/scroll-padding-block: 32px;/);
    expect(readFileSync("src/components/DesktopRail.jsx", "utf8")).toContain('import "./desktopRail.css";');
    const css = readFileSync("src/styles.css", "utf8");
    expect(css).not.toMatch(/\.desktop-rail__items:not\(\.desktop-rail__items--foot\)::before/);
    expect(css).not.toMatch(/\.desktop-rail__palette \{ box-shadow/);
  });

  // #12793 (U08-63, U10-207): the NEXT STEP marker takes its own line under the
  // label, starting where the label starts, instead of wrapping into the row's
  // end cell; a count badge keeps the end of the first line.
  // #12793 (U09-R2-19): count badges use the body face's upright tabular
  // numerals, not the mono utility face whose 6 and 4 read as oblique.
  it("sets the rail's count badges in upright tabular numerals", () => {
    expect(readFileSync("src/components/desktopRail.css", "utf8")).toContain(".desktop-rail .rail-count { font-family: var(--sg-font-family-body); font-style: normal; font-variant-numeric: tabular-nums lining-nums; }");
  });

  it("gives the NEXT STEP marker its own line under the label", () => {
    const edges = readFileSync("src/components/desktopRail.css", "utf8");
    expect(edges).toContain('.desktop-rail[data-render-mode="desktop"][data-collapsed="false"] .desktop-rail__items .is-spotlit .onboarding-spotlight-marker { grid-column: 2; grid-row: 2; justify-self: start; margin: 4px 0 0; }');
  });
});

it("the committee member Q&A preview page marks the one Q&A queue row", () => {
  const { container } = stewardRail("/m/steward/qa", "steward");
  const current = [...container.querySelectorAll('nav [aria-current="page"]')].map((row) => row.querySelector(".desktop-rail__label")?.textContent);
  expect(current).toEqual(["Q&A queue"]);
});
