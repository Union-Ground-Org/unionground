import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextActionsPanel } from "../src/features/caseSignals/CaseSignals.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { alertForRequest, readOpenStewardAlerts } from "../src/features/memberSupport/openStewardAlerts.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadStewardRequests } from "../src/lib/memberApi.js";
import { StewardView } from "../src/views/StewardView.jsx";

// #15838: a member's urgent alert reached the Steward's desk as one more
// ordinary request. The desk now leads with it, on both pages and in the
// request window, and never reads a failed read as "nothing needs action".

// The support read travels through /api/sensitive-content; the double answers it.
vi.mock("../src/lib/sensitiveContentApi.js", async (original) => ({ ...await original(), sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const STEWARD = "11111111-1111-4111-8111-111111111111";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const SENT = "2026-12-24T07:33:13.123456+00:00";
const WORDS = "They want me to sign a statement right now.";

const alertRow = (extra = {}) => ({
  id: "alert-1", memberUserId: MEMBER, memberLabel: "Rosa Delgado", scenario: "disciplinary_meeting",
  status: "alerted", completedSteps: [0], notes: WORDS, alertedAt: SENT, stewardsNotified: 1, ...extra,
});
const support = (rows, extra = {}) => ({ state: "ready", organizationId: ORG, staff: true, emergencyChecklists: rows, ...extra });
const requestRow = (extra = {}) => ({
  id: "request-1", userId: MEMBER, memberName: "Rosa Delgado", memberInitials: "RD", status: "requested", createdAt: SENT, ...extra,
});
const requestPage = async (row) => (await loadStewardRequests({
  rpc: async () => ({ data: [{ id: "r1", user_id: MEMBER, member_name: "Rosa Delgado", status: "requested", created_at: SENT, total_count: 1, ...row }], error: null }),
  from: () => ({ select: async () => ({ data: [], error: null }) }),
})).rows;
const actor = {
  userId: STEWARD, selectedOrganizationId: ORG, selectedHat: "steward",
  organizationRoles: ["steward"], membershipStatus: "active", mfaSatisfied: true,
};

/** A signed-in client whose support read answers `answers` in turn, the last one from then on. */
function clientWith(...answers) {
  let turn = 0;
  return { rpc: vi.fn(async (name) => {
    if (name === "get_case_queue_next_actions") return { data: { enabled: true, items: [], summary: { total: 0, urgent: 0 } }, error: null };
    if (name !== "get_member_support_workspace") return { data: null, error: null };
    const answer = answers[Math.min(turn++, answers.length - 1)];
    return answer instanceof Error ? { data: null, error: answer } : { data: answer, error: null };
  }) };
}
const supportReads = (client) => client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace").length;

function deskApi(queue = [], extra = {}) {
  return {
    loadDesk: vi.fn().mockResolvedValue({
      caseload: [], queue, threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [],
      kpis: { openRequests: queue.length, membersCovered: 12, awaitingReply: 0, broadcasts30d: 0 },
    }),
    triage: vi.fn(), ...extra,
  };
}

function openDesk({ path = "/m/steward/requests", client, queue = [], lang = "en", navigate = vi.fn(), hat = "steward", api = deskApi(queue), refreshKey = 0 }) {
  window.history.replaceState({}, "", path);
  const ui = (key) => <LanguageProvider lang={lang}>
    <WorkspacePages view="steward" location={path} navigate={navigate} hat="steward">
      <StewardView data={{ member: { id: STEWARD, organizationId: ORG } }} api={api} onNotice={vi.fn()}
        caseSignals={{ client, scopeKey: "steward" }}
        supportAlerts={{ client, actor: { ...actor, selectedHat: hat }, refreshKey: key }} />
    </WorkspacePages>
  </LanguageProvider>;
  const view = render(ui(refreshKey));
  return { navigate, refresh: (key) => view.rerender(ui(key)) };
}

afterEach(() => { window.history.replaceState({}, "", "/"); });

describe("What to do next", () => {
  it("names the open alert first, counts it as urgent and leads to Member support", async () => {
    const { navigate } = openDesk({ path: "/m/steward", client: clientWith(support([alertRow()])) });
    const panel = within(await screen.findByTestId("next-actions-panel"));
    const row = within((await panel.findByText("Rosa Delgado")).closest("li"));
    expect(row.getByText("Urgent")).toBeVisible();
    expect(row.getByText("Disciplinary meeting")).toBeVisible();
    expect(row.getByText(/^Alert sent Dec 24, 2026/)).toBeVisible();
    expect(await panel.findByText("1 next action · 1 urgent")).toBeVisible();
    expect(panel.queryByText("Nothing needs action right now.")).toBeNull();
    const link = row.getByRole("link", { name: "Open alert: Rosa Delgado, Disciplinary meeting" });
    expect(link).toHaveAttribute("href", "/m/support/rights?alert=alert-1");
    fireEvent.click(link);
    expect(navigate).toHaveBeenCalledWith("memberSupport", "/m/support/rights?alert=alert-1", null, expect.anything());
  });

  it("keeps the alert ahead of the case actions, and in place when they arrive", async () => {
    const client = clientWith(support([alertRow()]));
    const supportRpc = client.rpc.getMockImplementation();
    let answer;
    const later = new Promise((resolve) => { answer = resolve; });
    client.rpc.mockImplementation(async (name) => (name === "get_case_queue_next_actions"
      ? (await later) && { data: { enabled: true, items: [{ id: "n1", kind: "missing_owner", severity: "critical", caseId: "c1", reference: "GR-1" }], summary: { total: 1, urgent: 1 } }, error: null }
      : supportRpc(name)));
    openDesk({ path: "/m/steward", client });
    const panel = within(await screen.findByTestId("next-actions-panel"));
    const link = await panel.findByRole("link", { name: /^Open alert/ });
    link.focus();
    await act(async () => { answer(true); });
    await panel.findByText("Issue GR-1 needs an owner");
    // The rows already shown stay in place, so the reader keeps theirs.
    expect(link).toHaveFocus();
    expect(panel.getAllByRole("listitem").map((row) => row.querySelector("strong").textContent)).toEqual(["Rosa Delgado", "Issue GR-1 needs an owner"]);
    expect(panel.getByText("2 next actions · 2 urgent")).toBeVisible();
  });

  it("says the alerts could not be loaded, never that nothing needs action, and tries again", async () => {
    openDesk({ path: "/m/steward", client: clientWith(new Error("offline"), support([alertRow()])) });
    const panel = within(await screen.findByTestId("next-actions-panel"));
    expect(await panel.findByText("Open committee member alerts could not be loaded. A worker may be waiting for help.")).toBeVisible();
    expect(panel.queryByText("Nothing needs action right now.")).toBeNull();
    expect(panel.queryByText(/urgent$/)).toBeNull();
    panel.getByRole("button", { name: "Try again" }).focus();
    fireEvent.click(panel.getByRole("button", { name: "Try again" }));
    expect(await panel.findByText("Rosa Delgado")).toBeVisible();
    await waitFor(() => expect(panel.getByRole("heading", { name: "What to do next" })).toHaveFocus());
    expect(panel.queryByRole("alert")).toBeNull();
  });

  it("says so when this session may not read alerts", async () => {
    openDesk({ path: "/m/steward", client: clientWith(support([], { staff: false })) });
    const panel = within(await screen.findByTestId("next-actions-panel"));
    expect(await panel.findByText(/^Your access does not show committee member alerts/)).toBeVisible();
    expect(panel.queryByText("Nothing needs action right now.")).toBeNull();
  });

  it("says nothing needs action once the read finds no open alert, a resolved one included", async () => {
    openDesk({ path: "/m/steward", client: clientWith(support([alertRow({ status: "resolved" }), alertRow({ id: "own", memberUserId: STEWARD })])) });
    const panel = within(await screen.findByTestId("next-actions-panel"));
    expect(await panel.findByText("Nothing needs action right now.")).toBeVisible();
    expect(panel.getByText("0 next actions · 0 urgent")).toBeVisible();
    expect(screen.queryByText("Rosa Delgado")).toBeNull();
  });

  it("still shows the alerts when case next actions are switched off", () => {
    render(<LanguageProvider lang="en"><NextActionsPanel caseSignals={null} hat="steward" lead={{ known: true, count: 1, notice: null, items: [<li key="a">An alert</li>] }} /></LanguageProvider>);
    expect(within(screen.getByRole("region", { name: "What to do next" })).getByText("An alert")).toBeVisible();
  });
});

describe("the strip under the desk's title", () => {
  const strip = () => screen.queryByRole("region", { name: "Open committee member alerts" });
  it("names the alert before every card and leads to it, and speaks once", async () => {
    openDesk({ path: "/m/steward", client: clientWith(support([alertRow()])) });
    const region = await screen.findByRole("region", { name: "Open committee member alerts" });
    expect(region).toHaveTextContent(/^UrgentRosa Delgado · Disciplinary meeting · Alert sent Dec 24, 2026/);
    expect(within(region).getByRole("link", { name: "Open alert: Rosa Delgado, Disciplinary meeting" })).toHaveAttribute("href", "/m/support/rights?alert=alert-1");
    const next = await screen.findByTestId("next-actions-panel");
    expect(region.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region.closest(".home-board__host")).toBeNull();
    expect(region.querySelector("[role]")).toBeNull();
  });

  it("with several, says how many and shows the newest", async () => {
    openDesk({ path: "/m/steward", client: clientWith(support([alertRow({ id: "old", memberLabel: "Old Alert", alertedAt: "2026-12-20T07:00:00Z" }), alertRow()])) });
    const region = await screen.findByRole("region", { name: "Open committee member alerts" });
    expect(region).toHaveTextContent("2 open committee member alerts. The newest: Rosa Delgado");
    expect(region).not.toHaveTextContent("Old Alert");
  });

  it("is absent while loading, with none open, and once the alert is resolved", async () => {
    let answer;
    const client = clientWith(support([]));
    client.rpc.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    openDesk({ path: "/m/steward", client });
    await screen.findByTestId("next-actions-panel");
    expect(strip()).toBeNull();
    expect(answer).toBeTypeOf("function");
    cleanup();
    const { refresh } = openDesk({ path: "/m/steward", client: clientWith(support([alertRow()]), support([])) });
    await screen.findByRole("region", { name: "Open committee member alerts" });
    refresh(1);
    await waitFor(() => expect(strip()).toBeNull());
  });

  it("says once that the alerts could not be read, and keeps the keyboard's place on Try again", async () => {
    openDesk({ path: "/m/steward", client: clientWith(new Error("offline"), support([])) });
    const region = await screen.findByRole("region", { name: "Open committee member alerts" });
    expect(screen.getAllByRole("alert")).toEqual([within(region).getByRole("alert")]);
    const again = within(region).getByRole("button", { name: "Try again" });
    again.focus();
    fireEvent.click(again);
    await waitFor(() => expect(strip()).toBeNull());
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("reads in Spanish", async () => {
    openDesk({ path: "/m/steward", lang: "es", client: clientWith(support([alertRow(), alertRow({ id: "b", scenario: "unsafe_work", alertedAt: "2026-12-20T07:00:00Z" })])) });
    expect(await screen.findByRole("region", { name: "Alertas abiertas de miembro del comité" })).toHaveTextContent("2 alertas al comité abiertas. La más reciente: Rosa Delgado · Reunión disciplinaria");
  });
});

describe("Member requests", () => {
  it("keeps an ordinary request separate from a readable alert at the same instant when the server returns no link", async () => {
    const queue = await requestPage({ emergency_checklist_id: null, alert_open: null });
    openDesk({ client: clientWith(support([alertRow()])), queue });
    const alerts = within(await screen.findByRole("region", { name: "Open committee member alerts" }));
    expect(await alerts.findByText("Disciplinary meeting")).toBeVisible();
    const button = await screen.findByRole("button", { name: "Rosa Delgado" });
    const row = within(button.closest(".cwk-request"));
    expect(row.queryByText("Urgent")).toBeNull();
    expect(row.queryByRole("link")).toBeNull();
    fireEvent.click(button);
    const dialog = within(await screen.findByRole("dialog", { name: "Rosa Delgado" }));
    expect(dialog.queryByText("Urgent")).toBeNull();
    expect(dialog.queryByText("Disciplinary meeting")).toBeNull();
    expect(dialog.queryByRole("link", { name: "Open alert" })).toBeNull();
  });

  it.each([
    ["en", "From an open committee member alert: Disciplinary meeting", "Open alert", "Resolving the alert does not close this request"],
    ["es", "De una alerta al comité que sigue abierta: Reunión disciplinaria", "Abrir alerta", "Resolver la alerta no cierra esta solicitud"],
  ])("marks a linked earlier attempt without telling the Steward to close the request again (%s)", async (lang, source, link, separate) => {
    const queue = await requestPage({ emergency_checklist_id: "alert-1", alert_open: true, created_at: "2026-12-24T07:20:00Z" });
    openDesk({ client: clientWith(support([alertRow()])), queue, lang });
    await screen.findByText(source);
    fireEvent.click(screen.getByRole("button", { name: "Rosa Delgado" }));
    const dialog = await screen.findByRole("dialog", { name: "Rosa Delgado" });
    expect(within(dialog).getByRole("link", { name: link })).toBeVisible();
    expect(dialog).not.toHaveTextContent(separate);
    expect(document.body.textContent).not.toContain(WORDS);
  });

  it("puts the alert above the list, marks its request and leaves the others alone", async () => {
    const other = requestRow({ id: "request-2", createdAt: "2026-12-20T10:00:00+00:00" });
    openDesk({ client: clientWith(support([alertRow()])), queue: [requestRow(), other] });
    const alerts = within(await screen.findByRole("region", { name: "Open committee member alerts" }));
    expect(await alerts.findByText("Disciplinary meeting")).toBeVisible();
    const [marked, plain] = [...document.querySelectorAll(".cwk-request")].map((row) => within(row));
    expect(marked.getByText("From an open committee member alert: Disciplinary meeting")).toBeVisible();
    expect(marked.getByText("Urgent")).toBeVisible();
    expect(marked.getByRole("link", { name: "Open alert: Rosa Delgado, Disciplinary meeting" })).toHaveAttribute("href", "/m/support/rights?alert=alert-1");
    expect(plain.queryByText("Urgent")).toBeNull();
    expect(plain.queryByRole("link")).toBeNull();
    const spoken = document.querySelector("[data-steward-alerts-announcement]");
    expect(spoken).toHaveTextContent("1 open committee member alert");
    // Orca with Chrome stays silent when text arrives in a role="status".
    expect(spoken).toHaveAttribute("aria-live", "polite");
    expect(spoken).not.toHaveAttribute("role");
  });

  it("the request window names the situation, leads to the alert and never shows the member's words", async () => {
    const { navigate } = openDesk({ client: clientWith(support([alertRow()])), queue: [requestRow()] });
    await screen.findByText("From an open committee member alert: Disciplinary meeting");
    fireEvent.click(screen.getByRole("button", { name: "Rosa Delgado" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Rosa Delgado" }));
    expect(dialog.getByText("Topic").nextElementSibling).toHaveTextContent("Disciplinary meeting");
    expect(dialog.getByText(/This request came from an open committee member alert\..*Resolving the alert does not close this request/)).toBeVisible();
    expect(document.body.textContent).not.toContain(WORDS);
    fireEvent.click(dialog.getByRole("link", { name: "Open alert" }));
    expect(navigate).toHaveBeenCalledWith("memberSupport", "/m/support/rights?alert=alert-1", null, expect.anything());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("the request window says when it could not check for an alert", async () => {
    openDesk({ client: clientWith(new Error("offline")), queue: [requestRow()] });
    expect(await screen.findByText("Open committee member alerts could not be loaded. A worker may be waiting for help.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Rosa Delgado" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Rosa Delgado" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("could not be loaded");
  });

  it("drops the alert after it was resolved and the notice is opened again", async () => {
    const client = clientWith(support([alertRow()]), support([]));
    const { refresh } = openDesk({ client, queue: [requestRow()] });
    await screen.findByText("From an open committee member alert: Disciplinary meeting");
    refresh(1);
    await waitFor(() => expect(screen.queryByText("Urgent")).toBeNull());
    expect(screen.queryByRole("region", { name: "Open committee member alerts" })).toBeNull();
    expect(supportReads(client)).toBe(2);
  });

  it("reads again when the reader comes back to a desk left open", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const client = clientWith(support([]), support([alertRow()]));
    openDesk({ client });
    await waitFor(() => expect(supportReads(client)).toBe(1));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(supportReads(client)).toBe(1);
    now.mockReturnValue(1_000_000 + 60_000);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(await screen.findByText("Disciplinary meeting")).toBeVisible();
    now.mockRestore();
  });

  it("shows the alerts when the desk itself could not be loaded", async () => {
    openDesk({ client: clientWith(support([alertRow()])), api: deskApi([], { loadDesk: vi.fn().mockRejectedValue(new Error("offline")) }) });
    expect(await screen.findByText("Rosa Delgado")).toBeVisible();
  });

  it("reads nothing under another hat or on another desk page", async () => {
    const client = clientWith(support([alertRow()]));
    openDesk({ client, hat: "admin" });
    await screen.findByText(/No worker requests yet/);
    expect(supportReads(client)).toBe(0);
    cleanup();
    openDesk({ client, path: "/m/steward/caseload" });
    await screen.findAllByText("Your issues");
    expect(supportReads(client)).toBe(0);
  });

  it("reads in Spanish", async () => {
    openDesk({ client: clientWith(support([alertRow({ scenario: "unsafe_work" })])), queue: [requestRow()], lang: "es" });
    const alerts = within(await screen.findByRole("region", { name: "Alertas abiertas de miembro del comité" }));
    expect(await alerts.findByText("Trabajo inseguro")).toBeVisible();
    expect(alerts.getByText("Urgente")).toBeVisible();
    expect(alerts.getByRole("link", { name: "Abrir alerta: Rosa Delgado, Trabajo inseguro" })).toBeVisible();
    expect(screen.getByText("De una alerta al comité que sigue abierta: Trabajo inseguro")).toBeVisible();
  });
});

describe("the desk's own read of the alerts", () => {
  const chapterActor = { ...actor, chapterId: "chapter-1" };
  const table = { id: "alert-1", member_user_id: MEMBER, scenario: "unsafe_work", alerted_at: SENT };
  /** `tables` answers each table read; the full Member support read answers `full`. */
  function directClient({ alerts = [table], chapter = [{ id: "chapter-1" }], refusal = null, full = support([]) } = {}) {
    const asked = [];
    const answers = { member_emergency_checklists: alerts, chapters: chapter, member_profiles: [{ id: MEMBER, full_name: "Rosa Delgado" }] };
    return { asked,
      from: (name) => {
        const query = { then: (done, failed) => Promise.resolve({ data: answers[name], error: null }).then(done, failed) };
        for (const step of ["eq", "neq", "in"]) query[step] = (...args) => { asked.push([name, step, ...args]); return query; };
        query.select = (columns) => { asked.push([name, "select", columns]); return query; };
        return query;
      },
      rpc: vi.fn(async (name) => (name === "list_steward_requests" ? { data: refusal ? null : [], error: refusal } : { data: full, error: null })) };
  }

  it("asks for the open alerts of this organization without the member's words", async () => {
    const client = directClient();
    expect(await readOpenStewardAlerts(client, chapterActor)).toEqual({ status: "ready", alerts: [
      { id: "alert-1", memberUserId: MEMBER, memberLabel: "Rosa Delgado", scenario: "unsafe_work", alertedAt: SENT },
    ] });
    expect(client.asked).toContainEqual(["member_emergency_checklists", "select", "id,member_user_id,scenario,alerted_at"]);
    expect(client.asked).toContainEqual(["member_emergency_checklists", "eq", "organization_id", ORG]);
    expect(client.asked).toContainEqual(["member_emergency_checklists", "eq", "status", "alerted"]);
    expect(supportReads(client)).toBe(0);
  });

  it("trusts an empty answer only when the chapter shows and the Steward may act", async () => {
    const proven = directClient({ alerts: [] });
    expect(await readOpenStewardAlerts(proven, chapterActor)).toEqual({ status: "ready", alerts: [] });
    expect(supportReads(proven)).toBe(0);
    for (const unproven of [{ chapter: [] }, { refusal: { code: "42501", message: "steward role required" } }]) {
      const client = directClient({ alerts: [], full: support([], { staff: false }), ...unproven });
      expect(await readOpenStewardAlerts(client, chapterActor)).toEqual({ status: "refused", alerts: [] });
      expect(supportReads(client)).toBe(1);
    }
  });
});

describe("a phone that would rather say soon that there is no answer", () => {
  it("does not start the heavier read after a read without an answer, and the website still does", async () => {
    vi.useFakeTimers();
    try {
      const silent = { from: () => { const query = { then: () => undefined }; for (const step of ["select", "eq", "neq", "in"]) query[step] = () => query; return query; }, rpc: vi.fn(() => new Promise(() => {})) };
      const source = { ...actor, chapterId: "chapter-1" };
      let phone; void readOpenStewardAlerts(silent, source, { directReadMs: 8_000 }).then((answer) => { phone = answer; });
      await vi.advanceTimersByTimeAsync(7_900);
      expect(phone).toBeUndefined();
      await vi.advanceTimersByTimeAsync(200);
      expect(phone).toEqual({ status: "failed", alerts: [] });
      expect(silent.rpc.mock.calls.map(([name]) => name)).toEqual(["list_steward_requests"]);
      void readOpenStewardAlerts(silent, source).catch(() => {});
      await vi.advanceTimersByTimeAsync(5_100);
      expect(silent.rpc.mock.calls.length).toBe(3);
    } finally { vi.useRealTimers(); }
  });

  it("gives the phones an answer in the same time when the first read fails late and the full read stalls", async () => {
    vi.useFakeTimers();
    try {
      const query = { then: () => undefined }; for (const step of ["select", "eq", "neq", "in"]) query[step] = () => query;
      const client = { from: () => query, rpc: vi.fn((name) => name === "list_steward_requests"
        ? new Promise((_, reject) => { setTimeout(() => reject(new Error("connection lost")), 7_000); }) : new Promise(() => {})) };
      let phone; void readOpenStewardAlerts(client, { ...actor, chapterId: "chapter-1" }, { directReadMs: 8_000 }).then((answer) => { phone = answer; });
      await vi.advanceTimersByTimeAsync(7_900);
      expect(client.rpc.mock.calls.length).toBe(2);
      expect(phone).toBeUndefined();
      await vi.advanceTimersByTimeAsync(200);
      expect(phone).toEqual({ status: "failed", alerts: [] });
    } finally { vi.useRealTimers(); }
  });
});

describe("which request belongs to an alert", () => {
  const alerts = [{ memberUserId: MEMBER, alertedAt: SENT }];
  it("needs the same member and the same moment", () => {
    expect(alertForRequest(alerts, { userId: MEMBER, createdAt: "2026-12-24T07:33:13.123456Z" })).toBe(alerts[0]);
    expect(alertForRequest(alerts, { userId: STEWARD, createdAt: SENT })).toBeNull();
    expect(alertForRequest(alerts, { userId: MEMBER, createdAt: "2026-12-24T07:33:14Z" })).toBeNull();
    expect(alertForRequest([{ memberUserId: MEMBER, alertedAt: null }], { userId: MEMBER, createdAt: null })).toBeNull();
  });

  it("follows the link the server names, for every try of an open alert and for none that was resolved", () => {
    const open = [{ id: "alert-1", memberUserId: MEMBER, alertedAt: SENT }];
    // An earlier try that reached nobody has another moment and the same alert.
    const earlier = { userId: MEMBER, createdAt: "2026-12-24T07:20:00Z" };
    expect(alertForRequest(open, earlier)).toBeNull();
    expect(alertForRequest(open, { ...earlier, alertId: "alert-1", alertOpen: true })).toBe(open[0]);
    // The same situation resolved before and sent again is the same alert row.
    expect(alertForRequest(open, { ...earlier, alertId: "alert-1", alertOpen: false })).toBeNull();
    expect(alertForRequest(open, { userId: MEMBER, createdAt: SENT, alertId: "alert-1", alertOpen: false })).toBeNull();
    expect(alertForRequest([], { ...earlier, alertId: "alert-1", alertOpen: true })).toBeNull();
  });

  it("distinguishes a missing link field on a legacy server from an explicit null", async () => {
    expect((await requestPage({ emergency_checklist_id: "alert-1", alert_scenario: "unsafe_work", alert_open: true }))[0]).toMatchObject({ alertId: "alert-1", alertOpen: true });
    expect((await requestPage({ emergency_checklist_id: null, alert_open: null }))[0]).toMatchObject({ alertId: null, alertOpen: false });
    expect((await requestPage({}))[0]).not.toHaveProperty("alertId");
  });
});
