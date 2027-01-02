// BUG-UNIONGROUND-WHOLE-ROW-STAFF-FORMS-PUT-OLDER-VALUES-BACK-20261224 (#15730),
// the lines that decide who may see or do something: committee edit, the
// steward access settings, the Product hub's space, and both document forms.
// Each function here replaces the whole row, as the database's does. A colleague
// changes the row while the form is open, and then the form saves.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { ChapterOfficePanel } from "../src/features/chapterAccess/ChapterOfficePanel.jsx";
import { InstitutionalRecordsPanel } from "../src/features/institutionalRecords/InstitutionalRecordsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { readChapterDocument, readChapterSpace, updateChapterDocumentContent, updateChapterSpaceContent } from "../src/lib/memberApi.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { refuseStaleSave } from "./helpers/expectedSaves.js";
import { LOST_ANSWERS, loseFirstSave } from "./helpers/ownLostSave.js";

vi.mock("../src/features/notices/OfficerNoticeDesk.jsx", () => ({ OfficerNoticeDesk: () => null }));

const COMMITTEE = { id: "c1", chapter_id: "ch", name: "Safety", purpose: "Inspections", starts_on: "2026-12-01", ends_on: "2027-06-30", grievance_access: true };
const SPACE = { id: "s1", chapter_id: "ch", name: "Bargaining", description: "Old text", name_es: null, description_es: null, visibility: "chapter", archived_at: null };
const DOCUMENT = { id: "d1", chapter_id: "ch", title: "Bylaws", document_type: "policy", summary: "Old summary", body: "Old body", visibility: "chapter", status: "draft", version: 1 };
const LOST = { code: "57014", message: "statement timeout" };

function database() {
  const db = { committee: { ...COMMITTEE }, others: [], policy: { steward_grievances: true, steward_breadth: "local" }, space: { ...SPACE }, document: { ...DOCUMENT }, readError: null, holdRead: null, writes: [], loads: [] };
  const replies = {
    get_chapter_access_workspace: (args) => {
      db.loads.push(args);
      const all = [...db.others, ...(db.committee ? [db.committee] : [])];
      return { policy: { ...db.policy }, committees: structuredClone(all.slice(args.p_committee_page * 30, (args.p_committee_page + 1) * 30)), hasMoreCommittees: all.length > (args.p_committee_page + 1) * 30,
        members: [], units: [], grants: [], roles: [], settings: [], grantableRoles: [] };
    },
    save_chapter_committee: (a) => Object.assign(db.committee, { name: a.p_name, purpose: a.p_purpose, starts_on: a.p_starts_on, ends_on: a.p_ends_on, grievance_access: a.p_grievance_access }),
    set_chapter_access_policy: (a) => Object.assign(db.policy, { steward_grievances: a.p_steward_grievances, steward_breadth: a.p_steward_breadth }),
    update_chapter_space_content: (a) => Object.assign(db.space, { name: a.p_name, description: a.p_description, visibility: a.p_visibility, archived_at: a.p_archive ? "2026-12-24T12:00:00Z" : null,
      ...("p_name_es" in a ? { name_es: a.p_name_es || null, description_es: a.p_description_es || null } : {}) }),
    update_chapter_document_content: (a) => Object.assign(db.document, { title: a.p_title, document_type: a.p_document_type, summary: a.p_summary, body: a.p_body, visibility: a.p_visibility,
      status: a.p_action === "archive" ? "archived" : a.p_action === "republish" ? "published" : db.document.status }),
    get_chapter_office_access: () => ({ chapterId: "ch", documents: true, notices: false, unscopedDocuments: true, scopes: [] }),
    list_chapter_office_documents: () => [structuredClone(db.document)],
  };
  const reads = new Set(["get_chapter_access_workspace", "get_chapter_office_access", "list_chapter_office_documents"]);
  db.client = {
    rpc: vi.fn(async (name, args) => {
      if (reads.has(name) && db.readError) return { data: null, error: db.readError };
      if (!replies[name]) return { data: null, error: { code: "PGRST202", message: `no ${name}` } };
      if (!reads.has(name)) {
        const refused = refuseStaleSave(db, name, args, () => ({ save_chapter_committee: db.committee, set_chapter_access_policy: db.policy, update_chapter_space_content: db.space, update_chapter_document_content: db.document })[name]);
        if (refused) return { data: null, error: refused };
        db.writes.push(name);
      }
      return { data: structuredClone(replies[name](args)), error: null };
    }),
    from: vi.fn((table) => ({ select: () => ({ eq: (_column, id) => ({ maybeSingle: async () => {
      await db.holdRead;
      if (db.readError) return { data: null, error: db.readError };
      const row = { chapter_spaces: db.space, chapter_documents: db.document }[table];
      return { data: row?.id === id ? { ...row } : null, error: null };
    } }) }) })),
  };
  return db;
}

