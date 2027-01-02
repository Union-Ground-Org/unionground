import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { t } from "../src/lib/i18n.js";
import { applyDeviceParityState } from "../src/lib/deviceParity.js";
import { turnOnKeyboardShortcuts } from "./helpers/keyboardShortcuts.js";
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return createMemberBackendHarness();
});
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));

// The model member has no organization, so the shell would never read a clock.
// A real one answers that group zones are held; a typed time needs that (#9446).
vi.mock("../src/lib/groupTimeZones.js", async (original) => ({
  ...await original(), useGroupTimeZonesState: () => ({ zones: { released: false }, ready: true }),
}));

const thread = /Fictional topic/;
const timestamp = "2026-08-12T19:30:00.000Z";
const postInserts = [];

beforeEach(() => {
  postInserts.length = 0;
  const from = backend.client.from;
  vi.spyOn(backend.client, "from").mockImplementation((table) => {
    const query = from(table);
    let writing = false, single = false, legacyCase = false;
    const wrapped = new Proxy(query, { get(target, key) {
      if (key === "then") return (resolve, reject) => {
        if (legacyCase) return resolve({ data: null, error: { code: "42501", message: "private detail" } });
        if (writing && table === "chapter_thread_posts") postInserts.push(true);
        // One row, as the real client answers maybeSingle(); the shared
        // harness answers the list.
        return target.then((answer) => resolve(single && Array.isArray(answer?.data) ? { ...answer, data: answer.data[0] ?? null } : answer), reject);
      };
      return (...args) => {
        if (key === "select" && table === "member_intake_reports") legacyCase = args[0]?.includes("case_id");
        if (key === "insert") writing = true;
        if (key === "maybeSingle") single = true;
        const result = target[key](...args);
        return result === target ? wrapped : result;
      };
    } });
    return wrapped;
  });
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
  localStorage.clear();
  sessionStorage.clear();
  window.scrollTo = vi.fn();
  window.history.replaceState({}, "", "/m/organize/organize?shell=classic");
  Object.assign(backend.state, {
    session: { user: backend.user("model-a"), access_token: "model-token" },
    loader: null, pending: [], operations: [], subscribers: [], namedSubscribers: {},
    feeds: [], liveSequences: new Map(), fail: null, errors: {},
    rows: {
      "table:member_roles": [{ role: "steward" }],
      "table:chapter_spaces": [{ id: "space-1", name: "Fictional space", description: "", visibility: "chapter" }],
      "table:chapter_threads": [{ id: "thread-1", space_id: "space-1", title: "Fictional topic", kind: "issue", status: "open" }],
      "rpc:list_intake_report_cases": [],
      "table:member_intake_reports": [{ id: "intake-1", title: "Fictional report", category: "workplace", details: "Fixture", status: "new" }],
      "table:chapter_documents": [{ id: "doc-1", title: "Fictional document", document_type: "member_resource", status: "draft", version: 1, body: "Fixture" }],
      "table:member_kb_articles": [{ id: "article-1", chapter_id: "chapter-model", title: "Fictional source", article_ref: "TEST", kind: "contract", status: "draft", body: "Fixture" }],
      "table:chapter_records": [{ id: "record-1", title: "Fictional record", record_type: "minutes", body: "Fixture", occurred_at: timestamp }],
      "rpc:list_verified_partner_chapters": [{ chapter_id: "chapter-partner", id: "partner-1", name: "Fictional partner", city: null, state: null, affiliation: null }],
    },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const lostResponse = { message: "Failed to fetch" };

it("retries both intake reads after the old table loses its case column before the new call is available", async () => {
  const table = "table:member_intake_reports";
  const links = "rpc:list_intake_report_cases";
  backend.state.errors[links] = { code: "PGRST202", message: "missing call" };
  render(<App />);
  // The first page of this file is drawn cold, which can take longer than a second.
  fireEvent.click(await screen.findByRole("link", { name: "Be heard" }, { timeout: 5000 }));
  const failure = await screen.findByText(t("en", "app.loadFailed"));
  expect(screen.queryByText(t("en", "hub.emptyIntake"))).toBeNull();
  expect(screen.getByRole("button", { name: "Report or ask" })).toBeEnabled();
  expect(document.body).not.toHaveTextContent("private detail");
  const before = backend.state.operations.length;
  backend.state.errors = {};
  fireEvent.click(within(failure.closest('[role="alert"]')).getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Fictional report")).toBeVisible();
  expect(backend.state.operations.slice(before).map(op => op.resource)).toEqual(expect.arrayContaining([table, links]));
});

it.each(["Convert to issue", "Convert to task"])("answers %s on a report that is already handled with words for an ordinary reason, and names no issue", async (action) => {
  // The database gives this same answer for a task, a topic and a case that is not shown.
  backend.state.errors["rpc:convert_member_intake_report"] = { code: "22023", message: "intake report already converted to another target" };
  render(<App />);
  await screen.findByRole("link", { name: "Be heard" }, { timeout: 5000 });
  await act(async () => applyDeviceParityState("app.selectedStaffHat", "steward"));
  fireEvent.click(screen.getByRole("link", { name: "Be heard" }));
  fireEvent.click(await screen.findByRole("button", { name: "Triage report" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByRole("button", { name: action }));
  const said = await dialog.findByRole("alert");
  expect(said).toHaveTextContent("Nothing was created. This report was already handled, or it changed after you opened it.");
  expect(said).not.toHaveTextContent(/Issue|private|hidden|restricted/i);
  expect(t("es", "hub.intake.handled")).not.toMatch(/Asunto|privad|ocult|restring/i);
});

// #16466: search shows no intake report, so the links of reports to their cases may fail; a read it does show may not.
it.each([
  ["the case links of the reports", "rpc:list_intake_report_cases", false], ["the articles", "table:member_kb_articles", true],
])("says that search could not refresh only for a read it shows: %s", async (_what, resource, said) => {
  const stopShortcuts = turnOnKeyboardShortcuts();
  backend.state.rows["table:form_template_registry"] = [{ key: "made_up", version: 1, label_en: "Made-up form", label_es: "Formulario inventado", blurb_en: "", blurb_es: "", icon: "file", points: 0, active: true, sort: 1, field_schema: [] }];
  backend.state.errors[resource] = { code: "42501", message: "private detail" };
  render(<App />);
  fireEvent.click(await screen.findByRole("link", { name: "Be heard" }, { timeout: 5000 }));
  if (!said) await screen.findByText(t("en", "app.loadFailed"));
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const search = within(await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 }));
  fireEvent.change(search.getByRole("combobox"), { target: { value: "Made-up" } });
  if (said) expect(await search.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent("Search results could not refresh.");
  else {
    expect(await search.findByRole("option", { name: /Made-up form/ }, { timeout: 5000 })).toBeVisible();
    expect(search.queryByRole("alert")).toBeNull();
    // The page behind it keeps its own message.
    expect(screen.getByText(t("en", "app.loadFailed"))).toBeInTheDocument();
  }
  stopShortcuts?.();
});

// #17208: a slow case list gets time of its own on Be heard. Search shows no report, so it does not wait for one.
it("finds a new form on a cold search while the reports and their case links are slow", async () => {
  const table = "table:member_intake_reports";
  const links = "rpc:list_intake_report_cases";
  const stopShortcuts = turnOnKeyboardShortcuts();
  window.history.replaceState({}, "", "/m/today?shell=classic");
  backend.state.rows["table:form_template_registry"] = [{ key: "made_up", version: 1, label_en: "Made-up form", label_es: "Formulario inventado", blurb_en: "", blurb_es: "", icon: "file", points: 0, active: true, sort: 1, field_schema: [] }];
  backend.state.holdResource = table;
  render(<App />);
  await screen.findByRole("link", { name: "Home" }, { timeout: 5000 });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const answer = async (resource) => {
    for (const held of backend.state.pending.filter((operation) => operation.resource === resource)) held.resolve({ data: held.data, error: null });
    await act(() => vi.advanceTimersByTimeAsync(0));
  };
  try {
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const search = within(await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 }));
    fireEvent.change(search.getByRole("combobox"), { target: { value: "Made-up" } });
    // The reports answer after 8 seconds and their case links 3 seconds later.
    await act(() => vi.advanceTimersByTimeAsync(8_000));
    backend.state.holdResource = links;
    await answer(table);
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    await answer(links);
    expect(search.queryByRole("alert")).toBeNull();
    expect(search.getByRole("option", { name: /Made-up form/ })).toBeVisible();
  } finally {
    backend.state.holdResource = null;
    vi.useRealTimers();
    stopShortcuts?.();
  }
});

const cases = [
  ["create space", null, ["New space"], "Save", "table:chapter_spaces", { Name: "New fictional space" }],
  ["edit space", null, ["Edit"], "Save", "rpc:update_chapter_space_content"],
  ["create thread", null, ["New thread"], "Create", "table:chapter_threads", { Title: "New fictional topic" }],
  ["reply to thread", null, [thread], "Reply", "table:chapter_thread_posts"],
  ["create task from thread", null, [thread, "Create task from thread"], "Create task", "rpc:create_chapter_task"],
  ["triage report", "Be heard", ["Triage report"], "Save triage", "rpc:triage_member_intake_report"],
  ["convert report", "Be heard", ["Triage report"], "Convert to task", "rpc:convert_member_intake_report"],
  ["create document", "Library", ["New document"], "Save", "rpc:add_chapter_document", { Title: "New fictional document", Content: "Fixture" }],
  ["edit document", "Library", [/Fictional document/, "Edit"], "Save", "rpc:update_chapter_document_content"],
  ["save Compass source", "Library", ["Add Guide source"], "Save draft", "rpc:save_chapter_kb_article", { Title: "New fictional source", "Source reference": "TEST", "Source text": "Fixture" }],
  ["retire Compass source", "Library", [/Fictional source/], "Archive source", "rpc:retire_chapter_kb_article"],
  ["create record", "The record", ["Add to record"], "Save", "table:chapter_records", { Title: "New fictional record", Content: "Fixture", "Date and time": "2026-08-12T15:00" }],
  ["edit record", "The record", ["Edit"], "Save", "rpc:update_chapter_record_content"],
  ["start handshake", "Partners", ["Start handshake"], "Send request", "rpc:request_chapter_handshake", { "Partner organization": "partner-1", Title: "Fictional handshake", Purpose: "Fixture" }],
  ["request governance data", "Data rights", ["New data request"], "Submit", "rpc:submit_chapter_governance_request", { Details: "Fixture" }],
  ["report with a lost response", "Be heard", ["Report or ask"], "Submit", "rpc:send_member_intake_report", { Title: "New fictional report", Details: "Fixture" }, lostResponse],
  ["thread task with a lost response", null, [thread, "Create task from thread"], "Create task", "rpc:create_chapter_task", {}, lostResponse],
  ["report triage with a lost response", "Be heard", ["Triage report"], "Save triage", "rpc:triage_member_intake_report", {}, lostResponse],
  ["report conversion with a lost response", "Be heard", ["Triage report"], "Convert to task", "rpc:convert_member_intake_report", {}, lostResponse],
  ["Compass source save with a lost response", "Library", ["Add Guide source"], "Save draft", "rpc:save_chapter_kb_article", { Title: "New fictional source", "Source reference": "TEST", "Source text": "Fixture" }, lostResponse],
  ["Compass source retirement with a lost response", "Library", [/Fictional source/], "Archive source", "rpc:retire_chapter_kb_article", {}, lostResponse],
  ["space archive with a lost response", null, ["Edit", "Archive"], "Confirm archive", "rpc:update_chapter_space_content", {}, lostResponse],
  ["document republish with a lost response", "Library", [/Fictional document/, "Edit"], "Publish new version", "rpc:update_chapter_document_content", {}, lostResponse],
];

it.each([false, true])("confirms a saved reply and only asks for a reload if more than the known block list failed (threads: %s)", async (threadsFailed) => {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: thread }));
  const form = within(await screen.findByRole("dialog"));
  fireEvent.change(form.getByRole("textbox"), { target: { value: "Fictional reply" } });
  backend.state.fail = "rpc:get_my_channel_blocks";
  if (threadsFailed) backend.state.errors["table:chapter_threads"] = { message: "Threads unavailable" };
  fireEvent.click(form.getByRole("button", { name: "Reply" }));
  const notice = await screen.findByText(/Reply posted/);
  expect(notice.textContent.includes("Refresh to load")).toBe(threadsFailed);
  expect(postInserts).toHaveLength(1);
});

it.each(cases)("announces a failed %s once in the owning dialog", async (name, tab, open, submit, resource, values = {}, responseError) => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  // #14816: only the chapter Admin is offered a two-sided handshake request.
  const hat = name === "start handshake" ? "admin" : "steward";
  backend.state.rows["table:member_roles"] = [{ role: hat }];
  render(<App />);
  await screen.findByRole("link", { name: "Be heard" });
  await act(async () => applyDeviceParityState("app.selectedStaffHat", hat));
  if (tab) fireEvent.click(screen.getByRole("link", { name: tab }));
  for (const label of open) fireEvent.click(await screen.findByRole("button", { name: label, exact: true }));

  const dialog = await screen.findByRole("dialog");
  const form = within(dialog);
  for (const [label, value] of Object.entries(values)) {
    fireEvent.change(form.getByLabelText(label), { target: { value } });
  }
  if (name === "reply to thread") {
    fireEvent.change(form.getByRole("textbox"), { target: { value: "Fictional reply" } });
  }

  const startingOperation = backend.state.operations.length;
  if (responseError) backend.state.errors[resource] = responseError;
  else backend.state.fail = resource;
  fireEvent.click(form.getByRole("button", { name: submit, exact: true }));
  await waitFor(() => {
    // Opening reads and the unread target lookup also read the posts table.
    // Count the reply's insert, while retaining the one owning-dialog alert.
    expect(name === "reply to thread" ? postInserts
      : backend.state.operations.slice(startingOperation).filter((operation) => operation.resource === resource)).toHaveLength(1);
    const alerts = form.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).not.toHaveClass("toast");
    if (responseError) expect(alerts[0]).toHaveTextContent(t("en", name === "report with a lost response" ? "offline.unconfirmedSave" : "offline.unconfirmed"));
  });
});
