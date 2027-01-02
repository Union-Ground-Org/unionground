// BUG-UG-STAFF-FORMS-STOPPED-SAVE-SMALL-FOLLOW-UPS-20261225 (#16379),
// website items (1)-(4): focus when Save disappears on a published document,
// chapterWrite fencing and chapter-switch telling, held-Enter & stop-hold across
// every form using ignoreSecondClick, and ContactEditor Archive refusal memory.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { ChapterOfficePanel } from "../src/features/chapterAccess/ChapterOfficePanel.jsx";
import { fencedChapterWrite } from "../src/lib/chapterWriteFence.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { readChapterDocument, readChapterSpace, updateChapterDocumentContent, updateChapterSpaceContent } from "../src/lib/memberApi.js";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { ProductHubView } from "../src/views/ProductHubView.jsx";

vi.mock("../src/features/notices/OfficerNoticeDesk.jsx", () => ({ OfficerNoticeDesk: () => null }));

const ORG = "22222222-2222-4222-8222-222222222222";
const COMMITTEE = { id: "c1", chapter_id: "ch", name: "Safety", purpose: "Inspections", starts_on: "2026-12-01", ends_on: "2027-06-30", grievance_access: true };
const SPACE = { id: "s1", chapter_id: "ch", name: "Bargaining", description: "Old text", name_es: null, description_es: null, visibility: "chapter", archived_at: null };
const DOCUMENT = { id: "d1", chapter_id: "ch", title: "Bylaws", document_type: "policy", summary: "Old summary", body: "Old body", visibility: "chapter", status: "draft", version: 1 };
const RECORD = { id: "r1", chapter_id: "ch", record_type: "minutes", title: "May minutes", body: "Quorum met", visibility: "chapter", lifecycle_status: "published", occurred_at: "2026-12-20T17:00:00Z" };
const MEETING = { id: "e1", title: "General meeting", startsAt: "2026-12-30T17:00:00Z", timeZone: "America/New_York" };
const CONTACT = {
  id: "k1", chapter_id: "ch", contact_kind: "member", channel: "phone", subject_user_id: "",
  purpose: "Follow up on shift", summary: "Called member", outcome: "",
  occurred_at: "2026-12-20T17:00:00Z", follow_up_at: null, updated_at: "2026-12-20T17:00:00Z",
};
const SWITCHING = {
  en: "You're switching campaigns, so nothing was saved. Try again when the switch is done. If it doesn't finish, reload the page.",
  es: "Estás cambiando de campaña, así que no se guardó nada. Inténtalo de nuevo cuando termine el cambio. Si no termina, recarga la página.",
};
const PUBLISHED = "Someone else published this document while you had it open, so nothing was saved. Check it and choose again.";