const show = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
const type = (form, name, value) => fireEvent.change(form.elements.namedItem(name), { target: { value } });
const form = (field) => document.querySelector(`[name="${field}"]`).form;
// Each test below answers a stop after reading it (the 1 s stop-hold itself is
// tested in tests/staff-forms-stopped-save-followups.test.jsx).
let ahead = 0;
const realNow = performance.now.bind(performance);
beforeEach(() => { ahead = 0; vi.spyOn(performance, "now").mockImplementation(() => realNow() + ahead); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const settle = () => { ahead += 1001; return act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };
// A save reads, sends and reads again: each step takes a turn of its own.
const rest = async () => { for (let turn = 0; turn < 8; turn += 1) await settle(); };

async function openCommittee(db, onNotice = vi.fn(), lang = "en") {
  show(<ChapterAccessPanel client={db.client} chapterId="ch" onNotice={onNotice} />, lang);
  fireEvent.click((await screen.findAllByRole("button", { name: t(lang, "access.editCommittee") })).at(-1));
  return form("purpose");
}
async function openPolicy(db, lang = "en") {
  show(<ChapterAccessPanel client={db.client} chapterId="ch" />, lang);
  await screen.findByRole("heading", { name: t(lang, "access.policy") });
  return form("breadth");
}
async function openOffice(db, onNotice = vi.fn(), lang = "en") {
  show(<ChapterOfficePanel client={db.client} chapterId="ch" onNotice={onNotice} />, lang);
  fireEvent.click(await screen.findByRole("button", { name: t(lang, "access.editDocument") }));
  return form("body");
}
function hubPage(db, { lang = "en", onNotice = vi.fn(), onUpdateDocument = (id, fields, action) => updateChapterDocumentContent(db.client, id, fields, action) } = {}) {
  const product = { spaces: [{ ...structuredClone(db.space), threads: [] }], documents: [structuredClone(db.document)], records: [], partnerOrgs: [], handshakes: [], governanceRequests: [] };
  return <LanguageProvider lang={lang}><ProductHubView data={{ member: { id: "u1", initials: "U", chapterId: "ch" }, roles: ["vp"], product }} onNotice={onNotice}
    onCreateSpace={vi.fn()} onCreateDocument={vi.fn()}
    onLoadSpace={(id) => readChapterSpace(db.client, id)} onLoadDocument={(id) => readChapterDocument(db.client, id)}
    onUpdateSpace={(id, fields, archive) => updateChapterSpaceContent(db.client, id, fields, archive)}
    onUpdateDocument={onUpdateDocument} /></LanguageProvider>;
}
function hub(db, tab, options = {}) {
  const { lang = "en" } = options;
  const { rerender } = render(hubPage(db, options));
  // The hub reads its list again while the form is open.
  db.refreshHub = () => rerender(hubPage(db, options));
  if (tab === "library") {
    fireEvent.click(screen.getByRole("button", { name: t(lang, "hub.tab.library") }));
    fireEvent.click(screen.getByRole("button", { name: /^Bylaws/ }));
  }
  fireEvent.click(screen.getByRole("button", { name: t(lang, "hub.edit") }));
  return screen.getByRole("dialog").querySelector("form");
}
const press = (name) => { ahead += 1001; return fireEvent.click(screen.getByRole("button", { name })); };

describe("a setting that limits access is never loosened by a save that did not touch it", () => {
  it("committee: grievance access and an earlier end date stay as a colleague set them", async () => {
    const db = database();
    const edit = await openCommittee(db);
    Object.assign(db.committee, { grievance_access: false, ends_on: "2026-12-31" });
    type(edit, "purpose", "Weekly inspections");
    fireEvent.submit(edit);
    await waitFor(() => expect(db.committee.purpose).toBe("Weekly inspections"));
    expect(db.committee).toMatchObject({ grievance_access: false, ends_on: "2026-12-31" });
    expect(await screen.findByText(/^Access updated\. Someone else changed “Ends \(optional\)” and “Allow this committee to read issues” while you had this open\. Those changes were kept\.$/)).toHaveAttribute("role", "status");
  });

  it("committee: found on another page when committees were added since", async () => {
    const db = database();
    const edit = await openCommittee(db);
    db.others = Array.from({ length: 65 }, (_, index) => ({ ...COMMITTEE, id: `new-${index}` }));
    db.committee.grievance_access = false;
    type(edit, "purpose", "Weekly inspections");
    fireEvent.submit(edit);
    await waitFor(() => expect(db.committee.purpose).toBe("Weekly inspections"));
    expect(db.committee.grievance_access).toBe(false);
  });

  it("steward settings: grievance access just taken away stays off when only the breadth is changed", async () => {
    const db = database();
    const edit = await openPolicy(db);
    db.policy.steward_grievances = false;
    type(edit, "breadth", "chapter");
    fireEvent.submit(edit);
    await waitFor(() => expect(db.policy.steward_breadth).toBe("chapter"));
    expect(db.policy.steward_grievances).toBe(false);
  });

  it("space: one made private stays private", async () => {
    const db = database();
    const onNotice = vi.fn();
    const edit = hub(db, "spaces", { onNotice });
    Object.assign(db.space, { visibility: "private", description: "New text", description_es: "Texto nuevo" });
    type(edit, "name", "Bargaining team");
    fireEvent.submit(edit);
    await waitFor(() => expect(db.space.name).toBe("Bargaining team"));
    expect(db.space).toMatchObject({ visibility: "private", description: "New text", description_es: "Texto nuevo", archived_at: null });
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringMatching(/^Changes saved\. Someone else changed .*“Who can see this”.* Those changes were kept\.$/), null, { stay: true }));
  });

  it("space: one a colleague archived is not brought back", async () => {
    const db = database();
    const edit = hub(db, "spaces");
    db.space.archived_at = "2026-12-24T11:00:00Z";
    type(edit, "name", "Bargaining team");
    fireEvent.submit(edit);
    expect(await screen.findByText("Someone else archived this space while you had it open, so nothing was saved. Restore it from Archived spaces to change it.")).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(edit.elements.namedItem("name")).toHaveValue("Bargaining team");
    // However often it is pressed.
    for (let again = 0; again < 3; again += 1) { await settle(); fireEvent.submit(edit); await rest(); }
    expect(edit).toHaveTextContent("Someone else archived this space");
    expect(db.writes).toEqual([]);
    expect(db.space.archived_at).toBe("2026-12-24T11:00:00Z");
  });

  it("space: archiving one keeps it private too", async () => {
    const db = database();
    hub(db, "spaces");
    Object.assign(db.space, { visibility: "private", description: "New text" });
    press("Archive"); press("Confirm archive");
    await waitFor(() => expect(db.space.archived_at).not.toBeNull());
    expect(db.space).toMatchObject({ visibility: "private", description: "New text" });
  });

  it.each([["Save", "draft"], ["Publish new version", "published"], ["Archive", "archived"]])("hub document: %s keeps a staff-only document staff-only", async (action, status) => {
    const db = database();
    const edit = hub(db, "library");
    Object.assign(db.document, { visibility: "staff", body: "New body" });
    type(edit, "title", "Bylaws 2027");
    press(action);
    if (action === "Archive") press("Confirm archive");
    if (status === "published") {
      // The newer text has to be seen first; then the same press publishes it.
      expect(await screen.findByText("Someone else changed the text and who can read it while you had this open, so nothing was published. The newer text is in the form now. Once published, only staff can read it. Check both and publish again.")).toHaveAttribute("role", "alert");
      expect(db.writes).toEqual([]);
      expect(edit.elements.namedItem("body")).toHaveValue("New body");
      await settle();
      press(action);
    }
    await waitFor(() => expect(db.document.title).toBe("Bylaws 2027"));
    expect(db.document).toMatchObject({ visibility: "staff", body: "New body", document_type: "policy", status });
  });

  it.each([["Save", "draft"], ["Publish", "published"], ["Archive", "archived"]])("office document: %s keeps a staff-only document staff-only, though the form never shows it", async (action, status) => {
    const db = database();
    const onNotice = vi.fn();
    const edit = await openOffice(db, onNotice);
    Object.assign(db.document, { visibility: "staff", document_type: "minutes" });
    type(edit, "title", "Bylaws 2027");
    press(action);
    if (status === "published") {
      expect(await screen.findByText("Someone else changed who can read this while you had it open, so nothing was published. Once published, only staff can read it. Check that and publish again.")).toHaveAttribute("role", "alert");
      expect(db.writes).toEqual([]);
      await settle();
      press(action);
    }
    await waitFor(() => expect(db.document.title).toBe("Bylaws 2027"));
    expect(db.document).toMatchObject({ visibility: "staff", document_type: "minutes", status });
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Access updated. Someone else changed “Document type” and “Who can read it once published” while you had this open. Those changes were kept.", null, { stay: true }));
  });

  it.each([
    ["hub", "en", "Someone else changed who can read this while you had it open, so nothing was published. Once published, the whole campaign can read it. Check that and publish again."],
    ["office", "en", "Someone else changed who can read this while you had it open, so nothing was published. Once published, the whole campaign can read it. Check that and publish again."],
    ["office", "es", "Otra persona cambió quién puede leer esto mientras lo tenías abierto, así que no se publicó nada. Una vez publicado, toda la campaña puede leerlo. Revisa eso y publica de nuevo."],
  ])("%s document: Publish stops when a colleague opened a staff-only document to the chapter, and says so (%s)", async (where, lang, said) => {
    const db = database();
    db.document.visibility = "staff";
    if (where === "hub") hub(db, "library", { lang }); else await openOffice(db, vi.fn(), lang);
    db.document.visibility = "chapter";
    const publish = t(lang, where === "hub" ? "hub.republish" : "access.publish");
    press(publish);
    expect(await screen.findByText(said)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(db.document.status).toBe("draft");
    await settle();
    press(publish);
    await waitFor(() => expect(db.document).toMatchObject({ status: "published", visibility: "chapter" }));
  });

  const UNSEEN = "Someone else changed the text while you had this open, so nothing was published. The newer text is in the form now. Check it and publish again.";
  it.each(["hub", "office"])("%s document: text a colleague changed is named even when another field stops the same press", async (where) => {
    const db = database();
    const edit = where === "hub" ? hub(db, "library") : await openOffice(db);
    Object.assign(db.document, { title: "Theirs", body: "New body" });
    type(edit, "title", "Mine");
    const publish = where === "hub" ? "Publish new version" : "Publish";
    press(publish);
    expect(await screen.findByText(UNSEEN)).toHaveAttribute("role", "alert");
    expect(edit).toHaveTextContent("It is now “Theirs”");
    expect(db.writes).toEqual([]);
    await settle();
    press(publish);
    await waitFor(() => expect(db.document).toMatchObject({ status: "published", title: "Mine", body: "New body" }));
  });

  it("hub document: one a colleague published with newer text stops for each before it is published again", async () => {
    const db = database();
    hub(db, "library");
    Object.assign(db.document, { status: "published", body: "New body" });
    press("Publish new version");
    expect(await screen.findByText("Someone else published this document while you had it open, so nothing was saved. Check it and choose again.")).toBeInTheDocument();
    await settle();
    press("Publish new version");
    expect(await screen.findByText(UNSEEN)).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    await settle();
    press("Publish new version");
    await waitFor(() => expect(db.writes).toHaveLength(1));
  });

  it("hub document: newer values that came in with the list are told before Publish and after Save", async () => {
    const db = database();
    const onNotice = vi.fn();
    const edit = hub(db, "library", { onNotice });
    Object.assign(db.document, { body: "New body", visibility: "staff" });
    db.refreshHub();
    await waitFor(() => expect(edit.elements.namedItem("body")).toHaveValue("New body"));
    press("Publish new version");
    expect(await screen.findByText(/^Someone else changed the text and who can read it/)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    db.document.status = "archived";
    db.refreshHub();
    await settle();
    press("Publish new version");
    expect(await screen.findByText(/^Someone else archived this document/)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    await settle();
    fireEvent.submit(edit);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Changes saved. Someone else changed “Content” and “Who can read it once published” while you had this open. Those changes were kept.", null, { stay: true }));
  });

  const READERS_LINE = "Someone else changed “Who can read it once published” while you had this open. It is now “Staff”. Your version is still here and is not saved. If you save it, it replaces theirs.";
  it.each(["a refreshed list", "another stop"])("hub document: readers the person sets after %s brought a colleague's are the ones named and sent", async (how) => {
    const db = database();
    const onNotice = vi.fn();
    const edit = hub(db, "library", { onNotice });
    Object.assign(db.document, { visibility: "staff", body: "New body", ...(how === "another stop" ? { status: "archived" } : {}) });
    if (how === "another stop") { press("Publish new version"); await screen.findByText(/^Someone else archived this document/); await settle(); } else db.refreshHub();
    await waitFor(() => expect(edit.elements.namedItem("visibility")).toHaveValue("staff"));
    type(edit, "visibility", "chapter");
    // Told at once whose setting this replaces.
    expect(screen.getByText(READERS_LINE)).toBeInTheDocument();
    press("Publish new version");
    expect(await screen.findByText(UNSEEN)).toHaveAttribute("role", "alert");
    expect(document.body).not.toHaveTextContent("only staff can read it");
    expect(db.writes).toEqual([]);
    await settle();
    press("Publish new version");
    await waitFor(() => expect(db.document).toMatchObject({ status: "published", visibility: "chapter", body: "New body" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith("Changes saved. Someone else changed “Content” while you had this open. That change was kept.", null, { stay: true }));
  });

  it("hub document: the sentence about who can read it goes once the person chooses other readers", async () => {
    const db = database();
    const edit = hub(db, "library");
    db.document.visibility = "staff";
    press("Publish new version");
    const said = await screen.findByText(/Once published, only staff can read it/);
    await settle();
    expect(said).toBeInTheDocument();
    type(edit, "visibility", "chapter");
    expect(screen.queryByText(/Once published, only staff can read it/)).toBeNull();
    // Typed while a press is still checking: its sentence is shown all the same.
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    db.document.body = "New body";
    press("Publish new version");
    type(edit, "title", "Mine");
    await act(async () => { release(); });
    expect(await screen.findByText(/^Someone else changed the text while you had this open/)).toBeInTheDocument();
  });

  it("committee: a colleague's change the person then replaced is not called kept", async () => {
    const db = database();
    const edit = await openCommittee(db);
    Object.assign(db.committee, { purpose: "Theirs", grievance_access: false, ends_on: "2026-12-31" });
    type(edit, "purpose", "Mine");
    fireEvent.submit(edit);
    await screen.findByText(/^Nothing was saved, because someone else changed this first/);
    await settle();
    fireEvent.click(edit.elements.namedItem("grievances"));
    expect(edit).toHaveTextContent("Someone else changed “Allow this committee to read issues” while you had this open. It is now “off”.");
    fireEvent.submit(edit);
    await waitFor(() => expect(db.committee).toMatchObject({ purpose: "Mine", grievance_access: true, ends_on: "2026-12-31" }));
    expect(await screen.findByText("Access updated. Someone else changed “Ends (optional)” while you had this open. That change was kept.")).toBeInTheDocument();
  });

  it.each([["42501", "hub.documentClosedPermission"], ["22023", "hub.documentClosedUnavailable"]])("hub document: a refused save (%s) is never followed by Changes saved", async (code, closed) => {
    const db = database();
    const onNotice = vi.fn();
    const refuse = vi.fn(async () => { throw Object.assign(new Error("document outside access scope"), { code }); });
    const edit = hub(db, "library", { onNotice, onUpdateDocument: refuse });
    db.document.visibility = "staff";
    type(edit, "title", "Mine");
    fireEvent.submit(edit);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await settle();
    expect(refuse).toHaveBeenCalledTimes(1);
    expect(onNotice.mock.calls).toEqual([[t("en", closed)]]);
  });

  it("office document: Publish stops once when a colleague changed the text, in Spanish", async () => {
    const db = database();
    const edit = await openOffice(db, vi.fn(), "es");
    db.document.body = "New body";
    press(t("es", "access.publish"));
    expect(await screen.findByText("Otra persona cambió el texto mientras tenías esto abierto, así que no se publicó nada. El texto más reciente ya está en el formulario. Revísalo y publica de nuevo.")).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(edit.elements.namedItem("body")).toHaveValue("New body");
    await settle();
    press(t("es", "access.publish"));
    await waitFor(() => expect(db.document).toMatchObject({ status: "published", body: "New body" }));
  });

  it.each(["hub", "office"])("%s document: publishing does not bring back one a colleague archived without saying so", async (where) => {
    const db = database();
    const edit = where === "hub" ? hub(db, "library") : await openOffice(db);
    db.document.status = "archived";
    type(edit, "title", "Bylaws 2027");
    const publish = where === "hub" ? "Publish new version" : "Publish";
    press(publish);
    expect(await screen.findByText("Someone else archived this document while you had it open, so nothing was saved. Check it and choose again.")).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(edit.elements.namedItem("title")).toHaveValue("Bylaws 2027");
    // Told: publishing it again is now the person's own decision.
    await settle();
    press(publish);
    await waitFor(() => expect(db.document.status).toBe("published"));
  });
});

// The form has read the stored item, and a colleague changes it before the save arrives.
const STOPPED = "Nothing was saved, because someone else changed this first. Check it and save again.";
describe("a change that lands between a form's read and its save", () => {
  const forms = [
    ["committee", (db) => openCommittee(db), "purpose", "Weekly inspections", (db) => db.committee, { grievance_access: false }, "purpose"],
    ["steward settings", (db) => openPolicy(db), "breadth", "chapter", (db) => db.policy, { steward_grievances: false }, "steward_breadth"],
    ["space", (db) => hub(db, "spaces"), "name", "Bargaining team", (db) => db.space, { visibility: "private" }, "name"],
    ["hub document", (db) => hub(db, "library"), "title", "Bylaws 2027", (db) => db.document, { visibility: "staff" }, "title"],
    ["office document", (db) => openOffice(db), "title", "Bylaws 2027", (db) => db.document, { visibility: "staff" }, "title"],
  ];

  it.each(forms)("%s: is refused by the database, told, and kept by the next save", async (_name, open, field, value, row, theirs, column) => {
    const db = database();
    const edit = await open(db);
    type(edit, field, value);
    db.inGap = () => Object.assign(row(db), theirs);
    fireEvent.submit(edit);
    expect(await screen.findByText(STOPPED)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(row(db)).toMatchObject(theirs);
    await settle();
    fireEvent.submit(edit);
    await waitFor(() => expect(row(db)[column]).toBe(value));
    expect(row(db)).toMatchObject(theirs);
  });

  it.each(forms)("%s: still saves on a database without the new check", async (_name, open, field, value, row, _theirs, column) => {
    const db = database();
    db.beforeMigration = true;
    const edit = await open(db);
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(row(db)[column]).toBe(value));
  });

  it("space: an archive is refused too, and keeps it private on the next press", async () => {
    const db = database();
    hub(db, "spaces");
    db.inGap = () => { db.space.visibility = "private"; };
    press("Archive"); press("Confirm archive");
    expect(await screen.findByText(STOPPED)).toHaveAttribute("role", "alert");
    expect(db.space.archived_at).toBeNull();
    await settle();
    press("Confirm archive");
    await waitFor(() => expect(db.space.archived_at).not.toBeNull());
    expect(db.space.visibility).toBe("private");
  });
});

describe("the pre-meeting minutes notice", () => {
  const RECORD = { id: "r1", record_type: "minutes", title: "December minutes", body: "Text", occurred_at: "2026-12-10T17:00:00Z", visibility: "chapter", version: 1, attendance: [] };
  function minutes(notice) {
    const db = { notice: notice && { ...notice }, readError: null, writes: [] };
    const answer = {
      get_institutional_records_workspace: () => ({ organizationId: "o", chapterId: "ch", timeZone: "America/New_York", canManage: true, records: [structuredClone(RECORD)], roster: [], contacts: [], handshakes: [], exports: [] }),
      get_minutes_pre_event_notices: () => ({ enabled: true, defaultHours: 24, notices: db.notice ? [{ recordId: "r1", status: "scheduled", ...db.notice }] : [], events: [{ id: "ev1", title: "January meeting", startsAt: "2027-01-20T18:00:00Z" }, { id: "ev2", title: "February meeting", startsAt: "2027-02-20T18:00:00Z" }, ...(db.added ?? [])].filter((event) => event.id !== db.gone) }),
      save_minutes_pre_event_notice: (a) => { db.writes.push(a); db.notice = { eventId: a.p_event_id, audience: a.p_audience, hoursBefore: a.p_hours_before }; return db.notice; },
    };
    db.client = { rpc: vi.fn(async (name, args) => {
      const refused = name === "save_minutes_pre_event_notice" && refuseStaleSave(db, name, args, () => db.notice && { event_id: db.notice.eventId, audience: db.notice.audience, hours_before: db.notice.hoursBefore, status: "scheduled" });
      return refused ? { data: null, error: refused } : reply(name, args);
    }) };
    const reply = (name, args) => (name === "get_minutes_pre_event_notices" && db.readError ? { data: null, error: db.readError } : answer[name] ? { data: structuredClone(answer[name](args)), error: null } : { data: [], error: null });
    return db;
  }
  async function openNotice(db, onNotice = vi.fn()) {
    show(<InstitutionalRecordsPanel timeZone="America/New_York" client={db.client} canStaff onNotice={onNotice} />);
    fireEvent.click(await screen.findByRole("button", { name: t("en", db.notice ? "preEvent.change" : "preEvent.add") }));
    await screen.findByRole("dialog");
    return form("hoursBefore");
  }
  const NOTICE = { eventId: "ev1", audience: "all_members", hoursBefore: 24, updatedAt: "2026-12-24T10:00:00.000001Z" };
  const NOTICE_STEWARDS = { ...NOTICE, audience: "stewards_only" };

  it.each([["lost", "48", "48"], ["lost", "48", "72"], ["late", "48", "48"], ["late", "48", "72"]])("own save, %s answer, %s then %s hours: is theirs, not somebody else's", async (how, one, two) => {
    const db = minutes(NOTICE);
    const edit = await openNotice(db);
    loseFirstSave(db, ["save_minutes_pre_event_notice"], how);
    type(edit, "hoursBefore", one); fireEvent.submit(edit); await rest();
    type(edit, "hoursBefore", two); fireEvent.submit(edit); await rest();
    if (how === "late" && document.body.textContent.includes("This changed after your last save")) { fireEvent.submit(edit); await rest(); }
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(db.notice.hoursBefore).toBe(Number(two));
  });

  it("one whose meeting is gone goes to the meeting the person has already chosen", async () => {
    const db = minutes(NOTICE);
    const edit = await openNotice(db);
    db.gone = "ev1";
    type(edit, "eventId", "ev2");
    fireEvent.submit(edit);
    await waitFor(() => expect(db.writes).toEqual([expect.objectContaining({ p_event_id: "ev2" })]));
  });
});

describe("the same field changed by somebody else", () => {
  it("committee: stops, says what is saved now, and lets the person save again", async () => {
    const db = database();
    const edit = await openCommittee(db);
    // Both change the end date; the colleague's is saved first.
    db.committee.ends_on = "2026-12-31";
    type(edit, "ends", "2027-03-31");
    fireEvent.submit(edit);
    expect(await screen.findByText("Nothing was saved, because someone else changed this first. Check it and save again.")).toHaveAttribute("role", "alert");
    expect(edit).toHaveTextContent("Someone else changed “Ends (optional)” while you had this open. It is now “Dec 31, 2026”. Your version is still here and is not saved. If you save it, it replaces theirs.");
    expect(db.writes).toEqual([]);
    expect(edit.elements.namedItem("ends")).toHaveValue("2027-03-31");
    expect(edit.elements.namedItem("ends")).toHaveAccessibleDescription(expect.stringContaining("Dec 31, 2026"));
    ahead += 1001;
    fireEvent.submit(edit);
    await waitFor(() => expect(db.committee.ends_on).toBe("2027-03-31"));
  });

  it("space: says who can see it now, in Spanish", async () => {
    const db = database();
    const edit = hub(db, "spaces", { lang: "es" });
    db.space.visibility = "private";
    type(edit, "visibility", "staff");
    fireEvent.submit(edit);
    expect(await screen.findByText(`Otra persona cambió «${t("es", "hub.visibility")}» mientras tenías esto abierto. Ahora es «${t("es", "hub.visibility.private")}». Tu versión sigue aquí y no está guardada. Si la guardas, reemplaza la suya.`)).toBeInTheDocument();
    expect(db.space.visibility).toBe("private");
    expect(db.writes).toEqual([]);
  });

  it.each(["hub", "office"])("%s document: opens a long newer text on request and keeps what was typed", async (where) => {
    const db = database();
    const edit = where === "hub" ? hub(db, "library") : await openOffice(db);
    db.document.body = "First line\nSecond line";
    type(edit, "body", "My text");
    fireEvent.submit(edit);
    const opener = await within(edit).findByText("Show what is saved now");
    expect(opener.closest("details")).toHaveTextContent("First line Second line");
    expect(edit.elements.namedItem("body")).toHaveValue("My text");
    expect(db.writes).toEqual([]);
    await settle();
    fireEvent.submit(edit);
    await waitFor(() => expect(db.document.body).toBe("My text"));
  });
});

describe("a stored row that cannot be read", () => {
  it.each([
    ["committee", (db) => openCommittee(db), "purpose"],
    ["steward settings", (db) => openPolicy(db), "breadth"],
    ["space", (db) => hub(db, "spaces"), "name"],
    ["hub document", (db) => hub(db, "library"), "title"],
    ["office document", (db) => openOffice(db), "title"],
  ])("%s: saves nothing, says so and keeps the form", async (_name, open, field) => {
    const db = database();
    const edit = await open(db);
    type(edit, field, field === "breadth" ? "chapter" : "Mine");
    db.readError = LOST;
    fireEvent.submit(edit);
    expect(await screen.findByText("We couldn't check what is saved now, so nothing was saved. Try again.")).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(edit.elements.namedItem(field)).toHaveValue(field === "breadth" ? "chapter" : "Mine");
  });

  it.each([
    ["committee", "committee", (db) => openCommittee(db), "purpose"],
    ["space made private to others", "space", (db) => hub(db, "spaces"), "name"],
    ["document", "document", (db) => hub(db, "library"), "title"],
  ])("%s: one no longer there for this person is not written", async (_name, row, open, field) => {
    const db = database();
    const edit = await open(db);
    db[row] = null;
    type(edit, field, "Mine");
    fireEvent.submit(edit);
    expect(await screen.findByText("This is no longer available to you, so nothing was saved.")).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
  });
});

it("does not take the second half of a double click as a save", async () => {
  const db = database();
  const edit = hub(db, "spaces");
  type(edit, "name", "Bargaining team");
  fireEvent.click(within(edit).getByRole("button", { name: "Save" }), { detail: 2 });
  await settle();
  expect(db.client.from).not.toHaveBeenCalled();
  fireEvent.click(within(edit).getByRole("button", { name: "Save" }), { detail: 1 });
  await waitFor(() => expect(db.space.name).toBe("Bargaining team"));
});

it.each([["hub", "Publish new version"], ["office", "Publish"]])("does not take the second half of a double click as Publish (%s)", async (where, publish) => {
  const db = database();
  if (where === "hub") hub(db, "library"); else await openOffice(db);
  fireEvent.click(screen.getByRole("button", { name: publish }), { detail: 2 });
  await settle();
  expect(db.client.from).not.toHaveBeenCalled();
  expect(db.writes).toEqual([]);
});

describe("a save stopped after its form was closed", () => {
  it("hub document: a stopped Publish does not speak of the form, and an open form says it only there", async () => {
    const db = database();
    const onNotice = vi.fn();
    hub(db, "library", { onNotice });
    db.document.body = "New body";
    press("Publish new version");
    await screen.findByText(/The newer text is in the form now/);
    expect(onNotice).not.toHaveBeenCalled();
    await settle();
    db.document.body = "Newer body";
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    press("Publish new version");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => { release(); });
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith("Bylaws: Someone else changed this while you had it open, so nothing was saved or published. Open it again to see what is saved now.", null, { failure: true }));
    expect(db.writes).toEqual([]);
  });

  it.each([["space", "spaces", "Bargaining"], ["document", "library", "Bylaws"]])("hub %s: is told where the person is now", async (row, tab, name) => {
    const db = database();
    const onNotice = vi.fn();
    const edit = hub(db, tab, { onNotice });
    const field = row === "space" ? "name" : "title";
    db[row][field] = "Theirs";
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    type(edit, field, "Mine");
    fireEvent.submit(edit);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => { release(); });
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(`${name}: Nothing was saved, because someone else changed this first. Check it and save again.`, null, { failure: true }));
    expect(db.writes).toEqual([]);
  });

  it.each([["committee", openCommittee, "purpose", "Safety"], ["office document", openOffice, "summary", "Bylaws"]])("%s: is told when the page was left", async (kind, open, field, name) => {
    const db = database();
    const onNotice = vi.fn();
    const edit = await open(db, onNotice);
    if (kind === "committee") db.committee.purpose = "Theirs"; else db.document.summary = "Theirs";
    type(edit, field, "Mine");
    fireEvent.submit(edit);
    cleanup();
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(`${name}: Nothing was saved, because someone else changed this first. Check it and save again.`, null, { failure: true }));
    expect(db.writes).toEqual([]);
  });
});

