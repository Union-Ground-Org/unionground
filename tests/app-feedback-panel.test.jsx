import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadLanguage } from "../src/lib/i18n.js";
import { AppFeedbackPanel } from "../src/features/operations/AppFeedbackPanel.jsx";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { APP_FEEDBACK_ROLES, createOperatorFeedbackApi } from "../src/features/operations/appFeedback.js";
import { catalogue } from "../src/lib/i18n.js";
import { OperationsHealthView } from "../src/views/OperationsHealthView.jsx";
import { buildMi1FeatureActor } from "../src/lib/mi1FeatureWiring.js";
import { SHELL_LOAD_DEADLINE_MS } from "../src/lib/loadDeadline.js";
vi.mock("../src/features/appFeedback/appFeedbackSender.js", () => ({
  webFeedbackRpc: (client, action, args) => client.rpc(action, args),
}));

const ROW = {
  id: "edbf6831-75c3-441b-8cc4-cf843681fd69", body: "The calendar is hard to find.",
  screen: "Worker voice", platform: "web", appVersion: "1.0", device: "Desktop",
  system: "Linux", browser: "Firefox", language: "en", role: "member", union: "Tamarack Workers",
  demo: false, createdAt: "2026-12-10T20:00:00Z", readAt: null, replyName: null, replyEmail: null,
};
const answer = (rows = [ROW], extra = {}) => ({ data: { released: true, rows, hasOlder: false, ...extra }, error: null });
const client = (read = () => answer()) => ({ rpc: vi.fn(async (name) => name === "get_operator_app_feedback" ? read() : { data: { id: ROW.id, readAt: "2026-12-11T00:00:00Z" } }) });
const OTHER_ID = "948b6351-d08d-4e45-a2af-75c10cbd82b5";
// The roles the newest migration lets private.app_feedback store.
const STORABLE_ROLES = (() => {
  const dir = join(process.cwd(), "supabase/migrations");
  const pattern = /add constraint app_feedback_role_check\s+check\s*\(([\s\S]*?)\)\s*;/giu;
  const last = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()
    .flatMap((name) => [...readFileSync(join(dir, name), "utf8").matchAll(pattern)].map((match) => match[1])).at(-1);
  return [...last.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]);
})();
const wrap = (c, lang = "en") => render(<LanguageProvider lang={lang}><AppFeedbackPanel client={c} /></LanguageProvider>);

