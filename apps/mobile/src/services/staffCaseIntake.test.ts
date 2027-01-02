import { describe, expect, it, vi } from 'vitest';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import {
  approveAndOpenStaffForm, caseCandidateResults, claimCase, convertStewardReport, listStewardReports, listUnassignedCases,
  openStaffCase, publicCaseNumber, searchCaseMemberCandidates,
  type StaffCaseClient, type StaffCaseFields, type StaffCaseScope, type StaffCaseWrite,
} from './staffCaseIntake';

const fields: StaffCaseFields = {
  memberId: 'member', title: '  Work schedule  ', description: 'Changed at short notice.',
  caseType: 'Scheduling', incidentDate: '2026-12-01', filingStatus: 'informal', deadline: '', remedy: '',
};
const caseID = '12345678-1234-1234-1234-123456789abc';
const form = { id: 'form', userID: 'member', status: 'submitted', templateKey: 'grievance' };
const review = { answers: { summary: 'Changed schedule' }, attachmentIds: [], cosignerIds: [] };
const ok = (data: unknown): { data: unknown; error: unknown; status: number } => ({ data, error: null, status: 200 });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function backend() {
  const state = {
    current: true,
    installed: ok([]) as { data: unknown; error: { code: string } | null; status: number },
    memberships: ok([{ selected: true, organizationId: 'org', chapterId: 'chapter', roles: ['steward', 'coordinator'] }]),
    result: ok({ chapterId: 'chapter', caseId: caseID, reference: 'GR-2026-00102', assigned: true }),
    cases: { id: caseID },
    profiles: [{ id: 'member' }],
  };
  const called = deferred<string>();
  const rpc = vi.fn(async (name: string, _args?: unknown) => {
    if (name === 'get_my_chapter_memberships') return state.memberships;
    if (name === 'casework_list_escalation_flags') return state.installed;
    called.resolve(name);
    return state.result;
  });
  const clauses = vi.fn();
  const from = vi.fn((table: string) => {
    const tables: Record<string, unknown> = { member_profiles: state.profiles, member_cases: state.cases };
    const response = ok(tables[table]);
    type Query = ReturnType<ReturnType<StaffCaseClient['from']>['select']>;
    const builder: Query = Object.assign(Promise.resolve(response), {
      maybeSingle: () => Promise.resolve(response),
      eq: (...args: unknown[]) => { clauses(table, 'eq', ...args); return builder; },
      is: (...args: unknown[]) => { clauses(table, 'is', ...args); return builder; },
      in: (...args: unknown[]) => { clauses(table, 'in', ...args); return builder; },
      neq: (...args: unknown[]) => { clauses(table, 'neq', ...args); return builder; },
      order: (...args: unknown[]) => { clauses(table, 'order', ...args); return builder; },
      limit: (...args: unknown[]) => { clauses(table, 'limit', ...args); return builder; },
    });
    return { select: (...args: unknown[]) => { clauses(table, 'select', ...args); return builder; } };
  });
  const scope: StaffCaseScope = {
    actor: 'actor', organization: 'org', chapter: 'chapter', role: 'steward', practice: false,
    current: () => state.current, connect: vi.fn(async () => ({ rpc, from })),
    verifySession: vi.fn(async () => {}),
  };
  return { state, scope, rpc, from, clauses, called };
}
const candidate = (userId: string, fullName: string, chapterName = 'Harbor') => ({ userId, fullName, chapterName });

