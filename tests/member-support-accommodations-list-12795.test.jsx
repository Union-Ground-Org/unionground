// UX-UG-AUDIT-WEB-LONG-LISTS-NO-PAGING-20261207 (#12795, U10-102,
// U10-103, U10-106, U10-107): 25 accommodation requests stood in one 3,600 px
// column, open and decided mixed, and every card carried an always-open staff
// row (status, a note field already holding the note shown above it, Update).
// Open requests now come first, a status filter heads the list, ten show a
// page, and the staff row opens from Update status.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(cleanup);
// The sensitive-content transport is the server's concern; these checks read
// the list, as tests/member-support-view.test.jsx does.
vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const staffActor = { userId: USER, selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "steward", organizationRoles: ["steward"], mfaSatisfied: true };

// 25 fictional requests, decided first the way the demo returns them: 20
// approved or denied, then 5 open ones.
function requests() {
  return Array.from({ length: 25 }, (_, index) => ({
    id: `request-${index}`,
    memberUserId: `member-${index}`,
    memberLabel: `Worker ${index}`,
    canReview: true, requestType: "schedule",
    description: `Fictional request ${index}`,
    status: index < 20 ? (index % 2 ? "denied" : "approved") : index % 2 ? "under_review" : "submitted",
    staffNote: index < 20 ? "Approved." : "",
    submittedAt: "2026-08-01T12:00:00.000Z",
  }));
}

function renderAccommodations(lang = "en") {
  const model = {
    state: "ready", organizationId: ORG, staff: true, viewerUserId: USER,
    emergencyChecklists: [], accommodations: requests(),
    accommodationSummary: { total: 25, open: 5, approved: 10, denied: 10, withdrawn: 0 },
    hrDirectory: null, hrContacts: [], onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [],
  };
  const client = { rpc: vi.fn(async (name) => (name === "get_member_support_workspace" ? { data: model, error: null } : { data: { saved: true }, error: null })) };
  render(<LanguageProvider lang={lang}><MemberSupportView actor={staffActor} client={client} /></LanguageProvider>);
  return client;
}

const names = () => [...document.querySelectorAll(".member-support-list .member-support-card__heading strong")].map((node) => node.textContent);

describe("the accommodation request list (#12795)", () => {
  it("puts open requests first, ten a page, with a status filter", async () => {
    renderAccommodations();
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    await screen.findByText("Fictional request 0");
    expect(names()).toEqual(["Worker 20", "Worker 21", "Worker 22", "Worker 23", "Worker 24", "Worker 0", "Worker 1", "Worker 2", "Worker 3", "Worker 4"]);
    const pager = screen.getByRole("navigation", { name: "Accommodation request pages" });
    expect(within(pager).getByText("Showing 1–10 of 25")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "under_review" } });
    expect(names()).toEqual(["Worker 21", "Worker 23"]);
    expect(screen.queryByRole("navigation", { name: "Accommodation request pages" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "denied" } });
    expect(names()).toEqual(["Worker 1", "Worker 3", "Worker 5", "Worker 7", "Worker 9", "Worker 11", "Worker 13", "Worker 15", "Worker 17", "Worker 19"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "" } });
    expect(names()).toHaveLength(10);
    expect(screen.getByRole("navigation", { name: "Accommodation request pages" })).toBeInTheDocument();
  });

  it("keeps the staff row closed until Update status opens it", async () => {
    const client = renderAccommodations();
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    await screen.findByText("Fictional request 0");
    const card = screen.getByText("Fictional request 0").closest("article");
    expect(within(card).getByText("Approved.")).toBeInTheDocument();
    expect(within(card).queryByRole("textbox")).toBeNull();
    expect(within(card).queryByRole("button", { name: "Update" })).toBeNull();
    const toggle = within(card).getByRole("button", { name: "Update status for Worker 0" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(within(card).getByLabelText("Staff note for Worker 0")).toHaveValue("Approved.");
    fireEvent.change(within(card).getByLabelText("Status for Worker 0"), { target: { value: "denied" } });
    fireEvent.click(within(card).getByRole("button", { name: "Update" }));
    await vi.waitFor(() => expect(client.rpc.mock.calls.some(([name]) => name === "transition_member_accommodation_request")).toBe(true));
    // #13840: a denial's note is its reason, so the box is named for the reason.
    await vi.waitFor(() => expect(within(card).queryByLabelText("Reason for Worker 0 (the worker reads this)")).toBeNull());
    expect(within(card).getByRole("button", { name: "Update status for Worker 0" })).toHaveFocus();
  });

  it("speaks Spanish", async () => {
    renderAccommodations("es");
    fireEvent.click(await screen.findByRole("button", { name: "Adaptaciones" }));
    await screen.findByText("Fictional request 0");
    expect(screen.getByRole("navigation", { name: "Páginas de solicitudes de adaptación" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actualizar estado de Worker 0" })).toBeInTheDocument();
    expect(within(screen.getByRole("combobox", { name: "Estado" })).getByRole("option", { name: "Todas" })).toBeInTheDocument();
  });
});
