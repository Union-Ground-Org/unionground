import { beforeEach, describe, expect, it, vi } from 'vitest';

// BUG-UG-NATIVE-SEVEN-FEATURE-KEYS-OPEN-ONLY-THE-GENERIC-SCREEN-20261113
// (#8630): Casework and the Case queue read the chapter's cases through this
// service. These are the guarantees the generic evidence read carried for the
// two desks (moved from services/supabase.test.ts), plus the queue's deadlines.
const backend = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('./supabase', async (original) => ({ ...await original<object>(), getSupabaseClient: () => backend }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {} } } }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => backend, processLock: vi.fn() }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://example.supabase.co', supabasePublishableKey: 'publishable-test-key' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));

import { CHAPTER_ACTIVE_CASE_PAGE, CHAPTER_CASE_LIMIT, CHAPTER_DEADLINE_CASE_CHUNK, ChapterSelectionChangedError, articleNamesFromClauses, loadChapterActiveCases, loadCoordinatorFunnel, loadCoordinatorArticleNames, loadChapterCaseDeadlines, loadDeadlineEscalations, loadChapterCases, loadChapterCasesWithMore } from './chapterCaseQueue';

type Call = [string, ...unknown[]];

function recordingQuery(calls: Call[], answer: { data: unknown; error: unknown }) {
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'order']) {
    query[method] = (...args: unknown[]) => { calls.push([method, ...args]); return query; };
  }
  query.limit = async (...args: unknown[]) => { calls.push(['limit', ...args]); return answer; };
  query.range = async (...args: unknown[]) => { calls.push(['range', ...args]); return answer; };
  return query;
}

beforeEach(() => {
  backend.from.mockReset();
  backend.rpc.mockReset();
  backend.rpc.mockResolvedValue({ data: [], error: null });
});

describe('campaign issue work read', () => {
  // #12335 line 2: only the Casework desk's first read selects created_at and
  // reads one row ahead; it still returns the newest CHAPTER_CASE_LIMIT.
  it('reads one row ahead with creation times for the Committee desk', async () => {
    const calls: Call[] = [];
    const data = Array.from({ length: CHAPTER_CASE_LIMIT + 1 }, (_, index) => ({
      id: `case-${index}`, reference: `C-${index}`, case_type: 'Pay', step: 'Step 1', status: 'closed',
      updated_at: '2026-09-20T00:00:00Z', created_at: '2026-09-01T00:00:00Z',
    }));
    backend.from.mockImplementation((table: string) => {
      calls.push(['from', table]);
      return recordingQuery(calls, { data, error: null });
    });
    const page = await loadChapterCasesWithMore('chapter-509');
    expect(calls).toContainEqual(['select', 'id,reference,case_type,step,status,updated_at,created_at']);
    expect(calls).toContainEqual(['limit', CHAPTER_CASE_LIMIT + 1]);
    expect(page.rows).toHaveLength(CHAPTER_CASE_LIMIT);
    expect(page.more).toBe(true);
    expect(page.rows[0]?.createdAt).toBe('2026-09-01T00:00:00Z');
  });

  it('reads only member_cases in the selected campaign, bounded, naming rows by type and step', async () => {
    const calls: Call[] = [];
    backend.from.mockImplementation((table: string) => {
      calls.push(['from', table]);
      return recordingQuery(calls, { data: [{ id: 'case-1', reference: 'C-1', case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: '2026-09-20T00:00:00Z' }], error: null });
    });
    const rows = await loadChapterCases('chapter-509');
    expect(calls).toContainEqual(['from', 'member_cases']);
    expect(calls).toContainEqual(['eq', 'chapter_id', 'chapter-509']);
    // #7015: the row names the case by type and step; the topic is never read.
    // The coordinator's read keeps Main's columns; only the Casework desk's
    // look-ahead read selects created_at (#12335, #12352).
    expect(calls).toContainEqual(['select', 'id,reference,case_type,step,status,updated_at']);
    expect(calls).toContainEqual(['limit', CHAPTER_CASE_LIMIT]);
    expect(rows).toEqual([{ id: 'case-1', reference: 'C-1', title: null, caseType: 'Pay', step: 'Step 1', status: 'active', updatedAt: '2026-09-20T00:00:00Z' }]);
  });

  it('names a row by its topic only where the server says a switch shows it (#7043)', async () => {
    backend.from.mockImplementation(() => recordingQuery([], { data: [{ id: 'case-1', reference: 'C-1', case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: null }, { id: 'case-2', reference: 'C-2', case_type: 'Pay', step: '', status: 'active', updated_at: null }], error: null }));
    backend.rpc.mockResolvedValueOnce({ data: [
      { id: 'case-1', title: 'Overtime withheld', topicShown: true },
      { id: 'case-2', title: 'Pay', topicShown: false },
    ], error: null });
    const rows = await loadChapterCases('chapter-509');
    expect(backend.rpc).toHaveBeenLastCalledWith('list_case_row_titles', { p_case_ids: ['case-1', 'case-2'] });
    expect(rows.map(({ title, caseType, step }) => [title, caseType, step])).toEqual([
      ['Overtime withheld', 'Pay', 'Step 1'], [null, 'Pay', ''],
    ]);
    expect(rows[0]?.updatedAt).toBeNull();
  });

  it('changes the read when the campaign changes instead of refetching the same list', async () => {
    const calls: Call[] = [];
    backend.from.mockImplementation(() => recordingQuery(calls, { data: [], error: null }));
    await loadChapterCases('chapter-a');
    await loadChapterCases('chapter-b');
    expect(calls.filter(([method]) => method === 'eq')).toEqual([['eq', 'chapter_id', 'chapter-a'], ['eq', 'chapter_id', 'chapter-b']]);
  });

  it('refuses to read issue work without a selected campaign rather than listing every readable issue', async () => {
    await expect(loadChapterCases(null)).rejects.toThrow('Select a campaign');
    await expect(loadChapterCases(undefined)).rejects.toThrow('Select a campaign');
    expect(backend.from).not.toHaveBeenCalled();
  });
});

