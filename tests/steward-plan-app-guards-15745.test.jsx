// #15745: the real App, rail, Compass and planner over a local database double.
// Every control that ends an unsaved plan by changing the hat, the chapter or
// the site view, and every Sign out button, asks first: "Cancel" changes
// nothing, and agreeing carries the same press through.
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { readActingHat, writeActingHat } from "../src/lib/actingHat.js";
import { signOutSafely } from "../src/lib/sessionManagement.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  const harness = createMemberBackendHarness();
  const roles = ["steward", "advisor"];
  harness.memberships = selected => [["a", "Alder Campaign"], ["b", "Birch Campaign"]].map(([id, name]) => ({
    chapterId: id, organizationId: "org", name, selected: id === selected, roles, organizationRoles: ["advisor"] }));
  const originalRpc = harness.client.rpc;
  harness.client.rpc = async (name, args) => {
    if (name === "steward_action_plans" && args.p_action === "save") return { data: null, error: { code: "42501", message: "active committee worker access required" } };
    if (name === "steward_action_plans" || name === "steward_former_chapter_plans") return { data: { plans: [], id: null }, error: null };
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
// Pages under the panel are presentation only; each keeps the control App gave it.
vi.mock("../src/views/ProductHubView.jsx", () => ({ ProductHubView: ({ data, onSelectOfficeRole }) => <>
  <h1>Organize chapter {data.member.chapterId}</h1>
  <button type="button" onClick={() => onSelectOfficeRole("member")}>Office role</button>
</> }));
vi.mock("../src/views/MemberSupportView.jsx", async original => ({ ...await original(),
  MemberSupportView: ({ onSignOut }) => <button type="button" onClick={() => onSignOut()}>Support sign out</button> }));

const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 5; i += 1) await act(pause); };
const QUESTION = "Discard unsaved changes to your new plan?";
const question = () => screen.queryByRole("dialog", { name: QUESTION });
const reply = async name => { fireEvent.click(within(question()).getByRole("button", { name })); await settle(); };
const plan = () => document.querySelector(".assistant");

beforeEach(() => {
  vi.stubEnv("MODE", "planner-guards-model");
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
      "table:member_roles": [{ role: "steward" }, { role: "advisor" }],
      "table:chapters": [{ id: "a", name: "Alder Campaign" }, { id: "b", name: "Birch Campaign" }],
      "rpc:get_my_chapter_memberships": backend.memberships("a"),
      "rpc:get_member_organization_configuration": { regionalFormats: { country: "US" }, switches: {} },
      "rpc:list_my_sessions": [{ handle: "this", current: true, deviceLabel: "computer", browserLabel: "chrome", lastActiveAt: "2026-12-24T05:00:00Z" }],
      "table:member_guide_threads": [], "table:member_guide_messages": [],
    },
  });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

// A Steward with an unsaved answer in Compass, beside the page at `path`.
async function withUnsavedPlan(path, meanwhile = null) {
  writeActingHat("robin", "steward");
  window.history.replaceState({}, "", path);
  render(<App />);
  const opener = await waitFor(() => {
    const node = document.querySelector(".desktop-rail .desktop-rail__ainame")?.closest("button");
    if (!node) throw new Error("no Union Ground Guide opener");
    return node;
  }, { timeout: 5000 });
  await settle();
  fireEvent.click(opener);
  await screen.findByRole("dialog", { name: "Union Ground Guide" });
  fireEvent.click(await screen.findByRole("button", { name: "Open the full Guide page" }));
  fireEvent.click(await screen.findByRole("button", { name: "Plan an action" }));
  fireEvent.change(document.querySelector(".action-planner textarea"), { target: { value: "Ask nights" } });
  await meanwhile?.();
  fireEvent.click(screen.getByRole("button", { name: "Back to Guide" }));
  fireEvent.click(document.querySelector(".assistant__tools button")); // back to quick chat
  await settle();
}
const hat = () => readActingHat()?.hat;

const hatMenu = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /Working as/ }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: /Advisor/ }).catch(() => screen.getByRole("menuitem", { name: /Advisor/ })));
};
const chapterFlyout = name => async () => {
  fireEvent.click(document.getElementById("chapter-flyout-trigger"));
  const flyout = await screen.findByRole("navigation", { name: /Campaigns/i });
  fireEvent.click(await within(flyout).findByRole("button", { name: new RegExp("^Open " + name) }));
};
const press = name => async () => { fireEvent.click(await screen.findByRole("button", { name })); };

