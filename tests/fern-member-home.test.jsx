import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import FernHome, { FernHomeActions, FernHomeHeading, announcementForCard } from "../src/features/memberHome/FernHome.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const ballot = { id: "open", kind: "ballot", title: "Training access", quorum: { totalVotes: 18, quorumTarget: 40 } };
const alreadyVoted = { id: "voted", kind: "ballot", title: "Scheduling", participated: true, quorum: { totalVotes: 44, quorumTarget: 40 } };
const closed = { id: "closed", kind: "ballot", title: "Old vote", closed: true };
const upcoming = { id: "case-1", reference: "GR-14", status: "active", step: "Step 1", nextDeadline: { dueOn: "2026-12-04", timeZone: "America/Los_Angeles" } };
const snapshot = {
  member: { notificationCount: 3 },
  metrics: { openCases: 1 },
  planItems: [ballot, alreadyVoted, closed],
  cases: [{ id: "case-2", status: "active", deadlineValue: "2026-12-09" }, upcoming],
  broadcasts: [
    { id: "older", title: "Old announcement", publishedAt: "2026-11-26T18:00:00Z" },
    { id: "newest", title: "Schedule confirmed", sender: "Chapter officer", publishedAt: "2026-11-29T14:00:00Z" },
  ],
  weekDays: [2, 1, 0, 0, 0, 0, 0].map((count, index) => ({ count, active: count > 0, today: index === 0 })),
  weekly: { goal: 5, done: 3 },
  rewards: { totalPoints: 130, tierNumber: 2, tierName: "Delegate", nextTierName: "Advisor", pointsToGo: 70, weekStreak: 2 },
  rewardsCatalog: { tiers: [{ tier: 2, minPoints: 100, name: "Delegate" }, { tier: 3, minPoints: 200, name: "Advisor" }], rules: [{ actionKind: "vote", points: 9 }] },
};

function home(props = {}, lang = "en") {
  return render(<LanguageProvider lang={lang}><FernHome data={snapshot} showRewards {...props} /></LanguageProvider>);
}

afterEach(() => vi.useRealTimers());

