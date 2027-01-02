import { expectPendingFocus } from "./helpers/busyWriteFocus.js";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CasesView } from "../src/views/CasesView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { caseTabPanel } from "./helpers/case-dialog-tabs.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const item = { id: "case-1", reference: "GRV-1", title: "Schedule issue", type: "Scheduling", articles: "", status: "active", step: "Intake", deadlineValue: "2026-11-20", updates: [], files: [] };
const copy = {
  en: { save: "Save issue", saving: "Saving…", saved: "Saved", confirmation: "Issue saved.", step: "Step", deadline: "Deadline", status: "Status" },
  es: { save: "Guardar asunto", saving: "Guardando…", saved: "Guardado", confirmation: "Asunto guardado.", step: "Paso", deadline: "Plazo", status: "Estado" },
};

afterEach(() => { window.history.replaceState({}, "", "/"); });

function openCase(lang, onUpdateCase) {
  const props = { data: { cases: [item] }, onUpdateCase, focus: { caseId: item.id, nonce: 1 } };
  const view = render(<LanguageProvider lang={lang}><CasesView {...props} /></LanguageProvider>);
  return { ...view, dialog: caseTabPanel(screen.getByRole("dialog", { name: item.title }), copy[lang].status), props };
}

describe.each(["en", "es"])("member case save feedback (%s)", (lang) => {
  // A worker's issue carries no grievance step in this edition, so status and
  // deadline are the two editable fields.
  it.each(["deadline", "status"])("confirms success until the next %s edit", async (field) => {
    const onUpdateCase = vi.fn().mockResolvedValue(undefined);
    const { dialog } = openCase(lang, onUpdateCase);
    fireEvent.click(dialog.getByRole("button", { name: copy[lang].save }));
    expect(await dialog.findByText(SPOKEN)).toHaveTextContent(copy[lang].confirmation);
    expect(dialog.getByRole("button", { name: copy[lang].saved })).toBeInTheDocument();
    expect(onUpdateCase).toHaveBeenCalledExactlyOnceWith(item.id, { status: "active", deadline: "2026-11-20" });
    fireEvent.change(dialog.getByLabelText(copy[lang][field]), { target: { value: { step: "Investigation", deadline: "2026-11-25", status: "resolved" }[field] } });
    expect(dialog.queryByText(SPOKEN)).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: copy[lang].save })).toBeEnabled();
  });

  it("keeps the existing error and draft on failure and confirms a successful retry", async () => {
    const onUpdateCase = vi.fn().mockRejectedValueOnce(new Error("private driver error")).mockResolvedValue(undefined);
    const { dialog } = openCase(lang, onUpdateCase);
    fireEvent.change(dialog.getByLabelText(copy[lang].deadline), { target: { value: "2026-11-25" } });
    fireEvent.click(dialog.getByRole("button", { name: copy[lang].save }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(catalogue[lang]["toast.saveFailed"]);
    expect(dialog.queryByText("private driver error")).not.toBeInTheDocument();
    expect(dialog.getByLabelText(copy[lang].deadline)).toHaveValue("2026-11-25");
    expect(dialog.queryByText(SPOKEN)).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: copy[lang].save }));
    expect(await dialog.findByText(SPOKEN)).toHaveTextContent(copy[lang].confirmation);
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not mark an edit made during a pending save as saved", async () => {
    let resolveSave;
    const onUpdateCase = vi.fn(() => new Promise((resolve) => { resolveSave = resolve; }));
    const { dialog } = openCase(lang, onUpdateCase);
    fireEvent.click(dialog.getByRole("button", { name: copy[lang].save }));
    expect((dialog.getByRole("button", { name: copy[lang].saving })).closest('[aria-disabled="true"]')).not.toBeNull();
    await expectPendingFocus(dialog.getByRole("button", { name: copy[lang].saving }));
    fireEvent.change(dialog.getByLabelText(copy[lang].deadline), { target: { value: "2026-11-26" } });
    await act(async () => resolveSave());
    expect(dialog.queryByText(SPOKEN)).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: copy[lang].save })).toBeEnabled();
  });

  it("keeps later edits when the saved case refreshes", async () => {
    let confirmSave;
    const onUpdateCase = vi.fn(() => new Promise((resolve) => { confirmSave = resolve; }));
    const caseworkApi = { getCaseProcedure: vi.fn().mockResolvedValue(null), getMyCaseManaged: vi.fn().mockResolvedValue(false) };
    const props = { onUpdateCase, caseworkApi, focus: { caseId: item.id, nonce: 1 } };
    const view = (row) => <LanguageProvider lang={lang}><CasesView {...props} data={{ cases: [row] }} /></LanguageProvider>;
    const { rerender } = render(view(item));
    const dialog = caseTabPanel(screen.getByRole("dialog", { name: item.title }), copy[lang].status);
    fireEvent.change(await dialog.findByLabelText(copy[lang].deadline), { target: { value: "2026-11-26" } });
    fireEvent.click(dialog.getByRole("button", { name: copy[lang].save }));
    fireEvent.change(dialog.getByLabelText(copy[lang].deadline), { target: { value: "2026-11-27" } });
    fireEvent.change(dialog.getByLabelText(copy[lang].status), { target: { value: "resolved" } });

    rerender(view({ ...item, deadline: "Nov 26, 2026", deadlineValue: "2026-11-26" }));
    await act(async () => confirmSave());

    expect(await dialog.findByLabelText(copy[lang].deadline)).toHaveValue("2026-11-27");
    expect(dialog.getByLabelText(copy[lang].status)).toHaveValue("resolved");
    expect(dialog.getByRole("button", { name: copy[lang].save })).toBeEnabled();
    expect(dialog.queryByText(copy[lang].confirmation)).not.toBeInTheDocument();
  });
});

