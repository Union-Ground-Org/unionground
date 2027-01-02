import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionToast, useActionNotice } from "../src/App.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { AdminView } from "../src/views/AdminView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

const chapters = [{ id: "ch-a", name: "Alder" }];
const desk = { ...fallbackData.adminDesk, organization: { ...fallbackData.adminDesk.organization, scope: "organization", chapters } };
const member = { id: "person", initials: "AR", organizationId: "org", chapterId: "ch-a", organizationRoles: ["admin"] };
const garage = { id: "u1", chapterId: "ch-a", name: "Garage", kind: "worksite", headcount: 38 };
const depot = { ...garage, id: "u2", name: "Depot", headcount: 2 };
const sent = { ...garage, name: "Original" };

function Desk({ lang, api, where, scope, notices }) {
  const { notice, noticeId, setNotice } = useActionNotice();
  function publish(text, options) {
    notices(text);
    setNotice(text, null, options);
  }
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={useKeeper(scope)} onNotice={publish}>
    <div className="sg-app"><main>
      <ActionToast notice={notice} noticeId={noticeId} workspace onDismiss={() => setNotice("")} />
      {where === "messages" ? <p>Messages</p> :
        <WorkspacePages view="admin" hat="admin" location={window.location.href} navigate={vi.fn()} menu={false} explainer={false}>
          <AdminView data={{ member }} api={api} onNotice={publish} />
        </WorkspacePages>}
    </main></div>
  </KeptDraftsProvider></LanguageProvider>;
}

