// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// BUG-UNIONGROUND-PHONE-ACCOMMODATION-DENY-NEEDS-REASON-HISTORY-AND-CHANGE-20261211
// (#14110, the phone part of #13840): Deny waits for a written reason and says
// why, a refused or unconfirmed denial keeps the reason and names it, staff
// change a request after an outcome as the server allows, and each changed
// request carries its History fold, newest first, with a named failed read.
const app = vi.hoisted(() => ({
  sampleHat: null as string | null,
  language: 'en' as 'en' | 'es', person: 'steward-1', organizationRoles: ['steward'], chapterRoles: [] as string[],
}));
const adapter = vi.hoisted(() => ({
  load: vi.fn<(actor: { selectedHat: string }) => Promise<unknown>>(),
  listHandoffs: vi.fn<(actor: unknown, filters?: unknown) => Promise<unknown>>(),
  loadOnboardingOversight: vi.fn<() => Promise<unknown>>().mockResolvedValue({ state: 'unavailable' }),
  transitionAccommodation: vi.fn<(actor: unknown, input: { requestId: string; status: string; staffNote?: string }) => Promise<unknown>>(),
  listAccommodationHistory: vi.fn<(actor: unknown, requestId: string) => Promise<unknown>>(),
}));
const writeProof = vi.hoisted(() => vi.fn<() => Promise<'current' | 'unavailable'>>().mockResolvedValue('current'));
type MemberSupportModule = typeof import('../../../../src/features/memberSupport/index.js');
vi.mock('../../../../src/features/memberSupport/index.js', async (importOriginal) => {
  const actual = await importOriginal<MemberSupportModule>();
  return { ...actual, createMemberSupportAdapter: () => adapter };
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StateMessage: (props: Parameters<typeof ui.StateMessage>[0] & { action?: ReactNode }) =>
    h('div', { 'aria-live': 'polite' }, h(ui.StateMessage, props), props.action) };
});
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(() => () => undefined), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.test' } }));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), warning: vi.fn(), select: vi.fn() } }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
// Ledger 1690: the history's stamps come from the session group clock, read only while the fold is open.
const groupClock = vi.hoisted(() => ({ enabled: [] as boolean[] }));
vi.mock('../lib/useNativeGroupClock', () => ({ useNativeGroupClock: (enabled?: boolean) => {
  // Only the history fold passes its open state; the page reads its own clock.
  if (enabled !== undefined) groupClock.enabled.push(enabled);
  return { zones: { released: true }, viewerZone: 'America/Chicago', formatMoment: (value: unknown) => `group-zone ${String(value)}` };
} }));
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    sampleHat: app.sampleHat,
    mode: 'authenticated', memberLanguage: app.language, session: { user: { id: app.person } },
    dashboard: { member: { id: app.person, chapterID: 'chapter-1' } }, organizationID: 'org-1', chosenStaffRole: 'steward',
    chapterMemberships: [{ chapterID: 'chapter-1', selected: true }], authorizedRoles: [...app.organizationRoles, ...app.chapterRoles],
    organizationRoles: app.organizationRoles, chapterRoles: app.chapterRoles,
  }) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => ({ ...stubSessionWriter(() => null, app.person), check: writeProof }), getSupabaseClient: () => null }));

import { normalizeMemberSupportWorkspace } from '../../../../src/features/memberSupport/index.js';
import { nativeUiText } from '../lib/nativeUiCopy';
import { MemberSupportScreen } from './MemberSupportScreen';
import { ACCOMMODATION_DENIAL_NOT_CONFIRMED, accommodationDenialFailure, settleMemberSupportCommit } from './memberSupportNotice';

let view: Rendered | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
  clearHeldDrafts();
  vi.clearAllMocks();
  app.sampleHat = null;
  Object.assign(app, { language: 'en', person: 'steward-1', organizationRoles: ['steward'], chapterRoles: [] as string[] });
  setPlatform('ios');
  writeProof.mockReset().mockResolvedValue('current');
  adapter.loadOnboardingOversight.mockReset().mockResolvedValue({ state: 'unavailable' });
});