it("gives the live Product hub both reads", () => {
  const app = readFileSync("src/App.jsx", "utf8");
  expect(app).toContain("onLoadSpace={demoActive ? null : (id) => readChapterSpace(sessionDataClient, id)}");
  expect(app).toMatch(/replyThreadsClient=\{replyThreadsClient\}\s+onNotice=\{pageNotice\}/u);
  expect(app).toContain("onLoadDocument={demoActive ? null : (id) => readChapterDocument(sessionDataClient, id)}");
});

it("steward settings: a change made and then changed back says which way the box is", async () => {
  const db = database();
  const edit = await openPolicy(db);
  // This person turns it off, and so does a colleague; then this person turns it on again.
  fireEvent.click(edit.elements.namedItem("grievances"));
  db.policy.steward_grievances = false;
  type(edit, "breadth", "chapter");
  db.policy.steward_breadth = "chapter";
  db.readError = LOST;
  fireEvent.submit(edit);
  await screen.findByText(/We couldn't check/);
  db.readError = null;
  fireEvent.click(edit.elements.namedItem("grievances"));
  ahead += 1001;
  fireEvent.submit(edit);
  await waitFor(() => expect(db.writes).toEqual(["set_chapter_access_policy"]));
  // On again is what was stored when the form opened, so it is no change of
  // theirs: the colleague's off stays.
  expect(db.policy.steward_grievances).toBe(false);
});

describe("the person's own save whose answer was lost", () => {
  const forms = [
    ["committee", (db) => openCommittee(db), "purpose", "Weekly inspections", "Daily inspections", ["save_chapter_committee"], (db) => db.committee.purpose],
    ["steward settings", (db) => openPolicy(db), "breadth", "chapter", "local", ["set_chapter_access_policy"], (db) => db.policy.steward_breadth],
    ["space", (db) => hub(db, "spaces"), "name", "Bargaining team", "Bargaining committee", ["update_chapter_space_content"], (db) => db.space.name],
    ["hub document", (db) => hub(db, "library"), "title", "Bylaws 2027", "Bylaws 2028", ["update_chapter_document_content"], (db) => db.document.title],
    ["office document", (db) => openOffice(db), "title", "Bylaws 2027", "Bylaws 2028", ["update_chapter_document_content"], (db) => db.document.title],
  ];
  // The form as the page shows it now: the settings are read again after a save
  // without an answer, and their form is built from them.
  const shown = (edit, field) => (edit.isConnected ? edit : form(field));
  const cases = forms.flatMap((form) => LOST_ANSWERS.flatMap((how) => [[form[0], how, "the same text", form], [form[0], how, "one more edit", form]]))
    // The settings page has read again by then and shows the value from before a
    // late save, so choosing that value is no edit; the grievances tests below are.
    .filter(([name, how, what]) => !(name === "steward settings" && how === "late" && what === "one more edit"));
  it.each(cases)("%s, %s answer, %s: is theirs, not somebody else's", async (_name, how, what, [, open, field, value, more, functions, stored]) => {
    const db = database();
    const edit = await open(db);
    loseFirstSave(db, functions, how);
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(db.client.rpc.mock.calls.filter(([name]) => functions.includes(name))).toHaveLength(1));
    await rest();
    type(shown(edit, field), field, what === "one more edit" ? more : value);
    fireEvent.submit(shown(edit, field));
    await waitFor(() => expect(db.client.rpc.mock.calls.filter(([name]) => functions.includes(name)).length).toBeGreaterThan(1)).catch(() => {});
    await rest();
    // Refused in the gap: said without naming anybody, and the next press saves.
    if (how === "late" && document.body.textContent.includes("This changed after your last save")) { await settle(); fireEvent.submit(shown(edit, field)); await rest(); }
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(stored(db)).toBe(what === "one more edit" ? more : value);
  });

  it.each(forms.filter(([name]) => name !== "steward settings").flatMap((form) => [[...form, "Their words"], [...form, form[3].replace(/./g, "x")]]))("%s: a colleague's change between the two presses is still told", async (name, open, field, value, _more, functions, stored, theirs) => {
    const db = database();
    const edit = await open(db);
    loseFirstSave(db, functions, "lost");
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(value));
    await rest();
    const row = (db, name) => ({ committee: db.committee, "steward settings": db.policy, space: db.space })[name] ?? db.document;
    Object.assign(row(db, name), { [field]: theirs, ...("version" in row(db, name) ? { version: 9 } : {}) });
    fireEvent.submit(edit);
    await rest();
    expect(document.body.textContent).toMatch(/[Ss]omeone else/);
    expect(stored(db)).toBe(theirs);
  });

  // Told, they chose their own words, and that save is stored without an answer.
  // The warning was about the colleague's words, which are gone.
  it.each(forms.filter(([name]) => name !== "steward settings"))("%s: after a stop and then a lost answer, the person's own words are not called somebody else's", async (name, open, field, value, more, functions, stored) => {
    const db = database();
    const edit = await open(db);
    const row = ({ committee: db.committee, space: db.space })[name] ?? db.document;
    Object.assign(row, { [field]: "Their words", ...("version" in row ? { version: 9 } : {}) });
    type(edit, field, value);
    fireEvent.submit(edit);
    await rest();
    expect(document.body.textContent).toMatch(/It is now “Their words”/);
    expect(stored(db)).toBe("Their words");
    await settle();
    loseFirstSave(db, functions, "lost");
    fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(value));
    await rest();
    type(edit, field, more);
    // The next press has read their own words and is still being sent.
    const real = db.client.rpc.getMockImplementation();
    db.client.rpc.mockImplementation((called, args) => (functions.includes(called) ? new Promise(() => {}) : real(called, args)));
    await settle();
    fireEvent.submit(edit);
    await rest();
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(stored(db)).toBe(value);
  });

  it.each([["hub", "Publish new version"], ["office", "Publish"], ["hub", "Archive"], ["office", "Archive"]])("%s document: %s pressed again after a lost answer", async (where, action) => {
    const db = database();
    if (where === "hub") hub(db, "library"); else await openOffice(db);
    loseFirstSave(db, ["update_chapter_document_content"], "lost");
    const go = () => { press(action); const confirm = screen.queryByRole("button", { name: /^Confirm/ }); if (confirm) fireEvent.click(confirm); };
    go(); await rest();
    const button = screen.queryByRole("button", { name: action }) ?? screen.queryByRole("button", { name: /^Confirm/ });
    if (button) { fireEvent.click(button); const confirm = screen.queryByRole("button", { name: /^Confirm/ }); if (confirm && confirm !== button) fireEvent.click(confirm); }
    await rest();
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(db.document.status).toBe(action === "Archive" ? "archived" : "published");
  });

  it("space: Archive pressed again after a lost answer", async () => {
    const db = database();
    hub(db, "spaces");
    loseFirstSave(db, ["update_chapter_space_content"], "lost");
    press("Archive"); press("Confirm archive"); await rest();
    press("Confirm archive"); await rest();
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(db.space.archived_at).not.toBeNull();
  });

  it.each([["en", "This space is archived now, so nothing was saved. Restore it from Archived spaces to change it."], ["es", "Este espacio ya está archivado, así que no se guardó nada. Restáuralo desde Espacios archivados para cambiarlo."]])("space: their own Archive stands however often Save is pressed after it (%s)", async (lang, said) => {
    const db = database();
    const edit = hub(db, "spaces", { lang });
    loseFirstSave(db, ["update_chapter_space_content"], "lost");
    press(t(lang, "hub.archive")); press(t(lang, "hub.confirmArchive")); await rest();
    type(edit, "name", "Bargaining team");
    for (let again = 0; again < 3; again += 1) { fireEvent.submit(edit); await rest(); expect(edit).toHaveTextContent(said); }
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else|[Oo]tra persona/);
    expect(db.space).toMatchObject({ name: "Bargaining", archived_at: "2026-12-24T12:00:00Z" });
  });

  it("space: one a colleague archived after another lost save is still theirs", async () => {
    const db = database();
    const edit = hub(db, "spaces");
    loseFirstSave(db, ["update_chapter_space_content"], "lost");
    type(edit, "name", "Bargaining team"); fireEvent.submit(edit); await rest();
    db.space.archived_at = "2026-12-24T11:00:00Z";
    fireEvent.submit(edit);
    expect(await screen.findByText(/^Someone else archived this space/)).toHaveAttribute("role", "alert");
    expect(db.space.archived_at).toBe("2026-12-24T11:00:00Z");
  });

  it.each([["hub", "Publish new version"], ["office", "Publish"]])("%s document: publishing a published one again, unchanged, is sent again when the first request never arrived", async (where, publish) => {
    const db = database();
    Object.assign(db.document, { status: "published", updated_at: "2026-12-24T10:00:00.000001Z" });
    if (where === "hub") hub(db, "library"); else await openOffice(db);
    loseFirstSave(db, ["update_chapter_document_content"], "never");
    press(publish); await rest();
    expect(db.writes).toEqual([]);
    press(publish);
    await waitFor(() => expect(db.writes).toEqual(["update_chapter_document_content"]));
  });

  it.each([["hub", "Publish new version"], ["office", "Publish"]])("%s document: published again, unchanged, with a lost answer: one new version, not two", async (where, publish) => {
    const db = database();
    Object.assign(db.document, { status: "published", updated_at: "2026-12-24T10:00:00.000001Z" });
    if (where === "hub") hub(db, "library"); else await openOffice(db);
    loseFirstSave(db, ["update_chapter_document_content"], "lost");
    press(publish); await rest();
    db.document.updated_at = "2026-12-24T10:05:00.000001Z";
    press(publish); await rest();
    expect(db.writes).toEqual(["update_chapter_document_content"]);
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
  });

  // What a save only carried along is not the person's own.
  it.each(["Bargaining team", "Bargaining crew"])("space: a colleague's new name is told after an Archive that never arrived (%s)", async (next) => {
    const db = database();
    const edit = hub(db, "spaces");
    type(edit, "name", "Bargaining team"); db.space.name = "Their name";
    loseFirstSave(db, ["update_chapter_space_content"], "never");
    press("Archive"); press("Confirm archive"); await rest();
    type(edit, "name", next); fireEvent.submit(edit); await rest();
    expect(edit).toHaveTextContent("Someone else changed “Name” while you had this open. It is now “Their name”.");
    expect(edit.elements.namedItem("name")).toHaveValue(next);
    expect(db.writes).toEqual([]);
  });

  it("office document: text a lost save carried along is told before it is published from the form opened again", async () => {
    const db = database();
    const edit = await openOffice(db);
    Object.assign(db.document, { body: "Their words", visibility: "staff" });
    loseFirstSave(db, ["update_chapter_document_content"], "lost");
    type(edit, "title", "Bylaws 2027"); fireEvent.submit(edit); await rest();
    expect(db.document).toMatchObject({ title: "Bylaws 2027", body: "Their words" });
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel" }).at(-1)); await rest();
    fireEvent.click(screen.getAllByRole("button", { name: "Edit document" }).at(-1)); await rest();
    press("Publish"); await rest();
    expect(document.body).toHaveTextContent("Someone else changed the text and who can read it while you had this open, so nothing was published. The newer text is in the form now. Once published, only staff can read it. Check both and publish again.");
    expect(db.document.status).toBe("draft");
  });

  it.each([["hub", "Publish new version"], ["office", "Publish"]])("%s document: published once, however often a repeat gets no answer", async (where, publish) => {
    const db = database();
    db.document.updated_at = "2026-12-24T10:00:00.000001Z";
    const edit = where === "hub" ? hub(db, "library") : await openOffice(db);
    loseFirstSave(db, ["update_chapter_document_content"], "lost");
    type(edit, "title", "Bylaws 2027");
    press(publish); await rest();
    db.document.updated_at = "2026-12-24T10:05:00.000001Z";
    // The repeat reads twice: before the save, and instead of it.
    const real = db.client.from.getMockImplementation();
    let reads = 0;
    db.client.from.mockImplementation((table) => { reads += 1; if (reads === 2) return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "TypeError: Failed to fetch", code: "" } }) }) }) }; return real(table); });
    press(publish); await rest();
    expect(reads).toBe(2);
    if (screen.queryByRole("button", { name: publish })) press(publish);
    await rest();
    expect(db.writes).toEqual(["update_chapter_document_content"]);
  });

  // Nothing was sent by that press, so the earlier save is still theirs.
  it.each(forms.filter(([name]) => name !== "steward settings"))("%s: a sign-in refusal of the read in between does not forget it", async (_name, open, field, value, more, functions, stored) => {
    const db = database();
    const edit = await open(db);
    loseFirstSave(db, functions, "lost");
    type(edit, field, value); fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(value));
    await rest();
    db.readError = { code: "42501", message: "authentication required" };
    fireEvent.submit(edit); await rest();
    db.readError = null;
    type(edit, field, more); fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(more));
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
  });

  // The settings page has read again after the lost answer and shows their value
  // as saved. A change after that is somebody else's, and is kept.
  it("steward settings: changed back after the page showed it as saved", async () => {
    const db = database();
    await openPolicy(db);
    loseFirstSave(db, ["set_chapter_access_policy"], "lost");
    type(form("breadth"), "breadth", "chapter"); fireEvent.submit(form("breadth")); await rest();
    expect(form("breadth").elements.namedItem("breadth")).toHaveValue("chapter");
    db.policy.steward_breadth = "local";
    fireEvent.click(form("breadth").elements.namedItem("grievances")); fireEvent.submit(form("breadth")); await rest();
    expect(document.body.textContent).toMatch(/Someone else changed .*That change was kept/);
    expect(db.policy).toEqual({ steward_grievances: false, steward_breadth: "local" });
  });

  it.each(forms.filter(([name]) => name !== "steward settings"))("%s: one that arrived and was changed back is not repeated without saying so", async (name, open, field, value, _more, functions, stored) => {
    const db = database();
    const row = (db, name) => ({ committee: db.committee, "steward settings": db.policy, space: db.space })[name] ?? db.document;
    const before = stored(db);
    row(db, name).updated_at = "2026-12-24T10:00:00.000001Z";
    const edit = await open(db);
    loseFirstSave(db, functions, "lost");
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(value));
    await rest();
    // A colleague puts it back; only the time or the version of the item tells.
    const back = Object.keys(row(db, name)).find((key) => row(db, name)[key] === value);
    Object.assign(row(db, name), { [back]: before, updated_at: "2026-12-24T10:05:00.000001Z" });
    type(shown(edit, field), field, value);
    fireEvent.submit(shown(edit, field));
    await rest();
    expect(document.body.textContent).toMatch(/This changed after your last save/);
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(stored(db)).toBe(before);
    // Told once, the person decides.
    await settle();
    fireEvent.submit(shown(edit, field));
    await waitFor(() => expect(stored(db)).toBe(value));
  });

  // The person closes the form after the lost answer and opens it again, from a
  // page that still shows the copy of before.
  const reopened = {
    committee: { open: openCommittee, close: "Cancel", again: "Edit committee", other: ["name", "Safety and health"], functions: ["save_chapter_committee"], field: ["purpose", "Weekly inspections"], row: (db) => db.committee, column: "purpose" },
    space: { open: (db) => hub(db, "spaces"), close: "Close", again: t("en", "hub.edit"), other: ["name", "Bargaining team"], functions: ["update_chapter_space_content"], field: ["description", "New text"], row: (db) => db.space, column: "description" },
    "hub document": { open: (db) => hub(db, "library"), close: "Close", again: t("en", "hub.edit"), other: ["title", "Bylaws 2027"], functions: ["update_chapter_document_content"], field: ["summary", "New summary"], row: (db) => db.document, column: "summary" },
    "office document": { open: openOffice, close: "Cancel", again: "Edit document", other: ["title", "Bylaws 2027"], functions: ["update_chapter_document_content"], field: ["summary", "New summary"], row: (db) => db.document, column: "summary" },
  };
  it.each(Object.entries(reopened))("%s: closed and opened again, their save stays and nobody is named", async (_name, item) => {
    const db = database();
    const onNotice = vi.fn();
    const edit = await item.open(db, item.open === openCommittee || item.open === openOffice ? onNotice : undefined);
    loseFirstSave(db, item.functions, "lost");
    type(edit, ...item.field); fireEvent.submit(edit); await rest();
    fireEvent.click(screen.getAllByRole("button", { name: item.close }).at(-1)); await settle();
    if (item.close === "Close") await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    if (_name === "hub document") fireEvent.click(screen.getByRole("button", { name: /^Bylaws/ }));
    fireEvent.click(screen.getAllByRole("button", { name: item.again }).at(-1)); await settle();
    const again = form(item.field[0]);
    type(again, ...item.other); fireEvent.submit(again); await rest();
    expect(item.row(db)[item.other[0]]).toBe(item.other[1]);
    expect(item.row(db)[item.column]).toBe(item.field[1]);
    expect(`${document.body.textContent} ${JSON.stringify(onNotice.mock.calls)}`).not.toMatch(/[Ss]omeone else/);
  });

  it.each(["", "chapter"])("steward settings: the list is read again after a lost answer, and a first save that lands then is not somebody else's (%s)", async () => {
    const db = database();
    await openPolicy(db);
    loseFirstSave(db, ["set_chapter_access_policy"], "late");
    type(form("breadth"), "breadth", "chapter"); fireEvent.submit(form("breadth")); await rest();
    // It arrives after the page has read the list again.
    db.policy.steward_breadth = "chapter";
    fireEvent.click(form("breadth").elements.namedItem("grievances")); fireEvent.submit(form("breadth")); await rest();
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(db.policy).toEqual({ steward_grievances: false, steward_breadth: "chapter" });
  });
});
