// An Advisor gets restricted cases as counts only. A case link
// the Advisor cannot open says why instead of leaving the page silent, and the
// Advisor desk's restricted line reads the same in both languages.
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CasesView } from "../src/views/CasesView.jsx";
import { catalogue } from "../src/lib/i18n.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const own = {
  id: "case-own", reference: "GR-2026-1", title: "My own grievance", type: "Scheduling", articles: "Article 7",
  status: "active", step: "Investigation", deadline: "Aug 20, 2026", deadlineValue: "2026-08-20", overdue: false, updates: [], files: [],
};
const props = {
  onCreateCase: vi.fn(), onUpdateCase: vi.fn(), onAddCaseUpdate: vi.fn(),
  onAddCaseFile: vi.fn(), onRemoveCaseFile: vi.fn(), onOpenCaseFile: vi.fn(),
};

afterEach(() => window.history.replaceState({}, "", "/"));

describe("a case link an Advisor cannot open", () => {
  it("says an Advisor cannot open it and that restricted cases are counted only", () => {
    window.history.replaceState({}, "", "/m/cases?case=case-restricted");
    render(<CasesView data={{ cases: [own], roles: ["member", "advisor"] }} {...props} />);
    expect(screen.getByText(SPOKEN)).toHaveTextContent(catalogue.en["cases.unavailableAdvisor"]);
    expect(catalogue.en["cases.unavailableAdvisor"]).toContain("counted on the Advisor desk only, never opened");
    // #14811: the line never claims the refused case is restricted.
    expect(catalogue.en["cases.unavailableAdvisor"]).not.toMatch(/may be restricted/);
  });

  it("keeps the ordinary wording for everyone else", () => {
    window.history.replaceState({}, "", "/m/cases?case=case-restricted");
    render(<CasesView data={{ cases: [own], roles: ["member", "coordinator"] }} {...props} />);
    expect(screen.getByText(SPOKEN)).toHaveTextContent("This issue is unavailable or you no longer have access.");
  });
});

describe("the Advisor's restricted wording", () => {
  it("exists in English and Spanish, one and many", () => {
    for (const key of ["advisor.restrictedCounted", "advisor.restrictedCounted.one", "cases.unavailableAdvisor"]) {
      expect(catalogue.en[key], key).toBeTruthy();
      expect(catalogue.es[key], key).toBeTruthy();
      expect(catalogue.es[key], key).not.toBe(catalogue.en[key]);
    }
    expect(catalogue.en["advisor.restrictedCounted"]).toContain("restricted, counted only");
    expect(catalogue.en["advisor.restrictedCounted.one"]).toContain("{count}");
  });
});
