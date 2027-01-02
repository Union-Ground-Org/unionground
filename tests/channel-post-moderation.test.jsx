// #15919 and the second step of #15863 on the website: Remove my post, Remove
// post and Report under a channel post, the place of a removed post, the staff
// list of reports, and the channel's posting rule before the person types. The
// server decides every right; the page shows what it answers. Fictional people.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { channelModerationApi, channelModerationRefusalKey } from "../src/features/messaging/channelModeration.js";
import { useChannelPostingRules } from "../src/features/messaging/useChannelModeration.js";
import { t } from "../src/lib/i18n.js";

const WORDS = "Jordan lives at 14 Elm Street";
const GONE = "2026-12-24T15:00:00.000Z";
const post = (id, extra = {}) => ({ id, thread_id: "thread-1", author_id: "user-2", body: `${WORDS} (${id})`, created_at: "2026-12-24T12:00:00.000Z", ...extra });
const NONE = { removeOwn: false, removeAsStaff: false, report: false, reportedByMe: false, caseThread: false, firstPost: false, removal: null };

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { delete Element.prototype.scrollIntoView; window.history.replaceState({}, "", "/m"); });

function show({ posts = [post("p1")], rights = {}, rules = {}, reports = [], status = "open", lang = "en", staff = false, thread = true, topic = {}, channels = true, product = {}, api: more = {}, onSendPost = vi.fn() } = {}) {
  window.history.replaceState({}, "", thread ? "/m/organize?thread=thread-1" : "/m/organize/organize");
  const answers = { ...rights };
  const api = {
    toggleReaction: vi.fn(), toggleSaved: vi.fn(), remind: vi.fn(), loadChannelLanding: vi.fn(), refreshChannels: vi.fn(),
    channelPostRights: vi.fn(async (ids) => Object.fromEntries(ids.filter((id) => answers[id]).map((id) => [id, { ...NONE, ...answers[id] }]))),
    channelPostingRules: vi.fn(async () => rules),
    listChannelPostReports: vi.fn(async () => reports),
    removeChannelPost: vi.fn(async ({ postId }) => ({ removed: true, postId, body: t("en", "channelModeration.removed"), bodyEs: t("es", "channelModeration.removed"), removedAt: GONE })),
    removeChannelTitle: vi.fn(async ({ threadId }) => ({ removed: true, threadId, title: "Topic removed / Tema eliminado", titleRemovedAt: GONE })),
    reportChannelPost: vi.fn(async () => ({ reported: true, already: false, staffReads: true })),
    keepReportedChannelPost: vi.fn(async () => ({ kept: true })),
    onChannelPostRemoved: vi.fn(() => () => {}),
    ...more,
  };
  const spaces = [
    { id: "space-1", name: "General", description: "", visibility: "chapter", threads: [{ id: "thread-1", chapter_id: "cedar", title: "Fictional topic", kind: "topic", status, space_id: "space-1", posts, ...topic }] },
    { id: "space-2", name: "Notices", description: "", visibility: "chapter", threads: [] },
  ];
  const dataWith = (spaces) => ({ member: { id: "user-1", initials: "MV", fullName: "Worker Voice", organizationId: "org", chapterId: "cedar" }, roles: staff ? ["steward"] : [], conversations: [], broadcasts: [],
    product: { spaces: channels ? spaces : [], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [], ...product } });
  const onNotice = vi.fn();
  const page = (now) => <LanguageProvider lang={lang}><ProductHubView data={dataWith(now)} onSendPost={onSendPost} onCreateTask={vi.fn()} onCreateSpace={vi.fn()} onCreateThread={vi.fn()} messagingApi={api} onNotice={onNotice} /></LanguageProvider>;
  const { rerender } = render(page(spaces));
  // The page as a later read of the channels leaves it.
  const arrive = ({ posts: later = posts, more: added = [] }) => rerender(page([...spaces.map((space) => space.id === "space-1" ? { ...space, threads: [{ ...space.threads[0], posts: later }] } : space), ...added]));
  return { api, answers, onNotice, onSendPost, arrive };
}
const dialog = () => screen.findByRole("dialog", { name: "Fictional topic" });
const words = (lang, key, vars) => t(lang, `channelModeration.${key}`, vars);

