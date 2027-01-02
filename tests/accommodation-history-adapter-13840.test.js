// REQ-UNIONGROUND-ACCOMMODATION-STATUS-REASON-HISTORY-AND-NOTICE-20261210
// (#13840): the website reads an
// accommodation request's history through list_member_accommodation_history:
// the status before and after each change, the changer's role, when, and
// whether a reason was given, never a reason's words. The card's look for it
// is with the owner; this pins the read.
import { describe, expect, it, vi } from "vitest";
import { createMemberSupportAdapter, normalizeAccommodationHistory } from "../src/features/memberSupport/adapter.js";

const ORG = "22222222-2222-4222-8222-222222222222";
const REQUEST = "33333333-3333-4333-8333-333333333333";
const member = { userId: "11111111-1111-4111-8111-111111111111", selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "member", organizationRoles: [], mfaSatisfied: true };
const steps = [
  { fromStatus: "submitted", toStatus: "under_review", role: "steward", changedAt: "2026-12-10T15:00:00.000Z", hasReason: false },
  { fromStatus: "under_review", toStatus: "denied", role: "coordinator", changedAt: "2026-12-10T16:00:00.000Z", hasReason: true },
];

describe("the accommodation history read (#13840)", () => {
  it("asks the server for one request's history and keeps its steps in order", async () => {
    const client = { rpc: vi.fn(async () => ({ data: steps, error: null })) };
    const adapter = createMemberSupportAdapter(client);
    await expect(adapter.listAccommodationHistory(member, REQUEST)).resolves.toEqual(steps);
    expect(client.rpc).toHaveBeenCalledWith("list_member_accommodation_history", { p_request_id: REQUEST });
  });

  it("keeps only the fields the read promises and drops malformed rows", () => {
    expect(normalizeAccommodationHistory(null)).toEqual([]);
    expect(normalizeAccommodationHistory({ rows: steps })).toEqual([]);
    expect(normalizeAccommodationHistory([
      { ...steps[0], reason: "never shown", reasonEnvelope: { ciphertext: "x" } },
      { ...steps[1], hasReason: "yes" },
      { ...steps[0], toStatus: "closed" },
      { ...steps[0], role: "employer" },
      { ...steps[0], changedAt: "not a date" },
      null,
    ])).toEqual([steps[0], { ...steps[1], hasReason: false }]);
  });

  it("refuses a caller with no active membership before asking the server", async () => {
    const client = { rpc: vi.fn() };
    const adapter = createMemberSupportAdapter(client);
    await expect(adapter.listAccommodationHistory({ ...member, membershipStatus: "none" }, REQUEST)).rejects.toMatchObject({ code: "42501" });
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("passes the server's refusal through, so a request someone else owns reads as not found", async () => {
    const client = { rpc: vi.fn(async () => ({ data: null, error: { code: "22023", message: "request not found" } })) };
    const adapter = createMemberSupportAdapter(client);
    await expect(adapter.listAccommodationHistory(member, REQUEST)).rejects.toMatchObject({ code: "22023" });
  });
});
