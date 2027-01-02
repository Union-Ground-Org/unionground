// #13932 (website, Compass "Our numbers"): a staff figures question belongs
// to the scope it was asked in: backend, session, organization, chapter, worn
// hat and the hat's figures permission. These mount the real App, Assistant
// panel and guide client with a local database double and a local /api/guide;
// no hosted service, model or real question is used.
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { applyDeviceParityState } from "../src/lib/deviceParity.js";
import { t } from "../src/lib/i18n.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  const harness = createMemberBackendHarness();
  harness.membershipRows = (selected) => [
    { chapterId: "a", organizationId: "org-a", name: "Alder Chapter", selected: selected === "a", roles: ["coordinator"], organizationRoles: ["coordinator"] },
    // Same organization, a chapter where this person holds no staff role.
    { chapterId: "b", organizationId: "org-a", name: "Birch Chapter", selected: selected === "b", roles: [], organizationRoles: [] },
    // Another organization where the person is also a coordinator.
    { chapterId: "c", organizationId: "org-c", name: "Cedar Chapter", selected: selected === "c", roles: ["coordinator"], organizationRoles: ["coordinator"] },
    // Same organization and role, another chapter.
    { chapterId: "d", organizationId: "org-a", name: "Dogwood Chapter", selected: selected === "d", roles: ["coordinator"], organizationRoles: ["coordinator"] },
  ];
  const originalRpc = harness.client.rpc;
  harness.client.rpc = async (name, args) => {
    if (name === "save_member_guide_exchange") {
      // The double keeps what was saved, so a later history read shows it.
      const rows = harness.state.rows;
      const id = args.p_thread_id || "saved-thread";
      const n = (rows["table:member_guide_messages"] ?? []).length;
      const at = (k) => new Date(Date.UTC(2026, 11, 12, 12, 0, n + k)).toISOString();
      rows["table:member_guide_threads"] = [{ id, title: args.p_question.slice(0, 120), created_at: at(0), updated_at: at(1) },
        ...(rows["table:member_guide_threads"] ?? []).filter((row) => row.id !== id)];
      rows["table:member_guide_messages"] = [...(rows["table:member_guide_messages"] ?? []),
        { id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, thread_id: id, role: "user", body: args.p_question, sources: null, created_at: at(0) },
        { id: `00000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`, thread_id: id, role: "assistant", body: args.p_answer, sources: args.p_sources, created_at: at(1) }];
      rows["rpc:save_member_guide_exchange"] = id;
      return originalRpc(name, args);
    }
    if (name !== "switch_my_chapter") return originalRpc(name, args);
    harness.state.chapter = args.p_chapter_id;
    harness.state.rows["rpc:get_my_chapter_memberships"] = harness.membershipRows(args.p_chapter_id);
    return { data: { chapterId: args.p_chapter_id }, error: null };
  };
  return harness;
});
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(),
  get appBackendKind() { return backend.state.backendKind ?? "live"; },
  hasAppBackend: true, appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));