describe("one channel post", () => {
  it.each(["en", "es"])("asks once before a member's own post goes, then keeps its place without the words (%s)", async (lang) => {
    const { api, onNotice } = show({ rights: { p1: { removeOwn: true } }, lang });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: words(lang, "removeOwn") }));
    expect(within(thread).getByText(words(lang, "removeOwnAsk"))).toBeVisible();
    expect(api.removeChannelPost).not.toHaveBeenCalled();
    fireEvent.click(within(thread).getByRole("button", { name: words(lang, "removeOwn") }));
    await waitFor(() => expect(within(thread).queryByText(/Elm Street/u)).toBeNull());
    expect(api.removeChannelPost).toHaveBeenCalledWith({ postId: "p1" });
    expect(within(thread).getByText(new RegExp(words(lang, "removed"), "u"))).toBeVisible();
    expect(thread.querySelector(`time[datetime="${GONE}"]`)).not.toBeNull();
    expect(onNotice).toHaveBeenCalledWith(words(lang, "removedNotice"));
    expect(api.refreshChannels).toHaveBeenCalled();
  });

  it("keeps the focus on the way: on the button that confirms, then on the place of the removed post", async () => {
    show({ rights: { p1: { removeOwn: true } } });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: "Remove my post" }));
    const confirm = within(thread).getByRole("button", { name: "Remove my post" });
    expect(confirm).toHaveFocus();
    fireEvent.click(confirm);
    await waitFor(() => expect(within(thread).getByText(/This post was removed/u).closest("article")).toHaveFocus());
  });

  it("offers the title with the first post only to the person who started the topic", async () => {
    const { api } = show({ rights: { p1: { removeOwn: true, firstPost: true } }, topic: { created_by: "user-1" } });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: "Remove my post" }));
    fireEvent.click(within(thread).getByRole("checkbox", { name: "Also remove the title of this topic" }));
    api.removeChannelPost.mockResolvedValueOnce({ body: "x", removedAt: GONE, title: "Topic removed / Tema eliminado", titleRemovedAt: GONE });
    fireEvent.click(within(thread).getByRole("button", { name: "Remove my post" }));
    expect(await screen.findByRole("dialog", { name: "Topic removed / Tema eliminado" })).toBeVisible();
    expect(api.removeChannelPost).toHaveBeenCalledWith({ postId: "p1", withTitle: true });
  });

  it.each([["another person's topic", { created_by: "user-2" }, true], ["a later post", { created_by: "user-1" }, false], ["a title that is gone", { created_by: "user-1", title_removed_at: GONE }, true]])("offers no title with the reader's own post in %s", async (_what, topic, firstPost) => {
    const { api } = show({ rights: { p1: { removeOwn: true, firstPost } }, topic });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: "Remove my post" }));
    expect(within(thread).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(thread).getByRole("button", { name: "Remove my post" }));
    await waitFor(() => expect(api.removeChannelPost).toHaveBeenCalledWith({ postId: "p1" }));
  });

  it("takes the words of an earlier post off the page at once", async () => {
    const loadEarlierChannelPosts = vi.fn(async () => ({ posts: [post("old", { created_at: "2026-12-01T12:00:00.000Z" })], earlierCursor: null }));
    show({ rights: { old: { removeAsStaff: true } }, staff: true, topic: { earlierCursor: { createdAt: "2026-12-24T12:00:00.000Z", id: "p1" } }, api: { loadEarlierChannelPosts } });
    const thread = await dialog();
    fireEvent.click(within(thread).getByRole("button", { name: /earlier/iu }));
    expect(await within(thread).findByText(`${WORDS} (old)`)).toBeVisible();
    fireEvent.click(await within(thread).findByRole("button", { name: "Remove post" }));
    fireEvent.change(within(thread).getByRole("textbox", { name: "Reason" }), { target: { value: "Gives away a private address" } });
    fireEvent.click(within(thread).getByRole("button", { name: "Remove post" }));
    await waitFor(() => expect(within(thread).queryByText(`${WORDS} (old)`)).toBeNull());
    expect(within(thread).getByText(/This post was removed/u)).toBeVisible();
    expect(within(thread).queryByRole("button", { name: "Remove post" })).toBeNull();
    expect(within(thread).getByText(`${WORDS} (p1)`)).toBeVisible();
  });

  it("lets staff remove with a written reason, and keeps the reason when the answer is a refusal", async () => {
    const removeChannelPost = vi.fn().mockRejectedValueOnce(Object.assign(new Error("not permitted"), { code: "42501" })).mockResolvedValueOnce({ body: "x", removedAt: GONE });
    show({ rights: { p1: { removeAsStaff: true, firstPost: true } }, staff: true, api: { removeChannelPost } });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: "Remove post" }));
    const form = within(thread).getByRole("form", { name: "Remove this post?" });
    expect(form).toHaveTextContent("The person who wrote it will read your reason.");
    const send = within(form).getByRole("button", { name: "Remove post" });
    fireEvent.click(send);
    expect(removeChannelPost).not.toHaveBeenCalled();
    expect(send).toHaveAccessibleDescription(expect.stringContaining("Write a reason"));
    fireEvent.change(within(form).getByRole("textbox", { name: "Reason" }), { target: { value: "Gives away a private address" } });
    fireEvent.click(within(form).getByRole("checkbox", { name: "Also remove the title of this topic" }));
    fireEvent.click(send);
    expect(await within(form).findByRole("alert")).toHaveTextContent("You can no longer do this here.");
    expect(within(form).getByRole("textbox", { name: "Reason" })).toHaveValue("Gives away a private address");
    fireEvent.click(within(form).getByRole("button", { name: "Remove post" }));
    await waitFor(() => expect(within(thread).queryByRole("form", { name: "Remove this post?" })).toBeNull());
    expect(removeChannelPost).toHaveBeenLastCalledWith({ postId: "p1", code: "staff_removed", reason: "Gives away a private address", withTitle: true });
  });

  it("offers only the three kinds of private information in a case conversation, and no text to type", async () => {
    const { api } = show({ rights: { p1: { removeAsStaff: true, caseThread: true } }, staff: true });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: "Remove post" }));
    const form = within(thread).getByRole("form", { name: "Remove this post?" });
    expect(within(form).queryByRole("textbox")).toBeNull();
    expect(within(form).getAllByRole("radio").map((radio) => radio.closest("label").textContent)).toEqual(["Address or phone number", "Health information", "Another person's name"]);
    fireEvent.click(within(form).getByRole("radio", { name: "Health information" }));
    fireEvent.click(within(form).getByRole("button", { name: "Remove post" }));
    await waitFor(() => expect(api.removeChannelPost).toHaveBeenCalledWith({ postId: "p1", code: "health_information", reason: null, withTitle: false }));
  });

  it.each([[false, "Your campaign's staff read this post, also those who are not in this channel. Your name is not shown."], [true, "Only staff who are in this channel or may read the issue read this post."]])(
    "says before a report is sent who will read it (case: %s)", async (caseThread, sentence) => {
      const { api, answers, onNotice } = show({ rights: { p1: { report: true, caseThread } } });
      const thread = await dialog();
      fireEvent.click(await within(thread).findByRole("button", { name: "Report" }));
      const form = within(thread).getByRole("form", { name: "Report this post" });
      expect(form).toHaveTextContent(sentence);
      fireEvent.click(within(form).getByRole("radio", { name: "Private information" }));
      answers.p1 = { reportedByMe: true };
      fireEvent.click(within(form).getByRole("button", { name: "Send report" }));
      expect(await within(thread).findByText("You reported this post")).toBeVisible();
      expect(api.reportChannelPost).toHaveBeenCalledWith({ postId: "p1", category: "private_information", note: null });
      expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("Report sent."));
      expect(within(thread).queryByRole("button", { name: "Report" })).toBeNull();
    });

  it.each([["Report", "report", "Anything to add? (optional)"], ["Remove post", "removeAsStaff", "Reason"]])("keeps the typed words of %s when another post arrives, also when that rights read fails", async (button, right, field) => {
    const { api, arrive } = show({ rights: { p1: { [right]: true }, p2: { [right]: true } }, staff: true });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: button }));
    const typed = () => within(thread).getByRole("textbox", { name: field });
    fireEvent.change(typed(), { target: { value: "Gives away a private address" } });
    let fail;
    api.channelPostRights.mockImplementationOnce(() => new Promise((_done, reject) => { fail = reject; }));
    await act(async () => arrive({ posts: [post("p1"), post("p2", { created_at: "2026-12-24T12:05:00.000Z" })] }));
    expect(api.channelPostRights).toHaveBeenLastCalledWith(["p1", "p2"]);
    expect(typed()).toHaveValue("Gives away a private address");
    await act(async () => fail(new Error("offline")));
    expect(typed()).toHaveValue("Gives away a private address");
  });

  it("says that a shared demo account only practices", async () => {
    show({ rights: { p1: { report: true } }, api: { reportChannelPost: vi.fn().mockRejectedValue(Object.assign(new Error("Practice only"), { code: "42501", hint: "shared-demo-practice-only" })) } });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: "Report" }));
    fireEvent.click(within(thread).getByRole("radio", { name: "Something else" }));
    fireEvent.click(within(thread).getByRole("button", { name: "Send report" }));
    expect(await within(thread).findByRole("alert")).toHaveTextContent("Practice only. The demo did not keep this.");
  });

  it("tells the reporter when nobody can read the report yet", async () => {
    const { onNotice } = show({ rights: { p1: { report: true } }, api: { reportChannelPost: vi.fn(async () => ({ reported: true, staffReads: false })) } });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: "Report" }));
    fireEvent.click(within(thread).getByRole("radio", { name: "Something else" }));
    fireEvent.click(within(thread).getByRole("button", { name: "Send report" }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringContaining("Nobody on the staff can read it yet.")));
  });

  it("shows a removed post's place and date to everybody, the reason only where the server gives it, and nothing to press", async () => {
    show({ posts: [post("p1", { removed_at: GONE, body: "This post was removed." }), post("p2", { removed_at: GONE, body: "This post was removed." }), post("p3", { parent_post_id: "p1", body: "I see" })],
      rights: { p1: { removal: { as: "staff", code: "staff_removed", reason: "Gives away a private address" } }, p2: {} } });
    const thread = await dialog();
    expect(await within(thread).findByText("Reason: Gives away a private address")).toBeVisible();
    expect(within(thread).getAllByText(/This post was removed/u)).toHaveLength(2);
    expect(within(thread).getAllByText(/^Reason: /u)).toHaveLength(1);
    const place = within(thread).getAllByText(/This post was removed/u)[0].closest("article");
    expect(within(place).queryByRole("button")).toBeNull();
    expect(within(thread).getByText("I see")).toBeVisible();
  });

  it("offers nothing when the server gave no answer", async () => {
    const { api } = show({ api: { channelPostRights: vi.fn().mockRejectedValue(new Error("offline")) } });
    const thread = await dialog();
    await waitFor(() => expect(api.channelPostRights).toHaveBeenCalled());
    for (const name of ["Remove my post", "Remove post", "Report"]) expect(within(thread).queryByRole("button", { name })).toBeNull();
  });

  it("reads the channel again when a post of this thread is removed somewhere else", async () => {
    let heard;
    const { api } = show({ api: { onChannelPostRemoved: vi.fn((_chapter, onThread) => { heard = onThread; return () => {}; }) } });
    await dialog();
    expect(api.onChannelPostRemoved).toHaveBeenCalledWith("cedar", expect.any(Function));
    act(() => heard("another-thread")); expect(api.refreshChannels).not.toHaveBeenCalled();
    act(() => heard("thread-1")); expect(api.refreshChannels).toHaveBeenCalledTimes(1);
  });
});

