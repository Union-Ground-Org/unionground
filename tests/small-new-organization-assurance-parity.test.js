import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createSmallNewOrganizationBackend } from "./fixtures/small-new-organization/backend.js";

describe("small-organization fixture assurance matches the installed Auth SDK (ledger 71)", () => {
  it.each([
    ["aal1", "none", "aal1"],
    ["aal2", "none", "aal2"],
    ["aal1", "unverified", "aal1"],
    ["aal2", "unverified", "aal2"],
    ["aal1", "verified", "aal2"],
    ["aal2", "verified", "aal2"],
  ])("keeps %s with %s factors at next level %s", async (currentLevel, status, nextLevel) => {
    const backend = createSmallNewOrganizationBackend();
    backend.signInAs("organizationOfficer", { twoStep: currentLevel === "aal2" });
    backend.state.session.user.factors = status === "none" ? [] : [{ id: "fixture-factor", factor_type: "totp", status }];

    // Stub only session transport: the installed SDK's assurance calculation
    // runs unchanged against exactly the same token and factor list.
    const fetcher = vi.fn().mockRejectedValue(new Error("no network in this test"));
    const sdk = createClient("https://assurance-fixture.invalid", "fixture-publishable", {
      auth: { storageKey: `ledger-71-${currentLevel}-${status}`, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: fetcher },
    });
    vi.spyOn(sdk.auth, "getSession").mockResolvedValue({ data: { session: backend.state.session }, error: null });
    const expected = { currentLevel, nextLevel };
    const reference = await sdk.auth.mfa.getAuthenticatorAssuranceLevel();
    expect(reference.error).toBeNull();
    expect(reference.data).toMatchObject(expected);
    const fixture = await backend.client.auth.mfa.getAuthenticatorAssuranceLevel();
    expect(fixture.error).toBeNull();
    expect(fixture.data).toMatchObject(expected);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps an already verified session's next level after its last factor is removed", async () => {
    const backend = createSmallNewOrganizationBackend();
    backend.signInAs("organizationOfficer", { twoStep: true });
    expect(await backend.client.auth.mfa.getAuthenticatorAssuranceLevel()).toMatchObject({ data: { currentLevel: "aal2", nextLevel: "aal2" } });
    backend.state.session.user.factors = [];
    expect(await backend.client.auth.mfa.getAuthenticatorAssuranceLevel()).toMatchObject({ data: { currentLevel: "aal2", nextLevel: "aal2" } });
  });
});
