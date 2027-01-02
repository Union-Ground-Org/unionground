// BUG-UG-WHOLE-ROW-STAFF-FORMS-PUT-OLDER-VALUES-BACK-20261224 (#15730),
// the remaining lines: the Organize hub's record and Compass source, the
// onboarding steps (edit, on and off, order). Each save
// function here replaces the whole row, as the database's does. A colleague
// changes the row while the form is open, and then the form saves.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { fencedChapterWrite } from "../src/lib/chapterWriteFence.js";
import { t } from "../src/lib/i18n.js";
import { readChapterRecord, saveChapterKnowledgeArticle, updateChapterRecordContent } from "../src/lib/memberApi.js";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { refuseStaleSave } from "./helpers/expectedSaves.js";
import { LOST_ANSWERS, loseFirstSave } from "./helpers/ownLostSave.js";

vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const LOST = { code: "57014", message: "statement timeout" };
const ORG = "22222222-2222-4222-8222-222222222222";
const staff = { userId: "11111111-1111-4111-8111-111111111111", selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "admin", organizationRoles: ["admin"], mfaSatisfied: true };
// Each test below answers a stop after reading it (the 1 s stop-hold itself is
// tested in tests/staff-forms-stopped-save-followups.test.jsx).
let ahead = 0;
const realNow = performance.now.bind(performance);
beforeEach(() => { ahead = 0; vi.spyOn(performance, "now").mockImplementation(() => realNow() + ahead); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const settle = () => { ahead += 1001; return act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };
// A save reads, sends and reads again: each step takes a turn of its own.
const rest = async () => { for (let turn = 0; turn < 8; turn += 1) await settle(); };
const type = (form, name, value) => fireEvent.change(form.elements.namedItem(name), { target: { value } });
const press = (name) => { ahead += 1001; return fireEvent.click(screen.getByRole("button", { name })); };

function database() {
  const db = {
    record: { id: "r1", record_type: "decision", title: "Old title", body: "Old body", occurred_at: "2026-12-01T17:00:42.123Z", archived_at: null },
    source: { id: "a1", chapter_id: "ch", kind: "contract", title: "Article 9", article_ref: "Art. 9", body: "Old text", keywords: ["shift"], status: "draft", version: 1, is_sample: false },
    steps: [
      { id: "s1", title: "Welcome", description: "Old text", position: 1, active: true },
      { id: "s2", title: "Union card", description: "Sign it", position: 2, active: true },
      { id: "s3", title: "First meeting", description: "Come along", position: 3, active: true },
    ],
    contact: { id: "k1", contact_kind: "member", channel: "phone", purpose: "Old purpose", summary: "Old summary", outcome: null, occurred_at: "2026-12-01T17:00:42.123Z", follow_up_at: null, subject_user_id: null, case_id: "case-1", task_id: null, archived_at: null },
    readError: null, holdRead: null, writes: [],
  };
  const replies = {
    update_chapter_record_content: (a) => Object.assign(db.record, { record_type: a.p_record_type, title: a.p_title, body: a.p_body, occurred_at: a.p_occurred_at, archived_at: a.p_archive ? "2026-12-24T12:00:00Z" : null }),
    save_chapter_kb_article: (a) => Object.assign(db.source, { kind: a.p_kind, title: a.p_title, article_ref: a.p_article_ref, body: a.p_body, keywords: a.p_keywords, status: a.p_status, version: db.source.version + 1 }),
    save_organization_onboarding_step: (a) => Object.assign(db.steps.find((step) => step.id === a.p_step_id), { title: a.p_title, description: a.p_description, position: a.p_position, active: a.p_active }),
    save_chapter_contact_log: (a) => Object.assign(db.contact, { contact_kind: a.p_contact_kind, channel: a.p_channel, purpose: a.p_purpose, summary: a.p_summary, outcome: a.p_outcome, occurred_at: a.p_occurred_at, follow_up_at: a.p_follow_up_at, subject_user_id: a.p_subject_user_id, case_id: a.p_case_id, archived_at: a.p_archive ? "2026-12-24T12:00:00Z" : null }),
  };
  const reads = {
    list_accessible_knowledge_articles_snapshot: () => [db.source],
    get_institutional_records_workspace: () => ({ organizationId: "o", chapterId: "ch", timeZone: "America/New_York", canManage: true, canContacts: true, records: [], roster: [], contacts: db.contact && !db.contact.archived_at ? [db.contact] : [], handshakes: [], exports: [] }),
    get_member_support_workspace: () => ({ state: "ready", organizationId: ORG, staff: true, emergencyChecklists: [], accommodations: [], accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 },
      hrDirectory: null, hrContacts: [], onboardingPlan: null, onboardingRoster: [], onboardingProgram: db.steps, mentorshipPairs: [], mentorshipDirectory: [] }),
  };
  db.failReads = false;
  const answer = async (data) => { await db.holdRead; return db.readError ? { data: null, error: db.readError } : { data: structuredClone(data()), error: null }; };
  db.client = {
    rpc: vi.fn(async (name, args) => {
      if (replies[name]) {
        const refused = refuseStaleSave(db, name, args, () => ({ save_chapter_kb_article: db.source, save_chapter_contact_log: db.contact })[name] ?? db.steps.find((step) => step.id === args.p_step_id));
        if (refused) return { data: null, error: refused };
        db.writes.push({ name, ...args }); return { data: structuredClone(replies[name](args)), error: null }; }
      if (reads[name]) return db.failReads && name !== "get_member_support_workspace" ? answer(reads[name]) : { data: structuredClone(reads[name]()), error: null };
      return { data: [], error: null };
    }),
    from: vi.fn((table) => ({ select: () => ({ eq: () => (table === "organization_onboarding_steps" ? answer(() => db.steps) : { maybeSingle: () => answer(() => db.record) }) }) })),
  };
  return db;
}

const show = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

function openHub(db, what, { lang = "en", onNotice = vi.fn(), onRetire = vi.fn() } = {}) {
  const article = { id: db.source.id, chapterId: "ch", kind: db.source.kind, title: db.source.title, ref: db.source.article_ref, body: db.source.body, keywords: db.source.keywords, status: db.source.status, version: 1 };
  const product = { spaces: [], documents: [], records: [structuredClone(db.record)], compassKnowledge: [article], partnerOrgs: [], handshakes: [], governanceRequests: [] };
  show(<ProductHubView data={{ member: { id: "u1", initials: "U", chapterId: "ch" }, roles: ["vp"], product }} onNotice={onNotice} knowledgeClient={db.client}
    onCreateRecord={vi.fn()} onLoadRecord={(id) => readChapterRecord(db.client, id)} onUpdateRecord={(id, fields, archive) => updateChapterRecordContent(db.client, id, fields, archive)}
    onSaveKnowledge={(fields) => saveChapterKnowledgeArticle(db.client, fields)} onRetireKnowledge={onRetire} />, lang);
  return what;
}
async function openRecord(db, options = {}) {
  const lang = options.lang ?? "en";
  openHub(db, "record", options);
  press(t(lang, "hub.tab.record"));
  press(t(lang, "hub.edit"));
  return screen.getByRole("dialog").querySelector("form");
}
async function openSource(db, options = {}) {
  openHub(db, "source", options);
  press(t(options.lang ?? "en", "hub.tab.library"));
  fireEvent.click(await screen.findByRole("button", { name: /Article 9/ }));
  db.failReads = true;
  return screen.getByRole("dialog").querySelector("form");
}
async function openSteps(db, { onNotice = vi.fn(), chapterWrite, lang = "en" } = {}) {
  show(<MemberSupportView actor={staff} client={db.client} onNotice={onNotice} chapterWrite={chapterWrite} />, lang);
  fireEvent.click(await screen.findByRole("button", { name: lang === "es" ? "Incorporación" : "Onboarding" }));
  fireEvent.click(screen.getByText(lang === "es" ? "Administrar la incorporación" : "Manage onboarding"));
}

describe("the hub's record", () => {
  it("keeps a colleague's newer text, and the stored time to the millisecond", async () => {
    const db = database();
    const onNotice = vi.fn();
    const edit = await openRecord(db, { onNotice });
    db.record.body = "New body";
    type(edit, "title", "New title");
    fireEvent.submit(edit);
    await waitFor(() => expect(db.record.title).toBe("New title"));
    expect(db.record).toMatchObject({ body: "New body", record_type: "decision", occurred_at: "2026-12-01T17:00:42.123Z", archived_at: null });
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringMatching(/^Changes saved\. Someone else changed .* That change was kept\.$/), null, { stay: true }));
  });

  it.each([["en", "Someone else archived this record while you had it open, so nothing was saved. Restore it to change it."], ["es", "Otra persona archivó este registro mientras lo tenías abierto, así que no se guardó nada. Restáuralo para cambiarlo."]])("one a colleague archived does not come back (%s)", async (lang, said) => {
    const db = database();
    const edit = await openRecord(db, { lang });
    db.record.archived_at = "2026-12-24T11:00:00Z";
    type(edit, "title", "New title");
    fireEvent.submit(edit);
    expect(await screen.findByText(said)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(edit.elements.namedItem("title")).toHaveValue("New title");
  });

  it("does not call the person's own text somebody else's after a stop and then a lost answer", async () => {
    const db = database();
    const edit = await openRecord(db);
    db.record.title = "Theirs";
    type(edit, "title", "Mine");
    fireEvent.submit(edit);
    expect(await screen.findByText(/It is now “Theirs”/)).toBeInTheDocument();
    await settle();
    loseFirstSave(db, ["update_chapter_record_content"], "lost");
    fireEvent.submit(edit);
    await waitFor(() => expect(db.record.title).toBe("Mine"));
    await rest();
    type(edit, "title", "Mine again");
    const real = db.client.rpc.getMockImplementation();
    db.client.rpc.mockImplementation((name, args) => (name === "update_chapter_record_content" ? new Promise(() => {}) : real(name, args)));
    fireEvent.submit(edit);
    await rest();
    expect(edit).not.toHaveTextContent(/[Ss]omeone else/);
  });

  it("archives with the stored text, and stops on the same field until it is saved again", async () => {
    const db = database();
    const edit = await openRecord(db);
    db.record.title = "Theirs";
    type(edit, "title", "Mine");
    fireEvent.submit(edit);
    expect(await screen.findByText(/It is now “Theirs”/)).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    await settle();
    db.record.body = "New body";
    press("Archive"); press("Confirm archive");
    await waitFor(() => expect(db.record.archived_at).not.toBeNull());
    expect(db.record).toMatchObject({ title: "Theirs", body: "New body" });
  });
});

