import {
  analyticsAnonymityFloor,
  ENGAGEMENT_EVENT_TAXONOMY,
  ENGAGEMENT_SCORE_BANDS,
} from "./contract.js";
import { average, countBand, enoughForCohort, keepOrganizationRows, protectedCohort, roundRate } from "./privacy.js";

export function scoreEngagementEvents(counts = {}) {
  let score = 0;
  const parts = {};
  for (const [eventType, spec] of Object.entries(ENGAGEMENT_EVENT_TAXONOMY)) {
    const count = Math.max(0, Number(counts[eventType]) || 0);
    const part = Math.min(count / spec.cap, 1) * spec.weight;
    parts[eventType] = { count, part: roundRate(part), cap: spec.cap, weight: spec.weight };
    score += part;
  }
  return {
    score: Math.min(100, roundRate(score)),
    parts,
  };
}

function bandForScore(score) {
  // A score worked out from counts can carry a decimal; 39.5 belongs to 20-39, not to no band at all.
  const whole = Math.floor(score);
  return ENGAGEMENT_SCORE_BANDS.find((band) => whole >= band.min && whole <= band.max)?.id ?? "0-19";
}

export function buildEngagementScoring(snapshot = {}, viewer = {}) {
  const organizationId = viewer.organizationId;
  const floor = analyticsAnonymityFloor(snapshot.privacyThreshold);
  const chapters = keepOrganizationRows(snapshot.chapters, organizationId);
  const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const rawCounts = keepOrganizationRows(snapshot.engagementCounts, organizationId);
  const grouped = new Map();
  for (const row of rawCounts) {
    const chapterId = row.chapterId || null;
    if (!chapterId) continue;
    const chapter = chapterById.get(chapterId) || {};
    const current = grouped.get(chapterId) || {
      organizationId,
      chapterId,
      label: row.label || chapter.label || chapterId,
      memberCount: row.memberCount ?? chapter.memberCount ?? 0,
      events: {},
    };
    if (row.events && typeof row.events === "object") {
      for (const [eventType, count] of Object.entries(row.events)) {
        current.events[eventType] = (Number(current.events[eventType]) || 0) + (Number(count) || 0);
      }
    } else if (row.eventType) {
      current.events[row.eventType] = (Number(current.events[row.eventType]) || 0) + (Number(row.count) || 0);
    }
    grouped.set(chapterId, current);
  }
  // The database sends each chapter's mean score per active member. The
  // counts beside it are how many people did a thing, so the per-member caps
  // below would give any published count full marks. They score a chapter only
  // when the read carries no mean at all.
  const meanByChapter = new Map(keepOrganizationRows(snapshot.series, organizationId)
    .filter((row) => row.engagementMean !== undefined).map((row) => [row.chapterId, row.engagementMean]));
  const chapterCounts = [...grouped.values()];
  const chapterRows = meanByChapter.size > 0 ? chapters.filter((chapter) => Number.isFinite(meanByChapter.get(chapter.id))).map((chapter) => ({
    id: chapter.id,
    label: chapter.label || chapter.id,
    memberCount: chapter.memberCount ?? 0,
    memberBand: countBand(chapter.memberCount ?? 0, floor),
    score: meanByChapter.get(chapter.id),
  })).sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)) : chapterCounts.map((row) => {
    const scored = scoreEngagementEvents(row.events || {});
    return {
      id: row.chapterId,
      label: row.label || row.chapterId,
      memberCount: row.memberCount ?? 0,
      memberBand: countBand(row.memberCount ?? 0, floor),
      score: scored.score,
      parts: scored.parts,
    };
  }).sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));

  // A server mean can still fall below the browser's minimum. Count the
  // omissions after both filters, even if the organization total is withheld.
  const publishableChapterRows = chapterRows.filter((row) => enoughForCohort(row.memberCount, floor));
  const withoutScore = (meanByChapter.size ? chapters.length : chapterRows.length) - publishableChapterRows.length;

  // Chapter cohorts can overlap in multi-chapter organizations. Only the
  // authoritative organization membership aggregate is a distinct-person
  // denominator for the organization gate.
  const memberCount = snapshot.membership?.organizationId === organizationId
    ? Number(snapshot.membership.active)
    : NaN;
  const totalAvailable = enoughForCohort(memberCount, floor);
  if (!totalAvailable || !publishableChapterRows.length) {
    let reason = "anonymity_floor";
    if (snapshot.membership?.missing) reason = "membership_not_received";
    else if (totalAvailable && withoutScore > 0) reason = "no_chapter_score";
    return {
      ...protectedCohort(reason, floor),
      taxonomy: ENGAGEMENT_EVENT_TAXONOMY,
      histogram: null,
      chapters: [],
      mean: null,
      withoutScore,
    };
  }

  const histogram = Object.fromEntries(ENGAGEMENT_SCORE_BANDS.map((band) => [band.id, 0]));
  for (const row of publishableChapterRows) {
    histogram[bandForScore(row.score)] += 1;
  }

  return {
    enoughData: true,
    reason: null,
    minCohort: floor,
    taxonomy: ENGAGEMENT_EVENT_TAXONOMY,
    mean: average(publishableChapterRows.map((row) => row.score)),
    histogram: Object.fromEntries(Object.entries(histogram).map(([band, count]) => [band, {
      // This counts only chapter cohorts that already cleared the member
      // privacy floor; it is not a person-level heatmap cell.
      value: count,
      suppressed: false,
    }])),
    chapters: publishableChapterRows,
    withoutScore,
  };
}
