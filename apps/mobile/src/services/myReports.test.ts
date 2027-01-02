import { beforeEach, describe, expect, it, vi } from 'vitest';

// Record #13856, lines 1, 3 and 4: the phone reads the website's figures for
// the person's own record, and its saved My reports layout.
const runtime = vi.hoisted(() => ({
  tables: new Map<string, { data: unknown; error: unknown }>(),
  calls: [] as { table: string; method: string; args: unknown[] }[],
  rpc: vi.fn(), ballots: vi.fn(), quorum: vi.fn(), rights: vi.fn(),
}));
function query(table: string) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'gte', 'order', 'limit']) {
    builder[method] = (...args: unknown[]) => { runtime.calls.push({ table, method, args }); return builder; };
  }
  builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(runtime.tables.get(table) ?? { data: [], error: null }).then(resolve, reject);
  return builder;
}
vi.mock('./supabase', () => ({ getSupabaseClient: () => ({ from: query, rpc: runtime.rpc }), loadMobileBallots: runtime.ballots }));
vi.mock('./campaignRegistry', () => ({ loadCampaignQuorum: runtime.quorum }));
vi.mock('./livedIn', () => ({ loadMobileRightsHistory: runtime.rights }));

import { loadLessonProgress, loadMyReportsInputs, loadOwnCases, loadReportLayout, loadVoteItems, loadWeekActions, loadWorkloadEntries, normalizeUnionStatistics, saveReportLayout } from './myReports';

const NOW = Date.parse('2026-11-19T18:00:00Z');
beforeEach(() => {
  runtime.tables.clear(); runtime.calls = [];
  runtime.rpc.mockReset(); runtime.ballots.mockReset().mockResolvedValue([]); runtime.quorum.mockReset().mockResolvedValue(null); runtime.rights.mockReset();
});

describe('the figures', () => {
  it('reads the week, the issues and the workload logs of the person only', async () => {
    runtime.tables.set('member_action_log', { data: [{ action_kind: 'vote', occurred_at: '2026-11-18T10:00:00Z' }], error: null });
    runtime.tables.set('member_cases', { data: [{ status: 'active', case_type: 'Pay' }], error: null });
    expect(await loadWeekActions('person-a', NOW)).toEqual([{ actionKind: 'vote', occurredAt: '2026-11-18T10:00:00Z' }]);
    expect(await loadOwnCases('person-a')).toEqual([{ status: 'active', caseType: 'Pay' }]);
    await loadWorkloadEntries('person-a');
    for (const table of ['member_action_log', 'member_cases', 'member_workload_logs']) {
      expect(runtime.calls).toContainEqual({ table, method: 'eq', args: ['user_id', 'person-a'] });
    }
    expect(runtime.calls).toContainEqual({ table: 'member_action_log', method: 'gte', args: ['occurred_at', '2026-11-12T18:00:00.000Z'] });
  });

  it('counts a workload log only with a figure in all eight standard fields', async () => {
    const full = { priority: 1, pending: 2, unread_docs: 0, todos: 3, referrals: 0, ce_activities: 1, assistance_requests: 0, aged_cases: 1 };
    runtime.tables.set('member_workload_logs', { data: [{ created_at: 'a', ...full }, { created_at: 'b', ...full, aged_cases: null }], error: null });
    expect(await loadWorkloadEntries('person-a')).toEqual([{ createdAt: 'a', total: 8 }, { createdAt: 'b', total: null }]);
  });

  it('keeps votes and pulses the website keeps, in the reader\'s language, with each vote\'s quorum', async () => {
    runtime.ballots.mockResolvedValue([{ id: 'b1', title: 'Contract', titleEs: 'Contrato', receiptCode: 'R1', closed: false }]);
    runtime.quorum.mockResolvedValue({ totalVotes: 3, quorumTarget: 10 });
    runtime.tables.set('member_surveys', { data: [
      { id: 's-open', title: 'Open', title_es: 'Abierta', closes_at: '2026-12-01T00:00:00Z', active: true },
      { id: 's-recent', title: 'Recent', closes_at: '2026-11-10T00:00:00Z', active: true },
      { id: 's-old', title: 'Old', closes_at: '2026-10-01T00:00:00Z', active: true },
      { id: 's-answered', title: 'Answered', closes_at: '2026-09-01T00:00:00Z', active: false },
    ], error: null });
    runtime.tables.set('member_survey_responses', { data: [{ survey_id: 's-answered' }], error: null });
    const items = await loadVoteItems('person-a', 'es', NOW);
    expect(items).toEqual([
      { kind: 'ballot', title: 'Contrato', cast: true, closed: false, quorum: { totalVotes: 3, quorumTarget: 10 } },
      { kind: 'pulse', title: 'Abierta', cast: false, closed: false, quorum: null },
      { kind: 'pulse', title: 'Recent', cast: false, closed: true, quorum: null },
      { kind: 'pulse', title: 'Answered', cast: true, closed: true, quorum: null },
    ]);
    expect(runtime.calls).toContainEqual({ table: 'member_survey_responses', method: 'eq', args: ['user_id', 'person-a'] });
  });

  it('counts the built-in guides only where the organization is in the United States', async () => {
    runtime.rights.mockResolvedValue({ lessons: [{ id: 'pip', label: 'PIP', steps: ['a', 'b'], completedSteps: [0] }, { id: 'local', label: 'Our lesson', steps: ['a'], completedSteps: [] }] });
    expect(await loadLessonProgress('es', false)).toEqual([]);
    expect(runtime.rights).not.toHaveBeenCalled();
    expect(await loadLessonProgress('es', true)).toEqual([
      { id: 'pip', label: 'PIP / Aviso de exactitud', steps: 2, completed: 1 },
      { id: 'local', label: 'Our lesson', steps: 1, completed: 0 },
    ]);
  });

  it('leaves a figure whose read failed unavailable, and the rest standing', async () => {
    runtime.tables.set('member_cases', { data: null, error: { message: 'denied' } });
    runtime.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    const result = await loadMyReportsInputs({ userID: 'person-a', language: 'en', bundledRightsAvailable: false, now: NOW });
    expect(result).toMatchObject({ cases: null, union: null, lessons: [], votes: [], weekActions: [] });
  });
});

