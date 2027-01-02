// What this member can still do: a vote cast or a survey answered is no longer
// counted, so the line agrees with "Ballots you can vote on" and with Voting's
// own progress (it said "1 open vote" beside "1 of 1 open ballot cast").
// Count only the authorized plan items supplied to both Home and Voice, plus
// the organization surveys (Engagement studio) open to this viewer: those live
// in get_member_engagement_snapshot, not in member_surveys, so leaving them out
// said "0 open surveys" on Home while Voice listed one to answer
// (BUG-UG-OPEN-SURVEY-UNREACHABLE-FROM-HOME-AND-PHONE-20261111).
// Voting lists only the plan's ballots and pulses,
// so the organization surveys are named as their own part of the line, never
// added into "open surveys": Home said "8 open surveys" and Voting "6" a click
// later.
export function voiceAvailabilityLabel(planItems, t, organizationSurveys = [], now = Date.now(), { ballotsUnavailable = false } = {}) {
  const votes = planItems.filter((item) => item.kind === "ballot" && !item.closed && !item.participated && !item.receiptCode).length;
  const surveys = planItems.filter((item) => item.kind === "pulse" && !item.closed && !item.participated && !item.selectedOption).length;
  const voiceSurveys = openOrganizationSurveys(organizationSurveys, now).filter((item) => !item.answered).length;
  return [
    !ballotsUnavailable && t(votes === 1 ? "voting.openVotesOne" : "voting.openVotesMany", { count: votes }),
    t(surveys === 1 ? "voting.openSurveysOne" : "voting.openSurveysMany", { count: surveys }),
    voiceSurveys > 0 && t(voiceSurveys === 1 ? "voting.voiceSurveysOne" : "voting.voiceSurveysMany", { count: voiceSurveys }),
  ].filter(Boolean).join(" · ");
}

// The server checks a survey's window only when it is read; a cached list can
// outlive a close. Every count applies the window again at render time, so a
// survey whose closing time has passed is not counted as open.
export function openOrganizationSurveys(organizationSurveys, now = Date.now()) {
  const nowMs = now instanceof Date ? now.getTime() : now;
  return (Array.isArray(organizationSurveys) ? organizationSurveys : []).filter((item) => {
    const closesAt = Date.parse(item?.closesAt);
    return !Number.isFinite(closesAt) || closesAt > nowMs;
  });
}

// The organization surveys in a get_member_engagement_snapshot answer. The
// server already narrows that list to surveys open to the viewer (status open,
// inside its window, eligible), so every row here is open; `answered` is the
// viewer's own submitted session. Anything unreadable is an empty list.
// Voting lists these too, so each row also carries its cadence, its quarter
// (`periodKey`, such as 2026-Q4) and how many questions it asks.
export function organizationSurveysFromSnapshot(snapshot) {
  const rows = Array.isArray(snapshot?.surveys) ? snapshot.surveys : [];
  return rows
    .filter((row) => row && typeof row.id === "string" && row.id && typeof row.title === "string" && row.title)
    .map((row) => ({
      id: row.id,
      title: row.title,
      closesAt: typeof row.closesAt === "string" && row.closesAt ? row.closesAt : null,
      answered: row.session?.status === "submitted",
      cadence: typeof row.cadence === "string" && row.cadence ? row.cadence : null,
      periodKey: typeof row.periodKey === "string" && row.periodKey ? row.periodKey : null,
      questionCount: Array.isArray(row.questions) ? row.questions.length : null,
    }));
}

// The order Voting lists them in: the quarterly check-in first, then the one
// closing soonest, then by title. Closed rows are left out as every count does.
export function votingOrganizationSurveys(organizationSurveys, now = Date.now()) {
  const closing = (item) => { const at = Date.parse(item?.closesAt); return Number.isFinite(at) ? at : Infinity; };
  return openOrganizationSurveys(organizationSurveys, now).slice().sort((left, right) =>
    Number(right.cadence === "quarterly") - Number(left.cadence === "quarterly")
    || closing(left) - closing(right)
    || String(left.title).localeCompare(String(right.title)));
}
