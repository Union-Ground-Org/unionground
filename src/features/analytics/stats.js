import { ANALYTICS_COHORT_FLOOR, ANALYTICS_STATS_TABS, analyticsAnonymityFloor } from "./contract.js";
import {
  countBand,
  enoughForCohort,
  keepOrganizationRows,
  protectedCohort,
  roundRate,
} from "./privacy.js";
import { buildPareto } from "../charts/pareto.js";

const OPEN_STATUSES = new Set(["active", "open"]);
const RESOLVED_STATUSES = new Set(["resolved", "closed"]);

function isOpenCase(row) {
  return OPEN_STATUSES.has(row.status);
}

function isResolvedCase(row) {
  return RESOLVED_STATUSES.has(row.status);
}

function isEscalatedCase(row) {
  return Number(row.step) >= 2;
}

// A row without a count is one case. A row whose count was held back or cannot
// be read is no figure at all, never a zero.
function releasedCount(row) {
  if (row?.suppressed === true || row?.count === null) return null;
  if (row?.count === undefined) return 1;
  const value = Number(row.count);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function caseCount(row) {
  return releasedCount(row) ?? 0;
}

// The server
// leaves a case group under the floor out and never says so, so no rows means
// "none, or too few to show". It is a zero only when the read vouches that
// every group is here.
function caseTotal(rows, complete) {
  if (!rows.length) return complete ? 0 : null;
  const counts = rows.map(releasedCount);
  return counts.includes(null) ? null : counts.reduce((sum, count) => sum + count, 0);
}

// A total or average over chapters exists only when every chapter's figure does.
function totalOver(rows, field) {
  return rows.some((row) => row[field] === null) ? null : rows.reduce((sum, row) => sum + row[field], 0);
}

// A hidden figure comes after every shown one; hidden rows go by name only, so
// their order says nothing about their size.
function hiddenLast(field) {
  return (a, b) => {
    if ((a[field] === null) !== (b[field] === null)) return a[field] === null ? 1 : -1;
    return (b[field] ?? 0) - (a[field] ?? 0) || a.label.localeCompare(b.label);
  };
}

function increment(map, key, amount = 1) {
  map.set(key, (map.get(key) || 0) + amount);
}

function sortedEntries(map) {
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function protectedEntries(map, floor = ANALYTICS_COHORT_FLOOR) {
  return sortedEntries(map).filter((row) => enoughForCohort(row.count, floor));
}

export function computeAverageOpenCasesPerSteward(openCases, stewardCount) {
  if (!Number.isFinite(stewardCount) || stewardCount <= 0) return null;
  if (!Number.isFinite(openCases) || openCases < 0) return null;
  return roundRate(openCases / stewardCount);
}

// Each chapter's members as the database rounds them.
function membershipByChapter(chapters, floor) {
  return chapters.map((chapter) => ({
    id: chapter.id,
    label: chapter.label || chapter.id,
    count: enoughForCohort(chapter.memberCount, floor) ? chapter.memberCount : null,
  })).sort(hiddenLast("count"));
}

function buildWorkplaceHotspots(cases, { floor = ANALYTICS_COHORT_FLOOR } = {}) {
  const byWorkplace = new Map();
  for (const row of cases) {
    const name = row.workplaceKey || "unspecified";
    const current = byWorkplace.get(name) || { grievances: 0, escalated: 0 };
    const count = caseCount(row);
    current.grievances += count;
    if (isEscalatedCase(row)) current.escalated += count;
    byWorkplace.set(name, current);
  }

  const rows = [...byWorkplace.entries()]
    .map(([name, stats]) => ({
      name,
      grievances: stats.grievances,
      escalated: stats.escalated,
      rate: stats.grievances ? Math.round((stats.escalated / stats.grievances) * 100) : 0,
    }))
    .sort((a, b) => b.rate - a.rate || b.grievances - a.grievances || a.name.localeCompare(b.name));

  const publishableRows = rows.filter((row) => enoughForCohort(row.grievances, floor));
  if (publishableRows.length === 0) {
    return protectedCohort("anonymity_floor", floor);
  }
  // Leaving one issue out would let it be worked out from the
  // Open and Resolved totals, so the table is withheld whole.
  if (publishableRows.length < rows.length) {
    return protectedCohort("small_group_withheld", floor);
  }
  return { enoughData: true, reason: null, minCohort: floor, rows: publishableRows };
}

function compareChapterRows(chapters, cases, floor, { complete = false, openHidden = new Set(), openWhole = new Set() } = {}) {
  return chapters.map((chapter) => {
    const chapterCases = cases.filter((row) => row.chapterId === chapter.id);
    const chapterComplete = complete || chapter.caseGroupsComplete === true;
    // The server holds a chapter's open total back when any one group in it is
    // small; adding up the groups that did arrive would pass for that total.
    const openCases = openHidden.has(chapter.id) ? null : caseTotal(chapterCases.filter(isOpenCase), chapterComplete);
    const resolvedCases = caseTotal(chapterCases.filter(isResolvedCase), chapterComplete);
    return {
      id: chapter.id,
      label: chapter.label || chapter.id,
      memberCount: Number.isFinite(chapter.memberCount) ? chapter.memberCount : null,
      memberBand: countBand(chapter.memberCount, floor),
      stewardCount: Number.isFinite(chapter.stewardCount) ? chapter.stewardCount : null,
      openCases,
      // The server releases a chapter's open total only with every group in it.
      openCasesWhole: chapterComplete || openWhole.has(chapter.id),
      resolvedCases,
      averageOpenPerSteward: computeAverageOpenCasesPerSteward(openCases, chapter.stewardCount),
    };
  }).sort(hiddenLast("openCases"));
}

export function buildOrganizationStatsSuite(snapshot = {}, viewer = {}) {
  const organizationId = viewer.organizationId;
  const floor = analyticsAnonymityFloor(snapshot.privacyThreshold);
  const chapters = keepOrganizationRows(snapshot.chapters, organizationId);
  const cases = keepOrganizationRows(snapshot.cases, organizationId);
  const membership = snapshot.membership && snapshot.membership.organizationId === organizationId
    ? snapshot.membership
    : { active: null, newIn90: null, organizationId };

  const stewardSuppressed = chapters.some((chapter) => !Number.isFinite(chapter.stewardCount));
  const rawStewardCount = stewardSuppressed
    ? null
    : chapters.reduce((sum, chapter) => sum + chapter.stewardCount, 0);
  const memberCount = Number.isFinite(membership.active)
    ? membership.active
    : null;

  const byStatus = new Map();
  const byType = new Map();
  const byStep = new Map();
  const byTypeAndStatus = new Map();
  for (const row of cases) {
    const count = caseCount(row);
    increment(byTypeAndStatus, JSON.stringify([row.type || row.workplaceKey || "unspecified", row.status || "unknown"]), count);
    increment(byStatus, row.status || "unknown", count);
    increment(byType, row.type || row.workplaceKey || "unspecified", count);
    increment(byStep, String(row.step ?? "0"), count);
  }

  const snapshotComplete = snapshot.caseGroupsComplete === true;
  const everyGroupReceived = snapshotComplete
    || (chapters.length > 0 && chapters.every((chapter) => chapter.caseGroupsComplete === true));
  const series = keepOrganizationRows(snapshot.series, organizationId);
  const chaptersWhere = (suppressed) => new Set(series.filter((row) => row.openCasesSuppressed === suppressed).map((row) => row.chapterId));
  const chapterRows = compareChapterRows(chapters, cases, floor, {
    complete: snapshotComplete, openHidden: chaptersWhere(true), openWhole: chaptersWhere(false),
  });
  const publishableChapterRows = chapterRows.filter((row) => enoughForCohort(row.memberCount, floor));
  const chapterCaseTotalsSuppressed = publishableChapterRows.length !== chapterRows.length;
  // One chapter's hidden figure hides the organization's too: a total without it
  // would count it as zero, and so would the average and the rate.
  const organizationTotal = (field, isKind) => (chapterCaseTotalsSuppressed || totalOver(chapterRows, field) === null
    ? null
    : caseTotal(cases.filter(isKind), everyGroupReceived || chapterRows.length > 0));
  const openCases = organizationTotal("openCases", isOpenCase);
  const resolvedCases = organizationTotal("resolvedCases", isResolvedCase);
  const stewardCount = stewardSuppressed || chapterCaseTotalsSuppressed ? null : rawStewardCount;
  // Totals over only some of the chapters also need proof that no case group
  // was omitted.
  const publishedOpenCases = totalOver(publishableChapterRows, "openCases");
  const publishedResolvedCases = totalOver(publishableChapterRows, "resolvedCases");
  const publishedComplete = publishedOpenCases !== null && publishedResolvedCases !== null && (snapshotComplete
    || chapters.filter((chapter) => enoughForCohort(chapter.memberCount))
      .every((chapter) => chapter.caseGroupsComplete === true));
  const publishedChapterTotalsIncomplete = chapterCaseTotalsSuppressed
    && publishableChapterRows.length > 0 && !publishedComplete;
  const publishedChapterTotals = chapterCaseTotalsSuppressed && publishableChapterRows.length > 0 && publishedComplete
    ? {
      chapters: publishableChapterRows.length,
      of: chapterRows.length,
      openCases: publishedOpenCases,
      resolvedCases: publishedResolvedCases,
      resolutionRate: publishedOpenCases + publishedResolvedCases
        ? Math.round((publishedResolvedCases / (publishedOpenCases + publishedResolvedCases)) * 100)
        : null,
    }
    : null;
  const chapterCohort = publishableChapterRows.length > 0
    ? { enoughData: true, reason: null, minCohort: floor, rows: publishableChapterRows }
    : protectedCohort("anonymity_floor", floor);

  const workplaces = chapterCaseTotalsSuppressed ? protectedCohort("anonymity_floor", floor) : buildWorkplaceHotspots(cases, { floor });
  const membershipProtected = enoughForCohort(memberCount, floor)
    ? {
      enoughData: true,
      reason: null,
      minCohort: floor,
      active: memberCount,
      newIn90: Number.isFinite(membership.newIn90) ? membership.newIn90 : null,
      band: countBand(memberCount, floor),
    }
    : protectedCohort(snapshot.membership?.missing ? "membership_not_received" : "anonymity_floor", floor);

  const shownStatuses = protectedEntries(byStatus, floor).length;
  const statusWithheld = shownStatuses > 0 && shownStatuses < byStatus.size;
  return {
    tabs: ANALYTICS_STATS_TABS,
    overview: {
      // Organization membership is intentionally published as a band. An
      // exact total can be differenced against chapter bands to recover a
      // protected small chapter.
      activeMembers: null,
      memberBand: membershipProtected.band ?? null,
      openCases,
      openCasesWhole: chapterRows.length > 0 && chapterRows.every((row) => row.openCasesWhole),
      resolvedCases,
      casesSuppressed: chapterCaseTotalsSuppressed,
      publishedChapterTotalsIncomplete,
      resolutionRate: Number.isFinite(openCases) && Number.isFinite(resolvedCases) && openCases + resolvedCases
        ? Math.round((resolvedCases / (openCases + resolvedCases)) * 100)
        : null,
      stewardCount,
      stewardsSuppressed: stewardSuppressed || chapterCaseTotalsSuppressed,
      averageOpenPerSteward: computeAverageOpenCasesPerSteward(openCases, stewardCount),
      chapterCount: chapters.length,
      publishedChapterTotals,
      // Case rows arrive already floored per group; none means no group of
      // cases reached the floor (or there are no cases), not a known zero.
      caseGroups: cases.length,
      // Small groups may be missing from the case figures that are shown.
      caseGroupsLeftOut: cases.length > 0 && !everyGroupReceived,
      // The organization's own privacy minimum (never under 25), so the desk
      // states the number it actually applies.
      minCohort: floor,
    },
    chapters: chapterCohort,
    workplaces,
    // Grievances by issue as a Pareto chart. Each case type is floored
    // on its own; one under the floor is listed as Hidden, never as zero, and
    // stays out of the total the shares are taken from.
    grievancesByIssue: chapterCaseTotalsSuppressed || !cases.length
      ? null
      // Statistics also shows the Open and Resolved totals, so a chart
      // that hid one issue would let it be worked out; it is withheld instead.
      : buildPareto([...byType].map(([key, value]) => ({ key, label: key, value })), { floor, withholdSmallGroups: true }),
    cases: chapterCaseTotalsSuppressed
      ? { ...protectedCohort("anonymity_floor", floor), byStatus: [], byType: [], byStep: [] }
      : {
        enoughData: cases.length > 0,
        // No rows is "no cases" only when the read vouches for it.
        reason: cases.length ? null : everyGroupReceived ? "empty" : "no_case_groups",
        // Each published breakdown is independently floored. A safe chapter
        // total does not make a rare case type or step safe to reveal.
        // The Resolved total counts resolved and closed cases, and the
        // Open total the rest, so a status left out of a partly shown table
        // could be worked out by subtraction; the table is withheld whole.
        byStatus: statusWithheld ? [] : protectedEntries(byStatus, floor),
        byType: protectedEntries(byType, floor),
        byStep: protectedEntries(byStep, floor),
        // Every status bucket fell under the floor. Only an un-floored
        // snapshot (the demo/preview adapter) reaches this; hosted rows are
        // floored per group before they arrive. The desk explains the
        // withholding instead of reading as an empty breakdown.
        statusFloored: byStatus.size > 0 && protectedEntries(byStatus, floor).length === 0,
        statusWithheld,
      },
    stewards: {
      enoughData: Number.isFinite(stewardCount) && stewardCount > 0,
      reason: stewardSuppressed ? "anonymity_floor" : stewardCount ? null : "no_stewards",
      suppressed: stewardSuppressed || chapterCaseTotalsSuppressed,
      stewardCount,
      openCases,
      averageOpenPerSteward: computeAverageOpenCasesPerSteward(openCases, stewardCount),
    },
    membership: { ...membershipProtected, byChapter: membershipByChapter(chapters, floor) },
    // Each case type's grievances by where they stand, the flows a
    // Sankey chart draws. Every flow is floored on its own when it is drawn
    // (buildSankey); none is published when a chapter is under the floor.
    grievanceFlows: chapterCaseTotalsSuppressed || !cases.length
      ? null
      : [...byTypeAndStatus].map(([key, value]) => {
        const [from, to] = JSON.parse(key);
        return { from, to, value };
      }),
    comparison: chapterCohort.enoughData
      ? {
        enoughData: true,
        reason: null,
        minCohort: floor,
        rows: publishableChapterRows.map((row) => ({
          id: row.id,
          label: row.label,
          openCases: row.openCases,
          openCasesWhole: row.openCasesWhole,
          resolvedCases: row.resolvedCases,
          memberBand: row.memberBand,
          averageOpenPerSteward: row.averageOpenPerSteward,
        })),
      }
      : protectedCohort("anonymity_floor", floor),
  };
}
