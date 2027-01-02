import { expectHeldWriteFocus, expectPendingFocus } from "./helpers/busyWriteFocus.js";
// REQ-UG-STEWARD-CASE-STEP-DEADLINE-AND-TITLE-CONTROLS-20261006:
// the case tools rename a case and keep the deadline editor, and a steward
// keeps private dated reminders that can be attached to a case later.
// Union Ground issues have no grievance step to edit.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { StewardPrivateReminders } from "../src/components/StewardPrivateReminders.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { openCaseToolsForm, openCaseToolsTab } from "./helpers/caseToolsTabs.js";
import { listArchivedStewardPrivateReminders, renameCaseworkCase, saveStewardPrivateReminder, setStewardPrivateReminderArchived } from "../src/lib/caseworkApi.js";
import { t } from "../src/lib/i18n.js";
import { caseworkDeadlinesCatalogue } from "../src/lib/i18n/caseworkDeadlines.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const caseData = {
  scope: { id: "case-1", organization_id: "org-1", chapter_id: "ch-1", title: "On March 3 my supervisor told me", step: "Intake", status: "active", is_restricted: false },
  strength: [], deadlines: [], checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [],
};

function panelApi(overrides = {}) {
  return { loadCaseworkCase: vi.fn().mockResolvedValue(caseData), renameCase: vi.fn().mockResolvedValue({ changed: true }), ...overrides };
}

function wrap(node, lang = "en") {
  return render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
}

describe("case rename in the case tools", () => {
  it("shows the current title and sends the trimmed new title with a closed reason", async () => {
    const api = panelApi();
    const onChanged = vi.fn().mockResolvedValue(undefined);
    wrap(<CaseworkOperationsPanel caseId="case-1" api={api} onChanged={onChanged} />);
    const section = (await screen.findByRole("heading", { name: "Issue title" })).closest("article");
    expect(within(section).getByText("On March 3 my supervisor told me")).toBeInTheDocument();
    openCaseToolsForm("Change the title", section);
    fireEvent.change(within(section).getByLabelText("New title"), { target: { value: "  Lift #4 overtime denial  " } });
    fireEvent.change(within(section).getByLabelText("Why rename"), { target: { value: "member_request" } });
    fireEvent.click(within(section).getByRole("button", { name: "Rename issue" }));
    await waitFor(() => expect(api.renameCase).toHaveBeenCalledWith("case-1", "Lift #4 overtime denial", "member_request"));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  it("offers no rename control without the rename route, and speaks Spanish", async () => {
    const { unmount } = wrap(<CaseworkOperationsPanel caseId="case-1" api={panelApi({ renameCase: undefined })} />);
    await screen.findByText("Issue tools");
    expect(screen.queryByRole("heading", { name: "Issue title" })).toBeNull();
    unmount();
    wrap(<CaseworkOperationsPanel caseId="case-1" api={panelApi()} />, "es");
    const section = (await screen.findByRole("heading", { name: "Título del asunto" })).closest("article");
    openCaseToolsForm("Cambiar el título", section);
    expect(within(section).getByRole("button", { name: "Cambiar título" })).toBeInTheDocument();
    expect(within(section).getByRole("option", { name: "Lo pidió el trabajador" })).toBeInTheDocument();
  });

  // Union Ground issues have no grievance step: the case tools offer no
  // step editor or step focus target, while the title and deadline tools stay.
  it("offers no step editor or step focus target", async () => {
    const { container } = wrap(<CaseworkOperationsPanel caseId="case-1" api={panelApi()} />);
    expect(await screen.findByRole("heading", { name: "Issue title" })).toBeInTheDocument();
    await openCaseToolsTab("steps", container);
    expect(screen.getByRole("heading", { name: "Deadline center" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Step progression" })).toBeNull();
    expect(container.querySelector("#casework-step-case-1")).toBeNull();
    expect(screen.queryByRole("button", { name: /advance|next step/i })).toBeNull();
  });
});

describe("caseworkApi rename and private reminder routes", () => {
  it("calls the audited RPCs with trimmed text", async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: [], error: null }) };
    await renameCaseworkCase(client, "case-1", "  New title ", "clearer_title");
    expect(client.rpc).toHaveBeenCalledWith("casework_rename_case", { p_case_id: "case-1", p_title: "New title", p_reason: "clearer_title" });
    await saveStewardPrivateReminder(client, { title: " File by Oct 16 ", remindOn: "2026-10-16" });
    expect(client.rpc).toHaveBeenCalledWith("steward_save_private_reminder", { p_title: "File by Oct 16", p_remind_on: "2026-10-16", p_case_id: null });
  });
});

const reminder = { id: "r-1", title: "Grievance filing window closes", remindOn: "2026-10-16", caseId: null, caseReference: null };

function reminderApi(overrides = {}) {
  return {
    listPrivateReminders: vi.fn().mockResolvedValue([reminder]),
    savePrivateReminder: vi.fn().mockResolvedValue([reminder, { ...reminder, id: "r-2", title: "Call the member" }]),
    attachPrivateReminder: vi.fn().mockResolvedValue([{ ...reminder, caseId: "case-1", caseReference: "GR-2026-87243" }]),
    archivePrivateReminder: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

const cases = [{ id: "case-1", reference: "GR-2026-87243", title: "Lift #4" }];

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function submitReminder() {
  fireEvent.change(screen.getByLabelText("What to remember"), { target: { value: reminder.title } });
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: reminder.remindOn } });
  fireEvent.click(screen.getByRole("button", { name: "Save reminder" }));
}

