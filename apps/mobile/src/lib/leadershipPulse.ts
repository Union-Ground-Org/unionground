import { workloadPeriodNote } from './workloadPeriod';
import { PULSE_HEALTH_BANDS, PULSE_WORKLOAD_LABELS, pulseCount, pulseObject, pulseRows, pulseText, pulseTier, staffPulseHeading, type PulseCard, type PulseRow } from './pulseCatalog';

import { deviceDay } from './evidenceTimestamp';
import { mobileScreenFormatter } from './organizationRegionalFormats';
import { nativeUiText, readableRecordKey, type NativeLanguage, type NativeUiKey, type NativeUiText } from './nativeUiCopy';
import { compareCodeUnits, compareLabels } from './compareText';

export const LEADERSHIP_HATS = ['president', 'vp', 'advisor', 'coordinator', 'admin'] as const;
// #14987: the Regional rep reads the Chapter health portfolio as the
// Advisor does; the server lists only its region's chapters.
export function portfolioLeadershipHat(hat: string): boolean { return hat === 'advisor'; }
export type LeadershipHat = typeof LEADERSHIP_HATS[number];
export type LeadershipRead = { data: unknown; error: unknown };
// The organization's privacy floors, read from the server's staff scope
// (privacyFloor and chapterHealthFloor). A floor the server did not report
// is unknown, and an unknown floor withholds every figure that depends on it.
export type LeadershipFloors = { privacy: number | null; chapterHealth: number | null };
export type LeadershipInput = Partial<Record<'overview' | 'health' | 'workload' | 'cases' | 'events' | 'quorum' | 'notices' | 'receipts' | 'mfa' | 'logins' | 'forms', LeadershipRead>> & { floors?: LeadershipFloors; chapterName?: string };
type WorkloadWeek = { period: string; average: number; p90: number; category: string };
type WeekCopy = { title: NativeUiKey; detail?: NativeUiKey; guidance?: NativeUiKey; values?: Record<string, string | number> };
// needsAttention (record 12808, android-admin-091): the week's item is work
// waiting on this person, so the card carries a Needs attention pill (2.8).
type LeadershipWeek = { title: string; detail: string; guidance?: string; href: string | null; copy?: WeekCopy; measuredOn?: string; healthScore?: number; workload?: WorkloadWeek; needsAttention?: boolean };
type LeadershipRow = PulseRow & { measuredOn?: string };
type LeadershipCard = Omit<PulseCard, 'rows'> & { rows: LeadershipRow[]; chapterName?: string; workloadPeriod?: unknown };
export type LeadershipPulse = { cards: LeadershipCard[]; week: LeadershipWeek; updatedAt: Date };

// The one place for this sentence. Its second half holds only while Home shows
// a chapter's member count (#16155).
export const MEMBERSHIP_HIDDEN: Record<NativeLanguage, string> = {
  en: 'Hidden to protect a small group. Home shows how many workers the campaign has.',
  es: 'Oculto para proteger a un grupo pequeño. Inicio muestra cuántos trabajadores tiene la campaña.',
};

function weekWithCopy(href: string | null, copy: WeekCopy): LeadershipWeek {
  const t = nativeUiText('en');
  return { title: t(copy.title, copy.values), detail: copy.detail ? t(copy.detail, copy.values) : '', guidance: copy.guidance && t(copy.guidance), href, copy };
}

// Record #15828: when a complete load has no figure for This week, the card says
// why and never asks for a refresh, which would change nothing. The refresh text
// stays for a read behind the card that failed or could not be understood, and
// for a privacy floor that changed while the figures loaded.
function weekWithoutFigure(href: string, detail: NativeUiKey): LeadershipWeek {
  return weekWithCopy(href, { title: 'No figures to show yet', detail });
}

function healthScoreLine(score: number, language: NativeLanguage) {
  return `${pulseTier(score, language).label} · ${score}/100`;
}

function healthExclusions(language: NativeLanguage) {
  const levels = PULSE_HEALTH_BANDS.map(({ label }) => label[language]);
  return nativeUiText(language)('The chart excludes campaigns whose scores are hidden for privacy, missing or unreadable measurements, the names of people who recorded or edited them, and private coaching notes. Score levels are {levels} and {lastLevel}.', {
    levels: levels.slice(0, -1).join(', '), lastLevel: levels.at(-1) ?? '',
  });
}

