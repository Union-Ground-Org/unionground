// #13574 (ledger 1779, F1): every SAMPLE visitor wears the same shared demo
// persona, so a Threads read mark must stay in that visit (standards 4.1: "A
// shared demo persona's marks stay in that visit"; 4.x archive: "choices stay
// on the page"). The real App runs on the SAMPLE origin as the shared Member
// persona; only the SAMPLE client is a stand-in, and it records every RPC.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { samplePersonaForHat } from "../src/lib/sampleBackend.js";
import { currentLegalVersions } from "../src/lib/legalInstruments.js";

function tokenWithEmail(email) {
  return `header.${Buffer.from(JSON.stringify({ email, session_id: "11111111-1111-4111-8111-111111111111" })).toString("base64url")}.signature`;
}

function withLocation(hostname, search, run, pathname) {
  const previous = window.location;
  const previousHref = previous.href;
  window.history.replaceState({}, "", `${pathname}${search}`);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...previous, hostname, get search() { return previous.search; }, get pathname() { return previous.pathname; }, get hash() { return previous.hash; } },
  });
  return Promise.resolve().then(run).finally(() => {
    Object.defineProperty(window, "location", { configurable: true, value: previous });
    window.history.replaceState({}, "", previousHref);
  });
}

const message = (id, body, at = "2026-12-10T12:00:00Z") => ({ id, body, author_name: "Tamarack member", created_at: at });
// The fixture's one channel thread, so Reply can open it in the hub.
const threadRow = { rootId: "post-demo-1", channelId: "space-demo-1", channelName: "Workplace issues", threadId: "thread-demo-1",
  root: message("post-demo-1", "Shared demo root"), people: ["Tamarack member"], newestReply: message("reply-1", "Newest shared reply", "2026-12-10T12:05:00Z"),
  replyCount: 1, unreadReplies: 1, lastActivityAt: "2026-12-10T12:05:00Z" };

// The SAMPLE database: one marker row for the shared persona, kept across visits.
async function bootSharedDemoMember(server) {
  const member = samplePersonaForHat("member");
  const session = { user: { id: "persona-member", email: member.email }, access_token: tokenWithEmail(member.email), refresh_token: "refresh" };
  const calls = [];
  const chain = { on: () => chain, subscribe: () => chain, unsubscribe: () => {} };
  const builder = () => {
    const query = new Proxy({}, { get(_target, key) {
      if (key === "then") return (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject);
      return () => query;
    } });
    return query;
  };
  const client = {
    from: builder,
    rpc: vi.fn(async (name) => {
      calls.push(`rpc:${name}`);
      if (name === "get_my_legal_acceptance_state") return { data: { versions: currentLegalVersions(), acceptedAt: null }, error: null };
      const unread = server.readThrough === null ? 1 : 0;
      if (name === "list_my_reply_threads") return { data: { items: [{ ...threadRow, unreadReplies: unread }], unreadCount: unread, hasMore: false, nextCursor: null }, error: null };
      if (name === "count_my_unread_reply_threads") return { data: unread, error: null };
      if (name === "mark_reply_thread_read") { server.readThrough = "reply-1"; return { data: null, error: null }; }
      if (name === "get_my_reply_thread_page") return { data: { parent: message("post-demo-1", "Shared demo root"), replies: [threadRow.newestReply], hasMore: false }, error: null };
      return { data: [], error: null };
    }),
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      setSession: async () => ({ data: { session }, error: null }),
      signOut: async () => ({ error: null }),
      mfa: {
        listFactors: async () => ({ data: { all: [], totp: [] }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }),
      },
    },
    channel: () => chain, removeChannel() {}, realtime: { setAuth() {} },
  };
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline test"); }));
  vi.doMock("../src/lib/supabase.js", () => ({
    supabase: null, hasSupabaseConfig: false,
    sampleSupabase: client, hasSampleSupabaseConfig: true,
    appSupabase: client, hasAppBackend: true, appBackendKind: "sample", appBackendIsSampleProject: true,
    appAuthStorageKey: "sample-auth-storage", appAuthStorageUnavailable: false,
    appAuthSessionIsClosed: () => false,
    authStorageAdapter: () => globalThis.localStorage,
    clearCapturedAppSessionLocally: vi.fn(async () => true),
    clearRefusedAppSessionLocally: vi.fn(async () => true),
    createCapturedAppSessionRpcClient: () => client,
    verifyCapturedAppSession: async () => ({ data: { user: session.user }, error: null }),
  }));
  const { fallbackData } = await import("./fixtures/retired-pre-bot/src/data/fallback.js");
  vi.doMock("../src/lib/memberApi.js", async (importOriginal) => ({
    ...(await importOriginal()),
    loadMemberApp: async (_scoped, user) => ({ ...fallbackData, member: { ...fallbackData.member, id: user.id, email: user.email, chapterRoles: [] }, roles: [] }),
  }));
  const { App } = await import("../src/App.jsx");
  return { App, calls };
}

