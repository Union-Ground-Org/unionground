import { checklist, resolved, wire } from "./helpers/emergencyResolveFixture";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemberSupportAdapter } from "../src/features/memberSupport/adapter.js";
import { readOpenStewardAlerts } from "../src/features/memberSupport/openStewardAlerts.js";
import { readStewardAlertWords } from "../src/features/memberSupport/stewardAlertWords.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { createSessionBoundDataClient } from "../src/lib/sessionBoundDataClient.js";
import { createSessionBoundWriter } from "../src/lib/sessionBoundWriter.js";

// #16040: in a large union the full Member support read runs into the
// database's time limit. The words of a member who asked for help now come
// from their own short read, and stand first on the page.
vi.mock("../src/lib/sensitiveContentApi.js", async (original) => {
  const api = await original();
  return { ...api, sensitiveContentRpc: (client, name, args, ...rest) => client.auth
    ? api.sensitiveContentRpc(client, name, args, ...rest) : client.rpc(name, args) };
});

const ORG = "22222222-2222-4222-8222-222222222222";
const STEWARD = "11111111-1111-4111-8111-111111111111";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const WORDS = "They want me to sign a statement right now.";
const actor = { userId: STEWARD, selectedOrganizationId: ORG, chapterId: "chapter-1", membershipStatus: "active", selectedHat: "steward", chapterRoles: ["steward"], mfaSatisfied: true };
const row = (extra = {}) => ({
  id: checklist, alert_attempt_id: wire.a, member_user_id: MEMBER, scenario: "disciplinary_meeting", status: "alerted", completed_steps: [0],
  notes: WORDS, alerted_at: "2026-12-24T07:33:13Z", stewards_notified: 1, resolved_at: null, updated_at: "2026-12-24T07:33:13Z", ...extra,
});
const full = (alerts) => ({
  state: "ready", organizationId: ORG, staff: true, configurationStaff: false, supportAccess: { mode: "steward" },
  emergencyChecklists: alerts, accommodations: [], accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 },
  hrDirectory: null, hrContacts: [], onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [], hrTargets: [],
});
const fullAlert = { id: checklist, attemptId: wire.a, memberUserId: MEMBER, memberLabel: "Rosa Delgado", scenario: "disciplinary_meeting", status: "alerted", completedSteps: [0], notes: WORDS, stewardsNotified: 1 };

// `alerts` and `names` answer the table reads, `workspace` the full read.
function clientOf({ alerts = async () => ({ data: [row()], error: null }), names = async () => ({ data: [{ id: MEMBER, full_name: "Rosa Delgado" }], error: null }), workspace }) {
  const asked = [];
  const rpc = vi.fn(async (name) => (name === "get_member_support_workspace" ? workspace() : resolved));
  const ordered = [];
  const from = (table) => {
    const query = {
      select: () => query,
      eq: (...filter) => { asked.push([table, "eq", ...filter]); return query; },
      neq: (...filter) => { asked.push([table, "neq", ...filter]); return query; },
      in: () => query, order: (...by) => { ordered.push([table, ...by]); return query; }, limit: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (done, failed) => (table === "member_emergency_checklists" ? alerts() : names()).then(done, failed),
    };
    return query;
  };
  return { rpc, from, asked, ordered };
}
const timedOut = async () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
const show = (client, props = {}) => render(<LanguageProvider><MemberSupportView actor={actor} client={client} {...props} /></LanguageProvider>);

