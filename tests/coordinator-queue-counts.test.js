// Record #13913: the Coordinator desk's queue counts outside the figure tiles
// take the tiles' small-group floor.
import { describe, expect, it } from "vitest";
import { MIN_SMALL_GROUP_FLOOR, queueHeaderLine, releasedQueueCounts } from "../src/lib/coordinatorQueueCounts.js";
import { t as translate } from "../src/lib/i18n.js";

const t = (key, params) => translate("en", key, params);

describe("releasedQueueCounts", () => {
  it("holds back every count under the floor, zero included", () => {
    expect(releasedQueueCounts({ openCases: 7, dueThisWeek: 3, inArbitration: 0, resolved: 30, resolutionRate: 81, floor: 25 })).toEqual({
      floor: 25, openCases: null, dueThisWeek: null, resolved: null, resolutionRate: null,
    });
  });

  it("uses a higher organization floor and never one under 25", () => {
    expect(releasedQueueCounts({ openCases: 30, floor: 40 }).openCases).toBeNull();
    expect(releasedQueueCounts({ openCases: 30, floor: 10 })).toMatchObject({ floor: MIN_SMALL_GROUP_FLOOR, openCases: 30 });
    expect(releasedQueueCounts({ openCases: 24, floor: "40" })).toMatchObject({ floor: 25, openCases: null });
  });

  it("releases the rate and its basis only when both counts are released", () => {
    expect(releasedQueueCounts({ openCases: 40, resolved: 60, resolutionRate: 60 })).toMatchObject({ resolved: 60, resolutionRate: 60 });
    expect(releasedQueueCounts({ openCases: 40, resolved: 60 })).toMatchObject({ resolved: 60, resolutionRate: undefined });
    expect(releasedQueueCounts({ openCases: null, resolved: 60, resolutionRate: 90 })).toMatchObject({ resolved: null, resolutionRate: null });
  });

  it("reads a missing or malformed count as not read, never as small", () => {
    for (const kpis of [null, undefined, "x", {}, { openCases: Number.NaN, dueThisWeek: "30" }]) {
      expect(releasedQueueCounts(kpis)).toMatchObject({ openCases: undefined, dueThisWeek: undefined, resolved: undefined, resolutionRate: undefined });
    }
    expect(queueHeaderLine(releasedQueueCounts({ openCases: 40 }), t)).toBeNull();
  });

  it("treats a null from the server as held back", () => {
    expect(releasedQueueCounts({ openCases: null, dueThisWeek: 40, inArbitration: null, resolved: 60, resolutionRate: 90 }))
      .toMatchObject({ openCases: null, dueThisWeek: 40, resolved: null, resolutionRate: null });
    expect(releasedQueueCounts({ openCases: 40, resolved: 60, resolutionRate: null })).toMatchObject({ resolved: 60, resolutionRate: null });
  });
});

describe("queueHeaderLine", () => {
  it("keeps the full line when every count is released", () => {
    expect(queueHeaderLine(releasedQueueCounts({ openCases: 43, dueThisWeek: 32, inArbitration: 27 }), t))
      .toBe("43 open in your queue · Issue deadlines due today or in the next 6 days: 32");
  });

  it("names each hidden count and the reason", () => {
    expect(queueHeaderLine(releasedQueueCounts({ openCases: 43, dueThisWeek: 2, inArbitration: 27 }), t))
      .toBe("43 open in your queue · Issue deadlines due today or in the next 6 days: Hidden · Hidden to protect a small group. The lists on this desk still show the issues you may open.");
  });

  it("says it once when every count is hidden", () => {
    expect(queueHeaderLine(releasedQueueCounts({ openCases: null, dueThisWeek: 3, inArbitration: null, floor: 40 }), t)).toBe("Queue counts: Hidden to protect a small group.");
  });
});
