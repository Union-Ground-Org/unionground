// Ledger 1300 (U05-R2-61, U05-R2-62), seen on SAMPLE Dec 11, 2026: a closed poll's kicker wore the live-broadcast
// icon beside "Closed" on the member's Be heard page and on the staff poll cards. The icon now marks a live poll
// only; any other state is said in words. These checks fail on that version.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberEngagement } from "../src/features/engagement/MemberEngagement.jsx";
import { engagementApi } from "../src/features/engagement/api.js";

const ORGANIZATION_ID = "00000000-0000-4000-a000-000000000001";
const poll = (id, state, title) => ({
  id, title, state, eligibility: "organization", voteCount: 3,
  options: [{ id: "yes", label: "Yes" }], results: [], attendance: {},
});

beforeEach(() => {
  vi.spyOn(engagementApi, "evaluatePulse").mockResolvedValue(null);
  vi.spyOn(engagementApi, "heartbeat").mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the live icon marks a live poll only", () => {
  it("shows it on an open poll and not on a closed one (member)", async () => {
    vi.spyOn(engagementApi, "loadMember").mockResolvedValue({
      quarterlyGate: { required: false, completed: true }, pulsePrompts: [], surveys: [], actions: [],
      workspace: { moduleOrder: ["inbox"], hiddenModules: [] },
      livePolls: [poll("live", "open", "Vote on the agenda"), poll("done", "closed", "How was the chapter meeting?")],
    });
    const client = { channel: vi.fn(() => ({ on: vi.fn(() => ({ subscribe: vi.fn(() => ({})) })) })), removeChannel: vi.fn() };
    render(<MemberEngagement client={client} organizationId={ORGANIZATION_ID} />);
    const kickerOf = async (title) => {
      const heading = await screen.findByRole("heading", { name: title });
      return heading.parentElement.querySelector(".eng-kicker");
    };
    await waitFor(async () => expect(await kickerOf("Vote on the agenda")).toBeTruthy());
    expect((await kickerOf("Vote on the agenda")).querySelector("svg")).not.toBeNull();
    const closed = await kickerOf("How was the chapter meeting?");
    expect(closed.textContent.trim().length).toBeGreaterThan(0);
    expect(closed.querySelector("svg")).toBeNull();
  });

  it("keeps it off the staff cards of a poll that is not live", () => {
    const staff = readFileSync(resolve(process.cwd(), "src/features/engagement/StaffEngagement.jsx"), "utf8");
    expect(staff).toContain('const LIVE_POLL_STATES = new Set(["open", "active"]);');
    expect(staff).toContain('<span className="eng-kicker">{LIVE_POLL_STATES.has(poll.state) && <><Radio size={14} />{" "}</>}<Chip');
    const closedRow = staff.slice(staff.indexOf("function ClosedLivePollRow("), staff.indexOf("function ClosedLivePollRow(") + 900);
    expect(closedRow).not.toContain("<Radio");
  });
});
