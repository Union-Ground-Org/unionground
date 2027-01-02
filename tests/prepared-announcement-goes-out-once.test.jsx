// A prepared announcement goes out once (#16067). The database publishes and
// marks it in one step; the second of two people sends nothing and reads who
// used it and when. While the database does not have that step yet, the
// composers work as before. The database half is proven in
// tests/announcement-draft-goes-out-once-db.test.js.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { preparedAnnouncementUsedText } from "../src/components/preparedAnnouncementText.js";
import { OfficerNoticeDesk } from "../src/features/notices/OfficerNoticeDesk.jsx";
import { caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { createChapterAccessApi } from "../src/lib/chapterAccessApi.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { publishNoticeAudience } from "../src/lib/noticeAudience.js";
import { loadPreparedAnnouncement, preparedAnnouncementUsed } from "../src/lib/preparedAnnouncement.js";
import { StewardView } from "../src/views/StewardView.jsx";

afterEach(() => { cleanup(); vi.restoreAllMocks(); notices.length = 0; localStorage.clear(); sessionStorage.clear(); window.history.replaceState({}, "", "/"); });

const DRAFT = { id: "d1", title: "Rally on Friday", body: "Meet at the gate.", createdAt: "2026-12-24T12:00:00Z" };
const OPEN = { id: "d1", state: "draft", resolvedAt: null, resolvedBy: null, resolvedByYou: false };
const BY_ANA = { id: "d1", state: "published", resolvedAt: "2026-12-24T17:05:00Z", resolvedBy: "Ana Lopez", resolvedByYou: false };
const MISSING = { code: "PGRST202", message: "Could not find the function" };
const ANA_SAYS = "Ana Lopez already published this draft announcement (Dec 24, 2026, 12:05 PM EST), so nothing was sent from here. Your text is still here. Publish it only if workers have not had it yet.";

function App({ children, lang = "en" }) {
  const keeper = useKeeper("one");
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const notices = [];
const steward = {
  name: "the steward's broadcasts",
  draw(api, lang) {
    const desk = { queue: [], threads: [], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 0, awaitingReply: 0, broadcasts30d: 0 } };
    const all = { loadDesk: async () => desk, listEmailIntakes: async () => [], ...api };
    window.history.replaceState({}, "", "/m/steward/broadcasts");
    return <App lang={lang}><StewardView section="broadcasts" data={{ member: { id: "actor-a", initials: "SO", chapterId: "chapter-a" } }} api={all} onNotice={(message) => notices.push(message)} /></App>;
  },
  button: (lang) => t(lang, "steward.publish"),
  async publish(lang = "en") {
    fireEvent.submit(screen.getByRole("button", { name: this.button(lang) }).closest("form"));
    const dialog = await screen.findByTestId("broadcast-publish-confirm");
    fireEvent.click(within(dialog).getAllByRole("radio").at(-1));
    const buttons = within(dialog).getAllByRole("button");
    await act(async () => { fireEvent.click(buttons.find((button) => /^(Publish|Publicar)/.test(button.textContent))); });
  },
};
const officer = {
  name: "the officer notice desk",
  draw(api, lang) {
    const all = { actorId: "s", loadAudiences: async () => [{ value: "chapter", kind: "chapter", chapterId: "a", name: "" }], listMine: async () => ({ notices: [], hasMore: false }), ...api };
    return <App lang={lang}><OfficerNoticeDesk api={all} /></App>;
  },
  button: (lang) => t(lang, "notices.publish"),
  async publish(lang = "en") {
    const button = screen.getByRole("button", { name: this.button(lang) });
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled", "true"));
    await act(async () => { fireEvent.click(button); });
  },
};

describe.each([steward, officer])("a prepared announcement in $name", (desk) => {
  const setup = async (more = {}, lang = "en") => {
    const api = { listDrafts: vi.fn(async () => [DRAFT]), loadDraft: vi.fn(async () => OPEN), resolveDraft: vi.fn(async () => {}), publish: vi.fn(async () => ({ broadcastId: "b", draft: { ...BY_ANA, resolvedByYou: true } })), ...more };
    render(desk.draw(api, lang));
    fireEvent.click(await screen.findByRole("button", { name: `${t(lang, "steward.draftUse")}: ${DRAFT.title}` }));
    return api;
  };
  const title = (lang = "en") => screen.getByRole("button", { name: desk.button(lang) }).closest("form").elements.title;

  it("hands the draft to the publish and does not mark it a second time", async () => {
    const api = await setup();
    await desk.publish();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    expect(api.publish.mock.calls[0].slice(5)).toEqual([null, "d1"]);
    // The list is read again once the draft counts as published.
    await waitFor(() => expect(api.listDrafts.mock.calls.length).toBeGreaterThan(1));
    expect(api.resolveDraft).not.toHaveBeenCalled();
  });

  it.each([["en", ANA_SAYS], ["es", null]])("says who was faster and when, and keeps the text (%s)", async (lang, words) => {
    const api = await setup({ publish: vi.fn(async () => ({ draft: BY_ANA })) }, lang);
    fireEvent.change(title(lang), { target: { value: "Rally on Friday at 5" } });
    await desk.publish(lang);
    const said = words ?? preparedAnnouncementUsedText((key, params) => t(lang, key, params), lang, BY_ANA);
    if (lang === "es") expect(said).toMatch(/^Ana Lopez ya publicó este borrador de anuncio \(.*2026.*\), así que desde aquí no se envió nada\./);
    expect(await screen.findByText(said)).toBeVisible();
    expect(title(lang)).toHaveValue("Rally on Friday at 5");
    expect(api.resolveDraft).not.toHaveBeenCalled();
    // Only a new press sends it, now as a notice of its own.
    api.publish.mockResolvedValue({ broadcastId: "b2" });
    await desk.publish(lang);
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(2));
    expect(api.publish.mock.calls[1]).toHaveLength(5);
  });

  it("sends nothing when the draft was used before the press", async () => {
    const api = await setup();
    api.loadDraft.mockResolvedValue(BY_ANA);
    await desk.publish();
    expect(await screen.findByText(ANA_SAYS)).toBeVisible();
    expect(api.publish).not.toHaveBeenCalled();
  });

  it("sends a draft that has 20 newer ones above it in the list", async () => {
    const api = await setup();
    api.listDrafts.mockResolvedValue(Array.from({ length: 20 }, (_, index) => ({ ...DRAFT, id: `new-${index}`, title: `Newer ${index}` })));
    await desk.publish();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    expect(api.publish.mock.calls[0][6]).toBe("d1");
  });

  it("marks the draft itself while the database does not do it yet", async () => {
    const api = await setup({ loadDraft: vi.fn(async () => null), publish: vi.fn(async () => ({ broadcastId: "b" })) });
    await desk.publish();
    await waitFor(() => expect(api.resolveDraft).toHaveBeenCalledWith("d1", "published"));
  });

  it("drops the draft link after a key-reused refusal so the next press sends the edit as a new notice", async () => {
    const publish = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("idempotency key reused for a different request"), { code: "22023" }))
      .mockResolvedValue({ broadcastId: "b2" });
    const api = await setup({ loadDraft: vi.fn(async () => ({ ...BY_ANA, resolvedByYou: true })), publish });
    fireEvent.change(title(), { target: { value: "Rally on Friday, updated" } });
    await desk.publish();
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(publish.mock.calls[0][6]).toBe("d1");
    // The next press starts a new operation key without the already-published draft.
    await desk.publish();
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(publish.mock.calls[1]).toHaveLength(5);
    expect(publish.mock.calls[1][4]).not.toBe(publish.mock.calls[0][4]);
  });

  it.each([
    ["marks the draft published", async () => {}],
    ["ignores a draft already marked", async () => { throw Object.assign(new Error("draft unavailable"), { code: "22023" }); }],
  ])("while the one-step publish is missing, a key-reused refusal %s and keeps the typed text", async (_label, resolve) => {
    const publish = vi.fn().mockRejectedValue(Object.assign(new Error("idempotency key reused for a different request"), { code: "22023" }));
    const api = await setup({ loadDraft: vi.fn(async () => null), resolveDraft: vi.fn(resolve), publish });
    const lists = api.listDrafts.mock.calls.length;
    fireEvent.change(title(), { target: { value: "Rally on Friday, updated" } });
    await desk.publish();
    const said = t("en", "notices.firstVersionPosted");
    if (desk === steward) await waitFor(() => expect(notices).toContain(said));
    else expect(await screen.findByText(said)).toBeVisible();
    expect(title()).toHaveValue("Rally on Friday, updated");
    await waitFor(() => expect(api.resolveDraft).toHaveBeenCalledWith("d1", "published"));
    await waitFor(() => expect(api.listDrafts.mock.calls.length).toBeGreaterThan(lists));
    expect(publish).toHaveBeenCalledTimes(1);
  });
});