// BUG-UG-MEMBER-CAN-RESOLVE-OWN-CASE-AND-MOVE-ITS-DEADLINE-20261110:
// a case a steward or coordinator holds is moved by them, so the member reads
// its status and deadline; update_my_member_case refuses the member's edit.
describe.each(["en", "es"])("member case window on an assigned case (%s)", (lang) => {
  const assigned = { ...item, id: "case-2", title: "Overtime issue", deadline: lang === "es" ? "27 nov 2026" : "Nov 27, 2026", deadlineValue: "2026-11-27", stewardName: "Juan Nolan", coordinatorName: "Abena Owusu" };
  const tr = (key) => catalogue[lang][key];
  const emptyDetails = vi.fn().mockResolvedValue({ description: null, incidentDate: null, remedySought: null, filingStatus: null });

  async function openAssigned(loadCaseDetails = emptyDetails) {
    const onUpdateCase = vi.fn();
    render(<LanguageProvider lang={lang}><CasesView data={{ cases: [assigned] }} onUpdateCase={onUpdateCase} loadCaseDetails={loadCaseDetails} focus={{ caseId: assigned.id, nonce: 1 }} /></LanguageProvider>);
    const dialog = caseTabPanel(screen.getByRole("dialog", { name: assigned.title }), copy[lang].status);
    await act(async () => {});
    return { dialog, onUpdateCase };
  }

  it("shows status and deadline as text with no select, date input or save button", async () => {
    const { dialog, onUpdateCase } = await openAssigned();
    expect(dialog.getByText(copy[lang].status)).toBeInTheDocument();
    expect(dialog.getByText(tr("cases.statusActive"))).toBeInTheDocument();
    expect(dialog.getByText(copy[lang].deadline)).toBeInTheDocument();
    expect(dialog.getByText(assigned.deadline)).toBeInTheDocument();
    expect(dialog.getByText(tr("cases.managedByRepresentative"))).toBeInTheDocument();
    expect(dialog.queryByLabelText(copy[lang].status)).not.toBeInTheDocument();
    expect(dialog.queryByLabelText(copy[lang].deadline)).not.toBeInTheDocument();
    expect(dialog.queryByLabelText(copy[lang].step)).not.toBeInTheDocument();
    expect(dialog.queryByRole("combobox")).not.toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: copy[lang].save })).not.toBeInTheDocument();
    expect(onUpdateCase).not.toHaveBeenCalled();
  });

  it("shows no Issue details block when all four details are empty", async () => {
    const { dialog } = await openAssigned();
    expect(emptyDetails).toHaveBeenCalledWith(assigned.id);
    expect(dialog.queryByText(tr("caseIntake.detailsTitle"))).not.toBeInTheDocument();
    expect(dialog.queryByText(tr("caseIntake.notRecorded"))).not.toBeInTheDocument();
  });

  it("shows recorded details and marks only the empty ones not recorded", async () => {
    const { dialog } = await openAssigned(vi.fn().mockResolvedValue({ description: "Ordered to stay past the Article 9 cap.", incidentDate: null, remedySought: "Pay for the extra hours", filingStatus: null }));
    expect(await dialog.findByText(tr("caseIntake.detailsTitle"))).toBeInTheDocument();
    expect(dialog.getByText("Ordered to stay past the Article 9 cap.")).toBeInTheDocument();
    expect(dialog.getAllByText(tr("caseIntake.notRecorded"))).toHaveLength(2);
  });
});

