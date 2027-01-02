// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { loadStewardAlerts } from '../services/stewardAlerts';
import { MemberSupportScreen } from './MemberSupportScreen';

// #16562: exercise the phone's session binding, sealed transport, workspace
// adapter and both short table reads together. Only the I/O is synthetic.
const app = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', pin: false, roles: ['steward'], chapter: 'chapter-1',
  session: { user: { id: 'steward-1' }, access_token: 'synthetic' },
  client: {} as object,
}));
vi.mock('../services/supabase', async () => {
  const { createSessionBoundWriter } = await import('../../../../src/lib/sessionBoundWriter.js');
  return {
    getSupabaseClient: () => app.client,
    captureSessionWriter: (session: typeof app.session) => createSessionBoundWriter({
      session, sharedClient: app.client, createSessionClient: () => app.client,
    }),
  };
});
vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  Alert: { alert: (_title: string, _body: string, choices: { onPress?: () => void }[]) => choices[1]?.onPress?.() },
}));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  // The common stand-in omits the action slot (Try again after sign-out).
  return { ...ui, StateMessage: ({ action, ...props }: Parameters<typeof ui.StateMessage>[0] & { action?: ReactNode }) =>
    h('div', null, h(ui.StateMessage, props), action) };
});
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://app.unionground.example' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }), router: { push: vi.fn() } }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('../services/groupTimeZones', () => ({ HELD_ZONES: { released: false }, readGroupTimeZones: async () => ({ released: false }) }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    mode: 'authenticated', memberLanguage: app.language, session: app.session,
    dashboard: { member: { id: app.session.user.id, chapterID: app.chapter } }, organizationID: 'org-1', chosenStaffRole: app.roles[0] ?? null,
    chapterMemberships: [{ chapterID: app.chapter, selected: true }], authorizedRoles: app.roles, organizationRoles: app.roles, chapterRoles: app.roles,
    locked: false, privacyCovered: false, sessionRestricted: app.pin, sessionPinRestrictionConfirmed: app.pin,
    sessionRestrictionPending: false, assuranceUnavailable: false, signOutBusy: false, regionalFormats: null,
  }) };
});

const old = {
  id: 'a1', memberUserId: 'member-1', memberLabel: 'Rosa Delgado', scenario: 'disciplinary_meeting',
  status: 'alerted', completedSteps: [0], notes: 'Private meeting words', alertedAt: '2026-12-24T07:33:13Z',
};
const fresh = { ...old, id: 'a2', memberUserId: 'member-2', memberLabel: 'New worker', notes: 'Newly authorized words' };
const rows = { data: [{ id: old.id, member_user_id: old.memberUserId, scenario: old.scenario, status: old.status,
  completed_steps: old.completedSteps, notes: old.notes, alerted_at: old.alertedAt }] };
const names = { data: [{ id: old.memberUserId, full_name: old.memberLabel }] };
const full = (row: typeof old) => Response.json({ data: {
  state: 'ready', organizationId: 'org-1', staff: true, supportAccess: { mode: 'steward' }, emergencyChecklists: [row],
} });
const refusals = ['not-authorized', 'mfa-required', 'step-up-required'];
const refused = (reason: string) => reason === 'HTTP 401'
  ? Response.json({ error: 'not-authorized' }, { status: 401 })
  : Response.json({ error: reason }, { status: 403 });
const outage = () => Response.json({ error: 'sensitive-data-key-or-backfill-unavailable' }, { status: 503 });
function hold<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { release = resolve; });
  return { promise, finish: (value: T) => act(async () => { release(value); }) };
}

