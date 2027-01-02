import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { formatGroupMoment } from "../src/lib/i18n/zonedDates.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { EvidenceUploadPracticeContext } from "../src/lib/evidenceUploadPractice.js";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";
import { demoDocumentPracticeCases } from "./helpers/demoDocumentPractice.js";

const api = vi.hoisted(() => ({
  loadKnowledgeWorkspace: vi.fn(), listKnowledgeCollections: vi.fn(), saveKnowledgeCollection: vi.fn(),
  setKnowledgeCollectionItem: vi.fn(), deleteKnowledgeCollection: vi.fn(),
  listArchivedKnowledgeCollections: vi.fn(), restoreKnowledgeCollection: vi.fn(), restoreKnowledgeCollectionItem: vi.fn(),
  beginGoogleDriveConnection: vi.fn(), clearKnowledgeSource: vi.fn(),
  disconnectGoogleDrive: vi.fn(), downloadConnectedDriveFile: vi.fn(),
  knowledgeFileBlob: vi.fn(), recheckKnowledgeFile: vi.fn(), listConnectedDriveFiles: vi.fn(),
  listGoogleDriveFilingTargets: vi.fn(),
  listKnowledgeReviewArticles: vi.fn(), listKnowledgeRevisions: vi.fn(), publishStewardLibraryFile: vi.fn(),
  restoreKnowledgeRevision: vi.fn(), retryKnowledgeSource: vi.fn(),
  getKnowledgeIngestSource: vi.fn(), retryKnowledgeIngestSource: vi.fn(),
  listKnowledgeConversions: vi.fn(), reviewKnowledgeConversion: vi.fn(),
  rejectKnowledgeConversion: vi.fn(),
  knowledgeConversionReviewColumnsAvailable: vi.fn(() => true),
  isMissingConversionReviewColumnError: vi.fn((error) => {
    const code = String(error?.code || error?.status || "");
    const message = String(error?.message || error || "");
    return code === "42703" || code === "PGRST204"
      || /column .* does not exist/i.test(message);
  }),
  reviewStewardLibraryFile: vi.fn(), uploadConnectedDriveFile: vi.fn(),
  uploadStewardLibraryFile: vi.fn(),
}));

vi.mock("../src/features/knowledge/knowledgeApi.js", () => api);
import { KnowledgeWorkspacePanel } from "../src/features/knowledge/KnowledgeWorkspacePanel.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

let anchorClick;

// The conversion read answers one page of one section, not a bare array.
function conversionPage(conversions, { section = "needs_review", hasMore = false, nextCursor = null } = {}) {
  return { section, conversions, hasMore, nextCursor };
}

const snapshot = {
  collections: [{ id: "collection-1", title: "Contract basics", description: "Start here", visibility: "organization", items: [{ id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Deadlines", status: "published" }] }],
  catalog: [{ id: "file-1", title: "Request form", category: "forms", fileName: "request.pdf", summary: "Standard request" }],
  sources: [{ id: "source-1", label: "Request form", chunkCount: 2, embeddedCount: 0, health: "unset_embedding", lastError: null }],
  files: [{ id: "file-1", title: "Request form", fileName: "request.pdf", category: "forms", reviewStatus: "approved", indexStatus: "skipped_unset", publishedToCatalog: false }],
  chapters: [{ id: "chapter-a", name: "Chapter A" }, { id: "chapter-b", name: "Chapter B" }],
  embedding: { status: "unset", connected: false },
  drive: { status: "unset", connected: false },
};

// The panel holds its controls busy while a load or save settles; act once
// the control is enabled again.
const ready = (getElement) => waitFor(() => {
  const element = getElement();
  expect(element).toBeEnabled();
  return element;
});

it.each([
  ["en", "This upload expired; upload the file again.", "reject", "rejected"],
  ["es", "Esta carga caducó; vuelve a subir el archivo.", "quarantine", "quarantined"],
])("keeps the terminal review controls and moves reviewed expired uploads out of the active list in %s", async (lang, message, action, decision) => {
  const file = {
    id: "expired-only", title: "Pending library upload", fileName: "pending.txt", reviewStatus: "pending_scan",
    indexStatus: "pending", uploadExpiresAt: "2000-01-01T00:00:00Z", uploadTimeZone: "America/Chicago",
  };
  api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, files: [file], catalog: [] });
  const client = {};
  const t = (key) => translate(lang, `knowledge.${key}`);
  render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={client} canStaff canAdmin articles={[]} /></LanguageProvider>);
  const row = (await screen.findByText(file.title)).closest("li");
  expect(within(row).getByText((text) => text.includes(message))).toBeInTheDocument();
  expect(within(row).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
    `${t("reject")}: ${file.fileName}`,
    `${t("quarantine")}: ${file.fileName}`,
  ]);
  const choose = () => within(row).getByRole("button", { name: `${t(action)}: ${file.fileName}` });
  api.reviewStewardLibraryFile.mockRejectedValueOnce(new Error("Review unavailable"));
  fireEvent.click(await ready(choose));
  expect(await screen.findByRole("alert")).toHaveTextContent("Review unavailable");
  expect(row).toBeInTheDocument();

  api.reviewStewardLibraryFile.mockResolvedValueOnce({ ...file, reviewStatus: decision });
  api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, files: [{ ...file, reviewStatus: decision }], catalog: [] });
  fireEvent.click(await ready(choose));
  const history = (await screen.findByText(t("reviewedExpiredUploads"))).closest("details");
  expect(api.reviewStewardLibraryFile).toHaveBeenLastCalledWith(client, file.id, decision);
  expect(row).not.toBeInTheDocument();
  expect(history).not.toHaveAttribute("open");
  expect(within(history).getByText(file.title)).toBeInTheDocument();
  expect(within(history).getByText(message)).toBeInTheDocument();
});

describe.each(["en", "es"])("two Tamarack library files in %s", (lang) => {
  it.each(["download", "approve"])("keeps an ordinary %s refusal separate from a stale file", async (action) => {
    const file = { id: "tamarack-refused", title: "Tamarack agenda", fileName: "agenda.pdf", category: "forms", reviewStatus: "pending" };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, files: [file], catalog: [file] });
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff canAdmin articles={[]} /></LanguageProvider>);
    const t = (key) => translate(lang, `knowledge.${key}`);
    const failure = new Error("Tamarack file unavailable");
    if (action === "download") api.knowledgeFileBlob.mockRejectedValueOnce(failure);
    else api.reviewStewardLibraryFile.mockRejectedValueOnce(failure);
    fireEvent.click((await screen.findAllByRole("button", { name: `${t(action)}: agenda.pdf` }))[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(failure.message);
    expect(screen.queryAllByRole("button", { name: `${t("recheck")}: agenda.pdf` })).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: `${t("download")}: agenda.pdf` })[0]).toBeEnabled();
  });
  it.each(["clean", "rejected", "offline", "not-authorized"])("offers re-check on first load and reload, then handles %s", async (outcome) => {
    const file = { id: "tamarack-lapsed", title: "Tamarack agenda", fileName: "agenda.pdf", category: "forms", needsRecheck: true };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, catalog: [file] });
    const renderMember = () => render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff={false} /></LanguageProvider>);
    const t = (key) => translate(lang, `knowledge.${key}`);
    const firstLoad = renderMember();
    const recheck = () => screen.getByRole("button", { name: `${t("recheck")}: agenda.pdf` });
    const download = () => screen.queryByRole("button", { name: `${t("download")}: agenda.pdf` });
    await ready(recheck);
    expect(download()).toBeNull();
    firstLoad.unmount();
    renderMember();
    await ready(recheck);
    expect(download()).toBeNull();
    expect(api.knowledgeFileBlob).not.toHaveBeenCalled();
    expect(api.recheckKnowledgeFile).not.toHaveBeenCalled();
    let resolveCheck, rejectCheck;
    api.recheckKnowledgeFile.mockImplementation(() => new Promise((resolve, reject) => { resolveCheck = resolve; rejectCheck = reject; }));
    fireEvent.click(recheck());
    const pending = await screen.findByRole("button", { name: `${t("rechecking")}: agenda.pdf` });
    // Unavailable while the re-check runs, but still focusable (#8435).
    expect(pending).toHaveAttribute("aria-disabled", "true");
    expect(pending).toBeEnabled();
    expect(download()).toBeNull();
    fireEvent.click(pending);
    expect(api.recheckKnowledgeFile).toHaveBeenCalledExactlyOnceWith({}, file.id);
    if (outcome === "clean") {
      let resolveListing;
      api.loadKnowledgeWorkspace.mockImplementationOnce(() => new Promise((resolve) => { resolveListing = resolve; }));
      resolveCheck({ status: "clean" });
      await waitFor(() => expect(resolveListing).toBeTypeOf("function"));
      expect(download()).toBeNull();
      resolveListing({ ...snapshot, catalog: [{ ...file, needsRecheck: false }] });
      await ready(download);
      expect(screen.getByText(SPOKEN)).toHaveTextContent(t("catalogRecheckReady"));
    } else {
      if (outcome === "rejected" || outcome === "not-authorized") {
        api.loadKnowledgeWorkspace.mockResolvedValueOnce({ ...snapshot, catalog: [] });
      }
      rejectCheck(Object.assign(new Error("scanner"), {
        code: outcome,
        refusalCode: outcome === "not-authorized" ? outcome : undefined,
      }));
      const key = { rejected: "catalogRecheckRejected", offline: "catalogRecheckFailed", "not-authorized": "catalogDownloadUnavailable" }[outcome];
      expect(await screen.findByRole("alert")).toHaveTextContent(t(key));
      expect(download()).toBeNull();
      if (outcome === "offline") await ready(recheck);
      else expect(screen.queryByText(file.title)).toBeNull();
    }
  });
  it("keeps Re-check available after a not-authorized inspection if the refreshed catalog still lists the file", async () => {
    const file = { ...snapshot.catalog[0], needsRecheck: true };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, catalog: [file] });
    api.recheckKnowledgeFile.mockRejectedValueOnce(Object.assign(new Error("403"), {
      code: "not-authorized", refusalCode: "not-authorized",
    }));
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff={false} /></LanguageProvider>);
    const t = (key) => translate(lang, `knowledge.${key}`);
    const recheck = () => screen.getByRole("button", { name: `${t("recheck")}: ${file.fileName}` });
    fireEvent.click(await ready(recheck));

    expect(await screen.findByRole("alert")).toHaveTextContent(t("catalogRecheckFailed"));
    expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(2);
    expect(screen.getByText(file.title)).toBeVisible();
    expect(recheck()).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("button", { name: `${t("download")}: ${file.fileName}` })).toBeNull();
  });
  it.each([
    ["step-up-required", "catalogRecheckReauth"],
    ["untrusted-origin", "catalogRecheckFailed"],
    [undefined, "catalogRecheckFailed"],
  ])("keeps an eligible member row after a 403 with reason %s", async (refusalCode, message) => {
    const file = { ...snapshot.catalog[0], needsRecheck: true };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, catalog: [file] });
    api.recheckKnowledgeFile.mockRejectedValueOnce(Object.assign(new Error("403"), { code: "not-authorized", refusalCode }));
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff={false} /></LanguageProvider>);
    const t = (key) => translate(lang, `knowledge.${key}`);
    const recheck = () => screen.getByRole("button", { name: `${t("recheck")}: ${file.fileName}` });
    fireEvent.click(await ready(recheck));

    expect(await screen.findByRole("alert")).toHaveTextContent(t(message));
    expect(screen.queryByText(t("catalogDownloadUnavailable"))).toBeNull();
    expect(screen.getByText(file.title)).toBeVisible();
    expect(recheck()).toBeEnabled();
    expect(recheck()).not.toHaveAttribute("aria-disabled", "true");
    expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["42501", new Error("42501 not authorized")],
    ["network failure", new Error("Network unavailable")],
    ["successful refresh", null],
  ])("keeps the 401 verification guidance after a %s", async (_, refreshError) => {
    const file = { ...snapshot.catalog[0], needsRecheck: true };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, catalog: [file] });
    api.recheckKnowledgeFile.mockRejectedValueOnce(Object.assign(new Error("401"), { code: "reauth-required" }));
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff={false} /></LanguageProvider>);
    const t = (key) => translate(lang, `knowledge.${key}`);
    const recheck = () => screen.getByRole("button", { name: `${t("recheck")}: ${file.fileName}` });
    const button = await ready(recheck);
    if (refreshError) api.loadKnowledgeWorkspace.mockRejectedValueOnce(refreshError);
    await act(async () => { fireEvent.click(button); });

    expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toHaveTextContent(t("catalogRecheckReauth"));
    expect(screen.queryByText(t("unauthorized"))).toBeNull();
    expect(screen.queryByText(t("catalogDownloadUnavailable"))).toBeNull();
    if (refreshError) expect(screen.queryByText(file.title)).toBeNull();
    else expect(recheck()).toBeEnabled();
  });

  it.each(["clean", "rejected", "offline"])("keeps steward file context while pending and after a %s re-check", async (outcome) => {
    const file = { ...snapshot.files[0], reviewStatus: "pending_scan" };
    const client = {};
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, files: [file], catalog: [] });
    api.knowledgeFileBlob.mockRejectedValueOnce(Object.assign(new Error("file inspection required"), { code: "42501" }));
    let resolveCheck, rejectCheck;
    // The check that Download asks for (#14802) does not finish; Re-check is the next one.
    api.recheckKnowledgeFile.mockRejectedValueOnce(Object.assign(new Error("scanner"), { code: "unavailable" }))
      .mockImplementationOnce(() => new Promise((resolve, reject) => { resolveCheck = resolve; rejectCheck = reject; }));

    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={client} canStaff canAdmin /></LanguageProvider>);
    const t = (key) => translate(lang, `knowledge.${key}`);
    const download = () => screen.getByRole("button", { name: `${t("download")}: ${file.fileName}` });
    const recheckName = `${t("recheck")}: ${file.fileName}`;
    fireEvent.click(await ready(download));
    expect(api.knowledgeFileBlob).toHaveBeenCalledExactlyOnceWith(client, file.id, "steward");
    const recheck = await screen.findByRole("button", { name: recheckName });
    recheck.focus();
    fireEvent.click(recheck);

    const pending = screen.getByRole("button", { name: `${t("rechecking")}: ${file.fileName}` });
    expect(pending).toHaveAttribute("aria-disabled", "true");
    expect(pending).toBeEnabled();
    expect(pending).toHaveFocus();
    expect(screen.getByText(file.title)).toBeVisible();
    expect(api.recheckKnowledgeFile.mock.calls).toEqual([[client, file.id], [client, file.id]]);

    if (outcome === "clean") {
      await act(async () => resolveCheck({ status: "clean" }));
      expect(screen.queryByRole("button", { name: recheckName })).toBeNull();
      expect(download()).toBeEnabled();
    } else {
      await act(async () => rejectCheck(Object.assign(new Error("scanner"), { code: outcome })));
      expect(screen.getByRole("alert")).toHaveTextContent(t(outcome === "rejected" ? "catalogRecheckRejected" : "recheckFailed"));
      const retry = screen.getByRole("button", { name: recheckName });
      expect(retry).toBeEnabled();
      expect(retry).not.toHaveAttribute("aria-disabled", "true");
      expect(retry).toHaveFocus();
    }
  });

  it.each(["pending", "approved"])("names every download, re-check and %s review action by file", async (reviewStatus) => {
    const files = ["agenda.pdf", "minutes.pdf"].map((fileName, index) => ({ id: `tamarack-${index}`, title: `Tamarack ${index}`, fileName, category: "forms", reviewStatus, publishedToCatalog: false }));
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, files, catalog: files });
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff canAdmin articles={[]} /></LanguageProvider>);
    const t = (key) => translate(lang, `knowledge.${key}`);
    await screen.findByRole("heading", { name: t("catalog") });
    for (const file of files) {
      const downloads = screen.getAllByRole("button", { name: `${t("download")}: ${file.fileName}` });
      expect(downloads).toHaveLength(2);
      for (const key of ["reject", "quarantine", reviewStatus === "approved" ? "publish" : "approve"]) expect(screen.getByRole("button", { name: `${t(key)}: ${file.fileName}` })).toBeInTheDocument();
      api.knowledgeFileBlob.mockRejectedValueOnce(Object.assign(new Error("file inspection required"), { code: "42501" }));
      api.recheckKnowledgeFile.mockRejectedValueOnce(Object.assign(new Error("scanner"), { code: "unavailable" }));
      fireEvent.click(await ready(() => downloads[1]));
      await ready(() => screen.getByRole("button", { name: `${t("recheck")}: ${file.fileName}` }));
    }
  });
});
const submitButton = (form) => form.querySelector('button:not([type="button"])');

