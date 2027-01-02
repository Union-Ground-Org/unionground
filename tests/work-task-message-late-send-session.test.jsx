import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { subscribeDeviceParityChanges } from "../src/lib/deviceParity.js";
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";

// BUG-UG-WEB-LATE-TASK-SEND-CLEARS-NEXT-SESSION-DRAFT-20261204
// (#12241): the Work task dialog's private message text is shared by task id
// alone. A send from a session that ended (here a new sign-in as the same
// person) resolved after its dialog had gone and cleared the text, so the
// next session's draft for the same task was emptied. A send that comes back
// with no receipt, because its session ended, now changes nothing shared.
const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return createMemberBackendHarness();
});
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));

const timestamp = "2026-08-12T19:30:00.000Z";
const SEND = "rpc:send_chapter_task_message";
const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
const flush = async (work = () => {}) => { await act(async () => { work(); await pause(); }); };

beforeEach(() => {
  vi.stubEnv("MODE", "live-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
  localStorage.clear(); sessionStorage.clear();
  window.scrollTo = vi.fn(); window.history.replaceState({}, "", "/m");
  Object.assign(backend.state, {
    session: { user: backend.user("model-a"), access_token: "model-token" },
    loader: null, pending: [], operations: [], hold: false, holdResource: null, fail: null, errors: {},
    subscribers: [], namedSubscribers: {}, feeds: [], liveSequences: new Map(),
    rows: {
      "table:member_roles": [{ role: "steward" }],
      "table:chapter_tasks": [{ id: "task-1", title: "Fictional task", status: "in_progress", created_by: "model-peer", assignee_id: "model-a", chapter_id: "chapter-model", workstream: "General", created_at: timestamp, updated_at: timestamp }],
      [SEND]: { id: "task-message-2", taskId: "task-1", chapterId: "chapter-model", senderId: "model-a", recipientId: "model-peer", body: "Old session words", createdAt: timestamp },
    },
  });
});
afterEach(() => { vi.restoreAllMocks(); cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function openWorkTask({ first = true } = {}) {
  if (first) {
    await screen.findByRole("heading", { name: /Model/ });
    await act(async () => { screen.getByRole("button", { name: "Committee" }).click(); });
    await act(async () => {
      window.history.pushState({}, "", "/m/tasks");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
  }
  fireEvent.click(await screen.findByRole("button", { name: /Fictional task/ }, { timeout: 8_000 }));
  const dialog = await screen.findByRole("dialog", {}, { timeout: 8_000 });
  const toggle = within(dialog).getByRole("button", { name: catalogue.en["tasks.privateMessages"] });
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
  return within(dialog).getByPlaceholderText(catalogue.en["tasks.messagePlaceholder"]);
}

it("a Work task message answered after a new sign-in leaves the new session's draft alone", async () => {
  render(<App />);
  let composer = await openWorkTask();
  fireEvent.change(composer, { target: { value: "Old session words" } });
  backend.state.holdResource = SEND;
  await act(async () => { fireEvent.submit(composer.closest("form")); });
  await waitFor(() => expect(backend.state.pending.some((request) => request.resource === SEND)).toBe(true));
  const held = backend.state.pending.splice(0);
  backend.state.holdResource = null;

  // The same person signs in again on this page: a new session.
  await flush(() => {
    backend.state.session = { user: backend.user("model-a"), access_token: "new-token" };
    backend.state.auth("SIGNED_IN", backend.state.session);
  });
  // The new session remounts the route: the old dialog is gone.
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // The page stays on the Work board under the steward hat.
  composer = await openWorkTask({ first: false });
  fireEvent.change(composer, { target: { value: "New session draft" } });

  // The old session's send is answered now.
  await flush(() => { for (const request of held) request.resolve({ data: request.data, error: null }); });
  await flush();
  expect(composer).toHaveValue("New session draft");
});

// #12258: the new sign-in and the old answer can land in the
// same turn, before the old dialog is gone. The old send then has no receipt
// (its session ended) and must not publish any change to the shared draft.
it("a Work task message answered in the same turn as a new sign-in publishes no draft change", async () => {
  render(<App />);
  const composer = await openWorkTask();
  fireEvent.change(composer, { target: { value: "Old session words" } });
  backend.state.holdResource = SEND;
  await act(async () => { fireEvent.submit(composer.closest("form")); });
  await waitFor(() => expect(backend.state.pending.some((request) => request.resource === SEND)).toBe(true));
  const held = backend.state.pending.splice(0);
  backend.state.holdResource = null;

  const published = [];
  const stop = subscribeDeviceParityChanges(({ key }) => { if (key.startsWith("tasks.modal.task-1.message")) published.push(key); });
  try {
    await flush(() => {
      backend.state.session = { user: backend.user("model-a"), access_token: "new-token" };
      backend.state.auth("SIGNED_IN", backend.state.session);
      for (const request of held) request.resolve({ data: request.data, error: null });
    });
    await flush();
  } finally { stop(); }
  expect(published).toEqual([]);
});
