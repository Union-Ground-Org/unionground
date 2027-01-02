// BUG-UG-OPEN-SURVEY-UNREACHABLE-FROM-HOME-AND-PHONE-20261111: a
// member with one open organization survey (Engagement studio) saw "0 open
// surveys" on Home and "No open votes or surveys right now" in Campaigns &
// priorities while Voice listed the survey, because both read member_surveys
// only. Home, Voting and the VP priorities now count the surveys
// get_member_engagement_snapshot returns, and the Home card opens Voice.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { openOrganizationSurveys, organizationSurveysFromSnapshot, voiceAvailabilityLabel } from "../src/lib/voiceAvailability.js";
import { vpPriorities } from "../src/views/VpView.jsx";
import { rankWhatMattersNow } from "../src/features/memberHome/whatMattersNow.js";
import { whatMattersInputs, WhatMattersNowCard } from "../src/features/memberHome/WhatMattersNowCard.jsx";
import { render, fireEvent, screen } from "@testing-library/react";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// Relative to the clock the mounted card reads, so the open survey stays open
// whenever the suite runs (#8260: a fixed Nov 13 close expired).
const NOW = new Date();
const CLOSES = new Date(NOW.getTime() + 2 * 86_400_000).toISOString();

// The engagement snapshot as the RPC returns it for a member with one open survey.
const snapshot = {
  quarterlyGate: { required: false, completed: false, unlocked: true },
  surveys: [{ id: "org-survey-1", title: "Fall staffing check-in", closesAt: CLOSES, opensAt: null, session: null, questions: [] }],
};
const t = (key, values) => `${key}:${values?.count ?? ""}`;

const SWITCH = "features.home.what_matters_now";

describe("organizationSurveysFromSnapshot", () => {
  it("reads every survey the snapshot returns as open, with the viewer's answered state", () => {
    expect(organizationSurveysFromSnapshot(snapshot)).toEqual([
      { id: "org-survey-1", title: "Fall staffing check-in", closesAt: CLOSES, answered: false, cadence: null, periodKey: null, questionCount: 0 },
    ]);
    expect(organizationSurveysFromSnapshot({ surveys: [{ id: "s2", title: "Done", closesAt: "", session: { status: "submitted" } }] }))
      .toEqual([{ id: "s2", title: "Done", closesAt: null, answered: true, cadence: null, periodKey: null, questionCount: null }]);
  });

  it("is empty for an unreadable snapshot or malformed rows", () => {
    expect(organizationSurveysFromSnapshot(null)).toEqual([]);
    expect(organizationSurveysFromSnapshot({ surveys: "bad" })).toEqual([]);
    expect(organizationSurveysFromSnapshot({ surveys: [null, { id: 3, title: "x" }, { id: "s", title: "" }] })).toEqual([]);
  });
});

describe("voiceAvailabilityLabel", () => {
  it("names open organization surveys apart from the plan's surveys (#9533 B-4)", () => {
    const organizationSurveys = organizationSurveysFromSnapshot(snapshot);
    expect(voiceAvailabilityLabel([], t, organizationSurveys)).toBe("voting.openVotesMany:0 · voting.openSurveysMany:0 · voting.voiceSurveysOne:1");
    expect(voiceAvailabilityLabel([{ kind: "pulse", closed: false }], t, organizationSurveys)).toBe("voting.openVotesMany:0 · voting.openSurveysOne:1 · voting.voiceSurveysOne:1");
    expect(voiceAvailabilityLabel([], t)).toBe("voting.openVotesMany:0 · voting.openSurveysMany:0");
  });

  it("leaves closed items out and reads an unreadable survey list as none", () => {
    const planItems = [
      { kind: "ballot", closed: false },
      { kind: "ballot", closed: true },
      { kind: "pulse", closed: true },
    ];
    expect(voiceAvailabilityLabel(planItems, t, null)).toBe("voting.openVotesOne:1 · voting.openSurveysMany:0");
  });
});

