import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { confirmEvidenceUpload } from "./helpers/confirm-evidence-upload.js";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CasesView } from "../src/views/CasesView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberApiError } from "../src/lib/memberApi.js";
import { catalogue } from "../src/lib/i18n.js";
import { CASE_PACKET_LIMIT_MIB } from "../src/lib/casePacket.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const item = {
  id: "case-1",
  reference: "GR-2026-1",
  title: "Schedule grievance",
  type: "Scheduling",
  articles: "Article 7",
  status: "active",
  step: "Investigation",
  deadline: "Aug 20, 2026",
  deadlineValue: "2026-08-20",
  overdue: false,
  // No steward or coordinator: the member's own unassigned case keeps its
  // edit form (an assigned one is read-only, tests/case-save-feedback.test.jsx).
  updates: [{ id: "u1", body: "Intake complete", created_at: "2026-08-01T12:00:00Z" }],
  files: [{ id: "f1", filename: "schedule.pdf", mimeType: "application/pdf", sizeBytes: 1200, createdAt: "2026-08-01T12:00:00Z" }],
};

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

// The case window shows one of four tabs at a time (Status first).
const openTab = (dialog, name) => fireEvent.click(within(dialog).getByRole("tab", { name }));

describe("CasesView member actions", () => {
  it("consumes a case URL deep link once instead of reopening it after refreshed data", async () => {
    const props = {
      onCreateCase: vi.fn(),
      onUpdateCase: vi.fn(),
      onAddCaseUpdate: vi.fn(),
      onAddCaseFile: vi.fn(),
      onRemoveCaseFile: vi.fn(),
      onOpenCaseFile: vi.fn(),
    };
    window.history.replaceState({}, "", "/m/cases?case=case-1");
    const { rerender } = render(<CasesView data={{ cases: [item] }} {...props} />);

    const opened = await screen.findByRole("dialog", { name: "Schedule grievance" });
    fireEvent.click(within(opened).getByRole("button", { name: "Close" }));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Schedule grievance" })).not.toBeInTheDocument());

    rerender(<CasesView data={{ cases: [{ ...item, updates: [...item.updates] }] }} {...props} />);

    expect(screen.queryByRole("dialog", { name: "Schedule grievance" })).not.toBeInTheDocument();
  });

  it("opens the same case again for a later link, as a second notice about it does (#16618)", async () => {
    const props = { onCreateCase: vi.fn(), onUpdateCase: vi.fn(), onAddCaseUpdate: vi.fn(), onAddCaseFile: vi.fn(), onRemoveCaseFile: vi.fn(), onOpenCaseFile: vi.fn() };
    window.history.replaceState({}, "", "/m/cases?case=case-1");
    const { rerender } = render(<CasesView data={{ cases: [item] }} {...props} />);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Schedule grievance" })).getByRole("button", { name: "Close" }));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Schedule grievance" })).not.toBeInTheDocument());
    expect(window.location.search).toBe("");

    window.history.replaceState({}, "", "/m/cases?case=case-1");
    rerender(<CasesView data={{ cases: [item] }} {...props} />);
    expect(await screen.findByRole("dialog", { name: "Schedule grievance" })).toBeInTheDocument();
  });

  it("consumes a case URL deep link when fresh data first contains the case, then leaves a closed dialog closed", async () => {
    const props = {
      onCreateCase: vi.fn(),
      onUpdateCase: vi.fn(),
      onAddCaseUpdate: vi.fn(),
      onAddCaseFile: vi.fn(),
      onRemoveCaseFile: vi.fn(),
      onOpenCaseFile: vi.fn(),
    };
    window.history.replaceState({}, "", "/m/cases?case=case-1");
    const stale = { ...item, id: "case-0", reference: "GR-2026-0", title: "Older projection issue" };
    const { rerender } = render(<CasesView data={{ cases: [stale] }} {...props} />);

    expect(screen.queryByRole("dialog", { name: "Schedule grievance" })).not.toBeInTheDocument();
    expect(screen.getByText(SPOKEN)).toHaveTextContent("This issue is unavailable or you no longer have access.");

    rerender(<CasesView data={{ cases: [stale, item] }} {...props} />);
    const opened = await screen.findByRole("dialog", { name: "Schedule grievance" });
    expect(screen.queryByText("This issue is unavailable or you no longer have access.")).not.toBeInTheDocument();
    fireEvent.click(within(opened).getByRole("button", { name: "Close" }));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Schedule grievance" })).not.toBeInTheDocument());

    rerender(<CasesView data={{ cases: [stale, { ...item, updates: [...item.updates] }] }} {...props} />);

    expect(screen.queryByRole("dialog", { name: "Schedule grievance" })).not.toBeInTheDocument();
  });

  it("reopens the same case when search focus carries a new nonce", async () => {
    const props = {
      data: { cases: [item] },
      onCreateCase: vi.fn(),
      onUpdateCase: vi.fn(),
      onAddCaseUpdate: vi.fn(),
      onAddCaseFile: vi.fn(),
      onRemoveCaseFile: vi.fn(),
      onOpenCaseFile: vi.fn(),
    };
    const { rerender } = render(
      <CasesView {...props} focus={{ caseId: "case-1", nonce: 1 }} />,
    );

    const opened = await screen.findByRole("dialog", { name: "Schedule grievance" });
    fireEvent.click(within(opened).getByRole("button", { name: "Close" }));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Schedule grievance" })).not.toBeInTheDocument());

    rerender(<CasesView {...props} focus={{ caseId: "case-1", nonce: 2 }} />);

    expect(await screen.findByRole("dialog", { name: "Schedule grievance" })).toBeInTheDocument();
  });

  it("remounts case fields when focus switches from one selected case to another", async () => {
    const second = {
      ...item,
      id: "case-2",
      reference: "GR-2026-2",
      title: "Overtime grievance",
      status: "resolved",
      step: "Mediation",
      deadline: "Sep 15, 2026",
      deadlineValue: "2026-09-15",
      files: [],
      updates: [],
    };
    const props = {
      data: { cases: [item, second] },
      onCreateCase: vi.fn(),
      onUpdateCase: vi.fn(),
      onAddCaseUpdate: vi.fn(),
      onAddCaseFile: vi.fn(),
      onRemoveCaseFile: vi.fn(),
      onOpenCaseFile: vi.fn(),
    };
    const { rerender } = render(
      <CasesView {...props} focus={{ caseId: "case-1", nonce: 1 }} />,
    );
    await screen.findByRole("dialog", { name: "Schedule grievance" });

    rerender(<CasesView {...props} focus={{ caseId: "case-2", nonce: 2 }} />);

    const switched = await screen.findByRole("dialog", { name: "Overtime grievance" });
    expect(within(switched).getByRole("combobox", { name: "Status" })).toHaveValue("resolved");
    expect(within(switched).queryByLabelText("Step")).not.toBeInTheDocument();
    expect(within(switched).getByLabelText("Deadline")).toHaveValue("2026-09-15");
  });

  it("keeps case intake unavailable until the worker has a campaign", () => {
    const onCreateCase = vi.fn();
    const { rerender } = render(<CasesView
      data={{ member: { id: "member-1" }, cases: [] }}
      caseIntakeAvailable={false}
      onCreateCase={onCreateCase}
    />);

    expect(screen.getByRole("heading", { name: "You are not in a campaign yet" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ Start a new issue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start an issue" })).not.toBeInTheDocument();

    rerender(<CasesView
      data={{ member: { id: "member-1" }, cases: [] }}
      desktop
      caseIntakeAvailable={false}
      onCreateCase={onCreateCase}
    />);
    expect(screen.queryByRole("button", { name: "+ Start a new issue" })).not.toBeInTheDocument();
    expect(onCreateCase).not.toHaveBeenCalled();
  });

  it("creates a case and performs the complete case-detail workflow", async () => {
    const onCreateCase = vi.fn().mockResolvedValue({ caseId: item.id, reference: item.reference });
    const onUpdateCase = vi.fn().mockResolvedValue({});
    const onAddCaseUpdate = vi.fn().mockResolvedValue({});
    const onAddCaseFile = vi.fn().mockResolvedValue({});
    const onRemoveCaseFile = vi.fn().mockResolvedValue({});
    let openerWhenRequested;
    const popup = { location: "", opener: window, close: vi.fn() };
    const onOpenCaseFile = vi.fn().mockImplementation(() => {
      openerWhenRequested = popup.opener;
      return Promise.resolve(new Blob([new Uint8Array([1, 2, 3])]));
    });
    vi.spyOn(window, "open").mockImplementation(() => popup);
    // No intermediate fetch survives: the packet reads the same authenticated
    // blob the open button gets.
    vi.stubGlobal("fetch", vi.fn());
    const createUrl = vi.fn(() => "blob:case-file");
    const revokeUrl = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeUrl });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<CasesView
      data={{ member: { id: "member-1" }, cases: [item] }}
      onCreateCase={onCreateCase}
      onUpdateCase={onUpdateCase}
      onAddCaseUpdate={onAddCaseUpdate}
      onAddCaseFile={onAddCaseFile}
      onRemoveCaseFile={onRemoveCaseFile}
      onOpenCaseFile={onOpenCaseFile}
    />);

    fireEvent.click(screen.getByRole("button", { name: "+ Start a new issue" }));
    const intake = screen.getByRole("dialog", { name: "Start a new issue" });
    fireEvent.change(within(intake).getByLabelText("Title"), { target: { value: "Unsafe schedule" } });
    fireEvent.click(within(intake).getByRole("button", { name: "Next" }));
    fireEvent.change(within(intake).getByLabelText("Issue type"), { target: { value: "Safety" } });
    fireEvent.click(within(intake).getByText("Already filed or given a deadline?"));
    fireEvent.change(within(intake).getByLabelText("Deadline"), { target: { value: "2026-08-30" } });
    // Union Ground has no contract yet: intake asks for no contract articles.
    expect(within(intake).queryByLabelText("Contract articles")).not.toBeInTheDocument();
    for (let step = 0; step < 2; step++) fireEvent.click(within(intake).getByRole("button", { name: "Next" }));
    fireEvent.click(within(intake).getByRole("button", { name: "Create issue" }));
    await waitFor(() => expect(onCreateCase).toHaveBeenCalledWith({
      // The intake form also carries the case details now
      // (REQ-UG-STEWARD-CASEWORK-GAPS-20261030); left blank here.
      title: "Unsafe schedule", deadline: "2026-08-30", caseType: "Safety",
      description: "", incidentDate: "", remedySought: "", filingStatus: "",
    }));

    fireEvent.click(await within(intake).findByRole("button", { name: "Open issue" }));
    const dialog = screen.getByRole("dialog", { name: "Schedule grievance" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Status" }), { target: { value: "resolved" } });
    expect(within(dialog).queryByLabelText("Step")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Deadline"), { target: { value: "2026-08-31" } });
    await expectHeldWriteFocus(onUpdateCase, within(dialog).getByRole("button", { name: "Save issue" }));
    await waitFor(() => expect(onUpdateCase).toHaveBeenCalledWith("case-1", {
      status: "resolved", deadline: "2026-08-31",
    }));

    openTab(dialog, "Timeline");
    fireEvent.change(within(dialog).getByPlaceholderText("Add an issue note…"), { target: { value: "Member contacted" } });
    // The case save holds the dialog busy until it settles.
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Add note" })).toBeEnabled());
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Add note" })).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(onAddCaseUpdate).toHaveBeenCalledWith("case-1", "Member contacted", expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)));

    openTab(dialog, "Evidence");
    const upload = await within(dialog).findByLabelText("Add a document");
    const uploadFile = new File(["proof"], "proof.pdf", { type: "application/pdf" });
    await waitFor(() => expect(upload).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.change(upload, { target: { files: [uploadFile] } });
    await confirmEvidenceUpload();
    await waitFor(() => expect(onAddCaseFile).toHaveBeenCalledWith("case-1", uploadFile, { onPhase: expect.any(Function) }));
    // The request being observed does not mean the upload panel has released
    // the host busy lock. Wait for the same usable control a member sees.
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /^Open(?:: |$)/ })).toBeEnabled());
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /^Open(?:: |$)/ })).not.toHaveAttribute("aria-disabled", "true"));

    fireEvent.click(within(dialog).getByRole("button", { name: /^Open(?:: |$)/ }));
    // The placeholder tab opens synchronously on the click, before the signed
    // URL resolves, so Safari/iOS keeps the tap's transient user activation.
    await waitFor(() => expect(window.open).toHaveBeenCalledWith("", "_blank"));
    expect(openerWhenRequested).toBeNull();
    expect(popup.opener).toBeNull();
    await waitFor(() => expect(popup.location).toBe("blob:case-file"));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /^Remove(?:: |$)/ })).toBeEnabled());
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /^Remove(?:: |$)/ })).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(within(dialog).getByRole("button", { name: /^Remove(?:: |$)/ }));
    await waitFor(() => expect(onRemoveCaseFile).toHaveBeenCalledWith("case-1", item.files[0]));
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Export packet" })).toBeEnabled());
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Export packet" })).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Export packet" }));
    await waitFor(() => expect(revokeUrl).toHaveBeenCalledWith("blob:case-file"));
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps rejected case and file writes retryable with a visible error", async () => {
    const onCreateCase = vi.fn().mockRejectedValue(Object.assign(new Error("denied"), { code: "42501" }));
    const onAddCaseFile = vi.fn().mockRejectedValue(new Error("Upload unavailable"));
    render(<CasesView
      data={{ member: { id: "member-1" }, cases: [item] }}
      onCreateCase={onCreateCase}
      onUpdateCase={vi.fn()}
      onAddCaseUpdate={vi.fn()}
      onAddCaseFile={onAddCaseFile}
      onRemoveCaseFile={vi.fn()}
      onOpenCaseFile={vi.fn()}
    />);
    fireEvent.click(screen.getByRole("button", { name: "+ Start a new issue" }));
    const intake = screen.getByRole("dialog", { name: "Start a new issue" });
    fireEvent.change(within(intake).getByLabelText("Title"), { target: { value: "Unsafe schedule" } });
    for (let step = 0; step < 3; step++) fireEvent.click(within(intake).getByRole("button", { name: "Next" }));
    fireEvent.click(within(intake).getByRole("button", { name: "Create issue" }));
    await waitFor(() => expect(onCreateCase).toHaveBeenCalled());
    expect(screen.getByRole("dialog", { name: "Start a new issue" })).toBeInTheDocument();
    fireEvent.click(within(intake).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.querySelector(".dialog-backdrop")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /Schedule grievance/ }));
    const detail = screen.getByRole("dialog", { name: "Schedule grievance" });
    openTab(detail, "Evidence");
    const file = new File(["proof"], "proof.pdf", { type: "application/pdf" });
    fireEvent.change(await within(detail).findByLabelText("Add a document"), { target: { files: [file] } });
    await confirmEvidenceUpload();
    expect(await within(detail).findByRole("alert")).toHaveTextContent("This file could not be attached right now.");
  });

  it("closes the placeholder tab and surfaces the inline error when the signed URL fails", async () => {
    const popup = { location: "", close: vi.fn() };
    vi.spyOn(window, "open").mockImplementation(() => popup);
    const onOpenCaseFile = vi.fn().mockRejectedValue(new Error("Signed URL expired"));
    render(<CasesView
      data={{ member: { id: "member-1" }, cases: [item] }}
      onCreateCase={vi.fn()}
      onUpdateCase={vi.fn()}
      onAddCaseUpdate={vi.fn()}
      onAddCaseFile={vi.fn()}
      onRemoveCaseFile={vi.fn()}
      onOpenCaseFile={onOpenCaseFile}
    />);

    fireEvent.click(screen.getByRole("button", { name: /Schedule grievance/ }));
    const detail = screen.getByRole("dialog", { name: "Schedule grievance" });
    openTab(detail, "Evidence");
    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));

    expect(await within(detail).findByRole("alert")).toHaveTextContent("Signed URL expired");
    expect(popup.close).toHaveBeenCalledTimes(1);
    expect(popup.location).toBe("");
  });

  it("surfaces the inline error without calling the API when the browser blocks the popup", async () => {
    vi.spyOn(window, "open").mockImplementation(() => null);
    const onOpenCaseFile = vi.fn().mockResolvedValue(new Blob(["%PDF"]));
    render(<CasesView
      data={{ member: { id: "member-1" }, cases: [item] }}
      onCreateCase={vi.fn()}
      onUpdateCase={vi.fn()}
      onAddCaseUpdate={vi.fn()}
      onAddCaseFile={vi.fn()}
      onRemoveCaseFile={vi.fn()}
      onOpenCaseFile={onOpenCaseFile}
    />);

    fireEvent.click(screen.getByRole("button", { name: /Schedule grievance/ }));
    const detail = screen.getByRole("dialog", { name: "Schedule grievance" });
    openTab(detail, "Evidence");
    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));

    expect(await within(detail).findByRole("alert")).toHaveTextContent("Allow pop-ups for this site to open the document.");
    expect(onOpenCaseFile).not.toHaveBeenCalled();
  });

  it("shows catalogue retaliation-failure copy when submit or withdraw is refused", async () => {
    const onNotice = vi.fn();
    const submitError = new MemberApiError("Submit retaliation report", {
      message: "new row violates row-level security policy for table casework_retaliation_reports",
    });
    const withdrawError = new MemberApiError("Withdraw retaliation report", {
      message: "permission denied for table casework_retaliation_reports",
    });
    const api = {
      loadRetaliationReports: vi.fn().mockResolvedValue([
        { id: "report-1", management_person: "A Manager", adverse_action: "Schedule changed", status: "submitted" },
      ]),
      submitRetaliationReport: vi.fn().mockRejectedValue(submitError),
      withdrawRetaliationReport: vi.fn().mockRejectedValue(withdrawError),
    };
    render(
      <LanguageProvider lang="en">
        <CasesView
          data={{ member: { id: "member-1" }, cases: [item] }}
          caseworkApi={api}
          onNotice={onNotice}
          onCreateCase={vi.fn()}
          onUpdateCase={vi.fn()}
          onAddCaseUpdate={vi.fn()}
          onAddCaseFile={vi.fn()}
          onRemoveCaseFile={vi.fn()}
          onOpenCaseFile={vi.fn()}
        />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Schedule grievance/ }));
    openTab(screen.getByRole("dialog", { name: "Schedule grievance" }), "Safety");
    const panel = (await screen.findByRole("heading", { name: "Report retaliation" })).closest("section");

    fireEvent.change(await within(panel).findByLabelText("Withdrawal reason"), { target: { value: "I want to revise the report" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(catalogue.en["cases.retaliation.failed"]));
    expect(onNotice.mock.calls.at(-1)[0]).not.toMatch(/Withdraw retaliation report|permission denied|casework_retaliation_reports/);

    fireEvent.change(within(panel).getByLabelText("Management person"), { target: { value: "A supervisor" } });
    fireEvent.change(within(panel).getByLabelText("Incident date and time"), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(within(panel).getByLabelText("Protected activity"), { target: { value: "Filed a grievance" } });
    fireEvent.change(within(panel).getByLabelText("Adverse action"), { target: { value: "Hours cut without notice" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Submit report" }));
    await waitFor(() => expect(api.submitRetaliationReport).toHaveBeenCalled());
    expect(onNotice.mock.calls.at(-1)[0]).toBe(catalogue.en["cases.retaliation.failed"]);
    expect(onNotice.mock.calls.at(-1)[0]).not.toMatch(/Submit retaliation report|row-level security|casework_retaliation_reports/);
  });
});

// A11Y-UG-MODAL-SAVE-FAILURES-ANNOUNCED-20261013: the shell notice a
// refused write raises sits outside the open dialog, where modal isolation
// hides it, so each refusal is announced inside the dialog itself.
describe.each(["en", "es"])("CasesView modal save refusals (%s)", (lang) => {
  const tr = (key) => catalogue[lang][key];
  const refusal = () => new MemberApiError("Save", { message: "new row violates row-level security policy for table issues" });
  const isolated = (element) => element.closest("[inert], [aria-hidden='true']");

  function renderCases(props = {}) {
    render(
      <LanguageProvider lang={lang}>
        <p role="status" data-testid="shell-notice">{tr("toast.saveFailed")}</p>
        <CasesView
          data={{ member: { id: "member-1" }, cases: [item] }}
          onCreateCase={vi.fn()}
          onUpdateCase={vi.fn()}
          onAddCaseUpdate={vi.fn()}
          onAddCaseFile={vi.fn()}
          onRemoveCaseFile={vi.fn()}
          onOpenCaseFile={vi.fn()}
          {...props}
        />
      </LanguageProvider>,
    );
  }

  function expectAnnouncedInside(dialog, alert, text) {
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(/row-level security/);
    expect(dialog.contains(alert)).toBe(true);
    expect(isolated(alert)).toBeNull();
    expect(isolated(screen.getByTestId("shell-notice"))).not.toBeNull();
  }

  it("case creation refusal announces inside the dialog and preserves the draft", async () => {
    const onCreateCase = vi.fn().mockRejectedValueOnce(Object.assign(refusal(), { code: "42501" }))
      .mockResolvedValueOnce({ caseId: item.id, reference: item.reference });
    renderCases({ onCreateCase });
    fireEvent.click(screen.getByRole("button", { name: tr("mcases.startNewCase") }));
    const intake = screen.getByRole("dialog", { name: tr("cases.startNewCase") });
    fireEvent.change(within(intake).getByLabelText(tr("caseIntake.title")), { target: { value: "Unsafe schedule" } });
    for (let step = 0; step < 3; step++) fireEvent.click(within(intake).getByRole("button", { name: tr("caseIntake.wizard.next") }));
    fireEvent.click(within(intake).getByRole("button", { name: tr("cases.createCase") }));
    expectAnnouncedInside(intake, await within(intake).findByRole("alert"), tr("caseIntake.wizard.saveFailed"));
    expect(within(intake).getByText("Unsafe schedule")).toBeInTheDocument();

    fireEvent.click(within(intake).getByRole("button", { name: tr("cases.createCase") }));
    expect(await within(intake).findByRole("heading", { name: tr("caseIntake.wizard.created") })).toBeInTheDocument();
    expect(onCreateCase).toHaveBeenCalledTimes(2);
  });

  it("case update refusal announces beside the case form, re-announces a repeat and clears on retry", async () => {
    const busyError = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
    const onUpdateCase = vi.fn().mockRejectedValueOnce(refusal()).mockRejectedValueOnce(busyError).mockResolvedValueOnce({});
    renderCases({ onUpdateCase });
    fireEvent.click(screen.getByRole("button", { name: /Schedule grievance/ }));
    const dialog = screen.getByRole("dialog", { name: "Schedule grievance" });
    const save = within(dialog).getByRole("button", { name: tr("cases.saveCase") });
    fireEvent.click(save);
    const first = await within(dialog).findByRole("alert");
    expectAnnouncedInside(dialog, first, tr("toast.saveFailed"));
    expect(save.closest("form").contains(first)).toBe(true);

    // A second refusal mounts a fresh alert, so a screen reader speaks it again.
    fireEvent.click(save);
    await waitFor(() => expect(onUpdateCase).toHaveBeenCalledTimes(2));
    const second = await within(dialog).findByRole("alert");
    expect(second).not.toBe(first);
    expectAnnouncedInside(dialog, second, tr("error.serviceBusy"));

    fireEvent.click(save);
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
    expect(onUpdateCase).toHaveBeenCalledTimes(3);
  });

  it("case note refusal announces beside the composer and retains unsaved text", async () => {
    const onAddCaseUpdate = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValueOnce({});
    renderCases({ onAddCaseUpdate });
    fireEvent.click(screen.getByRole("button", { name: /Schedule grievance/ }));
    const dialog = screen.getByRole("dialog", { name: "Schedule grievance" });
    openTab(dialog, tr("mcases.tabTimeline"));
    const note = within(dialog).getByPlaceholderText(tr("caseNotes.memberNotePlaceholder"));
    fireEvent.change(note, { target: { value: "Member contacted" } });
    fireEvent.click(within(dialog).getByRole("button", { name: tr("cases.addNote") }));
    const alert = await within(dialog).findByRole("alert");
    expectAnnouncedInside(dialog, alert, tr("toast.saveFailed"));
    expect(note.closest("form").contains(alert)).toBe(true);
    expect(note).toHaveValue("Member contacted");

    fireEvent.click(within(dialog).getByRole("button", { name: tr("cases.addNote") }));
    await waitFor(() => expect(onAddCaseUpdate).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
    expect(onAddCaseUpdate).toHaveBeenLastCalledWith("case-1", "Member contacted", expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  });

  it("retaliation submit and withdrawal refusals announce within the case dialog", async () => {
    const onNotice = vi.fn();
    const api = {
      loadRetaliationReports: vi.fn().mockResolvedValue([
        { id: "report-1", management_person: "A Manager", adverse_action: "Schedule changed", status: "submitted" },
      ]),
      submitRetaliationReport: vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValueOnce({}),
      withdrawRetaliationReport: vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValueOnce({}),
    };
    renderCases({ caseworkApi: api, onNotice });
    fireEvent.click(screen.getByRole("button", { name: /Schedule grievance/ }));
    const dialog = screen.getByRole("dialog", { name: "Schedule grievance" });
    openTab(dialog, tr("mcases.tabSafety"));
    const panel = (await within(dialog).findByRole("heading", { name: tr("cases.retaliation.title") })).closest("section");

    fireEvent.change(await within(panel).findByLabelText(tr("cases.retaliation.reason")), { target: { value: "I want to revise the report" } });
    fireEvent.click(within(panel).getByRole("button", { name: tr("cases.retaliation.withdraw") }));
    expectAnnouncedInside(dialog, await within(panel).findByRole("alert"), tr("cases.retaliation.failed"));
    expect(onNotice).toHaveBeenLastCalledWith(tr("cases.retaliation.failed"));

    fireEvent.click(within(panel).getByRole("button", { name: tr("cases.retaliation.withdraw") }));
    await waitFor(() => expect(within(panel).queryByRole("alert")).toBeNull());
    expect(await within(panel).findByText(tr("cases.retaliation.withdrawn"))).toHaveAttribute("aria-live", "polite");

    fireEvent.change(within(panel).getByLabelText(tr("cases.retaliation.person")), { target: { value: "A supervisor" } });
    fireEvent.change(within(panel).getByLabelText(tr("cases.retaliation.incident")), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(within(panel).getByLabelText(tr("cases.retaliation.activity")), { target: { value: "Filed a grievance" } });
    fireEvent.change(within(panel).getByLabelText(tr("cases.retaliation.action")), { target: { value: "Hours cut without notice" } });
    fireEvent.click(within(panel).getByRole("button", { name: tr("cases.retaliation.submit") }));
    expectAnnouncedInside(dialog, await within(panel).findByRole("alert"), tr("cases.retaliation.failed"));
    expect(within(panel).getByLabelText(tr("cases.retaliation.person"))).toHaveValue("A supervisor");

    fireEvent.click(within(panel).getByRole("button", { name: tr("cases.retaliation.submit") }));
    await waitFor(() => expect(within(panel).queryByRole("alert")).toBeNull());
    expect(await within(panel).findByText(tr("cases.retaliation.saved"))).toHaveAttribute("aria-live", "polite");
    expect(within(panel).getByLabelText(tr("cases.retaliation.person"))).toHaveValue("");
    expect(onNotice).toHaveBeenLastCalledWith(tr("cases.retaliation.saved"));
  });

  // #17086: the list is read again before the report is called submitted. Of two spoken lines that
  // arrive together Orca says one, and "unavailable" alone sounds as if the report was not sent.
  it.each([
    ["submitted, and the list cannot be read", true, false, ["cases.retaliation.saved", "cases.retaliation.unavailable"]],
    ["submitted, and the list is read", true, true, ["cases.retaliation.saved"]],
    ["the list cannot be read, and nothing was sent", false, false, ["cases.retaliation.unavailable"]],
  ])("says a retaliation report's result in one spoken line: %s", async (_name, send, readable, keys) => {
    const loadRetaliationReports = vi.fn();
    if (send) loadRetaliationReports.mockResolvedValueOnce([]);
    if (readable) loadRetaliationReports.mockResolvedValue([]);
    else loadRetaliationReports.mockRejectedValue(new Error("offline"));
    renderCases({ caseworkApi: { loadRetaliationReports, submitRetaliationReport: vi.fn().mockResolvedValue({}), withdrawRetaliationReport: vi.fn() }, onNotice: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: /Schedule grievance/ }));
    const dialog = screen.getByRole("dialog", { name: "Schedule grievance" });
    openTab(dialog, tr("mcases.tabSafety"));
    const panel = (await within(dialog).findByRole("heading", { name: tr("cases.retaliation.title") })).closest("section");
    if (send) {
      await within(panel).findByText(tr("cases.retaliation.none"));
      for (const [label, value] of [["person", "A supervisor"], ["incident", "2026-08-13T10:30"], ["activity", "Filed a grievance"], ["action", "Hours cut without notice"]])
        fireEvent.change(within(panel).getByLabelText(tr(`cases.retaliation.${label}`)), { target: { value } });
      fireEvent.click(within(panel).getByRole("button", { name: tr("cases.retaliation.submit") }));
    }
    const said = () => [...panel.querySelectorAll('[aria-live="polite"][aria-atomic="true"]')].map((line) => line.textContent).filter(Boolean);
    await waitFor(() => expect(said()).toEqual([keys.map((key) => tr(key)).join(" ")]));
  });

  // A11Y-UNIONGROUND-SHOW-REFUSED-RETALIATION-REPORT-S-ERROR-NEXT-SUBMIT-20261013:
  // with a report listed, the old alert was the first child of the panel and
  // scrolled out of view above the form that was used. It now sits inside that
  // form, directly above its button, and only for the form that was refused.
  it("shows a refused retaliation write inside the form that was used, next to its button", async () => {
    const api = {
      loadRetaliationReports: vi.fn().mockResolvedValue([
        { id: "report-1", management_person: "A Manager", adverse_action: "Schedule changed", status: "submitted" },
      ]),
      submitRetaliationReport: vi.fn().mockRejectedValue(refusal()),
      withdrawRetaliationReport: vi.fn().mockRejectedValue(refusal()),
    };
    renderCases({ caseworkApi: api, onNotice: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: /Schedule grievance/ }));
    const dialog = screen.getByRole("dialog", { name: "Schedule grievance" });
    openTab(dialog, tr("mcases.tabSafety"));
    const panel = (await within(dialog).findByRole("heading", { name: tr("cases.retaliation.title") })).closest("section");

    const submitButton = () => within(panel).getByRole("button", { name: tr("cases.retaliation.submit") });
    const withdrawButton = () => within(panel).getByRole("button", { name: tr("cases.retaliation.withdraw") });
    fireEvent.change(within(panel).getByLabelText(tr("cases.retaliation.person")), { target: { value: "A supervisor" } });
    fireEvent.change(within(panel).getByLabelText(tr("cases.retaliation.incident")), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(within(panel).getByLabelText(tr("cases.retaliation.activity")), { target: { value: "Filed a grievance" } });
    fireEvent.change(within(panel).getByLabelText(tr("cases.retaliation.action")), { target: { value: "Hours cut without notice" } });
    fireEvent.click(submitButton());
    const submitAlert = await within(panel).findByRole("alert");
    expect(submitAlert.closest("form")).toBe(submitButton().closest("form"));
    expect(submitAlert.nextElementSibling).toBe(submitButton());
    expect(within(panel).getAllByRole("alert")).toHaveLength(1);

    fireEvent.change(await within(panel).findByLabelText(tr("cases.retaliation.reason")), { target: { value: "I want to revise the report" } });
    fireEvent.click(withdrawButton());
    await waitFor(() => expect(withdrawButton().closest("form").querySelector('[role="alert"]')).not.toBeNull());
    const withdrawAlert = withdrawButton().closest("form").querySelector('[role="alert"]');
    expect(withdrawAlert.nextElementSibling).toBe(withdrawButton());
    expect(submitButton().closest("form").querySelector('[role="alert"]')).toBeNull();
    expect(within(panel).getAllByRole("alert")).toHaveLength(1);
  });
});

// Grievance upgrade Phase 2.2b:
// the member's case window is four tabs under the What happens next summary,
// with the #14389 who-can-read notice folded under a one-line summary.
describe.each(["en", "es"])("CasesView case window tabs (%s)", (lang) => {
  const tr = (key) => catalogue[lang][key];
  const second = { ...item, id: "case-2", reference: "GR-2026-2", title: "Overtime grievance", files: [], updates: [] };
  const tabNames = ["mcases.tabStatus", "mcases.tabTimeline", "mcases.tabEvidence", "mcases.tabSafety"].map(tr);
  const retaliationApi = () => ({
    loadRetaliationReports: vi.fn().mockResolvedValue([]),
    submitRetaliationReport: vi.fn().mockResolvedValue({}),
    withdrawRetaliationReport: vi.fn().mockResolvedValue({}),
  });
  const view = (props = {}) => (
    <LanguageProvider lang={lang}>
      <CasesView
        data={{ member: { id: "member-1" }, cases: [item, second] }}
        focus={{ caseId: item.id, nonce: 1 }}
        caseworkApi={retaliationApi()}
        onUpdateCase={vi.fn()} onAddCaseUpdate={vi.fn()} onAddCaseFile={vi.fn()} onRemoveCaseFile={vi.fn()} onOpenCaseFile={vi.fn()}
        {...props}
      />
    </LanguageProvider>
  );
  const openDialog = (title = item.title) => screen.getByRole("dialog", { name: title });
  const tabOf = (dialog, name) => within(dialog).getByRole("tab", { name });
  const noteField = (dialog) => within(dialog).getByPlaceholderText(tr("caseNotes.memberNotePlaceholder"));

  it("shows Status, Timeline, Evidence and Safety as one labelled tab list with one panel showing", () => {
    render(view());
    const dialog = openDialog();
    const list = within(dialog).getByRole("tablist", { name: tr("mcases.tabsLabel") });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(tabNames);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false"]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
    const panels = [...dialog.querySelectorAll('[role="tabpanel"]')];
    expect(panels).toHaveLength(4);
    tabs.forEach((tab, index) => {
      expect(tab.getAttribute("aria-controls")).toBe(panels[index].id);
      expect(panels[index].getAttribute("aria-labelledby")).toBe(tab.id);
    });
    expect(new Set([...tabs, ...panels].map((element) => element.id)).size).toBe(8);
    expect(panels.map((panel) => panel.hidden)).toEqual([false, true, true, true]);

    // The compact summary stays above the tabs, outside every panel.
    const summary = within(dialog).getByRole("region", { name: tr("mcases.nextTitle") });
    expect(summary.closest('[role="tabpanel"]')).toBeNull();
    expect(summary.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const [index, name] of tabNames.entries()) {
      fireEvent.click(tabOf(dialog, name));
      expect(panels.map((panel) => panel.hidden)).toEqual(tabNames.map((_, at) => at !== index));
      expect(tabOf(dialog, name)).toHaveAttribute("aria-selected", "true");
      expect(summary).toBeVisible();
    }
    // Each part sits in its own panel.
    expect(within(panels[0]).getByRole("button", { name: tr("cases.saveCase"), hidden: true })).toBeInTheDocument();
    expect(within(panels[1]).getByPlaceholderText(tr("caseNotes.memberNotePlaceholder"))).toBeInTheDocument();
    expect(within(panels[2]).getByRole("heading", { name: tr("cases.documents"), hidden: true })).toBeInTheDocument();
    expect(within(panels[2]).getByRole("button", { name: tr("cases.exportPacket"), hidden: true })).toBeInTheDocument();
    // The packet's size limit stays beside the export it limits.
    expect(within(panels[2]).getByText(tr("cases.packetLimit").replace("{limit}", String(CASE_PACKET_LIMIT_MIB)))).toBeInTheDocument();
    expect(within(panels[3]).getByRole("heading", { name: tr("cases.retaliation.title") })).toBeInTheDocument();
  });

  it("offers no Safety tab where retaliation reports are not available", () => {
    render(view({ caseworkApi: null }));
    expect(within(openDialog()).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(tabNames.slice(0, 3));
  });

  it("moves focus with the arrow keys, Home and End, and selects on activation", () => {
    render(view());
    const dialog = openDialog();
    const [status, timeline, evidence, safety] = within(dialog).getAllByRole("tab");
    status.focus();
    const press = (key) => fireEvent.keyDown(document.activeElement, { key });
    press("ArrowRight");
    expect(timeline).toHaveFocus();
    // Focus moves alone: the shown panel changes when the tab is activated.
    expect(status).toHaveAttribute("aria-selected", "true");
    press("End");
    expect(safety).toHaveFocus();
    press("ArrowRight");
    expect(status).toHaveFocus();
    press("ArrowLeft");
    expect(safety).toHaveFocus();
    press("ArrowLeft");
    expect(evidence).toHaveFocus();
    press("Home");
    expect(status).toHaveFocus();
    expect(fireEvent.keyDown(status, { key: "ArrowDown" })).toBe(true);
    expect(status).toHaveFocus();
    fireEvent.click(evidence);
    expect(evidence).toHaveAttribute("aria-selected", "true");
    expect([status, timeline, evidence, safety].map((tab) => tab.tabIndex)).toEqual([-1, -1, 0, -1]);
  });

  it("keeps the Tab key inside the dialog on the controls of the shown panel", () => {
    render(view());
    const dialog = openDialog();
    const reachable = () => [...dialog.querySelectorAll("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])")]
      .filter((element) => element.tabIndex !== -1 && !element.closest("[hidden]"));
    for (const name of [tabNames[0], tabNames[2]]) {
      fireEvent.click(tabOf(dialog, name));
      const controls = reachable();
      controls[0].focus();
      fireEvent.keyDown(controls[0], { key: "Tab", shiftKey: true });
      expect(controls.at(-1)).toHaveFocus();
      expect(controls.at(-1).closest('[role="tabpanel"]')).toBe(within(dialog).getByRole("tabpanel", { name }));
      fireEvent.keyDown(controls.at(-1), { key: "Tab" });
      expect(controls[0]).toHaveFocus();
    }
  });

  it("keeps an unsaved note and retaliation report across tab switches and drops them with the case or sign-in", async () => {
    const { rerender } = render(view());
    let dialog = openDialog();
    fireEvent.click(tabOf(dialog, tabNames[1]));
    fireEvent.change(noteField(dialog), { target: { value: "Called HR, no answer yet" } });
    fireEvent.change(within(dialog).getByLabelText(tr("caseNotes.dateLabel")), { target: { value: "2026-08-02" } });
    fireEvent.click(tabOf(dialog, tabNames[3]));
    const person = () => within(openDialog()).getByLabelText(tr("cases.retaliation.person"));
    const action = () => within(openDialog()).getByLabelText(tr("cases.retaliation.action"));
    fireEvent.change(person(), { target: { value: "A supervisor" } });
    fireEvent.change(action(), { target: { value: "Hours cut without notice" } });
    for (const name of [tabNames[2], tabNames[0], tabNames[1]]) fireEvent.click(tabOf(dialog, name));
    expect(noteField(dialog)).toBeVisible();
    expect(noteField(dialog)).toHaveValue("Called HR, no answer yet");
    expect(within(dialog).getByLabelText(tr("caseNotes.dateLabel"))).toHaveValue("2026-08-02");
    fireEvent.click(tabOf(dialog, tabNames[3]));
    expect(person()).toHaveValue("A supervisor");
    expect(action()).toHaveValue("Hours cut without notice");

    // Another case opens on Status with nothing carried over.
    rerender(view({ focus: { caseId: second.id, nonce: 2 } }));
    dialog = await screen.findByRole("dialog", { name: second.title });
    expect(tabOf(dialog, tabNames[0])).toHaveAttribute("aria-selected", "true");
    expect(noteField(dialog)).toHaveValue("");
    expect(within(dialog).getByLabelText(tr("cases.retaliation.person"))).toHaveValue("");
    expect(within(dialog).getByLabelText(tr("cases.retaliation.action"))).toHaveValue("");

    // So does the same case after the sign-in or chapter changes.
    fireEvent.change(noteField(dialog), { target: { value: "Draft under the first sign-in" } });
    fireEvent.click(tabOf(dialog, tabNames[3]));
    fireEvent.change(within(dialog).getByLabelText(tr("cases.retaliation.person")), { target: { value: "Shift lead" } });
    for (const scope of [{ caseIntakeSessionKey: "replacement-session" }, { caseIntakeSessionKey: "replacement-session", caseIntakeEpoch: 1 }]) {
      rerender(view({ focus: { caseId: second.id, nonce: 2 }, ...scope }));
      dialog = openDialog(second.title);
      expect(tabOf(dialog, tabNames[0])).toHaveAttribute("aria-selected", "true");
      expect(noteField(dialog)).toHaveValue("");
      expect(within(dialog).getByLabelText(tr("cases.retaliation.person"))).toHaveValue("");
      fireEvent.change(noteField(dialog), { target: { value: "Draft under this scope" } });
    }
  });

  // With something typed it asks first: tests/member-case-drafts.test.jsx.
  it("closes an unused window at once from any tab, with no close check", () => {
    render(view());
    const dialog = openDialog();
    fireEvent.click(tabOf(dialog, tabNames[1]));
    fireEvent.click(within(dialog).getByRole("button", { name: tr("dialogs.close") }));
    expect(dialog).not.toHaveClass("app-dialog--close-feedback");
    expect(dialog.querySelector(".app-dialog__close-status")).toBeNull();
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cancels a running packet export when the window closes from another tab", async () => {
    const bytes = Promise.withResolvers();
    const onOpenCaseFile = vi.fn(() => bytes.promise);
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:packet") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    render(view({ onOpenCaseFile }));
    const dialog = openDialog();
    fireEvent.click(tabOf(dialog, tabNames[2]));
    fireEvent.click(within(dialog).getByRole("button", { name: tr("cases.exportPacket") }));
    await waitFor(() => expect(onOpenCaseFile).toHaveBeenCalledOnce());
    fireEvent.click(tabOf(dialog, tabNames[0]));
    fireEvent.click(within(dialog).getByRole("button", { name: tr("dialogs.close") }));
    await waitFor(() => expect(document.querySelector(".dialog-backdrop")).toHaveAttribute("data-state", "closing"));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    bytes.resolve(new Blob([new Uint8Array([1])]));
    await bytes.promise;
    await Promise.resolve();
    expect(download).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  // #15869: "yet" promised a date to a case that has ended.
  it.each([["active", "mcases.noDeadline"], ["resolved", "mcases.noDeadlineClosed"]])("says of a case that is %s and has no date that none is there, and promises one only while it is open", (status, words) => {
    const undated = { ...item, status, assignedSteward: "Rosa Delgado", stewardName: "Rosa Delgado", deadline: "Not set", deadlineValue: null };
    render(view({ data: { cases: [undated] }, caseworkApi: { getMyCaseManaged: vi.fn(async () => true) } }));
    const field = within(openDialog()).getByText(tr("cases.deadlineField"), { selector: ".case-step-managed span" }).closest("p");
    expect(field).toHaveTextContent(tr(words));
  });

  it("folds the full access text under one line that is reachable from every tab", () => {
    render(view());
    const dialog = openDialog();
    const summary = within(dialog).getByText(tr("mcases.accessOneLine"));
    for (const key of ["mcases.caseAccess", "mcases.accessSummary"]) expect(within(dialog).getByText(tr(key))).not.toBeVisible();
    const notice = within(dialog).getByText(tr("caseNotes.memberDocumentsHelp"));
    const details = notice.closest("details");
    const toggle = within(details).getByText(tr("mcases.accessDetails"));
    expect(toggle.tagName).toBe("SUMMARY");
    expect(details.open).toBe(false);
    expect(notice).not.toBeVisible();
    // The one above the tabs; the other is the note line's, on Timeline.
    expect([...dialog.querySelectorAll("details")].filter((fold) => !fold.closest('[role="tabpanel"]'))).toEqual([details]);
    expect(within(dialog).getAllByText(tr("caseNotes.memberDocumentsHelp"))).toHaveLength(1);
    // Above the tabs, so it comes before the note, upload, report and edit forms.
    const list = within(dialog).getByRole("tablist");
    for (const element of [summary, details]) {
      expect(element.closest('[role="tabpanel"]')).toBeNull();
      expect(element.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    for (const name of tabNames) {
      fireEvent.click(tabOf(dialog, name));
      expect(summary).toBeVisible();
      expect(toggle).toBeVisible();
    }
    details.open = true;
    expect(notice).toBeVisible();
    for (const key of ["mcases.caseAccess", "mcases.accessSummary"]) expect(within(details).getByText(tr(key))).toBeVisible();
    fireEvent.click(tabOf(dialog, tabNames[1]));
    expect(details.open).toBe(true);
    expect(notice).toBeVisible();
  });

  // #14592: the line above the tabs spoke for the
  // whole case while its fold held the document notice. Each write now has
  // its own readers named before it.
  it("names who sees the case above the tabs and who reads a note right before the note form", () => {
    render(view());
    const dialog = openDialog();
    const list = within(dialog).getByRole("tablist");
    const caseLine = within(dialog).getByText(tr("mcases.accessOneLine"));
    const documentsLine = within(dialog).getByText(tr("mcases.accessSummary"));
    expect(caseLine.closest('[role="tabpanel"]')).toBeNull();
    expect(caseLine.compareDocumentPosition(documentsLine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(caseLine.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const name of tabNames) {
      fireEvent.click(tabOf(dialog, name));
      expect(caseLine).toBeVisible();
    }
    const noteLine = within(dialog).getByText(tr("mcases.noteOneLine"));
    expect(noteLine.closest('[role="tabpanel"]')).toHaveAttribute("aria-labelledby", tabOf(dialog, tabNames[1]).id);
    fireEvent.click(tabOf(dialog, tabNames[0]));
    expect(noteLine).not.toBeVisible();
    fireEvent.click(tabOf(dialog, tabNames[1]));
    expect(noteLine).toBeVisible();
    const note = noteField(dialog);
    expect(noteLine.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note).toHaveAccessibleDescription(tr("mcases.noteOneLine"));
    // #15869: the whole text filled the screen before the field. It opens
    // under the sentence, before the field, and nothing of it is left out.
    const whole = within(dialog).getByText(tr("mcases.noteAccess"));
    expect(whole).not.toBeVisible();
    const fold = whole.closest("details");
    expect(fold.querySelector("summary")).toHaveTextContent(tr("caseNotes.noteReadersDetails"));
    expect(fold.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fold.open = true;
    expect(whole).toBeVisible();
  });

  // #14592: a packet failure that arrives while
  // the Evidence tab is hidden is announced above the tabs.
  it("announces a packet export failure outside the hidden Evidence panel and clears it", async () => {
    let bytes = Promise.withResolvers();
    const onOpenCaseFile = vi.fn(() => bytes.promise);
    render(view({ onOpenCaseFile }));
    const dialog = openDialog();
    const exportButton = () => within(dialog).getByRole("button", { name: tr("cases.exportPacket"), hidden: true });
    const detail = tr("cases.packetFileFailed").replace("{name}", item.files[0].filename);
    const announced = tr("mcases.packetAlert").replace("{reason}", detail);
    const start = async () => {
      fireEvent.click(tabOf(dialog, tabNames[2]));
      fireEvent.click(exportButton());
      await waitFor(() => expect(onOpenCaseFile).toHaveBeenCalled());
    };
    const fail = async () => {
      await act(async () => { bytes.reject(new Error("read refused")); await bytes.promise.catch(() => {}); });
      await waitFor(() => expect(exportButton()).toBeEnabled());
    };

    await start();
    fireEvent.click(tabOf(dialog, tabNames[1]));
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    await fail();
    const alert = within(dialog).getByRole("alert");
    expect(alert).toHaveTextContent(announced);
    expect(alert.closest('[role="tabpanel"]')).toBeNull();
    // It stays while the member moves between the other tabs.
    fireEvent.click(tabOf(dialog, tabNames[0]));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(announced);
    // Evidence keeps the error itself; opening it retires the announcement.
    fireEvent.click(tabOf(dialog, tabNames[2]));
    const shown = within(dialog).getAllByRole("alert");
    expect(shown).toHaveLength(1);
    expect(shown[0]).toHaveTextContent(detail);
    expect(shown[0]).not.toHaveTextContent(announced);
    expect(shown[0].closest('[role="tabpanel"]')).toBe(within(dialog).getByRole("tabpanel", { name: tabNames[2] }));
    fireEvent.click(tabOf(dialog, tabNames[1]));
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();

    // A failure seen on Evidence is not announced a second time elsewhere.
    onOpenCaseFile.mockClear();
    bytes = Promise.withResolvers();
    await start();
    await fail();
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(tabOf(dialog, tabNames[1]));
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();

    // A new export clears an announcement that is still showing.
    onOpenCaseFile.mockClear();
    bytes = Promise.withResolvers();
    await start();
    fireEvent.click(tabOf(dialog, tabNames[1]));
    await fail();
    expect(within(dialog).getByRole("alert")).toHaveTextContent(announced);
    onOpenCaseFile.mockClear();
    bytes = Promise.withResolvers();
    fireEvent.click(exportButton());
    await waitFor(() => expect(onOpenCaseFile).toHaveBeenCalled());
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("drops a packet failure announcement with the issue", async () => {
    const bytes = Promise.withResolvers();
    const onOpenCaseFile = vi.fn(() => bytes.promise);
    const { rerender } = render(view({ onOpenCaseFile }));
    const dialog = openDialog();
    fireEvent.click(tabOf(dialog, tabNames[2]));
    fireEvent.click(within(dialog).getByRole("button", { name: tr("cases.exportPacket") }));
    await waitFor(() => expect(onOpenCaseFile).toHaveBeenCalled());
    fireEvent.click(tabOf(dialog, tabNames[0]));
    await act(async () => { bytes.reject(new Error("read refused")); await bytes.promise.catch(() => {}); });
    expect(await within(dialog).findByRole("alert")).toBeVisible();
    rerender(view({ onOpenCaseFile, focus: { caseId: second.id, nonce: 2 } }));
    const next = await screen.findByRole("dialog", { name: second.title });
    expect(within(next).queryByRole("alert")).not.toBeInTheDocument();
  });

  // #14592: a removed Safety tab took its focus to
  // the page body.
  it("moves focus to the Status tab when the Safety tab that held it is removed", () => {
    const caseworkApi = retaliationApi();
    const { rerender } = render(view({ caseworkApi }));
    const dialog = openDialog();
    const safety = tabOf(dialog, tabNames[3]);
    fireEvent.click(safety);
    safety.focus();
    expect(safety).toHaveFocus();
    rerender(view({ caseworkApi: null }));
    expect(within(dialog).getAllByRole("tab")).toHaveLength(3);
    expect(tabOf(dialog, tabNames[0])).toHaveAttribute("aria-selected", "true");
    expect(tabOf(dialog, tabNames[0])).toHaveFocus();
  });

  it("moves focus to the Status tab when the Safety panel that held it is removed", async () => {
    const caseworkApi = retaliationApi();
    const { rerender } = render(view({ caseworkApi }));
    const dialog = openDialog();
    fireEvent.click(tabOf(dialog, tabNames[3]));
    const person = await within(dialog).findByLabelText(tr("cases.retaliation.person"));
    person.focus();
    expect(person).toHaveFocus();
    rerender(view({ caseworkApi: null }));
    expect(tabOf(dialog, tabNames[0])).toHaveFocus();
  });

  it("leaves focus where it is when Safety is removed while another control holds it", () => {
    const caseworkApi = retaliationApi();
    const { rerender } = render(view({ caseworkApi }));
    const dialog = openDialog();
    const safety = tabOf(dialog, tabNames[3]);
    safety.focus();
    const timeline = tabOf(dialog, tabNames[1]);
    fireEvent.click(timeline);
    timeline.focus();
    rerender(view({ caseworkApi: null }));
    expect(timeline).toHaveFocus();
    expect(timeline).toHaveAttribute("aria-selected", "true");
  });
});