describe("a control that ends the plan asks first", () => {
  it.each([
    ["the desk menu", "/m/messages", hatMenu, () => expect(hat()).toBe("steward"), () => expect(hat()).toBe("advisor")],
    ["Act as Advisor here", "/m/organization-map", press("Act as Advisor here"), () => expect(hat()).toBe("steward"), () => expect(hat()).toBe("advisor")],
    ["the acting role in My union", "/m/organize/record", press("Office role"), () => expect(hat()).toBe("steward"), () => expect(hat()).not.toBe("steward")],
    ["another campaign", "/m/messages", chapterFlyout("Birch"), () => expect(backend.state.chapter).toBe("a"), () => expect(backend.state.chapter).toBe("b")],
    ["the site view", "/m/settings", press("Try the new view"), () => expect(document.querySelector(".ugalt")).toBeNull(), () => expect(document.querySelector(".ugalt")).not.toBeNull()],
  ])("%s", async (_name, path, act_, before, after) => {
    await withUnsavedPlan(path);
    await act_();
    await settle();
    expect(question()).not.toBeNull();
    await reply("Cancel");
    before();
    expect(plan()).not.toBeNull();
    await act_();
    await settle();
    await reply("Discard changes");
    await waitFor(after);
    expect(question()).toBeNull();
  }, 20000);

  it("asks nothing for the chapter the Steward is already in", async () => {
    await withUnsavedPlan("/m/messages");
    await chapterFlyout("Alder")();
    await settle();
    expect(question()).toBeNull();
    expect(plan()).not.toBeNull();
    expect(await screen.findByRole("heading", { name: "Organize chapter a" })).toBeVisible();
  }, 20000);
});

describe("a plan on Tasks", () => {
  const move = path => act(async () => { window.history.pushState({}, "", path); window.dispatchEvent(new PopStateEvent("popstate", { state: {} })); await pause(); });
  const onTasks = async () => {
    writeActingHat("robin", "steward");
    window.history.replaceState({}, "", "/m/messages");
    render(<App />);
    await waitFor(() => expect(document.querySelector(".desktop-rail")).not.toBeNull(), { timeout: 5000 });
    await settle();
    await move("/m/tasks");
    fireEvent.click(await screen.findByRole("button", { name: "Plan an action" }, { timeout: 5000 }));
    await waitFor(() => expect(document.querySelector(".action-planner textarea")).not.toBeNull());
    fireEvent.change(document.querySelector(".action-planner textarea"), { target: { value: "Ask nights" } });
  };

  // Back is the usual way to put a dialog away on a phone.
  it.each([
    ["Sign out in the profile", () => profile(), () => expect(signOutSafely).toHaveBeenCalledTimes(1)],
    ["another campaign", chapterFlyout("Birch"), () => expect(backend.state.chapter).toBe("b")],
  ])("%s works again after Back with the question open and Cancel", async (_name, press_, done) => {
    await onTasks();
    await press_();
    await waitFor(() => expect(question()).not.toBeNull());
    act(() => window.history.back());
    await act(() => new Promise(resolve => setTimeout(resolve, 60)));
    await settle();
    expect(screen.getAllByRole("dialog", { name: QUESTION })).toHaveLength(1);
    await reply("Cancel");
    expect(question()).toBeNull();
    expect(window.location.pathname).toBe("/m/tasks");
    expect(signOutSafely).not.toHaveBeenCalled();
    expect(backend.state.chapter).toBe("a");
    await press_();
    await waitFor(() => expect(question()).not.toBeNull());
    await reply("Discard changes");
    await waitFor(done);
  }, 20000);

  it.each([
    ["Back", async () => { act(() => window.history.back()); }],
    ["a rail link", async () => { fireEvent.click(await waitFor(() => { const link = document.querySelector('.desktop-rail a[href^="/m/messages"]'); if (!link) throw new Error("no link"); return link; })); }],
  ])("%s asks, stays on Cancel, and goes there once agreed", async (_name, leave) => {
    await onTasks();
    await leave();
    await waitFor(() => expect(question()).not.toBeNull());
    await reply("Cancel");
    expect(window.location.pathname).toBe("/m/tasks");
    expect(document.querySelector(".action-planner textarea")).toHaveValue("Ask nights");
    await leave();
    await waitFor(() => expect(question()).not.toBeNull());
    await reply("Discard changes");
    await waitFor(() => expect(window.location.pathname).toBe("/m/messages"));
    await waitFor(() => expect(document.querySelector(".action-planner")).toBeNull());
    expect(question()).toBeNull();
  }, 20000);
});

