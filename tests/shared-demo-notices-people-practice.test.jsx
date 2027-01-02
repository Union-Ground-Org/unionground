//
// (#16055): every visitor of the shared demo signs in as the same person, so a
// notice they send, archive or restore, and anything they change on a People
// list, would stay for every later visitor. Each page answers "Practice only"
// and sends nothing; staff outside the demo keep every write.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ChapterOfficePanel } from "../src/features/chapterAccess/ChapterOfficePanel.jsx";
import { CompassAnswerActions } from "../src/features/compass/CompassAnswerActions.jsx";
import { OfficerNoticeDesk } from "../src/features/notices/OfficerNoticeDesk.jsx";
import { CoordinatorPeopleWorkspace } from "../src/features/organizerPeople/CoordinatorPeopleWorkspace.jsx";
import { OrganizerPeopleSetup } from "../src/features/organizerPeople/OrganizerPeopleSetup.jsx";
import { createCoordinatorPeopleApi, createOrganizerPeopleSetupApi } from "../src/features/organizerPeople/api.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { organizerPeopleT } from "../src/lib/i18n/organizerPeople.js";
import { NOTICE_PRACTICE_WRITES, PEOPLE_PRACTICE_WRITES, withPracticeWrites } from "../src/lib/sharedDemoPractice.js";

const PRACTICE = { en: "Practice only. The demo did not keep this.", es: "Solo para practicar. La demostración no guardó esto." };
const inLanguage = (lang, node) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

afterEach(cleanup);

describe("withPracticeWrites", () => {
  it("refuses the named writes as the server would, keeps the reads and invents nothing", async () => {
    const live = { publish: vi.fn(), archive: vi.fn(), listMine: vi.fn(), actorId: "person" };
    const practice = withPracticeWrites(live, NOTICE_PRACTICE_WRITES);
    for (const name of ["publish", "archive"]) {
      await expect(practice[name]("x"), name).rejects.toMatchObject({ code: "42501", hint: "shared-demo-practice-only" });
      expect(live[name], name).not.toHaveBeenCalled();
    }
    expect(practice).not.toHaveProperty("restore");
    expect(practice.listMine).toBe(live.listMine);
    expect(practice.actorId).toBe("person");
    expect(withPracticeWrites(null, NOTICE_PRACTICE_WRITES)).toBeNull();
  });

  it("names every People routine that is not a read", () => {
    const client = { rpc: vi.fn() };
    const routines = [...Object.keys(createCoordinatorPeopleApi(client)), ...Object.keys(createOrganizerPeopleSetupApi(client))];
    expect(routines.filter((name) => !/^(load|search)/.test(name)).sort()).toEqual([...PEOPLE_PRACTICE_WRITES].sort());
  });
});

