import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadCaseworkHub } from "../src/lib/caseworkApi.js";
import { caseworkHubAccessEnded } from "../src/lib/caseworkHubAccess.js";
import { MemberApiError } from "../src/lib/memberApiError.js";

// #15486, the website twin of #15481: a failed reload used to take the hub off
// the page, and everything typed in it. Only a read that failed keeps it; an
// answer that ends this person's access still clears the hub and the drafts.

const hub = {
  workspaces: [{
    id: "w1", title: "Contract 2027", status: "live", starts_at: null, events: [],
    proposals: [{ id: "p1", side: "union", title: "Wages", body: "Three percent", status: "draft", response_due_at: null }],
  }],
  drafts: [{ id: "d1", revision: 2, case_id: null, payload: { title: "Overtime at night", notes: "First visit" }, updated_at: "2026-12-20T15:00:00Z" }],
  patterns: [{ id: "pt1", subject_label: "Supervisor X", report_count: 3, status: "flagged", disposition: "" }],
  templates: [],
};
const readAgain = { ...hub, workspaces: [{ ...hub.workspaces[0], title: "Contract 2027, read again", status: "paused" }] };
const offline = () => new TypeError("Failed to fetch");
const refusal = (code, message = "permission denied") => new MemberApiError("Load bargaining workspaces", { code, message });

const languages = [
  ["en", {
    title: "Proposal title", body: "Proposal text", side: "Side", update: "Live timeline update", pulse: "Team pulse", workspace: "Workspace title", notes: "Intake notes",
    disposition: "Disposition", reviewNote: "Investigation note (optional)", proposalStatus: "Proposal status",
    status: "Session status", refresh: "Refresh", retry: "Try again", addProposal: "Add proposal", hub: "Issue work hub", loading: "Loading the issue work hub…",
    saved: "Issue work hub updated.", changeSaved: "Your change was saved.", unavailable: "The issue work hub is unavailable.",
    stale: "The issue work hub could not be read again. What you see here may be out of date.",
  }],
  ["es", {
    title: "Título de la propuesta", body: "Texto de la propuesta", side: "Parte", update: "Actualización en vivo", pulse: "Pulso del equipo", workspace: "Nombre del espacio", notes: "Notas de admisión",
    disposition: "Disposición", reviewNote: "Nota de investigación (opcional)", proposalStatus: "Estado de propuesta",
    status: "Estado de la sesión", refresh: "Actualizar", retry: "Intentar de nuevo", addProposal: "Agregar propuesta", hub: "Centro de seguimiento de asuntos", loading: "Cargando el centro de seguimiento de asuntos…",
    saved: "Centro de seguimiento de asuntos actualizado.", changeSaved: "Tu cambio se guardó.", unavailable: "El centro de seguimiento de asuntos no está disponible.",
    stale: "No se pudo volver a cargar el centro de asuntos. Lo que ves aquí puede no estar al día.",
  }],
];

function hubApi() {
  return {
    loadCaseworkHub: vi.fn().mockResolvedValue(hub),
    setBargainingStatus: vi.fn().mockResolvedValue({}), transitionBargainingProposal: vi.fn().mockResolvedValue({}),
    addBargainingProposal: vi.fn().mockResolvedValue({}), addBargainingEvent: vi.fn().mockResolvedValue({}),
    createBargainingWorkspace: vi.fn().mockResolvedValue({}),
    scanRetaliationPatterns: vi.fn().mockResolvedValue({}), reviewRetaliationPattern: vi.fn().mockResolvedValue({}),
    saveIntakeDraft: vi.fn().mockResolvedValue({ id: "d1", revision: 3, updated_at: "2026-12-20T15:05:00Z" }),
  };
}

