import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { clearNavUsageForUser, useNavUsage } from "../src/features/memberHome/useNavUsage.js";
import { NAV_USAGE_SWITCH } from "../src/features/memberHome/navUsage.js";

// BUG-UG-AUDIT-WEB-RAIL-CURRENT-ROW-20261207 (#12769): the owner's
// audit of Dec 7, 2026 saw the member rail insert Most used after its first
// frame (U09-R2-41, U09-R2-71) and regroup and lose its scroll place on each
// page change (U10-157, U08-24), because every visit re-ranked the menus at
// once. The menus now draw one order per page session.
const ON = { switches: { [NAV_USAGE_SWITCH]: true } };
const OFF = { switches: { [NAV_USAGE_SWITCH]: false } };
const member = { userId: "stable-u1", organizationId: "stable-o1", configuration: ON, tracking: true };

afterEach(() => {
  window.localStorage.clear();
});

describe("the order the menus draw", () => {
  for (const persist of [true, false]) {
    it(`is final from the first render and holds while the member moves around (${persist ? "account" : "demo"})`, () => {
      const seen = [];
      const { result, rerender } = renderHook((props) => {
        const usage = useNavUsage(props);
        seen.push(usage.navWeights.map((row) => row.key));
        return usage;
      }, { initialProps: { ...member, persist, view: "card" } });
      expect(seen[0]).toEqual(["card"]);
      expect(new Set(seen.map((keys) => keys.join(","))).size).toBe(1);

      rerender({ ...member, persist, view: "voting" });
      rerender({ ...member, persist, view: "messages" });
      expect(result.current.navWeights.map((row) => row.key)).toEqual(["card"]);
      // The live ranking still counts every visit.
      expect(result.current.weights.map((row) => row.key).sort()).toEqual(["card", "messages", "voting"]);
    });
  }

  it("follows a reset made in Settings", () => {
    const { result } = renderHook(() => useNavUsage({ ...member, persist: true, view: "card" }));
    expect(result.current.navWeights).toHaveLength(1);
    act(() => clearNavUsageForUser("stable-u1"));
    expect(result.current.navWeights).toEqual([]);
  });

  it("is empty while the switch is off", () => {
    const { result } = renderHook(() => useNavUsage({ ...member, configuration: OFF, persist: true, view: "card" }));
    expect(result.current.navWeights).toEqual([]);
  });
});
