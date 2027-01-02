import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OfficerNoticeDesk } from "../src/features/notices/OfficerNoticeDesk.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadNoticeAudiences, publishNoticeAudience, publishNoticeForAudience, NOTICE_AUDIENCE_UNAVAILABLE } from "../src/lib/noticeAudience.js";
import { noticeNameReadings } from "../src/features/notices/noticeNameReadings.js";

const groupId = "11111111-1111-4111-8111-111111111111";
const group = { id: groupId, name: "Fleet Maintenance", kind: "department", parentId: "parent", chapterId: "chapter-a" };
const context = { chapterId: "chapter-a", role: "admin", canPostOrganization: true, includeGroups: true };
const choice = { value: `group:${groupId}`, kind: "group", groupId, chapterId: "chapter-a", name: group.name, parentId: "parent", groupChapterId: "chapter-a", groupKind: "department" };
function backend(groups = [group]) {
  return { rpc: vi.fn(async (name) => {
    if (name === "get_chapter_office_access") return { data: { chapterId: "chapter-a", notices: true, unscopedNotices: true, scopes: [] }, error: null };
    if (name === "list_notice_audience_groups") return { data: groups, error: null };
    return { data: { broadcastId: "notice-1" }, error: null };
  }) };
}

describe("website group notice audiences", () => {
  it.each(["admin", "vp"])("offers only server-listed groups to an organization %s", async (role) => {
    const client = backend([group, group, { ...group, id: "" }, { ...group, name: " " }, null]);
    expect(await loadNoticeAudiences(client, { ...context, role })).toEqual([
      { value: "chapter", kind: "chapter", chapterId: "chapter-a", name: "" },
      { value: "organization", kind: "organization", chapterId: "chapter-a", name: "" }, choice,
    ]);
  });

  it.each([
    { role: "steward" }, { role: "coordinator" }, { role: "member" },
    { canPostOrganization: false }, { includeGroups: false }, { includeGroups: undefined },
  ])("does not load groups outside an opted-in organization leader context: %j", async (changed) => {
    const client = backend();
    expect((await loadNoticeAudiences(client, { ...context, ...changed })).some((entry) => entry.kind === "group")).toBe(false);
    expect(client.rpc).not.toHaveBeenCalledWith("list_notice_audience_groups");
  });

  it.each(["PGRST202", "42883"])("keeps existing audiences until the group migration is available (%s)", async (code) => {
    const client = backend();
    client.rpc.mockImplementationOnce(async () => ({ data: { chapterId: "chapter-a", notices: true, unscopedNotices: true, scopes: [] }, error: null }))
      .mockImplementationOnce(async () => ({ data: null, error: { code } }));
    expect((await loadNoticeAudiences(client, context)).map((entry) => entry.value)).toEqual(["chapter", "organization"]);
  });

  it.each([null, {}, { error: { code: "42501" }, status: 403 }, { error: { message: "Network failed" } }])("refuses unconfirmed group reads: %j", async (answer) => {
    const client = backend();
    const first = await client.rpc("get_chapter_office_access");
    client.rpc.mockResolvedValueOnce(first).mockResolvedValueOnce(answer === null ? { data: null } : answer);
    await expect(loadNoticeAudiences(client, context)).rejects.toMatchObject({ code: NOTICE_AUDIENCE_UNAVAILABLE });
  });

  it("retires a group response when the actor or chapter changes", async () => {
    let active = true;
    const client = backend();
    const first = await client.rpc("get_chapter_office_access");
    client.rpc.mockResolvedValueOnce(first).mockImplementationOnce(async () => {
      active = false;
      return { data: [group], error: null };
    });
    await expect(loadNoticeAudiences(client, { ...context, isCurrent: () => active })).rejects.toMatchObject({ code: NOTICE_AUDIENCE_UNAVAILABLE });
  });

  it("rechecks the exact group before publication and keeps the draft key on retry", async () => {
    const client = backend([{ ...group, chapterId: null }]);
    const key = "22222222-2222-4222-8222-222222222222";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await publishNoticeForAudience(client, " Department meeting ", " Thursday ", "es", { ...choice, groupChapterId: null }, context, key);
      expect(client.rpc).toHaveBeenLastCalledWith("publish_group_notice", {
        p_group: groupId, p_title: "Department meeting", p_body: "Thursday", p_locale: "es", p_idempotency_key: key,
      });
    }
    expect(client.rpc.mock.calls.filter(([name]) => name === "list_notice_audience_groups")).toHaveLength(2);
    expect(client.rpc).not.toHaveBeenCalledWith("publish_member_broadcast", expect.anything());
  });

  it("cannot publish a revoked group or broaden a refusal", async () => {
    const client = backend([]);
    await expect(publishNoticeForAudience(client, "Title", "Body", "en", choice, context)).rejects.toMatchObject({ code: NOTICE_AUDIENCE_UNAVAILABLE });
    expect(client.rpc.mock.calls.some(([name]) => name.startsWith("publish_"))).toBe(false);
    const refused = { rpc: vi.fn().mockResolvedValue({ error: { code: "42501" }, status: 403 }) };
    await expect(publishNoticeAudience(refused, "Title", "Body", "en", choice)).rejects.toMatchObject({ code: NOTICE_AUDIENCE_UNAVAILABLE, status: 403 });
    expect(refused.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([{ role: "steward" }, { canPostOrganization: false }, { includeGroups: false }])("refuses a saved group choice after its publishing context changes: %j", async (changed) => {
    const client = backend();
    for (const saved of [choice, choice.value]) {
      await expect(publishNoticeForAudience(client, "Title", "Body", "en", saved, { ...context, ...changed })).rejects.toMatchObject({ code: NOTICE_AUDIENCE_UNAVAILABLE });
    }
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("keeps group choices out of a composer without organization notice authority", async () => {
    const client = backend();
    const options = await loadNoticeAudiences(client, context);
    render(<LanguageProvider lang="en"><OfficerNoticeDesk api={{
      loadAudiences: async () => options,
      listMine: async () => ({ notices: [], hasMore: false }),
      listDrafts: async () => [],
    }} /></LanguageProvider>);
    expect(await screen.findByRole("radio", { name: "My campaign" })).toBeChecked();
    expect(screen.queryByRole("radio", { name: /Fleet Maintenance/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: "The whole organization" })).toBeNull();
  });

  it.each([
    { ...choice, unitId: "unit-a" }, { ...choice, committeeId: "committee-a" },
    { ...choice, groupId: "" }, { ...choice, value: "chapter" },
    { ...choice, kind: "chapter", value: "chapter" },
  ])("does not reinterpret a malformed stored choice as a broader audience: %j", async (audience) => {
    const client = backend();
    await expect(publishNoticeAudience(client, "Title", "Body", "en", audience)).rejects.toMatchObject({ code: NOTICE_AUDIENCE_UNAVAILABLE });
    expect(client.rpc).not.toHaveBeenCalled();
  });

  const desk = (client, lang = "en") => render(<LanguageProvider lang={lang}><OfficerNoticeDesk canPostOrganization api={{
    loadAudiences: () => loadNoticeAudiences(client, context),
    listMine: async () => ({ notices: [], hasMore: false }),
    listDrafts: async () => [],
  }} /></LanguageProvider>);

  it.each([
    ["en", "My campaign", "The whole organization"],
    ["es", "Mi campaña", "Toda la organización"],
  ])("adds no audience when the server lists no eligible group (%s)", async (lang, chapterLabel, organizationLabel) => {
    const client = backend([]);
    desk(client, lang);
    expect(await screen.findByRole("radio", { name: chapterLabel })).toBeChecked();
    expect(screen.getByRole("radio", { name: organizationLabel })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(client.rpc).toHaveBeenCalledWith("list_notice_audience_groups");
  });

  it.each([
    ["en", "Reload audiences", "Everyone in Fleet Maintenance and its groups"],
    ["es", "Volver a cargar destinatarios", "Todas las personas de Fleet Maintenance y sus grupos"],
  ])("shows a failed group read as the reload state and recovers on reload (%s)", async (lang, reloadLabel, groupLabel) => {
    const client = backend();
    const first = await client.rpc("get_chapter_office_access");
    client.rpc.mockClear();
    client.rpc.mockResolvedValueOnce(first).mockResolvedValueOnce({ data: null, error: { message: "Network failed" }, status: 503 });
    desk(client, lang);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: reloadLabel }));
    expect(await screen.findByRole("radio", { name: groupLabel })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["en", "Everyone in Fleet Maintenance and its groups", "Title", "Notice", "Post notice"],
    ["es", "Todas las personas de Fleet Maintenance y sus grupos", "Título", "Aviso", "Publicar aviso"],
  ])("publishes the selected group from the real website composer in %s", async (lang, label, titleLabel, bodyLabel, postLabel) => {
    const client = backend();
    render(<LanguageProvider lang={lang}><OfficerNoticeDesk canPostOrganization api={{
      loadAudiences: () => loadNoticeAudiences(client, context),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), context, args[4]),
      listMine: async () => ({ notices: [], hasMore: false }),
      listDrafts: async () => [],
    }} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("radio", { name: label }));
    fireEvent.change(screen.getByLabelText(titleLabel), { target: { value: "Department meeting" } });
    fireEvent.change(screen.getByLabelText(bodyLabel), { target: { value: "Thursday" } });
    fireEvent.click(screen.getByRole("button", { name: postLabel }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("publish_group_notice", expect.objectContaining({ p_group: groupId, p_locale: lang, p_idempotency_key: expect.any(String) })));
  });
});

// #9491 S4 review: a group choice must be one the
// person can tell apart, must still be that group at Post, and a lost or
// refused group never turns into another audience for the kept text.
describe("website group notice choices stay what the person chose", () => {
  const other = { ...group, id: "33333333-3333-4333-8333-333333333333", parentId: "other-parent", chapterId: "chapter-b" };
  const records = { ...group, id: "44444444-4444-4444-8444-444444444444", name: "Records" };
  const words = {
    en: { group: "Everyone in Fleet Maintenance and its groups", records: "Everyone in Records and its groups", title: "Title", body: "Notice", post: "Post notice",
      reload: "Reload audiences", chapter: "My campaign", again: "This notice was not posted. Choose who receives it before posting again.",
      shared: "These groups are not offered because their names look alike, so a notice cannot reach the wrong one. Choose another audience." },
    es: { group: "Todas las personas de Fleet Maintenance y sus grupos", records: "Todas las personas de Records y sus grupos", title: "Título", body: "Aviso", post: "Publicar aviso",
      reload: "Volver a cargar destinatarios", chapter: "Mi campaña", again: "Este aviso no se publicó. Elige quién lo recibe antes de volver a publicarlo.",
      shared: "Estos grupos no se ofrecen porque sus nombres se parecen, para que un aviso no llegue al grupo equivocado. Elige otros destinatarios." },
  };
  const posted = (client) => client.rpc.mock.calls.filter(([name]) => name.startsWith("publish_")).map(([name, fields]) => [name, fields.p_group || fields.p_chapter]);
  function mount(client, lang) {
    return render(<LanguageProvider lang={lang}><OfficerNoticeDesk canPostOrganization api={{
      loadAudiences: () => loadNoticeAudiences(client, context),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), context, args[4]),
      listMine: async () => ({ notices: [], hasMore: false }),
      listDrafts: async () => [],
    }} /></LanguageProvider>);
  }
  function write(w) {
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Offline" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Group only" } });
  }

  it.each([
    ["same name", { ...other }],
    ["letter case and spaces", { ...other, name: " fleet   MAINTENANCE " }],
    ["an invisible character", { ...other, name: "Fleet​ Maintenance" }],
    ["a compatibility form", { ...other, name: "Ｆleet Maintenance" }],
  ].flatMap(([why, twin]) => ["en", "es"].map((lang) => [why, twin, lang])))("offers neither of two groups whose names read the same (%s, %s)", async (_why, twin, lang) => {
    const w = words[lang];
    const client = backend([group, twin, records]);
    const loaded = await loadNoticeAudiences(client, context);
    expect(loaded.map((entry) => entry.value)).toEqual(["chapter", "organization", `group:${records.id}`]);
    expect(loaded.ambiguousGroups).toBe(2);
    mount(client, lang);
    expect(await screen.findByRole("radio", { name: w.chapter })).toBeChecked();
    expect(screen.getByRole("radio", { name: w.records })).not.toBeChecked();
    expect(screen.queryAllByRole("radio", { name: /Fleet|FLEET|Ｆleet/ })).toHaveLength(0);
    expect(screen.getByText(w.shared)).toBeTruthy();
    expect(screen.queryByText(/333333|111111/)).toBeNull();
  });

  it("does not offer a group the server answers twice with different details", async () => {
    const loaded = await loadNoticeAudiences(backend([group, { ...group, parentId: "other-parent" }, records]), context);
    expect(loaded.map((entry) => entry.value)).toEqual(["chapter", "organization", `group:${records.id}`]);
    expect(loaded.ambiguousGroups).toBe(1);
  });

  it("refuses a group whose identity is missing or changed before any read", async () => {
    const client = backend();
    for (const saved of [choice.value, { ...choice, value: "group:other" }, { ...choice, groupId: undefined }]) {
      await expect(publishNoticeForAudience(client, "Title", "Body", "en", saved, context)).rejects.toMatchObject({ code: NOTICE_AUDIENCE_UNAVAILABLE });
    }
    expect(client.rpc).not.toHaveBeenCalled();
  });

  const lost = {
    renamed: (rows) => { rows[0] = { ...group, name: "IT" }; },
    reparented: (rows) => { rows[0] = { ...group, parentId: "other-parent" }; },
    "moved to another campaign": (rows) => { rows[0] = { ...group, chapterId: "chapter-b" }; },
    "kind changed": (rows) => { rows[0] = { ...group, kind: "region" }; },
    "now shares its name": (rows) => { rows.push({ ...other }); },
    revoked: (rows) => { rows.length = 0; },
    "read failure": (_rows, client) => {
      client.rpc.mockResolvedValueOnce({ data: { chapterId: "chapter-a", notices: true, unscopedNotices: true, scopes: [] }, error: null })
        .mockResolvedValueOnce({ data: null, error: { message: "failed" }, status: 503 });
    },
    refused: (_rows, client) => {
      client.rpc.mockResolvedValueOnce({ data: { chapterId: "chapter-a", notices: true, unscopedNotices: true, scopes: [] }, error: null })
        .mockResolvedValueOnce({ data: [group], error: null })
        .mockResolvedValueOnce({ data: null, error: { code: "42501" }, status: 403 });
    },
  };
  it.each(Object.keys(lost).flatMap((scenario) => ["en", "es"].map((lang) => [scenario, lang])))("%s before Post (%s): nothing is sent and Reload waits for a new choice", async (scenario, lang) => {
    const w = words[lang];
    const rows = [group];
    const client = backend(rows);
    mount(client, lang);
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    write(w);
    lost[scenario](rows, client);
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    fireEvent.click(await screen.findByRole("button", { name: w.reload }));
    const chapter = await screen.findByRole("radio", { name: w.chapter });
    expect(posted(client).filter(([name]) => name !== "publish_group_notice")).toEqual([]);
    if (scenario !== "refused") expect(posted(client)).toEqual([]);
    expect(screen.getAllByRole("radio").filter((radio) => radio.checked)).toHaveLength(0);
    expect(screen.getByText(w.again)).toBeTruthy();
    expect(screen.getByLabelText(w.body)).toHaveValue("Group only");
    const before = client.rpc.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findAllByText(w.again)).toHaveLength(2);
    expect(client.rpc.mock.calls.length).toBe(before);
    // Only a deliberate choice sends the kept text somewhere else.
    fireEvent.click(chapter);
    expect(screen.queryAllByText(w.again)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(posted(client).at(-1)).toEqual(["publish_chapter_office_notice", "chapter-a"]));
    // After a confirmed post the composer offers its usual first choice again.
    await waitFor(() => expect(screen.getByRole("radio", { name: w.chapter })).toBeChecked());
  });

  it.each(["en", "es"])("an unchanged group posts once to that group and follows it after posting (%s)", async (lang) => {
    const w = words[lang];
    const client = backend([group, records]);
    mount(client, lang);
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    write(w);
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(posted(client)).toEqual([["publish_group_notice", groupId]]));
    const [, fields] = client.rpc.mock.calls.find(([name]) => name === "publish_group_notice");
    // Only the group goes to the server: who it reaches is the group as it is
    // when delivered, not a list fixed here.
    expect(Object.keys(fields).sort()).toEqual(["p_body", "p_group", "p_idempotency_key", "p_locale", "p_title"]);
    expect(screen.queryByText(w.again)).toBeNull();
    expect(screen.getByRole("radio", { name: w.chapter })).toBeChecked();
  });
});

