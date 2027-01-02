// The chapter's casework for the steward desk (Casework) and the coordinator
// desk (Case queue) on the native apps
// (BUG-UG-NATIVE-SEVEN-FEATURE-KEYS-OPEN-ONLY-THE-GENERIC-SCREEN-20261113,
// #8630). It keeps the guarantees of the read the generic evidence screen used:
// only the selected chapter's member_cases, refused without a chapter
// (UX-UG-LIVE-MOBILE-CASEWORK-DESK-SAYS-RECORDS-SELECTED-CHAPTER-READS-MEMBER-20260921),
// rows named by type and step unless the server says a topic may show (#7015,
// #7043). The coordinator also reads the open step deadlines on those cases,
// the same rows My cases and the web Case queue rank on.
import { escalationOrder } from '../../../../src/lib/caseStepName.js';
import { caseRowIDs, loadCaseRowTitles } from '../lib/caseRowLine';
import { articleCitations, groupCasesByArticle } from '../../../../src/lib/caseArticles.js';
import { replyReadsAsNoAnswer } from '../lib/fetchNoAnswer';
import { pulseObject } from '../lib/pulseCatalog';
import { ReadDeadlineError } from '../lib/readDeadline';
import { isReadRefusal } from '../lib/readRefusal';
import { OPEN_STEP_DEADLINE_STATUSES } from '../lib/whatMattersShared';
import { getSupabaseClient, readStepDeadlinePages } from './supabase';

export const CHAPTER_CASE_LIMIT = 100;
// The coordinator's Case queue reads every active case, page by page, whatever
// its age (ledger 173), through the website's own queue read,
// list_coordinator_cases (#11178): the open chapter, every other chapter the
// coordinator covers (#16459) and the cases shared with them, in the website's
// deadline-first order. The
// server serves at most 200 rows a page; asking for more would make a full
// page look short and end the walk early.
export const CHAPTER_ACTIVE_CASE_PAGE = 200;
const CHAPTER_ACTIVE_CASE_MAX_PAGES = 50;
// Case ids per deadline request, so a long active list stays one short query
// string per request.
export const CHAPTER_DEADLINE_CASE_CHUNK = 100;
// list_case_row_titles names at most this many cases per call (loadCaseRowTitles).
const CASE_TITLE_CHUNK = 200;

export type ChapterCaseRow = {
  id: string;
  reference: string;
  title: string | null;
  caseType: string;
  step: string;
  status: string;
  updatedAt: string | null;
  // Set by the reads that select it; the Casework desk's older pages walk by it.
  createdAt?: string | null;
  // Set by list_coordinator_cases (setof member_cases) so coordinator writes
  // outside the case detail screen can record updated_case access history (#13762 area 5).
  ownerID?: string | null;
  // #14676: set from list_coordinator_cases rows (setof member_cases) for the
  // Case queue's caseload by steward: the assigned steward, the server-stamped
  // steward name and the case's own deadline with its zone.
  stewardID?: string | null;
  stewardName?: string | null;
  deadline?: string | null;
  deadlineTimeZone?: string | null;
  // #16459: set on a queue row of another chapter than the open one, so that its
  // card names the chapter. The name is null when it could not be read.
  chapterID?: string | null;
  chapterName?: string | null;
};

export type ChapterCaseCursor = { updatedAt: string | null; id: string };

// rows: the selected chapter's active cases. others: the active cases of other
// chapters in the coordinator's queue, those they cover there (#16459) and those
// shared with them. capped: the read stopped at its last page with that page
// full, so there may be more active cases than rows (ledger 472).
export type ChapterActiveCases = { rows: ChapterCaseRow[]; others: ChapterCaseRow[]; capped: boolean };
export type ArticleCursor = { deadline: string | null; id: string };

export type DeadlineEscalation = { reason: 'overdue' | 'critical_deadline'; dueHours: number };

export type ChapterCaseDeadline = {
  id: string;
  caseID: string;
  label: string;
  dueAt: string;
  status: string;
  timeZone: string | null;
};

function client() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('The secure mobile backend is not configured.');
  return supabase;
}