vi.mock("../src/lib/memberSessionLoader.js", async (original) => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(client, user, options) {
    let loader;
    const scoped = backend.scopedClient(user, () => loader);
    const from = scoped.from;
    scoped.from = (table) => {
      if (table !== "member_profiles") return from(table);
      const profile = { id: user.id, first_name: "Model", full_name: "Model Coordinator", language: backend.state.rows.profileLanguage ?? "en", chapter_id: backend.state.chapter };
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
// The page under the panel is presentation only; the shell, rail, chapter
// flyout, Compass panel and loader stay real.
vi.mock("../src/views/ProductHubView.jsx", () => ({ ProductHubView: ({ data }) => <h1>Organize campaign {data.member.chapterId}</h1> }));

const STAFF_DATA_SWITCH = "features.ai_assistant.staff_data_answers";
function baseRows(lang = "en") {
  return {
    "table:member_roles": [{ role: "coordinator" }],
    "table:chapters": [{ id: "a", name: "Alder Chapter" }, { id: "b", name: "Birch Chapter" }, { id: "c", name: "Cedar Chapter" }, { id: "d", name: "Dogwood Chapter" }],
    "rpc:get_my_chapter_memberships": backend.membershipRows("a"),
    "rpc:get_member_organization_configuration": { regionalFormats: { country: "US" }, switches: { [STAFF_DATA_SWITCH]: true } },
    "table:member_guide_threads": [],
    "table:member_guide_messages": [],
    "rpc:save_member_guide_exchange": "saved-thread",
    profileLanguage: lang,
  };
}

// /api/guide double. Each request waits until the test answers it.
function createGuideTransport() {
  const transport = { requests: [] };
  transport.fetch = async (url, init) => {
    if (url !== "/api/guide") throw new Error(`unexpected request ${url}`);
    const body = JSON.parse(init.body);
    if (body.mode === "suggestion_check") return new Response(JSON.stringify({ grounded: [] }), { status: 200 });
    return new Promise((resolve) => {
      transport.requests.push({ body, respond: (status, payload) => resolve(new Response(JSON.stringify(payload), { status })) });
    });
  };
  return transport;
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
async function flush(work = () => {}) { await act(async () => { await work(); await pause(); }); }
async function wearHat(hat) {
  await act(async () => { applyDeviceParityState("app.selectedStaffHat", hat); await pause(); });
}
async function openCompass() {
  const opener = await waitFor(() => {
    const button = document.querySelector(".desktop-rail .desktop-rail__ainame")?.closest("button");
    if (!button) throw new Error("no Compass opener");
    return button;
  });
  fireEvent.click(opener);
  return screen.findByRole("dialog", { name: "Union Ground Guide" });
}
const composer = (dialog, lang) => within(dialog).getByRole("textbox", { name: t(lang, "compass.askAria") });
async function askFigures(dialog, lang, question) {
  const toggle = await within(dialog).findByRole("button", { name: t(lang, "compass.numbers.toggle") });
  if (toggle.getAttribute("aria-pressed") !== "true") fireEvent.click(toggle);
  fireEvent.change(composer(dialog, lang), { target: { value: question } });
  fireEvent.click(within(dialog).getByRole("button", { name: t(lang, "guide.send") }));
}
// The real desktop chapter flyout and live chapter switch.
async function switchChapter(name, lang) {
  const trigger = await waitFor(() => {
    const node = document.getElementById("chapter-flyout-trigger");
    if (!node) throw new Error("no chapter trigger");
    return node;
  });
  fireEvent.click(trigger);
  const flyout = await screen.findByRole("navigation", { name: t(lang, "chapterRail.landmark") });
  const choice = await within(flyout).findByRole("button", { name: new RegExp(`^${t(lang, "chapterRail.open", { name })}\\b`) });
  await act(async () => { fireEvent.click(choice); await pause(); });
}

let guide;
beforeEach(() => {
  // Any mode but "test" runs the live shell rather than the fixture demo.
  vi.stubEnv("MODE", "staff-figures-model");
  guide = createGuideTransport();
  vi.stubGlobal("fetch", vi.fn(guide.fetch));
  const desktop = (query) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  vi.stubGlobal("matchMedia", desktop);
  window.matchMedia = desktop;
  localStorage.clear(); sessionStorage.clear(); window.scrollTo = vi.fn();
  window.history.replaceState({}, "", "/m");
  Object.assign(backend.state, {
    backendKind: "live",
    session: { user: backend.user("model-a"), access_token: "model-token" },
    chapter: "a", loader: null, pending: [], operations: [], hold: false, holdResource: null, fail: null, errors: null,
    subscribers: [], namedSubscribers: {}, feeds: [], liveSequences: new Map(),
    rows: baseRows("en"),
  });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const saves = () => backend.state.operations.filter((op) => op.resource === "rpc:save_member_guide_exchange");
const toastText = () => [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | ");

async function mountCoordinator(lang = "en") {
  backend.state.rows = baseRows(lang);
  render(<App />);
  const dialog = await openCompass();
  await wearHat("coordinator");
  await within(dialog).findByRole("button", { name: t(lang, "compass.numbers.toggle") });
  return dialog;
}

const answer = (text) => ({ answer: text, sources: [], figures: { topics: ["caseload"] }, meta: { model: "model", usage: { total_tokens: 1 } } });
const guideReads = () => backend.state.operations.filter((op) => op.resource === "table:member_guide_messages").length;
const alertText = (dialog) => within(dialog).queryAllByRole("alert").map((node) => node.textContent).join(" | ");
// The figures Try again sits inside the alert that names the failed answer;
// the history panel's own Try again is a different control.
const retryButton = (dialog, lang) => within(dialog).queryAllByRole("alert")
  .filter((node) => node.textContent.includes(t(lang, "guide.errorAnswerRetry")))
  .map((node) => within(node).queryByRole("button", { name: t(lang, "app.tryAgain") })).find(Boolean) ?? null;
const savedToast = (lang) => t(lang, "toast.guideReplySaved");

async function scopeRoundTrip(kind, lang = "en") {
  if (kind === "hat") { await wearHat("member"); await wearHat("coordinator"); }
  else if (kind === "chapter") { await switchChapter("Dogwood Chapter", lang); await switchChapter("Alder Chapter", lang); }
  else if (kind === "organization") { await switchChapter("Cedar Chapter", lang); await switchChapter("Alder Chapter", lang); }
  else if (kind === "authority") { await switchChapter("Birch Chapter", lang); await switchChapter("Alder Chapter", lang); }
  else if (kind === "session") {
    await flush(() => { backend.state.session = null; backend.state.auth("SIGNED_OUT", null); });
    await flush(() => { backend.state.session = { user: backend.user("model-a"), access_token: "model-token-2" }; backend.state.auth("SIGNED_IN", backend.state.session); });
  }
  await flush();
}

async function reopenIfClosed(lang, dialog) {
  if (dialog.isConnected) return dialog;
  return openCompass();
}

describe.each(["en", "es"])("Compass Our numbers keeps to its scope (%s)", (lang) => {
  it.each(["hat", "chapter", "organization", "authority"])("a reply that arrives after a %s change and back is not saved, announced or adopted", async (kind) => {
    let dialog = await mountCoordinator(lang);
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await scopeRoundTrip(kind, lang);
    await wearHat("coordinator");
    dialog = await reopenIfClosed(lang, dialog);
    await within(dialog).findByRole("button", { name: t(lang, "compass.numbers.toggle") });
    fireEvent.change(composer(dialog, lang), { target: { value: "A new question typed here" } });
    const readsBefore = guideReads();
    await flush(() => guide.requests[0].respond(200, answer("Open issues: 31.")));
    await flush(); await flush();
    expect(saves()).toHaveLength(0);
    expect(toastText()).not.toContain(savedToast(lang));
    expect(alertText(dialog)).toBe("");
    expect(within(dialog).queryByText("Open issues: 31.")).toBeNull();
    expect(composer(dialog, lang)).toHaveValue("A new question typed here");
    expect(guideReads()).toBe(readsBefore);
  });

  it.each([false, true])("a save already sent before a hat change and back is left alone, with no notice, read-back or adoption (full page %s)", async (fullPage) => {
    const dialog = await mountCoordinator(lang);
    if (fullPage) fireEvent.click(within(dialog).getByRole("button", { name: t(lang, "compass.fullPage") }));
    backend.state.holdResource = "rpc:save_member_guide_exchange";
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await flush(() => guide.requests[0].respond(200, answer("Open issues: 32.")));
    await waitFor(() => expect(backend.state.pending.length).toBe(1));
    await scopeRoundTrip("hat");
    fireEvent.change(composer(dialog, lang), { target: { value: "Still typing" } });
    const readsBefore = guideReads();
    backend.state.holdResource = null;
    await flush(() => backend.state.pending.splice(0).forEach((row) => row.resolve({ data: "saved-thread", error: null })));
    await flush(); await flush();
    // One write was already on its way; it is not undone or repeated.
    expect(saves()).toHaveLength(1);
    expect(toastText()).not.toContain(savedToast(lang));
    expect(guideReads()).toBe(readsBefore);
    expect(composer(dialog, lang)).toHaveValue("Still typing");
    expect(within(dialog).queryByRole("status", { name: "" })?.textContent ?? "").not.toContain(t(lang, "compass.answerReady"));
    expect(alertText(dialog)).toBe("");
  });

  it.each([true, false])("a refresh already sent before a hat change and back ends quietly (refresh succeeds %s)", async (succeeds) => {
    const dialog = await mountCoordinator(lang);
    backend.state.holdResource = "rpc:save_member_guide_exchange";
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await flush(() => guide.requests[0].respond(200, answer("Open issues: 39.")));
    await waitFor(() => expect(backend.state.pending.length).toBe(1));
    // The save lands; its own refresh (the shell resources every write
    // re-reads, notifications among them) is held in flight.
    backend.state.holdResource = "table:member_notifications";
    await flush(() => backend.state.pending.splice(0).forEach((row) => row.resolve({ data: "saved-thread", error: null })));
    await waitFor(() => expect(backend.state.pending.some((row) => row.resource === "table:member_notifications")).toBe(true));
    expect(toastText()).not.toContain(savedToast(lang));
    await scopeRoundTrip("hat", lang);
    fireEvent.change(composer(dialog, lang), { target: { value: "Typed while it read" } });
    const held = backend.state.pending.splice(0);
    backend.state.holdResource = null;
    const readsBefore = guideReads();
    await flush(() => held.forEach((row) => row.resolve(succeeds ? { data: structuredClone(row.data), error: null } : { data: null, error: { message: "model failure" } })));
    await flush(); await flush();
    expect(saves()).toHaveLength(1);
    expect(toastText()).not.toContain(savedToast(lang));
    expect(guideReads()).toBe(readsBefore);
    expect(alertText(dialog)).not.toContain(t(lang, "guide.errorAnswerRetry"));
    expect(composer(dialog, lang)).toHaveValue("Typed while it read");
  });

  it.each([
    ["a service failure", 503, { code: "governance_unavailable", error: "Union Ground Guide is unavailable right now." }],
    ["a role limit", 429, { code: "role_rate_limit", error: "limit" }],
    ["a staff refusal", 403, { code: "staff_required", error: "staff" }],
  ])("%s that arrives after a hat change and back shows nothing", async (_label, status, payload) => {
    const dialog = await mountCoordinator(lang);
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await scopeRoundTrip("hat");
    await flush(() => guide.requests[0].respond(status, payload));
    await flush();
    expect(alertText(dialog)).toBe("");
    expect(toastText()).toBe("");
    expect(retryButton(dialog, lang)).toBeNull();
    expect(composer(dialog, lang)).toHaveValue("How many open cases do we have?");
  });

  it("a read failure in the same scope keeps the question and offers one deliberate Try again", async () => {
    const dialog = await mountCoordinator(lang);
    const question = lang === "es" ? "¿Cuál es nuestra tasa de resolución?" : "What is our resolution rate?";
    await askFigures(dialog, lang, question);
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await flush(() => guide.requests[0].respond(503, { code: "governance_unavailable", error: "Compass is unavailable right now." }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(t(lang, "guide.errorAnswerRetry"));
    expect(composer(dialog, lang)).toHaveValue(question);
    expect(saves()).toHaveLength(0);
    // Nothing is asked again on its own.
    await flush(); await flush();
    expect(guide.requests).toHaveLength(1);
    const retry = retryButton(dialog, lang);
    expect(retry).toBeInTheDocument();
    fireEvent.click(retry);
    fireEvent.click(retry);
    fireEvent.click(within(dialog).getByRole("button", { name: t(lang, "guide.send") }));
    await waitFor(() => expect(guide.requests).toHaveLength(2));
    await flush();
    expect(guide.requests).toHaveLength(2);
    expect(guide.requests[1].body).toMatchObject({ mode: "staff_data", question });
    expect(retryButton(dialog, lang)).toBeNull();
    const reply = lang === "es" ? "Porcentaje resuelto: 50%." : "Resolved share: 50%.";
    await flush(() => guide.requests[1].respond(200, { ...answer(reply), figures: { topics: ["outcomes"] } }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(await within(dialog).findByText(reply)).toBeInTheDocument();
    expect(composer(dialog, lang)).toHaveValue("");
  });

  it.each([
    [503, { code: "compass_paused", error: "paused" }, "compass.pausedNotice"],
    [403, { code: "feature_disabled", error: "off" }, "compass.numbers.feature_disabled"],
    [400, { code: "no_data_topic", error: "no topic" }, "compass.numbers.no_data_topic"],
    [429, { code: "shared_rate_limit", error: "limit" }, "inbox.compassBriefFailure.sharedLimit"],
  ])("an authoritative %s answer in the same scope reads as before, with no Try again", async (status, payload, key) => {
    const dialog = await mountCoordinator(lang);
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await flush(() => guide.requests[0].respond(status, payload));
    expect(await within(dialog).findByText(t(lang, key))).toBeInTheDocument();
    expect(retryButton(dialog, lang)).toBeNull();
  });

  it("a confirmed save whose read-back fails keeps the answer and says it was saved", async () => {
    const dialog = await mountCoordinator(lang);
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    backend.state.fail = "table:member_guide_messages";
    await flush(() => guide.requests[0].respond(200, answer("Open issues: 35.")));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(await within(dialog).findByText("Open issues: 35.")).toBeInTheDocument();
    await waitFor(() => expect(toastText()).toContain(savedToast(lang)));
    // The failed read-back is named as a history failure, never as a failed answer.
    expect(await within(dialog).findByText(t(lang, "guide.historyFailed"))).toBeInTheDocument();
    expect(alertText(dialog)).not.toContain(t(lang, "guide.errorAnswerRetry"));
    expect(retryButton(dialog, lang)).toBeNull();
  });

  it("the server's fixed no-figures reply is shown and saved in the person's language", async () => {
    const dialog = await mountCoordinator(lang);
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await flush(() => guide.requests[0].respond(200, {
      code: "no_figures",
      answer: "None of those figures are available to you right now. Ask an administrator if you expected to see them.",
      sources: [], figures: { topics: ["caseload"] }, meta: { model: "data-gate", usage: null },
    }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0].data).toBe("saved-thread");
    expect(backend.state.rows["table:member_guide_messages"].at(-1).body).toBe(t(lang, "compass.numbers.no_figures"));
    expect(await within(dialog).findByText(t(lang, "compass.numbers.no_figures"))).toBeInTheDocument();
  });

  it("an ordinary question is unchanged by a hat change and back", async () => {
    const dialog = await mountCoordinator(lang);
    fireEvent.change(composer(dialog, lang), { target: { value: "What can we ask for in a first contract?" } });
    fireEvent.click(within(dialog).getByRole("button", { name: t(lang, "guide.send") }));
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    expect(guide.requests[0].body).toEqual({ question: "What can we ask for in a first contract?" });
    await scopeRoundTrip("hat");
    await flush(() => guide.requests[0].respond(200, { answer: "Article 12 covers overtime.", sources: [{ id: "kb-1", title: "Article 12" }] }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(await within(dialog).findByText("Article 12 covers overtime.")).toBeInTheDocument();
  });

  it("a failed save is reported without Try again and is never sent again on its own", async () => {
    const dialog = await mountCoordinator(lang);
    backend.state.fail = "rpc:save_member_guide_exchange";
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await flush(() => guide.requests[0].respond(200, answer("Open issues: 34.")));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(t(lang, "guide.errorAnswerRetry"));
    await flush(); await flush();
    expect(saves()).toHaveLength(1);
    expect(guide.requests).toHaveLength(1);
    expect(retryButton(dialog, lang)).toBeNull();
    expect(composer(dialog, lang)).toHaveValue("How many open cases do we have?");
  });

  it("a Try again from an earlier scope is withdrawn and cannot ask", async () => {
    const dialog = await mountCoordinator(lang);
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await flush(() => guide.requests[0].respond(503, { code: "governance_unavailable", error: "x" }));
    await waitFor(() => expect(retryButton(dialog, lang)).toBeInTheDocument());
    await scopeRoundTrip("hat");
    expect(retryButton(dialog, lang)).toBeNull();
    expect(alertText(dialog)).toBe("");
    expect(guide.requests).toHaveLength(1);
    expect(composer(dialog, lang)).toHaveValue("How many open cases do we have?");
  });
});

describe("Compass Our numbers keeps to its session", () => {
  it("a reply after the person signs out and back in is not saved", async () => {
    const dialog = await mountCoordinator("en");
    await askFigures(dialog, "en", "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await scopeRoundTrip("session");
    await flush(() => guide.requests[0].respond(200, answer("Open issues: 36.")));
    await flush(); await flush();
    expect(saves()).toHaveLength(0);
    expect(screen.queryByText("Open issues: 36.")).toBeNull();
  });
});

describe.each(["en", "es"])("SAMPLE Our numbers keeps to its scope (%s)", (lang) => {
  beforeEach(() => { backend.state.backendKind = "sample"; });

  it("a reply after a hat change and back is not added to the unsaved conversation", async () => {
    const dialog = await mountCoordinator(lang);
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await scopeRoundTrip("hat");
    fireEvent.change(composer(dialog, lang), { target: { value: "Typed after the change" } });
    await flush(() => guide.requests[0].respond(200, answer("Open issues: 37.")));
    await flush(); await flush();
    expect(within(dialog).queryByText("Open issues: 37.")).toBeNull();
    expect(composer(dialog, lang)).toHaveValue("Typed after the change");
    expect(toastText()).toBe("");
    expect(saves()).toHaveLength(0);
  });

  it("a reply in the same scope is shown and not saved", async () => {
    const dialog = await mountCoordinator(lang);
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await flush(() => guide.requests[0].respond(200, answer("Open issues: 38.")));
    expect(await within(dialog).findByText("Open issues: 38.")).toBeInTheDocument();
    expect(saves()).toHaveLength(0);
    expect(composer(dialog, lang)).toHaveValue("");
  });

  it("a read failure in the same scope offers Try again, and a stale one shows nothing", async () => {
    const dialog = await mountCoordinator(lang);
    await askFigures(dialog, lang, "How many open cases do we have?");
    await waitFor(() => expect(guide.requests).toHaveLength(1));
    await flush(() => guide.requests[0].respond(503, { code: "governance_unavailable", error: "x" }));
    await waitFor(() => expect(retryButton(dialog, lang)).toBeInTheDocument());
    fireEvent.click(retryButton(dialog, lang));
    await waitFor(() => expect(guide.requests).toHaveLength(2));
    await scopeRoundTrip("hat");
    await flush(() => guide.requests[1].respond(503, { code: "governance_unavailable", error: "x" }));
    await flush();
    expect(alertText(dialog)).toBe("");
    expect(retryButton(dialog, lang)).toBeNull();
  });
});
