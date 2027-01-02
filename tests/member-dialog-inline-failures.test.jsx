import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { applyDeviceParityState } from "../src/lib/deviceParity.js";
import { t } from "../src/lib/i18n.js";
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return createMemberBackendHarness();
});
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));
vi.mock("../src/lib/guideApi.js", async (original) => ({
  ...await original(),
  requestCaseHelp: async () => ({ answer: "Fictional case advice.", sources: [] }),
}));

const copy = (key) => t("en", key);
const timestamp = "2026-08-12T19:30:00.000Z";

beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
  localStorage.clear();
  sessionStorage.clear();
  window.scrollTo = vi.fn();
  window.history.replaceState({}, "", "/m/messages?shell=classic");
  Object.assign(backend.state, {
    session: { user: backend.user("model-a"), access_token: "model-token" },
    loader: null, pending: [], operations: [], subscribers: [], namedSubscribers: {},
    feeds: [], liveSequences: new Map(), errors: {},
    rows: {
      "table:member_conversations": [{ id: "conversation-1", title: "Fictional steward", counterpart_name: "Fictional steward", counterpart_role: "steward", updated_at: timestamp }],
      "table:member_messages": [{ id: "message-1", conversation_id: "conversation-1", sender_kind: "steward", body: "Fictional incoming message", created_at: timestamp }],
      "table:chapter_tasks": [{ id: "task-1", title: "Fictional task", status: "in_progress", created_by: "model-peer", assignee_id: "model-a", chapter_id: "chapter-model", workstream: "General", created_at: timestamp, updated_at: timestamp }],
      "table:chapter_task_messages": [{ id: "task-message-1", task_id: "task-1", sender_id: "model-peer", recipient_id: "model-a", chapter_id: "chapter-model", body: "Fictional task update", created_at: timestamp }],
      "table:member_notifications": [{ id: "notification-1", title: "Fictional notification", created_at: timestamp }],
      "table:member_cases": [{ id: "case-1", title: "Fictional case", reference: "TEST-1", case_type: "Other", user_id: "model-a", chapter_id: "chapter-model", status: "active", step: "Intake" }],
      "rpc:get_member_organization_configuration": {
        switches: { "features.ai_assistant.case_help": true, "features.ai_assistant.action_offers": true },
      },
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function refuse(dialog, resource, button, error = { message: "private server text" }) {
  const start = backend.state.operations.length;
  backend.state.errors[resource] = error;
  const submit = typeof button === "string" ? dialog.getByRole("button", { name: button, exact: true }) : button;
  await act(async () => fireEvent.click(submit));
  await waitFor(() => {
    expect(backend.state.operations.slice(start).filter((operation) => operation.resource === resource)).toHaveLength(1);
    const alerts = dialog.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).not.toHaveClass("toast");
    expect(alerts[0]).not.toHaveTextContent("private server text");
  });
  return dialog.getByRole("alert");
}

it.each([
  ["private", /Message your committee contact/, "inbox.composerPlaceholder", "rpc:send_member_message",
    { code: "22023", details: "no_steward_assigned", message: "private server text" }, "rpcError.no_steward_assigned"],
  ["unconfirmed private", /Message your committee contact/, "inbox.composerPlaceholder", "rpc:send_member_message",
    { message: "Failed to fetch" }, "offline.unconfirmedMessage"],
  ["task", /Fictional task/, "inbox.taskComposer", "rpc:send_chapter_task_message",
    undefined, "inbox.peerMessageError"],
])("keeps a failed %s reply beside its draft with one alert", async (_kind, opener, placeholder, resource, error, expectedKey) => {
  const privateReply = resource === "rpc:send_member_message";
  if (!privateReply) backend.state.rows["table:member_roles"] = [{ role: "steward" }];
  render(<App />);
  if (!privateReply) {
    await screen.findByRole("button", { name: /Message your committee contact/ });
    await act(async () => applyDeviceParityState("app.selectedStaffHat", "steward"));
  }
  fireEvent.click(await screen.findByRole("button", { name: opener }));
  const dialog = within(await screen.findByRole("dialog"));
  const composer = dialog.getByPlaceholderText(copy(placeholder));
  fireEvent.change(composer, { target: { value: "Fictional draft" } });
  const alert = await refuse(dialog, resource, "Send", error);
  expect(alert).toHaveTextContent(copy(expectedKey));
  if (expectedKey === "offline.unconfirmedMessage") {
    expect(alert).not.toHaveTextContent(copy("inbox.notSent"));
    expect(within(alert).getByRole("button", { name: copy("inbox.notSentRetry") })).toBeInTheDocument();
  }
  expect(composer).toHaveValue("Fictional draft");
});

// #9537 (#12198): the task conversation's key belongs to the
// draft it was typed in, not to a ten-minute window or to the words. An
// unchanged retry keeps its key eleven minutes later; closing the dialog
// discards the draft, so the same words typed after reopening get a new key,
// as do the same words after an answered send or in a new session.
it("keeps a task message draft's key until the server answers it or the draft is discarded", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T10:00:00.000Z"));
  backend.state.rows["table:member_roles"] = [{ role: "steward" }];
  backend.state.rows["rpc:send_chapter_task_message"] = { id: "task-message-2", taskId: "task-1", chapterId: "chapter-model", senderId: "model-a", recipientId: "model-peer", body: "Fictional draft", createdAt: timestamp };
  const rpc = vi.spyOn(backend.client, "rpc");
  const keys = () => rpc.mock.calls.filter(([name]) => name === "send_chapter_task_message").map(([, args]) => args?.p_operation_id);
  const sendButton = () => within(screen.getByRole("dialog")).getByRole("button", { name: "Send", exact: true });
  render(<App />);
  await screen.findByRole("button", { name: /Message your committee contact/ });
  await act(async () => applyDeviceParityState("app.selectedStaffHat", "steward"));
  const openTask = async () => within(await screen.findByRole("dialog", {}, { timeout: 8_000 })).getByPlaceholderText(copy("inbox.taskComposer"));
  fireEvent.click(await screen.findByRole("button", { name: /Fictional task/ }));
  let composer = await openTask();
  fireEvent.change(composer, { target: { value: "Fictional" } });
  fireEvent.change(composer, { target: { value: "" } });
  fireEvent.change(composer, { target: { value: "Fictional draft" } });
  await refuse(within(screen.getByRole("dialog")), "rpc:send_chapter_task_message", "Send", { message: "Failed to fetch" });
  expect(keys()).toHaveLength(1);
  expect(keys()[0]).toMatch(/^[0-9a-f-]{36}$/);

  // Eleven minutes later the unchanged draft is retried under its first key.
  vi.setSystemTime(new Date("2026-12-04T10:11:00.000Z"));
  await refuse(within(screen.getByRole("dialog")), "rpc:send_chapter_task_message", "Send", { message: "Failed to fetch" });
  expect(keys()).toHaveLength(2);
  expect(keys()[1]).toBe(keys()[0]);
  delete backend.state.errors["rpc:send_chapter_task_message"];

  // Closing the dialog discards the draft: the same words typed after
  // reopening are a new draft with a new key. It asks first (#15727).
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  fireEvent.click(await screen.findByRole("button", { name: "Discard and close" }));
  fireEvent.click(await screen.findByRole("button", { name: /Fictional task/ }));
  composer = await openTask();
  expect(composer).toHaveValue("");
  fireEvent.change(composer, { target: { value: "Fictional draft" } });
  await act(async () => fireEvent.click(sendButton()));
  await waitFor(() => expect(keys()).toHaveLength(3));
  expect(keys()[2]).not.toBe(keys()[0]);

  // Answered: the same words again are a new message with a new key.
  fireEvent.change(composer, { target: { value: "Fictional draft" } });
  await act(async () => fireEvent.click(sendButton()));
  await waitFor(() => expect(keys()).toHaveLength(4));
  expect(keys()[3]).not.toBe(keys()[2]);

  // Emptying the composer after an unconfirmed send discards that draft too.
  backend.state.errors["rpc:send_chapter_task_message"] = { message: "Failed to fetch" };
  fireEvent.change(composer, { target: { value: "Another fictional draft" } });
  await act(async () => fireEvent.click(sendButton()));
  await waitFor(() => expect(keys()).toHaveLength(5));
  fireEvent.change(composer, { target: { value: "" } });
  fireEvent.change(composer, { target: { value: "Another fictional draft" } });
  await act(async () => fireEvent.click(sendButton()));
  await waitFor(() => expect(keys()).toHaveLength(6));
  expect(keys()[5]).not.toBe(keys()[4]);

  // A new session forgets every pending key, with the draft still on show.
  endMessageDraftSession();
  delete backend.state.errors["rpc:send_chapter_task_message"];
  await act(async () => fireEvent.click(sendButton()));
  await waitFor(() => expect(keys()).toHaveLength(7));
  expect(keys()[6]).not.toBe(keys()[5]);
  vi.useRealTimers();
});

it.each(["classic", "alt"])("opens Notifications from the %s Welcome Back unread step", async (shell) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-08T15:00Z") });
  backend.state.rows["rpc:get_group_time_zones"] = {
    released: true, personTimeZone: "Asia/Tokyo", organization: { timeZone: "Europe/Berlin" },
    chapters: [{ chapterId: "chapter-model", timeZone: "America/Phoenix" }],
    memberClock: { chapterId: "chapter-model", timeZone: "America/Los_Angeles" },
  };
  backend.state.rows["rpc:get_member_organization_configuration"].switches["features.home.reactivation_welcome_back"] = true;
  backend.state.rows["rpc:record_member_home_return"] = { enabled: true, welcomeBack: true };
  window.history.replaceState({}, "", `/m?shell=${shell}`);
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "Catch up on 1 update" }, { timeout: 8_000 }));
  const activity = Object.keys(localStorage).filter((key) => key.startsWith("ug-home-return:v2:active:"));
  expect(activity.map((key) => localStorage.getItem(key))).toEqual(["day:2026-03-09"]);
  expect(backend.state.operations.filter((op) => op.resource === "rpc:record_member_home_return")).toHaveLength(1);
  expect(window.location.pathname).toBe("/m");
  const dialog = within(await screen.findByRole("dialog", { name: "Notifications" }));
  expect(dialog.getByText("Fictional notification")).toBeInTheDocument();
  expect(dialog.getByRole("button", { name: "Mark all read" })).toBeInTheDocument();
});