// #9491 S4 review: a permission or session refresh while
// a group notice is being written reloads the choices in the same desk. The
// group the person chose stays ticked only while it is offered exactly as
// before; otherwise nothing is ticked, and the kept text waits for a choice.
describe("a chosen group notice audience survives a refresh only as itself", () => {
  const words = {
    en: { group: "Everyone in Fleet Maintenance and its groups", title: "Title", body: "Notice", post: "Post notice", reload: "Reload audiences",
      chapter: "My campaign", changed: "The audience you chose is no longer offered. Choose who receives this notice.", failed: "Your notice audience could not be checked. Reload audiences before sending.",
      pendingHeading: "Posting not confirmed", retry: "Retry original", pendingUnavailable: "The original audience is no longer offered. Check sent notices or discard this attempt." },
    es: { group: "Todas las personas de Fleet Maintenance y sus grupos", title: "Título", body: "Aviso", post: "Publicar aviso", reload: "Volver a cargar destinatarios",
      chapter: "Mi campaña", changed: "Los destinatarios que elegiste ya no se ofrecen. Elige quién recibe este aviso.", failed: "No se pudo comprobar quién puede recibir tu aviso. Vuelve a cargar los destinatarios antes de enviarlo.",
      pendingHeading: "Publicación sin confirmar", retry: "Reintentar original", pendingUnavailable: "Los destinatarios originales ya no se ofrecen. Revisa los avisos publicados o descarta este intento." },
  };
  const sends = (client) => client.rpc.mock.calls.filter(([name]) => name.startsWith("publish_")).map(([name, fields]) => [name, fields.p_group || fields.p_chapter, fields.p_idempotency_key]);
  function desk(client, lang) {
    const api = (canPostOrganization, loadAudiences) => ({
      actorId: "actor-a",
      loadAudiences: loadAudiences ?? (() => loadNoticeAudiences(client, { ...context, canPostOrganization })),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), { ...context, canPostOrganization }, args[4]),
      listMine: async () => ({ notices: [], hasMore: false }),
      listDrafts: async () => [],
    });
    // The App keeps one desk per person, hat and chapter, and hands it a new
    // api and organization permission when its reads refresh (App.jsx noticeApi).
    const view = (canPostOrganization, current) => <LanguageProvider lang={lang}>
      <OfficerNoticeDesk key="actor:admin:chapter-a" canPostOrganization={canPostOrganization} api={current} />
    </LanguageProvider>;
    const first = api(true);
    const { rerender } = render(view(true, first));
    return { api, refresh: (canPostOrganization, current) => rerender(view(canPostOrganization, current)) };
  }
  async function chooseGroupAndWrite(w) {
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Synthetic" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Only Fleet" } });
  }
  const ticked = () => screen.queryAllByRole("radio").filter((radio) => radio.checked);
  async function expectChoiceOwed(client, w) {
    expect(await screen.findByRole("radio", { name: w.chapter })).not.toBeChecked();
    expect(ticked()).toHaveLength(0);
    expect(screen.getByText(w.changed)).toBeTruthy();
    expect(screen.getByLabelText(w.body)).toHaveValue("Only Fleet");
    const before = client.rpc.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findAllByText(w.changed)).toHaveLength(2);
    expect(client.rpc.mock.calls.length).toBe(before);
    expect(sends(client)).toEqual([]);
  }

  it.each(["en", "es"])("organization permission lost before the first Post: nothing is ticked or sent until a choice (%s)", async (lang) => {
    const w = words[lang];
    const client = backend();
    const { api, refresh } = desk(client, lang);
    await chooseGroupAndWrite(w);
    refresh(false, api(false));
    await expectChoiceOwed(client, w);
    expect(screen.queryByRole("radio", { name: w.group })).toBeNull();
    // A later refresh does not choose for the person either.
    refresh(false, api(false));
    expect(await screen.findByRole("radio", { name: w.chapter })).not.toBeChecked();
    expect(ticked()).toHaveLength(0);
    expect(screen.getAllByText(w.changed).length).toBeGreaterThan(0);
    expect(sends(client)).toEqual([]);
    fireEvent.click(screen.getByRole("radio", { name: w.chapter }));
    expect(screen.queryAllByText(w.changed)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(sends(client).map(([name, target]) => [name, target])).toEqual([["publish_chapter_office_notice", "chapter-a"]]));
    await waitFor(() => expect(screen.getByRole("radio", { name: w.chapter })).toBeChecked());
  });

  it.each(["en", "es"])("an unchanged refresh keeps the chosen group, which then posts (%s)", async (lang) => {
    const w = words[lang];
    const client = backend();
    const { api, refresh } = desk(client, lang);
    await chooseGroupAndWrite(w);
    refresh(true, api(true));
    expect(await screen.findByRole("radio", { name: w.group })).toBeChecked();
    expect(ticked()).toHaveLength(1);
    expect(screen.queryByText(w.changed)).toBeNull();
    expect(screen.getByLabelText(w.body)).toHaveValue("Only Fleet");
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(sends(client).map(([name, target]) => [name, target])).toEqual([["publish_group_notice", groupId]]));
    // A confirmed post starts the next notice from the usual first choice.
    await waitFor(() => expect(screen.getByRole("radio", { name: w.chapter })).toBeChecked());
  });

  it.each([["en", true], ["en", false], ["es", true], ["es", false]])("a refresh that fails, then Reload (%s, permission kept: %s)", async (lang, keep) => {
    const w = words[lang];
    const client = backend();
    const { api, refresh } = desk(client, lang);
    await chooseGroupAndWrite(w);
    let fail = true;
    const refreshed = api(keep, () => (fail ? Promise.reject(new Error("offline")) : loadNoticeAudiences(client, { ...context, canPostOrganization: keep })));
    refresh(keep, refreshed);
    expect(await screen.findByText(w.failed)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: w.reload }));
    if (keep) {
      expect(await screen.findByRole("radio", { name: w.group })).toBeChecked();
      expect(ticked()).toHaveLength(1);
    } else await expectChoiceOwed(client, w);
    expect(screen.getByLabelText(w.body)).toHaveValue("Only Fleet");
  });

  it.each(["en", "es"])("an uncertain Post shows a separate card and keeps its key; a refresh that makes the group ambiguous blocks retry without redirecting (%s)", async (lang) => {
    const w = words[lang];
    const rows = [group];
    const client = backend(rows);
    const { api, refresh } = desk(client, lang);
    await chooseGroupAndWrite(w);
    const answer = client.rpc.getMockImplementation();
    client.rpc.mockImplementation(async (name, fields) => (name === "publish_group_notice" ? { data: null, error: { message: "Network failed" }, status: 503 } : answer(name, fields)));
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(sends(client)).toHaveLength(1));
    expect(await screen.findByText(w.pendingHeading)).toBeTruthy();
    expect(screen.queryByLabelText(w.title)).toBeNull();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: w.retry }));
    await waitFor(() => expect(sends(client)).toHaveLength(2));
    const [[, , firstKey], [, , secondKey]] = sends(client);
    expect(secondKey).toBe(firstKey);
    rows.push({ ...group, id: "33333333-3333-4333-8333-333333333333", parentId: "other-parent", chapterId: "chapter-b" });
    refresh(true, api(true));
    expect(await screen.findByText(w.pendingUnavailable)).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    const retryBtn = screen.getByRole("button", { name: w.retry });
    expect(retryBtn).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(retryBtn);
    expect(sends(client)).toHaveLength(2);
    expect(sends(client).every(([name]) => name === "publish_group_notice")).toBe(true);
  });
});