describe("the title of a topic", () => {
  const STAFF_RULE = { "space-1": { mode: "members", refusal: null, maySet: true } };

  it.each(["en", "es"])("can be removed by the chapter's staff, also without a post in the topic (%s)", async (lang) => {
    const { api, onNotice } = show({ posts: [], staff: true, rules: STAFF_RULE, topic: { created_by: "user-2" }, lang });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: words(lang, "topicTitle.remove") }));
    const form = within(thread).getByRole("form", { name: words(lang, "topicTitle.ask") });
    expect(form).toHaveTextContent(words(lang, "topicTitle.help"));
    fireEvent.change(within(form).getByRole("textbox", { name: words(lang, "reason") }), { target: { value: "Names a person" } });
    fireEvent.click(within(form).getByRole("button", { name: words(lang, "topicTitle.remove") }));
    const after = await screen.findByRole("dialog", { name: "Topic removed / Tema eliminado" });
    expect(api.removeChannelTitle).toHaveBeenCalledWith({ threadId: "thread-1", code: "staff_removed", reason: "Names a person" });
    expect(within(after).queryByRole("button", { name: words(lang, "topicTitle.remove") })).toBeNull();
    expect(within(after).getByText(words(lang, "topicTitle.removed")).parentElement).toHaveFocus();
    expect(onNotice).toHaveBeenCalledWith(words(lang, "topicTitle.removed"));
    expect(api.refreshChannels).toHaveBeenCalled();
  });

  it.each([["kind", { kind: "case" }], ["case", { case_id: "case-1" }]])("takes one of three reasons in a case topic, told by its %s", async (_by, topic) => {
    const { api } = show({ staff: true, rules: STAFF_RULE, topic: { created_by: "user-2", ...topic } });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: "Remove title" }));
    const form = within(thread).getByRole("form", { name: "Remove the title of this topic?" });
    expect(within(form).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(form).getByRole("radio", { name: "Another person's name" }));
    fireEvent.click(within(form).getByRole("button", { name: "Remove title" }));
    await waitFor(() => expect(api.removeChannelTitle).toHaveBeenCalledWith({ threadId: "thread-1", code: "another_persons_name", reason: null }));
  });

  it("keeps the reason and says why when the title was already removed, and Cancel hands the focus back", async () => {
    show({ staff: true, rules: STAFF_RULE, topic: { created_by: "user-2" }, api: { removeChannelTitle: vi.fn().mockRejectedValue(Object.assign(new Error("gone"), { code: "P0002", hint: "channel-title-removed" })) } });
    const thread = await dialog();
    fireEvent.click(await within(thread).findByRole("button", { name: "Remove title" }));
    fireEvent.change(within(thread).getByRole("textbox", { name: "Reason" }), { target: { value: "Names a person" } });
    fireEvent.click(within(thread).getByRole("button", { name: "Remove title" }));
    expect(await within(thread).findByRole("alert")).toHaveTextContent("This title was already removed.");
    expect(within(thread).getByRole("textbox", { name: "Reason" })).toHaveValue("Names a person");
    fireEvent.click(within(thread).getByRole("button", { name: "Cancel" }));
    expect(within(thread).getByRole("button", { name: "Remove title" })).toHaveFocus();
  });

  it.each([["written", { code: "staff_removed", reason: "Names a person" }, "Reason: Names a person", "Motivo: Names a person"], ["fixed, in a case topic", { code: "health_information", reason: null }, "Reason: Health information", "Motivo: Información de salud"]])("shows the reason under a removed title, without a post in the topic (%s)", async (_what, removal, en, es) => {
    for (const [lang, sentence] of [["en", en], ["es", es]]) {
      show({ posts: [], lang, topic: { created_by: "user-1", title_removed_at: GONE }, rules: { "space-1": { mode: "members", refusal: null, maySet: false, removedTitles: { "thread-1": removal } } } });
      expect(await within(await dialog()).findByText(sentence)).toBeVisible();
      document.body.innerHTML = "";
    }
  });

  it.each([["another reader", {}], ["one's own removal", { "thread-1": { code: "author_removed", reason: null } }]])("gives no reason for %s", async (_who, removedTitles) => {
    const { api } = show({ topic: { created_by: "user-2", title_removed_at: GONE }, rules: { "space-1": { mode: "members", refusal: null, maySet: false, removedTitles } }, rights: { p1: { report: true } } });
    const thread = await dialog();
    await within(thread).findByRole("button", { name: "Report" });
    expect(api.channelPostingRules).toHaveBeenCalled();
    expect(within(thread).queryByText(/^Reason/u)).toBeNull();
  });

  it("asks for the reason again when a title goes while the page is open", async () => {
    const api = { channelPostingRules: vi.fn(async () => ({})) };
    const spaces = (title_removed_at) => [{ id: "space-1", threads: [{ id: "thread-1", title_removed_at }] }];
    const { rerender } = renderHook(({ at }) => useChannelPostingRules(api, spaces(at), "reader"), { initialProps: { at: null } });
    await waitFor(() => expect(api.channelPostingRules).toHaveBeenCalledTimes(1));
    rerender({ at: null });
    await act(async () => {});
    expect(api.channelPostingRules).toHaveBeenCalledTimes(1);
    rerender({ at: GONE });
    await waitFor(() => expect(api.channelPostingRules).toHaveBeenCalledTimes(2));
  });

  it.each([["a member", { "space-1": { mode: "members", refusal: null, maySet: false } }, { created_by: "user-2" }], ["the person who started it", STAFF_RULE, { created_by: "user-1" }], ["a title that is gone", STAFF_RULE, { created_by: "user-2", title_removed_at: GONE }]])("is not offered for %s", async (_who, rules, topic) => {
    const { api } = show({ staff: true, rules, topic, rights: { p1: { report: true } } });
    const thread = await dialog();
    await within(thread).findByRole("button", { name: "Report" });
    await waitFor(() => expect(api.channelPostingRules).toHaveBeenCalled());
    await act(async () => {});
    expect(within(thread).queryByRole("button", { name: "Remove title" })).toBeNull();
  });
});