function backend() {
  const request = vi.fn<() => Promise<Response>>().mockImplementation(async () => outage());
  const fetcher = vi.fn((_url: string, _init: RequestInit) => request());
  vi.stubGlobal('fetch', fetcher);
  const getSession = vi.fn<() => Promise<unknown>>().mockResolvedValue({ data: { session: app.session }, error: null });
  const alerts = vi.fn<() => Promise<unknown>>().mockResolvedValue(rows);
  const people = vi.fn<() => Promise<unknown>>().mockResolvedValue(names);
  const from = (table: string) => {
    const query = {
      select: () => query, eq: () => query, neq: () => query,
      order: () => table === 'member_emergency_checklists' ? alerts() : Promise.resolve({ data: [] }),
      in: () => table === 'member_profiles' ? people() : Promise.resolve({ data: [] }),
    };
    return query;
  };
  const rpc = vi.fn<(name: string, args?: Record<string, unknown>) => Promise<unknown>>(async (name) => name === 'list_member_handoffs_v2'
    ? { data: { items: [], nextCursor: null } } : { status: 504, error: { code: 'ERROR' } });
  app.client = { auth: { getSession }, from, rpc };
  const writes = () => rpc.mock.calls.map(([name]) => name).filter((name) => name !== 'list_member_handoffs_v2' && name !== 'list_steward_requests');
  return { request, fetcher, alerts, people, getSession, rpc, writes };
}

let view: Rendered;
afterEach(async () => {
  await view?.unmount();
  clearHeldDrafts();
  vi.unstubAllGlobals();
  app.pin = false;
  app.roles = ['steward'];
  app.chapter = 'chapter-1';
  app.session = { user: { id: 'steward-1' }, access_token: 'synthetic' };
});