// An assignment the member's row carries by account
// only (no stamped name) is read-only too; the server answers for it.
describe.each(["en", "es"])("member case window on an account-only assignment (%s)", (lang) => {

  it("shows read-only status and deadline once the server says the case is managed, and keeps the form when it says not", async () => {
    const tr = (key) => catalogue[lang][key];
    const openWith = async (managed) => {
      const caseworkApi = { getMyCaseManaged: vi.fn().mockResolvedValue(managed) };
      const view = render(<LanguageProvider lang={lang}><CasesView data={{ cases: [item] }} onUpdateCase={vi.fn()} caseworkApi={caseworkApi} focus={{ caseId: item.id, nonce: 1 }} /></LanguageProvider>);
      await act(async () => {});
      expect(caseworkApi.getMyCaseManaged).toHaveBeenCalledWith(item.id);
      return { view, dialog: caseTabPanel(screen.getByRole("dialog", { name: item.title }), copy[lang].status) };
    };
    const managed = await openWith(true);
    expect(managed.dialog.getByText(tr("cases.managedByRepresentative"))).toBeInTheDocument();
    expect(managed.dialog.queryByRole("button", { name: copy[lang].save })).not.toBeInTheDocument();
    expect(managed.dialog.queryByLabelText(copy[lang].status)).not.toBeInTheDocument();
    managed.view.unmount();
    const open = await openWith(false);
    expect(open.dialog.getByRole("button", { name: copy[lang].save })).toBeInTheDocument();
    expect(open.dialog.getByLabelText(copy[lang].status)).toBeInTheDocument();
  });
  it.each(["getMyCaseManaged"])("keeps the case read-only until a failed %s read can be retried", async (read) => {
    let finishRetry;
    const caseworkApi = {
      getCaseProcedure: vi.fn().mockResolvedValue(null),
      getMyCaseManaged: vi.fn().mockResolvedValue(read === "getMyCaseManaged"),
    };
    caseworkApi[read].mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(() => new Promise((resolve) => { finishRetry = resolve; }));
    render(<LanguageProvider lang={lang}><CasesView data={{ cases: [item] }} onUpdateCase={vi.fn()} caseworkApi={caseworkApi} focus={{ caseId: item.id, nonce: 1 }} /></LanguageProvider>);
    const dialog = caseTabPanel(screen.getByRole("dialog", { name: item.title }), copy[lang].status);
    expect(await dialog.findByRole("alert")).toHaveTextContent(lang === "es"
      ? "No se pudieron comprobar todos los datos de edición de este asunto."
      : "We couldn't check all the editing details for this issue.");
    expect(dialog.getByText(copy[lang].status)).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: copy[lang].save })).not.toBeInTheDocument();
    expect(dialog.queryByText(catalogue[lang]["cases.managedByRepresentative"])).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: catalogue[lang]["app.tryAgain"] }));
    expect(dialog.getByRole("button", { name: catalogue[lang]["app.tryingAgain"] }).closest("[aria-busy=true]")).not.toBeNull();
    expect(dialog.queryByRole("button", { name: copy[lang].save })).not.toBeInTheDocument();
    await act(async () => {});
    await act(async () => finishRetry(read === "getMyCaseManaged" ? true : null));
    if (read === "getMyCaseManaged") {
      expect(await dialog.findByText(catalogue[lang]["cases.managedByRepresentative"])).toBeInTheDocument();
      expect(dialog.queryByRole("button", { name: copy[lang].save })).not.toBeInTheDocument();
    } else {
      expect(await dialog.findByRole("button", { name: copy[lang].save })).toBeInTheDocument();
    }
    expect(caseworkApi[read]).toHaveBeenCalledTimes(2);
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
  });
});
