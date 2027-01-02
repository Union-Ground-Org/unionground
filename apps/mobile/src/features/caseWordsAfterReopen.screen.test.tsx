// @vitest-environment jsdom
// #16739, 12b: a save of the status got no answer. Here
// the person leaves the case and opens it again, through the real case page with
// the real case tools, clients and sign-in library over a network that is a
// stand-in. Offline the app opens no case, so the words are not shown then; they
// are there again as soon as the case can be opened.
// #15869, below: the same page after time away and after a new text size. Its open parts
// and picked choices stay, for the same person and while the page is open.
import { act, createElement as h, Profiler, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nativeCatalogLabel, nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import type { MemberCase } from '../models/member';
import type { shareMemberCasePacket } from '../services/casePacket';
import type { CaseReaders } from '../services/caseReaders';
import { openCaseSection } from '../testing/caseSections';
import { AccessibilityInfo, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { memberCaseActionsCopy } from './memberCaseActionsCopy';
import { clearHeldDrafts } from '../testing/retainedDraftHarness';
import { staffCaseTestSession } from '../testing/staffCaseFixtures';
import palette from '../theme/palette.json';
import { escalationWord } from '../../../../src/lib/stewardEscalation.js';
import { assignmentUnknownText } from '../../../../src/lib/assignmentNoticeText.js';
import { fillShareWords, stewardMemberShare } from '../../../../src/lib/stewardMemberShare.js';

type Assignment = 'assigned' | 'unassigned' | 'loading' | 'unknown';
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  assignment: 'assigned' as Assignment,
  share: vi.fn<typeof shareMemberCasePacket>(),
  // What the screen handed each staff card and the sheet.
  props: {} as Record<string, Record<string, unknown>>,
  haptic: vi.fn(async () => undefined),
  push: vi.fn<(href: unknown) => void>(),
  retryAssignment: vi.fn(),
  readers: vi.fn<(caseId: string | null) => Promise<CaseReaders>>(),
  focused: true, said: [] as string[], textSize: 1,
  // The assignment card itself, for the tests that are about it.
  assigns: false,
  // How many times each staff card's stand-in was mounted.
  mounts: {} as Record<string, number>,
}));