describe("a member's urgent words do not wait for the rest of Member support", () => {
  afterEach(() => { window.localStorage.clear(); });

  it.each([["the classic page", {}], ["the Help page", { alt: true }]])("shows them while the full read is still running, on %s", async (_, props) => {
    show(clientOf({ workspace: () => new Promise(() => {}) }), props);
    expect(await screen.findByText(WORDS)).toBeVisible();
    expect(screen.getByText("Rosa Delgado")).toBeVisible();
    expect(screen.getByRole("button", { name: "Resolve alert" })).toBeEnabled();
    expect(screen.getByText(/Committee workspace/i)).toBeVisible();
    expect(screen.getByRole("heading", { name: /Loading worker support…/i })).toBeVisible();
  });

  it("keeps them, with a working Resolve alert, when the full read fails", async () => {
    let open = [row()];
    const client = clientOf({ alerts: async () => ({ data: open, error: null }), workspace: timedOut });
    show(client);
    const failure = await screen.findByRole("alert");
    expect(failure).toHaveAttribute("data-state", "error");
    const words = await screen.findByText(WORDS);
    expect(words.compareDocumentPosition(failure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    open = [];
    screen.getByRole("button", { name: "Resolve alert" }).focus();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Resolve alert" })); });
    expect(client.rpc).toHaveBeenCalledWith(wire.resolve, expect.objectContaining({ p_checklist_id: checklist, p_expected_attempt_id: wire.a }));
    await waitFor(() => expect(screen.queryByText(WORDS)).toBeNull());
    expect(screen.getByText("Alert for Rosa Delgado resolved.")).toBeVisible();
    expect(screen.getByText("Alert for Rosa Delgado resolved.")).toHaveFocus();
    // The short read cannot prove that nobody is waiting.
    expect(screen.queryByText("No open alerts")).toBeNull();
  });

  it("does not move or repeat the alert when the rest of the page arrives", async () => {
    let answer;
    show(clientOf({ workspace: () => new Promise((done) => { answer = done; }) }));
    const card = (await screen.findByText(WORDS)).closest("article");
    await act(async () => { answer({ data: full([fullAlert]), error: null }); });
    expect(await screen.findByRole("button", { name: /save progress|save checklist/i })).toBeVisible();
    expect(screen.getAllByText(WORDS)).toHaveLength(1);
    expect(screen.getByText(WORDS).closest("article")).toBe(card);
    expect(screen.getAllByRole("heading", { name: "Open committee member alerts" })).toHaveLength(1);
  });

  it("stands first as well when only the full read answers", async () => {
    show(clientOf({ alerts: async () => ({ data: null, error: { code: "500" } }), workspace: async () => ({ data: full([fullAlert]), error: null }) }));
    const words = await screen.findByText(WORDS);
    const checklist = screen.getByRole("heading", { name: "Emergency rights checklist" });
    expect(words.compareDocumentPosition(checklist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says there are no open alerts only on the full read's word", async () => {
    let answer;
    show(clientOf({ alerts: async () => ({ data: [], error: null }), workspace: () => new Promise((done) => { answer = done; }) }));
    await act(async () => {});
    expect(screen.queryByText("No open alerts")).toBeNull();
    await act(async () => { answer({ data: full([]), error: null }); });
    expect(await screen.findByText("No open alerts")).toBeVisible();
  });

  it("keeps the words when Try again fails as well, and brings no resolved alert back", async () => {
    let read = async () => ({ data: [row(), row({ id: "alert-2", notes: "Unsafe scaffold.", scenario: "unsafe_work" })], error: null });
    show(clientOf({ alerts: () => read(), workspace: timedOut }));
    await screen.findByText(WORDS);
    read = async () => ({ data: null, error: { code: "57014" } });
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Try again" })); });
    expect(screen.getByText(WORDS)).toBeVisible();
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Resolve alert" })[0]); });
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(screen.getByText("Unsafe scaffold.")).toBeVisible();
  });

  // #16695: the server's answer that an alert is over counts, whatever the page can read next.
  const over = { already_resolved: ["This emergency alert has already been resolved.", "Esta alerta de emergencia ya fue resuelta."], not_open: ["This checklist does not have an open emergency alert.", "Esta lista no tiene una alerta de emergencia abierta."] };
  it.each(["en", "es"].flatMap((lang) => Object.keys(over).flatMap((reason) => ["nothing", "an older copy"].map((next) => [reason, next, lang]))))("offers no Resolve alert again once the server says %s and the next reading brings %s (%s)", async (reason, next, lang) => {
    const both = async () => ({ data: [row(), row({ id: "alert-2", notes: "Unsafe scaffold.", scenario: "unsafe_work" })], error: null });
    let read = both;
    const client = clientOf({ alerts: () => read(), workspace: timedOut });
    render(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} /></LanguageProvider>);
    await screen.findByText(WORDS);
    client.rpc.mockImplementation(async (name) => (name === wire.resolve
      ? { data: null, error: { code: "22023", details: `emergency_alert_${reason}`, message: "refused" } } : timedOut()));
    if (next === "nothing") read = timedOut;
    const name = lang === "es" ? "Resolver alerta" : "Resolve alert";
    const button = screen.getAllByRole("button", { name })[0];
    button.focus();
    await act(async () => { fireEvent.click(button); });
    expect(screen.getByText(over[reason][lang === "es" ? 1 : 0])).toBeVisible();
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(screen.getByText("Unsafe scaffold.")).toBeVisible();
    expect(screen.getAllByRole("button", { name })).toHaveLength(1);
    expect(document.body).not.toHaveFocus();
  });

  it("keeps an alert that only left this Steward's coverage, and a new one on the same checklist", async () => {
    let read = async () => ({ data: [row()], error: null });
    let details = "emergency_alert_not_in_coverage";
    const client = clientOf({ alerts: () => read(), workspace: timedOut });
    show(client);
    await screen.findByText(WORDS);
    client.rpc.mockImplementation(async (name) => (name === wire.resolve ? { data: null, error: { code: "22023", details, message: "refused" } } : timedOut()));
    read = timedOut;
    const resolve = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Resolve alert" })); });
    await resolve();
    expect(screen.getByText(WORDS)).toBeVisible();
    details = "emergency_alert_already_resolved";
    read = async () => ({ data: [row({ alert_attempt_id: wire.b, alerted_at: "2026-12-24T08:00:00Z", notes: "They came back." })], error: null });
    await resolve();
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(screen.getByText("They came back.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Resolve alert" })).toBeEnabled();
  });

  it.each([["en", "Mark alert resolved", "Alert a committee member now"], ["es", "Marcar alerta como resuelta", "Alertar a un miembro del comité ahora"]])("does the same for the member's own alert when the page cannot be read again (%s)", async (lang, name, alertNow) => {
    const own = { ...fullAlert, memberUserId: STEWARD };
    let workspace = async () => ({ data: { ...full([own]), viewerUserId: STEWARD }, error: null });
    const client = clientOf({ alerts: async () => ({ data: [], error: null }), workspace: () => workspace() });
    render(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} /></LanguageProvider>);
    const button = await screen.findByRole("button", { name });
    client.rpc.mockImplementation(async (rpc) => (rpc === wire.resolve
      ? { data: null, error: { code: "22023", details: "emergency_alert_already_resolved", message: "refused" } } : workspace()));
    workspace = timedOut;
    await act(async () => { fireEvent.click(button); });
    expect(screen.getByText(over.already_resolved[lang === "es" ? 1 : 0])).toBeVisible();
    expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByRole("button", { name: alertNow })).toBeEnabled();
  });

  it("never says no open alerts on return to a chapter whose alerts are loaded", async () => {
    const other = { ...actor, chapterId: "chapter-2" };
    let read = async () => ({ data: [row()], error: null }), answer = async () => ({ data: full([fullAlert]), error: null });
    const client = clientOf({ alerts: () => read(), workspace: () => answer() });
    const page = (who) => <LanguageProvider><MemberSupportView actor={who} client={client} /></LanguageProvider>;
    const { rerender } = render(page(actor));
    await screen.findByRole("button", { name: "Save progress" });
    answer = () => new Promise(() => {});
    await act(async () => { rerender(page(other)); });
    expect(await screen.findByText(WORDS)).toBeVisible();
    read = () => new Promise(() => {});
    await act(async () => { rerender(page(actor)); });
    expect(screen.queryByText("No open alerts")).toBeNull();
    expect(screen.getAllByText(WORDS)).toHaveLength(1);
  });

  it("does not read the member's words out as the reason of a waiting button", async () => {
    show(clientOf({ workspace: () => new Promise(() => {}) }), { alt: true });
    await screen.findByText(WORDS);
    const button = screen.getByRole("button", { name: "Match my situation" });
    expect(document.getElementById(button.getAttribute("aria-describedby"))).not.toHaveTextContent(WORDS);
    expect(button).toHaveAccessibleDescription(/Loading worker support…/i);
  });

  it("shows nothing beside a refusal the page is told about", async () => {
    show(clientOf({ workspace: async () => ({ data: null, error: { code: "42501", message: "not allowed" } }) }));
    await waitFor(() => expect(document.querySelector("[data-state='unauthorized']")).not.toBeNull());
    expect(screen.queryByText(WORDS)).toBeNull();
  });

  // #15918 (BUG-UG-WEB-URGENT-ALERT-LATE-NAME-STAYS-MEMBER-20261225):
  // when only the member's name is late on the first short read, show the
  // fallback word immediately and ask once more so the card updates with the name.
  it.each([
    ["en", "Worker"],
    ["es", "Trabajador/a"],
  ])("asks once more when only the member name loads late (%s)", async (lang, fallback) => {
    let releaseSecondNames;
    let nameCalls = 0;
    const names = () => {
      nameCalls += 1;
      if (nameCalls === 1) return Promise.reject(new Error("late"));
      return new Promise((resolve) => {
        releaseSecondNames = () => resolve({ data: [{ id: MEMBER, full_name: "Rosa Delgado" }], error: null });
      });
    };
    render(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={clientOf({ names, workspace: timedOut })} /></LanguageProvider>);
    expect(await screen.findByText(WORDS)).toBeVisible();
    expect(screen.getByText(fallback)).toBeVisible();
    await waitFor(() => expect(releaseSecondNames).toBeTypeOf("function"));
    await act(async () => { releaseSecondNames(); });
    expect(await screen.findByText("Rosa Delgado")).toBeVisible();
    expect(screen.queryByText(fallback)).toBeNull();
    expect(nameCalls).toBe(2);
  });

  it("does not ask for alert names a second time once the full read is already ready", async () => {
    let nameCalls = 0;
    const names = async () => {
      nameCalls += 1;
      return { data: [], error: null };
    };
    let resolveAlerts;
    const client = clientOf({
      alerts: () => new Promise((resolve) => { resolveAlerts = () => resolve({ data: [row()], error: null }); }),
      names,
      workspace: async () => ({ data: full([fullAlert]), error: null }),
    });
    show(client);
    expect(await screen.findByText("Rosa Delgado")).toBeVisible();
    await act(async () => { resolveAlerts(); });
    await act(async () => {});
    expect(nameCalls).toBe(1);
    expect(screen.getByText("Rosa Delgado")).toBeVisible();
  });
});

