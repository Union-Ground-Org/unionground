// A prepared announcement kept in a composer (src/lib/keptDrafts.jsx) that a
// colleague publishes or dismisses meanwhile is not sent to everybody a second
// time: the composer says so on coming back, and looks once more right before
// it publishes (src/lib/preparedAnnouncement.js, #15831).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { OfficerNoticeDesk } from "../src/features/notices/OfficerNoticeDesk.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { StewardView } from "../src/views/StewardView.jsx";

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState({}, "", "/"); });
const later = () => { let done; const promise = new Promise((resolve) => { done = resolve; }); return { promise, done }; };
const GONE = t("en", "steward.draftGone");
const UNCHECKED = t("en", "steward.draftUnchecked");
const DRAFT = { id: "d1", title: "Rally on Friday", body: "Meet at the gate.", createdAt: "2026-12-24T12:00:00Z" };
function App({ children }) {
  const keeper = useKeeper("one");
  return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const use = async () => fireEvent.click(await screen.findByRole("button", { name: "Use draft: Rally on Friday" }));

const steward = {
  name: "the steward's broadcasts",
  draw(api, onNotice) {
    const desk = { queue: [], threads: [], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 0, awaitingReply: 0, broadcasts30d: 0 } };
    const all = { loadDesk: async () => desk, listEmailIntakes: async () => [], ...api };
    return (here) => {
      const path = here ? "/m/steward/broadcasts" : "/m/steward/requests";
      window.history.replaceState({}, "", path);
      return <App><WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()}>
        <StewardView data={{ member: { id: "actor-a", initials: "SO", chapterId: "chapter-a" } }} api={all} onNotice={onNotice} /></WorkspacePages></App>;
    };
  },
  button: /^(Publish broadcast|Publishing)/,
  async publish() {
    fireEvent.submit(screen.getByRole("button", { name: this.button }).closest("form"));
    const dialog = await screen.findByTestId("broadcast-publish-confirm");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Publish in English now and write the Spanish version next" }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Publish in English" })); });
  },
  unchecked: (onNotice) => waitFor(() => expect(onNotice).toHaveBeenCalledWith(UNCHECKED)),
};
const officer = {
  name: "the officer notice desk",
  draw(api, onNotice) {
    const all = { actorId: "s", loadAudiences: async () => [{ value: "chapter", kind: "chapter", chapterId: "a", name: "" }], listMine: async () => ({ notices: [], hasMore: false }), ...api };
    return (here) => <App>{here ? <OfficerNoticeDesk api={all} onNotice={onNotice} /> : <p>Messages</p>}</App>;
  },
  button: /^(Post notice|Posting)/,
  async publish() {
    await waitFor(() => expect(screen.getByRole("button", { name: this.button })).not.toHaveAttribute("aria-disabled", "true"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: this.button })); });
  },
  unchecked: () => screen.findByText(UNCHECKED),
};

describe.each([steward, officer])("a prepared announcement in $name", (desk) => {
  const setup = (more) => {
    const state = { drafts: [DRAFT] };
    const api = { listDrafts: vi.fn(async () => state.drafts), resolveDraft: vi.fn(async () => { state.drafts = []; }), publish: vi.fn(async () => ({ broadcastId: "b" })), ...more };
    const onNotice = vi.fn();
    return { state, api, onNotice, at: desk.draw(api, onNotice) };
  };
  const title = () => screen.getByRole("button", { name: desk.button }).closest("form").elements.title;
  const type = (value) => fireEvent.change(title(), { target: { value } });

  it("says on coming back that it is gone, keeps the text, and sends it only on a new press", async () => {
    const { state, api, at } = setup();
    const { rerender } = render(at(true));
    await use();
    type("Rally on Friday at 5");
    rerender(at(false));
    await waitFor(() => expect(screen.queryByRole("button", { name: desk.button })).toBeNull());
    state.drafts = [];
    rerender(at(true));
    expect(await screen.findByText(GONE)).toBeVisible();
    expect(title()).toHaveValue("Rally on Friday at 5");
    expect(api.publish).not.toHaveBeenCalled();
    await desk.publish();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    expect(api.resolveDraft).not.toHaveBeenCalled();
  });

  it("looks again right before publishing, sends nothing, and keeps the text", async () => {
    const { state, api, at } = setup();
    render(at(true));
    await use();
    type("Rally on Friday at 5");
    state.drafts = []; // a colleague was faster, and this page was not read again
    await desk.publish();
    expect(await screen.findByText(GONE)).toBeVisible();
    expect(api.publish).not.toHaveBeenCalled();
    expect(title()).toHaveValue("Rally on Friday at 5");
    await desk.publish();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
  });

  it("sends nothing while it cannot be checked, and goes out once when it can", async () => {
    const { api, onNotice, at } = setup();
    render(at(true));
    await use();
    api.listDrafts.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await desk.publish();
    await desk.unchecked(onNotice);
    expect(api.publish).not.toHaveBeenCalled();
    await desk.publish();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.resolveDraft).toHaveBeenCalledWith("d1", "published"));
    expect(screen.queryByText(GONE)).toBeNull();
  });

  it("is marked as published also when the person left before the answer", async () => {
    const sent = later();
    const { api, at } = setup({ publish: vi.fn(() => sent.promise) });
    const { rerender } = render(at(true));
    await use();
    await desk.publish();
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    rerender(at(false));
    await act(async () => { sent.done({ broadcastId: "b" }); });
    await waitFor(() => expect(api.resolveDraft).toHaveBeenCalledWith("d1", "published"));
  });
});

it("a post that waits for confirmation is not sent again once its draft is gone", async () => {
  const state = { drafts: [DRAFT] };
  const publish = vi.fn().mockRejectedValueOnce(Object.assign(new Error("TypeError: Failed to fetch"), { code: "" })).mockResolvedValue({ broadcastId: "b" });
  const at = officer.draw({ listDrafts: async () => state.drafts, resolveDraft: async () => {}, publish }, vi.fn());
  render(at(true));
  await use();
  await officer.publish();
  const retry = await screen.findByRole("button", { name: t("en", "notices.pendingRetry") });
  state.drafts = [];
  await act(async () => { fireEvent.click(retry); });
  expect(await screen.findByText(GONE)).toBeVisible();
  expect(publish).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: t("en", "notices.pendingRetry") })); });
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
  expect(publish.mock.calls[1][4]).toBe(publish.mock.calls[0][4]);
});
