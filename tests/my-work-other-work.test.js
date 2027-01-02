// #13579 area 5: the rest of My work on the website, picked and dated by the
// same rules as the phone's one list.
import { describe, expect, it } from "vitest";
import { MY_WORK_OTHER_HREFS, caseDueDay, myWorkOtherChipKinds, myWorkOtherRows } from "../src/lib/myWorkOtherWork.js";

const NOW = Date.parse("2026-12-09T15:00:00Z"); // 10 AM Wednesday in New York
const ZONE = "America/New_York";
const words = {
  form: (item) => ({ title: `Form ${item.id}`, place: item.status }),
  reminder: (item) => ({ title: item.title ?? "Reminder", place: "" }),
  vote: (item) => ({ title: item.title, place: "Closes" }),
  appointment: (item) => ({ title: "Office hours", place: "" }),
  case: (item) => ({ title: item.title, place: "Step 2" }),
};

const data = {
  cases: [
    { id: "open", status: "active", title: "Overtime denied", deadlineValue: "2026-12-20", ulpDeadline: "2026-12-17", nextDeadline: null },
    { id: "settled", status: "resolved", title: "Shift change", deadlineValue: "", ulpDeadline: null, nextDeadline: null },
  ],
  forms: [{ id: "f1", status: "returned" }, { id: "f2", status: "draft" }, { id: "f3", status: "submitted" }],
  reminders: [
    { id: "r1", status: "scheduled", remindAt: "2026-12-10T01:00:00Z", title: "Reply to Ana" },
    { id: "r2", status: "completed", remindAt: "2026-12-10T01:00:00Z" },
  ],
  planItems: [
    { id: "v1", kind: "ballot", title: "Contract survey", closesAt: "2026-12-11T22:00:00Z", closed: false, participated: false },
    { id: "v2", kind: "ballot", title: "Voted", closesAt: "2026-12-11T22:00:00Z", closed: false, participated: true },
    { id: "v3", kind: "ballot", title: "Past", closesAt: "2026-12-09T14:00:00Z", closed: false, participated: false },
    { id: "l1", kind: "lesson", title: "Rights" },
  ],
  appointments: [
    { id: "a1", status: "confirmed", startsAt: "2026-12-10T19:30:00Z", endsAt: "2026-12-10T20:00:00Z" },
    { id: "a2", status: "cancelled", startsAt: "2026-12-10T19:30:00Z", endsAt: "2026-12-10T20:00:00Z" },
    { id: "a3", status: "confirmed", startsAt: "2026-12-08T19:30:00Z", endsAt: "2026-12-08T20:00:00Z" },
  ],
};

describe("the rest of My work on the website", () => {
  it("keeps what needs the person, dates it in their zone and orders it by when it is due", () => {
    const rows = myWorkOtherRows(data, { zone: ZONE, nowMs: NOW, words });
    expect(rows.map((item) => [item.key, item.due])).toEqual([
      // 1 AM UTC on the 10th is still the 9th in New York.
      ["reminder:r1", "2026-12-09"],
      ["appointment:a1", "2026-12-10"],
      ["vote:v1", "2026-12-11"],
      ["case:open", "2026-12-17"],
      ["form:f1", null],
      ["form:f2", null],
    ]);
    expect(rows.find((item) => item.kind === "vote").href).toBe(MY_WORK_OTHER_HREFS.vote);
  });

  it("dates a case by the earlier of its step and filing deadlines", () => {
    expect(caseDueDay({ deadlineValue: "2026-12-20", ulpDeadline: "2026-12-17" })).toBe("2026-12-17");
    expect(caseDueDay({ deadlineValue: "2026-12-20", nextDeadline: { kind: "step", dueOn: "2026-12-12" } })).toBe("2026-12-12");
    expect(caseDueDay({ deadlineValue: "" })).toBeNull();
  });

  it("offers a chip for each kind present, in the phone's order", () => {
    const rows = myWorkOtherRows(data, { zone: ZONE, nowMs: NOW, words });
    expect(myWorkOtherChipKinds(rows)).toEqual(["case", "form", "reminder", "vote", "appointment"]);
    expect(myWorkOtherChipKinds([])).toEqual([]);
  });

  it("treats an unread reminder list as none, so a missing read is the caller's to name", () => {
    expect(myWorkOtherRows({ reminders: null }, { zone: ZONE, nowMs: NOW, words })).toEqual([]);
  });
});

// #16584, answer 1A: the row carries the law-based qualification only when that date wins.
it("marks a case row whose winning date is an earliest possible filing date", () => {
  const item = { id: "c", status: "active", title: "Schedule change", deadlineValue: "2027-09-01", ulpDeadline: "2027-01-12",
    ulpSource: { provenance_id: "prov-" + "a".repeat(64) } };
  const row = (extra) => myWorkOtherRows({ cases: [{ ...item, ...extra }] }, { zone: ZONE, nowMs: Date.parse("2027-01-13T17:00:00Z"), words })[0];
  expect(row({})).toMatchObject({ due: "2027-01-12", earliest: true });
  for (const [extra, due] of [[{ ulpSource: null }, "2027-01-12"], [{ deadlineValue: "2027-01-12" }, "2027-01-12"],
    [{ deadlineValue: "2027-01-11" }, "2027-01-11"], [{ ulpDeadline: null, ulpSource: null }, "2027-09-01"]]) {
    expect(row(extra)).toMatchObject({ due, earliest: false });
    // #16888: only a winning filing date without a law source is an estimate.
    expect(Boolean(row(extra).estimate)).toBe("ulpSource" in extra && due === "2027-01-12");
  }
});