describe('issue queue deadlines', () => {
  it('reads the open step deadlines on the given issues, in due order', async () => {
    const calls: Call[] = [];
    backend.from.mockImplementation((table: string) => {
      calls.push(['from', table]);
      return recordingQuery(calls, { data: [{ case_id: 'case-1', id: 'd-1', label: 'Step 2 answer due', due_at: '2026-11-20T17:00:00Z', status: 'open', time_zone: 'America/Chicago' }, { case_id: 'case-1', id: '', label: 'broken', due_at: null, status: 'open' }], error: null });
    });
    const rows = await loadChapterCaseDeadlines(['case-1', 'case-1']);
    expect(calls).toContainEqual(['from', 'casework_deadlines']);
    expect(calls).toContainEqual(['select', 'case_id,id,label,due_at,status,time_zone']);
    expect(calls).toContainEqual(['in', 'case_id', ['case-1']]);
    expect(calls).toContainEqual(['order', 'due_at', { ascending: true }]);
    expect(rows).toEqual([{ id: 'd-1', caseID: 'case-1', label: 'Step 2 answer due', dueAt: '2026-11-20T17:00:00Z', status: 'open', timeZone: 'America/Chicago' }]);
  });

  it('keeps "did not load" apart from "none open", and reads nothing for no issues', async () => {
    backend.from.mockImplementation(() => recordingQuery([], { data: null, error: { message: 'timeout' } }));
    expect(await loadChapterCaseDeadlines(['case-1'])).toBeNull();
    backend.from.mockImplementation(() => { throw new Error('offline'); });
    expect(await loadChapterCaseDeadlines(['case-1'])).toBeNull();
    backend.from.mockReset();
    expect(await loadChapterCaseDeadlines([])).toEqual([]);
    expect(backend.from).not.toHaveBeenCalled();
  });
});

describe('escalation flags of the listed deadlines (#15639)', () => {
  it('reads the flags of many issues at once', async () => {
    backend.rpc.mockImplementation(async (_name: string, args: { p_case_ids: string[] }) => ({ data: args.p_case_ids.map((caseId) => ({
      caseId, enabled: caseId !== 'case-1', dueHours: 48, flags: [{ deadlineId: `d-${caseId}`, reason: caseId === 'case-2' ? 'unknown' : 'overdue' }],
    })), error: null }));
    const flags = await loadDeadlineEscalations([...Array.from({ length: 101 }, (_, index) => `case-${index}`), 'case-0', '']);
    const asked = backend.rpc.mock.calls as [string, { p_case_ids: string[] }][];
    expect(asked.map(([name, args]) => `${name} ${args.p_case_ids.length}`)).toEqual([
      'casework_list_escalation_flags 100', 'casework_list_escalation_flags 1',
    ]);
    expect(flags.get('d-case-0')).toEqual({ reason: 'overdue', dueHours: 48 });
    expect([flags.has('d-case-1'), flags.has('d-case-2'), flags.size]).toEqual([false, false, 99]);
  });

  it.each(['PGRST202', '42501', '57014'])('answers none after %s, and asks nothing for no issues', async (code) => {
    backend.rpc.mockResolvedValue({ data: null, error: { code } });
    expect((await loadDeadlineEscalations(['case-1'])).size).toBe(0);
    backend.rpc.mockClear();
    expect((await loadDeadlineEscalations([])).size).toBe(0);
    expect(backend.rpc).not.toHaveBeenCalled();
  });
});

