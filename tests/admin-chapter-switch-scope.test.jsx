import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { applyDeviceParityState } from "../src/lib/deviceParity.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  const harness = createMemberBackendHarness();
  const originalRpc = harness.client.rpc;
  harness.client.rpc = async (name, args) => {
    if (name !== "switch_my_chapter") return originalRpc(name, args);
    harness.state.chapter = args.p_chapter_id;
    harness.state.rows["rpc:list_weekly_questions"] = [{ id: "question-b", body: "Chapter B question" }];
    harness.state.rows["rpc:get_my_chapter_memberships"].forEach(row => { row.selected = row.chapterId === args.p_chapter_id; });
    return { data: { chapterId: args.p_chapter_id }, error: null };
  };
  return harness;
});
vi.mock("../src/lib/supabase.js", async original => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client), appSupabase: backend.client,
}));
vi.mock("../src/lib/memberSessionLoader.js", async original => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(client, user, options) {
    let loader;
    const scoped = backend.scopedClient(user, () => loader);
    const from = scoped.from;
    scoped.from = table => {
      if (table !== "member_profiles") return from(table);
      const profile = { id: user.id, first_name: "Model", full_name: "Model Member", language: "en", chapter_id: backend.state.chapter };
      let query;
      query = new Proxy({}, { get(_target, key) {
        if (key === "then") return (resolve, reject) => Promise.resolve({ data: profile, error: null }).then(resolve, reject);
        return () => query;
      } });
      return query;
    };
    loader = implementation.createMemberSessionLoader(scoped, user, { ...options, concurrency: 8 });
    backend.state.loader = loader;
    return loader;
  } };
});
// Keep the shell, API wrapper and loader real; isolate presentation so this
// regression exercises cross-route scope changes without unrelated desk RPCs.
vi.mock("../src/views/AdminView.jsx", () => ({ AdminView: ({ api, data }) => <>
  <h1>Admin campaign {data.member.chapterId}</h1>
  <button onClick={async () => { await api.switchMyChapter("b"); backend.state.switchResolved = true; }}>Switch to chapter B</button>
</> }));
vi.mock("../src/views/AdvisorView.jsx", () => ({ AdvisorView: ({ api, data }) => { backend.state.follow = api.refreshMemberships; backend.state.rereadUnit = api.rereadUnit; return <>
  <h1>Advisor campaign {data.member.chapterId}</h1>
  <button onClick={() => api.refreshMemberships("week")}>The figures counted another campaign</button>
</>; } }));
vi.mock("../src/views/VoiceView.jsx", () => ({ VoiceView: ({ data, weeklyQuestions }) => <>
  <h1>Voice campaign {data.member.chapterId}</h1>
  {weeklyQuestions.map(row => <p key={row.id}>{row.body}</p>)}
</> }));

