// @vitest-environment jsdom
import { Buffer } from 'node:buffer';
import { createElement as h, useLayoutEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { approveAndOpenStaffForm, claimCase, openStaffCase, type StaffCaseFields, type StaffCaseScope } from '../services/staffCaseIntake';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import { useStaffCaseAccess, type StaffCaseAccess } from './useStaffCaseAccess';

const wire = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  session: vi.fn(),
  client: vi.fn(),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => wire.app }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => ({ userId: 'actor', session: wire.session }),
  createCapturedSessionRpcClient: wire.client,
}));

const sessionID = '02345678-1234-4234-8234-123456789abc';
const replacementID = '12345678-1234-4234-8234-123456789abc';
const login = (id: string | null, rotation = 0) => ({
  user: { id: 'actor' },
  access_token: `header.${Buffer.from(JSON.stringify({ session_id: id, rotation })).toString('base64url')}.signature`,
});
const ok = (data: unknown) => ({ data, error: null, status: 200 });
const membership = ok([{ selected: true, organizationId: 'org', chapterId: 'chapter', roles: ['steward', 'coordinator'] }]);
const fields: StaffCaseFields = {
  memberId: 'member', title: 'Schedule change', description: '', incidentDate: '',
  caseType: 'Scheduling', filingStatus: '', deadline: '', remedy: '',
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => { resolve = finish; });
  return { promise, resolve };
};

let view: Rendered | undefined;
afterEach(async () => { await view?.unmount(); view = undefined; vi.resetAllMocks(); });

async function mountAccess(initiatingSession: ReturnType<typeof login> | null = login(sessionID), practice = false) {
  let mounted: StaffCaseAccess | null = null;
  function Desk() {
    const { access } = useStaffCaseAccess('steward');
    useLayoutEffect(() => { mounted = access; }, [access]);
    return null;
  }
  wire.app = {
    mode: 'authenticated', session: initiatingSession, organizationID: 'org',
    notificationHistoryScope: 'same-workspace', sharedDemoVisit: practice ? {} : null,
    authorizedRoles: ['steward', 'coordinator'], chosenStaffRole: 'steward',
    dashboard: { member: { id: 'actor' } },
    chapterMemberships: [{ selected: true, chapterID: 'chapter', organizationID: 'org' }],
    // The account and login remain current from the provider's perspective.
    captureAccountSessionGuard: () => () => initiatingSession !== null,
  };
  wire.session.mockResolvedValue(login(sessionID, 1));
  view = await render(h(Desk));
  return mounted as StaffCaseAccess | null;
}

async function mountScope() {
  const access = await mountAccess();
  expect(access).not.toBeNull();
  return access!.capture();
}

describe('native staff issue write ownership', () => {
  it.each([
    ['open', (scope: StaffCaseScope) => openStaffCase(scope, fields)],
    ['claim', (scope: StaffCaseScope) => claimCase(scope, 'case')],
    ['form', (scope: StaffCaseScope) => approveAndOpenStaffForm(scope,
      { id: 'form', userID: 'member', status: 'submitted', templateKey: 'grievance' }, '',
      { answers: {}, attachmentIds: [], cosignerIds: [] })],
  ])('retires a pending %s preflight as soon as the desk unmounts', async (_action, write) => {
    const scope = await mountScope();
    const started = deferred<string>();
    const preflight = deferred<typeof membership>();
    const rpc = vi.fn((name: string) => { started.resolve(name); return preflight.promise; });
    wire.client.mockReturnValue({ rpc });

    const result = write(scope);
    expect(await started.promise).toBe('get_my_chapter_memberships');
    await view?.rerender(null);
    expect(scope.current()).toBe(false);
    preflight.resolve(membership);
    expect(await result).toEqual({ kind: 'stale' });
    expect(rpc.mock.calls).toEqual([['get_my_chapter_memberships']]);
  });

  it.each([replacementID, null])('rejects returned session ID %s before connecting for the same actor', async (id) => {
    const scope = await mountScope();
    wire.session.mockResolvedValueOnce(login(id));
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'refused', cause: 'scope' });
    expect(wire.client).not.toHaveBeenCalled();
  });

  it.each([login(null), { ...login(sessionID), access_token: 'header.unreadable.signature' }])(
    'withholds live write access when the initiating session ID cannot be read', async (session) => {
      expect(await mountAccess(session)).toBeNull();
      expect(wire.session).not.toHaveBeenCalled();
      expect(wire.client).not.toHaveBeenCalled();
    },
  );

  it.each([null, login(null)])('allows practice without a readable login and sends no write', async (session) => {
    const access = await mountAccess(session, true);
    expect(access?.practice).toBe(true);
    expect(await openStaffCase(access!.capture(), fields)).toEqual({ kind: 'practice' });
    expect(wire.session).not.toHaveBeenCalled();
    expect(wire.client).not.toHaveBeenCalled();
  });

  function wireOpenCase() {
    const rpc = vi.fn(async (name: string) => name === 'get_my_chapter_memberships' ? membership : ok({ chapterId: 'chapter', caseId: 'opened' }));
    const rows = Promise.resolve(ok([{ id: 'member' }]));
    wire.client.mockReturnValue({ rpc, from: () => ({ select: () => ({ eq: () => ({ in: () => rows }) }) }) });
    return rpc;
  }

  it.each([replacementID, null])('refuses session ID %s after preflight and before writing', async (id) => {
    const scope = await mountScope();
    const rpc = wireOpenCase();
    wire.session.mockResolvedValueOnce(login(sessionID, 1)).mockResolvedValueOnce(login(id));
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'refused', cause: 'scope' });
    expect(rpc.mock.calls).toEqual([['get_my_chapter_memberships'], ['casework_list_escalation_flags', { p_case_ids: [] }], ['get_my_chapter_memberships']]);
  });

  it('allows a token rotation in the initiating session and ignores a receipt if the session is replaced', async () => {
    const scope = await mountScope();
    const rpc = wireOpenCase();
    expect(await openStaffCase(scope, fields)).toMatchObject({ kind: 'confirmed', id: 'opened' });
    wire.session.mockResolvedValueOnce(login(sessionID, 2)).mockResolvedValueOnce(login(sessionID, 3))
      .mockResolvedValueOnce(login(replacementID));
    expect(await openStaffCase(scope, fields)).toEqual({ kind: 'stale' });
    expect(rpc.mock.calls.filter(([name]) => name === 'open_member_case')).toHaveLength(2);
  });
});