describe('union statistics', () => {
  it('reads the locked, unavailable and ready answers', () => {
    expect(normalizeUnionStatistics({ available: false, locked: true })).toEqual({ state: 'locked' });
    expect(normalizeUnionStatistics({ available: false })).toEqual({ state: 'unavailable' });
    expect(normalizeUnionStatistics({
      available: true, privacyFloor: 30,
      wins: { withheld: false, months: [{ month: '2026-11', count: 2 }, { month: 7 }] }, actions: { withheld: true },
      outcomes: { withheld: false, rows: [{ outcome: 'upheld', count: 4 }] },
      chapters: { openCasesWithheld: true, rows: [{ id: 'c', name: 'North', members: null }] },
    })).toEqual({
      state: 'ready', privacyFloor: 30,
      wins: { withheld: false, months: [{ month: '2026-11', count: 2 }] }, actions: { withheld: true, months: [] },
      outcomes: { withheld: false, rows: [{ outcome: 'upheld', count: 4 }] },
      chapters: { openCasesWithheld: true, rows: [{ name: 'North', members: null, openCases: null }] },
    });
  });
});

describe('the saved layout', () => {
  it('reads the website layout, or none saved, and says when it cannot', async () => {
    runtime.rpc.mockResolvedValueOnce({ data: { order: ['votes'], hidden: [], custom: [] }, error: null });
    expect(await loadReportLayout()).toEqual({ order: ['votes'], hidden: [], custom: [] });
    expect(runtime.rpc).toHaveBeenCalledWith('get_my_report_preferences');
    runtime.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await loadReportLayout()).toBeNull();
    runtime.rpc.mockResolvedValueOnce({ data: null, error: { message: 'mfa required' } });
    await expect(loadReportLayout()).rejects.toBeTruthy();
  });

  it('saves through the person\'s own session, and not after the account changed', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    const layout = { order: ['weekly'], hidden: ['cases'], custom: [] };
    await saveReportLayout({ isCurrent: async () => true, client: async () => ({ rpc }) as never }, layout);
    expect(rpc).toHaveBeenCalledWith('save_my_report_preferences', { p_config: layout });
    rpc.mockClear();
    await expect(saveReportLayout({ isCurrent: async () => false, client: async () => ({ rpc }) as never }, layout)).rejects.toThrow('account changed');
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ error: { code: '22023' } });
    await expect(saveReportLayout({ isCurrent: async () => true, client: async () => ({ rpc }) as never }, layout)).rejects.toBeTruthy();
  });
});