// Ledger 173: the queue reads every active case, page by page, and asks for
// their deadlines a chunk of case ids at a time, in one due order.
describe('issue queue active issues (ledger 173, #11178)', () => {
  type Answer = { data: unknown; error: unknown };
  const queueCalls = () => backend.rpc.mock.calls.filter((call) => call[0] === 'list_coordinator_cases').map((call) => call[1] as Record<string, unknown>);
  // The queue read answers from `pages`; every other RPC (the row titles)
  // answers an empty list.
  const serveQueue = (pages: Answer[]) => {
    backend.rpc.mockImplementation(async (name: string) => (name === 'list_coordinator_cases' ? pages.shift() ?? { data: [], error: null } : { data: [], error: null }));
  };
  // The caller's server-side chapter selection, read before and after the
  // walk (#11178). Each read takes the next answer; the last repeats.
  const selections = (answers: (string | null)[]) => {
    const reads: string[] = [];
    backend.from.mockImplementation((table: string) => {
      const profile = {
        select: (columns: string) => { reads.push(`${table}:${columns}`); return profile; },
        eq: (column: string, value: unknown) => { reads.push(`${column}=${String(value)}`); return profile; },
        single: async () => ({ data: { chapter_id: answers.length > 1 ? answers.shift() : answers[0] }, error: null }),
      };
      return profile;
    });
    return reads;
  };
  beforeEach(() => { selections(['chapter-509']); });
  const row = (index: number, extra: Record<string, unknown> = {}) => ({ id: `case-${String(index).padStart(5, '0')}`, reference: `R-${index}`, case_type: 'Pay', step: 'Step 1', status: 'active', updated_at: null, deadline: null, chapter_id: 'chapter-509', topic: 'never shown', ...extra });

  it('reads every page of the website\'s scoped queue and splits the campaign\'s issues from those of other campaigns', async () => {
    const first = Array.from({ length: CHAPTER_ACTIVE_CASE_PAGE }, (_, index) => row(index, { deadline: '2026-12-10' }));
    serveQueue([{ data: first, error: null }, { data: [row(900, { chapter_id: 'chapter-other' }), row(901)], error: null }]);
    const { rows, others, capped } = await loadChapterActiveCases('chapter-509', 'user-1');
    // Only the caller's own selection is read from a table; the cases come from the RPC.
    expect(backend.from.mock.calls.map((call) => call[0])).toEqual(['member_profiles', 'member_profiles', 'chapters']);
    expect(queueCalls()).toEqual([
      { p_focus: 'all', p_after_deadline: null, p_after_id: null, p_limit: CHAPTER_ACTIVE_CASE_PAGE },
      { p_focus: 'all', p_after_deadline: '2026-12-10', p_after_id: first[CHAPTER_ACTIVE_CASE_PAGE - 1]!.id, p_limit: CHAPTER_ACTIVE_CASE_PAGE },
    ]);
    expect(CHAPTER_ACTIVE_CASE_PAGE).toBeLessThanOrEqual(200);
    expect(rows).toHaveLength(CHAPTER_ACTIVE_CASE_PAGE + 1);
    expect(others).toMatchObject([{ reference: 'R-900', chapterID: 'chapter-other', chapterName: null }]);
    expect(rows.some((item) => 'chapterID' in item)).toBe(false);
    expect(capped).toBe(false);
    // #7015: the row names the case by type and step; the topic is never shown.
    expect(rows[0]).toEqual({ id: 'case-00000', reference: 'R-0', title: null, caseType: 'Pay', step: 'Step 1', status: 'active', updatedAt: null });
    const titleRequests: string[][] = backend.rpc.mock.calls.filter((call) => call[0] === 'list_case_row_titles').map((call) => (call[1] as { p_case_ids: string[] }).p_case_ids);
    expect(titleRequests.every((ids) => ids.length <= 200)).toBe(true);
    expect(titleRequests.flat()).toHaveLength(CHAPTER_ACTIVE_CASE_PAGE + 2);
    await expect(loadChapterActiveCases(null, 'user-1')).rejects.toThrow('Select a campaign');
    await expect(loadChapterActiveCases('chapter-509', null)).rejects.toThrow('Sign in');
  });

  it('continues an undated tail by id and lists an issue repeated across pages once', async () => {
    const first = Array.from({ length: CHAPTER_ACTIVE_CASE_PAGE }, (_, index) => row(index));
    serveQueue([{ data: first, error: null }, { data: [row(7), row(900)], error: null }]);
    const { rows } = await loadChapterActiveCases('chapter-509', 'user-1');
    expect(queueCalls()[1]).toMatchObject({ p_after_deadline: null, p_after_id: first[CHAPTER_ACTIVE_CASE_PAGE - 1]!.id });
    expect(rows.filter((item) => item.id === 'case-00007')).toHaveLength(1);
    expect(rows).toHaveLength(CHAPTER_ACTIVE_CASE_PAGE + 1);
  });

  it('restarts the walk when the campaign selection changes during it, and keeps only the confirmed pass', async () => {
    // Pass 1 starts on chapter-509 and ends on chapter-777: discarded. Pass 2
    // starts on chapter-509 again (changed back) and ends there: kept.
    selections(['chapter-509', 'chapter-777', 'chapter-509', 'chapter-509']);
    serveQueue([
      { data: [row(1, { chapter_id: 'chapter-777' })], error: null },
      { data: [row(2)], error: null },
    ]);
    const { rows, others } = await loadChapterActiveCases('chapter-509', 'user-1');
    expect(queueCalls()).toHaveLength(2);
    expect(rows.map((item) => item.reference)).toEqual(['R-2']);
    expect(others).toEqual([]);
  });

  it('refuses a server selection that is not the campaign the phone shows, and gives up after repeated changes', async () => {
    const reads = selections(['chapter-777']);
    await expect(loadChapterActiveCases('chapter-509', 'user-1')).rejects.toBeInstanceOf(ChapterSelectionChangedError);
    expect(queueCalls()).toHaveLength(0);
    expect(reads).toEqual(['member_profiles:chapter_id', 'id=user-1']);
    backend.rpc.mockClear();
    selections(['chapter-509', 'chapter-1', 'chapter-509', 'chapter-2', 'chapter-509', 'chapter-3']);
    serveQueue([{ data: [row(1)], error: null }, { data: [row(1)], error: null }, { data: [row(1)], error: null }]);
    await expect(loadChapterActiveCases('chapter-509', 'user-1')).rejects.toBeInstanceOf(ChapterSelectionChangedError);
    expect(queueCalls()).toHaveLength(3);
  });

  it('rejects a different selection before the funnel read and discards counts if the campaign changes during it', async () => {
    selections(['chapter-other']);
    await expect(loadCoordinatorFunnel('chapter-509', 'user-1')).rejects.toBeInstanceOf(ChapterSelectionChangedError);
    expect(backend.rpc).not.toHaveBeenCalled();
    const reads = selections(['chapter-509', 'chapter-other']);
    backend.rpc.mockResolvedValueOnce({ data: { byStep: [{ step: 'Intake', count: 10 }] }, error: null });
    await expect(loadCoordinatorFunnel('chapter-509', 'user-1')).rejects.toBeInstanceOf(ChapterSelectionChangedError);
    expect(backend.rpc).toHaveBeenCalledWith('get_coordinator_kpis');
    expect(reads).toEqual(['member_profiles:chapter_id', 'id=user-1', 'member_profiles:chapter_id', 'id=user-1']);
  });

  it('fails rather than showing an unconfirmed queue', async () => {
    serveQueue([{ data: null, error: { message: 'coordinator role required' } }]);
    await expect(loadChapterActiveCases('chapter-509', 'user-1')).rejects.toMatchObject({ message: 'coordinator role required' });
    serveQueue([{ data: null, error: null }]);
    await expect(loadChapterActiveCases('chapter-509', 'user-1')).rejects.toThrow('could not be confirmed');
  });

  // Ledger 472: the read stops after 50 full pages (10,000 cases); it says so,
  // so the queue can tell the coordinator the list is not every active case.
  it('says when it stopped at its last page with that page full, and not when the last page is short', async () => {
    const serve = (pages: number, lastLength: number) => {
      let served = 0;
      backend.rpc.mockImplementation(async (name: string) => {
        if (name !== 'list_coordinator_cases') return { data: [], error: null };
        const length = served === pages - 1 ? lastLength : CHAPTER_ACTIVE_CASE_PAGE;
        const data = served < pages ? Array.from({ length }, (_, index) => row(served * CHAPTER_ACTIVE_CASE_PAGE + index)) : [];
        served += 1;
        return { data, error: null };
      });
    };
    serve(50, CHAPTER_ACTIVE_CASE_PAGE);
    const full = await loadChapterActiveCases('chapter-509', 'user-1');
    expect(full.rows).toHaveLength(10_000);
    expect(full.capped).toBe(true);
    serve(50, CHAPTER_ACTIVE_CASE_PAGE - 1);
    const short = await loadChapterActiveCases('chapter-509', 'user-1');
    expect(short.rows).toHaveLength(10_000 - 1);
    expect(short.capped).toBe(false);
  });

  it('asks for the deadlines of many issues a chunk at a time and keeps one due order', async () => {
    const calls: Call[] = [];
    const ids = Array.from({ length: 250 }, (_, index) => `case-${String(index).padStart(3, '0')}`);
    backend.from.mockImplementation(() => {
      const query = recordingQuery(calls, { data: [], error: null });
      const chunk: string[] = [];
      query.in = (...args: unknown[]) => { calls.push(['in', ...args]); if (args[0] === 'case_id') chunk.push(...(args[1] as string[])); return query; };
      query.range = async () => ({ data: chunk.length ? [{ case_id: chunk[0], id: `d-${chunk[0]}`, label: 'Due', due_at: `2026-12-${String(30 - chunk.length / 10).padStart(2, '0')}T17:00:00Z`, status: 'active' }] : [], error: null });
      return query;
    });
    const rows = await loadChapterCaseDeadlines(ids);
    const chunks = calls.filter(([method, column]) => method === 'in' && column === 'case_id').map(([, , value]) => (value as string[]).length);
    expect(chunks).toEqual([CHAPTER_DEADLINE_CASE_CHUNK, CHAPTER_DEADLINE_CASE_CHUNK, 50]);
    expect(rows?.map((row) => row.caseID)).toEqual(['case-000', 'case-100', 'case-200']);
    expect(rows?.map((row) => row.dueAt)).toEqual(['2026-12-20T17:00:00Z', '2026-12-20T17:00:00Z', '2026-12-25T17:00:00Z']);
  });
});