it.each(demoDocumentPracticeCases)("practices the library upload, ingestion and Drive filing in %s", async (lang, notice) => {
  api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, drive: { status: "connected", connected: true } });
  api.listGoogleDriveFilingTargets.mockResolvedValue({ enabled: true, cases: [{ id: "case-1", folderName: "Issue GR-7" }] });
  const { container } = render(<LanguageProvider lang={lang}>
    <EvidenceUploadPracticeContext.Provider value="visitor:admin">
      <KnowledgeWorkspacePanel client={{}} canStaff canAdmin canDriveOperate canHealth />
    </EvidenceUploadPracticeContext.Provider>
  </LanguageProvider>);
  const check = (form) => {
    fireEvent.change(form.querySelector('[name="file"]'), { target: { files: [new File(["sample"], "example.txt")] } });
    fireEvent.submit(form);
  };
  const library = (await screen.findByRole("button", { name: translate(lang, "knowledge.upload") })).closest("form");
  const libraryPicker = library.elements.file;
  const clearPicker = vi.spyOn(libraryPicker, "value", "set");
  check(library);
  expect(await within(library).findByText(notice)).toHaveAttribute("aria-live", "polite");
  expect(api.uploadStewardLibraryFile).not.toHaveBeenCalled();
  expect(clearPicker).toHaveBeenCalledExactlyOnceWith("");
  fireEvent.change(libraryPicker, { target: { files: [new File(["next"], "another.txt")] } });
  expect(within(library).queryByText(notice)).not.toBeInTheDocument();

  const folder = await screen.findByRole("combobox", { name: (name) => name.startsWith(translate(lang, "knowledge.driveFolder")) });
  fireEvent.change(folder, { target: { value: "case:case-1" } });
  await waitFor(() => expect(api.listConnectedDriveFiles).toHaveBeenCalledWith({}, { kind: "case", id: "case-1" }));
  const drive = container.querySelector(".knowledge-workspace__drive-upload");
  await ready(() => submitButton(drive));
  check(drive);
  expect(await within(drive).findByText(notice)).toHaveAttribute("aria-live", "polite");
  expect(api.uploadConnectedDriveFile).not.toHaveBeenCalled();

  const source = screen.getByRole("button", { name: `${translate(lang, "knowledge.retrySource")}: Request form` });
  fireEvent.click(await ready(() => source));
  expect(await within(source.closest("li")).findByText(notice)).toHaveAttribute("aria-live", "polite");
  expect(api.getKnowledgeIngestSource).not.toHaveBeenCalled();
  expect(api.retryKnowledgeIngestSource).not.toHaveBeenCalled();
  expect(api.retryKnowledgeSource).not.toHaveBeenCalled();
});

it.each(demoDocumentPracticeCases)("localizes a wrapped library refusal in %s when the practice context is stale", async (lang, notice) => {
  api.uploadStewardLibraryFile.mockRejectedValueOnce(new Error("raw driver refusal", {
    cause: { code: "42501", hint: "shared-demo-practice-only" },
  }));
  render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff /></LanguageProvider>);
  const form = (await screen.findByRole("button", { name: translate(lang, "knowledge.upload") })).closest("form");
  const picker = form.elements.file;
  const clearPicker = vi.spyOn(picker, "value", "set");
  fireEvent.change(picker, { target: { files: [new File(["sample"], "example.txt")] } });
  fireEvent.submit(form);
  expect(await within(form).findByText(notice)).toHaveAttribute("aria-live", "polite");
  expect(screen.queryByText("raw driver refusal")).not.toBeInTheDocument();
  expect(clearPicker).toHaveBeenCalledExactlyOnceWith("");
});

it("leaves a newer Library file selected when the previous file's practice refusal arrives", async () => {
  let rejectUpload;
  api.uploadStewardLibraryFile.mockImplementationOnce(() => new Promise((_, reject) => { rejectUpload = reject; }));
  render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel client={{}} canStaff /></LanguageProvider>);
  const form = (await screen.findByRole("button", { name: translate("en", "knowledge.upload") })).closest("form");
  const picker = form.elements.file;
  const clearPicker = vi.spyOn(picker, "value", "set");
  fireEvent.change(picker, { target: { files: [new File(["first"], "first.txt")] } });
  fireEvent.submit(form);
  await waitFor(() => expect(api.uploadStewardLibraryFile).toHaveBeenCalledTimes(1));
  const nextFile = new File(["next"], "next.txt");
  fireEvent.change(picker, { target: { files: [nextFile] } });
  await act(async () => rejectUpload(Object.assign(new Error("practice"), {
    code: "42501", hint: "shared-demo-practice-only",
  })));
  expect(picker.files[0]).toBe(nextFile);
  expect(clearPicker).not.toHaveBeenCalled();
  expect(within(form).queryByText(translate("en", "evidenceUpload.stage.practiced"))).not.toBeInTheDocument();
});

function show(props = {}) {
  return render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel
    client={{}}
    organizationId="org-1"
    canStaff
    collectionChapterId="chapter-b"
    articles={[{ id: "article-1", title: "Deadlines", version: 2, isSample: false }]}
    {...props}
  /></LanguageProvider>);
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset().mockResolvedValue({});
  api.loadKnowledgeWorkspace.mockResolvedValue(snapshot);
  api.listKnowledgeConversions.mockResolvedValue(conversionPage([]));
  api.knowledgeConversionReviewColumnsAvailable.mockReturnValue(true);
  api.isMissingConversionReviewColumnError.mockImplementation((error) => {
    const code = String(error?.code || error?.status || "");
    const message = String(error?.message || error || "");
    return code === "42703" || code === "PGRST204"
      || /column .* does not exist/i.test(message);
  });
  api.getKnowledgeIngestSource.mockResolvedValue(snapshot.sources[0]);
  api.retryKnowledgeIngestSource.mockResolvedValue(snapshot.sources[0]);
  api.listKnowledgeReviewArticles.mockResolvedValue([{ id: "article-1", title: "Deadlines", version: 2, status: "draft" }]);
  api.deleteKnowledgeCollection.mockResolvedValue([]);
  api.setKnowledgeCollectionItem.mockResolvedValue([]);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "open").mockImplementation(() => null);
  anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:knowledge");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(() => { vi.restoreAllMocks(); });

describe("Steward library file size", () => {
  const serverSizeRefusal = () => Object.assign(
    new Error("file size is outside the allowed range"), { code: "22023" },
  );

  it.each([
    ["en", "File", "Choose a non-empty file up to 10 MiB.", "That file must contain data and be no larger than 10 MiB. Choose another file."],
    ["es", "Archivo", "Elige un archivo con contenido de hasta 10 MiB.", "El archivo debe tener contenido y no superar los 10 MiB. Elige otro archivo."],
  ])("describes and explains the committee member library file size in %s", async (lang, label, hint, refusal) => {
    const onNotice = vi.fn();
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff onNotice={onNotice} /></LanguageProvider>);
    const input = await screen.findByLabelText(label, { selector: 'input[type="file"]' });
    expect(input).toHaveAccessibleDescription(expect.stringContaining(hint));
    expect(input.closest("article").querySelector("header")).toHaveTextContent("10 MiB");
    const form = input.form;
    fireEvent.change(input, { target: { files: [new File(["guide"], "guide.txt")] } });
    fireEvent.change(form.elements.title, { target: { value: "Tamarack guide" } });
    api.uploadStewardLibraryFile.mockRejectedValueOnce(lang === "es"
      ? Object.assign(new Error("file size is outside the allowed range"), { code: "steward-library-file-size" })
      : serverSizeRefusal());
    fireEvent.submit(form);
    expect(await within(form).findByRole("alert")).toHaveTextContent(refusal);
    expect(input).toHaveAccessibleDescription(expect.stringContaining(refusal));
    expect(form.elements.title).toHaveValue("Tamarack guide");
    expect(onNotice).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { files: [new File(["shorter guide"], "guide.txt")] } });
    expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.submit(form);
    await waitFor(() => expect(api.uploadStewardLibraryFile).toHaveBeenCalledTimes(2));
  });

  it.each([
    ["file size", serverSizeRefusal, "That file must contain data and be no larger than 10 MiB."],
    ["another cause", () => new Error("private failure detail"), translate("en", "knowledge.failed")],
    ["demo practice", () => new Error("private failure detail", { cause: { hint: "shared-demo-practice-only" } }), demoDocumentPracticeCases[0][1]],
  ])("sends one shared notice if the library is left before a refusal for %s arrives", async (_, refusal, message) => {
    let rejectUpload;
    api.uploadStewardLibraryFile.mockImplementationOnce(() => new Promise((_, reject) => { rejectUpload = reject; }));
    const received = vi.fn();
    function Workspace() {
      const [open, setOpen] = useState(true);
      const [notice, setNotice] = useState("");
      return <>
        <button type="button" onClick={() => setOpen(false)}>Leave library</button>
        <p role="status">{notice}</p>
        {open && <KnowledgeWorkspacePanel client={{}} canStaff onNotice={(message) => {
          received(message);
          setNotice(message);
        }} />}
      </>;
    }
    render(<LanguageProvider lang="en"><Workspace /></LanguageProvider>);
    const input = await screen.findByLabelText("File", { selector: 'input[type="file"]' });
    fireEvent.change(input, { target: { files: [new File(["guide"], "guide.txt")] } });
    fireEvent.submit(input.form);
    await waitFor(() => expect(api.uploadStewardLibraryFile).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Leave library" }));
    await act(async () => rejectUpload(refusal()));
    expect(screen.getByRole("status")).toHaveTextContent(message);
    expect(received).toHaveBeenCalledTimes(1);
  });

  it("keeps a different 22023 refusal separate from file size", async () => {
    show();
    const input = await screen.findByLabelText("File", { selector: 'input[type="file"]' });
    fireEvent.change(input, { target: { files: [new File(["guide"], "guide.txt")] } });
    api.uploadStewardLibraryFile.mockRejectedValueOnce(Object.assign(new Error("idempotency key required"), { code: "22023" }));
    fireEvent.submit(input.form);
    expect(await screen.findByRole("alert")).toHaveTextContent("idempotency key required");
  });

  it.each(["en", "es"])("names the safety check required before a Steward file review in %s", async (lang) => {
    api.reviewStewardLibraryFile.mockRejectedValueOnce(Object.assign(new Error("file inspection required"), { code: "22023" }));
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff /></LanguageProvider>);
    const review = await screen.findByRole("button", { name: new RegExp(`^${translate(lang, "knowledge.reject")}(?:: |$)`) });
    fireEvent.click(review);
    const expected = translate(lang, "knowledge.inspectionRequired");
    expect(await screen.findByRole("alert")).toHaveTextContent(expected);
    expect(screen.queryByText("file inspection required")).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("names an invalid knowledge title in %s", async (lang) => {
    api.reviewStewardLibraryFile.mockRejectedValueOnce(Object.assign(new Error("title must be between 1 and 200 characters"), { code: "22023" }));
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff /></LanguageProvider>);
    const review = await screen.findByRole("button", { name: new RegExp(`^${translate(lang, "knowledge.reject")}(?:: |$)`) });
    fireEvent.click(review);
    expect(await screen.findByRole("alert")).toHaveTextContent(translate(lang, "knowledge.titleLengthInvalid"));
    expect(screen.queryByText("title must be between 1 and 200 characters")).not.toBeInTheDocument();
  });
});

