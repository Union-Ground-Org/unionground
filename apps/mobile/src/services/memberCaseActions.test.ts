import type { Session } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onAccessDoubted } from '../lib/accessDoubt';
import { REST_REQUEST_BOUND_MS, REST_REQUEST_TIMED_OUT } from './authFetch';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { beginResumeDraftChapterSwitch, captureResumeDraftChapterSwitches, CHAPTER_SWITCH_HOLD_MS, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import {
  addMemberCaseUpdate, isCivilDate, listMemberRetaliationReports, memberCaseRefresh, noteProblem, reconcileMemberCaseUpdates, retaliationProblem, withdrawalProblem,
  submitMemberRetaliationReport, withdrawMemberRetaliationReport, type CaseActionPort,
} from './memberCaseActions';

vi.mock('./privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://app.unionground.example' }));

const first = '1baf12f1-398a-46cb-942e-96461019e562';
const replacement = '2baf12f1-398a-46cb-942e-96461019e562';
const reportID = '3baf12f1-398a-46cb-942e-96461019e562';
const actorID = 'member-a';
const session = (sid: string | null, rotation = 0) => ({
  user: { id: actorID }, access_token: `e30.${Buffer.from(JSON.stringify({ session_id: sid, rotation })).toString('base64url')}.test`, refresh_token: 'test',
}) as Session;
const note = { body: '  A note for this issue  ', occurredOn: '2024-02-29' };
const report = {
  managementPerson: 'Supervisor', protectedActivity: 'Raised a concern', adverseAction: 'My shift was removed',
  incidentAt: '2026-12-17T04:00:00.000Z', requestedSupport: '',
};
const row = {
  id: reportID, status: 'submitted', case_id: 'case-a', reporter_user_id: actorID, organization_id: 'org-a',
  chapter_id: 'chapter-a', incident_at: report.incidentAt, created_at: report.incidentAt, management_person: 'Supervisor', adverse_action: 'My shift was removed',
};
const receipt = { data: { id: 'note-a', caseId: 'case-a' }, error: null, status: 200 };
const membership = { data: [{ chapterId: 'chapter-a', organizationId: 'org-a', selected: true }], error: null, status: 200 };
function fixture() {
  const rpc = vi.fn().mockResolvedValue(receipt);
  const memberships = vi.fn().mockResolvedValue(membership);
  const readSession = vi.fn<() => Promise<Session>>().mockResolvedValue(session(first));
  const current = vi.fn(() => true);
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'case-a', member_case_updates: [] }, error: null }),
  };
  const port: CaseActionPort = {
    scope: { actorID, sessionID: first, caseID: 'case-a', organizationID: 'org-a', chapterID: 'chapter-a', practice: false },
    current, canDispatch: current,
    writer: { session: readSession, check: async () => 'unavailable' },
    clientForSession: vi.fn().mockReturnValue({ rpc: (name: string, args: unknown) => name === 'get_my_chapter_memberships' ? memberships() : rpc(name, args), from: () => query }),
  };
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  return { port, rpc, fetch, current, readSession, query, memberships };
}
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

afterEach(() => {
  vi.unstubAllGlobals();
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  vi.useRealTimers();
});