type Request = { canReview?: boolean; id: string; memberUserId: string; memberLabel: string; requestType: string; description: string; status: string; staffNote: string; submittedAt: string; updatedAt: string };
const request = (overrides: Partial<Request> = {}): Request => ({
  id: 'request-1', canReview: true, memberUserId: 'member-7', memberLabel: 'Avery Lake', requestType: 'schedule', description: 'Start at 9 AM',
  status: 'submitted', staffNote: '', submittedAt: '2026-12-01T15:00:00Z', updatedAt: '2026-12-01T15:00:00Z', ...overrides,
});
const workspace = (accommodations: Request[], staff = true, viewerUserId = 'steward-1') => ({
  state: 'ready', staff, configurationStaff: staff, supportAccess: { mode: staff ? 'steward' : 'member' }, viewerUserId, hrDirectory: null, hrContacts: [], emergencyChecklists: [], accommodations,
  accommodationSummary: { open: 0 }, onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [],
  mentorshipDirectory: [], handoffs: { items: [], nextCursor: null },
});

// The route's ?source=accommodations opens this tab (FeatureScreen).
const Requests = () => MemberSupportScreen({ initialTab: 'accommodations' });

async function openRequests(accommodations: Request[], options: { staff?: boolean; viewer?: string } = {}) {
  adapter.load.mockReset().mockResolvedValue(workspace(accommodations, options.staff ?? true, options.viewer ?? 'steward-1'));
  adapter.listHandoffs.mockReset().mockResolvedValue({ items: [], nextCursor: null });
  view = await render(h(Requests));
  return view.container;
}

describe.each<{ language: 'en' | 'es'; platform: 'ios' | 'android'; note: string; deny: string; why: string; hint: string; failed: string }>([
  {
    language: 'en', platform: 'ios', note: 'Accommodation staff note', deny: 'Deny',
    why: 'Write the reason before you save a denial.',
    hint: 'A denial needs a written reason. The worker reads it on the request.',
    failed: 'The denial was not confirmed. A denial needs a written reason the worker reads: check it, then try again.',
  },
  {
    language: 'es', platform: 'android', note: 'Nota del personal sobre la adaptación', deny: 'Denegar',
    why: 'Escribe el motivo antes de guardar una denegación.',
    hint: 'Una denegación necesita un motivo escrito. El trabajador lo lee en la solicitud.',
    failed: 'La denegación no se confirmó. Una denegación necesita un motivo escrito que el trabajador lee: revísalo y vuelve a intentarlo.',
  },
])('a denial on the phone in $language', ({ language, platform, note, deny, why, hint, failed }) => {
  it('waits for a written reason, says why, and sends the reason typed', async () => {
    app.language = language;
    setPlatform(platform);
    adapter.transitionAccommodation.mockResolvedValue({ id: 'request-1', status: 'denied' });
    const container = await openRequests([request()]);
    expect(container.textContent).toContain(hint);
    const denyButton = getExposed(container, deny);
    expect(denyButton.getAttribute('aria-disabled')).toBe('true');
    expect(denyButton.getAttribute('aria-description')).toBe(why);
    await press(denyButton);
    expect(container.textContent).toContain(why);
    expect(adapter.transitionAccommodation).not.toHaveBeenCalled();
    // Spaces alone are not a reason.
    await type(getExposed(container, note), '   ');
    expect(getExposed(container, deny).getAttribute('aria-disabled')).toBe('true');
    await type(getExposed(container, note), 'The employer cannot change the shift start.');
    await press(getExposed(container, deny));
    expect(adapter.transitionAccommodation).toHaveBeenCalledWith(expect.anything(), {
      requestId: 'request-1', status: 'denied', staffNote: 'The employer cannot change the shift start.',
    });
  });

  it('keeps the reason and names it when the denial is refused or not confirmed', async () => {
    app.language = language;
    setPlatform(platform);
    adapter.transitionAccommodation.mockRejectedValueOnce({ code: 'SENSITIVE_DATA_UNAVAILABLE', message: 'Sensitive content is unavailable. Contact your administrator.' });
    const container = await openRequests([request()]);
    await type(getExposed(container, note), 'Outside the contract.');
    await press(getExposed(container, deny));
    expect(container.textContent).toContain(failed);
    expect((getExposed(container, note) as HTMLTextAreaElement).value).toBe('Outside the contract.');
    // Pressing Deny again is the retry, with the same reason.
    adapter.transitionAccommodation.mockResolvedValueOnce({ id: 'request-1', status: 'denied' });
    await press(getExposed(container, deny));
    expect(adapter.transitionAccommodation).toHaveBeenLastCalledWith(expect.anything(), { requestId: 'request-1', status: 'denied', staffNote: 'Outside the contract.' });
    expect(container.textContent).not.toContain(failed);
  });
});

