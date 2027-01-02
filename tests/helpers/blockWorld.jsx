import { act, fireEvent, render, within } from "@testing-library/react";
import { createMemberSessionLoader } from "../../src/lib/memberSessionLoader.js";
import { confirmPeerContactReadWrites } from "../../src/features/messaging/confirmedPeerReadState.js";
import { MessagesView } from "../../src/views/MessagesView.jsx";
import { LanguageProvider } from "../../src/lib/LanguageContext.jsx";
import { t as translate } from "../../src/lib/i18n.js";

// #16797: one account, one other person, a server and pages of that account. Nothing
// answers by itself: every Block, Unblock and read waits until the test stores it, lets
// it see the server, or answers it. A page has the real loader and the real wrapper of
// the writes; `view: true` adds the real Messages. Only the server joins two pages, as
// for two tabs or two devices. Fictional people only.
export const ME = "00000000-0000-4000-8000-000000000001";
export const PERSON = "00000000-0000-4000-8000-000000000002";
export const WORDS = "Words of the blocked person";
export const NOTICE = "Notice this person wrote in office";
const CHATS = "rpc:list_reward_peer_contact";
const PEOPLE = "rpc:get_my_channel_blocks";
const LISTS = { chat: CHATS, words: PEOPLE };

const post = (id, author, minute, extra) => ({ id, thread_id: "thread-1", chapter_id: "chapter", author_id: author, author_name: "Pat Tamarack", author_initials: "PT",
  author_role: null, written_in_office: false, body: `Post ${id}`, body_es: null, parent_post_id: null, deleted_at: null, mentioned_user_ids: [], created_at: `2026-12-24T14:${minute}:00.000Z`, ...extra });