describe("Fern member Home", () => {

  it("hides restricted and missing data without inventing a count, a clock, or a gauge", () => {
    home({ sessionRestricted: true, showRewards: false, roster: <p>Private name</p>,
      data: { ...snapshot, ballotReceiptsUnavailable: true, planItems: [{ ...ballot, quorum: null }] } });
    for (const label of ["Open issues", "Unread notices", "Next deadline", "Announcement", "Points", "Tier progress", "Ballots you can vote on", "Private name"]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
    expect(screen.getByText(ballot.title)).toBeVisible();
    expect(screen.queryByText(/18 of 40/)).not.toBeInTheDocument();
  });

  // Record #12882 (U09-117): the card shows the newest announcement that Home's lead
  // is not showing, and is left out only when there is no other announcement.
  it("shows the newest announcement the lead is not showing", () => {
    home({ data: snapshot, leadBroadcastId: "newest" });
    expect(screen.getByText("Old announcement")).toBeInTheDocument();
    expect(screen.queryByText("Schedule confirmed")).not.toBeInTheDocument();
  });

  it.each([
    ["no announcements", [], null],
    ["only the one the lead shows", [{ id: "only", title: "Only announcement", publishedAt: "2026-11-29T14:00:00Z" }], "only"],
    ["no readable date", [{ id: "a", title: "Undated one" }, { id: "b", title: "Undated two", publishedAt: "not a date" }], null],
  ])("leaves the Announcement card out when there is no other announcement (%s)", (_label, broadcasts, leadBroadcastId) => {
    home({ data: { ...snapshot, broadcasts }, leadBroadcastId });
    expect(screen.queryByRole("region", { name: "Announcement" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Read announcement" })).not.toBeInTheDocument();
  });

  it("picks by date, not by list order, and skips only the lead's announcement", () => {
    const rows = [
      { id: "mid", title: "Middle", publishedAt: "2026-11-20T10:00:00Z" },
      { id: 7, title: "Newest", publishedAt: "2026-11-29T10:00:00Z" },
      { id: "old", title: "Oldest", publishedAt: "2026-11-01T10:00:00Z" },
      { id: "bad", title: "No date" },
    ];
    expect(announcementForCard(rows)?.title).toBe("Newest");
    expect(announcementForCard(rows, "7")?.id).toBe("mid");
    expect(announcementForCard(rows, "mid")?.id).toBe(7);
    expect(announcementForCard(null)).toBeNull();
  });

  it("localizes the empty announcement and displays the case's civil due day without a fabricated time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T00:30:00Z"));
    home({ data: { ...snapshot, cases: [upcoming], broadcasts: [], rewards: null,
      weekDays: snapshot.weekDays.map(({ active, today }) => ({ active, today })) } }, "es");
    // With no announcement the card is left out (#12882, U09-117).
    expect(screen.queryByText("Comunicado")).not.toBeInTheDocument();
    expect(screen.getByText("Vence hoy")).toBeInTheDocument();
    expect(screen.getByText("lunes: actividad registrada")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Leer comunicado" })).not.toBeInTheDocument();
  });

  it("only offers heading shortcuts with a ballot and a permitted contact action", () => {
    const onPlanAction = vi.fn();
    const onContact = vi.fn();
    render(<LanguageProvider lang="en">
      <FernHomeHeading title="Welcome back, Alex" subtitle={<p>Your campaign</p>}>
        <FernHomeActions ballot={ballot} onPlanAction={onPlanAction} onContact={onContact} />
      </FernHomeHeading>
    </LanguageProvider>);
    expect(screen.getByRole("heading", { name: "Welcome back, Alex" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Cast a vote" }));
    fireEvent.click(screen.getByRole("button", { name: "Talk to your committee member" }));
    expect(onPlanAction).toHaveBeenCalledWith(ballot);
    expect(onContact).toHaveBeenCalledOnce();
  });

  // #13168: the next-deadline card counts down to the nearest case step or
  // uncast vote, says Due soon within a day and Late past due, and says so
  // when deadlines cannot load, with Try again.
  it("counts down to a vote closing within a day in hours and minutes, with Due soon and Cast a vote", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const onPlanAction = vi.fn();
    const soon = { ...ballot, id: "soon", title: "Contract ratification", closesAt: "2026-12-01T17:20:00Z", closed: false };
    home({ onPlanAction, data: { ...snapshot, planItems: [soon] } });
    const card = within(screen.getByRole("region", { name: "Next deadline" }));
    expect(card.getByText("Contract ratification")).toBeVisible();
    expect(card.getByText("Due soon")).toBeVisible();
    expect(card.getByText("Hours and minutes left")).toBeVisible();
    expect(card.getByText("5", { selector: ".sr-only" })).toBeInTheDocument();
    expect(card.getByText("20", { selector: ".sr-only" })).toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: "Cast a vote" }));
    expect(onPlanAction).toHaveBeenCalledWith(soon);
  });

  it("keeps two minute digits: a vote closing in 3 hours 5 minutes reads 3:05", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const soon = { ...ballot, id: "soon", title: "Contract ratification", closesAt: "2026-12-01T15:05:00Z", closed: false };
    home({ data: { ...snapshot, planItems: [soon] } });
    const card = within(screen.getByRole("region", { name: "Next deadline" }));
    expect(card.getByText("3", { selector: ".sr-only" })).toBeInTheDocument();
    expect(card.getByText("05", { selector: ".sr-only" })).toBeInTheDocument();
    expect([...card.getByText("Hours and minutes left").parentElement.querySelectorAll(".fern-home-digit__roll")].map((digit) => digit.textContent).join("")).toBe("305");
  });

  it("counts down to an unanswered survey closing within a day, with Answer the survey", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const onPlanAction = vi.fn();
    const survey = { id: "pulse-1", kind: "pulse", title: "Break room survey", closesAt: "2026-12-01T14:30:00Z", closed: false };
    const answered = { ...survey, id: "pulse-2", title: "Answered survey", closesAt: "2026-12-01T13:00:00Z", participated: true };
    home({ onPlanAction, data: { ...snapshot, cases: [], planItems: [survey, answered] } });
    const card = within(screen.getByRole("region", { name: "Next deadline" }));
    expect(card.getByText("Break room survey")).toBeVisible();
    expect(card.queryByText("Answered survey")).not.toBeInTheDocument();
    expect(card.getByText(/^Survey closes /)).toBeVisible();
    expect(card.getByText("Due soon")).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: "Answer the survey" }));
    expect(onPlanAction).toHaveBeenCalledWith(survey);
  });

  it("counts down to an unanswered organization survey too, opened as one", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const onPlanAction = vi.fn();
    const organizationSurveys = [
      { id: "org-s1", title: "Quarterly check-in", closesAt: "2026-12-01T16:00:00Z", answered: false },
      { id: "org-s2", title: "Already answered", closesAt: "2026-12-01T13:00:00Z", answered: true },
    ];
    home({ onPlanAction, data: { ...snapshot, cases: [], planItems: [], organizationSurveys } });
    const card = within(screen.getByRole("region", { name: "Next deadline" }));
    expect(card.getByText("Quarterly check-in")).toBeVisible();
    expect(card.queryByText("Already answered")).not.toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: "Answer the survey" }));
    expect(onPlanAction).toHaveBeenCalledWith(expect.objectContaining({ id: "org-s1", kind: "organization_survey" }));
  });

  it("names a missed case step Late in words and offers no countdown", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    home({ data: { ...snapshot, planItems: [], cases: [{ ...upcoming, nextDeadline: { ...upcoming.nextDeadline, missed: true } }] } });
    const card = within(screen.getByRole("region", { name: "Next deadline" }));
    expect(card.getByText("Late")).toBeVisible();
    expect(card.queryByText("Days left")).not.toBeInTheDocument();
  });

  it("says the deadlines could not load and offers Try again", () => {
    const onRetryHome = vi.fn();
    home({ onRetryHome, data: { ...snapshot, stepDeadlinesUnavailable: true } });
    const card = within(screen.getByRole("region", { name: "Next deadline" }));
    expect(card.getByText(SPOKEN)).toHaveTextContent("Your deadlines could not be loaded.");
    fireEvent.click(card.getByRole("button", { name: "Try again" }));
    expect(onRetryHome).toHaveBeenCalledOnce();
  });
});