const languages: ('en' | 'es')[] = ['en', 'es'];
describe.each(languages)('sealed committee member workspace (%s)', (language) => {
  const es = language === 'es';
  const open = async () => {
    app.language = language;
    view = await render(h<NonNullable<Parameters<typeof MemberSupportScreen>[0]>>(MemberSupportScreen, { openAlert: old.id }));
  };
  const text = () => view.container.textContent ?? '';
  const tap = (label: string) => press(getExposed(view.container, label));
  const retry = () => tap(es ? 'Reintentar' : 'Try again');
  const check = () => tap(es ? 'Comprobar mi alerta' : 'Check my alert');
  const actions = () => view.container.querySelectorAll(es ? '[aria-label="Resolver alerta"]' : '[aria-label="Resolve alert"]');
  const hidden = (phase: string) => {
    expect.soft({
      words: text().includes(old.notes), name: text().includes(old.memberLabel), resolve: actions().length,
      count: /\d+ (open (Steward )?alerts?|alertas? abiertas?)/i.test(text()),
      banner: !!view.container.querySelector('[data-testid="member-support-open-alerts-banner"]'),
      empty: text().includes(es ? 'No hay alertas abiertas' : 'No open alerts'),
    }, phase).toEqual({ words: false, name: false, resolve: 0, count: false, banner: false, empty: false });
  };
  const generic = (signedOut = false, unanswered = false) => {
    expect(text()).toContain(es ? 'Apoyo para trabajadores no está disponible' : 'Worker support is not available');
    if (signedOut) expect.soft(text()).toContain(es ? 'Vuelve a iniciar sesión.' : 'Sign in again.');
    // An alert without an answer may have arrived, so nobody can say that nothing was changed.
    else if (unanswered) {
      expect(text()).toContain(es ? 'No se pudo cargar la información más reciente de Apoyo para trabajadores.' : 'The latest worker support information didn’t load.');
      expect(text()).not.toContain(es ? 'No se cambió nada.' : 'Nothing was changed.');
    } else expect(text()).toContain(es ? 'No se cambió nada.' : 'Nothing was changed.');
    expect(text()).not.toMatch(/Password sign-in|not-authorized|42501|mfa[-_ ]required|step-up[- ]required|private detail|membership required/i);
  };
  const returnToRights = async () => {
    for (const tab of ['hr', 'rights']) {
      await press(view.container.querySelector(`[data-testid="member-support-tab-${tab}"]`)!);
      hidden(tab);
    }
  };
  const recover = async (io: ReturnType<typeof backend>, read = retry) => {
    const current = hold<Response>();
    io.request.mockReturnValueOnce(current.promise);
    await read();
    hidden('pending authorization');
    await current.finish(full(fresh));
    expect(text()).not.toContain(old.notes);
    expect(text()).not.toContain(old.memberLabel);
    expect(text()).toContain(fresh.notes);
    expect(text()).toContain(fresh.memberLabel);
    expect(actions()).toHaveLength(1);
    expect(actions()[0]!.hasAttribute('disabled')).toBe(false);
    expect(actions()[0]!.getAttribute('aria-disabled')).not.toBe('true');
  };

  it.each(['signed out', 'HTTP 401', ...refusals])('retires late short words after %s through retry and tab return', async (verdict) => {
    const io = backend();
    const late = hold<typeof rows>(), transient = hold<Response>();
    io.alerts.mockReturnValueOnce(late.promise);
    if (verdict === 'signed out') io.getSession.mockResolvedValue({ data: { session: null }, error: null });
    else io.request.mockResolvedValueOnce(refused(verdict));
    await open();
    expect(io.alerts).toHaveBeenCalledOnce();
    expect(io.request).toHaveBeenCalledTimes(verdict === 'signed out' ? 0 : 1);
    await late.finish(rows);
    expect(io.people).toHaveBeenCalledOnce();
    hidden('late words');
    generic(verdict === 'signed out' || verdict === 'HTTP 401');
    io.getSession.mockResolvedValue({ data: { session: app.session }, error: null });
    io.request.mockReturnValueOnce(transient.promise);
    await retry();
    hidden('retry loading');
    await transient.finish(outage());
    hidden('retry 503');
    await returnToRights();
    await recover(io);
    expect(io.alerts).toHaveBeenCalledOnce();
    expect(io.writes()).toEqual([]);
    for (const [url, init] of io.fetcher.mock.calls) {
      expect(url).toBe('https://app.unionground.example/api/sensitive-content');
      expect(JSON.parse(String(init.body))).toEqual({ operation: 'get_member_support_workspace', args: { p_selected_hat: 'steward' }, workspaceChallenges: true });
    }
  });

  it.each(refusals)('clears cached words and ignores the second name reply after a sealed 403 %s', async (reason) => {
    const io = backend();
    const workspace = hold<Response>(), late = hold<typeof names>();
    io.request.mockReturnValueOnce(workspace.promise);
    io.people.mockResolvedValueOnce({ data: [] }).mockReturnValueOnce(late.promise);
    await open();
    expect(text()).toContain(old.notes);
    expect(io.people).toHaveBeenCalledTimes(2);
    await workspace.finish(refused(reason));
    generic();
    hidden('refused after words');
    await late.finish(names);
    await retry();
    hidden('failed retry after name');
    await returnToRights();
    await recover(io);
    expect(io.alerts).toHaveBeenCalledTimes(2);
    expect(io.writes()).toEqual([]);
  });

  it.each([...refusals, 'signed out', 'signed out during read'])('retires the displayed alert on Check my alert (%s) without resending', async (verdict) => {
    const io = backend();
    io.request.mockResolvedValueOnce(full(old));
    await open();
    expect(text()).toContain(old.notes);
    await tap(es ? 'Avisar ahora al comité' : 'Alert a committee member now');
    expect(io.writes()).toEqual(['alert_member_emergency_steward']);
    if (verdict === 'signed out during read') io.getSession.mockResolvedValueOnce({ data: { session: app.session }, error: null });
    const signedOut = !refusals.includes(verdict);
    if (signedOut) io.getSession.mockResolvedValue({ data: { session: null }, error: null });
    else io.request.mockResolvedValueOnce(refused(verdict));
    await check();
    hidden('denied check');
    expect(io.request).toHaveBeenCalledTimes(signedOut ? 1 : 2);
    generic(signedOut, true);
    io.getSession.mockResolvedValue({ data: { session: app.session }, error: null });
    await check();
    hidden('check 503');
    expect(io.request).toHaveBeenCalledTimes(signedOut ? 2 : 3);
    await retry();
    hidden('retry 503');
    await returnToRights();
    await recover(io, check);
    expect(io.alerts).toHaveBeenCalledOnce();
    expect(io.writes()).toEqual(['alert_member_emergency_steward']);
  });

  it('observes the HTTP refusal even after the page timed out', async () => {
    vi.useFakeTimers();
    try {
      const io = backend();
      const delayed = hold<Response>();
      io.request.mockReturnValueOnce(delayed.promise);
      await open();
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
      expect(text()).toContain(old.notes);
      await delayed.finish(refused('mfa-required'));
      hidden('denied after deadline');
      await retry();
      hidden('retry after late refusal');
    } finally { vi.useRealTimers(); }
  });

  it.each(['ready', 'pending'])('revokes a second mounted screen with a %s full read', async (phase) => {
    const io = backend();
    const first = hold<Response>();
    io.request.mockReturnValueOnce(first.promise).mockResolvedValueOnce(refused('not-authorized'));
    await open();
    if (phase === 'ready') await first.finish(full(old));
    expect(text()).toContain(old.notes);
    const other = await render(h<NonNullable<Parameters<typeof MemberSupportScreen>[0]>>(MemberSupportScreen, { initialTab: 'accommodations' }));
    try {
      hidden('denial on another screen');
      if (phase === 'pending') await first.finish(full(old));
      hidden('earlier authorized response');
    } finally { await other.unmount(); }
    await retry();
    hidden('failed retry on first screen');
    await recover(io);
  });

  it('keeps a refusal through account and role switches and reopening the screen', async () => {
    const io = backend();
    const late = hold<typeof rows>(), second = hold<Response>();
    io.alerts.mockReturnValueOnce(late.promise).mockResolvedValueOnce({ data: [{ ...rows.data[0], notes: 'Other account' }] });
    io.request.mockResolvedValueOnce(refused('not-authorized')).mockReturnValueOnce(second.promise);
    const change = async (id: string, roles: string[]) => {
      app.session = { user: { id }, access_token: 'synthetic' };
      app.roles = roles;
      io.getSession.mockResolvedValue({ data: { session: app.session }, error: null });
      await view.rerender(h<NonNullable<Parameters<typeof MemberSupportScreen>[0]>>(MemberSupportScreen, { openAlert: old.id }));
    };
    await open();
    generic();
    await change('steward-2', ['steward']);
    await late.finish(rows);
    expect(text()).toContain('Other account');
    expect(text()).not.toContain(old.notes);
    await change('steward-1', []);
    await second.finish(full(old));
    hidden('Worker after stale workspace');
    expect(text()).not.toContain('Other account');
    await change('steward-1', ['steward']);
    hidden('return to Steward');
    await view.unmount();
    await open();
    hidden('new visit');
    await recover(io);
    expect(io.alerts).toHaveBeenCalledTimes(2);
    expect(io.writes()).toEqual([]);
  });

  // The refusal belongs to the first chapter and arrives while the second is open.
  it.each(['short', 'whole'])('shows nothing kept from a campaign refused while another was open (%s read)', async (kept) => {
    const io = backend();
    const refusal = hold<Response>();
    if (kept === 'whole') io.request.mockResolvedValueOnce(full(old));
    io.request.mockReturnValueOnce(refusal.promise);
    io.alerts.mockResolvedValueOnce(rows).mockResolvedValue({ error: { code: '57014' } });
    const show = async (chapter: string) => {
      app.chapter = chapter;
      await view.rerender(h<NonNullable<Parameters<typeof MemberSupportScreen>[0]>>(MemberSupportScreen, { openAlert: old.id }));
    };
    await open();
    expect(text()).toContain(old.notes);
    if (kept === 'whole') await tap(es ? 'Resolver alerta' : 'Resolve alert');
    await show('chapter-2');
    hidden('second campaign');
    await refusal.finish(refused('not-authorized'));
    await show('chapter-1');
    hidden('return to the refused chapter');
    await retry();
    hidden('failed retry after the return');
    await recover(io);
  });

  it.each(refusals)('remembers a refusal that Home met first (%s)', async (reason) => {
    const io = backend();
    io.request.mockResolvedValueOnce(refused(reason));
    io.rpc.mockResolvedValueOnce({ error: { code: '42501' } });
    expect((await loadStewardAlerts({
      userId: 'steward-1', selectedOrganizationId: 'org-1', chapterId: 'chapter-1', selectedHat: 'steward',
      organizationRoles: ['steward'], membershipStatus: 'active', mfaSatisfied: true,
    })).status).toBe('refused');
    io.alerts.mockClear();
    await open();
    hidden('first visit after the refusal');
    expect(io.alerts).not.toHaveBeenCalled();
    await retry();
    hidden('failed retry');
    await recover(io);
  });

  describe('a second alert after the first was resolved', () => {
    const two = { data: [rows.data[0], { ...rows.data[0], id: 'a2', member_user_id: 'member-2', notes: 'Second worker words' }] };
    const start = async () => {
      const io = backend();
      io.alerts.mockResolvedValueOnce(two).mockResolvedValue({ error: { code: '57014' } });
      io.people.mockResolvedValue({ data: [...names.data, { id: 'member-2', full_name: 'Second worker' }] });
      io.rpc.mockImplementation(async (name: string) => name === 'resolve_member_emergency_checklist'
        ? { data: { status: 'resolved' }, error: null } : { data: { items: [], nextCursor: null }, error: null });
      await open();
      expect(actions()).toHaveLength(2);
      return io;
    };
    const resolveSecond = async (io: ReturnType<typeof backend>) => {
      expect(text()).not.toContain(old.notes);
      expect(text()).toContain('Second worker words');
      expect(actions()).toHaveLength(1);
      expect(actions()[0]!.hasAttribute('disabled')).toBe(false);
      await press(actions()[0]!);
      expect(io.writes()).toEqual(['resolve_member_emergency_checklist', 'resolve_member_emergency_checklist']);
      expect(io.rpc.mock.calls.filter(([name]) => name === 'resolve_member_emergency_checklist').map(([, args]) => args?.p_checklist_id)).toEqual(['a1', 'a2']);
      expect(text()).not.toContain('Second worker words');
    };

    it('can be resolved when the confirming short read fails', async () => {
      const io = await start();
      await press(actions()[0]!);
      await resolveSecond(io);
    });

    it('can be resolved when Try again overtakes the confirming read', async () => {
      const io = await start();
      const confirming = hold<Response>();
      io.request.mockReturnValueOnce(confirming.promise);
      await press(actions()[0]!);
      await retry();
      await confirming.finish(outage());
      await resolveSecond(io);
    });

    it('is hidden when the confirming read is refused', async () => {
      const io = await start();
      io.request.mockResolvedValueOnce(refused('not-authorized'));
      await press(actions()[0]!);
      hidden('refused after Resolve');
      expect(text()).not.toContain('Second worker words');
      expect(text()).toContain(es ? 'Se resolvió la alerta de emergencia.' : 'Emergency alert resolved.');
      await retry();
      expect(text()).not.toContain('Second worker words');
      expect(io.writes()).toEqual(['resolve_member_emergency_checklist']);
    });

    it('shows a new call for help on the same checklist beside it', async () => {
      const io = await start();
      io.alerts.mockResolvedValue({ data: [{ ...rows.data[0], notes: 'They called again', alerted_at: '2026-12-24T09:00:00Z' }, two.data[1]] });
      await press(actions()[0]!);
      expect(text()).toContain('They called again');
      expect(text()).toContain('Second worker words');
      expect(text()).not.toContain(old.notes);
      expect(actions()).toHaveLength(2);
      expect(actions()[0]!.hasAttribute('disabled')).toBe(false);
    });
  });

  // Another save's failed reading takes no alert away, whichever read came first.
  it('keeps the alerts when a later reading fails after the whole page came first', async () => {
    const io = backend();
    const late = hold<typeof rows>();
    io.alerts.mockReturnValueOnce(late.promise).mockResolvedValue({ error: { code: '57014' } });
    io.request.mockResolvedValueOnce(full(old));
    io.rpc.mockResolvedValue({ data: {}, error: null });
    await open();
    await late.finish(rows);
    await tap(es ? 'Guardar progreso' : 'Save progress');
    expect(io.writes()).toEqual(['save_member_emergency_checklist']);
    // The page stays, so that an alert to a Steward can still go out; Refresh reads it again.
    expect(text()).not.toContain(es ? 'Apoyo para trabajadores no está disponible' : 'Worker support is not available');
    expect(exposedNames(view.container)).toContain(es ? 'Actualizar' : 'Refresh');
    expect(text()).toContain(old.notes);
    expect(text()).toContain(old.memberLabel);
    expect(actions()).toHaveLength(1);
  });

  // Resolve alert was pressed while the page itself was still loading, and its
  // own reading takes that one's place.
  describe('a page still loading when Resolve alert is pressed', () => {
    const loading = es ? 'Cargando Apoyo para trabajadores' : 'Loading worker support';
    const start = async (answer: unknown) => {
      const io = backend();
      io.alerts.mockResolvedValueOnce(rows).mockResolvedValue({ error: { code: '57014' } });
      io.request.mockReturnValueOnce(new Promise<Response>(() => undefined));
      io.rpc.mockResolvedValue(answer);
      await open();
      expect(text()).toContain(loading);
      return io;
    };

    it.each([['refused', 403], ['failed', 503]])('says that it is not available when the reading after a stale Resolve is %s', async (_name, status) => {
      const io = await start({ error: { code: '22023', message: 'emergency alert already resolved' } });
      io.request.mockResolvedValueOnce(status === 403 ? refused('not-authorized') : outage());
      await press(actions()[0]!);
      expect(text()).not.toContain(loading);
      expect(text()).toContain(es ? 'Apoyo para trabajadores no está disponible' : 'Worker support is not available');
      if (status === 403) {
        hidden('refused after a stale Resolve');
        await recover(io);
      } else {
        io.request.mockResolvedValueOnce(full(fresh));
        await retry();
        expect(text()).toContain(fresh.notes);
      }
    });

    it('offers Try again when the session could not be checked after the save', async () => {
      const io = await start({ data: { status: 'resolved' }, error: null });
      io.rpc.mockImplementationOnce(async () => {
        io.getSession.mockResolvedValue({ data: { session: null }, error: { status: 503 } });
        return { data: { status: 'resolved' }, error: null };
      });
      await press(actions()[0]!);
      expect(text()).not.toContain(old.notes);
      expect(text()).not.toContain(loading);
      io.getSession.mockResolvedValue({ data: { session: app.session }, error: null });
      await recover(io);
    });
  });

  it('keeps a short alert on 503 and on an inconclusive session lookup', async () => {
    const io = backend();
    await open();
    expect(text()).toContain(old.notes);
    io.getSession.mockResolvedValue({ data: { session: null }, error: { status: 503 } });
    await retry();
    expect(text()).toContain(old.notes);
    expect(text()).toContain(old.memberLabel);
    expect(actions()).toHaveLength(1);
    expect(io.request).toHaveBeenCalledOnce();
    expect(io.writes()).toEqual([]);
  });
});
