// #15959, step one, on the website: staff get a file of a member's, or read a
// form the member handed in, only after the entry stands in the member's
// access history. If it cannot be written nothing opens and the page says so.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StewardCaseFiles } from "../src/components/StewardCaseFiles.jsx";
import { presentAccessHistory } from "../src/features/accessHistory/presenters.js";
import { normalizeAccessEvent } from "../src/features/accessHistory/event.js";
import { ConversationFormReader } from "../src/features/conversationItems/ConversationFormReader.jsx";
import { conversationItemCopy } from "../src/features/conversationItems/copy.js";
import { createConversationItemsApi } from "../src/features/conversationItems/api.js";
import { CaseAttachedPayProofPanel, StewardSharedPayProofPanel } from "../src/features/payProofLog/PayAndProofSharedPanels.jsx";
import { caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberFileOpeningError, recordFormOpening, recordMemberFileOpening } from "../src/lib/memberFileOpening.js";
import { memberCaseFileBlob, staffCaseFileBlob } from "../src/lib/memberApi.js";
import { StewardView } from "../src/views/StewardView.jsx";

const sensitive = vi.hoisted(() => ({ payFile: vi.fn() }));
vi.mock("../src/lib/sensitiveContentApi.js", async (original) => ({ ...(await original()), downloadSensitiveEvidenceLogFile: sensitive.payFile }));

const REFUSED = { data: null, error: { code: "42501", message: "not authorized" } };
const UNIONLESS = { data: null, error: { code: "55000", message: "no union to record this opening in" } };
const DOWN = { data: null, error: { code: "08006", message: "connection failure" } };
const DONE = { data: { ok: true, recorded: true, id: "entry-1" }, error: null };
const answering = (...answers) => { const rpc = vi.fn(); for (const answer of answers) rpc.mockResolvedValueOnce(answer); return { rpc }; };
const inLanguage = (lang, node) => <LanguageProvider lang={lang}>{node}</LanguageProvider>;