describe("a Compass source", () => {
  it("keeps a colleague's newer text when another field of a draft is saved", async () => {
    const db = database();
    const edit = await openSource(db);
    db.source.body = "New text";
    type(edit, "title", "Article 9, shifts");
    fireEvent.submit(edit);
    await waitFor(() => expect(db.source.title).toBe("Article 9, shifts"));
    expect(db.source).toMatchObject({ body: "New text", status: "draft", article_ref: "Art. 9", keywords: ["shift"] });
  });

  it("does not take the second half of a double click as Save", async () => {
    const db = database();
    const edit = await openSource(db);
    type(edit, "title", "Mine");
    fireEvent.click(within(edit).getByRole("button", { name: "Save draft" }), { detail: 2 });
    await settle();
    expect(db.writes).toEqual([]);
    fireEvent.click(within(edit).getByRole("button", { name: "Save draft" }), { detail: 1 });
    await waitFor(() => expect(db.source.title).toBe("Mine"));
  });

  it("asks to verify again when somebody else changed what would be published", async () => {
    const db = database();
    const edit = await openSource(db);
    type(edit, "status", "published");
    fireEvent.click(within(edit).getByRole("checkbox"));
    db.source.body = "New text";
    fireEvent.submit(edit);
    expect(await screen.findByText(/Someone else changed the text while you had this open, so nothing was published/)).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(edit.elements.namedItem("body")).toHaveValue("New text");
    expect(within(edit).getByRole("checkbox")).not.toBeChecked();
    await settle();
    fireEvent.click(within(edit).getByRole("checkbox"));
    fireEvent.submit(edit);
    await waitFor(() => expect(db.source).toMatchObject({ status: "published", body: "New text" }));
    expect(db.writes.at(-1)).toMatchObject({ p_confirm_verified: true });
  });

  it.each([["retired", "Someone else archived this source"], ["published", "Someone else published this source"]])("one a colleague made %s is not changed back without saying so", async (status, said) => {
    const db = database();
    const edit = await openSource(db);
    db.source.status = status;
    type(edit, "title", "Mine");
    fireEvent.submit(edit);
    expect(await screen.findByText(new RegExp(`^${said} while you had it open, so nothing was saved\\.`))).toHaveAttribute("role", "alert");
    expect(db.writes).toEqual([]);
    expect(db.source.status).toBe(status);
    expect(edit.elements.namedItem("title")).toHaveValue("Mine");
  });

  it("does not publish one archived meanwhile, even when the person had chosen Published", async () => {
    const db = database();
    const edit = await openSource(db);
    type(edit, "status", "published");
    fireEvent.click(within(edit).getByRole("checkbox"));
    db.source.status = "retired";
    fireEvent.submit(edit);
    await screen.findByText(/Someone else archived this source/);
    await settle();
    fireEvent.submit(edit);
    await waitFor(() => expect(db.writes).toHaveLength(1));
    expect(db.writes[0]).toMatchObject({ p_status: "draft", p_confirm_verified: false });
  });

  it("an Archive the server refused is not theirs when a colleague archives it later", async () => {
    vi.stubGlobal("confirm", () => true);
    const db = database();
    const edit = await openSource(db, { onRetire: vi.fn().mockRejectedValue(Object.assign(new Error("not allowed"), { code: "42501" })) });
    press("Archive source"); await rest();
    db.source.status = "retired";
    type(edit, "title", "Article 10"); fireEvent.submit(edit); await rest();
    expect(edit).toHaveTextContent("Someone else archived this source");
    expect(db.writes).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe("the onboarding steps", () => {
  const step = (db, id) => db.steps.find((item) => item.id === id);

  it("one a colleague switched off stays off when its words are edited", async () => {
    const db = database();
    await openSteps(db);
    press("Edit step Welcome");
    const edit = document.querySelector('.onboarding-admin-step input[name="title"]').form;
    Object.assign(step(db, "s1"), { active: false, description: "New text", position: 7 });
    type(edit, "title", "Welcome aboard");
    fireEvent.submit(edit);
    await waitFor(() => expect(step(db, "s1").title).toBe("Welcome aboard"));
    expect(step(db, "s1")).toMatchObject({ active: false, description: "New text", position: 7 });
    expect(await screen.findByText(/^Onboarding step saved\. Someone else changed .*“Shown to workers”.* Those changes were kept\.$/)).toBeInTheDocument();
  });

  it("stops when somebody else changed the same words, and keeps what was typed", async () => {
    const db = database();
    await openSteps(db);
    press("Edit step Welcome");
    const edit = document.querySelector('.onboarding-admin-step input[name="title"]').form;
    step(db, "s1").title = "Theirs";
    type(edit, "title", "Mine");
    fireEvent.submit(edit);
    expect(await screen.findByText(/It is now “Theirs”/)).toBeInTheDocument();
    expect(await screen.findByText("Nothing was saved, because someone else changed this first. Check it and save again.")).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    expect(edit.elements.namedItem("title")).toHaveValue("Mine");
    await settle();
    fireEvent.submit(edit);
    await waitFor(() => expect(step(db, "s1").title).toBe("Mine"));
  });

  it("switching one off or on keeps its newer words and place, and writes nothing when it is so already", async () => {
    const db = database();
    await openSteps(db);
    Object.assign(step(db, "s1"), { description: "New text", position: 9 });
    press("Turn off step Welcome");
    await waitFor(() => expect(step(db, "s1").active).toBe(false));
    expect(step(db, "s1")).toMatchObject({ description: "New text", position: 9 });
    step(db, "s2").active = false;
    await settle();
    press("Turn off step Union card");
    await rest();
    expect(db.writes).toHaveLength(1);
    expect(step(db, "s2").active).toBe(false);
  });

  it("moving one never puts back a colleague's older words or switches a step on again", async () => {
    const db = database();
    await openSteps(db);
    Object.assign(step(db, "s1"), { description: "New text", active: false });
    step(db, "s2").title = "Sign your card";
    press("Move step Union card up");
    await waitFor(() => expect(step(db, "s2").position).toBe(1));
    await waitFor(() => expect(step(db, "s1").position).toBe(2));
    expect(step(db, "s1")).toMatchObject({ description: "New text", active: false });
    expect(step(db, "s2").title).toBe("Sign your card");
  });

  it("moves in the order stored now, and says so when there is nowhere left to move", async () => {
    const db = database();
    await openSteps(db);
    // A colleague has already moved it to the top.
    step(db, "s1").position = 5; step(db, "s2").position = 1;
    press("Move step Union card up");
    expect(await screen.findByText("Someone else changed the order while you had this open, so nothing was moved. Check the list and try again.")).toBeInTheDocument();
    expect(db.writes).toEqual([]);
  });

  it("moves past the neighbour on the page, and past no other", async () => {
    const db = database();
    await openSteps(db);
    // A colleague has already moved Welcome one place down.
    step(db, "s1").position = 2; step(db, "s2").position = 1;
    press("Move step Welcome down");
    expect(await screen.findByText(/^Someone else changed the order/)).toBeInTheDocument();
    expect(db.writes).toEqual([]);
  });

  it("never calls the person's own change of a step somebody else's", async () => {
    const db = database();
    await openSteps(db);
    press("Edit step Welcome");
    const edit = document.querySelector('.onboarding-admin-step input[name="title"]').form;
    expect(edit.elements.namedItem("title")).toHaveFocus();
    // Turning it on or off waits until the form is closed.
    expect(screen.queryByRole("button", { name: "Turn off step Welcome" })).toBeNull();
    press("Move step Welcome down");
    await waitFor(() => expect(step(db, "s1").position).toBe(2));
    await settle();
    type(edit, "title", "Welcome aboard");
    fireEvent.submit(edit);
    expect(await screen.findByText("Onboarding step saved.")).toBeInTheDocument();
    expect(step(db, "s1")).toMatchObject({ title: "Welcome aboard", position: 2 });
  });

  it("a move that cannot be checked leaves an open form and its text alone", async () => {
    const db = database();
    await openSteps(db);
    press("Edit step Welcome");
    const edit = document.querySelector('.onboarding-admin-step input[name="title"]').form;
    type(edit, "title", "Mine");
    db.readError = LOST;
    const loads = () => db.client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace").length;
    const before = loads();
    press("Move step Union card down");
    await screen.findByText("We couldn't check what is saved now, so nothing was saved. Try again.");
    await settle();
    expect(loads()).toBe(before);
    expect(edit.elements.namedItem("title")).toHaveValue("Mine");
    expect(edit).toBeInTheDocument();
  });

  it("holds a switch of organization while an edited step is read and saved", async () => {
    const db = database();
    const pending = { current: new Set() };
    await openSteps(db, { chapterWrite: (start) => fencedChapterWrite({ current: null }, pending, start) });
    press("Edit step Welcome");
    const edit = document.querySelector('.onboarding-admin-step input[name="title"]').form;
    type(edit, "title", "Mine");
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    fireEvent.submit(edit);
    await waitFor(() => expect(pending.current.size).toBe(1));
    const held = [...pending.current];
    await act(async () => { release(); await Promise.allSettled(held); });
    expect(step(db, "s1").title).toBe("Mine");
  });

  it.each([["Turn off step Welcome"], ["Move step Welcome down"]])("saves nothing when the stored steps cannot be read: %s", async (button) => {
    const db = database();
    await openSteps(db);
    db.readError = LOST;
    press(button);
    expect(await screen.findByText("We couldn't check what is saved now, so nothing was saved. Try again.")).toBeInTheDocument();
    expect(db.writes).toEqual([]);
  });

  it("holds a switch of organization for the read and the save together, and says why it refuses during one", async () => {
    const db = database();
    const transition = { current: null };
    const pending = { current: new Set() };
    await openSteps(db, { chapterWrite: (start) => fencedChapterWrite(transition, pending, start) });
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    press("Turn off step Welcome");
    await waitFor(() => expect(pending.current.size).toBe(1));
    let switched = false;
    const change = Promise.allSettled([...pending.current]).then(() => { switched = true; });
    await settle();
    expect(switched).toBe(false);
    await act(async () => { release(); await change; });
    expect(db.writes).toHaveLength(1);
    transition.current = { operation: { isCurrent: () => true } };
    await settle();
    press("Turn off step Union card");
    expect(await screen.findByText("You're switching campaigns, so nothing was saved. Try again when the switch is done. If it doesn't finish, reload the page.")).toBeInTheDocument();
    expect(db.writes).toHaveLength(1);
  });

  it("tells the app, once, when a change is stopped after the page was left", async () => {
    const db = database();
    const onNotice = vi.fn();
    await openSteps(db, { onNotice });
    let release;
    db.holdRead = new Promise((resolve) => { release = resolve; });
    db.readError = LOST;
    press("Turn off step Welcome");
    cleanup();
    await act(async () => { release(); });
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith("Welcome: We couldn't check what is saved now, so nothing was saved. Try again.", null, { failure: true }));
  });
});

it("gives the live Product hub the record's read", () => {
  expect(readFileSync("src/App.jsx", "utf8")).toContain("onLoadRecord={demoActive ? null : (id) => readChapterRecord(sessionDataClient, id)}");
});

// The form has read the stored item, and a colleague changes it before the save arrives.
const STOPPED = "Nothing was saved, because someone else changed this first. Check it and save again.";
describe("a change that lands between a form's read and its save", () => {
  const editStep = async (db) => { await openSteps(db); press("Edit step Welcome"); return document.querySelector(".onboarding-admin-step form"); };
  const forms = [
    ["Guide source", (db) => openSource(db), "title", "Article 10", (db) => db.source, { body: "Their text", version: 2 }],
    ["onboarding step", editStep, "title", "Hello", (db) => db.steps[0], { active: false }],
  ];

  it.each(forms)("%s: is refused by the database, told, and kept by the next save", async (_name, open, field, value, row, theirs) => {
    const db = database();
    const edit = await open(db);
    type(edit, field, value);
    db.inGap = () => Object.assign(row(db), theirs);
    fireEvent.submit(edit);
    expect(await screen.findByText(STOPPED)).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    await settle();
    fireEvent.submit(edit);
    await waitFor(() => expect(row(db)[field]).toBe(value));
    const { version: _version, ...kept } = theirs;
    expect(row(db)).toMatchObject(kept);
  });

  it.each(forms)("%s: still saves on a database without the new check", async (_name, open, field, value, row) => {
    const db = database();
    db.beforeMigration = true;
    const edit = await open(db);
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(row(db)[field]).toBe(value));
  });

  it("onboarding step: a move sees its own first save, and stops when a step changed before it", async () => {
    const db = database();
    await openSteps(db);
    db.inGap = () => { db.steps[0].description = "Their text"; };
    press("Move step Welcome down");
    expect(await screen.findByText("Someone else changed the order while you had this open, so nothing was moved. Check the list and try again.")).toBeInTheDocument();
    expect(db.steps.map((step) => step.position)).toEqual([1, 2, 3]);
    await settle();
    press("Move step Welcome down");
    await waitFor(() => expect(db.steps.map((step) => step.position)).toEqual([2, 1, 3]));
    expect(db.steps[0].description).toBe("Their text");
  });
});

describe("the person's own save whose answer was lost", () => {
  const editStep = async (db) => { await openSteps(db); press("Edit step Welcome"); return document.querySelector(".onboarding-admin-step form"); };
  const forms = [
    ["Guide source", (db) => openSource(db), "title", "Article 10", "Article 11", ["save_chapter_kb_article"], (db) => db.source.title],
    ["onboarding step", editStep, "title", "Hello", "Hello again", ["save_organization_onboarding_step"], (db) => db.steps[0].title],
  ];
  const cases = forms.flatMap((form) => LOST_ANSWERS.flatMap((how) => [[form[0], how, "the same text", form], [form[0], how, "one more edit", form]]));
  it.each(cases)("%s, %s answer, %s: is theirs, not somebody else's", async (_name, how, what, [, open, field, value, more, functions, stored]) => {
    const db = database();
    const edit = await open(db);
    loseFirstSave(db, functions, how);
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(db.client.rpc.mock.calls.filter(([name]) => functions.includes(name))).toHaveLength(1));
    await rest();
    if (what === "one more edit") type(edit, field, more);
    fireEvent.submit(edit);
    await waitFor(() => expect(db.client.rpc.mock.calls.filter(([name]) => functions.includes(name)).length).toBeGreaterThan(1)).catch(() => {});
    await rest();
    // Refused in the gap: said without naming anybody, and the next press saves.
    if (how === "late" && document.body.textContent.includes("This changed after your last save")) { await settle(); fireEvent.submit(edit); await rest(); }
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
    const row = (db, name) => ({ "Guide source": db.source, "onboarding step": db.steps[0] })[name] ?? db.steps[0];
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
    const row = ({ "Guide source": db.source, "onboarding step": db.steps[0] })[name] ?? db.steps[0];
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

  it.each(forms)("%s: one that arrived and was changed back is not repeated without saying so", async (name, open, field, value, _more, functions, stored) => {
    const db = database();
    const row = (db, name) => ({ "Guide source": db.source, "onboarding step": db.steps[0] })[name] ?? db.steps[0];
    const before = stored(db);
    if (!("version" in row(db, name))) row(db, name).updated_at = "2026-12-24T10:00:00.000001Z";
    const edit = await open(db);
    loseFirstSave(db, functions, "lost");
    type(edit, field, value);
    fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(value));
    await rest();
    // A colleague puts it back; only the time or the version of the item tells.
    const back = Object.keys(row(db, name)).find((key) => row(db, name)[key] === value);
    Object.assign(row(db, name), { [back]: before }, "version" in row(db, name) ? { version: 9 } : { updated_at: "2026-12-24T10:05:00.000001Z" });
    fireEvent.submit(edit);
    await rest();
    expect(document.body.textContent).toMatch(/This changed after your last save/);
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(stored(db)).toBe(before);
    // Told once, the person decides.
    await settle();
    fireEvent.submit(edit);
    await waitFor(() => expect(stored(db)).toBe(value));
  });

  it.each(["lost", "late"])("Compass source: published once, with its verification, after a %s answer", async (how) => {
    const db = database();
    const edit = await openSource(db);
    loseFirstSave(db, ["save_chapter_kb_article"], how);
    type(edit, "title", "Article 10");
    type(edit, "status", "published");
    fireEvent.click(edit.querySelector('input[type="checkbox"]'));
    fireEvent.submit(edit); await rest();
    expect(edit.querySelector('input[type="checkbox"]')).toBeChecked();
    fireEvent.submit(edit); await rest();
    expect(document.body.textContent).not.toMatch(/[Ss]omeone else/);
    expect(db.source).toMatchObject({ title: "Article 10", status: "published" });
  });
});