// A staff card's stand-in: a control named for the card, keeping what it was handed.
const card = vi.hoisted(() => (name: string) => async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return { [name]: (props: Record<string, unknown>) => {
    port.props[name] = props;
    useEffect(() => { port.mounts[name] = (port.mounts[name] ?? 0) + 1; }, []);
    return h(Pressable, { accessibilityLabel: name });
  } };
});

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../services/haptics', () => ({ haptics: { select: port.haptic, success: port.haptic, warning: port.haptic } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock('expo-router', () => ({ useIsFocused: () => port.focused, useLocalSearchParams: () => ({ id: 'case-1' }), useRouter: () => ({ push: port.push }), Redirect: () => null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { Fragment } = await import('react');
  // An iPhone lays a page out anew for another text size (FontScaleRelayout.tsx).
  // The stand-in's button does not say that it is the chosen one.
  const Button = (props: Parameters<typeof ui.Button>[0] & { selected?: boolean }) => h('span', { 'data-chosen': props.selected }, h(ui.Button, props));
  return { ...ui, Button, Screen: ({ children }: { children?: ReactNode }) => h(Fragment, { key: port.textSize }, children), StatusPill: ({ label }: { label: string }) => h('span', null, label), StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, ' ', body, action) };
});
vi.mock('../state/AppProvider', async () => {
  const { syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp(port.app) };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// The server, as far as this page asks it. The clients, the case loader and the
// cards' own services are the real ones: only the network under them is not.
type Answer = { status?: number; body?: unknown; bytes?: Uint8Array<ArrayBuffer> } | 'lost';
const server = vi.hoisted(() => ({
  open: true, row: {} as Record<string, unknown>,
  // Set for one test: what a table, a function or the quiet question answers. A promise is an answer that is late.
  tables: {} as Record<string, () => unknown>, rpcs: {} as Record<string, (args?: Record<string, unknown>) => unknown>, question: null as null | (() => unknown),
  asked: [] as string[], offline: false,
  // How long the page waits for a read before it says so (20 seconds, unless a test is about that).
  patience: 20_000,
}));
const NO_ANSWER = 'fetch failed: Could not connect to the server.';
const refusedBy = (message = 'not permitted for Hoa Dinh'): Answer => ({ status: 403, body: { code: '42501', message, details: null, hint: null } });
async function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.pathname.startsWith('/auth/v1/')) return auth(url.pathname);
  const sent = url.pathname.startsWith('/api/') ? JSON.parse(String(init?.body)) as { operation?: string; action?: string; fileId?: string } : null;
  const sealed = sent ? sent.operation ?? [url.pathname.slice('/api/'.length), sent.action].filter(Boolean).join(' ') : null;
  const name = sealed ?? url.pathname.split('/').pop() ?? '';
  const isRpc = sealed !== null || url.pathname.includes('/rpc/');
  const select = url.searchParams.get('select') ?? '';
  const quiet = !isRpc && name === 'member_cases' && select === 'id' && !url.searchParams.has('organization_id');
  server.asked.push(quiet ? 'question' : name);
  if (server.offline) throw new TypeError(NO_ANSWER);
  const own = isRpc ? server.rpcs[name] : quiet ? server.question ?? server.tables[name] : server.tables[name];
  const rows = name === 'member_cases' ? (server.open ? [server.row] : []) : [];
  const args: unknown = isRpc && !sent && init?.body ? JSON.parse(String(init.body)) : undefined;
  let answer = (own ? await (own as (args?: unknown) => unknown)(args) : undefined) as Answer | undefined;
  if (sent?.action === 'upload') answer ??= { body: { fileId: sent.fileId, status: 'uploaded' } };
  if (url.pathname === '/api/private-files') answer ??= { body: { fileId: sent?.fileId, status: 'clean' } };
  answer ??= isRpc ? { body: null } : { body: rows };
  if (answer === 'lost') throw new TypeError(NO_ANSWER);
  const status = answer.status ?? 200;
  if (answer.bytes) return new Response(answer.bytes, { status, headers: { 'content-type': 'application/pdf', 'X-Sensitive-Total-Bytes': String(answer.bytes.byteLength), 'X-Sensitive-Data-Version': 'v1' } });
  let body = answer.body;
  // One file is asked for by its id.
  const wanted = url.searchParams.get('id')?.replace('eq.', '');
  if (name === 'member_case_files' && wanted && Array.isArray(body)) body = (body as { id: string }[]).filter((row) => row.id === wanted);
  const one = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object') === true;
  if (status < 400 && one && Array.isArray(body)) {
    if (body.length !== 1) return new Response(JSON.stringify({ code: 'PGRST116', message: 'no rows', details: null, hint: null }), { status: 406, headers: { 'content-type': 'application/json' } });
    body = body[0];
  }
  const count = Array.isArray(body) ? body.length : 1;
  return new Response(JSON.stringify(body ?? null), { status, headers: { 'content-type': 'application/json', 'content-range': count ? `0-${count - 1}/*` : '*/*' } });
}
// The sign-in: the real library over the same network. The phone's store holds what the app has.
function auth(path: string): Response {
  if (!path.endsWith('/user')) throw new Error(`Nothing here renews or ends a sign-in: ${path}`);
  return new Response(JSON.stringify({ ...(port.app.session as Session).user, aud: 'authenticated' }), { headers: { 'content-type': 'application/json' } });
}
const phoneStore = {
  getItem: async (key: string) => (key.includes('code-verifier') || !port.app.session ? null
    : JSON.stringify({ refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600, expires_at: 4_102_444_800, ...port.app.session })),
  setItem: async () => undefined, removeItem: async () => undefined,
};
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'https://unionground-sample.supabase.co', supabasePublishableKey: 'public-test-key', portalBaseUrl: 'https://sample.unionground.example' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
vi.mock('@supabase/supabase-js', async (original) => {
  const sdk: typeof import('@supabase/supabase-js') = await original();
  return { ...sdk, createClient: (url: string, key: string, options: NonNullable<Parameters<typeof sdk.createClient>[2]>) => {
    const shared = Boolean(options.auth?.storage);
    const client = sdk.createClient(url, key, { ...options, db: { ...options.db, retry: false } as never, auth: shared ? { persistSession: true, storage: phoneStore, storageKey: 'phone', autoRefreshToken: false, detectSessionInUrl: false } : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    return client;
  } };
});
vi.mock('../services/caseAccessHistory', async (importOriginal) => {
  const actual: typeof import('../services/caseAccessHistory') = await importOriginal();
  return { ...actual, recordCaseAccess: async () => 'recorded' };
});
vi.mock('../lib/readDeadline', async (importOriginal) => {
  const actual: typeof import('../lib/readDeadline') = await importOriginal();
  return { ...actual, withReadDeadline: <T,>(request: Promise<T>, ms = server.patience) => actual.withReadDeadline(request, ms) };
});
vi.mock('../services/caseReaders', () => ({ loadMyCaseReaders: port.readers }));
vi.mock('../services/memberSwitches', () => ({ useMemberOrganizationSwitchRead: () => false }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York', resolvedViewerZone: 'America/New_York' }) }));
vi.mock('../services/casePacket', () => ({ casePacketSharingAvailable: async () => true, shareMemberCasePacket: port.share }));
vi.mock('../components/DateTimeField', async () => {
  const { Pressable } = await import('../testing/reactNativeStandIn');
  return { DateTimeField: ({ onChange }: { onChange: (date: Date) => void }) => h(Pressable, { accessibilityLabel: 'Pick the time', onPress: () => onChange(new Date('2026-12-09T15:00:00Z')) }) };
});
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children, ...props }: { children?: ReactNode; screenName?: string }) => { port.props.header = props; return h('div', { 'data-bar': props.screenName }, children); } }));
// The shared sheet, as far as this screen is concerned: a titled dialog that
// is on screen only while open and is told where focus returns.
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: (props: { open: boolean; title: string; onClose: () => void; returnFocusRef?: unknown; children?: ReactNode }) => {
    port.props.sheet = props;
    return props.open ? h('div', { role: 'dialog', 'aria-label': props.title }, props.children) : null;
  },
}));
vi.mock('../components/AttachmentPanel', card('AttachmentPanel'));
vi.mock('../components/CompassCaseHelp', card('CompassCaseHelp'));
vi.mock('../components/WageClaimDeadlinesCard', card('WageClaimDeadlinesCard'));
vi.mock('./PayAndProofSharedSections', card('MobileCaseAttachedPayProofSection'));
vi.mock('./CaseStewardAssignment', async (importOriginal) => {
  const actual: typeof import('./CaseStewardAssignment') = await importOriginal();
  const standIn = await card('CaseStewardAssignment')();
  return { ...actual, CaseStewardAssignment: (props: Parameters<typeof actual.CaseStewardAssignment>[0]) => h(port.assigns ? actual.CaseStewardAssignment : standIn.CaseStewardAssignment!, props as never) };
});
vi.mock('./CaseHandoffCard', card('CaseHandoffCard'));
vi.mock('./StewardCaseNoteCard', card('StewardCaseNoteCard'));
vi.mock('./MemberContactLogCard', card('MemberContactLogCard'));
vi.mock('./CoordinatorCaseWritesCard', card('CoordinatorCaseWritesCard'));
vi.mock('./StewardCaseAccessLimits', card('StewardCaseAccessLimits'));
vi.mock('./useAssignedStewardCase', () => ({ useAssignedStewardCase: () => ({ assignment: port.assignment, retry: port.retryAssignment }) }));