describe('denial notices (#14110)', () => {
  it('names the reason for a refused or unconfirmed denial, and keeps other refusals in their own words', async () => {
    const settle = (error: unknown) => settleMemberSupportCommit(async () => { throw accommodationDenialFailure(error); }, 'Request status updated.');
    await expect(settle({ code: '22023', message: 'accommodation denial needs a reason' })).resolves.toEqual({ ok: false, notice: { tone: 'error', message: ACCOMMODATION_DENIAL_NOT_CONFIRMED } });
    await expect(settle({ code: 'SENSITIVE_DATA_UNAVAILABLE', message: 'x' })).resolves.toEqual({ ok: false, notice: { tone: 'error', message: ACCOMMODATION_DENIAL_NOT_CONFIRMED } });
    await expect(settle({ code: '42501', message: 'staff role and MFA required' })).resolves.toEqual({ ok: false, notice: { tone: 'error', message: 'You don’t have access to save this change.' } });
    await expect(settle({ code: '', message: 'TypeError: Network request failed' })).resolves.toEqual({ ok: false, notice: { tone: 'error', message: 'Check your connection. We couldn’t confirm this change.' } });
  });
});

describe('changing a request after an outcome (#14110)', () => {
  it('opens from Update status with the saved reason, and sends only what the server allows', async () => {
    adapter.listAccommodationHistory.mockResolvedValue([]);
    adapter.transitionAccommodation.mockResolvedValue({ id: 'request-1', status: 'under_review' });
    const container = await openRequests([
      request({ status: 'denied', staffNote: 'No vacant shift.' }),
      request({ id: 'request-2', status: 'withdrawn', memberLabel: 'Morgan Lane' }),
    ]);
    expect(container.textContent).toContain('Reason: No vacant shift.');
    // A withdrawn request has no status controls; the server refuses any change to it.
    expect(() => getExposed(container, 'Update status for Morgan Lane')).toThrow();
    expect(() => getExposed(container, 'Accommodation staff note')).toThrow();
    await press(getExposed(container, 'Update status for Avery Lake'));
    expect((getExposed(container, 'Accommodation staff note') as HTMLTextAreaElement).value).toBe('No vacant shift.');
    expect(getExposed(container, 'Deny').getAttribute('aria-disabled')).toBeNull();
    await press(getExposed(container, 'Cancel'));
    expect(() => getExposed(container, 'Accommodation staff note')).toThrow();
    await press(getExposed(container, 'Update status for Avery Lake'));
    await press(getExposed(container, 'Review'));
    expect(adapter.transitionAccommodation).toHaveBeenCalledWith(expect.anything(), { requestId: 'request-1', status: 'under_review', staffNote: 'No vacant shift.' });
  });

  it('gives a worker no status controls, only Withdraw while the request is open', async () => {
    app.organizationRoles = [];
    app.person = 'member-7';
    adapter.listAccommodationHistory.mockResolvedValue([]);
    const container = await openRequests([request({ status: 'under_review' })], { staff: false, viewer: 'member-7' });
    expect(getExposed(container, 'Withdraw request')).toBeTruthy();
    expect(() => getExposed(container, 'Deny')).toThrow();
    expect(() => getExposed(container, 'Accommodation staff note')).toThrow();
  });
});

