import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { refreshMemberConfiguration } from '../services/memberSwitches';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { openCaseSection } from '../testing/caseSections';
import type { MemberCase, MemberCaseDetail } from '../models/member';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import palette from '../theme/palette.json';
import { memberCaseActionsCopy } from './memberCaseActionsCopy';

// #8693: the case screen reloads its detail when a
// dashboard refresh replaces this case's row. AppProvider.refresh changes
// neither the mode nor the account, so the dashboard row is the only signal a
// retained case route has that its status, deadline or timeline moved.
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  switches: {} as Record<string, boolean>,
  loadCaseDetail: vi.fn<(userID: string, caseID: string, staff: boolean) => Promise<MemberCaseDetail | null>>(),
  rpc: vi.fn(async (name: string, _args?: unknown): Promise<{ data: unknown; error: null }> => ({
    data: name === 'get_member_organization_configuration'
      ? { organizationId: 'org-a', switches: port.switches }
      : { released: false },
    error: null,
  })),
  sharingAvailable: vi.fn(async () => true),
  share: vi.fn(async () => undefined),
}));
vi.mock('../components/WageClaimDeadlinesCard', () => ({ WageClaimDeadlinesCard: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../services/privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://app.unionground.example' }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `attempt-${Math.random().toString(36).slice(2)}` }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StatusPill: ({ label }: { label: string }) => h('span', null, label), StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action) };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true, useLocalSearchParams: () => ({ id: 'case-1' }), useRouter: () => ({ push: vi.fn() }), Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// #9240 PR E: the case cards' drafts wait in the draft holder; sync this
// fixture into it on each render, as the provider does, and start each
// test with nothing held.
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(port.app) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => null),
  loadCaseDetail: port.loadCaseDetail,
  createCapturedSessionRpcClient: () => ({ rpc: port.rpc }),
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: port.sharingAvailable, shareAsync: port.share }));
vi.mock('../lib/nativeDateTimePicker', async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return { loadNativeDateTimePicker: () => ({ onChange }: { onChange: (event: unknown) => void }) => h(Pressable, {
    accessibilityLabel: 'Pick a calendar day',
    onPress: () => onChange({ type: 'set', nativeEvent: { timestamp: Date.parse('2026-11-09T18:00:00Z') } }),
  }) };
});
vi.mock('../services/memberCaseActions', async importOriginal => {
  const actions: typeof import('../services/memberCaseActions') = await importOriginal();
  return {
    ...actions,
    verifyMemberCaseAccess: async () => true,
    addMemberCaseUpdate: async () => ({ kind: 'uncertain' }),
    listMemberRetaliationReports: async () => ({ kind: 'read', value: [] }),
  };
});
vi.mock('../components/PinnedHeader', () => ({
  PinnedHeaderScreen: ({ children, language = 'en' }: { children?: ReactNode; language?: NativeLanguage }) =>
    h('div', null, h('button', { 'aria-label': nativeUiText(language)('Back') }), children),
}));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
vi.mock('./CaseHandoffCard', () => ({ CaseHandoffCard: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ CaseRowTopicCard: () => null }));
vi.mock('./CoordinatorCaseWritesCard', () => ({ CoordinatorCaseWritesCard: () => null }));

const { default: CaseDetailScreen } = await import('../../app/issue/[id]');

function caseRow(deadline: string | null, updatedAt: string): MemberCase {
  return {
    id: 'case-1', reference: 'GR-2026-41960', title: 'Overtime assignment out of order', deadline,
    caseType: 'Pay', step: 'filed', status: 'active', updatedAt,
  };
}

function app(row: MemberCase) {
  return {
    mode: 'authenticated', session: { user: { id: 'member-a' } }, sessionRestricted: false,
    authorizedRoles: [], memberLanguage: 'en',
    dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [row] },
  };
}

const memberAccessToken = `e30.${Buffer.from(JSON.stringify({ session_id: '1baf12f1-398a-46cb-942e-96461019e562' })).toString('base64url')}.test`;

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); port.loadCaseDetail.mockReset(); });

