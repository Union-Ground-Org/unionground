// REQ-UNIONGROUND-ACCOMMODATION-EARLIER-STATUS-REASONS-IN-WORDS-20261211
// (#14122; standards 4.1 Member support): in an accommodation request's History
// fold, each earlier change's reason reads in words, opened through the
// protected reveal path when the fold opens. While it opens the row says so; a
// refusal or a reason that cannot be opened names why in words, keeps the fold
// open and the other rows readable, and the second offers Try again.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { createMemberSupportAdapter, normalizeAccommodationHistory, normalizeAccommodationHistoryReasons } from "../src/features/memberSupport/adapter.js";
import { MEMBER_ACCOMMODATION_HISTORY_REASONS_RPC } from "../src/features/memberSupport/contract.js";

afterEach(cleanup);
vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const H1 = "44444444-4444-4444-8444-444444444441";
const H2 = "44444444-4444-4444-8444-444444444442";
const H3 = "44444444-4444-4444-8444-444444444443";
const H4 = "44444444-4444-4444-8444-444444444444";
const memberActor = { userId: MEMBER, selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "member", organizationRoles: [], mfaSatisfied: true };
const OWN = "The employer offered a different chair model first.";
const EARLIER = "The chair was approved pending a budget check.";

const STEPS = [
  { id: H1, fromStatus: "submitted", toStatus: "under_review", role: "steward", changedAt: "2026-12-04T14:40:00.000Z", hasReason: false },
  { id: H2, fromStatus: "under_review", toStatus: "approved", role: "coordinator", changedAt: "2026-12-08T15:00:00.000Z", hasReason: true },
  { id: H3, fromStatus: "approved", toStatus: "denied", role: "steward", changedAt: "2026-12-10T19:15:00.000Z", hasReason: true },
];

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function renderOne({ lang = "en", history = () => ({ data: STEPS, error: null }), reasons = () => ({ data: [{ id: H2, reason: EARLIER }, { id: H3, reason: OWN }], error: null }) } = {}) {
  const model = {
    state: "ready", organizationId: ORG, staff: false, viewerUserId: MEMBER,
    emergencyChecklists: [],
    accommodations: [{ id: "request-1", memberUserId: MEMBER, memberLabel: "Maria Lopez", requestType: "equipment", description: "Workstation adjustment: ergonomic chair", status: "denied", staffNote: OWN, submittedAt: "2026-12-02T15:00:00.000Z", updatedAt: "2026-12-10T19:15:00.000Z" }],
    accommodationSummary: { total: 1, open: 0, approved: 0, denied: 1, withdrawn: 0 },
    hrDirectory: null, hrContacts: [], onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [],
  };
  const client = { rpc: vi.fn(async (name) => {
    if (name === "get_member_support_workspace") return { data: model, error: null };
    if (name === "list_member_accommodation_history") return history();
    if (name === "list_member_accommodation_history_reasons") return reasons();
    return { data: { saved: true }, error: null };
  }) };
  render(<LanguageProvider lang={lang}><MemberSupportView actor={memberActor} client={client} /></LanguageProvider>);
  return client;
}

async function openFold({ tab = "Accommodations", name = "History (3), Maria Lopez's request" } = {}) {
  fireEvent.click(await screen.findByRole("button", { name: tab }));
  const card = (await screen.findByText("Workstation adjustment: ergonomic chair")).closest("article");
  const toggle = await within(card).findByRole("button", { name });
  fireEvent.click(toggle);
  return { card, toggle };
}

const reasonCalls = (client) => client.rpc.mock.calls.filter(([name]) => name === "list_member_accommodation_history_reasons");
const rowTexts = (card) => within(card).getAllByRole("listitem").map((row) => row.textContent);