describe.each<{ language: 'en' | 'es'; fold: string; first: string; second: string; own: string; given: string; failed: string; retry: string; empty: string }>([
  {
    language: 'en', fold: 'History (2), Avery Lake’s request',
    first: 'Under review to Denied by the employer', second: 'Submitted to Under review',
    own: 'Reason: No vacant shift.', given: 'Reason given', failed: 'The history could not be loaded.', retry: 'Try again',
    empty: 'No change is recorded yet. Changes made before December 11, 2026 were not kept.',
  },
  {
    language: 'es', fold: 'Historial (2), solicitud de Avery Lake',
    first: 'En revisión a Denegada por el empleador', second: 'Enviada a En revisión',
    own: 'Motivo: No vacant shift.', given: 'Se dio un motivo', failed: 'No se pudo cargar el historial.', retry: 'Reintentar',
    empty: 'Aún no hay cambios registrados. Los cambios anteriores al 11 de diciembre de 2026 no se guardaron.',
  },
])('the History fold in $language', ({ language, fold, first, second, own, given, failed, retry, empty }) => {
  const rows = [
    { fromStatus: 'submitted', toStatus: 'under_review', role: 'coordinator', changedAt: '2026-12-11T15:00:00Z', hasReason: true },
    { fromStatus: 'under_review', toStatus: 'denied', role: 'steward', changedAt: '2026-12-11T16:00:00Z', hasReason: true },
  ];

  it('lists each change newest first, by role, with the card’s own reason only on its change', async () => {
    app.language = language;
    adapter.listAccommodationHistory.mockResolvedValue(rows);
    const container = await openRequests([request({ status: 'denied', staffNote: 'No vacant shift.', updatedAt: '2026-12-11T16:00:00Z' })]);
    expect(adapter.listAccommodationHistory).toHaveBeenCalledWith(expect.anything(), 'request-1');
    // Closed at first.
    expect(container.querySelector('[data-testid="accommodation-history"]')).toBeNull();
    await press(getExposed(container, fold));
    const spoken = [...container.querySelectorAll('[data-testid="accommodation-history"] > *')].map((row) => row.getAttribute('aria-label') ?? '');
    expect(spoken).toHaveLength(2);
    expect(spoken[0]).toContain(first);
    expect(spoken[0]).toContain(own);
    expect(spoken[1]).toContain(second);
    expect(spoken[1]).toContain(given);
    expect(spoken[1]).not.toContain('No vacant shift.');
    // Ledger 1690: each time reads in the reader's group zone; the clock is read only once the fold opens.
    expect(spoken[0]).toContain('group-zone 2026-12-11T16:00:00Z');
    expect(spoken[1]).toContain('group-zone 2026-12-11T15:00:00Z');
    expect(groupClock.enabled[0]).toBe(false);
    expect(groupClock.enabled.at(-1)).toBe(true);
  });

  it('names a failed read with Try again, never as no history', async () => {
    app.language = language;
    adapter.listAccommodationHistory.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
    const container = await openRequests([request({ status: 'under_review' })]);
    await press(getExposed(container, language === 'es' ? /^Historial, solicitud de Avery Lake$/u : /^History, Avery Lake’s request$/u));
    expect(container.textContent).toContain(failed);
    expect(container.textContent).not.toContain(empty);
    await press(getExposed(container, retry));
    expect(adapter.listAccommodationHistory).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain(failed);
    expect(container.textContent).toContain(empty);
  });
});

it('shows no History fold on a request that has never changed', async () => {
  const container = await openRequests([request()]);
  expect(adapter.listAccommodationHistory).not.toHaveBeenCalled();
  expect(() => getExposed(container, /^History/u)).toThrow();
});

it('lets a worker read their own request’s history', async () => {
  app.organizationRoles = [];
  app.person = 'member-7';
  adapter.listAccommodationHistory.mockResolvedValue([{ fromStatus: 'submitted', toStatus: 'approved', role: 'steward', changedAt: '2026-12-11T16:00:00Z', hasReason: false }]);
  const container = await openRequests([request({ status: 'approved' })], { staff: false, viewer: 'member-7' });
  await act(async () => { await Promise.resolve(); });
  await press(getExposed(container, 'History (1), Avery Lake’s request'));
  const row = container.querySelector('[data-testid="accommodation-history"] > *');
  expect(row?.getAttribute('aria-label')).toContain('Submitted to Approved by the employer');
  expect(row?.getAttribute('aria-label')).toContain('Recorded by a committee member');
  expect(row?.getAttribute('aria-label')).not.toContain('Reason');
});