beforeEach(() => { clearHeldDrafts(); });
describe.each<'ios' | 'android'>(['ios', 'android'])('issue detail on %s', (os) => {
  it.each(['Account shut off', 'Legal threat'])('shows calm steps on an existing %s issue only while enabled', async (caseType) => {
    setPlatform(os);
    const row = { ...caseRow(null, '2026-11-10T12:00:00Z'), caseType };
    const member = app(row);
    port.app = { ...member, organizationID: 'org-a', session: { ...member.session, access_token: 'fixture-member' } };
    port.loadCaseDetail.mockResolvedValueOnce({ item: row, updates: [] });
    port.switches = {};
    refreshMemberConfiguration();
    screen = await render(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain(caseType);
    expect(screen.container.textContent).not.toContain('What to do right now');

    port.switches = { 'features.cases.shut_off_and_legal_threat': true };
    await act(async () => { refreshMemberConfiguration(); });
    expect(screen.container.textContent).toContain('What to do right now');

    port.switches = { 'features.cases.shut_off_and_legal_threat': false };
    await act(async () => { refreshMemberConfiguration(); });
    expect(screen.container.textContent).not.toContain('What to do right now');
  });

  it.each([
    ['Step 2', 'Paso 2'],
    ['Open', 'Open'],
  ])('localizes the issue header and shows the correct step for %s in Spanish', async (stepLabel, shownStep) => {
    setPlatform(os);
    const row = { ...caseRow('2026-12-01', '2026-11-10T12:00:00Z'), stepLabel };
    port.app = { ...app(row), memberLanguage: 'es' };
    port.loadCaseDetail.mockResolvedValueOnce({ item: row, updates: [] });
    screen = await render(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain('Pago');
    expect(screen.container.textContent).toContain(`Paso actual${shownStep}`);
    // #12808: the Dec 1 deadline of this open case has passed, so the chip says so.
    expect(screen.container.textContent).toContain(`Plazo vencido · ${new Intl.DateTimeFormat('es-US', {
      year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
    }).format(new Date('2026-12-01T12:00:00Z'))}`);
    expect(screen.container.textContent).not.toContain('Current step');
  });

  it('localizes the update day, missing deadline and Back in a Spanish issue', async () => {
    setPlatform(os);
    const row = caseRow(null, '2024-10-01T02:00:00Z');
    port.app = { ...app(row), memberLanguage: 'es' };
    port.loadCaseDetail.mockResolvedValueOnce({ item: row, updates: [] });
    screen = await render(h(CaseDetailScreen));
    const day = new Intl.DateTimeFormat('es-US', {
      year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
    }).format(new Date('2024-09-30T12:00:00Z'));
    expect(screen.container.textContent).toContain('Activo');
    // #12808: no case deadline draws no chip (it contradicted a legal filing deadline).
    expect(screen.container.textContent).not.toContain('Sin fecha límite');
    expect(screen.container.textContent).toContain(`Actualizado ${day}`);
    expect(getExposed(screen.container, 'Atrás')).toBeTruthy();
    expect(screen.container.textContent).not.toContain('Updated');
    expect(screen.container.querySelector('[aria-label="Back"]')).toBeNull();
  });

  // #9529: the status pill reads in the member's language and never prints a stored status.
  it.each<['en' | 'es', string, string, string]>([
    ['en', 'active', 'Active', 'Activo'],
    ['es', 'active', 'Activo', 'Active'],
    ['en', 'resolved', 'Resolved', 'Resuelto'],
    ['es', 'resolved', 'Resuelto', 'Resolved'],
    ['en', 'on_hold_pending', 'Status unavailable', 'on hold'],
    ['es', 'on_hold_pending', 'Estado no disponible', 'on hold'],
  ])('labels the %s status pill for a stored %s issue', async (language, status, shown, hidden) => {
    setPlatform(os);
    const row = { ...caseRow('2026-12-01', '2026-11-10T12:00:00Z'), status };
    port.app = { ...app(row), memberLanguage: language };
    port.loadCaseDetail.mockResolvedValueOnce({ item: row, updates: [] });
    screen = await render(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain(shown);
    expect(screen.container.textContent).not.toContain(hidden);
    expect(screen.container.textContent).not.toMatch(/on_hold|On hold pending/i);
  });

  it('shows a pending issue, the read failure, and the retry outcome in Spanish', async () => {
    setPlatform(os);
    port.app = { ...app(caseRow('2026-12-01', '2026-11-10T12:00:00Z')), memberLanguage: 'es' };
    let reject!: (error: Error) => void;
    port.loadCaseDetail.mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; })).mockResolvedValueOnce(null);
    screen = await render(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain('Cargando asunto');
    expect(screen.container.textContent).toContain('Abriendo tu asunto.');

    await act(async () => { reject(new Error('read failed')); });
    expect(screen.container.textContent).toContain('Asunto no disponible');
    expect(screen.container.textContent).toContain('No se pudo cargar este asunto. Inténtalo de nuevo.');
    await press(getExposed(screen.container, 'Reintentar'));
    expect(port.loadCaseDetail).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).toContain('Es posible que este asunto se haya movido o que tu acceso haya cambiado.');
  });

  it.each<[NativeLanguage, string, string]>([
    ['en', 'We couldn’t check whether you can still open this issue. Try again.', 'Try again'],
    ['es', 'No pudimos comprobar si todavía puedes abrir este asunto. Inténtalo de nuevo.', 'Reintentar'],
  ])('offers a retry in %s when retained issue access cannot be verified, without losing an unconfirmed note', async (language, error, retry) => {
    setPlatform(os);
    const row = { ...caseRow(null, '2026-11-10T12:00:00Z'), ownerID: 'member-a' };
    const detail = { item: row, updates: [] };
    const access_token = memberAccessToken;
    const confirmed = { dashboard: true, memberships: true, staff: true };
    const signedIn = {
      ...app(row), session: { user: { id: 'member-a' }, access_token }, organizationID: 'org-a', memberLanguage: language,
      chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }],
      captureAccountSessionGuard: () => () => true, resumeDraftReads: confirmed,
    };
    port.app = signedIn;
    port.loadCaseDetail.mockResolvedValueOnce(detail);
    screen = await render(h(CaseDetailScreen));
    const copy = memberCaseActionsCopy[language];
    // The note sits under Timeline and the reports under Safety; what was typed
    // and an unconfirmed save stay while the other section shows.
    await openCaseSection(screen.container, 'Timeline', 'Cronología');
    await press(getExposed(screen.container, copy.note));
    await type(getExposed(screen.container, copy.noteBody), 'Retained worker note');
    await press(getExposed(screen.container, copy.saveNote));
    expect(screen.container.textContent).toContain(copy.uncertainNote);
    await openCaseSection(screen.container, 'Safety', 'Seguridad');
    await press(getExposed(screen.container, copy.safety));
    expect(screen.container.textContent).toContain(copy.reportsEmpty);

    port.app = { ...signedIn, resumeDraftReads: { ...confirmed, dashboard: false } };
    port.loadCaseDetail.mockResolvedValueOnce(detail);
    await screen.rerender(h(CaseDetailScreen));
    port.app = signedIn;
    port.loadCaseDetail.mockRejectedValueOnce(new Error('HTTP 502'));
    await screen.rerender(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain(row.title);
    expect(screen.container.textContent).toContain(copy.verify);
    expect(screen.container.textContent).not.toContain(copy.reportsEmpty);
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(error);
    expect(screen.container.querySelector('textarea')).toBeNull();

    port.loadCaseDetail.mockResolvedValueOnce(detail);
    await press(getExposed(screen.container, retry));
    expect(port.loadCaseDetail).toHaveBeenCalledTimes(4);
    expect(screen.container.textContent).not.toContain(error);
    expect(screen.container.textContent).toContain(copy.reportsEmpty);
    expect(screen.container.textContent).toContain(copy.uncertainNote);
    await openCaseSection(screen.container, 'Timeline', 'Cronología');
    const field = getExposed(screen.container, copy.noteBody) as HTMLTextAreaElement;
    expect(field.value).toBe('Retained worker note');
    expect(field.disabled).toBe(true);
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Issue timeline', 'Updates posted on this issue.', 'No issue updates have been posted yet.'],
    ['es', 'Cronología del asunto', 'Actualizaciones publicadas sobre este asunto.', 'Aún no se han publicado actualizaciones sobre este asunto.'],
  ])('shows the timeline copy in %s and leaves posted updates as written', async (language, heading, intro, empty) => {
    setPlatform(os);
    const row = caseRow('2026-12-01', '2026-11-10T12:00:00Z');
    const note = 'Safety';
    port.app = { ...app(row), memberLanguage: language };
    port.loadCaseDetail.mockResolvedValueOnce({ item: row, updates: [] });
    screen = await render(h(CaseDetailScreen));
    await openCaseSection(screen.container, 'Timeline', 'Cronología');
    expect(getExposed(screen.container, heading)).toBeTruthy();
    expect(screen.container.textContent).toContain(intro);
    expect(screen.container.textContent).toContain(empty);
    if (language === 'es') expect(screen.container.textContent).not.toMatch(/Issue timeline|Updates posted on this issue|No issue updates have been posted yet/);

    const updated = { ...row, updatedAt: '2026-11-11T12:00:00Z' };
    port.app = { ...app(updated), memberLanguage: language };
    port.loadCaseDetail.mockResolvedValueOnce({
      item: updated,
      updates: [{ id: 'u1', caseID: row.id, body: note, createdAt: updated.updatedAt }],
    });
    await screen.rerender(h(CaseDetailScreen));
    expect(getExposed(screen.container, heading)).toBeTruthy();
    expect(screen.container.textContent).toContain(note);
    expect(screen.container.textContent).not.toContain(empty);
  });

  it('reloads the issue after a dashboard refresh replaces its row', async () => {
    setPlatform(os);
    const first = caseRow('2026-12-01', '2026-11-10T12:00:00Z');
    port.loadCaseDetail.mockResolvedValueOnce({ item: first, updates: [{ id: 'u1', caseID: 'case-1', body: 'Filed with the employer.', createdAt: '2026-11-10T12:00:00Z' }] });
    port.app = app(first);
    screen = await render(h(CaseDetailScreen));
    expect(port.loadCaseDetail).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain('Filed with the employer.');
    expect(screen.container.textContent).not.toContain('Step 1 meeting scheduled.');

    // A successful refresh brings a new row for the same case: same mode,
    // same account, same route.
    const refreshed = caseRow('2026-12-15', '2026-11-13T12:00:00Z');
    port.loadCaseDetail.mockResolvedValueOnce({
      item: refreshed,
      updates: [
        { id: 'u2', caseID: 'case-1', body: 'Step 1 meeting scheduled.', createdAt: '2026-11-13T12:00:00Z' },
        { id: 'u1', caseID: 'case-1', body: 'Filed with the employer.', createdAt: '2026-11-10T12:00:00Z' },
      ],
    });
    port.app = app(refreshed);
    await screen.rerender(h(CaseDetailScreen));
    await screen.rerender(h(CaseDetailScreen));
    expect(port.loadCaseDetail).toHaveBeenCalledTimes(2);
    expect(port.loadCaseDetail).toHaveBeenLastCalledWith('member-a', 'case-1', false);
    expect(screen.container.textContent).toContain('Step 1 meeting scheduled.');
  });

  it.each([
    ['en', 'Note date: February 29, 2024', 'Note date: November 10, 2026'],
    ['es', 'Fecha de la nota: 29 de febrero de 2024', 'Fecha de la nota: 10 de noviembre de 2026'],
  ])('shows a neutral date for both selected and defaulted note days in %s', async (language, shownDate, defaultedDate) => {
    const first = caseRow(null, '2026-11-10T01:00:00Z');
    const staff = { id: 'staff', caseID: first.id, body: 'Staff update', createdAt: first.updatedAt, occurredOn: '2026-11-10' };
    const note = { id: 'note', caseID: first.id, body: 'Worker update', createdAt: first.updatedAt, occurredOn: '2024-02-29' };
    port.loadCaseDetail.mockResolvedValueOnce({ item: first, updates: [staff, note] });
    port.app = { ...app(first), memberLanguage: language };
    screen = await render(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain(shownDate);
    expect(screen.container.textContent).toContain(defaultedDate);

    const refreshed = { ...first, updatedAt: '2026-11-12T01:00:00Z' };
    port.app = { ...app(refreshed), memberLanguage: language };
    port.loadCaseDetail.mockResolvedValueOnce({ item: refreshed, updates: [staff, { ...note, body: 'Refreshed update' }] });
    await screen.rerender(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain(shownDate);
    expect(screen.container.textContent).toContain(defaultedDate);
    expect(screen.container.textContent).toContain('Refreshed update');
    expect(screen.container.textContent).toContain('Staff update');
  });
});

// #14553: the route's group clock stays on in demo
// practice, where the Member's note and retaliation forms need it; only the
// packet export is refused there.
it('keeps the group clock for a practice worker while the packet export stays refused', async () => {
  setPlatform('android');
  const row = { ...caseRow(null, '2026-11-10T12:00:00Z'), ownerID: 'member-a' };
  port.app = {
    ...app(row), session: { user: { id: 'member-a' }, access_token: memberAccessToken }, organizationID: 'org-a',
    chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }],
    captureAccountSessionGuard: () => () => true, resumeDraftReads: { dashboard: true, memberships: true, staff: true },
    sampleHat: 'member', sharedDemoVisit: true,
  };
  port.loadCaseDetail.mockResolvedValueOnce({ item: row, updates: [], packetDetails: {
    articles: null, description: null, incidentDate: null, remedySought: null, filingStatus: null, stewardName: null, coordinatorName: null,
  } });
  port.rpc.mockClear();
  port.sharingAvailable.mockClear();
  const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No live request belongs in practice'));
  try {
    screen = await render(h(CaseDetailScreen));
    const copy = memberCaseActionsCopy.en;
    const find = (selector: string) => screen!.container.querySelector<HTMLElement>(selector);
    expect(port.rpc).toHaveBeenCalledWith('get_group_time_zones', {});

    await openCaseSection(screen.container, 'Timeline');
    await press(getExposed(screen.container, copy.note));
    expect(find('[aria-label^="Date it happened"]')).not.toBeNull();
    await openCaseSection(screen.container, 'Safety');
    await press(getExposed(screen.container, copy.safety));
    expect(screen.container.textContent).not.toContain(copy.clockUnavailable);
    await type(getExposed(screen.container, copy.managementPerson), 'Supervisor');
    await type(getExposed(screen.container, copy.protectedActivity), 'I raised a concern');
    await type(getExposed(screen.container, copy.adverseAction), 'My shift was removed');
    await press(find('[aria-label^="Incident date and time"]')!);
    await press(getExposed(screen.container, 'Pick a calendar day'));
    await press(getExposed(screen.container, 'Pick a calendar day'));
    const submit = find(`[aria-label="${copy.submitReport}"]`)!;
    expect(submit.getAttribute('aria-disabled')).not.toBe('true');
    await press(submit);

    const exportPacket = find('[aria-label="Export issue packet"]')!;
    expect(exportPacket.getAttribute('aria-disabled')).toBe('true');
    expect(screen.container.textContent).toContain('Issue packet export is unavailable in demo practice.');
    await press(exportPacket);
    expect(port.sharingAvailable).not.toHaveBeenCalled();
    expect(port.share).not.toHaveBeenCalled();
    expect(port.rpc.mock.calls.map(([name]) => name).filter(name => name !== 'get_group_time_zones' && name !== 'get_member_organization_configuration')).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();
  } finally {
    fetched.mockRestore();
  }
});
