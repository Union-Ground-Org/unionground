import { describe, expect, it } from "vitest";
import { nameReadableBallotNotices, notificationDestination } from "../src/lib/notificationDestinations.js";

const ballot = { id: "weekend-vote", kind: "ballot", title: "Weekend schedule" };
const notice = { kind: "votes", copy_key: "vote.closing", notice_ballot_id: ballot.id, title: "Voting closes soon" };

it.each(["bid.results.posted", "bid.results.corrected"])("opens the exact bid round from a %s notice", (copy_key) => {
  const id = "5823c6e4-dbd1-40d1-9496-15a0641a1470";
  const item = { id, kind: "general", copy_key, source_chapter_id: "other", notice_bid_window_id: "private-round" };
  expect(notificationDestination(item, { chapterId: "selected" }))
    .toEqual({ view: "settings", path: `/m/settings/profile?bidNotice=${id}` });
  expect(notificationDestination(item, { allowsView: () => false })).toBeNull();
  expect(notificationDestination({ ...item, id: "broken" })).toBeNull();
  expect(notificationDestination({ ...item, kind: "events" })).toBeNull();
});

it.each(["task", "event"])("opens the %s reminder in Messages", (source) => {
  const copy_key = `workflow.reminder.${source}`;
  expect(notificationDestination({ kind: "general", copy_key })).toEqual({ view: "messages", path: "/m/messages?filter=reminder" });
  expect(notificationDestination({ kind: "events", copy_key })).toBeNull();
});

it("keeps a fired personal reminder readable in Notifications without a destination", () => {
  expect(notificationDestination({ kind: "general", copy_key: "workflow.reminder.personal" })).toBeNull();
  expect(notificationDestination({ kind: "general", copy_key: "workflow.reminder.unknown" })).toBeNull();
});

// BUG-UG-NOTICES-PUSH-AND-EMAIL-MISLEAD-20261129 (N10): a notice whose
// copy says "Open Cases" opens Cases.
it.each(["case.resolved", "case.reopened", "case.steward_first", "deadline.case.days", "deadline.case.tomorrow", "deadline.case.today",
  "case.member.opened", "case.member.note", "case.member.step", "case.member.changes"])(
  "opens the member's Cases list from %s",
  (copy_key) => {
    expect(notificationDestination({ kind: "cases", copy_key })).toEqual({ view: "cases", path: "/m/cases" });
  },
);

// #15811 / #15900: a notice about a case given, taken, or waiting opens the
// reader's own list of cases, and only under the hat that has that list.
// Waiting-case notices stay open across chapters because an organization-wide
// Steward's unassigned list is not bound to the open chapter.
it.each([
  ["case.steward.assigned", "steward", "/m/steward/caseload"], ["case.steward.ended", "steward", "/m/steward/caseload"],
  ["case.waiting.new", "steward", "/m/steward/caseload"], ["case.waiting.new.other_chapter", "steward", "/m/steward/caseload"],
  ["case.coordinator.assigned", "coordinator", "/m/coordinator/cases/queue"], ["case.coordinator.ended", "coordinator", "/m/coordinator/cases/queue"],
  ["case.steward.assigned.other_chapter", "steward", "/m/steward/caseload"], ["case.steward.several.other_chapter", "steward", "/m/steward/caseload"],
  ["case.coordinator.several", "coordinator", "/m/coordinator/cases/queue"], ["case.coordinator.undone", "coordinator", "/m/coordinator/cases/queue"],
])("opens the desk list from %s", (copy_key, view, path) => {
  const notice = { kind: "cases", copy_key, source_chapter_id: "hhs" };
  expect(notificationDestination(notice)).toEqual({ view, path });
  expect(notificationDestination(notice, { chapterId: "wor" })).toEqual({ view, path });
  expect(notificationDestination(notice, { allowsView: (asked) => asked === view })).toEqual({ view, path });
  expect(notificationDestination(notice, { allowsView: (asked) => asked === "cases" })).toBeNull();
});

