import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PageExplainer } from "../src/features/pageExplainers/PageExplainer.jsx";
import { pageExplainerFor, tabSiblingKeys, tabSiblingPaths } from "../src/features/pageExplainers/lookup.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

// ledger 1360:
// on a page with tabs, the About this page card reserves the height
// of its longest sibling tab sentence at the current width, so a tab switch
// moves nothing. The sentences share one grid cell; only the current one shows
// and is read. The zero-shift measurement at 1440 and 420 px is in the pull
// request; jsdom has no layout, so these tests pin the structure.

describe("the About card holds its tabs' longest sentence", () => {
  it("finds a page's tab set from a routed tab group", () => {
    expect(tabSiblingPaths("/m/pay/compare")).toEqual(["/m/pay", "/m/pay/calculator", "/m/pay/tables", "/m/pay/compare"]);
    expect(tabSiblingPaths("/m/voting")).toEqual(["/m/voting", "/m/voting/ballots", "/m/voting/past"]);
    expect(tabSiblingPaths("/m/integrations/sms")).toContain("/m/integrations/providers");
    // A deeper address under a tab keeps that tab's set; an address that is
    // no tab of a group's base reserves nothing.
    expect(tabSiblingPaths("/m/pay/tables/2027")).toContain("/m/pay/compare");
    expect(tabSiblingPaths("/m/pay/unknown")).toEqual([]);
    // Pages that are not tabs of one page reserve nothing.
    expect(tabSiblingPaths("/m/admin/configuration")).toEqual([]);
    expect(tabSiblingPaths("/m/steward/requests")).toEqual([]);
    expect(tabSiblingPaths("/m/settings/security")).toEqual([]);
  });

  it("reserves only the sibling tabs the hat can reach", () => {
    const entry = pageExplainerFor("/m/pay/compare", "member");
    const member = tabSiblingKeys(entry, "/m/pay/compare", "member");
    expect(member).toEqual(expect.arrayContaining(["payCalculator", "payTables"]));
    // This edition's pay pages have no contract or bargaining tab to reserve for.
    for (const key of member) expect(key).not.toMatch(/Contract|Bargaining/);
  });

  it.each(["en", "es"])("shows and reads only the current tab's sentence (%s)", (lang) => {
    const { container } = render(<LanguageProvider lang={lang}><PageExplainer pathname="/m/pay/compare" hat="member" /></LanguageProvider>);
    const stack = container.querySelector(".page-explainer__purpose-stack");
    expect(stack).not.toBeNull();
    const [current, ...reserved] = stack.querySelectorAll(".page-explainer__purpose");
    expect(current).toHaveTextContent(t(lang, "pageExplainer.payCompare.purpose"));
    expect(current).not.toHaveAttribute("aria-hidden");
    expect(reserved.length).toBeGreaterThanOrEqual(2);
    for (const node of reserved) {
      expect(node).toHaveClass("page-explainer__purpose--reserve");
      expect(node).toHaveAttribute("aria-hidden", "true");
    }
    expect(reserved.map((node) => node.textContent)).toContain(t(lang, "pageExplainer.payCalculator.purpose"));
    const panel = screen.getByRole("complementary", { name: t(lang, "pageExplainer.label") });
    expect(panel).toBeInTheDocument();
  });

  it("keeps a page without tabs to its one sentence", () => {
    const { container } = render(<LanguageProvider><PageExplainer pathname="/m/settings/security" hat="member" allowDeferred showTools={false} /></LanguageProvider>);
    expect(container.querySelector(".page-explainer__purpose-stack")).toBeNull();
    expect(container.querySelectorAll(".page-explainer__purpose")).toHaveLength(1);
  });

  it("stacks the sentences in one cell and hides all but the current one", () => {
    const css = readFileSync("src/features/pageExplainers/pageExplainer.css", "utf8");
    expect(css).toMatch(/\.page-explainer__purpose-stack \{ display: grid; \}/);
    expect(css).toMatch(/\.page-explainer__purpose-stack > \.page-explainer__purpose \{ grid-area: 1 \/ 1; \}/);
    expect(css).toMatch(/\.page-explainer__purpose--reserve \{ visibility: hidden; \}/);
  });
});
