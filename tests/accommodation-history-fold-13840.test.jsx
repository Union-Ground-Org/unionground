// REQ-UNIONGROUND-ACCOMMODATION-STATUS-REASON-HISTORY-AND-NOTICE-20261210
// (#13840, Dec 10, 2026; standards 4.1 Member
// support): a changed accommodation request carries a "History (n)" fold under
// its reason, closed at first, the same for the member and on the staff desk.
// Each change, newest first, reads from and to, who recorded it by role, when
// in the reader's zone, and its reason. These rows carry no change id (a
// database before #14122), so an older change reads "Reason given"; with ids
// the words open through the protected reveal path
// (accommodation-history-reasons-fold-14122.test.jsx).
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(cleanup);
vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const STAFF = "11111111-1111-4111-8111-111111111111";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const staffActor = { userId: STAFF, selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "steward", organizationRoles: ["steward"], mfaSatisfied: true };
const memberActor = { userId: MEMBER, selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "member", organizationRoles: [], mfaSatisfied: true };

const STEPS = [
  { fromStatus: "submitted", toStatus: "under_review", role: "steward", changedAt: "2026-12-04T14:40:00.000Z", hasReason: false },
  { fromStatus: "under_review", toStatus: "approved", role: "coordinator", changedAt: "2026-12-08T15:00:00.000Z", hasReason: true },
  { fromStatus: "approved", toStatus: "denied", role: "steward", changedAt: "2026-12-10T19:15:00.000Z", hasReason: true },
];

function renderOne({ lang = "en", status = "denied", staffNote = "The employer offered a different chair model first.", staff = false, updatedAt = "2026-12-10T19:15:00.000Z", history = () => ({ data: STEPS, error: null }) } = {}) {
  const model = {
    state: "ready", organizationId: ORG, staff, viewerUserId: staff ? STAFF : MEMBER,
    emergencyChecklists: [],
    accommodations: [{ id: "request-1", memberUserId: MEMBER, memberLabel: "Maria Lopez", requestType: "equipment", description: "Workstation adjustment: ergonomic chair", status, staffNote, submittedAt: "2026-12-02T15:00:00.000Z", updatedAt }],
    accommodationSummary: { total: 1, open: 0, approved: 0, denied: status === "denied" ? 1 : 0, withdrawn: 0 },
    hrDirectory: null, hrContacts: [], onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [],
  };
  const client = { rpc: vi.fn(async (name) => {
    if (name === "get_member_support_workspace") return { data: model, error: null };
    if (name === "list_member_accommodation_history") return history();
    return { data: { saved: true }, error: null };
  }) };
  render(<LanguageProvider lang={lang}><MemberSupportView actor={staff ? staffActor : memberActor} client={client} /></LanguageProvider>);
  return client;
}

async function openCard(tab = "Accommodations") {
  fireEvent.click(await screen.findByRole("button", { name: tab }));
  return (await screen.findByText("Workstation adjustment: ergonomic chair")).closest("article");
}

const historyCalls = (client) => client.rpc.mock.calls.filter(([name]) => name === "list_member_accommodation_history");