function completedWorkloadQuarter(period: string, t: NativeUiText): string {
  const [, year, quarter] = /^(\d{4})-Q([1-4])$/.exec(period) ?? [];
  return year && quarter ? t('Last completed quarter · Q{quarter} {year}', { year, quarter }) : t('Last completed quarter');
}

function workloadWeekDetail(workload: WorkloadWeek, t: NativeUiText): string {
  const period = completedWorkloadQuarter(workload.period, t);
  const figures = t('Recorded campaign average {average}. 90th percentile {p90}. This names a workload category, never a person.', workload);
  const guidance = t('Review these figures with your campaign team and agree on how to share the work.');
  return `${period}. ${figures} ${guidance}`;
}

function workloadWeekTitle(workload: WorkloadWeek, language: NativeLanguage, t: NativeUiText): string {
  return t('Rebalance {category}', { category: staffPulseHeading(workload.category, language).toLowerCase() });
}

export function leadershipPulseForDisplay(data: LeadershipPulse | null, language: NativeLanguage): LeadershipPulse | null {
  if (!data) return data;
  const t = nativeUiText(language);
  const formatter = mobileScreenFormatter(language === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const day = (value: string | undefined) => {
    const parsed = deviceDay(value);
    return parsed ? formatter.format(parsed) : t('Date unavailable');
  };
  const { week } = data, { copy, workload, healthScore, measuredOn } = week;
  let title = copy ? t(copy.title, copy.values) : staffPulseHeading(week.title, language);
  let detail = copy?.detail ? t(copy.detail, copy.values) : week.detail;
  const guidance = copy?.guidance ? t(copy.guidance) : week.guidance;
  if (healthScore !== undefined) detail = healthScoreLine(healthScore, language);
  if (workload) {
    title = workloadWeekTitle(workload, language, t);
    detail = workloadWeekDetail(workload, t);
  }
  if (measuredOn) detail = t('{detail} · measured {date}. The score reflects that day.', { detail, date: day(measuredOn) });
  return {
    ...data,
    week: { ...week, title, detail, guidance },
    cards: data.cards.map((card) => {
      const period = card.chapterName
        ? t('Up to 200 of the most recently updated issues you can see in {chapter}', { chapter: card.chapterName })
        : staffPulseHeading(card.period, language);
      const display = {
        ...card, title: staffPulseHeading(card.title, language), period,
        message: card.message === MEMBERSHIP_HIDDEN.en ? MEMBERSHIP_HIDDEN[language] : card.message ? staffPulseHeading(card.message, language) : card.message,
        privacy: card.privacy ? staffPulseHeading(card.privacy, language) : card.privacy,
      };
      if (card.id === 'workload') {
        const note = workloadPeriodNote(card.workloadPeriod, language);
        return note ? { ...display, period: note, message: undefined } : { ...display, period: completedWorkloadQuarter(period, t) };
      }
      if (card.id === 'flow' || card.id === 'unassigned') {
        return {
          ...display,
          countedFrom: staffPulseHeading(card.countedFrom, language),
          notCounted: staffPulseHeading(card.notCounted, language),
          rows: card.rows.map((row) => ({
            ...row,
            label: card.id === 'flow' ? readableRecordKey(row.label) : staffPulseHeading(row.label, language),
          })),
        };
      }
      if (card.id === 'forms') {
        return { ...display, rows: card.rows.map((row) => ({ ...row, label: readableRecordKey(row.label) })) };
      }
      if (card.id !== 'health') return display;
      // android-advisor-048: one measurement day for every chapter is said once,
      // under the title, instead of on every row.
      const days = new Set(card.rows.map((row) => row.measuredOn));
      const oneDay = card.rows.length > 1 && days.size === 1 ? card.rows[0]!.measuredOn : undefined;
      return {
        ...display,
        healthScores: true,
        ...(oneDay ? {
          subtitle: t('{period} · measured {date}', { period, date: day(oneDay) }),
          // Ledger 1496: when the page shows the period once, only the date stays.
          subtitleWithoutPeriod: t('Measured {date}', { date: day(oneDay) }),
        } : {}),
        countedFrom: staffPulseHeading(card.countedFrom, language),
        notCounted: healthExclusions(language),
        rows: card.rows.map((row) => ({ ...row, label: oneDay ? `${row.label} · ${pulseTier(row.value, language).label}` : `${row.label} · ${pulseTier(row.value, language).label} · ${day(row.measuredOn)}` })),
      };
    }),
  };
}
export function leadershipHat(roles: readonly string[]): LeadershipHat | null {
  return roles.length === 1 && LEADERSHIP_HATS.includes(roles[0] as LeadershipHat) ? roles[0] as LeadershipHat : null;
}
function data(read: LeadershipRead | undefined): unknown { return read && !read.error ? read.data : null; }
function list(read: LeadershipRead | undefined): Record<string, unknown>[] | null { const value = data(read); return Array.isArray(value) ? pulseRows(value) : null; }
const protectedMessage = 'Withheld: a reporting group is too small to share safely, or its size is not known.';
// The server never applies a floor below 25 (20261104073000), so neither does the phone.
const FLOOR_MINIMUM = 25;
export function organizationFloor(value: unknown): number | null { const count = pulseCount(value); return count === null ? null : Math.max(FLOOR_MINIMUM, count); }
const meets = (count: number | null | undefined, floor: number | null) => floor !== null && count !== null && count !== undefined && count >= floor;
const cellSafe = (count: number | null, floor: number | null) => floor !== null && count !== null && (count === 0 || count >= floor);
function card(id: string, title: string, category: PulseCard['category'], period: string, source: string, rows: LeadershipRow[] | null, safe: boolean, notCounted: string): LeadershipCard {
  return { id, title, category, period, countedFrom: source, notCounted,
    privacy: 'Campaign or organization totals only. Groups that do not meet the privacy rule stay hidden. No list of individual people and no product analytics.',
    rows: rows && safe ? rows : [], unavailable: rows === null,
    message: rows === null ? 'These figures didn’t load. Refresh to try again.' : !safe ? protectedMessage : !rows.length ? 'No recorded figures in this view.' : undefined };
}
function measuredRows(value: unknown, fields: readonly (readonly [string, string])[]): PulseRow[] | null {
  const row = pulseObject(value), result: PulseRow[] = [];
  for (const [key, label] of fields) { const count = pulseCount(row[key]); if (count === null) return null; result.push({ label, value: count }); }
  return result;
}
function uniquePeople(rows: readonly Record<string, unknown>[]): number | null {
  const people = rows.map((row) => pulseText(row.user_id));
  return people.some((id) => !id) ? null : new Set(people).size;
}
function groupedRecords(rows: Record<string, unknown>[] | null, field: string, floor: number | null): { rows: PulseRow[] | null; safe: boolean } {
  if (!rows) return { rows: null, safe: false };
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) { const key = pulseText(row[field]); if (!key) return { rows: null, safe: false }; groups.set(key, [...(groups.get(key) ?? []), row]); }
  const safe = floor !== null && [...groups.values()].every((group) => meets(uniquePeople(group), floor));
  return { rows: [...groups].map(([label, group]) => ({ label, value: group.length })), safe };
}

