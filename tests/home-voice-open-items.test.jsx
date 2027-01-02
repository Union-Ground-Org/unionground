import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TodayView } from "../src/views/TodayView.jsx";
import { VotingView } from "../src/views/VotingView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";

const survey = { id: "pulse-count", kind: "pulse", title: "Workplace priorities", closed: false,
  meta: "Closes Friday", action: "Answer", options: [{ id: "safety", label: "Safety" }] };
const ballot = { ...survey, id: "ballot-count", kind: "ballot", title: "Contract vote", action: "Vote" };
const data = (planItems) => ({ ...fallbackData, planItems });
const wrap = (child, lang = "en") => <LanguageProvider lang={lang}>{child}</LanguageProvider>;
afterEach(() => clearDeviceParityState());

describe("Home and Voice open vote/survey agreement", () => {
  it("labels the Home survey fallback and action as a survey, and opens that exact survey", () => {
    const onPlanAction = vi.fn();
    render(wrap(<TodayView data={data([survey])} onPlanAction={onPlanAction} />));
    const card = screen.getByRole("article", { name: survey.title });
    expect(within(card).getByText("Open survey")).toBeInTheDocument();
    expect(within(card).queryByText(/vote/i)).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Submit answer" }));
    expect(onPlanAction).toHaveBeenCalledWith(survey);
  });

  it.each([false, true])("shows the same distinct counts in Home and Voice (desktop=%s)", (desktop) => {
    // Only what this member can still do counts: not a vote cast, a survey
    // answered, a closed item or a lesson.
    const snapshot = data([ballot, { ...ballot, id: "voted", receiptCode: "RECEIPT" }, survey,
      { ...survey, id: "answered", selectedOption: "safety" }, { ...survey, id: "closed-survey", closed: true },
      { ...ballot, id: "closed-vote", closed: true }, { id: "lesson", kind: "lesson", closed: false }]);
    const home = render(wrap(<TodayView data={snapshot} desktop={desktop} onPlanAction={vi.fn()} />));
    expect(screen.getByText("1 vote to cast · 1 survey to answer")).toBeInTheDocument();
    home.unmount();
    render(wrap(<VotingView data={snapshot} desktop={desktop} onPlanAction={vi.fn()} />));
    expect(screen.getByText("1 vote to cast · 1 survey to answer")).toBeInTheDocument();
  });

  it.each([
    ["en", "1 vote to cast · 0 surveys to answer", "At a glance", "Ballots you can vote on 1"],
    ["es", "1 voto por emitir · 0 encuestas por contestar", "De un vistazo", "Votaciones en las que puedes participar 1"],
  ])("counts the same ballots in the greeting and in the tile (%s)", (lang, greeting, region, tile) => {
    const snapshot = data([ballot, { ...ballot, id: "voted", participated: true },
      { ...ballot, id: "receipt", receiptCode: "RECEIPT" }, { ...ballot, id: "closed", closed: true }]);
    render(wrap(<TodayView data={snapshot} desktop fern onOpenVoting={vi.fn()} onPlanAction={vi.fn()} />, lang));

    expect(screen.getByText(greeting)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: region })).getByRole("button", { name: tile })).toBeInTheDocument();
  });

  // With the ballot receipts unread, a vote already cast looks like one to
  // cast: both pages leave the votes out and say what could not be loaded.
  it.each([["en", "1 survey to answer"], ["es", "1 encuesta por contestar"]])("names no votes to cast while the ballot receipts are unread (%s)", (lang, line) => {
    const snapshot = { ...data([ballot, survey]), ballotReceiptsUnavailable: true };
    for (const page of [<TodayView key="home" data={snapshot} desktop onPlanAction={vi.fn()} />, <TodayView key="fern" data={snapshot} desktop fern onOpenVoting={vi.fn()} onPlanAction={vi.fn()} />, <VotingView key="voting" data={snapshot} desktop onPlanAction={vi.fn()} />]) {
      const { unmount } = render(wrap(page, lang));
      expect(screen.getAllByText(line).length).toBeGreaterThan(0);
      expect(screen.queryByText(/votes? to cast|votos? por emitir/)).toBeNull();
      expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
      unmount();
    }
  });

  // Tooling ledger 42 (#9042): Voting counts only what it lists. Since #11126
  // it lists the organization surveys (answered in Be heard), so it names
  // them as Home does, as their own part of the line, and the "open surveys"
  // figure stays the same on both screens (#9533 B-4: Home said 8 open
  // surveys, Voting 6).
  it.each(["en", "es"])("states the same open-survey count on Home and Voting and names organization surveys apart (%s)", (lang) => {
    const closesAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const snapshot = { ...data([ballot, survey]), organizationSurveys: [
      { id: "org-survey", title: "Staffing check-in", closesAt, answered: false },
      { id: "org-survey-2", title: "Parking check-in", closesAt, answered: false },
    ] };
    const surveysPart = (text) => text.split(" · ")[1];
    const home = render(wrap(<TodayView data={snapshot} desktop onPlanAction={vi.fn()} />, lang));
    const homeLine = lang === "en"
      ? "1 vote to cast · 1 survey to answer · 2 organization surveys to answer in Be heard"
      : "1 voto por emitir · 1 encuesta por contestar · 2 encuestas de la organización por contestar en Hazte oír";
    expect(screen.getByText(homeLine)).toBeInTheDocument();
    home.unmount();
    render(wrap(<VotingView data={snapshot} desktop onPlanAction={vi.fn()} />, lang));
    expect(screen.getAllByText(homeLine).length).toBeGreaterThan(0);
    expect(surveysPart(homeLine)).toBe(lang === "en" ? "1 survey to answer" : "1 encuesta por contestar");
  });

  // #9533 gate read: one fixture with an answered survey, a closed one and
  // organization-only ones (one answered, one past its close) on both screens.

  it.each(["en", "es"])("does not label a survey-only window as all closed (%s)", (lang) => {
    render(wrap(<VotingView data={data([survey])} desktop onPlanAction={vi.fn()} />, lang));
    expect(screen.getByText(lang === "en" ? "0 votes to cast · 1 survey to answer" : "0 votos por emitir · 1 encuesta por contestar")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: lang === "en" ? "No open votes" : "No hay votos abiertos" })).toBeInTheDocument();
  });

  // #9533 gate read: one fixture with an answered survey, a closed one and
  // organization-only ones (one answered, one past its close) on both screens.
  it("gives Home and Voting the same open-survey count with answered, closed and organization-only surveys", () => {
    const day = 86_400_000;
    const snapshot = { ...data([ballot, survey, { ...survey, id: "answered", selectedOption: "safety" }, { ...survey, id: "closed-survey", closed: true }]),
      organizationSurveys: [
        { id: "org-open", title: "Staffing check-in", closesAt: new Date(Date.now() + 2 * day).toISOString(), answered: false },
        { id: "org-answered", title: "Parking check-in", closesAt: new Date(Date.now() + 2 * day).toISOString(), answered: true },
        { id: "org-closed", title: "Old check-in", closesAt: new Date(Date.now() - day).toISOString(), answered: false },
      ] };
    const home = render(wrap(<TodayView data={snapshot} desktop onPlanAction={vi.fn()} />));
    const homeLine = "1 vote to cast · 1 survey to answer · 1 organization survey to answer in Be heard";
    expect(screen.getByText(homeLine)).toBeInTheDocument();
    home.unmount();
    render(wrap(<VotingView data={snapshot} desktop onPlanAction={vi.fn()} />));
    expect(screen.getAllByText(homeLine).length).toBeGreaterThan(0);
    // The two still open are listed; the one past its close is not.
    expect(screen.getByRole("heading", { name: "Staffing check-in" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Parking check-in" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Old check-in" })).toBeNull();
  });
});