describe("steward private reminders", () => {
  it.each(["resolve", "reject"])("locks the submitted draft until a deferred save %ss", async (settle) => {
    const save = deferred();
    const api = reminderApi({ savePrivateReminder: vi.fn(() => save.promise) });
    wrap(<StewardPrivateReminders api={api} />);
    await screen.findByText(reminder.title);
    submitReminder();
    const title = screen.getByLabelText("What to remember");
    const date = screen.getByLabelText("Date");
    expect((title).closest('[aria-disabled="true"]')).not.toBeNull();
    await expectPendingFocus(title);
    expect((date).closest('[aria-disabled="true"]')).not.toBeNull();
    expect(api.savePrivateReminder).toHaveBeenCalledWith({ title: reminder.title, remindOn: reminder.remindOn });
    await act(async () => save[settle](settle === "resolve" ? [reminder] : new Error("offline")));
    expect(title).toBeEnabled();
    expect(date).toBeEnabled();
    expect(title).toHaveValue(settle === "resolve" ? "" : reminder.title);
    expect(date).toHaveValue(settle === "resolve" ? "" : reminder.remindOn);
  });

  it.each(["resolve", "reject"])("keeps a confirmed save when the initial read later %ss", async (settle) => {
    const read = deferred();
    const api = reminderApi({ listPrivateReminders: vi.fn(() => read.promise), savePrivateReminder: vi.fn().mockResolvedValue([reminder]) });
    wrap(<StewardPrivateReminders api={api} />);
    submitReminder();
    await screen.findByText(reminder.title);
    await act(async () => read[settle](settle === "resolve" ? [] : new Error("old read")));
    expect(screen.getByText(reminder.title)).toBeInTheDocument();
    expect(screen.queryByText("No private reminders yet.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("does not restore a deleted row from a retry started during the deletion", async () => {
    const deletion = deferred(), retry = deferred();
    const view = wrap(<StewardPrivateReminders api={reminderApi()} />);
    await screen.findByText(reminder.title);
    const api = reminderApi({ listPrivateReminders: vi.fn().mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(() => retry.promise), archivePrivateReminder: vi.fn(() => deletion.promise) });
    view.rerender(<LanguageProvider lang="en"><StewardPrivateReminders api={api} /></LanguageProvider>);
    await screen.findByRole("button", { name: "Try again" });
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => deletion.resolve([]));
    expect(screen.getByText("No private reminders yet.")).toBeInTheDocument();
    await act(async () => retry.resolve([reminder]));
    expect(screen.queryByText(reminder.title)).toBeNull();
  });

  it("keeps the newer retry when overlapping retries finish in reverse order", async () => {
    const first = deferred(), second = deferred();
    const api = reminderApi({ listPrivateReminders: vi.fn().mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise) });
    wrap(<StewardPrivateReminders api={api} />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    act(() => { fireEvent.click(retry); fireEvent.click(retry); });
    expect(api.listPrivateReminders).toHaveBeenCalledTimes(3);
    await act(async () => second.resolve([reminder]));
    await act(async () => first.resolve([]));
    expect(screen.getByText(reminder.title)).toBeInTheDocument();
  });

  it("rejects extended years in the form and accepts supported endpoint dates", () => {
    wrap(<StewardPrivateReminders api={reminderApi({ listPrivateReminders: () => new Promise(() => {}) })} />);
    const date = screen.getByLabelText("Date");
    for (const value of ["0001-01-01", "9999-12-31"]) {
      fireEvent.change(date, { target: { value } });
      expect(date.checkValidity()).toBe(true);
    }
    fireEvent.change(date, { target: { value: "10000-01-01" } });
    expect(date.checkValidity()).toBe(false);
  });

  it.each(["10000-01-01", "infinity", "-infinity", "0000-01-01", "2026-02-30", null])("keeps legacy unsupported date %s deletable after load", async (remindOn) => {
    const api = reminderApi({ listPrivateReminders: vi.fn().mockResolvedValue([{ ...reminder, remindOn }]) });
    wrap(<StewardPrivateReminders api={api} />);
    expect(await screen.findByText(reminder.title)).toBeInTheDocument();
    expect(screen.getByText("Date unavailable")).toBeInTheDocument();
    await expectHeldWriteFocus(api.archivePrivateReminder, screen.getByRole("button", { name: "Archive" }));
    expect(await screen.findByText("No private reminders yet.")).toBeInTheDocument();
    expect(api.archivePrivateReminder).toHaveBeenCalledWith(reminder.id);
  });

  it("records a dated reminder before a case exists", async () => {
    const api = reminderApi();
    const onNotice = vi.fn();
    wrap(<StewardPrivateReminders api={api} caseOptions={cases} onNotice={onNotice} />);
    expect(await screen.findByText("Grievance filing window closes")).toBeInTheDocument();
    expect(screen.getByText("Oct 16, 2026")).toBeInTheDocument();
    expect(screen.getByText(/Only you see these/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("What to remember"), { target: { value: " Call the member " } });
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-10-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save reminder" }));
    await waitFor(() => expect(api.savePrivateReminder).toHaveBeenCalledWith({ title: "Call the member", remindOn: "2026-10-20" }));
    expect(await screen.findByText("Call the member")).toBeInTheDocument();
    const form = screen.getByRole("button", { name: "Save reminder" }).closest("form");
    expect(within(form).getByText(SPOKEN)).toHaveTextContent("Private reminders updated.");
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("attaches a reminder to a case once one is opened, and deletes", async () => {
    const api = reminderApi();
    wrap(<StewardPrivateReminders api={api} caseOptions={cases} />);
    await screen.findByText("Grievance filing window closes");
    fireEvent.change(screen.getByLabelText("Attach to issue"), { target: { value: "case-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Attach" }));
    await waitFor(() => expect(api.attachPrivateReminder).toHaveBeenCalledWith("r-1", "case-1"));
    expect(await screen.findByText("Attached to GR-2026-87243")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(api.archivePrivateReminder).toHaveBeenCalledWith("r-1"));
    expect(await screen.findByText("No private reminders yet.")).toBeInTheDocument();
  });

  it.each(["en", "es"])("confirms the attachment on the affected reminder in %s", async (lang) => {
    const label = (key) => caseworkDeadlinesCatalogue[lang][`caseworkDeadlines.private.${key}`];
    const other = { ...reminder, id: "r-2", title: "Another reminder" };
    const api = reminderApi({
      listPrivateReminders: vi.fn().mockResolvedValue([reminder, other]),
      attachPrivateReminder: vi.fn().mockResolvedValue([
        { ...reminder, caseId: "case-1", caseReference: "GR-2026-87243" }, other,
      ]),
    });
    const onNotice = vi.fn();
    wrap(<StewardPrivateReminders api={api} caseOptions={cases} onNotice={onNotice} />, lang);
    const row = within((await screen.findByText(reminder.title)).closest("li"));
    fireEvent.change(row.getByLabelText(label("caseLabel")), { target: { value: "case-1" } });
    fireEvent.click(row.getByRole("button", { name: label("attach") }));

    const receipt = await row.findByText(label("saved"));
    expect(receipt.closest("[aria-live='polite']")).toBeInTheDocument();
    expect(row.getByText(/GR-2026-87243/)).toBeInTheDocument();
    expect(screen.getAllByText(label("saved"))).toEqual([receipt]);
    expect(onNotice).not.toHaveBeenCalled();
    expect(api.attachPrivateReminder).toHaveBeenCalledExactlyOnceWith("r-1", "case-1");
  });

  it.each([["en", true], ["es", false]])("confirms deletion where the reminder was in %s (other rows: %s)", async (lang, hasOthers) => {
    const label = (key) => caseworkDeadlinesCatalogue[lang][`caseworkDeadlines.private.${key}`];
    const others = hasOthers ? [
      { ...reminder, id: "earlier", title: "Earlier reminder" },
      { ...reminder, id: "later", title: "Later reminder" },
    ] : [];
    const api = reminderApi({
      listPrivateReminders: vi.fn().mockResolvedValue(hasOthers ? [others[0], reminder, others[1]] : [reminder]),
      archivePrivateReminder: vi.fn().mockResolvedValue(others),
    });
    const onNotice = vi.fn();
    wrap(<StewardPrivateReminders api={api} onNotice={onNotice} />, lang);
    const row = (await screen.findByText(reminder.title)).closest("li");
    const status = row.querySelector('[aria-live="polite"][aria-atomic="true"]');
    expect(status).not.toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: label("archive") }));

    const receipt = await screen.findByText(label("saved"));
    expect(receipt.closest("[aria-live='polite']")).toBe(status);
    expect(screen.getAllByRole("listitem").indexOf(row)).toBe(hasOthers ? 1 : 0);
    expect(screen.queryByText(reminder.title)).not.toBeInTheDocument();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();
    expect(api.archivePrivateReminder).toHaveBeenCalledExactlyOnceWith(reminder.id);
    if (!hasOthers) expect(screen.getByText(label("empty"))).toBeInTheDocument();
  });

  it.each([
    ["en", "Could not attach this reminder.", "Could not confirm that this reminder was archived.", "Check reminders"],
    ["es", "No se pudo vincular este recordatorio.", "No pudimos confirmar que se archivó este recordatorio.", "Revisar recordatorios"],
  ])("reports the row action and keeps reminders available after a refusal or lost reply (%s)", async (lang, attachError, deleteError, check) => {
    const label = (key) => caseworkDeadlinesCatalogue[lang][`caseworkDeadlines.private.${key}`];
    const api = reminderApi({
      attachPrivateReminder: vi.fn().mockRejectedValue({ code: "42501", message: "raw policy failure" }),
      archivePrivateReminder: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    });
    wrap(<StewardPrivateReminders api={api} caseOptions={cases} />, lang);
    const row = (await screen.findByText(reminder.title)).closest("li");
    const field = within(row).getByLabelText(label("caseLabel"));
    const attachButton = within(row).getByRole("button", { name: label("attach") });
    fireEvent.change(field, { target: { value: "case-1" } });
    fireEvent.click(attachButton);
    const attachForm = attachButton.closest("form");
    const refusal = await within(attachForm).findByRole("alert");
    expect(refusal).toHaveTextContent(attachError);
    expect(refusal).toHaveTextContent(t(lang, "rpcError.notPermitted"));
    expect(refusal).not.toHaveTextContent("raw policy failure");
    expect(field).toHaveValue("case-1");
    expect(api.listPrivateReminders).toHaveBeenCalledTimes(1);

    const deleteButton = within(row).getByRole("button", { name: label("archive") });
    fireEvent.click(deleteButton);
    const warning = await within(row).findByRole("alert");
    expect(warning).toHaveTextContent(deleteError);
    expect(warning).not.toHaveTextContent("Failed to fetch");
    expect(screen.queryByText(label("unavailable"), { exact: false })).toBeNull();
    const addForm = screen.getByRole("button", { name: label("add") }).closest("form");
    expect(addForm.querySelector('[aria-live="polite"][aria-atomic="true"]')).toBeEmptyDOMElement();
    expect(row).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: check }));
    await waitFor(() => expect(within(row).queryByRole("alert")).toBeNull());
    expect(api.listPrivateReminders).toHaveBeenCalledTimes(2);
    expect(api.archivePrivateReminder).toHaveBeenCalledTimes(1);
    expect(screen.getByText(reminder.title)).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: check })).toBeNull();
  });

  it.each([
    ["en", "Archive", "This reminder is no longer available.", "Check reminders"],
    ["es", "Archivar", "Este recordatorio ya no está disponible.", "Revisar recordatorios"],
  ])("can refresh a definite row refusal without repeating the write (%s)", async (lang, remove, unavailable, check) => {
    const api = reminderApi({
      listPrivateReminders: vi.fn().mockResolvedValueOnce([reminder]).mockResolvedValueOnce([]),
      archivePrivateReminder: vi.fn().mockRejectedValue({ code: "P0002", message: "reminder not found" }),
    });
    wrap(<StewardPrivateReminders api={api} />, lang);
    const row = (await screen.findByText(reminder.title)).closest("li");
    fireEvent.click(within(row).getByRole("button", { name: remove }));
    expect(await within(row).findByRole("alert")).toHaveTextContent(unavailable);
    fireEvent.click(within(row).getByRole("button", { name: check }));
    await waitFor(() => expect(row).not.toBeInTheDocument());
    expect(api.listPrivateReminders).toHaveBeenCalledTimes(2);
    expect(api.archivePrivateReminder).toHaveBeenCalledTimes(1);
  });

  it("keeps the row alert when checking fails, and clears it when a later check succeeds", async () => {
    const api = reminderApi({
      listPrivateReminders: vi.fn().mockResolvedValueOnce([reminder]).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([reminder]),
      archivePrivateReminder: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    });
    wrap(<StewardPrivateReminders api={api} />);
    const row = (await screen.findByText(reminder.title)).closest("li");
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
    await within(row).findByRole("alert");
    fireEvent.click(within(row).getByRole("button", { name: "Check reminders" }));
    await screen.findByText("Your private reminders could not be loaded.", { exact: false });
    expect(within(row).getByRole("alert")).toHaveTextContent("Could not confirm that this reminder was archived.");
    fireEvent.click(within(row).getByRole("button", { name: "Check reminders" }));
    await waitFor(() => expect(within(row).queryByRole("alert")).toBeNull());
    expect(api.archivePrivateReminder).toHaveBeenCalledTimes(1);
  });

  it("keeps a fresh row failure when an earlier check succeeds", async () => {
    const check = deferred();
    const api = reminderApi({
      listPrivateReminders: vi.fn().mockResolvedValueOnce([reminder]).mockReturnValueOnce(check.promise),
      archivePrivateReminder: vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValueOnce({ code: "P0002" }),
    });
    wrap(<StewardPrivateReminders api={api} />);
    const row = (await screen.findByText(reminder.title)).closest("li");
    const remove = within(row).getByRole("button", { name: "Archive" });
    fireEvent.click(remove);
    await within(row).findByText(/Could not confirm/);
    fireEvent.click(within(row).getByRole("button", { name: "Check reminders" }));
    fireEvent.click(remove);
    await within(row).findByText(/This reminder is no longer available/);
    await act(async () => check.resolve([reminder]));
    expect(within(row).getByRole("alert")).toHaveTextContent("This reminder is no longer available.");
  });

  it("shows the bare action headline for an unknown row refusal without a desk notice", async () => {
    const api = reminderApi({ archivePrivateReminder: vi.fn().mockRejectedValue({ code: "22023", message: "raw validation error" }) });
    const onNotice = vi.fn();
    wrap(<StewardPrivateReminders api={api} onNotice={onNotice} />);
    const row = (await screen.findByText(reminder.title)).closest("li");
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
    expect(await within(row).findByRole("alert")).toHaveTextContent(/^Could not archive this reminder\.$/);
    expect(onNotice).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject"])("ignores a row write that %ss after the reminder workspace changes", async (settle) => {
    const deletion = deferred();
    const oldApi = reminderApi({ archivePrivateReminder: vi.fn(() => deletion.promise) });
    const view = wrap(<StewardPrivateReminders api={oldApi} />);
    const original = (await screen.findByText(reminder.title)).closest("li");
    fireEvent.click(within(original).getByRole("button", { name: "Archive" }));

    const freshRow = { ...reminder, title: "Reminder in the reopened workspace" };
    const nextApi = reminderApi({ listPrivateReminders: vi.fn().mockResolvedValue([freshRow]) });
    view.rerender(<LanguageProvider lang="en"><StewardPrivateReminders api={nextApi} /></LanguageProvider>);
    await screen.findByText(freshRow.title);
    await act(async () => deletion[settle](settle === "resolve" ? [] : new TypeError("Failed to fetch")));
    expect(screen.getByText(freshRow.title)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Your private reminders could not be loaded.")).toBeNull();
  });

  it("says a failed read failed instead of showing an empty list, in Spanish too", async () => {
    const api = reminderApi({ listPrivateReminders: vi.fn().mockRejectedValue(new Error("boom")) });
    wrap(<StewardPrivateReminders api={api} />, "es");
    expect(await screen.findByText(/No se pudieron cargar tus recordatorios privados/)).toBeInTheDocument();
    expect(screen.queryByText("Aún no hay recordatorios privados.")).toBeNull();
    expect(screen.getByRole("button", { name: "Intentar de nuevo" })).toBeInTheDocument();
  });

  describe.each([
    ["en", "What to remember", "Date", "Save reminder", "Check reminders"],
    ["es", "Qué recordar", "Fecha", "Guardar recordatorio", "Revisar recordatorios"],
  ])("explains private reminder save outcomes in %s", (lang, titleLabel, dateLabel, saveLabel, checkLabel) => {
    const unknownEn = "We couldn’t confirm that the reminder was saved. Check your reminders before trying again.";
    const unknownEs = "No pudimos confirmar que se guardó el recordatorio. Revisa tus recordatorios antes de volver a intentarlo.";
    const accessEn = "Your current access does not allow you to save a private reminder here.";
    const accessEs = "Tu acceso actual no te permite guardar un recordatorio privado aquí.";
    it.each([
      [0, "", "Failed to fetch", unknownEn, unknownEs],
      [429, "", "Too Many Requests", unknownEn, unknownEs],
      [503, "PGRST000", "Database unavailable", unknownEn, unknownEs],
      [403, "42501", "chapter staff role required", accessEn, accessEs],
      [403, "42501", "platform organization is private", accessEn, accessEs],
      [400, "22023", "reminder title must be 1 to 200 characters", "Use 1 to 200 characters in the reminder title. Remove any tabs or line breaks.", "Usa de 1 a 200 caracteres en el título del recordatorio. Quita las tabulaciones y los saltos de línea."],
      [400, "22023", "reminder date must be between 0001-01-01 and 9999-12-31", "Choose a valid date for the reminder.", "Elige una fecha válida para el recordatorio."],
      [413, "54000", "a steward keeps at most 200 private reminders", "You can keep up to 200 private reminders. Archive one before saving another.", "Puedes guardar hasta 200 recordatorios privados. Archiva uno antes de guardar otro."],
    ])("explains HTTP %s (%s: %s)", async (status, code, message, english, spanish) => {
      const rpc = vi.fn().mockResolvedValue({ data: null, status, error: { code, message } });
      const draft = { ...reminder, id: "saved-reminder", title: "Call the member", remindOn: "2026-10-20" };
      const api = reminderApi({
        listPrivateReminders: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([draft]),
        savePrivateReminder: (fields) => saveStewardPrivateReminder({ rpc }, fields),
      });
      wrap(<StewardPrivateReminders api={api} />, lang);
      const title = screen.getByLabelText(titleLabel);
      const date = screen.getByLabelText(dateLabel);
      const save = screen.getByRole("button", { name: saveLabel });
      fireEvent.change(title, { target: { value: draft.title } });
      fireEvent.change(date, { target: { value: draft.remindOn } });
      fireEvent.click(save);
      const form = within(save.closest("form"));
      const alert = await form.findByText(lang === "en" ? english : spanish);
      expect(form.getByText(SPOKEN)).toContainElement(alert);
      expect(title).toHaveValue(draft.title);
      expect(date).toHaveValue(draft.remindOn);
      expect(api.listPrivateReminders).toHaveBeenCalledOnce();
      if (english === unknownEn) {
        fireEvent.click(form.getByRole("button", { name: checkLabel }));
        expect(await screen.findByText(draft.title)).toBeInTheDocument();
        expect(api.listPrivateReminders).toHaveBeenCalledTimes(2);
        expect(title).toHaveValue(draft.title);
        expect(date).toHaveValue(draft.remindOn);
      } else {
        expect(form.queryByRole("button", { name: checkLabel })).toBeNull();
      }
      expect(rpc).toHaveBeenCalledExactlyOnceWith("steward_save_private_reminder", {
        p_title: draft.title, p_remind_on: draft.remindOn, p_case_id: null,
      });
    });
  });

  it.each([
    ["en", "What to remember", "Date", "Save reminder", "Choose a valid date for the reminder.", "Private reminders updated."],
    ["es", "Qué recordar", "Fecha", "Guardar recordatorio", "Elige una fecha válida para el recordatorio.", "Recordatorios privados actualizados."],
  ])("keeps save feedback by the form in %s until the draft changes", async (lang, titleLabel, dateLabel, saveLabel, failed, saved) => {
    const api = reminderApi();
    api.savePrivateReminder.mockRejectedValueOnce({ code: "22023", message: "Save private reminder: reminder date must be between 0001-01-01 and 9999-12-31" });
    const onNotice = vi.fn();
    wrap(<StewardPrivateReminders api={api} onNotice={onNotice} />, lang);
    await screen.findByText(reminder.title);
    const title = screen.getByLabelText(titleLabel);
    const date = screen.getByLabelText(dateLabel);
    const button = screen.getByRole("button", { name: saveLabel });
    const form = button.closest("form");
    fireEvent.change(title, { target: { value: "Call the member" } });
    fireEvent.change(date, { target: { value: "2026-10-20" } });
    fireEvent.click(button);
    const failure = await within(form).findByText(failed);
    expect(within(form).getByText(SPOKEN)).toContainElement(failure);
    expect(title).toHaveValue("Call the member");
    expect(date).toHaveValue("2026-10-20");
    expect(screen.getByText(reminder.title)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /try again|intentar de nuevo/i })).toBeNull();

    vi.useFakeTimers();
    try {
      act(() => vi.advanceTimersByTime(5000));
      expect(failure).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }

    const titleEdit = [title, "Call the campaign"];
    const dateEdit = [date, "2026-10-21"];
    const [afterFailure, afterSuccess] = lang === "en" ? [titleEdit, dateEdit] : [dateEdit, titleEdit];
    fireEvent.change(afterFailure[0], { target: { value: afterFailure[1] } });
    expect(failure).not.toBeInTheDocument();

    fireEvent.click(button);
    const success = await within(form).findByText(saved);
    expect(within(form).getByText(SPOKEN)).toContainElement(success);
    fireEvent.change(afterSuccess[0], { target: { value: afterSuccess[1] } });
    expect(success).not.toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("renders nothing without the private reminder routes", () => {
    const { container } = wrap(<StewardPrivateReminders api={{}} />);
    expect(container).toBeEmptyDOMElement();
  });

  // REQ-UG-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411).
  describe("archived reminders", () => {
    const archivedRow = { id: "r-9", title: "Old filing note", remindOn: "2026-09-01", caseId: null, caseReference: "GR-2026-1", archivedAt: "2026-12-05T23:10:00Z" };
    const withArchive = (overrides = {}) => reminderApi({
      listArchivedPrivateReminders: vi.fn().mockResolvedValue({ items: [archivedRow], more: false }),
      restorePrivateReminder: vi.fn().mockResolvedValue({ reminders: [reminder, { ...archivedRow, archivedAt: undefined }], archived: { items: [], more: false } }),
      ...overrides,
    });

    it("calls the archive, restore and list routes", async () => {
      const client = { rpc: vi.fn().mockResolvedValue({ data: { reminders: [], archived: [] }, error: null }) };
      await setStewardPrivateReminderArchived(client, "r-1", true);
      expect(client.rpc).toHaveBeenLastCalledWith("steward_set_private_reminder_archived", { p_reminder_id: "r-1", p_archived: true });
      await setStewardPrivateReminderArchived(client, "r-1", false);
      expect(client.rpc).toHaveBeenLastCalledWith("steward_set_private_reminder_archived", { p_reminder_id: "r-1", p_archived: false });
      await listArchivedStewardPrivateReminders(client);
      expect(client.rpc).toHaveBeenLastCalledWith("steward_list_archived_private_reminders", { p_before_reminder_id: null });
      await listArchivedStewardPrivateReminders(client, "r-9");
      expect(client.rpc).toHaveBeenLastCalledWith("steward_list_archived_private_reminders", { p_before_reminder_id: "r-9" });
    });

    it.each([
      ["en", "Show archived reminders", "Restore", "Archived Dec 5, 2026, 6:10 PM EST", "Hide archived reminders"],
      ["es", "Mostrar recordatorios archivados", "Restaurar", "Archivado el", "Ocultar recordatorios archivados"],
    ])("lists the archive on request and restores a reminder without a second read (%s)", async (lang, show, restore, archivedOn, hide) => {
      const api = withArchive();
      wrap(<StewardPrivateReminders api={api} />, lang);
      await screen.findByText(reminder.title);
      expect(api.listArchivedPrivateReminders).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: show }));
      const archivedItem = (await screen.findByText(archivedRow.title)).closest("li");
      expect(within(archivedItem).getByText(archivedOn, { exact: false })).toBeInTheDocument();
      fireEvent.click(within(archivedItem).getByRole("button", { name: restore }));
      await waitFor(() => expect(api.restorePrivateReminder).toHaveBeenCalledExactlyOnceWith("r-9"));
      expect(await screen.findByText(caseworkDeadlinesCatalogue[lang]["caseworkDeadlines.private.archivedEmpty"])).toBeInTheDocument();
      expect(screen.getAllByText(archivedRow.title)).toHaveLength(1);
      expect(api.listPrivateReminders).toHaveBeenCalledTimes(1);
      expect(api.listArchivedPrivateReminders).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: hide }));
      expect(screen.queryByText(caseworkDeadlinesCatalogue[lang]["caseworkDeadlines.private.archivedTitle"])).toBeNull();
    });

    it("moves an archived reminder into an open archive at once", async () => {
      const api = withArchive({
        listArchivedPrivateReminders: vi.fn().mockResolvedValue({ items: [], more: false }),
        archivePrivateReminder: vi.fn().mockResolvedValue({ reminders: [], archived: { items: [{ ...reminder, archivedAt: "2026-12-05T23:20:00Z" }], more: false } }),
      });
      wrap(<StewardPrivateReminders api={api} />);
      const row = (await screen.findByText(reminder.title)).closest("li");
      fireEvent.click(screen.getByRole("button", { name: "Show archived reminders" }));
      await screen.findByText("No archived reminders.");
      fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
      const archive = screen.getByRole("region", { name: "Archived reminders" });
      expect(await within(archive).findByText(reminder.title)).toBeInTheDocument();
      expect(api.listArchivedPrivateReminders).toHaveBeenCalledTimes(1);
    });

    it("never shows an unreadable archive as empty, and retries it", async () => {
      const api = withArchive({ listArchivedPrivateReminders: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ items: [archivedRow], more: false }) });
      wrap(<StewardPrivateReminders api={api} />);
      await screen.findByText(reminder.title);
      fireEvent.click(screen.getByRole("button", { name: "Show archived reminders" }));
      expect(await screen.findByText("Your archived reminders could not be loaded.", { exact: false })).toBeInTheDocument();
      expect(screen.queryByText("No archived reminders.")).toBeNull();
      const archive = screen.getByRole("region", { name: "Archived reminders" });
      fireEvent.click(within(archive).getByRole("button", { name: "Try again" }));
      expect(await within(archive).findByText(archivedRow.title)).toBeInTheDocument();
    });

    it.each([
      [{ code: "54000", message: "Restore private reminder: a steward keeps at most 200 private reminders" }, "Could not restore this reminder. You can keep up to 200 private reminders. Archive one before restoring another."],
      [{ code: "P0002", message: "Restore private reminder: reminder not found" }, "Could not restore this reminder. This reminder is no longer in your archive."],
      [new TypeError("Failed to fetch"), "Could not confirm that this reminder was restored. No reply came back. Check your reminders before trying again."],
    ])("says why a restore failed and keeps the archived reminder (%#)", async (failure, message) => {
      const api = withArchive({ restorePrivateReminder: vi.fn().mockRejectedValue(failure) });
      wrap(<StewardPrivateReminders api={api} />);
      await screen.findByText(reminder.title);
      fireEvent.click(screen.getByRole("button", { name: "Show archived reminders" }));
      const archivedItem = (await screen.findByText(archivedRow.title)).closest("li");
      fireEvent.click(within(archivedItem).getByRole("button", { name: "Restore" }));
      expect(await within(archivedItem).findByRole("alert")).toHaveTextContent(message);
      expect(within(archivedItem).getByRole("button", { name: "Check reminders" })).toBeInTheDocument();
      expect(screen.getByText(archivedRow.title)).toBeInTheDocument();
    });

    it("pages the archive 50 at a time with Show more", async () => {
      const second = { ...archivedRow, id: "r-10", title: "Older filing note" };
      const api = withArchive({
        listArchivedPrivateReminders: vi.fn()
          .mockResolvedValueOnce({ items: [archivedRow], more: true })
          .mockResolvedValueOnce({ items: [second], more: false }),
      });
      wrap(<StewardPrivateReminders api={api} />);
      await screen.findByText(reminder.title);
      fireEvent.click(screen.getByRole("button", { name: "Show archived reminders" }));
      await screen.findByText(archivedRow.title);
      fireEvent.click(screen.getByRole("button", { name: "Show more archived reminders" }));
      expect(await screen.findByText(second.title)).toBeInTheDocument();
      expect(screen.getByText(archivedRow.title)).toBeInTheDocument();
      expect(api.listArchivedPrivateReminders.mock.calls).toEqual([[null], ["r-9"]]);
      expect(screen.queryByRole("button", { name: "Show more archived reminders" })).toBeNull();
    });

    // Ledger 1124 (#12548): Show more sends the last reminder shown
    // as its cursor. When that reminder was restored elsewhere the server
    // refuses the page (P0002) and would refuse the same cursor every time, so
    // Try again starts over from the first page; any other failure retries the
    // same page.
    it.each([
      ["a cursor no longer archived starts over from the first page", { code: "P0002", message: "reminder not found" }, [[null], ["r-9"], [null]]],
      ["any other failure retries the same page", new TypeError("Failed to fetch"), [[null], ["r-9"], ["r-9"]]],
    ])("after a failed Show more, %s", async (_case, failure, calls) => {
      const second = { ...archivedRow, id: "r-10", title: "Older filing note" };
      const list = vi.fn()
        .mockResolvedValueOnce({ items: [archivedRow], more: true })
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce({ items: [second], more: false });
      const api = withArchive({ listArchivedPrivateReminders: list });
      wrap(<StewardPrivateReminders api={api} />);
      await screen.findByText(reminder.title);
      fireEvent.click(screen.getByRole("button", { name: "Show archived reminders" }));
      await screen.findByText(archivedRow.title);
      fireEvent.click(screen.getByRole("button", { name: "Show more archived reminders" }));
      const archive = screen.getByRole("region", { name: "Archived reminders" });
      fireEvent.click(await within(archive).findByRole("button", { name: "Try again" }));
      expect(await within(archive).findByText(second.title)).toBeInTheDocument();
      expect(list.mock.calls).toEqual(calls);
    });

    // Ledger 1124 (#12548): Check reminders after a failed restore on a
    // later page re-reads every page already shown, so the reminder and its
    // explanation stay in view instead of the archive falling back to page 1.
    it("re-reads the pages already shown when checking after a failed restore", async () => {
      const second = { ...archivedRow, id: "r-10", title: "Older filing note" };
      const list = vi.fn()
        .mockResolvedValueOnce({ items: [archivedRow], more: true })
        .mockResolvedValueOnce({ items: [second], more: false })
        .mockResolvedValueOnce({ items: [archivedRow], more: true })
        .mockResolvedValueOnce({ items: [second], more: false });
      const api = withArchive({
        listArchivedPrivateReminders: list,
        restorePrivateReminder: vi.fn().mockRejectedValue({ code: "54000", message: "Restore private reminder: a steward keeps at most 200 private reminders" }),
      });
      wrap(<StewardPrivateReminders api={api} />);
      await screen.findByText(reminder.title);
      fireEvent.click(screen.getByRole("button", { name: "Show archived reminders" }));
      await screen.findByText(archivedRow.title);
      fireEvent.click(screen.getByRole("button", { name: "Show more archived reminders" }));
      const olderItem = (await screen.findByText(second.title)).closest("li");
      fireEvent.click(within(olderItem).getByRole("button", { name: "Restore" }));
      await within(olderItem).findByRole("alert");
      fireEvent.click(within(olderItem).getByRole("button", { name: "Check reminders" }));
      await waitFor(() => expect(list).toHaveBeenCalledTimes(4));
      expect(list.mock.calls).toEqual([[null], ["r-9"], [null], ["r-9"]]);
      await waitFor(() => expect(screen.getByRole("region", { name: "Archived reminders" })).not.toHaveTextContent("Loading"));
      expect(screen.getByText(second.title)).toBeInTheDocument();
      expect(screen.getByText(archivedRow.title)).toBeInTheDocument();
    });

    it("closes the archive when the reminder workspace changes", async () => {
      const api = withArchive();
      const view = wrap(<StewardPrivateReminders api={api} />);
      await screen.findByText(reminder.title);
      fireEvent.click(screen.getByRole("button", { name: "Show archived reminders" }));
      await screen.findByText(archivedRow.title);
      const nextApi = withArchive({ listArchivedPrivateReminders: vi.fn().mockResolvedValue({ items: [], more: false }) });
      view.rerender(<LanguageProvider lang="en"><StewardPrivateReminders api={nextApi} /></LanguageProvider>);
      await waitFor(() => expect(screen.queryByText(archivedRow.title)).toBeNull());
      expect(screen.getByRole("button", { name: "Show archived reminders" })).toHaveAttribute("aria-expanded", "false");
      expect(nextApi.listArchivedPrivateReminders).not.toHaveBeenCalled();
    });
  });
});