// #9491: group
// names that look alike through letters of another script (the Unicode
// confusables table the catalog filter uses) are both treated as ambiguous.
describe("look-alike group names in the website notice picker", () => {
  const site = { ...context, nameReadings: noticeNameReadings };
  const fleetCyrillic = { ...group, id: "55555555-5555-4555-8555-555555555555", name: "Flеet", parentId: "parent", chapterId: "chapter-a" };
  const records = { ...group, id: "44444444-4444-4444-8444-444444444444", name: "Records" };
  const row = (id, name) => ({ ...group, id: `${id}-6666-4666-8666-666666666666`, name });
  const offeredNames = async (rows, ctx = site) => (await loadNoticeAudiences(backend(rows), ctx)).filter((entry) => entry.kind === "group").map((entry) => entry.name);
  const words = {
    en: { title: "Title", body: "Notice", post: "Post notice", chapter: "My campaign", records: "Everyone in Records and its groups", group: "Everyone in Fleet Maintenance and its groups",
      shared: "These groups are not offered because their names look alike, so a notice cannot reach the wrong one. Choose another audience.",
      again: "This notice was not posted. Choose who receives it before posting again.",
      changed: "The audience you chose is no longer offered. Choose who receives this notice." },
    es: { title: "Título", body: "Aviso", post: "Publicar aviso", chapter: "Mi campaña", records: "Todas las personas de Records y sus grupos", group: "Todas las personas de Fleet Maintenance y sus grupos",
      shared: "Estos grupos no se ofrecen porque sus nombres se parecen, para que un aviso no llegue al grupo equivocado. Elige otros destinatarios.",
      again: "Este aviso no se publicó. Elige quién lo recibe antes de volver a publicarlo.",
      changed: "Los destinatarios que elegiste ya no se ofrecen. Elige quién recibe este aviso." },
  };
  const sends = (client) => client.rpc.mock.calls.filter(([name]) => name.startsWith("publish_"));

  it("reads look-alike letters only in words written with them", () => {
    expect(noticeNameReadings("Fleet")).toEqual(["Fleet"]);
    expect(noticeNameReadings("Flеet")).toContain("Fleet");
    expect(noticeNameReadings("Іnfo")).toEqual(expect.arrayContaining(["lnfo", "Info"]));
    // A word with a letter of its own script that looks like no Latin letter is read as written.
    expect(noticeNameReadings("Север")).toEqual(["Север"]);
    expect(noticeNameReadings("東京 Север")).toEqual(["東京 Север"]);
  });

  it.each([
    ["Fleet and a Cyrillic е", "Fleet", "Flеet"],
    ["a Cyrillic capital I", "Info", "Іnfo"],
    ["a palochka", "Pilot", "PiӀot"],
    ["a whole word of Cyrillic look-alikes", "BOB", "ВОВ"],
    ["a Greek omicron", "Ops", "Οps"],
  ])("offers neither of two groups that look alike: %s", async (_why, latin, lookAlike) => {
    const client = backend([row("a1111111", latin), row("b2222222", lookAlike), records]);
    const loaded = await loadNoticeAudiences(client, site);
    expect(loaded.filter((entry) => entry.kind === "group").map((entry) => entry.name)).toEqual(["Records"]);
    expect(loaded.ambiguousGroupNames).toEqual([latin, lookAlike]);
  });

  it("keeps names in other scripts and distinct Latin names on offer", async () => {
    const names = ["Москва", "Север", "東京", "القاهرة", "Αθήνα", "Moskva", "Mill", "Mili", "Fleet Maintenance"];
    const rows = names.map((name, index) => row(`c${index}333333`.slice(0, 8), name));
    expect(await offeredNames(rows)).toEqual(names);
  });

  it("gives names without look-alike letters the same result as before, blank and direction-marked names included", async () => {
    const rows = [group, { ...group, id: "77777777-7777-4777-8777-777777777777", name: "Fleet​ Maintenance" },
      row("d4444444", "⠀"), row("e5555555", "‮TEELF‬"), records];
    expect(await offeredNames(rows)).toEqual(await offeredNames(rows, context));
    expect(await offeredNames(rows)).toEqual(["⠀", "‮TEELF‬", "Records"]);
  });

  function mount(client, lang, rows) {
    return render(<LanguageProvider lang={lang}><OfficerNoticeDesk canPostOrganization api={{
      loadAudiences: () => loadNoticeAudiences(client, site),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), site, args[4]),
      listMine: async () => ({ notices: [], hasMore: false }),
      listDrafts: async () => [],
    }} /></LanguageProvider>);
  }

  it.each(["en", "es"])("names the look-alike pair, offers neither and chooses nothing in their place (%s)", async (lang) => {
    const w = words[lang];
    const client = backend([{ ...group, name: "Fleet" }, fleetCyrillic, records]);
    mount(client, lang);
    expect(await screen.findByRole("radio", { name: w.chapter })).toBeChecked();
    expect(screen.getByRole("radio", { name: w.records })).not.toBeChecked();
    expect(screen.queryAllByRole("radio", { name: /Fl.et/ })).toHaveLength(0);
    expect(screen.getByText(w.shared)).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Fleet", "Flеet"]);
    expect(screen.queryByText(/555555|111111/)).toBeNull();
  });

  it.each(["en", "es"])("a look-alike sibling that appears before Post stops the send and keeps the text (%s)", async (lang) => {
    const w = words[lang];
    const rows = [group, records];
    const client = backend(rows);
    mount(client, lang);
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Offline" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Group only" } });
    rows.push({ ...fleetCyrillic, name: "Flеet Maintenance" });
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    fireEvent.click(await screen.findByRole("button", { name: /Reload audiences|Volver a cargar destinatarios/ }));
    expect(await screen.findByRole("radio", { name: w.chapter })).not.toBeChecked();
    expect(screen.getAllByRole("radio").filter((radio) => radio.checked)).toHaveLength(0);
    expect(screen.getByText(w.again)).toBeTruthy();
    expect(screen.getByText(w.shared)).toBeTruthy();
    expect(screen.getByLabelText(w.body)).toHaveValue("Group only");
    expect(sends(client)).toEqual([]);
  });

  it.each(["en", "es"])("a refresh that brings a look-alike sibling owes a choice; the exact group posts while unchanged (%s)", async (lang) => {
    const w = words[lang];
    const rows = [group, records];
    const client = backend(rows);
    const api = () => ({
      loadAudiences: () => loadNoticeAudiences(client, site),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), site, args[4]),
      listMine: async () => ({ notices: [], hasMore: false }), listDrafts: async () => [],
    });
    const view = (current) => <LanguageProvider lang={lang}><OfficerNoticeDesk key="actor:admin:chapter-a" canPostOrganization api={current} /></LanguageProvider>;
    const { rerender } = render(view(api()));
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Only Fleet" } });
    rerender(view(api()));
    expect(await screen.findByRole("radio", { name: w.group })).toBeChecked();
    rows.push({ ...fleetCyrillic, name: "Fleet Maintеnance" });
    rerender(view(api()));
    expect(await screen.findByRole("radio", { name: w.chapter })).not.toBeChecked();
    expect(screen.getAllByRole("radio").filter((radio) => radio.checked)).toHaveLength(0);
    expect(screen.getByText(w.changed)).toBeTruthy();
    expect(screen.getByLabelText(w.body)).toHaveValue("Only Fleet");
    expect(sends(client)).toEqual([]);
    rows.pop();
    rerender(view(api()));
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Synthetic" } });
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(sends(client).map(([name, fields]) => [name, fields.p_group])).toEqual([["publish_group_notice", groupId]]));
  });
});

