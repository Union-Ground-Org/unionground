import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';

const backend = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  auth: { getSession: vi.fn(), setSession: vi.fn(), dispose: vi.fn(), updateUser: vi.fn(), mfa: { getAuthenticatorAssuranceLevel: vi.fn() } },
}));

vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {
  releaseEnvironment: 'development', shareRecoveryTestHook: true,
  supabaseUrl: 'https://unionground-sample.supabase.co',
} } } }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => backend,
  processLock: vi.fn(),
}));
vi.mock('../lib/config', () => ({
  mobileConfig: {
    backendConfigured: true,
    supabaseUrl: 'https://example.supabase.co',
    supabasePublishableKey: 'publishable-test-key',
  },
}));
vi.mock('../lib/secureSessionStorage', () => ({
  createBackendScopedSessionStorage: () => ({}),
}));

import { mobileConfig } from '../lib/config';
import { createAccountSessionIdentity } from '../lib/accountSessionIdentity';
import { nativeRequestIdFetch } from './requestIdFetch';
import { nativeTroubleshootingTrail, noteNativeScreen, setNativeTroubleshootingCapture } from './troubleshootingCapture';
import { captureSessionWriter, getSupabaseClient, loadDashboard, loadEarlierMemberCases, loadMobileBallots, loadMobileOperationsAudit, loadMobileSmsPreference, normalizeMobileSmsPhone, setMobileSmsConsent, updateSignedInPassword, sessionNeedsMfa } from './supabase';
import { loadLiveSearchIndex } from './memberSearch';
import { loadMobileOfficerRemovalDetails } from './governance';
import { NEW_PASSWORD_MIN } from '../../../../src/lib/passwordPolicy.js';
import { dashboardMetrics } from '../models/member';
import { rankWhatMattersNow } from '../lib/whatMattersShared';
import type { ShareRecoveryTestControl } from './shareRecoveryTestHook';
import { refreshMemberCaseProjections } from './supabase';

type Call = [string, ...unknown[]];
const accountSession = { access_token: `e30.${btoa(JSON.stringify({ sub: 'member-a', session_id: '5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10' }))}.sig0`, user: { id: 'member-a' } } as Session;
beforeEach(() => {
  backend.auth.getSession.mockResolvedValue({ data: { session: accountSession }, error: null });
  backend.auth.setSession.mockResolvedValue({ data: { session: accountSession }, error: null });
});

it.each(['refresh', 'replacement', 'before layout', 'during read', 'during SDK wait', 'disabled'])('checks native error ownership: %s', async phase => {
  const identity = createAccountSessionIdentity();
  const login = '5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';
  const token = (session_id: string) => `e30.${btoa(JSON.stringify({ session_id, rotation: 2 }))}.sig1`;
  const next = { ...accountSession, access_token: token(phase === 'refresh' ? login : '11111111-1111-4111-8111-111111111111') };
  identity.current = { userID: accountSession.user.id, accessToken: accountSession.access_token, refreshToken: 'fixture' };
  const change = () => { identity.current = { userID: next.user.id, accessToken: next.access_token, refreshToken: 'new' }; };
  getSupabaseClient();
  noteNativeScreen('p.cases', phase, { userID: accountSession.user.id, sessionID: login, current: identity.captureGuard(accountSession.user.id) });
  setNativeTroubleshootingCapture(true);
  backend.rpc.mockClear();
  const sent = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
  const dispatch = (signal?: AbortSignal) => {
    if (phase === 'during SDK wait') change();
    return nativeRequestIdFetch(sent)('https://example.invalid/rest/v1/rpc/record_client_error', { signal });
  };
  backend.rpc.mockImplementation(() => ({
    abortSignal: dispatch,
    then: (resolve: (value: Response) => void, reject: (error: unknown) => void) => dispatch().then(resolve, reject),
  }));
  backend.auth.getSession.mockImplementation(async () => {
    if (phase === 'during read') change();
    if (phase === 'disabled') setNativeTroubleshootingCapture(false);
    return { data: { session: phase === 'replacement' || phase === 'refresh' ? next : accountSession }, error: null };
  });
  try {
    let finish!: (response: Response) => void;
    const result = nativeRequestIdFetch(() => new Promise<Response>(done => { finish = done; }))('https://example.invalid/rest/v1/rpc/' + phase.replaceAll(' ', '_'));
    if (phase === 'refresh' || phase === 'before layout') change();
    finish(new Response(null, { status: 503 }));
    await result;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(backend.rpc).toHaveBeenCalledTimes(phase === 'refresh' || phase === 'during SDK wait' ? 1 : 0);
    expect(sent).toHaveBeenCalledTimes(phase === 'refresh' ? 1 : 0);
    expect(nativeTroubleshootingTrail.snapshot().map(step => step.kind)).toEqual(phase === 'before layout' ? ['screen'] : ['screen', 'request-failed']);
    if (phase === 'refresh') {
      const args: { p_report: { request?: string } } | undefined = backend.rpc.mock.calls[0]?.[1];
      const report = args?.p_report;
      expect(report?.request).toBe(nativeTroubleshootingTrail.snapshot().at(-1)?.request);
      const reportID = new Headers(sent.mock.calls[0]?.[1]?.headers).get('x-ug-request-id');
      expect(reportID).toBeTruthy();
      expect(reportID).not.toBe(report?.request);
      expect(JSON.stringify(report)).not.toContain(login);
    }
  } finally {
    setNativeTroubleshootingCapture(false);
    backend.rpc.mockReset();
  }
});

