// REQ-UNIONGROUND-ACCOMMODATION-STATUS-REASON-HISTORY-AND-NOTICE-20261210
// (#13840): an accommodation request is decided by
// the employer, and Member support records where it stands. A recorded denial
// needs a written reason the member reads. This is the website's form; the
// server's refusal, the history and the notice come with the database slice.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(cleanup);
vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const staffActor = { userId: USER, selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "steward", organizationRoles: ["steward"], mfaSatisfied: true };

const memberActor = { userId: "member-1", selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "member", organizationRoles: [], mfaSatisfied: true };

function renderOne({ lang = "en", status = "under_review", staffNote = "", staff = true, viewerUserId = USER } = {}) {
  // #13841: the server marks the rows a covering steward may review.
  const model = {
    state: "ready", organizationId: ORG, staff, viewerUserId,
    emergencyChecklists: [],
    accommodations: [{ id: "request-1", memberUserId: "member-1", memberLabel: "Robin Member", canReview: staff, requestType: "schedule", description: "Earlier shift", status, staffNote, submittedAt: "2026-08-01T12:00:00.000Z" }],
    accommodationSummary: { total: 1, open: status === "under_review" ? 1 : 0, approved: 0, denied: status === "denied" ? 1 : 0, withdrawn: 0 },
    hrDirectory: null, hrContacts: [], onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [],
  };
  const client = { rpc: vi.fn(async (name) => (name === "get_member_support_workspace" ? { data: model, error: null } : { data: { saved: true }, error: null })) };
  render(<LanguageProvider lang={lang}><MemberSupportView actor={staff ? staffActor : memberActor} client={client} /></LanguageProvider>);
  return client;
}

const transitions = (client) => client.rpc.mock.calls.filter(([name]) => name === "transition_member_accommodation_request");

describe("an accommodation denial needs a written reason (#13840)", () => {
  it("refuses to save Denied with no reason, says why, and saves once a reason is written", async () => {
    const client = renderOne();
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    const card = (await screen.findByText("Earlier shift")).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: "Update status for Robin Member" }));
    fireEvent.change(within(card).getByLabelText("Status for Robin Member"), { target: { value: "denied" } });
    const reason = within(card).getByLabelText("Reason for Robin Member (the worker reads this)");
    expect(reason).toHaveAttribute("aria-required", "true");
    expect(within(card).getByText("A denial needs a written reason. The worker reads it on the request.")).toBeInTheDocument();

    fireEvent.change(reason, { target: { value: "   " } });
    fireEvent.click(within(card).getByRole("button", { name: "Update" }));
    expect(within(card).getByRole("alert")).toHaveTextContent("Write the reason before you save a denial.");
    expect(reason).toHaveAttribute("aria-invalid", "true");
    expect(reason).toHaveFocus();
    expect(transitions(client)).toHaveLength(0);

    fireEvent.change(reason, { target: { value: "The employer could not move the shift." } });
    fireEvent.click(within(card).getByRole("button", { name: "Update" }));
    await vi.waitFor(() => expect(transitions(client)).toHaveLength(1));
  });

  // #13877: Cancel and Update again opens the form on the saved
  // status, so the reason label, hint and alert follow it, not the last draft.
  it("starts a reopened form from the saved status, with no leftover reason prompt", async () => {
    renderOne();
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    const card = (await screen.findByText("Earlier shift")).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: "Update status for Robin Member" }));
    fireEvent.change(within(card).getByLabelText("Status for Robin Member"), { target: { value: "denied" } });
    fireEvent.click(within(card).getByRole("button", { name: "Update" }));
    expect(within(card).getByRole("alert")).toHaveTextContent("Write the reason before you save a denial.");

    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(card).getByRole("button", { name: "Update status for Robin Member" }));
    expect(within(card).getByLabelText("Status for Robin Member")).toHaveValue("under_review");
    const note = within(card).getByLabelText("Staff note for Robin Member");
    expect(note).not.toHaveAttribute("aria-required");
    expect(note).not.toHaveAttribute("aria-invalid");
    expect(within(card).queryByRole("alert")).toBeNull();
    expect(within(card).queryByText(/A denial needs a written reason/)).toBeNull();
  });

  it("asks for no reason when the status is not Denied", async () => {
    const client = renderOne();
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    const card = (await screen.findByText("Earlier shift")).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: "Update status for Robin Member" }));
    fireEvent.change(within(card).getByLabelText("Status for Robin Member"), { target: { value: "approved" } });
    expect(within(card).queryByText(/A denial needs a written reason/)).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Update" }));
    await vi.waitFor(() => expect(transitions(client)).toHaveLength(1));
  });

  it("says the employer decides, and shows a denial's note as its reason, in English and Spanish", async () => {
    renderOne({ status: "denied", staffNote: "The employer could not move the shift.", staff: false, viewerUserId: "member-1" });
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    const card = (await screen.findByText("Earlier shift")).closest("article");
    expect(screen.getByText("Your committee member records where each request stands with your employer. Your employer decides it.")).toBeInTheDocument();
    expect(within(card).getByText("Denied by the employer")).toBeInTheDocument();
    expect(within(card).getByText("Reason:")).toBeInTheDocument();
    cleanup();

    renderOne({ lang: "es", status: "denied", staffNote: "No se pudo mover el turno.", staff: false, viewerUserId: "member-1" });
    fireEvent.click(await screen.findByRole("button", { name: "Adaptaciones" }));
    const tarjeta = (await screen.findByText("Earlier shift")).closest("article");
    expect(screen.getByText("Tu miembro del comité registra en qué punto está cada solicitud con tu empleador. Tu empleador la decide.")).toBeInTheDocument();
    expect(within(tarjeta).getByText("Denegada por el empleador")).toBeInTheDocument();
    expect(within(tarjeta).getByText("Motivo:")).toBeInTheDocument();
  });
});
