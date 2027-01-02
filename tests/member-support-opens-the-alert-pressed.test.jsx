import { checklist, resolved, wire } from "./helpers/emergencyResolveFixture";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";

// #15838: Open alert on the Casework desk names the alert that was pressed.
// With several open, Member support starts with that one, as on the phones.
vi.mock("../src/lib/sensitiveContentApi.js", async (original) => {
  const api = await original();
  return { ...api, sensitiveContentRpc: (client, name, args) => client.rpc(name, args) };
});

const ORG = "22222222-2222-4222-8222-222222222222";
const STEWARD = "11111111-1111-4111-8111-111111111111";
const ROSA = "33333333-3333-4333-8333-333333333333";
const ANA = "77777777-7777-4777-8777-777777777777";
const NEWER = "55555555-5555-4555-8555-555555555555";
const ROSAS = "They want me to sign a statement right now.";
const ANAS = "Unsafe scaffold.";
const actor = { userId: STEWARD, selectedOrganizationId: ORG, chapterId: "chapter-1", membershipStatus: "active", selectedHat: "steward", chapterRoles: ["steward"], mfaSatisfied: true };
const rosa = { id: checklist, attemptId: wire.a, memberUserId: ROSA, memberLabel: "Rosa Delgado", scenario: "disciplinary_meeting", status: "alerted", completedSteps: [0], notes: ROSAS, stewardsNotified: 1 };
const ana = { ...rosa, id: NEWER, attemptId: wire.b, memberUserId: ANA, memberLabel: "Ana Torres", scenario: "unsafe_work", notes: ANAS };
const short = (item) => ({
  id: item.id, alert_attempt_id: item.attemptId, member_user_id: item.memberUserId, scenario: item.scenario, status: "alerted", completed_steps: [0],
  notes: item.notes, alerted_at: "2026-12-24T07:33:13Z", stewards_notified: 1, resolved_at: null, updated_at: "2026-12-24T07:33:13Z",
});
const full = (alerts, extra = {}) => ({
  state: "ready", organizationId: ORG, staff: true, configurationStaff: false, supportAccess: { mode: "steward" },
  emergencyChecklists: alerts, accommodations: [], accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 },
  hrDirectory: null, hrContacts: [], onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [], hrTargets: [], ...extra,
});
const never = () => new Promise(() => {});

/** `read` answers the short read of the alerts, `workspace` the full one. */
function clientOf({ read = async () => [ana, rosa], workspace }) {
  const from = (table) => {
    const query = {
      select: () => query, eq: () => query, neq: () => query, in: () => query, order: () => query, limit: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (done, failed) => (table === "member_emergency_checklists"
        ? read().then((rows) => ({ data: rows.map(short), error: null }))
        : Promise.resolve({ data: [{ id: ROSA, full_name: "Rosa Delgado" }, { id: ANA, full_name: "Ana Torres" }], error: null })).then(done, failed),
    };
    return query;
  };
  return { from, rpc: vi.fn(async (name) => (name === "get_member_support_workspace" ? { data: await workspace(), error: null } : resolved)) };
}
const ui = (client, { lang = "en", who = actor, ...props } = {}) => <LanguageProvider lang={lang}><MemberSupportView actor={who} client={client} {...props} /></LanguageProvider>;
const press = (id) => window.history.replaceState({}, "", `/m/support/rights?alert=${id}`);
const order = () => [...document.querySelectorAll("article .member-support-note")].map((note) => note.textContent);
const GONE = {
  en: ["The alert you opened is no longer open.", "The alert you opened is no longer open. This worker is still waiting.", "The alert you opened is no longer open. These workers are still waiting."],
  es: ["La alerta que abriste ya no está abierta.", "La alerta que abriste ya no está abierta. Este trabajador sigue esperando.", "La alerta que abriste ya no está abierta. Estos trabajadores siguen esperando."],
};

