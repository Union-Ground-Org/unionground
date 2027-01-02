import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { EVIDENCE_UPLOAD_MAX_BYTES } from "../src/lib/evidenceUpload.js";
import { EvidenceUploadPracticeContext } from "../src/lib/evidenceUploadPractice.js";
import { UPLOAD_PRACTICE_NOTICE_KEY } from "../src/lib/attachmentPracticeHint.js";
import { MemberCaseWizard } from "../src/features/caseIntake/MemberCaseWizard.jsx";
import { CasesView } from "../src/views/CasesView.jsx";

const member = { id: "member-1", organizationId: "org-1", chapterId: "chapter-1", membershipStatus: "active" };
const receipt = { caseId: "new-case", reference: "GR-2026-42" };
const key = (name) => `caseIntake.wizard.${name}`;
const file = (name) => new File(["evidence"], name, { type: "application/pdf" });
const defer = () => {
  let resolve;
  const promise = new Promise((ok) => { resolve = ok; });
  return { promise, resolve };
};

afterEach(() => { cleanup(); vi.useRealTimers(); });

function setup(props = {}, lang = "en", practice = null) {
  const tr = (name) => t(lang, name, { page: t(lang, "nav.myCases") });
  const page = (changes) => <LanguageProvider lang={lang} caseTypes={changes.caseTypes}>
    <EvidenceUploadPracticeContext.Provider value={practice}>
      <CasesView data={{ member, cases: [] }} {...props} {...changes} />
    </EvidenceUploadPracticeContext.Provider>
  </LanguageProvider>;
  const view = render(page({}));
  const open = () => {
    fireEvent.click(screen.getByRole("button", { name: tr("mcases.startCase") }));
    return within(screen.getByRole("dialog"));
  };
  return {
    form: open(), open,
    rerender: (changes) => view.rerender(page(changes)),
    tr,
  };
}

function advance(form, tr, count = 1) {
  for (let index = 0; index < count; index++) fireEvent.click(form.getByRole("button", { name: tr(key("next")) }));
}

function title(form, tr, value = "Unsafe schedule") {
  fireEvent.change(form.getByRole("textbox", { name: tr("caseIntake.title") }), { target: { value } });
}

function submit(form, tr) {
  fireEvent.click(form.getByRole("button", { name: tr("cases.createCase") }));
}

async function stageAndReview(form, tr, names = ["note.pdf"]) {
  title(form, tr);
  advance(form, tr, 2);
  fireEvent.change(form.getByLabelText(tr(key("pickFiles"))), { target: { files: names.map(file) } });
  await form.findByText(names.at(-1));
  advance(form, tr);
}

it("asks for no contract articles", () => {
  const { form, tr } = setup();
  title(form, tr);
  advance(form, tr);
  expect(form.queryByLabelText(tr("cases.contractArticles"))).toBeNull();
  expect(form.queryByRole("textbox", { name: /articles/i })).toBeNull();
});