const everywhere = async () => {
  const confirm = screen.queryByRole("button", { name: "Confirm sign out everywhere" });
  if (!confirm) fireEvent.click(await screen.findByRole("button", { name: "Sign out everywhere" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm sign out everywhere" }));
};
const thisDevice = async () => {
  const open = screen.queryByRole("button", { name: "Confirm device sign-out" });
  if (!open) fireEvent.click(await screen.findByRole("button", { name: /^Sign out (?!everywhere).+/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm device sign-out" }));
};
const profile = async () => {
  if (!document.querySelector(".profile-account-menu")) fireEvent.click(await screen.findByRole("button", { name: /Robin Model/ }));
  fireEvent.click(await waitFor(() => within(document.querySelector(".profile-account-menu")).getByRole("button", { name: /Sign out/ })));
};

// The text stays on screen after a refusal, so it must go with its owner.
describe("a refused save keeps the text for this person, session and campaign only", () => {
  const text = () => document.body.innerHTML.includes("Ask nights") || [...document.querySelectorAll("textarea, input")].some(node => node.value.includes("Ask nights"));
  it.each([
    ["the session ends", async () => { backend.state.session = null; await act(async () => { backend.state.auth("SIGNED_OUT", null); await pause(); }); }],
    ["another person signs in", async () => { backend.state.session = { user: backend.user("casey"), access_token: "other-token" }; await act(async () => { backend.state.auth("SIGNED_IN", backend.state.session); await pause(); }); }],
    ["the campaign changes", async () => { await chapterFlyout("Birch")(); await waitFor(() => expect(question()).not.toBeNull()); await reply("Discard changes"); await waitFor(() => expect(backend.state.chapter).toBe("b")); }],
  ])("%s", async (_name, leave) => {
    await withUnsavedPlan("/m/messages", async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Name and save this plan" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Private plan name" }), { target: { value: "your new plan" } });
      const saves = () => screen.getAllByRole("button", { name: "Save private plan" });
      await waitFor(() => expect(saves()[0]).not.toHaveAttribute("aria-disabled"));
      fireEvent.click(saves().at(-1));
      await screen.findByText(/^Not saved\. We couldn’t confirm/);
      expect(text()).toBe(true);
      fireEvent.change(screen.getByRole("textbox", { name: "Private plan name" }), { target: { value: "" } });
    });
    await leave();
    await settle();
    expect(text()).toBe(false);
    if (document.querySelector(".assistant")) {
      const enter = screen.queryByRole("button", { name: "Plan an action" });
      if (enter) { fireEvent.click(enter); await settle(); }
      expect(text()).toBe(false);
    }
  }, 20000);
});

describe("every Sign out button", () => {
  it.each([
    ["Settings", "/m/settings", press("Sign out")],
    ["Settings, this device", "/m/settings/sessions", thisDevice],
    ["Settings, everywhere", "/m/settings/sessions", everywhere],
    ["the profile", "/m/messages", profile],
    ["Worker support", "/m/support", press("Support sign out")],
  ])("%s asks in the app, stays signed in on Cancel and signs out on Discard", async (_name, path, signOut) => {
    // A browser told to stop showing this site's boxes answers "no" at once.
    vi.spyOn(window, "confirm").mockReturnValue(false);
    await withUnsavedPlan(path);
    await signOut();
    await settle();
    expect(question()).not.toBeNull();
    await reply("Cancel");
    expect(signOutSafely).not.toHaveBeenCalled();
    await signOut();
    await settle();
    await reply("Discard changes");
    await waitFor(() => expect(signOutSafely).toHaveBeenCalledTimes(1));
    expect(window.confirm).not.toHaveBeenCalled();
  }, 20000);
});