// #16739: the case is in a chapter that was not open when it was assigned, and
// source_chapter_id is the chapter of whoever assigned it. Nothing says which chapter
// lists the case, so the notice is text, whatever chapters the two of them have open.
it.each(["case.coordinator.assigned.other_chapter", "case.coordinator.several.other_chapter"])("never opens a Case queue from %s", (copy_key) => {
  for (const source_chapter_id of ["hhs", "wor", null, undefined]) for (const chapterId of ["hhs", "wor", null]) {
    expect(notificationDestination({ kind: "cases", copy_key, source_chapter_id }, { chapterId, allowsView: () => true })).toBeNull();
  }
});

// #15900, #16739: the Case queue is sure to list the case only while the case's own
// chapter is open. A notice from another chapter, or one that names none, is no link.
it.each([
  ["case.queue.new", "coordinator", "/m/coordinator/cases/queue"],
  ["case.queue.new.other_chapter", "coordinator", "/m/coordinator/cases/queue"],
])("opens the Case queue from %s only while the case's chapter is open", (copy_key, view, path) => {
  const notice = { kind: "cases", copy_key, source_chapter_id: "hhs" };
  expect(notificationDestination(notice, { chapterId: "hhs" })).toEqual({ view, path });
  expect(notificationDestination(notice, { chapterId: "hhs", allowsView: (asked) => asked === view })).toEqual({ view, path });
  expect(notificationDestination(notice, { chapterId: "hhs", allowsView: (asked) => asked === "cases" })).toBeNull();
  expect(notificationDestination(notice, { chapterId: "wor" })).toBeNull();
  expect(notificationDestination(notice, { chapterId: "wor", allowsView: (asked) => asked === view })).toBeNull();
  expect(notificationDestination(notice)).toBeNull();
  expect(notificationDestination({ ...notice, source_chapter_id: null }, { chapterId: "hhs" })).toBeNull();
});

// #15783 (#16455): member handoff notices open Member support → Handoffs.
it.each(["member_handoff.offered", "member_handoff.accepted", "member_handoff.declined"])(
  "opens Member support handoffs from %s",
  (copy_key) => {
    const notice = { kind: "general", copy_key };
    expect(notificationDestination(notice)).toEqual({ view: "memberSupport", path: "/m/support/handoffs" });
    expect(notificationDestination(notice, { allowsView: (view, path) => view === "memberSupport" && path === "/m/support/handoffs" }))
      .toEqual({ view: "memberSupport", path: "/m/support/handoffs" });
    expect(notificationDestination(notice, { allowsView: () => false })).toBeNull();
  },
);

// #15796: a notice about a role or a region opens Access history, which lists
// it; a changed scope and an acting officer's days are not in that list.
it.each(["role.given", "role.given.regional_rep", "role.ended", "role.all_ended", "role.several", "role.region_given", "role.region_ended", "role.undone"])(
  "opens Access history from %s",
  (copy_key) => { expect(notificationDestination({ kind: "general", copy_key })).toEqual({ view: "accessHistory", path: "/m/access-history" }); },
);
it.each(["role.changed", "role.acting_given", "role.acting_ended"])("keeps %s plain", (copy_key) => {
  expect(notificationDestination({ kind: "general", copy_key })).toBeNull();
});

it("keeps staff case deadlines, which name Casework, plain", () => {
  expect(notificationDestination({ kind: "deadlines", copy_key: "deadline.staff.today" })).toBeNull();
});

it.each([
  "appointment.booked", "appointment.cancelled", "appointment.rescheduled",
  "appointment.reassigned.member", "appointment.reminder.day", "appointment.reminder.hour",
])("opens the member's Appointments from %s", (copy_key) => {
  expect(notificationDestination({ kind: "appointments", copy_key })).toEqual({ view: "appointments", path: "/m/appointments" });
});

it.each([
  "appointment.booked.steward", "appointment.cancelled.steward", "appointment.rescheduled.steward",
  "appointment.reassigned.new_steward", "appointment.reassigned.previous_steward",
])("keeps the steward's %s plain", (copy_key) => {
  expect(notificationDestination({ kind: "appointments", copy_key })).toBeNull();
});