describe('notes use a case-owned, pinned session', () => {
  it('checks a civil day without rollover or time-zone conversion, and trims the body', async () => {
    const { port, rpc } = fixture();
    expect(isCivilDate('2024-02-29')).toBe(true);
    expect(isCivilDate('2026-02-29')).toBe(false);
    expect(isCivilDate('0000-01-01')).toBe(false);
    expect(await addMemberCaseUpdate(port, { ...note, occurredOn: '2026-02-31' })).toEqual({ kind: 'refused', reason: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'confirmed', verified: true });
    expect(rpc).toHaveBeenCalledWith('add_my_case_update', { p_case_id: 'case-a', p_body: 'A note for this issue', p_occurred_on: '2024-02-29' });
    await addMemberCaseUpdate(port, { ...note, occurredOn: '' });
    expect(rpc.mock.lastCall?.[1]).toMatchObject({ p_occurred_on: null });
  });

  // Record 15068: the write waits for its answer with no read deadline, as on
  // the website. A note answered after the deadline is confirmed, sent once,
  // never reported as uncertain (which would invite sending it again).
  it('confirms a note whose answer comes after the read deadline, sent once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { port, rpc } = fixture();
    const answer = Promise.withResolvers<typeof receipt>();
    rpc.mockReturnValueOnce(answer.promise);
    const result = addMemberCaseUpdate(port, note);
    await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1_000);
    answer.resolve(receipt);
    expect(await result).toEqual({ kind: 'confirmed', verified: true });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  // Record 15119: a note the session fetch ended at its 90-second database
  // bound is uncertain (locked, Send again, Discard), never refused.
  it('reports a note ended at the database bound as uncertain', async () => {
    const { port, rpc } = fixture();
    rpc.mockResolvedValueOnce({ data: null, error: { message: `TypeError: ${REST_REQUEST_TIMED_OUT}`, code: '' }, status: 0 });
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'uncertain' });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('refuses out-of-range days before dispatch and accepts both database bounds', async () => {
    const { port, rpc } = fixture();
    for (const occurredOn of ['1999-12-31', '2101-01-01']) {
      expect(await addMemberCaseUpdate(port, { ...note, occurredOn })).toEqual({ kind: 'refused', reason: 'invalid' });
    }
    expect(rpc).not.toHaveBeenCalled();
    for (const occurredOn of ['2000-01-01', '2100-12-31']) {
      expect(await addMemberCaseUpdate(port, { ...note, occurredOn })).toEqual({ kind: 'confirmed', verified: true });
      expect(rpc.mock.lastCall?.[1]).toMatchObject({ p_occurred_on: occurredOn });
    }
  });

  it.each([
    [400, '23514', { kind: 'refused', reason: 'invalid' }],
    [400, 'P0001', { kind: 'refused', reason: 'invalid' }],
    [502, '23514', { kind: 'uncertain' }],
    [400, undefined, { kind: 'uncertain' }],
  ])('requires a known validation refusal before treating a note as unsaved (%s, %s)', async (status, code, outcome) => {
    const { port, rpc } = fixture();
    rpc.mockResolvedValueOnce({ status, error: { code }, data: null });
    expect(await addMemberCaseUpdate(port, note)).toEqual(outcome);
  });

  it('distinguishes a server refusal from no answer, including during transient post-write session loss', async () => {
    const { port, rpc, readSession } = fixture();
    readSession.mockResolvedValueOnce(session(first)).mockResolvedValueOnce(session(first)).mockRejectedValueOnce(new Error('Session store busy'));
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' }, status: 403 });
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'refused', reason: 'access' });

    readSession.mockResolvedValueOnce(session(first)).mockResolvedValueOnce(session(first)).mockRejectedValueOnce(new Error('Session store busy'));
    rpc.mockRejectedValueOnce(new Error('No reply'));
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'uncertain' });

    readSession.mockResolvedValueOnce(session(first)).mockResolvedValueOnce(session(first)).mockRejectedValueOnce(new Error('Session store busy'));
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'confirmed', verified: false });
  });

  it('fails closed before dispatch with no readable sid or when the same actor has a new login', async () => {
    const { port, rpc, readSession } = fixture();
    readSession.mockResolvedValueOnce(session(null)).mockResolvedValueOnce(session(replacement));
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'refused', reason: 'verify' });
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'stale', dispatched: false, replaced: true });
    expect(rpc).not.toHaveBeenCalled();
    expect(await addMemberCaseUpdate({ ...port, scope: { ...port.scope, sessionID: null } }, note)).toEqual({ kind: 'refused', reason: 'verify' });
    expect(readSession).toHaveBeenCalledTimes(2);
  });

  it.each([
    { next: session(replacement), replacement: true },
    { next: session(null), replacement: false },
    { next: { ...session(first), expires_at: 1 }, replacement: false },
    { next: null, replacement: false },
  ])('checks the active, fresh login after the issue and membership reads', async ({ next, replacement }) => {
    const { port, rpc, fetch, query, readSession, memberships } = fixture();
    memberships.mockImplementationOnce(async () => {
      if (next) readSession.mockResolvedValueOnce(next);
      else readSession.mockRejectedValueOnce(new Error('Session store busy'));
      return membership;
    });
    expect(await submitMemberRetaliationReport(port, report, reportID)).toEqual(replacement
      ? { kind: 'stale', dispatched: false, replaced: true }
      : { kind: 'refused', reason: 'verify' });
    expect(query.maybeSingle).toHaveBeenCalledOnce();
    expect(memberships).toHaveBeenCalledOnce();
    expect(readSession).toHaveBeenCalledTimes(2);
    expect(rpc).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not write to an issue outside the initiating organization or campaign', async () => {
    const { port, rpc, fetch, query } = fixture();
    query.maybeSingle.mockResolvedValue({ data: null, error: null, status: 200 });
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'refused', reason: 'access' });
    expect(await listMemberRetaliationReports(port)).toEqual({ kind: 'failed', reason: 'access' });
    expect(rpc).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(query.eq).toHaveBeenCalledWith('organization_id', 'org-a');
    expect(query.eq).toHaveBeenCalledWith('chapter_id', 'chapter-a');
  });

  it('drops completion on a known login replacement or unmount and does not publish an expired refresh', async () => {
    const { port, rpc, current, readSession, query } = fixture();
    readSession.mockResolvedValueOnce(session(first)).mockResolvedValueOnce(session(first)).mockResolvedValueOnce(session(replacement));
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'stale', dispatched: true, replaced: true });
    const published = vi.fn(() => true);
    expect(await memberCaseRefresh(port, published)).toBe(true);
    expect(query.eq).toHaveBeenCalledWith('organization_id', 'org-a');
    expect(query.eq).toHaveBeenCalledWith('chapter_id', 'chapter-a');
    query.maybeSingle.mockImplementationOnce(async () => {
      current.mockReturnValue(false);
      return { data: { id: 'case-a', member_case_updates: [] }, error: null };
    });
    expect(await memberCaseRefresh(port, published)).toBe(false);
    expect(published).toHaveBeenCalledOnce();
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'stale', dispatched: false });

    current.mockReturnValue(true);
    rpc.mockImplementationOnce(async () => { current.mockReturnValue(false); return receipt; });
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'confirmed', verified: false });
  });

  it('does not dispatch either kind of private write in practice mode', async () => {
    const { port, rpc, fetch, readSession } = fixture();
    port.scope.practice = true;
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'practice' });
    expect(await submitMemberRetaliationReport(port, report, reportID)).toEqual({ kind: 'practice' });
    expect(await withdrawMemberRetaliationReport(port, { reportID, reason: 'I changed my mind' })).toEqual({ kind: 'practice' });
    expect(rpc).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(readSession).not.toHaveBeenCalled();
  });

  it.each(['refresh', 'timeout'])('blocks a pending campaign switch and verifies live membership after its %s release', async (release) => {
    vi.useFakeTimers();
    const { port, rpc, fetch, memberships } = fixture();
    syncResumeDraftContext({ mode: 'authenticated', session: session(first), sessionID: first, organizationID: 'org-a',
      chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }] });
    beginResumeDraftChapterSwitch(actorID, first);
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'stale', dispatched: false });
    expect(await submitMemberRetaliationReport(port, report, reportID)).toEqual({ kind: 'stale', dispatched: false });
    expect(await withdrawMemberRetaliationReport(port, { reportID, reason: 'Wrong campaign' })).toEqual({ kind: 'stale', dispatched: false });
    if (release === 'refresh') captureResumeDraftChapterSwitches(actorID, first)();
    else await vi.advanceTimersByTimeAsync(CHAPTER_SWITCH_HOLD_MS);
    // The old case row still answers as owned, but its chapter is no longer selected.
    memberships.mockResolvedValue({ ...membership, data: [{ chapterId: 'chapter-b', organizationId: 'org-a', selected: true }] });
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'refused', reason: 'access' });
    expect(await submitMemberRetaliationReport(port, report, reportID)).toEqual({ kind: 'refused', reason: 'access' });
    expect(rpc).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('invalidates preflight and completion when a login starts a switch, even if its hold has ended', async () => {
    const { port, rpc, memberships } = fixture();
    syncResumeDraftContext({ mode: 'authenticated', session: session(first), sessionID: first, organizationID: 'org-a',
      chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }] });
    memberships.mockImplementationOnce(async () => { beginResumeDraftChapterSwitch(actorID, first)(); return membership; });
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'stale', dispatched: false });
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockImplementationOnce(async () => { beginResumeDraftChapterSwitch(actorID, first)(); return receipt; });
    expect(await addMemberCaseUpdate(port, note)).toEqual({ kind: 'confirmed', verified: false });
  });

  it('merges a refreshed note without dropping existing staff updates or duplicating an existing note', async () => {
    const { port, query } = fixture();
    const staff = { id: 'staff', caseID: 'case-a', body: 'Staff finished their review.', createdAt: '2026-12-16T00:00:00Z' };
    const oldNote = { id: 'own', caseID: 'case-a', body: 'My note.', createdAt: '2026-12-17T00:00:00Z', occurredOn: null };
    const newNote = { id: 'new', caseID: 'case-a', body: 'My follow-up.', createdAt: '2026-12-18T00:00:00Z', occurredOn: '2024-02-29' };
    let timeline = [staff, oldNote];
    query.maybeSingle.mockResolvedValueOnce({ data: { id: 'case-a', member_case_updates: [oldNote, newNote].map(
      item => ({ id: item.id, body: item.body, created_at: item.createdAt, occurred_on: item.occurredOn }),
    ) }, error: null });
    expect(await memberCaseRefresh(port, updates => {
      timeline = reconcileMemberCaseUpdates(timeline, updates);
      return true;
    })).toBe(true);
    expect(query.select).toHaveBeenCalledWith('id,member_case_updates(id,body,created_at,occurred_on)');
    expect(timeline).toEqual([staff, oldNote, newNote]);
  });

  it('keeps note limits in code points and uses trimmed UTF-16 lengths for sealed report fields', () => {
    expect(noteProblem({ ...note, body: '😀'.repeat(4000) })).toBeNull();
    expect(noteProblem({ ...note, body: '😀'.repeat(4001) })).toBe('body');
    expect(retaliationProblem({ ...report, managementPerson: ` ${'😀'.repeat(100)} ` })).toBeNull();
    expect(retaliationProblem({ ...report, managementPerson: '😀'.repeat(101) })).toBe('managementPerson');
    expect(retaliationProblem({ ...report, protectedActivity: '😀'.repeat(3) })).toBe('protectedActivity');
    expect(retaliationProblem({ ...report, protectedActivity: '😀'.repeat(4) })).toBeNull();
    expect(withdrawalProblem({ reportID, reason: '😀'.repeat(500) })).toBe(false);
    expect(withdrawalProblem({ reportID, reason: '😀'.repeat(501) })).toBe(true);
  });
});

