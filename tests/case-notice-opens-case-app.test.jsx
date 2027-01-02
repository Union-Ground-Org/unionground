// @vitest-environment jsdom
// #16618: a member presses the notice that their case was closed. The list opens at
// once; the case follows when the server names it, unless the member has moved since.
// The App, its history and its session are real; only the server is a stand-in.
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { loadLanguage } from "../src/lib/i18n.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return createMemberBackendHarness();
});
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true, appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));
vi.mock("../src/lib/memberSessionLoader.js", async (original) => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(...args) {
    let loader;
    loader = implementation.createMemberSessionLoader(backend.scopedClient(args[1], () => loader), args[1], { ...args[2], concurrency: 8 });
    backend.state.loader = loader;
    return loader;
  } };
});

const { client, state } = backend;
const { rpc } = client;
const chapterId = "chapter-model", organizationId = "organization-model";
const caseId = "00000000-0000-4000-8000-000000000099", noticeId = "00000000-0000-4000-8000-000000000077";
const title = "Fictional schedule";

beforeEach(async () => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
  vi.stubGlobal("matchMedia", (query) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {} }));
  localStorage.clear(); sessionStorage.clear();
  window.scrollTo = vi.fn();
  await loadLanguage("en");
  Object.assign(state, {
    session: { user: backend.user("model-a"), access_token: `fiction.${btoa(JSON.stringify({ session_id: "00000000-0000-4000-8000-000000000001" }))}.fixture` },
    loader: null, pending: [], operations: [], hold: false, holdResource: null, fail: null, errors: {}, subscribers: [], namedSubscribers: {}, feeds: [],
    rows: {
      "rpc:get_member_organization_configuration": { organizationId, regionalFormats: { country: "US" } },
      "rpc:get_my_chapter_memberships": [{ chapterId, organizationId, selected: true, roles: [], chapterRoles: [], organizationRoles: [] }],
      "table:member_notifications": [{ id: noticeId, user_id: "model-a", kind: "cases", copy_key: "case.member.closed", title: "Your issue was closed",
        body: "Open My issues to see it. Any deadline on it keeps running.", created_at: "2026-12-30T05:00:00Z", read_at: null }],
      "table:member_cases": [{ id: caseId, reference: "GR-2026-777", title, chapter_id: chapterId, user_id: "model-a", organization_id: organizationId,
        status: "resolved", case_type: "Other", step: "Step 1", steward_user_id: null, updated_at: "2026-12-30T05:00:00Z", created_at: "2026-12-01T05:00:00Z" }],
    },
  });
});
afterEach(() => { cleanup(); client.rpc = rpc; vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

// Presses the notice and stops where the list is open and the server has not answered yet.
async function pressNotice() {
  let answer;
  const asked = vi.fn();
  client.rpc = (name, args) => {
    if (name !== "open_case_notice") return rpc(name, args);
    asked(args);
    return new Promise((resolve) => { answer = () => resolve({ data: { caseId, part: "member" }, error: null }); });
  };
  window.history.replaceState({}, "", "/m");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /^Notifications/ }, { timeout: 4000 }));
  const bell = await screen.findByRole("dialog", { name: "Notifications" });
  await act(async () => { fireEvent.click(await within(bell).findByRole("button", { name: /Your issue was closed/ })); });
  await waitFor(() => expect(window.location.pathname).toBe("/m/cases"));
  expect(asked).toHaveBeenCalledExactlyOnceWith({ p_notification_id: noticeId });
  return async () => { await act(async () => { answer(); await new Promise((done) => { setTimeout(done, 0); }); }); };
}
const step = (direction, path) => act(async () => {
  const arrived = new Promise((done) => { window.addEventListener("popstate", done, { once: true }); });
  window.history[direction]();
  await arrived;
  expect(window.location.pathname).toBe(path);
});

it("goes from the list on to the case once the server names it", async () => {
  const answer = await pressNotice();
  await answer();
  expect(await screen.findByRole("dialog", { name: title }, { timeout: 4000 })).toBeInTheDocument();
  expect(new URLSearchParams(window.location.search).get("case")).toBe(caseId);
});

it("stays on the list after Back and Forward, although the address is the same again", async () => {
  const answer = await pressNotice();
  await step("back", "/m");
  await step("forward", "/m/cases");
  await answer();
  expect(window.location.pathname + window.location.search).toBe("/m/cases");
  expect(screen.queryByRole("dialog", { name: title })).toBeNull();
});