describe("the closing window is applied when counting (#8260)", () => {
  const closesAt = "2026-11-11T20:00:00.000Z";
  const cached = [{ id: "s", title: "Closing", closesAt, answered: false }, { id: "n", title: "No close", closesAt: null, answered: false }];
  it("stops counting a cached survey once its closing time passes", () => {
    const before = Date.parse(closesAt) - 60_000;
    const after = Date.parse(closesAt) + 60_000;
    expect(openOrganizationSurveys(cached, before).map((item) => item.id)).toEqual(["s", "n"]);
    expect(openOrganizationSurveys(cached, new Date(after)).map((item) => item.id)).toEqual(["n"]);
    expect(openOrganizationSurveys(cached, Date.parse(closesAt)).map((item) => item.id)).toEqual(["n"]);
    expect(openOrganizationSurveys("bad", after)).toEqual([]);
    expect(voiceAvailabilityLabel([], t, cached, before)).toBe("voting.openVotesMany:0 · voting.openSurveysMany:0 · voting.voiceSurveysMany:2");
    expect(voiceAvailabilityLabel([], t, cached, after)).toBe("voting.openVotesMany:0 · voting.openSurveysMany:0 · voting.voiceSurveysOne:1");
    expect(vpPriorities([], cached, after)).toEqual([{ id: "n", title: "No close", kind: "organization_survey" }]);
  });
});

describe("a survey answered in Voice leaves Home's cached copy (#8260)", () => {
  it("drops the shared engagement snapshot after a Voice write", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    const voice = readFileSync("src/views/VoiceView.jsx", "utf8");
    const campaigns = readFileSync("src/views/CampaignsView.jsx", "utf8");
    expect(app).toContain('memberLoaderRef.current?.invalidateResources(["rpc:get_member_engagement_snapshot"]);');
    expect(app.match(/onEngagementChanged=\{invalidateEngagementSnapshot\}/g)).toHaveLength(2);
    expect(voice).toContain("onSnapshotChanged={onEngagementChanged}");
    expect(campaigns).toContain("onSnapshotChanged={onEngagementChanged}");
  });

  const data = {
    organizationConfiguration: { switches: { [SWITCH]: true } },
    member: { chapterId: "ch-1" },
    cases: [],
    planItems: [],
    events: [],
    organizationSurveys: organizationSurveysFromSnapshot(snapshot),
  };

  it("ranks the survey as the next action", () => {
    const item = rankWhatMattersNow(whatMattersInputs(data, NOW));
    expect(item.kind).toBe("open_survey");
    expect(item.survey).toMatchObject({ id: "org-survey-1", title: "Fall staffing check-in" });
  });

  it("hands Voice's survey item, not a choice-dialog item, to the action", () => {
    const onVote = vi.fn();
    render(<LanguageProvider lang="en"><WhatMattersNowCard data={data} onVote={onVote} /></LanguageProvider>);
    expect(screen.getByText("Fall staffing check-in")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /survey/i }));
    expect(onVote).toHaveBeenCalledWith({ id: "org-survey-1", kind: "organization_survey", title: "Fall staffing check-in", closed: false });
  });

  it("drops an answered organization survey from the ranking", () => {
    const answered = { ...data, organizationSurveys: [{ ...data.organizationSurveys[0], answered: true }] };
    expect(rankWhatMattersNow(whatMattersInputs(answered, NOW)).kind).not.toBe("open_survey");
  });
});

// Home ranking of engagement-snapshot surveys is cut: this edition's member loader
// never fills organizationSurveys, and its Home card finds open surveys among the plan items.

describe("vpPriorities", () => {
  it("adds the viewer's open organization surveys once each", () => {
    const listed = [{ id: "b1", kind: "ballot", title: "Contract vote" }];
    const surveys = [{ id: "org-survey-1", title: "Fall staffing check-in" }, { id: "b1", title: "duplicate" }];
    expect(vpPriorities(listed, surveys)).toEqual([...listed, { id: "org-survey-1", title: "Fall staffing check-in", kind: "organization_survey" }]);
    expect(vpPriorities(undefined, surveys.slice(0, 1))).toEqual([{ id: "org-survey-1", title: "Fall staffing check-in", kind: "organization_survey" }]);
    expect(vpPriorities(listed, undefined)).toEqual(listed);
  });
});
