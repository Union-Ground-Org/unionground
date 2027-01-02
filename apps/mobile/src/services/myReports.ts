// Record #13856, lines 1, 3 and 4: the reads behind the phone's My reports
// cards, each the website's own read (src/lib/memberApi.js) for the person's
// own record, and the saved layout the website keeps
// (get_my_report_preferences / save_my_report_preferences). Each read is
// soft: one that fails leaves its card unavailable instead of the page.
import { withReadDeadline } from '../lib/readDeadline';
import { normalizeLayout, type LessonProgress, type MyReportsInputs, type MyReportsLanguage, type OwnCase, type ReportLayout, type UnionStatistics, type VoteItem, type WeekAction, type WorkloadEntry } from '../lib/myReportsCards';
import { loadCampaignQuorum } from './campaignRegistry';
import { loadMobileRightsHistory } from './livedIn';
import { getSupabaseClient, loadMobileBallots, type MobileSessionWriter } from './supabase';

type Row = Record<string, unknown>;
const DAY_MS = 86_400_000;
// A closed ballot or pulse stays in the record for 14 days, as on the website.
const RECENT_CLOSED_MS = 14 * DAY_MS;
const WORKLOAD_FIELDS = ['priority', 'pending', 'unread_docs', 'todos', 'referrals', 'ce_activities', 'assistance_requests', 'aged_cases'] as const;
const LESSON_TOPICS: Record<MyReportsLanguage, Record<string, string>> = {
  en: { harassment: 'Harassment', pip: 'PIP / Accuracy Notice', safety: 'Safety' },
  es: { harassment: 'Acoso', pip: 'PIP / Aviso de exactitud', safety: 'Seguridad' },
};

function client() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('The secure mobile backend is not configured.');
  return supabase;
}

async function rowsOf(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await withReadDeadline(Promise.resolve(query));
  if (error) throw error;
  return Array.isArray(data) ? data.filter((item): item is Row => Boolean(item) && typeof item === 'object') : [];
}

async function soft<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch { return null; } // swallow-ok: a failed read shows its card as unavailable
}

const finite = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value: unknown) => (typeof value === 'string' ? value : '');


export async function loadWeekActions(userID: string, now: number): Promise<WeekAction[]> {
  const rows = await rowsOf(client().from('member_action_log').select('action_kind,occurred_at').eq('user_id', userID)
    .gte('occurred_at', new Date(now - 7 * DAY_MS).toISOString()).order('occurred_at'));
  return rows.map((row) => ({ actionKind: text(row.action_kind), occurredAt: text(row.occurred_at) }));
}

export async function loadOwnCases(userID: string): Promise<OwnCase[]> {
  const rows = await rowsOf(client().from('member_cases').select('status,case_type').eq('user_id', userID));
  return rows.map((row) => ({ status: text(row.status), caseType: text(row.case_type) }));
}

export async function loadVoteItems(userID: string, language: MyReportsLanguage, now: number): Promise<VoteItem[]> {
  const supabase = client();
  const [ballots, surveys, responses] = await Promise.all([
    loadMobileBallots(),
    rowsOf(supabase.from('member_surveys').select('id,title,title_es,closes_at,active,campaign_state,closed_at').order('order_index')),
    rowsOf(supabase.from('member_survey_responses').select('survey_id').eq('user_id', userID)),
  ]);
  const quorums = await Promise.all(ballots.map((ballot) => loadCampaignQuorum(ballot.id)));
  const answered = new Set(responses.map((row) => text(row.survey_id)));
  const ballotItems: VoteItem[] = ballots.map((ballot, index) => ({
    kind: 'ballot', title: language === 'es' && ballot.titleEs ? ballot.titleEs : ballot.title,
    cast: Boolean(ballot.receiptCode), closed: ballot.closed, quorum: quorums[index] ?? null,
  }));
  const pulseItems: VoteItem[] = surveys.flatMap((survey) => {
    const closesAt = Date.parse(text(survey.closes_at));
    const closed = survey.active === false || survey.campaign_state === 'closed' || (Number.isFinite(closesAt) && closesAt <= now);
    const endedAt = Date.parse(text(survey.closed_at) || text(survey.closes_at));
    const cast = answered.has(text(survey.id));
    if (closed && !cast && !(Number.isFinite(endedAt) && now - endedAt <= RECENT_CLOSED_MS)) return [];
    const title = language === 'es' && text(survey.title_es) ? text(survey.title_es) : text(survey.title);
    return [{ kind: 'pulse' as const, title, cast, closed, quorum: null }];
  });
  return [...ballotItems, ...pulseItems];
}