// #9491: an audience-only change
// keeps the unsent words and owes a new choice (units and committees too);
// a confirmed loss of posting access clears them; a failed or refused lookup
// never does; a post awaiting confirmation keeps its text, recipient and key.
describe("unsent notice text when the audience or posting access changes", () => {
  const words = {
    en: { title: "Title", body: "Notice", post: "Post notice", reload: "Reload audiences", chapter: "My campaign", unit: "Unit: Shop A", committee: "Committee: Safety",
      group: "Everyone in Fleet Maintenance and its groups", changed: "The audience you chose is no longer offered. Choose who receives this notice.",
      ended: "Your posting access ended, so this unsent notice was cleared.", failed: "Your notice audience could not be checked. Reload audiences before sending.",
      pendingHeading: "Posting not confirmed", showMsg: "Show notice message", retry: "Retry original",
      pendingUnavailable: "The original audience is no longer offered. Check sent notices or discard this attempt." },
    es: { title: "Título", body: "Aviso", post: "Publicar aviso", reload: "Volver a cargar destinatarios", chapter: "Mi campaña", unit: "Unidad: Shop A", committee: "Comité: Safety",
      group: "Todas las personas de Fleet Maintenance y sus grupos", changed: "Los destinatarios que elegiste ya no se ofrecen. Elige quién recibe este aviso.",
      ended: "Ya no tienes acceso para publicar avisos, así que se borró este aviso sin enviar.", failed: "No se pudo comprobar quién puede recibir tu aviso. Vuelve a cargar los destinatarios antes de enviarlo.",
      pendingHeading: "Publicación sin confirmar", showMsg: "Mostrar mensaje del aviso", retry: "Reintentar original",
      pendingUnavailable: "Los destinatarios originales ya no se ofrecen. Revisa los avisos publicados o descarta este intento." },
  };
  const scopes = () => [
    { role: "steward", notices: true, name: "Shop A", unitId: "unit-a" },
    { role: "steward", notices: true, name: "Safety", committeeId: "committee-s" },
  ];
  function office(role) {
    const state = { answer: { data: { chapterId: "chapter-a", notices: true, unscopedNotices: true, scopes: scopes() }, error: null }, groups: [group], publish: null };
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_chapter_office_access") return state.answer;
      if (name === "list_notice_audience_groups") return { data: state.groups, error: null };
      return state.publish ?? { data: { broadcastId: "notice-1" }, error: null };
    }) };
    const ctx = { chapterId: "chapter-a", role, canPostOrganization: role !== "steward", includeGroups: true };
    return { state, client, ctx };
  }
  function desk({ client, ctx }, lang, actorId = "actor-a") {
    const api = (who = actorId) => ({
      actorId: who,
      loadAudiences: () => loadNoticeAudiences(client, ctx),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), ctx, args[4]),
      listMine: async () => ({ notices: [], hasMore: false }), listDrafts: async () => [],
    });
    const view = (current) => <LanguageProvider lang={lang}><OfficerNoticeDesk key="actor:hat:chapter-a" canPostOrganization={ctx.canPostOrganization} api={current} /></LanguageProvider>;
    const { rerender } = render(view(api()));
    return { refresh: (who) => rerender(view(api(who))) };
  }
  async function write(w, label) {
    fireEvent.click(await screen.findByRole("radio", { name: label }));
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Shift meeting" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "At 4" } });
  }
  const ticked = () => screen.queryAllByRole("radio").filter((radio) => radio.checked);
  const sends = (client) => client.rpc.mock.calls.filter(([name]) => name.startsWith("publish_"));
  const both = (cases) => cases.flatMap((entry) => ["en", "es"].map((lang) => [...entry, lang]));

  it.each(both([
    ["a unit renamed", "unit", (s) => { s.answer.data.scopes[0].name = "Shop B"; }],
    ["a unit removed", "unit", (s) => { s.answer.data.scopes.splice(0, 1); }],
    ["a committee removed", "committee", (s) => { s.answer.data.scopes.splice(1, 1); }],
  ]))("%s: the words stay and a new choice is owed (%s, %s)", async (_why, which, change, lang) => {
    const w = words[lang];
    const setup = office("steward");
    const { refresh } = desk(setup, lang);
    await write(w, w[which]);
    change(setup.state);
    refresh();
    expect(await screen.findByRole("radio", { name: w.chapter })).not.toBeChecked();
    expect(ticked()).toHaveLength(0);
    expect(screen.getByText(w.changed)).toBeTruthy();
    expect(screen.getByLabelText(w.title)).toHaveValue("Shift meeting");
    expect(screen.getByLabelText(w.body)).toHaveValue("At 4");
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(sends(setup.client)).toEqual([]);
  });

  it.each(both([
    ["the office says this hat cannot post notices", (s) => { s.answer = { data: { chapterId: "chapter-a", notices: false, unscopedNotices: false, scopes: [] }, error: null }; }],
    ["the office lookup finds no office", (s) => { s.answer = { data: null, error: null }; }],
  ]))("posting access confirmed lost (%s): the unsent words are cleared (%s)", async (_why, lose, lang) => {
    const w = words[lang];
    const setup = office("steward");
    const { refresh } = desk(setup, lang);
    await write(w, w.unit);
    lose(setup.state);
    refresh();
    expect(await screen.findByText(w.ended)).toBeTruthy();
    expect(screen.getByLabelText(w.title)).toHaveValue("");
    expect(screen.getByLabelText(w.body)).toHaveValue("");
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(sends(setup.client)).toEqual([]);
  });

  it.each(both([
    ["a network failure", { data: null, error: { message: "Network failed" }, status: 503 }],
    ["a refused lookup", { data: null, error: { code: "42501" }, status: 403 }],
    ["an expired sign-in", { data: null, error: { code: "PGRST301", message: "JWT expired" }, status: 401 }],
    ["a renewable token refusal", { data: null, error: { code: "PGRST303" }, status: 401 }],
    ["a generic refusal", { data: null, error: { code: "not_authorized" }, status: 403 }],
  ]))("%s never clears the words; Reload brings the same choice back (%s)", async (_why, answer, lang) => {
    const w = words[lang];
    const setup = office("steward");
    const { refresh } = desk(setup, lang);
    await write(w, w.committee);
    const good = setup.state.answer;
    setup.state.answer = answer;
    refresh();
    expect(await screen.findByText(w.failed)).toBeTruthy();
    expect(screen.getByLabelText(w.body)).toHaveValue("At 4");
    expect(screen.queryByText(w.ended)).toBeNull();
    // A refusal (401 or 403) hides the kept words and blocks posting; a plain failure leaves them in view.
    const refused = answer.status === 401 || answer.status === 403;
    expect(screen.getByLabelText(w.body).closest("[hidden]") !== null).toBe(refused);
    expect(screen.getByLabelText(w.title).closest("[hidden]") !== null).toBe(refused);
    expect(screen.getByRole("button", { name: w.post })).toBeDisabled();
    expect(sends(setup.client)).toEqual([]);
    setup.state.answer = good;
    fireEvent.click(screen.getByRole("button", { name: w.reload }));
    expect(await screen.findByRole("radio", { name: w.committee })).toBeChecked();
    expect(screen.getByLabelText(w.body)).toHaveValue("At 4");
    expect(screen.getByLabelText(w.body).closest("[hidden]")).toBeNull();
    expect(screen.getByLabelText(w.title)).toHaveValue("Shift meeting");
  });

  it.each(["en", "es"])("a refused lookup followed by a confirmed loss clears the hidden words (%s)", async (lang) => {
    const w = words[lang];
    const setup = office("steward");
    const { refresh } = desk(setup, lang);
    await write(w, w.unit);
    setup.state.answer = { data: null, error: { code: "42501" }, status: 403 };
    refresh();
    expect(await screen.findByText(w.failed)).toBeTruthy();
    expect(screen.getByLabelText(w.body).closest("[hidden]")).not.toBeNull();
    setup.state.answer = { data: { chapterId: "chapter-a", notices: false, unscopedNotices: false, scopes: [] }, error: null };
    fireEvent.click(screen.getByRole("button", { name: w.reload }));
    expect(await screen.findByText(w.ended)).toBeTruthy();
    expect(screen.getByLabelText(w.body)).toHaveValue("");
    expect(screen.getByLabelText(w.body).closest("[hidden]")).toBeNull();
    expect(sends(setup.client)).toEqual([]);
  });

  it.each(["en", "es"])("a late refusal from an older read neither hides nor clears (%s)", async (lang) => {
    const w = words[lang];
    const setup = office("steward");
    const { refresh } = desk(setup, lang);
    await write(w, w.unit);
    const good = setup.state.answer;
    let release;
    setup.state.answer = new Promise((done) => { release = done; });
    refresh();
    setup.state.answer = good;
    refresh();
    expect(await screen.findByRole("radio", { name: w.unit })).toBeChecked();
    await act(async () => release({ data: null, error: { code: "42501" }, status: 403 }));
    expect(screen.getByLabelText(w.body).closest("[hidden]")).toBeNull();
    expect(screen.getByLabelText(w.body)).toHaveValue("At 4");
  });

  it.each(["en", "es"])("an empty list alone is not a lost office: the words stay and nothing is sent (%s)", async (lang) => {
    const w = words[lang];
    const setup = office("steward");
    const { refresh } = desk(setup, lang);
    await write(w, w.unit);
    setup.state.answer = { data: { chapterId: "chapter-a", notices: true, unscopedNotices: false, scopes: [] }, error: null };
    refresh();
    expect(await screen.findByText(/Choose a granted audience|Elige destinatarios autorizados/)).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(screen.getByLabelText(w.title)).toHaveValue("Shift meeting");
    expect(screen.getByLabelText(w.body)).toHaveValue("At 4");
    expect(screen.queryByText(w.ended)).toBeNull();
    expect(screen.getByRole("button", { name: w.post })).toBeDisabled();
    expect(sends(setup.client)).toEqual([]);
  });

  it.each(["en", "es"])("a late answer from an older read never clears or ticks (%s)", async (lang) => {
    const w = words[lang];
    const setup = office("steward");
    const { refresh } = desk(setup, lang);
    await write(w, w.unit);
    const good = setup.state.answer;
    let release;
    setup.state.answer = new Promise((done) => { release = done; });
    refresh();
    setup.state.answer = good;
    refresh();
    expect(await screen.findByRole("radio", { name: w.unit })).toBeChecked();
    await act(async () => release({ data: { chapterId: "chapter-a", notices: false, unscopedNotices: false, scopes: [] }, error: null }));
    expect(screen.getByRole("radio", { name: w.unit })).toBeChecked();
    expect(screen.getByLabelText(w.body)).toHaveValue("At 4");
    expect(screen.queryByText(w.ended)).toBeNull();
  });

  it.each(["en", "es"])("a lookup refused at Post keeps the words and owes a choice; nothing is sent (%s)", async (lang) => {
    const w = words[lang];
    const setup = office("steward");
    desk(setup, lang);
    await write(w, w.chapter);
    const good = setup.state.answer;
    setup.state.answer = { data: null, error: { code: "42501" }, status: 403 };
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findByRole("button", { name: w.reload })).toBeTruthy();
    expect(screen.getByLabelText(w.body)).toHaveValue("At 4");
    expect(screen.getByLabelText(w.body).closest("[hidden]")).not.toBeNull();
    expect(screen.getByRole("button", { name: w.post })).toBeDisabled();
    expect(screen.queryByText(w.ended)).toBeNull();
    expect(sends(setup.client)).toEqual([]);
    setup.state.answer = good;
    fireEvent.click(screen.getByRole("button", { name: w.reload }));
    expect(await screen.findByRole("radio", { name: w.chapter })).not.toBeChecked();
    expect(screen.getByLabelText(w.body).closest("[hidden]")).toBeNull();
    expect(screen.getByLabelText(w.body)).toHaveValue("At 4");
  });

  it.each(["en", "es"])("a refused group list is not a lost office: the words stay (%s)", async (lang) => {
    const w = words[lang];
    const setup = office("admin");
    const { refresh } = desk(setup, lang);
    await write(w, w.chapter);
    const answer = setup.client.rpc.getMockImplementation();
    setup.client.rpc.mockImplementation(async (name, fields) => (name === "list_notice_audience_groups" ? { data: null, error: { code: "42501" }, status: 403 } : answer(name, fields)));
    refresh();
    expect(await screen.findByText(w.failed)).toBeTruthy();
    expect(screen.getByLabelText(w.body)).toHaveValue("At 4");
    expect(screen.queryByText(w.ended)).toBeNull();
    expect(sends(setup.client)).toEqual([]);
  });

  it.each(["en", "es"])("a post awaiting confirmation keeps its separate card, text, recipient and key through a loss and a refresh (%s)", async (lang) => {
    const w = words[lang];
    const setup = office("admin");
    const { refresh } = desk(setup, lang);
    await write(w, w.group);
    setup.state.publish = { data: null, error: { message: "Network failed" }, status: 503 };
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(sends(setup.client)).toHaveLength(1));
    expect(await screen.findByText(w.pendingHeading)).toBeTruthy();
    const firstKey = sends(setup.client)[0][1].p_idempotency_key;
    const good = setup.state.answer;
    setup.state.answer = { data: { chapterId: "chapter-a", notices: false, unscopedNotices: false, scopes: [] }, error: null };
    refresh();
    expect(await screen.findByText(w.pendingUnavailable)).toBeTruthy();
    expect(screen.queryByText(w.ended)).toBeNull();
    expect(screen.getByRole("button", { name: w.retry })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: w.showMsg }));
    expect(screen.getByText("At 4")).toBeTruthy();
    setup.state.answer = good;
    setup.state.publish = null;
    refresh();
    await waitFor(() => expect(screen.getByRole("button", { name: w.retry })).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(screen.getByRole("button", { name: w.retry }));
    await waitFor(() => expect(sends(setup.client)).toHaveLength(2));
    expect(sends(setup.client)[1][0]).toBe("publish_group_notice");
    expect(sends(setup.client)[1][1].p_group).toBe(groupId);
    expect(sends(setup.client)[1][1].p_idempotency_key).toBe(firstKey);
    expect(await screen.findByLabelText(w.title)).toHaveValue("");
  });

  it.each(["en", "es"])("another person on a rebuilt desk clears the unconfirmed card and starts a new key (%s)", async (lang) => {
    const w = words[lang];
    const setup = office("admin");
    const { refresh } = desk(setup, lang);
    await write(w, w.group);
    setup.state.publish = { data: null, error: { message: "Network failed" }, status: 503 };
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(sends(setup.client)).toHaveLength(1));
    expect(await screen.findByText(w.pendingHeading)).toBeTruthy();
    setup.state.publish = null;
    refresh("actor-b");
    expect(screen.queryByText(w.pendingHeading)).toBeNull();
    expect(screen.queryByText("Shift meeting")).toBeNull();
    await write(w, w.group);
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(sends(setup.client)).toHaveLength(2));
    expect(sends(setup.client)[1][1].p_idempotency_key).not.toBe(sends(setup.client)[0][1].p_idempotency_key);
  });

  it.each(["en", "es"])("access found lost at Post clears the unsent words and sends nothing (%s)", async (lang) => {
    const w = words[lang];
    const setup = office("steward");
    desk(setup, lang);
    await write(w, w.chapter);
    setup.state.answer = { data: { chapterId: "chapter-a", notices: false, unscopedNotices: false, scopes: [] }, error: null };
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findByText(w.ended)).toBeTruthy();
    expect(screen.getByLabelText(w.body)).toHaveValue("");
    expect(sends(setup.client)).toEqual([]);
  });
});

