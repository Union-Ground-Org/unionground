import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { DesktopRail, railGroupHeading } from "../src/components/DesktopRail.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// #12704 (Admin desk at 1675 x 946). jsdom has no layout,
// so the spacing is pinned at the rules that make it; the
// before and after screenshots at 1675, 1440 and 1280 wide are on the pull
// request.
const styles = readFileSync("src/styles.css", "utf8");
const explainer = readFileSync("src/features/pageExplainers/pageExplainer.css", "utf8");

it("keeps the About card inside the desk panel with a margin and on the page's own gutters", () => {
  // A margin would collapse through the page wrapper onto the panel's edge.
  expect(explainer).toMatch(/\.app-column:not\(\.ugalt \*\) > :has\(> \.page-explainer\) \{ padding-top: 20px; \}/);
  expect(explainer).toMatch(/\.app-column:not\(\.ugalt \*\) > \* > \.page-explainer \{ width: auto; max-width: none; margin: 0 28px 20px; \}/);
  // Before a desk screen the hero keeps 20px below the card, not 56px.
  expect(explainer).toMatch(/\.app-column:not\(\.ugalt \*\) > \* > \.page-explainer:has\(\+ \.screen\.xus-plane\) \{ margin-bottom: 0; \}/);
  expect(explainer).toMatch(/\.workspace-pages > \.page-explainer \+ \.screen\.xus-plane \{ padding-top: 0; \}/);
  expect(explainer).toMatch(/\.workspace-pages > \.page-explainer \+ \.screen\.xus-plane > \.phead \{ margin-top: 20px; \}/);
  // The 28px matches the desk body's own inline padding.
  expect(styles).toMatch(/\.xus-body \{[^}]*padding: 22px 28px 28px;/);
});

// Ledger 1197: the new view (.ugalt) keeps its own 16px and column; a card
// mounted deeper spans its container; on a shared page the card takes the
// page's own edge (Fern's shell gap, flush for full-column pages, Fern's
// operations gap for Integrations, 28px for Analytics) and keeps 20px above
// the first block.
it("leaves the new view's card alone and puts every other card on its page's own edge", () => {
  const panelRules = explainer.split("\n").filter((line) => line.includes(".app-column") && line.includes("{"));
  expect(panelRules.length).toBeGreaterThan(20);
  for (const rule of panelRules) expect(rule).toMatch(/\.app-column:not\(\.ugalt \*\) /);
  expect(explainer).toMatch(/\.ugalt \.page-explainer \{ max-width: none; margin-top: 16px; \}/);
  expect(explainer).toMatch(/\.app-column:not\(\.ugalt \*\) \* \* \.page-explainer \{ width: auto; max-width: none; margin-inline: 0; \}/);
  expect(explainer).toMatch(/> :where\(:not\(\.workspace-pages\)\) > \.page-explainer \{ margin-inline: var\(--fern-shell-gap, 28px\); \}/);
  // Ledger 1200: Fern gives a screen 8px of top padding, so only Fern's card
  // keeps 12px below it.
  expect(explainer).toMatch(/:where\(\.sg-app\[data-fern-layout\]\) \.app-column:not\(\.ugalt \*\) > \* > \.page-explainer:has\(\+ \.screen\) \{ margin-bottom: 12px; \}/);
  expect(explainer).toMatch(/> \.workspace-pages > \.page-explainer:has\(~ \.screen\.fern-settings\) \{ margin-inline: var\(--fern-shell-gap, 28px\); \}/);
  expect(explainer).toMatch(/:has\(\+ :is\(\.screen\.tasks-screen, \.screen\.hub2, \.screen\.civic-host, \.screen\[data-mi1-surface="organization-coordination"\], \.campaigns-screen, \.screen\.voting-screen, \.screen\.fern-rights, \.screen\.mevents\)\) \{ margin-inline: 0; \}/);
  // Staff desk homes and the Events desk: Fern's clamp gutter, 20px above the hero.
  expect(explainer).toMatch(/:has\(\+ \.screen:is\(\[data-fern-staff-home\], \[data-fern-coordinator-tool\], \[data-fern-advisor-tool\], \[data-fern-steward-tool\], \[data-fern-vp-tool\]\)\) \{ margin: 0 clamp\(12px, 2\.5vw, 28px\); \}/);
  expect(explainer).toMatch(/\[data-fern-vp-tool\]\) > \.phead \{ margin-top: 12px; \}/);
  expect(explainer).toMatch(/:has\(\+ \.screen\[data-fern-events-desk\]\) \{ margin: 0 clamp\(12px, 2\.5vw, 28px\); \}/);
  expect(explainer).toMatch(/\.page-explainer \+ \.screen\[data-fern-events-desk\] \{ padding-top: 20px; \}/);
  expect(explainer).toMatch(/\.page-explainer:has\(~ \.fern-clause-reference\) \{ margin-bottom: 4px; \}/);
  // Home 24px, Rewards 28px, a member empty page 28px with 20px above it.
  expect(explainer).toMatch(/:has\(\+ \.screen\.home--desktop\) \{ margin: 0 24px 20px; \}/);
  expect(explainer).toMatch(/:has\(\+ \.screen\.rewards--fern\) \{ margin-inline: 28px; \}/);
  expect(explainer).toMatch(/:has\(\+ \.screen > \.member-empty-page\) \{ margin: 0 28px; \}/);
  expect(explainer).toMatch(/\.page-explainer \+ \.screen > \.member-empty-page \{ padding-top: 12px; \}/);
  expect(explainer).toMatch(/:has\(\+ \.screen\.fern-operations-tool\) \{ margin: 0 clamp\(12px, 2vw, 24px\); \}/);
  expect(explainer).toMatch(/:has\(\+ \.screen\.inbox-screen--split\) \{ margin: 0 24px; \}/);
  expect(explainer).toMatch(/\.page-explainer \+ \.screen\.inbox-screen--split \{ padding-top: 20px; \}/);
  expect(explainer).toMatch(/:has\(\+ \.qsg-content \.screen\.mi1-ana\) \{ margin: 0 28px; \}/);
  expect(explainer).toMatch(/\.page-explainer \+ \.qsg-content \.screen\.mi1-ana \{ padding-top: 20px; \}/);
});