describe("member case filing", () => {
  it.each([
    ["en", undefined, "The issue reference isn’t available yet."],
    ["es", undefined, "La referencia del asunto aún no está disponible."],
    ["en", "ff477bcc-20ed-4684-91ad-bba818650946", "The issue reference isn’t available yet."],
  ])("shows a localized receipt without exposing an internal ID (%s, reference: %s)", async (lang, reference, fallback) => {
    const caseId = "8a184db9-eee2-45aa-9b3c-5305758ca8d5";
    const { form, tr } = setup({ onCreateCase: vi.fn().mockResolvedValue({ caseId, reference }) }, lang);
    title(form, tr);
    advance(form, tr, 3);
    submit(form, tr);
    expect(await form.findByText(fallback)).toBeVisible();
    expect(form.queryByText(caseId, { exact: false })).not.toBeInTheDocument();
    if (reference) expect(form.queryByText(reference, { exact: false })).not.toBeInTheDocument();
    fireEvent.click(form.getByRole("button", { name: tr("dialogs.close") }));
    expect(await screen.findByText(tr(key("filingPaused")))).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(fallback)).toBeVisible();
    expect(screen.queryByText(caseId, { exact: false })).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("does not file under another tab's chapter and keeps the draft in %s", async (lang) => {
    const create = vi.fn();
    const upload = vi.fn();
    const verify = vi.fn().mockRejectedValueOnce(new Error("Read unavailable"))
      .mockImplementation((expected) => Promise.resolve(expected === "chapter-2"));
    const { form, tr } = setup({ onCreateCase: create, onAddCaseFile: upload, verifyIntakeChapter: verify }, lang);
    await stageAndReview(form, tr);
    submit(form, tr);
    expect(await form.findByText(tr(key("chapterUnavailable")))).toBeVisible();
    submit(form, tr);
    expect(await form.findByText(tr(key("chapterChanged")))).toBeVisible();
    expect(verify).toHaveBeenNthCalledWith(2, "chapter-1");
    expect(form.getByText("Unsafe schedule")).toBeVisible();
    expect(form.getByText("note.pdf")).toBeVisible();
    expect(create).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it("withholds the receipt and all bytes for a case created in another chapter", async () => {
    const otherChapterReceipt = { ...receipt, chapter_id: "chapter-2" };
    const create = vi.fn().mockResolvedValue(otherChapterReceipt);
    const upload = vi.fn();
    const verifyCase = vi.fn(async (result, expected) => result.chapter_id === expected);
    const { form, tr } = setup({ onCreateCase: create, onAddCaseFile: upload,
      verifyIntakeChapter: async () => true, verifyCreatedCase: verifyCase });
    await stageAndReview(form, tr);
    submit(form, tr);
    expect(await form.findByText(tr(key("caseScopeChanged")))).toBeVisible();
    expect(verifyCase).toHaveBeenCalledWith(otherChapterReceipt, "chapter-1");
    expect(form.getByText("note.pdf")).toBeVisible();
    expect(form.queryByText(/GR-2026-42/)).not.toBeInTheDocument();
    fireEvent.click(form.getByRole("button", { name: tr(key("retryCaseCheck")) }));
    await form.findByText(tr(key("caseScopeChanged")));
    expect(create).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
  });

  it("stops after an in-flight upload when another tab switches chapters", async () => {
    const sent = defer();
    const upload = vi.fn(() => sent.promise);
    let liveChapter = "chapter-1";
    const { form, tr } = setup({ onCreateCase: vi.fn().mockResolvedValue(receipt), onAddCaseFile: upload,
      verifyIntakeChapter: async (expected) => liveChapter === expected, verifyCreatedCase: async () => true });
    await stageAndReview(form, tr, ["first.pdf", "second.pdf"]);
    submit(form, tr);
    await form.findByText("Uploading…");
    liveChapter = "chapter-2";
    await act(async () => { sent.resolve({ id: "file-1" }); });
    expect(form.getByText(tr(key("caseScopeChanged")))).toBeVisible();
    expect(form.queryByText("Attached.")).not.toBeInTheDocument();
    expect(form.getByText("second.pdf")).toBeVisible();
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("aborts the staged upload when a chapter switch retires the wizard", async () => {
    const upload = vi.fn((_caseId, _file, { signal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));
    const { form, tr, rerender } = setup({ onCreateCase: vi.fn().mockResolvedValue(receipt), onAddCaseFile: upload });
    await stageAndReview(form, tr, ["first.pdf", "second.pdf"]);
    submit(form, tr);
    await form.findByText("Uploading…");
    const { signal } = upload.mock.calls[0][2];
    expect(signal.aborted).toBe(false);
    rerender({ caseIntakeEpoch: 1 });
    expect(signal.aborted).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(upload).toHaveBeenCalledOnce();
  });

  it("rechecks the case on a per-file retry before calling the uploader", async () => {
    const upload = vi.fn().mockRejectedValue(new Error("Please try again"));
    const verifyCase = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const { form, tr } = setup({ onCreateCase: vi.fn().mockResolvedValue(receipt), onAddCaseFile: upload,
      verifyIntakeChapter: async () => true, verifyCreatedCase: verifyCase });
    await stageAndReview(form, tr);
    submit(form, tr);
    fireEvent.click(await form.findByRole("button", { name: "Try again: note.pdf" }));
    expect(await form.findByText(tr(key("caseScopeChanged")))).toBeVisible();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(verifyCase).toHaveBeenCalledTimes(2);
  });

  it("practices the upload without calling the shared demo uploader", async () => {
    const upload = vi.fn();
    const { form, tr } = setup({ onCreateCase: vi.fn().mockResolvedValue(receipt), onAddCaseFile: upload }, "en", "sample-member");
    await stageAndReview(form, tr);
    submit(form, tr);
    expect(await form.findByText(tr(UPLOAD_PRACTICE_NOTICE_KEY))).toBeVisible();
    expect(form.getByRole("button", { name: tr(key("openCase")) })).toBeEnabled();
    expect(upload).not.toHaveBeenCalled();
  });

  it.each([
    ["chapter", { data: { member: { ...member, chapterId: "chapter-2" }, cases: [] } }],
    ["organization", { data: { member: { ...member, organizationId: "org-2" }, cases: [] } }],
    ["sign-in", { caseIntakeSessionKey: "new-session" }],
    ["chapter switch", { caseIntakeEpoch: 1 }],
  ])("preserves the unconfirmed write after a My cases refresh and clears it on %s change", async (_scope, change) => {
    const refresh = vi.fn().mockResolvedValue(true);
    const create = vi.fn().mockResolvedValue(null);
    const upload = vi.fn();
    const { form, tr, rerender, open } = setup({ onCreateCase: create, onAddCaseFile: upload, retrySnapshot: refresh });
    await stageAndReview(form, tr);
    submit(form, tr);
    fireEvent.click(await form.findByRole("button", { name: tr(key("checkCases")) }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByText(tr(key("casesRefreshed")))).toBeVisible();
    expect(refresh).toHaveBeenCalledExactlyOnceWith("table:member_cases");
    fireEvent.click(screen.getByRole("button", { name: tr(key("resume")) }));
    const resumed = within(screen.getByRole("dialog"));
    expect(resumed.getByRole("alert")).toHaveTextContent(tr(key("unconfirmed")));
    expect(resumed.getByText("Unsafe schedule")).toBeVisible();
    expect(resumed.getByText("note.pdf")).toBeVisible();
    fireEvent.submit(resumed.getByRole("heading", { name: tr(key("review")) }).closest("form"));
    expect(create).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
    rerender(change);
    const newForm = open();
    expect(newForm.getByLabelText(tr("caseIntake.title"))).toHaveValue("");
    expect(newForm.queryByText("note.pdf")).not.toBeInTheDocument();
    expect(newForm.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the confirmed reference and failed file when refreshing after Open case anyway", async () => {
    const refresh = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { form, tr, rerender } = setup({ onCreateCase: vi.fn().mockResolvedValue(receipt),
      onAddCaseFile: vi.fn().mockRejectedValue(new Error("Please try again")), retrySnapshot: refresh });
    await stageAndReview(form, tr);
    submit(form, tr);
    fireEvent.click(await form.findByRole("button", { name: tr(key("openAnyway")) }));
    expect(form.getByText(tr(key("openMissing")))).toBeVisible();
    fireEvent.click(form.getByRole("button", { name: tr(key("refreshCases")) }));
    expect(await screen.findByText(tr(key("casesRefreshFailed")))).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: tr(key("refreshCases")) }));
    await screen.findByText(tr(key("casesRefreshed")));
    rerender({ data: { member, cases: [{ id: receipt.caseId, reference: receipt.reference,
      title: "Unsafe schedule", status: "active", updates: [], files: [] }] } });
    fireEvent.click(screen.getByRole("button", { name: tr(key("resume")) }));
    const resumed = within(screen.getByRole("dialog"));
    expect(resumed.getByText(/GR-2026-42/)).toBeVisible();
    expect(resumed.getByText("note.pdf")).toBeVisible();
    expect(resumed.queryByText(tr(key("openMissing")))).not.toBeInTheDocument();
    fireEvent.click(resumed.getByRole("button", { name: tr(key("openAnyway")) }));
    expect(screen.getByRole("dialog", { name: "Unsafe schedule" })).toBeVisible();
    expect(screen.queryByRole("button", { name: tr(key("resume")) })).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("retains fields on Edit and discloses the full access notice in %s", (lang) => {
    const { form, tr } = setup({ onCreateCase: vi.fn() }, lang);
    advance(form, tr);
    expect(form.getByRole("alert")).toHaveTextContent(tr("cases.titleRequired"));
    title(form, tr);
    advance(form, tr);
    expect(form.getByRole("heading", { name: tr(key("contract")) })).toHaveFocus();
    expect(form.getByText(tr(key("filingDisclosure"))).closest("details")).not.toHaveAttribute("open");
    fireEvent.change(form.getByLabelText(tr("cases.deadlineField")), { target: { value: "2027-03-01" } });
    advance(form, tr, 2);
    const disclosure = form.getByText(tr(key("privacyDetails")));
    fireEvent.click(disclosure);
    expect(form.getByText(tr("caseNotes.memberDocumentsHelp"))).toBeVisible();
    expect(form.getByText(tr("mcases.caseAccess"))).toBeVisible();
    fireEvent.click(form.getByRole("button", { name: `${tr(key("edit"))}: ${tr(key("contract"))}` }));
    expect(form.getByLabelText(tr("cases.deadlineField"))).toHaveValue("2027-03-01");
  });

  it.each([
    ["null reply", () => Promise.resolve(null)],
    ["reply missing the ID", () => Promise.resolve({ reference: "Unverified" })],
    ["whitespace ID", () => Promise.resolve({ caseId: "  " })],
    ["transport error without a refusal", () => Promise.reject(new Error("Connection ended"))],
    ["gateway error with a database code", () => Promise.reject(Object.assign(new Error(), { code: "42501", status: 502 }))],
  ])("holds the draft and files after a %s until the member deliberately repeats", async (_name, failure) => {
    const create = vi.fn().mockImplementationOnce(failure).mockResolvedValueOnce(receipt);
    const upload = vi.fn().mockResolvedValue({ id: "file-id" });
    const { form, tr } = setup({ onCreateCase: create, onAddCaseFile: upload });
    title(form, tr);
    advance(form, tr, 2);
    fireEvent.change(form.getByLabelText(tr(key("pickFiles"))), { target: { files: [file("note.pdf")] } });
    await form.findByText("note.pdf");
    advance(form, tr);
    submit(form, tr);
    expect(await form.findByRole("alert")).toHaveTextContent("Check My issues");
    expect(form.getByText("Unsafe schedule")).toBeVisible();
    expect(form.getByText("note.pdf")).toBeVisible();
    expect(form.queryByRole("button", { name: tr("cases.createCase") })).not.toBeInTheDocument();
    fireEvent.submit(form.getByRole("heading", { name: tr(key("review")) }).closest("form"));
    expect(create).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
    fireEvent.click(form.getByRole("button", { name: tr("caseIntake.openAgainAnyway") }));
    expect(await form.findByText(/GR-2026-42/)).toBeVisible();
    expect(create).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledExactlyOnceWith(receipt.caseId, expect.objectContaining({ name: "note.pdf" }), expect.any(Object));
  });

  it.each(["en", "es"])("opens the case the first press already filed, in %s", async (lang) => {
    const create = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const find = vi.fn().mockResolvedValue({ caseId: receipt.caseId, reference: receipt.reference });
    const { form, tr } = setup({ onCreateCase: create, caseworkApi: { findFiledCase: find } }, lang);
    title(form, tr);
    advance(form, tr, 3);
    submit(form, tr);
    expect(await form.findByRole("alert")).toHaveTextContent(tr("caseIntake.wizard.unconfirmed"));
    fireEvent.click(form.getByRole("button", { name: tr("caseIntake.openAgainAnyway") }));
    expect(await form.findByText(/GR-2026-42/)).toBeVisible();
    expect(create).toHaveBeenCalledOnce();
    expect(find).toHaveBeenCalledOnce();
    expect(find.mock.calls[0][0]).toMatchObject({ title: "Unsafe schedule" });
    expect(new Date(find.mock.calls[0][1]).toISOString()).toBe(find.mock.calls[0][1]);
  });

  it("keeps the filing unconfirmed when the case list is unavailable", async () => {
    const create = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const find = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const { form, tr } = setup({ onCreateCase: create, caseworkApi: { findFiledCase: find } });
    title(form, tr);
    advance(form, tr, 3);
    submit(form, tr);
    await form.findByRole("alert");
    await act(async () => fireEvent.click(form.getByRole("button", { name: tr("caseIntake.openAgainAnyway") })));
    expect(create).toHaveBeenCalledOnce();
    expect(find).toHaveBeenCalledOnce();
    expect(form.getByRole("alert")).toHaveTextContent(tr("caseIntake.wizard.unconfirmed"));
  });

  it("files a new case when the first press is lost and the earlier case has the same words", async () => {
    const create = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(receipt);
    const find = vi.fn().mockResolvedValue(null);
    const { form, tr } = setup({ onCreateCase: create, caseworkApi: { findFiledCase: find } });
    title(form, tr);
    advance(form, tr, 3);
    submit(form, tr);
    expect(await form.findByRole("alert")).toHaveTextContent(tr("caseIntake.wizard.unconfirmed"));
    fireEvent.click(form.getByRole("button", { name: tr("caseIntake.openAgainAnyway") }));
    expect(await form.findByText(/GR-2026-42/)).toBeVisible();
    expect(find).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("uses the chapter's tomorrow when UTC has already rolled over", () => {
    vi.setSystemTime(new Date("2026-12-17T01:00:00Z"));
    const tr = (name) => t("en", name);
    const form = render(<LanguageProvider lang="en">
      <MemberCaseWizard chapterTimeZone="America/Los_Angeles" isScopeCurrent={() => true} />
    </LanguageProvider>);
    title(form, tr);
    const incident = form.getByLabelText(tr("caseIntake.incidentDate"));
    expect(incident).toHaveAttribute("max", "2026-12-17");
    fireEvent.change(incident, { target: { value: "2026-12-18" } });
    advance(form, tr);
    expect(form.getByRole("alert")).toHaveTextContent(tr(key("incidentError")));
    fireEvent.change(incident, { target: { value: "2026-12-17" } });
    advance(form, tr);
    expect(form.getByRole("heading", { name: tr(key("contract")) })).toHaveFocus();
  });

  it("lets a member fix the actual incident date after a server refusal", async () => {
    const refusal = Object.assign(new Error("Create issue failed: incident date out of range"), { code: "22023", status: 400 });
    const create = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValueOnce(receipt);
    const { form, tr } = setup({ onCreateCase: create }, "es");
    title(form, tr);
    fireEvent.change(form.getByLabelText(tr("caseIntake.incidentDate")), { target: { value: "2000-08-04" } });
    advance(form, tr, 3);
    submit(form, tr);
    expect(await form.findByRole("alert")).toHaveTextContent(tr(key("incidentError")));
    expect(form.getByLabelText(tr("caseIntake.incidentDate"))).toHaveValue("2000-08-04");
    fireEvent.change(form.getByLabelText(tr("caseIntake.incidentDate")), { target: { value: "" } });
    advance(form, tr, 3);
    submit(form, tr);
    expect(await form.findByText(/GR-2026-42/)).toBeVisible();
  });

  it("stages valid files, submits once, uploads in order and reconciles the failed file on the same case", async () => {
    const created = defer();
    const firstUpload = defer();
    const resume = vi.fn();
    const create = vi.fn(() => created.promise);
    const upload = vi.fn().mockImplementationOnce((_id, _file, { onPhase }) => {
      onPhase("checking");
      return firstUpload.promise;
    }).mockRejectedValueOnce(Object.assign(new Error(), { retryUpload: resume }))
      .mockRejectedValueOnce(new Error("Still checking")).mockResolvedValueOnce({ id: "file-2" });
    const { form, tr } = setup({ onCreateCase: create, onAddCaseFile: upload });
    title(form, tr);
    advance(form, tr, 2);
    const tooBig = file("large.pdf");
    Object.defineProperty(tooBig, "size", { value: EVIDENCE_UPLOAD_MAX_BYTES + 1 });
    fireEvent.change(form.getByLabelText(tr(key("pickFiles"))), {
      target: { files: [file("one.pdf"), tooBig, file("two.pdf"), file("remove.pdf")] },
    });
    const remove = await form.findByRole("button", { name: "Remove remove.pdf" });
    expect(form.getByRole("alert")).toHaveTextContent(/large.pdf.*10 MiB/);
    fireEvent.click(remove);
    advance(form, tr);
    expect(form.queryByText("remove.pdf")).not.toBeInTheDocument();
    submit(form, tr);
    expect(form.getByRole("button", { name: tr("dialogs.close") })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(form.getByRole("heading", { name: tr(key("review")) })).toBeVisible();
    expect(upload).not.toHaveBeenCalled();
    await act(async () => { created.resolve(receipt); });
    expect(form.getByText(/GR-2026-42/)).toBeVisible();
    expect(form.getByText("Checking this file for safety…")).toBeVisible();
    expect(upload).toHaveBeenCalledTimes(1);

    await act(async () => { firstUpload.resolve({ id: "file-1" }); });
    expect(form.getByRole("button", { name: tr(key("openAnyway")) })).toBeEnabled();
    expect(form.getByText("Attached.")).toBeVisible();
    // #17086: a file's progress is not spoken, so it never takes the place of "nobody can
    // open this case, and its deadlines still run" above it.
    expect(form.getByText("Attached.").closest("[aria-live]")).toBeNull();
    fireEvent.click(form.getByRole("button", { name: "Check upload status: two.pdf" }));
    // The button stays on screen, held, while the first check is on its way,
    // and a press then is refused: wait until that check has failed and the
    // button it leaves is free.
    await waitFor(() => {
      expect(upload).toHaveBeenCalledTimes(3);
      expect(form.getByRole("button", { name: "Check upload status: two.pdf" })).not.toHaveAttribute("aria-busy");
    });
    fireEvent.click(form.getByRole("button", { name: "Check upload status: two.pdf" }));
    await form.findByRole("button", { name: tr(key("openCase")) });
    expect(create).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls.map(([id, uploaded]) => [id, uploaded.name])).toEqual([
      [receipt.caseId, "one.pdf"], [receipt.caseId, "two.pdf"], [receipt.caseId, "two.pdf"], [receipt.caseId, "two.pdf"],
    ]);
    expect(upload.mock.calls[2][2].retryUpload).toBe(resume);
    expect(upload.mock.calls[3][2].retryUpload).toBe(resume);
  });

  it("retires an in-flight receipt and its staged file when the chapter changes", async () => {
    const created = defer();
    const create = vi.fn(() => created.promise);
    const upload = vi.fn();
    const { form, tr, rerender, open } = setup({ onCreateCase: create, onAddCaseFile: upload });
    title(form, tr, "Private old chapter title");
    advance(form, tr, 2);
    fireEvent.change(form.getByLabelText(tr(key("pickFiles"))), { target: { files: [file("old-chapter.pdf")] } });
    await form.findByText("old-chapter.pdf");
    advance(form, tr);
    submit(form, tr);
    rerender({ data: { member: { ...member, chapterId: "chapter-2" }, cases: [] } });
    const newForm = open();
    await act(async () => { created.resolve(receipt); });
    expect(newForm.getByLabelText(tr("caseIntake.title"))).toHaveValue("");
    expect(newForm.queryByText(/GR-2026-42/)).not.toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });

  it("does not invent an Other choice when the active organization list lacks it", () => {
    const create = vi.fn();
    const { tr, form, rerender } = setup({ onCreateCase: create });
    rerender({ caseTypes: [{ key: "local-pay", labelEn: "Local pay", labelEs: "Pago local", active: true }] });
    title(form, tr);
    advance(form, tr, 2);
    expect(form.getByRole("alert")).toHaveTextContent(tr(key("chooseType")));
    expect(form.getByRole("option", { name: "Local pay" })).toBeVisible();
    expect(form.queryByRole("option", { name: /Other/ })).not.toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });
});