beforeEach(() => {
  sensitive.payFile.mockReset().mockResolvedValue(new Blob(["stub"]));
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:file"), revokeObjectURL: vi.fn() }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the entry before the file", () => {
  it("asks for this kind and this file, and goes on for an entry, for one's own and for practice", async () => {
    for (const data of [DONE.data, { ok: true, recorded: false }, { ok: true, recorded: false, practice: true }]) {
      const client = answering({ data, error: null });
      await recordMemberFileOpening(client, "case_file", "file-1");
      expect(client.rpc).toHaveBeenCalledWith("record_member_file_opening", { p_kind: "case_file", p_id: "file-1" });
    }
  });

  it("asks once more by itself when a long case save kept the entry waiting, and only once", async () => {
    const busy = { data: null, error: { code: "55P03", message: "canceling statement due to lock timeout" } };
    const freed = answering(busy, DONE);
    await expect(recordMemberFileOpening(freed, "form", "f")).resolves.toBeUndefined();
    expect(freed.rpc).toHaveBeenCalledTimes(2);
    const still = answering(busy, busy, DONE);
    await expect(recordMemberFileOpening(still, "form", "f")).rejects.toMatchObject({ reason: "unrecorded" });
    expect(still.rpc).toHaveBeenCalledTimes(2);
  });

  it("opens as before while the server does not have the function yet", async () => {
    await expect(recordMemberFileOpening(answering({ data: null, error: { code: "PGRST202", message: "not found" } }), "form", "f")).resolves.toBeUndefined();
  });

  // The network answers nothing here: what counts is whether it was asked.
  const signedIn = (client) => ({ ...client, auth: { getSession: async () => ({ data: { session: { access_token: "token", user: { id: "steward-1" } } }, error: null }) } });
  it("fetches a case file for staff only after the entry, and never without it", async () => {
    const client = signedIn(answering(DONE));
    const fetch = vi.fn(async () => { expect(client.rpc).toHaveBeenCalledTimes(1); throw new TypeError("offline"); });
    vi.stubGlobal("fetch", fetch);
    await expect(staffCaseFileBlob(client, { id: "file-1" })).rejects.toMatchObject({ privateFileCode: "unavailable" });
    expect(fetch).toHaveBeenCalled();
    fetch.mockClear();
    for (const [answer, code] of [[REFUSED, "opening-refused"], [UNIONLESS, "opening-unionless"], [DOWN, "opening-unrecorded"]]) {
      await expect(staffCaseFileBlob(signedIn(answering(answer)), { id: "file-1" })).rejects.toMatchObject({ privateFileCode: code });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks nothing for a staff person's own case, also when the request would fail", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetch);
    const own = signedIn(answering(DOWN)), other = signedIn(answering(DOWN));
    await expect(staffCaseFileBlob(own, { id: "file-1" }, "steward-1")).rejects.toMatchObject({ privateFileCode: "unavailable" });
    expect(own.rpc).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(staffCaseFileBlob(other, { id: "file-1" }, "member-1")).rejects.toMatchObject({ privateFileCode: "opening-unrecorded" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("asks nothing for a member's own case page", async () => {
    const client = signedIn(answering()), fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetch);
    await expect(memberCaseFileBlob(client, { id: "file-1" })).rejects.toMatchObject({ privateFileCode: "unavailable" });
    expect(fetch).toHaveBeenCalled();
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("asks nothing for one's own form, and asks when it is somebody else's or its owner cannot be read", async () => {
    const owned = (reply) => ({ ...answering(DOWN), from: vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: reply }) }) })), auth: { getSession: async () => ({ data: { session: { user: { id: "member-1" } } } }) } });
    const own = owned(async () => ({ data: { user_id: "member-1" }, error: null }));
    await expect(createConversationItemsApi(own).recordFormOpening("form-a")).resolves.toBeUndefined();
    expect(own.rpc).not.toHaveBeenCalled();
    for (const reply of [async () => ({ data: { user_id: "member-2" }, error: null }), async () => ({ data: null, error: null }), async () => ({ data: { user_id: "member-1" }, error: { code: "42501" } }), async () => { throw new TypeError("offline"); }]) {
      const other = owned(reply);
      await expect(recordFormOpening(other, "form-a", "member-1")).rejects.toMatchObject({ reason: "unrecorded" });
      expect(other.rpc).toHaveBeenCalledTimes(1);
    }
    await expect(recordFormOpening(owned(async () => ({ data: null, error: null })), "form-a", null)).rejects.toMatchObject({ reason: "unrecorded" });
  });

  it("answers a shared demo visitor's form as practice, without a request", async () => {
    const recordFormOpening = vi.fn();
    await expect(caseDeskPracticeWrites({ recordFormOpening }).recordFormOpening("form-1")).resolves.toMatchObject({ ok: true, practice: true });
    expect(recordFormOpening).not.toHaveBeenCalled();
  });
});

