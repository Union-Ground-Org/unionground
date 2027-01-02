//
// (#16055): the real App on the demo host. A visitor there is a shared demo
// person in each staff role; the pages say "Practice only" and no write leaves
// the browser. A person's own account on the same site still sends. Only the
// SAMPLE client is a stand-in, and it records every RPC.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { samplePersonaForHat } from "../src/lib/sampleBackend.js";
import { currentLegalVersions } from "../src/lib/legalInstruments.js";

const PRACTICE = "Practice only. The demo did not keep this.";
const SLOW = { timeout: 15000 };
const token = (email) => `header.${Buffer.from(JSON.stringify({ email, session_id: "11111111-1111-4111-8111-111111111111" })).toString("base64url")}.signature`;
const NOTICE = { id: "bc-seed", title: "Shift swaps", body: "Ask first", locale: "en", audience: "chapter", publishedAt: "2026-12-01T15:00:00Z", retractedAt: null, readCount: null, audienceCount: null };
const LIST = { id: "list-1", revision: 2, name: "Check-ins", chapterId: "chapter", timeZone: "America/New_York", chapters: [{ value: "chapter", label: "North" }], stages: [], goal: null };
const PERSON = { id: "member-1", name: "Amina Reed", role: "Worker", chapterId: "chapter", chapter: "North", stageId: null, lastContactAt: null, nextStep: "", needsFollowUp: false, revision: 1, timeZone: "America/New_York" };
const ANSWERS = {
  get_chapter_office_access: { chapterId: "chapter", notices: true, coordinatorUnscopedNotices: true, unscopedNotices: true, scopes: [] },
  list_manageable_member_broadcasts: { notices: [NOTICE], hasMore: false },
  list_coordinator_people_lists: [LIST],
  get_coordinator_people_page: { people: [PERSON], nextCursor: null, filterCounts: null, goal: null },
  civic_my_orgs: [{ org_id: "chapter", org_name: "North", role: "member" }],
  get_coordinator_people_setup: { chapters: [{ id: "chapter", name: "North", timeZone: "America/New_York" }], lists: [LIST] },
};
// Every routine that writes a notice or a People list.
const WRITES = /^(publish_|retract_member|restore_member_broadcast|update_coordinator_people|add_coordinator_people|save_coordinator_people|archive_coordinator_people|set_coordinator_people)/;

async function bootDemoHost(email, role) {
  const session = { user: { id: "person", email }, access_token: token(email), refresh_token: "refresh" };
  const calls = [];
  const chain = { on: () => chain, subscribe: () => chain, unsubscribe: () => {} };
  const builder = (table) => {
    const query = new Proxy({}, { get(_target, key) {
      if (key === "then") return (resolve, reject) => Promise.resolve({ data: table === "civic_member_addresses" ? null : [], error: null }).then(resolve, reject);
      if (["insert", "update", "upsert", "delete"].includes(key)) calls.push(`${key} ${table}`);
      return () => query;
    } });
    return query;
  };
  const client = {
    from: builder,
    rpc: vi.fn(async (name) => {
      calls.push(name);
      if (name === "get_my_legal_acceptance_state") return { data: { versions: currentLegalVersions(), acceptedAt: null }, error: null };
      if (name in ANSWERS) return { data: ANSWERS[name], error: null };
      return { data: [], error: null };
    }),
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      setSession: async () => ({ data: { session }, error: null }),
      signOut: async () => ({ error: null }),
      mfa: {
        listFactors: async () => ({ data: { all: [], totp: [] }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: null, nextLevel: null }, error: null }),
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
    loadMemberApp: async (_scoped, user) => ({ ...fallbackData, roles: [role],
      member: { ...fallbackData.member, id: user.id, email: user.email, chapterRoles: [role], organizationRoles: role === "admin" ? [role] : [], organizationId: "organization", chapterId: "chapter" },
      organizationConfiguration: { ...fallbackData.organizationConfiguration, organizationId: "organization" } }),
  }));
  const { App } = await import("../src/App.jsx");
  return { App, calls };
}

