// #15831, #16126: the real App keeps replies across pages in the same hat.
// Leaving that scope asks once, in the app's own dialog.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { applyDeviceParityState, clearDeviceParityState } from "../src/lib/deviceParity.js";
import { readActingHat } from "../src/lib/actingHat.js";
import { signOutSafely } from "../src/lib/sessionManagement.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { backend as offlineBackend } from "./fixtures/memberConversationPages.js";
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";

const model = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return { backend: createMemberBackendHarness(), live: null, stewardApi: null };
});
const LIVE = ["member_conversations", "member_conversation_summaries", "member_messages"];
const originalFrom = model.backend.client.from;
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true, appAuthStorageUnavailable: false,
  appSupabase: model.backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(model.backend.client),
}));
vi.mock("../src/lib/memberSessionLoader.js", async (original) => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(...args) {
    let loader;
    const scoped = model.backend.scopedClient(args[1], () => loader);
    const client = { ...scoped, from: (table) => (LIVE.includes(table) ? model.live.client.from(table) : scoped.from(table)) };
    loader = implementation.createMemberSessionLoader(client, args[1], { ...args[2], concurrency: 8 });
    model.backend.state.loader = loader;
    return loader;
  } };
});
vi.mock("../src/views/StewardView.jsx", async (original) => {
  const actual = await original();
  return { ...actual, StewardView: (props) => <actual.StewardView {...props} api={model.stewardApi} conversationItemsApi={model.named} /> };
});
vi.mock("../src/lib/sessionManagement.js", async (original) => ({ ...await original(), signOutSafely: vi.fn(async () => {}) }));

const WAIT = { timeout: 15000 };
const REPLY = "I will ask about the schedule today.";
const thread = () => ({ id: "thread-1", memberName: "Renata Cole", memberInitials: "RC", preview: "They mandated me again.", updatedAt: "2026-12-01T09:00:00Z", awaitingReply: true,
  messages: [{ id: "m-1", sender_kind: "member", sender_name: "Renata Cole", body: "They mandated me again.", created_at: "2026-12-01T09:00:00Z" }] });
const stewardDesk = () => ({ ...structuredClone(fallbackData.stewardDesk), threads: [thread()], threadsCursor: null, threadsTotal: 1 });

beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Global network disabled"); }));
  vi.stubGlobal("matchMedia", (query) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.scrollTo = vi.fn(); localStorage.clear(); sessionStorage.clear(); clearDeviceParityState();
  Object.assign(model.backend.state, { session: { user: model.backend.user("model-a"), access_token: "model-token" },
    loader: null, pending: [], operations: [], hold: false, holdResource: null, fail: null, errors: {}, subscribers: [], namedSubscribers: {}, rows: {} });
  model.backend.client.from = (table) => (LIVE.includes(table) ? model.live.client.from(table) : originalFrom(table));
  model.stewardApi = { loadDesk: vi.fn(async () => stewardDesk()), loadThreadMessages: vi.fn(async () => ({ messages: stewardDesk().threads[0].messages, earlierCursor: null, total: 1 })),
    reply: vi.fn(), addStewardCaseNote: vi.fn(), listScheduled: vi.fn(async () => []), listContactNotes: vi.fn(async () => []) };
  signOutSafely.mockClear();
  model.named = null;
});
afterEach(() => {
  model.backend.state.loader?.dispose(); model.live?.loader.dispose(); model.backend.client.from = originalFrom;
  cleanup(); clearDeviceParityState(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/");
});

const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 5; i += 1) await act(pause); };
const question = (lang) => screen.queryAllByRole("dialog", { name: catalogue[lang]["leave.title"].replace("{list}", catalogue[lang]["leave.message"]) });
const conversation = () => screen.queryByRole("dialog", { name: "Renata Cole" });
const say = async (lang, key) => { fireEvent.click(within(question(lang)[0]).getByRole("button", { name: catalogue[lang][key] })); await settle(); };

