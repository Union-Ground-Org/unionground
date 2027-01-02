import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CasesView } from "../src/views/CasesView.jsx";

// #14158 (A5): before a member files a case or a retaliation report, the rights
// guide's own words on retaliation open in place, so nothing typed is lost.
const guide = {
  id: "retaliation", label: "Retaliation", title: "If you are punished for speaking up",
  description: "Retaliation is harmful action. This guide is not legal advice.", steps: ["Write down what happened", "Tell your Steward soon"],
};
const item = {
  id: "case-1", reference: "GR-2026-1", title: "Schedule grievance", type: "Scheduling", articles: "",
  status: "active", step: "Step 1", deadline: "Not set", deadlineValue: "", overdue: false, updates: [], files: [],
};

function show({ lang = "en", retaliationGuide = guide, cases = [], path = "/m/cases" } = {}) {
  window.history.replaceState({}, "", path);
  const onCreateCase = vi.fn();
  const submitRetaliationReport = vi.fn();
  render(<LanguageProvider lang={lang}>
    <CasesView data={{ member: { id: "member-1", chapterId: "chapter-1" }, cases }} retaliationGuide={retaliationGuide} onCreateCase={onCreateCase}
      onUpdateCase={vi.fn()} onAddCaseUpdate={vi.fn()} onAddCaseFile={vi.fn()} onRemoveCaseFile={vi.fn()} onOpenCaseFile={vi.fn()}
      caseworkApi={{ loadRetaliationReports: vi.fn().mockResolvedValue([]), submitRetaliationReport, withdrawRetaliationReport: vi.fn() }} />
  </LanguageProvider>);
  return { onCreateCase, submitRetaliationReport, t: (key, vars) => translate(lang, key, vars) };
}

function openReview(t) {
  fireEvent.click(screen.getByRole("button", { name: t("mcases.startNewCase") }));
  const dialog = within(screen.getByRole("dialog", { name: t("cases.startNewCase") }));
  fireEvent.change(dialog.getByLabelText(t("caseIntake.title")), { target: { value: "Unsafe schedule" } });
  for (let step = 0; step < 3; step += 1) fireEvent.click(dialog.getByRole("button", { name: t("caseIntake.wizard.next") }));
  return dialog;
}
const follows = (first, second) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

afterEach(() => { window.history.replaceState({}, "", "/"); });

describe("the guide on retaliation before a member files (#14158, A5)", () => {
  it.each(["en", "es"])("opens in the review step, after who can see the case and before the button, and keeps the draft (%s)", (lang) => {
    const { t, onCreateCase } = show({ lang });
    const dialog = openReview(t);
    const summary = dialog.getByText(t("qaProtection.retaliationLink"));
    expect(follows(dialog.getByText(t("caseIntake.wizard.privacySummary")), summary)).toBe(true);
    expect(follows(summary, dialog.getByRole("button", { name: t("cases.createCase") }))).toBe(true);
    fireEvent.click(summary);
    for (const words of [guide.title, guide.description, ...guide.steps]) expect(dialog.getByText(words)).toBeInTheDocument();
    expect(dialog.getByText("Unsafe schedule")).toBeInTheDocument();
    expect(onCreateCase).not.toHaveBeenCalled();
  });

  it("opens above the retaliation report form under Safety and files nothing", async () => {
    const { t, submitRetaliationReport } = show({ cases: [item], path: "/m/cases?case=case-1" });
    const dialog = within(await screen.findByRole("dialog", { name: item.title }));
    fireEvent.click(dialog.getByRole("tab", { name: "Safety" }));
    const panel = within(dialog.getByRole("region", { name: t("cases.retaliation.title") }));
    fireEvent.click(panel.getByText(t("qaProtection.retaliationLink")));
    expect(panel.getByText(guide.description)).toBeInTheDocument();
    expect(submitRetaliationReport).not.toHaveBeenCalled();
  });

  it("shows nothing where the worker's guides do not hold it", () => {
    const { t } = show({ retaliationGuide: null });
    expect(openReview(t).queryByText(t("qaProtection.retaliationLink"))).toBeNull();
  });
});
