import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// REQ-UNIONGROUND-NATIVE-CHAPTER-ADMIN-NAMES-SINGLE-SIGN-ON-AFTER-RELEASE-20261113
// (#8611): the Chapter admin Enterprise controls card names single sign-on
// again once the sign-in options read says it is released, and names
// directory sync (SCIM) alone while it is held, while the read is out, after
// it fails and for a read taken under another session. The card is the real
// ChapterAdminScreen and the read is the real useSsoReleased. Signed out and
// preview never reach this screen; services/ssoRelease.test.tsx covers them.
const port = vi.hoisted(() => ({
  push: vi.fn(), connections: vi.fn(), signInOptions: vi.fn(), scimReleased: vi.fn(), setup: vi.fn(),
  proof: 'current' as 'current' | 'changed' | 'unavailable',
  app: {} as Record<string, unknown>,
}));
// LiveLivedInScreens' task cards open the shared BottomSheet (#13178), whose
// safe-area and gesture imports need the native runtime; it is proven in
// bottomSheet.screen.test.tsx.
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
// The form signature pad (#8699) on the live Forms screen draws with react-native-svg.
vi.mock('react-native-svg', () => ({ default: () => null, Polyline: () => null }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action) };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({}), useRouter: () => ({ push: port.push, dismissTo: vi.fn() }), useLocalSearchParams: () => ({}), Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => ({ ...stubSessionWriter(() => ({}), session?.user?.id ?? 'member-a'), check: async () => port.proof }),  getSupabaseClient: () => ({}), loadMobileFeatureEvidence: vi.fn(), loadMobileConnectionReadiness: port.connections, requestMobileConnectionSetup: port.setup, loadMobileScimReleased: port.scimReleased, CHAPTER_BOUND_EVIDENCE_KEYS: new Set(['steward', 'coordinator']) }));
vi.mock('../services/chapterVerification', () => ({ postChapterVerification: vi.fn() }));
vi.mock('../services/governance', async (original) => ({ ...(await original() as typeof import('../services/governance')), loadMobileOfficerRemovalDetails: async () => new Map() }));
vi.mock('../services/nativeCalendarExport', () => ({ isCalendarExportAvailable: () => false }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../services/analyticsPreference', () => ({ gatePageViewRecorder: (fn: unknown) => fn, useProductAnalyticsEnabled: () => false }));
vi.mock('../services/observability', () => ({ captureNativeScreen: vi.fn() }));
// The real released read runs; only the sign-in options answer is stubbed.
vi.mock('../lib/announce', async (original) => ({ ...(await original() as typeof import('../lib/announce')), queueAccessibilityAnnouncement: vi.fn(), useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../lib/screenBack', async (original) => ({ ...(await original() as typeof import('../lib/screenBack')), useScreenBackInterceptor: () => {} }));
vi.mock('../lib/useFeaturePageView', async (original) => ({ ...(await original() as typeof import('../lib/useFeaturePageView')), useFeaturePageView: () => {} }));
vi.mock('../lib/mi1AnalyticsShared', () => ({ normalizeMemberReportCard: () => null }));
vi.mock('../lib/connectedWorkflows', async (original) => ({ ...(await original() as typeof import('../lib/connectedWorkflows')), connectedWorkflowApi: () => null }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children), useScreenNameAlreadySpoken: () => ({ hiddenProps: {} }) }));
vi.mock('../components/SupportLink', () => ({ SupportLink: () => null }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({ subscribe: () => () => {}, getVersion: () => 0, channels: () => [] }) }));
vi.mock('../components/AskCompassButton', () => ({}));
vi.mock('../components/TransactionalAction', () => ({ useTransactionalAction: () => ({ done: false }) }));
vi.mock('../components/PressableScale', () => ({}));
vi.mock('../components/NumberFlow', () => ({}));
vi.mock('../components/StaffRolePicker', () => ({ StaffRolePicker: () => null }));
vi.mock('../components/WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../components/AttachmentPanel', () => ({}));
vi.mock('../components/QuarterlySurveyGate', () => ({}));
vi.mock('./LiveAppointmentsFeature', () => ({}));
vi.mock('./MemberSupportScreen', () => ({}));
vi.mock('./ChapterMembershipsScreen', () => ({}));
vi.mock('./ChapterInvitationsScreen', () => ({}));
vi.mock('./OrgStructureScreen', () => ({}));
vi.mock('./mi1/PayToolsScreen', () => ({}));
vi.mock('./mi1/Mi1FeatureScreen', () => ({}));
vi.mock('./mi1/Mi1AnalyticsScreen', () => ({}));
vi.mock('./mi1/ConnectionSuggestionsPanel', () => ({}));
vi.mock('./mi1/OrganizationIntelligenceScreens', () => ({}));
vi.mock('./mi1/Mi1QaFeatureScreen', () => ({}));
vi.mock('./learning/LearningContentManager', () => ({}));
vi.mock('./learning/LearningLibrarySection', () => ({}));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null, NativeOrgStartGuide: () => null }));
// The Work tab's own parts and the steward desk's reads.
vi.mock('./guideLayers/StaffGuides', () => ({ NativeStaffGuides: () => null }));
vi.mock('../components/StaffQuickCapture', () => ({ StaffQuickCapture: () => null }));
vi.mock('../services/memberSwitches', () => ({ useMemberSwitchRead: () => null, useMemberOrganizationSwitchRead: () => true }));
vi.mock('../lib/chrome', () => ({ useNativeTabContentInset: () => 0 }));
vi.mock('../services/stewardDeskSections', () => ({ loadStewardCaseload: vi.fn(), loadStewardBroadcasts: vi.fn(), loadStewardFormsForReview: vi.fn(), loadStewardRequests: vi.fn(), reviewStewardForm: vi.fn(), sendChapterBroadcast: vi.fn(), triageStewardRequest: vi.fn() }));
vi.mock('../services/stewardFormReview', () => ({ formatFormSubmittedAt: () => '', loadStewardFormReviewDetail: vi.fn(), stewardFormApprovalBlock: () => null }));
vi.mock('./ContextualPulseCard', () => ({}));
vi.mock('./RightsResumeReading', () => ({}));
vi.mock('./TaskDocumentHandoffProvider', () => ({}));
vi.mock('./WorkFilterPresetsCard', () => ({}));
vi.mock('./CaseRowTopicCards', () => ({}));