describe("an earlier change's reason in words (#14122)", () => {
  it("opens the earlier reasons only when the fold opens, saying so while they open", async () => {
    const pending = deferred();
    const client = renderOne({ reasons: () => pending.promise });
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    const card = (await screen.findByText("Workstation adjustment: ergonomic chair")).closest("article");
    const toggle = await within(card).findByRole("button", { name: "History (3), Maria Lopez's request" });
    expect(reasonCalls(client)).toHaveLength(0);

    fireEvent.click(toggle);
    expect(reasonCalls(client)).toEqual([["list_member_accommodation_history_reasons", { p_request_id: "request-1" }]]);
    const opening = within(card).getByRole("status");
    expect(opening).toHaveTextContent("Opening the reason…");
    expect(rowTexts(card)[1]).toMatch(/ · Opening the reason…$/);
    // The card's own change keeps the card's words while the others open.
    expect(rowTexts(card)[0]).toMatch(/ · Reason: The employer offered a different chair model first\.$/);

    await act(async () => pending.resolve({ data: [{ id: H2, reason: EARLIER }, { id: H3, reason: OWN }], error: null }));
    expect(rowTexts(card)).toEqual([
      `Approved by the employer → to  Denied by the employer · Recorded by a committee member · Dec 10, 2026, 2:15 PM EST · Reason: ${OWN}`,
      `Under review → to  Approved by the employer · Recorded by a campaign lead · Dec 8, 2026, 10:00 AM EST · Reason: ${EARLIER}`,
      "Submitted → to  Under review · Recorded by a committee member · Dec 4, 2026, 9:40 AM EST",
    ]);
    expect(within(card).queryByText("Reason given")).toBeNull();

    // Folding and opening again reads nothing twice.
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(reasonCalls(client)).toHaveLength(1);
  });

  it("names a refusal in words and keeps the fold open and the other rows readable", async () => {
    const client = renderOne({ reasons: () => ({ data: null, error: { code: "42501", message: "not authorized" } }) });
    const { card, toggle } = await openFold();
    expect(await within(card).findByText("You don't have access to this reason.")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(rowTexts(card)[0]).toMatch(/ · Reason: The employer offered a different chair model first\.$/);
    expect(rowTexts(card)[2]).toBe("Submitted → to  Under review · Recorded by a committee member · Dec 4, 2026, 9:40 AM EST");
    expect(within(card).queryByRole("button", { name: "Try again to open this reason" })).toBeNull();
    expect(reasonCalls(client)).toHaveLength(1);
  });

  it("says a reason cannot be opened right now and offers Try again, which opens it", async () => {
    let fail = true;
    const client = renderOne({ reasons: () => (fail ? { data: null, error: { code: "SENSITIVE_DATA_UNAVAILABLE", message: "unavailable" } } : { data: [{ id: H2, reason: EARLIER }], error: null }) });
    const { card, toggle } = await openFold();
    expect(await within(card).findByText("This reason can't be opened right now.")).toBeInTheDocument();
    expect(rowTexts(card)[0]).toMatch(/ · Reason: The employer offered a different chair model first\.$/);
    fail = false;
    fireEvent.click(within(card).getByRole("button", { name: "Try again to open this reason" }));
    expect(await within(card).findByText(`Reason: ${EARLIER}`)).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(card).queryByText("This reason can't be opened right now.")).toBeNull();
    expect(reasonCalls(client)).toHaveLength(2);
  });

  it("keeps one change's reason readable when another's cannot be opened", async () => {
    const later = { id: H4, fromStatus: "denied", toStatus: "approved", role: "coordinator", changedAt: "2026-12-11T12:00:00.000Z", hasReason: true };
    renderOne({
      history: () => ({ data: [...STEPS, later], error: null }),
      reasons: () => ({ data: [{ id: H2, reason: EARLIER }, { id: H3, reason: OWN }, { id: H4, contentError: "sensitive-content-unavailable" }], error: null }),
    });
    const { card } = await openFold({ name: "History (4), Maria Lopez's request" });
    expect(await within(card).findByText(`Reason: ${EARLIER}`)).toBeInTheDocument();
    const rows = rowTexts(card);
    expect(rows[0]).toMatch(/^Denied by the employer → to {2}Approved by the employer · .* · This reason can't be opened right now\.Try again$/);
    expect(rows[1]).toMatch(/ · Reason: The employer offered a different chair model first\.$/);
    expect(rows[2]).toMatch(new RegExp(` · Reason: ${EARLIER}$`));
    expect(within(card).getAllByRole("button", { name: "Try again to open this reason" })).toHaveLength(1);
  });

  it("reads in Spanish", async () => {
    const pending = deferred();
    renderOne({ lang: "es", reasons: () => pending.promise });
    const { card } = await openFold({ tab: "Adaptaciones", name: "Historial (3), solicitud de Maria Lopez" });
    expect(within(card).getByRole("status")).toHaveTextContent("Abriendo el motivo…");
    await act(async () => pending.resolve({ data: [{ id: H2, reason: EARLIER }], error: null }));
    expect(rowTexts(card)[1]).toMatch(new RegExp(` · Motivo: ${EARLIER}$`));
    cleanup();

    renderOne({ lang: "es", reasons: () => ({ data: null, error: { code: "42501", message: "not authorized" } }) });
    let opened = await openFold({ tab: "Adaptaciones", name: "Historial (3), solicitud de Maria Lopez" });
    expect(await within(opened.card).findByText("No tienes acceso a este motivo.")).toBeInTheDocument();
    cleanup();

    renderOne({ lang: "es", reasons: () => ({ data: null, error: { code: "SENSITIVE_DATA_UNAVAILABLE", message: "unavailable" } }) });
    opened = await openFold({ tab: "Adaptaciones", name: "Historial (3), solicitud de Maria Lopez" });
    expect(await within(opened.card).findByText("Este motivo no se puede abrir ahora.")).toBeInTheDocument();
    expect(within(opened.card).getByRole("button", { name: "Volver a intentar abrir este motivo" })).toHaveTextContent("Intentar de nuevo");
  });

  it("asks nothing when only the card's own change has a reason", async () => {
    const client = renderOne({ history: () => ({ data: [STEPS[0], STEPS[2]], error: null }) });
    const { card } = await openFold({ name: "History (2), Maria Lopez's request" });
    expect(rowTexts(card)[0]).toMatch(/ · Reason: The employer offered a different chair model first\.$/);
    expect(reasonCalls(client)).toHaveLength(0);
  });

  it("keeps \"Reason given\" while the database names no change (before the reveal is applied)", async () => {
    const client = renderOne({ history: () => ({ data: STEPS.map(({ id, ...row }) => row), error: null }) });
    const { card } = await openFold();
    expect(rowTexts(card)[1]).toMatch(/ · Reason given$/);
    expect(reasonCalls(client)).toHaveLength(0);
  });
});

describe("the reasons read in the adapter (#14122)", () => {
  it("goes through the protected reveal path and keeps only well-formed rows", async () => {
    expect(MEMBER_ACCOMMODATION_HISTORY_REASONS_RPC).toBe("list_member_accommodation_history_reasons");
    const client = { rpc: vi.fn(async () => ({ data: [{ id: H2, reason: EARLIER, envelope: { ciphertext: "x" } }], error: null })) };
    await expect(createMemberSupportAdapter(client).listAccommodationHistoryReasons(memberActor, "request-1")).resolves.toEqual([{ id: H2, reason: EARLIER }]);
    expect(client.rpc).toHaveBeenCalledWith("list_member_accommodation_history_reasons", { p_request_id: "request-1" });
    expect(normalizeAccommodationHistoryReasons(null)).toEqual([]);
    expect(normalizeAccommodationHistoryReasons([
      { id: H2, reason: EARLIER },
      { id: H3, contentError: "sensitive-content-unavailable" },
      { id: H4, reason: 7 },
      { reason: "no id" },
      null,
    ])).toEqual([{ id: H2, reason: EARLIER }, { id: H3, unavailable: true }, { id: H4, unavailable: true }]);
  });

  it("passes a refusal through and refuses a caller with no membership before asking", async () => {
    const refused = { rpc: vi.fn(async () => ({ data: null, error: { code: "42501", message: "not authorized" } })) };
    await expect(createMemberSupportAdapter(refused).listAccommodationHistoryReasons(memberActor, "request-1")).rejects.toMatchObject({ code: "42501" });
    const none = { rpc: vi.fn() };
    await expect(createMemberSupportAdapter(none).listAccommodationHistoryReasons({ ...memberActor, membershipStatus: "none" }, "request-1")).rejects.toMatchObject({ code: "42501" });
    expect(none.rpc).not.toHaveBeenCalled();
  });

  it("keeps each change's id from the history read", () => {
    expect(normalizeAccommodationHistory([STEPS[1], { ...STEPS[0], id: 7 }])).toEqual([STEPS[1], { ...STEPS[0], id: undefined }].map(({ id, ...row }) => (id ? { id, ...row } : row)));
  });
});