describe('the worker’s status notice (#14110, #13840 P5)', () => {
  const stored = (title: string, body: string) => ({
    id: 'notice-1', title, body, kind: 'general', createdAt: '2026-12-11T16:00:00Z', readAt: null, copyKey: 'support.accommodation.updated',
    notificationIDs: ['notice-1'], oldestCreatedAt: '2026-12-11T16:00:00Z',
  });
  it('opens Worker support’s requests, as on the website', async () => {
    const { notificationDestination } = await import('../lib/notificationKinds');
    expect(notificationDestination('general', 'support.accommodation.updated')).toBe('/feature/member-support?source=accommodations');
  });
  it('reads as stored, in either language', async () => {
    const { localizeActivityRow } = await import('../lib/activityRows');
    const english = stored('Your request in Worker support has an update', 'Open Worker support to see where it stands.');
    const spanish = stored('Tu solicitud en Apoyo para trabajadores tiene novedades', 'Abre Apoyo para trabajadores para ver en qué punto está.');
    expect(localizeActivityRow(english as never, 'es')).toMatchObject({ title: spanish.title, body: spanish.body });
    expect(localizeActivityRow(spanish as never, 'en')).toMatchObject({ title: english.title, body: english.body });
  });
});

describe('the status notice opens only in its own organization (ledger 1690)', () => {
  const notice = (organizationID: string | null, organizationScoped = true) => ({
    id: 'notice-1', title: 't', body: 'b', kind: 'general', readAt: null, createdAt: '2026-12-11T16:00:00Z',
    href: '/feature/member-support?source=accommodations', organizationScoped, organizationID,
  });
  it('keeps the link for the selected organization and leaves any other notice plain', async () => {
    const { noticeOpensHere, isOrganizationScopedNotice } = await import('../lib/notificationKinds');
    expect(isOrganizationScopedNotice('support.accommodation.updated')).toBe(true);
    expect(isOrganizationScopedNotice('peer.message')).toBe(false);
    expect(noticeOpensHere(notice('org-1'), 'org-1').href).toBe('/feature/member-support?source=accommodations');
    // Another organization's notice, or one written before the server named its organization, stays plain:
    // the app never switches the selected organization.
    expect(noticeOpensHere(notice('org-2'), 'org-1')).not.toHaveProperty('href');
    expect(noticeOpensHere(notice(null), 'org-1')).not.toHaveProperty('href');
    expect(noticeOpensHere(notice('org-1'), null)).not.toHaveProperty('href');
    // Other notices keep their destination.
    expect(noticeOpensHere(notice(null, false), 'org-1').href).toBe('/feature/member-support?source=accommodations');
  });
});

// #13841: use the shared reader's projection for each actual native actor.
async function openSupport(snapshot: Record<string, unknown>) {
  adapter.listHandoffs.mockResolvedValue({ items: [], nextCursor: null });
  adapter.load.mockImplementation(async actor => normalizeMemberSupportWorkspace({
    state: 'ready', organizationId: 'org-1', staff: true, ...snapshot,
  }, actor));
  view = await render(h(Requests));
  return view.container;
}