describe("Open alert leads to the alert that was pressed", () => {
  beforeEach(() => { press(checklist); });
  afterEach(() => { window.localStorage.clear(); window.history.replaceState({}, "", "/"); });

  it.each([["the classic page", {}], ["the Help page", { alt: true }]])("starts with it and takes the keyboard there while the rest still loads, on %s", async (_, props) => {
    render(ui(clientOf({ workspace: never }), props));
    await screen.findByText(ROSAS);
    expect(order()).toEqual([ROSAS, ANAS]);
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName("Rosa Delgado, Disciplinary meeting"));
    expect(document.activeElement).not.toHaveTextContent("Ana Torres");
  });

  it("keeps it first when the full page arrives, and moves the keyboard only once", async () => {
    let answer;
    render(ui(clientOf({ workspace: () => new Promise((done) => { answer = done; }) })));
    await screen.findByText(ROSAS);
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName("Rosa Delgado, Disciplinary meeting"));
    const other = screen.getAllByRole("button", { name: "Resolve alert" })[1];
    other.focus();
    await act(async () => { answer(full([ana, rosa])); });
    await screen.findByRole("button", { name: /save progress|save checklist/i });
    expect(order()).toEqual([ROSAS, ANAS]);
    expect(other).toHaveFocus();
  });

  it("does not take the keyboard from somebody already using the page", async () => {
    let read;
    render(<><input aria-label="Search" />{ui(clientOf({ read: () => new Promise((done) => { read = done; }), workspace: never }))}</>);
    screen.getByRole("textbox", { name: "Search" }).focus();
    await waitFor(() => expect(read).toBeTypeOf("function"));
    await act(async () => { read([ana, rosa]); });
    await screen.findByText(ROSAS);
    expect(order()).toEqual([ROSAS, ANAS]);
    expect(screen.getByRole("textbox", { name: "Search" })).toHaveFocus();
  });

  it.each(["en", "es"].flatMap((lang) => [[lang, 0, []], [lang, 1, [ana]], [lang, 2, [ana, { ...ana, id: "66666666-6666-4666-8666-666666666666", attemptId: wire.a, notes: "Second." }]]]))("says so first when it is no longer open (%s, %i others waiting)", async (lang, count, others) => {
    render(ui(clientOf({ read: async () => others, workspace: async () => full(others) }), { lang }));
    const line = await screen.findByText(GONE[lang][count]);
    await waitFor(() => expect(line).toHaveFocus());
    if (count) expect(line.compareDocumentPosition(screen.getByText(ANAS)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const list = screen.getByRole("heading", { name: lang === "es" ? "Lista de derechos de emergencia" : "Emergency rights checklist" });
    expect(line.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each(["en", "es"])("says it by itself when the Steward is already using something else, and only then (%s)", async (lang) => {
    let answer;
    const client = clientOf({ read: async () => [ana], workspace: () => new Promise((done) => { answer = done; }) });
    render(<><input aria-label="Search" />{ui(client, { lang })}</>);
    await screen.findByText(ANAS);
    // The live line stands there, empty, before the message comes.
    const live = document.querySelector("[data-opened-alert-gone]");
    expect(live).toHaveTextContent("");
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(live).not.toHaveAttribute("role");
    screen.getByRole("textbox", { name: "Search" }).focus();
    await act(async () => { answer(full([ana])); });
    expect(live).toHaveTextContent(GONE[lang][1]);
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(screen.getByRole("textbox", { name: "Search" })).toHaveFocus();
    expect(screen.getAllByText(GONE[lang][1])).toHaveLength(1);
  });

  it("does not say it a second time when the keyboard goes to the line", async () => {
    render(ui(clientOf({ read: async () => [ana], workspace: async () => full([ana]) })));
    const line = await screen.findByText(GONE.en[1]);
    await waitFor(() => expect(line).toHaveFocus());
    expect(line.closest("[data-opened-alert-gone]")).toHaveAttribute("aria-live", "off");
  });

  it("never calls it closed before the full page has answered", async () => {
    render(ui(clientOf({ read: async () => [ana], workspace: never })));
    await screen.findByText(ANAS);
    expect(screen.queryByText(/no longer open/)).toBeNull();
  });

  it("does not repeat that after the Steward's own Resolve alert", async () => {
    let open = [ana, rosa];
    render(ui(clientOf({ read: async () => open, workspace: async () => full(open) })));
    await screen.findByRole("button", { name: /save progress|save checklist/i });
    open = [ana];
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Resolve alert" })[0]); });
    expect(await screen.findByText("Alert for Rosa Delgado resolved.")).toBeVisible();
    await waitFor(() => expect(order()).toEqual([ANAS]));
    expect(screen.queryByText(/no longer open/)).toBeNull();
  });

  it("says nothing about it in another chapter", async () => {
    const client = clientOf({ read: async () => [], workspace: async () => full([]) });
    const view = render(ui(client));
    await screen.findByText(GONE.en[0]);
    view.rerender(ui(client, { who: { ...actor, chapterId: "chapter-2" } }));
    await waitFor(() => expect(screen.queryByText(/no longer open/)).toBeNull());
  });

  it("keeps it when two-step verification settles after a new tab opens", async () => {
    const client = clientOf({ workspace: async () => full([ana, rosa]) });
    const view = render(ui(client, { who: { ...actor, requireStaffMfa: true, mfaSatisfied: false } }));
    await act(async () => {});
    expect(screen.queryByText(ROSAS)).toBeNull();
    view.rerender(ui(client));
    await screen.findByText(ROSAS);
    expect(order()).toEqual([ROSAS, ANAS]);
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName("Rosa Delgado, Disciplinary meeting"));
  });

  it("leaves order and keyboard alone when no alert was named", async () => {
    window.history.replaceState({}, "", "/m/support/rights");
    render(ui(clientOf({ workspace: async () => full([ana, rosa]) })));
    await screen.findByRole("button", { name: /save progress|save checklist/i });
    expect(order()).toEqual([ANAS, ROSAS]);
    expect(document.body).toHaveFocus();
  });

  it("shows a member nothing about somebody's alert", async () => {
    const member = { ...actor, selectedHat: "member" };
    render(ui(clientOf({ read: async () => [], workspace: async () => full([], { staff: false, supportAccess: undefined }) }), { who: member }));
    await screen.findByRole("button", { name: /save progress|save checklist/i });
    expect(screen.queryByText(/no longer open/)).toBeNull();
    expect(screen.queryByText("Open committee member alerts")).toBeNull();
  });
});
