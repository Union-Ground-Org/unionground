// UX-UG-AUDIT-WEB-MOTION-TRANSITIONS-HOVER-20261207 (#12831), guide
// area, findings U05-R2-56 (Fern) and U05-R2-59 (Union green): the guide's
// "On this page" links glide to their section (at once under Reduce Motion)
// and mark the section in view, with a look hover never draws.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { SiteGuideView } from "../src/views/SiteGuideView.jsx";

const en = (key, vars) => translate("en", key, vars);

function setReducedMotion(reduce) {
  vi.stubGlobal("matchMedia", (query) => ({
    matches: reduce && query.includes("prefers-reduced-motion: reduce"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
}

function renderGuide() {
  return render(<LanguageProvider lang="en"><SiteGuideView roles={[]} /></LanguageProvider>);
}

function tocLinks() {
  const nav = screen.getByRole("navigation", { name: en("siteGuide.onThisPage") });
  return [...nav.querySelectorAll("button.site-guide__toc-link")];
}

beforeEach(() => {
  // Runs the frame at once; 0 means no frame is left pending.
  vi.stubGlobal("requestAnimationFrame", (callback) => { callback(); return 0; });
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete Element.prototype.scrollIntoView;
  const scroller = document.scrollingElement ?? document.documentElement;
  for (const name of ["scrollHeight", "clientHeight", "scrollTop"]) delete scroller[name];
});

describe("site guide: On this page", () => {
  it("glides to the clicked section, marks it current and focuses its heading without a second jump", () => {
    setReducedMotion(false);
    renderGuide();
    const links = tocLinks();
    expect(links.length).toBeGreaterThan(1);
    expect(links.every((link) => !link.hasAttribute("aria-current"))).toBe(true);
    const target = links.at(-1);
    fireEvent.click(target);
    expect(target).toHaveAttribute("aria-current", "location");
    expect(links.filter((link) => link.hasAttribute("aria-current"))).toHaveLength(1);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    const heading = document.activeElement;
    expect(heading.tagName).toBe("H2");
    expect(heading.closest("article").id).toBe(`site-guide-${["me", "union", "account"].at(-1)}`);
  });

  it("jumps at once under Reduce Motion", () => {
    setReducedMotion(true);
    renderGuide();
    fireEvent.click(tocLinks()[1]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "start" });
  });

  it("follows the section being read while the person scrolls, and the last one at the page end", () => {
    setReducedMotion(false);
    renderGuide();
    const tops = { me: -500, union: -500, account: 600 };
    for (const key of Object.keys(tops)) {
      document.getElementById(`site-guide-${key}`).getBoundingClientRect = () => ({ top: tops[key] });
    }
    const scroller = document.scrollingElement ?? document.documentElement;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 3000 },
      clientHeight: { configurable: true, value: 800 },
      scrollTop: { configurable: true, writable: true, value: 900 },
    });
    // Two sections side by side have passed the line: the first of them.
    act(() => { document.dispatchEvent(new Event("scroll")); });
    expect(tocLinks()[0]).toHaveAttribute("aria-current", "location");
    tops.account = 100;
    act(() => { document.dispatchEvent(new Event("scroll")); });
    expect(tocLinks()[2]).toHaveAttribute("aria-current", "location");
    expect(tocLinks()[0]).not.toHaveAttribute("aria-current");
    // At the end of the page the last section is current even below the line.
    tops.account = 400;
    scroller.scrollTop = 2200;
    act(() => { document.dispatchEvent(new Event("scroll")); });
    expect(tocLinks()[2]).toHaveAttribute("aria-current", "location");
  });

  it("keeps a clicked link marked while its own scroll runs", () => {
    setReducedMotion(false);
    renderGuide();
    for (const key of ["me", "union", "account"]) {
      document.getElementById(`site-guide-${key}`).getBoundingClientRect = () => ({ top: key === "me" ? -100 : 900 });
    }
    fireEvent.click(tocLinks()[1]);
    act(() => { document.dispatchEvent(new Event("scroll")); });
    expect(tocLinks()[1]).toHaveAttribute("aria-current", "location");
    act(() => { document.dispatchEvent(new Event("scrollend")); });
    expect(tocLinks()[1]).toHaveAttribute("aria-current", "location");
    act(() => { document.dispatchEvent(new Event("scroll")); });
    expect(tocLinks()[0]).toHaveAttribute("aria-current", "location");
  });

  it("draws the current section apart from hover, and eases between them", () => {
    const css = readFileSync("src/views/siteGuide.css", "utf8");
    const current = css.match(/\.site-guide__toc-link\[aria-current\]\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(current).toMatch(/box-shadow:\s*inset 4px 0 0 var\(--sg-light-brand\)/);
    const hover = css.match(/\.site-guide__toc-link\):hover\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(hover).not.toMatch(/box-shadow/);
    expect(css).toMatch(/\.site-guide__toc-link \{ transition: background-color var\(--sg-motion-duration-quick\)/);
  });
});