// Item 14 (walk of Dec 8, 2026, every desk at 1675, 1440 and 1280): five
// pages still left 28 to 68px between the card and their first block. Each
// now keeps 20px, measured on the walk: Support, the site guide and the
// organization map take Fern's 12px over their own 8px; Collective actions'
// workspace pads 8px, not 48px, under the card; Automations drops its plane
// card's 24px under the operations screen's 20px; My reports keeps 12px and
// its lead's 8px margin, with no screen or body padding between them.
it("keeps 20px between the card and the first block on the pages the Dec 8 walk found", () => {
  const desktop = explainer.match(/@media \(min-width: 721px\) \{\n([\s\S]*?)\n\}/)?.[1] ?? "";
  expect(desktop).toMatch(/:where\(\.sg-app\[data-fern-layout\]\) \.app-column:not\(\.ugalt \*\) > \* > \.page-explainer:has\(\+ :is\(\.member-support-desk, \.site-guide, \.oi-shell\)\) \{ margin-bottom: 12px; \}/);
  expect(desktop).toMatch(/\.page-explainer \+ \.oi-shell\[data-fern-campaign-workspace\] \{ padding-top: 8px; \}/);
  expect(desktop).toMatch(/\.page-explainer \+ \.screen\.fern-operations-tool > \.automation-pages \{ padding-top: 0; \}/);
  expect(desktop).toMatch(/\.page-explainer:has\(\+ \.qsg-content > \.screen\.fern-numbers\) \{ margin-bottom: 12px; \}/);
  expect(desktop).toMatch(/\.page-explainer \+ \.qsg-content > \.screen\.fern-numbers,\n\s+\.app-column:not\(\.ugalt \*\) > \* > \.page-explainer \+ \.qsg-content > \.screen\.fern-numbers > \.reports-body \{ padding-top: 0; \}/);
});

// Ledger 1200: the page edges above are desktop measurements; at 720px and
// narrower every card keeps 16px from the screen's edges, including the cards
// mounted deeper on a phone.
it("keeps every page-specific card rule to desktop widths and 16px on a phone", () => {
  const desktop = explainer.match(/@media \(min-width: 721px\) \{\n([\s\S]*?)\n\}/)?.[1] ?? "";
  const pageRules = explainer.split("\n").filter((line) => /\.page-explainer(:has| \+)/.test(line) && !/xus-plane/.test(line));
  expect(pageRules.length).toBeGreaterThan(15);
  for (const rule of pageRules) expect(desktop).toContain(rule.trim());
  const phone = explainer.match(/@media \(max-width: 720px\) \{\n([\s\S]*?)\n\}/)?.[1] ?? "";
  expect(phone).toMatch(/\.app-column:not\(\.ugalt \*\) > \* > \.page-explainer \{ margin-inline: 16px; \}/);
  expect(phone).toMatch(/\.app-column:not\(\.ugalt \*\) :is\(\.workspace-pages, \.screen\.fern-settings:not\(\.morehub\), \.campaigns-screen\) > \.page-explainer \{ margin-inline: 16px; \}/);
  expect(explainer.indexOf("@media (min-width: 721px)")).toBeLessThan(explainer.indexOf("@media (max-width: 720px)"));
});