describe("event notices", () => {
  const keys = ["event.created", "event.cancelled", "event.rescheduled", "event.restored", "event.reminder"];
  const events = { view: "events", path: "/m/events" };

  it.each(keys)("opens Events from %s", (copy_key) => {
    expect(notificationDestination({ kind: "events", copy_key, source_chapter_id: "hhs" }, { chapterId: "hhs" })).toEqual(events);
  });

  // #11118: Events lists organization-wide and regional events, so
  // a neighboring chapter's event notice opens it too, as does a sweep's.
  it("opens Events for a neighboring chapter's event, a scheduled reminder, or with no chapter selected", () => {
    expect(notificationDestination({ kind: "events", copy_key: "event.created", source_chapter_id: "wor" }, { chapterId: "hhs" })).toEqual(events);
    expect(notificationDestination({ kind: "events", copy_key: "event.reminder", source_chapter_id: null }, { chapterId: "hhs" })).toEqual(events);
    expect(notificationDestination({ kind: "events", copy_key: "event.created", source_chapter_id: "wor" })).toEqual(events);
  });
});

// #11150: chapter channel notices open the chapter channels in Messages.
describe("chapter channel notices", () => {
  it.each(["channel.mention", "channel.keyword", "channel.here", "channel.post"])(
    "opens the chapter channels in Messages from %s",
    (copy_key) => {
      expect(notificationDestination({ kind: "messages", copy_key, source_chapter_id: "hhs" }, { chapterId: "hhs" }))
        .toEqual({ view: "messages", path: "/m/messages?filter=channel" });
    },
  );

  it("stays plain for another chapter's channel or without a known matching chapter", () => {
    expect(notificationDestination({ kind: "messages", copy_key: "channel.post", source_chapter_id: "wor" }, { chapterId: "hhs" })).toBeNull();
    expect(notificationDestination({ kind: "messages", copy_key: "channel.post", source_chapter_id: "hhs" })).toBeNull();
    // #11211: a notice that names no chapter never opens whichever
    // chapter happens to be selected.
    expect(notificationDestination({ kind: "messages", copy_key: "channel.mention", source_chapter_id: null }, { chapterId: "hhs" })).toBeNull();
    expect(notificationDestination({ kind: "messages", copy_key: "channel.mention" }, { chapterId: "hhs" })).toBeNull();
  });

  it("opens only the staff reminder list regardless of the selected chapter", () => {
    const notice = { kind: "messages", copy_key: "reminder.here", source_chapter_id: "hhs" };
    expect(notificationDestination(notice, { chapterId: "wor" })).toEqual({ view: "messages", path: "/m/messages?filter=reminder" });
    expect(notificationDestination({ ...notice, kind: "general" }, { chapterId: "wor" })).toBeNull();
  });

  it("stays plain where the worn hat may not open Messages", () => {
    expect(notificationDestination({ kind: "messages", copy_key: "channel.mention", source_chapter_id: "hhs" }, { chapterId: "hhs", allowsView: () => false })).toBeNull();
  });
});

// #9507: the contract-end reminders say "Open the Campaign profile", which is on
// Admin → Organization. That page shows the selected organization's profile,
// so a reminder opens only from that organization and under a hat that may
// show the Admin desk.
it.each(["contract.expiry.180", "contract.expiry.60"])("opens Admin → Organization from a %s reminder of the selected organization only", (copy_key) => {
  const item = { kind: "general", copy_key, organization_id: "org-alder" };
  const admin = (view, path) => view === "admin" && path === "/m/admin/organization";
  expect(notificationDestination(item, { organizationId: "org-alder", allowsView: admin }))
    .toEqual({ view: "admin", path: "/m/admin/organization" });
  // An admin of two organizations reading Birch's reminder while Alder is selected.
  expect(notificationDestination(item, { organizationId: "org-birch", allowsView: admin })).toBeNull();
  expect(notificationDestination(item, { allowsView: admin })).toBeNull();
  expect(notificationDestination({ ...item, organization_id: null }, { organizationId: "org-alder", allowsView: admin })).toBeNull();
  expect(notificationDestination(item, { organizationId: "org-alder", allowsView: (view) => view !== "admin" })).toBeNull();
});