import { FeatureScreen } from './FeatureScreen';

const SCIM_ONLY = 'An organization Admin sets up directory sync on the website for the whole organization. You can still sign in with your existing email and password.';
const SSO_ONLY = 'An organization Admin sets up single sign-on on the website for the whole organization. You can still sign in with your existing email and password.';
const NEITHER = 'An organization Admin manages these settings for the whole organization on the website. You can still sign in with your existing email and password.';
const NAMES_SCIM = /\bSCIM\b|directory[\s-]*sync/i;
const SSO_AND_SCIM = 'An organization Admin sets up single sign-on and directory sync on the website for the whole organization. You can still sign in with your existing email and password.';

function signedIn(token: string, language = 'en') {
  return {
    mode: 'authenticated', session: { access_token: token, user: { id: 'admin-a' } }, memberLanguage: language, organizationID: 'org-a',
    authorizedRoles: ['admin'], chapterRoles: [], organizationRoles: ['admin'], staffRoleChoices: [],
    chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], refreshChapterMemberships: vi.fn(),
    captureAuthenticatedSessionGuard: () => () => true,
    dashboard: { member: { id: 'admin-a', chapterID: 'chapter-a', language }, cases: [] },
  };
}

function answer(sso: boolean) {
  return { providers: { google: false, apple: false }, released: { apple: false, google: false, sso }, passkeys: false };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

let screen: Rendered | null = null;
async function openAdmin(chapterLabel?: string) {
  screen = await render(h(FeatureScreen, { featureKey: 'admin', chapterLabel }));
  await act(async () => { await Promise.resolve(); });
  return screen.container;
}

// What the server answered: a new request, not a connection already active.
const SAVED = { alreadyActive: false };
beforeEach(() => {
  vi.clearAllMocks();
  port.app = signedIn('token-a');
  port.proof = 'current';
  port.connections.mockResolvedValue([]);
  port.setup.mockResolvedValue(SAVED);
  // Directory sync released unless a case holds it (#9037).
  port.scimReleased.mockResolvedValue(true);
});
afterEach(async () => { await screen?.unmount(); screen = null; });

it.each(['en', 'es'])('keeps the campaign heading beside its introduction in %s', async language => {
  port.app = { ...signedIn('token-a', language), notificationHistoryScope: 'login-a', staffScopeAvailable: true,
    chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }] };
  port.signInOptions.mockResolvedValue(answer(false));
  const card = await openAdmin('Branch');
  const title = language === 'es' ? 'Administración del espacio de trabajo' : 'Workspace admin';
  const intro = language === 'es'
    ? 'Conexiones opcionales que tu campaña puede configurar y el estado de cada una.'
    : 'Optional connections your branch can set up, each with its status.';
  expect(card.textContent).toContain(title + intro);
});