describe.each<'ios' | 'android'>(['ios', 'android'])('support privacy on %s', platform => {
  it('honors a worn worker hat even with a sole committee member assignment and mixed rows', async () => {
    setPlatform(platform);
    app.sampleHat = 'member';
    const container = await openSupport({
      accommodations: [request({ status: 'approved' }), request({ id: 'own', memberUserId: app.person, description: 'Own chair' })],
      hrContacts: [
        { id: 'own', memberUserId: app.person, purpose: 'Own contact' },
        { id: 'other', memberUserId: 'member-7', purpose: 'Private contact' },
      ],
      mentorshipPairs: [
        { id: 'mentor', mentorUserId: app.person, menteeUserId: 'a', mentorLabel: 'Own mentor role' },
        { id: 'mentee', mentorUserId: 'b', menteeUserId: app.person, menteeLabel: 'Own mentee role' },
        { id: 'other', mentorUserId: 'b', menteeUserId: 'a', mentorLabel: 'Private mentor' },
      ],
    });
    expect(adapter.load).toHaveBeenCalledWith(expect.objectContaining({ selectedHat: 'member', organizationRoles: ['steward'] }));
    expect(container.textContent).toContain('Own chair');
    expect(container.textContent).not.toMatch(/Start at 9 AM|Handoffs/);
    expect(adapter.listAccommodationHistory).not.toHaveBeenCalled();
    expect(adapter.listHandoffs).not.toHaveBeenCalled();
    await press(getExposed(container, 'HR contact'));
    expect(container.textContent).toContain('Own contact');
    expect(container.textContent).not.toContain('Private contact');
    await press(getExposed(container, 'Mentorship'));
    expect(container.textContent).toContain('Own mentor role');
    expect(container.textContent).toContain('Own mentee role');
    expect(container.textContent).not.toContain('Private mentor');
  });

  it.each(['coordinator', 'advisor', 'admin', 'vp'])('shows only protected figures to %s', async role => {
    setPlatform(platform);
    app.language = platform === 'ios' ? 'en' : 'es';
    app.organizationRoles = [role];
    const t = nativeUiText(app.language);
    const container = await openSupport({
      supportSummary: { floor: 25, accommodations: 25, hrContacts: null, emergencyAlerts: 40 },
      accommodationSummary: { open: 777 },
      accommodations: [request({ status: 'approved' })],
      hrContacts: [{ id: 'hr', memberUserId: 'member-7', purpose: 'Private call' }],
      mentorshipPairs: [{ id: 'pair', mentorUserId: 'mentor', menteeUserId: 'member-7' }],
    });
    expect(adapter.load).toHaveBeenCalledWith(expect.objectContaining({ selectedHat: role }));
    expect(container.textContent).toContain('25');
    expect(container.textContent).not.toMatch(/Avery Lake|777|Request history|Historial de solicitudes/);
    expect(() => getExposed(container, t('Requested accommodation'))).toThrow();
    expect(adapter.listAccommodationHistory).not.toHaveBeenCalled();
    await press(getExposed(container, t('Emergency rights')));
    expect(container.textContent).toContain('40');
    expect(() => getExposed(container, t('Private incident notes'))).toThrow();
    await press(getExposed(container, t('HR contact')));
    expect(container.textContent).toContain(t('Hidden to protect a small group.'));
    expect(container.textContent).not.toMatch(/Private call|· 0/);
    expect(() => getExposed(container, t('Contact purpose'))).toThrow();
    expect(getExposed(container, t('HR contact name'))).toBeTruthy();
    await press(getExposed(container, t('Mentorship')));
    expect(container.textContent).not.toMatch(/· 0|No mentorship pairing|No hay una pareja/);
    expect(getExposed(container, t('Create mentorship pair'))).toBeTruthy();
  });

  it.each([null, 0, 24, 29])('withholds %s under a higher floor even with stale rows', async count => {
    setPlatform(platform);
    app.organizationRoles = ['admin'];
    adapter.listAccommodationHistory.mockResolvedValue([]);
    adapter.load.mockResolvedValue({
      ...workspace([request({ status: 'denied' })]), supportAccess: { mode: 'totals' },
      supportSummary: { floor: 30, accommodations: count },
    });
    adapter.listHandoffs.mockResolvedValue({ items: [], nextCursor: null });
    view = await render(h(Requests));
    expect(view.container.textContent).toContain('Hidden to protect a small group.');
    expect(view.container.textContent).not.toMatch(/Avery Lake|24|29|· 0/);
    expect(adapter.listAccommodationHistory).not.toHaveBeenCalled();
  });

  it('gives a campaign committee member only authorized decisions and HR targets', async () => {
    setPlatform(platform);
    adapter.listHandoffs.mockRejectedValueOnce(Object.assign(new Error('not authorized'), { code: '42501' }));
    app.organizationRoles = [];
    app.chapterRoles = ['steward'];
    const container = await openSupport({
      accommodations: [request(), request({ id: 'own', memberUserId: app.person, canReview: false })],
      hrTargets: ['member-7'],
      mentorshipDirectory: [{ userId: 'member-7', label: 'Avery Lake' }, { userId: 'other', label: 'Uncovered' }],
    });
    expect(adapter.load).toHaveBeenCalledWith(expect.objectContaining({ selectedHat: 'steward' }));
    expect(container.querySelectorAll('[aria-label="Accommodation staff note"]')).toHaveLength(1);
    // #15783: their own handoffs are asked for; this server refuses them.
    expect(adapter.listHandoffs).toHaveBeenCalled();
    await press(getExposed(container, 'HR contact'));
    expect(container.textContent).toContain('Avery Lake');
    expect(container.textContent).not.toMatch(/Uncovered|Configure HR directory|Handoffs/);
  });

  it('keeps the worker workspace when a committee member save completes after switching hats', async () => {
    setPlatform(platform);
    let finish!: () => void;
    adapter.transitionAccommodation.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const container = await openSupport({
      accommodations: [request(), request({ id: 'own', memberUserId: app.person, memberLabel: 'Own request', canReview: false })],
    });
    await press(getExposed(container, 'Approve'));
    expect(adapter.transitionAccommodation).toHaveBeenCalledOnce();
    app.sampleHat = 'member';
    await view!.rerender(h(Requests));
    expect(container.textContent).toContain('Own request');
    await act(async () => { finish(); });
    expect(container.textContent).toContain('Own request');
    expect(container.textContent).not.toMatch(/Avery Lake|Loading member support|Request status updated|Refresh/);
    expect(adapter.load).toHaveBeenCalledTimes(2);
    expect(adapter.listHandoffs).toHaveBeenCalledOnce();
  });

  it('never requests an old committee card’s history under a new role', async () => {
    setPlatform(platform);
    adapter.listAccommodationHistory.mockResolvedValue([]);
    const container = await openSupport({
      accommodations: [request({ status: 'approved' })],
      supportSummary: { floor: 25, accommodations: 31 },
    });
    expect(adapter.listAccommodationHistory).toHaveBeenCalledTimes(1);
    app.organizationRoles = ['coordinator'];
    await view!.rerender(h(Requests));
    expect(container.textContent).toContain('31');
    expect(container.textContent).not.toContain('Avery Lake');
    expect(adapter.listAccommodationHistory).toHaveBeenCalledTimes(1);
  });

  it('names the readers and keeps a participant’s shared notes separate from other pairs', async () => {
    setPlatform(platform);
    app.organizationRoles = [];
    const container = await openSupport({
      staff: false, supportAccess: { hasCoveringSteward: true },
      mentorshipPairs: [
        { id: 'mine', mentorUserId: app.person, menteeUserId: 'member-7', notes: [{ id: 'a', body: 'Shared goal' }] },
        { id: 'other', mentorUserId: 'other', menteeUserId: 'member-7', notes: [{ id: 'b', body: 'Private goal' }] },
      ],
    });
    expect(container.textContent).toContain('Only you and the committee members who cover you');
    await press(getExposed(container, 'Mentorship'));
    expect(container.textContent).toContain('Only the mentor, the mentee and the committee members who cover the mentee');
    expect(container.textContent).toContain('Shared goal');
    expect(container.textContent).not.toContain('Private goal');
  });

  it('keeps ambiguous roles in worker and identifies missing coverage without a staff list', async () => {
    setPlatform(platform);
    app.organizationRoles = ['admin'];
    app.chapterRoles = ['steward'];
    app.language = platform === 'android' ? 'es' : 'en';
    const t = nativeUiText(app.language);
    const container = await openSupport({
      supportAccess: { hasCoveringSteward: false },
      accommodations: [request(), request({ id: 'own', memberUserId: app.person, memberLabel: 'Own request' })],
    });
    expect(adapter.load).toHaveBeenCalledWith(expect.objectContaining({ selectedHat: 'member' }));
    expect(container.textContent).toContain('Own request');
    expect(container.textContent).not.toContain('Avery Lake');
    for (const tab of [t('Accommodations'), t('HR contact'), t('Emergency rights')]) {
      await press(getExposed(container, tab));
      expect(container.textContent).toContain(app.language === 'es' ? 'Ahora mismo ningún miembro del comité te cubre.' : 'No committee member currently covers you.');
    }
    expect(adapter.listHandoffs).not.toHaveBeenCalled();
  });
});
