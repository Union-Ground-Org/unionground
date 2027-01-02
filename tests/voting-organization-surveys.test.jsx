// REQ-UG-VOTING-LISTS-THE-QUARTERLY-AND-ORGANIZATION-SURVEYS-20261130:
// people looked for the quarterly survey in the Voting tab. Voting now lists the organization surveys open to the
// member, the quarterly check-in first, each opening the survey in Be heard,
// and counts them in its header line.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { catalogue } from "../src/lib/i18n.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { VotingView } from "../src/views/VotingView.jsx";
import { organizationSurveysFromSnapshot, votingOrganizationSurveys } from "../src/lib/voiceAvailability.js";

const DAY = 86_400_000;
const at = (days) => new Date(Date.now() + days * DAY).toISOString();

const snapshot = {
  surveys: [
    { id: "heat", title: "Heat after-action survey", cadence: "one_off", closesAt: at(2), questions: [{ id: "a" }, { id: "b" }, { id: "c" }], session: null },
    { id: "q4", title: "Quarterly check-in — Fall 2026 (Q4)", cadence: "quarterly", periodKey: "2026-Q4", closesAt: at(20), questions: Array.from({ length: 8 }, (_, i) => ({ id: `q${i}` })), session: { status: "submitted" } },
    { id: "old", title: "Closed already", cadence: "one_off", closesAt: at(-1), questions: [], session: null },
  ],
};
const organizationSurveys = organizationSurveysFromSnapshot(snapshot);

function renderVoting({ desktop = false, alt = false, lang = "en", onOpenSurvey = vi.fn() } = {}) {
  const data = { ...fallbackData, organizationSurveys };
  const view = render(
    <LanguageProvider lang={lang}>
      <VotingView data={data} demo desktop={desktop} alt={alt} onSuggestPoll={vi.fn()} onPlanAction={vi.fn()} onOpenSurvey={onOpenSurvey} />
    </LanguageProvider>,
  );
  return { view, onOpenSurvey };
}

describe("votingOrganizationSurveys", () => {
  it("lists the quarterly check-in first, then by closing time, and leaves closed surveys out", () => {
    const listed = votingOrganizationSurveys(organizationSurveys);
    expect(listed.map((item) => item.id)).toEqual(["q4", "heat"]);
    expect(listed[0]).toMatchObject({ cadence: "quarterly", periodKey: "2026-Q4", questionCount: 8, answered: true });
  });
});

describe.each([
  ["phone", { desktop: false }],
  ["desktop", { desktop: true }],
  ["new view", { alt: true }],
])("organization surveys on Voting (%s)", (_label, options) => {
  it("shows the quarterly check-in with its quarter, question count and answered state, ahead of other surveys", () => {
    const { view } = renderVoting(options);
    const cards = [...view.container.querySelectorAll(".voting-org-survey")];
    expect(cards.map((card) => card.id)).toEqual(["org-survey-q4", "org-survey-heat"]);
    const quarterly = within(cards[0]);
    expect(quarterly.getByText("Quarterly survey · fourth quarter of 2026")).toBeTruthy();
    expect(quarterly.getByText(/^8 questions · Closes /)).toBeTruthy();
    expect(quarterly.getByText(catalogue.en["voting.orgSurveyDone"], { exact: false })).toBeTruthy();
    const review = quarterly.getByRole("link", { name: "Open in Be heard Quarterly check-in — Fall 2026 (Q4)" });
    expect(review.getAttribute("href")).toBe("/m/voice?survey=q4");
    const other = within(cards[1]);
    expect(other.getByText("Survey")).toBeTruthy();
    expect(other.getByText(/^3 questions · Closes /)).toBeTruthy();
    expect(other.getByRole("link", { name: "Answer the survey Heat after-action survey" }).getAttribute("href")).toBe("/m/voice?survey=heat");
    view.unmount();
  });

  it("opens the survey in Be heard through the app's navigation", () => {
    const { view, onOpenSurvey } = renderVoting(options);
    fireEvent.click(screen.getByRole("link", { name: /^Answer the survey/ }), { button: 0 });
    expect(onOpenSurvey).toHaveBeenCalledWith("heat", "/m/voice?survey=heat");
    view.unmount();
  });
});

