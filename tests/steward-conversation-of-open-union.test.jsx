// BUG-UG-CHAPTER-STEWARD-THREAD-OF-THE-OPEN-UNION-20261224 (#15989):
// a member has one general Chapter steward conversation in each union, and only
// that union's Stewards read it. The website and both phone apps used to open
// the first one they found, whichever union it belonged to.
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { conversationUnion, conversationUnionWords, inOpenUnion, loadConversationUnions, loadMemberUnions, normalizeMemberUnions, unionStanding } from "../src/lib/memberUnions.js";
import { OrganizationNameProvider } from "../src/lib/organizationName.js";
import { selectStewardConversation } from "../src/lib/stewardConversations.js";
import { useMemberUnions } from "../src/lib/useMemberUnions.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

const HARBOR = "org-harbor";
const VALLEY = "org-valley";
const row = (organization_id, created_at, revoked_at = null) => ({ organization_id, created_at, revoked_at });
const harborThenValley = normalizeMemberUnions([row(HARBOR, "2026-01-01T00:00:00Z"), row(VALLEY, "2026-06-01T00:00:00Z")]);
const movedToValley = normalizeMemberUnions([row(HARBOR, "2026-01-01T00:00:00Z", "2026-05-01T00:00:00Z"), row(VALLEY, "2026-06-01T00:00:00Z")]);
const onlyHarbor = normalizeMemberUnions([row(HARBOR, "2026-01-01T00:00:00Z")]);

function thread(id, { organizationId = null, createdAt = "2026-03-01T00:00:00Z", stewardUserId = null, body = `Words of ${id}` } = {}) {
  return {
    id, counterpartRole: "steward", stewardUserId, organizationId, createdAt, updatedAt: createdAt,
    sender: "Chapter Steward", initials: "CS", preview: body, dateLabel: "Mar 1", unread: 0,
    messages: [{ id: `${id}-m`, conversation_id: id, sender_kind: "steward", sender_name: "Rosa Lind", body, created_at: createdAt, read_at: null }],
  };
}

describe("the union a conversation belongs to", () => {
  // The cases of private.item_union (20261221034070), over what a member may read.
  it.each([
    ["the union recorded on it", { organizationId: VALLEY }, harborThenValley, HARBOR, VALLEY],
    ["the only union the member was ever in, whatever its date", { createdAt: "2025-01-01T00:00:00Z" }, onlyHarbor, HARBOR, HARBOR],
    ["the one union the member was in on its date", {}, harborThenValley, VALLEY, HARBOR],
    ["the union the member has since left", {}, movedToValley, VALLEY, HARBOR],
    ["the first union, when it is older than every membership", { createdAt: "2025-01-01T00:00:00Z" }, harborThenValley, VALLEY, HARBOR],
    ["the union joined first, while that one is open", { createdAt: "2026-07-01T00:00:00Z" }, harborThenValley, HARBOR, HARBOR],
    ["none that can be shown, while the one joined later is open", { createdAt: "2026-07-01T00:00:00Z" }, harborThenValley, VALLEY, null],
    ["not known without the memberships", {}, null, VALLEY, undefined],
  ])("is %s", (_name, fields, unions, open, expected) => {
    expect(conversationUnion({ createdAt: "2026-03-01T00:00:00Z", ...fields }, unions, open)).toBe(expected);
  });

  it("counts as the open union's only when it is, or when only the server can say", () => {
    const old = { createdAt: "2026-03-01T00:00:00Z" };
    expect(inOpenUnion(old, harborThenValley, HARBOR)).toBe(true);
    expect(inOpenUnion(old, harborThenValley, VALLEY)).toBe(false);
    expect(inOpenUnion(old, null, VALLEY)).toBe(true);
    expect(inOpenUnion({ ...old, organizationId: HARBOR }, null, VALLEY)).toBe(false);
  });

  it("is named only to a member of more than one union", () => {
    const old = { createdAt: "2026-03-01T00:00:00Z" };
    expect(unionStanding(old, onlyHarbor, HARBOR)).toBeNull();
    expect(unionStanding({ ...old, organizationId: HARBOR }, null, HARBOR)).toBeNull();
    expect(unionStanding(old, harborThenValley, HARBOR)).toBe("open");
    expect(unionStanding(old, harborThenValley, VALLEY)).toBe("other");
    expect(unionStanding(old, movedToValley, VALLEY)).toBe("left");
  });

  it("reads only the member's own memberships, and says when it could not", async () => {
    const calls = [];
    const client = (answer) => {
      const query = { select: (columns) => { calls.push(columns); return query; }, eq: (...args) => { calls.push(args); return query; }, limit: async () => answer };
      return { from: (table) => { calls.push(table); return query; } };
    };
    await expect(loadMemberUnions(client({ data: [row(HARBOR, "2026-01-01T00:00:00Z")], error: null }), "member-1")).resolves.toEqual(onlyHarbor);
    expect(calls).toEqual(["organization_memberships", "organization_id,created_at,revoked_at", ["user_id", "member-1"]]);
    await expect(loadMemberUnions(client({ data: null, error: { code: "42501" } }), "member-1")).resolves.toBeNull();
    await expect(loadMemberUnions({ from: () => { throw new TypeError("Failed to fetch"); } }, "member-1")).resolves.toBeNull();
  });
});