describe('retaliation goes through the sealed endpoint', () => {
  it('reads all cursor pages, excludes reports that are not the worker’s, and omits identifiers from visible text', async () => {
    const { port, fetch } = fixture();
    const cursor = { id: reportID, createdAt: '2026-12-17T04:00:00.123456Z' };
    fetch.mockResolvedValueOnce(response({ data: { reports: [{ ...row, adverse_action: `Shift changed ${reportID}` }], nextCursor: cursor } }));
    fetch.mockResolvedValueOnce(response({ data: { reports: [{ ...row, reporter_user_id: 'another-member' }], nextCursor: null } }));
    const result = await listMemberRetaliationReports(port);
    expect(result).toEqual({ kind: 'read', value: [expect.objectContaining({ id: reportID, adverseAction: 'Shift changed …' })] });
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [url, request] of fetch.mock.calls) {
      expect(url).toBe('https://app.unionground.example/api/sensitive-content');
      expect(request?.method).toBe('POST');
    }
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({ operation: 'list_retaliation', args: { caseId: 'case-a', cursor } });
  });

  it('uses the retained attempt key for submit and confirms withdrawal only from the corresponding receipt', async () => {
    const { port, fetch } = fixture();
    fetch.mockResolvedValueOnce(response({ data: row }));
    fetch.mockResolvedValueOnce(response({ error: 'retaliation-write-refused' }, 403));
    fetch.mockResolvedValueOnce(response({ data: { ...row, status: 'withdrawn' } }));
    expect(await submitMemberRetaliationReport(port, report, reportID)).toEqual({ kind: 'confirmed', verified: true });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      operation: 'casework_submit_retaliation_report',
      args: { p_case_id: 'case-a', p_incident_at: report.incidentAt, p_management_person: report.managementPerson,
        p_protected_activity: report.protectedActivity, p_adverse_action: report.adverseAction, p_requested_support: null, p_idempotency_key: reportID },
    });
    const draft = { reportID, reason: 'I changed my mind' };
    expect(await withdrawMemberRetaliationReport(port, draft)).toEqual({ kind: 'refused', reason: 'access' });
    expect(await withdrawMemberRetaliationReport(port, draft)).toEqual({ kind: 'confirmed', verified: true });
    expect(JSON.parse(String(fetch.mock.calls[2]?.[1]?.body))).toEqual({
      operation: 'casework_withdraw_retaliation_report', args: { p_report_id: reportID, p_reason: draft.reason },
    });
  });

  // Record 15119 (from #15068): a retaliation report waits for its answer with
  // no read deadline, like a case update. One answered after the deadline is
  // confirmed and sent once, never reported as uncertain.
  it('confirms a retaliation report whose answer comes after the read deadline, sent once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { port, fetch } = fixture();
    const answer = Promise.withResolvers<Response>();
    fetch.mockReturnValueOnce(answer.promise);
    const result = submitMemberRetaliationReport(port, report, reportID);
    await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1_000);
    answer.resolve(response({ data: row }));
    expect(await result).toEqual({ kind: 'confirmed', verified: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  // Record 15140: the sealed endpoint's own fetch gets the same bound as the
  // session fetch. A submit or withdrawal that never answers (even when the
  // transport ignores abort) ends uncertain at the bound, sent once, aborted.
  it.each<'submit' | 'withdraw'>(['submit', 'withdraw'])('ends a %s that never answers at the request bound as uncertain', async (action) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { port, fetch } = fixture();
    let signal: AbortSignal | null | undefined;
    fetch.mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => { signal = init?.signal; return new Promise<Response>(() => undefined); });
    const result = action === 'submit'
      ? submitMemberRetaliationReport(port, report, reportID)
      : withdrawMemberRetaliationReport(port, { reportID, reason: 'I changed my mind' });
    await vi.advanceTimersByTimeAsync(REST_REQUEST_BOUND_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ kind: 'uncertain' });
    expect(signal?.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('dispatches with the rotated token on the same login and keeps the receipt if the completion check cannot answer', async () => {
    const { port, fetch, readSession, memberships } = fixture();
    const rotated = session(first, 2);
    memberships.mockImplementationOnce(async () => {
      readSession.mockResolvedValueOnce(rotated).mockRejectedValueOnce(new Error('Session store busy'));
      return membership;
    });
    fetch.mockResolvedValueOnce(response({ data: row }));
    expect(await submitMemberRetaliationReport(port, report, reportID)).toEqual({ kind: 'confirmed', verified: false });
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('authorization')).toBe(`Bearer ${rotated.access_token}`);
  });

  it.each([502, 503, 504, 403, 418])('keeps a write unconfirmed for an ambiguous HTTP %i response', async status => {
    const { port, fetch } = fixture();
    fetch.mockResolvedValueOnce(response({ error: 'sensitive-data-write-refused' }, status));
    expect(await submitMemberRetaliationReport(port, report, reportID)).toEqual({ kind: 'uncertain' });
    fetch.mockResolvedValueOnce(new Response(null, { status }));
    expect(await submitMemberRetaliationReport(port, report, reportID)).toEqual({ kind: 'uncertain' });
  });

  it('shows neither rows nor a mutation outcome when scope is retired during the request', async () => {
    const { port, fetch, current } = fixture();
    fetch.mockImplementationOnce(async () => { current.mockReturnValue(false); return response({ data: { reports: [row], nextCursor: null } }); });
    expect(await listMemberRetaliationReports(port)).toEqual({ kind: 'stale' });
    current.mockReturnValue(true);
    fetch.mockImplementationOnce(async () => { current.mockReturnValue(false); return response({ data: row }); });
    expect(await submitMemberRetaliationReport(port, report, reportID)).toEqual({ kind: 'confirmed', verified: false });
  });
});

// The sealed endpoint is not behind the client that notices refusals by itself (lib/accessDoubt.ts).
describe('a sealed report that is refused', () => {
  it.each([[403, { error: 'not-authorized' }, 1], [400, { error: 'invalid-input' }, 1], [503, {}, 0], [200, { data: null }, 0]] as [number, object, number][])('raises the doubt about the issue only for an answer that says no (%i)', async (status, body, times) => {
    const doubts = vi.fn<() => void>();
    const stop = onAccessDoubted(doubts);
    const { port, fetch } = fixture();
    fetch.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
    await submitMemberRetaliationReport(port, report, reportID);
    await withdrawMemberRetaliationReport(port, { reportID, reason: 'Sent by mistake' });
    stop();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(doubts).toHaveBeenCalledTimes(times * 2);
  });
});