it("closes the prepared draft but returns the edited text when Retry original reports a reused key", async () => {
  const publish = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockRejectedValueOnce(Object.assign(new Error("idempotency key reused for a different request"), { code: "22023" }));
  const resolveDraft = vi.fn();
  render(officer.draw({ listDrafts: async () => [DRAFT], loadDraft: async () => null, resolveDraft, publish }));
  fireEvent.click(await screen.findByRole("button", { name: "Use draft: Rally on Friday" }));
  const fields = () => screen.getByRole("button", { name: officer.button("en") }).closest("form").elements;
  fireEvent.change(fields().title, { target: { value: "Moved to Saturday" } });
  await officer.publish();
  const retry = await screen.findByRole("button", { name: t("en", "notices.pendingRetry") });
  await act(async () => { fireEvent.click(retry); });
  expect(await screen.findByText(t("en", "notices.firstVersionPosted"))).toBeVisible();
  expect(resolveDraft).toHaveBeenCalledWith("d1", "published");
  expect(fields().title).toHaveValue("Moved to Saturday");
  expect(fields().body).toHaveValue(DRAFT.body);
  expect(publish).toHaveBeenCalledTimes(2);
});

it("gets the notice back when a post is pressed again after a lost answer", async () => {
  const publish = vi.fn().mockRejectedValueOnce(Object.assign(new Error("TypeError: Failed to fetch"), { code: "" })).mockResolvedValue({ broadcastId: "b", draft: { ...BY_ANA, resolvedByYou: true } });
  const loadDraft = vi.fn(async () => OPEN);
  render(officer.draw({ listDrafts: async () => [DRAFT], loadDraft, resolveDraft: vi.fn(), publish }));
  fireEvent.click(await screen.findByRole("button", { name: "Use draft: Rally on Friday" }));
  await officer.publish();
  const retry = await screen.findByRole("button", { name: t("en", "notices.pendingRetry") });
  loadDraft.mockResolvedValue({ ...BY_ANA, resolvedByYou: true });
  await act(async () => { fireEvent.click(retry); });
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
  expect(publish.mock.calls[1][4]).toBe(publish.mock.calls[0][4]);
  expect(publish.mock.calls[1][6]).toBe("d1");
  expect(await screen.findByText(t("en", "notices.published"))).toBeVisible();
});