describe.each(["en", "es"])("return to Admin during a unit update (%s)", lang => {
  const word = (key, values) => t(lang, `units.${key}`, values);
  const card = () => within(document.querySelector("#admin-units"));
  const name = () => card().getByLabelText(word("name"));
  const change = value => fireEvent.change(name(), { target: { value } });
  const dirty = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const button = (key, unit = depot) => card().queryByRole("button", { name: word(key, { name: unit.name }) });
  const click = node => act(async () => { fireEvent.click(node); });
  const submit = () => click(name().closest("form").querySelector("button[type=submit]"));

  async function start(archived = false, commitLast = false) {
    const reply = Promise.withResolvers();
    const notices = vi.fn();
    const active = row => archived ? [row] : [row, depot];
    let current = garage;
    const api = {
      loadDesk: async () => ({ ...desk, invitations: { chapter: chapters[0], chapters: [{ ...chapters[0], grantsAccess: true }], items: [] } }),
      loadLocalProfile: async () => ({ units: [], canEdit: false }),
      listChapterUnits: vi.fn(async () => active(current)),
      listArchivedChapterUnits: async () => ({ units: archived ? [depot] : [], more: false }),
      saveChapterUnit: vi.fn(async row => active(row)).mockReturnValueOnce(reply.promise),
      deleteChapterUnit: vi.fn(async () => { archived = true; return active(current); }),
      restoreChapterUnit: vi.fn(async () => { archived = false; return active(current); }),
    };
    function visit(where, scope = "one", client = api) {
      window.history.replaceState({}, "", `/m/admin#admin-${where}`);
      return <Desk {...{ lang, api: client, where, scope, notices }} />;
    }
    const { rerender } = render(visit("organization"));
    await screen.findByLabelText(word("name"));
    await click(button("edit", garage));
    change("Original");
    await submit();
    expect(api.saveChapterUnit.mock.calls).toEqual([[sent]]);
    // Usually only the reply is delayed; a later commit sees the membership change.
    if (!commitLast) current = sent;
    const snapshot = active(sent);
    const finish = () => act(async () => { current = sent; reply.resolve(commitLast ? active(sent) : snapshot); });
    const navigate = (where, scope, client) => act(async () => { rerender(visit(where, scope, client)); });
    async function back(where) {
      await navigate(where);
      expect(document.querySelector("#admin-units")).toBeNull();
      await navigate("organization");
    }
    return { api, back, navigate, finish, notices };
  }

  it.each(["messages", "mfa"])("keeps a later archive after %s and allows explicit Restore", async where => {
    const { api, back, finish } = await start();
    await back(where);
    await click(button("remove"));
    await click(button("removeYes"));
    expect(api.deleteChapterUnit).toHaveBeenCalledExactlyOnceWith("u2");
    checkDepot(false);
    const refresh = Promise.withResolvers();
    api.listChapterUnits.mockReturnValueOnce(refresh.promise);
    await finish();
    checkDepot(false);
    await act(async () => { refresh.reject(new Error("offline")); });
    expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
    checkDepot(false);
    await click(button("restore"));
    expect(api.restoreChapterUnit).toHaveBeenCalledExactlyOnceWith("u2");
    checkDepot(true);
  });

  function checkDepot(active) {
    const profile = within(document.querySelector("#admin-local-profile"));
    expect.soft({
      edit: Boolean(button("edit")),
      archive: Boolean(button("remove")),
      restore: Boolean(button("restore")),
      headcounts: Boolean(profile.queryByText("Depot")),
    }).toEqual({ edit: active, archive: active, restore: !active, headcounts: active });
    expect(profile.getByText("Original")).toBeVisible();
  }

  it.each(["messages", "mfa"])("keeps a later restore after %s despite delayed reads", async where => {
    const { api, back, finish } = await start(true);
    const first = Promise.withResolvers();
    api.listChapterUnits.mockReturnValueOnce(first.promise);
    await back(where);
    await click(button("restore"));
    expect(api.restoreChapterUnit).toHaveBeenCalledExactlyOnceWith("u2");
    checkDepot(true);
    const refresh = Promise.withResolvers();
    api.listChapterUnits.mockReturnValueOnce(refresh.promise);
    await finish();
    checkDepot(true);
    await act(async () => { refresh.reject(new Error("offline")); });
    await act(async () => { first.resolve([garage]); });
    expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
    checkDepot(true);
  });

  it("keeps the archive across another visit until a fresh list arrives", async () => {
    const { api, back, finish } = await start();
    await back("mfa");
    change("Later");
    await click(button("remove"));
    await click(button("removeYes"));
    const first = Promise.withResolvers(), refresh = Promise.withResolvers();
    api.listChapterUnits.mockReturnValueOnce(first.promise).mockReturnValueOnce(refresh.promise);
    await back("messages");
    await finish();
    checkDepot(false);
    await act(async () => { refresh.resolve([sent, { ...depot, id: "u3", name: "Pier" }]); });
    await act(async () => { first.resolve([garage, depot]); });
    checkDepot(false);
    expect(button("edit", { name: "Pier" })).toBeEnabled();
    expect(name()).toHaveValue("Later");
    expect(dirty()).toBe(true);
  });

  it.each([["messages", true], ["messages", false], ["mfa", true], ["mfa", false]])(
    "gives one receipt after %s (later edit remains: %s)", async (where, changed) => {
      const { api, back, navigate, finish, notices } = await start();
      if (!changed) change("Later");
      await back(where);
      change(changed ? "Later" : "Original");
      await finish();
      const receipt = word(changed ? "savedWithDraft" : "created", { name: "Original", chapter: "Alder" });
      expect.soft(document.querySelector(".toast > span")?.textContent).toBe(receipt);
      expect.soft(notices.mock.calls).toEqual([[receipt]]);
      expect(name()).toHaveValue(changed ? "Later" : "");
      await navigate(where);
      await navigate("organization");
      expect(name()).toHaveValue(changed ? "Later" : "");
      expect(dirty()).toBe(changed);
      expect(api.saveChapterUnit.mock.calls).toEqual([[sent]]);
      if (changed) {
        await submit();
        expect(api.saveChapterUnit.mock.calls).toEqual([[sent], [{ ...sent, name: "Later" }]]);
        expect(dirty()).toBe(false);
      }
    },
  );

  it.each(["messages", "mfa"])("keeps the newer server list over a previous restore after %s", async where => {
    const { api, back, finish } = await start(true);
    await back(where);
    await click(button("restore"));
    checkDepot(true);
    // Another administrator archived Depot and added Pier.
    const pier = { ...depot, id: "u3", name: "Pier" };
    api.listChapterUnits.mockResolvedValueOnce([sent, pier]);
    api.listArchivedChapterUnits = async () => ({ units: [depot], more: false });
    await back(where);
    const check = () => {
      checkDepot(false);
      expect.soft(button("edit", pier)).toBeEnabled();
      expect.soft(within(document.querySelector("#admin-local-profile")).queryByText("Pier")).toBeVisible();
    };
    check();
    const refresh = Promise.withResolvers();
    api.listChapterUnits.mockReturnValueOnce(refresh.promise);
    await finish();
    check();
    await act(async () => { refresh.reject(new Error("offline")); });
    check();
  });

  it.each(["messages", "mfa"])("keeps the archive after discarding the draft and revisiting via %s", async where => {
    const { api, back, finish, notices } = await start();
    await back(where);
    change("Later");
    await click(button("cancel"));
    await click(screen.getByRole("button", { name: t(lang, "leave.discard") }));
    expect(name()).toHaveValue("");
    await click(button("remove"));
    await click(button("removeYes"));
    const read = Promise.withResolvers(), refresh = Promise.withResolvers();
    api.listChapterUnits.mockReturnValueOnce(read.promise).mockReturnValueOnce(refresh.promise);
    await back(where);
    notices.mockClear();
    await finish();
    expect(notices.mock.calls).toEqual([[word("created", { name: "Original", chapter: "Alder" })]]);
    expect(dirty()).toBe(false);
    checkDepot(false);
    await act(async () => { refresh.reject(new Error("offline")); });
    await act(async () => { read.resolve([sent, depot]); });
    expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
    checkDepot(false);
  });

  async function holdChange(api, restore) {
    const wait = Promise.withResolvers();
    const method = restore ? api.restoreChapterUnit : api.deleteChapterUnit;
    const commit = method.getMockImplementation();
    method.mockImplementationOnce(async id => { await wait.promise; return commit(id); });
    if (restore) await click(button("restore"));
    else { await click(button("remove")); await click(button("removeYes")); }
    expect(method).toHaveBeenCalledExactlyOnceWith("u2");
    return () => act(async () => { wait.resolve(); });
  }

  it.each([["messages", false], ["mfa", false], ["messages", true], ["mfa", true]])(
    "routes a departed card's result to the current lists after %s (restore: %s)", async (where, restore) => {
      const { api, back, finish, notices } = await start(restore);
      await back(where);
      const commit = await holdChange(api, restore);
      await back(where);
      await finish();
      checkDepot(!restore);
      notices.mockClear();
      const page = Promise.withResolvers();
      api.listArchivedChapterUnits = vi.fn(() => page.promise);
      await commit();
      expect(api.listArchivedChapterUnits).toHaveBeenCalledTimes(1);
      checkDepot(restore);
      await act(async () => { page.resolve({ units: restore ? [] : [depot], more: false }); });
      checkDepot(restore);
      expect(notices).not.toHaveBeenCalled();
    },
  );

  it("does not publish a departed archive in a new scope", async () => {
    const { api, back, navigate, finish, notices } = await start();
    await back("mfa");
    const commit = await holdChange(api, false);
    await navigate("messages", "another");
    await navigate("organization", "another");
    await finish();
    checkDepot(true);
    await commit();
    checkDepot(true);
    expect(notices).not.toHaveBeenCalled();
  });

  it.each(["messages", "mfa"])("keeps a read-confirmed archive before either reply via %s", async where => {
    const { api, back, finish } = await start();
    await back(where);
    const archive = Promise.withResolvers(), refresh = Promise.withResolvers();
    api.deleteChapterUnit.mockReturnValueOnce(archive.promise);
    await click(button("remove"));
    await click(button("removeYes"));
    api.listChapterUnits.mockResolvedValueOnce([sent]).mockReturnValueOnce(refresh.promise);
    api.listArchivedChapterUnits = async () => ({ units: [depot], more: false });
    await back(where);
    checkDepot(false);
    await finish();
    checkDepot(false);
    await act(async () => { refresh.reject(new Error("offline")); });
    expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
    checkDepot(false);
    await act(async () => { archive.resolve([sent]); });
    checkDepot(false);
  });

  it.each(["messages", "mfa"])("retains a rearchive and Pier over both delayed replies via %s", async where => {
    const { api, back, finish } = await start(true);
    await back(where);
    const restore = Promise.withResolvers(), refresh = Promise.withResolvers();
    api.restoreChapterUnit.mockReturnValueOnce(restore.promise);
    await click(button("restore"));
    api.listChapterUnits.mockResolvedValueOnce([sent, depot]);
    api.listArchivedChapterUnits = async () => ({ units: [], more: false });
    await back(where);
    checkDepot(true);
    const pier = { ...depot, id: "u3", name: "Pier" };
    api.listChapterUnits.mockResolvedValueOnce([sent, pier]).mockReturnValueOnce(refresh.promise);
    api.listArchivedChapterUnits = async () => ({ units: [depot], more: false });
    await back(where);
    const check = () => {
      checkDepot(false);
      expect.soft(button("edit", pier)).toBeEnabled();
      expect.soft(within(document.querySelector("#admin-local-profile")).queryByText("Pier")).toBeVisible();
    };
    check();
    await finish();
    check();
    await act(async () => { refresh.reject(new Error("offline")); });
    await act(async () => { restore.resolve([sent, depot]); });
    check();
    expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
  });

  it.each([["access", false], ["access", true], ["invitations", false], ["invitations", true]])(
    "updates the %s unit picker despite a delayed read (restore: %s)", async (where, restore) => {
      const { api, navigate, finish, notices } = await start(restore);
      await finish();
      const commit = await holdChange(api, restore);
      const read = Promise.withResolvers();
      api.listChapterUnits.mockReturnValueOnce(read.promise);
      notices.mockClear();
      await navigate(where);
      const picker = within(document.getElementById(`admin-${where}`));
      if (where === "access") {
        fireEvent.change(picker.getByLabelText(t(lang, "access.roleToGrant")), { target: { value: "steward" } });
        fireEvent.change(picker.getByLabelText(t(lang, "admin.inviteChapter")), { target: { value: "ch-a" } });
      }
      const offered = () => Boolean(picker.queryByRole("option", { name: /^Depot/u }));
      expect(picker.getByRole("option", { name: /^Original/u })).toBeVisible();
      expect(offered()).toBe(!restore);
      await commit();
      expect.soft(offered()).toBe(restore);
      await act(async () => { read.resolve(restore ? [sent] : [sent, depot]); });
      expect(offered()).toBe(restore);
      expect(notices).not.toHaveBeenCalled();
    },
  );

  it("isolates the next scope's invitation picker from an old archive", async () => {
    const { api, navigate, finish } = await start();
    await finish();
    const commit = await holdChange(api, false);
    await navigate("messages", "another");
    await navigate("invitations", "another");
    const picker = within(document.getElementById("admin-invitations"));
    expect(picker.getByRole("option", { name: /^Depot/u })).toBeVisible();
    await commit();
    expect(picker.getByRole("option", { name: /^Depot/u })).toBeVisible();
  });

  it("keeps a restore observed in Invitations from undoing a later Access read", async () => {
    const { api, finish, navigate } = await start(true);
    await finish();
    const reply = Promise.withResolvers();
    api.restoreChapterUnit.mockReturnValueOnce(reply.promise);
    await click(button("restore"));
    api.listChapterUnits.mockResolvedValueOnce([sent, depot]);
    await navigate("invitations");
    expect(within(document.getElementById("admin-invitations")).getByRole("option", { name: /^Depot/u })).toBeVisible();
    api.listChapterUnits.mockResolvedValueOnce([sent, { ...depot, id: "u3", name: "Pier" }]);
    await navigate("access");
    const access = within(document.getElementById("admin-access"));
    fireEvent.change(access.getByLabelText(t(lang, "access.roleToGrant")), { target: { value: "steward" } });
    fireEvent.change(access.getByLabelText(t(lang, "admin.inviteChapter")), { target: { value: "ch-a" } });
    expect(access.getByRole("option", { name: "Pier" })).toBeVisible();
    await act(async () => { reply.resolve([sent, depot]); });
    expect(access.queryByRole("option", { name: "Depot" })).toBeNull();
    expect(access.getByRole("option", { name: "Pier" })).toBeVisible();
  });

  it("does not announce a save in another scope", async () => {
    const { navigate, finish, notices } = await start();
    await navigate("messages", "another");
    await finish();
    expect(notices).not.toHaveBeenCalled();
  });

  it.each([[false, "stale"], [true, "stale"], [false, "pending"], [true, "pending"], [false, "retry"], [true, "retry"]])(
    "refreshes the current API's archive page (restore: %s, page: %s)", async (restore, page) => {
      const { api, navigate, finish, notices } = await start(restore);
      await finish();
      const commit = await holdChange(api, restore);
      const before = name();
      notices.mockClear();
      const active = Promise.withResolvers(), old = Promise.withResolvers();
      const stale = { units: restore ? [depot] : [], more: false };
      const archived = vi.fn(api.listArchivedChapterUnits).mockReturnValueOnce(
        page === "pending" ? old.promise : Promise.resolve(stale),
      );
      const client = { ...api, listArchivedChapterUnits: archived };
      const pier = { ...depot, id: "u3", name: "Pier" };
      api.listChapterUnits.mockReturnValueOnce(active.promise);
      if (restore) api.listChapterUnits.mockResolvedValueOnce([sent, pier, depot]); // The recheck.
      await navigate("organization", "one", client);
      expect(name()).toBe(before);
      expect(archived).toHaveBeenCalledTimes(1);
      await act(async () => { active.resolve(restore ? [sent, pier, depot] : [sent, pier]); });
      expect(Boolean(button("edit"))).toBe(restore);
      if (page === "retry") archived.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
      await commit();
      expect.soft(archived).toHaveBeenCalledTimes(2);
      if (page === "pending") await act(async () => { old.resolve(stale); });
      if (page === "retry") {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          expect(card().getByText(word("archived.unavailable"))).toHaveAttribute("role", "alert");
          expect(button("edit", pier)).toBeEnabled();
          await click(card().getByRole("button", { name: word("archived.retry") }));
        }
        expect(card().queryByText(word("archived.unavailable"))).toBeNull();
      }
      checkDepot(restore);
      expect(button("edit", pier)).toBeEnabled();
      expect(notices.mock.calls).toEqual([[word(restore ? "restored" : "removed")]]);
      if (!restore) {
        await click(button("restore"));
        expect(api.restoreChapterUnit).toHaveBeenCalledExactlyOnceWith("u2");
        checkDepot(true);
      }
    },
  );

  async function changeDepot(api, restore) {
    if (restore) await click(button("restore"));
    else { await click(button("remove")); await click(button("removeYes")); }
    expect(restore ? api.restoreChapterUnit : api.deleteChapterUnit).toHaveBeenCalledExactlyOnceWith("u2");
  }

  it.each([[false, false], [true, false], [false, true], [true, true]])(
    "keeps the confirmed rename and membership on refresh failure (restore: %s, rename commits last: %s)", async (restore, last) => {
      const { api, back, finish, notices } = await start(restore, last);
      await back("mfa");
      await changeDepot(api, restore);
      expect(button("edit", last ? garage : sent)).toBeEnabled();
      const pier = { ...depot, id: "u3", name: "Pier" };
      api.listChapterUnits.mockResolvedValueOnce([pier, { ...(last ? garage : sent) }, ...(restore ? [depot] : [])]);
      await back("messages");
      expect(button("edit", pier)).toBeEnabled();
      api.listChapterUnits.mockRejectedValue(new Error("offline"));
      notices.mockClear();
      await finish();
      expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
      expect(notices.mock.calls).toEqual([[word("created", { name: "Original", chapter: "Alder" })]]);
      expect(button("edit", garage)).toBeNull();
      expect(button("edit", sent)).toBeEnabled();
      expect(button("edit", pier)).toBeEnabled();
      checkDepot(restore);
      await back("mfa");
      expect(card().getByText(word("unavailable"))).toBeVisible();
      checkDepot(restore);
      expect(button("edit", pier)).toBeEnabled();
    },
  );

  it.each([
    ["access", "Pier"], ["invitations", "Pier"],
    ["access", "Depot"], ["invitations", "Depot"],
    ["access", "both"], ["invitations", "both"],
  ])("keeps the late rename in %s over a slow read with %s", async (where, result) => {
    const { api, back, navigate, finish } = await start(false, true);
    await back("mfa");
    await changeDepot(api, false);
    const read = Promise.withResolvers();
    api.listChapterUnits.mockReturnValueOnce(read.promise);
    await navigate(where);
    const picker = within(document.getElementById(`admin-${where}`));
    if (where === "access") {
      fireEvent.change(picker.getByLabelText(t(lang, "access.roleToGrant")), { target: { value: "steward" } });
      fireEvent.change(picker.getByLabelText(t(lang, "admin.inviteChapter")), { target: { value: "ch-a" } });
    }
    expect(picker.getByRole("option", { name: /^Garage/u })).toBeVisible();
    await finish();
    expect(picker.getByRole("option", { name: /^Original/u })).toBeVisible();
    const pier = { ...depot, id: "u3", name: "Pier" };
    const extra = result === "both" ? [pier, { ...depot }] : [result === "Pier" ? pier : depot];
    await act(async () => { read.resolve([{ ...garage }, ...extra]); });
    expect(picker.getByRole("option", { name: /^Original/u })).toBeVisible();
    expect(picker.queryByRole("option", { name: /^(Garage|Depot)/u })).toBeNull();
    if (result === "Depot") return;
    const option = picker.getByRole("option", { name: /^Pier/u });
    expect(option).toBeEnabled();
    fireEvent.change(option.closest("select"), { target: { value: pier.id } });
    expect(option.selected).toBe(true);
  });

  it.each(["renamed", "removed", "restored", "reverted"])(
    "protects the edited ID when it was %s before the delayed answer", async action => {
      const { api, back, finish } = await start(false, true);
      await back("mfa");
      await changeDepot(api, false);
      const changed = { ...garage, name: "New garage", headcount: 42 };
      const absent = action === "removed" || action === "restored";
      api.listChapterUnits.mockResolvedValueOnce(absent ? [] : [changed]);
      await back("mfa");
      expect(button("edit", garage)).toBeNull();
      if (action === "restored" || action === "reverted") {
        api.listChapterUnits.mockResolvedValueOnce([{ ...garage }]);
        await back("mfa");
        expect(button("edit", garage)).toBeEnabled();
      }
      api.listChapterUnits.mockRejectedValue(new Error("offline"));
      await finish();
      expect(card().getByText(word("unavailable"))).toBeVisible();
      expect(button("edit", sent)).toBeNull();
      expect(button("edit", depot)).toBeNull();
      if (action !== "removed") expect(button("edit", action === "renamed" ? changed : garage)).toBeEnabled();
      expect(within(document.querySelector("#admin-local-profile")).queryByText("Original")).toBeNull();
    },
  );

  it("keeps a late rename after an unrelated archive when the first refresh fails", async () => {
    const { api, back, finish, notices } = await start(false, true);
    await back("mfa");
    await changeDepot(api, false);
    api.listChapterUnits.mockRejectedValueOnce(new Error("offline"));
    await finish();
    expect(card().getByText(word("unavailable"))).toBeVisible();
    expect(notices.mock.calls).toEqual([[word("removed")], [word("created", { name: "Original", chapter: "Alder" })]]);
    checkDepot(false);
    expect(button("edit", sent)).toBeEnabled();
    expect(button("edit", garage)).toBeNull();
    await click(button("restore"));
    checkDepot(true);
  });

  it("keeps the Access retry after publishing one renamed unit", async () => {
    const { api, back, navigate, finish } = await start(false, true);
    await back("mfa");
    await changeDepot(api, false);
    api.listChapterUnits.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
    await navigate("access");
    const picker = within(document.getElementById("admin-access"));
    fireEvent.change(picker.getByLabelText(t(lang, "access.roleToGrant")), { target: { value: "steward" } });
    fireEvent.change(picker.getByLabelText(t(lang, "admin.inviteChapter")), { target: { value: "ch-a" } });
    const retry = () => picker.getByRole("button", { name: t(lang, "app.tryAgain") });
    expect(retry()).toBeEnabled();
    await finish();
    expect(picker.getByRole("option", { name: /^Original/u })).toBeVisible();
    await click(retry());
    expect(picker.getByRole("option", { name: /^Original/u })).toBeVisible();
    await click(retry());
    expect(picker.queryByText(t(lang, "access.unitsLoadFailed"))).toBeNull();
  });

  it("does not undo an intervening archive and restore of the edited unit", async () => {
    const { api, back, finish } = await start(false, true);
    await back("mfa");
    api.deleteChapterUnit.mockResolvedValueOnce([depot]);
    api.listArchivedChapterUnits = async () => ({ units: [garage], more: false });
    await click(button("remove", garage));
    await click(button("removeYes"));
    expect(api.deleteChapterUnit).toHaveBeenCalledExactlyOnceWith("u1");
    api.listArchivedChapterUnits = async () => ({ units: [], more: false });
    await click(button("restore", garage));
    expect(api.restoreChapterUnit).toHaveBeenCalledExactlyOnceWith("u1");
    api.listChapterUnits.mockRejectedValueOnce(new Error("offline"));
    await finish();
    expect(button("edit", garage)).toBeEnabled();
    expect(button("edit", sent)).toBeNull();
  });

  it("hides stale Restore while its replacement page loads without hiding another archived row", async () => {
    const { api, navigate, finish } = await start(true);
    await finish();
    const commit = await holdChange(api, true);
    const pier = { ...depot, id: "u3", name: "Pier" };
    const page = Promise.withResolvers();
    api.listChapterUnits.mockResolvedValueOnce([sent, depot]).mockResolvedValueOnce([sent, depot]);
    const archived = vi.fn().mockResolvedValueOnce({ units: [pier, depot], more: false }).mockReturnValueOnce(page.promise);
    await navigate("organization", "one", { ...api, listArchivedChapterUnits: archived });
    expect(button("edit")).toBeInTheDocument();
    await commit();
    expect(button("edit")).toBeEnabled();
    expect(button("restore")).toBeNull();
    expect(button("restore", pier)).toBeEnabled();
    await act(async () => { page.resolve({ units: [pier], more: false }); });
    expect(button("restore")).toBeNull();
  });

  it("keeps a late rename over the delayed reply of a read-confirmed archive", async () => {
    const { api, back, finish } = await start(false, true);
    await back("mfa");
    const archive = Promise.withResolvers();
    api.deleteChapterUnit.mockReturnValueOnce(archive.promise);
    await changeDepot(api, false);
    api.listChapterUnits.mockResolvedValueOnce([garage]);
    api.listArchivedChapterUnits = async () => ({ units: [depot], more: false });
    await back("mfa");
    expect(button("edit")).toBeNull();
    api.listChapterUnits.mockRejectedValueOnce(new Error("offline"));
    await finish();
    checkDepot(false);
    await act(async () => { archive.resolve([garage]); });
    checkDepot(false);
    expect(card().getByText(word("unavailable"))).toBeVisible();
  });

  it.each(["copy", "changed"])("reconciles a delayed Depot %s against the reverse archive page", async mode => {
    const { api, back, finish, navigate } = await start();
    await finish();
    const archive = Promise.withResolvers(), active = Promise.withResolvers(), page = Promise.withResolvers();
    const pier = { ...depot, id: "u3", name: "Pier" };
    api.deleteChapterUnit.mockReturnValueOnce(archive.promise).mockResolvedValueOnce([depot]);
    await changeDepot(api, false);
    await back("mfa");
    api.listArchivedChapterUnits = vi.fn(async () => ({ units: [sent], more: false }));
    await click(button("remove", sent));
    await click(button("removeYes"));
    expect(button("restore", sent)).toBeEnabled();
    expect(button("edit")).toBeEnabled();
    api.listChapterUnits.mockReturnValueOnce(active.promise).mockResolvedValue([pier]);
    await navigate("organization", "one", { ...api });
    api.listArchivedChapterUnits.mockReturnValueOnce(page.promise);
    await act(async () => { archive.resolve([pier]); });
    const delayed = mode === "copy" ? { ...depot } : { ...depot, headcount: 17 };
    // A changed row can predate the archive too, so the fresh read decides.
    if (mode === "changed") api.listChapterUnits.mockResolvedValue([delayed, pier]);
    await act(async () => { active.resolve([delayed, pier]); });
    expect(button("edit", pier)).toBeEnabled();
    change("Draft unit");
    await act(async () => { page.resolve({ units: [depot, sent], more: false }); });
    const profile = within(document.querySelector("#admin-local-profile"));
    expect(name()).toHaveValue("Draft unit");
    expect(profile.getByText("Pier")).toBeVisible();
    expect(button("restore", sent)).toBeEnabled();
    const changed = mode === "changed";
    expect({
      edit: Boolean(button("edit")),
      archive: Boolean(button("remove")),
      profile: Boolean(profile.queryByText("Depot")),
      restore: Boolean(button("restore")),
    }).toEqual({ edit: changed, archive: changed, profile: changed, restore: !changed });
  });

  it.each(["unchanged", "unchanged retry", "external", "external retry", "local"])(
    "offers only valid Depot actions after archive confirmation (%s)", async scenario => {
      const { api, back, finish, navigate } = await start();
      await finish();
      const archive = Promise.withResolvers(), delayed = Promise.withResolvers();
      const page = Promise.withResolvers(), recheck = Promise.withResolvers();
      const pier = { ...depot, id: "u3", name: "Pier" };
      const restored = { ...depot };
      const retry = scenario.endsWith("retry");
      const local = scenario === "local";
      const active = local || scenario.startsWith("external");
      let rows = [pier], archived = [sent];
      const fresh = () => rows.map(row => ({ ...row }));
      function restoreDepot() {
        rows = [restored, pier];
        archived = [sent];
      }
      api.deleteChapterUnit.mockReturnValueOnce(archive.promise).mockResolvedValueOnce([depot]);
      await changeDepot(api, false);
      await back("mfa");
      api.listArchivedChapterUnits = vi.fn(async () => ({ units: [...archived], more: false }));
      await click(button("remove", sent));
      await click(button("removeYes"));
      expect(api.deleteChapterUnit.mock.calls).toEqual([["u2"], ["u1"]]);
      expect(button("restore", sent)).toBeEnabled();
      expect(button("edit")).toBeEnabled();
      api.listChapterUnits.mockReturnValueOnce(delayed.promise).mockReturnValueOnce(recheck.promise)
        .mockImplementation(async () => fresh());
      await navigate("organization", "one", { ...api });
      api.listArchivedChapterUnits.mockReturnValueOnce(page.promise);
      archived = [depot, sent];
      await act(async () => { archive.resolve(fresh()); });
      await act(async () => { delayed.resolve([{ ...depot }, pier]); });
      expect(button("edit")).toBeEnabled();
      expect(button("restore")).toBeNull();
      change("Draft unit");
      const reads = api.listChapterUnits.mock.calls.length;
      const pages = api.listArchivedChapterUnits.mock.calls.length;
      await act(async () => { page.resolve({ units: [...archived], more: false }); });
      expect(api.listChapterUnits).toHaveBeenCalledTimes(reads + 1);

      function observe(stage, isActive) {
        const profile = within(document.querySelector("#admin-local-profile"));
        const actions = (unit) => ["edit", "remove", "restore"].filter(key => {
          const control = button(key, unit);
          if (!control) return false;
          expect(control).toBeVisible();
          expect(control).toBeEnabled();
          return true;
        });
        const state = {
          depot: actions(depot), original: actions(sent), pier: actions(pier),
          profile: [depot, sent, pier].filter(row => profile.queryByText(row.name)).map(row => row.name),
          draft: name().value, chapter: card().getByLabelText(word("chapter")).value, dirty: dirty(),
        };
        expect(profile.getByText("Pier")).toBeVisible();
        if (isActive) expect(profile.getByText("Depot")).toBeVisible();
        console.info("OBS", JSON.stringify({ lang, scenario, stage, ...state }));
        const expected = {
          depot: isActive ? ["edit", "remove"] : ["restore"], original: ["restore"], pier: ["edit", "remove"],
          profile: isActive ? ["Depot", "Pier"] : ["Pier"], draft: "Draft unit", chapter: "ch-a", dirty: true,
        };
        if (stage === "accepted") expect.soft(state).toEqual(expected);
        else expect(state).toEqual(expected);
      }

      observe("confirmed", false);
      if (retry) {
        await act(async () => { recheck.reject(new Error("offline")); });
        expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
        observe("failed", false);
        if (active) restoreDepot();
        await click(card().getByRole("button", { name: t(lang, "app.tryAgain") }));
      } else if (local) {
        const stale = fresh();
        api.restoreChapterUnit.mockImplementationOnce(async () => { restoreDepot(); return fresh(); });
        await click(button("restore"));
        expect(api.restoreChapterUnit).toHaveBeenCalledExactlyOnceWith(depot.id);
        await act(async () => { recheck.resolve(stale); });
      } else {
        // Another tab can restore the unit before this read takes its snapshot.
        if (active) restoreDepot();
        await act(async () => { recheck.resolve(fresh()); });
      }
      expect(api.listChapterUnits).toHaveBeenCalledTimes(reads + 1 + Number(retry));
      expect(api.listArchivedChapterUnits).toHaveBeenCalledTimes(pages + Number(local));
      expect(card().queryByText(word("unavailable"))).toBeNull();
      expect(card().queryByRole("button", { name: t(lang, "app.tryAgain") })).toBeNull();
      observe("accepted", active);
      await back("mfa");
      expect(api.listArchivedChapterUnits).toHaveBeenCalledTimes(pages + Number(local) + 1);
      expect(api.listChapterUnits).toHaveBeenCalledTimes(reads + 2 + Number(retry));
      observe("reopened", active);
      expect(api.restoreChapterUnit).toHaveBeenCalledTimes(Number(local));
      expect(api.saveChapterUnit).toHaveBeenCalledTimes(1);
      expect(api.deleteChapterUnit).toHaveBeenCalledTimes(2);
    },
  );

  it.each(["archived", "restored again", "failed recheck", "newer active first", "newer active pending", "no overlap"])(
    "rechecks an ordinary archive Retry against the active list (%s)", async scenario => {
      const { api, finish, navigate } = await start();
      await finish(); // No archive or local write is outstanding.
      const page = Promise.withResolvers(), active = Promise.withResolvers();
      const newer = scenario.startsWith("newer");
      const overlap = scenario !== "no overlap";
      const pages = vi.fn().mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(page.promise);
      const rows = vi.fn();
      if (newer) rows.mockRejectedValueOnce(new Error("offline"));
      else rows.mockResolvedValueOnce([sent, depot]);
      rows.mockReturnValueOnce(active.promise);
      if (newer) rows.mockResolvedValueOnce([sent, { ...depot }]);
      await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
      checkDepot(true);
      change("Draft unit");
      expect(card().getByText(word("archived.unavailable"))).toHaveAttribute("role", "alert");
      expect(card().queryByText(word("archived.empty"))).toBeNull();
      const retryActive = () => click(within(card().getByText(word("unavailable")).parentElement)
        .getByRole("button", { name: t(lang, "app.tryAgain") }));
      // Another Admin archives Depot before the page retry, then may restore it.
      await click(within(card().getByText(word("archived.unavailable")).parentElement)
        .getByRole("button", { name: word("archived.retry") }));
      if (newer) await retryActive();
      const restored = () => act(async () => { active.resolve([sent, { ...depot }]); });
      if (scenario === "newer active first") await restored();
      await act(async () => { page.resolve({ units: overlap ? [depot] : [], more: false }); });
      expect(card().queryByText(word("archived.unavailable"))).toBeNull();
      if (scenario === "archived" || scenario === "failed recheck") {
        checkDepot(false);
        expect.soft(card().queryByText(word("archived.empty"))).toBeNull();
      }
      expect(rows).toHaveBeenCalledTimes(1 + Number(overlap) + Number(newer));
      const failed = scenario === "failed recheck";
      if (failed) {
        await act(async () => { active.reject(new Error("offline")); });
        expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
        checkDepot(false);
        expect(card().queryByText(word("archived.empty"))).toBeNull();
        rows.mockResolvedValueOnce([sent]);
        await retryActive();
      } else if (scenario === "archived") await act(async () => { active.resolve([sent]); });
      else if (scenario === "restored again" || scenario === "newer active pending") await restored();
      const present = !failed && scenario !== "archived";
      checkDepot(present);
      expect(Boolean(card().queryByText(word("archived.empty")))).toBe(present);
      expect(Boolean(card().queryByText(word("archived.note")))).toBe(!present);
      expect(card().queryByText(word("unavailable"))).toBeNull();
      expect(name()).toHaveValue("Draft unit");
      expect(card().getByLabelText(word("chapter"))).toHaveValue("ch-a");
      expect(dirty()).toBe(true);
      expect(rows).toHaveBeenCalledTimes(1 + Number(overlap) + Number(newer) + Number(failed));
      expect(pages).toHaveBeenCalledTimes(2);
      expect(api.saveChapterUnit).toHaveBeenCalledTimes(1);
      expect(api.deleteChapterUnit).not.toHaveBeenCalled();
      expect(api.restoreChapterUnit).not.toHaveBeenCalled();
    },
  );

  it.each(["restored", "changed", "still archived", "active retry failed", "archive retry", "later archive"])(
    "orders an active Retry against a reverse archive page (%s)", async scenario => {
      const { api, back, finish, navigate } = await start();
      await finish();
      const archive = Promise.withResolvers(), page = Promise.withResolvers();
      const pier = { ...depot, id: "u3", name: "Pier" };
      const latest = { ...depot, headcount: scenario === "changed" ? 17 : depot.headcount };
      api.deleteChapterUnit.mockReturnValueOnce(archive.promise).mockResolvedValueOnce([depot]);
      await changeDepot(api, false);
      await back("mfa");
      api.listArchivedChapterUnits = vi.fn(async () => ({ units: [sent], more: false }));
      await click(button("remove", sent));
      await click(button("removeYes"));
      api.listChapterUnits.mockRejectedValueOnce(new Error("offline"));
      await navigate("organization", "one", { ...api });
      expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
      change("Draft unit");

      const pages = api.listArchivedChapterUnits.mock.calls.length;
      const later = scenario === "later archive";
      const retryPage = later || scenario === "archive retry";
      if (retryPage) api.listArchivedChapterUnits.mockRejectedValueOnce(new Error("offline"));
      api.listArchivedChapterUnits.mockReturnValueOnce(page.promise);
      await act(async () => { archive.resolve([pier]); });
      const retry = (key, label) => click(within(card().getByText(word(key)).parentElement).getByRole("button", { name: label }));
      const retryActive = () => retry("unavailable", t(lang, "app.tryAgain"));
      const retryArchive = () => retry("archived.unavailable", word("archived.retry"));
      if (retryPage) {
        expect(card().getByText(word("archived.unavailable"))).toHaveAttribute("role", "alert");
        expect(card().queryByText(word("archived.empty"))).toBeNull();
        if (!later) await retryArchive();
      }
      expect(api.listArchivedChapterUnits).toHaveBeenCalledTimes(pages + (scenario === "archive retry" ? 2 : 1));
      expect(button("edit")).toBeEnabled();
      expect(button("restore")).toBeNull();

      const failed = scenario === "active retry failed";
      const present = scenario !== "still archived";
      if (failed) api.listChapterUnits.mockRejectedValueOnce(new Error("offline"));
      else api.listChapterUnits.mockResolvedValueOnce(present ? [latest, pier] : [pier]);
      await retryActive();
      if (!failed) {
        expect(card().queryByText(word("unavailable"))).toBeNull();
        expect(Boolean(button("edit"))).toBe(present);
        expect(Boolean(within(document.querySelector("#admin-local-profile")).queryByText("Depot"))).toBe(present);
      }
      if (later) await retryArchive(); // The new page can now confirm a real rearchive.
      const reads = api.listChapterUnits.mock.calls.length;
      if (later) api.listChapterUnits.mockResolvedValueOnce([pier]);
      else api.listChapterUnits.mockRejectedValueOnce(new Error("offline"));
      await act(async () => { page.resolve({ units: [depot, sent], more: true }); });
      // Both requests overlapped, so one read is due. It fails here: the
      // later request's row stays, with Try again.
      const active = present && !failed && !later;
      const undecided = active || failed;
      const profile = within(document.querySelector("#admin-local-profile"));
      expect.soft({
        edit: Boolean(button("edit")), archive: Boolean(button("remove")), restore: Boolean(button("restore")),
        profile: Boolean(profile.queryByText("Depot")), failed: Boolean(card().queryByText(word("unavailable"))),
        extraReads: api.listChapterUnits.mock.calls.length - reads,
      }).toEqual({ edit: active, archive: active, restore: !active, profile: active, failed: undecided, extraReads: Number(undecided || later) });
      if (failed) {
        expect(button("restore")).toBeEnabled();
        api.listChapterUnits.mockResolvedValueOnce([pier]);
        await retryActive();
        expect(card().queryByText(word("unavailable"))).toBeNull();
        expect(button("restore")).toBeEnabled();
      } else if (active) {
        api.listChapterUnits.mockResolvedValueOnce([latest, pier]);
        await retryActive();
        expect(card().queryByText(word("unavailable"))).toBeNull();
        expect(button("edit")).toBeEnabled();
        expect(button("restore")).toBeNull();
      }
      if (scenario === "changed") expect(card().getByText(word("headcountValue", { count: 17 }))).toBeVisible();
      expect(card().queryByText(word("archived.unavailable"))).toBeNull();
      expect(card().getByText(word("archived.more"))).toBeVisible();
      expect(card().getByText(word("archived.note"))).toBeVisible();
      expect(card().queryByText(word("archived.empty"))).toBeNull();
      expect(button("restore", sent)).toBeEnabled();
      expect(button("edit", pier)).toBeEnabled();
      expect(profile.getByText("Pier")).toBeVisible();
      expect(name()).toHaveValue("Draft unit");
      expect(card().getByLabelText(word("chapter"))).toHaveValue("ch-a");
      expect(dirty()).toBe(true);
      expect(api.restoreChapterUnit).not.toHaveBeenCalled();
      expect(api.saveChapterUnit).toHaveBeenCalledTimes(1);
      expect(api.deleteChapterUnit.mock.calls).toEqual([["u2"], ["u1"]]);
    },
  );

  // #16684: another Admin archives Depot after the older active read took its
  // snapshot. Restore must stay whichever reply lands first.
  const tryAgain = (key, label) => click(within(card().getByText(word(key)).parentElement).getByRole("button", { name: label }));
  const retryActive = () => tryAgain("unavailable", t(lang, "app.tryAgain"));
  const retryArchive = () => tryAgain("archived.unavailable", word("archived.retry"));
  function expectNoWrites(api) {
    expect(api.saveChapterUnit).toHaveBeenCalledTimes(1); // The save in start().
    expect(api.deleteChapterUnit).not.toHaveBeenCalled();
    expect(api.restoreChapterUnit).not.toHaveBeenCalled();
  }

  it.each(["both failed", "active pending", "first open"].flatMap(scenario => ["active", "archive"].flatMap(first =>
    ["archived", "restored again", "failed recheck"].map(outcome => [scenario, first, outcome]))))(
    "keeps Restore when an older active read overlaps the archive (%s, %s first, %s)", async (scenario, first, outcome) => {
      const { api, finish, navigate } = await start();
      await finish();
      const older = Promise.withResolvers(), page = Promise.withResolvers(), recheck = Promise.withResolvers();
      const rows = vi.fn(), pages = vi.fn();
      if (scenario === "both failed") rows.mockRejectedValueOnce(new Error("offline"));
      if (scenario !== "first open") pages.mockRejectedValueOnce(new Error("offline"));
      rows.mockReturnValueOnce(older.promise).mockReturnValueOnce(recheck.promise);
      pages.mockReturnValueOnce(page.promise);
      if (scenario === "first open") await navigate("messages");
      await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
      if (scenario === "both failed") await retryActive();
      if (scenario !== "first open") {
        expect(card().queryByText(word("archived.empty"))).toBeNull();
        await retryArchive();
      }
      change("Draft unit");
      const reads = rows.mock.calls.length;
      const replies = [() => older.resolve([sent, { ...depot }]), () => page.resolve({ units: [depot], more: false })];
      if (first === "archive") replies.reverse();
      for (const reply of replies) await act(async () => { reply(); });

      checkDepot(false);
      expect(card().queryByText(word("archived.empty"))).toBeNull();
      expect(card().queryByText(word("archived.unavailable"))).toBeNull();
      expect(rows).toHaveBeenCalledTimes(reads + 1);
      if (outcome === "failed recheck") {
        await act(async () => { recheck.reject(new Error("offline")); });
        expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
        checkDepot(false);
        expect(card().queryByText(word("archived.empty"))).toBeNull();
        rows.mockResolvedValueOnce([sent]);
        await retryActive();
      } else await act(async () => { recheck.resolve(outcome === "archived" ? [sent] : [sent, { ...depot }]); });
      const present = outcome === "restored again";
      checkDepot(present);
      expect(Boolean(card().queryByText(word("archived.empty")))).toBe(present);
      expect(card().queryByText(word("unavailable"))).toBeNull();
      expect(rows).toHaveBeenCalledTimes(reads + 1 + Number(outcome === "failed recheck"));
      expect(pages).toHaveBeenCalledTimes(scenario === "first open" ? 1 : 2);
      expect(name()).toHaveValue("Draft unit");
      expect(dirty()).toBe(true);
      expectNoWrites(api);
    },
  );

  // The later request can still be read first, before the other Admin's archive.
  it.each(["restored", "archived", "failed recheck"])(
    "asks once more when a later active request finished before the archive Retry (%s)", async outcome => {
      const { api, finish, navigate } = await start();
      await finish();
      const older = Promise.withResolvers(), page = Promise.withResolvers(), recheck = Promise.withResolvers();
      const rows = vi.fn().mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(older.promise)
        .mockResolvedValueOnce([sent, { ...depot }]).mockReturnValueOnce(recheck.promise);
      const pages = vi.fn().mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(page.promise);
      await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
      await retryActive();
      await retryArchive();
      await retryActive(); // Asked for after the archive page, and accepted.
      await act(async () => { older.resolve([sent]); });
      await act(async () => { page.resolve({ units: [depot], more: false }); });
      checkDepot(true);
      expect(card().queryByText(word("archived.empty"))).toBeNull();
      expect(rows).toHaveBeenCalledTimes(4);
      const failed = outcome === "failed recheck";
      if (failed) {
        await act(async () => { recheck.reject(new Error("offline")); });
        checkDepot(true);
        expect(card().queryByText(word("archived.empty"))).toBeNull();
        rows.mockResolvedValueOnce([sent]);
        await retryActive();
      } else await act(async () => { recheck.resolve(outcome === "restored" ? [sent, { ...depot }] : [sent]); });
      checkDepot(outcome === "restored");
      expect(Boolean(card().queryByText(word("archived.empty")))).toBe(outcome === "restored");
      expect(rows).toHaveBeenCalledTimes(4 + Number(failed));
      expect(pages).toHaveBeenCalledTimes(2);
      expectNoWrites(api);
    },
  );

  it.each(["retry", "first open"].flatMap(kind => ["archived", "restored again", "failed recheck"].map(outcome => [kind, outcome])))(
    "keeps Restore when a slow save lands after the recheck was accepted (%s, %s)", async (kind, outcome) => {
      const { api, finish, navigate } = await start();
      await finish();
      const page = Promise.withResolvers(), saving = Promise.withResolvers(), recheck = Promise.withResolvers();
      const rows = vi.fn().mockResolvedValueOnce([sent, depot]).mockResolvedValueOnce([sent]).mockReturnValueOnce(recheck.promise);
      const pages = vi.fn();
      if (kind === "retry") pages.mockRejectedValueOnce(new Error("offline"));
      else await navigate("messages");
      pages.mockReturnValueOnce(page.promise);
      await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
      const pier = { ...depot, id: "u3", name: "Pier" };
      api.saveChapterUnit.mockReturnValueOnce(saving.promise);
      change("Pier");
      await submit();
      if (kind === "retry") await retryArchive();
      await act(async () => { page.resolve({ units: [depot], more: false }); });
      checkDepot(false);
      expect(rows).toHaveBeenCalledTimes(2);
      // The save read its list before the other Admin archived Depot.
      await act(async () => { saving.resolve([sent, { ...depot }, pier]); });
      checkDepot(false);
      expect(card().queryByText(word("archived.empty"))).toBeNull();
      expect(button("edit", pier)).toBeEnabled();
      expect(rows).toHaveBeenCalledTimes(3);
      const failed = outcome === "failed recheck";
      if (failed) {
        await act(async () => { recheck.reject(new Error("offline")); });
        checkDepot(false);
        rows.mockResolvedValueOnce([sent, pier]);
        await retryActive();
      } else await act(async () => { recheck.resolve(outcome === "archived" ? [sent, pier] : [sent, { ...depot }, pier]); });
      checkDepot(outcome === "restored again");
      expect(button("edit", pier)).toBeEnabled();
      expect(rows).toHaveBeenCalledTimes(3 + Number(failed));
      expect(pages).toHaveBeenCalledTimes(kind === "retry" ? 2 : 1);
      expect(api.saveChapterUnit).toHaveBeenCalledTimes(2);
      expect(api.deleteChapterUnit).not.toHaveBeenCalled();
      expect(api.restoreChapterUnit).not.toHaveBeenCalled();
    },
  );

  // #16695: a unit is archived, never deleted, so one that a save shows has left is in the archive.
  it.each(["archived", "out of reach"])("reads the archive once when a save shows that a unit has left (%s)", async outcome => {
    const { api, finish, navigate } = await start();
    await finish();
    const pier = { ...depot, id: "u3", name: "Pier" };
    const rows = vi.fn(async () => [sent, depot]);
    const pages = vi.fn().mockResolvedValueOnce({ units: [], more: false }).mockResolvedValue({ units: outcome === "archived" ? [depot] : [], more: false });
    await navigate("messages");
    await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
    checkDepot(true);
    // Another Admin archived Depot since.
    api.saveChapterUnit.mockResolvedValueOnce([sent, pier]);
    change("Pier");
    await submit();
    expect(button("edit", pier)).toBeEnabled();
    expect(button("edit")).toBeNull();
    expect(Boolean(button("restore"))).toBe(outcome === "archived");
    expect(pages).toHaveBeenCalledTimes(2);
    expect(rows).toHaveBeenCalledTimes(1);
    expect(api.deleteChapterUnit).not.toHaveBeenCalled();
    expect(api.restoreChapterUnit).not.toHaveBeenCalled();
  });

  it("asks once more when a slow save brings back a unit that a newer list had left out", async () => {
    const { api, finish, navigate } = await start();
    await finish();
    const pier = { ...depot, id: "u3", name: "Pier" };
    const saving = Promise.withResolvers();
    const rows = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([sent]).mockResolvedValue([sent, pier]);
    const pages = vi.fn(async () => ({ units: [], more: false }));
    await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
    api.saveChapterUnit.mockReturnValueOnce(saving.promise);
    change("Pier");
    await submit(); // Its list is read here. Another Admin archives Depot after it.
    await click(card().getByRole("button", { name: t(lang, "app.tryAgain") }));
    expect(button("edit")).toBeNull();
    await act(async () => { saving.resolve([sent, { ...depot }, pier]); });
    expect(button("edit")).toBeNull();
    expect(button("edit", pier)).toBeEnabled();
    expect(rows).toHaveBeenCalledTimes(3);
  });

  // The case above also adds a unit, which alone asks for the read (#16695).
  it("asks once more when a slow save that only renames brings back a unit that a newer list had left out", async () => {
    const { api, finish, navigate } = await start();
    await finish();
    const saving = Promise.withResolvers();
    const renamed = { ...sent, name: "Yard" };
    const rows = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([sent]).mockResolvedValue([renamed]);
    const pages = vi.fn(async () => ({ units: [], more: false }));
    await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
    api.saveChapterUnit.mockReturnValueOnce(saving.promise);
    await click(button("edit", sent));
    change("Yard");
    await submit(); // Its list is read here. Another Admin archives Depot after it.
    await click(card().getByRole("button", { name: t(lang, "app.tryAgain") }));
    expect(button("edit")).toBeNull();
    await act(async () => { saving.resolve([renamed, { ...depot }]); });
    expect(button("edit")).toBeNull();
    expect(button("edit", renamed)).toBeEnabled();
    expect(rows).toHaveBeenCalledTimes(3);
  });

  it.each(["lands first", "lands last"])("keeps Restore and the reason when a restore is refused and an older active read %s", async order => {
    const { api, finish, navigate } = await start();
    await finish();
    const older = Promise.withResolvers(), restoring = Promise.withResolvers();
    const rows = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValue([sent]);
    const pages = vi.fn(async () => ({ units: [depot], more: false }));
    api.restoreChapterUnit.mockReturnValueOnce(restoring.promise);
    await navigate("messages");
    await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
    await click(button("restore"));
    const steps = [
      () => older.resolve([sent, { ...depot }]),
      () => restoring.reject(Object.assign(new Error("refused"), { code: "23505", hint: "unit_name_taken" })),
    ];
    if (order === "lands last") steps.reverse();
    for (const step of steps) {
      await act(async () => { step(); });
      expect(button("restore")).toBeInTheDocument();
      expect(button("edit")).toBeNull();
    }
    checkDepot(false);
    expect(card().getByText(word("restoreTaken"))).toHaveAttribute("role", "alert");
    expect(button("restore")).toBeEnabled();
    expect(card().queryByText(word("archived.empty"))).toBeNull();
    expect(rows).toHaveBeenCalledTimes(2);
    expect(pages).toHaveBeenCalledTimes(1);
    expect(api.restoreChapterUnit).toHaveBeenCalledExactlyOnceWith("u2");
    expect(api.deleteChapterUnit).not.toHaveBeenCalled();
    expect(api.saveChapterUnit).toHaveBeenCalledTimes(1);
  });

  it("asks for the recheck again when a save voids it", async () => {
    const { api, finish, navigate } = await start();
    await finish();
    const page = Promise.withResolvers(), saving = Promise.withResolvers(), voided = Promise.withResolvers();
    const pier = { ...depot, id: "u3", name: "Pier" };
    const rows = vi.fn().mockResolvedValueOnce([sent, depot]).mockReturnValueOnce(voided.promise).mockResolvedValue([sent, { ...depot }, pier]);
    const pages = vi.fn().mockReturnValueOnce(page.promise);
    await navigate("messages");
    await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
    api.saveChapterUnit.mockReturnValueOnce(saving.promise);
    change("Pier");
    await submit();
    await act(async () => { page.resolve({ units: [depot], more: false }); });
    checkDepot(false);
    // The save read its list while Depot was archived; Depot was restored since.
    await act(async () => { saving.resolve([sent, pier]); });
    expect(rows).toHaveBeenCalledTimes(3);
    checkDepot(true);
    await act(async () => { voided.resolve([sent]); });
    checkDepot(true);
    expect(rows).toHaveBeenCalledTimes(3);
    expect(api.saveChapterUnit).toHaveBeenCalledTimes(2);
    expect(api.restoreChapterUnit).not.toHaveBeenCalled();
  });

  it("asks once when a slow save drops a unit that a newer list showed", async () => {
    const { api, finish, navigate } = await start();
    await finish();
    const first = Promise.withResolvers(), saving = Promise.withResolvers();
    const pier = { ...depot, id: "u3", name: "Pier" };
    const rows = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue([sent, { ...depot }, pier]);
    const pages = vi.fn(async () => ({ units: [], more: false }));
    await navigate("messages");
    await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
    api.saveChapterUnit.mockReturnValueOnce(saving.promise);
    change("Pier");
    await submit(); // Read its list while Depot was archived; Depot was restored since.
    await act(async () => { first.resolve([sent, { ...depot }]); });
    checkDepot(true);
    await act(async () => { saving.resolve([sent, pier]); });
    checkDepot(true);
    expect(button("edit", pier)).toBeEnabled();
    expect(rows).toHaveBeenCalledTimes(2);
    expect(api.saveChapterUnit).toHaveBeenCalledTimes(2);
    expect(api.restoreChapterUnit).not.toHaveBeenCalled();
  });

  it("asks once when a unit we archived is in neither list", async () => {
    const { api, finish, navigate } = await start();
    await finish();
    const archive = Promise.withResolvers();
    const rows = vi.fn().mockResolvedValueOnce([sent, depot]).mockResolvedValue([sent, { ...depot }]);
    const pages = vi.fn(async () => ({ units: [], more: false }));
    api.deleteChapterUnit.mockReturnValueOnce(archive.promise);
    await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
    await click(button("remove"));
    await click(button("removeYes"));
    // Another Admin restores Depot before the slow reply to our archive lands.
    await act(async () => { archive.resolve([sent]); });
    checkDepot(true);
    expect(rows).toHaveBeenCalledTimes(2);
    expect(pages).toHaveBeenCalledTimes(2);
    expect(api.deleteChapterUnit).toHaveBeenCalledExactlyOnceWith("u2");
    expect(api.restoreChapterUnit).not.toHaveBeenCalled();
  });

  it.each(["before", "after"].flatMap(when => ["active", "archived", "failed recheck"].map(outcome => [when, outcome])))(
    "asks once when a save lands %s the archive Retry reply (%s)", async (when, outcome) => {
      const { api, finish, navigate } = await start();
      await finish();
      const page = Promise.withResolvers(), recheck = Promise.withResolvers(), saving = Promise.withResolvers();
      const rows = vi.fn().mockResolvedValueOnce(when === "after" ? [sent] : [sent, depot]).mockReturnValueOnce(recheck.promise);
      const pages = vi.fn().mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(page.promise);
      await navigate("organization", "one", { ...api, listChapterUnits: rows, listArchivedChapterUnits: pages });
      await retryArchive();
      api.saveChapterUnit.mockReturnValueOnce(saving.promise);
      change("Pier");
      await submit();
      const pier = { ...depot, id: "u3", name: "Pier" };
      const replies = [() => saving.resolve([sent, { ...depot }, pier]), () => page.resolve({ units: [depot], more: false })];
      if (when === "after") replies.reverse();
      for (const reply of replies) await act(async () => { reply(); });

      const shown = when === "before"; // Whichever was on screen stays until the read.
      checkDepot(shown);
      expect(card().queryByText(word("archived.empty"))).toBeNull();
      expect(button("edit", pier)).toBeEnabled();
      expect(rows).toHaveBeenCalledTimes(2);
      const failed = outcome === "failed recheck";
      if (failed) {
        await act(async () => { recheck.reject(new Error("offline")); });
        expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
        checkDepot(shown);
        expect(card().queryByText(word("archived.empty"))).toBeNull();
        rows.mockResolvedValueOnce([sent, pier]);
        await retryActive();
      } else await act(async () => { recheck.resolve(outcome === "active" ? [sent, depot, pier] : [sent, pier]); });
      checkDepot(outcome === "active");
      expect(button("edit", pier)).toBeEnabled();
      expect(rows).toHaveBeenCalledTimes(2 + Number(failed));
      expect(pages).toHaveBeenCalledTimes(2);
      expect(api.saveChapterUnit).toHaveBeenCalledTimes(2);
      expect(api.deleteChapterUnit).not.toHaveBeenCalled();
      expect(api.restoreChapterUnit).not.toHaveBeenCalled();
    },
  );

  it.each(["success", "retry", "later restore"])(
    "keeps only Restore after two archives when the first commits last (%s)", async outcome => {
      const { api, back, finish } = await start();
      await finish();
      const gates = Promise.withResolvers(), read = Promise.withResolvers();
      const archived = [];
      let rows = [sent, depot];
      api.listChapterUnits.mockImplementation(async () => [...rows]);
      api.listArchivedChapterUnits = async () => ({ units: [...archived], more: false });
      api.deleteChapterUnit.mockImplementation(async id => {
        if (id === depot.id) await gates.promise;
        archived.unshift(rows.find(row => row.id === id));
        rows = rows.filter(row => row.id !== id);
        return [...rows];
      });
      await changeDepot(api, false);
      await back("mfa");
      await click(button("remove", sent));
      await click(button("removeYes"));
      expect(api.deleteChapterUnit.mock.calls).toEqual([["u2"], ["u1"]]);
      expect(button("restore", sent)).toBeEnabled();
      expect(button("edit")).toBeEnabled();
      const reads = api.listChapterUnits.mock.calls.length;
      if (outcome !== "success") api.listChapterUnits.mockReturnValueOnce(read.promise);
      await act(async () => { gates.resolve(); });
      expect(rows).toEqual([]);
      const profile = within(document.querySelector("#admin-local-profile"));
      function checkArchived() {
        expect.soft(button("edit")).toBeNull();
        expect.soft(button("remove")).toBeNull();
        expect.soft(profile.queryByText("Depot")).toBeNull();
        expect(button("restore")).toBeEnabled();
        expect(button("restore", sent)).toBeEnabled();
      }
      checkArchived();
      expect(api.listChapterUnits).toHaveBeenCalledTimes(reads + 1);
      if (outcome === "retry") {
        await act(async () => { read.reject(new Error("offline")); });
        checkArchived();
        expect(card().getByText(word("unavailable"))).toHaveAttribute("role", "alert");
        const pier = { ...sent, id: "u3", name: "Pier" };
        rows = [pier];
        await click(card().getByRole("button", { name: t(lang, "app.tryAgain") }));
        expect(card().queryByText(word("unavailable"))).toBeNull();
        checkArchived();
        expect(button("edit", pier)).toBeEnabled();
        expect(profile.getByText("Pier")).toBeVisible();
      }
      if (outcome === "later restore") {
        api.restoreChapterUnit.mockImplementationOnce(async () => {
          archived.splice(archived.findIndex(row => row.id === depot.id), 1);
          rows = [depot];
          return rows;
        });
        await click(button("restore"));
        await act(async () => { read.resolve([]); });
        expect(button("edit")).toBeEnabled();
        expect(button("restore")).toBeNull();
        expect(button("restore", sent)).toBeEnabled();
        expect(profile.getByText("Depot")).toBeVisible();
      }
    },
  );

  it.each(["access", "invitations"])("keeps the late rename and the warning when the pending %s retry fails", async where => {
    const { api, back, finish, navigate } = await start(false, true);
    await back("mfa");
    await changeDepot(api, false);
    const wait = Promise.withResolvers();
    api.listChapterUnits.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(wait.promise);
    await navigate(where);
    const picker = within(document.getElementById(`admin-${where}`));
    if (where === "access") {
      fireEvent.change(picker.getByLabelText(t(lang, "access.roleToGrant")), { target: { value: "steward" } });
      fireEvent.change(picker.getByLabelText(t(lang, "admin.inviteChapter")), { target: { value: "ch-a" } });
    } else {
      fireEvent.change(picker.getByLabelText(t(lang, "admin.inviteRole")), { target: { value: "steward" } });
    }
    const retry = () => picker.getByRole("button", { name: t(lang, "app.tryAgain") });
    await click(retry());
    expect(picker.getByText(t(lang, "access.unitsLoading"))).toBeVisible();
    await finish();
    await act(async () => { wait.reject(new Error("offline")); });
    expect(picker.getByRole("option", { name: /^Original/u })).toBeVisible();
    expect(picker.queryByRole("option", { name: /^(Garage|Depot)/u })).toBeNull();
    expect(picker.getByText(t(lang, "access.unitsLoadFailed"))).toBeVisible();
    await click(retry());
    expect(picker.queryByText(t(lang, "access.unitsLoadFailed"))).toBeNull();
    expect(picker.getByRole("option", { name: /^Original/u })).toBeVisible();
  });
});
