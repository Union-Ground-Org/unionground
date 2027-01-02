import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { keepKeyboardShortcutsOn } from "./helpers/keyboardShortcuts.js";

keepKeyboardShortcutsOn();

// Grade of December 24, 2026: under the Grievance coordinator role the top
// bar's Search answered "No results." for a case reference and for a member's
// name, because it looked at pages only.
const backend = vi.hoisted(() => {
  const state = { rows: {}, role: "coordinator" };
  const self = { id: "member-1", first_name: "Model", full_name: "Model Member", initials: "MM", language: "en", chapter_id: "chapter-1" };
  const people = [{ id: "member-2", full_name: "Denise Wright", initials: "DW" }];
  const answer = (data) => Promise.resolve({ data: structuredClone(data), error: null });
  const client = {
    from(table) {
      let list = false;
      let query;
      query = new Proxy({}, { get(_target, key) {
        if (key === "then") {
          const data = table === "member_profiles" ? (list ? people : self) : state.rows[`table:${table}`] ?? [];
          return (resolve, reject) => answer(data).then(resolve, reject);
        }
        if (key === "in") list = true;
        return () => query;
      } });
      return query;
    },
    rpc: (name) => answer(state.rows[`rpc:${name}`] ?? null),
    auth: {
      getSession: async () => ({ data: { session: state.session }, error: null }),
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal2", nextLevel: "aal2" }, error: null }) },
    },
    channel() {
      const channel = { on() { return channel; }, subscribe() { return channel; }, unsubscribe() {} };
      return channel;
    },
    removeChannel() {}, realtime: { setAuth() {} },
  };
  return { state, client };
});
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));

const SLOW = { timeout: 15000 };
beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert backend")));
  vi.stubGlobal("matchMedia", (query) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  localStorage.clear(); sessionStorage.clear();
  window.scrollTo = vi.fn(); window.history.replaceState({}, "", "/m/coordinator");
  Object.assign(backend.state, {
    session: { user: { id: "member-1", email: "member-1@example.test" }, access_token: "token" },
    rows: {
      "table:member_roles": [{ role: "coordinator" }],
      "rpc:get_my_chapter_memberships": [{ chapterId: "chapter-1", chapterName: "Chapter 1", organizationId: "org-1", organizationName: "Tamarack Valley", roles: ["coordinator"], organizationRoles: [], chapterRoles: [], selected: true }],
      "rpc:get_member_rewards_summary": { totalPoints: 0 },
      "rpc:list_coordinator_cases": [{ id: "case-9", user_id: "member-2", reference: "GR-2026-24291", title: "Private topic", case_type: "Discipline", step: "Step 1", status: "active", deadline: null }],
    },
  });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function search(query) {
  render(<App />);
  return searchAgain(query);
}

async function searchAgain(query) {
  await waitFor(() => expect(screen.getAllByRole("link", { name: "Active issues" }).length).toBeGreaterThan(0), SLOW);
  await waitFor(() => {
    if (!screen.queryByRole("dialog", { name: "Command palette" })) fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
  }, SLOW);
  const palette = screen.getByRole("dialog", { name: "Command palette" });
  fireEvent.change(within(palette).getByRole("combobox"), { target: { value: query } });
  return within(palette);
}

it.each(["24291", "denise wright"])("finds an active case by %j and goes to it on the desk", { timeout: 60000 }, async (query) => {
  const palette = await search(query);
  fireEvent.click(await palette.findByRole("option", { name: /Denise Wright · GR-2026-24291/ }, SLOW));
  await waitFor(() => expect(window.location.pathname).toBe("/m/coordinator/cases/queue"), SLOW);
  expect(new URLSearchParams(window.location.search).get("case")).toBe("case-9");
});

it("opens the case on the desk, also when the same case is picked again", { timeout: 60000 }, async () => {
  const pick = async (palette) => {
    fireEvent.click(await palette.findByRole("option", { name: /Denise Wright · GR-2026-24291/ }, SLOW));
    // While it fades out the palette still stands there, but takes no press.
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull(), SLOW);
  };
  const row = () => document.querySelector('.gq-row__btn[aria-expanded]');
  await pick(await search("24291"));
  await waitFor(() => expect(row()).toHaveAttribute("aria-expanded", "true"), SLOW);
  fireEvent.click(row());
  await waitFor(() => expect(row()).toHaveAttribute("aria-expanded", "false"), SLOW);
  await pick(await searchAgain("24291"));
  await waitFor(() => expect(row()).toHaveAttribute("aria-expanded", "true"), SLOW);
});