// The admin form summary is counted on the server, which also applies the
// floor: a withheld result carries no counts at all. Anything else malformed
// is unavailable, never zero. The server also says which floor it applied;
// the counts show only when that is the floor both scope reads reported, so
// a floor changed and changed back between those reads (30, 25, 30) cannot
// show counts checked against 25.
function formStates(read: LeadershipRead | undefined, floor: number | null): { rows: PulseRow[] | null; safe: boolean } {
  const value = data(read);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { rows: null, safe: false };
  const summary = pulseObject(value);
  if (summary.withheld === true) return { rows: [], safe: false };
  if (summary.withheld !== false || !Array.isArray(summary.states)) return { rows: null, safe: false };
  const rows: PulseRow[] = [];
  for (const state of pulseRows(summary.states)) {
    const label = pulseText(state.status), count = pulseCount(state.count);
    if (!label || count === null) return { rows: null, safe: false };
    rows.push({ label, value: count });
  }
  const applied = pulseCount(summary.privacyFloor);
  return { rows, safe: floor !== null && applied === floor && rows.every((row) => meets(row.value, floor)) };
}

export function leadershipPulse(hat: LeadershipHat, input: LeadershipInput, now = new Date()): LeadershipPulse {
  const cards: LeadershipCard[] = [];
  const desk = `/feature/${hat === 'president' ? 'vp' : hat}`;
  let week = weekWithCopy(desk, {
    title: 'Figures need a current check', detail: 'Refresh to check your current role and the latest totals. Small groups stay private.',
  });
  const overview = pulseObject(data(input.overview));
  const population = pulseCount(overview.memberCount);
  const floor = organizationFloor(input.floors?.privacy), healthFloor = organizationFloor(input.floors?.chapterHealth);
  const cohortSafe = meets(population, floor);
  if (hat === 'vp' || hat === 'president') {
    const membership = measuredRows(data(input.overview), [['memberCount', 'Campaign workers'], ['newThisYear', 'Joined this year']]);
    // Both counts come from one register scan, so the members who joined
    // earlier are exactly their difference and must meet the floor too.
    const earlier = membership ? membership[0]!.value - membership[1]!.value : null;
    cards.push(card('membership', 'Campaign membership', 'chapter', 'Current selected campaign', 'the leadership overview’s campaign worker register.', membership, cohortSafe && earlier !== null && earlier >= 0 && cellSafe(earlier, floor) && Boolean(membership?.every((row) => cellSafe(row.value, floor))), 'Other campaigns, individual names, issue details and unpublished campaign content are excluded.'));
    // The chapter is large enough and only one part of the chart is not: the
    // chart stays whole and hidden, and says where the count itself stands.
    const shown = cards[0]!;
    if (membership && cohortSafe && !shown.rows.length) shown.message = MEMBERSHIP_HIDDEN.en;
    const events = list(input.events), quorums = list(input.quorum);
    const meetingRows: PulseRow[] = []; let meetingsSafe = cohortSafe, meetingsReadable = true;
    let firstMeetingTitle = '';
    for (const event of events ?? []) {
      const quorum = quorums?.find((row) => row.eventId === event.id);
      const checked = pulseCount(quorum?.checkedIn), target = pulseCount(quorum?.quorum);
      if (!quorum) continue;
      const title = pulseText(event.title);
      if (checked === null || target === null || !title) { meetingsSafe = false; meetingsReadable = false; continue; }
      meetingsSafe = meetingsSafe && cellSafe(checked, floor);
      firstMeetingTitle ||= title;
      meetingRows.push({ label: `${title} · checked in`, value: checked, subject: title, measure: 'checked in' }, { label: `${title} · quorum target`, value: target, subject: title, measure: 'quorum target' });
    }
    const meetings = card('meetings', 'Can the campaign act?', 'meetings', 'Latest four campaign meetings that have started', 'recorded check-ins and the configured meeting quorum.', events && quorums ? meetingRows : null, meetingsSafe, 'Future or cancelled meetings, meetings with no configured quorum, RSVP intentions and unrecorded attendance are excluded. A quorum target is a configured rule, not an attendance count.');
    cards.push({ ...meetings, goals: true });
    const turnout = measuredRows(overview.turnout, [['totalVotes', 'Votes cast'], ['quorumTarget', 'Vote quorum target']])?.map((row) => ({ ...row, subject: '', measure: row.label })) ?? null;
    cards.push({ ...card('turnout', 'Latest vote turnout', 'chapter', 'Latest completed published vote', 'the leadership overview’s recorded vote totals.', turnout, cohortSafe && cellSafe(turnout?.[0]?.value ?? null, floor), 'Individual choices, drafts and other organizations are excluded. A quorum target is not the number eligible to vote.'), goals: true });
    const notices = list(input.notices), receipts = list(input.receipts); let noticeSafe = cohortSafe;
    const noticeRows: PulseRow[] = [];
    for (const notice of notices ?? []) {
      const receipt = receipts?.find((row) => row.id === notice.id);
      const read = pulseCount(receipt?.readCount), audience = pulseCount(receipt?.audienceCount);
      if (read === null || audience === null || read > audience || !pulseText(notice.title)) { noticeSafe = false; continue; }
      noticeSafe = noticeSafe && meets(audience, floor) && cellSafe(read, floor) && cellSafe(audience - read, floor);
      noticeRows.push({ label: `${pulseText(notice.title)} · read`, value: read, subject: pulseText(notice.title), measure: 'read' }, { label: `${pulseText(notice.title)} · audience`, value: audience, subject: pulseText(notice.title), measure: 'audience' });
    }
    cards.push({ ...card('reach', 'Your published notice reach', 'chapter', 'Latest three of your unretracted campaign notices', 'the publisher’s current audience and notice receipt counts.', notices && receipts ? noticeRows : null, noticeSafe, 'Other publishers, retracted notices, reader names, individual read times and people outside the notice’s current audience are excluded. Read and unread groups both meet the floor.'), goals: true });
    if (meetings.rows.length) week = weekWithCopy('/feature/events-desk', {
      title: 'Can the campaign act?',
      detail: '{meeting} · checked in: {checked}. {meeting} · quorum target: {quorum}. These are the latest recorded meeting figures, not a forecast.',
      values: { meeting: firstMeetingTitle, checked: meetings.rows[0]!.value, quorum: meetings.rows[1]!.value },
    });
    else if (events && quorums && meetingsReadable && population !== null && floor !== null) week = weekWithoutFigure(desk, meetingRows.length
      ? 'The latest meeting figures stay hidden because a group is too small to share safely.'
      : 'No recent campaign meeting has a required quorum, so there are no check-ins to compare.');
  } else if (portfolioLeadershipHat(hat)) {
    const portfolio = list(input.health);
    const visible = (portfolio ?? []).filter((row) => row.cohortProtected === false && meets(pulseCount(row.memberCount), healthFloor) && pulseCount(row.score) !== null && Number(row.score) <= 100 && pulseText(row.chapterName) && /^\d{4}-\d{2}-\d{2}$/.test(pulseText(row.measuredOn)));
    visible.sort((a, b) => Number(a.score) - Number(b.score) || compareLabels(pulseText(a.chapterName), pulseText(b.chapterName)));
    const worsening = visible.filter((row) => {
      const trend = pulseRows(row.trend).filter((point) => /^\d{4}-\d{2}-\d{2}$/.test(pulseText(point.measuredOn)) && pulseText(point.measuredOn) <= pulseText(row.measuredOn) && pulseCount(point.score) !== null && Number(point.score) <= 100).sort((a, b) => compareCodeUnits(pulseText(a.measuredOn), pulseText(b.measuredOn)));
      return trend.length >= 2 && pulseText(trend.at(-1)?.measuredOn) > pulseText(trend.at(-2)?.measuredOn) && Number(trend.at(-1)?.score) < Number(trend.at(-2)?.score);
    });
    const target = worsening[0] ?? visible[0];
    if (target) {
      const score = Number(target.score);
      week = {
        ...weekWithCopy('/feature/chapter-health', {
          title: worsening.length ? 'Worsening recorded trend: {chapter}' : 'Lowest recorded health: {chapter}',
          values: { chapter: pulseText(target.chapterName) },
        }),
        detail: healthScoreLine(score, 'en'), healthScore: score, measuredOn: pulseText(target.measuredOn),
      };
    } else if (portfolio && healthFloor !== null) week = weekWithoutFigure(desk, portfolio.length
      ? 'Some campaigns have no measurement yet or their scores are hidden for privacy.'
      : 'No campaigns to show.');
    cards.push(card('health', 'Campaign health portfolio', 'chapter', 'Latest measurement for each campaign shown', 'Recorded campaign health measurements.', portfolio ? visible.map((row) => ({ label: pulseText(row.chapterName), value: Number(row.score), measuredOn: pulseText(row.measuredOn) })) : null, portfolio !== null && healthFloor !== null, healthExclusions('en')));
    if (portfolio && healthFloor !== null && visible.length < portfolio.length) cards[0]!.message = "Some campaigns have no measurement yet or their scores are hidden for privacy.";
  } else if (hat === 'coordinator') {
    const workload = pulseObject(data(input.workload));
    const period = pulseText(workload.period);
    const categories = pulseRows(workload.categories);
    const safeWorkload = floor !== null && workload.comparable !== false && workload.enoughData === true && ['25-49', '50-99', '100+'].includes(pulseText(workload.submittersBand));
    const labels = PULSE_WORKLOAD_LABELS;
    const valid = categories.every((row) => Object.hasOwn(labels, pulseText(row.key)) && pulseCount(row.avg) !== null && pulseCount(row.p90) !== null);
    const rows = categories.map((row) => ({ label: labels[pulseText(row.key)]!, value: Number(row.avg) }));
    cards.push(card('workload', 'Collective workload', 'chapter', period || 'Previous completed quarter', 'the campaign’s latest workload submission per person in the completed quarter.', data(input.workload) && valid ? rows : null, safeWorkload, 'Current-quarter entries, non-submitters and individual workloads are excluded. At least twenty-five distinct people must have submitted; bars are averages over that population.'));
    if (floor !== null && !workload.locked) {
      cards.at(-1)!.workloadPeriod = {
        adjusted: workload.minSubmitters === floor ? workload.adjusted : null, reason: workload.reason,
      };
    }
    if (workload.locked === true) cards.at(-1)!.message = 'Complete the quarterly survey to see collective workload figures.';
    const widest = [...categories].sort((a, b) => Number(b.p90) - Number(b.avg) - (Number(a.p90) - Number(a.avg)))[0];
    if (safeWorkload && valid && widest) {
      const figures = { period, average: Number(widest.avg), p90: Number(widest.p90), category: labels[pulseText(widest.key)]! };
      const t = nativeUiText('en');
      week = { title: workloadWeekTitle(figures, 'en', t), detail: workloadWeekDetail(figures, t), href: null, workload: figures };
    } else if (floor !== null && workload.locked === true) week = weekWithoutFigure(desk, 'Complete the quarterly survey to see collective workload figures.');
    // The server also answers "not enough data" for an adjusted period and for a
    // history it cannot use yet; neither says that few people answered.
    else if (floor !== null && workload.enoughData === false && workload.reason === 'anonymity_floor') week = weekWithoutFigure(desk, 'Too few people have shared their workload for the last completed quarter, so the figures stay hidden.');
    else if (floor !== null && (workload.enoughData === false || (workload.enoughData === true && valid && (workload.comparable === false || !categories.length)))) week = weekWithoutFigure(desk, 'There is no collective workload figure to compare for the last completed quarter.');
    const identities = list(input.cases);
    const source = identities?.map((row) => ({ status: row.status,
      user_id: Object.hasOwn(row, 'steward_user_id') ? row.user_id : undefined,
      cell: pulseText(row.status) && pulseText(row.chapter_id) && (row.steward_user_id === null || pulseText(row.steward_user_id))
        ? `${pulseText(row.status)} · ${row.steward_user_id === null ? 'unassigned' : 'assigned'} · ${pulseText(row.chapter_id)}` : '' })) ?? null;
    const cases = groupedRecords(source, 'status', floor);
    const cube = groupedRecords(source, 'cell', floor);
    const casePeriod = 'Up to 200 of the most recently updated issues you can see in the selected campaign';
    cards.push({
      ...card('flow', 'Issue flow', 'cases', casePeriod, 'Current statuses of issues in the selected campaign.', cases.rows, cases.safe && cube.safe,
        'Issues outside the selected campaign, issues your role cannot see and issues beyond the newest 200 are excluded. Both charts are withheld when any reporting group is too small or its size is unknown.'),
      chapterName: input.chapterName,
    });
    const open = identities?.filter((row) => row.status === 'active' && row.steward_user_id === null) ?? null;
    const people = open ? uniquePeople(open) : null;
    const reportingPeople = identities ? uniquePeople(identities) : null;
    cards.push({
      ...card('unassigned', 'Issues without a committee member', 'cases', casePeriod, 'Active issues without an assigned committee member in the selected campaign.',
        open ? [{ label: 'Issues without a committee member', value: open.length }] : null,
        Boolean(cube.safe && open && (open.length ? meets(people, floor) : meets(reportingPeople, floor))),
        'The figure is limited to the same newest 200 visible campaign issues. Resolved issues and issues with an assigned committee member are excluded.'),
      chapterName: input.chapterName,
    });
  } else {
    const mfa = measuredRows(data(input.mfa), [['staffTotal', 'Staff accounts'], ['staffEnrolled', 'Two-step enrolled']]);
    const staff = mfa?.[0]?.value, enrolled = mfa?.[1]?.value;
    // Record #12818, ios-admin-113: the staff who still need
    // two-step are a count that waits on the administrator, drawn as an amber figure with words, not a green bar.
    const needed = staff !== undefined && enrolled !== undefined ? staff - enrolled : 0;
    const access = mfa && staff !== undefined && enrolled !== undefined && enrolled <= staff ? mfa : null;
    const accessCard = card('access', 'Staff access', 'chapter', 'Staff with access in this organization now', 'the Admin’s current two-step policy read.', access, Boolean(access && meets(staff, floor) && [...access.map((row) => row.value), needed].every((value) => cellSafe(value, floor))), 'Names, credentials, expired memberships and each person’s enrollment state are excluded. The enrolled and not-yet-enrolled groups must both meet the privacy rule.');
    // #13699 r1: with every staff account on two-step, nothing waits on the administrator, so no amber count or pill shows.
    cards.push(accessCard.rows.length ? { ...accessCard, separateMeasures: true, ...(needed > 0 ? { waiting: { value: needed, words: 'staff still need two-step' } } : {}) } : accessCard);
    const inbox = pulseObject(data(input.logins)), open = pulseCount(inbox.openCount);
    // The inbox spans the organization, so its own subjects set the floor, not the selected chapter's register.
    const loginSafe = floor !== null && (open === 0 || meets(pulseCount(inbox.verifiedSubjects), floor));
    const attention = card('attention', 'Access reports needing attention', 'chapter', 'All open reports, with the privacy check run on the latest inbox page', 'the full count of open reports in the admin attention inbox.', open === null ? null : [{ label: 'Open sign-in reports', value: open }], loginSafe, 'Worker names and references, source details and device details are never shown. A nonzero count needs enough distinct current profiles on the page to meet the privacy rule; shared names only lower that count.');
    cards.push(attention);
    const events = list(input.events);
    cards.push(card('events', 'Campaign meetings', 'meetings', 'Current campaign meetings you can see', 'the meeting manager’s recorded, non-cancelled campaign meetings.', events ? [{ label: 'Recorded meetings', value: events.length }] : null, cohortSafe, 'Other campaigns, cancelled meetings, check-in codes, attendee names and RSVP intentions are excluded. This counts meetings, not participants.'));
    const forms = formStates(input.forms, floor);
    cards.push(card('forms', 'Forms by recorded state', 'chapter', 'Latest 100 forms of the selected campaign’s current workers', 'the Admin’s campaign form summary, counted by state on the server.', forms.rows, forms.safe, 'Form answers, names, other campaigns, older forms and states that do not meet the privacy rule are excluded. One small state hides the whole chart.'));
    if (attention.rows.length && open !== null && open > 0) week = { ...weekWithCopy(null, {
      title: 'Review access reports',
      detail: '{count} open sign-in reports need an Admin. The count is uncapped and no individual is named here.',
      guidance: 'On the website, open Admin, then Failed sign-in inbox.',
      values: { count: open },
    }), needsAttention: true };
    else if (access && meets(staff, floor) && meets(staff! - enrolled!, floor) && access.every((row) => cellSafe(row.value, floor)) && cellSafe(needed, floor)) week = { ...weekWithCopy(null, {
      title: 'Check two-step enrollment',
      detail: '{count} staff accounts need enrollment.',
      guidance: 'On the website, open Admin, then Two-step sign-in status.',
      values: { count: staff! - enrolled! },
    }), needsAttention: staff! - enrolled! > 0 };
    else week = weekWithCopy(null, {
      title: 'Review the Admin desk',
      detail: 'Private, hidden or unavailable lists may still need attention. Pulse does not treat them as zero.',
      guidance: 'On the website, open Workspace admin and look for Needs your attention.',
    });
  }
  return { cards, week, updatedAt: now };
}
