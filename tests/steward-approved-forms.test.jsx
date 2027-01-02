// UX-UG-STEWARD-CANNOT-FIND-AN-APPROVED-FORM-AGAIN-20261224 (#16025): "Approved" is one more choice in the
// Steward's Forms review. It is there only when the server can list approved forms; until then the page is as before.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StewardView } from "../src/views/StewardView.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadStewardApprovedForms } from "../src/lib/memberApi.js";

const waiting = {
  id: "form-1", userId: "member-1", memberInitials: "HD", memberName: "Hoa Dinh", templateKey: "grievance", status: "submitted", submittedAt: "2026-12-22T16:40:00Z",
  answers: { summary: "No notice of overtime", incident_date: "2026-12-18", narrative: "Third time.", remedy: "Follow the notice window", witnesses: "None" },
};
const signed = { id: "form-8", userId: "member-8", memberInitials: "AR", memberName: "Ava Ramos", templateKey: "grievance", templateVersion: 1, status: "approved",
  approvedAt: "2026-12-23T15:00:00.123456+00:00", approvedByName: "Maureen Kearney", signedAt: "2026-12-22T16:35:00Z" };
const plain = { ...signed, id: "form-9", memberName: "Luis Ortega", memberInitials: "LO", templateKey: "service_request", approvedByName: null, signedAt: null };
const status = { formId: "form-8", status: "approved", filerSigned: true, filerSignedAt: signed.signedAt, signatureRequired: true, filerSignatureKind: "drawn", filerTypedName: null, attachments: [] };
const page = (rows, nextCursor = null) => ({ rows, nextCursor, total: null });

function makeApi(approved = async () => page([signed, plain])) {
  let rows = [waiting];
  return {
    loadDesk: vi.fn(async () => ({ queue: [], threads: [], broadcasts: [], formsInbox: [...rows], kpis: { openRequests: 0, membersCovered: 2, awaitingReply: 0, broadcasts30d: 0 } })),
    loadForms: vi.fn(async () => ({ rows: [...rows], nextCursor: null, total: rows.length })),
    loadApprovedForms: vi.fn(approved),
    startFormReview: vi.fn().mockResolvedValue({}),
    approveForm: vi.fn(async () => { rows = []; return {}; }),
    approveAndOpenCase: vi.fn(async () => { rows = []; return {}; }),
    returnForm: vi.fn(),
    formFilingStatus: vi.fn().mockResolvedValue(status),
    loadFormFilingCopy: vi.fn(async (id) => new File(["%PDF-1.4"], `union-base-filing-${id}.pdf`, { type: "application/pdf" })),
  };
}

async function show(api, lang = "en") {
  const onNotice = vi.fn();
  const view = render(<LanguageProvider lang={lang}>
    <StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={onNotice} />
  </LanguageProvider>);
  await waitFor(() => expect(document.getElementById("steward-forms")).not.toBeNull());
  return { ...view, onNotice, t: (key, vars) => translate(lang, key, vars), forms: () => within(document.getElementById("steward-forms")) };
}
const choose = async ({ forms, t }) => fireEvent.click(await forms().findByRole("button", { name: t("steward.formStatusApproved") }));