export async function loadCoordinatorFunnel(chapterID: string, userID: string | undefined): Promise<{ step: string; count: number }[]> {
  // The aggregate resolves the server selection, not the chapter on the phone.
  // Do not expose a result if another device changed that selection mid-read.
  if (!chapterID || !userID) throw new ChapterSelectionChangedError();
  const supabase = client();
  if (await serverSelectedChapter(supabase, userID) !== chapterID) throw new ChapterSelectionChangedError();
  const { data, error }: { data: unknown; error: unknown } = await supabase.rpc('get_coordinator_kpis');
  if (error) throw error;
  if (await serverSelectedChapter(supabase, userID) !== chapterID) throw new ChapterSelectionChangedError();
  const rows = pulseObject(data).byStep;
  if (!Array.isArray(rows)) throw new Error('Missing issue steps.');
  return escalationOrder(rows.map((row: unknown) => {
    const { step, count } = pulseObject(row);
    if (typeof step !== 'string' || !step.trim() || typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) {
      throw new Error('Invalid issue step.');
    }
    return { step, count };
  }));
}

// Use the same server-scoped, aggregate read as the web article view. It
// includes cases explicitly shared with the coordinator, without case records.
export async function loadCoordinatorCaseArticles(): Promise<{ key: string; number: number | null; text: string | null; count: number }[]> {
  const { data, error }: { data: unknown; error: unknown } = await client().rpc('get_coordinator_kpis');
  if (error) throw error;
  const rows = pulseObject(data).byArticle;
  if (!Array.isArray(rows) || rows.some((row: unknown) => {
    const { articles, count } = pulseObject(row);
    return typeof articles !== 'string' || typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0;
  })) {
    throw new Error('The issue article counts could not be confirmed.');
  }
  return groupCasesByArticle(rows);
}

/**
 * The name drawn beside each article in "By article cited" (record #12818). The
 * rule is the controller's reading, which the owner may change: the category
 * most of the article's published clauses share, a tie going to the category of
 * the lowest sort order. An article with no published clause has no name and
 * shows its number only. A clause's article reads like a case's citation
 * ("Article 9", or a bare "9").
 */
export function articleNamesFromClauses(clauses: unknown): Map<number, string> {
  const tallies = new Map<number, Map<string, { count: number; first: number }>>();
  const list: unknown[] = Array.isArray(clauses) ? clauses : [];
  for (const raw of list) {
    const { article, category, sortOrder, status } = pulseObject(raw);
    if (status !== 'published' || typeof article !== 'string' || typeof category !== 'string' || !category.trim()) continue;
    const order = typeof sortOrder === 'number' && Number.isFinite(sortOrder) ? sortOrder : Number.MAX_SAFE_INTEGER;
    const cited: { number: number | null }[] = articleCitations(/^\s*\d/u.test(article) ? `Article ${article}` : article);
    for (const { number } of cited) {
      if (number === null) continue;
      const tally = tallies.get(number) ?? new Map<string, { count: number; first: number }>();
      const name = category.trim();
      const seen = tally.get(name);
      tally.set(name, seen ? { count: seen.count + 1, first: Math.min(seen.first, order) } : { count: 1, first: order });
      tallies.set(number, tally);
    }
  }
  const names = new Map<number, string>();
  for (const [number, tally] of tallies) {
    const [best] = [...tally].sort(([, a], [, b]) => b.count - a.count || a.first - b.first);
    if (best) names.set(number, best[0]);
  }
  return names;
}

// The organization's published clauses through the read the website's clause
// pages use (list_contract_clauses: any member of the organization, MFA).
// A refused or failed read names no article; the counts still show.
export async function loadCoordinatorArticleNames(): Promise<Map<number, string>> {
  const { data, error }: { data: unknown; error: unknown } = await client().rpc('list_contract_clauses');
  if (error) throw error;
  return articleNamesFromClauses(data);
}

export type CoordinatorChapter = { id: string; name: string };

// #16459: the chapters whose cases the coordinator covers, for the caseload by
// Steward. A case of a chapter not named here is shared with them singly.
export async function loadCoordinatorChapters(): Promise<CoordinatorChapter[]> {
  const { data, error }: { data: unknown; error: unknown } = await client().rpc('list_my_coordinator_chapters');
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('The campaigns could not be confirmed.');
  return data.flatMap((value: unknown) => {
    const { id, name } = pulseObject(value);
    return typeof id === 'string' && id ? [{ id, name: typeof name === 'string' && name.trim() ? name : id }] : [];
  });
}