describe.each(["en", "es"])("what staff see in %s", (lang) => {
  const t = (key, vars) => translate(lang, key, vars);
  const fileFailure = (reason) => Object.assign(new Error("closed"), { privateFileCode: `opening-${reason}`, details: `private_file_opening_${reason}` });

  // Nothing says which union the item belongs to: trying again cannot help.
  it("says that no union is recorded for a file or form, without Try again", async () => {
    vi.spyOn(window, "open").mockImplementation(() => ({ close: vi.fn(), opener: null, location: "" }));
    const files = { loadCaseFiles: vi.fn(async () => [{ id: "file-1", filename: "letter.pdf", sizeBytes: 2048 }]), canWriteCaseFiles: vi.fn(async () => false), openCaseFile: vi.fn().mockRejectedValue(fileFailure("unionless")) };
    const caseFile = render(inLanguage(lang, <StewardCaseFiles caseId="case-1" ownerId="member-1" actorId="steward-1" api={files} />));
    fireEvent.click(await screen.findByRole("button", { name: `${t("cases.openDocument")}: letter.pdf` }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("rpcError.private_file_opening_unionless"));
    expect(screen.queryByRole("button", { name: `${t("app.tryAgain")}: letter.pdf` })).toBeNull();
    caseFile.unmount();

    const entry = { id: "e1", entryKind: "pay_stub", title: "Stub", recordedAt: "2026-12-14T22:20:00Z", timeZone: "America/New_York", memberName: "Ana Fictional", files: [{ id: "file-9", filename: "stub.pdf", sizeBytes: 2048 }] };
    const rpc = vi.fn(async (name) => (name === "record_member_file_opening" ? UNIONLESS : { data: { enabled: true, entries: [entry], hasMore: false, totalCount: 1 }, error: null }));
    const proof = render(inLanguage(lang, <StewardSharedPayProofPanel client={{ rpc }} organizationConfiguration={{ switches: { "features.rights.pay_and_proof_log": true } }} />));
    fireEvent.click(await screen.findByRole("button", { name: t("payProofLog.openFile") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("rpcError.private_file_opening_unionless"));
    expect(screen.queryByRole("button", { name: `${t("app.tryAgain")}: stub.pdf` })).toBeNull();
    expect(sensitive.payFile).not.toHaveBeenCalled();
    proof.unmount();

    const text = conversationItemCopy(lang), api = { form: vi.fn(), recordFormOpening: vi.fn().mockRejectedValue(new MemberFileOpeningError("unionless")) };
    render(inLanguage(lang, <ConversationFormReader api={api} formId="form-a" onClose={vi.fn()} />));
    expect(await screen.findByRole("alert")).toHaveTextContent(text.formUnionless);
    expect(text.formUnionless).toContain(t("nav.forms"));
    expect(screen.queryByRole("button", { name: text.retry })).toBeNull();
    expect(api.form).not.toHaveBeenCalled();
  });

  it("offers a case file again when its entry could not be written, and not when it was refused", async () => {
    vi.spyOn(window, "open").mockImplementation(() => ({ close: vi.fn(), opener: null, location: "" }));
    const api = {
      loadCaseFiles: vi.fn(async () => [{ id: "file-1", filename: "letter.pdf", sizeBytes: 2048 }]), canWriteCaseFiles: vi.fn(async () => false),
      openCaseFile: vi.fn().mockRejectedValueOnce(fileFailure("unrecorded")).mockResolvedValueOnce(new Blob(["letter"])).mockRejectedValueOnce(fileFailure("refused")),
    };
    render(inLanguage(lang, <StewardCaseFiles caseId="case-1" ownerId="member-1" actorId="steward-1" api={api} />));
    const open = await screen.findByRole("button", { name: `${t("cases.openDocument")}: letter.pdf` });
    fireEvent.click(open);
    expect(await screen.findByRole("alert")).toHaveTextContent(t("rpcError.private_file_opening_unrecorded"));
    fireEvent.click(screen.getByRole("button", { name: `${t("app.tryAgain")}: letter.pdf` }));
    await waitFor(() => expect(api.openCaseFile).toHaveBeenCalledTimes(2));
    expect(api.openCaseFile).toHaveBeenLastCalledWith(expect.objectContaining({ id: "file-1" }), "member-1");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    fireEvent.click(open);
    expect(await screen.findByRole("alert")).toHaveTextContent(t("rpcError.private_file_opening_refused"));
    expect(screen.queryByRole("button", { name: `${t("app.tryAgain")}: letter.pdf` })).toBeNull();
  });

  it("downloads a shared Pay and proof file only after its entry", async () => {
    const entry = { id: "e1", entryKind: "pay_stub", title: "Stub", recordedAt: "2026-12-14T22:20:00Z", timeZone: "America/New_York", memberName: "Ana Fictional", files: [{ id: "file-9", filename: "stub.pdf", sizeBytes: 2048 }] };
    const openings = [DOWN, DONE];
    const rpc = vi.fn(async (name) => (name === "record_member_file_opening" ? openings.shift()
      : { data: { enabled: true, entries: [entry], hasMore: false, totalCount: 1 }, error: null }));
    render(inLanguage(lang, <StewardSharedPayProofPanel client={{ rpc }} organizationConfiguration={{ switches: { "features.rights.pay_and_proof_log": true } }} />));
    fireEvent.click(await screen.findByRole("button", { name: t("payProofLog.openFile") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("rpcError.private_file_opening_unrecorded"));
    expect(sensitive.payFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: `${t("app.tryAgain")}: stub.pdf` }));
    await waitFor(() => expect(sensitive.payFile).toHaveBeenCalledTimes(1));
    expect(rpc).toHaveBeenCalledWith("record_member_file_opening", { p_kind: "pay_proof_file", p_id: "file-9" });
  });

  it("opens the member's own attached proof on their own case page without a request", async () => {
    const entry = { id: "e1", entryKind: "pay_stub", title: "Stub", recordedAt: "2026-12-14T22:20:00Z", timeZone: "America/New_York", userId: "member-1", files: [{ id: "file-9", filename: "stub.pdf", sizeBytes: 2048 }] };
    const rpc = vi.fn(async (name) => (name === "record_member_file_opening" ? DOWN : { data: { enabled: true, entries: [entry] }, error: null }));
    const panel = (reader) => inLanguage(lang, <CaseAttachedPayProofPanel key={reader} client={{ rpc, auth: { getSession: async () => ({ data: { session: { user: { id: reader } } } }) } }} caseId="case-1" organizationConfiguration={{ switches: { "features.rights.pay_and_proof_log": true } }} />);
    const shown = render(panel("member-1"));
    fireEvent.click(await screen.findByRole("button", { name: t("payProofLog.openFile") }));
    await waitFor(() => expect(sensitive.payFile).toHaveBeenCalledTimes(1));
    expect(rpc).not.toHaveBeenCalledWith("record_member_file_opening", expect.anything());
    shown.rerender(panel("steward-1"));
    fireEvent.click(await screen.findByRole("button", { name: t("payProofLog.openFile") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("rpcError.private_file_opening_unrecorded"));
    expect(sensitive.payFile).toHaveBeenCalledTimes(1);
  });

  it("does not offer the earlier file again under a later upload's own message", async () => {
    vi.spyOn(window, "open").mockImplementation(() => ({ close: vi.fn(), opener: null, location: "" }));
    const api = { loadCaseFiles: vi.fn(async () => [{ id: "file-1", filename: "letter.pdf", sizeBytes: 2048 }]), canWriteCaseFiles: vi.fn(async () => true),
      openCaseFile: vi.fn().mockRejectedValue(fileFailure("unrecorded")), addCaseFile: vi.fn(async () => ({})) };
    render(inLanguage(lang, <StewardCaseFiles caseId="case-1" actorId="steward-1" api={api} onChanged={vi.fn().mockRejectedValue(new Error("offline"))} />));
    fireEvent.click(await screen.findByRole("button", { name: `${t("cases.openDocument")}: letter.pdf` }));
    expect(await screen.findByRole("button", { name: `${t("app.tryAgain")}: letter.pdf` })).toBeVisible();
    await waitFor(() => expect(document.querySelector('input[type="file"]')).not.toBeNull());
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(["x"], "later.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(document.querySelector(".evidence-upload__upload")).toBeEnabled());
    fireEvent.click(document.querySelector(".evidence-upload__upload"));
    await waitFor(() => expect(api.addCaseFile).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(t("app.loadFailed"))).toBeVisible();
    expect(screen.queryByRole("button", { name: `${t("app.tryAgain")}: letter.pdf` })).toBeNull();
  });

  it("shows a handed-in form to the Steward only after its entry, with Try again", async () => {
    const form = { id: "form-1", userId: "member-1", memberInitials: "HD", memberName: "Hoa Dinh", templateKey: "grievance", status: "submitted", submittedAt: "2026-12-22T16:40:00Z",
      answers: { summary: "No notice of overtime", incident_date: "2026-12-18", narrative: "Third time.", remedy: "Follow the notice window", witnesses: "None" } };
    const api = {
      loadDesk: vi.fn(async () => ({ queue: [], threads: [], broadcasts: [], formsInbox: [form], kpis: { openRequests: 0, membersCovered: 2, awaitingReply: 0, broadcasts30d: 0 } })),
      loadForms: vi.fn(async () => ({ rows: [form], nextCursor: null, total: 1 })),
      recordFormOpening: vi.fn().mockRejectedValueOnce(new MemberFileOpeningError("unrecorded")).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new MemberFileOpeningError("refused")).mockRejectedValueOnce(new MemberFileOpeningError("unionless")),
    };
    render(inLanguage(lang, <StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={vi.fn()} />));
    await waitFor(() => expect(document.getElementById("steward-forms")).not.toBeNull());
    const row = await within(document.getElementById("steward-forms")).findByRole("button", { name: /Hoa Dinh/ });
    fireEvent.click(row);
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByRole("alert")).toHaveTextContent(t("steward.formOpeningUnrecorded"));
    expect(dialog.queryByText("No notice of overtime")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: t("steward.tryAgain") }));
    expect(await dialog.findByText("No notice of overtime")).toBeVisible();
    expect(api.recordFormOpening).toHaveBeenCalledWith("form-1");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(row);
    const again = within(await screen.findByRole("dialog"));
    expect(await again.findByRole("alert")).toHaveTextContent(t("steward.formOpeningRefused"));
    expect(again.queryByRole("button", { name: t("steward.tryAgain") })).toBeNull();
    expect(again.queryByText("No notice of overtime")).toBeNull();
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(row);
    const last = within(await screen.findByRole("dialog"));
    expect(await last.findByRole("alert")).toHaveTextContent(t("steward.formOpeningUnionless"));
    expect(last.queryByRole("button", { name: t("steward.tryAgain") })).toBeNull();
  });

  it("reads an encrypted form's answers when it is opened, after its entry, and approves what it showed", async () => {
    const form = { id: "form-1", userId: "member-1", memberInitials: "HD", memberName: "Hoa Dinh", templateKey: "fmla_self", status: "submitted", submittedAt: "2026-12-22T16:40:00Z",
      answers: {}, sealed: true, answersUnread: true, answersVersion: "v1" };
    const steps = [];
    let version = "v1";
    const list = () => [{ ...form, answersVersion: version }];
    const api = {
      loadDesk: vi.fn(async () => ({ queue: [], threads: [], broadcasts: [], formsInbox: list(), kpis: { openRequests: 0, membersCovered: 2, awaitingReply: 0, broadcasts30d: 0 } })),
      loadForms: vi.fn(async () => ({ rows: list(), nextCursor: null, total: 1 })),
      recordFormOpening: vi.fn(async () => { steps.push("entry"); }),
      openFormAnswers: vi.fn(async () => { steps.push("answers"); return { answers: { condition_start: "2026-12-18" }, dataVersion: version, sealed: true }; })
        .mockImplementationOnce(async () => { steps.push("answers"); return { answers: {}, sealed: true, answersUnavailable: true }; }),
      startFormReview: vi.fn(async () => { version = "v2"; }),
      approveForm: vi.fn(async () => null),
    };
    render(inLanguage(lang, <StewardView data={{ member: { id: "steward-1", initials: "SO" } }} api={api} onNotice={vi.fn()} />));
    await waitFor(() => expect(document.getElementById("steward-forms")).not.toBeNull());
    const row = await within(document.getElementById("steward-forms")).findByRole("button", { name: /Hoa Dinh/ });
    expect(steps).toEqual([]);
    fireEvent.click(row);
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText(t("forms.sealedAnswersUnavailable"))).toBeVisible();
    expect(steps).toEqual(["entry", "answers"]);
    expect(dialog.getByRole("button", { name: t("steward.approve") })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(dialog.getByRole("button", { name: t("steward.tryAgain") }));
    await waitFor(() => expect(dialog.queryByText(t("forms.sealedAnswersUnavailable"))).toBeNull());
    await waitFor(() => expect(dialog.getByRole("button", { name: t("steward.startReview") })).toBeVisible());
    // The desk reads its list again; the answers only because they changed.
    fireEvent.click(dialog.getByRole("button", { name: t("steward.startReview") }));
    await waitFor(() => expect(api.openFormAnswers).toHaveBeenCalledTimes(3));
    expect(api.recordFormOpening).toHaveBeenCalledTimes(1);
    expect(api.openFormAnswers).toHaveBeenLastCalledWith({ id: "form-1", templateKey: "fmla_self" });
    await waitFor(() => expect(dialog.getByRole("button", { name: t("steward.approve") })).toBeVisible());
    fireEvent.click(dialog.getByRole("button", { name: t("steward.approve") }));
    await waitFor(() => expect(api.approveForm).toHaveBeenCalledTimes(1));
    expect(api.approveForm.mock.calls[0][2]).toMatchObject({ templateKey: "fmla_self", answers: { condition_start: "2026-12-18" }, dataVersion: "v2" });
  });

  it("reads a form in a conversation only after its entry, once for each window", async () => {
    const text = conversationItemCopy(lang);
    const value = { item: { id: "form-a", title: "A shared form" }, template: { steps: [{ fields: [{ key: "reason", type: "text", labelKey: "Fictional reason" }] }] }, answers: { reason: "Permitted answer" } };
    const api = { form: vi.fn(async () => value), recordFormOpening: vi.fn().mockRejectedValueOnce(new MemberFileOpeningError("unrecorded")).mockResolvedValue(undefined) };
    render(inLanguage(lang, <ConversationFormReader api={api} formId="form-a" onClose={vi.fn()} />));
    expect(await screen.findByRole("alert")).toHaveTextContent(text.formUnrecorded);
    expect(api.form).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: text.retry }));
    expect(await screen.findByText("Permitted answer")).toBeVisible();
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(api.form).toHaveBeenCalledTimes(2));
    expect(api.recordFormOpening).toHaveBeenCalledTimes(2);
  });

  it("names each new entry on the member's page, without a file name", () => {
    const base = { organizationId: "org", subjectUserId: "member", actorLabel: "Heidi", actorRole: "steward", occurredAt: "2026-12-26T15:00:00Z", entityId: "8f0f" };
    const events = [["viewed_form", "form"], ["opened_case_file", "case_file"], ["opened_form_file", "form_file"], ["opened_pay_proof_file", "pay_proof_file"]]
      .map(([action, entityType], at) => normalizeAccessEvent({ ...base, id: `e${at}`, action, entityType }));
    expect(presentAccessHistory({ ok: true, rangeDays: 30, events }, lang).events.map((event) => event.label)).toEqual(lang === "es"
      ? ["Heidi vio tu formulario", "Heidi abrió un archivo de tu asunto", "Heidi abrió un archivo de tu formulario", "Heidi abrió un archivo que compartiste de tu registro de pago y pruebas"]
      : ["Heidi viewed your form", "Heidi opened a file in your issue", "Heidi opened a file of your form", "Heidi opened a file you shared from your Pay and proof log"]);
  });
});

it("offers Retry when the entry gets no answer in time", async () => {
  vi.useFakeTimers();
  try {
    const recordFormOpening = createConversationItemsApi({ rpc: () => new Promise(() => {}) }).recordFormOpening;
    const form = vi.fn();
    render(inLanguage("en", <ConversationFormReader api={{ form, recordFormOpening }} formId="form-a" onClose={vi.fn()} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(screen.getByRole("alert")).toHaveTextContent(conversationItemCopy("en").formUnrecorded);
    expect(screen.getByRole("button", { name: conversationItemCopy("en").retry })).toBeVisible();
    expect(form).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("gives the conversation's reader the call for a form", async () => {
  const client = answering(DONE);
  await createConversationItemsApi(client).recordFormOpening("form-a");
  expect(client.rpc).toHaveBeenCalledWith("record_member_file_opening", { p_kind: "form", p_id: "form-a" });
});
