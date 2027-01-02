import { describe, expect, it, vi } from 'vitest';

import { createSessionBoundWriter } from '../../../../src/lib/sessionBoundWriter.js';
import { EMPTY_MEMBER_CASE_DRAFT, fileMemberCase, type MemberCaseFilingClient } from './memberCaseFiling';

const caseId = '40404040-4444-4444-8444-404040404040';
const selected = { selected: true, chapterId: 'chapter-a', organizationId: 'org-a' };
const scope = { userId: 'member-a', chapterId: 'chapter-a', organizationId: 'org-a' };
const draft = { ...EMPTY_MEMBER_CASE_DRAFT, title: ' Shift change ', description: ' What happened ', caseType: 'Scheduling', incidentDate: '2026-12-12', filingStatus: 'informal' as const };

type Response = { data: unknown; error?: { code: string; details?: string; message?: string }; status?: number };
function setup(write: Response = { data: { chapterId: scope.chapterId, caseId, reference: 'GR-2026-04242' } }, read: Response = { data: [selected] }) {
  const rpc = vi.fn(async (name: string, _args?: unknown) => name === 'get_my_chapter_memberships' ? read : write);
  const client = vi.fn(async () => ({ rpc }));
  return { rpc, client, context: { scope, practice: false, isCurrent: vi.fn(() => true), client, sessionUnavailable: vi.fn(async () => false) } };
}