let downloads;
beforeEach(() => {
  downloads = [];
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:filing"), revokeObjectURL: vi.fn() }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click() { downloads.push(this.download); });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the choice Approved", () => {
  it.each([
    ["en", /^Approved Dec 23, 2026.*10:00 AM (EST|ET) by Maureen Kearney · Signed Dec 22, 2026.*11:35 AM/],
    ["es", /^Aprobado el 23 dic 2026.*10:00.* por Maureen Kearney · Firmado el 22 dic 2026.*11:35/],
  ])("lists who, which form, the approval and the signing date, and opens the official copy (%s)", async (lang, line) => {
    const api = makeApi(), desk = await show(api, lang), { t, forms } = desk;
    await choose(desk);
    const row = await forms().findByRole("button", { name: /Ava Ramos/ });
    expect(within(row).getByText(line)).toBeVisible();
    expect(within(row).getByText(t("steward.formStatusApproved"))).toBeVisible();
    expect(forms().queryByText(/Hoa Dinh/)).toBeNull();
    const unsigned = forms().getByRole("button", { name: /Luis Ortega/ });
    expect(unsigned).not.toHaveTextContent(/Signed|Firmado/);
    expect(unsigned).not.toHaveTextContent(/ by | por /);
    expect(forms().queryByRole("button", { name: t("steward.sortNewest") })).toBeNull();
    expect(forms().queryByRole("button", { name: t("steward.sortOldest") })).toBeNull();

    row.focus();
    fireEvent.click(row);
    const dialog = within(await screen.findByRole("dialog"));
    const result = dialog.getByText(/Maureen Kearney/);
    await waitFor(() => expect(result).toHaveFocus());
    expect(await dialog.findByText(t("steward.signedDrawn"))).toBeVisible();
    for (const key of ["steward.approve", "steward.returnWithNote", "steward.startReview"]) expect(dialog.queryByRole("button", { name: t(key) })).toBeNull();
    expect(dialog.queryByRole("textbox")).toBeNull();
    expect(dialog.queryByText(t("steward.approvedCopyNow"))).toBeNull();
    fireEvent.click(await dialog.findByRole("button", { name: t("forms.filing.download") }));
    await waitFor(() => expect(downloads).toEqual(["union-base-filing-form-8.pdf"]));
    expect(api.loadFormFilingCopy).toHaveBeenCalledExactlyOnceWith("form-8", lang);
  });

  it("renews a file whose safety verdict has aged out", async () => {
    const stale = { ...status, attachments: [{ id: "file-1", filename: "schedule.pdf", confirmedAt: "2026-12-22T16:40:00Z", scanCurrent: false }] };
    const api = makeApi();
    api.formFilingStatus.mockResolvedValue(stale);
    api.recheckFormFile = vi.fn(async () => ({ status: "clean" }));
    const desk = await show(api);
    await choose(desk);
    fireEvent.click(await desk.forms().findByRole("button", { name: /Ava Ramos/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("Needs a fresh safety check")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: /Re-check this file: schedule\.pdf/ }));
    await waitFor(() => expect(api.recheckFormFile).toHaveBeenCalledExactlyOnceWith("file-1"));
    await waitFor(() => expect(api.formFilingStatus).toHaveBeenLastCalledWith("form-8"));
    await waitFor(() => expect(dialog.queryByText("Needs a fresh safety check")).toBeNull());
  });

  it("keeps the open review when the same form arrives approved, without its answers", async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const arrived = page([{ ...waiting, status: "approved", approvedAt: signed.approvedAt, approvedByName: "Maureen Kearney" }]);
    const api = makeApi(async ({ limit }) => (limit === 1 || !release ? page([signed]) : gate.then(() => arrived)));
    const desk = await show(api), { forms } = desk;
    await choose(desk);
    fireEvent.click(await forms().findByRole("button", { name: /Hoa Dinh/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("No notice of overtime")).toBeVisible();
    release();
    await waitFor(() => expect(api.loadApprovedForms.mock.calls.length).toBeGreaterThan(1));
    expect(dialog.getByText("No notice of overtime")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Approve" })).toBeVisible();
  });

  it("still offers the copy when the signature could not be read", async () => {
    const api = makeApi(), desk = await show(api);
    api.formFilingStatus.mockRejectedValue(new Error("form unavailable"));
    await choose(desk);
    fireEvent.click(await desk.forms().findByRole("button", { name: /Ava Ramos/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByRole("button", { name: "Download filing copy" })).toBeVisible();
    expect(dialog.queryByText(/^Signed by/)).toBeNull();
  });

  it("loads the next page after the last line, and counts only when it holds them all", async () => {
    const next = { approvedAt: signed.approvedAt, id: signed.id };
    const api = makeApi(async ({ limit, cursor }) => (limit === 1 ? page([signed]) : cursor ? page([plain]) : page([signed], next)));
    const desk = await show(api), { forms } = desk;
    await choose(desk);
    await forms().findByRole("button", { name: /Ava Ramos/ });
    expect(forms().getByText("Showing 1")).toBeVisible();
    expect(forms().queryByText(/^\d+ forms?$/)).toBeNull();
    fireEvent.click(forms().getByRole("button", { name: "Load more" }));
    await forms().findByRole("button", { name: /Luis Ortega/ });
    expect(api.loadApprovedForms).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: next }));
    expect(forms().getByText("2 forms")).toBeVisible();
  });

  it("says that there is none, that it may go on looking, and that it failed", async () => {
    let answer = async () => page([]);
    const api = makeApi((opts) => answer(opts)), desk = await show(api), { forms } = desk;
    await choose(desk);
    expect(await forms().findByText("No approved forms to show.")).toBeVisible();
    const again = async (next) => { answer = next; fireEvent.click(forms().getByRole("button", { name: "All" })); await forms().findByText(/Hoa Dinh/); await choose(desk); };
    await again(async () => page([], { approvedAt: signed.approvedAt, id: "x" }));
    expect(await forms().findByText("Nothing found so far. Select Load more to keep looking.")).toBeVisible();
    expect(forms().getByRole("button", { name: "Load more" })).toBeVisible();
    await again(async () => { throw new Error("statement timeout"); });
    expect(await forms().findByRole("alert")).toBeVisible();
    answer = async () => page([signed]);
    fireEvent.click(forms().getByRole("button", { name: "Try again" }));
    expect(await forms().findByRole("button", { name: /Ava Ramos/ })).toBeVisible();
  });

  it("tells a Steward who just approved where the form is, tied to the result", async () => {
    const api = makeApi(), desk = await show(api), { t, forms } = desk;
    await forms().findByRole("button", { name: "Approved" });
    fireEvent.click(await forms().findByRole("button", { name: /Hoa Dinh/ }));
    const dialog = within(await screen.findByRole("dialog")), approve = dialog.getByRole("button", { name: "Approve" });
    await waitFor(() => expect(approve).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(approve);
    expect(await dialog.findByText(t("steward.reviewApproved"))).toHaveAccessibleDescription("You can open this form again in this inbox under Approved.");
    expect(dialog.queryByText(t("steward.approvedCopyNow"))).toBeNull();
  });

  it("promises no list for a form whose new case the Steward may not read", async () => {
    const api = makeApi(), desk = await show(api), { t, forms } = desk;
    await forms().findByRole("button", { name: "Approved" });
    fireEvent.click(await forms().findByRole("button", { name: /Hoa Dinh/ }));
    const dialog = within(await screen.findByRole("dialog")), approve = dialog.getByRole("button", { name: "Approve & open issue" });
    await waitFor(() => expect(approve).not.toHaveAttribute("aria-disabled", "true"));
    api.formFilingStatus.mockRejectedValue(Object.assign(new Error("form unavailable"), { code: "22023" }));
    fireEvent.click(approve);
    expect(await dialog.findByText(t("steward.reviewApprovedCase"))).toHaveAccessibleDescription(t("steward.approvedCopyWithCase"));
    expect(dialog.queryByRole("button", { name: "Download filing copy" })).toBeNull();
  });
});

describe("a server without the list", () => {
  it("shows no such choice, says nothing about it, and keeps the sentence that there is no list", async () => {
    const api = makeApi(async () => null), desk = await show(api), { t, forms, onNotice } = desk;
    await waitFor(() => expect(api.loadApprovedForms).toHaveBeenCalled());
    fireEvent.click(await forms().findByRole("button", { name: /Hoa Dinh/ }));
    expect(forms().queryByRole("button", { name: "Approved", hidden: true })).toBeNull();
    expect(onNotice).not.toHaveBeenCalled();
    const dialog = within(await screen.findByRole("dialog")), approve = dialog.getByRole("button", { name: "Approve" });
    await waitFor(() => expect(approve).not.toHaveAttribute("aria-disabled", "true"));
    api.loadFormFilingCopy.mockRejectedValue(Object.assign(new Error("Filing copy unavailable."), { filingReason: "unavailable" }));
    fireEvent.click(approve);
    expect(await dialog.findByText(t("steward.reviewApproved"))).toHaveAccessibleDescription(t("steward.approvedCopyNow"));
    fireEvent.click(await dialog.findByRole("button", { name: "Download filing copy" }));
    expect(await dialog.findByText(t("forms.filing.downloadUnavailable"))).toBeVisible();
  });

  it("goes back to All when the list turns out to be missing after all", async () => {
    const api = makeApi(async ({ limit }) => { if (limit === 1) throw new Error("no answer"); return null; });
    const desk = await show(api), { forms } = desk;
    await choose(desk);
    await waitFor(() => expect(forms().queryByRole("button", { name: "Approved" })).toBeNull());
    expect(forms().getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
    expect(await forms().findByRole("button", { name: /Hoa Dinh/ })).toBeVisible();
  });

  it("asks a server that has no such function once", async () => {
    const client = { rpc: vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } })) };
    expect(await loadStewardApprovedForms(client)).toBeNull();
    expect(await loadStewardApprovedForms(client)).toBeNull();
    expect(client.rpc).toHaveBeenCalledOnce();
  });
});

