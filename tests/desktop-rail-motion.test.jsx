import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopRail } from "../src/components/DesktopRail.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// BUG-UNIONGROUND-AUDIT-WEB-RAIL-CURRENT-ROW-20261207 (#12769), the card, pay
// and admin audit areas of the audit: folding showed a
// folded rail beside an empty band (U01-R2-24, U09-R2-16), two rows looked
// marked while the mark moved (U04-141), and the list jumped to the open row
// in one frame (U10-157).
const css = readFileSync("src/styles.css", "utf8");
let rowBox;
const listBox = { top: 120, bottom: 600 };
const realRect = Element.prototype.getBoundingClientRect;

beforeEach(() => {
  rowBox = { top: 700, bottom: 744 };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  Element.prototype.getBoundingClientRect = function rect() {
    if (this.classList?.contains("desktop-rail__items")) return { ...listBox, left: 0, right: 240, width: 240, height: listBox.bottom - listBox.top };
    if (this.getAttribute?.("aria-current") === "page") {
      const scrolled = this.closest(".desktop-rail__items")?.scrollTop ?? 0;
      return { top: rowBox.top - scrolled, bottom: rowBox.bottom - scrolled, left: 0, right: 240, width: 240, height: rowBox.bottom - rowBox.top };
    }
    return realRect.call(this);
  };
});

afterEach(() => {
  Element.prototype.getBoundingClientRect = realRect;
  delete Element.prototype.scrollBy;
  delete globalThis.ResizeObserver;
  delete window.matchMedia;
});

function rail(active) {
  return (
    <LanguageProvider lang="en">
      <div className="sg-app sg-app--desktop">
        <DesktopRail active={active} activeHat="member" demo={false} memberId="motion-member" onAsk={() => {}} onNavigate={() => {}} renderMode="desktop" />
      </div>
    </LanguageProvider>
  );
}

describe("bringing the open row into view", () => {
  it("is instant as the page loads and smooth after a page change", () => {
    const scrollBy = vi.fn();
    Element.prototype.scrollBy = scrollBy;
    const { container, rerender } = render(rail("settings"));
    const list = container.querySelector(".desktop-rail__items:not(.desktop-rail__items--foot)");
    expect(list.scrollTop).toBe(180); // 744 less the clear bottom 572 (600 less the 28px fade, #12793), plus 8
    expect(scrollBy).not.toHaveBeenCalled();

    rowBox = { top: 1300, bottom: 1344 };
    rerender(rail("voting"));
    expect(scrollBy).toHaveBeenCalledWith({ top: expect.any(Number), behavior: "smooth" });
    expect(scrollBy.mock.calls[0][0].top).toBeGreaterThan(0);
  });

  it("stays instant with Reduce Motion", () => {
    const scrollBy = vi.fn();
    Element.prototype.scrollBy = scrollBy;
    window.matchMedia = (query) => ({ matches: query.includes("reduce"), addEventListener() {}, removeEventListener() {} });
    const { container, rerender } = render(rail("settings"));
    const list = container.querySelector(".desktop-rail__items:not(.desktop-rail__items--foot)");
    rowBox = { top: 1300, bottom: 1344 };
    rerender(rail("voting"));
    expect(scrollBy).not.toHaveBeenCalled();
    expect(list.scrollTop).toBeGreaterThan(176);
  });
});

describe("the stylesheet", () => {
  it("keeps the folded contents at their final width while the rail's width closes over them", () => {
    expect(css).toMatch(/\.desktop-rail\[data-render-mode="desktop"\]\[data-collapsed="true"\] \{ --rail-fold-inner: calc\(var\(--desktop-rail-current-width, 72px\) - 20px\); \}/);
    expect(css).toMatch(/> :is\(\.desktop-rail__brand, \.desktop-rail__chapters, \.desktop-rail__items, \.desktop-rail__user\) \{ align-self: flex-start; width: var\(--rail-fold-inner\); max-width: var\(--rail-fold-inner\); \}/);
  });

  it("fades only the row under the pointer, so the current-row mark moves in one step", () => {
    expect(css).toMatch(/\.desktop-rail\[data-workspace-theme\] \.desktop-rail__items :is\(a, button\):not\(:hover\) \{ transition-duration: 0s; \}/);
  });
});