it.each([
  {
    language: 'en',
    statuses: ['Not set up', 'Setup in progress', 'Active', 'Needs attention', 'Status unavailable'],
    guidance: [
      'Your campaign chooses its providers.',
      'Before texting can start, your campaign must register its sender',
      'Your campaign sets up calendar access with its provider',
      'Campaign staff prepare and verify the library',
      'your existing email and password',
      'An organization Admin must check the connection before it can go live.',
      'This request does not name a provider.',
      'Confirm connection status',
    ],
  },
  {
    language: 'es',
    statuses: ['Sin configurar', 'Configuración en curso', 'Activo', 'Necesita atención', 'Estado no disponible'],
    guidance: [
      'Tu campaña elige a sus proveedores.',
      'Antes de enviar mensajes de texto, tu campaña debe registrar al remitente',
      'Tu campaña configura el acceso al calendario con su proveedor',
      'El personal de la campaña prepara y verifica la biblioteca',
      'tu correo electrónico y contraseña de siempre',
      'Quien sea Administrador/a de la organización debe revisar la conexión antes de que se pueda activar.',
      'Esta solicitud no indica el proveedor.',
      'Confirmar el estado de la conexión',
    ],
  },
])('explains all connection cards and status labels in $language', async ({ language, statuses, guidance }) => {
  port.app = signedIn('token-a', language);
  port.signInOptions.mockResolvedValue(answer(true));
  port.connections.mockResolvedValue([
    { capability: 'calendar_google', chapterID: 'chapter-a', status: 'configuring', publicMessage: 'Setup requested. An operator must verify the chapter-owned provider before activation.' },
    { capability: 'calendar_microsoft', chapterID: 'chapter-a', status: 'active' },
    { capability: 'cba', chapterID: 'chapter-a', status: 'error' },
    { capability: 'enterprise', chapterID: 'chapter-a', status: 'pending_provider' },
  ]);
  const card = await openAdmin();
  expect(statuses.filter((status) => !Array.from(card.querySelectorAll('*')).some((node) => node.textContent === status))).toEqual([]);
  expect(guidance.filter((line) => !card.textContent?.includes(line))).toEqual([]);
  expect(card.textContent).not.toMatch(/ship unset|OAuth|rollback|campaign corpus|chapter-owned provider|provisioned email|pending_provider/i);
  // #14688: the Notion integration was dropped; no card offers or names it.
  expect(card.textContent).not.toMatch(/notion/i);
});

// The Chapters page of a Secretary said "Member" (Dec 24, 2026).
it.each([['en', 'Committee · Secretary'], ['es', 'Comité · Secretario/a']])('names a campaign office on the Campaigns page (%s)', async (language, words) => {
  const chapter = { region: null, pinned: false, organizationRoles: [], chapterRoles: [] };
  port.app = { ...signedIn('offices', language), chapterMemberships: [
    { ...chapter, chapterID: 'chapter-a', name: 'Tamarack', selected: true, roles: ['steward'], offices: ['secretary'] },
    { ...chapter, chapterID: 'chapter-b', name: 'Alder Falls', selected: false, roles: [] },
  ] };
  const view = await render(h(FeatureScreen, { featureKey: 'chapters' }));
  try {
    const text = view.container.textContent?.replaceAll('\u2060', '') ?? '';
    expect(text).toContain(words);
    expect(text.slice(text.indexOf('Alder Falls'))).toContain(language === 'es' ? 'Trabajador' : 'Worker');
  } finally { await view.unmount(); }
});

// The turned-off label was drawn on the retired Notion card (#14688); a
// shipped connection that is turned off still draws it.
it.each([
  { language: 'en', turnedOff: 'Turned off' },
  { language: 'es', turnedOff: 'Desactivada' },
])('labels a turned-off connection in $language', async ({ language, turnedOff }) => {
  port.app = signedIn('token-a', language);
  port.signInOptions.mockResolvedValue(answer(true));
  port.connections.mockResolvedValue([{ capability: 'sms', chapterID: 'chapter-a', status: 'disabled' }]);
  const card = await openAdmin();
  expect(Array.from(card.querySelectorAll('*')).some((node) => node.textContent === turnedOff)).toBe(true);
});

it('renames the English connection guidance without rewriting provider names or messages', async () => {
  port.signInOptions.mockResolvedValue(answer(false));
  const read = deferred<{ capability: string; chapterID: string; status: string; providerLabel: string; publicMessage: string }[]>();
  port.connections.mockReturnValue(read.promise);
  const card = await openAdmin('Branch');
  expect(card.textContent).toContain('Workspace admin');
  expect(card.textContent).toContain('Optional connections your branch can set up');
  expect(card.textContent).toContain('Loading branch admin');
  await act(async () => { read.resolve([{ capability: 'calendar_microsoft', chapterID: 'chapter-a', status: 'disabled', providerLabel: 'Campaign Outlook calendar', publicMessage: 'County IT requires a campaign mailbox.' }]); });
  expect(card.textContent).toContain('Your branch sets up calendar access with its provider');
  expect(card.textContent).toContain('Provider for your branch: Campaign Outlook calendar');
  expect(card.textContent).toContain('County IT requires a campaign mailbox.');
});