it('preserves each vote campaign scope for access labels without inferring one on legacy rows', async () => {
  const calls: Call[] = [];
  backend.from.mockImplementation((table: string) => recordingQuery(calls, table === 'member_ballots' ? [
    { id: 'chapter', title: 'Campaign vote', closes_at: '2099-01-01', chapter_id: 'north' },
    { id: 'union', title: 'Union vote', closes_at: '2099-01-01', chapter_id: null },
    { id: 'legacy', title: 'Legacy vote', closes_at: '2099-01-01' },
  ] : []));
  expect((await loadMobileBallots()).map(({ id, chapterId }) => ({ id, chapterId }))).toEqual([
    { id: 'chapter', chapterId: 'north' }, { id: 'union', chapterId: null }, { id: 'legacy', chapterId: null },
  ]);
  expect(calls.some(([method, columns]) => method === 'select' && typeof columns === 'string' && columns.split(',').includes('chapter_id'))).toBe(true);
});

it('continues organization audit history with the ledger timestamp and row ID', async () => {
  const occurredAt = '2026-07-04 02:15:00.123456+00';
  const events = Array.from({ length: 50 }, (_, index) => ({
    id: `audit-${index}`, domain: 'privacy', eventType: 'message.react', occurredAt,
  }));
  backend.rpc.mockClear().mockResolvedValueOnce({ data: events, error: null })
    .mockResolvedValueOnce({ data: [], error: null });
  const first = await loadMobileOperationsAudit();
  expect(first.events).toHaveLength(50);
  expect(first.nextCursor).toEqual({ id: 'audit-49', occurredAt });
  expect(await loadMobileOperationsAudit(first.nextCursor)).toEqual({ events: [], nextCursor: null });
  expect(backend.rpc).toHaveBeenNthCalledWith(1, 'list_organization_audit_ledger', {
    p_limit: 50, p_before: null, p_before_id: null, p_domain: null, p_action: null,
  });
  expect(backend.rpc).toHaveBeenNthCalledWith(2, 'list_organization_audit_ledger', {
    p_limit: 50, p_before: occurredAt, p_before_id: 'audit-49', p_domain: null, p_action: null,
  });
});