describe("the calls to the database", () => {
  const audience = { kind: "unit", value: "unit:u1", unitId: "u1", chapterId: "c1" };
  const OPERATION_ID = "00000000-0000-4000-8000-000000000001";
  const clientOf = (answers) => ({ rpc: vi.fn(async (name) => answers[name] ?? { data: null, error: { code: "500", message: name } }) });

  it("publishes and marks in one call, to the chosen audience, with the composer's key", async () => {
    const client = clientOf({ publish_announcement_draft: { data: { broadcastId: "b", draft: BY_ANA }, error: null } });
    expect(await publishNoticeAudience(client, " Rally ", " Gate ", "en", audience, OPERATION_ID, null, "d1")).toEqual({ broadcastId: "b", draft: BY_ANA });
    expect(client.rpc.mock.calls).toEqual([["publish_announcement_draft", {
      p_draft_id: "d1", p_title: "Rally", p_body: "Gate", p_locale: "en", p_audience_scope: "chapter", p_chapter: "c1",
      p_unit: "u1", p_committee: null, p_group: null, p_decision_guide: null, p_idempotency_key: OPERATION_ID,
    }]]);
  });

  it.each(["PGRST202", "42883"])("uses today's writer with the same key while the function is missing (%s)", async (code) => {
    const client = clientOf({ publish_announcement_draft: { data: null, error: { code } }, publish_chapter_office_notice: { data: { broadcastId: "b" }, error: null } });
    expect(await publishNoticeAudience(client, "Rally", "Gate", "en", audience, OPERATION_ID, null, "d1")).toEqual({ broadcastId: "b" });
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["publish_announcement_draft", "publish_chapter_office_notice"]);
    expect(client.rpc.mock.calls[1][1].p_idempotency_key).toBe(OPERATION_ID);
  });

  it("never sends a second way after any other failure", async () => {
    const client = clientOf({ publish_announcement_draft: { data: null, error: { code: "57014", message: "timeout" } } });
    await expect(publishNoticeAudience(client, "Rally", "Gate", "en", audience, OPERATION_ID, null, "d1")).rejects.toMatchObject({ code: "57014" });
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it("does the same from the chapter office", async () => {
    const client = clientOf({ publish_announcement_draft: { data: { draft: BY_ANA }, error: null } });
    expect(await createChapterAccessApi(client).publishNotice("c1", "Rally", "Gate", "en", "", OPERATION_ID, "d1")).toEqual({ draft: BY_ANA });
    expect(client.rpc.mock.calls[0][1]).toMatchObject({ p_draft_id: "d1", p_audience_scope: "chapter", p_chapter: "c1", p_group: null, p_decision_guide: null, p_idempotency_key: OPERATION_ID });
  });

  it("keeps loadDraft callable as a read on the shared-demo steward desk", async () => {
    const loadDraft = vi.fn(async () => OPEN);
    const wrapped = caseDeskPracticeWrites({ loadDraft, publish: vi.fn() });
    expect(await wrapped.loadDraft("d1")).toEqual(OPEN);
    expect(loadDraft).toHaveBeenCalledWith("d1");
  });

  it("reads one draft by itself, and nothing while the database cannot", async () => {
    expect(await loadPreparedAnnouncement(clientOf({ get_announcement_draft: { data: OPEN, error: null } }), "d1")).toEqual(OPEN);
    expect(await loadPreparedAnnouncement(clientOf({ get_announcement_draft: { data: null, error: MISSING } }), "d1")).toBeNull();
    expect(await loadPreparedAnnouncement(clientOf({ get_announcement_draft: { data: null, error: { code: "22023", message: "draft unavailable" } } }), "d1")).toEqual({ state: "gone" });
    await expect(loadPreparedAnnouncement(clientOf({}), "d1")).rejects.toThrow();
    // Without that read, a draft that left the list counts as used, as before.
    const api = { loadDraft: async () => null, listDrafts: async () => [DRAFT] };
    expect(await preparedAnnouncementUsed(api, "d1")).toBeNull();
    expect(await preparedAnnouncementUsed(api, "d2")).toEqual({ state: "gone" });
  });
});

it.each(["en", "es"])("has words for every way a draft can be used (%s)", (lang) => {
  const say = (used) => preparedAnnouncementUsedText((key, params) => t(lang, key, params), lang, { resolvedAt: BY_ANA.resolvedAt, resolvedBy: null, resolvedByYou: false, ...used });
  const all = [
    { state: "published", resolvedBy: "Ana" }, { state: "published", resolvedByYou: true }, { state: "published" },
    { state: "dismissed", resolvedBy: "Ana" }, { state: "dismissed", resolvedByYou: true }, { state: "dismissed" },
    { state: "event_cancelled" }, { state: "gone" },
  ].map(say);
  expect(new Set(all).size).toBe(all.length);
  for (const line of all) expect(line).not.toMatch(/steward\.|\{/);
});
