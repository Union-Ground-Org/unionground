// UX-UG-STEWARD-CANNOT-SEE-A-FORMS-SIGNATURE-20261224 (#15997): a
// steward reads who signed a sent form and when, and right after Approve can
// open the member's own official PDF. The drawn strokes stay out of the browser.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAccessRpcAdapter } from "../src/features/accessHistory/adapter.js";
import { caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { readOpenedFormCase } from "../src/lib/memberApi.js";
import { StewardView } from "../src/views/StewardView.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { downloadFormFiling, filingFailureKey } from "../src/lib/formFilingClient.js";

const form = {
  id: "form-1", userId: "member-1", memberInitials: "HD", memberName: "Hoa Dinh", templateKey: "grievance",
  status: "submitted", submittedAt: "2026-12-22T16:40:00Z",
  answers: { summary: "No notice of overtime", incident_date: "2026-12-18", narrative: "Third time.", remedy: "Follow the notice window", witnesses: "None" },
};
const second = { ...form, id: "form-2", userId: "member-2", memberInitials: "AR", memberName: "Ava Ramos", submittedAt: "2026-12-23T16:40:00Z" };
const signedAt = "2026-12-22T16:35:00Z";
const drawn = { formId: "form-1", status: "submitted", filerSigned: true, filerSignedAt: signedAt, signatureRequired: true, filerSignatureKind: "drawn", filerTypedName: null, attachments: [] };

function makeApi(status = drawn, forms = [form]) {
  const inbox = { rows: forms };
  const approve = async (id) => { inbox.rows = inbox.rows.filter((row) => row.id !== id); return {}; };
  return {
    inbox,
    loadDesk: vi.fn(async () => ({ queue: [], threads: [], broadcasts: [], formsInbox: [...inbox.rows], kpis: { openRequests: 0, membersCovered: 2, awaitingReply: 0, broadcasts30d: 0 } })),
    startFormReview: vi.fn().mockResolvedValue({}),
    approveForm: vi.fn(approve),
    approveAndOpenCase: vi.fn(approve),
    returnForm: vi.fn(approve),
    formFilingStatus: vi.fn().mockResolvedValue(status),
    loadFormFilingCopy: vi.fn(async () => new File(["%PDF-1.4"], "union-base-filing-form-1.pdf", { type: "application/pdf" })),
  };
}

function show(api, lang = "en", onNotice = vi.fn()) {
  const view = render(<LanguageProvider lang={lang}>
    <StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />
  </LanguageProvider>);
  return { ...view, onNotice, t: (key, vars) => translate(lang, key, vars) };
}

async function openReview(name = /Hoa Dinh/) {
  fireEvent.click(await screen.findByRole("button", { name }));
  return within(await screen.findByRole("dialog"));
}

async function press(dialog, label) {
  const button = dialog.getByRole("button", { name: label });
  await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled", "true"));
  fireEvent.click(button);
}

let downloads;
beforeEach(() => {
  downloads = [];
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:filing"), revokeObjectURL: vi.fn() }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click() { downloads.push(this.download); });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

const openedId = "a121f147-b8e8-4a45-8177-1d1616747777";
const receiptActor = { userId: "steward-1", selectedOrganizationId: "org", roles: ["steward"], membershipStatus: "active" };
const assigned = { id: openedId, subjectUserId: form.userId, stewardUserId: "steward-1", status: "active", deadlineState: "missing" };
const clock = { ready: true, readFailed: false, zones: { released: true, organization: { timeZone: "America/Chicago" }, chapters: [{ chapterId: "west", timeZone: "America/Los_Angeles" }], units: [] } };

const emptyCase = { id: openedId, user_id: form.userId, steward_user_id: "steward-1", status: "active", deadline: null, time_zone: "America/Chicago", casework_deadlines: [] };
function reader(row) {
  const query = { from: () => query, select: () => query, eq: () => query, neq: () => query,
    in: () => query, limit: () => query, maybeSingle: async () => ({ data: row }) };
  return (id) => readOpenedFormCase(query, id, "steward-1");
}

function ReceiptDrafts({ chapterId, children }) {
  return <KeptDraftsProvider keeper={useKeeper(chapterId)}>{children}</KeptDraftsProvider>;
}

async function approveCase(lang, read = reader(emptyCase), memberId = "steward-1", extra = {}) {
  const scope = { id: openedId, steward_user_id: "steward-1", deadline: null, time_zone: "America/Los_Angeles", chapter_id: "west", organization_id: "org", status: "active", step: "Intake", title: "Shift change" };
  const api = {
    ...makeApi(),
    loadDesk: vi.fn(async () => ({ formsInbox: [form], queue: [], threads: [], broadcasts: [], caseload: [], activeCaseloadTruncated: true })),
    approveAndOpenCase: vi.fn(async () => openedId),
    readOpenedFormCase: read,
    recordAccess: vi.fn(async () => ({ ok: true })),
    loadCaseworkCase: vi.fn(async () => ({ scope, deadlines: [], strength: [], transitions: [], checklists: [], alerts: [], management: [], retaliation: [], links: [], reminders: [], accessGrants: [] })),
    createCaseDeadline: vi.fn(async () => ({})),
    ...extra,
  };
  const onNotice = vi.fn();
  const page = (chapterId, props = {}) => <LanguageProvider lang={lang}><GroupTimeZonesProvider value={clock}><ReceiptDrafts chapterId={chapterId}>
    <StewardView data={{ member: { id: memberId, chapterId, organizationId: "org" } }} accessActor={receiptActor} api={api} onNotice={onNotice} {...props} />
  </ReceiptDrafts></GroupTimeZonesProvider></LanguageProvider>;
  const view = render(page("west"));
  const dialog = await openReview();
  await press(dialog, translate(lang, "steward.approveCase"));
  return { api, dialog, onNotice, scope, switchChapter: () => view.rerender(page("east")),
    change: (props) => view.rerender(page("west", props)), leave: view.unmount };
}

describe("confirmed form case receipt (#16621)", () => {
  async function returnToFiling(lang, change = {}) {
    const read = vi.fn().mockResolvedValue(assigned);
    const approved = { ...form, answers: undefined, status: "approved", approvedAt: signedAt };
    const { api, dialog } = await approveCase(lang, read, "steward-1", {
      loadForms: async () => ({ rows: [form] }),
      loadApprovedForms: async () => ({ rows: [approved] }),
    });
    await dialog.findByText(translate(lang, "steward.caseDeadlineMissing"));
    fireEvent.click(dialog.getByRole("button", { name: lang === "es" ? "Cerrar" : "Close" }));
    api.formFilingStatus.mockResolvedValue({ ...drawn, status: "approved" });
    read.mockResolvedValue(change === null ? null : { ...assigned, ...change });
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "steward.formStatusApproved") }));
    const filing = await openReview();
    return { api, filing, read };
  }

  it.each(["en", "es"])("rechecks a confirmed receipt after dismissal beyond the loaded caseload (%s)", async (lang) => {
    const { api, filing, read } = await returnToFiling(lang);
    // A deadline may have been met or waived since the approval: only open ones are read.
    await filing.findByText(translate(lang, "steward.caseDeadlineNoneOpen"));
    expect(filing.queryByText(translate(lang, "steward.caseDeadlineMissing"))).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    expect(api.recordAccess).not.toHaveBeenCalled();
    await press(filing, translate(lang, "steward.caseDeadlineAdd"));
    const field = await screen.findByLabelText(lang === "es" ? "Nombre del plazo" : "Deadline label");
    expect(field.form.elements.dueAt.value).toBe("");
    expect(api.recordAccess).toHaveBeenCalledWith(receiptActor, expect.objectContaining({ entityId: openedId }));
    expect(api.approveAndOpenCase).toHaveBeenCalledTimes(1);
    expect(api.createCaseDeadline).not.toHaveBeenCalled();
  });

  it.each(["en", "es"].flatMap((lang) => [
    [lang, "date added", { deadlineState: "recorded" }, "steward.caseDeadlineRecorded"],
    [lang, "restricted", null, "steward.caseDeadlineUnchecked"],
    [lang, "another worker", { subjectUserId: second.userId }, "steward.caseDeadlineUnchecked"],
    [lang, "reassigned", { stewardUserId: "other" }, "steward.caseDeadlineNoneOpenStaff"],
  ]))("never reuses the old Add action on return (%s): %s", async (lang, _, change, key) => {
    const { api, filing } = await returnToFiling(lang, change);
    expect(await filing.findByText(translate(lang, key))).toBeVisible();
    expect(filing.queryByRole("button", { name: translate(lang, "steward.caseDeadlineAdd") })).toBeNull();
    expect(api.recordAccess).not.toHaveBeenCalled();
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
  });

  // Two approved forms: Hoa's has the confirmed case, Ava's has none. Hoa's
  // case check stays unanswered until answer() is called.
  async function pendingReturn(lang, extra = {}) {
    const file = { id: "file-1", filename: "notice.pdf", mimeType: "application/pdf", sizeBytes: 5, confirmedAt: signedAt, scanCurrent: false };
    const listed = (row) => ({ ...row, answers: undefined, status: "approved", approvedAt: signedAt });
    const read = vi.fn().mockResolvedValue(assigned);
    const desk = await approveCase(lang, read, "steward-1", {
      loadForms: async () => ({ rows: [form] }), loadApprovedForms: async () => ({ rows: [listed(form), listed(second)] }),
      recheckFormFile: vi.fn(async () => ({ status: "clean" })), ...extra,
    });
    await desk.dialog.findByText(translate(lang, "steward.caseDeadlineMissing"));
    fireEvent.click(desk.dialog.getByRole("button", { name: lang === "es" ? "Cerrar" : "Close" }));
    desk.api.formFilingStatus.mockImplementation(async (id) => ({ ...drawn, formId: id, status: "approved", attachments: [file] }));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "steward.formStatusApproved") }));
    let answer;
    const hold = () => read.mockReturnValue(new Promise((resolve) => { answer = (change) => act(async () => { resolve({ ...assigned, ...change }); }); }));
    const refuseFile = async (filing) => {
      const recheck = await filing.findByRole("button", { name: new RegExp(translate(lang, "forms.filing.recheck")) });
      desk.api.formFilingStatus.mockImplementationOnce(async () => { throw Object.assign(new Error("form unavailable"), { code: "22023" }); });
      fireEvent.click(recheck);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    return { ...desk, read, hold, refuseFile, answer: (change) => answer(change) };
  }
  const noReceipt = (view, lang) => {
    for (const key of ["Missing", "MissingStaff", "NoneOpen", "NoneOpenStaff", "Recorded", "Unchecked"]) {
      expect(view.queryByText(translate(lang, `steward.caseDeadline${key}`))).toBeNull();
    }
    expect(view.queryByRole("button", { name: translate(lang, "steward.caseDeadlineAdd") })).toBeNull();
  };

  it.each(["en", "es"].flatMap((lang) => ["refused file check", "Close"].map((way) => [lang, way])))(
    "never shows one member's late answer on another member's form (%s, %s)", async (lang, way) => {
      const { hold, answer, refuseFile, read } = await pendingReturn(lang);
      hold();
      const first = await openReview(/Hoa Dinh/);
      await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
      if (way === "Close") fireEvent.click(first.getByRole("button", { name: lang === "es" ? "Cerrar" : "Close" }));
      else await refuseFile(first);
      const other = await openReview(/Ava Ramos/);
      await answer({ deadlineState: "recorded" });
      await other.findByRole("button", { name: translate(lang, "forms.filing.download") });
      noReceipt(other, lang);
    });

  it.each(["en", "es"].flatMap((lang) => [false, true].map((moved) => [lang, moved])))(
    "keeps the case link when the window closed before the approval answered (%s, chapter changed: %s)", async (lang, moved) => {
      let approve;
      const read = vi.fn().mockResolvedValue(assigned);
      const approved = { ...form, answers: undefined, status: "approved", approvedAt: signedAt };
      const desk = await approveCase(lang, read, "steward-1", {
        loadForms: async () => ({ rows: [form] }), loadApprovedForms: async () => ({ rows: [approved] }),
        approveAndOpenCase: vi.fn(() => new Promise((resolve) => { approve = () => act(async () => { resolve(openedId); }); })),
      });
      await waitFor(() => expect(desk.api.approveAndOpenCase).toHaveBeenCalledTimes(1));
      if (moved) desk.switchChapter();
      else fireEvent.click(desk.dialog.getByRole("button", { name: lang === "es" ? "Cerrar" : "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await approve();
      expect(read).not.toHaveBeenCalled();
      desk.api.formFilingStatus.mockResolvedValue({ ...drawn, status: "approved" });
      fireEvent.click(await screen.findByRole("button", { name: translate(lang, "steward.formStatusApproved") }));
      const filing = await openReview();
      if (moved) {
        await filing.findByRole("button", { name: translate(lang, "forms.filing.download") });
        noReceipt(filing, lang);
        expect(read).not.toHaveBeenCalled();
        return;
      }
      expect(await filing.findByText(translate(lang, "steward.caseDeadlineNoneOpen"))).toBeVisible();
      expect(filing.getByRole("button", { name: translate(lang, "steward.caseDeadlineAdd") })).toBeVisible();
      expect(desk.api.approveAndOpenCase).toHaveBeenCalledTimes(1);
    });

  it("records no case opening when the form was refused while Add was still checking", async () => {
    const { api, hold, answer, refuseFile, read } = await pendingReturn("en");
    const filing = await openReview(/Hoa Dinh/);
    await filing.findByRole("button", { name: "Add deadline now" });
    hold();
    await press(filing, "Add deadline now");
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    await refuseFile(filing);
    await answer();
    expect(api.recordAccess).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Deadline label")).toBeNull();
  });

  it.each([
    ["chapter", (desk) => desk.switchChapter()],
    ["organization", (desk) => desk.change({ data: { member: { id: "steward-1", chapterId: "west", organizationId: "org-2" } } })],
    ["role", (desk) => desk.change({ accessActor: { ...receiptActor, roles: ["member"] } })],
    ["person", (desk) => desk.change({ accessActor: { ...receiptActor, userId: "steward-2" } })],
    ["sign-out", (desk) => desk.leave()],
  ])("drops a late answer after a change of %s", async (_, leave) => {
    const desk = await pendingReturn("en");
    desk.hold();
    await openReview(/Hoa Dinh/);
    await waitFor(() => expect(desk.read).toHaveBeenCalledTimes(2));
    leave(desk);
    await desk.answer();
    noReceipt(screen, "en");
    expect(desk.api.recordAccess).not.toHaveBeenCalled();
  });

  it("withdraws the linked filing and Add action if the filing check is refused before opening", async () => {
    const { api, filing, read } = await returnToFiling("en");
    await filing.findByRole("button", { name: "Add deadline now" });
    api.formFilingStatus.mockRejectedValueOnce(Object.assign(new Error("form unavailable"), { code: "22023" }));
    await press(filing, "Add deadline now");
    expect(await filing.findByText("We couldn’t check the deadline.")).toBeVisible();
    expect(filing.queryByRole("button", { name: "Download filing copy" })).toBeNull();
    expect(filing.queryByRole("button", { name: "Add deadline now" })).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    expect(api.recordAccess).not.toHaveBeenCalled();
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
    await press(filing, translate("en", "app.tryAgain"));
    expect(await filing.findByRole("button", { name: "Add deadline now" })).toBeVisible();
    expect(api.recordAccess).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "No deadline is recorded. Check the contract and add one now.", "Add deadline now", "Deadline label"],
    ["es", "No hay un plazo registrado. Revisa el contrato y agrega uno ahora.", "Agregar plazo ahora", "Nombre del plazo"],
  ])("%s: warns on the receipt and opens the audited blank editor beyond the caseload cap", async (lang, warning, add, label) => {
    const { api, dialog, onNotice, scope } = await approveCase(lang);
    expect(await dialog.findByText(warning)).toBeVisible();
    expect(dialog.getByText(translate(lang, "steward.reviewApprovedCase"))).toHaveFocus();
    await waitFor(() => expect(onNotice.mock.lastCall?.[0]).toContain(warning));
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
    await press(dialog, add);
    const field = await screen.findByLabelText(label);
    await waitFor(() => expect(field).toHaveFocus());
    expect(api.recordAccess).toHaveBeenCalledWith(receiptActor, { action: "viewed_case", entityType: "case", entityId: openedId, subjectUserId: form.userId });
    expect(api.loadCaseworkCase).toHaveBeenCalledWith(openedId);
    const due = field.form.elements.dueAt;
    expect(due.value).toBe("");
    expect(api.createCaseDeadline).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "Filing date" } });
    fireEvent.change(due, { target: { value: "2027-01-12T21:30" } });
    fireEvent.submit(field.form);
    await waitFor(() => expect(api.createCaseDeadline).toHaveBeenCalledWith(scope, expect.objectContaining({ dueAt: "2027-01-13T05:30:00.000Z" })));
  });

  it.each(["en", "es"])("%s: an unchecked read offers retry without approving again, a verified date suppresses the warning", async (lang) => {
    const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ...assigned, deadlineState: "recorded" });
    const { api, dialog } = await approveCase(lang, read);
    expect(await dialog.findByText(translate(lang, "steward.caseDeadlineUnchecked"))).toBeVisible();
    expect(dialog.queryByText(translate(lang, "steward.caseDeadlineMissing"))).toBeNull();
    await press(dialog, translate(lang, "app.tryAgain"));
    expect(await dialog.findByText(translate(lang, "steward.caseDeadlineRecorded"))).toBeVisible();
    expect(dialog.queryByText(translate(lang, "steward.caseDeadlineAdd"))).toBeNull();
    expect(api.approveAndOpenCase).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["en", "Issue date", { ...emptyCase, deadline: "2027-02-03" }, "A deadline is recorded."],
    ["es", "missed step", { ...emptyCase, casework_deadlines: [{ status: "missed", due_at: "2026-01-02T03:04:00Z", time_zone: "America/Denver" }] }, "Hay un plazo registrado."],
    ["en", "unreadable case", null, "We couldn’t check the deadline."],
    ["es", "missing step result", { ...emptyCase, casework_deadlines: null }, "No pudimos comprobar el plazo."],
    ["en", "missing clock", { ...emptyCase, time_zone: null }, "We couldn’t check the deadline."],
    ["es", "missing case date column", { ...emptyCase, deadline: undefined }, "No pudimos comprobar el plazo."],
  ])("%s: distinguishes %s from a missing deadline", async (lang, _reason, row, result) => {
    const { dialog } = await approveCase(lang, reader(row));
    expect(await dialog.findByText(result)).toBeVisible();
    expect(dialog.queryByText(translate(lang, "steward.caseDeadlineAdd"))).toBeNull();
    expect(dialog.queryByText(translate(lang, "steward.caseDeadlineMissing"))).toBeNull();
  });

  describe.each(["en", "es"])("%s: live case after the access audit", (lang) => {
    const t = (key) => translate(lang, key);
    const label = lang === "en" ? "Deadline label" : "Nombre del plazo";
    const refresh = lang === "en" ? "Refresh" : "Actualizar";
    const summary = () => screen.getByRole("group", { name: t("casework.workspace.summary") });
    const date = lang === "en" ? "Feb 3, 2027" : "3 feb 2027";
    const step = { id: "step", status: "extended", label: "Earlier response", due_at: "2027-01-01T12:00:00Z",
      time_zone: "America/Los_Angeles", extensions: [], kind: "response" };

    async function duringAudit(changes, deadlines = []) {
      const { api, dialog, scope } = await approveCase(lang);
      let finish;
      api.recordAccess.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
      fireEvent.click(await dialog.findByRole("button", { name: t("steward.caseDeadlineAdd") }));
      await waitFor(() => expect(api.recordAccess).toHaveBeenCalledTimes(1));
      expect(api.loadCaseworkCase).not.toHaveBeenCalled();
      const load = api.loadCaseworkCase.getMockImplementation();
      api.loadCaseworkCase.mockImplementation(async () => ({ ...await load(), scope: { ...scope, ...changes }, deadlines }));
      await act(async () => finish({ ok: true }));
      await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenCalledWith(openedId));
      return api;
    }

    function noEditor(api) {
      expect(screen.queryByLabelText(label)).toBeNull();
      expect(screen.queryByText(t("casework.workspace.noOpenDeadline"))).toBeNull();
      expect(api.approveAndOpenCase).toHaveBeenCalledTimes(1);
      expect(api.createCaseDeadline).not.toHaveBeenCalled();
    }

    it("shows a case date set during the audit beyond the caseload cap", async () => {
      const api = await duringAudit({ deadline: "2027-02-03" });
      await waitFor(() => expect(summary()).toHaveTextContent(date));
      noEditor(api);
    });

    it("ranks simultaneous step and case dates, including a step earlier on its own clock", async () => {
      const api = await duringAudit({ deadline: "2027-02-03" }, [step]);
      await waitFor(() => expect(summary()).toHaveTextContent(step.label));
      noEditor(api);
      const previous = await api.loadCaseworkCase.mock.results[0].value;
      api.loadCaseworkCase.mockResolvedValue({ ...previous, deadlines: [{ ...step, due_at: "2027-03-04T12:00:00Z" }] });
      fireEvent.click(screen.getByRole("button", { name: refresh }));
      await waitFor(() => expect(summary()).toHaveTextContent(date));
      noEditor(api);
    });

    it.each([
      ["another holder still readable", { steward_user_id: "other" }, "steward.reviewCaseOther"],
      ["assignment removed", { steward_user_id: null }, "steward.reviewCaseNoSteward"],
      ["incomplete case date", { deadline: undefined }, "steward.caseDeadlineUnchecked"],
      ["incomplete holder", { steward_user_id: undefined }, "steward.caseDeadlineUnchecked"],
      ["missing case clock", { time_zone: null }, "steward.caseDeadlineUnchecked"],
      ["case resolved", { status: "resolved" }, "cases.statusResolved"],
    ])("withholds the blank editor: %s", async (_reason, changes, key) => {
      const api = await duringAudit(changes);
      expect(await screen.findByText(t(key))).toBeVisible();
      noEditor(api);
    });

    it("treats a step without its clock as unchecked", async () => {
      const api = await duringAudit({}, [{ ...step, time_zone: null }]);
      expect(await screen.findByText(t("steward.caseDeadlineUnchecked"))).toBeVisible();
      noEditor(api);
    });

    it("ignores a delayed deadline retry confirmation after switching chapters", async () => {
      const confirm = vi.fn(reader(emptyCase));
      const { api, dialog, switchChapter } = await approveCase(lang, confirm);
      fireEvent.click(await dialog.findByRole("button", { name: t("steward.caseDeadlineAdd") }));
      expect(await screen.findByLabelText(label)).toHaveFocus();

      const pending = Promise.withResolvers();
      confirm.mockClear().mockResolvedValueOnce(null).mockReturnValueOnce(pending.promise);
      fireEvent.click(screen.getByRole("button", { name: refresh }));
      expect(await screen.findByText(t("steward.caseDeadlineUnchecked"))).toBeVisible();
      const retry = screen.getByRole("button", { name: t("app.tryAgain") });
      retry.focus();
      fireEvent.click(retry);
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
      expect(retry).toHaveAttribute("aria-busy", "true");
      expect(screen.queryByLabelText(label)).toBeNull();

      switchChapter();
      const row = await screen.findByRole("button", { name: /Hoa Dinh/ });
      row.focus();
      await act(async () => pending.resolve(assigned));
      expect(row).toHaveFocus();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(api.recordAccess).toHaveBeenCalledTimes(1);
      noEditor(api);
    });

    it("rejects a late refresh after the chapter changes", async () => {
      const { api, dialog, switchChapter } = await approveCase(lang);
      fireEvent.click(await dialog.findByRole("button", { name: t("steward.caseDeadlineAdd") }));
      await screen.findByLabelText(label);
      let finish;
      api.loadCaseworkCase.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
      fireEvent.click(screen.getByRole("button", { name: refresh }));
      await waitFor(() => expect(api.loadCaseworkCase).toHaveBeenCalledTimes(2));
      switchChapter();
      await act(async () => finish(await api.loadCaseworkCase.mock.results[0].value));
      expect(screen.queryByRole("dialog")).toBeNull();
      noEditor(api);
    });

    it("does not keep a stale blank editor after Refresh fails", async () => {
      const api = await duringAudit({});
      fireEvent.change(await screen.findByLabelText(label), { target: { value: "Draft filing" } });
      api.loadCaseworkCase.mockRejectedValueOnce(new Error("offline"));
      fireEvent.click(screen.getByRole("button", { name: refresh }));
      expect(await screen.findByText(t("steward.caseDeadlineUnchecked"))).toBeVisible();
      noEditor(api);
      fireEvent.click(screen.getByRole("button", { name: t("app.tryAgain") }));
      expect(await screen.findByLabelText(label)).toHaveValue("Draft filing");
    });

    it("retires the open editor when Refresh finds a case date", async () => {
      const api = await duringAudit({});
      const field = await screen.findByLabelText(label);
      expect(field).toHaveFocus();
      fireEvent.change(field, { target: { value: "Contract filing draft" } });
      const previous = await api.loadCaseworkCase.mock.results[0].value;
      api.loadCaseworkCase.mockResolvedValue({ ...previous, scope: { ...previous.scope, deadline: "2027-02-03" } });
      fireEvent.click(screen.getByRole("button", { name: refresh }));
      await waitFor(() => expect(summary()).toHaveTextContent(date));
      noEditor(api);
      expect(await screen.findByText(/Contract filing draft/)).toBeVisible();
    });
  });

  it("rechecks the holder before opening and never calls another Steward's case yours", async () => {
    const read = vi.fn().mockResolvedValueOnce(assigned).mockResolvedValue({ ...assigned, stewardUserId: "other" });
    const { api, dialog } = await approveCase("en", read);
    fireEvent.click(await dialog.findByRole("button", { name: "Add deadline now" }));
    expect(await dialog.findByText("Another committee member is assigned to this issue.")).toBeVisible();
    expect(dialog.queryByText("You are its committee member.")).toBeNull();
    expect(api.recordAccess).not.toHaveBeenCalled();
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
  });

  it("does not open a duplicate editor after somebody records a deadline", async () => {
    const read = vi.fn().mockResolvedValueOnce(assigned).mockResolvedValue({ ...assigned, deadlineState: "recorded" });
    const { api, dialog } = await approveCase("en", read);
    fireEvent.click(await dialog.findByRole("button", { name: "Add deadline now" }));
    expect(await dialog.findByText("A deadline is recorded.")).toBeVisible();
    expect(api.recordAccess).not.toHaveBeenCalled();
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
  });

  it("ignores a late audit reply after closing the receipt", async () => {
    let finish;
    const { api, dialog } = await approveCase("en");
    api.recordAccess.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(await dialog.findByRole("button", { name: "Add deadline now" }));
    await waitFor(() => expect(api.recordAccess).toHaveBeenCalledTimes(1));
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    await act(async () => finish({ ok: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
  });

  it("withholds the shortcut when the audit actor and the signed-in member differ", async () => {
    const { api, dialog } = await approveCase("en", reader(emptyCase), "other-member");
    expect(await dialog.findByText(translate("en", "steward.caseDeadlineMissingStaff"))).toBeVisible();
    expect(dialog.queryByRole("button", { name: "Add deadline now" })).toBeNull();
    expect(api.recordAccess).not.toHaveBeenCalled();
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
  });

  it("withdraws Add deadline now if the audit adapter disappears before the recheck", async () => {
    const { api, dialog } = await approveCase("es");
    const add = await dialog.findByRole("button", { name: "Agregar plazo ahora" });
    api.recordAccess = undefined;
    fireEvent.click(add);
    expect(await dialog.findByText(translate("es", "steward.caseDeadlineMissingStaff"))).toBeVisible();
    expect(dialog.queryByRole("button", { name: "Agregar plazo ahora" })).toBeNull();
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
  });

  it.each([
    ["RPC error", { error: { code: "P0002" }, data: null }, false],
    ["null data", { data: null }, false],
    ["missing data", {}, false],
    ["negative acknowledgement", { data: { ok: false } }, false],
    ["malformed acknowledgement", { data: { ok: "false" } }, false],
    ["confirmed view", { data: { ok: true, id: "event-1", organizationId: "org" } }, true],
    ["confirmed practice", { data: { ok: true, id: null, organizationId: "org", practice: true } }, true],
  ])("checks the access RPC acknowledgement before opening tools: %s", async (_label, response, confirmed) => {
    const rpc = vi.fn().mockResolvedValue(response);
    const { api, dialog } = await approveCase("en");
    api.recordAccess.mockImplementation(createAccessRpcAdapter({ rpc }).record);
    fireEvent.click(await dialog.findByRole("button", { name: "Add deadline now" }));
    const failure = translate("en", "accessHistory.recordFailed");
    await waitFor(() => expect(api.loadCaseworkCase.mock.calls.length || dialog.queryByText(failure)).toBeTruthy());
    expect(rpc).toHaveBeenCalledExactlyOnceWith("record_member_access_event", {
      p_expected_organization_id: "org", p_subject_user_id: form.userId,
      p_action: "viewed_case", p_entity_type: "case", p_entity_id: openedId,
    });
    if (confirmed) {
      expect(await screen.findByLabelText("Deadline label")).toBeVisible();
      expect(api.loadCaseworkCase).toHaveBeenCalledExactlyOnceWith(openedId);
    } else {
      expect(api.loadCaseworkCase).not.toHaveBeenCalled();
      expect(dialog.getByText(failure)).toBeVisible();
      expect(screen.queryByLabelText("Deadline label")).toBeNull();
    }
  });

  it("accepts the direct practice acknowledgement without sending an access write", async () => {
    const recordAccess = vi.fn();
    const { api, dialog } = await approveCase("en");
    api.recordAccess.mockImplementation(caseDeskPracticeWrites({ recordAccess }).recordAccess);
    fireEvent.click(await dialog.findByRole("button", { name: "Add deadline now" }));
    expect(await screen.findByLabelText("Deadline label")).toBeVisible();
    expect(api.loadCaseworkCase).toHaveBeenCalledExactlyOnceWith(openedId);
    expect(recordAccess).not.toHaveBeenCalled();
  });

  it("requires a positive audit confirmation, not a truthy string", async () => {
    const { api, dialog } = await approveCase("en");
    api.recordAccess.mockResolvedValue({ ok: "false" });
    fireEvent.click(await dialog.findByRole("button", { name: "Add deadline now" }));
    expect(await dialog.findByText(translate("en", "accessHistory.recordFailed"))).toBeVisible();
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
  });

  it("never opens case tools after an audit refusal", async () => {
    const { api, dialog } = await approveCase("en");
    api.recordAccess.mockResolvedValue({ ok: false });
    fireEvent.click(await dialog.findByRole("button", { name: "Add deadline now" }));
    expect(await dialog.findByText(translate("en", "accessHistory.recordFailed"))).toBeVisible();
    expect(api.loadCaseworkCase).not.toHaveBeenCalled();
  });

  it("discards a late receipt and notice across a chapter switch", async () => {
    let finish;
    const read = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const { switchChapter, onNotice } = await approveCase("en", read);
    await waitFor(() => expect(read).toHaveBeenCalledWith(openedId));
    switchChapter();
    await act(async () => finish(assigned));
    expect(screen.queryByText(/No deadline is recorded/)).toBeNull();
    expect(onNotice).not.toHaveBeenCalled();
  });
});

describe("the signature while a steward reviews", () => {
  it.each([
    ["en", /^Signed by Hoa Dinh, Dec 22, 2026.*11:35 AM (EST|ET)\.$/],
    ["es", /^Firmado por Hoa Dinh, 22 dic 2026.*11:35.*(EST|ET|hora del este)/i],
  ])("names the signer with date, time and zone, and says where a drawn one is seen (%s)", async (lang, line) => {
    const { t } = show(makeApi(), lang);
    const dialog = await openReview();
    expect(await dialog.findByText(line)).toBeVisible();
    expect(dialog.getByText(t("steward.signedDrawn"))).toBeVisible();
    expect(dialog.queryByText(t("steward.signatureMissing"))).toBeNull();
  });

  it("shows the typed name of a typed signature", async () => {
    show(makeApi({ ...drawn, filerSignatureKind: "typed", filerTypedName: "Hoa T. Dinh" }));
    const dialog = await openReview();
    expect(await dialog.findByText(/^Signed by Hoa Dinh, Dec 22, 2026/)).toBeVisible();
    expect(dialog.getByText(/“Hoa T\. Dinh”/)).toBeVisible();
  });

  it("does not invent a time the server did not give", async () => {
    show(makeApi({ ...drawn, filerSignedAt: null }));
    const dialog = await openReview();
    expect(await dialog.findByText("Signed by Hoa Dinh. The time of signing is not available.")).toBeVisible();
  });

  it("says Not signed yet only where the form needs a signature", async () => {
    const missing = { ...drawn, filerSigned: false, filerSignedAt: null, filerSignatureKind: null };
    const first = show(makeApi(missing));
    let dialog = await openReview();
    expect(await dialog.findByText(/^Not signed yet\./)).toBeVisible();
    first.unmount();
    show(makeApi({ ...missing, signatureRequired: false }));
    dialog = await openReview();
    await waitFor(() => expect(dialog.getByRole("button", { name: "Approve" })).not.toHaveAttribute("aria-disabled", "true"));
    expect(dialog.queryByText(/Not signed yet|Signed by/)).toBeNull();
  });
});

describe("the official PDF right after Approve", () => {
  it.each(["en", "es"])("offers the member's own copy in the same window, then leaves the inbox focused (%s)", async (lang) => {
    const api = makeApi();
    const { t, onNotice } = show(api, lang);
    const dialog = await openReview();
    expect(dialog.queryByRole("button", { name: t("forms.filing.download") })).toBeNull();
    await press(dialog, t("steward.approve"));

    const word = await dialog.findByText(t("steward.reviewApproved"));
    await waitFor(() => expect(word).toHaveFocus());
    expect(dialog.queryByRole("button", { name: t("steward.approve") })).toBeNull();
    expect(dialog.getByText(t("steward.approvedCopyNow"))).toBeVisible();
    expect(dialog.getByText(/Hoa Dinh, .*2026/)).toBeVisible();
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t("steward.reviewApproved")));
    expect(api.loadFormFilingCopy).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole("button", { name: t("forms.filing.download") }));
    await waitFor(() => expect(downloads).toEqual(["union-base-filing-form-1.pdf"]));
    expect(api.loadFormFilingCopy).toHaveBeenCalledExactlyOnceWith("form-1", lang);

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.getElementById("steward-forms")).toHaveFocus());
  });

  it("also offers it after Approve and open case, and never after a return", async () => {
    const api = makeApi(drawn, [form, second]);
    show(api);
    let dialog = await openReview();
    await press(dialog, "Approve & open issue");
    expect(await dialog.findByRole("button", { name: "Download filing copy" })).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    dialog = await openReview(/Ava Ramos/);
    expect(dialog.queryByRole("button", { name: "Download filing copy" })).toBeNull();
    fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Add the date" } });
    await press(dialog, "Return with note");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "Download filing copy" })).toBeNull();
  });

  // A chapter can keep its cases to the Steward they are assigned to. The form is then closed to the Steward who just
  // opened its case, and a button would only be refused.
  it.each(["en", "es"])("offers no copy of a form whose new case this steward may not read, and says why (%s)", async (lang) => {
    const api = makeApi(), { t } = show(api, lang);
    const dialog = await openReview();
    await waitFor(() => expect(dialog.getByRole("button", { name: t("steward.approveCase") })).not.toHaveAttribute("aria-disabled", "true"));
    api.formFilingStatus.mockRejectedValue(Object.assign(new Error("form unavailable"), { code: "22023" }));
    await press(dialog, t("steward.approveCase"));
    expect(await dialog.findByText(t("steward.reviewApprovedCase"))).toBeVisible();
    expect(dialog.getByText(t("steward.approvedCopyWithCase"))).toBeVisible();
    expect(dialog.queryByText(t("steward.approvedCopyNow"))).toBeNull();
    expect(dialog.queryByRole("button", { name: t("forms.filing.download") })).toBeNull();
  });

  it("does not hold back the news of the case for an answer that never comes", async () => {
    const api = makeApi(), { onNotice } = show(api);
    const dialog = await openReview();
    await waitFor(() => expect(dialog.getByRole("button", { name: "Approve & open issue" })).not.toHaveAttribute("aria-disabled", "true"));
    api.formFilingStatus.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await press(dialog, "Approve & open issue");
      await vi.advanceTimersByTimeAsync(10_500);
      expect(await dialog.findByRole("button", { name: "Download filing copy" })).toBeVisible();
      await waitFor(() => expect(onNotice).toHaveBeenCalled());
    } finally { vi.useRealTimers(); }
  });

  it("keeps the button when only the connection failed after the case was opened", async () => {
    const api = makeApi();
    show(api);
    const dialog = await openReview();
    await waitFor(() => expect(dialog.getByRole("button", { name: "Approve & open issue" })).not.toHaveAttribute("aria-disabled", "true"));
    api.formFilingStatus.mockRejectedValue(new TypeError("Failed to fetch"));
    await press(dialog, "Approve & open issue");
    expect(await dialog.findByRole("button", { name: "Download filing copy" })).toBeVisible();
  });

  it.each([
    [Object.assign(new Error("Filing copy unavailable."), { filingReason: "unavailable" }), "forms.filing.downloadUnavailable"],
    [new TypeError("Failed to fetch"), "forms.filing.downloadNoAnswer"],
    [new Error("Could not download the filing copy."), "forms.filing.downloadError"],
  ])("says why a copy failed and keeps the button for another try (%s)", async (failure, key) => {
    const api = makeApi();
    api.loadFormFilingCopy.mockRejectedValueOnce(failure);
    const { t } = show(api);
    const dialog = await openReview();
    await press(dialog, "Approve");
    fireEvent.click(await dialog.findByRole("button", { name: "Download filing copy" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(t(key));
    expect(downloads).toEqual([]);
    fireEvent.click(dialog.getByRole("button", { name: "Download filing copy" }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(dialog.queryByRole("alert")).toBeNull();
  });

  it("closes with its page, so it never lies over the next one", async () => {
    const api = makeApi();
    const page = (location) => {
      window.history.replaceState(null, "", location);
      return (<LanguageProvider lang="en"><WorkspacePages view="steward" location={location} hat="steward" navigate={vi.fn()}>
        <StewardView data={{ roles: ["steward"], member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={vi.fn()} />
      </WorkspacePages></LanguageProvider>);
    };
    const { rerender } = render(page("/m/steward/forms"));
    const dialog = await openReview();
    await press(dialog, "Approve");
    expect(await dialog.findByRole("button", { name: "Download filing copy" })).toBeVisible();
    rerender(page("/m/steward/caseload"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("drops a copy that arrives after the desk is gone", async () => {
    const api = makeApi();
    let arrive;
    api.loadFormFilingCopy.mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; }));
    const { unmount } = show(api);
    const dialog = await openReview();
    await press(dialog, "Approve");
    fireEvent.click(await dialog.findByRole("button", { name: "Download filing copy" }));
    await waitFor(() => expect(arrive).toBeTypeOf("function"));
    unmount();
    arrive(new File(["%PDF"], "late.pdf", { type: "application/pdf" }));
    await Promise.resolve();
    await Promise.resolve();
    expect(downloads).toEqual([]);
  });
});

describe("an approval whose answer is lost", () => {
  const lost = () => Object.assign(new Error("Approve form: TypeError: Failed to fetch"), { code: "" });

  it("never says approved while the server does not", async () => {
    const api = makeApi();
    api.approveForm.mockRejectedValueOnce(lost());
    const { onNotice, t } = show(api);
    const dialog = await openReview();
    await press(dialog, "Approve");
    expect(await dialog.findByText(t("steward.approvalUnconfirmed"))).toHaveAttribute("role", "alert");
    expect(dialog.queryByRole("button", { name: "Download filing copy" })).toBeNull();
    expect(dialog.getByRole("button", { name: "Approve" })).toBeVisible();
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("stays unconfirmed when the status cannot be read either", async () => {
    const api = makeApi();
    const { t } = show(api);
    const dialog = await openReview();
    await waitFor(() => expect(dialog.getByRole("button", { name: "Approve" })).not.toHaveAttribute("aria-disabled", "true"));
    api.approveForm.mockRejectedValueOnce(lost());
    api.formFilingStatus.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(dialog.getByRole("button", { name: "Approve" }));
    expect(await dialog.findByText(t("steward.approvalUnconfirmed"))).toBeVisible();
  });

  it.each([
    ["Approve", "approveForm", "steward.reviewApprovedConfirmed", lost()],
    ["Approve & open issue", "approveAndOpenCase", "steward.reviewApprovedConfirmedCase", lost()],
    ["Approve", "approveForm", "steward.reviewApprovedConfirmed", Object.assign(new Error("form not found, not reviewable, or your own"), { code: "22023" })],
  ])("shows the approved form once the server's status says so (%s, %s)", async (label, method, key, failure) => {
    const api = makeApi();
    const { onNotice, t } = show(api);
    const dialog = await openReview();
    await waitFor(() => expect(dialog.getByRole("button", { name: label })).not.toHaveAttribute("aria-disabled", "true"));
    api.readOpenedFormCase = vi.fn();
    api[method].mockImplementationOnce(async () => { api.inbox.rows = []; throw failure; });
    api.formFilingStatus.mockResolvedValueOnce({ ...drawn, status: "approved" });
    fireEvent.click(dialog.getByRole("button", { name: label }));
    expect(await dialog.findByText(t(key))).toBeVisible();
    expect(dialog.getByRole("button", { name: "Download filing copy" })).toBeVisible();
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(t(key)));
    expect(api.readOpenedFormCase).not.toHaveBeenCalled();
  });
});

describe("an approval a colleague gave first", () => {
  const refused = () => Object.assign(new Error("form not found, not reviewable, or your own"), { code: "22023" });

  it.each([["Looks complete", true], ["", false]])("shows the signature now on file, and doubts only a written note (%s)", async (note, unsure) => {
    const api = makeApi();
    const { t } = show(api);
    const dialog = await openReview();
    expect(await dialog.findByText(/^Signed by Hoa Dinh, Dec 22, 2026/)).toBeVisible();
    if (note) fireEvent.change(dialog.getByRole("textbox"), { target: { value: note } });
    api.approveForm.mockImplementationOnce(async () => { api.inbox.rows = []; throw refused(); });
    api.formFilingStatus.mockResolvedValueOnce({ ...drawn, status: "approved", filerSignedAt: "2026-12-24T15:00:00Z" });
    await press(dialog, "Approve");
    expect(await dialog.findByText(t("steward.reviewApprovedConfirmed"))).toBeVisible();
    expect(dialog.getByText(/^Signed by Hoa Dinh, Dec 24, 2026/)).toBeVisible();
    expect(dialog.queryByText(/Dec 22, 2026/)).toBeNull();
    expect(Boolean(dialog.queryByText(t("steward.approvedNoteUnsure")))).toBe(unsure);
  });
});

describe("why a filing copy failed", () => {
  const client = { auth: { getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }) } };
  const answer = (status, body = {}) => async () => ({ ok: false, status, headers: { get: () => "application/json" }, json: async () => body });

  it.each([
    ["a refused reader", answer(404), "forms.filing.downloadUnavailable"],
    ["an ended sign-in", answer(401), "forms.filing.downloadSignIn"],
    ["a server that cannot build it", answer(503), "forms.filing.downloadError"],
    ["no answer", async () => { throw new TypeError("Failed to fetch"); }, "forms.filing.downloadNoAnswer"],
    ["the deadline", async () => { throw new DOMException("Aborted", "AbortError"); }, "forms.filing.downloadNoAnswer"],
  ])("names %s", async (_name, fetcher, key) => {
    const failure = await downloadFormFiling(client, "form-1", "en", fetcher).catch((error) => error);
    expect(filingFailureKey(failure)).toBe(key);
  });

  it("blames the connection, not the sign-in, when the token could not be renewed", async () => {
    const offline = { auth: { getSession: async () => ({ data: { session: null }, error: Object.assign(new Error("Failed to fetch"), { name: "AuthRetryableFetchError", status: 0 }) }) } };
    const failure = await downloadFormFiling(offline, "form-1", "en", vi.fn()).catch((error) => error);
    expect(filingFailureKey(failure)).toBe("forms.filing.downloadNoAnswer");
  });

  it("names a missing session", async () => {
    const signedOut = { auth: { getSession: async () => ({ data: { session: null }, error: null }) } };
    const failure = await downloadFormFiling(signedOut, "form-1", "en", vi.fn()).catch((error) => error);
    expect(filingFailureKey(failure)).toBe("forms.filing.downloadSignIn");
  });
});