describe("knowledge workspace surface", () => {
  it.each([
    ["en", ["Approved · Indexing skipped", "Safety check pending · Indexing pending", "Quarantined · Indexing failed", "Rejected · Text split into sections", "Approved · Indexed for search", "Status unavailable · Search indexing status unavailable"]],
    ["es", ["Aprobado · Indexación omitida", "Comprobación de seguridad pendiente · Indexación pendiente", "En cuarentena · No se pudo indexar", "Rechazado · Texto dividido en fragmentos", "Aprobado · Indexado para búsquedas", "Estado no disponible · Estado de indexación no disponible"]],
  ])("shows steward Library review and indexing labels in %s", async (lang, labels) => {
    const files = [
      ["approved", "skipped_unset"], ["pending_scan", "pending"], ["quarantined", "failed"],
      ["rejected", "chunked"], ["approved", "embedded"], ["legacy_review", "legacy_index"],
    ].map(([reviewStatus, indexStatus], index) => ({
      ...snapshot.files[0], id: `state-${index}`, title: `Fixture status ${index}`, fileName: `state-${index}.pdf`, reviewStatus, indexStatus,
    }));
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, files });
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff articles={[]} /></LanguageProvider>);
    await screen.findByText(files[0].title);
    for (const [index, file] of files.entries()) {
      const row = within(screen.getByText(file.title).closest("li"));
      expect(row.getByText(`${file.fileName} · ${labels[index]}`)).toBeVisible();
    }
    const approve = translate(lang, "knowledge.approve");
    expect(screen.queryByRole("button", { name: `${approve}: ${files[0].fileName}` })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: `${approve}: ${files[1].fileName}` })).toBeEnabled();
  });

  it.each([
    ["en", ["Knowledge article · Draft", "Knowledge article · Published", "Knowledge article · Retired", "File · Safety check pending", "File · Quarantined", "File · Approved", "File · Rejected"]],
    ["es", ["Artículo · Borrador", "Artículo · Publicado", "Artículo · Retirado", "Archivo · Comprobación de seguridad pendiente", "Archivo · En cuarentena", "Archivo · Aprobado", "Archivo · Rechazado"]],
  ])("shows collection item types and statuses in %s", async (lang, labels) => {
    const statuses = ["draft", "published", "retired", "pending_scan", "quarantined", "approved", "rejected"];
    const items = statuses.map((status, index) => ({
      id: `placement-${index}`, itemId: `item-${index}`, kind: index < 3 ? "kb_article" : "knowledge_file", title: `Fixture item ${index}`, status,
    }));
    api.loadKnowledgeWorkspace.mockResolvedValue({
      ...snapshot,
      collections: [{ ...snapshot.collections[0], items: [...items, {
        id: "legacy", itemId: "legacy-item", kind: "legacy_item", title: "Legacy item", status: "legacy",
      }] }],
    });
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" articles={[]} /></LanguageProvider>);
    const collection = (await screen.findByText("Fixture item 0")).closest(".knowledge-workspace__collection");
    for (const [index, label] of labels.entries()) {
      // #11120: an archived article keeps its placement for a restore but
      // leaves the usual Collections list (#12222).
      if (statuses[index] === "retired" && items[index].kind === "kb_article") {
        expect(within(collection).queryByText(`Fixture item ${index}`)).not.toBeInTheDocument();
        continue;
      }
      expect(within(collection).getByText(`Fixture item ${index}`).closest("li")).toHaveTextContent(label);
    }
    expect(within(collection).getByText("Legacy item").closest("li")).toHaveTextContent(lang === "en" ? "Item type unavailable · Status unavailable" : "Tipo de elemento no disponible · Estado no disponible");
  });

  it.each([
    ["en", "Safety check pending", "Approved"],
    ["es", "Comprobación de seguridad pendiente", "Aprobado"],
  ])("names file review states in the collection picker in %s", async (lang, pending, approved) => {
    api.loadKnowledgeWorkspace.mockResolvedValue({
      ...snapshot,
      collections: [{ ...snapshot.collections[0], chapterId: "chapter-b" }],
      files: [
        { ...snapshot.files[0], id: "review-file", title: "Meeting guide", reviewStatus: "pending_scan" },
        snapshot.files[0],
      ],
    });
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff collectionChapterId="chapter-b" articles={[]} /></LanguageProvider>);
    const picker = await screen.findByRole("combobox", { name: translate(lang, "knowledge.pickItem") });
    expect.soft(within(picker).queryByRole("option", { name: "Meeting guide · pending_scan" })).not.toBeInTheDocument();
    expect.soft(within(picker).queryByRole("option", { name: `Meeting guide · ${pending}` })).toHaveValue("knowledge_file:review-file");
    expect(within(picker).getByRole("option", { name: `Request form · ${approved}` })).toHaveValue("knowledge_file:file-1");
  });

  // BUG-UNIONGROUND-WEB-KNOWLEDGE-DRIVE-STATUS-RAW-TOKEN-20261003: the Drive
  // card printed the stored token ("requested") instead of the catalogue label.
  it.each([
    ["unset", "Not set up", "Sin configurar"],
    ["requested", "Setup requested", "Alta solicitada"],
    ["connected", "Connected", "Conectado"],
    ["revoked", "Disconnected", "Desconectado"],
    // #12333 (read of #12377): an admin can switch the connection off.
    ["disabled", "Turned off", "Desactivado"],
  ])("shows the Drive status %s as its translated label", async (status, english, spanish) => {
    for (const [lang, label] of [["en", english], ["es", spanish]]) {
      api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, drive: { status, connected: status === "connected", accountEmail: "drive@example.test" } });
      const view = render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff canAdmin collectionChapterId="chapter-b" articles={[]} /></LanguageProvider>);
      const row = (await screen.findByText("drive@example.test")).closest(".knowledge-workspace__row");
      expect(row.querySelector(".knowledge-workspace__status")).toHaveTextContent(new RegExp(`^${label}$`));
      view.unmount();
    }
  });

  it("separates ordinary staff tools from admin-only health and Drive activation", async () => {
    show({ canAdmin: false, canHealth: false });
    expect(await screen.findByRole("heading", { name: "Knowledge workspace" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Committee file library" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Search preparation" })).not.toBeInTheDocument();
    expect(screen.getByText("An Admin or campaign chair role must complete Drive setup.")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Organization" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive collection" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
    expect(api.loadKnowledgeWorkspace).toHaveBeenCalledWith({}, {
      staff: true,
      health: false,
      chapterId: "chapter-b",
    });
  });

  it("shows both Spanish reassurances on Drive and search preparation", async () => {
    render(<LanguageProvider lang="es"><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff canAdmin canHealth /></LanguageProvider>);
    expect(await screen.findByText(/No se presupone el uso de ninguna cuenta compartida ni predeterminada\./)).toBeVisible();
    expect(screen.getByText(/El panel indica si aún no hay un proveedor configurado\./)).toBeVisible();
  });

  it.each([
    ["en", "Search preparation", "Search provider", "Not set up", "Connect Google Drive"],
    ["es", "Preparación para la búsqueda", "Proveedor de búsqueda", "Sin configurar", "Conectar Google Drive"],
  ])("explains search preparation and names the unset provider in %s", async (lang, heading, provider, label, connectDrive) => {
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff canAdmin canHealth /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: heading })).toBeVisible();
    const row = screen.getByText(provider).closest(".knowledge-workspace__row");
    expect(within(row).getByText(label)).toBeVisible();
    expect(screen.getByRole("button", { name: connectDrive })).toBeInTheDocument();
  });

  it.each([
    ["en", "Everyone in the organization", "Staff only"],
    ["es", "Toda la organización", "Solo personal"],
  ])("names collection visibility in %s using the editor's labels", async (lang, members, staff) => {
    api.loadKnowledgeWorkspace.mockResolvedValue({
      ...snapshot,
      collections: [
        { ...snapshot.collections[0], id: "shared", title: "Shared fixture", visibility: "organization" },
        { ...snapshot.collections[0], id: "staff", title: "Staff fixture", visibility: "staff" },
        { ...snapshot.collections[0], id: "legacy", title: "Legacy fixture", visibility: "legacy_visibility" },
      ],
    });
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff canAdmin articles={[]} /></LanguageProvider>);
    const row = async (title) => (await screen.findByText(title)).closest(".knowledge-workspace__collection");
    expect(within(await row("Shared fixture")).getByText(members)).toBeInTheDocument();
    expect(within(await row("Staff fixture")).getByText(staff)).toBeInTheDocument();
    // #12333: an unrecognized stored value shows no pill, never the raw value.
    const legacy = await row("Legacy fixture");
    expect(legacy.querySelector(".knowledge-workspace__status")).toBeNull();
    expect(legacy).not.toHaveTextContent(/legacy.visibility/);
  });

  // #12333: the search provider row shows the same catalogue labels as the Drive
  // card in both languages, and an unknown stored state reads as not set up.
  it.each([
    ["requested", "Setup requested", "Alta solicitada"],
    ["connected", "Connected", "Conectado"],
    ["revoked", "Disconnected", "Desconectado"],
    ["disabled", "Turned off", "Desactivado"],
    ["partial_probe", "Not set up", "Sin configurar"],
  ])("shows the search provider status %s as its translated label", async (status, english, spanish) => {
    for (const [lang, label, heading] of [["en", english, "Search provider"], ["es", spanish, "Proveedor de búsqueda"]]) {
      api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, embedding: { status, connected: status === "connected" } });
      const view = render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff canAdmin canHealth articles={[]} /></LanguageProvider>);
      const row = (await screen.findByText(heading)).closest(".knowledge-workspace__row");
      expect(row.querySelector(".knowledge-workspace__status")).toHaveTextContent(new RegExp(`^${label}$`));
      expect(row).not.toHaveTextContent(/partial.probe|unset/i);
      view.unmount();
    }
  });

  // #12411: the archive view opens from Collections for staff, reads the
  // selected chapter, and reads again after an archive made in the list.
  it("opens Archived collections for staff and reads it again after an archive", async () => {
    api.listArchivedKnowledgeCollections.mockResolvedValue({ collections: [{ id: "c-old", title: "Old basics", linkCount: 0 }], links: [], collectionsMore: false, linksMore: false });
    api.deleteKnowledgeCollection.mockResolvedValue([]);
    show({ canAdmin: true, canHealth: true });
    const toggle = await ready(() => screen.getByRole("button", { name: "Archived collections" }));
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(api.listArchivedKnowledgeCollections).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Old basics")).toBeInTheDocument();
    expect(api.listArchivedKnowledgeCollections).toHaveBeenCalledWith({}, "chapter-b");
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Archive collection" })));
    await waitFor(() => expect(api.listArchivedKnowledgeCollections).toHaveBeenCalledTimes(2));
    fireEvent.click(toggle);
    expect(screen.queryByText("Old basics")).not.toBeInTheDocument();
  });

  it("offers no archive view to a reader without Knowledge staff access", async () => {
    show({ canStaff: false });
    await screen.findByRole("heading", { name: "Knowledge workspace" });
    expect(screen.queryByRole("button", { name: "Archived collections" })).not.toBeInTheDocument();
  });

  it("removes placements and collections without deleting source content", async () => {
    show({ canAdmin: true, canHealth: true, reviewChapterId: "chapter-b" });
    expect((await screen.findAllByText("Contract basics")).length).toBeGreaterThan(0);
    expect(api.loadKnowledgeWorkspace).toHaveBeenCalledWith({}, {
      staff: true, health: true, chapterId: "chapter-b",
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.setKnowledgeCollectionItem).toHaveBeenCalledWith({}, {
      collectionId: "collection-1", itemKind: "kb_article", itemId: "article-1", include: false,
      chapterId: "chapter-b",
    }));
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Archive collection" })));
    await waitFor(() => expect(api.deleteKnowledgeCollection).toHaveBeenCalledWith({}, "collection-1", "chapter-b"));
  });

  it("creates collections and placements and exercises protected file actions", async () => {
    api.saveKnowledgeCollection.mockResolvedValue([{ id: "new" }]);
    api.setKnowledgeCollectionItem.mockResolvedValue([]);
    api.uploadStewardLibraryFile.mockResolvedValue({ id: "file-2" });
    api.knowledgeFileBlob.mockResolvedValue({ blob: new Blob(["bytes"]), fileName: "request.pdf" });
    show({ canAdmin: true, canHealth: true, reviewChapterId: "chapter-b" });
    await screen.findByRole("heading", { name: "Knowledge workspace" });

    const collectionForm = screen.getByRole("heading", { name: "New collection" }).closest("form");
    fireEvent.change(collectionForm.querySelector('[name="title"]'), { target: { value: "Safety" } });
    fireEvent.submit(collectionForm);
    await waitFor(() => expect(api.saveKnowledgeCollection).toHaveBeenCalledWith({}, expect.objectContaining({
      title: "Safety",
      chapterId: "chapter-b",
    })));

    const placementForm = screen.getByRole("heading", { name: "Add a placement" }).closest("form");
    fireEvent.change(placementForm.querySelector('[name="collectionId"]'), { target: { value: "collection-1" } });
    fireEvent.change(placementForm.querySelector('[name="item"]'), { target: { value: "kb_article:article-1" } });
    await ready(() => submitButton(placementForm));
    fireEvent.submit(placementForm);
    await waitFor(() => expect(api.setKnowledgeCollectionItem).toHaveBeenCalledWith({}, expect.objectContaining({
      include: true,
      chapterId: "chapter-b",
    })));

    const stewardCard = screen.getByRole("heading", { name: "Committee file library" }).closest("article");
    const uploadForm = stewardCard.querySelector("form");
    const file = new File(["guide"], "guide.txt", { type: "text/plain" });
    fireEvent.change(uploadForm.querySelector('[name="file"]'), { target: { files: [file] } });
    await ready(() => submitButton(uploadForm));
    fireEvent.submit(uploadForm);
    await waitFor(() => expect(api.uploadStewardLibraryFile).toHaveBeenCalled());

    fireEvent.click(await ready(() => screen.getAllByRole("button", { name: /^Download(?:: |$)/ })[1]));
    // The signed URL is gone: bytes come back through the reader's own session
    // and reach the disk via an <a download>, because the URL's `download:`
    // disposition went with it.
    await waitFor(() => expect(api.knowledgeFileBlob).toHaveBeenCalledWith({}, "file-1", "steward"));
    await waitFor(() => expect(anchorClick).toHaveBeenCalled());
    expect(window.open).not.toHaveBeenCalled();
    fireEvent.click(await ready(() => screen.getByRole("button", { name: /^Reject(?:: |$)/ })));
    await waitFor(() => expect(api.reviewStewardLibraryFile).toHaveBeenCalledTimes(1));
    fireEvent.click(await ready(() => screen.getByRole("button", { name: /^Quarantine(?:: |$)/ })));
    await waitFor(() => expect(api.reviewStewardLibraryFile).toHaveBeenCalledTimes(2));
    fireEvent.click(await ready(() => screen.getByRole("button", { name: /^Publish to catalog(?:: |$)/ })));
    await waitFor(() => expect(api.publishStewardLibraryFile).toHaveBeenCalledTimes(1));
    expect(api.publishStewardLibraryFile).toHaveBeenCalledWith({}, "file-1", "forms");
  });

  // #14802: a check lasts a day, so an older Steward library file is refused
  // first. The press on Download asks for the check and downloads the file once
  // the server called it clean; what happened is said in the file's own row.
  const inspectionRefusal = () => Object.assign(new Error("file inspection required"), { code: "42501" });
  const libraryRow = (name = "Committee file library") => screen.getByRole("heading", { name }).closest("article").querySelector(".knowledge-workspace__actions--file").closest("li");

  it.each([
    ["the download RPC", inspectionRefusal],
    ["Storage", () => Object.assign(new Error("The file check could not be completed. Try again."), { code: "unavailable", staleVerdict: true })],
  ])("checks a lapsed library file on Download and then downloads it (refused by %s)", async (_name, refusal) => {
    show({ canAdmin: true, canHealth: true });
    await screen.findByRole("heading", { name: "Committee file library" });
    let checked;
    api.recheckKnowledgeFile.mockReset().mockImplementationOnce(() => new Promise((resolve) => { checked = resolve; }));
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(refusal())
      .mockResolvedValueOnce({ blob: new Blob(["bytes"]), fileName: "request.pdf" });
    fireEvent.click(within(libraryRow()).getByRole("button", { name: /^Download/ }));
    expect(await within(libraryRow()).findByText("Checking this file for safety…")).toHaveAttribute("role", "status");
    expect(api.recheckKnowledgeFile).toHaveBeenCalledWith({}, "file-1");
    expect(api.knowledgeFileBlob).toHaveBeenCalledTimes(1);
    expect(anchorClick).not.toHaveBeenCalled();
    checked({ fileId: "file-1", status: "clean" });
    await waitFor(() => expect(anchorClick).toHaveBeenCalledTimes(1));
    expect(api.knowledgeFileBlob).toHaveBeenCalledTimes(2);
    expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText("Checking this file for safety…")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Re-check this file/ })).toBeNull();
  });

  it.each([
    ["en", { code: "unavailable" }, "The safety check did not finish. Try again in a moment."],
    ["es", { code: "unavailable" }, "La comprobación de seguridad no terminó. Inténtalo en un momento."],
    ["en", { code: "rate-limited" }, "You have reached the limit for file checks: 20 an hour and 100 a day. Try again later."],
    ["es", { code: "rate-limited" }, "Alcanzaste el límite de comprobaciones de archivos: 20 por hora y 100 al día. Inténtalo más tarde."],
    ["en", { code: "reauth-required" }, "Verify it is you, then reopen the Library to check this file."],
    ["en", { code: "rejected" }, "This file failed the safety check and is unavailable."],
    ["es", { code: "rejected" }, "Este archivo no pasó la comprobación de seguridad y no está disponible."],
  ])("downloads nothing and says why in the row when the check does not pass (%s, %o)", async (lang, failure, sentence) => {
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff canAdmin canHealth articles={[]} /></LanguageProvider>);
    await waitFor(() => expect(document.querySelector(".knowledge-workspace__actions--file")).not.toBeNull());
    const row = document.querySelector(".knowledge-workspace__actions--file").closest("li");
    api.recheckKnowledgeFile.mockReset().mockRejectedValueOnce(Object.assign(new Error("refused"), failure));
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal());
    fireEvent.click(within(row).getByRole("button", { name: lang === "en" ? /^Download/ : /^Descargar/ }));
    expect(await within(row).findByRole("alert")).toHaveTextContent(sentence);
    expect(api.knowledgeFileBlob).toHaveBeenCalledTimes(1);
    expect(anchorClick).not.toHaveBeenCalled();
    expect(within(row).queryAllByRole("button", { name: lang === "en" ? /^Re-check this file/ : /^Volver a comprobar este archivo/ })).toHaveLength(1);
  });

  it("asks for one check only when the file is refused again, and offers Re-check", async () => {
    show({ canAdmin: true, canHealth: true });
    await screen.findByRole("heading", { name: "Committee file library" });
    api.recheckKnowledgeFile.mockReset().mockResolvedValue({ fileId: "file-1", status: "clean" });
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal()).mockRejectedValueOnce(inspectionRefusal());
    fireEvent.click(within(libraryRow()).getByRole("button", { name: /^Download/ }));
    expect(await within(libraryRow()).findByRole("alert")).toHaveTextContent("This file needs a fresh safety check before it can download.");
    expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(1);
    fireEvent.click(await ready(() => screen.getByRole("button", { name: /^Re-check this file/ })));
    expect(await within(libraryRow()).findByText("The safety check passed. You can now download this file.")).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("button", { name: /^Re-check this file/ })).toBeNull();
    expect(anchorClick).not.toHaveBeenCalled();
  });

  it("starts nothing on a second press while the check runs", async () => {
    show({ canAdmin: true, canHealth: true });
    await screen.findByRole("heading", { name: "Committee file library" });
    let checked;
    api.recheckKnowledgeFile.mockReset().mockImplementationOnce(() => new Promise((resolve) => { checked = resolve; }));
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal())
      .mockResolvedValueOnce({ blob: new Blob(["bytes"]), fileName: "request.pdf" });
    const press = () => fireEvent.click(within(libraryRow()).getByRole("button", { name: /^Download/ }));
    // Two presses before the screen can say it is busy, then more during the check.
    act(() => { const button = within(libraryRow()).getByRole("button", { name: /^Download/ }); button.click(); button.click(); });
    await within(libraryRow()).findByText("Checking this file for safety…");
    press();
    press();
    expect(within(libraryRow()).getByText("Checking this file for safety…")).toBeInTheDocument();
    expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(1);
    expect(api.knowledgeFileBlob).toHaveBeenCalledTimes(1);
    checked({ fileId: "file-1", status: "clean" });
    await waitFor(() => expect(anchorClick).toHaveBeenCalledTimes(1));
    expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(1);
    expect(api.knowledgeFileBlob).toHaveBeenCalledTimes(2);
  });

  it.each(["the check", "the download after it"])("downloads nothing after the page was left during %s", async (moment) => {
    const view = show({ canAdmin: true, canHealth: true });
    await screen.findByRole("heading", { name: "Committee file library" });
    let checked, read;
    api.recheckKnowledgeFile.mockReset().mockImplementationOnce(() => new Promise((resolve) => { checked = resolve; }));
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal())
      .mockImplementationOnce(() => new Promise((resolve) => { read = resolve; }));
    fireEvent.click(within(libraryRow()).getByRole("button", { name: /^Download/ }));
    await within(libraryRow()).findByText("Checking this file for safety…");
    if (moment === "the check") view.unmount();
    await act(async () => checked({ fileId: "file-1", status: "clean" }));
    if (moment !== "the check") {
      await waitFor(() => expect(read).toBeTypeOf("function"));
      view.unmount();
      await act(async () => read({ blob: new Blob(["bytes"]), fileName: "request.pdf" }));
    }
    expect(api.knowledgeFileBlob).toHaveBeenCalledTimes(moment === "the check" ? 1 : 2);
    expect(anchorClick).not.toHaveBeenCalled();
  });

  // #16870, taken from its acceptance lines.
  const panel = (lang, props = {}) => <LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff canAdmin canHealth collectionChapterId="chapter-b" articles={[]} {...props} /></LanguageProvider>;
  const libraryListRow = () => document.querySelector(".knowledge-workspace__actions--file")?.closest("li");
  const pressDownload = async () => {
    await waitFor(() => expect(libraryListRow()).toBeTruthy());
    fireEvent.click(await ready(() => within(libraryListRow()).getByRole("button", { name: /^(Download|Descargar)/ })));
  };

  it.each(["the check", "the download after it"])("says in the row that the file is ready when the list is read again during %s", async (moment) => {
    const view = render(panel("en"));
    let checked, read;
    api.recheckKnowledgeFile.mockReset().mockImplementationOnce(() => new Promise((resolve) => { checked = resolve; }));
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal())
      .mockImplementationOnce(() => new Promise((resolve) => { read = resolve; }));
    await pressDownload();
    await within(libraryListRow()).findByText("Checking this file for safety…");
    const loads = api.loadKnowledgeWorkspace.mock.calls.length;
    const readAgain = async () => {
      view.rerender(panel("en", { collectionChapterId: "chapter-c" }));
      await waitFor(() => expect(api.loadKnowledgeWorkspace.mock.calls.length).toBeGreaterThan(loads));
    };
    if (moment === "the check") await readAgain();
    await act(async () => checked({ fileId: "file-1", status: "clean" }));
    if (moment !== "the check") {
      await waitFor(() => expect(read).toBeTypeOf("function"));
      await readAgain();
      await act(async () => read({ blob: new Blob(["bytes"]), fileName: "request.pdf" }));
    }
    expect(await within(libraryListRow()).findByText("The safety check passed. You can now download this file.")).toHaveAttribute("aria-live", "polite");
    expect(anchorClick).not.toHaveBeenCalled();
    expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ code: "rejected" }, "This file failed the safety check and is unavailable.", "Este archivo no pasó la comprobación de seguridad y no está disponible."],
    [{ code: "rate-limited" }, "You have reached the limit for file checks: 20 an hour and 100 a day. Try again later.", "Alcanzaste el límite de comprobaciones de archivos: 20 por hora y 100 al día. Inténtalo más tarde."],
  ])("changes the message in the row with the language (%o)", async (failure, english, spanish) => {
    const view = render(panel("en"));
    api.recheckKnowledgeFile.mockReset().mockRejectedValueOnce(Object.assign(new Error("refused"), failure));
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal());
    await pressDownload();
    expect(await within(libraryListRow()).findByRole("alert")).toHaveTextContent(english);
    view.rerender(panel("es"));
    await waitFor(() => expect(within(libraryListRow()).getByRole("alert")).toHaveTextContent(spanish));
    expect(screen.queryByText(english)).toBeNull();
  });

  it("names the file in a message that stands above the list", async () => {
    const view = render(panel("en"));
    let refused;
    api.recheckKnowledgeFile.mockReset().mockImplementationOnce(() => new Promise((_resolve, reject) => { refused = reject; }));
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal());
    await pressDownload();
    await within(libraryListRow()).findByText("Checking this file for safety…");
    const other = { ...snapshot.files[0], id: "file-9", title: "Another file", fileName: "another.pdf" };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, files: [other] });
    view.rerender(panel("en", { collectionChapterId: "chapter-c" }));
    await screen.findByText("Another file");
    await act(async () => refused(Object.assign(new Error("refused"), { code: "rejected" })));
    const message = await screen.findByRole("alert");
    expect(message).toHaveTextContent(`${snapshot.files[0].fileName}: This file failed the safety check and is unavailable.`);
    expect(libraryListRow()).not.toContainElement(message);
  });

  it.each([
    ["en", "gone from the list", "The safety check passed, but this file can no longer be downloaded here."],
    ["es", "gone from the list", "El archivo pasó la comprobación de seguridad, pero ya no se puede descargar aquí."],
    ["en", "expired in its row", "The safety check passed, but this file can no longer be downloaded here."],
  ])("promises no download when the check passes and the file is %s: %s", async (lang, change, sentence) => {
    const view = render(panel(lang));
    let checked;
    api.recheckKnowledgeFile.mockReset().mockImplementationOnce(() => new Promise((resolve) => { checked = resolve; }));
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal());
    await pressDownload();
    await waitFor(() => expect(checked).toBeTypeOf("function"));
    const [file] = snapshot.files;
    const gone = change === "gone from the list";
    const other = { ...file, id: "file-9", title: "Another file", fileName: "another.pdf" };
    const expired = { ...file, title: "Another file", reviewStatus: "pending_scan", uploadExpiresAt: "2026-01-01T12:00:00Z", uploadTimeZone: "America/New_York" };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, files: [gone ? other : expired] });
    view.rerender(panel(lang, { collectionChapterId: "chapter-c" }));
    await screen.findByText("Another file");
    await act(async () => checked({ fileId: file.id, status: "clean" }));
    const message = await screen.findByText(gone ? `${file.fileName}: ${sentence}` : sentence);
    expect(message).toHaveAttribute("aria-live", "polite");
    expect(libraryListRow().contains(message)).toBe(!gone);
    expect(screen.queryByText(/You can now download this file|Ya puedes descargarlo/)).toBeNull();
    expect(anchorClick).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "A safety check counts for up to 24 hours. When it has run out, Download checks the file first. A file that failed the last check made from this page is checked again only with Re-check this file. Your account has 20 file checks an hour and 100 a day."],
    ["es", "Una comprobación de seguridad vale hasta 24 horas. Si ya venció, Descargar comprueba primero el archivo. Un archivo que no pasó la última comprobación hecha desde esta página solo se comprueba otra vez con «Volver a comprobar este archivo». Tu cuenta tiene 20 comprobaciones de archivos por hora y 100 al día."],
  ])("says the number of checks at the list before one is asked for (%s)", async (lang, sentence) => {
    render(panel(lang));
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(api.recheckKnowledgeFile).not.toHaveBeenCalled();
  });

  it("asks for no second check of a refused file on Download, and for one on Re-check", async () => {
    render(panel("en"));
    const refusal = () => Object.assign(new Error("refused"), { code: "rejected" });
    api.recheckKnowledgeFile.mockReset().mockRejectedValueOnce(refusal()).mockRejectedValueOnce(refusal());
    api.knowledgeFileBlob.mockReset().mockImplementation(async () => { throw inspectionRefusal(); });
    await pressDownload();
    const sentence = "This file failed the safety check and is unavailable.";
    await within(libraryListRow()).findByText(sentence);
    await pressDownload();
    // Somebody else may have had it checked since, so this speaks of this page's last check only.
    expect(await within(libraryListRow()).findByText("This file failed the last safety check made from this page.")).toHaveAttribute("role", "alert");
    expect(screen.queryByText(sentence)).toBeNull();
    expect(api.knowledgeFileBlob).toHaveBeenCalledTimes(2);
    expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(1);
    fireEvent.click(await ready(() => within(libraryListRow()).getByRole("button", { name: /^Re-check this file/ })));
    await waitFor(() => expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(2));
    // Somebody else's check passed meanwhile: the file downloads without one here.
    api.knowledgeFileBlob.mockReset().mockResolvedValueOnce({ blob: new Blob(["bytes"]), fileName: "request.pdf" });
    await pressDownload();
    await waitFor(() => expect(anchorClick).toHaveBeenCalledTimes(1));
    expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(2);
  });

  it("checks again on Download after a check that was not decided", async () => {
    render(panel("en"));
    api.recheckKnowledgeFile.mockReset().mockRejectedValueOnce(Object.assign(new Error("scanner"), { code: "unavailable" })).mockResolvedValueOnce({ fileId: "file-1", status: "clean" });
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal()).mockRejectedValueOnce(inspectionRefusal())
      .mockResolvedValueOnce({ blob: new Blob(["bytes"]), fileName: "request.pdf" });
    await pressDownload();
    await within(libraryListRow()).findByText("The safety check did not finish. Try again in a moment.");
    await pressDownload();
    await waitFor(() => expect(anchorClick).toHaveBeenCalledTimes(1));
    expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(2);
  });

  // A re-check without an answer leaves no last result to repeat. A used-up
  // number or a needed sign-in started no check, so the refusal still stands.
  it.each(["en", "es"].flatMap((lang) => [["unavailable", 3], ["busy", 3], ["rate-limited", 2], ["reauth-required", 2]].map(([code, checks]) => [lang, code, checks])))("(%s) after a refused check and a re-check that ends %s, Download leaves %i checks asked for", async (lang, code, checks) => {
    render(panel(lang));
    const failure = (reason) => Object.assign(new Error("refused"), { code: reason });
    api.recheckKnowledgeFile.mockReset().mockRejectedValueOnce(failure("rejected")).mockRejectedValueOnce(failure(code)).mockResolvedValueOnce({ fileId: "file-1", status: "clean" });
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(inspectionRefusal()).mockRejectedValueOnce(inspectionRefusal())
      .mockResolvedValue({ blob: new Blob(["bytes"]), fileName: "request.pdf" });
    await pressDownload();
    await within(libraryListRow()).findByText(translate(lang, "knowledge.catalogRecheckRejected"));
    const recheckName = new RegExp(`^${translate(lang, "knowledge.recheck")}`);
    fireEvent.click(await ready(() => within(libraryListRow()).getByRole("button", { name: recheckName })));
    await waitFor(() => expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(2));
    await pressDownload();
    if (checks === 3) await waitFor(() => expect(anchorClick).toHaveBeenCalledTimes(1));
    else {
      expect(await within(libraryListRow()).findByText(translate(lang, "knowledge.lastCheckRefused"))).toHaveAttribute("role", "alert");
      expect(await ready(() => within(libraryListRow()).getByRole("button", { name: recheckName }))).toBeInTheDocument();
      expect(anchorClick).not.toHaveBeenCalled();
    }
    expect(api.recheckKnowledgeFile).toHaveBeenCalledTimes(checks);
  });

  it("asks for no check when a download fails for another reason", async () => {
    show({ canAdmin: true, canHealth: true });
    await screen.findByRole("heading", { name: "Committee file library" });
    api.recheckKnowledgeFile.mockReset();
    api.knowledgeFileBlob.mockReset().mockRejectedValueOnce(Object.assign(new Error("not authorized"), { code: "42501" }));
    fireEvent.click(within(libraryRow()).getByRole("button", { name: /^Download/ }));
    await within(libraryRow()).findByRole("alert");
    expect(api.recheckKnowledgeFile).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();
  });

  // BUG-UG-WEB-CATALOG-EXTERNAL-URL-FILES-UNDOWNLOADABLE-20261003: a
  // file stored as an outside link is not a stale verdict; it gets its own
  // plain sentence and no re-check.
  it.each([
    ["en", "This file can't be opened here; ask your organization to re-upload it."],
    ["es", "Este archivo no se puede abrir aquí; pídele a tu organización volver a subirlo."],
  ])("explains a file that is not stored here without offering a safety re-check (%s)", async (lang, sentence) => {
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff canAdmin canHealth collectionChapterId="chapter-b" articles={[]} /></LanguageProvider>);
    await screen.findAllByRole("heading");
    api.knowledgeFileBlob.mockRejectedValueOnce(Object.assign(new Error("file is not stored here"), { code: "22023", details: "knowledge_file_external_unsupported" }));
    const download = await screen.findAllByRole("button", { name: lang === "en" ? /^Download:/ : /Descargar/ });
    fireEvent.click(download[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(sentence);
    expect(screen.queryByRole("button", { name: lang === "en" ? /^Re-check this file(?:: |$)/ : /Volver a revisar/ })).toBeNull();
    expect(api.recheckKnowledgeFile).not.toHaveBeenCalled();
  });

  it("offers approve and publish on the ledger verdict, not on the retired scan_status column", async () => {
    // `replace_knowledge_source_chunks` no longer writes scan_status, so every
    // steward file now sits at 'pending' forever. Gating the two buttons on
    // 'clean' would hide them permanently; the server RPC is the authority.
    show({ canAdmin: true, canHealth: true });
    const stewardCard = (await screen.findByRole("heading", { name: "Committee file library" })).closest("article");
    expect(stewardCard).not.toHaveTextContent("pending");
    expect(screen.getByRole("button", { name: /^Publish to catalog(?:: |$)/ })).toBeInTheDocument();

    api.publishStewardLibraryFile.mockRejectedValueOnce(
      Object.assign(new Error("only approved clean files can be published"), { code: "22023" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Publish to catalog(?:: |$)/ }));
    // The refusal lands on the same one-tap re-check a stale download offers,
    // never on a raw Postgres sentence.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This file needs a fresh safety check before it can be approved or published.",
    );
    fireEvent.click(screen.getByRole("button", { name: /^Re-check this file(?:: |$)/ }));
    await waitFor(() => expect(api.recheckKnowledgeFile).toHaveBeenCalledWith({}, "file-1"));
  });

  it("reconciles a stale in-tab download with the current catalog before offering a check", async () => {
    show({ canStaff: false });
    const file = snapshot.catalog[0];
    api.knowledgeFileBlob.mockRejectedValueOnce(Object.assign(new Error("not found"), { code: "P0002" }));
    api.loadKnowledgeWorkspace.mockResolvedValueOnce({ ...snapshot, catalog: [{ ...file, needsRecheck: true }] });
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Download: request.pdf" })));
    await ready(() => screen.getByRole("button", { name: "Re-check this file: request.pdf" }));
    expect(screen.queryByRole("button", { name: "Download: request.pdf" })).toBeNull();
    expect(api.recheckKnowledgeFile).not.toHaveBeenCalled();
  });

  it("shows approve for an unapproved file and routes its inspection refusal to a re-check", async () => {
    api.loadKnowledgeWorkspace.mockResolvedValue({
      ...snapshot,
      files: [{ ...snapshot.files[0], reviewStatus: "pending_scan" }],
    });
    show({ canAdmin: true, canHealth: true });
    expect(await screen.findByRole("button", { name: /^Approve(?:: |$)/ })).toBeInTheDocument();
    api.reviewStewardLibraryFile.mockRejectedValueOnce(
      Object.assign(new Error("file inspection required"), { code: "42501" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Approve(?:: |$)/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This file needs a fresh safety check before it can be approved or published.",
    );
    expect(api.reviewStewardLibraryFile).toHaveBeenCalledWith({}, "file-1", "approved");
  });

  it("keeps a completed file visible and announces a durable ingestion failure", async () => {
    api.uploadStewardLibraryFile.mockResolvedValue({
      fileId: "file-2", sourceId: "source-2", ingestionError: "knowledge-file-no-extractable-text",
    });
    show({ canAdmin: true, canHealth: true });
    const stewardCard = (await screen.findByRole("heading", { name: "Committee file library" })).closest("article");
    const uploadForm = stewardCard.querySelector("form");
    fireEvent.change(uploadForm.querySelector('[name="file"]'), {
      target: { files: [new File(["legacy"], "legacy.doc")] },
    });
    fireEvent.submit(uploadForm);
    expect(await screen.findByRole("alert")).toHaveTextContent("knowledge-file-no-extractable-text");
  });

  // Union Ground has no CBA ingest: there is
  // no collective bargaining agreement before a first contract, so the upload
  // form offers no "contract" category and never asks for a contract chapter.
  it("offers no contract category or contract chapter on the upload form", async () => {
    api.uploadStewardLibraryFile.mockResolvedValue({ fileId: "file-2", sourceId: "source-2" });
    show({ canAdmin: true, canHealth: true });
    const stewardCard = (await screen.findByRole("heading", { name: "Committee file library" })).closest("article");
    const uploadForm = stewardCard.querySelector("form");
    const category = screen.getByLabelText("Category");
    const values = [...category.options].map((option) => option.value);
    expect(values).toEqual(["general", "forms", "guides", "health_safety", "meetings", "steward_tools", "training"]);
    expect(values).not.toContain("contract");
    for (const value of values) {
      fireEvent.change(category, { target: { value } });
      expect(screen.queryByLabelText("Contract campaign"), value).not.toBeInTheDocument();
      expect(uploadForm.querySelector('[name="chapterId"]'), value).toBeNull();
    }

    fireEvent.change(uploadForm.querySelector('[name="file"]'), {
      target: { files: [new File(["agreement"], "agreement.txt", { type: "text/plain" })] },
    });
    fireEvent.submit(uploadForm);
    await waitFor(() => expect(api.uploadStewardLibraryFile).toHaveBeenCalledTimes(1));
    const [, , fields] = api.uploadStewardLibraryFile.mock.calls[0];
    expect(fields.category).toBe("training");
    expect(fields).not.toHaveProperty("chapterId");
    expect(api.uploadStewardLibraryFile.mock.calls[0][3]).toEqual({ onPhase: expect.any(Function) });
  });

  it("does not reload the review chapter or canonical corpus after an ordinary upload", async () => {
    api.listKnowledgeReviewArticles
      .mockResolvedValueOnce([{ id: "article-old", title: "Prior clause", version: 1, status: "published" }])
      .mockResolvedValueOnce([{ id: "article-new", title: "Imported clause", version: 1, status: "draft" }]);
    api.uploadStewardLibraryFile.mockResolvedValue({ fileId: "file-2", sourceId: "source-2" });
    const onKnowledgeChanged = vi.fn().mockResolvedValue();
    show({ canAdmin: true, canHealth: true, onKnowledgeChanged });

    fireEvent.change(await screen.findByLabelText("Review campaign"), { target: { value: "chapter-b" } });
    expect(await screen.findByRole("option", { name: "Prior clause · v1 · Published" })).toBeInTheDocument();

    const stewardCard = screen.getByRole("heading", { name: "Committee file library" }).closest("article");
    const uploadForm = stewardCard.querySelector("form");
    fireEvent.change(uploadForm.querySelector('[name="file"]'), {
      target: { files: [new File(["successor"], "successor.txt", { type: "text/plain" })] },
    });
    fireEvent.submit(uploadForm);

    await waitFor(() => expect(api.uploadStewardLibraryFile).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    // No article drafts are minted from an upload, so nothing is re-read.
    expect(api.listKnowledgeReviewArticles).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("option", { name: "Imported clause · v1 · draft" })).not.toBeInTheDocument();
    expect(onKnowledgeChanged).not.toHaveBeenCalled();
  });

  it("refreshes the selected review chapter and canonical corpus after a source retry", async () => {
    api.listKnowledgeReviewArticles
      .mockResolvedValueOnce([{ id: "article-old", title: "Prior clause", version: 1, status: "published" }])
      .mockResolvedValueOnce([{ id: "article-new", title: "Retried clause", version: 2, status: "draft" }]);
    api.retryKnowledgeIngestSource.mockResolvedValue({ id: "source-1" });
    const onKnowledgeChanged = vi.fn().mockResolvedValue();
    show({ canAdmin: true, canHealth: true, onKnowledgeChanged });

    fireEvent.change(await screen.findByLabelText("Review campaign"), { target: { value: "chapter-b" } });
    expect(await screen.findByRole("option", { name: "Prior clause · v1 · Published" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry: Request form" }));

    await waitFor(() => expect(api.listKnowledgeReviewArticles).toHaveBeenCalledTimes(2));
    expect(api.listKnowledgeReviewArticles).toHaveBeenLastCalledWith({}, "chapter-b");
    expect(await screen.findByRole("option", { name: "Retried clause · v2 · Draft" })).toBeInTheDocument();
    expect(screen.getByLabelText("Review campaign")).toHaveValue("chapter-b");
    expect(onKnowledgeChanged).toHaveBeenCalledTimes(1);
  });

  // #9446: a revision is dated for a reader of the chosen chapter, not on the
  // organization's clock, also when the clock is read after the history.
  it.each(["en", "es"])("dates a campaign's history on that chapter's clock (%s)", async (lang) => {
    const changedAt = "2027-07-02T04:30:00Z";
    api.listKnowledgeRevisions.mockResolvedValue([{ id: 9, version: 1, title: "Earlier", articleRef: "Article I", body: "Text.", keywords: [], status: "published", changedAt }]);
    const zones = { released: true, organization: { timeZone: "Europe/Berlin" }, personTimeZone: "Asia/Tokyo", units: [], chapters: [{ chapterId: "chapter-b", timeZone: "America/Los_Angeles" }] };
    const panel = (clock) => <LanguageProvider lang={lang}><GroupTimeZonesProvider value={clock}><KnowledgeWorkspacePanel client={{}} canStaff canAdmin canHealth articles={[]} /></GroupTimeZonesProvider></LanguageProvider>;
    const say = (key) => translate(lang, `knowledge.${key}`);
    const view = render(panel({ ready: false, zones: { released: false } }));
    fireEvent.change(await screen.findByLabelText(say("reviewChapter")), { target: { value: "chapter-b" } });
    await waitFor(() => expect(screen.getByLabelText(say("article")).querySelector('option[value="article-1"]')).not.toBeNull());
    fireEvent.change(screen.getByLabelText(say("article")), { target: { value: "article-1" } });
    await waitFor(() => expect(screen.getByRole("button", { name: say("loadHistory") })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: say("loadHistory") }));
    const row = (await screen.findByText(/v1 · Earlier/)).closest("li");
    const reads = (zone) => expect(row).toHaveTextContent(formatGroupMoment(changedAt, lang, zone));
    for (const unread of [{ ready: false, zones: { released: false } }, { ready: true, readFailed: true, zones: { released: false } }]) {
      view.rerender(panel(unread));
      expect(row).toHaveTextContent(say("historyTimePending"));
      expect(row.textContent).not.toMatch(/\d{1,2}:\d{2}/);
    }
    view.rerender(panel({ ready: true, zones: { released: false } }));
    reads("America/New_York"); // held: as today
    view.rerender(panel({ ready: true, zones }));
    reads("America/Los_Angeles");
    for (const other of ["Europe/Berlin", "Asia/Tokyo", "America/New_York"]) expect(row).not.toHaveTextContent(formatGroupMoment(changedAt, lang, other));
  });

  it("carries an explicitly selected chapter through review, verification, and health controls", async () => {
    api.listKnowledgeRevisions.mockResolvedValue([{ id: 9, version: 1, title: "Earlier", articleRef: "Article I", body: "Reviewed agreement language.", keywords: ["recognition"], status: "published", changedAt: "2026-08-01T12:00:00Z" }]);
    api.restoreKnowledgeRevision.mockResolvedValue({ version: 3 });
    api.retryKnowledgeIngestSource.mockResolvedValue({ id: "source-1" });
    api.clearKnowledgeSource.mockResolvedValue({ id: "source-1" });
    const onKnowledgeChanged = vi.fn().mockResolvedValue();
    const onReviewChapterChange = vi.fn();
    show({ canAdmin: true, canHealth: true, onKnowledgeChanged, onReviewChapterChange });
    await screen.findByRole("heading", { name: "Version restoration" });
    fireEvent.change(screen.getByLabelText("Review campaign"), { target: { value: "chapter-b" } });
    expect(onReviewChapterChange).toHaveBeenCalledWith("chapter-b");
    await waitFor(() => expect(api.listKnowledgeReviewArticles).toHaveBeenCalledWith({}, "chapter-b"));
    await waitFor(() => expect(screen.getByLabelText("Knowledge article").querySelector('option[value="article-1"]')).not.toBeNull());
    fireEvent.change(screen.getByLabelText("Knowledge article"), { target: { value: "article-1" } });
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Load history" })));
    await waitFor(() => expect(api.listKnowledgeRevisions).toHaveBeenCalledWith({}, "article-1", "chapter-b"));
    expect(await screen.findByText(/v1 · Earlier/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Review clause content"));
    expect(screen.getByText("Reviewed agreement language.")).toBeInTheDocument();
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Restore as draft" })));
    await waitFor(() => expect(api.restoreKnowledgeRevision).toHaveBeenCalledWith({}, "article-1", 9, false, "chapter-b"));
    await waitFor(() => expect(onKnowledgeChanged).toHaveBeenCalledWith());
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Restore and verify" })));
    await waitFor(() => expect(api.restoreKnowledgeRevision).toHaveBeenCalledWith({}, "article-1", 9, true, "chapter-b"));
    await waitFor(() => expect(onKnowledgeChanged).toHaveBeenCalledTimes(2));

    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Retry: Request form" })));
    await waitFor(() => expect(api.getKnowledgeIngestSource).toHaveBeenCalledWith({}, "source-1"));
    await waitFor(() => expect(api.retryKnowledgeIngestSource).toHaveBeenCalledWith({}, "source-1"));
    // The audited RPC resets health; only the HTTP route re-ingests, so the
    // control has to run both, and the reset has to come first.
    await waitFor(() => expect(api.retryKnowledgeSource).toHaveBeenCalledWith({}, "source-1"));
    expect(api.retryKnowledgeIngestSource.mock.invocationCallOrder[0])
      .toBeLessThan(api.retryKnowledgeSource.mock.invocationCallOrder[0]);
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Remove prepared text: Request form" })));
    await waitFor(() => expect(api.clearKnowledgeSource).toHaveBeenCalledWith({}, "source-1"));
  });

  it.each([
    ["en", "Remove prepared text", "Remove the text prepared for search? This does not delete the original file."],
    ["es", "Quitar el texto preparado", "¿Quitar el texto preparado para la búsqueda? El archivo original no se elimina."],
  ])("explains what removing prepared text does in %s", async (lang, action, prompt) => {
    vi.mocked(window.confirm).mockReturnValue(false);
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canHealth /></LanguageProvider>);

    fireEvent.click(await screen.findByRole("button", { name: `${action}: Request form` }));
    expect(window.confirm).toHaveBeenCalledWith(prompt);
    expect(api.clearKnowledgeSource).not.toHaveBeenCalled();
  });

  it("keeps only the latest chapter review response when selections overlap", async () => {
    let resolveChapterA;
    let resolveChapterB;
    const chapterA = new Promise((resolve) => { resolveChapterA = resolve; });
    const chapterB = new Promise((resolve) => { resolveChapterB = resolve; });
    api.listKnowledgeReviewArticles.mockImplementation((_client, chapterId) => (
      chapterId === "chapter-a" ? chapterA : chapterB
    ));
    show({ canAdmin: true, canHealth: true });
    const chapterPicker = await screen.findByLabelText("Review campaign");

    fireEvent.change(chapterPicker, { target: { value: "chapter-a" } });
    await waitFor(() => expect(api.listKnowledgeReviewArticles).toHaveBeenCalledWith({}, "chapter-a"));
    expect(await screen.findByText("Working…")).toBeInTheDocument();
    fireEvent.change(chapterPicker, { target: { value: "chapter-b" } });
    expect(api.listKnowledgeReviewArticles).toHaveBeenCalledWith({}, "chapter-b");

    await act(async () => {
      resolveChapterB([{ id: "article-b", title: "Chapter B clause", version: 2, status: "draft" }]);
      await chapterB;
    });
    expect(await screen.findByRole("option", { name: "Chapter B clause · v2 · Draft" })).toBeInTheDocument();

    await act(async () => {
      resolveChapterA([{ id: "article-a", title: "Chapter A clause", version: 1, status: "draft" }]);
      await chapterA;
    });
    expect(screen.queryByRole("option", { name: "Chapter A clause · v1 · Draft" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Chapter B clause · v2 · Draft" })).toBeInTheDocument();
    expect(chapterPicker).toHaveValue("chapter-b");
  });

  it("keeps collections on the latest selected chapter when workspace loads overlap", async () => {
    let resolveChapterA;
    let resolveChapterB;
    const chapterA = new Promise((resolve) => { resolveChapterA = resolve; });
    const chapterB = new Promise((resolve) => { resolveChapterB = resolve; });
    api.loadKnowledgeWorkspace.mockImplementation((_client, { chapterId }) => (
      chapterId === "chapter-a" ? chapterA : chapterB
    ));
    const view = show({ canAdmin: true, canHealth: true, collectionChapterId: "chapter-a" });
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledWith({}, {
      staff: true,
      health: true,
      chapterId: "chapter-a",
    }));

    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel
      client={{}}
      canStaff
      canAdmin
      canHealth
      collectionChapterId="chapter-b"
      articles={[{ id: "article-1", title: "Deadlines", version: 2, isSample: false }]}
    /></LanguageProvider>);
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledWith({}, {
      staff: true,
      health: true,
      chapterId: "chapter-b",
    }));

    await act(async () => {
      resolveChapterB({
        ...snapshot,
        collections: [{ ...snapshot.collections[0], id: "collection-b", title: "Chapter B collection" }],
      });
      await chapterB;
    });
    expect((await screen.findAllByText("Chapter B collection")).length).toBeGreaterThan(0);

    await act(async () => {
      resolveChapterA({
        ...snapshot,
        collections: [{ ...snapshot.collections[0], id: "collection-a", title: "Chapter A collection" }],
      });
      await chapterA;
    });
    expect(screen.queryByText("Chapter A collection")).not.toBeInTheDocument();
    expect(screen.getAllByText("Chapter B collection").length).toBeGreaterThan(0);
  });

  it("clears the prior chapter snapshot when the current chapter load fails", async () => {
    let rejectChapterB;
    const chapterB = new Promise((_resolve, reject) => { rejectChapterB = reject; });
    api.loadKnowledgeWorkspace.mockImplementation((_client, { chapterId }) => (
      chapterId === "chapter-a" ? Promise.resolve(snapshot) : chapterB
    ));
    const view = show({ canAdmin: true, canHealth: true, collectionChapterId: "chapter-a" });
    expect(await screen.findAllByText("Contract basics")).not.toHaveLength(0);

    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel
      client={{}}
      canStaff
      canAdmin
      canHealth
      collectionChapterId="chapter-b"
      articles={[{ id: "article-1", title: "Deadlines", version: 2, isSample: false }]}
    /></LanguageProvider>);
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledWith({}, {
      staff: true,
      health: true,
      chapterId: "chapter-b",
    }));
    expect(screen.getByRole("button", { name: "Archive collection" })).toHaveAttribute("aria-disabled", "true");

    await act(async () => {
      rejectChapterB(new Error("Chapter B unavailable"));
      await chapterB.catch(() => {});
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Chapter B unavailable");
    expect(screen.queryByText("Contract basics")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive collection" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "New collection" })).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Review campaign", "Knowledge article", "Load history", ["Draft", "Published", "Retired", "Status unavailable"]],
    ["es", "Campaña para revisar", "Artículo", "Cargar historial", ["Borrador", "Publicado", "Retirado", "Estado no disponible"]],
  ])("labels the article picker and revision history in %s", async (lang, chapter, article, load, labels) => {
    const states = ["draft", "published", "retired", "legacy"];
    api.listKnowledgeReviewArticles.mockResolvedValue(states.map((status, index) => ({
      id: `article-${index}`, title: `Article fixture ${index}`, version: index + 1, status,
    })));
    api.listKnowledgeRevisions.mockResolvedValue(states.map((status, index) => ({
      id: index + 1, title: `Revision fixture ${index}`, version: index + 1, status, changedAt: "2026-08-01T12:00:00Z",
    })));
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canStaff /></LanguageProvider>);
    fireEvent.change(await screen.findByLabelText(chapter), { target: { value: "chapter-b" } });
    const picker = screen.getByRole("combobox", { name: article });
    await within(picker).findByRole("option", { name: /Article fixture 0/ });
    fireEvent.change(picker, { target: { value: "article-0" } });
    fireEvent.click(await ready(() => screen.getByRole("button", { name: load })));
    await screen.findByText("v1 · Revision fixture 0");
    for (const [index, label] of labels.entries()) {
      const option = within(picker).queryByRole("option", { name: `Article fixture ${index} · v${index + 1} · ${label}` });
      if (states[index] === "retired") expect(option).not.toBeInTheDocument();
      else expect(option).toHaveValue(`article-${index}`);
      const revision = screen.getByText(`v${index + 1} · Revision fixture ${index}`).closest("li");
      expect(within(revision).getByText(new RegExp(`^${label} ·`))).toBeVisible();
    }
  });

  it("keeps archived articles out of the regular picker and restores them as drafts", async () => {
    api.listKnowledgeReviewArticles.mockResolvedValueOnce([
      { id: "active", title: "Active clause", version: 1, status: "published" },
      { id: "archived", title: "Archived clause", version: 3, status: "retired" },
    ]).mockResolvedValueOnce([
      { id: "active", title: "Active clause", version: 1, status: "published" },
      { id: "archived", title: "Archived clause", version: 4, status: "draft" },
    ]);
    api.listKnowledgeRevisions.mockResolvedValue([
      { id: 8, version: 3, title: "Archived clause", status: "retired", changedAt: "2026-08-01T12:00:00Z" },
      { id: 7, version: 2, title: "Older clause", status: "published", changedAt: "2026-07-01T12:00:00Z" },
    ]);
    api.restoreKnowledgeRevision.mockResolvedValue({ id: "archived", version: 4, status: "draft" });
    show({ canAdmin: true });
    fireEvent.change(await screen.findByLabelText("Review campaign"), { target: { value: "chapter-b" } });
    await screen.findByRole("option", { name: /Active clause/ });
    expect(screen.queryByRole("option", { name: /Archived clause/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archived articles" }));
    await screen.findByRole("option", { name: /Archived clause/ });
    expect(screen.queryByRole("option", { name: /Active clause/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Knowledge article"), { target: { value: "archived" } });
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Load history" })));
    expect(await screen.findByText("v3 · Archived clause")).toBeInTheDocument();
    expect(screen.queryByText("v2 · Older clause")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore and verify" })).not.toBeInTheDocument();
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Restore as draft" })));
    await waitFor(() => expect(api.restoreKnowledgeRevision).toHaveBeenCalledWith({}, "archived", 8, false, "chapter-b"));
    await waitFor(() => expect(screen.queryByRole("option", { name: /Archived clause/ })).not.toBeInTheDocument());
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Archived articles" })));
    expect(await screen.findByRole("option", { name: "Archived clause · v4 · Draft" })).toBeInTheDocument();
  });

  // #11120 (#12222): an archive made in the Library editor
  // reaches the separately fetched review list without reselecting the chapter.
  // #12249: a Library archive refreshes Collections too, even
  // with no review chapter selected; the placement stays on the server.
  it("refreshes Collections after a Library write with no review chapter selected", async () => {
    const placed = { id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Placed clause", status: "published" };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, collections: [{ ...snapshot.collections[0], items: [placed] }] });
    api.listKnowledgeCollections.mockResolvedValue([{ ...snapshot.collections[0], items: [{ ...placed, status: "retired" }] }]);
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-b",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const view = render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={0} /></LanguageProvider>);
    const collection = (await screen.findByText("Placed clause")).closest(".knowledge-workspace__collection");
    expect(screen.getByLabelText("Review campaign")).toHaveValue("");
    const loads = api.loadKnowledgeWorkspace.mock.calls.length;
    const ledgerReads = api.listKnowledgeConversions.mock.calls.length;

    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={1} /></LanguageProvider>);
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledWith({}, { staff: true, chapterId: "chapter-b" }));
    await waitFor(() => expect(within(collection).queryByText("Placed clause")).not.toBeInTheDocument());
    expect(api.setKnowledgeCollectionItem).not.toHaveBeenCalled();
    // Collections only: neither the whole workspace nor the conversion ledger is read again.
    expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(loads);
    expect(api.listKnowledgeConversions).toHaveBeenCalledTimes(ledgerReads);
  });

  // #12249: a failed Collections refresh after a Library
  // write keeps the workspace and its open forms, and says so in Collections.
  // #12249 third read (ruled a follow-up): Collections reads are ordered by
  // when they started, so an older full workspace read never puts an archived
  // placement back after the Library archive's own Collections refresh.
  describe("Collections reads overlapping a Library archive", () => {
    const placed = { id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Placed clause", status: "published" };
    const published = { ...snapshot, collections: [{ ...snapshot.collections[0], items: [placed] }] };
    const archived = [{ ...snapshot.collections[0], items: [{ ...placed, status: "retired" }] }];
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-b",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
    const panel = (writes) => <LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={writes} /></LanguageProvider>;

    it("merges a newer Collections result that lands before the first workspace snapshot", async () => {
      const initial = deferred();
      api.loadKnowledgeWorkspace.mockImplementationOnce(() => initial.promise);
      api.listKnowledgeCollections.mockResolvedValue(archived);
      const view = render(panel(0));
      view.rerender(panel(1));
      await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(1));
      await act(async () => { await Promise.resolve(); });
      await act(async () => initial.resolve(published));
      expect(await screen.findByText("Contract basics")).toBeInTheDocument();
      expect(screen.queryByText("Placed clause")).not.toBeInTheDocument();
    });

    it("keeps a Collections result that lands after the first workspace snapshot", async () => {
      const initial = deferred();
      const collections = deferred();
      api.loadKnowledgeWorkspace.mockImplementationOnce(() => initial.promise);
      api.listKnowledgeCollections.mockImplementationOnce(() => collections.promise);
      const view = render(panel(0));
      view.rerender(panel(1));
      await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(1));
      await act(async () => initial.resolve(published));
      expect(await screen.findByText("Placed clause")).toBeInTheDocument();
      await act(async () => collections.resolve(archived));
      await waitFor(() => expect(screen.queryByText("Placed clause")).not.toBeInTheDocument());
    });

    it("does not let an older full workspace read, held in its ledger step, undo the archive", async () => {
      api.loadKnowledgeWorkspace.mockResolvedValue(published);
      api.listKnowledgeCollections.mockResolvedValue(archived);
      api.saveKnowledgeCollection.mockResolvedValue([{ id: "new" }]);
      const view = render(panel(0));
      expect(await screen.findByText("Placed clause")).toBeInTheDocument();
      // A collection save reloads the whole workspace; hold that read in its
      // conversion ledger step after it has read the published placement.
      const ledger = deferred();
      api.listKnowledgeConversions.mockImplementationOnce(() => ledger.promise);
      const loads = api.loadKnowledgeWorkspace.mock.calls.length;
      fireEvent.change(screen.getByLabelText("Collection title"), { target: { value: "Overtime set" } });
      fireEvent.click(screen.getByRole("button", { name: "Create collection" }));
      await waitFor(() => expect(api.loadKnowledgeWorkspace.mock.calls.length).toBeGreaterThan(loads));
      await waitFor(() => expect(api.listKnowledgeConversions).toHaveBeenCalledTimes(2));

      view.rerender(panel(1));
      await waitFor(() => expect(screen.queryByText("Placed clause")).not.toBeInTheDocument());
      await act(async () => ledger.resolve(conversionPage([])));
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByText("Contract basics")).toBeInTheDocument();
      expect(screen.queryByText("Placed clause")).not.toBeInTheDocument();
    });
  });

  it("keeps an unsaved collection title when the Collections refresh fails, and retries in place", async () => {
    const placed = { id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Placed clause", status: "published" };
    const shown = { ...snapshot, collections: [{ ...snapshot.collections[0], items: [placed] }] };
    // The reviewer's case: the read after the Library write fails, whichever read it is.
    api.loadKnowledgeWorkspace.mockResolvedValueOnce(shown).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(shown);
    api.listKnowledgeCollections.mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([{ ...snapshot.collections[0], items: [{ ...placed, status: "retired" }] }]);
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-b",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const view = render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={0} /></LanguageProvider>);
    const collection = (await screen.findByText("Placed clause")).closest(".knowledge-workspace__collection");
    const title = screen.getByLabelText("Collection title");
    fireEvent.change(title, { target: { value: "Unsaved overtime set" } });

    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={1} /></LanguageProvider>);
    const alert = await screen.findByText(/Collections could not be refreshed/);
    expect(alert).toHaveAttribute("role", "alert");
    expect(screen.getByLabelText("Collection title")).toBe(title);
    expect(title).toHaveValue("Unsaved overtime set");
    expect(within(collection).getByText("Placed clause")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBe(within(alert).getByRole("button", { name: "Try again" }));

    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(within(collection).queryByText("Placed clause")).not.toBeInTheDocument());
    expect(screen.queryByText(/Collections could not be refreshed/)).not.toBeInTheDocument();
    expect(title).toHaveValue("Unsaved overtime set");
  });

  // Tooling ledger 1030 (#12271, same on Main): the Collections
  // failure and its retry stay while a retry runs, over the stale list, and
  // leave only once the newest read succeeds; a failed retry keeps them.
  it.each(["en", "es"])("keeps the Collections failure and its retry while a retry runs, until it succeeds (%s)", async (lang) => {
    const placed = { id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Placed clause", status: "published" };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, collections: [{ ...snapshot.collections[0], items: [placed] }] });
    let finish;
    api.listKnowledgeCollections.mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(() => new Promise((done) => { finish = done; }));
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-b",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const view = render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel {...props} libraryWrites={0} /></LanguageProvider>);
    const collection = (await screen.findByText("Placed clause")).closest(".knowledge-workspace__collection");
    view.rerender(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel {...props} libraryWrites={1} /></LanguageProvider>);
    const failed = translate(lang, "knowledge.collectionsReloadFailed");
    const retry = translate(lang, "knowledge.retry");
    const alertNow = async () => (await screen.findByText((_, node) => node?.getAttribute?.("role") === "alert" && node.textContent.startsWith(failed)));

    // A retry that fails again keeps the failure and its retry.
    fireEvent.click(within(await alertNow()).getByRole("button", { name: retry }));
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(2));
    expect(within(await alertNow()).getByRole("button", { name: retry })).toBeInTheDocument();

    // While the next retry is still reading, the failure, its retry and the
    // stale list all stay.
    fireEvent.click(within(await alertNow()).getByRole("button", { name: retry }));
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(3));
    await act(async () => {});
    expect(within(await alertNow()).getByRole("button", { name: retry })).toBeInTheDocument();
    expect(within(collection).getByText("Placed clause")).toBeInTheDocument();

    // Once it succeeds, the failure leaves and the list is the new one.
    await act(async () => { finish([{ ...snapshot.collections[0], items: [{ ...placed, status: "retired" }] }]); });
    await waitFor(() => expect(within(collection).queryByText("Placed clause")).not.toBeInTheDocument());
    expect(screen.queryByText((_, node) => node?.getAttribute?.("role") === "alert" && node.textContent.startsWith(failed))).toBeNull();
  });

  // Tooling ledger 1033 (#12281): a Collections failure belongs
  // to the chapter whose read produced it. After the review chapter switches,
  // the first chapter's alert and Try again do not show while the new
  // chapter's read is pending, whether or not Try again was pressed, and a
  // late answer from the first chapter changes nothing.
  it.each([["pressed", true], ["not pressed", false]])("shows a campaign's Collections failure only in that chapter, Try again %s", async (_label, pressed) => {
    const placed = { id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Placed clause", status: "published" };
    const shownA = { ...snapshot, collections: [{ ...snapshot.collections[0], items: [placed] }] };
    const shownB = { ...snapshot, collections: [{ ...snapshot.collections[0], id: "collection-b", title: "Chapter B set", items: [] }] };
    let finishB;
    let finishRetry;
    api.loadKnowledgeWorkspace.mockResolvedValueOnce(shownA).mockImplementationOnce(() => new Promise((done) => { finishB = done; }));
    api.listKnowledgeCollections.mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(() => new Promise((done) => { finishRetry = done; }));
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-a",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const view = render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={0} /></LanguageProvider>);
    await screen.findByText("Placed clause");
    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={1} /></LanguageProvider>);
    const alert = await screen.findByText(/Collections could not be refreshed/);
    if (pressed) {
      fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(2));
    }

    // Chapter B is chosen; its first read is still pending.
    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} collectionChapterId="chapter-b" libraryWrites={1} /></LanguageProvider>);
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Collections could not be refreshed/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

    // Chapter A's late retry, failed or not, changes nothing in Chapter B.
    if (pressed) await act(async () => { finishRetry([{ ...snapshot.collections[0], items: [{ ...placed, status: "retired" }] }]); });
    expect(screen.queryByText(/Collections could not be refreshed/)).toBeNull();
    await act(async () => { finishB(shownB); });
    expect(await screen.findByText("Chapter B set")).toBeInTheDocument();
    expect(screen.queryByText(/Collections could not be refreshed/)).toBeNull();
  });

  // #12291: a chapter's failure stays with it.
  // Back on Chapter A, with A's new full read pending over its stale list,
  // A's alert and Try again show again until a read of A succeeds.
  it.each([["pressed", true], ["not pressed", false]])("shows Chapter A's Collections failure again on returning to A, Try again %s", async (_label, pressed) => {
    const placed = { id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Placed clause", status: "published" };
    const shownA = { ...snapshot, collections: [{ ...snapshot.collections[0], items: [placed] }] };
    const shownB = { ...snapshot, collections: [{ ...snapshot.collections[0], id: "collection-b", title: "Chapter B set", items: [] }] };
    let finishB;
    let finishA;
    api.loadKnowledgeWorkspace.mockResolvedValueOnce(shownA)
      .mockImplementationOnce(() => new Promise((done) => { finishB = done; }))
      .mockImplementationOnce(() => new Promise((done) => { finishA = done; }));
    api.listKnowledgeCollections.mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(() => new Promise(() => {}));
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true,
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const show = (chapter, writes) => <LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} collectionChapterId={chapter} libraryWrites={writes} /></LanguageProvider>;
    const view = render(show("chapter-a", 0));
    await screen.findByText("Placed clause");
    view.rerender(show("chapter-a", 1));
    const alert = await screen.findByText(/Collections could not be refreshed/);
    if (pressed) {
      fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(2));
    }
    view.rerender(show("chapter-b", 1));
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Collections could not be refreshed/)).toBeNull();
    view.rerender(show("chapter-a", 1));
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(3));
    expect(screen.getByText("Placed clause")).toBeInTheDocument();
    expect(within(await screen.findByText(/Collections could not be refreshed/)).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    // B's late first read changes nothing on A; A's own read clears it.
    await act(async () => { finishB(shownB); });
    expect(screen.getByText(/Collections could not be refreshed/)).toBeInTheDocument();
    await act(async () => { finishA(shownA); });
    await waitFor(() => expect(screen.queryByText(/Collections could not be refreshed/)).toBeNull());
  });

  // #12291: after A, B, A, a fresh Try again
  // starts its own read instead of joining the retry an older read started.
  it.each([["succeeds", true], ["fails", false]])("starts a fresh Collections read from Try again after leaving and returning to the chapter; the old retry late %s", async (_label, oldSucceeds) => {
    const placed = { id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Placed clause", status: "published" };
    const shownA = { ...snapshot, collections: [{ ...snapshot.collections[0], items: [placed] }] };
    const shownB = { ...snapshot, collections: [{ ...snapshot.collections[0], id: "collection-b", title: "Chapter B set", items: [] }] };
    let finishOldRetry;
    let failOldRetry;
    let finishA;
    api.loadKnowledgeWorkspace.mockResolvedValueOnce(shownA).mockResolvedValueOnce(shownB)
      .mockImplementationOnce(() => new Promise((done) => { finishA = done; }));
    api.listKnowledgeCollections.mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(() => new Promise((done, fail) => { finishOldRetry = done; failOldRetry = fail; }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([{ ...snapshot.collections[0], items: [{ ...placed, status: "retired" }] }]);
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true,
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const show = (chapter, writes) => <LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} collectionChapterId={chapter} libraryWrites={writes} /></LanguageProvider>;
    const view = render(show("chapter-a", 0));
    await screen.findByText("Placed clause");
    view.rerender(show("chapter-a", 1));
    fireEvent.click(within(await screen.findByText(/Collections could not be refreshed/)).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(2));
    view.rerender(show("chapter-b", 1));
    expect(await screen.findByText("Chapter B set")).toBeInTheDocument();
    view.rerender(show("chapter-a", 1));
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(3));
    // A fresh failure on A while A's returning read is pending.
    view.rerender(show("chapter-a", 2));
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(3));
    await act(async () => { finishA(shownA); });
    const alert = await screen.findByText(/Collections could not be refreshed/);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(screen.queryByText(/Collections could not be refreshed/)).toBeNull());
    // The old retry's late answer, success or failure, changes nothing.
    await act(async () => {
      if (oldSucceeds) finishOldRetry([{ ...snapshot.collections[0], items: [placed] }]);
      else failOldRetry(new Error("offline"));
    });
    expect(screen.queryByText("Placed clause")).toBeNull();
    expect(screen.queryByText(/Collections could not be refreshed/)).toBeNull();
  });

  // A walk A, B, A, B with reads pending, failed and late: each chapter's
  // failure shows only on its own chapter, stays across visits, and leaves
  // only when a read of that chapter succeeds.
  it("keeps each chapter's Collections failure on its own chapter across A, B, A, B", async () => {
    const shown = (id, title) => ({ ...snapshot, collections: [{ ...snapshot.collections[0], id, title, items: [] }] });
    const holds = [];
    const hold = () => new Promise((done) => { holds.push(done); });
    api.loadKnowledgeWorkspace.mockResolvedValueOnce(shown("collection-a", "Chapter A set"))
      .mockResolvedValueOnce(shown("collection-b", "Chapter B set"))
      .mockImplementationOnce(hold)
      .mockImplementationOnce(hold);
    api.listKnowledgeCollections.mockRejectedValueOnce(new Error("Chapter A unreachable"))
      .mockRejectedValueOnce(new Error("Chapter B unreachable"));
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true,
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const show = (chapter, writes) => <LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} collectionChapterId={chapter} libraryWrites={writes} /></LanguageProvider>;
    const alerts = () => screen.queryAllByText(/Collections could not be refreshed/).length;
    const view = render(show("chapter-a", 0));
    await screen.findByText("Chapter A set");
    view.rerender(show("chapter-a", 1));
    await screen.findByText(/Collections could not be refreshed/);
    view.rerender(show("chapter-b", 1));
    expect(await screen.findByText("Chapter B set")).toBeInTheDocument();
    expect(alerts()).toBe(0);
    view.rerender(show("chapter-b", 2));
    await waitFor(() => expect(alerts()).toBe(1));
    expect(screen.getByText(/Chapter B unreachable/)).toBeInTheDocument();
    // Back to A with its read pending: A's failure, not B's.
    view.rerender(show("chapter-a", 2));
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(3));
    expect(alerts()).toBe(1);
    expect(screen.getByText(/Chapter A unreachable/)).toBeInTheDocument();
    // Back to B with its read pending: B's failure shows; A's pending read
    // settles late and changes nothing on B.
    view.rerender(show("chapter-b", 2));
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(4));
    expect(alerts()).toBe(1);
    expect(screen.getByText(/Chapter B unreachable/)).toBeInTheDocument();
    await act(async () => { holds[0](shown("collection-a", "Chapter A set")); });
    expect(alerts()).toBe(1);
    expect(screen.getByText(/Chapter B unreachable/)).toBeInTheDocument();
    // B's own read succeeds: B's failure leaves.
    await act(async () => { holds[1](shown("collection-b", "Chapter B set")); });
    await waitFor(() => expect(alerts()).toBe(0));
  });

  // #12291: joining retries left a dead press, so every
  // Try again press starts its own read, as on Main (repeated presses making
  // repeated reads stays as Main has it).
  it("starts a Collections read for every Try again press", async () => {
    const placed = { id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Placed clause", status: "published" };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, collections: [{ ...snapshot.collections[0], items: [placed] }] });
    api.listKnowledgeCollections.mockRejectedValueOnce(new Error("offline"))
      .mockImplementation(() => new Promise(() => {}));
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-a",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const view = render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={0} /></LanguageProvider>);
    await screen.findByText("Placed clause");
    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={1} /></LanguageProvider>);
    const alert = await screen.findByText(/Collections could not be refreshed/);
    for (let press = 0; press < 3; press += 1) fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(4));
    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={2} /></LanguageProvider>);
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(5));
  });

  // With a first retry held open, a later Library write
  // refresh fails in the same chapter (with and without a successful write
  // refresh between); Try again still starts a read and its success clears
  // the alert.
  it.each([["directly", false], ["after a successful write refresh", true]])("starts a read from Try again after a later write refresh fails %s", async (_label, between) => {
    const placed = { id: "placement-1", itemId: "article-1", kind: "kb_article", title: "Placed clause", status: "published" };
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, collections: [{ ...snapshot.collections[0], items: [placed] }] });
    const retired = [{ ...snapshot.collections[0], items: [{ ...placed, status: "retired" }] }];
    api.listKnowledgeCollections.mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(() => new Promise(() => {}));
    if (between) api.listKnowledgeCollections.mockResolvedValueOnce([{ ...snapshot.collections[0], items: [placed] }]);
    api.listKnowledgeCollections.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(retired);
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-a",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const show = (writes) => <LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={writes} /></LanguageProvider>;
    const view = render(show(0));
    const collection = (await screen.findByText("Placed clause")).closest(".knowledge-workspace__collection");
    view.rerender(show(1));
    fireEvent.click(within(await screen.findByText(/Collections could not be refreshed/)).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(2));
    let writes = 1;
    if (between) {
      view.rerender(show(++writes));
      await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(3));
    }
    view.rerender(show(writes + 1));
    const reads = between ? 4 : 3;
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(reads));
    fireEvent.click(within(await screen.findByText(/Collections could not be refreshed/)).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(reads + 1));
    await waitFor(() => expect(within(collection).queryByText("Placed clause")).not.toBeInTheDocument());
    expect(screen.queryByText(/Collections could not be refreshed/)).toBeNull();
  });

  // A chapter whose id names an inherited property
  // shows no alert after a successful read.
  it("shows no Collections alert for a campaign whose id is a built-in property name", async () => {
    api.loadKnowledgeWorkspace.mockResolvedValue(snapshot);
    api.listKnowledgeCollections.mockResolvedValue(snapshot.collections);
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "constructor",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const view = render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={0} /></LanguageProvider>);
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalled());
    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={1} /></LanguageProvider>);
    await waitFor(() => expect(api.listKnowledgeCollections).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.queryByText(/Collections could not be refreshed/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // #12249: a restore that finishes after a Library write reset
  // the picker does not read the old article's history back in.
  it("skips the history read of a restore that finished after the picker reset", async () => {
    let resolveRestore;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    api.listKnowledgeReviewArticles.mockResolvedValue([
      { id: "active", title: "Active clause", version: 2, status: "published" },
    ]);
    api.listKnowledgeRevisions.mockResolvedValue([
      { id: 5, version: 1, title: "Older clause", status: "published", changedAt: "2026-08-01T12:00:00Z" },
    ]);
    api.restoreKnowledgeRevision.mockImplementation(() => new Promise((resolve) => { resolveRestore = resolve; }));
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-b",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const view = render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={0} /></LanguageProvider>);
    fireEvent.change(await screen.findByLabelText("Review campaign"), { target: { value: "chapter-b" } });
    await screen.findByRole("option", { name: /Active clause/ });
    fireEvent.change(screen.getByLabelText("Knowledge article"), { target: { value: "active" } });
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Load history" })));
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Restore as draft" })));
    await waitFor(() => expect(api.restoreKnowledgeRevision).toHaveBeenCalledTimes(1));

    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={1} /></LanguageProvider>);
    await waitFor(() => expect(api.listKnowledgeReviewArticles).toHaveBeenCalledTimes(2));
    await act(async () => resolveRestore({ id: "active", version: 3, status: "draft" }));
    await waitFor(() => expect(screen.getByLabelText("Knowledge article")).toHaveValue(""));
    expect(api.listKnowledgeRevisions).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Restore as draft" })).not.toBeInTheDocument();
    expect(screen.queryByText("v1 · Older clause")).not.toBeInTheDocument();
  });

  it("drops a history response that arrives after the review list reset", async () => {
    let resolveHistory;
    api.listKnowledgeReviewArticles.mockResolvedValue([
      { id: "active", title: "Active clause", version: 1, status: "published" },
    ]);
    api.listKnowledgeRevisions.mockImplementation(() => new Promise((resolve) => { resolveHistory = resolve; }));
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-b",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const view = render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={0} /></LanguageProvider>);
    fireEvent.change(await screen.findByLabelText("Review campaign"), { target: { value: "chapter-b" } });
    await screen.findByRole("option", { name: /Active clause/ });
    fireEvent.change(screen.getByLabelText("Knowledge article"), { target: { value: "active" } });
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Load history" })));
    await waitFor(() => expect(api.listKnowledgeRevisions).toHaveBeenCalledTimes(1));

    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={1} /></LanguageProvider>);
    await waitFor(() => expect(api.listKnowledgeReviewArticles).toHaveBeenCalledTimes(2));
    await act(async () => resolveHistory([
      { id: 5, version: 1, title: "Active clause", status: "published", changedAt: "2026-08-01T12:00:00Z" },
    ]));
    expect(screen.getByLabelText("Knowledge article")).toHaveValue("");
    expect(screen.queryByText("v1 · Active clause")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore as draft" })).not.toBeInTheDocument();
  });

  it("reloads the review list and drops a stale selection after a Library archive", async () => {
    api.listKnowledgeReviewArticles.mockResolvedValueOnce([
      { id: "active", title: "Active clause", version: 1, status: "published" },
    ]).mockResolvedValueOnce([
      { id: "active", title: "Active clause", version: 2, status: "retired" },
    ]);
    api.listKnowledgeRevisions.mockResolvedValue([
      { id: 5, version: 1, title: "Active clause", status: "published", changedAt: "2026-08-01T12:00:00Z" },
    ]);
    const props = {
      client: {}, organizationId: "org-1", canStaff: true, canAdmin: true, collectionChapterId: "chapter-b",
      articles: [{ id: "article-1", title: "Deadlines", version: 2, isSample: false }],
    };
    const view = render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={0} /></LanguageProvider>);
    fireEvent.change(await screen.findByLabelText("Review campaign"), { target: { value: "chapter-b" } });
    await screen.findByRole("option", { name: /Active clause/ });
    fireEvent.change(screen.getByLabelText("Knowledge article"), { target: { value: "active" } });
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Load history" })));
    expect(await screen.findByText("v1 · Active clause")).toBeInTheDocument();

    view.rerender(<LanguageProvider lang="en"><KnowledgeWorkspacePanel {...props} libraryWrites={1} /></LanguageProvider>);
    await waitFor(() => expect(api.listKnowledgeReviewArticles).toHaveBeenCalledTimes(2));
    expect(api.listKnowledgeReviewArticles).toHaveBeenLastCalledWith({}, "chapter-b");
    await waitFor(() => expect(screen.queryByRole("option", { name: /Active clause/ })).not.toBeInTheDocument());
    expect(screen.getByLabelText("Knowledge article")).toHaveValue("");
    expect(screen.queryByText("v1 · Active clause")).not.toBeInTheDocument();
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Archived articles" })));
    expect(await screen.findByRole("option", { name: /Active clause · v2/ })).toBeInTheDocument();
  });

  it("makes imported removals an explicit keep-or-retire decision", async () => {
    api.listKnowledgeRevisions.mockResolvedValue([{
      id: 10, version: 0, title: "Removed clause", status: "retired",
      importCandidate: true, changedAt: "2026-09-03T12:00:00Z",
    }]);
    api.restoreKnowledgeRevision.mockResolvedValue({ version: 3 });
    show({ canAdmin: true, canHealth: true });
    await screen.findByRole("heading", { name: "Version restoration" });
    fireEvent.change(screen.getByLabelText("Review campaign"), { target: { value: "chapter-b" } });
    await waitFor(() => expect(api.listKnowledgeReviewArticles).toHaveBeenCalledWith({}, "chapter-b"));
    await waitFor(() => expect(screen.getByLabelText("Knowledge article").querySelector('option[value="article-1"]')).not.toBeNull());
    fireEvent.change(screen.getByLabelText("Knowledge article"), { target: { value: "article-1" } });
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Load history" })));
    expect(await screen.findByText(/Imported removal · review required/)).toBeInTheDocument();

    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Keep published" })));
    await waitFor(() => expect(api.restoreKnowledgeRevision).toHaveBeenCalledWith({}, "article-1", 10, false, "chapter-b"));
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Retire article" })));
    await waitFor(() => expect(api.restoreKnowledgeRevision).toHaveBeenCalledWith({}, "article-1", 10, true, "chapter-b"));
  });

  it("covers Drive connection, connected operations, and failure recovery states", async () => {
    api.beginGoogleDriveConnection.mockResolvedValue();
    const disconnected = show({ canAdmin: true, canHealth: true });
    await screen.findByRole("button", { name: "Connect Google Drive" });
    fireEvent.click(screen.getByRole("button", { name: "Connect Google Drive" }));
    await waitFor(() => expect(api.beginGoogleDriveConnection).toHaveBeenCalledWith({}));
    disconnected.unmount();

    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, drive: { status: "connected", connected: true, accountEmail: "docs@example.test" } });
    api.listConnectedDriveFiles.mockResolvedValue([{ id: "drive-1", name: "Guide.pdf", mimeType: "application/pdf", size: 20 }]);
    api.uploadConnectedDriveFile.mockResolvedValue({ file: { id: "drive-2" } });
    api.downloadConnectedDriveFile.mockResolvedValue();
    api.disconnectGoogleDrive.mockResolvedValue({ status: "revoked" });
    const connected = show({ canAdmin: true, canDriveOperate: true, canHealth: true });
    fireEvent.click(await screen.findByRole("button", { name: "Refresh files" }));
    expect(await screen.findByText("docs@example.test")).toBeInTheDocument();
    expect(await screen.findByText("Guide.pdf")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download: Guide.pdf" }));
    await waitFor(() => expect(api.downloadConnectedDriveFile).toHaveBeenCalled());
    const driveCard = screen.getByRole("heading", { name: "Google Drive" }).closest("article");
    const driveForm = driveCard.querySelector("form");
    fireEvent.change(driveForm.querySelector('[name="file"]'), { target: { files: [new File(["x"], "x.txt")] } });
    await ready(() => submitButton(driveForm));
    fireEvent.submit(driveForm);
    await waitFor(() => expect(api.uploadConnectedDriveFile).toHaveBeenCalled());
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Disconnect" })));
    await waitFor(() => expect(api.disconnectGoogleDrive).toHaveBeenCalledWith({}));
    connected.unmount();

    api.loadKnowledgeWorkspace.mockRejectedValueOnce(new Error("Load failed"));
    show({ canAdmin: true });
    expect(await screen.findByRole("alert")).toHaveTextContent("Load failed");
    api.loadKnowledgeWorkspace.mockResolvedValue(snapshot);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Knowledge workspace" })).toBeInTheDocument();
  });

  // BUG-UG-CHAPTER-HAT-STEWARD-COORDINATOR-ADVISOR-OFFERED-GOOGLE-DRIVE-LIST-20260921.
  // authorize_google_drive_operation gates list/upload/download on an
  // organization_role_grants hat, so a chapter-only steward -- staff in every
  // other library card -- could only ever get 42501 from these three controls.
  it("withholds connected-Drive list, upload, and download from a campaign-only staff hat", async () => {
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, drive: { status: "connected", connected: true, accountEmail: "docs@example.test" } });
    api.listConnectedDriveFiles.mockResolvedValue([{ id: "drive-1", name: "Guide.pdf", mimeType: "application/pdf", size: 20 }]);

    const chapterOnly = show({ canAdmin: false, canDriveOperate: false });
    const chapterCard = (await screen.findByRole("heading", { name: "Google Drive" })).closest("article");
    expect(within(chapterCard).getByText(/A campaign-only role cannot browse, upload, or download them\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh files" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Upload to Drive" })).not.toBeInTheDocument();
    expect(chapterCard.querySelector("form")).toBeNull();
    expect(within(chapterCard).queryByRole("button", { name: /^Download(?:: |$)/ })).not.toBeInTheDocument();
    expect(api.listConnectedDriveFiles).not.toHaveBeenCalled();
    chapterOnly.unmount();

    show({ canAdmin: false, canDriveOperate: true });
    fireEvent.click(await screen.findByRole("button", { name: "Refresh files" }));
    expect(await screen.findByText("Guide.pdf")).toBeInTheDocument();
    const grantCard = screen.getByRole("heading", { name: "Google Drive" }).closest("article");
    expect(within(grantCard).getByRole("button", { name: "Upload to Drive" })).toBeInTheDocument();
    expect(within(grantCard).getByRole("button", { name: /^Download(?:: |$)/ })).toBeInTheDocument();
    expect(within(grantCard).queryByText(/A campaign-only role cannot browse/)).not.toBeInTheDocument();
    // Connect and Disconnect stay Admin/VP work either way.
    expect(screen.queryByRole("button", { name: "Disconnect" })).not.toBeInTheDocument();
  });

  // REQ-UG-DRIVE-PER-CASE-FOLDERS-20261001.
  it("files Drive list, upload and download into a chosen case or meeting folder", async () => {
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, drive: { status: "connected", connected: true, accountEmail: "docs@example.test" } });
    api.listGoogleDriveFilingTargets.mockResolvedValue({
      enabled: true,
      cases: [{ id: "case-1", reference: "GR-7", folderName: "Issue GR-7 · case-1ab" }],
      meetings: [{ id: "evt-1", title: "Rally", folderName: "Meeting 2026-10-05 · Rally · abc123" }],
    });
    api.listConnectedDriveFiles.mockResolvedValue([{ id: "drive-9", name: "Statement.pdf", mimeType: "application/pdf", size: 20 }]);
    api.uploadConnectedDriveFile.mockResolvedValue({ file: { id: "drive-10" } });
    api.downloadConnectedDriveFile.mockResolvedValue();
    show({ canAdmin: false, canDriveOperate: true });
    const folder = await screen.findByRole("combobox", { name: /Folder/ });
    expect(within(folder).getByRole("option", { name: "Shared resources folder" })).toBeInTheDocument();
    fireEvent.change(folder, { target: { value: "case:case-1" } });
    await waitFor(() => expect(api.listConnectedDriveFiles).toHaveBeenLastCalledWith({}, { kind: "case", id: "case-1" }));
    const statementRow = (await screen.findByText("Statement.pdf")).closest("li");
    fireEvent.click(within(statementRow).getByRole("button", { name: /^Download(?:: |$)/ }));
    await waitFor(() => expect(api.downloadConnectedDriveFile).toHaveBeenCalledWith({}, expect.objectContaining({ id: "drive-9" }), { kind: "case", id: "case-1" }));
    const driveForm = screen.getByRole("heading", { name: "Google Drive" }).closest("article").querySelector("form");
    fireEvent.change(driveForm.querySelector('[name="file"]'), { target: { files: [new File(["x"], "x.txt")] } });
    await ready(() => submitButton(driveForm));
    fireEvent.submit(driveForm);
    await waitFor(() => expect(api.uploadConnectedDriveFile).toHaveBeenCalledWith({}, expect.any(File), { kind: "case", id: "case-1" }));
    await ready(() => folder);
    fireEvent.change(folder, { target: { value: "" } });
    await waitFor(() => expect(api.listConnectedDriveFiles).toHaveBeenLastCalledWith({}, null));
  });

  it("hides the folder choice while case and meeting folders are off", async () => {
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, drive: { status: "connected", connected: true, accountEmail: "docs@example.test" } });
    api.listGoogleDriveFilingTargets.mockResolvedValue({ enabled: false, cases: [], meetings: [] });
    show({ canAdmin: false, canDriveOperate: true });
    await screen.findByRole("button", { name: "Refresh files" });
    await waitFor(() => expect(api.listGoogleDriveFilingTargets).toHaveBeenCalled());
    expect(screen.queryByRole("combobox", { name: /Folder/ })).not.toBeInTheDocument();
  });

  it("announces both OAuth callback outcomes in the workspace", async () => {
    const connected = show({ canAdmin: true, driveOutcome: "connected" });
    expect(await screen.findByText("Google Drive connected.")).toHaveAttribute("aria-live", "polite");
    // Let each mount's workspace load finish so no read lands in a later test.
    await waitFor(() => expect(api.listKnowledgeConversions).toHaveBeenCalledTimes(1));
    connected.unmount();

    show({ canAdmin: true, driveOutcome: "failed" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Google Drive connection failed. Try connecting again.");
    await waitFor(() => expect(api.listKnowledgeConversions).toHaveBeenCalledTimes(2));
  });

  it("renders the no-client boundary without issuing RPCs", () => {
    render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel client={null} canStaff={false} canAdmin={false} /></LanguageProvider>);
    expect(screen.getByText(/unavailable in this local visual fixture/)).toBeInTheDocument();
    expect(api.loadKnowledgeWorkspace).not.toHaveBeenCalled();
  });

  it("approves a pending conversion and persists a denial with its reason", async () => {
    api.listKnowledgeConversions.mockResolvedValue(conversionPage([
      {
        id: "conv-1", organizationId: "org-1", sourceId: "source-1", fileId: "file-1",
        attempt: 1, outcome: "succeeded", errorCode: null, changeKind: "initial",
        convertedAt: "2026-09-16T12:00:00Z", reviewedAt: null, reviewedBy: null,
        reviewStatus: null, rejectionReason: null,
      },
      {
        id: "conv-2", organizationId: "org-1", sourceId: "source-1", fileId: "file-1",
        attempt: 2, outcome: "failed", errorCode: "knowledge-no-text", changeKind: "changed-source",
        convertedAt: "2026-09-16T13:00:00Z", reviewedAt: "2026-09-16T14:00:00Z", reviewedBy: "reviewer-1",
        reviewStatus: "rejected", rejectionReason: "No extractable text.",
      },
    ]));
    api.reviewKnowledgeConversion.mockResolvedValue({
      id: "conv-1", reviewedAt: "2026-09-16T15:00:00Z", reviewStatus: "approved",
    });
    show({ canAdmin: true, canHealth: true });

    expect(await screen.findByRole("heading", { name: "Conversion review" })).toBeInTheDocument();
    expect(api.listKnowledgeConversions).toHaveBeenCalledWith({}, "org-1");
    expect(screen.getByText("Awaiting review")).toBeInTheDocument();
    expect(screen.getByText("Rejected")).toBeInTheDocument();
    expect(screen.getByText("Reason: No extractable text.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Approve(?:: |$)/ }));
    await waitFor(() => expect(api.reviewKnowledgeConversion).toHaveBeenCalledWith({}, "org-1", "conv-1"));
    expect(await screen.findByText("Conversion approved.")).toBeInTheDocument();
    // The decided row leaves the needs-review list without a workspace reload,
    // so a reviewer who has paged deep keeps their position (review LOW-4).
    await waitFor(() => expect(screen.queryByText("Awaiting review")).not.toBeInTheDocument());
    expect(api.listKnowledgeConversions).toHaveBeenCalledTimes(1);
    expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(1);
  });

  it("persists a denial with its reason", async () => {
    api.listKnowledgeConversions.mockResolvedValue(conversionPage([
      {
        id: "conv-1", organizationId: "org-1", sourceId: "source-1", fileId: "file-1",
        attempt: 1, outcome: "succeeded", errorCode: null, changeKind: "initial",
        convertedAt: "2026-09-16T12:00:00Z", reviewedAt: null, reviewedBy: null,
        reviewStatus: null, rejectionReason: null,
      },
    ]));
    api.rejectKnowledgeConversion.mockResolvedValue({
      id: "conv-1", reviewStatus: "rejected", rejectionReason: "Extracted text does not match the signed agreement.",
    });
    show({ canAdmin: true, canHealth: true });

    expect(await screen.findByRole("heading", { name: "Conversion review" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    fireEvent.change(screen.getByLabelText("Reason for denial"), {
      target: { value: "Extracted text does not match the signed agreement." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save denial" }));
    await waitFor(() => expect(api.rejectKnowledgeConversion).toHaveBeenCalledWith(
      {}, "org-1", "conv-1", "Extracted text does not match the signed agreement.",
    ));
    expect(await screen.findByText("Conversion rejected.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Awaiting review")).not.toBeInTheDocument());
    expect(api.listKnowledgeConversions).toHaveBeenCalledTimes(1);
  });

  // UX-UG-KNOWLEDGE-CONVERSION-CARD-POLISH-20260917. The needs-review page
  // is exhausted first, then the settled section; the reviewer reaches both.
  it("walks the needs-review pages and then the settled section from the card", async () => {
    const row = (id, reviewed = null) => ({
      id, organizationId: "org-1", sourceId: "source-1", fileId: "file-1",
      attempt: 1, outcome: "succeeded", errorCode: null, changeKind: "initial",
      convertedAt: "2026-09-16T12:00:00+00:00",
      reviewedAt: reviewed, reviewedBy: reviewed && "reviewer-1",
      reviewStatus: reviewed ? "approved" : null, rejectionReason: null,
    });
    const cursor = { convertedAt: "2026-09-16T12:00:00+00:00", id: "conv-1" };
    api.listKnowledgeConversions
      .mockResolvedValueOnce(conversionPage([row("conv-1")], { hasMore: true, nextCursor: cursor }))
      .mockResolvedValueOnce(conversionPage([row("conv-2")]))
      .mockResolvedValueOnce(conversionPage([row("conv-3", "2026-09-16T14:00:00+00:00")], { section: "settled" }));
    show({ canAdmin: true, canHealth: true });

    expect(await screen.findByRole("heading", { name: "Conversion review" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Show more conversions" }));
    await waitFor(() => expect(api.listKnowledgeConversions).toHaveBeenNthCalledWith(
      2, {}, "org-1", { section: "needs_review", cursor },
    ));

    // The needs-review section ended without a full page, so the next request
    // opens the settled section rather than ending the list.
    fireEvent.click(await ready(() => screen.getByRole("button", { name: "Show more conversions" })));
    await waitFor(() => expect(api.listKnowledgeConversions).toHaveBeenNthCalledWith(
      3, {}, "org-1", { section: "settled", cursor: null },
    ));
    await waitFor(() => expect(screen.getAllByText("Awaiting review")).toHaveLength(2));
    await waitFor(() => expect(screen.getAllByText("Approved")).toHaveLength(1));
    await waitFor(() => expect(
      screen.queryByRole("button", { name: "Show more conversions" }),
    ).not.toBeInTheDocument());
  });

  // Signing off the last pending
  // attempt used to reload into an empty needs-review page whose card claimed
  // the ledger was empty and offered no way forward, so the decision just
  // recorded -- and every earlier one -- became unreachable.
  it("signs off the last pending attempt and can still reach the settled section", async () => {
    const pendingRow = {
      id: "conv-1", organizationId: "org-1", sourceId: "source-1", fileId: "file-1",
      attempt: 1, outcome: "succeeded", errorCode: null, changeKind: "initial",
      convertedAt: "2026-09-16T12:00:00+00:00", reviewedAt: null, reviewedBy: null,
      reviewStatus: null, rejectionReason: null,
    };
    const settledRow = {
      ...pendingRow, id: "conv-0", attempt: 0,
      convertedAt: "2026-09-15T12:00:00+00:00",
      reviewedAt: "2026-09-15T14:00:00+00:00", reviewedBy: "reviewer-1", reviewStatus: "approved",
    };
    api.listKnowledgeConversions
      .mockResolvedValueOnce(conversionPage([pendingRow]))
      .mockResolvedValueOnce(conversionPage([settledRow], { section: "settled" }));
    api.reviewKnowledgeConversion.mockResolvedValue({ id: "conv-1", reviewStatus: "approved" });
    show({ canAdmin: true, canHealth: true });

    expect(await screen.findByRole("heading", { name: "Conversion review" })).toBeInTheDocument();
    expect(screen.getByText("Awaiting review")).toBeInTheDocument();
    expect(within(screen.getByRole("heading", { name: "Conversion review" }).closest("article")).getByText(/request\.pdf/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Approve(?:: |$)/ }));
    await waitFor(() => expect(api.reviewKnowledgeConversion).toHaveBeenCalledWith({}, "org-1", "conv-1"));
    expect(await screen.findByText("Conversion approved.")).toBeInTheDocument();

    // The needs-review section is now empty, and the card says so honestly
    // while still offering the settled section.
    await waitFor(() => expect(screen.getByText("Nothing is awaiting review.")).toBeInTheDocument());
    expect(screen.queryByText("No conversions have been recorded yet.")).not.toBeInTheDocument();
    // The decision did NOT reload the workspace back to page one.
    expect(api.listKnowledgeConversions).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Show more conversions" }));
    await waitFor(() => expect(api.listKnowledgeConversions).toHaveBeenNthCalledWith(
      2, {}, "org-1", { section: "settled", cursor: null },
    ));
    expect(await screen.findByText("Approved")).toBeInTheDocument();
    await waitFor(() => expect(
      screen.queryByRole("button", { name: "Show more conversions" }),
    ).not.toBeInTheDocument());
  });

  it("does not append a row a second time when it settles under the reader", async () => {
    const row = (id, reviewed = null) => ({
      id, organizationId: "org-1", sourceId: "source-1", fileId: "file-1",
      attempt: 1, outcome: "succeeded", errorCode: null, changeKind: "initial",
      convertedAt: "2026-09-16T12:00:00+00:00",
      reviewedAt: reviewed, reviewedBy: reviewed && "reviewer-1",
      reviewStatus: reviewed ? "approved" : null, rejectionReason: null,
    });
    api.listKnowledgeConversions
      .mockResolvedValueOnce(conversionPage([row("conv-1")]))
      // Another reviewer settled conv-1 between the two reads, so it comes back
      // in the settled section too.
      .mockResolvedValueOnce(conversionPage(
        [row("conv-1", "2026-09-16T13:00:00+00:00"), row("conv-0", "2026-09-15T13:00:00+00:00")],
        { section: "settled" },
      ));
    show({ canAdmin: true, canHealth: true });

    expect(await screen.findByRole("heading", { name: "Conversion review" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Show more conversions" }));
    await waitFor(() => expect(api.listKnowledgeConversions).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getAllByText("Attempt 1")).toHaveLength(2));
  });

  it("does not read the conversion ledger at all without an organization to bind it to", async () => {
    show({ canAdmin: true, canHealth: true, organizationId: null });
    expect(await screen.findByRole("heading", { name: "Knowledge workspace" })).toBeInTheDocument();
    expect(api.loadKnowledgeWorkspace).toHaveBeenCalled();
    expect(api.listKnowledgeConversions).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders conversions without a rejected state when review columns are not on the hosted schema yet", async () => {
    api.listKnowledgeConversions.mockResolvedValue(conversionPage([
      {
        id: "conv-1", organizationId: "org-1", sourceId: "source-1", fileId: "file-1",
        attempt: 1, outcome: "succeeded", errorCode: null, changeKind: "initial",
        convertedAt: "2026-09-16T12:00:00Z", reviewedAt: null, reviewedBy: null,
        reviewStatus: null, rejectionReason: null, reviewColumnsAvailable: false,
      },
    ]));
    show({ canAdmin: true, canHealth: true });

    expect(await screen.findByRole("heading", { name: "Conversion review" })).toBeInTheDocument();
    expect(screen.getByText("Awaiting review")).toBeInTheDocument();
    expect(screen.queryByText("Rejected")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Available after the next database update")).toHaveAttribute("role", "status");
    expect(screen.getByRole("button", { name: "Deny" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Approve(?:: |$)/ })).toBeEnabled();
  });

  it("keeps the cutover hint on an empty pre-cutover conversion list", async () => {
    api.listKnowledgeConversions.mockResolvedValue(conversionPage([]));
    api.knowledgeConversionReviewColumnsAvailable.mockReturnValue(false);
    show({ canAdmin: true, canHealth: true });

    expect(await screen.findByRole("heading", { name: "Conversion review" })).toBeInTheDocument();
    // The needs-review section is empty; the settled section has not been read,
    // so the card says what it actually knows rather than that the ledger is
    // empty (review LOW-1).
    expect(screen.getByText("Nothing is awaiting review.")).toBeInTheDocument();
    expect(screen.getByText("Available after the next database update")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports an empty ledger only once the settled section has been read too", async () => {
    api.listKnowledgeConversions
      .mockResolvedValueOnce(conversionPage([]))
      .mockResolvedValueOnce(conversionPage([], { section: "settled" }));
    show({ canAdmin: true, canHealth: true });

    expect(await screen.findByRole("heading", { name: "Conversion review" })).toBeInTheDocument();
    expect(screen.getByText("Nothing is awaiting review.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show more conversions" }));
    await waitFor(() => expect(
      screen.getByText("No conversions have been recorded yet."),
    ).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Show more conversions" })).not.toBeInTheDocument();
  });

  it("does not surface a raw PostgREST missing-column refusal as a panel alert", async () => {
    api.listKnowledgeConversions.mockRejectedValueOnce(Object.assign(
      new Error("column organization_knowledge_conversions.review_status does not exist"),
      { code: "42703" },
    ));
    show({ canAdmin: true, canHealth: true });

    expect(await screen.findByRole("heading", { name: "Knowledge workspace" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/does not exist/i)).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Conversion review" })).toBeInTheDocument();
    expect(screen.getByText("Available after the next database update")).toBeInTheDocument();
  });

  it.each([
    ["en", "Search status", "Last processed:", ["Ready", "Partly ready", "Preparation failed", "Not prepared", "Unknown"]],
    ["es", "Estado de búsqueda", "Último procesamiento:", ["Lista", "Parcialmente lista", "Error de preparación", "Sin preparar", "Desconocido"]],
  ])("explains search preparation and hides unknown status codes in %s", async (lang, prefix, lastProcessed, labels) => {
    const sources = ["healthy", "partial", "failed", "unset_embedding", "legacy_state"].map((health, index) => ({
      ...snapshot.sources[0], id: `health-${index}`, label: `Source fixture ${index}`, health,
      lastIngestAt: index === 0 ? "2026-11-20T19:00:00Z" : null,
    }));
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, sources });
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canHealth /></LanguageProvider>);

    await screen.findByText(sources.at(-1).label);
    for (const [index, label] of labels.entries()) {
      const row = within(screen.getByText(sources[index].label).closest("li"));
      expect(row.getByText(label)).toBeVisible();
      expect(row.getByText(`${prefix}: ${label}`)).toBeVisible();
      expect(row.queryByText(/legacy[ _]state/)).not.toBeInTheDocument();
      const hasTimestamp = row.queryByText((value) => value.startsWith(lastProcessed));
      if (index === 0) expect(hasTimestamp).toBeVisible();
      else expect(hasTimestamp).not.toBeInTheDocument();
    }
  });

  it.each([
    ["en", "Retry", "Remove prepared text"],
    ["es", "Reintentar", "Quitar el texto preparado"],
  ])("names each source in its retry and remove buttons in %s", async (lang, retry, remove) => {
    const sources = [{ ...snapshot.sources[0], label: "Steward handbook source" }, { ...snapshot.sources[0], id: "source-2", label: "Member handbook" }];
    api.loadKnowledgeWorkspace.mockResolvedValue({ ...snapshot, sources });
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canHealth /></LanguageProvider>);

    await screen.findByText(sources[1].label);
    for (const source of sources) {
      const row = within(screen.getByText(source.label).closest("li"));
      expect(row.getByRole("button", { name: `${retry}: ${source.label}` })).toBeVisible();
      expect(row.getByRole("button", { name: `${remove}: ${source.label}` })).toBeVisible();
    }
    fireEvent.click(screen.getByRole("button", { name: `${remove}: Member handbook` }));
    await waitFor(() => expect(api.clearKnowledgeSource).toHaveBeenCalledExactlyOnceWith({}, "source-2"));
  });

  it("surfaces an ingest retry refusal without calling the retry RPC", async () => {
    api.getKnowledgeIngestSource.mockRejectedValueOnce(Object.assign(new Error("not authorized"), { code: "42501" }));
    show({ canAdmin: true, canHealth: true });
    await screen.findByRole("heading", { name: "Search preparation" });
    fireEvent.click(screen.getByRole("button", { name: "Retry: Request form" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not authorized");
    expect(api.retryKnowledgeIngestSource).not.toHaveBeenCalled();
    expect(api.retryKnowledgeSource).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "Retry", "This source is already ready for search. No changes were made."],
    ["es", "Reintentar", "Esta fuente ya está lista para la búsqueda. No se hizo ningún cambio."],
  ])("explains a skipped retry without making changes in %s", async (lang, retry, notice) => {
    api.getKnowledgeIngestSource.mockResolvedValue({ ...snapshot.sources[0], health: "healthy", embeddedCount: 2 });
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canAdmin canHealth /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: `${retry}: Request form` }));

    await waitFor(() => expect(api.getKnowledgeIngestSource).toHaveBeenCalledWith({}, "source-1"));
    expect(await screen.findByText(notice)).toHaveAttribute("aria-live", "polite");
    expect(api.retryKnowledgeIngestSource).not.toHaveBeenCalled();
    expect(api.retryKnowledgeSource).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "Retry", "The service that prepares documents for search could not be reached. Try again."],
    ["es", "Reintentar", "No se pudo acceder al servicio que prepara los documentos para la búsqueda. Inténtalo de nuevo."],
  ])("says in %s that the ingest service could not be reached and keeps Retry", async (lang, retry, sentence) => {
    api.retryKnowledgeIngestSource.mockResolvedValue({ id: "source-1", health: "unset_embedding" });
    api.retryKnowledgeSource.mockRejectedValueOnce(new Error("Ingest knowledge source: knowledge ingestion is unavailable right now; try again later"));
    render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} organizationId="org-1" canAdmin canHealth /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: `${retry}: Request form` }));
    expect(await screen.findByRole("alert")).toHaveTextContent(sentence);
    expect(screen.getByRole("button", { name: `${retry}: Request form` })).toBeEnabled();
  });

  it("announces a failed re-ingest after the reset RPC and reloads the health list", async () => {
    api.retryKnowledgeIngestSource.mockResolvedValue({ id: "source-1", health: "unset_embedding" });
    api.retryKnowledgeSource.mockRejectedValueOnce(new Error("knowledge-ingest-failed"));
    show({ canAdmin: true, canHealth: true });
    await screen.findByRole("heading", { name: "Search preparation" });
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Retry: Request form" }));

    await waitFor(() => expect(api.retryKnowledgeSource).toHaveBeenCalledWith({}, "source-1"));
    expect(await screen.findByRole("alert")).toHaveTextContent("knowledge-ingest-failed");
    // The reset is durable even though the re-ingest failed, so the list is
    // reloaded before the refusal is announced.
    await waitFor(() => expect(api.loadKnowledgeWorkspace).toHaveBeenCalledTimes(2));
  });
});

describe("knowledge workspace controls keep focus while their writes run (#8435)", () => {
  const settled = async (name) => {
    const button = await screen.findByRole("button", { name });
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
    return button;
  };

  it("keeps a library file's Reject focused while the review is saved", async () => {
    render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel client={{}} canStaff canAdmin articles={[]} /></LanguageProvider>);
    const reject = await settled("Reject: request.pdf");
    await expectHeldWriteFocus(api.reviewStewardLibraryFile, reject);
    await waitFor(() => expect(api.reviewStewardLibraryFile).toHaveBeenCalledWith({}, "file-1", "rejected"));
    expect(api.reviewStewardLibraryFile).toHaveBeenCalledTimes(1);
  });

  it("keeps Archive collection focused while the collection is archived", async () => {
    render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel client={{}} canStaff canAdmin canHealth collectionChapterId="chapter-a" articles={[]} /></LanguageProvider>);
    const remove = await settled("Archive collection");
    await expectHeldWriteFocus(api.deleteKnowledgeCollection, remove);
    await waitFor(() => expect(api.deleteKnowledgeCollection).toHaveBeenCalledTimes(1));
  });

  it("sends one review when two activations land before the first one commits", async () => {
    render(<LanguageProvider lang="en"><KnowledgeWorkspacePanel client={{}} canStaff canAdmin articles={[]} /></LanguageProvider>);
    const reject = await settled("Reject: request.pdf");
    let finish;
    api.reviewStewardLibraryFile.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    // Both clicks arrive in one React batch, before `busy` commits, so only
    // run()'s own lock can refuse the second.
    act(() => {
      reject.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      reject.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(api.reviewStewardLibraryFile).toHaveBeenCalledTimes(1));
    await act(async () => { finish({}); });
    expect(api.reviewStewardLibraryFile).toHaveBeenCalledTimes(1);
  });
});

