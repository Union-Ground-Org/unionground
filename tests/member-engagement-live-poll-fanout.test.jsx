import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_POLL_VOTE_RELOAD_MAX_MS, LIVE_POLL_VOTE_RELOAD_MS, MemberEngagement } from "../src/features/engagement/MemberEngagement.jsx";
import { engagementApi } from "../src/features/engagement/api.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const BURST_SIZE = 5;
const RENDERED_POLL_ID = "open";
const ABSENT_POLL_ID = "other-org-poll";
const ORGANIZATION_ID = "00000000-0000-4000-a000-000000000001";
const OTHER_ORGANIZATION_ID = "00000000-0000-4000-a000-0000000000ff";
const NEWLY_VISIBLE_POLL_ID = "just-scheduled";

function memberSnapshot() {
  return {
    quarterlyGate: { required: false, completed: true },
    pulsePrompts: [],
    livePolls: [
      {
        id: RENDERED_POLL_ID,
        title: "Open vote",
        state: "open",
        eligibility: "organization",
        voteCount: 4,
        options: [{ id: "yes", label: "Approve" }],
        results: [],
        attendance: {},
      },
    ],
    surveys: [],
    actions: [],
    workspace: { moduleOrder: ["inbox"], hiddenModules: [] },
  };
}

function capturingClient() {
  const subscription = { id: "subscription" };
  let changeHandler = null;
  const on = vi.fn((_event, _filter, handler) => {
    changeHandler = handler;
    return { subscribe: vi.fn(() => subscription) };
  });
  return {
    client: {
      channel: vi.fn(() => ({ on })),
      removeChannel: vi.fn(),
    },
    emit(row) {
      if (!changeHandler) throw new Error("live-poll channel handler was not subscribed");
      changeHandler({ new: row });
    },
  };
}