describe("the reported posts of the chapter's staff", () => {
  const reports = [{ postId: "p1", threadId: "thread-1", chapterName: "Cedar House", channelName: "General", channelNameEs: "General ES", threadTitle: "Fictional topic", caseThread: false, authorName: "Fictional author", body: WORDS, bodyEs: "Jordan vive en la calle Elm 14",
    reports: [{ category: "private_information", note: "The address is real", day: "2026-12-24" }, { category: "insult_or_threat", note: null, day: "2026-12-24" }] }];

  it.each(["en", "es"])("shows each post with its reports, and leaves or removes it (%s)", async (lang) => {
    const { api, onNotice } = show({ reports, staff: true, thread: false, lang });
    const list = await screen.findByRole("region", { name: words(lang, "list.open", { count: 1 }) });
    expect(list).toHaveTextContent(lang === "es" ? "Jordan vive en la calle Elm 14" : WORDS);
    expect(list).toHaveTextContent("The address is real");
    fireEvent.click(within(list).getByRole("button", { name: words(lang, "list.keep") }));
    await waitFor(() => expect(api.keepReportedChannelPost).toHaveBeenCalledWith("p1"));
    expect(await screen.findByText(words(lang, "list.empty"))).toBeVisible();
    expect(onNotice).toHaveBeenCalledWith(words(lang, "list.kept"));
  });

  it("asks nothing for a member, and says nothing to staff while there is nothing", async () => {
    const member = show({ reports, thread: false });
    await act(async () => {});
    expect(member.api.listChannelPostReports).not.toHaveBeenCalled();
    const staff = show({ staff: true, thread: false });
    await waitFor(() => expect(staff.api.listChannelPostReports).toHaveBeenCalled());
    expect(screen.queryByText("No reported posts.")).toBeNull();
  });
});