it("copies the gutters the pages themselves use", () => {
  const read = (path) => readFileSync(path, "utf8");
  // Fern pads a shared page by its shell gap, and Integrations by its
  // operations gap.
  expect(read("src/fern-theme.css")).toMatch(/--fern-shell-gap: 14px;/);
  expect(read("src/views/fern-operations-tools.css")).toMatch(/--fern-operations-gap: clamp\(12px, 2vw, 24px\);/);
  expect(read("src/views/fern-operations-tools.css")).toMatch(/padding: var\(--fern-operations-gap\);/);
  // The staff-home and Events desk gutters, Home's 24px and the member empty
  // page's 28px.
  expect(read("src/components/fernStaffHome.css")).toMatch(/--staff-home-gutter: clamp\(12px, 2\.5vw, 28px\);/);
  expect(read("src/views/fern-steward-tools.css")).toMatch(/--fern-steward-gutter: clamp\(12px, 2\.5vw, 28px\);/);
  expect(read("src/views/fern-vp-tools.css")).toMatch(/--fern-vp-gutter: clamp\(12px, 2\.5vw, 28px\);/);
  expect(read("src/views/fern-events-desk.css")).toMatch(/--fern-events-gutter: clamp\(12px, 2\.5vw, 28px\);/);
  expect(styles).toMatch(/\.home--desktop \{ gap: 18px; padding: 0 24px 32px; \}/);
  expect(read("src/components/pageHeader.css")).toMatch(/\.member-empty-page, [^{]*\{[^}]*padding: 24px 28px; \}/);
  // Messages pads its split inbox 24px at the sides.
  expect(styles).toMatch(/\.inbox-screen--split \{[^}]*padding: 22px 24px 32px; \}/);
});

it("draws the rail list's scrollbar without arrow buttons where the WebKit rules apply", () => {
  const block = styles.match(/@supports selector\(::-webkit-scrollbar\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  expect(block).toMatch(/\.desktop-rail__items \{ scrollbar-width: auto; scrollbar-color: auto; \}/);
  expect(block).toMatch(/\.desktop-rail__items::-webkit-scrollbar-button \{ display: none;/);
});

it("puts a group heading in the middle of its 44px fold target, with no blank band above it", () => {
  expect(styles).toMatch(/display: flex; align-items: center; justify-content: space-between; gap: 8px;\n {2}width: 100%; min-height: 44px; margin: 0; border: 0; border-radius: 8px; padding: 0 2px 0 0;/);
  expect(styles).toMatch(/\.desktop-rail\[data-workspace-theme="union-ground"\] \.desktop-rail__items > \.desktop-rail__grouplabel--toggle \{ margin-top: 2px; \}/);
});

it("lets a long chapter name take two lines and gives the whole name on the card", () => {
  expect(styles).toMatch(/\.desktop-rail\[data-render-mode="desktop"\] \.desktop-rail__chapters-name \{[^}]*-webkit-line-clamp: 2;/);
  const name = "Union Ground LLC worksite chapter with a long name";
  const { container } = render(<LanguageProvider lang="en">
    <div className="sg-app sg-app--desktop">
      <DesktopRail active="today" activeHat="member" demo={false} memberId="member-a" onAsk={() => {}} onNavigate={() => {}} renderMode="desktop"
        chapterFlyout={{ current: { name, abbreviation: "UGL" }, open: false, onToggle: () => {}, triggerId: "chapters", controlsId: "chapter-panel" }} />
    </div>
  </LanguageProvider>);
  const card = container.querySelector(".desktop-rail__chapters");
  expect(card.getAttribute("title")).toBe(name);
  expect(card.textContent).toContain(name);
});

it("finds the heading of the group a rail row belongs to", () => {
  const list = document.createElement("div");
  list.innerHTML = '<span class="desktop-rail__grouplabel" id="a"></span><a id="r1"></a><span class="desktop-rail__grouplabel" id="b"></span><a id="r2"></a><a id="r3"></a>';
  expect(railGroupHeading(list.querySelector("#r3")).id).toBe("b");
  expect(railGroupHeading(list.querySelector("#r1")).id).toBe("a");
  expect(railGroupHeading(list.querySelector("#a"))).toBeNull();
});