describe("an accommodation request's History fold (#13840)", () => {
  it("shows History (n) under the reason, closed at first, and opens to the changes newest first", async () => {
    const client = renderOne();
    const card = await openCard();
    const toggle = await within(card).findByRole("button", { name: "History (3), Maria Lopez's request" });
    expect(toggle).toHaveTextContent("History (3)");
    expect(toggle).toHaveClass("sg-button--text");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const region = card.querySelector(`#${CSS.escape(toggle.getAttribute("aria-controls"))}`);
    expect(region).not.toBeVisible();
    // The fold sits under the reason.
    const reason = within(card).getByText("Reason:").closest("p");
    expect(reason.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(historyCalls(client)).toEqual([["list_member_accommodation_history", { p_request_id: "request-1" }]]);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const rows = within(region).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Approved by the employer → to  Denied by the employer · Recorded by a committee member · Dec 10, 2026, 2:15 PM EST · Reason: The employer offered a different chair model first.",
      "Under review → to  Approved by the employer · Recorded by a campaign lead · Dec 8, 2026, 10:00 AM EST · Reason given",
      "Submitted → to  Under review · Recorded by a committee member · Dec 4, 2026, 9:40 AM EST",
    ]);
    // The arrow is drawn, and read as "to".
    expect(rows[0].querySelector('[aria-hidden="true"]')).toHaveTextContent("→");
    expect(rows[0].querySelector(".sr-only")).toHaveTextContent("to");
    expect(rows[0].querySelector("time")).toHaveAttribute("dateTime", "2026-12-10T19:15:00.000Z");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(region).not.toBeVisible();
  });

  it("offers no History on a request that has not changed", async () => {
    const client = renderOne({ status: "submitted", staffNote: "" });
    const card = await openCard();
    expect(within(card).queryByRole("button", { name: /History/ })).toBeNull();
    expect(historyCalls(client)).toHaveLength(0);
  });

  it("is the same on the staff desk", async () => {
    renderOne({ staff: true });
    const card = await openCard();
    const toggle = await within(card).findByRole("button", { name: "History (3), Maria Lopez's request" });
    fireEvent.click(toggle);
    expect(within(card).getAllByRole("listitem")[0]).toHaveTextContent("Recorded by a committee member");
  });

  it("says when nothing was recorded, and keeps the failure honest with a retry", async () => {
    renderOne({ status: "under_review", staffNote: "", history: () => ({ data: [], error: null }) });
    let card = await openCard();
    let toggle = await within(card).findByRole("button", { name: "History (0), Maria Lopez's request" });
    fireEvent.click(toggle);
    expect(within(card).getByText("No change is recorded yet. Changes made before December 11, 2026 were not kept.")).toBeInTheDocument();
    cleanup();

    let fail = true;
    const client = renderOne({ history: () => (fail ? { data: null, error: { code: "XX000", message: "boom" } } : { data: STEPS, error: null }) });
    card = await openCard();
    toggle = await within(card).findByRole("button", { name: "History, Maria Lopez's request" });
    fireEvent.click(toggle);
    expect(await within(card).findByRole("alert")).toHaveTextContent("The history could not be loaded.");
    fail = false;
    fireEvent.click(within(card).getByRole("button", { name: "Try again" }));
    expect(await within(card).findByRole("button", { name: "History (3), Maria Lopez's request" })).toHaveAttribute("aria-expanded", "true");
    expect(within(card).getAllByRole("listitem")).toHaveLength(3);
    expect(historyCalls(client)).toHaveLength(2);
  });

  it("reads in Spanish", async () => {
    renderOne({ lang: "es" });
    const card = await openCard("Adaptaciones");
    const toggle = await within(card).findByRole("button", { name: "Historial (3), solicitud de Maria Lopez" });
    fireEvent.click(toggle);
    const rows = within(card).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Denegada por el empleador");
    expect(rows[0]).toHaveTextContent("Registrado por un miembro del comité");
    expect(rows[0]).toHaveTextContent("Motivo: The employer offered a different chair model first.");
    expect(rows[1]).toHaveTextContent("Registrado por un líder de campaña");
    expect(rows[1]).toHaveTextContent("Se dio un motivo");
    expect(rows[0].querySelector(".sr-only")).toHaveTextContent("a");
  });

  // #14007: the card and its history are separate reads. The
  // card's reason belongs to the saved change it was read with, the one at the
  // card's own time and status; any other change reads "Reason given".
  it("never pairs the card's reason with a newer change recorded after the card was read", async () => {
    const later = { fromStatus: "denied", toStatus: "approved", role: "coordinator", changedAt: "2026-12-11T12:00:00.000Z", hasReason: true };
    renderOne({ history: () => ({ data: [...STEPS, later], error: null }) });
    const card = await openCard();
    fireEvent.click(await within(card).findByRole("button", { name: "History (4), Maria Lopez's request" }));
    const rows = within(card).getAllByRole("listitem").map((row) => row.textContent);
    expect(rows[0]).toMatch(/^Denied by the employer → to {2}Approved by the employer · .* · Reason given$/);
    expect(rows[1]).toMatch(/^Approved by the employer → to {2}Denied by the employer · .* · Reason: The employer offered a different chair model first\.$/);
    expect(rows.filter((row) => row.includes("different chair model"))).toHaveLength(1);
  });

  it("shows Reason given everywhere when the card's own change is not in the history it read", async () => {
    renderOne({ updatedAt: "2026-12-10T19:16:00.000Z" });
    const card = await openCard();
    fireEvent.click(await within(card).findByRole("button", { name: "History (3), Maria Lopez's request" }));
    const rows = within(card).getAllByRole("listitem").map((row) => row.textContent);
    expect(rows[0]).toMatch(/ · Reason given$/);
    expect(rows.some((row) => row.includes("different chair model"))).toBe(false);
  });

  // #14007: several changes in one transaction share its time
  // (the history keeps their order by position), so two rows can match the
  // card's status and time. Only the newest of them carries the card's words.
  it("puts the card's reason on the newest matching change when changes share one time", async () => {
    const at = "2026-12-10T19:15:00.000Z";
    const tied = [
      { fromStatus: "submitted", toStatus: "denied", role: "steward", changedAt: at, hasReason: true },
      { fromStatus: "denied", toStatus: "approved", role: "steward", changedAt: at, hasReason: true },
      { fromStatus: "approved", toStatus: "denied", role: "steward", changedAt: at, hasReason: true },
    ];
    renderOne({ updatedAt: at, history: () => ({ data: tied, error: null }) });
    const card = await openCard();
    fireEvent.click(await within(card).findByRole("button", { name: "History (3), Maria Lopez's request" }));
    const rows = within(card).getAllByRole("listitem").map((row) => row.textContent);
    expect(rows[0]).toMatch(/^Approved by the employer → to {2}Denied by the employer · .* · Reason: The employer offered a different chair model first\.$/);
    expect(rows[1]).toMatch(/ · Reason given$/);
    expect(rows[2]).toMatch(/^Submitted → to {2}Denied by the employer · .* · Reason given$/);
  });
});