describe.each(["en", "es"])("the pages in %s", (lang) => {
  const t = (key, vars) => Object.entries(vars ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, value), catalogue[lang][key]);
  const p = (key, vars) => organizerPeopleT(lang, key, vars);
  const notice = { id: "bc-1", title: "Shift swaps", body: "Ask first", locale: "en", audience: "chapter", publishedAt: "2026-12-01T15:00:00Z", retracted: false, readCount: null, audienceCount: null };

  it("sends, archives and restores no notice", async () => {
    const live = {
      loadAudiences: vi.fn(async () => [{ value: "chapter", kind: "chapter", chapterId: "chapter-a", name: "" }]),
      listMine: vi.fn(async () => ({ notices: [notice], hasMore: false })), listDrafts: vi.fn(async () => []), resolveDraft: vi.fn(),
      publish: vi.fn(), archive: vi.fn(), restore: vi.fn(),
    };
    inLanguage(lang, <OfficerNoticeDesk api={withPracticeWrites(live, NOTICE_PRACTICE_WRITES)} />);
    fireEvent.change(screen.getByLabelText(t("notices.titleLabel")), { target: { value: "My own words" } });
    fireEvent.change(screen.getByLabelText(t("notices.bodyLabel")), { target: { value: "Left for the next visitor" } });
    const post = screen.getByRole("button", { name: t("notices.publish") });
    await waitFor(() => expect(post).toBeEnabled());
    fireEvent.click(post);
    expect(await within(post.closest("form")).findByText(PRACTICE[lang])).toBeVisible();
    expect(screen.getByLabelText(t("notices.titleLabel"))).toHaveValue("My own words");
    fireEvent.change(screen.getByLabelText(t("notices.titleLabel")), { target: { value: "Other words" } });
    expect(screen.queryByText(PRACTICE[lang])).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: t("steward.retractNamed", { title: notice.title }) }));
    fireEvent.click(within(screen.getByTestId("confirm-action")).getByRole("button", { name: t("steward.retractConfirm") }));
    expect(await screen.findByText(PRACTICE[lang])).toBeVisible();
    expect(screen.getByText(notice.title)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: t("notices.archived") }));
    await waitFor(() => expect(live.listMine).toHaveBeenLastCalledWith(null, true));
    fireEvent.click(await screen.findByRole("button", { name: t("notices.restoreNamed", { title: notice.title }) }));
    expect(await screen.findByText(PRACTICE[lang])).toBeVisible();
    for (const name of ["publish", "archive", "restore", "resolveDraft"]) expect(live[name], name).not.toHaveBeenCalled();
  });

  it("posts nothing from the chapter office", async () => {
    const answers = {
      get_chapter_office_access: { chapterId: "chapter-a", notices: true, unscopedNotices: true, coordinatorUnscopedNotices: true, documents: false, scopes: [] },
      list_manageable_member_broadcasts: { notices: [], hasMore: false },
    };
    const rpc = vi.fn(async (name) => ({ data: answers[name] ?? [], error: null }));
    inLanguage(lang, <ChapterOfficePanel client={{ rpc }} chapterId="chapter-a" role="secretary" practice />);
    fireEvent.change(await screen.findByLabelText(t("notices.titleLabel")), { target: { value: "My own words" } });
    fireEvent.change(screen.getByLabelText(t("notices.bodyLabel")), { target: { value: "Left for the next visitor" } });
    const post = screen.getByRole("button", { name: t("notices.publish") });
    await waitFor(() => expect(post).toBeEnabled());
    fireEvent.click(post);
    expect(await screen.findByText(PRACTICE[lang])).toBeVisible();
    expect(rpc.mock.calls.map(([name]) => name).filter((name) => /^(publish|retract|restore)_/.test(name))).toEqual([]);
  });

  it("says so where Compass offers an announcement", async () => {
    const refused = withPracticeWrites({ publish: vi.fn() }, NOTICE_PRACTICE_WRITES);
    inLanguage(lang, <CompassAnswerActions message={{ id: "answer-1", body: "Answer" }} actions={{
      pinnedIds: new Set(), forwardTargets: ["message"], forward: vi.fn(), publishBroadcast: ({ title, body }) => refused.publish(title, body),
    }} />);
    fireEvent.click(screen.getByRole("button", { name: t("compass.actions.draftAnnouncement") }));
    const [title, body] = screen.getAllByRole("textbox");
    fireEvent.change(title, { target: { value: "Title" } });
    fireEvent.change(body, { target: { value: "Words" } });
    fireEvent.submit(title.closest("form"));
    expect(await screen.findByText(PRACTICE[lang])).toBeVisible();
  });

  it("changes nobody on a People list and adds nobody", async () => {
    const live = {
      loadLists: vi.fn(async () => [{ id: "list-1", name: "Check-ins", timeZone: "America/New_York", chapters: [{ value: "north", label: "North" }], stages: [] }]),
      loadPage: vi.fn(async () => ({ people: [{ id: "member-1", name: "Amina Reed", chapter: "North", stageId: null, revision: 1, nextStep: "", needsFollowUp: false }], filterCounts: null, goal: null, nextCursor: null })),
      loadPerson: vi.fn(), loadHistory: vi.fn(), searchCandidates: vi.fn(async () => [{ userId: "member-9", fullName: "Zoe Fictional" }]),
      saveCurrent: vi.fn(), addMember: vi.fn(),
    };
    inLanguage(lang, <CoordinatorPeopleWorkspace api={withPracticeWrites(live, PEOPLE_PRACTICE_WRITES)} scopeKey="demo" />);
    fireEvent.click(await screen.findByRole("button", { name: p("updatePerson", { name: "Amina Reed" }) }));
    fireEvent.change(screen.getByLabelText(p("nextStep")), { target: { value: "Words for the next visitor" } });
    for (const button of ["saveUpdate", "recordContact"]) {
      fireEvent.click(screen.getByRole("button", { name: p(button) }));
      expect((await screen.findByRole("alert")).textContent).toBe(PRACTICE[lang]);
      await waitFor(() => expect(screen.getByRole("button", { name: p(button) })).toBeEnabled());
    }
    expect(screen.getByLabelText(p("nextStep"))).toHaveValue("Words for the next visitor");
    fireEvent.click(screen.getByRole("button", { name: p("cancel") }));

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Zoe" } });
    fireEvent.submit(screen.getByRole("searchbox").closest("form"));
    fireEvent.click(await screen.findByRole("button", { name: p("addMemberButton", { name: "Zoe Fictional" }) }));
    expect((await screen.findByRole("alert")).textContent).toBe(PRACTICE[lang]);
    expect(live.saveCurrent).not.toHaveBeenCalled();
    expect(live.addMember).not.toHaveBeenCalled();
  });

  it("saves no list setup for the demo Admin", async () => {
    const setup = { chapters: [{ id: "north", name: "North", timeZone: "America/New_York" }], lists: [{ id: "list-1", revision: 2, name: "Check-ins", chapterId: "north", stages: [], goal: null }] };
    const live = { loadSetup: vi.fn(async () => setup), loadArchivePolicy: vi.fn(async () => ({ years: 3, confirmed: false, confirmedAt: null })), loadArchiveHold: vi.fn(), searchMembers: vi.fn(),
      saveSetup: vi.fn(), archiveList: vi.fn(), saveArchivePolicy: vi.fn(), setArchiveHold: vi.fn() };
    inLanguage(lang, <OrganizerPeopleSetup api={withPracticeWrites(live, PEOPLE_PRACTICE_WRITES)} scopeKey="demo" />);
    fireEvent.change(await screen.findByLabelText(p("listName")), { target: { value: "Renamed" } });
    fireEvent.submit(screen.getByLabelText(p("listName")).closest("form"));
    expect(await screen.findByText(PRACTICE[lang])).toBeVisible();
    expect(screen.getByLabelText(p("listName"))).toHaveValue("Renamed");
    for (const name of PEOPLE_PRACTICE_WRITES) if (live[name]) expect(live[name], name).not.toHaveBeenCalled();
  });
});