// #9491: on the website, a post whose
// confirmation is uncertain replaces the editor with a separate card holding
// the original words, original audience and retry key, with Check sent notices,
// Retry original, expandable message, and confirmed Discard opening a blank notice.
describe("unconfirmed website notice confirmation card", () => {
  const words = {
    en: {
      title: "Title", body: "Notice", post: "Post notice", chapter: "My campaign",
      group: "Everyone in Fleet Maintenance and its groups",
      heading: "Posting not confirmed",
      toGroup: "To: Everyone in Fleet Maintenance and its groups",
      guidance: "Check your sent notices first. Retrying uses the original post and will not post it twice.",
      showMsg: "Show notice message", hideMsg: "Hide notice message",
      checkSent: "Check sent notices", retry: "Retry original", discard: "Discard…",
      discardTitle: "Discard this unconfirmed notice?",
      discardEffect: "If the notice was already posted, it stays posted.",
      discardBlank: "This only stops retries and opens a blank notice.",
      discardConfirm: "Discard notice", cancel: "Cancel",
      published: "Notice posted. Workers see it under Announcements.",
      publishFailed: "The notice could not be posted. Check it and try again.",
      reload: "Reload audiences",
      unavailable: "The original audience is no longer offered. Check sent notices or discard this attempt.",
      loadFailed: "Your notice audience could not be checked. Reload audiences before sending.",
      archivedTab: "Archived", activeHeading: "Posted notices",
    },
    es: {
      title: "Título", body: "Aviso", post: "Publicar aviso", chapter: "Mi campaña",
      group: "Todas las personas de Fleet Maintenance y sus grupos",
      heading: "Publicación sin confirmar",
      toGroup: "Para: Todas las personas de Fleet Maintenance y sus grupos",
      guidance: "Revisa primero tus avisos publicados. Reintentar usa el aviso original y no lo publicará dos veces.",
      showMsg: "Mostrar mensaje del aviso", hideMsg: "Ocultar mensaje del aviso",
      checkSent: "Revisar avisos publicados", retry: "Reintentar original", discard: "Descartar…",
      discardTitle: "¿Descartar este aviso sin confirmar?",
      discardEffect: "Si el aviso ya se publicó, seguirá publicado.",
      discardBlank: "Esto solo detiene los reintentos y abre un aviso en blanco.",
      discardConfirm: "Descartar aviso", cancel: "Cancelar",
      published: "Aviso publicado. Los trabajadores lo ven en Comunicados.",
      publishFailed: "No se pudo publicar el aviso. Revísalo e inténtalo de nuevo.",
      reload: "Volver a cargar destinatarios",
      unavailable: "Los destinatarios originales ya no se ofrecen. Revisa los avisos publicados o descarta este intento.",
      loadFailed: "No se pudo comprobar quién puede recibir tu aviso. Vuelve a cargar los destinatarios antes de enviarlo.",
      archivedTab: "Archivados", activeHeading: "Avisos publicados",
    },
  };
  function harness(lang, { draft = null } = {}) {
    const state = {
      office: { data: { chapterId: "chapter-a", notices: true, unscopedNotices: true, scopes: [] }, error: null },
      groups: [group],
      publish: { data: null, error: { code: "", message: "TypeError: Failed to fetch" } },
      sent: [],
    };
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_chapter_office_access") return state.office;
      if (name === "list_notice_audience_groups") return { data: state.groups, error: null };
      return state.publish ?? { data: { broadcastId: "notice-confirmed" }, error: null };
    }) };
    const ctx = { chapterId: "chapter-a", role: "admin", canPostOrganization: true, includeGroups: true, nameReadings: noticeNameReadings };
    const listMine = vi.fn(async (_before, archived = false) => ({ notices: archived ? [] : state.sent, hasMore: false }));
    const resolveDraft = vi.fn().mockResolvedValue({});
    const listDrafts = vi.fn().mockResolvedValue(draft ? [draft] : []);
    const makeApi = (actorId = "actor-a") => ({
      actorId,
      loadAudiences: () => loadNoticeAudiences(client, ctx),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), ctx, args[4]),
      listMine, listDrafts, resolveDraft,
      restore: vi.fn().mockResolvedValue({}),
    });
    const view = (api) => <LanguageProvider lang={lang}><OfficerNoticeDesk key="actor:admin:chapter-a" canPostOrganization api={api} /></LanguageProvider>;
    const rendered = render(view(makeApi()));
    const sends = () => client.rpc.mock.calls.filter(([name]) => name.startsWith("publish_"));
    return { state, client, listMine, resolveDraft, sends, refresh: (actorId) => rendered.rerender(view(makeApi(actorId))) };
  }

  it.each(["en", "es"])("replaces the editor with a separate card, expands the message, checks sent notices, and retries the exact original post (%s)", async (lang) => {
    const w = words[lang];
    const draft = { id: "ev-draft-1", title: "Meeting moved to Tuesday", body: "Join us at 6 pm." };
    const h = harness(lang, { draft });
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^(?:Use draft|Usar borrador): ${draft.title}$`) }));
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findByText(w.heading)).toBeTruthy();
    // Editor and event-draft loader are replaced while confirmation is pending.
    expect(screen.queryByLabelText(w.title)).toBeNull();
    expect(screen.queryByLabelText(w.body)).toBeNull();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(screen.getByText("Meeting moved to Tuesday")).toBeTruthy();
    expect(screen.getByText(w.toGroup)).toBeTruthy();
    expect(screen.getByText(w.guidance)).toBeTruthy();
    // Message is collapsed until expanded.
    expect(screen.queryByText("Join us at 6 pm.")).toBeNull();
    const toggle = screen.getByRole("button", { name: w.showMsg });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByText("Join us at 6 pm.")).toBeTruthy();
    expect(screen.getByRole("button", { name: w.hideMsg })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: w.hideMsg }));
    expect(screen.queryByText("Join us at 6 pm.")).toBeNull();
    // Check sent notices switches back from Archived to Active and reloads Posted notices without clearing the card.
    fireEvent.click(screen.getByRole("button", { name: w.archivedTab }));
    h.state.sent = [{ id: "bc-old", title: "Earlier notice", body: "Body", locale: lang, audience: "chapter", publishedAt: "2026-12-13T12:00:00Z", retracted: false, readCount: 0, audienceCount: 3 }];
    fireEvent.click(screen.getByRole("button", { name: w.checkSent }));
    expect(await screen.findByText("Earlier notice")).toBeTruthy();
    expect(screen.getByRole("heading", { name: w.activeHeading })).toBeTruthy();
    expect(screen.getByText(w.heading)).toBeTruthy();
    // Retry original sends exact title, body, locale, group and retry key, resolves the draft, and returns to a blank form.
    const firstCall = h.sends()[0];
    h.state.publish = null;
    fireEvent.click(screen.getByRole("button", { name: w.retry }));
    await waitFor(() => expect(h.sends()).toHaveLength(2));
    expect(h.sends()[1]).toEqual(firstCall);
    expect(h.resolveDraft).toHaveBeenCalledWith("ev-draft-1", "published");
    expect(await screen.findByText(w.published)).toBeTruthy();
    expect(screen.queryByText(w.heading)).toBeNull();
    expect(screen.getByLabelText(w.title)).toHaveValue("");
    expect(screen.getByLabelText(w.body)).toHaveValue("");
    expect(await screen.findByRole("radio", { name: w.chapter })).toBeChecked();
  });

  it.each(["en", "es"])("Discard asks for confirmation first, then opens a blank notice with a fresh key (%s)", async (lang) => {
    const w = words[lang];
    const h = harness(lang);
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Old title" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Old body" } });
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findByText(w.heading)).toBeTruthy();
    const firstKey = h.sends()[0][1].p_idempotency_key;
    // Open Discard confirmation and Cancel: card stays held.
    fireEvent.click(screen.getByRole("button", { name: w.discard }));
    const dialog = screen.getByTestId("confirm-action");
    expect(within(dialog).getByText(w.discardEffect)).toBeTruthy();
    expect(within(dialog).getByText(w.discardBlank)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: w.cancel }));
    expect(screen.getByText(w.heading)).toBeTruthy();
    // Confirm Discard: stops retries, opens blank form, never copies old words, next post uses a new key.
    fireEvent.click(screen.getByRole("button", { name: w.discard }));
    fireEvent.click(within(screen.getByTestId("confirm-action")).getByRole("button", { name: w.discardConfirm }));
    expect(screen.queryByText(w.heading)).toBeNull();
    expect(screen.getByLabelText(w.title)).toHaveValue("");
    expect(screen.getByLabelText(w.body)).toHaveValue("");
    expect(await screen.findByRole("radio", { name: w.chapter })).toBeChecked();
    h.state.publish = null;
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Fresh notice" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Fresh body" } });
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    await waitFor(() => expect(h.sends()).toHaveLength(2));
    expect(h.sends()[1][0]).toBe("publish_chapter_office_notice");
    expect(h.sends()[1][1].p_idempotency_key).not.toBe(firstKey);
  });

  it.each(["en", "es"])("keeps the card held when a retry hits a server refusal (54000, 57014 or 42501) (%s)", async (lang) => {
    const w = words[lang];
    const h = harness(lang);
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Uncertain first" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Body text" } });
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findByText(w.heading)).toBeTruthy();
    const firstKey = h.sends()[0][1].p_idempotency_key;
    // Retry refused with 57014 statement timeout: earlier uncertain try may still have posted, so card stays held.
    h.state.publish = { data: null, error: { code: "57014", message: "statement timeout" } };
    fireEvent.click(screen.getByRole("button", { name: w.retry }));
    expect(await screen.findByText(w.publishFailed)).toBeTruthy();
    expect(screen.getByText(w.heading)).toBeTruthy();
    expect(h.sends()[1][1].p_idempotency_key).toBe(firstKey);
    // Retry refused with 42501: card STILL stays held (not replaced by editable form), retry disabled until reload.
    h.state.publish = { data: null, error: { code: "42501", message: "forbidden" }, status: 403 };
    fireEvent.click(screen.getByRole("button", { name: w.retry }));
    expect(await screen.findByText(w.unavailable)).toBeTruthy();
    expect(screen.getByText(w.heading)).toBeTruthy();
    expect(screen.queryByLabelText(w.title)).toBeNull();
    expect(screen.getByRole("button", { name: w.retry })).toHaveAttribute("aria-disabled", "true");
    // After Reload succeeds and publish succeeds, Retry original finishes with the same key.
    h.state.publish = null;
    fireEvent.click(screen.getByRole("button", { name: w.reload }));
    await waitFor(() => expect(screen.getByRole("button", { name: w.retry })).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(screen.getByRole("button", { name: w.retry }));
    await waitFor(() => expect(h.sends()).toHaveLength(4));
    expect(h.sends()[3][1].p_idempotency_key).toBe(firstKey);
    expect(await screen.findByText(w.published)).toBeTruthy();
  });

  it.each(["en", "es"])("hides the expanded message and disables retry during a refused office lookup while pending (%s)", async (lang) => {
    const w = words[lang];
    const h = harness(lang);
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Held title" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Sensitive body" } });
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findByText(w.heading)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: w.showMsg }));
    expect(screen.getByText("Sensitive body")).toBeTruthy();
    const good = h.state.office;
    h.state.office = { data: null, error: { code: "42501" }, status: 403 };
    h.refresh();
    expect(await screen.findByText(w.loadFailed)).toBeTruthy();
    expect(screen.queryByText("Sensitive body")).toBeNull();
    expect(screen.queryByRole("button", { name: w.showMsg })).toBeNull();
    expect(screen.getByRole("button", { name: w.retry })).toHaveAttribute("aria-disabled", "true");
    h.state.office = good;
    h.state.publish = null;
    fireEvent.click(screen.getByRole("button", { name: w.reload }));
    await waitFor(() => expect(screen.getByRole("button", { name: w.retry })).not.toHaveAttribute("aria-disabled"));
    expect(screen.getByRole("button", { name: w.showMsg })).toBeTruthy();
  });

  it.each(["en", "es"])("keeps the editable form on a definite server refusal on the first try (%s)", async (lang) => {
    const w = words[lang];
    const h = harness(lang);
    h.state.publish = { data: null, error: { code: "54000", message: "broadcast limit reached: 5 per steward per day" } };
    fireEvent.click(await screen.findByRole("radio", { name: w.group }));
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Over limit" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Still editable" } });
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findByText(w.publishFailed)).toBeTruthy();
    expect(screen.queryByText(w.heading)).toBeNull();
    expect(screen.getByLabelText(w.title)).toHaveValue("Over limit");
    expect(screen.getByLabelText(w.body)).toHaveValue("Still editable");
  });
});

// Regressions: each case pins one exact scenario.
describe("group audience regressions", () => {
  const words = {
    en: {
      title: "Title", body: "Notice", locale: "Language", post: "Post notice", reload: "Reload audiences",
      chapter: "My campaign", unitA: "Unit: Shop A", committeeA: "Committee: Safety",
      heading: "Posting not confirmed", showMsg: "Show notice message", retry: "Retry original",
      discard: "Discard…", discardConfirm: "Discard notice", published: "Notice posted. Workers see it under Announcements.",
      unavailable: "The original audience is no longer offered. Check sent notices or discard this attempt.",
      shared: "These groups are not offered because their names look alike, so a notice cannot reach the wrong one. Choose another audience.",
      again: "This notice was not posted. Choose who receives it before posting again.",
    },
    es: {
      title: "Título", body: "Aviso", locale: "Idioma", post: "Publicar aviso", reload: "Volver a cargar destinatarios",
      chapter: "Mi campaña", unitA: "Unidad: Shop A", committeeA: "Comité: Safety",
      heading: "Publicación sin confirmar", showMsg: "Mostrar mensaje del aviso", retry: "Reintentar original",
      discard: "Descartar…", discardConfirm: "Descartar aviso", published: "Aviso publicado. Los trabajadores lo ven en Comunicados.",
      unavailable: "Los destinatarios originales ya no se ofrecen. Revisa los avisos publicados o descarta este intento.",
      shared: "Estos grupos no se ofrecen porque sus nombres se parecen, para que un aviso no llegue al grupo equivocado. Elige otros destinatarios.",
      again: "Este aviso no se publicó. Elige quién lo recibe antes de volver a publicarlo.",
    },
  };

  it.each(["en", "es"])("P1: Retry original refuses without dispatch when chapter access narrows to unit B without a rerender (%s)", async (lang) => {
    const w = words[lang];
    const state = {
      office: { data: { chapterId: "chapter-a", notices: true, unscopedNotices: true, scopes: [] }, error: null },
      publish: { data: null, error: { code: "", message: "TypeError: Failed to fetch" } },
    };
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_chapter_office_access") return state.office;
      return state.publish ?? { data: { broadcastId: "notice-1" }, error: null };
    }) };
    const ctx = { chapterId: "chapter-a", role: "steward", canPostOrganization: false };
    const api = {
      actorId: "steward-a",
      loadAudiences: () => loadNoticeAudiences(client, ctx),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), ctx, args[4]),
      listMine: async () => ({ notices: [], hasMore: false }),
      listDrafts: async () => [],
    };
    render(<LanguageProvider lang={lang}><OfficerNoticeDesk api={api} /></LanguageProvider>);
    expect(await screen.findByRole("radio", { name: w.chapter })).toBeChecked();
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Chapter notice" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "For the whole campaign" } });
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    expect(await screen.findByText(w.heading)).toBeTruthy();
    const publishes = () => client.rpc.mock.calls.filter(([name]) => name.startsWith("publish_"));
    expect(publishes()).toHaveLength(1);
    expect(publishes()[0][1].p_unit).toBeNull();
    // Permission narrows to Unit B only, with NO UI refresh/rerender.
    state.office = { data: { chapterId: "chapter-a", notices: true, unscopedNotices: false, scopes: [{ role: "steward", notices: true, unitId: "unit-b", name: "Unit B" }] }, error: null };
    state.publish = null;
    fireEvent.click(screen.getByRole("button", { name: w.retry }));
    expect(await screen.findByText(w.unavailable)).toBeTruthy();
    expect(publishes()).toHaveLength(1);
    expect(screen.getByText(w.heading)).toBeTruthy();
    expect(screen.getByRole("button", { name: w.retry })).toHaveAttribute("aria-disabled", "true");
  });

  it.each(["en", "es"])("P1: Post refuses without dispatch when a chosen unit or committee is renamed without a rerender (%s)", async (lang) => {
    const w = words[lang];
    for (const [which, scope, renamed] of [
      ["unitA", { role: "steward", notices: true, unitId: "unit-a", name: "Shop A" }, { role: "steward", notices: true, unitId: "unit-a", name: "Shop B" }],
      ["committeeA", { role: "steward", notices: true, committeeId: "comm-a", name: "Safety" }, { role: "steward", notices: true, committeeId: "comm-a", name: "Bargaining" }],
    ]) {
      const state = { office: { data: { chapterId: "chapter-a", notices: true, unscopedNotices: false, scopes: [scope] }, error: null } };
      const client = { rpc: vi.fn(async (name) => (name === "get_chapter_office_access" ? state.office : { data: { broadcastId: "notice-1" }, error: null })) };
      const ctx = { chapterId: "chapter-a", role: "steward", canPostOrganization: false };
      const api = {
        actorId: "steward-a",
        loadAudiences: () => loadNoticeAudiences(client, ctx),
        publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), ctx, args[4]),
        listMine: async () => ({ notices: [], hasMore: false }),
        listDrafts: async () => [],
      };
      const view = render(<LanguageProvider lang={lang}><OfficerNoticeDesk api={api} /></LanguageProvider>);
      expect(await screen.findByRole("radio", { name: w[which] })).toBeChecked();
      fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Scoped update" } });
      fireEvent.change(screen.getByLabelText(w.body), { target: { value: "For this scope only" } });
      state.office = { data: { chapterId: "chapter-a", notices: true, unscopedNotices: false, scopes: [renamed] }, error: null };
      fireEvent.click(screen.getByRole("button", { name: w.post }));
      expect(await screen.findByRole("button", { name: w.reload })).toBeTruthy();
      expect(client.rpc.mock.calls.filter(([name]) => name.startsWith("publish_"))).toEqual([]);
      view.unmount();
    }
  });

  it.each(["en", "es"])("P1: refused office lookup actually hides unsent fields under classic styles.css and restores visibility on Reload (%s)", async (lang) => {
    const w = words[lang];
    const classicCss = readFileSync("src/styles.css", "utf8");
    const labelRule = classicCss.match(/\.cwk-form__label\s*\{[^}]+\}/)?.[0];
    expect(labelRule).toBeTruthy();
    const style = document.createElement("style");
    style.textContent = labelRule;
    document.head.appendChild(style);
    try {
      const good = { data: { chapterId: "chapter-a", notices: true, unscopedNotices: true, scopes: [] }, error: null };
      const state = { office: good };
      const client = { rpc: vi.fn(async (name) => (name === "get_chapter_office_access" ? state.office : { data: { broadcastId: "notice-1" }, error: null })) };
      const ctx = { chapterId: "chapter-a", role: "steward", canPostOrganization: false };
      const makeApi = () => ({
        actorId: "steward-a",
        loadAudiences: () => loadNoticeAudiences(client, ctx),
        publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), ctx, args[4]),
        listMine: async () => ({ notices: [], hasMore: false }),
        listDrafts: async () => [],
      });
      const view = (api) => <LanguageProvider lang={lang}><OfficerNoticeDesk key="steward-a:steward:chapter-a" api={api} /></LanguageProvider>;
      const { rerender } = render(view(makeApi()));
      expect(await screen.findByRole("radio", { name: w.chapter })).toBeChecked();
      fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Private draft" } });
      fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Must stay hidden on 42501" } });
      // Check real computed display:none on an ancestor (jest-dom's toBeVisible
      // alone treats the HTML hidden attribute as invisible even when author
      // CSS `.cwk-form__label { display: flex }` overrides it in browsers).
      const computedHidden = (node) => {
        for (let current = node; current && current.nodeType === 1; current = current.parentElement) {
          if (getComputedStyle(current).display === "none") return true;
        }
        return false;
      };
      expect(computedHidden(screen.getByLabelText(w.title))).toBe(false);
      expect(computedHidden(screen.getByLabelText(w.body))).toBe(false);
      state.office = { data: null, error: { code: "42501" }, status: 403 };
      rerender(view(makeApi()));
      expect(await screen.findByRole("button", { name: w.reload })).toBeTruthy();
      expect(computedHidden(screen.getByLabelText(w.title))).toBe(true);
      expect(computedHidden(screen.getByLabelText(w.body))).toBe(true);
      expect(computedHidden(screen.getByLabelText(w.locale))).toBe(true);
      expect(screen.getByLabelText(w.title)).not.toBeVisible();
      expect(screen.getByLabelText(w.body)).not.toBeVisible();
      expect(screen.getByLabelText(w.locale)).not.toBeVisible();
      state.office = good;
      fireEvent.click(screen.getByRole("button", { name: w.reload }));
      expect(await screen.findByRole("radio", { name: w.chapter })).toBeChecked();
      expect(computedHidden(screen.getByLabelText(w.title))).toBe(false);
      expect(computedHidden(screen.getByLabelText(w.body))).toBe(false);
      expect(computedHidden(screen.getByLabelText(w.locale))).toBe(false);
      expect(screen.getByLabelText(w.title)).toBeVisible();
      expect(screen.getByLabelText(w.body)).toBeVisible();
      expect(screen.getByLabelText(w.title)).toHaveValue("Private draft");
      expect(screen.getByLabelText(w.body)).toHaveValue("Must stay hidden on 42501");
    } finally {
      style.remove();
    }
  });

  it.each(["en", "es"])("P2: mixed per-position look-alikes (Illinois vs \u0406\u04C0linois) are withheld at load and stop Post while distinct Latin names stay offered (%s)", async (lang) => {
    const w = words[lang];
    const site = { ...context, nameReadings: noticeNameReadings };
    const illinois = { ...group, id: "a1111111-1111-4111-8111-111111111111", name: "Illinois" };
    const lookAlike = { ...group, id: "b2222222-2222-4222-8222-222222222222", name: "\u0406\u04C0linois" };
    const latinDistinct = { ...group, id: "c3333333-3333-4333-8333-333333333333", name: "lIllinois" };
    const records = { ...group, id: "44444444-4444-4444-8444-444444444444", name: "Records" };
    // At load: Illinois + ІӀlinois withheld, Records kept.
    const loaded = await loadNoticeAudiences(backend([illinois, lookAlike, records]), site);
    expect(loaded.filter((entry) => entry.kind === "group").map((entry) => entry.name)).toEqual(["Records"]);
    expect(loaded.ambiguousGroupNames).toEqual(["Illinois", "\u0406\u04C0linois"]);
    // Distinct Latin-only names remain selectable.
    const latinOnly = await loadNoticeAudiences(backend([illinois, latinDistinct, records]), site);
    expect(latinOnly.filter((entry) => entry.kind === "group").map((entry) => entry.name)).toEqual(["Illinois", "lIllinois", "Records"]);
    // Many-position look-alikes compare linearly without permutation blowup.
    const manyA = { ...group, id: "d4444444-4444-4444-8444-444444444444", name: "Il".repeat(12) };
    const manyB = { ...group, id: "e5555555-5555-4555-8555-555555555555", name: "\u04C0".repeat(24) };
    const manyLoaded = await loadNoticeAudiences(backend([manyA, manyB, records]), site);
    expect(manyLoaded.filter((entry) => entry.kind === "group").map((entry) => entry.name)).toEqual(["Records"]);
    // At Post: ІӀlinois appears after Illinois was selected -> stops Post, zero dispatch, names shown on Reload.
    const rows = [illinois, records];
    const client = backend(rows);
    render(<LanguageProvider lang={lang}><OfficerNoticeDesk canPostOrganization api={{
      loadAudiences: () => loadNoticeAudiences(client, site),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), site, args[4]),
      listMine: async () => ({ notices: [], hasMore: false }),
      listDrafts: async () => [],
    }} /></LanguageProvider>);
    const radioLabel = lang === "en" ? "Everyone in Illinois and its groups" : "Todas las personas de Illinois y sus grupos";
    fireEvent.click(await screen.findByRole("radio", { name: radioLabel }));
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Statewide" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Illinois only" } });
    rows.push(lookAlike);
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    fireEvent.click(await screen.findByRole("button", { name: w.reload }));
    expect(await screen.findByText(w.shared)).toBeTruthy();
    expect(screen.getByText(w.again)).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Illinois", "\u0406\u04C0linois"]);
    expect(client.rpc.mock.calls.filter(([name]) => name.startsWith("publish_"))).toEqual([]);
  });

  it.each([
    ["discard", "en"], ["discard", "es"],
    ["retry", "en"], ["retry", "es"],
  ])("P2: edits typed during a delayed Post are preserved after %s without changing the original retry payload (%s)", async (resolution, lang) => {
    const w = words[lang];
    let pendingReply = Promise.withResolvers();
    let failFirst = true;
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_chapter_office_access") return { data: { chapterId: "chapter-a", notices: true, unscopedNotices: true, scopes: [] }, error: null };
      if (name === "list_notice_audience_groups") return { data: [group], error: null };
      if (failFirst) {
        failFirst = false;
        return pendingReply.promise;
      }
      return { data: { broadcastId: "notice-confirmed" }, error: null };
    }) };
    const ctx = { ...context, nameReadings: noticeNameReadings };
    const api = {
      actorId: "actor-a",
      loadAudiences: () => loadNoticeAudiences(client, ctx),
      publish: (...args) => publishNoticeForAudience(client, ...args.slice(0, 4), ctx, args[4]),
      listMine: async () => ({ notices: [], hasMore: false }),
      listDrafts: async () => [],
    };
    render(<LanguageProvider lang={lang}><OfficerNoticeDesk canPostOrganization api={api} /></LanguageProvider>);
    expect(await screen.findByRole("radio", { name: w.chapter })).toBeChecked();
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Original title A" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Original body A" } });
    fireEvent.click(screen.getByRole("button", { name: w.post }));
    const sends = () => client.rpc.mock.calls.filter(([name]) => name.startsWith("publish_"));
    await waitFor(() => expect(sends()).toHaveLength(1));
    // While delayed Post A is in flight, writer edits fields to B.
    fireEvent.change(screen.getByLabelText(w.title), { target: { value: "Later edit B" } });
    fireEvent.change(screen.getByLabelText(w.body), { target: { value: "Later body B" } });
    // Now reply for A is lost.
    await act(async () => pendingReply.resolve({ data: null, error: { code: "", message: "TypeError: Failed to fetch" } }));
    expect(await screen.findByText(w.heading)).toBeTruthy();
    // Confirmation card holds ONLY A, not B.
    expect(screen.getByText("Original title A")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: w.showMsg }));
    expect(screen.getByText("Original body A")).toBeTruthy();
    expect(screen.queryByText("Later edit B")).toBeNull();
    const firstKey = sends()[0][1].p_idempotency_key;
    if (resolution === "discard") {
      fireEvent.click(screen.getByRole("button", { name: w.discard }));
      fireEvent.click(within(screen.getByTestId("confirm-action")).getByRole("button", { name: w.discardConfirm }));
    } else {
      fireEvent.click(screen.getByRole("button", { name: w.retry }));
      await waitFor(() => expect(sends()).toHaveLength(2));
      expect(sends()[1][1]).toMatchObject({ p_title: "Original title A", p_body: "Original body A", p_idempotency_key: firstKey });
      expect(await screen.findByText(w.published)).toBeTruthy();
    }
    // Edits B typed while waiting are preserved in the reopened editor.
    expect(await screen.findByLabelText(w.title)).toHaveValue("Later edit B");
    expect(screen.getByLabelText(w.body)).toHaveValue("Later body B");
  });
});
