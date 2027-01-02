// @vitest-environment jsdom
// #16929: a Steward loses a case while they work on its documents, and only the
// file service says so. The real case page, documents panel, upload, safety check
// and opening send their own requests through the real sign-in library, over a
// network that is a stand-in. A confirmed 403 of the file service makes the page
// ask for the case row once; the row alone decides whether the case stays.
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
  focused: true, said: [] as string[],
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
  return { ...ui, StatusPill: ({ label }: { label: string }) => h('span', null, label), StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, ' ', body, action) };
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
  tables: {} as Record<string, () => unknown>, rpcs: {} as Record<string, (args?: never) => unknown>, question: null as null | (() => unknown),
  asked: [] as string[],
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
// The panel, the upload, the safety check and the opening are the real ones, with
// their own requests. Only the phone's disk, picker and viewer are not.
const PICKED = 'file:///cache/ug-attachment-cache-v1/picked.pdf';
const disk = vi.hoisted(() => ({ held: new Map<string, Uint8Array<ArrayBuffer>>(), opened: [] as string[] }));
vi.mock('expo-file-system', () => {
  type Part = string | { uri: string };
  const uriOf = (parts: Part[]) => parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: Part[]) { this.uri = uriOf(parts); }
    get exists() { return disk.held.has(this.uri); }
    get size() { return disk.held.get(this.uri)?.byteLength ?? 0; }
    create() { disk.held.set(this.uri, new Uint8Array()); }
    write(bytes: Uint8Array<ArrayBuffer>) { disk.held.set(this.uri, bytes); }
    async copy(to: { uri: string }) { disk.held.set(to.uri, disk.held.get(this.uri)!.slice()); }
    delete() { disk.held.delete(this.uri); }
    async arrayBuffer() { return disk.held.get(this.uri)!.slice().buffer; }
  }
  class Directory { uri: string; exists = true; constructor(...parts: Part[]) { this.uri = uriOf(parts); } create() {} delete() {} list() { return []; } }
  return { File, Directory, Paths: { cache: { uri: 'file:///cache' } } };
});
vi.mock('expo/fetch', () => ({ fetch: network }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: async (uri: string) => { disk.opened.push(uri); } }));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-image-manipulator', () => ({}));
vi.mock('expo-document-picker', () => ({}));
vi.mock('../services/attachments', async (importOriginal) => {
  const actual: typeof import('../services/attachments') = await importOriginal();
  return { ...actual, pickAuthorizedDocument: async () => {
    disk.held.set(PICKED, new Uint8Array(12).fill(37));
    return { uri: PICKED, filename: 'picked.pdf', mimeType: 'application/pdf', sizeBytes: 12, cacheOwned: true };
  } };
});
vi.mock('../components/CompassCaseHelp', card('CompassCaseHelp'));
vi.mock('../components/WageClaimDeadlinesCard', card('WageClaimDeadlinesCard'));
vi.mock('./PayAndProofSharedSections', card('MobileCaseAttachedPayProofSection'));
vi.mock('./CaseStewardAssignment', card('CaseStewardAssignment'));
vi.mock('./CaseHandoffCard', card('CaseHandoffCard'));
// The note card stands for a card that holds typed words.
vi.mock('./StewardCaseNoteCard', async () => {
  const { TextInput } = await import('../testing/reactNativeStandIn');
  return { StewardCaseNoteCard: (props: Record<string, unknown>) => {
    const [words, setWords] = useState('');
    port.props.StewardCaseNoteCard = props;
    return h(TextInput, { accessibilityLabel: 'Note on the issue', value: words, onChangeText: setWords });
  } };
});
vi.mock('./MemberContactLogCard', card('MemberContactLogCard'));
vi.mock('./CoordinatorCaseWritesCard', card('CoordinatorCaseWritesCard'));
vi.mock('./CoordinatorStaffCaseTools', card('CoordinatorStaffCaseTools'));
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
  Object.assign(port, { assignment: 'assigned', props: {}, mounts: {}, focused: true, said: [] });
  Object.assign(server, { open: true, tables: {}, rpcs: {}, question: null, asked: [] });
  Object.assign(server, { patience: 20_000 });
  disk.held.clear(); disk.opened.length = 0;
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
describe.each<['ios' | 'android', NativeLanguage]>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('an issue whose access has ended (%s, %s)', (platform, language) => {
  const t = nativeUiText(language);
  const say = (english: string, spanishWords: string) => (language === 'es' ? spanishWords : english);
  const unchecked = say('We couldn’t check whether you can still open this issue. Try again.', 'No pudimos comprobar si todavía puedes abrir este asunto. Inténtalo de nuevo.');
  const notLoaded = say('This issue didn’t load. Try again.', 'No se pudo cargar este asunto. Inténtalo de nuevo.');
  const moved = t('This record may have moved, or your access may have changed.');
  const cannot = t('Your account can’t open this issue.');
  const notPermitted = say('Your current role or assignment does not permit this change.', 'Tu función o asignación actual no permite este cambio.');
  const member = memberCaseActionsCopy[language];
  const title = 'Overtime of Hoa Dinh · Test worker · GR-2026-41960';
  const secrets = ['Overtime of', 'Test worker', 'GR-2026-41960', 'Filed with the employer.', 'Three overtime hours are missing.', 'Pay the three hours.'];
  const theirs: MemberCase = { id: 'case-1', ownerID: 'member-b', reference: 'GR-2026-41960', title, deadline: null, caseType: 'Pay', step: 'filed', status: 'active', updatedAt: '2026-12-10T12:00:00Z' };
  const person = (userID: string, roles: string[], more: Record<string, unknown> = {}) => ({
    mode: 'authenticated', session: staffCaseTestSession(userID, undefined, tests * 1000 + userID.charCodeAt(userID.length - 1)), sessionRestricted: false, organizationID: 'org-a', authorizedRoles: roles, memberLanguage: language,
    dashboard: { member: { id: userID, chapterID: 'chapter-a', language, fullName: 'Someone' }, cases: [theirs] }, confirmedMembershipScope: [{ chapterID: 'chapter-a', organizationID: 'org-a' }],
    chapterMemberships: [{ chapterID: 'chapter-a', organizationID: 'org-a', selected: true }],
    captureAccountSessionGuard: () => () => true, resumeDraftReads: { dashboard: true, memberships: true, staff: true }, ...more,
  });
  const steward = (more: Record<string, unknown> = {}) => person('officer-s', ['steward'], more);
  const page = () => container().textContent ?? '';
  const onScreen = () => {
    for (const words of secrets) expect(page()).toContain(words);
    expect(port.props.header?.screenName).toBe('Overtime of Hoa Dinh');
  };
  const open = async (app: Record<string, unknown> = steward()) => {
    setPlatform(platform);
    port.app = app;
    server.row = { id: 'case-1', user_id: 'member-b', reference: 'GR-2026-41960', title, deadline: null, case_type: 'Pay', step: 'filed', status: 'active', updated_at: '2026-12-10T12:00:00Z',
      steward_name: 'Ana Ruiz', coordinator_name: null, steward_user_id: 'officer-s', coordinator_user_id: null, time_zone: 'America/New_York', articles: 'Article 21',
      description: 'Three overtime hours are missing.', incident_date: null, remedy_sought: 'Pay the three hours.', filing_status: null };
    screen = await render(drawn());
    await settle();
    onScreen();
    commits.length = 0;
    server.asked.length = 0;
  };
  const gone = (why = moved) => {
    for (const words of [...secrets, 'Hoa Dinh', 'Ana Ruiz']) expect(container().innerHTML).not.toContain(words);
    for (const control of [t('Issue timeline'), 'Note on the issue', t('Refresh attachments'), say('More issue tools', 'Más herramientas del asunto')]) expect(exposedNames(container())).not.toContain(control);
    expect(container().querySelector('[data-testid="case-sections"], [role="dialog"]')).toBeNull();
    expect(port.props.header?.screenName).toBe(t('Issue'));
    expect(page()).toContain(t('Issue not available'));
    expect(page()).toContain(why);
    // The name in the top bar and the case were never apart on the way here.
    for (const commit of commits) expect(commit.includes('data-bar="Overtime of Hoa Dinh"'), commit).toBe(commit.includes('Filed with the employer.'));
    for (const words of [...secrets, 'Hoa Dinh']) expect(port.said.join(' ')).not.toContain(words);
  };
  const questions = () => server.asked.filter((name) => name === 'question').length;
  const later = () => { let answer!: (value: Answer) => void; const promise = new Promise<Answer>((resolve) => { answer = resolve; }); return { promise, answer: async (value: Answer) => { await act(async () => { answer(value); }); await settle(); } }; };
  const tap = async (label: string) => { await press(getExposed(container(), label)); await settle(); };
  const leave = async () => { port.focused = false; await redraw(port.app); };
  const comeBack = async () => { port.focused = true; await redraw(port.app); };
  const typed = () => (getExposed(container(), 'Note on the issue') as HTMLInputElement).value;
  const typeReason = async () => { await openCaseSection(container(), t('Overview')); await type(getExposed(container(), 'Note on the issue'), 'Meeting held on Monday'); };
  const stillTyped = async () => { await openCaseSection(container(), t('Overview')); expect(typed()).toBe('Meeting held on Monday'); };
  /** From now on the server gives this person no such case, or refuses it. */
  const endAccess = (how: 'none' | 'refused' = 'none') => {
    server.open = false;
    if (how === 'refused') server.tables.member_cases = () => refusedBy('permission denied for Hoa Dinh');
  };
  const endings: ('none' | 'refused')[] = ['none', 'refused'];
    const LISTED = '3f0a2b1c-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    const fileRow = (id: string, filename: string) => ({ id, case_id: 'case-1', bucket_id: 'case-files', object_name: `org-a/${id}`, filename, mime_type: 'application/pdf', size_bytes: 12, created_at: '2026-12-10T12:00:00Z', uploaded_by: 'officer-s' });
    const letter = fileRow(LISTED, 'Warning letter.pdf');
    const said = (english: string) => nativeCatalogLabel(language, english);
    const openLetter = () => tap(exposedNames(container()).find((name) => name.includes('Warning letter.pdf') && !/archive|remove|archivar|quitar|eliminar/iu.test(name))!);
    const stem = () => (getExposed(container(), t('File name, without its extension')) as HTMLInputElement).value;
    // The member's own case calls the section Evidence.
    const openFiles = async () => { await openCaseSection(container(), t(port.app.session && (port.app.session as Session).user.id === 'member-b' ? 'Evidence' : 'Files')); await settle(); };
    const pick = async () => {
      await openFiles();
      await tap(t('Choose document'));
      await type(getExposed(container(), t('File name, without its extension')), 'Pay stub of May');
    };
    const pickedStays = () => { expect(stem()).toBe('Pay stub of May'); expect([...disk.held.keys()]).toEqual([PICKED]); };
    const upload = () => tap(t('Upload attachment'));
    const ownCase = () => person('member-b', []);
    beforeEach(() => {
      server.tables.member_case_files = () => ({ body: [letter] });
      Object.assign(server.rpcs, {
        begin_member_case_file_upload: (sent: { p_file_id: string }) => ({ body: fileRow(sent.p_file_id, 'Pay stub of May.pdf') }),
        confirm_member_case_file_upload: (sent: { p_file_id: string }) => ({ body: { ...fileRow(sent.p_file_id, 'Pay stub of May.pdf'), confirmed_at: '2026-12-10T12:01:00Z' } }),
        abort_member_case_file_upload: (sent: { p_file_id: string }) => ({ body: { id: sent.p_file_id, absent: true } }),
        'sensitive-case-files read': () => ({ bytes: new Uint8Array(12).fill(37) }),
      });
    });

    it('uploads and opens a file of an issue that is theirs, and asks nothing', async () => {
      await open();
      await pick();
      await upload();
      expect(server.asked).toContain('confirm_member_case_file_upload');
      expect(disk.held.size).toBe(0);
      await openLetter();
      expect(disk.opened).toHaveLength(1);
      expect(questions()).toBe(0);
      onScreen();
    });

    // Each moment at which the service itself is asked, after everything before it went well.
    // `answer` is what it says then; the last part is what the file keeps of it.
    type Moment = [string, string, () => Promise<() => Promise<void>>, string];
    const moments: Moment[] = [
      ['the bytes of an upload', 'sensitive-case-files upload', async () => { await pick(); return upload; }, 'The attachment was not uploaded. Nothing was saved; try again.'],
      ['the safety check after the registration', 'private-files', async () => { await pick(); return upload; }, 'Verify it is you before this file can be checked. Nothing was attached yet.'],
      ['the safety check of an earlier upload', 'private-files', async () => {
        await pick();
        server.rpcs['private-files'] = () => ({ status: 401, body: { error: 'file-check-reauth-required' } });
        await upload();
        expect(questions()).toBe(0);
        onScreen();
        return () => tap(t('Check upload status'));
      }, 'The previous attempt was removed. Your file and name are ready to upload again.'],
      ['the opening of a listed file', 'sensitive-case-files read', async () => { await pick(); return openLetter; }, 'The attachment could not be opened securely. Try again.'],
      ['the safety check of a listed file', 'private-files', async () => {
        await pick();
        const readable = server.rpcs['sensitive-case-files read']!;
        server.rpcs['sensitive-case-files read'] = () => ({ status: 409, body: { error: 'file-recheck-required' } });
        await openLetter();
        server.rpcs['sensitive-case-files read'] = readable;
        expect(questions()).toBe(0);
        return () => tap(t('Re-check this file'));
      }, 'The safety check could not be completed. Try again.'],
    ];
    const abort = 'abort_member_case_file_upload';

    it.each(moments.flatMap(([name, request, start, words]) => endings.map((how): [string, 'none' | 'refused', string, Moment[2], string] => [name, how, request, start, words])))(
      'leaves the screen when the file service refuses %s and the issue is gone (%s)', async (name, how, request, start) => {
        await open();
        const go = await start();
        commits.length = 0; server.asked.length = 0;
        server.rpcs[request] = () => { endAccess(how); return { status: 403, body: { error: 'not-authorized' } }; };
        await go();
        gone(how === 'none' ? moved : cannot);
        expect(server.asked).toContain(request);
        expect(server.asked).not.toContain('confirm_member_case_file_upload');
        // The file is cleaned up all the same, and nothing of it stays on the phone.
        if (name === 'the bytes of an upload') expect(server.asked).toContain(abort);
        expect(disk.held.size).toBe(0);
      });

    it.each(moments)('asks once and changes nothing when the file service refuses %s and the issue is still theirs', async (name, request, start, words) => {
      await open();
      await typeReason();
      const go = await start();
      server.asked.length = 0;
      server.rpcs[request] = () => ({ status: 403, body: { error: 'not-authorized' } });
      const cleanUp = server.rpcs[abort]!;
      let askedBefore = 1;
      server.rpcs[abort] = async (sent?: never) => { await new Promise((resolve) => { setTimeout(resolve, 0); }); askedBefore = questions(); return cleanUp(sent); };
      await go();
      expect(questions()).toBe(1);
      // Asked before the clean-up had an answer, so before the refusal became a word about the file.
      expect(askedBefore).toBe(1);
      expect(server.asked.includes(abort)).toBe(name === 'the bytes of an upload' || name === 'the safety check of an earlier upload');
      expect(server.asked).not.toContain('member_case_updates');
      onScreen();
      expect(page()).toContain(said(words));
      expect(page()).not.toContain(unchecked);
      pickedStays();
      expect(page()).toContain('Warning letter.pdf');
      await stillTyped();
    });

    const noRefusal: [string, () => unknown][] = [
      ['a sign-in it does not take', () => ({ status: 401, body: { error: 'not-authorized' } })],
      ['a password it wants first', () => ({ status: 403, body: { error: 'step-up-required' } })],
      ['a 403 that is not its own', () => ({ status: 403, body: { error: 'untrusted-origin' } })],
      ['a file to be sent or checked again', () => ({ status: 409, body: { error: 'file-recheck-required' } })],
      ['a file the scanner turns down', () => ({ status: 422, body: { error: 'file-rejected' } })],
      ['an outage', () => ({ status: 503, body: { error: 'sensitive-document-unavailable' } })],
      ['no answer', () => 'lost'],
    ];
    it.each(moments.filter(([name]) => !name.includes('safety check')).flatMap(([name, request, start]) => noRefusal.map(([what, answer]): [string, string, string, Moment[2], () => unknown] => [what, name, request, start, answer])))(
      'takes %s for no refusal (%s)', async (_what, _name, request, start, answer) => {
        await open();
        const go = await start();
        server.asked.length = 0;
        server.rpcs[request] = answer;
        await go();
        expect(server.asked).toContain(request);
        expect(questions()).toBe(0);
        onScreen();
        expect(page()).not.toContain(unchecked);
        pickedStays();
      });
    it.each(noRefusal.filter(([what]) => !what.includes('checked again')))('takes %s for no refusal (the safety check of a listed file)', async (_what, answer) => {
      await open();
      const go = await moments[4]![2]();
      server.asked.length = 0;
      server.rpcs['private-files'] = answer;
      await go();
      expect(server.asked).toContain('private-files');
      expect(questions()).toBe(0);
      onScreen();
      pickedStays();
    });

    it('asks for the next person’s own issue, and takes nothing, when the file service refuses an upload of the one before', async () => {
      await open();
      await pick();
      const late = later();
      server.rpcs['sensitive-case-files upload'] = () => late.promise;
      await upload();
      await redraw(person('officer-t', ['steward']));
      await typeReason();
      await pick();
      server.asked.length = 0;
      await late.answer({ status: 403, body: { error: 'not-authorized' } });
      expect(questions()).toBe(1);
      // Nothing more is sent for the person who left; the server clears that upload by itself.
      expect(server.asked).toEqual(['question']);
      onScreen();
      pickedStays();
      await stillTyped();
    });

    // The page waits 20 seconds for the row; the request itself may take longer.
    const slowRow = async (go: () => Promise<void>) => {
      const row = later();
      server.question = () => row.promise;
      server.patience = 30;
      await go();
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); });
      await settle();
      server.question = null;
      server.patience = 20_000;
      expect(questions()).toBe(1);
      onScreen();
      expect(page()).toContain(unchecked);
      return row;
    };
    const refusedMoment = async ([, request, start]: Moment) => {
      const go = await start();
      server.asked.length = 0;
      server.rpcs[request] = () => ({ status: 403, body: { error: 'not-authorized' } });
      return slowRow(go);
    };

    it.each(moments.flatMap((moment) => endings.map((how): [string, 'none' | 'refused', Moment] => [moment[0], how, moment])))('takes the issue away when the row answers late after %s was refused (%s)', async (_name, how, moment) => {
      await open();
      const row = await refusedMoment(moment);
      commits.length = 0;
      endAccess(how);
      await row.answer(how === 'none' ? { body: [] } : refusedBy('permission denied for Hoa Dinh'));
      gone(how === 'none' ? moved : cannot);
      expect(disk.held.size).toBe(0);
    });

    it.each<[string, Answer]>([['a yes', { body: [{ id: 'case-1' }] }], ['a sign-in that ran out', { status: 401, body: { code: 'PGRST303', message: 'JWT expired', details: null, hint: null } }], ['no answer', 'lost']])('changes nothing when the late row says: %s', async (_name, answer) => {
      await open();
      await typeReason();
      const row = await refusedMoment(moments[3]!);
      await row.answer(answer);
      onScreen();
      expect(questions()).toBe(1);
      pickedStays();
      await stillTyped();
      await tap(t('Try again'));
      expect(page()).not.toContain(unchecked);
      onScreen();
      await openFiles();
      pickedStays();
    });

    it.each<[string, boolean]>([['gone', true], ['still theirs', false]])('asks once more when a late no crossed a newer yes (the issue: %s)', async (_name, ended) => {
      await open();
      const row = await refusedMoment(moments[3]!);
      await tap(t('Refresh attachments'));
      expect(page()).not.toContain(unchecked);
      if (ended) endAccess();
      server.asked.length = 0;
      commits.length = 0;
      await row.answer({ body: [] });
      expect(questions()).toBe(1);
      if (ended) gone();
      else { onScreen(); pickedStays(); }
    });

    it('hears no late no once the page is another person’s', async () => {
      await open();
      const row = await refusedMoment(moments[3]!);
      await redraw(person('officer-t', ['steward']));
      await pick();
      server.asked.length = 0;
      await row.answer({ body: [] });
      expect(server.asked).toEqual([]);
      onScreen();
      pickedStays();
    });
});