describe("reading the list", () => {
  const line = { id: "form-8", userId: "member-8", memberName: "Ava Ramos", memberInitials: "AR", templateKey: "grievance", templateVersion: 2, templateScope: null, approvedAt: signed.approvedAt, approvedByName: null, signedAt: null };
  const next = { approvedAt: "2026-12-20T10:00:00.000001+00:00", id: "form-3" };

  it("walks past empty pages with the server's own place in the list, a few at most", async () => {
    const answers = [{ items: [], next }, { items: [line], next: null }];
    const client = { rpc: vi.fn(async () => ({ data: answers.shift(), error: null })) };
    const found = await loadStewardApprovedForms(client, { search: " Ava " });
    expect(found).toMatchObject({ nextCursor: null, total: null, rows: [{ id: "form-8", status: "approved", templateVersion: 2 }] });
    expect(client.rpc.mock.calls).toEqual([
      ["list_approved_member_forms", { p_search: "Ava", p_before_approved: null, p_before_id: null, p_limit: 50 }],
      ["list_approved_member_forms", { p_search: "Ava", p_before_approved: next.approvedAt, p_before_id: next.id, p_limit: 50 }],
    ]);
    const endless = { rpc: vi.fn(async () => ({ data: { items: [], next }, error: null })) };
    expect(await loadStewardApprovedForms(endless)).toEqual({ rows: [], nextCursor: next, total: null });
    expect(endless.rpc).toHaveBeenCalledTimes(5);
  });

  it("passes on any other failure", async () => {
    const client = { rpc: vi.fn(async () => ({ data: null, error: { code: "57014", message: "statement timeout" } })) };
    await expect(loadStewardApprovedForms(client)).rejects.toThrow();
    await expect(loadStewardApprovedForms(client)).rejects.toThrow();
    expect(client.rpc).toHaveBeenCalledTimes(2);
  });
});