let restore;
beforeEach(() => {
  vi.resetModules(); cleanup();
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("matchMedia", (query) => ({ matches: query.includes("min-width: 1024px"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.scrollTo = vi.fn();
  localStorage.setItem("sg:demo:desktop-hat-intro-seen:v1", "true");
  const previous = window.location;
  const href = previous.href;
  window.history.replaceState({}, "", "/m?shell=classic");
  Object.defineProperty(window, "location", { configurable: true,
    value: { ...previous, hostname: "unionground.invalid", get search() { return previous.search; }, get pathname() { return previous.pathname; }, get hash() { return previous.hash; } } });
  restore = () => {
    Object.defineProperty(window, "location", { configurable: true, value: previous });
    window.history.replaceState({}, "", href);
  };
});
afterEach(() => {
  cleanup();
  restore();
  vi.unstubAllGlobals();
  vi.doUnmock("../src/lib/supabase.js"); vi.doUnmock("../src/lib/memberApi.js");
});

const at = (path) => window.history.replaceState({}, "", `${path}${path.includes("?") ? "&" : "?"}shell=classic`);
const writes = (calls) => calls.filter((name) => WRITES.test(name));

async function postNotice() {
  const title = await screen.findByLabelText("Title", undefined, SLOW);
  fireEvent.change(title, { target: { value: "My own words" } });
  fireEvent.change(screen.getByLabelText("Notice"), { target: { value: "Left for the next visitor" } });
  const post = screen.getByRole("button", { name: "Post notice" });
  await waitFor(() => expect(post).toBeEnabled(), SLOW);
  fireEvent.click(post);
}

it.each(["steward", "coordinator", "admin", "vp"])("keeps no notice a demo visitor sends or archives as %s", async (role) => {
  at("/m/messages?filter=announcement");
  const { App, calls } = await bootDemoHost(samplePersonaForHat(role).email, role);
  render(<App />);
  await postNotice();
  expect(await screen.findByText(PRACTICE, undefined, SLOW)).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: "Archive “Shift swaps”" }, SLOW));
  fireEvent.click(within(screen.getByTestId("confirm-action")).getByRole("button", { name: "Archive notice" }));
  await waitFor(() => expect(screen.getAllByText(PRACTICE)).toHaveLength(2), SLOW);
  expect(writes(calls)).toEqual([]);
}, 60000);

it("still sends a notice from a person's own account on the same site", async () => {
  at("/m/messages?filter=announcement");
  const { App, calls } = await bootDemoHost("own.account@loadtest.demo.example.com", "admin");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Working as Worker" }, SLOW));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: /^Admin/ }, SLOW));
  // The role opens on its own desk; the notices are back under Messages.
  fireEvent.click(await screen.findByRole("link", { name: /^Messages/u }, SLOW));
  fireEvent.click(await screen.findByRole("button", { name: /^Announcements/u }, SLOW));
  await postNotice();
  await waitFor(() => expect(writes(calls)).toHaveLength(1), SLOW);
  expect(screen.queryByText(PRACTICE)).toBeNull();
}, 60000);

it("keeps nothing a demo Grievance coordinator writes on a People list", async () => {
  at("/m/coordinator/people");
  const { App, calls } = await bootDemoHost(samplePersonaForHat("coordinator").email, "coordinator");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Update Amina Reed" }, SLOW));
  fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Words for the next visitor" } });
  fireEvent.click(screen.getByRole("button", { name: "Save update" }));
  expect(await screen.findByText(PRACTICE, undefined, SLOW)).toBeVisible();
  expect(writes(calls)).toEqual([]);
}, 60000);

it("keeps no People list setup a demo Admin saves", async () => {
  at("/m/admin/people-lists");
  const { App, calls } = await bootDemoHost(samplePersonaForHat("admin").email, "admin");
  render(<App />);
  fireEvent.change(await screen.findByLabelText("List name", undefined, SLOW), { target: { value: "Renamed" } });
  fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
  expect(await screen.findByText(PRACTICE, undefined, SLOW)).toBeVisible();
  expect(writes(calls)).toEqual([]);
}, 60000);