async function typedReply(lang, before = null) {
  model.live = offlineBackend(2, { userId: "model-a" });
  const roles = ["steward", "advisor"];
  model.backend.state.profiles = { "model-a": { id: "model-a", full_name: "Model Person", first_name: "Model", initials: "MP", language: lang, chapter_id: "chapter-model" } };
  Object.assign(model.backend.state.rows, {
    "table:member_roles": roles.map((role) => ({ role })),
    "rpc:get_my_chapter_memberships": [{ chapterId: "chapter-model", organizationId: "org-model", selected: true, status: "active", roles, organizationRoles: ["advisor"], chapterRoles: ["steward"] }],
  });
  applyDeviceParityState("app.selectedStaffHat", "steward");
  window.history.replaceState({}, "", "/m/messages");
  render(<App />);
  await waitFor(() => expect(document.querySelector(".desktop-rail")).not.toBeNull(), WAIT);
  await settle();
  await act(async () => { window.history.pushState({}, "", "/m/steward/messages"); window.dispatchEvent(new PopStateEvent("popstate", { state: {} })); await pause(); });
  await before?.();
  const box = await openReply();
  fireEvent.change(box, { target: { value: REPLY } });
  box.focus();
  return box;
}

async function openReply() {
  fireEvent.click((await screen.findAllByRole("button", { name: /Renata Cole/ }, WAIT))[0]);
  return waitFor(() => {
    const field = conversation()?.querySelector('textarea[name="message"]');
    expect(field).toBeTruthy();
    return field;
  }, WAIT);
}

const rail = async (path) => {
  fireEvent.click(await waitFor(() => { const link = document.querySelector(`.desktop-rail a[href^="${path}"]`); if (!link) throw new Error("no link"); return link; }));
};
const hatMenu = async () => {
  if (!document.querySelector(".desktop-rail__hat-menu")) fireEvent.click(document.querySelector(".desktop-rail__hat, .desktop-rail [aria-haspopup=menu]"));
  fireEvent.click(await waitFor(() => {
    const item = [...document.querySelectorAll("[role=menuitem], [role=menuitemradio]")].find((node) => /Advisor|Asesor/.test(node.textContent));
    if (!item) throw new Error("no hat");
    return item;
  }));
};
const profile = async () => {
  if (!document.querySelector(".profile-account-menu")) fireEvent.click([...document.querySelectorAll("button")].find((node) => /Model Person/.test(node.textContent + (node.getAttribute("aria-label") ?? ""))));
  fireEvent.click(await waitFor(() => { const out = [...document.querySelectorAll(".profile-account-menu button")].find((node) => /Sign out|Cerrar sesi/.test(node.textContent)); if (!out) throw new Error("no sign out"); return out; }));
};