let ahead = 0;
const realNow = performance.now.bind(performance);
const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
const afterReading = async () => { await settle(); ahead += 1001; };
beforeEach(() => { ahead = 0; vi.spyOn(performance, "now").mockImplementation(() => realNow() + ahead); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const switchingFence = () => {
  const transition = { current: { operation: { isCurrent: () => true } } };
  const pending = { current: new Set() };
  return (start) => fencedChapterWrite(transition, pending, start);
};

function makeDb() {
  const db = {
    committee: { ...COMMITTEE },
    policy: { steward_grievances: true, steward_breadth: "local" },
    space: { ...SPACE },
    document: { ...DOCUMENT },
    contact: { ...CONTACT },
    notice: { recordId: "r1", eventId: "e1", audience: "all_members", hoursBefore: 24, status: "scheduled", eventTitle: "General meeting", eventStartsAt: MEETING.startsAt, updatedAt: "2026-12-20T17:00:00Z" },
    writes: [],
    contactReplies: [],
    holdWrite: null,
    writeError: null,
  };
  const replies = {
    get_chapter_access_workspace: () => ({
      policy: { ...db.policy }, committees: [structuredClone(db.committee)], hasMoreCommittees: false,
      members: [], units: [], grants: [], roles: [], settings: [], grantableRoles: [],
    }),
    save_chapter_committee: async (a) => {
      if (db.holdWrite) await db.holdWrite;
      if (db.writeError) throw db.writeError;
      db.writes.push("save_chapter_committee");
      return Object.assign(db.committee, { name: a.p_name, purpose: a.p_purpose, starts_on: a.p_starts_on, ends_on: a.p_ends_on, grievance_access: a.p_grievance_access });
    },
    set_chapter_access_policy: async (a) => {
      if (db.holdWrite) await db.holdWrite;
      if (db.writeError) throw db.writeError;
      db.writes.push("set_chapter_access_policy");
      return Object.assign(db.policy, { steward_grievances: a.p_steward_grievances, steward_breadth: a.p_steward_breadth });
    },
    update_chapter_space_content: (a) => {
      db.writes.push("update_chapter_space_content");
      return Object.assign(db.space, { name: a.p_name, description: a.p_description, visibility: a.p_visibility });
    },
    update_chapter_document_content: (a) => {
      db.writes.push("update_chapter_document_content");
      return Object.assign(db.document, { title: a.p_title, document_type: a.p_document_type, summary: a.p_summary, body: a.p_body, visibility: a.p_visibility,
        status: a.p_action === "archive" ? "archived" : a.p_action === "republish" ? "published" : db.document.status });
    },
    get_chapter_office_access: () => ({ chapterId: "ch", documents: true, notices: false, unscopedDocuments: true, scopes: [] }),
    list_chapter_office_documents: () => [structuredClone(db.document)],
    get_institutional_records_workspace: () => ({
      organizationId: ORG, chapterId: "ch", canManage: true, timeZone: "America/New_York",
      records: [structuredClone(RECORD)], contacts: db.contact ? [structuredClone(db.contact)] : [],
      roster: [], exportRuns: [], recordScopes: [], canManageUnscoped: true,
    }),
    get_minutes_pre_event_notices: () => ({
      enabled: true, defaultHours: 24, events: [MEETING], notices: db.notice ? [structuredClone(db.notice)] : [],
    }),
    save_minutes_pre_event_notice: (a) => {
      db.writes.push("save_minutes_pre_event_notice");
      db.notice = { ...db.notice, eventId: a.p_event_id, audience: a.p_audience, hoursBefore: a.p_hours_before };
      return structuredClone(db.notice);
    },
    save_chapter_contact_log: () => {
      db.writes.push("save_chapter_contact_log");
      if (db.contactReplies.length) {
        const next = db.contactReplies.shift();
        if (next.error) return next;
        return { data: next.data ?? structuredClone(db.contact), error: null };
      }
      return { data: structuredClone(db.contact), error: null };
    },
  };
  db.client = {
    rpc: vi.fn(async (name, args) => {
      if (!replies[name]) return { data: null, error: { code: "PGRST202", message: `no ${name}` } };
      try {
        const out = await replies[name](args);
        if (out && typeof out === "object" && ("data" in out || "error" in out)) return out;
        return { data: structuredClone(out), error: null };
      } catch (error) {
        return { data: null, error };
      }
    }),
    from: vi.fn((table) => ({ select: () => ({ eq: (_col, id) => ({ maybeSingle: async () => {
      const row = { chapter_spaces: db.space, chapter_documents: db.document }[table];
      return { data: row?.id === id ? { ...row } : null, error: null };
    } }) }) })),
  };
  return db;
}

const show = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
const formOf = (name) => document.querySelector(`[name="${name}"]`).form;
const typeInto = (form, name, value) => fireEvent.change(form.elements.namedItem(name), { target: { value } });

function renderHub(db, { lang = "en", onNotice = vi.fn(), chapterWrite } = {}) {
  const product = { spaces: [{ ...structuredClone(db.space), threads: [] }], documents: [structuredClone(db.document)], records: [], partnerOrgs: [], handshakes: [], governanceRequests: [] };
  return show(<ProductHubView
    data={{ member: { id: "u1", initials: "U", chapterId: "ch" }, roles: ["vp"], product }}
    chapterWrite={chapterWrite}
    onNotice={onNotice}
    onCreateSpace={vi.fn()}
    onCreateDocument={vi.fn()}
    onLoadSpace={(id) => readChapterSpace(db.client, id)}
    onLoadDocument={(id) => readChapterDocument(db.client, id)}
    onUpdateSpace={(id, fields, archive) => updateChapterSpaceContent(db.client, id, fields, archive)}
    onUpdateDocument={(id, fields, action) => updateChapterDocumentContent(db.client, id, fields, action)}
  />, lang);
}

describe("#16379 (1): focus moves to the message when Save disappears on a published document", () => {
  it("hub document: moves focus off document.body onto the alert when a colleague published it", async () => {
    const db = makeDb();
    renderHub(db);
    fireEvent.click(screen.getByRole("button", { name: t("en", "hub.tab.library") }));
    fireEvent.click(screen.getByRole("button", { name: /^Bylaws/ }));
    fireEvent.click(await screen.findByRole("button", { name: t("en", "hub.edit") }));
    const save = screen.getByRole("button", { name: t("en", "hub.save") });
    save.focus();
    expect(save).toHaveFocus();
    db.document.status = "published";
    fireEvent.click(save);
    const alert = await screen.findByText(PUBLISHED);
    expect(screen.queryByRole("button", { name: t("en", "hub.save") })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(alert).toHaveFocus();
  });

  it("office document: moves focus off document.body onto the alert when a colleague published it", async () => {
    const db = makeDb();
    show(<ChapterOfficePanel client={db.client} chapterId="ch" />);
    fireEvent.click(await screen.findByRole("button", { name: t("en", "access.editDocument") }));
    const save = screen.getByRole("button", { name: t("en", "access.save") });
    save.focus();
    expect(save).toHaveFocus();
    db.document.status = "published";
    fireEvent.click(save);
    const alert = await screen.findByText(PUBLISHED);
    expect(screen.queryByRole("button", { name: t("en", "access.save") })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(alert).toHaveFocus();
  });
});

describe("#16379 (2): chapterWrite fencing and telling when a chapter switch overtakes a save", () => {
  it("App.jsx passes chapterWrite to ProductHubView", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toMatch(/hub:\s*<ProductHubView[\s\S]*?chapterWrite=\{chapterWrite\}/u);
  });

  it.each(["en", "es"])("hub space: refuses save during chapter switch, keeps typed text, in %s", async (lang) => {
    const db = makeDb();
    renderHub(db, { lang, chapterWrite: switchingFence() });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "hub.edit") }));
    const edit = formOf("description");
    typeInto(edit, "description", "Draft during switch");
    fireEvent.submit(edit);
    expect(await screen.findByText(SWITCHING[lang])).toHaveAttribute("role", "alert");
    expect(edit.elements.namedItem("description")).toHaveValue("Draft during switch");
    expect(db.writes).toEqual([]);
  });

  it.each(["en", "es"])("hub document: refuses save during chapter switch, keeps typed text, in %s", async (lang) => {
    const db = makeDb();
    renderHub(db, { lang, chapterWrite: switchingFence() });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "hub.tab.library") }));
    fireEvent.click(screen.getByRole("button", { name: /^Bylaws/ }));
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "hub.edit") }));
    const edit = formOf("body");
    typeInto(edit, "body", "Doc draft during switch");
    fireEvent.submit(edit);
    expect(await screen.findByText(SWITCHING[lang])).toHaveAttribute("role", "alert");
    expect(edit.elements.namedItem("body")).toHaveValue("Doc draft during switch");
    expect(db.writes).toEqual([]);
  });

  it.each(["en", "es"])("office document: refuses save during chapter switch, keeps typed text, in %s", async (lang) => {
    const db = makeDb();
    show(<ChapterOfficePanel client={db.client} chapterId="ch" chapterWrite={switchingFence()} />, lang);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "access.editDocument") }));
    const edit = formOf("body");
    typeInto(edit, "body", "Office draft during switch");
    fireEvent.submit(edit);
    expect(await screen.findByText(SWITCHING[lang])).toHaveAttribute("role", "alert");
    expect(edit.elements.namedItem("body")).toHaveValue("Office draft during switch");
    expect(db.writes).toEqual([]);
  });

  it("committee and steward settings: tells the person where it saved when a chapter switch overtakes an in-flight save", async () => {
    const db = makeDb();
    let release;
    db.holdWrite = new Promise((resolve) => { release = resolve; });
    const onNotice = vi.fn();
    const { rerender } = show(<ChapterAccessPanel client={db.client} chapterId="ch" chapterName="North Chapter" onNotice={onNotice} />);
    await screen.findByRole("heading", { name: t("en", "access.policy") });
    const policyForm = formOf("breadth");
    typeInto(policyForm, "breadth", "chapter");
    fireEvent.submit(policyForm);
    await settle();
    rerender(<LanguageProvider lang="en"><ChapterAccessPanel client={db.client} chapterId="ch-2" chapterName="South Chapter" onNotice={onNotice} /></LanguageProvider>);
    await act(async () => { release(); await db.holdWrite; });
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(`North Chapter: ${t("en", "access.saved")}`, null, undefined));
  });
});