describe('Committee report conversion (#15639)', () => {
  const report = { id: 'r', title: 'Late pay', category: 'safety', status: 'new', createdAt: '2026-11-02T16:00:00Z' };
  const failed = (code: string, message = '', status = 400) => ({ data: null, error: { code, message }, status }) as never;
  it('reads the open reports of the selected campaign and uses only the chapter-bound writer', async () => {
    const { state, scope, rpc, from } = backend();
    state.result = ok({ reports: [{ ...report, details: 'not for the list' }], has_more: true }) as never;
    await expect(listStewardReports(scope)).resolves.toEqual({ rows: [report], capped: true });
    expect(rpc).toHaveBeenCalledWith('list_steward_open_intake_reports', { p_expected_chapter_id: 'chapter', p_limit: 50 });
    state.result = ok({ target: 'case', targetId: caseID }) as never;
    await expect(convertStewardReport(scope, 'r')).resolves.toMatchObject({ kind: 'confirmed', id: caseID });
    expect(rpc).toHaveBeenCalledWith('convert_steward_intake_report', { p_expected_chapter_id: 'chapter', p_report_id: 'r', p_target: 'case' });
    expect(from).not.toHaveBeenCalled();
  });

  it.each([['PGRST202', '', true], ['42883', '', true], ['42501', 'intake unavailable', true], ['42501', 'step-up required', false], ['57014', '', false]])(
    'tells a list that is not there from one that failed (%s %s)', async (code, message, absent) => {
      const { state, scope } = backend();
      state.result = failed(code, message);
      await expect(listStewardReports(scope)).rejects.toMatchObject({ absent, missing: code === 'PGRST202' || code === '42883' });
    });

  it('keeps the list when one title is only a blank the database let through', async () => {
    const { state, scope } = backend();
    state.result = ok({ reports: [{ ...report, title: '\u00a0' }, { ...report, id: 'r2' }], has_more: false }) as never;
    await expect(listStewardReports(scope)).resolves.toEqual({ rows: [{ ...report, title: '' }, { ...report, id: 'r2' }], capped: false });
  });

  it('refuses a malformed list', async () => {
    const { state, scope } = backend();
    state.result = ok({ reports: [{ ...report, status: 'closed' }], has_more: false }) as never;
    await expect(listStewardReports(scope)).rejects.toMatchObject({ cause: 'unavailable', absent: false });
  });

  it.each([
    ['intake report unavailable', 'changed'], ['intake report already converted to another target', 'linked'], ['closed intake reports cannot be converted', 'closed'],
  ])('names the refusal "%s" and never falls back to the older conversion', async (message, cause) => {
    const { state, scope, rpc } = backend();
    await expect(convertStewardReport({ ...scope, role: 'coordinator' }, 'r')).resolves.toEqual({ kind: 'refused', cause: 'permission' });
    expect(rpc).not.toHaveBeenCalled();
    state.result = failed('22023', message);
    await expect(convertStewardReport(scope, 'r')).resolves.toEqual({ kind: 'refused', cause });
    expect(rpc.mock.calls.filter(([name]) => name.includes('convert'))).toHaveLength(1);
  });
});