describe('native worker issue filing', () => {
  it('reads the selected membership using the same client and sends the chapter-bound self-filing arguments once', async () => {
    const { rpc, context } = setup();
    expect(await fileMemberCase(context, draft)).toEqual({ kind: 'confirmed', receipt: { caseId, caseNumber: 'GR-2026-04242' } });
    expect(rpc.mock.calls).toEqual([
      ['get_my_chapter_memberships'],
      ['open_member_case', {
        p_member_id: null, p_expected_chapter_id: scope.chapterId, p_acting_role: 'member', p_title: 'Shift change', p_case_type: 'Scheduling', p_articles: '', p_deadline: null,
        p_description: 'What happened', p_incident_date: '2026-12-12', p_remedy_sought: null, p_filing_status: 'informal', p_assign_self: false,
      }],
    ]);
  });

  it('does not fall back to an unscoped write after a switch between preflight and filing', async () => {
    const { rpc, context } = setup({ data: null, status: 409, error: { code: 'PT409', details: 'case_chapter_changed' } });
    expect(await fileMemberCase(context, draft)).toEqual({ kind: 'refused', reason: 'scope' });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    { data: { caseId, chapterId: 'chapter-b' } }, { data: { caseId } },
    { data: null, status: 200 }, { data: null, status: 204 }, { data: null, status: 404 },
    { data: { case_id: '', case_number: 'GR-2026-01234' } },
    { data: { case_id: 'not-a-case-id' } },
    { data: null, status: 504, error: { code: '42501' } },
  ])('does not confirm an ambiguous answer (%o)', async (answer) => {
    const { context, rpc } = setup(answer);
    expect(await fileMemberCase(context, draft)).toEqual({ kind: 'unconfirmed' });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('keeps a slow write pending past the read deadline and accepts its eventual receipt once', async () => {
    vi.useFakeTimers();
    try {
      const { context, rpc } = setup();
      const answer = Promise.withResolvers<Response>();
      rpc.mockResolvedValueOnce({ data: [selected] }).mockImplementationOnce(() => answer.promise);
      const settled = vi.fn();
      const write = fileMemberCase(context, draft).then(settled);
      await vi.advanceTimersByTimeAsync(25_000);
      expect(settled).not.toHaveBeenCalled();
      answer.resolve({ data: { caseId, chapterId: scope.chapterId } });
      await write;
      expect(settled).toHaveBeenCalledWith({ kind: 'confirmed', receipt: { caseId, caseNumber: null } });
      expect(rpc).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [{ data: null, status: 400, error: { code: '22023', message: 'invalid case type' } }, 'type'],
    [{ data: null, status: 403, error: { code: '42501' } }, 'access'],
    [{ data: null, status: 404, error: { code: 'PGRST202' } }, 'unavailable'],
  ] as const)('names coded refusals and does not retry (%o)', async (answer, reason) => {
    const { context, rpc } = setup(answer);
    expect(await fileMemberCase(context, draft)).toEqual({ kind: 'refused', reason });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ data: null, error: { code: '42501' } }, 'membership'],
    [{ data: [{ ...selected, organizationId: '' }] }, 'scope'],
    [{ data: [{ ...selected, chapterId: 'chapter-b' }] }, 'scope'],
    [{ data: [] }, 'scope'],
    [{ data: [selected, { ...selected, chapterId: 'chapter-b' }] }, 'scope'],
  ] as const)('never sends issue details after an unusable membership read (%o)', async (read, reason) => {
    const { context, rpc } = setup(undefined, read);
    expect(await fileMemberCase(context, draft)).toEqual({ kind: 'refused', reason });
    expect(rpc.mock.calls).toEqual([['get_my_chapter_memberships']]);
  });

  it.each([
    [{ kind: 'confirmed', receipt: { caseId, caseNumber: 'GR-2026-04242' } }, { data: { caseId, chapterId: scope.chapterId, reference: 'GR-2026-04242' }, status: 200 }],
    [{ kind: 'refused', reason: 'type' }, { data: null, status: 400, error: { code: '22023', message: 'invalid case type' } }],
    [{ kind: 'unconfirmed' }, { data: null, status: 0, error: { code: '', message: 'TypeError: Network request failed' } }],
  ] as const)('keeps the server’s answer to a filing already sent after the person moved on: %o', async (ended, answer) => {
    const { context, rpc } = setup(answer);
    rpc.mockImplementation(async (name: string) => {
      if (name === 'get_my_chapter_memberships') return { data: [selected] };
      context.isCurrent.mockReturnValue(false);
      return answer;
    });
    expect(await fileMemberCase(context, draft)).toEqual({ kind: 'retired', answer: ended });
  });

  it.each([
    ['no connection', { data: null, status: 0, error: { code: '', message: 'TypeError: Network request failed' } }],
    ['a gateway', { data: null, status: 503, error: { code: '' } }],
  ] as const)('blames the connection, not the membership, when the read before filing meets %s', async (_name, read) => {
    const { context, rpc } = setup(undefined, read);
    expect(await fileMemberCase(context, draft)).toEqual({ kind: 'refused', reason: 'connection' });
    expect(rpc.mock.calls).toEqual([['get_my_chapter_memberships']]);
  });

  it.each([
    [new TypeError('Network request failed'), 'connection'],
    [Object.assign(new Error('offline'), { name: 'AuthRetryableFetchError' }), 'connection'],
    [new Error('The account changed.'), 'access'],
  ] as const)('tells a sign-in check that got no answer from one that refused (%s)', async (cause, reason) => {
    const { context, client, rpc } = setup();
    client.mockRejectedValue(cause);
    expect(await fileMemberCase(context, draft)).toEqual({ kind: 'refused', reason });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each<[string, () => unknown, 'connection' | 'access']>([
    ['no connection', () => ({ data: { session: null }, error: { name: 'AuthRetryableFetchError', status: 0 } }), 'connection'],
    ['another person', () => ({ data: { session: { access_token: 't', user: { id: 'member-b' } } }, error: null }), 'access'],
  ])('reads the real writer’s refusal for what it is: %s', async (_name, answer, reason) => {
    const { context, rpc } = setup();
    const writer = createSessionBoundWriter({
      session: { access_token: 't', user: { id: scope.userId } }, sharedClient: { auth: { getSession: async () => answer() } }, createSessionClient: () => ({ rpc }),
    }) as { client(): Promise<MemberCaseFilingClient>; check(): Promise<string> };
    expect(await fileMemberCase({
      ...context, client: () => writer.client(), sessionUnavailable: async () => await writer.check() === 'unavailable',
    }, draft)).toEqual({ kind: 'refused', reason });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('requires an actor and starts no network work for practice', async () => {
    const { context, client } = setup();
    expect(await fileMemberCase({ ...context, scope: { ...scope, userId: '' } }, draft)).toEqual({ kind: 'refused', reason: 'scope' });
    expect(await fileMemberCase({ ...context, scope: null, practice: true }, draft)).toEqual({ kind: 'practice' });
    expect(client).not.toHaveBeenCalled();
  });

  it('retires a late preflight or receipt from a scope that has changed', async () => {
    for (const phase of ['get_my_chapter_memberships', 'open_member_case']) {
      const { context, rpc } = setup();
      rpc.mockImplementation(async (name: string) => {
        if (name === phase) context.isCurrent.mockReturnValue(false);
        return { data: name === 'get_my_chapter_memberships' ? [selected] : { case_id: caseId } };
      });
      expect(await fileMemberCase(context, draft)).toEqual({
        kind: 'retired', answer: phase === 'open_member_case' ? { kind: 'unconfirmed' } : null,
      });
      expect(rpc).toHaveBeenCalledTimes(phase === 'get_my_chapter_memberships' ? 1 : 2);
    }
  });
});