describe("developer feedback operator boundary", () => {
  it("ends an unanswered read or mark at the shared deadline with a recoverable error", async () => {
    vi.useFakeTimers();
    try {
      const api = createOperatorFeedbackApi({ rpc: () => new Promise(() => {}) });
      let read, mark;
      void api.read().then((answer) => { read = answer; });
      void api.markRead(ROW.id).then((answer) => { mark = answer; });
      await vi.advanceTimersByTimeAsync(SHELL_LOAD_DEADLINE_MS);
      expect(read).toEqual({ state: "error" });
      expect(mark).toEqual({ ok: false, reason: "error" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("mounts in Operations for the platform operator and never requests it for chapter staff", async () => {
    const c = { rpc: vi.fn(async (name) => name === "get_operator_app_feedback" ? answer() : { error: { code: "PGRST202" } }) };
    for (const role of ["member", "steward", "coordinator", "advisor", "admin", "vp"]) {
      const session = buildMi1FeatureActor({ userId: `${role}-a`, organizationId: "11111111-1111-4111-8111-111111111111", roles: [role], mfaSatisfied: true, selectedHat: role });
      const view = render(<LanguageProvider lang="en"><OperationsHealthView session={session} client={c} embedded heldScope={{ platformOperator: false }} /></LanguageProvider>);
      await waitFor(() => expect(screen.queryByText("Loading job health…")).toBeNull());
      view.unmount();
    }
    expect(c.rpc.mock.calls.some(([name]) => name === "get_operator_app_feedback")).toBe(false);
    const session = buildMi1FeatureActor({ userId: "operator-a", organizationId: "11111111-1111-4111-8111-111111111111", roles: ["admin"], mfaSatisfied: true, selectedHat: "admin" });
    render(<LanguageProvider lang="en"><OperationsHealthView session={session} client={c} embedded heldScope={{ platformOperator: true }} /></LanguageProvider>);
    await screen.findByText(ROW.body);
    expect(c.rpc.mock.calls.filter(([name]) => name === "get_operator_app_feedback")).toHaveLength(1);
  });

  it("requests bounded pages using the complete cursor", async () => {
    const c = client();
    const api = createOperatorFeedbackApi(c);
    expect(await api.read()).toMatchObject({ state: "ready", rows: [ROW], hasOlder: false });
    expect(c.rpc).toHaveBeenCalledWith("get_operator_app_feedback", { p_before_created_at: null, p_before_id: null });
    await api.read(ROW);
    expect(c.rpc).toHaveBeenLastCalledWith("get_operator_app_feedback", { p_before_created_at: ROW.createdAt, p_before_id: ROW.id });
  });

  it("treats malformed envelopes as failed reads, never empty", async () => {
    for (const data of [{}, { released: true }, { released: true, rows: [], hasOlder: "yes" },
      { released: true, rows: [ROW, ROW], hasOlder: false },
      { released: true, rows: [{ ...ROW, id: "not-a-row" }], hasOlder: true }]) {
      expect(await createOperatorFeedbackApi(client(() => ({ data }))).read()).toEqual({ state: "error" });
    }
  });

  // #14815: one bad row used to turn the whole page into an error.
  it("leaves out a malformed row, counts it, and keeps the rest of the page", async () => {
    for (const bad of [{ ...ROW, id: OTHER_ID, readAt: "tomorrow" }, { ...ROW, id: OTHER_ID, body: null }, { ...ROW, id: OTHER_ID, role: null }, null]) {
      const result = await createOperatorFeedbackApi(client(() => answer([ROW, bad], { hasOlder: true }))).read();
      expect(result).toMatchObject({ state: "ready", rows: [{ id: ROW.id }], skipped: 1, hasOlder: true });
      // The next page starts after the last row the server sent, so a skipped row is not read twice.
      expect(result.older).toEqual(bad?.createdAt ? { id: OTHER_ID, createdAt: ROW.createdAt } : { id: ROW.id, createdAt: ROW.createdAt });
    }
    wrap(client(() => answer([ROW, { ...ROW, id: OTHER_ID, body: "" }])));
    await screen.findByText(ROW.body);
    expect(screen.getByText("One entry on this page could not be shown. The rest are listed here.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names how many entries could not be shown, even when none of the page could", async () => {
    await loadLanguage("es");
    wrap(client(() => answer([{ ...ROW, body: null }, { ...ROW, id: OTHER_ID, demo: "no" }])), "es");
    expect(await screen.findByText("No se pudieron mostrar 2 entradas de esta página. Las demás aparecen aquí.")).toBeTruthy();
    expect(screen.queryByText("Todavía no hay comentarios sobre la aplicación.")).toBeNull();
  });

  // #14815: the list of roles is the website's own, checked against the roles
  // the database accepts for a stored feedback row, so a new role cannot be dropped.
  it("knows every role the database can store a feedback row under", () => {
    // The regional role is not part of this edition, so no row can carry it.
    const used = STORABLE_ROLES.filter((role) => role !== "regional_rep");
    expect(used).toContain("organizer");
    for (const role of used) expect(APP_FEEDBACK_ROLES, role).toContain(role);
  });

  it("shows a row with a role the website does not know as an unknown role, beside the rest", async () => {
    const result = await createOperatorFeedbackApi(client(() => answer([ROW, { ...ROW, id: OTHER_ID, role: "future_role", body: "From a new role" }]))).read();
    expect(result).toMatchObject({ state: "ready", skipped: 0 });
    expect(result.rows).toHaveLength(2);
    wrap(client(() => answer([ROW, { ...ROW, id: OTHER_ID, role: "future_role", body: "From a new role" }])));
    await screen.findByText("From a new role");
    expect(screen.getByText(ROW.body)).toBeTruthy();
    expect(screen.getAllByText("Worker voice · Unknown role · Tamarack Workers")).toHaveLength(1);
    expect(screen.queryByText(/could not be shown/)).toBeNull();
  });

  it("maps denied, missing, thrown and failed reads without accepting any rows", async () => {
    for (const [code, state] of [["42501", "refused"], ["PGRST202", "unavailable"], ["XX000", "error"]]) {
      expect(await createOperatorFeedbackApi(client(() => ({ data: answer().data, error: { code } }))).read()).toEqual({ state });
    }
    expect(await createOperatorFeedbackApi(client(() => { throw new Error("offline"); })).read()).toEqual({ state: "error" });
    expect(await createOperatorFeedbackApi(null).read()).toEqual({ state: "unavailable" });
  });

  it("drops extra identity fields and demo contact data even from a malformed projection", async () => {
    const c = client(() => answer([{ ...ROW, demo: true, replyName: "Persona", replyEmail: "persona@example.invalid", senderUserId: "secret" }]));
    const result = await createOperatorFeedbackApi(c).read();
    expect(result.rows[0]).not.toHaveProperty("senderUserId");
    expect(result.rows[0]).toMatchObject({ replyName: null, replyEmail: null });
  });

  it("does not mistake an invalid mark response for a confirmed save", async () => {
    expect(await createOperatorFeedbackApi(null).markRead(ROW.id)).toEqual({ ok: false, reason: "unavailable" });
    for (const data of [null, { id: "another-row", readAt: ROW.createdAt }, { id: ROW.id, readAt: "never" }]) {
      const api = createOperatorFeedbackApi({ rpc: async () => ({ data }) });
      expect(await api.markRead(ROW.id)).toEqual({ ok: false, reason: "error" });
    }
    expect(await createOperatorFeedbackApi({ rpc: async () => { throw new Error("offline"); } }).markRead(ROW.id)).toEqual({ ok: false, reason: "error" });
  });

  it("shows consented reply contact and names an empty read separately from failure", async () => {
    const c = client(() => answer([{ ...ROW, replyName: "Robin Example", replyEmail: "robin@example.invalid" }]));
    const view = wrap(c);
    await screen.findByText(/robin@example.invalid/);
    view.rerender(<LanguageProvider lang="en"><AppFeedbackPanel client={client(() => answer([]))} /></LanguageProvider>);
    await screen.findByText("No app feedback yet.");
    expect(screen.queryByText(/robin@example.invalid/)).toBeNull();
  });

  it("names a refused mark and clears protected feedback immediately", async () => {
    const c = client();
    c.rpc.mockImplementation(async (name) => name === "get_operator_app_feedback" ? answer() : { error: { code: "42501" } });
    wrap(c);
    fireEvent.click(await screen.findByRole("button", { name: "Mark read" }));
    await screen.findByText(/Confirm your second sign-in step/);
    expect(screen.queryByText(ROW.body)).toBeNull();
  });

  it.each([
    ["secretary", "en", "Secretary"],
    ["treasurer", "en", "Treasurer"],
    ["records", "en", "Records officer"],
    ["records", "es", "Responsable de actas"],
  ])("keeps feedback from a %s readable in %s", async (role, lang, label) => {
    await loadLanguage(lang);
    wrap(client(() => answer([{ ...ROW, role }])), lang);
    expect(await screen.findByText(`Worker voice · ${label} · Tamarack Workers`)).toBeTruthy();
  });

  it("keeps the feature hidden while its release switch is off", async () => {
    const c = client(() => answer([], { released: false }));
    const view = wrap(c);
    await waitFor(() => expect(c.rpc).toHaveBeenCalled());
    expect(view.container.textContent).toBe("");
  });

  it("shows the words, context and new state, then marks read only after a confirmed save", async () => {
    const c = client();
    wrap(c);
    await screen.findByText(ROW.body);
    expect(screen.getByText(/Worker voice/)).toBeTruthy();
    expect(screen.getByText(/Tamarack Workers/)).toBeTruthy();
    expect(screen.getByText(/Firefox/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mark read" })).toBeNull());
    expect(c.rpc).toHaveBeenCalledWith("mark_operator_app_feedback_read", { p_id: ROW.id });
    expect(screen.getByText("Read")).toBeTruthy();
  });

  it("names a failed mark without removing the words or marking the row read", async () => {
    const c = client();
    c.rpc.mockImplementation(async (name) => name === "get_operator_app_feedback" ? answer() : { error: { code: "XX000" } });
    wrap(c);
    fireEvent.click(await screen.findByRole("button", { name: "Mark read" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not mark this feedback read");
    expect(screen.getByText(ROW.body)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark read" })).not.toBeDisabled();
  });

  it("replaces a page with the next bounded page and can return to newest", async () => {
    const read = vi.fn().mockResolvedValueOnce(answer([ROW], { hasOlder: true }))
      .mockResolvedValueOnce(answer([{ ...ROW, id: "948b6351-d08d-4e45-a2af-75c10cbd82b5", body: "Older feedback" }]))
      .mockResolvedValueOnce(answer());
    const c = { rpc: vi.fn(read) };
    wrap(c);
    fireEvent.click(await screen.findByRole("button", { name: "Older feedback" }));
    await screen.findByText("Older feedback");
    expect(screen.queryByText(ROW.body)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Newest feedback" }));
    await screen.findByText(ROW.body);
  });

  it("a failed page read is named and recoverable; a denied refresh clears old words", async () => {
    const read = vi.fn().mockResolvedValueOnce(answer([ROW], { hasOlder: true }))
      .mockResolvedValueOnce({ error: { code: "XX000" } })
      .mockResolvedValueOnce({ error: { code: "42501" } });
    wrap({ rpc: read });
    fireEvent.click(await screen.findByRole("button", { name: "Older feedback" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not read app feedback");
    expect(screen.queryByText(ROW.body)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/Confirm your second sign-in step/);
  });

  it("uses Spanish throughout and keeps demo identity out", async () => {
    await loadLanguage("es");
    const c = client(() => answer([{ ...ROW, demo: true, replyName: "Persona", replyEmail: "persona@example.invalid" }]));
    wrap(c, "es");
    await screen.findByRole("heading", { name: "Comentarios sobre la aplicación" });
    expect(await screen.findByRole("button", { name: "Marcar como leído" })).toBeTruthy();
    expect(screen.getByText("Demo")).toBeTruthy();
    expect(screen.queryByText(/persona@example/)).toBeNull();
  });

  it.each(["en", "es"])("shows a feedback row from each storable role by its title in %s", async (lang) => {
    await loadLanguage(lang);
    const used = STORABLE_ROLES.filter((role) => role !== "regional_rep");
    const rows = used.map((role, index) => ({ ...ROW, id: `edbf6831-75c3-441b-8cc4-${String(index).padStart(12, "0")}`, role, screen: `Screen ${role}` }));
    wrap(client(() => answer(rows)), lang);
    for (const role of used) {
      const line = await screen.findByText(new RegExp(`^Screen ${role} · `));
      const title = line.textContent.split(" · ")[1];
      expect(title, role).not.toMatch(/\.|_|^Unknown role$|^Rol desconocido$/u);
      expect(Object.values(catalogue[lang]), role).toContain(title);
    }
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
