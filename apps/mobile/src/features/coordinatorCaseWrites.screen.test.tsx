// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import type { MemberCase, MemberCaseDetail } from '../models/member';
import palette from '../theme/palette.json';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// BUG-UG-NATIVE-IOS-STEWARD-CANNOT-WORK-AN-ASSIGNED-CASE-20261117
// (#9091), part 4: who gets the coordinator's case writes on the phone case
// screen: the coordinator hat only, as on the website's coordinator case
// panel. The card itself has its own test (CoordinatorCaseWritesCard.test.tsx).
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  loadCaseDetail: vi.fn<(userID: string, caseID: string, staff: boolean) => Promise<MemberCaseDetail | null>>(),
  rpc: vi.fn(),
  reads: [] as [string, string][][],
  access: [] as string[],
  accessFails: false,
  shown: null as boolean | null,
}));
// member_cases answers a row only for the case's assigned steward, as its row
// security and the steward_user_id filter do.
function from(table: string) {
  const filters: [string, string][] = [];
  const query = {
    select: () => query,
    eq: (column: string, value: string) => { filters.push([column, value]); return query; },
    maybeSingle: async () => {
      port.reads.push(filters);
      const own = table === 'member_cases' && filters.some(([c, v]) => c === 'id' && v === 'case-1') && filters.some(([c, v]) => c === 'steward_user_id' && v === STEWARD);
      return { data: own ? { id: 'case-1' } : null, error: null };
    },
  };
  return query;
}
vi.mock('../components/WageClaimDeadlinesCard', () => ({ WageClaimDeadlinesCard: () => null }));
vi.mock('./CaseStewardAssignment', () => ({ CaseStewardAssignment: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, children }: { open: boolean; title: string; children?: ReactNode }) => (open ? h('div', { role: 'dialog', 'aria-label': title }, children) : null),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../services/privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://app.unionground.example' }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `attempt-${Math.random().toString(36).slice(2)}` }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, StatusPill: ({ label }: { label: string }) => h('span', null, label), StateMessage: ({ title, body }: { title: string; body?: string }) => h('section', null, title, body) };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true, useLocalSearchParams: () => ({ id: 'case-1' }), useRouter: () => ({ push: vi.fn() }), Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// #9240 PR E: the case cards' drafts wait in the draft holder; sync this
// fixture into it on each render, as the provider does, and start each
// test with nothing held.
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({
    ...port.app,
    captureAccountSessionGuard: (actor: string) => () => (port.app.session as { user: { id: string } } | null)?.user.id === actor,
  }) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// #9120 access-history entries the screen writes; every other routine goes to port.rpc.
function rpc(name: string, args: Record<string, unknown>) {
  if (name !== 'record_member_access_event') return port.rpc(name, args);
  port.access.push(String(args.p_action));
  return Promise.resolve({ data: null, error: port.accessFails ? { code: '57014', message: 'timeout' } : null });
}
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user: { id: string } } | null) => stubSessionWriter(() => ({ rpc, from }), session?.user.id ?? 'signed-out'),
  loadCaseDetail: port.loadCaseDetail,
  getSupabaseClient: () => ({ rpc, from }),
}));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('../components/AttachmentPanel', () => ({ AttachmentPanel: () => null }));
vi.mock('./CaseHandoffCard', () => ({ CaseHandoffCard: () => null }));
vi.mock('./CaseRowTopicCards', () => ({ CaseRowTopicCard: () => null }));
// The stand-in card offers one button that reports a saved write, so the
// screen's after-write step can be checked without the real card.
vi.mock('./CoordinatorCaseWritesCard', () => ({
  CoordinatorCaseWritesCard: ({ caseID, onChanged }: { caseID: string; onChanged: () => Promise<unknown> }) => h('section', null,
    `Campaign lead writes for ${caseID}`,
    h('button', { 'aria-label': 'Report a saved campaign lead write', onClick: () => { void onChanged().then((reread) => { port.shown = reread !== null; }); } }, 'saved'),
  ),
}));
vi.mock('./StewardCaseNoteCard', () => ({ StewardCaseNoteCard: () => null }));

const { default: CaseDetailScreen } = await import('../../app/issue/[id]');

const STEWARD = 'steward-a';
const assigned: MemberCase = {
  id: 'case-1', ownerID: 'member-b', reference: 'GR-2026-41960', title: 'Overtime assignment out of order',
  deadline: '2026-12-01', caseType: 'Pay', step: 'intake', status: 'active', updatedAt: '2026-11-10T12:00:00Z',
};
const filed = { id: 'u1', caseID: 'case-1', body: 'Filed with the employer.', createdAt: '2026-11-10T12:00:00Z' };

function app(userID: string, roles: string[], language: 'en' | 'es' = 'en') {
  return {
    mode: 'authenticated', session: { user: { id: userID } }, sessionRestricted: false, organizationID: 'org-a',
    authorizedRoles: roles, memberLanguage: language,
    dashboard: { member: { id: userID, chapterID: 'chapter-a', language }, cases: [] },
  };
}

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount(); screen = null; setPlatform('ios');
  port.loadCaseDetail.mockReset(); port.rpc.mockReset(); port.reads = []; port.access = []; port.accessFails = false; port.shown = null;
});