// Use the shared sealed transport here. Only the HTTP and table replies are synthetic.
describe("a definite workspace refusal ends access to the short alert", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  const reply = (status, body = { error: "not-authorized" }) => ({ status, ok: status === 200, json: async () => body });
  const retry = (lang = "en") => act(async () => { fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Intentar de nuevo" : "Try again" })); });
  const hidden = () => {
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(screen.queryByText("Rosa Delgado")).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Resolve alert|Resolver alerta)$/ })).toBeNull();
  };
  function sealed(options) {
    const client = clientOf(options);
    client.auth = { getSession: async () => ({ data: { session: { access_token: "synthetic" } }, error: null }) };
    return client;
  }

  function bound(userId, options) {
    const session = { user: { id: userId }, access_token: "synthetic" };
    const getSession = vi.fn().mockResolvedValue({ data: { session }, error: null });
    const sharedClient = { auth: { getSession } };
    const tables = clientOf(options);
    const writer = createSessionBoundWriter({ session, sharedClient, createSessionClient: () => tables });
    const bind = () => createSessionBoundDataClient(writer, sharedClient);
    return { client: bind(), getSession, bind };
  }

  it.each(["en", "es"])("keeps a sealed refusal across accounts, roles and reopening the page (%s)", async (lang) => {
    const other = { ...actor, userId: "other-steward" };
    const late = Promise.withResolvers(), otherFull = Promise.withResolvers();
    const a = bound(STEWARD, { alerts: vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue({ data: [row()] }) });
    const b = bound(other.userId, { alerts: async () => ({ data: [row({ notes: "Other account" })] }),
      names: async () => ({ data: [] }) });
    const fetcher = vi.fn().mockResolvedValueOnce(reply(403, { error: "mfa-required" }))
      .mockReturnValueOnce(otherFull.promise).mockResolvedValue(reply(503));
    vi.stubGlobal("fetch", fetcher);
    const page = (who, { client }) => <LanguageProvider lang={lang}><MemberSupportView actor={who} client={client} /></LanguageProvider>;
    const view = render(page(actor, a));
    await screen.findByText(lang === "es" ? "Se requiere verificación en dos pasos" : "Two-step sign-in required");
    view.rerender(page(other, b));
    await screen.findByText("Other account");
    await act(async () => { late.resolve({ data: [row()] }); });
    expect(screen.queryByText(WORDS)).toBeNull();
    view.rerender(page({ ...actor, selectedHat: "member" }, a));
    await act(async () => { otherFull.resolve(reply(200, { data: full([fullAlert]) })); });
    hidden();
    expect(screen.queryByText("Other account")).toBeNull();
    const restored = page({ ...actor, organizationRoles: ["steward"] }, { client: a.bind() });
    await act(async () => { view.rerender(restored); });
    hidden();
    view.unmount();
    await act(async () => { render(restored); });
    hidden();
    fetcher.mockResolvedValueOnce(reply(200, { data: full([{ ...fullAlert, notes: "Authorized again" }]) }));
    fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Intentar de nuevo" : "Try again" }));
    expect(await screen.findByText("Authorized again")).toBeVisible();
    expect(screen.getByRole("button", { name: lang === "es" ? "Resolver alerta" : "Resolve alert" })).toBeEnabled();
  });

  it("distinguishes a bound account change from an inconclusive session check", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(503)));
    const { client, getSession } = bound(STEWARD, {});
    show(client);
    await screen.findByText(WORDS);
    getSession.mockResolvedValue({ data: { session: null }, error: { status: 503 } });
    await retry();
    expect(screen.getByText(WORDS)).toBeVisible();
    getSession.mockResolvedValue({ data: { session: { user: { id: "someone-else" }, access_token: "other" } } });
    await retry();
    hidden();
  });

  it.each([[403, "not-authorized"], [401, "not-authorized"], [403, "step-up-required"]])("discards a late short answer after HTTP %i %s until a fresh authorized workspace", async (status, error) => {
    const fetcher = vi.fn().mockResolvedValueOnce(reply(status, { error })).mockResolvedValueOnce(reply(503))
      .mockResolvedValueOnce(reply(200, { data: full([{ ...fullAlert, notes: "Newly authorized words" }]) }));
    vi.stubGlobal("fetch", fetcher);
    const gate = Promise.withResolvers();
    const alerts = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValue({ data: [row()] });
    show(sealed({ alerts }));
    await act(async () => {});
    expect(alerts).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
    if (status === 401) expect(screen.getByText("Sign in again to open worker support.")).toBeVisible();
    if (error === "step-up-required") expect(screen.getByText(/Use your password/)).toBeVisible();
    await act(async () => { gate.resolve({ data: [row()] }); });
    hidden();
    await retry();
    hidden();
    await retry();
    expect(screen.getByText("Newly authorized words")).toBeVisible();
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(screen.getByRole("button", { name: "Resolve alert" })).toBeEnabled();
  });

  it.each(["mfa", "member", "authorized", "outage"])("handles a late %s response after the display deadline", async (verdict) => {
    vi.useFakeTimers();
    try {
      const delayed = Promise.withResolvers();
      vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(delayed.promise).mockResolvedValue(reply(503)));
      show(sealed({}));
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
      expect(screen.getByText(WORDS)).toBeVisible();
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
      const replies = {
        mfa: reply(403, { error: "mfa-required" }),
        member: reply(200, { data: { ...full([]), staff: false, supportAccess: { mode: "member" } } }),
        authorized: reply(200, { data: full([{ ...fullAlert, notes: "Late private words" }]) }),
        outage: reply(503),
      };
      await act(async () => { delayed.resolve(replies[verdict]); });
      expect(screen.queryByText("Late private words")).toBeNull();
      const denied = verdict === "mfa" || verdict === "member";
      if (denied) hidden();
      else expect(screen.getByText(WORDS)).toBeVisible();
      await retry();
      if (denied) hidden();
      else expect(screen.getByText(WORDS)).toBeVisible();
    } finally { vi.useRealTimers(); }
  });

  it.each(["denied", "member"])("records a superseded %s verdict before applying display order", async (verdict) => {
    const first = Promise.withResolvers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(503)).mockReturnValueOnce(first.promise)
      .mockResolvedValue(reply(503)));
    show(sealed({}));
    await screen.findByText(WORDS);
    await retry();
    await retry();
    await act(async () => { first.resolve(verdict === "denied" ? reply(403)
      : reply(200, { data: { ...full([]), staff: false, supportAccess: { mode: "member" } } })); });
    hidden();
    await retry();
    hidden();
  });

  it.each([false, true])("applies a refused retry even when a newer retry fails (outage first: %s)", async (outageFirst) => {
    const first = Promise.withResolvers(), second = Promise.withResolvers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(503)).mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise).mockResolvedValue(reply(503)));
    show(sealed({}));
    await screen.findByText(WORDS);
    await retry();
    await retry();
    if (outageFirst) await act(async () => { second.resolve(reply(503)); });
    await act(async () => { first.resolve(reply(403)); });
    hidden();
    if (!outageFirst) await act(async () => { second.resolve(reply(503)); });
    await retry();
    hidden();
  });

  it("does not let an older refusal replace a newer authorized retry", async () => {
    const first = Promise.withResolvers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(503)).mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(reply(200, { data: full([{ ...fullAlert, notes: "New authorization" }]) })));
    show(sealed({}));
    await screen.findByText(WORDS);
    await retry();
    await retry();
    await act(async () => { first.resolve(reply(403)); });
    expect(screen.getByText("New authorization")).toBeVisible();
  });

  // The refusal belongs to chapter A and arrives while chapter B is on screen.
  // On return nothing kept from A may be drawn, not even for one render.
  it.each([["en", "short"], ["es", "short"], ["en", "full"], ["es", "full"]])("shows nothing kept from a chapter that was refused while another was open (%s, %s read)", async (lang, kept) => {
    const other = { ...actor, chapterId: "chapter-2" };
    const refusal = Promise.withResolvers();
    const alerts = vi.fn().mockResolvedValueOnce({ data: [row()] }).mockResolvedValue({ error: { code: "57014" } });
    const fetcher = vi.fn();
    if (kept === "full") fetcher.mockResolvedValueOnce(reply(200, { data: full([fullAlert]) }));
    fetcher.mockReturnValueOnce(refusal.promise).mockResolvedValue(reply(503));
    vi.stubGlobal("fetch", fetcher);
    const client = sealed({ alerts });
    const page = (who, refreshKey) => <LanguageProvider lang={lang}><MemberSupportView actor={who} client={client} refreshKey={refreshKey} /></LanguageProvider>;
    const view = render(page(actor, 0));
    expect(await screen.findByText(WORDS)).toBeVisible();
    if (kept === "full") await act(async () => { view.rerender(page(actor, 1)); });
    await act(async () => { view.rerender(page(other, 1)); });
    hidden();
    await act(async () => { refusal.resolve(reply(403)); });
    const drawn = [];
    const watch = new MutationObserver(() => drawn.push(document.body.textContent));
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await act(async () => { view.rerender(page(actor, 1)); });
    watch.disconnect();
    expect(drawn.join(" ")).not.toContain(WORDS);
    hidden();
    await retry(lang);
    hidden();
  });

  it("keeps what was read before a refusal away after another screen has recovered", async () => {
    const alerts = vi.fn().mockResolvedValueOnce({ data: [row()] }).mockResolvedValue({ error: { code: "57014" } });
    const refusal = Promise.withResolvers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(503)).mockReturnValueOnce(refusal.promise)
      .mockResolvedValueOnce(reply(200, { data: full([fullAlert]) })).mockResolvedValue(reply(503)));
    const client = sealed({ alerts });
    show(client);
    expect(await screen.findByText(WORDS)).toBeVisible();
    const load = () => createMemberSupportAdapter(client).load(actor);
    let first;
    await act(async () => { first = load(); refusal.resolve(reply(403)); await first; });
    hidden();
    await act(async () => { await load(); });
    hidden();
    await retry();
    hidden();
  });

  // The Steward desk reads the whole workspace only when its own read is refused.
  const deskClient = () => {
    const client = sealed({});
    client.rpc.mockImplementation(async (name) => name === "list_steward_requests"
      ? { data: null, error: { code: "42501", message: "not allowed" } } : { data: [], error: null });
    return client;
  };
  it.each([["en", "mfa-required"], ["es", "mfa-required"], ["en", "not-authorized"], ["es", "step-up-required"]])("remembers a refusal the Steward desk met first (%s, %s)", async (lang, error) => {
    const client = deskClient();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(403, { error })).mockResolvedValue(reply(503)));
    expect(await readOpenStewardAlerts(client, actor)).toEqual({ status: "refused", alerts: [] });
    await act(async () => { render(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} /></LanguageProvider>); });
    hidden();
    await retry(lang);
    hidden();
  });

  it("clears an open page when the desk's refusal arrives after the desk stopped waiting", async () => {
    const client = deskClient(), late = Promise.withResolvers();
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(reply(503)));
    vi.useFakeTimers();
    try {
      const desk = readOpenStewardAlerts(client, actor, { directReadMs: 1_000 });
      await vi.advanceTimersByTimeAsync(1_100);
      expect(await desk).toEqual({ status: "failed", alerts: [] });
    } finally { vi.useRealTimers(); }
    show(client);
    expect(await screen.findByText(WORDS)).toBeVisible();
    await act(async () => { late.resolve(reply(403)); });
    hidden();
    await retry();
    hidden();
  });

  it.each(["en", "es"])("answers a second alert after the first is saved, with the workspace still out (%s)", async (lang) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(503)));
    const alerts = vi.fn().mockResolvedValueOnce({ data: [row(), row({ id: MEMBER, alert_attempt_id: wire.b, notes: "Unsafe scaffold." })] })
      .mockResolvedValue({ error: { code: "57014" } });
    const client = sealed({ alerts });
    client.rpc.mockImplementation(async (_name, { p_checklist_id: id, p_expected_attempt_id: attemptId }) => ({ data: { ...resolved.data, id, attemptId }, error: null }));
    render(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} /></LanguageProvider>);
    const name = lang === "es" ? "Resolver alerta" : "Resolve alert";
    expect(await screen.findByText("Unsafe scaffold.")).toBeVisible();
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name })[0]); });
    expect(screen.queryByText(WORDS)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
    expect(client.rpc.mock.calls.filter(([rpc]) => rpc === wire.resolve).map(([, args]) => [args.p_checklist_id, args.p_expected_attempt_id])).toEqual([[checklist, wire.a], [MEMBER, wire.b]]);
    expect(screen.queryByText("Unsafe scaffold.")).toBeNull();
  });

  it.each([false, true])("keeps the Resolve acknowledgement anonymous after a refusal (late write: %s)", async (late) => {
    const saved = Promise.withResolvers();
    const client = sealed({});
    client.rpc.mockReturnValueOnce(saved.promise);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(503)).mockResolvedValueOnce(reply(403, { error: "mfa-required" }))
      .mockResolvedValue(reply(503)));
    show(client);
    await screen.findByText(WORDS);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Resolve alert" })); });
    if (late) await retry();
    await act(async () => { saved.resolve(resolved); });
    hidden();
    expect(screen.queryByText(/Rosa Delgado/)).toBeNull();
    expect(screen.getByText("Emergency alert resolved.")).toBeVisible();
  });

  it("retires cached words and a pending name retry even if the next read fails", async () => {
    const gate = Promise.withResolvers();
    const names = vi.fn().mockResolvedValueOnce({ data: [] }).mockReturnValueOnce(gate.promise);
    const alerts = vi.fn().mockResolvedValueOnce({ data: [row()] }).mockResolvedValueOnce({ data: [row()] })
      .mockResolvedValue({ error: { code: "57014" } });
    const refusal = Promise.withResolvers();
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(refusal.promise).mockResolvedValue(reply(503)));
    show(sealed({ alerts, names }), { alt: true });
    expect(await screen.findByText(WORDS)).toBeVisible();
    expect(names).toHaveBeenCalledTimes(2);
    await act(async () => { refusal.resolve(reply(403)); });
    hidden();
    await act(async () => { gate.resolve({ data: [{ id: MEMBER, full_name: "Rosa Delgado" }] }); });
    await retry();
    hidden();
  });

  it("removes the open alert on a refused Check my alert without losing or resending the unanswered one", async () => {
    const client = sealed({});
    const send = vi.fn(async () => ({ status: 504, error: { code: "ERROR" } }));
    client.rpc.mockImplementation(async (name) => name === "alert_member_emergency_steward" ? send() : { data: [] });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(200, { data: full([fullAlert]) }))
      .mockResolvedValueOnce(reply(403)).mockResolvedValueOnce(reply(503)));
    show(client);
    expect(await screen.findByText(WORDS)).toBeVisible();
    const press = (name) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
    await press("Alert a committee member now");
    await press("Check my alert");
    hidden();
    await press("Check my alert");
    hidden();
    expect(screen.getByRole("button", { name: "Check my alert" })).toBeEnabled();
    expect(send).toHaveBeenCalledOnce();
  });

  it("keeps a short alert through an outage but retires it on a confirmed sign-out", async () => {
    const client = sealed({});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(503)));
    show(client);
    expect(await screen.findByText(WORDS)).toBeVisible();
    client.auth.getSession = async () => ({ data: { session: null }, error: { status: 503 } });
    await retry();
    expect(screen.getByText(WORDS)).toBeVisible();
    client.auth.getSession = async () => ({ data: { session: null }, error: null });
    await retry();
    hidden();
  });
});

