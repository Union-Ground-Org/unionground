// REQ-UG-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 1): every signed-in web page has one stable page id, shown in
// its About this page panel so a person can read it out to support.
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PAGE_EXPLAINERS } from "../src/features/pageExplainers/registry.js";
import { WEB_PAGE_ID_PATTERN, webPageId } from "../src/features/pageExplainers/pageIds.js";
import { PageExplainer } from "../src/features/pageExplainers/PageExplainer.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import pinnedWebPageIds from "./fixtures/web-page-ids.json";

describe("web page ids", () => {
  it("gives every registered page a well-formed id that no other page shares", () => {
    const owners = new Map();
    for (const entry of PAGE_EXPLAINERS) {
      const id = webPageId(entry);
      expect(id, entry.key).toMatch(WEB_PAGE_ID_PATTERN);
      expect(owners.get(id), `${id} is shared by ${owners.get(id)} and ${entry.key}`).toBeUndefined();
      owners.set(id, entry.key);
    }
    expect(owners.size).toBe(PAGE_EXPLAINERS.length);
  });

  // Pages of features this edition leaves out. Their ids stay in the pinned
  // list, which both editions share, and no page here may answer to one.
  const LEFT_OUT_PAGE_IDS = [
    "w.admin-billing", "w.admin-catalog-verification", "w.admin-catalog-verifier", "w.admin-catalog-vouch",
    "w.admin-reward-economy", "w.admin-rewards", "w.advisor-regions", "w.alt-case-board", "w.card",
    "w.civic-act", "w.civic-officer-campaigns", "w.civic-officer-local", "w.civic-officer-ratings",
    "w.civic-officials", "w.civic-outcomes", "w.civic-ratings", "w.clauses", "w.coordinator-articles",
    "w.coordinator-cases-board", "w.coordinator-funnel", "w.coordinator-settings",
    "w.dues", "w.dues-staff", "w.integrations-sso", "w.pay-bargaining", "w.pay-contract", "w.regional-rep", "w.regional-rep-notices", "w.regional-rep-people",
  ];
  // A renamed explainer key changes an id people may already have quoted to
  // support; the list changes only on purpose (#12634 review).
  // A new page only adds an id; add it to the list when convenient.
  it("keeps every page id pinned in tests/fixtures/web-page-ids.json", () => {
    const current = new Set(PAGE_EXPLAINERS.map(webPageId));
    expect(pinnedWebPageIds.ids.filter((id) => !current.has(id)).sort()).toEqual([...LEFT_OUT_PAGE_IDS].sort());
  });

  it("writes the explainer key in kebab case under w.", () => {
    expect(webPageId({ key: "adminJobHealth" })).toBe("w.admin-job-health");
    expect(webPageId({ key: "messages" })).toBe("w.messages");
    expect(webPageId({ key: "civicOfficials" })).toBe("w.civic-officials");
  });

  it("refuses a key that could carry anything but letters and digits", () => {
    expect(webPageId(null)).toBeNull();
    expect(webPageId({ key: "" })).toBeNull();
    expect(webPageId({ key: "cases/123" })).toBeNull();
    expect(webPageId({ key: "home?x=1" })).toBeNull();
  });

  it("shows the page id in the About this page panel, untranslated, in both languages", () => {
    const { unmount } = render(<LanguageProvider lang="en"><PageExplainer pathname="/m/messages" hat="member" /></LanguageProvider>);
    expect(screen.getByText("Page id for support: w.messages")).toBeTruthy();
    unmount();
    render(<LanguageProvider lang="es"><PageExplainer pathname="/m/messages" hat="member" /></LanguageProvider>);
    expect(screen.getByText("Identificador de página para soporte: w.messages")).toBeTruthy();
  });

  it("names the page the hat really sees, not the address typed", () => {
    const { container } = render(<LanguageProvider><PageExplainer pathname="/m/admin/job-health" hat="admin" /></LanguageProvider>);
    expect(container.querySelector("[data-page-id]")?.getAttribute("data-page-id")).toBe("w.admin-job-health");
  });
});