beforeEach(() => {
  vi.spyOn(engagementApi, "evaluatePulse").mockResolvedValue(null);
  vi.spyOn(engagementApi, "heartbeat").mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("member engagement live-poll vote fanout", () => {
  it("collapses a same-tick burst into one snapshot reload and ignores an absent poll", async () => {
    const { client, emit } = capturingClient();
    const loadMember = vi.spyOn(engagementApi, "loadMember").mockResolvedValue(memberSnapshot());
    const view = render(<MemberEngagement client={client} organizationId={ORGANIZATION_ID} />);

    expect(await screen.findByTestId("member-engagement")).toBeInTheDocument();
    await waitFor(() => expect(loadMember.mock.calls.length).toBeGreaterThanOrEqual(2));
    loadMember.mockClear();

    vi.useFakeTimers();
    for (let index = 0; index < BURST_SIZE; index += 1) {
      emit({ id: RENDERED_POLL_ID, vote_count: 4 + index });
    }
    expect(loadMember).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(LIVE_POLL_VOTE_RELOAD_MS);
    expect(loadMember).toHaveBeenCalledTimes(1);

    emit({ id: ABSENT_POLL_ID, organization_id: OTHER_ORGANIZATION_ID, state: "open", vote_count: 99 });
    await vi.advanceTimersByTimeAsync(LIVE_POLL_VOTE_RELOAD_MS);
    expect(loadMember).toHaveBeenCalledTimes(1);

    emit({ id: RENDERED_POLL_ID, vote_count: 20 });
    view.unmount();
    await vi.advanceTimersByTimeAsync(LIVE_POLL_VOTE_RELOAD_MS);
    expect(loadMember).toHaveBeenCalledTimes(1);
  });

  it("reloads when a poll of this organization becomes newly visible off screen", async () => {
    const { client, emit } = capturingClient();
    const loadMember = vi.spyOn(engagementApi, "loadMember").mockResolvedValue(memberSnapshot());
    render(<MemberEngagement client={client} organizationId={ORGANIZATION_ID} />);

    expect(await screen.findByTestId("member-engagement")).toBeInTheDocument();
    await waitFor(() => expect(loadMember.mock.calls.length).toBeGreaterThanOrEqual(2));
    loadMember.mockClear();

    vi.useFakeTimers();
    emit({ id: NEWLY_VISIBLE_POLL_ID, organization_id: ORGANIZATION_ID, state: "scheduled", vote_count: 0 });
    await vi.advanceTimersByTimeAsync(LIVE_POLL_VOTE_RELOAD_MS);
    expect(loadMember).toHaveBeenCalledTimes(1);

    emit({ id: "still-a-draft", organization_id: ORGANIZATION_ID, state: "draft", vote_count: 0 });
    await vi.advanceTimersByTimeAsync(LIVE_POLL_VOTE_RELOAD_MS);
    expect(loadMember).toHaveBeenCalledTimes(1);
  });

  it("still refreshes on a bounded cadence while voting never goes quiet", async () => {
    const { client, emit } = capturingClient();
    const loadMember = vi.spyOn(engagementApi, "loadMember").mockResolvedValue(memberSnapshot());
    render(<MemberEngagement client={client} organizationId={ORGANIZATION_ID} />);

    expect(await screen.findByTestId("member-engagement")).toBeInTheDocument();
    await waitFor(() => expect(loadMember.mock.calls.length).toBeGreaterThanOrEqual(2));
    loadMember.mockClear();

    vi.useFakeTimers();
    const step = LIVE_POLL_VOTE_RELOAD_MS - 10;
    for (let elapsed = 0; elapsed < LIVE_POLL_VOTE_RELOAD_MAX_MS; elapsed += step) {
      emit({ id: RENDERED_POLL_ID, organization_id: ORGANIZATION_ID, state: "open", vote_count: elapsed });
      await vi.advanceTimersByTimeAsync(step);
    }
    expect(loadMember).toHaveBeenCalledTimes(1);
  });
});

describe("member live poll vote feedback", () => {
  it.each([
    ["en", "Poll could not be updated.", "Vote saved."],
    ["es", "No se pudo actualizar la votación.", "Voto guardado."],
  ])("reports the refused vote and confirmed retry in its card in %s", async (lang, failureText, successText) => {
    const { client } = capturingClient();
    const snapshot = memberSnapshot();
    const poll = snapshot.livePolls[0];
    snapshot.livePolls.unshift({ ...poll, id: "another", title: "Another poll" });
    vi.spyOn(engagementApi, "loadMember").mockResolvedValue(snapshot);
    const castVote = vi.spyOn(engagementApi, "castLivePollVote")
      .mockRejectedValueOnce(new Error("network")).mockImplementationOnce(async () => {
        poll.selectedOptionId = "yes";
        return { recorded: true };
      });
    const announce = vi.fn();
    render(<LanguageProvider lang={lang}><MemberEngagement client={client} organizationId={ORGANIZATION_ID} onNotice={announce} /></LanguageProvider>);
    const article = (await screen.findByRole("heading", { name: "Open vote" })).closest("article");
    const other = within(screen.getByRole("heading", { name: "Another poll" }).closest("article"));
    const card = within(article);
    const vote = card.getByRole("radio", { name: "Approve" });
    vote.focus();
    fireEvent.click(vote);
    expect(await card.findByRole("alert")).toHaveTextContent(failureText);
    expect(screen.getAllByText(failureText)).toHaveLength(1);
    expect(vote).not.toBeChecked();
    expect(vote).toHaveFocus();
    expect(other.queryByRole("alert")).not.toBeInTheDocument();
    expect(announce).not.toHaveBeenCalled();
    fireEvent.click(vote);
    expect(await card.findByText(successText)).toHaveAttribute("aria-live", "polite");
    expect(card.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByText(successText)).toHaveLength(1);
    expect(other.queryByText(successText)).not.toBeInTheDocument();
    await waitFor(() => expect(vote).toBeChecked());
    expect(vote).toHaveFocus();
    expect(castVote).toHaveBeenCalledTimes(2);
    expect(castVote).toHaveBeenLastCalledWith(client, RENDERED_POLL_ID, "yes");
    expect(announce).not.toHaveBeenCalled();
  });
});