describe("the channel's posting rule before the person types", () => {
  it.each([[true, "No channel takes new topics from you now."], [false, "Create or join a campaign space before converting this report to a thread."]])("says at a problem report why it cannot become a topic (channels: %s)", async (channels, sentence) => {
    show({ staff: true, thread: false, channels, rules: { "space-1": { mode: "read_only", refusal: "channel-read-only" }, "space-2": { mode: "read_only", refusal: "channel-read-only" } },
      product: { intake: [{ id: "report-1", title: "Fictional report", body: "Broken door", status: "new", kind: "issue", created_at: "2026-12-24T12:00:00.000Z" }] } });
    fireEvent.click(screen.getByRole("button", { name: t("en", "hub.tab.voice") }));
    fireEvent.click(await screen.findByRole("button", { name: t("en", "hub.intake.triage") }));
    expect(await within(await screen.findByRole("dialog")).findByText(sentence)).toBeVisible();
    expect(screen.getByRole("button", { name: t("en", "hub.intake.toThread") })).toBeDisabled();
  });

  it.each([["channel-read-only", "posting.readOnly"], ["channel-staff-only", "posting.staffOnly"]])("replaces the reply box for %s", async (refusal, key) => {
    for (const lang of ["en", "es"]) {
      const { unmount } = { unmount: () => { document.body.innerHTML = ""; } };
      show({ rules: { "space-1": { mode: "x", refusal } }, lang });
      const thread = await dialog();
      expect(await within(thread).findByText(words(lang, key))).toBeVisible();
      expect(within(thread).queryByRole("textbox")).toBeNull();
      unmount();
    }
  });

  it.each([["an open channel", {}, 1], ["a resolved topic", { status: "resolved" }, 0], ["a read-only channel", { rules: { "space-1": { mode: "read_only", refusal: "channel-read-only" } } }, 0]])("offers Reply on one post only where it can be sent: %s", async (_name, options, replies) => {
    const messageAction = vi.fn(async () => ({ canEdit: false, saved: false, reminders: [], reactions: [] }));
    show({ ...options, api: { messageAction } });
    const group = await within(await dialog()).findByRole("group", { name: t("en", "inbox.messageActions") });
    expect(await within(group).findByRole("button", { name: t("en", "inbox.saveMessage") })).toBeVisible();
    await waitFor(() => expect(within(group).queryAllByRole("button", { name: t("en", "inbox.reply") })).toHaveLength(replies));
  });

  it("keeps the rule of a channel on the page, and holds a reminder, while another channel arrives and its read fails", async () => {
    const remindHere = vi.fn();
    const more = [{ id: "space-3", name: "Meetings", description: "", visibility: "chapter", threads: [] }];
    for (const [refusal, notices] of [
      ["channel-read-only", [words("en", "posting.readOnly"), words("en", "posting.readOnly")]],
      [null, [words("en", "posting.checking"), words("en", "posting.unconfirmed")]],
    ]) {
      const rules = { "space-1": { mode: refusal ? "read_only" : "members", refusal } };
      const { api, arrive } = show({ staff: true, rules: { "space-1": { mode: "members", refusal: null } }, api: { remindHere } });
      const thread = await dialog();
      const box = within(thread).getByRole("textbox");
      fireEvent.change(box, { target: { value: "/remind here in 20m Check the rota" } });
      // First the rule in force is read, then one more channel arrives and its read fails.
      api.channelPostingRules.mockResolvedValueOnce(rules);
      await act(async () => arrive({ more: [{ ...more[0], id: "space-4" }] }));
      let fail;
      api.channelPostingRules.mockImplementationOnce(() => new Promise((_done, reject) => { fail = reject; }));
      await act(async () => arrive({ more }));
      for (const notice of notices) {
        expect(within(thread).getAllByText(notice)[0]).toBeVisible();
        await act(async () => { fireEvent.submit(box.closest("form")); });
        expect(remindHere).not.toHaveBeenCalled();
        expect(box).toHaveValue("/remind here in 20m Check the rota");
        if (notice === notices[0]) await act(async () => fail(new Error("offline")));
      }
      cleanup();
    }
  });

  it("says that a resolved topic takes no reply", async () => {
    show({ status: "resolved" });
    const thread = await dialog();
    expect(within(thread).getByText("This topic is closed. You can read it, but nobody can reply in it.")).toBeVisible();
    expect(within(thread).queryByRole("textbox")).toBeNull();
  });

  it.each([["channel-read-only", "This channel is read only. Nobody can post in it now."], ["channel-topic-closed", "This topic is closed."]])("keeps the thread and the typed reply when %s came while the page was open", async (hint, sentence) => {
    const onSendPost = vi.fn().mockRejectedValue(Object.assign(new Error("no post"), { code: "42501", hint }));
    show({ onSendPost });
    const thread = await dialog();
    fireEvent.change(within(thread).getByRole("textbox"), { target: { value: "A long reply" } });
    fireEvent.click(within(thread).getByRole("button", { name: "Reply" }));
    expect(await within(thread).findByRole("alert")).toHaveTextContent(sentence);
    expect(within(thread).getByRole("textbox")).toHaveValue("A long reply");
  });

  it("offers a new topic only in a channel that takes one", async () => {
    show({ staff: true, thread: false, rules: { "space-1": { mode: "read_only", refusal: "channel-read-only" }, "space-2": { mode: "members", refusal: null } } });
    expect(await screen.findByText("This channel is read only. Nobody can post in it now.")).toBeVisible();
    const buttons = screen.getAllByRole("button", { name: "New thread" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(within(await screen.findByRole("dialog")).getByRole("combobox", { name: "Space" }).textContent).toBe("Notices");
  });
});

describe("the calls", () => {
  it("asks about each post once, two hundred at a time", async () => {
    const rpc = vi.fn(async (_name, args) => ({ data: Object.fromEntries(args.p_post_ids.map((id) => [id, NONE])) }));
    const ids = Array.from({ length: 450 }, (_unused, index) => `post-${index}`);
    const answer = await channelModerationApi({ rpc }).channelPostRights([...ids, ids[0], null]);
    expect(rpc.mock.calls.map(([, args]) => args.p_post_ids.length)).toEqual([200, 200, 50]);
    expect(Object.keys(answer)).toHaveLength(450);
  });

  it("has a sentence in both languages for every refusal the database gives", () => {
    for (const hint of ["channel-post-removed", "channel-title-removed", "channel-staff-post-stays", "channel-case-staff-only", "channel-case-reason", "channel-reason-required", "channel-report-category", "channel-report-limit", "channel-archived", "channel-read-only", "channel-staff-only", "channel-topic-closed", "shared-demo-practice-only", "unknown"]) {
      const key = channelModerationRefusalKey({ code: "22023", hint });
      expect(t("en", key), hint).not.toBe(key); expect(t("es", key), hint).not.toBe(t("en", key));
    }
  });
});