const CaseDetailScreen = (await import('../../app/issue/[id]')).default;

let screen: Rendered | null = null;
// Every test and every person has a sign-in of their own.
let tests = 0;
const container = () => screen!.container;
const settle = async () => {
  // Until nothing was asked for five turns: the sign-in library takes several of its own.
  for (let quiet = 0, asked = -1; quiet < 5; quiet += 1) { if (server.asked.length !== asked) { quiet = 0; asked = server.asked.length; } await flush(); }
};
const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
// Every commit as a person could read it: the bar's name and the page leave together or they do not.
const commits: string[] = [];
const drawn = () => h(Profiler, { id: 'case', onRender: () => { if (screen) commits.push(screen.container.innerHTML); } }, h(CaseDetailScreen));
async function redraw(app: Record<string, unknown>) {
  port.app = app;
  commits.length = 0;
  await screen!.rerender(drawn());
  await settle();
}

beforeEach(() => {
  clearHeldDrafts();
  tests += 1;
  vi.stubGlobal('fetch', network);
  Object.assign(port, { assignment: 'assigned', props: {}, mounts: {}, focused: true, said: [], textSize: 1, assigns: false });
  Object.assign(server, { open: true, tables: {}, rpcs: {}, question: null, asked: [], offline: false });
  Object.assign(server, { patience: 20_000 });
  server.rpcs = {
    get_grievance_identity_visibility: () => ({ body: { private: false, canChange: true } }),
    get_case_row_topic: () => ({ body: { shown: false, chapterShown: false, canChange: true } }),
    list_steward_message_recipients: () => ({ body: { recipients: [{ userId: 'coordinator-1', name: 'Jo Park', initials: 'JP', named: true }] } }),
    can_write_assigned_steward_case_files: () => ({ body: true }),
    list_retaliation: () => ({ body: { data: { reports: [], nextCursor: null } } }),
    record_member_file_opening: () => ({ body: { ok: true } }),
    get_my_chapter_memberships: () => ({ body: [{ chapterId: 'chapter-a', organizationId: 'org-a', selected: true }] }),
  };
  server.tables = {
    member_case_updates: () => ({ body: [{ id: 'u1', case_id: 'case-1', body: 'Filed with the employer.', created_at: '2026-12-10T12:00:00Z', occurred_on: null }] }),
    member_profiles: () => ({ body: [{ full_name: 'Hoa Dinh' }] }),
  };
  port.readers.mockReset().mockResolvedValue({ state: 'open', contact: null });
  const hear = (...words: unknown[]) => { port.said.push(String(words[0])); };
  vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(hear);
  vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(hear);
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe.each<['ios' | 'android', NativeLanguage]>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('an unconfirmed issue save, left and opened again (%s, %s)', (platform, language) => {
  const t = nativeUiText(language);
  const say = (english: string, spanish: string) => (language === 'es' ? spanish : english);
  const REASON = 'After the meeting';
  const unread = say('We could not confirm the change. Refresh and check what was saved before choosing to retry.', 'No pudimos confirmar el cambio. Actualiza y comprueba qué se guardó antes de decidir si lo vuelves a intentar.');
  const theirs: MemberCase = { id: 'case-1', ownerID: 'member-b', reference: 'GR-2026-41960', title: 'Overtime of Hoa Dinh', deadline: null, caseType: 'Pay', step: 'filed', status: 'active', updatedAt: '2026-12-10T12:00:00Z' };
  const person = (roles: string[]) => ({
    mode: 'authenticated', session: staffCaseTestSession('officer-s'), sessionRestricted: false, organizationID: 'org-a', authorizedRoles: roles, chapterRoles: roles, memberLanguage: language,
    dashboard: { member: { id: 'officer-s', chapterID: 'chapter-a', language, fullName: 'Someone' }, cases: [theirs] }, confirmedMembershipScope: [{ chapterID: 'chapter-a', organizationID: 'org-a' }],
    chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }],
    captureAccountSessionGuard: () => () => true, resumeDraftReads: { dashboard: true, memberships: true, staff: true },
  });
  const page = () => container().textContent ?? '';
  const tap = async (label: string) => { await press(getExposed(container(), label)); await settle(); };
  // The fold-out has the name of the field in it.
  const field = (label: string) => {
    const input = [...container().querySelectorAll('textarea')].find((node) => node.getAttribute('aria-label') === label);
    if (!input) throw new Error(`No field named ${label}`);
    return input;
  };
  const open = async () => { screen = await render(drawn()); await settle(); };
  const sent = () => server.asked.filter((name) => name === 'coordinator_update_case').length;
  const status = {
    role: 'coordinator', save: say('Save status', 'Guardar estado'),
    show: async () => { await openCaseSection(container(), t('Tools')); await settle(); await tap(say('Change issue status', 'Cambiar el estado del asunto')); },
    change: async () => { await tap(say('Resolved', 'Resuelto')); },
// The chosen status is drawn on its button; below, Save status is offered only while another one than the stored is chosen.
    there: () => { getExposed(container(), say('Resolved', 'Resuelto')); },
    unsure: say('We couldn’t confirm that the status was saved.', 'No pudimos confirmar si se guardó el estado.'),
  };

  it.each<[string, typeof status]>([['the status', status]])('keeps the words of %s in the open issue, shows no issue offline, and has them again once it opens', async (_name, form) => {
    setPlatform(platform);
    port.app = person([form.role]);
    server.row = { id: 'case-1', user_id: 'member-b', reference: 'GR-2026-41960', title: 'Overtime of Hoa Dinh', deadline: null, case_type: 'Pay', step: 'filed', status: 'active', updated_at: '2026-12-10T12:00:00Z',
      steward_name: 'Ana Ruiz', coordinator_name: null, steward_user_id: 'officer-s', coordinator_user_id: null, time_zone: 'America/New_York', articles: 'Article 21',
      description: null, incident_date: null, remedy_sought: null, filing_status: null };
    await open();
    await form.show();
    await form.change();
    await type(field(say('Reason for change', 'Motivo del cambio')), REASON);
    server.rpcs.coordinator_update_case = () => { server.offline = true; return 'lost'; };
    await tap(form.save);
    // The case is open: words and reason stay, locked, through failed checks.
    for (let checks = 0; checks < 2; checks += 1) {
      form.there();
      expect(field(say('Reason for change', 'Motivo del cambio')).value).toBe(REASON);
      expect(field(say('Reason for change', 'Motivo del cambio')).disabled).toBe(true);
      expect(page()).toContain(unread);
      await tap(say('Refresh and check', 'Actualizar y comprobar'));
    }
    // Left, and opened again while still offline: no case, so no words either.
    await screen!.unmount();
    await open();
    expect(page()).toContain(t('Issue not available'));
    for (const words of [REASON, unread, 'Article 5']) expect(container().innerHTML).not.toContain(words);
    // As soon as the case can be opened they are there, beside what is stored, and nothing was sent again.
    server.offline = false;
    delete server.rpcs.coordinator_update_case;
    await tap(t('Try again'));
    expect(page()).not.toContain(t('Issue not available'));
    await form.show();
    form.there();
    expect(field(say('Reason for change', 'Motivo del cambio')).value).toBe(REASON);
    expect(field(say('Reason for change', 'Motivo del cambio')).disabled).toBe(false);
    expect(page()).toContain(form.unsure);
    expect(getExposed(container(), form.save).getAttribute('aria-disabled')).not.toBe('true');
    expect(sent()).toBe(1);
  });
});