beforeEach(() => { clearHeldDrafts(); });
describe.each<'ios' | 'android'>(['ios', 'android'])('campaign lead issue writes on %s', (os) => {
  it.each([
    ['a campaign lead', 'coordinator-c', ['coordinator'], true],
    ['the assigned committee member', STEWARD, ['steward'], false],
    ['the worker who owns the issue', 'member-b', [], false],
  ])('shows them to %s: %s', async (_who, userID, roles, shown) => {
    setPlatform(os);
    port.app = app(userID as string, roles as string[]);
    port.loadCaseDetail.mockResolvedValue({ item: assigned, updates: [filed] });
    screen = await render(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain('Filed with the employer.');
    expect(screen.container.textContent.includes('Campaign lead writes for case-1')).toBe(shown);
  });
});

// #10230: the member's own case screen showed its question card and its
// privacy note in English on a phone set to Spanish.
it('shows the worker\'s own issue help and privacy note in Spanish', async () => {
  port.app = app('member-b', [], 'es');
  port.loadCaseDetail.mockResolvedValue({ item: assigned, updates: [filed] });
  screen = await render(h(CaseDetailScreen));
  // The full notice opens from the sentence above the sections.
  expect(screen.container.textContent).toContain('Pueden ver este asunto tú, quien tenga tu asunto asignado como miembro del comité, quien sea líder de campaña del asunto, cada líder de campaña o miembro del comité que te cubre y las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización; no todas pueden abrir tus documentos.');
  await press(getExposed(screen.container, 'Ver los detalles exactos de acceso'));
  const text = screen.container.textContent;
  for (const spanish of ['¿Necesitas hacer una pregunta?', 'Tu conversación privada con el comité está separada de la cronología del asunto', 'En resumen: tú, quien tenga tu asunto asignado', 'Tú, quien tenga tu asunto asignado como miembro del comité y cada líder de campaña que te cubre pueden leer este asunto, sus notas y sus documentos.', 'pueden ver los datos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido). Si la organización permite que la Guía lea las notas de los asuntos, también pueden ver las tres notas más recientes del asunto (con el rol de Asesor/a, solo mientras no esté restringido).']) {
    expect(text).toContain(spanish);
  }
  expect(text).not.toMatch(/Need to ask a question|private steward conversation|Who can see this case|grievance coordinators who cover you can read|details and history/iu);
});

// #14811: a case an Advisor cannot open says why, keyed on the held roles (an
// Advisor who also coordinates included), never claiming the case is restricted.
describe.each<'ios' | 'android'>(['ios', 'android'])('an issue an Advisor cannot open on %s', (os) => {
  const advisorLine = 'An Advisor cannot open this issue here. Restricted issues are counted on the Advisor desk only, never opened.';
  it.each<[string, string[], 'en' | 'es', string]>([
    ['an Advisor', ['advisor'], 'en', advisorLine],
    ['an Advisor who also coordinates', ['coordinator', 'advisor'], 'en', advisorLine],
    ['an Advisor in Spanish', ['advisor'], 'es', 'Quien sea Asesor/a no puede abrir este asunto aquí. Los asuntos restringidos solo se cuentan en el Escritorio de asesoría, nunca se abren.'],
  ])('tells %s', async (_who, roles, language, line) => {
    setPlatform(os);
    port.app = app('advisor-a', roles, language);
    port.loadCaseDetail.mockResolvedValue(null);
    screen = await render(h(CaseDetailScreen));
    const text = screen.container.textContent;
    expect(text).toContain(line);
    expect(text).not.toMatch(/may be restricted|esté restringido/u);
  });

  it('keeps the ordinary line for a campaign lead', async () => {
    setPlatform(os);
    port.app = app('coordinator-c', ['coordinator']);
    port.loadCaseDetail.mockResolvedValue(null);
    screen = await render(h(CaseDetailScreen));
    expect(screen.container.textContent).toContain('This record may have moved, or your access may have changed.');
    expect(screen.container.textContent).not.toContain('An Advisor cannot open');
  });
});

// #12824 (ios-admin-129, android-admin-141, android-advisor-108): a staff hat
// was told to use "your private steward conversation" on the case screen.
it.each<['en' | 'es', string]>([['en', 'Messages are separate from the issue timeline'], ['es', 'Los mensajes están separados de la cronología del asunto']])(
  'words the question card for a campaign lead in %s', async (language, staffLine) => {
    port.app = app('coordinator-c', ['coordinator'], language);
    port.loadCaseDetail.mockResolvedValue({ item: assigned, updates: [filed] });
    screen = await render(h(CaseDetailScreen));
    const text = screen.container.textContent;
    expect(text).toContain(staffLine);
    expect(text).not.toMatch(/private steward conversation|conversación privada con (?:su|tu) delegado/iu);
  },
);

it('logs a campaign lead write in the worker\'s access history, then rereads the issue', async () => {
  port.app = app('coordinator-c', ['coordinator']);
  port.loadCaseDetail.mockResolvedValue({ item: assigned, updates: [filed] });
  screen = await render(h(CaseDetailScreen));
  await press(getExposed(screen.container, 'Report a saved campaign lead write'));
  // As the website's coordinator case panel does after each write (#9120).
  expect(port.access).toEqual(['viewed_case', 'updated_case']);
  expect(port.loadCaseDetail).toHaveBeenCalledTimes(2);
  expect(port.shown).toBe(true);
  expect(screen.container.textContent).not.toContain('its access-history entry could not be logged');
});

it('says so on the issue screen when the write could not be logged', async () => {
  port.app = app('coordinator-c', ['coordinator']);
  port.loadCaseDetail.mockResolvedValue({ item: assigned, updates: [filed] });
  screen = await render(h(CaseDetailScreen));
  port.accessFails = true;
  await press(getExposed(screen.container, 'Report a saved campaign lead write'));
  expect(port.access).toEqual(['viewed_case', 'updated_case']);
  expect(screen.container.textContent).toContain('The issue was saved, but its access-history entry could not be logged.');
});
