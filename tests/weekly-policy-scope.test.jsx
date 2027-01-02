import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/m/campaigns"); });
const delayed = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const workspace = (chapterId, cadence, minimum = 3) => ({
  organizationId: "org", chapterId, policy: { enabled: true, cadence_days: cadence, minimum_pool_size: minimum,
    next_run_at: chapterId === "west" ? "2099-01-10T02:00:00Z" : "2099-01-25T03:00:00Z" },
  items: [{ id: chapterId, body: chapterId + " question", options: ["Option"], editorialState: "submitted", weekStart: "2099-01-05", score: 2 }],
});
const cursor = id => ({ id, createdAt: "2099-01-01T00:00:00Z" });
const west = { ...workspace("west", 7), nextCursor: cursor("west") };
const east = workspace("east", 28, 9);
const ok = data => ({ data, error: null });
const failed = { data: null, error: { code: "22023", message: "refused" } };

function Shell({ chapter, client, lang, clock, notice }) {
  const keeper = useKeeper(chapter);
  return <LanguageProvider lang={lang}><GroupTimeZonesProvider value={clock}>
    <KeptDraftsProvider keeper={keeper}><StaffEngagement client={client} session={{}} onNotice={notice} /></KeptDraftsProvider>
  </GroupTimeZonesProvider></LanguageProvider>;
}