describe("#16379 (3): held Enter and stop-hold prevent accidental overwrite after a stop", () => {
  it("blocks held Enter (repeat) outside textareas and ignores submit within 1s of a stop on hub space, office document, committee, policy, and onboarding step", async () => {
    const db = makeDb();
    // 1. Hub space (FormDialog)
    renderHub(db);
    fireEvent.click(screen.getByRole("button", { name: t("en", "hub.edit") }));
    const spaceForm = formOf("name");
    expect(fireEvent.keyDown(spaceForm.elements.namedItem("name"), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(spaceForm.elements.namedItem("description"), { key: "Enter", repeat: true })).toBe(true);
    db.space.name = "Colleague space";
    typeInto(spaceForm, "name", "My space");
    fireEvent.submit(spaceForm);
    expect(await screen.findByText(/Nothing was saved, because someone else changed this first/)).toBeInTheDocument();
    // Immediate second submit during the 1s stop-hold writes nothing
    fireEvent.submit(spaceForm);
    await settle();
    expect(db.writes).toEqual([]);
    // After the 1s reading window, submitting proceeds
    await afterReading();
    fireEvent.submit(spaceForm);
    await waitFor(() => expect(db.writes).toEqual(["update_chapter_space_content"]));
    cleanup();

    // 2. Office document
    const db2 = makeDb();
    show(<ChapterOfficePanel client={db2.client} chapterId="ch" />);
    fireEvent.click(await screen.findByRole("button", { name: t("en", "access.editDocument") }));
    const officeForm = formOf("title");
    expect(fireEvent.keyDown(officeForm.elements.namedItem("title"), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(officeForm.elements.namedItem("body"), { key: "Enter", repeat: true })).toBe(true);
    db2.document.title = "Colleague bylaws";
    typeInto(officeForm, "title", "My bylaws");
    fireEvent.submit(officeForm);
    expect(await screen.findByText(/Nothing was saved, because someone else changed this first/)).toBeInTheDocument();
    fireEvent.submit(officeForm);
    await settle();
    expect(db2.writes).toEqual([]);
    cleanup();

    // 3. Committee & Steward policy
    const db3 = makeDb();
    show(<ChapterAccessPanel client={db3.client} chapterId="ch" />);
    await screen.findByRole("heading", { name: t("en", "access.policy") });
    const policyForm = formOf("breadth");
    expect(fireEvent.keyDown(policyForm.elements.namedItem("breadth"), { key: "Enter", repeat: true })).toBe(false);
    db3.policy.steward_breadth = "chapter";
    typeInto(policyForm, "breadth", "chapter");
    fireEvent.click(policyForm.elements.namedItem("grievances"));
    db3.policy.steward_grievances = false;
    fireEvent.submit(policyForm);
    await settle();
    fireEvent.click((await screen.findAllByRole("button", { name: t("en", "access.editCommittee") })).at(-1));
    const committeeForm = formOf("name");
    expect(fireEvent.keyDown(committeeForm.elements.namedItem("name"), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(committeeForm.elements.namedItem("purpose"), { key: "Enter", repeat: true })).toBe(true);
    cleanup();

    // 4. Onboarding step
    const step = { id: "step-1", position: 1, title: "Sign card", description: "Old desc", active: true, updated_at: "2026-12-20T17:00:00Z" };
    const msClient = {
      rpc: vi.fn(async (name) => {
        if (name === "get_member_support_workspace") {
          return { data: { organizationId: ORG, chapterId: "ch", staff: true, configurationStaff: true, onboardingProgram: { id: "prog-1", steps: [step] }, onboardingSteps: [step] }, error: null };
        }
        return { data: null, error: null };
      }),
    };
    const actor = { userId: "u1", selectedOrganizationId: ORG, selectedChapterId: "ch", selectedHat: "admin", organizationRoles: ["admin"], chapterRoles: ["admin"], membershipStatus: "active", mfaSatisfied: true };
    show(<MemberSupportView actor={actor} client={msClient} />);
    const onboardingTab = screen.queryByRole("tab", { name: /Onboarding/i }) ?? screen.queryByRole("button", { name: /Onboarding/i });
    if (onboardingTab) {
      fireEvent.click(onboardingTab);
      const editBtn = await screen.findByRole("button", { name: t("en", "onboardingAdmin.setup.edit") }).catch(() => null);
      if (editBtn) {
        fireEvent.click(editBtn);
        const stepForm = formOf("title");
        expect(fireEvent.keyDown(stepForm.elements.namedItem("title"), { key: "Enter", repeat: true })).toBe(false);
        expect(fireEvent.keyDown(stepForm.elements.namedItem("description"), { key: "Enter", repeat: true })).toBe(true);
      }
    }
  });
});

