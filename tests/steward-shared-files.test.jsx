// #15805: the Steward file library. A
// person who approves files says which Stewards may read one, at the approval
// or later, is asked to look for names, and can take it back. A chapter's Steward then finds it in the Library, to read and
// download only.
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KnowledgeWorkspacePanel } from "../src/features/knowledge/KnowledgeWorkspacePanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";

const guide = { id: "f-guide", audience: "organization", title: "Grievance guide", summary: "Steps and deadlines", category: "guides", fileName: "guide.pdf", createdAt: "2026-12-20T15:00:00Z", needsRecheck: false };
const contract = { id: "f-contract", audience: "chapter", title: "Cedar agreement", summary: "", category: "contract", fileName: "cedar.pdf", createdAt: "2026-12-19T15:00:00Z", needsRecheck: false };
const staffFile = (overrides = {}) => ({ id: "f-1", chapterId: null, title: "Meeting notes", summary: "", category: "general", fileName: "notes.pdf", reviewStatus: "approved", indexStatus: "chunked", publishedToCatalog: false, stewardAudience: null, uploadExpiresAt: null, ...overrides });

function fakeClient(answers = {}) {
  const calls = [];
  return {
    calls,
    rpc: vi.fn(async (name, params) => {
      calls.push([name, params]);
      const answer = typeof answers[name] === "function" ? answers[name](params) : answers[name];
      if (answer?.error) return { data: null, error: answer.error };
      if (answer !== undefined) return { data: answer, error: null };
      if (name === "get_google_drive_activation" || name === "get_knowledge_embedding_activation") return { data: { status: "unset", connected: false }, error: null };
      return { data: [], error: null };
    }),
  };
}
const show = (client, props = {}, lang = "en") => render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={client} organizationId={null} canStaff={false} canAdmin={false} collectionChapterId="cedar" {...props} /></LanguageProvider>);
const named = (calls, name) => calls.filter(([called]) => called === name).map(([, params]) => params);

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the Steward's card", () => {
  it.each(["en", "es"])("lists the shared files with whose they are, to download and nothing else (%s)", async (lang) => {
    const client = fakeClient({ list_steward_shared_files_page: [guide, contract] });
    show(client, { canReadStewardFiles: true }, lang);
    const card = (await screen.findByRole("heading", { name: translate(lang, "knowledge.shared.title") })).closest("article");
    expect(await within(card).findByText("Grievance guide")).toBeVisible();
    expect(within(card).getByText(translate(lang, "knowledge.shared.ofUnion"))).toBeVisible();
    expect(within(card).getByText(translate(lang, "knowledge.shared.ofChapter"))).toBeVisible();
    expect(within(card).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(
      ["guide.pdf", "cedar.pdf"].map((name) => `${translate(lang, "knowledge.download")}: ${name}`));
    // None of the staff side of the library is read or drawn.
    expect(screen.queryByText(translate(lang, "knowledge.stewardSub"))).toBeNull();
    expect(named(client.calls, "list_steward_library_files_page")).toEqual([]);
  });

  it("is not offered to a member, and stays away where the database does not have it yet", async () => {
    const member = fakeClient();
    show(member);
    expect(await screen.findByText(translate("en", "knowledge.catalogSub"))).toBeVisible();
    expect(screen.queryByText("Files for committee members")).toBeNull();
    expect(named(member.calls, "list_steward_shared_files_page")).toEqual([]);
    cleanup();
    const older = fakeClient({ list_steward_shared_files_page: { error: { code: "PGRST202", message: "Could not find the function" } } });
    show(older, { canReadStewardFiles: true });
    await waitFor(() => expect(named(older.calls, "list_steward_shared_files_page")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText("Files for committee members")).toBeNull());
  });

  it("says when nothing is shared, when the role is not active and when the read failed, with a retry that works", async () => {
    show(fakeClient(), { canReadStewardFiles: true });
    expect(await screen.findByText("No files are shared with committee members yet")).toBeVisible();
    cleanup();
    show(fakeClient({ list_steward_shared_files_page: { error: { code: "42501", message: "not authorized" } } }), { canReadStewardFiles: true });
    expect(await screen.findByText("These files are for the campaign's committee members")).toBeVisible();
    cleanup();
    let broken = true;
    show(fakeClient({ list_steward_shared_files_page: () => (broken ? { error: { message: "network down" } } : [guide]) }), { canReadStewardFiles: true });
    expect(await screen.findByText("The files for committee members could not load")).toBeVisible();
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Grievance guide")).toBeVisible();
  });

  it("downloads as a Steward, and says so when the file was taken back meanwhile", async () => {
    let rows = [guide, contract];
    const client = fakeClient({
      list_steward_shared_files_page: () => rows,
      download_steward_library_file: { error: { code: "42501", message: "not authorized" } },
    });
    show(client, { canReadStewardFiles: true });
    const button = await screen.findByRole("button", { name: "Download: guide.pdf" });
    rows = [contract];
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("This file is no longer shared with committee members.");
    expect(screen.queryByText("Grievance guide")).toBeNull();
    expect(named(client.calls, "download_steward_library_file")).toEqual([{ p_file_id: "f-guide" }]);
  });

  it("asks for a fresh check when the last one has aged", async () => {
    show(fakeClient({ list_steward_shared_files_page: [{ ...guide, needsRecheck: true }] }), { canReadStewardFiles: true });
    expect(await screen.findByRole("button", { name: "Re-check this file: guide.pdf" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Download: guide.pdf" })).toBeNull();
  });

  it("offers the fresh check when a download finds it is due, and says so when the download failed for another reason", async () => {
    let rows = [guide];
    show(fakeClient({ list_steward_shared_files_page: () => rows, download_steward_library_file: { error: { code: "42501", message: "file inspection required" } } }), { canReadStewardFiles: true });
    fireEvent.click(await screen.findByRole("button", { name: "Download: guide.pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The file could not be downloaded. Try again.");
    rows = [{ ...guide, needsRecheck: true }];
    fireEvent.click(screen.getByRole("button", { name: "Download: guide.pdf" }));
    expect(await screen.findByRole("button", { name: "Re-check this file: guide.pdf" })).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("marking a file for Stewards", () => {
  const library = (files, more = {}) => fakeClient({
    list_steward_library_files_page: files,
    list_knowledge_upload_chapters: [{ id: "cedar", name: "Cedar House" }],
    review_steward_library_file: {}, set_steward_file_audience: {}, ...more,
  });

  it("asks at the approval, with no Steward chosen, and asks for a look at the names", async () => {
    const client = library([staffFile({ reviewStatus: "pending_scan", chapterId: "cedar" })]);
    show(client, { canStaff: true });
    fireEvent.click(await screen.findByRole("button", { name: "Approve: notes.pdf" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve Meeting notes?" });
    const group = within(dialog).getByRole("group", { name: "Which committee members may read this file?" });
    expect(within(group).getAllByRole("radio").map((radio) => [radio.labels[0].textContent, radio.checked])).toEqual(
      [["No committee member yet", true], ["Every committee member of Cedar House", false], ["Every committee member of your union", false]]);
    expect(group).toHaveAccessibleDescription(/Look through the file for workers' names and other personal details first\./u);
    expect(client.calls.some(([name]) => name === "review_steward_library_file")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(named(client.calls, "review_steward_library_file")).toEqual([{ p_file_id: "f-1", p_decision: "approved" }]);
    expect(named(client.calls, "set_steward_file_audience")).toEqual([]);
  });

  it("lets the choice of nobody win over a sharing somebody else made meanwhile", async () => {
    const client = library([staffFile({ reviewStatus: "pending_scan" })], { review_steward_library_file: staffFile({ stewardAudience: "organization" }) });
    show(client, { canStaff: true });
    fireEvent.click(await screen.findByRole("button", { name: "Approve: notes.pdf" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(named(client.calls, "set_steward_file_audience")).toEqual([{ p_file_id: "f-1", p_audience: "none" }]));
  });

  it.each([["en", false], ["es", false], ["en", true]])("says that Stewards may still read it when taking somebody else's sharing back failed (%s, library lost too: %s)", async (lang, lost) => {
    let approved = false;
    const client = library(() => (approved && lost ? { error: { message: "network down" } } : [staffFile(approved ? { stewardAudience: "organization" } : { reviewStatus: "pending_scan" })]), {
      review_steward_library_file: () => { approved = true; return staffFile({ stewardAudience: "organization" }); },
      set_steward_file_audience: { error: { message: "network down" } },
    });
    show(client, { canStaff: true }, lang);
    fireEvent.click(await screen.findByRole("button", { name: `${translate(lang, "knowledge.approve")}: notes.pdf` }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: translate(lang, "knowledge.approve") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(translate(lang, "knowledge.shared.approvedStillShared"));
    // The sentence names the button that takes the sharing back.
    const stop = translate(lang, "knowledge.shared.stop");
    expect(translate(lang, "knowledge.shared.approvedStillShared")).toContain(stop);
    expect(Boolean(screen.queryByRole("button", { name: `${stop}: notes.pdf` }))).toBe(!lost);
  });

  it("approves and shares with the chosen Stewards, and says exactly what is missing when only the sharing failed", async () => {
    let refuse = false;
    const client = library([staffFile({ reviewStatus: "pending_scan" })], { set_steward_file_audience: () => (refuse ? { error: { message: "network down" } } : {}) });
    show(client, { canStaff: true });
    const approve = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Approve: notes.pdf" }));
      fireEvent.click(await screen.findByRole("radio", { name: "Every committee member of your union" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Approve" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    await approve();
    expect(named(client.calls, "set_steward_file_audience")).toEqual([{ p_file_id: "f-1", p_audience: "organization" }]);
    refuse = true;
    await approve();
    expect(await screen.findByRole("alert")).toHaveTextContent("The file is approved, but it could not be shared with committee members.");
  });

  it.each([["en", "Every committee member of Cedar House"], ["es", "Todos los miembros del comité de Cedar House"]])("shares an approved file later, first with its own chapter, and takes it back (%s)", async (lang, audience) => {
    let file = staffFile({ chapterId: "cedar" });
    const client = library(() => [file], { set_steward_file_audience: ({ p_audience }) => { file = { ...file, stewardAudience: p_audience === "none" ? null : p_audience }; return file; } });
    show(client, { canStaff: true }, lang);
    const allow = translate(lang, "knowledge.shared.allow"), stop = translate(lang, "knowledge.shared.stop");
    fireEvent.click(await screen.findByRole("button", { name: `${allow}: notes.pdf` }));
    const dialog = await screen.findByRole("dialog", { name: translate(lang, "knowledge.shared.askShare", { title: "Meeting notes" }) });
    expect(within(dialog).getAllByRole("radio")).toHaveLength(2);
    expect(within(dialog).getByRole("radio", { name: audience })).toBeChecked();
    expect(dialog).toHaveTextContent(translate(lang, "knowledge.shared.undo"));
    fireEvent.click(within(dialog).getByRole("button", { name: allow }));
    const sharedWith = translate(lang, "knowledge.shared.with", { who: audience });
    expect(await screen.findByText(sharedWith)).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: `${stop}: notes.pdf` }));
    await waitFor(() => expect(screen.queryByText(sharedWith)).toBeNull());
    expect(named(client.calls, "set_steward_file_audience").map((params) => params.p_audience)).toEqual(["chapter", "none"]);
  });

  it("offers a contract only to the Stewards of its chapter", async () => {
    show(library([staffFile({ chapterId: "cedar", category: "contract" })]), { canStaff: true });
    fireEvent.click(await screen.findByRole("button", { name: "Let committee members read it: notes.pdf" }));
    expect(within(await screen.findByRole("dialog")).getAllByRole("radio").map((radio) => radio.value)).toEqual(["chapter"]);
  });

  it("offers no mark on a waiting, refused or published file, nor where the database does not know it", async () => {
    const files = [staffFile({ id: "a", fileName: "a.pdf", reviewStatus: "pending_scan" }), staffFile({ id: "b", fileName: "b.pdf", reviewStatus: "rejected" }),
      staffFile({ id: "c", fileName: "c.pdf", publishedToCatalog: true }), staffFile({ id: "d", fileName: "d.pdf", stewardAudience: undefined })];
    show(library(files), { canStaff: true });
    expect(await screen.findByRole("button", { name: "Download: a.pdf" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Stewards read/u })).toBeNull();
  });

  it("approves with one press where the database does not know the mark", async () => {
    const client = library([staffFile({ reviewStatus: "pending_scan", stewardAudience: undefined })]);
    show(client, { canStaff: true });
    fireEvent.click(await screen.findByRole("button", { name: "Approve: notes.pdf" }));
    await waitFor(() => expect(named(client.calls, "review_steward_library_file")).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("who gets the card", () => {
  it("is the worn Steward role without an organization-wide one", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toContain('knowledgeStewardFiles={selectedStaffHatAuthorized && selectedStaffHat === "steward" && !knowledgeStaffAccess}');
    expect(readFileSync("src/views/ProductHubView.jsx", "utf8")).toContain("canReadStewardFiles={knowledgeStewardFiles}");
  });
});