describe('staff issue worker search', () => {
  it.each([
    ['Pat Example', 'Pat  Example'],
    ['José Example', 'Jose\u200B\u0301 Example'],
    ['Pat Example', 'Pat Ex\uFE00ample'],
    ['Ｐａｔ Example', 'pat example'],
  ])('blocks equivalent name labels (%s, %s)', (first, second) => {
    const result = caseCandidateResults([candidate('one', first), candidate('two', second)]);
    expect(result.rows.map((row) => row.ambiguous)).toEqual([true, true]);
  });

  it('keeps real accents and distinct campaign labels; never falls back to an ID', () => {
    expect(caseCandidateResults([
      candidate('one', 'José Example'), candidate('two', 'Jose Example'), candidate('three', 'José Example', 'Hill'),
      candidate('four', caseID), candidate('five', '\u200b'),
    ]).rows.map((row) => [row.id, row.ambiguous])).toEqual([['one', false], ['two', false], ['three', false]]);
  });

  it.each([false, true])('uses the scoped search cutoff and off-page ambiguity (%s)', async (hasMore) => {
    const { state, scope, rpc } = backend();
    const candidates = Array.from({ length: 20 }, (_, i) => ({
      ...candidate(String(i), 'Worker ' + i), unitName: i === 1 ? 'South' : null, is_ambiguous: i === 0,
    }));
    state.result = ok({ candidates, has_more: hasMore });
    const result = await searchCaseMemberCandidates(scope, 'Worker');
    expect(rpc).toHaveBeenCalledWith('list_case_member_candidates', {
      p_query: 'Worker', p_acting_role: 'steward', p_expected_chapter_id: 'chapter',
    });
    expect(result.capped).toBe(hasMore);
    expect(result.rows[0]?.ambiguous).toBe(true);
    expect(result.rows[1]?.label).toBe('Worker 1 · Harbor · South');
  });

  it.each(['PGRST202', '42883'])('answers %s with the older search, narrowed to this campaign', async (code) => {
    const { state, scope, rpc } = backend();
    const original = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (name: string, args?: unknown) => (args && Object.hasOwn(args, 'p_acting_role')
      ? { data: null, error: { code }, status: 404 } as never : original(name, args)));
    state.result = ok([candidate('member', 'Pat Example'), candidate('other', 'Pat Example')]);
    expect(await searchCaseMemberCandidates(scope, 'Pat')).toEqual({
      capped: false, rows: [{ id: 'member', label: 'Pat Example · Harbor', ambiguous: false }],
    });
    expect(rpc).toHaveBeenCalledWith('list_case_member_candidates', { p_query: 'Pat' });
    state.result = ok(Array.from({ length: 20 }, (_, index) => candidate(index ? String(index) : 'member', 'Worker ' + index)));
    expect(await searchCaseMemberCandidates(scope, 'Worker')).toMatchObject({ capped: true, rows: [{ id: 'member' }] });
  });

  it('does not retry a refused search without its campaign', async () => {
    const { state, scope, rpc } = backend();
    state.result = { ...ok(null), status: 403, error: { code: '42501' } } as never;
    await expect(searchCaseMemberCandidates(scope, 'Pat')).rejects.toMatchObject({ cause: 'permission' });
    expect(rpc.mock.calls.filter(([name]) => name === 'list_case_member_candidates')).toHaveLength(1);
  });

  it('rejects a legacy array when the scoped search was requested', async () => {
    const { state, scope } = backend();
    state.result = ok([candidate('member', 'Worker Name')]);
    await expect(searchCaseMemberCandidates(scope, 'Worker')).rejects.toMatchObject({ cause: 'unavailable' });
  });
});

describe('a database without the chapter-scoped intake calls', () => {
  const filings = (rpc: ReturnType<typeof backend>['rpc']) => rpc.mock.calls.filter(([name]) => name === 'open_member_case').map(([, args]) => args);

  it.each(['PGRST202', '42883'])('files an issue once, as before, after %s', async (code) => {
    const { state, scope, rpc } = backend();
    state.installed = { data: null, error: { code }, status: 404 };
    // The earlier call names no chapter in its answer.
    state.result = ok({ caseId: caseID, reference: 'GR-2026-00102', assigned: true }) as never;
    expect(await openStaffCase(scope, fields)).toMatchObject({ kind: 'confirmed', id: caseID });
    expect(filings(rpc)).toHaveLength(1);
    expect(filings(rpc)[0]).not.toHaveProperty('p_expected_chapter_id');
    expect(filings(rpc)[0]).not.toHaveProperty('p_acting_role');
  });

  it.each([
    ['the check has no answer', { data: null, error: { code: '57014' }, status: 500 }, 'PGRST202'],
    ['the filing is refused', ok([]), '42501'],
  ])('never files again without the campaign when %s', async (_state, installed, code) => {
    const { state, scope, rpc } = backend();
    state.installed = installed as never;
    state.result = { data: null, error: { code }, status: 403 } as never;
    expect(await openStaffCase(scope, fields)).toMatchObject({ kind: 'refused' });
    expect(filings(rpc)).toEqual([expect.objectContaining({ p_expected_chapter_id: 'chapter', p_acting_role: 'steward' })]);
  });

  it.each([['case_chapter_changed', 'scope'], ['case_member_ambiguous', 'ambiguous']])('names the refusal %s', async (details, cause) => {
    const { state, scope, rpc } = backend();
    state.result = { data: null, error: { code: 'PT409', message: 'refused', details }, status: 409 } as never;
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'refused', cause });
    expect(filings(rpc)).toHaveLength(1);
  });

  it('does not confirm an issue that the answer puts in another campaign', async () => {
    const { state, scope } = backend();
    state.result = ok({ chapterId: 'other', caseId: caseID, reference: 'GR-2026-00102', assigned: true });
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'unconfirmed' });
  });
});

