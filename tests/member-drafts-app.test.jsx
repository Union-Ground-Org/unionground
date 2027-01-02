// A new case with its files, typed by a member in the real App over a local
// database double: a menu press keeps it, a change of chapter and a Sign out
// ask first, and it is gone for the next person (src/lib/keptDrafts.jsx).
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { writeActingHat } from "../src/lib/actingHat.js";
import { signOutSafely } from "../src/lib/sessionManagement.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  const harness = createMemberBackendHarness();
  const roles = ["member"];
  harness.memberships = selected => [["a", "Alder Chapter"], ["b", "Birch Chapter"]].map(([id, name]) => ({
    chapterId: id, organizationId: "org", name, selected: id === selected, roles, organizationRoles: [] }));
  const originalRpc = harness.client.rpc;
  harness.client.rpc = async (name, args) => {
    if (name !== "switch_my_chapter") return originalRpc(name, args);
    harness.state.chapter = args.p_chapter_id;
    harness.state.rows["rpc:get_my_chapter_memberships"] = harness.memberships(args.p_chapter_id);
    return { data: { chapterId: args.p_chapter_id }, error: null };
  };
  return harness;
});
vi.mock("../src/lib/supabase.js", async original => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true, appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));
vi.mock("../src/lib/sessionManagement.js", async original => ({ ...await original(), signOutSafely: vi.fn(async () => {}) }));
vi.mock("../src/lib/memberSessionLoader.js", async original => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(client, user, options) {
    let loader;
    const scoped = backend.scopedClient(user, () => loader);
    const from = scoped.from;
    scoped.from = table => {
      if (table !== "member_profiles") return from(table);
      const profile = { id: user.id, first_name: "Robin", full_name: "Robin Model", language: "en", chapter_id: backend.state.chapter };
      const query = new Proxy({}, { get: (_target, key) => key === "then"
        ? (resolve, reject) => Promise.resolve({ data: profile, error: null }).then(resolve, reject) : () => query });
      return query;
    };
    loader = implementation.createMemberSessionLoader(scoped, user, { ...options, concurrency: 8 });
    backend.state.loader = loader;
    return loader;
  } };
});
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 5; i += 1) await act(pause); };
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const reply = async name => { fireEvent.click(within(question()).getByRole("button", { name })); await settle(); };

beforeEach(() => {
  vi.stubEnv("MODE", "kept-drafts-model");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  const desktop = query => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  vi.stubGlobal("matchMedia", desktop);
  window.matchMedia = desktop;
  localStorage.clear(); sessionStorage.clear(); window.scrollTo = vi.fn();
  signOutSafely.mockClear();
  Object.assign(backend.state, {
    session: { user: backend.user("robin"), access_token: "model-token" }, chapter: "a", loader: null, pending: [], operations: [],
    hold: false, holdResource: null, fail: null, errors: null, subscribers: [], namedSubscribers: {}, feeds: [], liveSequences: new Map(),
    rows: {
      "table:member_roles": [],
      "table:chapters": [{ id: "a", name: "Alder Chapter" }, { id: "b", name: "Birch Chapter" }],
      "rpc:get_my_chapter_memberships": backend.memberships("a"),
      "rpc:get_member_organization_configuration": { regionalFormats: { country: "US" }, switches: {} },
      "rpc:list_my_sessions": [{ handle: "this", current: true, deviceLabel: "computer", browserLabel: "chrome", lastActiveAt: "2026-12-24T05:00:00Z" }],
      "table:member_guide_threads": [], "table:member_guide_messages": [],
    },
  });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });


// The app's own move to another page, as a menu line makes it.
const go = async path => {
  await act(async () => { window.history.pushState({}, "", path); window.dispatchEvent(new PopStateEvent("popstate", { state: {} })); await pause(); });
  await settle();
};
async function open(hat, path) {
  writeActingHat("robin", hat);
  window.history.replaceState({}, "", path);
  render(<App />);
  await waitFor(() => expect(document.querySelector(".desktop-rail")).not.toBeNull(), { timeout: 8000 });
  await settle();
}
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state]);
const anywhere = text => document.body.innerHTML.includes(text) || [...document.querySelectorAll("input, textarea")].some(node => node.value.includes(text));
const press = async name => { fireEvent.click(await screen.findByRole("button", { name }, { timeout: 8000 })); await settle(); };
const TITLE = "Moved to nights";
const ACCOUNT = "My shift moved to nights and nobody told me why.";

async function write() {
  await open("member", "/m/cases");
  await press(/Start a new issue/);
  fireEvent.change(await screen.findByRole("textbox", { name: "Title" }, { timeout: 8000 }), { target: { value: TITLE } });
  fireEvent.change(document.querySelector('textarea[name="description"]'), { target: { value: ACCOUNT } });
  await settle();
}
async function shows() {
  await press("Return to filing");
  expect(document.querySelector('input[name="title"]')).toHaveValue(TITLE);
  expect(document.querySelector('textarea[name="description"]')).toHaveValue(ACCOUNT);
}

it("comes back after a menu press, with no question and nothing in the browser's storage", async () => {
  await write();
  await go("/m/home");
  expect(question()).toBeNull();
  expect(anywhere(ACCOUNT)).toBe(false);
  expect(stored()).not.toMatch(/Moved to nights|My shift/);
  await go("/m/cases");
  await shows();
}, 30000);

it("is named in the question before a chapter change, stays on Cancel and is gone in the new chapter", async () => {
  await write();
  await go("/m/messages");
  const change = async () => {
    fireEvent.click(document.getElementById("chapter-flyout-trigger"));
    const flyout = await screen.findByRole("navigation", { name: /Campaigns/i });
    fireEvent.click(await within(flyout).findByRole("button", { name: /^Open Birch/ }));
    await settle();
  };
  await change();
  expect(question()).toHaveAccessibleName("Discard unsaved changes to your new issue?");
  await reply("Cancel");
  expect(backend.state.chapter).toBe("a");
  await change();
  await reply("Discard changes");
  await waitFor(() => expect(backend.state.chapter).toBe("b"));
  await settle();
  await go("/m/cases");
  expect(screen.queryByRole("button", { name: "Return to filing" })).toBeNull();
  expect(anywhere(ACCOUNT)).toBe(false);
}, 30000);

it("is asked about before Sign out, and gone for the next person", async () => {
  await write();
  await go("/m/messages");
  fireEvent.click(await screen.findByRole("button", { name: /Robin Model/ }));
  fireEvent.click(await waitFor(() => within(document.querySelector(".profile-account-menu")).getByRole("button", { name: /Sign out/ })));
  await settle();
  expect(question()).toHaveAccessibleName("Discard unsaved changes to your new issue?");
  await reply("Cancel");
  expect(signOutSafely).not.toHaveBeenCalled();
  backend.state.session = { user: backend.user("casey"), access_token: "other-token" };
  await act(async () => { backend.state.auth("SIGNED_IN", backend.state.session); await pause(); });
  await settle();
  await go("/m/cases");
  expect(screen.queryByRole("button", { name: "Return to filing" })).toBeNull();
  expect(anywhere(ACCOUNT)).toBe(false);
}, 30000);