describe('the Workspace admin Enterprise controls card', () => {

  it('names SCIM alone while single sign-on is held', async () => {
    port.signInOptions.mockResolvedValue(answer(false));
    const card = await openAdmin();
    expect(card.textContent).toContain(SCIM_ONLY);
    expect(card.textContent).not.toMatch(/\bSSO\b|single[\s-]*sign/i);
  });

  it('names SCIM alone after a failed read', async () => {
    port.signInOptions.mockRejectedValue(new Error('unavailable'));
    const card = await openAdmin();
    expect(card.textContent).toContain(SCIM_ONLY);
    expect(card.textContent).not.toMatch(/\bSSO\b|single[\s-]*sign/i);
  });

  // REQ-UNIONGROUND-HOLD-DIRECTORY-SYNC-WITH-SINGLE-SIGN-ON-20261117 (#9037):
  // directory sync is held with single sign-on and is named only once its own
  // control read says it is released.
  it('names neither feature while both are held', async () => {
    port.signInOptions.mockResolvedValue(answer(false));
    port.scimReleased.mockResolvedValue(false);
    const card = await openAdmin();
    expect(card.textContent).toContain('Enterprise controls');
    expect(card.textContent).toContain(NEITHER);
    expect(card.textContent).not.toMatch(/\bSSO\b|single[\s-]*sign/i);
    expect(card.textContent).not.toMatch(NAMES_SCIM);
  });

  it('does not name directory sync after its read fails or is refused, nor while it is out', async () => {
    port.signInOptions.mockResolvedValue(answer(false));
    port.scimReleased.mockRejectedValue({ code: '42501', message: 'not authorized' });
    let card = await openAdmin();
    expect(card.textContent).toContain(NEITHER);
    await screen!.unmount();
    port.scimReleased.mockReturnValue(new Promise(() => {}));
    card = await openAdmin();
    expect(card.textContent).toContain(NEITHER);
    expect(card.textContent).not.toMatch(NAMES_SCIM);
  });

  it('does not name directory sync for a released answer read under another session', async () => {
    port.signInOptions.mockResolvedValue(answer(false));
    port.scimReleased.mockResolvedValueOnce(true);
    const card = await openAdmin();
    expect(card.textContent).toContain(SCIM_ONLY);
    port.scimReleased.mockReturnValueOnce(new Promise(() => {}));
    port.app = signedIn('token-b');
    await screen!.rerender(h(FeatureScreen, { featureKey: 'admin' }));
    await act(async () => { await Promise.resolve(); });
    expect(card.textContent).toContain(NEITHER);
    expect(card.textContent).not.toMatch(NAMES_SCIM);
  });

  // Ledger 177 (#9045): while single sign-on is held, no server message
  // replaces the SCIM-only wording.
  it('keeps the SCIM-only wording while single sign-on is held, whatever the server message says', async () => {
    port.signInOptions.mockResolvedValue(answer(false));
    port.connections.mockResolvedValue([{ capability: 'enterprise', chapterID: 'chapter-a', status: 'unset', publicMessage: 'Single sign-on is ready for your organization.' }]);
    const card = await openAdmin();
    expect(card.textContent).toContain(SCIM_ONLY);
    expect(card.textContent).not.toContain('Single sign-on is ready for your organization.');
    expect(card.textContent).not.toMatch(/\bSSO\b|single[\s-]*sign/i);
  });
});