describe("Threads in the shared demo keeps read marks in the visit (#13574, ledger 1779 F1)", () => {
  beforeEach(() => {
    vi.resetModules(); cleanup();
    localStorage.clear(); sessionStorage.clear();
    vi.stubGlobal("matchMedia", (query) => ({ matches: query.includes("min-width: 1024px"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    window.scrollTo = vi.fn();
    localStorage.setItem("sg:demo:desktop-hat-intro-seen:v1", "true");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("../src/lib/supabase.js"); vi.doUnmock("../src/lib/memberApi.js");
  });

  it("marks a thread read on the page without writing the shared persona's marker", async () => {
    const server = { readThrough: null };
    await withLocation("unionground.invalid", "?shell=classic&filter=threads", async () => {
      const first = await bootSharedDemoMember(server);
      const visit = render(<first.App />);
      const list = await screen.findByRole("region", { name: "Threads" }, { timeout: 15000 });
      await within(list).findByText("Newest shared reply", undefined, { timeout: 15000 });
      expect(within(list).getByText("Unread")).toBeInTheDocument();
      fireEvent.click(within(list).getByRole("button", { name: "Mark as read" }));
      await waitFor(() => expect(within(list).queryByText("Unread")).toBeNull(), { timeout: 10000 });
      expect(within(list).getByText("0 threads with unread replies")).toBeInTheDocument();
      expect(first.calls).not.toContain("rpc:mark_reply_thread_read");
      expect(server.readThrough).toBeNull();
      // The next visitor wears the same persona and still finds it unread.
      visit.unmount(); cleanup(); vi.resetModules();
      const next = await bootSharedDemoMember(server);
      render(<next.App />);
      const again = await screen.findByRole("region", { name: "Threads" }, { timeout: 15000 });
      await within(again).findByText("Newest shared reply", undefined, { timeout: 15000 });
      expect(within(again).getByText("Unread")).toBeInTheDocument();
    }, "/m/messages");
  }, 45000);

  it("reads a thread in the hub without writing the shared persona's marker", async () => {
    const server = { readThrough: null };
    await withLocation("unionground.invalid", "?shell=classic&filter=threads", async () => {
      const { App, calls } = await bootSharedDemoMember(server);
      render(<App />);
      const list = await screen.findByRole("region", { name: "Threads" }, { timeout: 15000 });
      await within(list).findByText("Newest shared reply", undefined, { timeout: 15000 });
      fireEvent.click(within(list).getByRole("button", { name: "Reply" }));
      await screen.findByRole("textbox", { name: "Write a reply" }, { timeout: 15000 });
      await waitFor(() => expect(calls).toContain("rpc:get_my_reply_thread_page"), { timeout: 10000 });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(calls).not.toContain("rpc:mark_reply_thread_read");
      expect(server.readThrough).toBeNull();
    }, "/m/messages");
  }, 45000);
});