// The queue's rows of other chapters, each with its chapter's name. A name that
// does not load leaves the case on the list without it.
async function nameChapters(supabase: ReturnType<typeof client>, rows: ChapterCaseRow[], chapterIDs: readonly unknown[]): Promise<ChapterCaseRow[]> {
  const ids = [...new Set(chapterIDs.flatMap(id => typeof id === 'string' && id !== '' ? [id] : []))];
  const names = new Map<string, string>();
  await Promise.all(chunks(ids, CHAPTER_DEADLINE_CASE_CHUNK).map(async (chunk) => {
    try {
      const { data }: { data: unknown } = await supabase.from('chapters').select('id,name').in('id', chunk).limit(chunk.length);
      for (const value of Array.isArray(data) ? data as unknown[] : []) {
        const { id, name } = pulseObject(value);
        if (typeof id === 'string' && typeof name === 'string' && name.trim()) names.set(id, name.trim());
      }
    } catch { /* swallow-ok: the cases stay on the list, without their chapter's name */ }
  }));
  return rows.map((row, index) => {
    const id = chapterIDs[index];
    return typeof id === 'string' ? { ...row, chapterID: id, chapterName: names.get(id) ?? null } : row;
  });
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function afterCaseCursor({ updatedAt, id }: ChapterCaseCursor): string {
  const afterID = `id.gt.${JSON.stringify(id)}`;
  // Undated cases sort last and continue by ID within that part of the list.
  if (updatedAt === null) return `and(updated_at.is.null,${afterID})`;
  const at = JSON.stringify(updatedAt);
  return `updated_at.lt.${at},and(updated_at.eq.${at},${afterID}),updated_at.is.null`;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

async function caseRows(supabase: ReturnType<typeof client>, rows: Record<string, unknown>[], throwOnRefusal = false): Promise<ChapterCaseRow[]> {
  const topics = new Map<string, string>();
  for (const ids of chunks(caseRowIDs(rows), CASE_TITLE_CHUNK)) {
    const published = await loadCaseRowTitles((request) => supabase.rpc('list_case_row_titles', { p_case_ids: request }), ids, { topicsOnly: true, throwOnRefusal });
    for (const [id, title] of published) topics.set(id, title);
  }
  return rows.map((row) => ({
    id: String(row.id),
    reference: String(row.reference ?? ''),
    // The neutral line uses app-owned labels and is assembled in the current
    // language. An authorized topic keeps its original words.
    title: topics.get(String(row.id)) ?? null,
    caseType: typeof row.case_type === 'string' ? row.case_type.trim() : '',
    step: typeof row.step === 'string' ? row.step.trim() : '',
    status: String(row.status ?? ''),
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
    ...(typeof row.created_at === 'string' ? { createdAt: row.created_at } : {}),
    ...(typeof row.user_id === 'string' ? { ownerID: row.user_id } : {}),
    ...('steward_user_id' in row ? {
      stewardID: typeof row.steward_user_id === 'string' && row.steward_user_id ? row.steward_user_id : null,
      stewardName: typeof row.steward_name === 'string' && row.steward_name.trim() ? row.steward_name.trim() : null,
      deadline: typeof row.deadline === 'string' && row.deadline ? row.deadline : null,
      deadlineTimeZone: typeof row.time_zone === 'string' && row.time_zone ? row.time_zone : null,
    } : {}),
  }));
}

// Only a known interruption lets a continuation keep previously read cases.
// A server refusal wins over network-like wording, including on a wrapped error.
export function articlePageFailure(error: unknown) {
  if (error instanceof ChapterSelectionChangedError) return 'selection';
  if (isReadRefusal(error)) return 'access';
  if (error instanceof ReadDeadlineError) return 'temporary';
  const { status, code, message } = pulseObject(error);
  if (replyReadsAsNoAnswer(status, code, message)) return 'connection';
  if (code === '57014'
    || status === 408 || status === 429 || status === 502 || status === 503 || status === 504) return 'temporary';
  return 'failed';
}

// #12818: the chapter-pinned queue (#12147) returns member_cases including
// articles. Use the tally's parser, never a substring match or a filter on
// the newest cases. Only matching rows need titles; citations stay here.
export async function loadCoordinatorArticleCases(chapterID: string, key: string, after: ArticleCursor | null) {
  const supabase = client();
  let cursor = after;
  // Bound a sparse search. A full page always leaves a continuation, even
  // when none match; advance by the last scanned case, not the last match.
  for (let page = 0; page < 5; page += 1) {
    const { data, error, status }: { data: unknown; error: { hint?: string; code?: string; message?: string } | null; status?: number } =
      await supabase.rpc('list_coordinator_cases_in_chapter', {
        p_chapter_id: chapterID, p_focus: 'all', p_after_deadline: cursor?.deadline ?? null,
        p_after_id: cursor?.id ?? null, p_limit: CHAPTER_ACTIVE_CASE_PAGE,
      }).select('id,chapter_id,reference,case_type,step,status,updated_at,deadline,articles');
    if (error?.hint === 'chapter-selection-changed') throw new ChapterSelectionChangedError();
    if (error || status === 401 || status === 403) {
      throw Object.assign(new Error(error?.message), { status, code: error?.code, cause: error });
    }
    if (!Array.isArray(data)) throw new Error('The issue queue could not be confirmed.');
    const rows: Record<string, unknown>[] = data.map(pulseObject);
    if (rows.some((row) => !row.id || !row.chapter_id || row.status !== 'active'
      || (row.articles !== null && typeof row.articles !== 'string'))) {
      throw new Error('The issue queue could not be confirmed.');
    }
    const matches = rows.filter((row) => articleCitations(row.articles).some((citation: { key: string }) => citation.key === key));
    const last = rows.at(-1);
    cursor = last && rows.length === CHAPTER_ACTIVE_CASE_PAGE
      ? { id: String(last.id), deadline: typeof last.deadline === 'string' ? last.deadline : null } : null;
    if (matches.length || !cursor) {
      const named = await caseRows(supabase, matches, true);
      const elsewhere = matches.map((row) => row.chapter_id !== chapterID);
      const items = elsewhere.includes(true)
        ? await nameChapters(supabase, named, matches.map((row, index) => (elsewhere[index] ? row.chapter_id : null))) : named;
      return { cases: items.map((item, index) => ({ item, elsewhere: elsewhere[index] === true })), cursor };
    }
  }
  return { cases: [], cursor };
}

// list_coordinator_cases resolves the caller's chapter (member_profiles.chapter_id)
// again on every page. A selection changed on another device during the walk
// would mix pages of two readings and label the new chapter's cases as another
// chapter's (#11178). The walk reads the server's selection before and
// after, restarts when it moved, and refuses a selection that is not the
// chapter this phone shows.
const CHAPTER_SELECTION_ATTEMPTS = 3;

export class ChapterSelectionChangedError extends Error {
  constructor() {
    super('The selected campaign changed while the issue queue loaded.');
    this.name = 'ChapterSelectionChangedError';
  }
}

async function serverSelectedChapter(supabase: ReturnType<typeof client>, userID: string): Promise<string | null> {
  const { data, error }: { data: unknown; error: unknown } = await supabase.from('member_profiles').select('chapter_id').eq('id', userID).single();
  if (error) throw error;
  const chapter = (data as { chapter_id?: unknown } | null)?.chapter_id;
  if (chapter !== null && typeof chapter !== 'string') throw new Error('The selected campaign could not be confirmed.');
  return chapter;
}

export async function loadChapterActiveCases(chapterID: string | null | undefined, userID: string | null | undefined): Promise<ChapterActiveCases> {
  if (!chapterID) throw new Error('Select a campaign before loading issue work.');
  if (!userID) throw new Error('Sign in before loading issue work.');
  const supabase = client();
  for (let attempt = 0; attempt < CHAPTER_SELECTION_ATTEMPTS; attempt += 1) {
    const before = await serverSelectedChapter(supabase, userID);
    if (before !== chapterID) throw new ChapterSelectionChangedError();
    const walked = await walkCoordinatorQueue(supabase);
    const after = await serverSelectedChapter(supabase, userID);
    if (after !== before) continue;
    const named = await caseRows(supabase, walked.rows);
    const own: ChapterCaseRow[] = [];
    const others: ChapterCaseRow[] = [];
    const places: unknown[] = [];
    named.forEach((item, index) => {
      const place = walked.rows[index]?.chapter_id;
      if (place === chapterID) own.push(item);
      else { others.push(item); places.push(place); }
    });
    return { rows: own, others: others.length ? await nameChapters(supabase, others, places) : others, capped: walked.capped };
  }
  throw new ChapterSelectionChangedError();
}

async function walkCoordinatorQueue(supabase: ReturnType<typeof client>): Promise<{ rows: Record<string, unknown>[]; capped: boolean }> {
  const rows: Record<string, unknown>[] = [];
  const listed = new Set<string>();
  // Ledger 473: each page starts after the previous page's last row on the
  // server's (deadline asc nulls last, id asc) keyset, as the website's queue
  // walk does, not at an offset; a case already listed stays listed once.
  let afterDeadline: string | null = null;
  let afterID: string | null = null;
  let capped = false;
  for (let page = 0; page < CHAPTER_ACTIVE_CASE_MAX_PAGES; page += 1) {
    const result: { data: unknown; error: unknown } = await supabase.rpc('list_coordinator_cases', {
      p_focus: 'all',
      p_after_deadline: afterDeadline,
      p_after_id: afterID,
      p_limit: CHAPTER_ACTIVE_CASE_PAGE,
    });
    if (result.error) throw result.error;
    if (!Array.isArray(result.data)) throw new Error('The issue queue could not be confirmed.');
    const pageRows = result.data as Record<string, unknown>[];
    for (const row of pageRows) {
      const id = String(row.id);
      if (listed.has(id)) continue;
      listed.add(id);
      rows.push(row);
    }
    if (pageRows.length < CHAPTER_ACTIVE_CASE_PAGE) break;
    if (page === CHAPTER_ACTIVE_CASE_MAX_PAGES - 1) capped = true;
    const last = pageRows[pageRows.length - 1];
    if (!last?.id) break;
    afterDeadline = typeof last.deadline === 'string' && last.deadline ? last.deadline : null;
    afterID = String(last.id);
  }
  return { rows, capped };
}

// withCreatedAt: only the Casework desk's first page selects created_at, which
// places its shown cases in the older walk (loadEarlierChapterCases). The
// coordinator's reads keep Main's columns and row shape (#12352).
async function readChapterCases(chapterID: string | null | undefined, after?: ChapterCaseCursor, limit = CHAPTER_CASE_LIMIT, withCreatedAt = false): Promise<ChapterCaseRow[]> {
  if (!chapterID) throw new Error('Select a campaign before loading issue work.');
  const supabase = client();
  let query = supabase.from('member_cases')
    .select(withCreatedAt ? 'id,reference,case_type,step,status,updated_at,created_at' : 'id,reference,case_type,step,status,updated_at')
    .eq('chapter_id', chapterID);
  if (after) query = query.neq('status', 'active').or(afterCaseCursor(after));
  const result: { data: unknown; error: unknown } = await query
    .order('updated_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: true })
    .limit(limit);
  if (result.error) throw result.error;
  if (after && !Array.isArray(result.data)) throw new Error('The campaign’s issue history could not be confirmed.');
  const rows = Array.isArray(result.data) ? result.data as Record<string, unknown>[] : [];
  return caseRows(supabase, rows);
}

export function loadChapterCases(chapterID: string | null | undefined): Promise<ChapterCaseRow[]> {
  return readChapterCases(chapterID);
}

// #12335 line 2 (#12352): the Casework desk reads
// one row past its first page, shows the newest CHAPTER_CASE_LIMIT, and offers
// older cases only when that extra row says they exist.
export async function loadChapterCasesWithMore(chapterID: string | null | undefined): Promise<{ rows: ChapterCaseRow[]; more: boolean }> {
  const rows = await readChapterCases(chapterID, undefined, CHAPTER_CASE_LIMIT + 1, true);
  return { rows: rows.slice(0, CHAPTER_CASE_LIMIT), more: rows.length > CHAPTER_CASE_LIMIT };
}

// The queue already reads active cases separately. Continue the chapter's
// other cases without walking pages of duplicate active rows.
export function loadOlderChapterCases(chapterID: string | null, after: ChapterCaseCursor): Promise<ChapterCaseRow[]> {
  return readChapterCases(chapterID, after);
}

// #12335 line 2: the steward Casework desk lists the chapter's newest cases of
// every status in one list; its older pages continue every status, active too.
// A case's updated_at moves on every edit, so a walk keyed on it can pass over
// a case edited between two reads (#12352). This walk
// orders by created_at and id, which never change, and leaves out the cases the
// first page shows, as Spaces older threads do (src/lib/chapterThreadHistory.js):
// each read asks for a page, one look-ahead row and every shown case that can
// still come after the cursor, and drops those here.
export type EarlierCaseCursor = { createdAt: string; id: string };
export type EarlierCasePage = { rows: ChapterCaseRow[]; next: EarlierCaseCursor | null };

const quoteFilterValue = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function mayFollow(row: ChapterCaseRow, cursor: EarlierCaseCursor | null): boolean {
  if (!cursor || !row.createdAt) return true;
  const at = Date.parse(row.createdAt);
  const bound = Date.parse(cursor.createdAt);
  return !(Number.isFinite(at) && Number.isFinite(bound)) || at <= bound;
}

export async function loadEarlierChapterCases(chapterID: string | null, shown: readonly ChapterCaseRow[], cursor: EarlierCaseCursor | null): Promise<EarlierCasePage> {
  if (!chapterID) throw new Error('Select a campaign before loading issues.');
  const supabase = client();
  const shownIDs = new Set(shown.map((row) => row.id));
  const skipped = shown.filter((row) => mayFollow(row, cursor)).length;
  let query = supabase.from('member_cases')
    .select('id,reference,case_type,step,status,updated_at,created_at')
    .eq('chapter_id', chapterID);
  if (cursor) {
    const at = quoteFilterValue(cursor.createdAt);
    query = query.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${quoteFilterValue(cursor.id)})`);
  }
  const result: { data: unknown; error: unknown } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(CHAPTER_CASE_LIMIT + 1 + skipped);
  if (result.error) throw result.error;
  if (!Array.isArray(result.data)) throw new Error('The campaign’s issue history could not be confirmed.');
  const fresh = (result.data as Record<string, unknown>[]).filter((row) => !shownIDs.has(String(row.id)));
  const page = fresh.slice(0, CHAPTER_CASE_LIMIT);
  const last = page.at(-1);
  const next = fresh.length > CHAPTER_CASE_LIMIT && last && typeof last.created_at === 'string'
    ? { createdAt: last.created_at, id: String(last.id) }
    : null;
  return { rows: await caseRows(supabase, page), next };
}

// Which of those deadlines the organization's escalation rule flagged, by
// deadline id, for many cases in one read (#15639). The list is complete
// without them: a missing function, a refusal or a failed read answers none.
export async function loadDeadlineEscalations(caseIDs: readonly string[]): Promise<Map<string, DeadlineEscalation>> {
  const ids = [...new Set(caseIDs.filter(Boolean))];
  const flags = new Map<string, DeadlineEscalation>();
  if (!ids.length) return flags;
  const supabase = client();
  const answers = await Promise.all(chunks(ids, CHAPTER_DEADLINE_CASE_CHUNK).map(async (chunk): Promise<{ data: unknown; error: unknown }> =>
    supabase.rpc('casework_list_escalation_flags', { p_case_ids: chunk })));
  for (const { data, error } of answers) {
    if (error || !Array.isArray(data)) return new Map();
    const entries: unknown[] = data;
    for (const entry of entries) {
      const answer = pulseObject(entry);
      const { enabled, dueHours } = answer;
      if (enabled !== true || typeof dueHours !== 'number' || !Array.isArray(answer.flags)) continue;
      const marks: unknown[] = answer.flags;
      for (const mark of marks) {
        const { deadlineId, reason } = pulseObject(mark);
        if (typeof deadlineId === 'string' && (reason === 'overdue' || reason === 'critical_deadline')) flags.set(deadlineId, { reason, dueHours });
      }
    }
  }
  return flags;
}

// Soft, like My cases: a failed read leaves the queue without deadlines rather
// than failing it, and the screen says the deadlines did not load.
export async function loadChapterCaseDeadlines(caseIDs: readonly string[]): Promise<ChapterCaseDeadline[] | null> {
  const ids = [...new Set(caseIDs.filter(Boolean))];
  if (!ids.length) return [];
  const supabase = client();
  const pages = await Promise.all(chunks(ids, CHAPTER_DEADLINE_CASE_CHUNK).map((chunk) => readStepDeadlinePages((from, to) =>
    supabase.from('casework_deadlines')
      .select('case_id,id,label,due_at,status,time_zone')
      .in('case_id', chunk)
      .in('status', [...OPEN_STEP_DEADLINE_STATUSES])
      .order('due_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to))));
  if (pages.some((page) => page === null)) return null;
  const rows = pages.flatMap((page) => page ?? [])
    // One order across the chunks: due first, then id.
    .sort((a, b) => compareText(String(a.due_at), String(b.due_at)) || compareText(String(a.id), String(b.id)));
  return rows.flatMap((row) => (row.id && row.case_id && row.due_at
    ? [{
      id: String(row.id),
      caseID: String(row.case_id),
      label: String(row.label ?? ''),
      dueAt: String(row.due_at),
      status: String(row.status ?? ''),
      timeZone: typeof row.time_zone === 'string' ? row.time_zone : null,
    }]
    : []));
}