describe.each(["en", "es"])("a typed reply on the Steward desk (%s)", (lang) => {
  const remove = () => screen.queryByRole("button", { name: lang === "en" ? "Remove attached item" : "Quitar elemento adjunto" });
  const attach = async () => {
    fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Attach a task or form" : "Adjuntar una tarea o formulario" }));
    fireEvent.click(await screen.findByRole("button", { name: /Issue checklist/ }));
    expect(remove()).toBeVisible();
  };
  const send = async (box) => {
    await act(async () => { fireEvent.submit(box.form); });
    await waitFor(() => expect(box).toHaveAttribute("data-sending", "false"));
  };
  const unanswered = async (kind) => {
    const item = { kind, id: kind + "-a", title: "Issue checklist", status: kind === "form" ? "submitted" : "open" };
    model.named = {
      scopeKey: "steward-a", cards: async () => ({ cards: [] }), items: async () => ({ items: [item], nextCursor: null }),
      send: vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue({ message: { id: "named-reply", sender_kind: "steward" } }),
    };
    model.stewardApi.reply.mockResolvedValue({ practice: true });
    const box = await typedReply(lang);
    await attach();
    await send(box);
    expect(model.named.send).toHaveBeenCalledWith(expect.objectContaining({ item, body: REPLY, operationId: expect.any(String) }));
    return box;
  };

  it.each([
    ["Back", () => window.history.back(), "/m/messages", "task"],
    ["another page of the desk", () => rail("/m/steward/requests"), "/m/steward/requests", "form"],
  ])("%s keeps the reply without asking and restores it on return", { timeout: 60000 }, async (_name, leave, path, kind) => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const box = await unanswered(kind);
    await leave();
    await settle();
    expect(question(lang)).toHaveLength(0);
    await waitFor(() => expect(window.location.pathname).toBe(path), WAIT);
    await waitFor(() => expect(conversation()).toBeNull(), WAIT);
    expect(box.isConnected).toBe(false);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    expect(document.querySelector(".leave-question")).toBeNull();
    expect(readActingHat()?.hat).toBe("steward");
    await rail("/m/steward/messages");
    await waitFor(() => expect(window.location.pathname).toBe("/m/steward/messages"), WAIT);
    const restored = await openReply();
    expect(restored).toHaveValue(REPLY);
    expect(remove()).toBeVisible();
    await send(restored);
    expect(model.named.send.mock.calls[1]).toEqual(model.named.send.mock.calls[0]);
    expect(restored).toHaveValue("");
    expect(remove()).toBeNull();
    expect(model.stewardApi.reply).not.toHaveBeenCalled();
    await attach();
    fireEvent.change(restored, { target: { value: REPLY } });
    await send(restored);
    expect(model.named.send.mock.calls[2][0].operationId).not.toBe(model.named.send.mock.calls[0][0].operationId);
    expect(document.querySelector(".leave-question")).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("a late Put back cannot revive a reply discarded from the restored notice", { timeout: 60000 }, async () => {
    const row = { id: "sched-9", sender_kind: "steward", body: "Archive words", status: "cancelled", scheduled_for: "2099-09-18T12:00:00Z" };
    const read = Promise.withResolvers();
    model.stewardApi.listCancelledScheduled = vi.fn().mockResolvedValue([row]);
    const first = await unanswered("form");
    await rail("/m/steward/requests");
    await waitFor(() => expect(first).not.toBeInTheDocument());
    await rail("/m/steward/messages");
    const box = await openReply();
    expect(box).toHaveValue(REPLY);
    expect(remove()).toBeVisible();
    model.stewardApi.listCancelledScheduled.mockReturnValueOnce(read.promise);
    fireEvent.click(document.querySelector("details.steward-cancelled summary"));
    fireEvent.click(await screen.findByRole("button", { name: catalogue[lang]["steward.cancelledScheduledPutBack"] }));
    expect(model.stewardApi.listCancelledScheduled.mock.results.at(-1).value).toBe(read.promise);
    fireEvent.click(await screen.findByRole("button", { name: catalogue[lang]["leave.discardText"] }));
    await waitFor(() => expect(question(lang)).toHaveLength(1));
    await say(lang, "leave.discard");
    expect(box).toHaveValue("");
    expect(remove()).toBeNull();
    await act(async () => read.resolve([row]));
    expect.soft(box).toHaveValue("");
    expect.soft(remove()).toBeNull();
    fireEvent.change(box, { target: { value: "Different message" } });
    await send(box);
    expect(model.stewardApi.reply).toHaveBeenCalledWith("thread-1", "Different message", expect.any(String));
    expect(model.named.send).toHaveBeenCalledOnce();
  });

  it.each(["form", "task"])("restored notice keeps on Cancel and discards the whole %s reply", { timeout: 60000 }, async (kind) => {
    const first = await unanswered(kind);
    await rail("/m/steward/requests");
    await settle();
    expect(question(lang)).toHaveLength(0);
    await waitFor(() => expect(first).not.toBeInTheDocument());
    await rail("/m/steward/messages");
    let box = await openReply();
    const discard = async (action) => {
      const button = await screen.findByRole("button", { name: catalogue[lang]["leave.discardText"] });
      expect(button.closest("[inert]")).toBeNull();
      fireEvent.click(button);
      await waitFor(() => expect(question(lang)).toHaveLength(1));
      await say(lang, action);
    };
    await discard("confirmAction.cancel");
    expect(box).toHaveValue(REPLY);
    expect(remove()).toBeVisible();
    model.named.send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await send(box);
    const [attempt, retry] = model.named.send.mock.calls;
    expect(retry).toEqual(attempt);
    // Sending withdraws the discard offer. Restore the failed retry again.
    await rail("/m/steward/requests");
    await waitFor(() => expect(box).not.toBeInTheDocument());
    await rail("/m/steward/messages");
    box = await openReply();
    await discard("leave.discard");
    expect(box).toHaveValue("");
    expect(remove()).toBeNull();
    fireEvent.change(box, { target: { value: "Different message" } });
    await send(box);
    expect(model.named.send).toHaveBeenCalledTimes(2);
    expect(model.stewardApi.reply).toHaveBeenCalledWith("thread-1", "Different message", expect.any(String));
    expect(remove()).toBeNull();
    await attach();
    fireEvent.change(box, { target: { value: REPLY } });
    await send(box);
    const again = model.named.send.mock.calls[2][0];
    expect(again).toEqual({ ...attempt[0], operationId: expect.any(String) });
    expect(again.operationId).not.toBe(attempt[0].operationId);
  });

  it.each([
    ["another hat", hatMenu, () => expect(readActingHat()?.hat).toBe("advisor")],
    ["Sign out", profile, () => expect(signOutSafely).toHaveBeenCalledTimes(1)],
  ])("%s asks once, stays on Cancel, and goes on when agreed", { timeout: 60000 }, async (_name, leave, gone) => {
    // A browser told to stop showing this site's boxes answers "no" at once.
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const box = await unanswered("form");
    await leave();
    await waitFor(() => expect(question(lang)).toHaveLength(1), WAIT);
    await say(lang, "confirmAction.cancel");
    expect(question(lang)).toHaveLength(0);
    expect(window.location.pathname).toBe("/m/steward/messages");
    expect(readActingHat()?.hat).toBe("steward");
    expect(signOutSafely).not.toHaveBeenCalled();
    // Cancel returns to Profile; close it before using the reply underneath.
    const profileDialog = document.querySelector(".profile-account-menu")?.closest('[role="dialog"]');
    if (profileDialog) fireEvent.click(within(profileDialog).getByRole("button", { name: /^(Close|Cerrar)$/, hidden: true }));
    expect(box.isConnected).toBe(true);
    expect(box).toHaveValue(REPLY);
    await waitFor(() => expect(remove()).toBeVisible());
    model.named.send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await send(box);
    expect(model.named.send.mock.calls[1]).toEqual(model.named.send.mock.calls[0]);
    await leave();
    await waitFor(() => expect(question(lang)).toHaveLength(1), WAIT);
    await say(lang, "leave.discard");
    await waitFor(gone, WAIT);
    await waitFor(() => expect(conversation()).toBeNull(), WAIT);
    expect(question(lang)).toHaveLength(0);
    expect(confirm).not.toHaveBeenCalled();
  });
});

// Compass stands beside the desk with a plan of its own: the plan asks, by both
// names, and its yes closes the conversation window too.
it("asks one question for an unsaved plan and a typed reply", { timeout: 60000 }, async () => {
  const rpc = model.backend.client.rpc;
  vi.spyOn(model.backend.client, "rpc").mockImplementation(async (name, args) => (
    ["steward_action_plans", "steward_former_chapter_plans"].includes(name) ? { data: { plans: [], id: null }, error: null } : rpc.call(model.backend.client, name, args)));
  // The keeper and Compass can register in either order. Both must be named.
  const askToSwitch = async () => {
    await hatMenu();
    const dialog = await screen.findByRole("dialog", { name: /^Discard/ }, WAIT);
    expect(dialog).toHaveAccessibleName(/^Discard unsaved changes to (your new plan and your message|your message and your new plan)\?$/);
    return within(dialog);
  };
  const box = await typedReply("en", async () => {
    fireEvent.click(document.querySelector(".desktop-rail .desktop-rail__ainame").closest("button"));
    await screen.findByRole("dialog", { name: "Union Ground Guide" }, WAIT);
    fireEvent.click(await screen.findByRole("button", { name: "Open the full Guide page" }));
    fireEvent.click(await screen.findByRole("button", { name: "Plan an action" }));
    fireEvent.change(document.querySelector(".action-planner textarea"), { target: { value: "Ask nights" } });
    fireEvent.click(screen.getByRole("button", { name: "Back to Guide" }));
    fireEvent.click(document.querySelector(".assistant__tools button")); // back to quick chat
    await settle();
  });
  fireEvent.click((await askToSwitch()).getByRole("button", { name: "Cancel" }));
  await settle();
  expect(screen.queryAllByRole("dialog", { name: /^Discard/ })).toHaveLength(0);
  expect(box.isConnected).toBe(true);
  expect(box).toHaveValue(REPLY);
  expect(readActingHat()?.hat).toBe("steward");
  fireEvent.click((await askToSwitch()).getByRole("button", { name: "Discard changes" }));
  await waitFor(() => expect(readActingHat()?.hat).toBe("advisor"), WAIT);
  await waitFor(() => expect(conversation()).toBeNull(), WAIT);
  expect(screen.queryAllByRole("dialog", { name: /^Discard/ })).toHaveLength(0);
});