describe("the conversation the Steward action opens", () => {
  const harbor = thread("harbor", { organizationId: HARBOR });
  const valley = thread("valley", { organizationId: VALLEY });
  const old = thread("old");

  it("is the open union's, whichever comes first", () => {
    expect(selectStewardConversation([harbor, valley], null, { openUnionId: VALLEY })).toBe(valley);
    expect(selectStewardConversation([valley, harbor], null, { openUnionId: HARBOR })).toBe(harbor);
    expect(selectStewardConversation([old, valley], null, { openUnionId: VALLEY })).toBe(valley);
  });

  it("is none when every one belongs to another union", () => {
    expect(selectStewardConversation([harbor], null, { openUnionId: VALLEY })).toBeNull();
    expect(selectStewardConversation([old], null, { openUnionId: VALLEY, unions: movedToValley })).toBeNull();
  });

  it("holds for the conversation with one named Steward", () => {
    const rosaHarbor = thread("rosa-harbor", { organizationId: HARBOR, stewardUserId: "rosa" });
    const rosaValley = thread("rosa-valley", { organizationId: VALLEY, stewardUserId: "rosa" });
    expect(selectStewardConversation([valley, rosaHarbor, rosaValley], "rosa", { openUnionId: VALLEY })).toBe(rosaValley);
    expect(selectStewardConversation([valley, rosaHarbor], "rosa", { openUnionId: VALLEY })).toBeNull();
  });

  it("stays the first one for a member of one union, and with no union open", () => {
    expect(selectStewardConversation([old], null, { openUnionId: HARBOR, unions: onlyHarbor })).toBe(old);
    expect(selectStewardConversation([old], null, { openUnionId: HARBOR })).toBe(old);
    expect(selectStewardConversation([harbor, valley])).toBe(harbor);
  });
});

