// Tooling ledger 1290: an organization admin who is not a Compass platform
// operator saw "Compass governance" in the Admin rail and landed on a notice
// that it was not theirs. The shell asks the server once per admin session
// (get_compass_platform_ai, canManage) and shows the row only when it says
// yes; pending or failed, the row stays hidden. The server's refusal is
// unchanged.
import { readFileSync } from "node:fs";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useCompassOperator } from "../src/lib/useCompassOperator.js";
import { visibleOrganizationWorkspaceLinks, withoutUnconfirmedCompassGovernance } from "../src/lib/organizationWorkspaceAccess.js";
import { STAFF_ROLE_NAVIGATION } from "../src/lib/staffNavigation.js";

const reply = (value) => ({ rpc: vi.fn(() => value) });
const SESSION = "user-1:org-1";

describe("asking whether this admin is a Compass platform operator", () => {
  it("is false while the answer is pending", async () => {
    const client = reply(new Promise(() => {}));
    const { result } = renderHook(() => useCompassOperator(client, true, SESSION));
    expect(result.current).toBe(false);
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("get_compass_platform_ai"));
    expect(result.current).toBe(false);
  });

  it("is true only when the server says this person can manage Compass", async () => {
    const client = reply(Promise.resolve({ data: { canManage: true }, error: null }));
    const { result } = renderHook(() => useCompassOperator(client, true, SESSION));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("is false for an admin who is not an operator", async () => {
    const client = reply(Promise.resolve({ data: { canManage: false }, error: null }));
    const { result } = renderHook(() => useCompassOperator(client, true, SESSION));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(result.current).toBe(false);
  });

  it.each([
    ["an error reply", () => Promise.resolve({ data: { canManage: true }, error: { message: "mfa required" } })],
    ["a thrown error", () => Promise.reject(new Error("offline"))],
  ])("fails closed on %s", async (_label, answer) => {
    const client = { rpc: vi.fn(answer) };
    const { result } = renderHook(() => useCompassOperator(client, true, SESSION));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(result.current).toBe(false);
  });

  it("asks once per session and keeps the answer when the hat changes, not per page", async () => {
    const client = reply(Promise.resolve({ data: { canManage: true }, error: null }));
    const { result, rerender } = renderHook(({ enabled, session }) => useCompassOperator(client, enabled, session),
      { initialProps: { enabled: true, session: SESSION } });
    await waitFor(() => expect(result.current).toBe(true));
    rerender({ enabled: false, session: SESSION });
    expect(result.current).toBe(false);
    rerender({ enabled: true, session: SESSION });
    expect(result.current).toBe(true);
    rerender({ enabled: true, session: SESSION });
    expect(client.rpc).toHaveBeenCalledTimes(1);
    rerender({ enabled: true, session: "user-2:org-1" });
    await waitFor(() => expect(client.rpc).toHaveBeenCalledTimes(2));
  });

  it("asks nothing off the admin hat or without a session", () => {
    const client = reply(Promise.resolve({ data: { canManage: true }, error: null }));
    renderHook(() => useCompassOperator(client, false, SESSION));
    renderHook(() => useCompassOperator(client, true, null));
    renderHook(() => useCompassOperator(null, true, SESSION));
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

describe("the Guide governance row in the Admin navigation", () => {
  const admin = STAFF_ROLE_NAVIGATION.admin;
  const scope = (compassOperator) => ({ hat: "admin", roles: ["admin"], organizationRoles: ["admin"], compassOperator });
  const keys = (items) => items.map((item) => item.key);

  it("is hidden until the server says yes, and shown to an operator", () => {
    expect(admin.some((item) => item.key === "admin-compass-governance")).toBe(true);
    for (const pending of [false, undefined, null]) {
      expect(keys(visibleOrganizationWorkspaceLinks(admin, scope(pending), "admin"))).not.toContain("admin-compass-governance");
      expect(keys(withoutUnconfirmedCompassGovernance(admin, scope(pending)))).not.toContain("admin-compass-governance");
    }
    expect(keys(visibleOrganizationWorkspaceLinks(admin, scope(true), "admin"))).toContain("admin-compass-governance");
    // Every other Admin row is untouched.
    expect(keys(withoutUnconfirmedCompassGovernance(admin, scope(false)))).toEqual(keys(admin).filter((key) => key !== "admin-compass-governance"));
  });

  it("leaves the list alone where no organization scope applies (the fixture demo hides the row itself)", () => {
    expect(withoutUnconfirmedCompassGovernance(admin, null)).toBe(admin);
  });

  it("is wired from one read per admin session into the shell's scope, and into the page menu", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toContain('const compassOperator = useCompassOperator(cosmeticClient, selectedStaffHat === "admin",');
    expect(app).toMatch(/organizationRoles: heldOrganizationRoles \?\? \[\],\n\s+compassOperator,\n/);
    const pages = readFileSync("src/components/WorkspacePages.jsx", "utf8");
    expect(pages).toContain("const navigationPages = useMemo(() => withoutUnconfirmedCompassGovernance(");
  });
});
