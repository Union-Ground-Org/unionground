import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { writeActingHat } from "../src/lib/actingHat.js";
import { t } from "../src/lib/i18n.js";
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";

const backend = await vi.hoisted(async () => (await import("./helpers/memberBackendHarness.js")).createMemberBackendHarness());
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true, appAuthStorageUnavailable: false,
  appSupabase: backend.client, createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));

// Hold the first download until the containing page has a draft. Reading the
// module export then fails on both attempts, as in shell-optional-parts-load-failure.
const slots = vi.hoisted(() => {
  const slot = () => ({ ready: Promise.withResolvers(), read: vi.fn(() => {
    throw new TypeError("Failed to fetch dynamically imported module: reminder");
  }) });
  return { personal: slot(), connected: slot() };
});
vi.mock("../src/features/personalReminders/PersonalReminders.jsx", async (original) => {
  const real = await original();
  await slots.personal.ready.promise;
  return { get PersonalReminders() { slots.personal.read(); return real.PersonalReminders; } };
});
vi.mock("../src/features/connectedWorkflows/ConnectedReminders.jsx", async (original) => {
  const real = await original();
  await slots.connected.ready.promise;
  return { get ConnectedReminders() { slots.connected.read(); return real.ConnectedReminders; } };
});

const reload = vi.fn();
const location = window.location;
const wait = { timeout: 5000 };
beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 200 })));
  vi.stubGlobal("requestIdleCallback", vi.fn());
  vi.stubGlobal("cancelIdleCallback", vi.fn());
  vi.spyOn(console, "error").mockImplementation(() => {});
  window.scrollTo = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
  reload.mockClear();
});
afterEach(() => {
  cleanup();
  Object.defineProperty(window, "location", { configurable: true, value: location });
  window.history.replaceState({}, "", "/");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open(path, language, role) {
  const id = "model-a";
  Object.assign(backend.state, {
    namedSubscribers: {}, subscribers: [], feeds: [], operations: [],
    session: { user: backend.user(id), access_token: "model-token" },
    profiles: { [id]: { id, first_name: "Model", full_name: "Model Member", initials: "MM", language, chapter_id: "chapter-model" } },
    rows: {
      "table:member_roles": [{ role }],
      "rpc:get_my_unit_settings": { released: false },
      "rpc:get_my_chapter_memberships": [{ chapterId: "chapter-model", organizationId: "org-model", selected: true, status: "active", roles: [role], chapterRoles: [role] }],
      "rpc:list_manageable_member_broadcasts": { notices: [], hasMore: false },
    },
  });
  writeActingHat(id, role);
  window.history.replaceState({}, "", path);
  Object.defineProperty(window, "location", { configurable: true, value: new Proxy({}, {
    get(_target, key) { return key === "reload" ? reload : location[key]; },
  }) });
  render(<App />);
}

async function failAndRetry(slot, lang) {
  await act(async () => slot.ready.resolve());
  await waitFor(() => expect(slot.read).toHaveBeenCalledTimes(2), wait);
  const failure = await screen.findByText((text) => [t(lang, "app.viewLoadFailedTitle"), t(lang, "app.shellPartLoadFailed")].includes(text), {}, wait);
  expect(reload).not.toHaveBeenCalled();
  expect(failure).toHaveTextContent(t(lang, "app.shellPartLoadFailed"));
  slot.read.mockImplementation(() => {});
  fireEvent.click(within(failure.closest('[role="alert"]')).getByRole("button", { name: t(lang, "app.tryAgain") }));
  await waitFor(() => expect(slot.read).toHaveBeenCalledTimes(3), wait);
  expect(reload).not.toHaveBeenCalled();
}

it("keeps the Workload note when personal reminders fail and retry", async () => {
  open("/m/workload/submit", "en", "member");
  const note = await screen.findByRole("textbox", { name: t("en", "mwl.note") }, wait);
  fireEvent.change(note, { target: { value: "Saturday shift" } });
  fireEvent.click(screen.getByRole("link", { name: "Reminders" }));
  await failAndRetry(slots.personal, "en");
  expect(await screen.findByRole("heading", { name: t("en", "personalReminders.title") }, wait)).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Submit" }));
  expect(screen.getByRole("textbox", { name: t("en", "mwl.note") })).toHaveValue("Saturday shift");
}, 15000);

it("keeps an unsent Spanish notice while All reminders fails and retries", async () => {
  open("/m/messages?filter=announcement", "es", "steward");
  const title = await screen.findByLabelText("Título", {}, wait);
  fireEvent.change(title, { target: { value: "Turno del sábado" } });
  fireEvent.click(screen.getByRole("button", { name: /^Más en / }));
  await failAndRetry(slots.connected, "es");
  fireEvent.click(screen.getByText("Todos los recordatorios"));
  expect(await screen.findByRole("region", { name: "Recordatorios" }, wait)).toBeVisible();
  expect(screen.getByLabelText("Título")).toBe(title);
  expect(title).toHaveValue("Turno del sábado");
}, 15000);