describe('staff issue writes', () => {
  const assignmentRules: [StaffCaseScope['role'], boolean][] = [['steward', true], ['coordinator', false]];
  it.each(assignmentRules)('opens with the %s assignment rule', async (role, assign) => {
    const { scope, rpc } = backend();
    expect(await openStaffCase({ ...scope, role }, fields)).toMatchObject({ kind: 'confirmed', id: caseID, number: 'GR-2026-00102' });
    expect(rpc).toHaveBeenCalledWith('open_member_case', {
      p_acting_role: role, p_expected_chapter_id: 'chapter', p_member_id: 'member', p_assign_self: assign, p_title: 'Work schedule', p_deadline: null, p_incident_date: '2026-12-01',
      p_articles: '', p_case_type: 'Scheduling', p_description: 'Changed at short notice.',
      p_remedy_sought: null, p_filing_status: 'informal',
    });
  });

  // Record 15068: the write waits for its answer with no read deadline, as on
  // the website. A case answered after the deadline is confirmed and opened once,
  // never reported as unconfirmed (which would invite opening it again).
  it('confirms an opened issue whose answer comes after the read deadline, sent once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { state, scope, rpc } = backend();
      const answer = deferred<typeof state.result>();
      const original = rpc.getMockImplementation()!;
      rpc.mockImplementation(async (name: string, args?: unknown) => (name === 'open_member_case' ? answer.promise : original(name, args)));
      const result = openStaffCase(scope, fields);
      await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1_000);
      answer.resolve(state.result);
      expect(await result).toMatchObject({ kind: 'confirmed', id: caseID });
      expect(rpc.mock.calls.filter(([name]) => name === 'open_member_case')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['submitted', 'in_review'])('passes the reviewed %s filing to the atomic RPC without reading an approved row', async (status) => {
    const { state, scope, rpc, from } = backend();
    state.result = ok(caseID);
    expect(await approveAndOpenStaffForm(scope, { ...form, status }, ' reviewed ', review))
      .toMatchObject({ kind: 'confirmed', id: caseID });
    expect(rpc.mock.calls.filter(([name]) => name !== 'get_my_chapter_memberships')).toEqual([
      ['approve_and_open_case', { p_form_id: 'form', p_note: 'reviewed', p_expected: review }],
    ]);
    expect(from).not.toHaveBeenCalledWith('member_forms');
  });

  it('requires a reviewable filing and the expectation shown to the committee member', async () => {
    const { scope, rpc } = backend();
    expect(await approveAndOpenStaffForm(scope, { ...form, status: 'approved' }, '', review)).toMatchObject({ kind: 'refused' });
    expect(await approveAndOpenStaffForm(scope, form, '', null)).toMatchObject({ kind: 'refused' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([null, {}, { case_id: null, reference: 'GR-100' }, { case_id: '   ' }])('requires a non-blank issue ID even when a reference is present (%j)', async (receipt) => {
    const { state, scope } = backend();
    state.result = ok(receipt);
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'unconfirmed' });
  });

  it('separates a named refusal from a transport error or gateway failure', async () => {
    const { state, scope, rpc } = backend();
    const error = { code: '22023', message: 'invalid case type' };
    Object.assign(state, { result: { data: null, error, status: 400 } });
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'refused', cause: 'case-type' });
    Object.assign(state, { result: { data: null, error, status: 502 } });
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'unconfirmed' });
    rpc.mockImplementation(async (name) => { if (name === 'get_my_chapter_memberships') return state.memberships; throw new TypeError('Failed to fetch'); });
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'unconfirmed' });
  });

  it.each([
    ['failed read', { data: null, error: { message: 'offline' }, status: 0 }],
    ['no organization', ok([{ selected: true, chapterId: 'chapter', roles: ['steward'] }])],
    ['different campaign', ok([{ selected: true, organizationId: 'org', chapterId: 'other', roles: ['steward'] }])],
    ['lost role', ok([{ selected: true, organizationId: 'org', chapterId: 'chapter', roles: ['member'] }])],
  ])('fails closed on %s during preflight', async (_label, memberships) => {
    const { state, scope, rpc } = backend();
    Object.assign(state, { memberships });
    expect(await openStaffCase(scope, fields)).toMatchObject({ kind: 'refused' });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['get_my_chapter_memberships']);
  });

  it('fails closed when the login cannot be bound or the worker left the campaign', async () => {
    const { state, scope, rpc } = backend();
    expect(await openStaffCase({ ...scope, connect: async () => { throw new Error('Login changed'); } }, fields)).toMatchObject({ kind: 'refused' });
    state.profiles = [];
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'refused', cause: 'changed' });
    expect(rpc).not.toHaveBeenCalledWith('open_member_case', expect.anything());
  });

  const actions: [string, (scope: StaffCaseScope) => Promise<StaffCaseWrite>, unknown][] = [
    ['open_member_case', (scope: StaffCaseScope) => openStaffCase(scope, fields), { chapterId: 'chapter', caseId: caseID, assigned: false }],
    ['claim_member_case', (scope: StaffCaseScope) => claimCase(scope, caseID), { caseId: caseID, reference: 'GR-1', assigned: true }],
    ['approve_and_open_case', (scope: StaffCaseScope) => approveAndOpenStaffForm(scope, form, '', review), caseID],
  ];

  it.each(actions)('%s confirms a real receipt, distinguishes refusal, and skips writes for practice', async (name, act, wire) => {
    const { state, scope, rpc } = backend();
    state.result = ok(wire);
    expect(await act({ ...scope, practice: true })).toEqual({ kind: 'practice' });
    expect(rpc).not.toHaveBeenCalled();
    expect(await act(scope)).toMatchObject({ kind: 'confirmed', id: caseID });
    Object.assign(state, { result: { data: null, error: { code: '42501', message: 'scope' }, status: 403 } });
    expect(await act(scope)).toEqual({ kind: 'refused', cause: 'permission' });
  });

  it.each(actions)('%s ignores a receipt that arrives after a scope change', async (name, act, wire) => {
    const { state, scope, rpc, called } = backend();
    const reply = deferred<ReturnType<typeof ok>>();
    const original = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (request, args) => {
      if (request !== name) return original(request, args);
      called.resolve(request);
      return reply.promise;
    });
    const result = act(scope);
    expect(await called.promise).toBe(name);
    state.current = false;
    reply.resolve(ok(wire));
    expect(await result).toEqual({ kind: 'stale' });
  });

  it('lists only unassigned issues that the selected campaign read confirmed', async () => {
    const { state, scope, clauses } = backend();
    state.result = ok([{ id: caseID, reference: 'GR-1', title: 'Hidden topic' }, { id: 'other' }]);
    Object.assign(state, { cases: [{ id: caseID }] });
    expect((await listUnassignedCases(scope)).rows).toEqual([expect.objectContaining({ id: caseID, title: '' })]);
    expect(clauses).toHaveBeenCalledWith('member_cases', 'eq', 'chapter_id', 'chapter');
    expect(clauses).toHaveBeenCalledWith('member_cases', 'eq', 'organization_id', 'org');
  });

  it('never uses a UUID as the public issue number', () => {
    expect(publicCaseNumber(caseID)).toBeNull();
    expect(publicCaseNumber(`Issue ${caseID}`)).toBeNull();
    expect(publicCaseNumber('GR-2026-00102', caseID)).toBe('GR-2026-00102');
  });
});