// The built-in guides count only where the organization is in the United
// States, as on the website; elsewhere the card is not drawn.
export async function loadLessonProgress(language: MyReportsLanguage, bundledRightsAvailable: boolean): Promise<LessonProgress[]> {
  if (!bundledRightsAvailable) return [];
  const { lessons } = await loadMobileRightsHistory();
  return lessons.map((lesson) => ({
    id: lesson.id, steps: lesson.steps.length, completed: lesson.completedSteps.length,
    label: LESSON_TOPICS[language][lesson.id] ?? lesson.label,
  }));
}

// A log counts only with a figure in every standard field, as on the website.
export async function loadWorkloadEntries(userID: string): Promise<WorkloadEntry[]> {
  const rows = await rowsOf(client().from('member_workload_logs').select(`id,created_at,${WORKLOAD_FIELDS.join(',')}`).eq('user_id', userID)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(100));
  return rows.map((row) => {
    const counts = WORKLOAD_FIELDS.map((field) => finite(row[field]));
    return { createdAt: text(row.created_at), total: counts.every((count) => count !== null) ? counts.reduce<number>((sum, count) => sum + (count ?? 0), 0) : null };
  });
}

export function normalizeUnionStatistics(value: unknown): UnionStatistics {
  const data = value && typeof value === 'object' ? value as Row : {};
  if (data.locked === true) return { state: 'locked' };
  if (data.available !== true) return { state: 'unavailable' };
  const months = (part: unknown) => {
    const source = part && typeof part === 'object' ? part as Row : {};
    const list = Array.isArray(source.months) ? source.months as Row[] : [];
    return { withheld: source.withheld === true, months: list.flatMap((item) => (typeof item?.month === 'string' && finite(item.count) !== null ? [{ month: item.month, count: finite(item.count)! }] : [])) };
  };
  const outcomesSource = data.outcomes && typeof data.outcomes === 'object' ? data.outcomes as Row : {};
  const chaptersSource = data.chapters && typeof data.chapters === 'object' ? data.chapters as Row : {};
  return {
    state: 'ready', privacyFloor: finite(data.privacyFloor) ?? 25,
    wins: months(data.wins), actions: months(data.actions),
    outcomes: {
      withheld: outcomesSource.withheld === true,
      rows: (Array.isArray(outcomesSource.rows) ? outcomesSource.rows as Row[] : []).flatMap((row) => (finite(row?.count) !== null ? [{ outcome: text(row.outcome), count: finite(row.count)! }] : [])),
    },
    chapters: {
      openCasesWithheld: chaptersSource.openCasesWithheld === true,
      rows: (Array.isArray(chaptersSource.rows) ? chaptersSource.rows as Row[] : []).map((row) => ({ name: text(row.name), members: finite(row.members), openCases: finite(row.openCases) })),
    },
  };
}

export async function loadUnionStatistics(): Promise<UnionStatistics> {
  const { data, error } = await withReadDeadline(Promise.resolve(client().rpc('get_member_union_statistics')));
  if (error) throw error;
  return normalizeUnionStatistics(data);
}

export async function loadMyReportsInputs(options: { userID: string; language: MyReportsLanguage; bundledRightsAvailable: boolean; now: number }): Promise<MyReportsInputs> {
  const { userID, language, now } = options;
  const [weekActions, votes, cases, lessons, workload, union] = await Promise.all([
    soft(() => loadWeekActions(userID, now)), soft(() => loadVoteItems(userID, language, now)),
    soft(() => loadOwnCases(userID)), soft(() => loadLessonProgress(language, options.bundledRightsAvailable)),
    soft(() => loadWorkloadEntries(userID)), soft(loadUnionStatistics),
  ]);
  return {
    weekActions, votes, cases, lessons, workload, union,
  };
}

// The saved layout, or null when nothing is saved; throws when it cannot be read.
export async function loadReportLayout(): Promise<ReportLayout | null> {
  const { data, error } = await withReadDeadline(Promise.resolve(client().rpc('get_my_report_preferences')));
  if (error) throw error;
  return data == null ? null : normalizeLayout(data);
}

export async function saveReportLayout(writer: Pick<MobileSessionWriter, 'client' | 'isCurrent'>, layout: ReportLayout): Promise<void> {
  if (!(await writer.isCurrent())) throw new Error('Your account changed before the layout was saved.');
  const { error } = await (await writer.client()).rpc('save_my_report_preferences', { p_config: layout });
  if (error) throw error;
}