describe.each(languages)("a failed reload of the website casework hub (%s)", (lang, words) => {
  const onNotice = vi.fn();
  const panel = (api, chapterId = "chapter-a") => <LanguageProvider lang={lang}><CaseworkHubPanel chapterId={chapterId} api={api} onNotice={onNotice} /></LanguageProvider>;
  // A text field's label also carries its hint in some browsers' names; the
  // label text itself is the match.
  const field = (label) => screen.getByLabelText(label, { selector: "input, textarea" });
  const choice = (label) => screen.getByLabelText(label, { selector: "select" });
  const typeIn = (label, value) => fireEvent.change(field(label), { target: { value } });
  const choose = (label, value) => fireEvent.change(choice(label), { target: { value } });
  const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
  // In Spanish the form buttons below are named "Actualizar" too.
  const refresh = () => fireEvent.click(screen.getAllByRole("button", { name: words.refresh })[0]);

  async function open(api = hubApi()) {
    onNotice.mockReset();
    const view = render(panel(api));
    await screen.findByText("Contract 2027");
    return { api, view };
  }
  function fillIn() {
    typeIn(words.title, "Article 9");
    typeIn(words.body, "Overtime rates for weekends");
    choose(words.side, "management");
    choose(words.proposalStatus, "proposed");
    typeIn(words.update, "Still drafting");
    choose(words.pulse, "watch");
    typeIn(words.workspace, "Contract 2028");
    typeIn(words.notes, "Second visit");
    typeIn(words.disposition, "Two of three share a shift");
    typeIn(words.reviewNote, "Ask for the schedule");
  }
  function expectDrafts() {
    expect(field(words.title)).toHaveValue("Article 9");
    expect(field(words.body)).toHaveValue("Overtime rates for weekends");
    expect(choice(words.side)).toHaveValue("management");
    expect(choice(words.proposalStatus)).toHaveValue("proposed");
    expect(field(words.update)).toHaveValue("Still drafting");
    expect(choice(words.pulse)).toHaveValue("watch");
    expect(field(words.workspace)).toHaveValue("Contract 2028");
    expect(field(words.notes)).toHaveValue("Second visit");
    expect(field(words.disposition)).toHaveValue("Two of three share a shift");
    expect(field(words.reviewNote)).toHaveValue("Ask for the schedule");
  }
  async function refreshFails(api, error = offline()) {
    api.loadCaseworkHub.mockRejectedValueOnce(error);
    refresh();
    await screen.findByRole("button", { name: words.retry });
  }

  it("keeps every unsaved entry after a save, still confirms the save, and offers Try again", async () => {
    const { api } = await open();
    fillIn();
    choose(words.status, "paused");
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    fireEvent.submit(choice(words.status).closest("form"));
    expect(await screen.findByRole("alert")).toHaveTextContent(words.stale);
    expect(screen.queryByText(words.unavailable)).toBeNull();
    expect(screen.getByText("Contract 2027")).toBeVisible();
    // The person may be far below the top of the hub, so the confirmation
    // itself says why the page does not show the saved change yet.
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(`${words.changeSaved} ${words.stale}`));
    expectDrafts();

    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    press(words.retry);
    // The alert leaves while the hub is read, so a second failure is announced.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(words.loading)).toBeVisible();
    expect(await screen.findByRole("alert")).toHaveTextContent(words.stale);
    expectDrafts();

    api.loadCaseworkHub.mockResolvedValueOnce(readAgain);
    const retry = screen.getByRole("button", { name: words.retry });
    retry.focus();
    press(words.retry);
    await screen.findByText("Contract 2027, read again");
    expect(screen.queryByRole("button", { name: words.retry })).toBeNull();
    expect(screen.queryByText(words.stale)).toBeNull();
    // Try again is gone; the keyboard stays in the hub.
    expect(screen.getByRole("region", { name: words.hub })).toHaveFocus();
    expectDrafts();
    expect(api.setBargainingStatus).toHaveBeenCalledExactlyOnceWith("w1", "live", "paused");

    // What was chosen before the failed reload is what is sent.
    press(words.addProposal);
    await waitFor(() => expect(api.addBargainingProposal).toHaveBeenCalledExactlyOnceWith("w1", { side: "management", title: "Article 9", body: "Overtime rates for weekends", responseDueAt: null }));
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(words.saved));
  });

  it("keeps them after Refresh fails, and not into another campaign", async () => {
    const { api, view } = await open();
    fillIn();
    await refreshFails(api);
    expect(screen.getByRole("alert")).toHaveTextContent(words.stale);
    expect(onNotice).not.toHaveBeenCalled();
    expectDrafts();
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    view.rerender(panel(api, "chapter-b"));
    await screen.findByText(words.unavailable);
    expect(screen.queryByText("Contract 2027")).toBeNull();
    press(words.retry);
    await screen.findByText("Contract 2027");
    expect(field(words.title)).toHaveValue("");
    expect(field(words.workspace)).toHaveValue("");
    expect(field(words.reviewNote)).toHaveValue("");
  });

  it("clears a kept hub when the person or role changes", async () => {
    const { api, view } = await open();
    fillIn();
    await refreshFails(api);
    // Each signed-in person and each role's set of tools has its own api.
    const next = hubApi();
    next.loadCaseworkHub.mockRejectedValueOnce(offline());
    view.rerender(panel(next));
    await screen.findByText(words.unavailable);
    expect(screen.queryByText("Contract 2027")).toBeNull();
    press(words.retry);
    await screen.findByText("Contract 2027");
    expect(field(words.title)).toHaveValue("");
  });

  it.each([
    ["a permission refusal", () => refusal("42501")],
    ["two-step verification", () => refusal("42501", "mfa required")],
    ["an ended session", () => refusal("PGRST301", "JWT expired")],
    ["a hub that is gone", () => refusal("P0002")],
    ["the pattern endpoint's refusal", () => refusal("access")],
  ])("clears the hub and the drafts when the reload is answered with %s", async (_name, error) => {
    const { api } = await open();
    fillIn();
    await refreshFails(api, error());
    expect(screen.getByText(words.unavailable)).toBeVisible();
    expect(screen.queryByText(words.stale)).toBeNull();
    expect(screen.queryByText("Contract 2027")).toBeNull();
    press(words.retry);
    await screen.findByText("Contract 2027");
    expect(field(words.title)).toHaveValue("");
    expect(field(words.workspace)).toHaveValue("");
  });

  it("clears a hub kept through a failed read once access ends", async () => {
    const { api } = await open();
    fillIn();
    await refreshFails(api);
    api.loadCaseworkHub.mockRejectedValueOnce(refusal("42501"));
    press(words.retry);
    await screen.findByText(words.unavailable);
    expect(screen.queryByText("Contract 2027")).toBeNull();
  });

  it("confirms a save without repeating the failed read when the reload ends access", async () => {
    const { api } = await open();
    choose(words.status, "paused");
    api.loadCaseworkHub.mockRejectedValueOnce(refusal("42501"));
    fireEvent.submit(choice(words.status).closest("form"));
    await screen.findByText(words.unavailable);
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(words.saved));
  });

  it("shows today's error when the first load fails", async () => {
    const api = hubApi();
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    render(panel(api));
    const message = await screen.findByText(words.unavailable);
    expect(within(message.closest("section")).getByRole("button", { name: words.retry })).toBeVisible();
    expect(screen.queryByText(words.stale)).toBeNull();
  });

  it("acts on a refusal from a read that a second Refresh replaced", async () => {
    const { api } = await open();
    fillIn();
    let refuse;
    api.loadCaseworkHub
      .mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }))
      .mockRejectedValueOnce(offline());
    refresh();
    refresh();
    await act(async () => refuse(refusal("42501")));
    await screen.findByText(words.unavailable);
    expect(screen.queryByText("Contract 2027")).toBeNull();
    expect(screen.queryByText(words.stale)).toBeNull();
  });

  it("shows the session status that was saved when the reload fails, and the next change sends it", async () => {
    const { api } = await open();
    choose(words.status, "paused");
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    fireEvent.submit(choice(words.status).closest("form"));
    await screen.findByRole("alert");
    const session = choice(words.status).closest("article");
    expect(within(session).getAllByText(lang === "es" ? "En pausa" : "Paused").length).toBeGreaterThan(0);
    expect(choice(words.status)).toHaveValue("paused");
    choose(words.status, "closed");
    fireEvent.submit(choice(words.status).closest("form"));
    await waitFor(() => expect(api.setBargainingStatus).toHaveBeenLastCalledWith("w1", "paused", "closed"));

    api.loadCaseworkHub.mockResolvedValueOnce({ ...readAgain, workspaces: [{ ...readAgain.workspaces[0], status: "closed" }] });
    refresh();
    await screen.findByText("Contract 2027, read again");
    expect(choice(words.status)).toHaveValue("closed");
  });

  it("sends the status saved last after several saves whose reloads all failed", async () => {
    const { api } = await open();
    for (const [before, next] of [["live", "paused"], ["paused", "closed"], ["closed", "planning"]]) {
      choose(words.status, next);
      api.loadCaseworkHub.mockRejectedValueOnce(offline());
      onNotice.mockClear();
      fireEvent.submit(choice(words.status).closest("form"));
      await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(`${words.changeSaved} ${words.stale}`));
      expect(api.setBargainingStatus).toHaveBeenLastCalledWith("w1", before, next);
    }
  });

  it("opens a session again on the status a later read brought, not the one saved before it", async () => {
    const api = hubApi();
    const [first] = hub.workspaces;
    const withStatus = (status) => ({ ...hub, workspaces: [{ ...first, status }, { ...first, id: "w2", title: "Second table", proposals: [] }] });
    api.loadCaseworkHub.mockResolvedValue(withStatus("live"));
    render(panel(api));
    const toggle = () => within(screen.getByText("Contract 2027").closest("section")).getAllByRole("button")[0];
    await screen.findByText("Contract 2027");
    fireEvent.click(toggle());
    choose(words.status, "paused");
    api.loadCaseworkHub.mockResolvedValue(withStatus("paused"));
    fireEvent.submit(choice(words.status).closest("form"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith(words.saved));
    // Somebody else moves it back to the status it had before this save.
    api.loadCaseworkHub.mockResolvedValue(withStatus("live"));
    refresh();
    await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(3));
    fireEvent.click(toggle());
    fireEvent.click(toggle());
    expect(choice(words.status)).toHaveValue("live");
  });

  it("moves the keyboard to Try again when Refresh on a hub kept through a failed read is refused", async () => {
    const { api } = await open();
    await refreshFails(api);
    api.loadCaseworkHub.mockRejectedValueOnce(refusal("42501"));
    screen.getAllByRole("button", { name: words.refresh })[0].focus();
    refresh();
    await screen.findByText(words.unavailable);
    expect(screen.getByRole("button", { name: words.retry })).toHaveFocus();
  });

  it("moves the keyboard to Try again when a refusal removes the button that was pressed", async () => {
    const { api } = await open();
    api.loadCaseworkHub.mockRejectedValueOnce(refusal("42501"));
    const pressed = screen.getAllByRole("button", { name: words.refresh })[0];
    pressed.focus();
    fireEvent.click(pressed);
    const retry = await screen.findByRole("button", { name: words.retry });
    expect(retry).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(words.unavailable);
  });

  it("does not let an older failed read mark a newer hub out of date", async () => {
    const { api } = await open();
    let failOld;
    api.loadCaseworkHub.mockReturnValueOnce(new Promise((_resolve, reject) => { failOld = reject; })).mockResolvedValueOnce(readAgain);
    refresh();
    refresh();
    await screen.findByText("Contract 2027, read again");
    await act(async () => failOld(offline()));
    expect(screen.queryByText(words.stale)).toBeNull();
    expect(screen.getByText("Contract 2027, read again")).toBeVisible();
  });
});