const refusalCases = [
  ["refused", { message: "private server text" }],
  ["unconfirmed", { message: "Failed to fetch" }, "offline.unconfirmed"],
];
it.each(refusalCases)("shows one inline alert for %s task creation from Notifications", async (_kind, error, expectedKey) => {
  backend.state.rows["table:member_roles"] = [{ role: "steward" }];
  window.history.replaceState({}, "", "/m?shell=classic");
  render(<App />);
  await screen.findByRole("heading", { name: /Model/ });
  await act(async () => applyDeviceParityState("app.selectedStaffHat", "steward"));
  fireEvent.click(await screen.findByRole("button", { name: /Notifications/ }));
  const dialog = within(await screen.findByRole("dialog", { name: "Notifications" }));
  const alert = await refuse(dialog, "rpc:create_chapter_task_from_source", "Create task", error);
  if (expectedKey) expect(alert).toHaveTextContent(copy(expectedKey));
});

it.each(refusalCases)("shows one inline alert for %s Compass note save", async (_kind, error, expectedKey) => {
  window.history.replaceState({}, "", "/m/cases?shell=classic");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Fictional case/ }));
  const dialog = within(await screen.findByRole("dialog", { name: "Fictional case" }));
  fireEvent.click(dialog.getByRole("button", { name: copy("compass.caseHelp.q.next") }));
  await dialog.findByText("Fictional case advice.");
  fireEvent.click(dialog.getByRole("button", { name: copy("compass.actions.addCaseNote") }));
  const confirm = within(dialog.getByRole("group", { name: copy("compass.actions.addCaseNote") }));
  const alert = await refuse(dialog, "rpc:add_my_case_update", confirm.getByRole("button", { name: copy("compass.actions.caseNoteConfirm") }), error);
  if (expectedKey) expect(alert).toHaveTextContent(copy(expectedKey));
});