describe("the short read", () => {
  it("asks for the open alerts of other members in this organization only", async () => {
    const client = clientOf({});
    expect(await readStewardAlertWords(client, actor)).toEqual([expect.objectContaining({ id: checklist, memberLabel: "Rosa Delgado", notes: WORDS, completedSteps: [0] })]);
    expect(client.asked).toEqual([
      ["member_emergency_checklists", "eq", "organization_id", ORG],
      ["member_emergency_checklists", "eq", "status", "alerted"],
      ["member_emergency_checklists", "neq", "member_user_id", STEWARD],
    ]);
    // The full read's order: a card must not move when that read lands.
    expect(client.ordered).toEqual([["member_emergency_checklists", "updated_at", { ascending: false }]]);
  });
  it("still brings the words when the names do not load", async () => {
    const rows = await readStewardAlertWords(clientOf({ names: async () => { throw new Error("offline"); } }), actor);
    expect(rows).toEqual([expect.objectContaining({ memberLabel: "Member", notes: WORDS })]);
    // The phones put their own word there, in the reader's language.
    const unnamed = await readStewardAlertWords(clientOf({ names: async () => { throw new Error("offline"); } }), actor, { unnamed: "" });
    expect(unnamed).toEqual([expect.objectContaining({ memberLabel: "", notes: WORDS })]);
  });
  it("does not let a name that never comes hold the words back", async () => {
    vi.useFakeTimers();
    try {
      const rows = readStewardAlertWords(clientOf({ names: () => new Promise(() => {}) }), actor);
      await vi.advanceTimersByTimeAsync(2_100);
      expect(await rows).toEqual([expect.objectContaining({ memberLabel: "Member", notes: WORDS })]);
    } finally { vi.useRealTimers(); }
  });
  it.each(["member", "coordinator", "advisor", "admin", "vp"])("reads nothing under the %s hat", async (selectedHat) => {
    const client = clientOf({});
    expect(await readStewardAlertWords(client, { ...actor, selectedHat, organizationRoles: [selectedHat] })).toBeNull();
    expect(client.asked).toEqual([]);
  });
  it("says it does not know when the read fails or nobody can be asked", async () => {
    expect(await readStewardAlertWords(clientOf({ alerts: async () => ({ data: null, error: { code: "57014" } }) }), actor)).toBeNull();
    expect(await readStewardAlertWords(null, actor)).toBeNull();
  });
});