it('pages only the worker’s own issues across a shared update timestamp', async () => {
  const updatedAt = '2025-12-16T09:00:00.123456Z';
  const rows = Array.from({ length: 51 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(51 - index).padStart(12, '0')}`,
    user_id: 'member-a', reference: `GR-2025-${index}`, title: 'Older issue',
    case_type: 'General', step: 'Intake', status: 'resolved', deadline: null, updated_at: updatedAt,
  }));
  const calls: Call[] = [];
  backend.rpc.mockResolvedValue({ data: [], error: null });
  backend.from.mockReset()
    .mockImplementationOnce(() => recordingQuery(calls, rows))
    .mockImplementationOnce(() => recordingQuery(calls, [rows[50]]));
  const before = { id: '00000000-0000-4000-8000-000000000052', updatedAt };
  const first = await loadEarlierMemberCases('member-a', before);
  const after = { id: rows[49]!.id, updatedAt };
  expect(first.cases.map(({ id }) => id)).toEqual(rows.slice(0, 50).map(({ id }) => id));
  expect(first.earlierCursor).toEqual(after);
  const last = await loadEarlierMemberCases('member-a', after);
  expect(last.cases.map(({ id }) => id)).toEqual([rows[50]!.id]);
  expect(last.earlierCursor).toBeNull();
  expect(backend.from.mock.calls).toEqual([['member_cases'], ['member_cases']]);
  expect(calls.filter(([method]) => method === 'eq')).toEqual([['eq', 'user_id', 'member-a'], ['eq', 'user_id', 'member-a']]);
  expect(calls.filter(([method]) => method === 'or')).toEqual([before, after].map(({ id }) => {
    const time = JSON.stringify(updatedAt);
    return ['or', `updated_at.lt.${time},and(updated_at.eq.${time},id.lt.${JSON.stringify(id)})`];
  }));
  expect(calls.filter(([method]) => method === 'order')).toEqual([
    ['order', 'updated_at', { ascending: false }], ['order', 'id', { ascending: false }],
    ['order', 'updated_at', { ascending: false }], ['order', 'id', { ascending: false }],
  ]);
  expect(calls.filter(([method]) => method === 'limit')).toEqual([['limit', 51], ['limit', 51]]);
});

it('refreshes only owned projections for the requested issue IDs in bounded batches', async () => {
  const ids = Array.from({ length: 51 }, (_, index) => `case-${index}`);
  const calls: Call[] = [];
  backend.rpc.mockResolvedValue({ data: [], error: null });
  backend.from.mockReset().mockImplementation(() => recordingQuery(calls, []));
  await expect(refreshMemberCaseProjections('member-a', [...ids, ids[0]!])).resolves.toEqual([]);
  expect(backend.from.mock.calls).toEqual([['member_cases'], ['member_cases']]);
  expect(calls.filter(([method]) => method === 'eq')).toEqual([['eq', 'user_id', 'member-a'], ['eq', 'user_id', 'member-a']]);
  expect(calls.filter(([method]) => method === 'in')).toEqual([['in', 'id', ids.slice(0, 50)], ['in', 'id', ids.slice(50)]]);
  expect(calls.filter(([method]) => method === 'limit')).toEqual([['limit', 50], ['limit', 1]]);
});

// #16739: only the names of the steps failed; the cases and their dates are there.
it('says which own issues have a step whose name was not read, until a later read brings it', async () => {
  let answer: { data: unknown; error: unknown } = { data: null, error: { code: '57014', message: 'timeout' } };
  backend.rpc.mockImplementation((name: string) => Promise.resolve(name === 'casework_get_case_procedure' ? answer : { data: [], error: null }));
  backend.from.mockImplementation((table: string) => {
    const data = table === 'member_profiles' ? { id: 'member-a', language: 'en' }
      : table === 'member_cases' ? [
        { id: 'keyed', status: 'active', step: 'step_1', deadline: '2026-12-15' },
        { id: 'typed', status: 'active', step: 'Waiting on HR', deadline: null },
      ] : [];
    const query = Object.assign(Promise.resolve({ data, error: null }), {
      select: () => query, eq: () => query, in: () => query, order: () => query,
      limit: () => query, gte: () => query, single: () => query, range: () => Promise.resolve({ data: [], error: null }),
    });
    return query;
  });
  const unread = await loadDashboard('member-a');
  expect(unread.cases[0]).toMatchObject({ id: 'keyed', deadline: '2026-12-15', stepNameUnavailable: true });
  expect(unread.cases[1]).not.toHaveProperty('stepNameUnavailable');
  answer = { data: { steps: [{ key: 'step_1', label: 'Meet the director' }] }, error: null };
  const read = await loadDashboard('member-a');
  expect(read.cases[0]).toMatchObject({ id: 'keyed', stepLabel: 'Meet the director' });
  expect(read.cases[0]).not.toHaveProperty('stepNameUnavailable');
});

it('requests the Spanish vote title and options and preserves option order and receipts', async () => {
  const calls: Call[] = [];
  backend.from.mockImplementation((table: string) => recordingQuery(calls, table === 'member_ballots' ? [
    {
      id: 'ballot', title: 'Meeting times', title_es: 'Horarios de reunión', closes_at: '2099-01-01',
      member_ballot_options: [
        { id: 'evening', label: 'Evening', label_es: ' ', order_index: 2 },
        { id: 'morning', label: 'Morning', label_es: 'Mañana', order_index: 1 },
      ],
    },
  ] : [{ ballot_id: 'ballot', receipt_code: 'TEST-RECEIPT' }]));

  expect(await loadMobileBallots()).toMatchObject([{
    id: 'ballot', title: 'Meeting times', titleEs: 'Horarios de reunión', receiptCode: 'TEST-RECEIPT',
    options: [
      { id: 'morning', label: 'Morning', labelEs: 'Mañana', orderIndex: 1 },
      { id: 'evening', label: 'Evening', labelEs: null, orderIndex: 2 },
    ],
  }]);
  expect(calls).toContainEqual([
      'select', 'id,title,title_es,closes_at,closed_at,active,campaign_state,chapter_id,max_selections,member_ballot_options(id,label,label_es,order_index)',
  ]);
});

it('keeps the same vote history and status in Votes and Search', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-29T12:00:00.000Z'));
  const formCalls: Call[] = [];
  backend.from.mockImplementation((table: string) => recordingQuery(table === 'member_forms' ? formCalls : [], table === 'member_ballots' ? [
    { id: 'old', title: 'Old', closes_at: '2026-10-01T12:00:00.000Z', closed_at: '2026-10-01T12:00:00.000Z', active: false },
    { id: 'recent', title: 'Recent', closes_at: '2026-11-20T12:00:00.000Z', closed_at: '2026-11-20T12:00:00.000Z', active: false },
    { id: 'voted', title: 'Voted', closes_at: '2026-01-01T12:00:00.000Z', closed_at: '2026-01-01T12:00:00.000Z', active: false },
  ] : table === 'member_ballot_receipts' ? [{ ballot_id: 'voted', receipt_code: 'R-1' }] : []));
  await expect(loadMobileBallots()).resolves.toMatchObject([
    { id: 'recent', closed: true }, { id: 'voted', closed: true, receiptCode: 'R-1' },
  ]);
  const search = await loadLiveSearchIndex();
  expect(search.unavailable).toEqual([]);
  // #8477: the forms read leaves archived drafts out, and the mock answers it.
  expect(formCalls).toContainEqual(['neq', 'status', 'archived']);
  expect(search.rows.map(({ id, ballot }) => [id, ballot?.closed])).toEqual([
    ['ballots:recent', true], ['ballots:voted', true],
  ]);
  vi.useRealTimers();
});

it('reaches demo votes and their receipts beyond the first page', async () => {
  const early = Array.from({ length: 100 }, (_, index) => ({
    id: 'open-' + index, title: 'Open', closes_at: '2099-01-01',
  }));
  const olderBallot = { id: 'older', title: 'Older', closes_at: new Date(Date.now() - 200 * 86_400_000).toISOString(), active: false };
  const oldReceipt = { id: 'receipt', title: 'Voted', closes_at: '2020-01-01', active: false };
  const outside = { id: 'outside', title: 'Outside history', closes_at: '2020-01-01', active: false };
  const receipts = early.map((row) => ({ ballot_id: row.id, receipt_code: 'TEST-' + row.id }));
  backend.from.mockImplementation((table: string) => {
    const rows = table === 'member_ballots'
      ? [...early, olderBallot, oldReceipt, outside]
      : [...receipts, { ballot_id: 'receipt', receipt_code: 'TEST-OLDER' }];
    return Object.assign(recordingQuery([], rows.slice(0, 100)), {
      range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
    });
  });
  // The same product client factory resolves to the configured test backend.
  const client = getSupabaseClient();
  if (!client) throw new Error('The mocked mobile client is unavailable.');
  const isCurrent = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const archive = { client: async () => client, isCurrent };
  const rows = await loadMobileBallots(archive);
  expect(rows.slice(100)).toMatchObject([
    { id: 'older', closed: true, receiptCode: null },
    { id: 'receipt', closed: true, receiptCode: 'TEST-OLDER' },
  ]);
  await expect(loadMobileBallots(archive)).rejects.toThrow('The vote history changed accounts.');
});

it.each([
  ['2026-12-01T17:00:00Z', '2025-12-01T05:00:00Z'],
  ['2028-02-29T17:00:00Z', '2027-02-28T05:00:00Z'],
])('includes the entire SAMPLE anniversary day at %s', async (now, midnight) => {
  const client = getSupabaseClient();
  if (!client) throw new Error('The mocked mobile client is unavailable.');
  const base = { title: 'Closed vote', active: false, closes_at: midnight };
  const rows = [
    { ...base, id: 'prior-day', closed_at: new Date(Date.parse(midnight) - 1).toISOString() },
    { ...base, id: 'anniversary', closed_at: midnight },
  ];
  backend.from.mockImplementation((table: string) => Object.assign(recordingQuery([], []), {
    range: async () => ({ data: table === 'member_ballots' ? rows : [], error: null }),
  }));
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(now));
    const ballots = await loadMobileBallots({ client: async () => client, isCurrent: async () => true });
    expect(ballots.map((item) => item.id)).toEqual(['anniversary']);
  } finally {
    vi.useRealTimers();
  }
});

it('rejects incomplete demo removal details after an earlier page succeeds', async () => {
  const client = getSupabaseClient();
  if (!client) throw new Error('The mocked mobile client is unavailable.');
  const ids = Array.from({ length: 201 }, (_, index) => 'removal-' + index);
  const failure = new Error('Detail page unavailable');
  backend.rpc.mockClear()
    .mockResolvedValueOnce({ data: { items: [{ ballotId: ids[0], targetName: 'Casey Rivera' }] }, error: null })
    .mockResolvedValueOnce({ data: null, error: failure });

  await expect(loadMobileOfficerRemovalDetails(ids, {
    client: async () => client,
    isCurrent: async () => true,
  })).rejects.toBe(failure);
  expect(backend.rpc).toHaveBeenNthCalledWith(1, 'get_officer_removal_ballot_details', { p_ballot_ids: ids.slice(0, 200) });
  expect(backend.rpc).toHaveBeenNthCalledWith(2, 'get_officer_removal_ballot_details', { p_ballot_ids: ids.slice(200) });
});

describe('organization-required two-step', () => {
  it('blocks an unenrolled worker and keeps a satisfied session open', async () => {
    backend.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null });
    backend.rpc.mockResolvedValue({ data: { required: true, enrolled: false }, error: null });
    expect(await sessionNeedsMfa()).toBe(true);
    expect(backend.rpc).toHaveBeenCalledWith('get_my_mfa_requirement');
    backend.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal2', nextLevel: 'aal2' }, error: null });
    expect(await sessionNeedsMfa()).toBe(false);
  });
  it('tolerates only an additive RPC missing during rollout', async () => {
    backend.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null });
    backend.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    expect(await sessionNeedsMfa()).toBe(false);
    backend.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    await expect(sessionNeedsMfa()).rejects.toMatchObject({ code: '42501' });
  });
});

describe('SMS phone input', () => {
  const receipt = { activationStatus: 'active', publicMessage: '', consented: true, phoneLast4: '0123', updatedAt: null };
  beforeEach(() => backend.rpc.mockReset().mockResolvedValue({ data: receipt, error: null }));

  it.each(['+1 508 555 0123', '+1 (508) 555-0123', '+1.508.555.0123'])('saves formatted %s as a canonical number', async (input) => {
    expect(normalizeMobileSmsPhone(input)).toBe('+15085550123');
    await setMobileSmsConsent(input, true, captureSessionWriter(accountSession));
    expect(backend.rpc).toHaveBeenCalledWith('set_my_sms_consent', {
      p_phone_e164: '+15085550123', p_consented: true,
    });
  });

  it.each(['++1 508 555 0123', '+1 508/555/0123', '+1 508 555 ABCD', '5085550123', '+0123456789', '+1234567890123456'])('rejects malformed %s before the RPC', async (input) => {
    expect(normalizeMobileSmsPhone(input)).toBeNull();
    await expect(setMobileSmsConsent(input, true, captureSessionWriter(accountSession))).rejects.toThrow('SMS consent was not changed.');
    expect(backend.rpc).not.toHaveBeenCalled();
  });

  it('keeps opting out independent of the phone field', async () => {
    backend.rpc.mockResolvedValueOnce({ data: { ...receipt, consented: false }, error: null });
    await setMobileSmsConsent('not a number', false, captureSessionWriter(accountSession));
    expect(backend.rpc).toHaveBeenCalledWith('set_my_sms_consent', { p_phone_e164: null, p_consented: false });
  });

  it.each([
    ['gateway error', { data: null, error: { code: '', message: 'Bad Gateway' } }, 'unconfirmed'],
    ['absent receipt', { data: null, error: null }, 'unconfirmed'],
    ['unreadable receipt', { data: { consented: true }, error: null }, 'unconfirmed'],
    ['opposite receipt', { data: { ...receipt, consented: false }, error: null }, 'unconfirmed'],
    ['inactive campaign', { data: null, error: { code: '22023', message: 'sms is not active for this chapter' } }, 'chapterUnavailable'],
    ['invalid number', { data: null, error: { code: '22023', message: 'valid E.164 phone required' } }, 'invalidPhone'],
    ['unverified account', { data: null, error: { code: '42501', message: 'authentication required' } }, 'signIn'],
    ['expired sign-in', { data: null, error: { code: 'PGRST303' } }, 'signIn'],
    ['gateway sign-in refusal', { data: null, error: { message: 'Unauthorized' }, status: 401 }, 'signIn'],
    ['gateway outage carrying stale refusal text', { data: null, error: { code: '42501', message: 'authentication required' }, status: 503 }, 'unconfirmed'],
  ])('classifies %s without retrying the write', async (_kind, response, cause) => {
    backend.rpc.mockResolvedValueOnce(response);
    await expect(setMobileSmsConsent('+15085550123', true, captureSessionWriter(accountSession))).rejects.toMatchObject({ cause });
    expect(backend.rpc).toHaveBeenCalledTimes(1);
  });

  it('distinguishes a lost response from a failure before dispatch', async () => {
    backend.rpc.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(setMobileSmsConsent(null, false, captureSessionWriter(accountSession))).rejects.toMatchObject({ cause: 'unconfirmed' });
    backend.auth.getSession.mockRejectedValueOnce(new Error('Local session unavailable'));
    await expect(setMobileSmsConsent(null, false, captureSessionWriter(accountSession))).rejects.toMatchObject({ cause: 'notSent' });
    expect(backend.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    [0, { message: 'TypeError: Network request failed' }, 'connection'],
    [401, { message: 'JWT expired' }, 'signIn'],
    [403, { code: '42501', message: 'permission denied' }, 'access'],
    [429, { message: 'Too Many Requests' }, 'rateLimit'],
    [503, { code: '42501', message: 'permission denied' }, 'service'],
    [400, { message: 'Unrecognized response' }, 'unknown'],
  ])('keeps the status read failure cause for HTTP %s', async (status, error, cause) => {
    backend.rpc.mockResolvedValueOnce({ data: null, error, status });
    await expect(loadMobileSmsPreference()).rejects.toMatchObject({ cause });
    expect(backend.rpc).toHaveBeenCalledOnce();
  });

  it('requires a readable preference before a status refresh can confirm it', async () => {
    backend.rpc.mockResolvedValueOnce({ data: { activationStatus: 'active' }, error: null });
    await expect(loadMobileSmsPreference()).rejects.toThrow('SMS status could not be loaded.');
    await expect(loadMobileSmsPreference()).resolves.toEqual(receipt);
    expect(backend.rpc.mock.calls).toEqual([['get_my_sms_preference'], ['get_my_sms_preference']]);
  });
});

it('rejects passwords below the shared minimum before Auth and accepts its exact boundary', async () => {
  backend.auth.updateUser.mockReset().mockResolvedValue({ error: null });
  await expect(updateSignedInPassword('a'.repeat(NEW_PASSWORD_MIN - 1), 'old123', accountSession)).rejects.toThrow(`Use at least ${NEW_PASSWORD_MIN} characters.`);
  expect(backend.auth.updateUser).not.toHaveBeenCalled();
  await updateSignedInPassword('a'.repeat(NEW_PASSWORD_MIN), ' old123 ', accountSession);
  expect(backend.auth.updateUser).toHaveBeenNthCalledWith(1, { password: 'a'.repeat(NEW_PASSWORD_MIN), current_password: ' old123 ' });
  expect(backend.auth.updateUser).toHaveBeenNthCalledWith(2, { data: { union_ground_password_issued_at: null } });
});

it('rejects missing current-password proof before Auth', async () => {
  backend.auth.updateUser.mockReset();
  await expect(updateSignedInPassword('a'.repeat(NEW_PASSWORD_MIN), '')).rejects.toThrow('Enter your current password');
  expect(backend.auth.updateUser).not.toHaveBeenCalled();
});

it.each([
  ['current_password_required', 'Check your current password'],
  ['current_password_invalid', 'Check your current password'],
  ['current_password_mismatch', 'Check your current password'],
  ['reauthentication_needed', 'sign out, sign in again'],
  ['reauthentication_not_valid', 'sign out, sign in again'],
  ['unexpected_failure', 'could not be confirmed'],
])('handles %s without clearing the issued-password prompt', async (code, message) => {
  backend.auth.updateUser.mockReset().mockResolvedValue({ error: { code } });
  await expect(updateSignedInPassword('a'.repeat(NEW_PASSWORD_MIN), 'old123', accountSession)).rejects.toThrow(message);
  expect(backend.auth.updateUser).toHaveBeenCalledTimes(1);
});

type DashboardCountReply = { count: number | null; error: { code: string } | null };

function dashboardCount(table: string): DashboardCountReply {
  return { count: table === 'member_notifications' ? 209 : 206, error: null };
}

function mockDashboardRows(count: (table: string) => DashboardCountReply | Promise<DashboardCountReply>) {
  const stamp = '2026-10-11T12:00:00Z';
  backend.rpc.mockResolvedValue({ data: [], error: null });
  backend.from.mockImplementation((table: string) => {
    const data = table === 'member_profiles' ? { id: 'member-a', language: 'en' }
      : table === 'member_notifications' ? [{ id: 'unread', read_at: null }, { id: 'read', read_at: stamp }]
        : table === 'member_cases' ? [
          { id: 'open', status: 'active', deadline: null }, { id: 'closed', status: 'closed', deadline: null },
        ] : [];
    let countOnly = false;
    const query = {
      select: (_columns: string, options?: { head?: boolean }) => {
        countOnly = options?.head === true;
        return query;
      },
      eq: () => query, is: () => query, order: () => query,
      single: () => query, limit: () => query, range: () => query,
      gte: () => query, in: () => query,
      then: (
        resolve: (result: { data: unknown; count?: number | null; error: DashboardCountReply['error'] }) => void,
        reject: (error: unknown) => void,
      ) => (countOnly ? Promise.resolve().then(() => count(table)).then((reply) => ({ data: null, ...reply }))
        : Promise.resolve({ data, error: null })).then(resolve, reject),
    };
    return query;
  });
}

it('keeps only the unread notices and open issues beyond the loaded rows', async () => {
  mockDashboardRows(dashboardCount);
  await expect(loadDashboard('member-a')).resolves.toMatchObject({
    unreadNotificationsBeyondList: 208,
    openCasesBeyondList: 205,
  });
});

it.each([
  { label: 'refused unread count', table: 'member_notifications', read: () => ({ count: 209, error: { code: '42501' } }) },
  { label: 'rejected open issue count', table: 'member_cases', read: () => Promise.reject(new Error('network error')) },
  { label: 'unsupported unread count', table: 'member_notifications', read: () => ({ count: null, error: null }) },
])('uses the loaded rows for an unavailable $label without reporting a required-read error', async ({ table, read }) => {
  mockDashboardRows((name) => name === table ? read() : dashboardCount(name));
  const onQueryError = vi.fn();
  const dashboard = await loadDashboard('member-a', undefined, 'automatic', onQueryError);
  const unreadUnavailable = table === 'member_notifications';
  expect(dashboard).not.toHaveProperty(unreadUnavailable ? 'unreadNotificationsBeyondList' : 'openCasesBeyondList');
  expect(dashboardMetrics(dashboard)).toMatchObject(unreadUnavailable
    ? { unreadNotifications: 1, openCases: 206 }
    : { unreadNotifications: 209, openCases: 1 });
  expect(onQueryError).not.toHaveBeenCalled();
});

it('holds only an explicit refresh after every read, while bootstrap and the next account can complete', async () => {
  vi.stubGlobal('__DEV__', true);
  const { installShareRecoveryTestHook } = await import('./shareRecoveryTestHook');
  installShareRecoveryTestHook(async () => undefined);
  const host = globalThis as typeof globalThis & { __unionGroundShareRecoveryTest?: ShareRecoveryTestControl };
  const point = host.__unionGroundShareRecoveryTest!.boundaries.notifications;
  const run = point.arm();
  try {
    let user = 'account-a';
    backend.rpc.mockResolvedValue({ data: [], error: null });
    backend.from.mockImplementation((table: string) => {
      const data = table === 'member_profiles'
        ? { id: user, first_name: user, full_name: user, language: 'en' }
        : table === 'member_notifications'
          ? [{ id: `${user}-notification`, title: user, body: '', kind: 'info', read_at: null, created_at: '2026-10-11' }]
          : table === 'member_conversations'
            ? [{ id: `${user}-conversation`, title: 'Fictional thread', created_at: '2026-10-11', updated_at: '2026-10-11' }]
            : table === 'member_conversation_summaries'
              ? [{ conversation_id: `${user}-conversation`, latest_message: '', unread_count: 0 }]
              : [];
      const query = Object.assign(Promise.resolve({ data, error: null }), {
        select: () => query, eq: () => query, order: () => query,
        limit: () => query, gte: () => query, single: () => query, in: () => query, is: () => query,
      });
      return query;
    });
    await loadDashboard(user);
    expect(point.status()?.phase).toBe('armed');
    backend.from.mockClear();
    let oldSettled = false;
    const old = loadDashboard(user, undefined, 'user-refresh').then((result) => { oldSettled = true; return result; });
    await vi.waitFor(() => expect(point.status()?.phase).toBe('held'));
    expect(backend.from).toHaveBeenCalledWith('member_conversation_summaries');
    user = 'account-b';
    const current = await loadDashboard(user);
    expect(current.notifications.map((row) => row.title)).toEqual(['account-b']);
    expect(oldSettled).toBe(false);
    const readsBeforeRelease = backend.from.mock.calls.length;
    point.release(run);
    expect((await old).notifications.map((row) => row.title)).toEqual(['account-a']);
    expect(backend.from).toHaveBeenCalledTimes(readsBeforeRelease);
  } finally {
    point.reset(run);
    delete host.__unionGroundShareRecoveryTest;
    vi.unstubAllGlobals();
  }
});

function recordingQuery(calls: Call[], data: unknown[]) {
  const query = {
    select: (...args: unknown[]) => { calls.push(['select', ...args]); return query; },
    eq: (...args: unknown[]) => { calls.push(['eq', ...args]); return query; },
    // #8477: Search leaves archived form drafts out (#12600, .neq('status', 'archived')).
    neq: (...args: unknown[]) => { calls.push(['neq', ...args]); return query; },
    in: (...args: unknown[]) => { calls.push(['in', ...args]); return query; },
    order: (...args: unknown[]) => { calls.push(['order', ...args]); return query; },
    or: (...args: unknown[]) => { calls.push(['or', ...args]); return query; },
    limit: async (...args: unknown[]) => { calls.push(['limit', ...args]); return { data, error: null }; },
    // Search names forms from the paged template registry (#9529).
    range: async (...args: unknown[]) => { calls.push(['range', ...args]); return { data, error: null }; },
  };
  return query;
}

describe('feature evidence subtitle honesty', () => {
  it('keeps engineering wording out of the member-facing subtitles', () => {
    const feature = (readFileSync(new URL('../features/PreviewFeatureScreen.tsx', import.meta.url), 'utf8') + readFileSync(new URL('../features/FeatureScreen.tsx', import.meta.url), 'utf8'));
    const livedIn = readFileSync(new URL('../features/LiveLivedInScreens.tsx', import.meta.url), 'utf8');
    for (const screen of [feature, livedIn]) expect(screen).not.toContain('protected offline snapshot');
  });
});