// The address still names the first case when the second was opened by its row,
// so a pick could replace the open case behind the question about its text.
it("asks before a pick replaces a case with unsaved text: Cancel keeps the text, a yes opens the picked issue", { timeout: 60000 }, async () => {
  const [first] = backend.state.rows["rpc:list_coordinator_cases"];
  backend.state.rows["rpc:get_my_chapter_memberships"][0].organizationId = "org-3";
  backend.state.rows["rpc:list_coordinator_cases"] = [first, { ...first, id: "case-8", reference: "GR-2026-24280" }];
  const row = (reference) => [...document.querySelectorAll(".gq-row__btn[aria-expanded]")].find((item) => item.closest("li, tr, .gq-row")?.textContent.includes(reference));
  const opened = (reference, value = "true") => waitFor(() => expect(row(reference)).toHaveAttribute("aria-expanded", value), SLOW);
  const pick = async (palette) => {
    fireEvent.click(await palette.findByRole("option", { name: /GR-2026-24291/ }, SLOW));
    // By its element: the question hides the fading palette from role queries.
    await waitFor(() => expect(document.querySelector('[role="dialog"][aria-label="Command palette"]')).toBeNull(), SLOW);
  };
  const contact = () => document.querySelector('.gq-detail [name="summary"]');
  const question = () => screen.findByRole("dialog", { name: "Leave GR-2026-24280 without saving?" }, SLOW);
  await pick(await search("24291"));
  await opened("GR-2026-24291");
  fireEvent.click(row("GR-2026-24280"));
  await opened("GR-2026-24280");
  await waitFor(() => expect(contact()).not.toBeNull(), SLOW);
  fireEvent.input(contact(), { target: { value: "Half a sentence" } });

  await pick(await searchAgain("24291"));
  fireEvent.click(within(await question()).getByRole("button", { name: "Cancel" }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(contact()).toHaveValue("Half a sentence");
  expect(row("GR-2026-24280")).toHaveAttribute("aria-expanded", "true");

  await pick(await searchAgain("24291"));
  fireEvent.click(within(await question()).getByRole("button", { name: "Discard and leave" }));
  await opened("GR-2026-24291");
  expect(row("GR-2026-24280")).toHaveAttribute("aria-expanded", "false");
});

it("says how many match when it shows only five, and leads to Active issues", { timeout: 60000 }, async () => {
  const [first] = backend.state.rows["rpc:list_coordinator_cases"];
  // Another organization: the search keeps one read for a minute per scope.
  backend.state.rows["rpc:get_my_chapter_memberships"][0].organizationId = "org-2";
  backend.state.rows["rpc:list_coordinator_cases"] = Array.from({ length: 7 }, (_, index) => ({ ...first, id: `case-${index}`, reference: `GR-2026-2429${index}` }));
  const palette = await search("denise wright");
  const more = await palette.findByRole("option", { name: "7 active issues match; 5 are shown. Open Active issues" }, SLOW);
  expect(palette.getAllByRole("option", { name: /Denise Wright/ })).toHaveLength(5);
  expect(palette.getAllByRole("option").at(-1)).toBe(more);
  fireEvent.click(more);
  await waitFor(() => expect(window.location.pathname).toBe("/m/coordinator/cases/queue"), SLOW);
  expect(new URLSearchParams(window.location.search).get("case")).toBeNull();
});