async function go(view) {
  if (view === "voice") await act(async () => {
    window.history.pushState({}, "", "/m");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await act(async () => {
    applyDeviceParityState("app.selectedStaffHat", ["admin", "advisor"].includes(view) ? view : "member");
  });
  await act(async () => {
    window.history.pushState({}, "", `/m/${view}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}
beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
  localStorage.clear(); sessionStorage.clear(); window.scrollTo = vi.fn();
  window.history.replaceState({}, "", "/m/voice");
  Object.assign(backend.state, {
    session: { user: backend.user("model-a"), access_token: "model-token" },
    chapter: "a", switchResolved: false, loader: null, pending: [], operations: [],
    hold: false, holdResource: null, fail: null, subscribers: [], namedSubscribers: {}, feeds: [], liveSequences: new Map(),
    rows: {
      "table:member_roles": [{ role: "admin" }],
      "table:chapters": [{ id: "a", name: "Chapter A" }, { id: "b", name: "Chapter B" }],
      "rpc:get_my_chapter_memberships": [
        { chapterId: "a", organizationId: "org", name: "Chapter A", selected: true, roles: ["admin"], organizationRoles: ["admin"] },
        { chapterId: "b", organizationId: "org", name: "Chapter B", selected: false, roles: ["admin"], organizationRoles: ["admin"] },
      ],
      "rpc:list_weekly_questions": [{ id: "question-a", body: "Chapter A question" }],
    },
  });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each([false, true])("switching from Admin retires Voice's old chapter cache; failed B questions=%s", async failQuestions => {
  render(<App />);
  expect(await screen.findByText("Chapter A question")).toBeVisible();
  const oldLoader = backend.state.loader;
  await go("admin");
  await screen.findByRole("heading", { name: "Admin campaign a" });
  backend.state.fail = failQuestions ? "rpc:list_weekly_questions" : null;
  fireEvent.click(screen.getByRole("button", { name: "Switch to chapter B" }));
  await screen.findByRole("heading", { name: "Admin campaign b" });
  await waitFor(() => expect(backend.state.switchResolved).toBe(true));
  await go("voice");
  await screen.findByRole("heading", { name: "Voice campaign b" });
  if (!failQuestions) expect(await screen.findByText("Chapter B question")).toBeVisible();
  else await waitFor(() => expect(backend.state.loader.failuresForResources(["rpc:list_weekly_questions"])).toHaveLength(1));
  expect(screen.queryByText("Chapter A question")).toBeNull();
  expect(oldLoader.inspect().size).toBe(0);
  expect(backend.state.operations.filter(op => op.resource === "rpc:list_weekly_questions")).toHaveLength(2);
});

// #16797: the people somebody blocked are the same in every chapter. Until the new
// chapter's list is read they stay put away there, and the page says it could not read it.
it.each([true, false])("keeps a blocked person's channel posts away in the chapter opened next; its list failed=%s", async (failed) => {
  const person = "00000000-0000-4000-8000-000000000002";
  const thread = "00000000-0000-4000-8000-000000000006";
  Object.assign(backend.state.rows, {
    "table:chapter_spaces": [{ id: "space-1", chapter_id: "b", name: "Safety", visibility: "chapter", archived_at: null }],
    "table:chapter_threads": [{ id: thread, space_id: "space-1", chapter_id: "b", title: "Loading dock", kind: "topic", status: "open", created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-24T14:12:00Z" }],
    "table:chapter_thread_posts": [
      { id: "post-1", thread_id: thread, chapter_id: "b", author_id: person, author_name: "Pat Tamarack", written_in_office: false, body: "Words of the blocked person", mentioned_user_ids: [], created_at: "2026-12-24T14:12:00Z" },
      { id: "post-2", thread_id: thread, chapter_id: "b", author_id: person, author_name: "Pat Tamarack", written_in_office: true, body: "Notice written in office", mentioned_user_ids: [], created_at: "2026-12-24T14:13:00Z" }],
    "rpc:get_my_channel_blocks": { people: [person], official: [], chapterId: "a" },
  });
  render(<App />);
  expect(await screen.findByText("Chapter A question")).toBeVisible();
  await go("organize/organize");
  await waitFor(() => expect(backend.state.loader.inspect().get("rpc:get_my_channel_blocks")?.status).toBe("loaded"));
  await go("admin");
  await screen.findByRole("heading", { name: "Admin campaign a" });
  // The new chapter's list fails, or says that nobody is blocked any more.
  if (failed) backend.state.fail = "rpc:get_my_channel_blocks";
  else backend.state.rows["rpc:get_my_channel_blocks"] = { people: [], official: [], chapterId: "b" };
  fireEvent.click(screen.getByRole("button", { name: "Switch to chapter B" }));
  await screen.findByRole("heading", { name: "Admin campaign b" });
  await waitFor(() => expect(backend.state.switchResolved).toBe(true));
  await go("organize/organize");
  fireEvent.click(await screen.findByRole("button", { name: /Loading dock/ }));
  const dialog = await screen.findByRole("dialog", { name: "Loading dock" });
  await waitFor(() => expect(dialog).toHaveTextContent("Notice written in office"));
  if (!failed) { await waitFor(() => expect(dialog).toHaveTextContent("Words of the blocked person")); return; }
  expect(dialog).not.toHaveTextContent("Words of the blocked person");
  expect(dialog).toHaveTextContent("You blocked this person.");
  expect(dialog).toHaveTextContent("We could not read your list of blocked people");
});

// #16328: the figures can name the new chapter while this window's own
// switch still reads. A second read then would throw the switch's own away.
it("leaves a campaign switch in this window to finish by itself", async () => {
  backend.state.rows["table:member_roles"] = [{ role: "admin" }, { role: "advisor" }];
  backend.state.rows["rpc:get_my_chapter_memberships"].forEach(row => { row.roles = ["admin", "advisor"]; row.organizationRoles = ["admin", "advisor"]; });
  render(<App />);
  expect(await screen.findByText("Chapter A question")).toBeVisible();
  await go("advisor");
  await screen.findByRole("heading", { name: "Advisor campaign a" });
  await go("admin");
  await screen.findByRole("heading", { name: "Admin campaign a" });
  backend.state.holdResource = "rpc:get_my_chapter_memberships";
  fireEvent.click(screen.getByRole("button", { name: "Switch to chapter B" }));
  await waitFor(() => expect(backend.state.pending.some(read => read.resource === "rpc:get_my_chapter_memberships")).toBe(true));
  const switching = backend.state.loader;
  await act(async () => { backend.state.follow(); });
  expect(backend.state.loader).toBe(switching);
  backend.state.holdResource = null;
  await act(async () => { backend.state.pending.splice(0).forEach(read => read.resolve({ data: backend.state.rows[read.resource], error: null })); });
  await screen.findByRole("heading", { name: "Admin campaign b" });
  await waitFor(() => expect(backend.state.switchResolved).toBe(true));
});

// #16328: the chapter was switched in another window. The Advisor's figures say
// so, and the app reads the memberships and everything that belongs to them again.
it("follows a campaign switched elsewhere once the Advisor's figures name it", async () => {
  backend.state.rows["table:member_roles"] = [{ role: "advisor" }];
  backend.state.rows["rpc:get_my_chapter_memberships"].forEach(row => { row.roles = ["advisor"]; row.organizationRoles = ["advisor"]; });
  render(<App />);
  expect(await screen.findByText("Chapter A question")).toBeVisible();
  await go("advisor");
  await screen.findByRole("heading", { name: "Advisor campaign a" });
  backend.state.chapter = "b";
  backend.state.rows["rpc:list_weekly_questions"] = [{ id: "question-b", body: "Chapter B question" }];
  backend.state.rows["rpc:get_my_chapter_memberships"].forEach(row => { row.selected = row.chapterId === "b"; });
  // A re-read that finds the same chapter leaves no period behind for a later desk.
  await act(async () => { backend.state.chapter = "a"; backend.state.follow("week"); });
  expect(await screen.findByRole("heading", { name: "Advisor campaign a" })).toBeVisible();
  await waitFor(() => expect(backend.state.rereadUnit.current).toBeNull());
  backend.state.chapter = "b";
  const oldLoader = backend.state.loader;
  fireEvent.click(screen.getByRole("button", { name: "The figures counted another campaign" }));
  expect(await screen.findByRole("heading", { name: "Advisor campaign b" })).toBeVisible();
  // The desk for the new chapter finds the period it was asked on.
  await waitFor(() => expect(backend.state.rereadUnit.current).toBe("week"));
  expect(backend.state.loader).not.toBe(oldLoader);
  expect(oldLoader.inspect().size).toBe(0);
  await go("voice");
  expect(await screen.findByText("Chapter B question")).toBeVisible();
  expect(screen.queryByText("Chapter A question")).toBeNull();
});