// Item 10 A (record #12818): the name beside an article in "By article cited"
// is the category most of its published clauses share, a tie going to the
// category with the lowest sort order (the controller's reading).
describe('article names from contract clauses', () => {
  const clause = (article: string, category: string, sortOrder: number, status = 'published') => ({ article, category, sortOrder, status, title: 'A clause title' });

  it('takes the category most of an article\'s clauses share', () => {
    const names = articleNamesFromClauses([clause('Article 9', 'Hours of work', 3), clause('Article 9', 'Overtime', 1), clause('Article 9', 'Hours of work', 4), clause('Article 12', 'Discipline', 2)]);
    expect([...names]).toEqual([[9, 'Hours of work'], [12, 'Discipline']]);
  });

  it('breaks a tie by the lowest sort order', () => {
    expect(articleNamesFromClauses([clause('Article 9', 'Hours of work', 7), clause('Article 9', 'Overtime', 2)]).get(9)).toBe('Overtime');
  });

  it('reads a bare or sectioned article and skips retired, unnamed and unreadable clauses', () => {
    const names = articleNamesFromClauses([
      clause('21', 'Wages', 1), clause('Art. 14 §2', 'Issues', 1), clause('Article 7', 'Seniority', 1, 'retired'),
      clause('Article 16', '  ', 1), { article: 9, category: 'Hours of work' }, 'not a clause', null,
    ]);
    expect([...names]).toEqual([[21, 'Wages'], [14, 'Issues']]);
    expect(articleNamesFromClauses(null).size).toBe(0);
  });

  it('reads the organization\'s clauses through list_contract_clauses and refuses an error', async () => {
    backend.rpc.mockResolvedValueOnce({ data: [clause('Article 9', 'Hours of work', 1)], error: null });
    await expect(loadCoordinatorArticleNames()).resolves.toEqual(new Map([[9, 'Hours of work']]));
    expect(backend.rpc).toHaveBeenLastCalledWith('list_contract_clauses');
    backend.rpc.mockResolvedValueOnce({ data: null, error: { message: 'mfa required' } });
    await expect(loadCoordinatorArticleNames()).rejects.toEqual({ message: 'mfa required' });
  });
});