// Ledger 688 (#9429): Request setup review holds its control
// through the setup write, and reads the connections again only on current
// session proof after it.
describe('the Workspace admin setup request', () => {
  const REQUESTED = 'Setup review requested.';
  const SMS_REQUEST = 'Request setup review: SMS delivery';

  it.each<[string, string, string[]]>([
    ['en', 'Request setup review', ['SMS delivery', 'Google free/busy', 'Microsoft free/busy', 'Campaign reference library']],
    ['es', 'Solicitar revisión de la configuración', ['Envío de SMS', 'Disponibilidad en Google Calendar', 'Disponibilidad en el calendario de Microsoft', 'Biblioteca de referencia de la campaña']],
  ])('names the capability in each %s review action', async (language, action, capabilities) => {
    port.app.memberLanguage = language;
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    expect(exposedNames(card).filter((name) => name.startsWith(action))).toEqual(capabilities.map((capability) => `${action}: ${capability}`));
    await act(async () => { getExposed(card, `${action}: ${capabilities[2]}`).click(); });
    expect(port.setup).toHaveBeenCalledOnce();
    expect(port.setup).toHaveBeenCalledWith(expect.anything(), 'calendar_microsoft');
  });

  it('shows the Spanish provider setup copy and keeps the campaign’s own explanation', async () => {
    port.app.memberLanguage = 'es';
    port.signInOptions.mockResolvedValue(answer(false));
    port.scimReleased.mockResolvedValue(false);
    port.connections.mockResolvedValue([{ capability: 'calendar_microsoft', chapterID: 'chapter-a', status: 'disabled', providerLabel: 'County Outlook calendar', publicMessage: 'County IT does not allow outside calendar connections.' }]);
    const card = await openAdmin();

    expect(card.textContent).toContain('Conexiones opcionales');
    expect(card.textContent).toContain('Tu campaña configura el acceso al calendario con su proveedor');
    expect(card.textContent).toContain('Antes de enviar mensajes de texto, tu campaña debe registrar al remitente');
    expect(card.textContent).toContain('Proveedor de tu campaña: County Outlook calendar');
    expect(card.textContent).toContain('County IT does not allow outside calendar connections.');
    await act(async () => { getExposed(card, 'Solicitar revisión de la configuración: Envío de SMS').click(); });
    expect(port.setup).toHaveBeenCalledWith(expect.anything(), 'sms');
    expect(card.textContent).toContain('Se solicitó la revisión de la configuración.');
  });

  it('sends one setup request for two presses before the screen redraws', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    const write = deferred<typeof SAVED>();
    port.setup.mockReturnValue(write.promise);
    const card = await openAdmin();
    const request = getExposed(card, SMS_REQUEST);
    await act(async () => { request.click(); request.click(); });
    expect(port.setup).toHaveBeenCalledOnce();
    expect(getExposed(card, 'SMS delivery: Requesting…')).toBeTruthy();
    const googleRequest = getExposed(card, 'Request setup review: Google free/busy');
    expect(googleRequest.getAttribute('aria-description')).toBe('Wait for the current action to finish.');
    await act(async () => { googleRequest.click(); });
    expect(port.setup).toHaveBeenCalledOnce();
    await act(async () => { write.resolve(SAVED); });
    expect(card.textContent).toContain(REQUESTED);
  });

  it('reads the connections again after the setup write on current proof', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin('Branch');
    port.connections.mockClear();
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    expect(port.setup).toHaveBeenCalledOnce();
    expect(port.connections).toHaveBeenCalledOnce();
    expect(card.textContent).toContain(REQUESTED);
  });

  it('keeps the request notice but makes no connections read while session proof is unavailable', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    port.connections.mockClear();
    port.proof = 'unavailable';
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    expect(port.setup).toHaveBeenCalledOnce();
    expect(port.connections).not.toHaveBeenCalled();
    expect(card.textContent).toContain(REQUESTED);
  });

  // #15527: the request is saved; only the reread after it failed.
  it.each([
    ['en', SMS_REQUEST, 'Setup review requested. Refresh to see the latest status.', 'Refresh: SMS delivery', 'Refresh the saved change before making another change.', 'Setup in progress'],
    ['es', 'Solicitar revisión de la configuración: Envío de SMS', 'Se solicitó la revisión de la configuración. Actualiza para ver el estado más reciente.', 'Actualizar: Envío de SMS', 'Actualiza el cambio guardado antes de hacer otro cambio.', 'Configuración en curso'],
  ])('says a saved request was requested and offers a refresh when only the reread fails in %s', async (language, action, notice, refresh, held, saved) => {
    port.app.memberLanguage = language;
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    port.connections.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { getExposed(card, action).click(); });
    expect(card.textContent).toContain(notice);
    expect(card.textContent).not.toMatch(/not confirmed|No se confirmó/);
    expect(getExposed(card, action).getAttribute('aria-description')).toBe(held);
    await act(async () => { getExposed(card, action).click(); });
    expect(port.setup).toHaveBeenCalledOnce();

    port.connections.mockResolvedValue([{ capability: 'sms', chapterID: 'chapter-a', status: 'configuring' }]);
    await act(async () => { getExposed(card, refresh).click(); });
    expect(card.textContent).toContain(saved);
    expect(card.textContent).not.toContain(notice);
    expect(exposedNames(card)).not.toContain(refresh);
  });

  // #15532: asking again from the old rows can undo an approval made since, so
  // each card keeps its own hint until a read that began after its save lands.
  const STALE = 'Setup review requested. Refresh to see the latest status.';
  const SMS_REFRESH = 'Refresh: SMS delivery';
  const GOOGLE_REQUEST = 'Request setup review: Google free/busy';
  const HELD = 'Refresh the saved change before making another change.';
  const row = (capability: string, status: string) => ({ capability, chapterID: 'chapter-a', status });

  it.each(['fails', 'saves but is not reread'])('keeps the first card’s refresh hint when a second card’s request %s', async (outcome) => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    port.connections.mockRejectedValue(new Error('offline'));
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    if (outcome === 'fails') port.setup.mockRejectedValueOnce(new Error('The setup request was not confirmed. Refresh your Admin authorization and try again.'));
    await act(async () => { getExposed(card, GOOGLE_REQUEST).click(); });

    expect(getExposed(card, SMS_REQUEST).getAttribute('aria-description')).toBe(HELD);
    expect(card.textContent?.split(STALE)).toHaveLength(outcome === 'fails' ? 2 : 3);
    if (outcome === 'fails') expect(card.textContent).toContain('The setup request was not confirmed.');
    port.connections.mockResolvedValue([row('sms', 'active'), row('calendar_google', 'unset')]);
    await act(async () => { getExposed(card, SMS_REFRESH).click(); });
    expect(card.textContent).not.toContain(STALE);
    expect(exposedNames(card)).not.toContain(SMS_REQUEST);
    expect(getExposed(card, GOOGLE_REQUEST).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('clears the first card’s hint when a second card’s own reread lands', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    port.connections.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([row('sms', 'active'), row('calendar_google', 'configuring')]);
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    expect(card.textContent).toContain(STALE);
    await act(async () => { getExposed(card, GOOGLE_REQUEST).click(); });
    expect(card.textContent).not.toContain(STALE);
    expect(exposedNames(card)).not.toContain(SMS_REFRESH);
  });

  // A chapter mismatch shows Refresh chapter, a read the setup control does not hold.
  async function saveDuringAChapterRefresh() {
    port.signInOptions.mockResolvedValue(answer(true));
    port.connections.mockResolvedValueOnce([{ ...row('sms', 'unset'), chapterID: 'chapter-b' }]);
    const card = await openAdmin();
    const earlier = deferred<unknown[]>();
    port.connections.mockReturnValueOnce(earlier.promise);
    await act(async () => { getExposed(card, 'Refresh campaign').click(); });
    return { card, land: () => act(async () => { earlier.resolve([row('sms', 'unset')]); }) };
  }

  it('keeps the hint when the only read to land began before the save', async () => {
    const { card, land } = await saveDuringAChapterRefresh();
    port.connections.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    expect(card.textContent).toContain(STALE);
    await land();
    expect(card.textContent).toContain(STALE);
    expect(getExposed(card, SMS_REQUEST).getAttribute('aria-description')).toBe(HELD);
    await act(async () => { getExposed(card, SMS_REFRESH).click(); });
    expect(card.textContent).not.toContain(STALE);
  });

  it('keeps the hint when an earlier read lands while the request is still being saved', async () => {
    const { card, land } = await saveDuringAChapterRefresh();
    const write = deferred<typeof SAVED>();
    port.setup.mockReturnValueOnce(write.promise);
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    await land();
    port.connections.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { write.resolve(SAVED); });
    expect(card.textContent).toContain(STALE);
    expect(getExposed(card, SMS_REFRESH)).toBeTruthy();
  });

  it('does not let a read that began before the save replace the newer rows', async () => {
    const { card, land } = await saveDuringAChapterRefresh();
    port.connections.mockResolvedValueOnce([row('sms', 'active')]);
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    expect(exposedNames(card)).not.toContain(SMS_REQUEST);
    await land();
    expect(exposedNames(card)).not.toContain(SMS_REQUEST);
    expect(card.textContent).not.toContain(STALE);
  });

  // #15535: an Admin approved the connection while this screen showed older rows.
  it.each([
    ['en', SMS_REQUEST, 'This connection is already active. Nothing was changed.', 'This connection is already active. Refresh to see the latest status.', SMS_REFRESH, 'Active', /Setup review requested/],
    ['es', 'Solicitar revisión de la configuración: Envío de SMS', 'Esta conexión ya está activa. No se cambió nada.', 'Esta conexión ya está activa. Actualiza para ver el estado más reciente.', 'Actualizar: Envío de SMS', 'Activo', /Se solicitó la revisión/],
  ])('says the connection is already active, with its current status, in %s', async (language, action, settled, stale, refresh, active, requested) => {
    port.app.memberLanguage = language;
    port.signInOptions.mockResolvedValue(answer(true));
    port.setup.mockResolvedValue({ alreadyActive: true });
    const card = await openAdmin();
    port.connections.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { getExposed(card, action).click(); });
    expect(card.textContent).toContain(stale);
    expect(card.textContent).not.toMatch(requested);

    port.connections.mockResolvedValue([row('sms', 'active')]);
    await act(async () => { getExposed(card, refresh).click(); });
    expect(card.textContent).toContain(settled);
    expect(card.textContent).toContain(active);
    expect(exposedNames(card)).not.toContain(action);
  });

  it('drops the already-active answer once a read shows another status', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    port.setup.mockResolvedValue({ alreadyActive: true });
    const card = await openAdmin();
    port.connections.mockResolvedValue([row('sms', 'disabled')]);
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    expect(card.textContent).not.toContain('already active');
    expect(card.textContent).not.toContain(REQUESTED);
  });

  // #15544: the request was saved but its answer was lost; the card said "not
  // confirmed" beside Setup in progress once another card's reread landed.
  it.each(['configuring', 'active'])('drops a not-confirmed line once a later read shows the connection %s', async (status) => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    port.setup.mockRejectedValueOnce(new Error('The setup request was not confirmed. Refresh your Admin authorization and try again.'));
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    expect(card.textContent).toContain('The setup request was not confirmed.');
    port.connections.mockResolvedValue([row('sms', 'unset'), row('calendar_google', 'configuring')]);
    await act(async () => { getExposed(card, GOOGLE_REQUEST).click(); });
    expect(card.textContent).toContain('The setup request was not confirmed.');

    port.connections.mockResolvedValue([row('sms', status), row('calendar_google', 'configuring')]);
    await act(async () => { getExposed(card, 'Request setup review: Microsoft free/busy').click(); });
    expect(exposedNames(card)).not.toContain(SMS_REQUEST);
    expect(card.textContent).not.toContain('The setup request was not confirmed.');
  });

  it('keeps a not-confirmed line when the active row belongs to another campaign', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    port.setup.mockRejectedValueOnce(new Error('The setup request was not confirmed. Refresh your Admin authorization and try again.'));
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    port.connections.mockResolvedValue([{ ...row('sms', 'active'), chapterID: 'chapter-b' }]);
    await act(async () => { getExposed(card, GOOGLE_REQUEST).click(); });
    expect(exposedNames(card)).toContain('Refresh campaign');
    expect(card.textContent).toContain('The setup request was not confirmed.');
  });

  // #15575: turned off and on again, nobody asked a second time.
  it('does not bring the already-active answer back when the connection is active again', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    port.setup.mockResolvedValueOnce({ alreadyActive: true });
    const card = await openAdmin();
    const reread = async (status: string, press: string) => {
      port.connections.mockResolvedValue([row('sms', status)]);
      await act(async () => { getExposed(card, press).click(); });
    };
    await reread('active', SMS_REQUEST);
    expect(card.textContent).toContain('This connection is already active. Nothing was changed.');
    await reread('disabled', GOOGLE_REQUEST);
    expect(card.textContent).not.toContain('already active');
    await reread('active', GOOGLE_REQUEST);
    expect(exposedNames(card)).not.toContain(SMS_REQUEST);
    expect(card.textContent).not.toContain('already active');
  });

  async function showChapter(chapterID: string) {
    port.app = { ...port.app, chapterMemberships: [{ chapterID, selected: true }], dashboard: { member: { id: 'admin-a', chapterID, language: 'en' }, cases: [] } };
    await screen!.rerender(h(FeatureScreen, { featureKey: 'admin' }));
  }

  // #15544: the read on return began before the save, so its rows are old.
  it('shows the refresh hint for a request saved across a campaign switch and back', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    const write = deferred<typeof SAVED>();
    port.setup.mockReturnValueOnce(write.promise);
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    await showChapter('chapter-b');
    port.connections.mockResolvedValueOnce([row('sms', 'unset')]);
    await showChapter('chapter-a');
    port.connections.mockClear();
    await act(async () => { write.resolve(SAVED); });
    expect(port.connections).not.toHaveBeenCalled();
    expect(card.textContent).toContain(STALE);
    expect(getExposed(card, SMS_REQUEST).getAttribute('aria-description')).toBe(HELD);

    port.connections.mockResolvedValueOnce([row('sms', 'configuring')]);
    await act(async () => { getExposed(card, SMS_REFRESH).click(); });
    expect(card.textContent).not.toContain(STALE);
    expect(exposedNames(card)).not.toContain(SMS_REQUEST);
  });

  it('keeps a request saved while another campaign shows on its own campaign', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    const write = deferred<typeof SAVED>();
    port.setup.mockReturnValueOnce(write.promise);
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    await showChapter('chapter-b');
    await act(async () => { write.resolve(SAVED); });
    expect(card.textContent).not.toContain(REQUESTED);
    expect(getExposed(card, SMS_REQUEST).getAttribute('aria-disabled')).not.toBe('true');

    port.connections.mockResolvedValueOnce([row('sms', 'configuring')]);
    await showChapter('chapter-a');
    expect(card.textContent).toContain('Setup in progress');
    expect(card.textContent).toContain(REQUESTED);
    expect(card.textContent).not.toContain(STALE);
  });

  // #15575: the request failed while the person was away, or just after they came back.
  it.each([
    ['en', SMS_REQUEST, 'before', 'The setup request was not confirmed. Refresh your Admin authorization and try again.'],
    ['en', SMS_REQUEST, 'after', 'The setup request was not confirmed. Refresh your Admin authorization and try again.'],
    ['es', 'Solicitar revisión de la configuración: Envío de SMS', 'before', 'No se confirmó'],
  ])('says in %s that %s failed %s the return to its campaign', async (language, action, when, failure) => {
    port.app.memberLanguage = language;
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    let fail!: (error: Error) => void;
    port.setup.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const lose = () => act(async () => { fail(new Error('The setup request was not confirmed. Refresh your Admin authorization and try again.')); });
    await act(async () => { getExposed(card, action).click(); });
    await showChapter('chapter-b');
    if (when === 'before') {
      await lose();
      expect(card.textContent).not.toContain(failure);
    }
    await showChapter('chapter-a');
    if (when === 'after') await lose();
    expect(card.textContent).toContain(failure);
    expect(getExposed(card, action).getAttribute('aria-disabled')).not.toBe('true');
  });

  it.each(['saves', 'fails'])('says nothing to another account when a request it did not make %s', async (outcome) => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    const write = deferred<typeof SAVED>();
    port.setup.mockReturnValueOnce(write.promise);
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    port.app = { ...port.app, session: { access_token: 'token-b', user: { id: 'admin-b' } } };
    await screen!.rerender(h(FeatureScreen, { featureKey: 'admin' }));
    await act(async () => { if (outcome === 'saves') write.resolve(SAVED); else write.reject(new Error('The setup request was not confirmed.')); });
    expect(getExposed(card, SMS_REQUEST)).toBeTruthy();
    expect(card.textContent).not.toMatch(/not confirmed|Setup review requested/);
  });

  it('still says a request that failed was not confirmed, with no reread', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    port.connections.mockClear();
    port.setup.mockRejectedValueOnce(new Error('The account changed before this was sent.'));
    port.app.memberLanguage = 'es';
    await screen!.rerender(h(FeatureScreen, { featureKey: 'admin' }));
    await act(async () => { getExposed(card, 'Solicitar revisión de la configuración: Envío de SMS').click(); });
    expect(card.textContent).toContain('La cuenta cambió antes de que esto se enviara.');
    expect(card.textContent).not.toContain('Se solicitó la revisión de la configuración.');
    expect(port.connections).not.toHaveBeenCalled();
  });

  it('makes no connections read and shows no notice once the session has changed', async () => {
    port.signInOptions.mockResolvedValue(answer(true));
    const card = await openAdmin();
    port.connections.mockClear();
    port.proof = 'changed';
    await act(async () => { getExposed(card, SMS_REQUEST).click(); });
    expect(port.setup).toHaveBeenCalledOnce();
    expect(port.connections).not.toHaveBeenCalled();
    expect(card.textContent).not.toContain(REQUESTED);
  });
});