async function setup(lang, released = false) {
  const clock = { ready: true, zones: released ? { released, chapters: [
    { chapterId: "west", timeZone: "America/Los_Angeles" }, { chapterId: "east", timeZone: "America/New_York" },
  ] } : { released } };
  const read = vi.fn().mockResolvedValue(ok(west));
  const save = vi.fn().mockResolvedValue(ok({}));
  const older = vi.fn().mockResolvedValue(ok({ items: [] }));
  const notice = vi.fn();
  const client = { rpc: async (name, args) => {
    if (name === "get_staff_engagement_snapshot") return ok({ surveys: [], livePolls: [], channels: [], pulsePrompts: [], chapters: [], members: [] });
    if (name === "get_weekly_question_selection_workspace") return read();
    if (name === "save_weekly_question_selection_policy") return save(args);
    if (name === "list_weekly_question_selection_page") return older(args);
    return ok({});
  } };
  const w = key => t(lang, "engagement." + key);
  const page = chapter => <Shell {...{ chapter, client, lang, clock, notice }} />;
  const view = render(page("west"));
  const button = key => screen.getByRole("button", { name: w(key) });
  const field = key => screen.getByLabelText(w(key));
  const click = key => fireEvent.click(button(key));
  fireEvent.click(await screen.findByRole("button", { name: w("weeklyPool") }));
  expect(await screen.findByLabelText(w("cadenceDays"))).toHaveValue(7);
  fireEvent.change(field("cadenceDays"), { target: { value: "21" } });
  fireEvent.change(field("nextRun"), { target: { value: "2099-01-20T21:00" } });
  return { read, save, older, button, click, field, notice, select: chapter => view.rerender(page(chapter)) };
}
describe.each(["en", "es"])("weekly policy ownership (%s)", lang => {
  it.each([true, false])("does not overlay another chapter's policy with unsaved values (released %s)", async released => {
    const { read, save, click, field } = await setup(lang, released);
    read.mockResolvedValue(ok(east));
    click("reserve");
    await waitFor(() => expect(field("minimumPool")).toHaveValue(9));
    click("savePolicy");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0]).toMatchObject({ p_cadence_days: 28, p_minimum_pool_size: 9, p_next_run_at: east.policy.next_run_at });
  });

  it("keeps edits and refreshes untouched fields in the same chapter", async () => {
    const { read, save, click, field } = await setup(lang);
    read.mockResolvedValue(ok(workspace("west", 14, 9)));
    click("reserve");
    await waitFor(() => expect(field("minimumPool")).toHaveValue(9));
    click("savePolicy");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0]).toMatchObject({ p_cadence_days: 21, p_minimum_pool_size: 9, p_next_run_at: "2099-01-21T02:00:00.000Z" });
  });

  it.each(["west", "east"])("a failed refresh keeps edits only for their owner on retry (%s)", async owner => {
    const { read, save, click, field } = await setup(lang);
    read.mockResolvedValueOnce(failed).mockResolvedValue(ok(owner === "west" ? workspace("west", 14, 9) : east));
    click("reserve");
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "app.tryAgain") }));
    await waitFor(() => expect(field("minimumPool")).toHaveValue(9));
    click("savePolicy");
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0].p_cadence_days).toBe(owner === "west" ? 21 : 28);
  });

  it.each(["success", "failure"])("a changed workspace wins over a pending policy save (%s)", async result => {
    const { read, save, click, field } = await setup(lang);
    const old = delayed();
    save.mockReturnValueOnce(old.promise);
    click("savePolicy");
    read.mockResolvedValue(ok(east));
    click("showArchive");
    await screen.findByRole("button", { name: t(lang, "engagement.showActive") });
    await act(async () => { old.resolve(result === "success" ? ok({}) : failed); });
    expect(field("cadenceDays")).toHaveValue(28);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("cannot save the previous policy while the new scope loads or after a failed read", async () => {
    const { read, save, select, field } = await setup(lang);
    const next = delayed();
    read.mockReturnValueOnce(next.promise).mockResolvedValue(ok(east));
    select("east");
    const form = document.querySelector(".eng-weekly-policy");
    if (form) fireEvent.submit(form);
    expect(save).not.toHaveBeenCalled();
    await act(async () => { next.resolve(failed); });
    expect(document.querySelector(".eng-weekly-policy")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "app.tryAgain") }));
    await waitFor(() => expect(field("cadenceDays")).toHaveValue(28));
  });

  it("does not expose a stale policy while a failed workspace read retries", async () => {
    const { read, save, click, field } = await setup(lang);
    const next = delayed();
    read.mockResolvedValueOnce(failed).mockReturnValueOnce(next.promise).mockResolvedValue(ok(east));
    click("reserve");
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "app.tryAgain") }));
    const form = document.querySelector(".eng-weekly-policy");
    if (form) fireEvent.submit(form);
    expect(save).not.toHaveBeenCalled();
    await act(async () => { next.resolve(ok(east)); });
    expect(field("cadenceDays")).toHaveValue(28);
  });
  it.each(["success", "failure"])("ignores late workspace %s after a chapter change", async result => {
    const { read, click, select, field } = await setup(lang);
    const old = delayed();
    read.mockReturnValueOnce(old.promise).mockResolvedValue(ok(east));
    click("reserve");
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    select("east");
    await act(async () => { old.resolve(result === "success" ? ok(west) : failed); });
    expect(field("cadenceDays")).toHaveValue(28);
    expect(screen.queryByText("west question")).toBeNull();
  });

  it.each(["success", "failure"])("ignores late save %s after a chapter change", async result => {
    const { read, save, click, select, notice, field } = await setup(lang);
    const old = delayed();
    save.mockReturnValueOnce(old.promise);
    click("savePolicy");
    expect(save).toHaveBeenCalledOnce();
    read.mockResolvedValue(ok(east));
    select("east");
    await act(async () => { old.resolve(result === "success" ? ok({}) : failed); });
    expect(field("cadenceDays")).toHaveValue(28);
    expect(read).toHaveBeenCalledTimes(2);
    expect(notice).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe.each(["en", "es"])("weekly pagination (%s)", lang => {
  const oldPage = ok({ items: [{ ...west.items[0], id: "w0", body: "Old West" }], nextCursor: cursor("w0") });
  const pageError = t(lang, "engagement.olderLoadFailed");

  it("silences a retired page failure while the workspace waits for retry", async () => {
    const { older, read, click, notice, field } = await setup(lang);
    const pending = delayed();
    older.mockReturnValueOnce(pending.promise);
    read.mockResolvedValueOnce(failed);
    click("loadOlder");
    click("reserve");
    const retry = await screen.findByRole("button", { name: t(lang, "app.tryAgain") });
    await act(async () => pending.resolve(failed));
    expect(notice).not.toHaveBeenCalledWith(pageError);
    fireEvent.click(retry);
    await waitFor(() => expect(field("cadenceDays")).toHaveValue(21));
  });

  it("retires a page even when a fresh list belongs to the same chapter", async () => {
    const { older, read, click, field } = await setup(lang);
    const pending = delayed();
    older.mockReturnValueOnce(pending.promise);
    read.mockResolvedValue(ok(workspace("west", 14, 9)));
    click("loadOlder");
    click("reserve");
    await waitFor(() => expect(field("minimumPool")).toHaveValue(9));
    await act(async () => pending.resolve(oldPage));
    expect(screen.queryByText("Old West")).toBeNull();
    expect(screen.queryByRole("button", { name: t(lang, "engagement.loadOlder") })).toBeNull();
    expect(field("cadenceDays")).toHaveValue(21);
  });

  it.each(["west", "east"])("keeps retry usable after failed Reserve refresh, then saves only %s fields", async owner => {
    const { read, save, older, click, field } = await setup(lang);
    const pending = delayed();
    older.mockReturnValueOnce(pending.promise);
    read.mockResolvedValueOnce(failed).mockResolvedValue(ok(owner === "west" ? workspace("west", 14, 9) : east));
    click("loadOlder");
    click("reserve");
    const retry = await screen.findByRole("button", { name: t(lang, "app.tryAgain") });
    await act(async () => pending.resolve(oldPage));
    fireEvent.click(retry);
    await waitFor(() => expect(field("minimumPool")).toHaveValue(9));
    expect(screen.queryByText("Old West")).toBeNull();
    click("savePolicy");
    expect(save.mock.calls[0][0]).toMatchObject({
      p_minimum_pool_size: 9, p_cadence_days: owner === "west" ? 21 : 28,
      p_next_run_at: owner === "west" ? "2099-01-21T02:00:00.000Z" : east.policy.next_run_at,
    });
  });

  it.each(["success", "failure"])("ignores West page %s after an East refresh, including the cursor", async result => {
    const { read, older, click, field } = await setup(lang);
    const pending = delayed();
    older.mockReturnValueOnce(pending.promise);
    read.mockResolvedValue(ok({ ...east, nextCursor: cursor("east") }));
    click("loadOlder");
    click("reserve");
    await waitFor(() => expect(field("minimumPool")).toHaveValue(9));
    await act(async () => pending.resolve(result === "success" ? oldPage : failed));
    expect(screen.queryByText("Old West")).toBeNull();
    expect(screen.queryByText(pageError)).toBeNull();
    click("loadOlder");
    expect(older).toHaveBeenLastCalledWith(expect.objectContaining({ p_before_id: "east", p_view: "active" }));
  });

  it("does not clear the East save indicator when an old West page fails", async () => {
    const { read, older, save, button, click, field } = await setup(lang);
    const pending = delayed();
    const saving = delayed();
    older.mockReturnValueOnce(pending.promise);
    save.mockReturnValueOnce(saving.promise);
    read.mockResolvedValue(ok(east));
    click("loadOlder");
    click("reserve");
    await waitFor(() => expect(field("minimumPool")).toHaveValue(9));
    click("savePolicy");
    await act(async () => pending.resolve(failed));
    expect(button("savePolicy")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText(pageError)).toBeNull();
    await act(async () => saving.resolve(ok({})));
    expect(button("savePolicy")).not.toHaveAttribute("aria-busy");
    expect(save).toHaveBeenCalledOnce();
  });

  it("gives East its own page lock and retries a current error at the same cursor", async () => {
    const { read, older, button, click, field } = await setup(lang);
    const pending = delayed();
    const current = delayed();
    older.mockReturnValueOnce(pending.promise).mockReturnValueOnce(current.promise)
      .mockResolvedValueOnce(ok({ items: [{ ...east.items[0], id: "e0", body: "Old East" }], nextCursor: cursor("e0") }));
    read.mockResolvedValue(ok({ ...east, nextCursor: cursor("east") }));
    click("loadOlder");
    click("reserve");
    await waitFor(() => expect(field("minimumPool")).toHaveValue(9));
    click("loadOlder");
    expect(older).toHaveBeenCalledTimes(2);
    await act(async () => pending.resolve(oldPage));
    expect(button("loadOlder")).toHaveAttribute("aria-busy", "true");
    click("loadOlder");
    expect(older).toHaveBeenCalledTimes(2);
    await act(async () => current.resolve(failed));
    expect(screen.getByText(pageError)).toBeInTheDocument();
    click("loadOlder");
    expect(await screen.findByText("Old East")).toBeInTheDocument();
    click("loadOlder");
    await waitFor(() => expect(screen.queryByRole("button", { name: t(lang, "engagement.loadOlder") })).toBeNull());
    expect(older.mock.calls.map(([args]) => args.p_before_id)).toEqual(["west", "east", "east", "e0"]);
    expect(screen.queryByText("Old West")).toBeNull();
    expect(screen.getByText("Old East")).toBeInTheDocument();
  });

  it("retires active pages on the archive switch even for the same chapter", async () => {
    const { older, click, field } = await setup(lang);
    const pending = delayed();
    older.mockReturnValueOnce(pending.promise);
    click("loadOlder");
    click("showArchive");
    await screen.findByRole("button", { name: t(lang, "engagement.showActive") });
    await act(async () => pending.resolve(oldPage));
    expect(screen.queryByText("Old West")).toBeNull();
    expect(field("cadenceDays")).toHaveValue(21);
  });
});