// #15912: the notice that a chapter's case setup needs a look says "With your
// Admin role, open Home": the Admin's Home is where the chapters are listed.
it("opens the Admin's Home from the notice about a chapter's case setup, and only under the Admin role", () => {
  const item = { kind: "general", copy_key: "chapter.case_setup", organization_id: "org-alder" };
  const hat = (own) => (view, path) => view === own && path === `/m/${own}`;
  expect(notificationDestination(item, { organizationId: "org-alder", allowsView: hat("admin") })).toEqual({ view: "admin", path: "/m/admin" });
  for (const own of ["steward", "coordinator", "advisor", "cases"]) expect(notificationDestination(item, { organizationId: "org-alder", allowsView: hat(own) })).toBeNull();
  // Home lists the chapters of the selected organization: another one's notice stays text.
  for (const organizationId of ["org-larch", null]) expect(notificationDestination(item, { organizationId, allowsView: hat("admin") })).toBeNull();
});

it("opens Forms from a co-sign invitation", () => {
  expect(notificationDestination({ kind: "forms", copy_key: "cosign.invited" })).toEqual({ view: "forms", path: "/m/forms" });
});

it("opens a notice only where the worn hat may go", () => {
  const item = { kind: "deadlines", copy_key: "deadline.case.today" };
  const allowsView = (view, path) => view !== "cases" && path !== "/m/cases";
  expect(notificationDestination(item, { allowsView })).toBeNull();
  expect(notificationDestination(item, { allowsView: () => true })).toEqual({ view: "cases", path: "/m/cases" });
  const seen = [];
  notificationDestination(item, { allowsView: (...args) => { seen.push(args); return true; } });
  expect(seen).toEqual([["cases", "/m/cases"]]);
  expect(notificationDestination({ kind: "general", copy_key: "workflow.reminder.task" }, { allowsView: (view) => view !== "messages" })).toBeNull();
});

describe("ballot notice fallbacks", () => {
  it("keeps a notice plain when Voting is unavailable, even with the ballot in the list", () => {
    const notices = [notice];
    const result = nameReadableBallotNotices(notices, [ballot], false);
    expect(result).toBe(notices);
    expect(notificationDestination(result[0])).toBeNull();
  });

  it("leaves a list of historical notices without ballot references unchanged", () => {
    const notices = [{ ...notice, notice_ballot_id: null }];
    const result = nameReadableBallotNotices(notices, [ballot], true);
    expect(result).toBe(notices);
    expect(notificationDestination(result[0])).toBeNull();
  });

  it("shows the original notice without a link while the ballot list is missing", () => {
    const result = nameReadableBallotNotices([notice], undefined, true);
    expect(result).toEqual([notice]);
    expect(notificationDestination(result[0])).toBeNull();
  });
});

// #13840: the accommodation status notice says "Open Member support" and names
// no request, so it opens the accommodation list.
it("opens the accommodation list from the accommodation status notice", () => {
  const org = "22222222-2222-4222-8222-222222222222";
  const notice = { kind: "general", copy_key: "support.accommodation.updated", organization_id: org };
  expect(notificationDestination(notice, { organizationId: org }))
    .toEqual({ view: "memberSupport", path: "/m/support/accommodations" });
  expect(notificationDestination(notice, { organizationId: org, allowsView: () => false })).toBeNull();
  // The list is the selected organization's (#13908, ledger 1629):
  // a notice from another organization, one naming none, or one read with no
  // organization selected stays plain text.
  expect(notificationDestination(notice, { organizationId: "44444444-4444-4444-8444-444444444444" })).toBeNull();
  expect(notificationDestination({ ...notice, organization_id: null }, { organizationId: org })).toBeNull();
  expect(notificationDestination(notice, { organizationId: null })).toBeNull();
});

// #15957: no list of the reader's shows the case, so the notice opens none.
it.each(["steward.assigned", "coordinator.assigned", "steward.several", "coordinator.several"])("keeps case.%s.unlisted plain", (what) => {
  expect(notificationDestination({ kind: "cases", copy_key: `case.${what}.unlisted` })).toBeNull();
});