it.each([
  ['en', 'Refresh branch', 'Your branch could not be refreshed. Try again.', 'memberships'],
  ['es', 'Actualizar campaña', 'No se pudo actualizar tu campaña. Inténtalo de nuevo.', 'connections'],
])('keeps Refresh campaign available after a %s refresh failure', async (language, label, refusal, failingRead) => {
  port.app.memberLanguage = language;
  port.signInOptions.mockResolvedValue(answer(false));
  const refresh = vi.mocked(port.app.refreshChapterMemberships as () => Promise<void>);
  const originalRow = { chapterID: 'chapter-b', capability: 'enterprise', status: 'unset' };
  const first = deferred<void>();
  const rows = deferred<typeof originalRow[]>();
  refresh.mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
  port.connections.mockResolvedValueOnce([originalRow])
    .mockImplementationOnce(() => failingRead === 'connections' ? rows.promise : Promise.resolve([]))
    .mockResolvedValue([]);
  const card = await openAdmin('Branch');
  const button = getExposed(card, label);

  await act(async () => { button.click(); button.click(); });
  const busyAtClick = button.getAttribute('aria-disabled');
  let busyDuringReread: string | null = null;
  if (failingRead === 'memberships') {
    await act(async () => { first.reject(new Error('fixture offline')); });
  } else {
    await act(async () => { first.resolve(); });
    busyDuringReread = button.getAttribute('aria-disabled');
    await act(async () => { rows.reject(new Error('fixture offline')); });
  }
  expect(card.textContent).toContain(refusal);
  expect(busyAtClick).toBe('true');
  if (failingRead === 'connections') expect(busyDuringReread).toBe('true');
  expect(port.connections).toHaveBeenCalledTimes(failingRead === 'memberships' ? 1 : 2);
  expect(refresh).toHaveBeenCalledOnce();
  expect(button.getAttribute('aria-disabled')).toBeNull();

  await act(async () => { button.click(); });
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(port.connections).toHaveBeenCalledTimes(failingRead === 'memberships' ? 2 : 3);
  expect(card.textContent).not.toContain(refusal);
  expect(card.contains(button)).toBe(false);
});