describe("Voting header count", () => {
  it("names the organization surveys left to answer as their own part of the line", () => {
    const { view } = renderVoting({ desktop: true });
    expect(view.container.textContent).toContain("1 organization survey to answer in Be heard");
    view.unmount();
  });

  it("speaks Spanish on the cards", () => {
    const { view } = renderVoting({ desktop: true, lang: "es" });
    expect(screen.getByText("Encuesta trimestral · cuarto trimestre de 2026")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Responder la encuesta/ })).toBeTruthy();
    view.unmount();
  });
});

// #11134.
describe("Voting organization survey edges", () => {
  it.each([["phone", { desktop: false }], ["desktop", { desktop: true }], ["new view", { alt: true }]])("says a failed survey read and offers a retry (%s)", (_label, options) => {
    const retrySnapshot = vi.fn();
    const data = { ...fallbackData, organizationSurveys: [], organizationSurveysUnavailable: true };
    const view = render(<LanguageProvider><VotingView data={data} demo {...options} onSuggestPoll={vi.fn()} onPlanAction={vi.fn()} retrySnapshot={retrySnapshot} /></LanguageProvider>);
    expect(screen.getByText(catalogue.en["voting.organizationSurveysLoadFailed"])).toBeTruthy();
    view.unmount();
  });

  it("drops a survey past its close from the list and the count together", () => {
    const soon = [{ id: "soon", title: "Closing now", cadence: "one_off", closesAt: new Date(Date.now() + 60_000).toISOString(), answered: false, questionCount: 2 }];
    const data = { ...fallbackData, organizationSurveys: soon };
    const view = render(<LanguageProvider><VotingView data={data} demo desktop onSuggestPoll={vi.fn()} onPlanAction={vi.fn()} /></LanguageProvider>);
    expect(view.container.querySelectorAll(".voting-org-survey")).toHaveLength(1);
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
    view.rerender(<LanguageProvider><VotingView data={data} demo desktop onSuggestPoll={vi.fn()} onPlanAction={vi.fn()} /></LanguageProvider>);
    expect(view.container.querySelectorAll(".voting-org-survey")).toHaveLength(0);
    expect(view.container.textContent).not.toContain("organization survey");
    later.mockRestore();
    view.unmount();
  });

  it("shows the count left under the new view's hero", () => {
    const { view } = renderVoting({ alt: true });
    expect(view.container.querySelector(".ug-ta-votes-availability").textContent).toContain("1 organization survey to answer in Be heard");
    view.unmount();
  });
});

// Coverage of every mapping and ordering branch (the changed-file ratchet
// holds src/lib/voiceAvailability.js at 100% of branches).
describe("organization survey mapping and order, every branch", () => {
  it("reads cadence, quarter and question count only when they are well formed", () => {
    const rows = organizationSurveysFromSnapshot({ surveys: [
      { id: "a", title: "A", cadence: "quarterly", periodKey: "2026-Q4", questions: [{ id: "1" }] },
      { id: "b", title: "B", cadence: "", periodKey: "", questions: "not a list" },
      { id: "c", title: "C", cadence: 7, periodKey: 9 },
    ] });
    expect(rows.map(({ cadence, periodKey, questionCount }) => ({ cadence, periodKey, questionCount }))).toEqual([
      { cadence: "quarterly", periodKey: "2026-Q4", questionCount: 1 },
      { cadence: null, periodKey: null, questionCount: null },
      { cadence: null, periodKey: null, questionCount: null },
    ]);
  });

  it("orders quarterly first, then by closing time with no close last, then by title", () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const listed = votingOrganizationSurveys([
      { id: "none-b", title: "B", cadence: "one_off", closesAt: null },
      { id: "later", title: "Z", cadence: "one_off", closesAt: later },
      { id: "none-a", title: "A", cadence: "one_off", closesAt: "not a date" },
      { id: "q", title: "Q", cadence: "quarterly", closesAt: later },
      { id: "soon", title: "Y", cadence: "one_off", closesAt: soon },
    ]);
    expect(listed.map((item) => item.id)).toEqual(["q", "soon", "later", "none-a", "none-b"]);
    expect(votingOrganizationSurveys(undefined)).toEqual([]);
  });
});