// The hub can only tell the two apart if its reads do. The real reader, with
// the database and the pattern endpoint answering as they do.
describe("the hub's reads name an answer that ends access", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  function clientFailing(failures) {
    return {
      auth: { getSession: async () => ({ data: { session: { access_token: "token" } } }) },
      from(table) {
        const chain = {};
        for (const method of ["select", "eq", "in", "order", "limit"]) chain[method] = () => chain;
        const result = failures[table] ? { data: null, ...failures[table] } : { data: table === "casework_bargaining_workspaces" ? [{ id: "w1" }] : [], error: null, status: 200 };
        chain.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
        return chain;
      },
    };
  }
  const endpoint = (status, body, wait = 0) => vi.stubGlobal("fetch", vi.fn(async () => {
    if (wait) await new Promise((resolve) => { setTimeout(resolve, wait); });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }));
  // What the person sees: the kept hub, or the hub taken away.
  async function afterReload(failures) {
    const client = clientFailing({});
    const api = { ...hubApi(), loadCaseworkHub: vi.fn(async () => hub) };
    const view = render(<LanguageProvider lang="en"><CaseworkHubPanel chapterId="chapter-a" api={api} /></LanguageProvider>);
    await screen.findByText("Contract 2027");
    api.loadCaseworkHub.mockImplementation((chapterId) => loadCaseworkHub({ ...client, from: clientFailing(failures).from }, chapterId));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByRole("button", { name: "Try again" });
    const kept = screen.queryByText("Contract 2027") !== null;
    view.unmount();
    return kept ? "kept" : "cleared";
  }

  it.each([
    ["a permission refusal", { error: { code: "42501", message: "permission denied" }, status: 403 }, "cleared"],
    ["an ended session", { error: { code: "PGRST301", message: "JWT expired" }, status: 401 }, "cleared"],
    ["a 401 with no database code", { error: { message: "Unauthorized" }, status: 401 }, "cleared"],
    ["a 403 with no database code", { error: { message: "Forbidden" }, status: 403 }, "cleared"],
    ["no connection", { error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 }, "kept"],
    ["a timeout", { error: { code: "57014", message: "canceling statement due to statement timeout" }, status: 500 }, "kept"],
    ["an outage", { error: { message: "Bad gateway" }, status: 502 }, "kept"],
  ])("%s", async (_name, failure, outcome) => {
    endpoint(200, { data: [] });
    expect(await afterReload({ casework_bargaining_workspaces: failure })).toBe(outcome);
    expect(await afterReload({ casework_intake_drafts: failure })).toBe(outcome);
  });

  it.each([
    [403, { error: "not-authorized" }, "cleared"],
    [401, { error: "not-authorized" }, "cleared"],
    [503, { error: "sensitive-data-unavailable" }, "kept"],
  ])("the pattern endpoint answering %i", async (status, body, outcome) => {
    endpoint(status, body);
    expect(await afterReload({})).toBe(outcome);
  });

  // #16624: the renewal can fail between the first look and the reads.
  it("a refusal of requests that went out unsigned, because the renewal found no network", async () => {
    endpoint(200, { data: [] });
    const refused = clientFailing({ casework_intake_drafts: { error: { code: "42501", message: "permission denied" }, status: 401 } });
    const signedIn = { data: { session: { access_token: "token" } }, error: null };
    const unanswered = { data: { session: null }, error: Object.assign(new Error("Failed to fetch"), { name: "AuthRetryableFetchError", status: 0 }) };
    let looks = 0;
    const failsLater = { ...refused, auth: { getSession: async () => (looks++ ? unanswered : signedIn) } };
    expect(caseworkHubAccessEnded(await loadCaseworkHub(failsLater, "chapter-a").catch((error) => error))).toBe(false);
    expect(caseworkHubAccessEnded(await loadCaseworkHub({ ...refused, auth: { getSession: async () => signedIn } }, "chapter-a").catch((error) => error))).toBe(true);
  });

  it("a pattern read that never answers gives up, and the other failure is shown", async () => {
    vi.useFakeTimers();
    const hung = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("fetch", hung);
    const client = clientFailing({ casework_intake_drafts: { error: { message: "Bad gateway" }, status: 502 } });
    const shown = loadCaseworkHub(client, "chapter-a").then(() => "kept", () => "failed");
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(await shown).toBe("failed");
    vi.useRealTimers();
  });

  it("a refusal that answers after another read has failed", async () => {
    endpoint(403, { error: "not-authorized" }, 5);
    expect(await afterReload({ casework_intake_drafts: { error: { message: "Bad gateway" }, status: 502 } })).toBe("cleared");
  });
});