describe.each(["en", "es"])("Messages for a member of two unions (%s)", (lang) => {
  const say = (key, params) => t(lang, key, params);
  const valleyName = "Valley Transit Local 7";

  function show(conversations, props = {}) {
    const handlers = {
      onSendMessage: vi.fn().mockResolvedValue(null), onStartConversation: vi.fn().mockResolvedValue({ conversationId: "new" }),
      onNotice: vi.fn(), ...props,
    };
    render(
      <LanguageProvider lang={lang}>
        <OrganizationNameProvider value={valleyName}>
          <MessagesView desktop data={{ member: { id: `member-${lang}`, organizationId: VALLEY }, conversations, broadcasts: [], product: { spaces: [] } }}
            memberUnions={harborThenValley} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)}
            onOpenTopics={vi.fn()} {...handlers} />
        </OrganizationNameProvider>
      </LanguageProvider>,
    );
    return handlers;
  }
  const press = () => fireEvent.click(screen.getByRole("button", { name: say("inbox.messageSteward") }));

  it("opens the open union's conversation and says whose Stewards each is with", () => {
    show([thread("old", { body: "Harbor words" }), thread("valley", { organizationId: VALLEY, body: "Valley words" })]);
    const list = screen.getAllByRole("button").filter((node) => node.dataset.inboxRow);
    expect(list.find((node) => node.dataset.inboxRow === "direct-old")).toHaveTextContent(say("inbox.unionOther"));
    expect(list.find((node) => node.dataset.inboxRow === "direct-valley")).toHaveTextContent(say("inbox.unionOpen", { union: valleyName }));
    press();
    expect(document.querySelector(".inbox-thread")).toHaveTextContent("Valley words");
    expect(document.querySelector(".inbox-detail__head-sub")).toHaveTextContent(say("inbox.unionOpen", { union: valleyName }));
  });

  it("starts one there when the only conversation is another union's, and keeps that one readable", async () => {
    const { onStartConversation } = show([thread("old", { body: "Harbor words" })]);
    press();
    const form = screen.getByRole("heading", { name: say("inbox.unionStart", { union: valleyName }) }).closest("section");
    expect(form).toHaveTextContent(say("inbox.unionStartWhy"));
    expect(document.querySelector(".inbox-thread")).toBeNull();
    fireEvent.change(within(form).getByLabelText(say("inbox.firstMessageLabel")), { target: { value: "Can you help me?" } });
    fireEvent.click(within(form).getByRole("button", { name: say("inbox.startConversation") }));
    await waitFor(() => expect(onStartConversation).toHaveBeenCalledWith("Can you help me?", expect.any(String)));
    fireEvent.click(screen.getAllByRole("button").find((node) => node.dataset.inboxRow === "direct-old"));
    expect(document.querySelector(".inbox-thread")).toHaveTextContent("Harbor words");
  });

  // The server says this union's conversation exists: one this list has not read
  // yet. No listed row is taken for it, recorded elsewhere or not recorded.
  it.each([["no union recorded", null], ["the other union recorded", HARBOR]])("takes no row with %s for the one the server means, reads the list again and keeps the words", async (_name, organizationId) => {
    const words = `Not for Harbor ${lang} ${organizationId}`;
    const reloadConversations = vi.fn();
    const page = (conversations) => (
      <LanguageProvider lang={lang}><OrganizationNameProvider value={valleyName}>
        <MessagesView desktop data={{ member: { id: `exists-${lang}-${organizationId}`, organizationId: VALLEY }, conversations, broadcasts: [], product: { spaces: [] } }} memberUnions={harborThenValley}
          messagingApi={{ reloadConversations }} onSendMessage={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()}
          onStartConversation={vi.fn().mockRejectedValue(Object.assign(new Error("a direct conversation already exists"), { code: "23505" }))} />
      </OrganizationNameProvider></LanguageProvider>
    );
    const old = thread("old", { organizationId, body: "Harbor words" });
    const view = render(page([old]));
    press();
    const box = screen.getByLabelText(say("inbox.firstMessageLabel"));
    fireEvent.change(box, { target: { value: words } });
    fireEvent.click(screen.getByRole("button", { name: say("inbox.startConversation") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(say("inbox.unionStartKept"));
    expect(reloadConversations).toHaveBeenCalledTimes(1);
    expect(box).toHaveValue(words);
    expect(document.querySelector(".inbox-thread")).toBeNull();
    expect(screen.getAllByRole("button").find((node) => node.dataset.inboxRow === "direct-old")).toHaveTextContent(say("inbox.unionOther"));
    // The list read again holds it: the same press opens it, with the words in its message box.
    view.rerender(page([old, thread("valley", { organizationId: VALLEY, body: "Valley words" })]));
    press();
    expect(document.querySelector(".inbox-thread")).toHaveTextContent("Valley words");
    expect(screen.getByLabelText(say("inbox.composerPlaceholder"))).toHaveValue(words);
  });

  it("moves the words into the conversation the first try started under the key of that try", async () => {
    const onStartConversation = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const onSendMessage = vi.fn().mockResolvedValue({ messageId: "m-2" });
    const page = (conversations) => (
      <LanguageProvider lang={lang}><OrganizationNameProvider value={valleyName}>
        <MessagesView desktop data={{ member: { id: `moves-${lang}`, organizationId: VALLEY }, conversations, broadcasts: [], product: { spaces: [] } }} memberUnions={harborThenValley}
          onSendMessage={onSendMessage} onStartConversation={onStartConversation} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()} />
      </OrganizationNameProvider></LanguageProvider>
    );
    const view = render(page([thread("old", { body: "Harbor words" })]));
    press();
    fireEvent.change(screen.getByLabelText(say("inbox.firstMessageLabel")), { target: { value: "Can you help me?" } });
    fireEvent.click(screen.getByRole("button", { name: say("inbox.startConversation") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(say("offline.unconfirmedMessage"));
    view.rerender(page([thread("old", { body: "Harbor words" }), thread("valley", { organizationId: VALLEY, body: "Valley words" })]));
    press();
    const box = screen.getByLabelText(say("inbox.composerPlaceholder"));
    expect(box).toHaveValue("Can you help me?");
    fireEvent.submit(box.form);
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledWith("valley", "Can you help me?", false, null, onStartConversation.mock.calls[0][1]));
  });

  it("holds a press on Message your Steward until the memberships are read", () => {
    const page = (props) => (
      <LanguageProvider lang={lang}><MessagesView desktop data={{ member: { id: `press-${lang}`, organizationId: VALLEY }, conversations: [thread("old", { body: "Harbor words" })], broadcasts: [], product: { spaces: [] } }}
        onStartConversation={vi.fn()} onSendMessage={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()} {...props} /></LanguageProvider>
    );
    const view = render(page({ memberUnionsPending: true }));
    press();
    expect(document.querySelector(".inbox-thread")).toBeNull();
    view.rerender(page({ memberUnions: harborThenValley }));
    expect(document.querySelector(".inbox-thread")).toBeNull();
    expect(screen.getByLabelText(say("inbox.firstMessageLabel"))).toBeInTheDocument();
  });

  // The follow-ups of the review of #16261.
  const waiting = (id, conversations, handlers = {}, peerContact = null) => (props) => (
    <LanguageProvider lang={lang}><MessagesView desktop data={{ member: { id: `${id}-${lang}`, organizationId: VALLEY }, conversations, broadcasts: [], product: { spaces: [] }, peerContact }}
      onStartConversation={vi.fn()} onStartStewardConversation={vi.fn()} onSendMessage={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()} {...handlers} {...props} /></LanguageProvider>
  );

  it("ends a press still waiting when the member opens something else", () => {
    const page = waiting("moved-on", [thread("old", { body: "Harbor words" }), thread("rosa", { stewardUserId: "rosa", body: "Rosa words" })]);
    const view = render(page({ memberUnionsPending: true }));
    press();
    fireEvent.click(screen.getAllByRole("button").find((node) => node.dataset.inboxRow === "direct-rosa"));
    expect(document.querySelector(".inbox-thread")).toHaveTextContent("Rosa words");
    view.rerender(page({ memberUnions: harborThenValley }));
    expect(document.querySelector(".inbox-thread")).toHaveTextContent("Rosa words");
    expect(screen.queryByLabelText(say("inbox.firstMessageLabel"))).toBeNull();
  });

  it.each(["inbox.contacts", "catchUp.button", "crossChapter.button"])("ends a waiting press when %s opens", async (action) => {
    const page = waiting(action, [thread("old")], {
      onCatchUpRead: vi.fn(),
      crossChapterApi: { load: async () => ({ available: true, peers: [] }) },
    }, { available: false });
    const view = render(page({ memberUnionsPending: true }));
    const button = await screen.findByText(say(action));
    press();
    fireEvent.click(button);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    view.rerender(page({ memberUnions: harborThenValley }));
    expect(screen.queryByLabelText(say("inbox.firstMessageLabel"))).toBeNull();
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByLabelText(say("inbox.firstMessageLabel"))).toBeNull();
  });

  it("says that no Steward is named in the open union when a waiting press ends there", () => {
    const page = waiting("none-named", [thread("old", { body: "Harbor words" })], { stewardPresence: "none" });
    const view = render(page({ memberUnionsPending: true }));
    press();
    view.rerender(page({ memberUnions: harborThenValley }));
    const heading = screen.getByRole("heading", { name: say("inbox.messageSteward") });
    expect(heading).toHaveFocus();
    expect(heading.closest("section")).toHaveTextContent(say("learn.noSteward"));
    expect(screen.queryByLabelText(say("inbox.firstMessageLabel"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: say("inbox.startWithStewardCancel") }));
    expect(screen.queryByRole("heading", { name: say("inbox.messageSteward") })).toBeNull();
  });

  it("leaves the focus where the member put it when the memberships arrive", () => {
    const focus = { view: "messages", startStewardUserId: "rosa", stewardName: "Rosa Lind" };
    const page = waiting("focus", [thread("old", { body: "Harbor words" })], { focus });
    const view = render(page({ memberUnionsPending: true }));
    expect(screen.getByLabelText(say("inbox.firstMessageLabel"))).toHaveFocus();
    const elsewhere = screen.getByRole("button", { name: say("inbox.startWithStewardCancel") });
    elsewhere.focus();
    view.rerender(page({ memberUnions: harborThenValley }));
    expect(elsewhere).toHaveFocus();
  });

  it("opens the first message from Later too", () => {
    show([thread("old")], { messagingApi: { listLater: vi.fn(() => new Promise(() => {})), laterCounts: vi.fn(() => new Promise(() => {})) } });
    fireEvent.click(screen.getByRole("button", { name: say("inbox.filter.saved") }));
    press();
    expect(screen.getByLabelText(say("inbox.firstMessageLabel"))).toBeInTheDocument();
  });

  it("waits for the memberships before Contact on a Steward opens an older conversation", () => {
    const conversations = [thread("rosa-old", { stewardUserId: "rosa", body: "Harbor words" })];
    const page = (props) => <LanguageProvider lang={lang}><MessagesView desktop focus={focus} data={{ member: { id: `wait-${lang}`, organizationId: VALLEY }, conversations, broadcasts: [], product: { spaces: [] } }}
      onStartStewardConversation={vi.fn()} onSendMessage={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()} {...props} /></LanguageProvider>;
    const focus = { view: "messages", startStewardUserId: "rosa", stewardName: "Rosa Lind" };
    const view = render(page({ memberUnionsPending: true }));
    expect(document.querySelector(".inbox-thread")).toBeNull();
    expect(screen.queryByLabelText(say("inbox.firstMessageLabel"))).toBeNull();
    view.rerender(page({ memberUnions: harborThenValley }));
    expect(document.querySelector(".inbox-thread")).toBeNull();
    expect(screen.getByRole("heading", { name: say("inbox.startWithSteward", { name: "Rosa Lind" }) })).toBeInTheDocument();
  });

  it("says before sending that no Steward of the open union can read it", () => {
    show([thread("valley", { organizationId: VALLEY })], { stewardMessageAvailable: false });
    press();
    expect(screen.getByLabelText(say("inbox.composerPlaceholder"))).toHaveAccessibleDescription(expect.stringContaining(say("inbox.unionNoReader", { union: valleyName })));
  });

  it("does not name the open chapter when another union's conversation is refused, and keeps the text", async () => {
    show([thread("old")], {
      onSendMessage: vi.fn().mockRejectedValue(Object.assign(new Error("no steward assigned"), { code: "22023", details: "no_steward_assigned" })),
    });
    fireEvent.click(screen.getAllByRole("button").find((node) => node.dataset.inboxRow === "direct-old"));
    const box = screen.getByLabelText(say("inbox.composerPlaceholder"));
    // The privacy sentence never calls another union's Stewards "your chapter's".
    expect(box).toHaveAccessibleDescription(expect.stringContaining(say("inbox.unionReaders")));
    expect(document.body).not.toHaveTextContent(say("visibility.stewardConversation"));
    fireEvent.change(box, { target: { value: "Still here" } });
    fireEvent.submit(box.closest("form"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(say("inbox.unionRefusedUnnamed"));
    expect(alert).not.toHaveTextContent(say("rpcError.no_steward_assigned"));
    expect(box).toHaveValue("Still here");
  });
});

describe("reading the memberships", () => {
  const conversations = [thread("old")];
  const base = { userId: "member-1", organizationId: VALLEY, conversations };
  const answering = (answer) => { const query = { select: () => query, eq: () => query, limit: () => answer }; return { from: vi.fn(() => query) }; };

  it("holds a press for at most three seconds", async () => {
    vi.useFakeTimers();
    try {
      const client = answering(new Promise(() => {}));
      const { result } = renderHook(() => useMemberUnions({ ...base, client }));
      expect(result.current).toMatchObject({ unions: null, pending: true });
      const sentAtOnce = result.current.settled();
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
      expect(result.current).toMatchObject({ unions: null, pending: false });
      await expect(sentAtOnce).resolves.toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("asks again with the next list after a read that failed, and holds nothing meanwhile", async () => {
    const answers = [{ data: null, error: { code: "500" } }, { data: [row(HARBOR, "2026-01-01T00:00:00Z")], error: null }];
    const query = { select: () => query, eq: () => query, limit: async () => answers.shift() };
    const client = { from: vi.fn(() => query) };
    const { result, rerender } = renderHook((props) => useMemberUnions({ ...base, client, ...props }), { initialProps: { conversations } });
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current.unions).toBeNull();
    rerender({ conversations });
    expect(client.from).toHaveBeenCalledTimes(1);
    rerender({ conversations: [...conversations] });
    expect(result.current.pending).toBe(false);
    await waitFor(() => expect(result.current.unions).toEqual(onlyHarbor));
    rerender({ conversations: [...conversations] });
    expect(client.from).toHaveBeenCalledTimes(2);
  });

  it("holds nothing when every conversation says its union, and reads nothing without one", async () => {
    const client = answering(Promise.resolve({ data: [], error: null }));
    const { result } = renderHook(() => useMemberUnions({ ...base, client, conversations: [thread("valley", { organizationId: VALLEY })] }));
    expect(result.current.pending).toBe(false);
    await waitFor(() => expect(result.current.unions).toEqual([]));
    client.from.mockClear();
    renderHook(() => useMemberUnions({ ...base, client, conversations: [] }));
    expect(client.from).not.toHaveBeenCalled();
  });
});

const HARBOR_NAME = "Harbor Local 12";
const told = (rows) => Object.fromEntries(rows.map(([id, union, stewardCanRead]) => [id, { union, stewardCanRead }]));

describe("the server's answer about each conversation's union", () => {
  const known = { unions: harborThenValley, openUnionId: VALLEY, openName: "Valley", openCanRead: true };
  it.each([
    ["the other union, readable", thread("old"), { told: told([["old", HARBOR_NAME, true]]) }, { standing: "other", name: HARBOR_NAME, before: null }],
    ["the other union without a reader", thread("old"), { told: told([["old", HARBOR_NAME, false]]) }, { standing: "other", name: HARBOR_NAME, before: "refused" }],
    ["one named Steward nobody can stand in for", thread("rosa", { stewardUserId: "rosa" }), { told: told([["rosa", HARBOR_NAME, false]]) }, { standing: "other", name: HARBOR_NAME, before: "waits" }],
    ["a union the server cannot tell", thread("old", { organizationId: HARBOR }), { told: told([["old", null, false]]) }, { standing: "other", name: null, before: "refused" }],
    ["an older database or a failed read", thread("old"), { told: null }, { standing: "other", name: null, before: null }],
    ["the open union, by its own live answer", thread("valley", { organizationId: VALLEY }), { told: told([["valley", "Valley", false]]) }, { standing: "open", name: "Valley", before: null }],
    ["a union the member left, not told", thread("old"), { unions: movedToValley, told: null }, { standing: "left", name: null, before: "left" }],
    ["a union the member left, told", thread("old"), { unions: movedToValley, told: told([["old", HARBOR_NAME, false]]) }, { standing: "left", name: HARBOR_NAME, before: "refused" }],
    ["a member of one union", thread("old"), { unions: onlyHarbor, openUnionId: HARBOR, openCanRead: false, told: told([["old", HARBOR_NAME, false]]) }, null],
  ])("%s", (_case, row, more, words) => { expect(conversationUnionWords(row, { ...known, ...more })).toEqual(words); });

  it("reads it once, and tells a failure from a database without the function", async () => {
    const answering = (answer) => ({ rpc: vi.fn(async () => answer) });
    const client = answering({ data: [{ conversationId: "old", union: ` ${HARBOR_NAME} `, stewardCanRead: false }, { conversationId: "x", union: null }], error: null });
    await expect(loadConversationUnions(client)).resolves.toEqual({ old: { union: HARBOR_NAME, stewardCanRead: false } });
    expect(client.rpc).toHaveBeenCalledWith("get_my_steward_conversation_unions");
    await expect(loadConversationUnions(answering({ data: null, error: { code: "PGRST202" } }))).resolves.toEqual({});
    await expect(loadConversationUnions(answering({ data: null, error: { code: "57014" } }))).resolves.toBeNull();
    await expect(loadConversationUnions({ rpc: vi.fn().mockRejectedValue(new Error("offline")) })).resolves.toBeNull();
  });
});

describe("asking for the names of the unions", () => {
  const both = [row(HARBOR, "2026-01-01T00:00:00Z"), row(VALLEY, "2026-06-01T00:00:00Z")];
  const one = [{ conversationId: "old", union: HARBOR_NAME, stewardCanRead: true }];
  function client(memberships, ...answers) {
    const query = { select: () => query, eq: () => query, limit: async () => ({ data: memberships, error: null }) };
    return { from: () => query, rpc: vi.fn(async () => (answers.length > 1 ? answers.shift() : answers[0])) };
  }
  const base = { userId: "member-1", organizationId: VALLEY, forMessages: true };
  const rows = [thread("old")];

  it("asks for a member of several unions only, and only for Messages", async () => {
    for (const [memberships, forMessages, times] of [[both, true, 1], [[both[0]], true, 0], [both, false, 0]]) {
      const from = client(memberships, { data: one, error: null });
      const { result, unmount } = renderHook(() => useMemberUnions({ ...base, forMessages, client: from, conversations: rows }));
      await waitFor(() => expect(result.current.unions).not.toBeNull());
      await act(async () => {});
      expect(from.rpc).toHaveBeenCalledTimes(times);
      expect(result.current.conversationUnions).toEqual(times ? told([["old", HARBOR_NAME, true]]) : null);
      unmount();
    }
  });

  it("asks once more with the next list after a failure, and never again where the function is missing", async () => {
    for (const [first, calls] of [[{ data: null, error: { code: "57014" } }, 2], [{ data: null, error: { code: "PGRST202" } }, 1]]) {
      const from = client(both, first, { data: one, error: null });
      const { result, rerender, unmount } = renderHook((props) => useMemberUnions({ ...base, client: from, ...props }), { initialProps: { conversations: rows } });
      await waitFor(() => expect(from.rpc).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(from.rpc).toHaveBeenCalledTimes(1);
      rerender({ conversations: [...rows] });
      await act(async () => {}); await act(async () => {});
      expect(from.rpc).toHaveBeenCalledTimes(calls);
      expect(result.current.conversationUnions).toEqual(calls === 2 ? told([["old", HARBOR_NAME, true]]) : {});
      unmount();
    }
  });

  it("asks with each next list while nobody can read a conversation, and stops when somebody can", async () => {
    const answer = (canRead) => ({ data: [{ ...one[0], stewardCanRead: canRead }], error: null });
    const from = client(both, answer(false), answer(false), answer(true));
    const { result, rerender } = renderHook((props) => useMemberUnions({ ...base, client: from, ...props }), { initialProps: { conversations: rows } });
    for (const [calls, canRead] of [[1, false], [2, false], [3, true], [3, true]]) {
      await waitFor(() => expect(result.current.conversationUnions).toEqual(told([["old", HARBOR_NAME, canRead]])));
      await act(async () => {});
      expect(from.rpc).toHaveBeenCalledTimes(calls);
      rerender({ conversations: [...rows] });
      expect(result.current.conversationUnions).toEqual(told([["old", HARBOR_NAME, canRead]]));
      await act(async () => {}); await act(async () => {});
    }
  });

  it("drops the answer when another union is opened, and never shows the late one", async () => {
    const late = [];
    const from = client(both);
    from.rpc = vi.fn(() => new Promise((resolve) => { late.push(resolve); }));
    const { result, rerender } = renderHook((props) => useMemberUnions({ ...base, client: from, conversations: rows, ...props }), { initialProps: { organizationId: VALLEY } });
    await waitFor(() => expect(late).toHaveLength(1));
    rerender({ organizationId: HARBOR });
    expect(result.current.conversationUnions).toBeNull();
    await waitFor(() => expect(late).toHaveLength(2));
    await act(async () => late[0]({ data: [{ ...one[0], union: "Late" }], error: null }));
    expect(result.current.conversationUnions).toBeNull();
    await act(async () => late[1]({ data: one, error: null }));
    expect(result.current.conversationUnions).toEqual(told([["old", HARBOR_NAME, true]]));
  });
});

describe.each(["en", "es"])("the name of the other union in Messages (%s)", (lang) => {
  const say = (key, params) => t(lang, key, params);
  const page = (props) => <LanguageProvider lang={lang}><OrganizationNameProvider value="Valley Transit Local 7"><MessagesView desktop
    data={{ member: { id: `named-${lang}`, organizationId: VALLEY }, conversations: [thread("old"), thread("rosa", { stewardUserId: "rosa" })], broadcasts: [], product: { spaces: [] } }}
    memberUnions={harborThenValley} onSendMessage={vi.fn()} onStartConversation={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()} {...props} /></OrganizationNameProvider></LanguageProvider>;
  const inList = (id) => screen.getAllByRole("button").find((node) => node.dataset.inboxRow === `direct-${id}`);
  const box = () => screen.getByLabelText(say("inbox.composerPlaceholder"));

  it("names it, warns before the send and keeps the typed words when the answer arrives and when it is lost again", () => {
    const view = render(page());
    fireEvent.click(inList("old"));
    fireEvent.change(box(), { target: { value: "Still here" } });
    expect(document.querySelector(".inbox-detail__head-sub")).toHaveTextContent(say("inbox.unionOther"));
    view.rerender(page({ conversationUnions: told([["old", HARBOR_NAME, false], ["rosa", HARBOR_NAME, false]]) }));
    expect(inList("old")).toHaveTextContent(say("inbox.unionOpen", { union: HARBOR_NAME }));
    expect(document.querySelector(".inbox-detail__head-sub")).toHaveTextContent(say("inbox.unionOpen", { union: HARBOR_NAME }));
    expect(box()).toHaveAccessibleDescription(expect.stringContaining(say("inbox.unionNoReader", { union: HARBOR_NAME })));
    expect(box()).toHaveValue("Still here");
    view.rerender(page());
    expect(box()).toHaveValue("Still here");
    expect(document.body).not.toHaveTextContent(HARBOR_NAME);
  });

  it("says that a message to one named Steward would wait", () => {
    render(page({ conversationUnions: told([["rosa", HARBOR_NAME, false]]) }));
    fireEvent.click(inList("rosa"));
    expect(box()).toHaveAccessibleDescription(expect.stringContaining(say("inbox.unionWaits", { union: HARBOR_NAME })));
  });

  it("names a union the member left", () => {
    render(page({ memberUnions: movedToValley, conversationUnions: told([["old", HARBOR_NAME, false]]) }));
    expect(inList("old")).toHaveTextContent(say("inbox.unionLeftNamed", { union: HARBOR_NAME }));
  });
});

describe("Messages for a member of one union", () => {
  it("shows no union anywhere and opens the same conversation as before", () => {
    render(
      <LanguageProvider>
        <OrganizationNameProvider value="Harbor Local 12">
          <MessagesView desktop data={{ member: { id: "member-one", organizationId: HARBOR }, conversations: [thread("old", { body: "Harbor words" })], broadcasts: [], product: { spaces: [] } }}
            memberUnions={onlyHarbor} stewardMessageAvailable={false} onSendMessage={vi.fn()} onStartConversation={vi.fn()}
            onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()} />
        </OrganizationNameProvider>
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: t("en", "inbox.messageSteward") }));
    expect(document.querySelector(".inbox-thread")).toHaveTextContent("Harbor words");
    expect(document.body).not.toHaveTextContent("Harbor Local 12");
    expect(document.body).not.toHaveTextContent("the Stewards of");
  });
});
