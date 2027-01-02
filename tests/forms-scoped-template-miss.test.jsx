// Ledger 1527 (#9300, the template-version identity record): a form that names
// its template scope opens only under the exact template it was filed with.
// When that registry row is not readable, the website says the form cannot be
// shown or opened, and never draws it under another template of the same key,
// which may be another organization's schema. A form without a scope (every
// form today, and legacy forms) keeps the key fallback.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { endFormDraftSession } from "../src/lib/formDraftSessions.js";
import { FormsView } from "../src/views/FormsView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  endFormDraftSession();
});

const SCOPED = { templateVersion: 3, templateScope: "org-a" };
const DRAFT_OPEN_FAILED = "This form can't be opened until its template is available.";
const SUBMISSION_UNAVAILABLE = "This submitted form can't be displayed until its template is available.";

const draft = (extra) => ({
  id: "form-1", templateKey: "grievance", templateVersion: 1, status: "draft",
  answers: { summary: "Mandated overtime without notice" }, step: 0, updatedAt: "2026-12-09T15:00:00Z", ...extra,
});

function showForms(form, extra = {}) {
  render(
    <LanguageProvider lang="en">
      <FormsView data={{ member: { id: "m1", initials: "MV" }, forms: form ? [form] : [], formTemplateVersions: [], ...extra }} onSaveDraft={vi.fn()} onSubmit={vi.fn()}
        onInviteCosigner={vi.fn()} onRespondCosign={vi.fn()} onWithdrawCosign={vi.fn()} />
    </LanguageProvider>,
  );
}

describe("a saved form on the worker's Forms page", () => {
  it("keeps a scoped draft whose exact template is unreadable unnamed, and says it cannot be opened", () => {
    showForms(draft(SCOPED));
    expect(screen.getByText(/Draft — Form name unavailable/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Resume draft/ }));
    expect(screen.getAllByRole("status").some((node) => node.textContent === DRAFT_OPEN_FAILED), document.body.textContent.slice(0, 600)).toBe(true);
    expect(screen.queryByDisplayValue("Mandated overtime without notice")).toBeNull();
    // The editor never mounts, and Back returns to the list.
    expect(screen.queryByRole("button", { name: /Save draft/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Back$/ }));
    expect(screen.getByRole("button", { name: /Resume draft/ })).toBeInTheDocument();
  });

  it("opens an unscoped draft under today's template of its key, as before", () => {
    showForms(draft({ templateVersion: 3 }));
    expect(screen.queryByText(/Form name unavailable/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Resume draft/ }));
    expect(screen.queryByText(DRAFT_OPEN_FAILED)).toBeNull();
    expect(screen.getByDisplayValue("Mandated overtime without notice")).toBeInTheDocument();
  });

  it("keeps the first matching template's name for an unscoped form", () => {
    showForms(draft({ templateVersion: 3 }), { formTemplates: [], formTemplateVersions: [
      { key: "grievance", version: 3, scope: "org-a", titleKey: "First template", steps: [] },
      { key: "grievance", version: 3, scope: "org-b", titleKey: "Second template", steps: [] },
    ] });
    expect(screen.getByText(/Draft — First template/)).toBeInTheDocument();
    expect(screen.queryByText(/Draft — Second template/)).toBeNull();
  });
});

describe("an accepted co-sign request on the co-signer's Forms page", () => {
  const cosign = (grievance) => ({
    cosignRequests: [{
      formId: "form-7", status: "accepted", filerName: "Jordan Mills", summary: "Mandated overtime",
      grievance: { templateKey: "grievance", templateVersion: 1, answers: { summary: "Mandated overtime without notice" }, ...grievance },
    }],
  });

  it("says a scoped grievance cannot be displayed when its exact template is unreadable, and the page still draws", () => {
    showForms(null, cosign(SCOPED));
    expect(screen.getAllByRole("status").some((node) => node.textContent === SUBMISSION_UNAVAILABLE)).toBe(true);
    expect(screen.queryByText("Review issue")).toBeNull();
    expect(screen.queryByText("Mandated overtime without notice")).toBeNull();
  });

  it("offers the review of an unscoped grievance under today's template of its key, as before", () => {
    showForms(null, cosign({ templateVersion: 3 }));
    expect(screen.queryByText(SUBMISSION_UNAVAILABLE)).toBeNull();
    expect(screen.getByText("Review issue")).toBeInTheDocument();
    expect(screen.getByText("Mandated overtime without notice")).toBeInTheDocument();
  });
});

describe("a submitted form in the steward's inbox", () => {
  const desk = (form) => ({
    caseload: [], queue: [], threads: [], broadcasts: [], kpis: {},
    formTemplateVersions: [],
    formsInbox: [{
      id: "form-9", userId: "member-jordan", memberInitials: "JM", memberName: "Jordan Mills", templateKey: "grievance",
      templateVersion: 1, status: "submitted", submittedAt: "2026-12-09T16:40:00Z",
      answers: { summary: "Mandated overtime without notice" }, ...form,
    }],
  });
  const api = (form) => ({
    loadDesk: vi.fn().mockResolvedValue(desk(form)),
    triage: vi.fn(), reply: vi.fn(), publish: vi.fn(), retract: vi.fn(),
    startFormReview: vi.fn(), approveForm: vi.fn(), returnForm: vi.fn(), approveAndOpenCase: vi.fn(), scan: vi.fn(),
  });
  async function openReview(form) {
    render(
      <LanguageProvider lang="en">
        <StewardView data={{ member: { initials: "TS" } }} api={api(form)} />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ }));
    return within(await screen.findByRole("dialog"));
  }

  it("says a scoped form cannot be displayed, and keeps it from approval, instead of drawing it under another template", async () => {
    const dialog = await openReview(SCOPED);
    expect(dialog.getByRole("status")).toHaveTextContent(SUBMISSION_UNAVAILABLE);
    expect(dialog.queryByText("Mandated overtime without notice")).toBeNull();
    const approvals = dialog.getAllByRole("button", { name: /^Approve/ });
    expect(approvals.length).toBeGreaterThan(0);
    for (const button of approvals) expect(button).toHaveAttribute("aria-disabled", "true");
  });

  it("draws an unscoped form under today's template of its key, as before", async () => {
    const dialog = await openReview({ templateVersion: 3 });
    expect(dialog.queryByText(SUBMISSION_UNAVAILABLE)).toBeNull();
    expect(dialog.getByText("Mandated overtime without notice")).toBeInTheDocument();
    for (const button of dialog.getAllByRole("button", { name: /^Approve/ })) expect(button).not.toHaveAttribute("aria-disabled", "true");
  });
});