const TABLES = {
  member_profiles: [{ id: ME, first_name: "Ada", full_name: "Ada Member", chapter_id: "chapter" }],
  member_roles: [{ user_id: ME, role: "member" }],
  chapter_spaces: [{ id: "space-1", name: "Safety", visibility: "chapter", archived_at: null }],
  chapter_threads: [{ id: "thread-1", space_id: "space-1", chapter_id: "chapter", title: "Loading dock", kind: "topic", status: "open", created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-24T14:12:00Z" }],
  chapter_thread_posts: [post("p1", PERSON, 10, { body: WORDS }), post("p2", PERSON, 11, { body: NOTICE, written_in_office: true })],
};
const chatRow = (id, peerName, state) => ({ id, peerName, peerInitials: "PT", state, messages: [], updatedAt: "2026-12-24T14:00:00Z", unreadCount: 0 });
export const chats = (blocked) => ({ available: true, canRequest: false, code: "", incoming: [], outgoing: [],
  conversations: [chatRow("peer-1", "Pat Tamarack", blocked ? "blocked_by_viewer" : "open"), chatRow("peer-2", "Rio Tamarack", "open")] });
const people = (blocked) => ({ people: blocked ? [PERSON] : [], official: [], chapterId: "chapter" });
const REFUSED = () => Object.assign(new Error("message unavailable"), { code: "22023", status: 400 });
const LOST = () => new TypeError("Failed to fetch");
const FAILED = { data: null, error: { code: "57014", message: "canceling statement" }, status: 500 };

export const newServer = (blocked) => ({ blocked });

export async function openPage(server, { view = false, lang = "en" } = {}) {
  const requests = { chat: [], words: [], own: [] };
  const writes = [];
  let auto = true;
  // A read sees the server at a moment of its own, and answers later or not at all.
  const ask = (list) => new Promise((resolve) => {
    const read = { saw: auto ? server.blocked : null, resolve };
    if (auto) resolve({ data: (list === "words" ? people : chats)(server.blocked), error: null });
    else requests[list].push(read);
  });
  const client = {
    from(table) {
      const steps = [];
      const query = new Proxy({}, { get(_target, key) {
        if (key !== "then") return (...args) => { steps.push([key, args]); return query; };
        return (resolve, reject) => {
          let rows = [...(TABLES[table] ?? [])];
          for (const [name, args] of steps) {
            if (name === "eq" && !args[0].includes(".")) rows = rows.filter((row) => row[args[0]] === args[1]);
            if (name === "in") rows = rows.filter((row) => args[1].includes(row[args[0]]));
            if (name === "is" && !args[0].includes(".")) rows = rows.filter((row) => row[args[0]] == null);
          }
          const one = steps.some(([name]) => name === "single" || name === "maybeSingle");
          return Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null, count: rows.length }).then(resolve, reject);
        };
      } });
      return query;
    },
    rpc: async (name) => (name === "list_reward_peer_contact" ? ask("chat") : name === "get_my_channel_blocks" ? ask("words") : { data: null, error: null }),
  };
  // Eight at a time, the most it takes: a full queue would hold the newest read back.
  const loader = createMemberSessionLoader(client, { id: ME }, { concurrency: 8 });
  const shown = { data: null };
  let screen = null;
  let epoch = 0;
  const draw = () => screen?.view.rerender(page());
  const setData = (apply) => { shown.data = typeof apply === "function" ? apply(shown.data) : apply; draw(); };
  // As App refreshes: the named lists are asked again, and only the newest projection is taken over.
  const refresh = async (names = [PEOPLE, CHATS]) => {
    loader.invalidateResources(names);
    const mine = ++epoch;
    const data = await loader.loadRoute("messages");
    if (mine === epoch) setData(() => data);
    const [failure] = loader.failuresForResources(names);
    if (failure) throw failure.failure;
  };
  const quietly = (work) => work.catch(() => {});
  const api = confirmPeerContactReadWrites({
    list: async () => { const { data, error } = await ask("own"); if (error) throw LOST(); return data; },
    setBlock: (_id, block) => new Promise((resolve, reject) => { writes.push({ block, resolve, reject }); }),
    send: async () => ({}),
  }, { userId: ME, getLoader: () => loader, isCurrent: () => true, getData: () => shown.data, setData, reread: () => refresh() });
  const page = () => <LanguageProvider lang={lang}><MessagesView desktop data={shown.data} peerContactApi={api} onBlockChange={() => { void quietly(refresh()); }}
    onPeerContactChange={(value) => { setData((data) => ({ ...data, peerContact: value })); return value; }} onReadConversation={() => {}} onReadBroadcast={() => {}} /></LanguageProvider>;
  shown.data = await loader.loadRoute("messages");
  // App draws again whenever the loader has heard something.
  loader.subscribe(() => { if (auto) return; api.hideKnownBlocks?.(); draw(); });
  auto = false;

  const settle = async () => { for (let turn = 0; turn < 4; turn += 1) await new Promise((done) => { setTimeout(done, 0); }); };
  const after = (work) => (view ? act(async () => { work(); await settle(); }) : (async () => { work(); await settle(); })());
  const say = (key, values) => translate(lang, key, values);
  const name = { name: "Pat Tamarack" };
  const find = () => within(screen.view.container);
  const open = async (who) => { await after(() => fireEvent.click(find().getAllByRole("button", { name: who })[0])); };
  const reopen = async () => {
    if (screen) screen.view.unmount();
    screen = { view: render(page()) };
    await open(/Pat Tamarack/);
  };
  if (view) await reopen();
  const waiting = (list) => requests[list].at(-1);
  const drop = (list, read) => { requests[list] = requests[list].filter((one) => one !== read); };

  const steps = {
    // A second press is made in a reader opened again: the first may still hold the button.
    async press(block) {
      if (!view) { void quietly(api.setBlock("peer-1", block)); await settle(); return; }
      if (writes.length) { await open(/Rio Tamarack/); await open(/Pat Tamarack/); }
      const button = (key) => find().getByRole("button", { name: say(key, name) });
      if (block) { await after(() => fireEvent.click(button("inbox.peerBlock"))); await after(() => fireEvent.click(button("inbox.peerBlockYes"))); }
      else await after(() => fireEvent.click(button("inbox.peerUnblock")));
    },
    async stored(n) { server.blocked = writes[n - 1].block; },
    async confirm(n) {
      const write = writes[n - 1];
      write.done = true;
      await after(() => write.resolve(write.block ? { id: "peer-1", state: "blocked_by_viewer", blockedId: PERSON, chapterId: "chapter" } : { id: "peer-1", state: "open", unblockedId: PERSON }));
    },
    async refuse(n) { writes[n - 1].done = true; await after(() => writes[n - 1].reject(REFUSED())); },
    async lose(n) { writes[n - 1].done = true; await after(() => writes[n - 1].reject(LOST())); },
    async empty(n) { writes[n - 1].done = true; await after(() => writes[n - 1].resolve(null)); },
    async elsewhere(block) { server.blocked = block; },
    async back() { await after(() => { void quietly(refresh()); }); },
    async leave() { await reopen(); },
    async see(list) { const read = waiting(list); if (!read) return false; if (read.saw === null) read.saw = server.blocked; return true; },
    async good(list) {
      const read = waiting(list);
      if (!read) return false;
      if (read.saw === null) read.saw = server.blocked;
      drop(list, read);
      await after(() => read.resolve({ data: (list === "words" ? people : chats)(read.saw), error: null }));
      return true;
    },
    async fail(list) { const read = waiting(list); if (!read) return false; drop(list, read); await after(() => read.resolve(FAILED)); return true; },
    // A read that a newer one has replaced: it answers after all, or gives up.
    async replaced(list, how) {
      if (requests[list].length < 2) return false;
      const [read] = requests[list];
      drop(list, read);
      await after(() => read.resolve(how === "good" ? { data: (list === "words" ? people : chats)(read.saw ?? server.blocked), error: null } : FAILED));
      return true;
    },
    // The answer as the test writes it.
    async give(list, data) { const read = waiting(list); if (!read) return false; drop(list, read); await after(() => read.resolve({ data, error: null })); return true; },
    // The server answered without content.
    async nothing(list) { const read = waiting(list); if (!read) return false; drop(list, read); await after(() => read.resolve({ data: null, error: null })); return true; },
  };
  const state = () => {
    const thread = shown.data.product.spaces[0].threads[0];
    const visible = JSON.stringify(thread.posts.map(({ withheld, ...row }) => row));
    const chat = view ? Boolean(find().queryByLabelText(say("inbox.peerComposer")))
      : (api.keepBlocks?.(shown.data.peerContact) ?? shown.data.peerContact).conversations.find((row) => row.id === "peer-1")?.state === "open";
    return { chat: chat ? "shown" : "hidden", words: visible.includes(WORDS) ? "shown" : "hidden", notice: visible.includes(NOTICE) };
  };
  return { ...steps, state, say, find, api, loader, writes, requests, shown, lists: LISTS, act: after,
    close() { screen?.view.unmount(); loader.dispose(); } };
}
