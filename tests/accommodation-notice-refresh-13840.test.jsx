// REQ-UNIONGROUND-ACCOMMODATION-STATUS-REASON-HISTORY-AND-NOTICE-20261210
// (#13840): the member's "Your request in Member support
// has an update" notice opens Member support's Accommodations. Opening it
// reloads the page even when that page is already open, so the status a
// steward changed elsewhere shows instead of the one loaded earlier.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationDestination } from "../src/lib/notificationDestinations.js";

afterEach(cleanup);
vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const actor = { userId: MEMBER, selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "member", organizationRoles: [], mfaSatisfied: true };

function workspace(status, staffNote) {
  return {
    state: "ready", organizationId: ORG, staff: false, viewerUserId: MEMBER,
    emergencyChecklists: [],
    accommodations: [{ id: "request-1", memberUserId: MEMBER, memberLabel: "Maria Lopez", requestType: "equipment", description: "Workstation adjustment: ergonomic chair", status, staffNote, submittedAt: "2026-12-02T15:00:00.000Z" }],
    accommodationSummary: { total: 1, open: 0, approved: 0, denied: 0, withdrawn: 0 },
    hrDirectory: null, hrContacts: [], onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [],
  };
}

describe("opening the accommodation notice refreshes Member support (#13840)", () => {
  it("reloads an already-open page when the notice is opened, and shows the changed status", async () => {
    let current = workspace("under_review", "");
    const client = { rpc: vi.fn(async (name) => (name === "get_member_support_workspace" ? { data: current, error: null } : { data: [], error: null })) };
    const view = (refreshKey) => <LanguageProvider lang="en"><MemberSupportView actor={actor} client={client} refreshKey={refreshKey} /></LanguageProvider>;
    const { rerender } = render(view(0));
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    const card = (await screen.findByText("Workstation adjustment: ergonomic chair")).closest("article");
    expect(within(card).getByText("Under review")).toBeInTheDocument();
    const loads = () => client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace").length;
    const before = loads();

    current = workspace("denied", "The employer offered a different chair model first.");
    rerender(view(0));
    expect(loads()).toBe(before);

    rerender(view(1));
    expect(await screen.findByText("Denied by the employer")).toBeInTheDocument();
    expect(screen.getByText("The employer offered a different chair model first.")).toBeInTheDocument();
    expect(loads()).toBe(before + 1);
  });

  it("is wired from the notice's open in the app", () => {
    expect(notificationDestination({ kind: "general", copy_key: "support.accommodation.updated", organization_id: ORG }, { organizationId: ORG })).toMatchObject({ view: "memberSupport", path: "/m/support/accommodations" });
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toContain('<MemberSupportView {...altPageProps} actor={mi1Actor} client={fixtureDemo ? null : sessionDataClient} refreshKey={notificationOpenIntent?.path?.startsWith("/m/support") ? notificationOpenIntent.id : 0} ');
  });
});

// #13908: each load is keyed to itself. An older response that
// lands after the refreshed one never replaces the newer model.
describe("a slower earlier load never replaces a newer one (#13840)", () => {
  it("keeps the refreshed status when the first response arrives last", async () => {
    const pending = [];
    const client = { rpc: vi.fn((name) => {
      if (name !== "get_member_support_workspace") return Promise.resolve({ data: [], error: null });
      return new Promise((resolve) => { pending.push(resolve); });
    }) };
    const view = (refreshKey) => <LanguageProvider lang="en"><MemberSupportView actor={actor} client={client} refreshKey={refreshKey} /></LanguageProvider>;
    const { rerender } = render(view(0));
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    rerender(view(1));
    await vi.waitFor(() => expect(pending).toHaveLength(2));

    pending[1]({ data: workspace("denied", "The employer offered a different chair model first."), error: null });
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    const chip = async () => (await screen.findByText("Workstation adjustment: ergonomic chair")).closest("article").querySelector(".member-support-status");
    await vi.waitFor(async () => expect(await chip()).toHaveTextContent("Denied by the employer"));

    pending[0]({ data: workspace("under_review", ""), error: null });
    await new Promise((done) => setTimeout(done, 20));
    expect(await chip()).toHaveTextContent("Denied by the employer");
  });
});