// #15869, seen on an iPhone 14 Pro: after about half a minute in Settings the open part of the
// case page was closed and the choice in it gone. The app had checked the sign-in and read the
// case again. A new text size does the same to the cards without any check.
describe.each<['ios' | 'android', NativeLanguage]>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('the open parts of an issue page (#15869, %s, %s)', (platform, language) => {
  const t = nativeUiText(language);
  const say = (english: string, spanish: string) => (language === 'es' ? spanish : english);
  const REASON = 'Typed words stay';
  const theirs: MemberCase = { id: 'case-1', ownerID: 'member-b', reference: 'GR-2026-41960', title: 'Overtime of Hoa Dinh', deadline: null, caseType: 'Pay', step: 'filed', status: 'active', updatedAt: '2026-12-10T12:00:00Z' };
  const person = (roles: string[], user = 'officer-s') => ({
    mode: 'authenticated', session: staffCaseTestSession(user), sessionRestricted: false, organizationID: 'org-a', authorizedRoles: roles, chapterRoles: roles, memberLanguage: language,
    dashboard: { member: { id: user, chapterID: 'chapter-a', language, fullName: 'Someone' }, cases: [theirs] }, confirmedMembershipScope: [{ chapterID: 'chapter-a', organizationID: 'org-a' }],
    chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }],
    captureAccountSessionGuard: () => () => true, resumeDraftReads: { dashboard: true, memberships: true, staff: true },
  });
  // As AppProvider clears the protected state, and as it fills it again: signed in first, the rest later.
  const unread = { dashboard: null, chapterMemberships: [], authorizedRoles: [], chapterRoles: [], resumeDraftReads: { dashboard: false, memberships: false, staff: false } };
  const timeAway = async (roles: string[]) => {
    await redraw({ ...person(roles), ...unread, mode: 'booting', privacyCovered: true });
    await redraw({ ...person(roles), ...unread });
    await redraw(person(roles));
  };
  const textSize = async (roles: string[]) => { port.textSize += 1; await redraw(person(roles)); };
  const both: [string, (roles: string[]) => Promise<void>][] = [['time away', timeAway], ['a new text size', textSize]];

  const page = () => container().textContent ?? '';
  const tap = async (label: string) => { await press(getExposed(container(), label)); await settle(); };
  const chosen = (label: string) => getExposed(container(), label).closest('[data-chosen]')?.getAttribute('data-chosen') === 'true';
  const openedPart = (label: string) => getExposed(container(), label).getAttribute('aria-expanded') === 'true';
  const field = (label: string) => {
    const input = [...container().querySelectorAll('textarea')].find((node) => node.getAttribute('aria-label') === label);
    if (!input) throw new Error(`No field named ${label}`);
    return input;
  };
  const sends = (name: string) => server.asked.filter((asked) => asked === name).length;
  const open = async (roles: string[], user?: string) => {
    setPlatform(platform);
    port.app = person(roles, user);
    screen = await render(drawn()); await settle();
  };
  const words = {
    status: say('Change issue status', 'Cambiar el estado del asunto'), resolved: say('Resolved', 'Resuelto'), reason: say('Reason for change', 'Motivo del cambio'), save: say('Save status', 'Guardar estado'),
    changed: say('This issue has changed since you opened it, so the status was not saved.', 'Este asunto cambió después de que lo abriste, así que no se guardó el estado.'),
    more: say('More issue tools', 'Más herramientas del asunto'), identity: say('Issue identity', 'Identidad del asunto'), lists: say('Follow-up reminders', 'Recordatorios de seguimiento'),
    check: say('Refresh and check', 'Actualizar y comprobar'),
  };
  const row = () => ({ id: 'case-1', user_id: 'member-b', organization_id: 'org-a', reference: 'GR-2026-41960', title: 'Overtime of Hoa Dinh', deadline: null, case_type: 'Pay', step: 'filed', status: 'active', updated_at: '2026-12-10T12:00:00Z',
    steward_name: 'Ana Ruiz', coordinator_name: null, steward_user_id: 'steward-1', coordinator_user_id: null, time_zone: 'America/New_York', articles: 'Article 21',
    description: null, incident_date: null, remedy_sought: null, filing_status: null });
  const colleague = (change: Record<string, unknown>) => { Object.assign(server.row, { updated_at: '2026-12-10T12:34:56Z' }, change); };
  const saves: Record<string, unknown>[] = [];
  beforeEach(() => {
    saves.length = 0;
    server.row = row();
    server.rpcs.coordinator_update_case = (args?: Record<string, unknown>) => { saves.push(args ?? {}); Object.assign(server.row, { status: args?.p_status }); return { body: { id: 'case-1', told: [] } }; };
    server.rpcs.casework_list_escalation_flags = () => ({ body: [] });
    server.rpcs.list_member_case_assignment_candidates = () => ({ body: [['steward-1', 'Ana Ruiz', 'steward'], ['steward-2', 'Ben Ode', 'steward'], ['steward-3', 'Cam Wu', 'steward'], ['coord-1', 'Dee Fox', 'coordinator'], ['coord-2', 'Eve Hall', 'coordinator']]
      .map(([userId, fullName, role]) => ({ userId, fullName, roles: [role] })) });
  });
  const pickStatus = async () => {
    await open(['coordinator']);
    await openCaseSection(container(), t('Tools')); await settle();
    await tap(words.status); await tap(words.resolved); await type(field(words.reason), REASON);
  };
  const statusThere = () => {
    expect(openedPart(words.status)).toBe(true);
    expect(chosen(words.resolved)).toBe(true);
    expect(field(words.reason).value).toBe(REASON);
  };

  it.each(both)('keeps the open tool, the status picked and the reason typed through %s, and sends it once', async (_name, happens) => {
    await pickStatus();
    await happens(['coordinator']);
    statusThere();
    expect(saves).toEqual([]);
    await tap(words.save);
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ p_status: 'resolved', p_reason: REASON });
  });

  it.each(both)('keeps a tool inside another one open through %s, and a closed one closed', async (_name, happens) => {
    port.app = person(['steward']);
    await open(['steward']);
    await openCaseSection(container(), t('Tools')); await settle();
    await tap(words.more); await tap(words.identity); await tap(words.lists); await tap(words.lists);
    await happens(['steward']);
    expect([openedPart(words.more), openedPart(words.identity), openedPart(words.lists)]).toEqual([true, true, false]);
  });

  it('shows the part as loading while the answer is slow, and fills it when it comes', async () => {
    await pickStatus();
    let answer: () => void = () => undefined;
    const late = new Promise<void>((resolve) => { answer = resolve; });
    server.tables.member_cases = () => late.then(() => ({ body: [server.row] }));
    await redraw({ ...person(['coordinator']), ...unread, mode: 'booting', privacyCovered: true });
    await redraw(person(['coordinator']));
    expect(page()).not.toContain(REASON);
    await act(async () => { answer(); await late; });
    await settle();
    statusThere();
    expect(saves).toEqual([]);
  });

  it('keeps the part open when the issue tools cannot be read, and has the choice again once they can', async () => {
    await pickStatus();
    let reads = 0;
    // The page itself is read; the tools' own read gets no answer.
    server.tables.member_cases = () => { reads += 1; return toolsFail && reads > 1 ? 'lost' : { body: [server.row] }; };
    let toolsFail = true;
    await redraw({ ...person(['coordinator']), ...unread, mode: 'booting', privacyCovered: true });
    await redraw(person(['coordinator']));
    expect(openedPart(words.status)).toBe(true);
    expect(saves).toEqual([]);
    toolsFail = false;
    await tap(words.check);
    statusThere();
  });

  it('does not save over what a colleague changed meanwhile without a word', async () => {
    await pickStatus();
    colleague({});
    await timeAway(['coordinator']);
    statusThere();
    await tap(words.save);
    expect(saves).toEqual([]);
    expect(page()).toContain(words.changed);
    statusThere();
    // Said once; the person decides.
    await tap(words.save);
    expect(saves).toHaveLength(1);
  });

  it('offers nothing to save when a colleague chose the same status meanwhile', async () => {
    await pickStatus();
    colleague({ status: 'resolved' });
    await timeAway(['coordinator']);
    expect(page()).toContain(`${say('Current status:', 'Estado actual:')} ${words.resolved}`);
    expect(getExposed(container(), words.save).getAttribute('aria-disabled')).toBe('true');
    await tap(words.save);
    expect(saves).toEqual([]);
  });

  it('shows another person on the same phone nothing of it, nor the same one once the role ended', async () => {
    for (const next of [person(['coordinator'], 'officer-t'), person(['steward'])]) {
      await pickStatus();
      await redraw({ ...next, ...unread, mode: 'booting', privacyCovered: true });
      await redraw(next);
      // Back to the one who chose it: it does not come back either.
      for (const app of [next, person(['coordinator'])]) {
        await redraw(app);
        await openCaseSection(container(), t('Tools')); await settle();
        expect(container().innerHTML).not.toContain(REASON);
        if ((app.authorizedRoles as string[]).includes('coordinator')) expect(openedPart(words.status)).toBe(false);
      }
      await screen!.unmount();
      clearHeldDrafts();
    }
  });

  it('forgets the open parts of a committee member whose issue went to somebody else, also when it comes back', async () => {
    await open(['steward']);
    await openCaseSection(container(), t('Tools')); await settle();
    await tap(words.more);
    port.assignment = 'loading';
    await redraw(person(['steward']));
    port.assignment = 'assigned';
    await redraw(person(['steward']));
    expect(openedPart(words.more)).toBe(true);
    port.assignment = 'unassigned';
    await redraw(person(['steward']));
    port.assignment = 'assigned';
    await redraw(person(['steward']));
    await openCaseSection(container(), t('Tools')); await settle();
    expect(openedPart(words.more)).toBe(false);
  });

  it.each(both)('keeps a long text unfolded for a committee member who only reads the issue, through %s', async (_name, happens) => {
    port.assignment = 'unassigned';
    server.row.description = `${'The shift was changed without notice. '.repeat(30)}The last words.`;
    await open(['steward']);
    await tap(`${t('Show the full text')}: ${t('What happened')}`);
    expect(page()).toContain('The last words.');
    await happens(['steward']);
    expect(page()).toContain('The last words.');
  });

  it('opens with every part closed when the page is opened anew', async () => {
    await pickStatus();
    await screen!.unmount();
    await open(['coordinator']);
    await openCaseSection(container(), t('Tools')); await settle();
    expect(openedPart(words.status)).toBe(false);
  });

  describe('the assignment', () => {
    const confirm = t('I confirm this assignment is correct for this issue.');
    const coordinators = say('Choose the campaign lead', 'Elegir líder de campaña');
    const assigned: Record<string, unknown>[] = [];
    const store = (args?: Record<string, unknown>) => {
      assigned.push(args ?? {});
      Object.assign(server.row, { steward_user_id: args?.p_steward, coordinator_user_id: args?.p_coordinator });
      return { body: {} };
    };
    const assign = async () => {
      port.assigns = true;
      await open(['coordinator']);
      await openCaseSection(container(), t('Tools')); await settle();
      await tap('Ben Ode'); await tap(coordinators); await tap('Eve Hall');
    };
    beforeEach(() => {
      assigned.length = 0;
      server.rpcs.assign_member_case = store;
    });

    it.each(both)('keeps both people picked through %s, and asks for the confirmation again', async (_name, happens) => {
      await assign();
      await tap(confirm);
      await happens(['coordinator']);
      expect(openedPart(coordinators)).toBe(true);
      expect([chosen('Ben Ode'), chosen('Eve Hall'), chosen(confirm)]).toEqual([true, true, false]);
      await tap(t('Save assignment'));
      expect(assigned).toEqual([]);
      await tap(confirm); await tap(t('Save assignment'));
      expect(assigned).toHaveLength(1);
      expect(assigned[0]).toMatchObject({ p_steward: 'steward-2', p_coordinator: 'coord-2', p_expected_steward_id: 'steward-1' });
    });

    it.each<[string, Record<string, unknown>, string]>([
      ['Committee', { steward_user_id: 'steward-3' }, t('This issue has a different committee member since you opened it, so nothing was saved just now. Check who the committee member is now, then confirm and save again if you still want this change.')],
      ['Campaign lead', { coordinator_user_id: 'coord-1' }, say('This issue has a different campaign lead since you opened it', 'Este asunto tiene otro líder de campaña desde que lo abriste')],
    ])('says that a colleague named another %s meanwhile', async (_who, change, said) => {
      await assign();
      colleague(change);
      await timeAway(['coordinator']);
      expect(page()).toContain(said);
      expect([chosen('Ben Ode'), chosen('Eve Hall'), chosen(confirm)]).toEqual([true, true, false]);
      expect(assigned).toEqual([]);
    });

    it('drops a pick the issue has caught up with', async () => {
      port.assigns = true;
      await open(['coordinator']);
      await openCaseSection(container(), t('Tools')); await settle();
      await tap('Ben Ode');
      colleague({ steward_user_id: 'steward-2' });
      await timeAway(['coordinator']);
      expect(page()).toContain(t('Assigned committee member: {name}', { name: 'Ben Ode' }));
      expect(() => getExposed(container(), confirm)).toThrow();
    });

    it('says both when a colleague named another committee member and another campaign lead meanwhile', async () => {
      await assign();
      colleague({ steward_user_id: 'steward-3', coordinator_user_id: 'coord-1' });
      await timeAway(['coordinator']);
      const steward = t('This issue has a different committee member since you opened it, so nothing was saved just now. Check who the committee member is now, then confirm and save again if you still want this change.');
      const coordinator = say('This issue has a different campaign lead since you opened it', 'Este asunto tiene otro líder de campaña desde que lo abriste');
      expect(page()).toContain(steward);
      expect(page()).toContain(coordinator);
      // Said once: the choice stands over the people named there.
      await timeAway(['coordinator']);
      expect(page()).not.toContain(steward);
      expect(page()).not.toContain(coordinator);
      expect([chosen('Ben Ode'), chosen('Eve Hall'), chosen(confirm)]).toEqual([true, true, false]);
    });

    it('calls a save stored only when everything it asked for is on the issue', async () => {
      await assign();
      await tap(confirm);
      server.rpcs.assign_member_case = () => new Promise(() => undefined);
      await tap(t('Save assignment'));
      // Ben alone, then Cam with Eve: two changes of a colleague. Ben with Eve never was there.
      for (const change of [{ steward_user_id: 'steward-2' }, { steward_user_id: 'steward-3', coordinator_user_id: 'coord-2' }]) {
        colleague(change);
        await timeAway(['coordinator']);
        expect(page()).not.toContain(t('Assignment saved.'));
      }
      await tap(t('Refresh the issue'));
      expect(page()).not.toContain(t('Assignment saved.'));
    });

    it.each(both)('does not call a save unanswered that was answered before %s', async (_name, happens) => {
      await assign();
      await tap(confirm);
      // The answer is in; only the reread of the page after it is still on its way.
      server.rpcs.assign_member_case = (args?: Record<string, unknown>) => { server.tables.member_cases = () => new Promise(() => undefined); return store(args); };
      await tap(t('Save assignment'));
      expect(assigned).toHaveLength(1);
      delete server.tables.member_cases;
      await happens(['coordinator']);
      expect(page()).toContain(t('Assigned committee member: {name}', { name: 'Ben Ode' }));
      expect(page()).not.toContain(assignmentUnknownText(language));
      expect(() => getExposed(container(), say('Discard pending assignment', 'Descartar la asignación pendiente'))).toThrow();
    });

    it.each(both.flatMap(([name, happens]) => [true, false].map((arrived): [string, boolean, typeof happens] => [name, arrived, happens])))('says after %s that a save on its way was not confirmed, and looks for it (it arrived: %s)', async (_name, arrived, happens) => {
      await assign();
      await tap(confirm);
      server.rpcs.assign_member_case = () => new Promise(() => undefined);
      await tap(t('Save assignment'));
      await happens(['coordinator']);
      const unsure = t('We couldn’t confirm the assignment. Your choice is still here: refresh the issue, then try again if it wasn’t saved.');
      expect(page()).toContain(unsure);
      expect(chosen('Ben Ode')).toBe(true);
      if (arrived) colleague({ steward_user_id: 'steward-2', coordinator_user_id: 'coord-2' });
      await tap(t('Refresh the issue'));
      expect(page()).not.toContain(unsure);
      if (arrived) { expect(page()).toContain(t('Assignment saved.')); return; }
      // Nobody changed anything, and nobody is said to have.
      expect(page()).not.toContain(t('This issue has a different committee member since you opened it, so nothing was saved just now. Check who the committee member is now, then confirm and save again if you still want this change.'));
      server.rpcs.assign_member_case = store;
      expect(chosen('Ben Ode')).toBe(true);
      await tap(confirm); await tap(t('Save assignment'));
      expect(assigned).toHaveLength(1);
    });
  });
  it('asks the server to store nothing by itself', async () => {
    await pickStatus();
    for (const [, happens] of both) await happens(['coordinator']);
    expect([sends('coordinator_update_case'), sends('assign_member_case')]).toEqual([0, 0]);
  });
});
