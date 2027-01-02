// The topic reply of channel-reply-kept-when-left.test.jsx in the whole website:
// a real send whose answer comes after the topic was left.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { t } from "../src/lib/i18n.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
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

const WORDS = "Fictional reply about the night shift";
const at = "2026-08-12T19:30:00.000Z";

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); endMessageDraftSession(); window.scrollTo = vi.fn(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

describe.each(["en", "es"])("a topic reply without an answer (%s)", (lang) => {
  const copy = (key) => t(lang, key);
  const inserts = [];
  function open() {
    inserts.length = 0;
    vi.stubEnv("MODE", "authenticated-model");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
    window.history.replaceState({}, "", "/m/organize/organize?thread=thread-1");
    localStorage.setItem("ug-language", lang);
    Object.assign(backend.state, {
      session: { user: backend.user("model-a"), access_token: "model-token" },
      loader: null, pending: [], operations: [], subscribers: [], namedSubscribers: {}, feeds: [], liveSequences: new Map(), errors: {},
      profiles: { "model-a": { id: "model-a", first_name: "Model", full_name: "Model Person", initials: "MP", language: lang, chapter_id: "chapter-model" } },
      rows: {
        "table:chapter_spaces": [{ id: "space-1", chapter_id: "chapter-model", name: "Safety", visibility: "chapter", archived_at: null }],
        "table:chapter_threads": [{ id: "thread-1", space_id: "space-1", chapter_id: "chapter-model", title: "Loading dock", kind: "topic", status: "open", created_at: at, updated_at: at }],
        "table:chapter_thread_posts": [],
      },
    });
    const rest = backend.client.from;
    vi.spyOn(backend.client, "from").mockImplementation((table) => {
      const query = rest(table);
      if (table !== "chapter_thread_posts") return query;
      return new Proxy({}, { get: (_target, key) => (key === "insert"
        ? (row) => { const chain = { select: () => chain, single: () => new Promise((resolve) => { inserts.push({ row, lose: () => act(async () => resolve({ data: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" } })) }); }) }; return chain; }
        : query[key]) });
    });
    render(<App />);
  }
  const box = async () => within(await screen.findByRole("dialog", { name: "Loading dock" }, { timeout: 8_000 })).getByRole("textbox", { name: copy("hub.reply") });

  it("keeps its words and its key for the person who comes back", async () => {
    open();
    const field = await box();
    fireEvent.change(field, { target: { value: WORDS } });
    fireEvent.submit(field.closest("form"));
    await waitFor(() => expect(inserts).toHaveLength(1));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Loading dock" })).getByRole("button", { name: copy("dialogs.close") }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Loading dock" })).toBeNull());
    await inserts[0].lose();
    // The one notice left on the page says that the words are still there.
    const said = t(lang, "leave.notSavedAway", { name: copy("leave.message") });
    await waitFor(() => expect([...document.querySelectorAll(".action-toast-host")].map((node) => node.textContent.startsWith(said))).toEqual([true]));
    fireEvent.click(await screen.findByRole("button", { name: /Loading dock/ }));
    expect(await box()).toHaveValue(WORDS);
    fireEvent.submit((await box()).closest("form"));
    await waitFor(() => expect(inserts).toHaveLength(2));
    expect(inserts[1].row).toEqual(inserts[0].row);
  }, 20_000);
});
